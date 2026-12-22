import {createCatalog,messages,suggested,validateRequest} from './chat-core.mjs?v=a50809b9ab1a';
import {validExplanation,guideFor,blockedQuestion,opinionQuestion} from './chat-guide.mjs?v=a50809b9ab1a';
import {findPlaces,nearby} from './chat-places.mjs?v=a50809b9ab1a';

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
  if(expected.error || !endpoint)return expected;
  const response=await post(endpoint,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({townId:input.townId,zoneId:input.zoneId,question:input.question,
      ...(input.explain?{explain:true,context:input.context}:{})}),
    credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal});
  if(!response.ok)return {error:response.status===429?'limit':'unavailable'};
  const result=await response.json();
  const notice=syncNotice(result?.data_status);
  // Render only locally reproduced facts. A different snapshot, ID or citation fails closed.
  const order=result?.entries?.map(e=>e.topic);
  if(!order || new Set(order).size!==expected.entries.length || order.length!==expected.entries.length ||
    result.townId!==expected.townId || result.zoneId!==expected.zoneId || result.snapshot!==expected.snapshot ||
    result.coverage!==expected.coverage || result.title!==expected.title)return {error:'unavailable',notice};
  const entries=order.map(topic=>expected.entries.find(e=>e.topic===topic));
  if(JSON.stringify(entries)!==JSON.stringify(result.entries))return {error:'unavailable',notice};
  const followUp=typeof result.followUp==='string' && Object.hasOwn(suggested,result.followUp)?result.followUp:null;
  if(JSON.stringify(result.guide)!==JSON.stringify(expected.guide) ||
    (result.explanation!==undefined && !validExplanation(result.explanation,expected)))return {error:'unavailable',notice};
  return {...expected,entries,followUp,notice,explanation:result.explanation};
}

export function renderAnswer(question,answer,submit){
  const turn=el('section',null,'chat-turn');
  turn.append(el('p',question,'chat-prompt'));
  const reply=el('div',null,'chat-reply');
  const {guide,explanation}=answer;
  if(guide){
    reply.append(el('span',explanation?'AI 해설 · 근거 기반':'자료 안내','chat-label'),
      el('p',explanation?.summary??guide.text));
  }
  if(guide?.opinion && answer.entries.some(e=>e.fact)){
    reply.append(el('span','공식 자료로 확인된 사실','chat-label'));
  }
  for(const {label,topic,fact} of answer.entries){
    const item=el('div',null,'chat-fact');
    const failed=topic==='news' && answer.feedFailed;
    const statement=failed?'소식 불러오기 오류':!fact?'자료 미확인':topic==='news'?fact.value:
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
    }else{
      item.append(el('small',failed?'지금은 공식 소식을 불러올 수 없어요.':
        topic==='contractor'?'선정 결과를 뒷받침할 공식 근거가 부족해요. 미선정이라는 뜻은 아니에요.':
        '현재 수록본에 출처와 확인일을 갖춘 근거가 없어요.'));
      const link=el('a',topic==='news'?'공식 소식 목록 보기':'수록 범위 보기');
      link.href=topic==='news'?'./news.html':'./moatown-data/latest.json';
      link.target='_blank';link.rel='noopener noreferrer';item.append(link);
    }
    reply.append(item);
  }
  if(guide){
    if(guide.opinion){
      reply.append(el('span','조건부 전망 · 추정','chat-label'),
        el('p',explanation?.outlook??'후속 심의나 계획 변경에 따라 일정이 달라질 수 있어요. 현재 자료로 시점을 확정하기는 어려워요.'));
    }
    reply.append(el('span','다음에 살펴볼 것','chat-label'),el('p',explanation?.next??guide.next));
    if(explanation)reply.append(el('small','판단 근거 · '+explanation.basis.map(k=>k==='guide'?guide.label:answer.entries.find(e=>e.topic===k).label).join(' · ')));
    const link=el('a','문답에서 보기 · '+guide.label);
    link.href='./qa.html#'+guide.group;
    link.target='_blank';link.rel='noopener noreferrer';
    reply.append(link,el('small','문답 확인일 '+guide.reviewed));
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
  byId('chat-privacy').textContent=(endpoint?'질문·주제·선택 ID만 전송해요. ':'브라우저에서만 답해요. ')+
    '개인정보는 빼 주세요. 닫거나 구역을 바꾸면 대화가 지워져요.';
  let active,locating,selection,context,choices=[],pending,composing=false;
  function stopLocation(){
    if(locating)locating.disabled=false;
    locating=null;
  }
  function feedback(message='',state='error'){
    status.textContent=message;
    status.setAttribute('data-state',state);
  }
  function clear(){
    active?.abort();active=null;stopLocation();context=undefined;choices=[];pending=undefined;
    log.replaceChildren();feedback();field.value='';composing=false;
    for(const b of buttons)b.disabled=false;
    log.removeAttribute('aria-busy');
    scroll.parentElement.scrollTop=scroll.scrollTop=panel.scrollTop=0;
  }
  function setSelection(parent,child){
    const next=parent?.id && (!child || (child.id && child.town_id===parent.id))
      ?{townId:parent.id,zoneId:child?.id??null}:null;
    if(selection!==undefined && selection?.townId===next?.townId && selection?.zoneId===next?.zoneId)return;
    clear();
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
  function action(text,run){
    const b=el('button',text,'chat-option');
    b.type='button';b.onclick=run;
    return b;
  }
  function choose(row,intent){
    if(active || panel.hidden || !row)return;
    const {town,zone}=row;
    selectPlace(town.id,zone?.id??null);
    if(selection?.townId!==town.id || selection.zoneId!==(zone?.id??null))return;
    choices=[];pending=undefined;
    if(intent)return submit(intent);
    feedback('지도로 이동했어요. 추진 단계나 다음 절차를 물어보세요.','info');
  }
  function showPlaces(question,rows,intent){
    choices=rows;
    const turn=el('section',null,'chat-turn'),reply=el('div',null,'chat-reply');
    turn.append(el('p',question,'chat-prompt'),reply);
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
    const question=raw.trim(),normalized=question.replace(/\r?\n/g,' '),q=normalized.normalize('NFKC').replace(/\s+/g,'');
    const input={question:normalized,...selection,explain:true,...(context?{context}:{})};
    const issue=validateRequest(input);
    if(issue)return feedback(messages[issue]);
    feedback();
    if(blockedQuestion(q))return feedback(messages.topic);
    if(buttons.includes(document.activeElement))scroll.focus({preventScroll:true});
    const ordinal=q.match(/^(?:그중)?(?:(\d+)(?:번째|번)?|(첫|두|세|네|다섯)번째)(?:으로|로|볼래|보여줘|선택|이요|요)?[.!?]*$/);
    if(ordinal && choices?.length){
      const n=Number(ordinal[1])||['','첫','두','세','네','다섯'].indexOf(ordinal[2]);
      if(!choices[n-1])return feedback('목록에 있는 번호를 입력하거나 대상지를 눌러 주세요.');
      return choose(choices[n-1],pending);
    }
    const places=findPlaces(normalized,towns,zones,selection);
    const topic=guideFor(q,context,!!selection);
    const outlook=opinionQuestion(q) || /(?:어떻게|어찌)(?:돼|되|될)|잘될|전개될|가능할까|진행될지|앞으로|향후/.test(q);
    const intent=outlook?'이곳의 다음 단계와 전망은?':
      /시공사|건설사/.test(q)?suggested.contractor:/세대|가구/.test(q)?suggested.units:
      /소식|공고|입찰/.test(q)?suggested.news:/단계|진행|추진|현황/.test(q)?suggested.stage:undefined;
    if(places?.kind==='clarify'){
      choices=[];pending=intent??suggested.stage;
      return feedback('어느 세부구역을 말씀하시나요? 지도에서 한 곳을 선택하거나 동 이름과 구역 코드를 함께 알려 주세요.','info');
    }
    if(places?.kind==='current'){
      // Display the user's original wording; only the validated reference changes on the wire.
      choices=[];pending=undefined;
      delete input.context;
      input.question=places.question??normalized;
      if(outlook && !opinionQuestion(q))input.question+=' (전망)';
      else if(!outlook && !guideFor(q,undefined,true) &&
        /구역(?:은|는|이|을|의|좀|도|이요|요|알려줘|알려주세요|궁금해|궁금해요|어디까지왔어)*[.!?]*$/.test(input.question.replace(/\s+/g,''))){
        input.question+=' 현재 추진 단계는?';
      }
    }else if(places){
      if(places.rows?.length===0){
        choices=[];pending=undefined;
        return feedback('수록 명부에서 일치하는 구역을 찾지 못했어요. 구·동 이름이나 상위 대상지로 다시 찾아보세요.');
      }
      pending=intent??pending??(places.rows?.some(r=>r.zone)?suggested.stage:undefined);
      return showPlaces(question,places.rows,pending);
    }
    if(!selection && (/시공사|세대수|최근소식|지금단계|현재단계|이구역|여기단계|진행상황/.test(q) &&
       !/방법|기준|절차|의미|왜|어떻게|뜻|누가|비교/.test(q))){
      pending=intent??suggested.stage;
      return feedback('어느 구역을 볼까요? “화곡동”처럼 구·동 이름을 입력하면 후보를 보여 드릴게요.','info');
    }
    if(!topic && !selection)return feedback(messages.topic);
    const controller=active=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),10000);
    for(const b of buttons)b.disabled=true;
    feedback('질문에 맞는 근거와 설명을 확인하고 있어요…','busy');
    log.setAttribute('aria-busy','true');
    try{
      const official=feed();
      const prepare=createCatalog({manifest,towns,zones,official:official??{source_type:'official',items:[]}});
      const answer=await askQuestion(prepare,input,{endpoint,signal:controller.signal});
      if(controller!==active || panel.hidden)return;
      if(answer.error){feedback([answer.notice,messages[answer.error]].filter(Boolean).join(' '));return;}
      answer.feedFailed=!official && answer.entries.some(e=>e.topic==='news');
      feedback(answer.feedFailed?'공식 소식 불러오기 오류예요. 잠시 후 다시 시도하세요.':'');
      context=answer.guide?.topic;
      pending=undefined;
      appendTurn(renderAnswer(question,answer,submit),question);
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
