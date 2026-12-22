import {createCatalog,messages,suggested} from './chat-core.mjs?v=4d16c846c775';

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
    body:JSON.stringify({townId:input.townId,zoneId:input.zoneId,question:input.question}),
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
  return {...expected,entries,followUp,notice};
}

export function renderAnswer(question,answer,submit){
  const turn=el('section',null,'chat-turn');
  turn.append(el('p',question,'chat-prompt'));
  const reply=el('div',null,'chat-reply');
  if(answer.notice)reply.append(el('small',answer.notice));
  for(const {label,topic,fact} of answer.entries){
    const item=el('div',null,'chat-fact');
    const statement=!fact?'확인 중':topic==='news'?fact.value:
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
      item.append(el('small','해당 구역에서 출처와 확인일을 갖춘 근거를 찾지 못했어요.'));
      const link=el('a',topic==='news'?'공식 소식 목록 보기':'수록 범위 보기');
      link.href=topic==='news'?'./moatown-data/news/official.json':'./moatown-data/latest.json';
      link.target='_blank';link.rel='noopener noreferrer';item.append(link);
    }
    reply.append(item);
  }
  turn.append(reply);
  if(answer.followUp){
    const button=el('button','이어서 질문 · '+suggested[answer.followUp],'chat-follow');
    button.type='button';button.onclick=()=>submit(suggested[answer.followUp]);
    turn.append(button);
  }
  return turn;
}

export function openChat(opener,{town,zone,manifest,towns,zones,feed,findPlace,onClose}){
  const byId=id=>document.getElementById(id);
  const panel=byId('chat-panel'),form=byId('chat-form'),field=byId('chat-question');
  const log=byId('chat-log'),status=byId('chat-status'),scroll=panel.querySelector('.chat-scroll');
  const prompts=[...panel.querySelectorAll('.chat-suggestions button')];
  const buttons=[...prompts,form.querySelector('button')];
  const endpoint=endpointFor(document.querySelector('meta[name="moatown-chat-endpoint"]').content,location.origin);
  byId('chat-mode').textContent=endpoint?'공식 자료 기반':'로컬 모의 응답';
  byId('chat-context').textContent='수록본 '+manifest.snapshot_date+
    (manifest.coverage?.status==='complete'?'':' · 일부 자료만 수록');
  byId('chat-privacy').textContent=(endpoint?'질문과 선택 ID만 서버에 보내 AI로 답해요.':'이 브라우저에서만 답해요.')+
    ' 개인정보는 빼 주세요. 닫거나 구역을 바꾸면 대화가 지워져요.';
  let active,selection;
  function clear(){
    active?.abort();active=null;
    log.replaceChildren();status.textContent='';field.value='';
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
    byId('chat-selection').hidden=scroll.hidden=form.hidden=field.disabled=!next;
    byId('chat-place').textContent=next?[parent.district,parent.name,child?.name].filter(Boolean).join(' · '):'';
  }
  async function submit(question){
    if(!selection || active || panel.hidden)return;
    const controller=active=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),10000);
    if(buttons.includes(document.activeElement))scroll.focus({preventScroll:true});
    for(const b of buttons)b.disabled=true;
    status.textContent='공식 자료를 확인하고 있어요…';
    log.setAttribute('aria-busy','true');
    try{
      const official=feed();
      const prepare=createCatalog({manifest,towns,zones,official:official??{source_type:'official',items:[]}});
      const answer=await askQuestion(prepare,{question,...selection},{endpoint,signal:controller.signal});
      if(controller!==active || panel.hidden)return;
      if(answer.error){status.textContent=[answer.notice,messages[answer.error]].filter(Boolean).join(' ');return;}
      status.textContent=(!official && answer.entries.some(e=>e.topic==='news'))?'공식 소식을 불러오지 못했어요.':'';
      const turn=renderAnswer(question,answer,submit);
      if(log.childElementCount>=5)log.firstElementChild.remove();
      log.append(turn);
      if(field.value===question)field.value='';
      // The body is display:contents except when a short viewport needs one shared scroller.
      const area=scroll.parentElement.clientHeight?scroll.parentElement:scroll;
      area.scrollTop+=turn.getBoundingClientRect().top-area.getBoundingClientRect().top-8;
    }catch{if(active===controller)status.textContent=messages.unavailable;}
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
  form.onsubmit=event=>{event.preventDefault();submit(field.value);};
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
