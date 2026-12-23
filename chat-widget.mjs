import {messages,questionLimit,suggested,validateRequest} from './chat-core.mjs?v=baadd0263a56';
import {createMapCatalog,noticeIntent,noticeLocation} from './chat-notices.mjs?v=baadd0263a56';
import {validExplanation,guideFor,blockedQuestion,opinionQuestion,followQuestion} from './chat-guide.mjs?v=baadd0263a56';
import {findPlaces,nearby} from './chat-places.mjs?v=baadd0263a56';
import {conversationInput} from './chat-smalltalk.mjs?v=baadd0263a56';

function el(tag,text,cls){
  const node=document.createElement(tag);
  if(text!=null)node.textContent=text;
  if(cls)node.className=cls;
  return node;
}

export function endpointFor(value,pageOrigin){
  if(!value)return '';
  const url=new URL(value);
  const local=origin=>/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin);
  if(url.username || url.password || url.search || url.hash || url.pathname!=='/api/chat' ||
    (url.protocol!=='https:' && !(local(pageOrigin) && local(url.origin))))throw Error('Invalid chat endpoint');
  return url.href;
}

export function syncNotice(info){
  const date=s=>typeof s==='string' && /^\d{4}-\d\d-\d\d$/.test(s)?s:'미확인';
  const label={ok:'동기화 성공',running:'동기화 중 · 이전 자료',failed:'동기화 실패 · 이전 자료',
    read_failed:'자료 읽기 실패 · 대체 자료',not_configured:'동기화 미설정 · 배포본',not_synced:'동기화 전 · 배포본'};
  if(!info || !Object.hasOwn(label,info.status))return '서버 동기화 상태 미확인';
  return [label[info.status],info.overdue?'오전 7시 갱신 미확인':null,'서버 수록본 '+date(info.snapshot_date),
    '공식 소식 수집일 '+date(info.official_collected_on)].filter(Boolean).join(' · ');
}

export async function askQuestion(prepare,input,{endpoint='',post=fetch,signal}={}){
  const expected=prepare(input);
  if(expected.error || expected.localOnly || !endpoint)return expected;
  // A rejected answer may never contribute text, links or dates to the local fallback.
  function fail(error,notice){
    const entries=expected.entries.filter(e=>e.fact);
    const reason=error==='limit'?'이용 한도로 AI 해설을 받지 못했어요.':
      notice?'응답이 지도 자료와 일치하는지 확인할 수 없어 AI 해설을 표시하지 않았어요.':'서버에서 AI 응답을 받지 못했어요.';
    const fallback=expected.plan || entries.length || expected.guide?
      {...expected,entries,guide:undefined,reference:expected.guide,failure:reason}:undefined;
    return {error,notice,fallback};
  }
  try{
    const response=await post(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({townId:input.townId,zoneId:input.zoneId,question:input.question,
        ...(input.explain?{explain:true,context:input.context}:{})}),
      credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal});
    if(!response.ok)return fail(response.status===429?'limit':'unavailable');
    const result=await response.json();
    const notice=syncNotice(result?.data_status);
    // Render only locally reproduced facts. A different snapshot, ID or citation fails closed.
    const order=result?.entries?.map(e=>e.topic);
    if(!order || new Set(order).size!==expected.entries.length || order.length!==expected.entries.length ||
      result.townId!==expected.townId || result.zoneId!==expected.zoneId || result.snapshot!==expected.snapshot ||
      result.coverage!==expected.coverage || result.title!==expected.title)return fail('unavailable',notice);
    const entries=order.map(topic=>expected.entries.find(e=>e.topic===topic));
    if(JSON.stringify(entries)!==JSON.stringify(result.entries))return fail('unavailable',notice);
    const followUp=typeof result.followUp==='string' && Object.hasOwn(suggested,result.followUp)?result.followUp:null;
    if(JSON.stringify(result.guide)!==JSON.stringify(expected.guide) ||
      (result.explanation!==undefined && !validExplanation(result.explanation,expected)))return fail('unavailable',notice);
    return {...expected,entries,followUp,notice,explanation:result.explanation};
  }catch{return fail('unavailable');}
}

// Remember a subject from a fixed vocabulary, never an earlier prompt, factual value or date.
const subjects=[
  [/공고|뉴스|소식|입찰|공지/,'최근 공식 소식'],[/시공사|시공업체|건설사/,'선정 시공사'],
  [/세대|가구/,'계획 세대수'],[/착공/,'착공'],[/준공/,'준공'],[/입주/,'입주'],
  [/철거/,'철거'],[/이주/,'이주'],[/통합심의|건축심의/,'심의'],[/조합설립/,'조합설립'],
  [/사업시행계획인가|사업인가/,'사업시행계획인가'],[/주민공람/,'주민공람'],
  [/절차|과정|순서/,'추진 절차'],[/단계|진행|추진|현황|상태|어디까지/,'현재 추진 단계']
];
const byTopic={process:'현재 추진 단계',contractor:'선정 시공사',units:'계획 세대수',news:'최근 공식 소식',
  association:'조합 역할',review:'주민공람',boundary:'경계',view:'입체 보기',basics:'모아타운'};
const asksOutlook=q=>opinionQuestion(q) || /(?:어떻게|어찌)(?:돼|되|될)|잘될|전개될|가능할까|진행될지|앞으로|향후|시점/.test(q);

export function planTurn(question,previous,targeted=false){
  const q=question.normalize('NFKC').replace(/\s+/g,'');
  const direct=guideFor(q,undefined,false);
  const notice=noticeIntent(q);
  const aboutChange=previous?.hasChange && /바뀌|바뀐|달라|변경내용|어떤내용/.test(q);
  const explicit=subjects.find(([pattern])=>pattern.test(q))?.[1] ??
    (notice==='change'?'관리계획 변경고시':notice?'관리계획 고시':undefined) ??
    (direct && !(direct.opinion && direct.topic==='process')?byTopic[direct.topic]:undefined);
  const rest=q.replace(/^(?:그럼|그러면|그렇다면|그리고|근데|그런데|이번엔|혹시)/,'')
    .replace(/(?:현재|지금)?(?:이|이쪽|그|해당|현재|지금|선택한|선택된|보고있는|누른|찍은|우리)(?:세부|사업)?구역/,'');
  const bare=(targeted || rest!==q) && /^(?:은|는|이|을|의|좀|도|이요|요|알려줘|알려주세요|궁금해|궁금해요)*[.!?]*$/.test(rest)
    || (targeted && /이구역(?:은|는|도|이요|요)?[.!?]*$/.test(q));
  const follow=previous && !explicit && (bare || aboutChange || /근거|출처|^(그건|그거|그게|그때|그다음|그래서)/.test(q) ||
    (!targeted && (followQuestion(q) || asksOutlook(q))));
  const subject=explicit || (aboutChange?'관리계획 변경고시':follow && previous.subject) || (bare?'현재 추진 단계':undefined);
  const outlook=asksOutlook(q) || Boolean(bare && follow && previous.opinion);
  const hints=[];
  if((!explicit || (notice && !direct)) && subject)hints.push(subject);
  if(outlook && !opinionQuestion(q))hints.push('전망');
  const expanded=hints.length?question+' ('+hints.join(' ')+')':question;
  return {question:expanded.length<=questionLimit?expanded:question,subject,context:follow?previous.topic:undefined};
}

// Conditions come from the general sequence in qa.html. Never infer a milestone from a headline.
const zoneSteps=[
  [/^(동의서 징구( 예정)?|주민동의 확보 중|조합설립 동의서 검인 전|조합설립 진행 중|조합설립인가 전 주민공람|조합창립총회 완료)$/,
    '주민 동의와 설립 절차가 갖춰지면 조합설립인가로 이어질 수 있어요.',
    '동의서 보완이나 계획 조정이 필요하면 길어질 수 있어요.','관할 구청의 조합설립인가 공고'],
  [/^조합설립(변경)?인가$/,
    '조합이 사업계획을 구체화하면 통합심의로 이어질 수 있어요.',
    '설계 변경이나 사업비 조율이 길어지면 심의 일정도 늦어질 수 있어요.','통합심의 접수·결과와 조합 총회 공고'],
  [/^(건축심의( 준비)?|통합심의 신청)$/,
    '심의에서 계획이 받아들여지면 사업시행계획을 구체화할 수 있어요.',
    '심의 신청과 통과는 달라요. 보완 요청이 있으면 재검토에 시간이 걸릴 수 있어요.','심의 결과와 보완 조건'],
  [/^(통합심의 완료|사업시행계획인가 진행 중)$/,
    '심의 조건을 반영해 인가를 받으면 이주 준비로 이어질 수 있어요.',
    '계획 보완이나 사업비 변경이 생기면 인가와 이주가 늦어질 수 있어요.','사업시행계획인가 고시'],
  [/^(사업시행계획인가|철거신고)$/,
    '이주와 철거가 마무리되면 착공으로 이어질 수 있어요.',
    '이주 협의와 철거 일정에 따라 착공 시점이 달라져요.','철거 진행 상황과 착공 신고 자료'],
  [/^착공$/,
    '공사가 계획대로 진행되면 준공과 입주가 다음 이정표예요.',
    '공정과 준공 검사 결과에 따라 입주 시점이 달라져요.','공사 진행 자료와 준공·입주 공고']
];
function nextStep(stage,zone){
  if(!stage)return {limited:'공식 단계가 확인되지 않아 진행 속도나 다음 시점을 판단하기 어려워요.',
    check:'지도 상세의 추진·일정과 관할 구청의 최신 고시를 대조해 보세요.'};
  if(/취소|반려|폐지|철회|재조사|해제|보류/.test(stage))return {
    limited:'‘'+stage+'’ 기록이 있어 일반적인 순서대로 진행된다고 보기 어려워요. 이후 재추진 여부도 별도 근거가 필요해요.',
    check:'해당 결정의 적용 범위와 후속 신청·변경 고시가 있는지 확인해 보세요.'};
  let step;
  if(zone)step=zoneSteps.find(([pattern])=>pattern.test(stage))?.slice(1);
  else if(/^관리계획 (승인|변경)고시$/.test(stage))step=[
    '고시된 계획을 바탕으로 개별 구역의 사업이 진행될 수 있어요.',
    '동네 전체의 승인만으로 각 구역의 조합 설립이나 착공 시점을 알 수 없어요.','지도 세부구역 탭의 개별 추진 단계'];
  else if(/^(대상지 선정|관리계획 수립 중|관리계획 수립안 주민공람|관리계획 통합심의 통과)$/.test(stage))step=[
    '계획안이 확정되면 관리계획 승인·고시로 이어질 수 있어요.',
    '주민 의견이나 심의 조건에 따라 계획안이 바뀔 수 있어요.','관리계획 승인·고시와 최종 도면'];
  if(!step)return {limited:'‘'+stage+'’만으로는 다음 단계와 일정을 좁히기 어려워요.',
    check:'지도 상세에서 사업 방식과 최신 고시의 적용 범위를 확인해 보세요.'};
  const [progress,risk,check]=step;
  return {progress,risk,check:check+'부터 확인해 보세요.'};
}

function noticeHint(title){
  if(!title)return '';
  if(/취소|정정|철회|변경/.test(title))return '변경 전후의 범위와 적용일을 원문에서 대조해 보세요.';
  if(/입찰|시공사|선정/.test(title))return '모집·입찰과 최종 선정은 달라요. 선정 결과가 따로 공고됐는지 살펴보세요.';
  if(/총회/.test(title))return '총회 안건이 실제로 의결됐는지는 결과 공고에서 확인하세요.';
  if(/공람|설명회/.test(title))return '공개한 안은 바뀔 수 있어 최종 고시와 대조해야 해요.';
  return '공고의 대상과 효력 발생일을 확인하세요. 게시일이 곧 단계 변경일은 아니에요.';
}

export function withOutlook(answer,prepare,subject){
  if(!answer.townId)return answer;
  const contractor=answer.entries.some(e=>e.topic==='contractor' && !e.fact);
  const forecast=answer.guide?.opinion;
  if(!forecast && (!contractor || answer.entries.some(e=>e.topic==='news')))return answer;
  // Reuse the same snapshot, URL, date and exact parent/zone checks without another API request.
  const {townId,zoneId}=answer;
  const local=prepare({townId,zoneId,question:forecast?'현재 추진 단계와 최근 공식 소식은?':'시공자 입찰 공고'});
  if(local.townId!==townId || local.zoneId!==zoneId || local.snapshot!==answer.snapshot)throw Error('Mismatched outlook');
  const stage=local.entries.find(e=>e.topic==='stage'),latest=local.entries.find(e=>e.topic==='news');
  if(!forecast){
    if(!/시공자|시공사|건설사|시공업체/.test(latest.fact?.value??''))return answer;
    return {...answer,entries:[...answer.entries,{...latest,label:'관련 입찰 공고 · 선정 근거 아님',
      hint:noticeHint(latest.fact.value)}]};
  }
  const entries=[stage,...answer.entries.filter(e=>e.topic!=='stage' && e.topic!=='news')];
  const related=answer.entries.find(e=>e.topic==='news');
  if(related && JSON.stringify(related.fact)!==JSON.stringify(latest.fact))entries.push({...related,label:'질문에 해당하는 공식 소식'});
  const newer=stage.fact && latest.fact && latest.fact.published_on>stage.fact.checked_on;
  const hint=(newer?'단계 확인일 이후에 게시된 소식이에요. ':'')+noticeHint(latest.fact?.value);
  entries.push({...latest,label:'지도 수록본 · 최근 공식 소식',hint});
  const outlook=nextStep(stage.fact?.value,Boolean(zoneId));
  if(['착공','준공','입주','철거','이주','심의','조합설립','사업시행계획인가'].includes(subject)){
    outlook.timing='단계 기록과 공고 게시일만으로 '+subject+' 시점을 확정할 수 없어요.';
  }
  return {...answer,entries,outlook};
}

function sourceLink(label,href){
  const link=el('a',label+' ↗');
  link.href=href;link.target='_blank';link.rel='noopener noreferrer';
  return link;
}

function renderNotice({plan,zoneId,entries}){
  const box=el('div',null,'chat-fact');
  const {town,record,request,hasEarlier}=plan;
  box.append(el('span',(zoneId?'상위 대상지 · ':'')+town+' · 수록 고시'));
  if(!record){
    box.append(el('strong',request+' 자료 미확인'),
      el('small','이 조건에 맞는 원문과 확인일을 수록본에서 확인하지 못했어요. 지도 상세의 추진·일정에서 다른 고시를 확인해 주세요.'));
    return box;
  }
  const {date,kind,number,site,checked,url,review}=record;
  const label=kind==='변경'?'관리계획 변경고시':'관리계획 승인고시';
  box.append(el('strong',date+' '+label),el('small',number+' · '+site+' · 자료 확인일 '+checked));
  if(hasEarlier)box.append(el('small','일치하는 수록 고시 중 가장 최근 기록이에요.'));
  if(review){
    box.append(el('p',review.summary));
    if(!entries.length)box.append(el('p',review.detail));
  }else if(kind==='변경'){
    box.append(el('p','변경고시는 확인되지만 무엇이 바뀌었는지는 수록 자료만으로 확인하기 어려워요. 원문의 변경 전후 내용을 살펴보세요.'));
  }
  if(zoneId)box.append(el('small','이 고시로 선택한 세부구역의 단계나 계획 변경을 판단할 수는 없어요.'));
  else if(kind==='변경' && entries.some(e=>e.topic==='stage'))box.append(el('small','관리계획 변경과 사업 단계 진전은 별개예요.'));
  box.append(sourceLink(review?'서울시보 원문 · 대상지 표':'공식 원문 · '+number,url));
  if(review)box.append(sourceLink('변경 기준',review.rule),sourceLink('적용 조건',review.conditions));
  return box;
}

export function renderAnswer(question,answer,submit,greeting=false){
  const turn=el('section',null,'chat-turn');
  turn.append(el('p',question,'chat-prompt'));
  if(answer.zoneId)turn.append(el('small',answer.title,'chat-scope'));
  const reply=el('div',null,'chat-reply');
  if(greeting)reply.append(el('p','안녕하세요! 😊'));
  if(answer.failure){
    reply.append(el('span','지도 수록 자료 · '+answer.snapshot,'chat-label'),
      el('p',answer.failure+' 아래 자료는 바로 확인할 수 있어요.'));
    if(!answer.plan?.record && !answer.entries.length && answer.reference){
      const ref=answer.reference;
      reply.append(sourceLink('문답 · '+ref.label,'./qa.html#'+ref.group));
      if(ref.url)reply.append(sourceLink('공식 안내',ref.url));
    }
  }
  const {guide,outlook}=answer;
  const explanation=outlook?.limited?null:answer.explanation;
  if(guide && (!outlook || explanation)){
    reply.append(el('span',explanation?'AI 해설 · 근거 기반':'자료 안내','chat-label'),
      el('p',explanation?.summary??guide.text));
  }
  if(outlook){
    const box=el('div',null,'chat-outlook');
    box.append(el('span','조건부 전망 · 추정','chat-label'));
    if(outlook.timing)box.append(el('p',outlook.timing));
    if(outlook.limited)box.append(el('p',outlook.limited));
    else{
      for(const [label,text] of [['진전 조건',outlook.progress],['지연 변수',outlook.risk]]){
        const row=el('p',null,label==='진전 조건'?'chat-progress':'chat-risk');
        row.append(el('strong',label),el('span',text));
        box.append(row);
      }
      if(explanation)box.append(el('p',explanation.outlook,'chat-opinion'));
    }
    reply.append(box);
  }
  if(guide?.opinion && answer.entries.some(e=>e.fact)){
    reply.append(el('span','공식 자료로 확인된 사실','chat-label'));
  }
  for(const {label,topic,fact,hint} of answer.entries){
    const item=el('div',null,'chat-fact');
    const failed=topic==='news' && answer.feedFailed;
    const loading=topic==='news' && answer.feedLoading;
    const statement=loading?'공식 소식 불러오는 중':failed?'소식 불러오기 오류':!fact?'자료 미확인':topic==='news'?fact.value:
      topic==='units'?'계획 자료에 '+fact.value+'로 기록돼 있어요.':
      topic==='contractor'?'선정 자료에 '+fact.value+'로 기록돼 있어요.':
      '수록 자료에서 확인한 단계는 ‘'+fact.value+'’입니다.';
    item.append(el('span',label),el('strong',statement));
    if(fact){
      if(fact.scope)item.append(el('small','원자료 범위 · '+fact.scope));
      const date=topic==='news'?'게시일 '+fact.published_on:'자료 기준일 '+(fact.source_as_of??'미확인');
      item.append(el('small',date+' · 확인일 '+fact.checked_on));
      const link=el('a','공식 원문 · '+new URL(fact.source_url).hostname+' ↗');
      link.href=fact.source_url;link.target='_blank';link.rel='noopener noreferrer';
      item.append(link);
      if(hint)item.append(el('small',hint));
    }else{
      item.append(el('small',loading?'소식 목록이 준비되면 다시 질문해 주세요.':failed?'지금은 공식 소식을 불러올 수 없어요.':
        topic==='news'?'선택 범위에 일치하는 공식 소식을 수록본에서 찾지 못했어요.':
        topic==='contractor'?'선정 결과를 뒷받침할 공식 근거가 부족해요. 미선정이라는 뜻은 아니에요.':
        '현재 수록본에 출처와 확인일을 갖춘 근거가 없어요.'));
      const link=el('a',topic==='news'?'공식 소식 목록 보기':'수록 범위 보기');
      link.href=topic==='news'?'./news.html':'./moatown-data/latest.json';
      link.target='_blank';link.rel='noopener noreferrer';item.append(link);
    }
    reply.append(item);
  }
  if(answer.plan)reply.append(renderNotice(answer));
  if(guide){
    if(guide.opinion && !outlook){
      reply.append(el('span','조건부 전망 · 추정','chat-label'),
        el('p',explanation?.outlook??'후속 심의나 계획 변경에 따라 일정이 달라질 수 있어요. 현재 자료로 시점을 확정하기는 어려워요.'));
    }
    reply.append(el('span','다음에 살펴볼 것','chat-label'),el('p',outlook?.check??explanation?.next??guide.next));
    if(explanation)reply.append(el('small','판단 근거 · '+explanation.basis.map(k=>k==='guide'?guide.label:answer.entries.find(e=>e.topic===k).label).join(' · ')));
    const link=el('a','문답에서 보기 · '+guide.label);
    link.href='./qa.html#'+guide.group;
    link.target='_blank';link.rel='noopener noreferrer';
    reply.append(link,el('small','문답 확인일 '+guide.reviewed));
    if(outlook && guide.group!=='basics'){
      const steps=el('a','일반 절차 확인 · 모아타운과 모아주택');
      steps.href='./qa.html#basics';steps.target='_blank';steps.rel='noopener noreferrer';
      reply.append(steps);
    }
    if(guide.url){
      const source=el('a','공식 안내 · '+new URL(guide.url).hostname+' ↗');
      source.href=guide.url;source.target='_blank';source.rel='noopener noreferrer';reply.append(source);
    }
  }
  if(answer.notice)reply.append(el('small',answer.notice));
  turn.append(reply);
  if(answer.followUp){
    const button=el('button','이어서 질문 · '+suggested[answer.followUp],'chat-follow');
    button.type='button';button.onclick=()=>submit(suggested[answer.followUp]);
    turn.append(button);
  }
  return turn;
}

export function openChat(opener,{town,zone,manifest,towns,zones,feed,findPlace,selectPlace,onClose}){
  const byId=id=>document.getElementById(id);
  const panel=byId('chat-panel'),form=byId('chat-form'),field=byId('chat-question');
  const log=byId('chat-log'),status=byId('chat-status'),scroll=panel.querySelector('.chat-scroll');
  const prompts=[...panel.querySelectorAll('.chat-suggestions button')];
  const buttons=[...prompts,form.querySelector('button')];
  const endpoint=endpointFor(document.querySelector('meta[name="moatown-chat-endpoint"]').content,location.origin);
  byId('chat-mode').textContent=endpoint?'공식 자료 기반':'로컬 모의 응답';
  byId('chat-context').textContent='수록본 '+manifest.snapshot_date+
    (manifest.coverage?.status==='complete'?'':' · 일부 자료만 수록');
  byId('chat-privacy').textContent=(endpoint?'인사·도움말과 일부 고시·단계는 기기에서 답해요. AI 요청 시 질문·주제·선택 ID만 전송해요. ':'브라우저에서만 답해요. ')+
    '개인정보는 빼 주세요. 닫으면 대화가 지워져요.';
  let active,locating,selection,memory,switchTo,choices=[],pending,composing=false;
  function stopLocation(){
    if(locating)locating.disabled=false;
    locating=null;
  }
  function feedback(message='',state='error'){
    status.textContent=message;
    status.setAttribute('data-state',state);
  }
  function clear(keepTurns=false){
    active?.abort();active=null;stopLocation();choices=[];pending=undefined;
    if(keepTurns){
      // Archived buttons must not apply a previous zone's action to the new one.
      for(const b of log.querySelectorAll('.chat-option,.chat-follow'))b.disabled=true;
    }else{
      memory=undefined;
      log.replaceChildren();
    }
    feedback();field.value='';composing=false;
    for(const b of buttons)b.disabled=false;
    log.removeAttribute('aria-busy');
    scroll.parentElement.scrollTop=scroll.scrollTop=panel.scrollTop=0;
  }
  function setSelection(parent,child){
    const next=parent?.id && (!child || (child.id && child.town_id===parent.id))
      ?{townId:parent.id,zoneId:child?.id??null}:null;
    if(selection!==undefined && selection?.townId===next?.townId && selection?.zoneId===next?.zoneId)return;
    clear(Boolean(switchTo && next?.zoneId===switchTo && next.townId===selection?.townId));
    selection=next;
    byId('chat-empty').hidden=Boolean(next);
    byId('chat-selection').hidden=!next;
    scroll.hidden=form.hidden=field.disabled=false;
    byId('chat-place').textContent=next?[parent.district,parent.name,child?.name].filter(Boolean).join(' · '):'서울 전체';
    const labels=next?[suggested.stage,suggested.news,'다음 단계는 어떻게 될까요?',suggested.contractor]:
      ['모아타운이 뭐예요?','내 주변 찾아보기','서울 구역 목록','사업 절차와 전망은?'];
    prompts.forEach((b,i)=>b.textContent=labels[i]);
    field.placeholder=next?'이 구역의 절차나 전망을 물어보세요':'구·동 이름이나 질문을 입력하세요';
  }
  function appendTurn(turn,question){
    if(log.childElementCount>=5)log.firstElementChild.remove();
    log.append(turn);
    if(field.value.trim()===question)field.value='';
    const area=scroll.parentElement.clientHeight?scroll.parentElement:scroll;
    area.scrollTop+=turn.getBoundingClientRect().top-area.getBoundingClientRect().top-8;
  }
  function localReply(question,text,topic){
    const turn=el('section',null,'chat-turn'),reply=el('div',null,'chat-reply');
    turn.append(el('p',question,'chat-prompt'),reply);
    reply.append(el('p',text));
    const guide=topic && guideFor('더쉽게',topic,Boolean(selection));
    if(guide){
      const link=el('a','문답에서 보기 · '+guide.label);
      link.href='./qa.html#'+guide.group;
      link.target='_blank';link.rel='noopener noreferrer';
      reply.append(link,el('small','문답 확인일 '+guide.reviewed));
    }
    // Leave the last successful subject and any numbered place choices intact.
    appendTurn(turn,question);
  }
  function outsideScope(question){
    localReply(question,selection?'여기서는 선택한 곳의 사업 단계와 최근 공고를 살펴볼 수 있어요. 어떤 부분이 궁금하세요?':
      '저는 서울 모아타운을 안내해 드려요. 관심 있는 동네가 있으면 함께 찾아볼까요?');
    feedback('“주민공람이 뭐예요?” 또는 “화곡동 찾아줘”처럼 물어보세요.','info');
  }
  function action(text,run){
    const b=el('button',text,'chat-option');
    b.type='button';b.onclick=run;
    return b;
  }
  function choose(row,intent,automatic=false){
    if(active || panel.hidden || !row)return;
    const {town,zone}=row;
    const sibling=zone && selection?.zoneId && town.id===selection.townId && zone.town_id===town.id;
    const prior=sibling?memory:undefined;
    switchTo=sibling?zone.id:undefined;
    try{selectPlace(town.id,zone?.id??null,automatic);}
    finally{switchTo=undefined;}
    if(selection?.townId!==town.id || selection.zoneId!==(zone?.id??null))return;
    choices=[];pending=undefined;
    if(intent?.resolved)return send(intent.original,intent.resolved,prior,true,intent.greeting);
    if(intent)return submit(intent);
    feedback('지도로 이동했어요. 추진 단계나 다음 절차를 물어보세요.','info');
  }
  function showPlaces(question,rows,intent,greeting=false){
    choices=rows;
    const turn=el('section',null,'chat-turn'),reply=el('div',null,'chat-reply');
    turn.append(el('p',question,'chat-prompt'),reply);
    if(greeting)reply.append(el('p','안녕하세요! 😊'));
    if(!rows){
      reply.append(el('p','위치를 허용하면 이 기기에서만 거리를 계산해요. 대신 구나 동 이름을 입력해도 돼요.'));
      const locate=action('현재 위치 한 번 사용',()=>{
        if(active || panel.hidden)return;
        stopLocation();locating=locate;
        const fail=()=>{
          if(locating!==locate)return;
          stopLocation();
          feedback('위치를 확인할 수 없어요. “강서구” 또는 “화곡동”처럼 지역을 입력하세요.');
        };
        if(!globalThis.navigator?.geolocation)return fail();
        locate.disabled=true;
        feedback('위치 허용을 기다리고 있어요…','busy');
        try{
          navigator.geolocation.getCurrentPosition(({coords})=>{
            if(locating!==locate)return;
            const results=nearby(towns,coords);
            if(!results.length)return fail();
            stopLocation();feedback();
            showPlaces('가까운 대상지',results,intent);
          },fail,{enableHighAccuracy:false,timeout:8000,maximumAge:0});
        }catch{fail();}
      });
      reply.append(locate);
    }else{
      const distance=rows[0].distance!=null;
      reply.append(el('p',distance?'서울 수록 대상지 중 가까운 순서예요. 대표점까지의 직선거리로, 구역 안이라는 뜻은 아니에요.':
        '지도 수록본에서 '+rows.length+'곳을 찾았어요. 눌러서 지도로 이동하거나 번호로 골라 주세요.'));
      let index=0;
      function more(){
        for(const row of rows.slice(index,index+5)){
          const {town,zone}=row;
          const label=[town.district,town.name,zone?.name].filter(Boolean).join(' · ');
          const b=action((++index)+'. '+label,()=>choose(row,intent));
          if(distance)b.append(el('small','약 '+(row.distance/1000).toFixed(1)+' km'));
          reply.append(b);
        }
        if(index<rows.length){
          const button=action('다음 결과 보기',()=>{button.remove();more();});
          reply.append(button);
        }
      }
      more();
      reply.append(el('small','지도 명부 · '+manifest.snapshot_date+' 수록본 · 일부 지역은 빠질 수 있어요.'));
    }
    appendTurn(turn,question);
  }
  async function submit(raw){
    if(active || panel.hidden || composing)return;
    stopLocation();
    const question=raw.trim(),original=question.replace(/\r?\n/g,' ');
    const issue=validateRequest({question:original,...selection,explain:true});
    if(issue)return feedback(messages[issue]);
    feedback();
    if(buttons.includes(document.activeElement))scroll.focus({preventScroll:true});
    const full=original.normalize('NFKC').replace(/\s+/g,'');
    if(blockedQuestion(full)){
      if(blockedQuestion(full.replace(/날씨|맛집|로또|주식/g,'')))return feedback(messages.topic);
      return outsideScope(question);
    }
    const {text:normalized,reply,topic,greeting}=conversationInput(original,Boolean(selection),memory);
    if(reply)return localReply(question,reply,topic);
    const q=normalized.normalize('NFKC').replace(/\s+/g,'');
    const ordinal=q.match(/^(?:그중)?(?:(\d+)(?:번째|번)?|(첫|두|세|네|다섯)번째)(?:으로|로|볼래|보여줘|선택|이요|요)?[.!?]*$/);
    if(ordinal && choices?.length){
      const n=Number(ordinal[1])||['','첫','두','세','네','다섯'].indexOf(ordinal[2]);
      if(!choices[n-1])return feedback('목록에 있는 번호를 입력하거나 대상지를 눌러 주세요.');
      return choose(choices[n-1],pending);
    }
    const notice=noticeIntent(normalized);
    const places=findPlaces(notice?noticeLocation(normalized):normalized,towns,zones,selection);
    const intent=notice?{original:question,resolved:normalized,greeting}:asksOutlook(q)?'이곳의 다음 단계와 전망은?':
      /시공사|건설사/.test(q)?suggested.contractor:/세대|가구/.test(q)?suggested.units:
      /소식|공고|입찰/.test(q)?suggested.news:/단계|진행|추진|현황/.test(q)?suggested.stage:undefined;
    if(places?.kind==='clarify'){
      choices=[];pending=intent??suggested.stage;
      return feedback('어느 세부구역을 말씀하시나요? 지도에서 한 곳을 선택하거나 동 이름과 구역 코드를 함께 알려 주세요.','info');
    }
    const resolved=places?.question?{original:question,resolved:places.question,greeting}:undefined;
    if(places?.kind==='sibling')return choose(places.row,resolved,true);
    if(places?.kind==='current')return send(question,places.question??normalized,memory,true,greeting);
    if(places){
      if(places.rows?.length===0){
        choices=[];pending=undefined;
        return feedback('수록 명부에서 일치하는 구역을 찾지 못했어요. 구·동 이름이나 상위 대상지로 다시 찾아보세요.');
      }
      if(notice && places.rows?.length===1 && places.rows[0].town.id===selection?.townId && !places.rows[0].zone)
        return send(question,normalized,memory,true,greeting);
      const follow=typeof pending==='string' || pending?.notice?pending:undefined;
      pending=resolved??intent??follow??(places.rows?.some(r=>r.zone)?suggested.stage:undefined);
      return showPlaces(question,places.rows,pending,greeting);
    }
    if(!selection && notice && !/뜻|무엇인가|뭔가|일반|절차|방법/.test(q)){
      pending={...intent,notice:true};
      return feedback('어느 대상지의 고시를 볼까요? “화곡동 1087”처럼 동 이름과 지번을 입력한 뒤 목록에서 골라 주세요.','info');
    }
    if(!selection && (/시공사|세대수|최근소식|지금단계|현재단계|이구역|여기단계|진행상황/.test(q) &&
       !/방법|기준|절차|의미|왜|어떻게|뜻|누가|비교/.test(q))){
      pending=intent??suggested.stage;
      return feedback('어느 구역을 볼까요? “화곡동”처럼 구·동 이름을 입력하면 후보를 보여 드릴게요.','info');
    }
    return send(question,normalized,memory,false,greeting);
  }
  async function send(question,text,previous,targeted,greeting){
    const plan=planTurn(text,previous,targeted);
    if(previous?.olderChange && plan.subject==='관리계획 변경고시' && !noticeIntent(text)){
      return feedback('이곳에는 변경고시가 여러 건 있어요. 앞서 보신 고시의 연도나 번호와 함께 질문해 주세요.','info');
    }
    const input={question:plan.question,...selection,explain:true,...(plan.context?{context:plan.context}:{})};
    if(!selection && !guideFor(plan.question.replace(/\s+/g,''),plan.context,false))return outsideScope(question);
    choices=[];pending=undefined;
    const controller=active=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),10000);
    for(const b of buttons)b.disabled=true;
    feedback('질문에 맞는 근거와 설명을 확인하고 있어요…','busy');
    log.setAttribute('aria-busy','true');
    try{
      const official=feed();
      const prepare=createMapCatalog({manifest,towns,zones,official:official??{source_type:'official',items:[]}});
      const answer=await askQuestion(prepare,input,{endpoint,signal:controller.signal});
      if(controller!==active || panel.hidden)return;
      if(answer.error==='topic')return outsideScope(question);
      if(answer.error){
        if(answer.fallback)appendTurn(renderAnswer(question,answer.fallback,submit,greeting),question);
        const message=answer.fallback?answer.fallback.failure+' 위의 지도 자료를 확인하세요.':messages[answer.error];
        feedback([answer.notice,message].filter(Boolean).join(' '));
        return;
      }
      const display=withOutlook(answer,prepare,plan.subject);
      const hasNews=display.entries.some(e=>e.topic==='news');
      display.feedFailed=official===null && hasNews;
      display.feedLoading=official===undefined && hasNews;
      feedback(display.feedFailed?'공식 소식 불러오기 오류예요. 잠시 후 다시 시도하세요.':'');
      const topic=answer.guide?.topic??(answer.plan?'process':undefined);
      memory={topic,subject:plan.subject??byTopic[topic],opinion:answer.guide?.opinion,
        hasChange:answer.plan?.record?.kind==='변경',olderChange:answer.plan?.olderChange};
      appendTurn(renderAnswer(question,display,submit,greeting),question);
    }catch{if(active===controller)feedback(messages.unavailable);}
    finally{
      clearTimeout(timeout);
      if(active===controller){
        active=null;
        log.removeAttribute('aria-busy');
        for(const b of buttons)b.disabled=false;
      }
    }
  }
  for(const button of prompts)button.onclick=()=>submit(button.textContent);
  form.onsubmit=event=>{event.preventDefault();return submit(field.value);};
  field.oncompositionstart=()=>{composing=true;};
  field.oncompositionend=()=>{composing=false;};
  field.onkeydown=event=>{
    if(event.key!=='Enter'||event.shiftKey||event.isComposing||composing||event.keyCode===229)return;
    event.preventDefault();
    if(!event.repeat)form.requestSubmit();
  };
  const viewport=globalThis.visualViewport;
  function position(){
    // Some mobile keyboards resize only the visual viewport.
    if(!viewport || viewport.scale!==1)return;
    const inset=Math.max(0,globalThis.innerHeight-viewport.height-viewport.offsetTop);
    panel.style.setProperty('--chat-keyboard',Math.ceil(inset)+'px');
    if(inset>0 && document.activeElement===field)panel.scrollTop=panel.scrollHeight;
  }
  function close(restoreFocus=true){
    if(panel.hidden)return;
    clear();selection=null;
    panel.hidden=true;opener.setAttribute('aria-expanded','false');
    viewport?.removeEventListener('resize',position);
    viewport?.removeEventListener('scroll',position);
    form.onsubmit=panel.onkeydown=byId('chat-close').onclick=byId('chat-find').onclick=null;
    field.onkeydown=field.oncompositionstart=field.oncompositionend=null;
    for(const button of prompts)button.onclick=null;
    onClose?.();
    if(restoreFocus && opener.isConnected && !opener.hidden)opener.focus({preventScroll:true});
  }
  byId('chat-close').onclick=()=>close();
  byId('chat-find').onclick=findPlace;
  panel.onkeydown=event=>{
    if(event.key!=='Escape' || event.isComposing)return;
    event.preventDefault();event.stopPropagation();close();
  };
  setSelection(town,zone);
  opener.setAttribute('aria-expanded','true');
  panel.hidden=false;
  viewport?.addEventListener('resize',position);
  viewport?.addEventListener('scroll',position);
  position();
  panel.focus({preventScroll:true});
  return {setSelection,close};
}
