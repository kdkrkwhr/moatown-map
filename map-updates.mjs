import {projectUrl} from './project-url.mjs?v=a0c1175fc0e6';
import {sourceLabels} from './news.mjs?v=a0c1175fc0e6';

const el=(tag,text,cls)=>{
  const node=document.createElement(tag);
  if(text!=null)node.textContent=text;
  if(cls)node.className=cls;
  return node;
};
const koreanDate=value=>/^\d{4}-\d{2}-\d{2}$/.test(value??'')?value.replaceAll('-','.'):'자료 미확인';
const typeKeys=Object.keys(sourceLabels);
const watchStorage='moatown-watches-v1';

export function watchItems(items,townId,zoneId){
  return items.filter(i=>i.type==='official' && i.related_sites?.some(x=>x.town_id===townId && (!zoneId || x.zone_id===zoneId)))
    .sort((a,b)=>(b.verified_on??b.published_on).localeCompare(a.verified_on??a.published_on)||b.published_on.localeCompare(a.published_on));
}

export function publicationSummary(snapshot,report){
  const checks=typeKeys.map(type=>{
    const entry=report?.feeds?.[type];
    return {type,date:entry?.date??null,count:entry?.count??null,unavailable:report?.failed?.includes(type)??false};
  });
  const latestDate=report?.items.reduce((day,i)=>i.verified_on && (!day||i.verified_on>day)?i.verified_on:day,null)??null;
  const recent=latestDate?report.items.filter(i=>i.verified_on===latestDate).sort((a,b)=>Number(b.type==='official')-Number(a.type==='official')):[];
  return {snapshot,checks,latestDate,recent};
}

export async function loadCheckRuns(base,get=fetch){
  try{
    const response=await get(new URL('./moatown-data/updates/checks.json',base),{cache:'no-cache'});
    if(!response.ok)throw new Error('업데이트 기록 조회 실패');
    const data=await response.json();
    if(data.schema_version!==1||!Array.isArray(data.runs))throw new Error('업데이트 기록 형식 오류');
    return {unavailable:false,runs:data.runs.filter(r=>/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/.test(r.checked_at??'')&&Number.isFinite(Date.parse(r.checked_at))&&Array.isArray(r.sources))
      .sort((a,b)=>Date.parse(b.checked_at)-Date.parse(a.checked_at)).slice(0,14)};
  }catch{return {unavailable:true,runs:[]};}
}

export function runSummary(run){
  const sources=run.sources.filter(s=>s&&typeof s.name==='string'&&['checked','failed'].includes(s.status));
  const checked=sources.filter(s=>s.status==='checked').length,failed=sources.length-checked;
  const changes=Number.isInteger(run.published_changes)&&run.published_changes>=0?run.published_changes:null;
  return {sources,checked,failed,changes};
}

function showRuns(container,log){
  if(!log)return;
  const first=log.runs[0];
  if(!first || log.unavailable){
    container.append(el('p',log.unavailable?'자동 확인 기록을 불러오지 못했어요.':'아직 공개된 출처 확인 기록이 없어요.','publication-note'));
    return;
  }
  const details=el('details',null,'publication-details');details.append(el('summary','최근 출처 확인 기록'));
  const kst=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  for(const run of log.runs.slice(0,7)){
    const {sources,checked,failed,changes}=runSummary(run);
    const card=el('div',null,'watch-card');
    card.append(el('strong',kst.format(new Date(run.checked_at))+' KST'),
      el('span','출처 '+checked+'곳 확인'+(failed?' · '+failed+'곳 확인 실패':'')+
        (changes===null?' · 반영 건수 미확인':' · 확인 범위에서 '+changes+'건 반영')));
    for(const source of sources){
      const label=(source.status==='checked'?'확인 · ':'실패 · ')+source.name;
      const url=/^https:\/\//.test(source.url??'')?source.url:null;
      const e=el(url?'a':'small',label);
      if(url){e.href=url;e.target='_blank';e.rel='noopener noreferrer';}
      card.append(e);
    }
    details.append(card);
  }
  container.append(details);
}

export function renderPublication(container,snapshot,report,log){
  const {checks,latestDate,recent}=publicationSummary(snapshot,report);
  const list=el('dl',null,'publication-grid');
  function row(label,value,note){
    const item=el('div');const field=el('dd');
    field.append(el('strong',value));
    if(note)field.append(el('span',note,'publication-count'));
    item.append(el('dt',label),field);list.append(item);
  }
  row('지도 기준일',koreanDate(snapshot));
  for(const feed of checks){
    const status=feed.unavailable?'조회 실패':feed.date?koreanDate(feed.date):'자료 미확인';
    row(sourceLabels[feed.type],status,feed.date?feed.count+'건 수록':null);
  }
  container.replaceChildren(list,el('p','기준일은 사이트에 자료를 반영한 날이에요. 출처별 확인 결과는 아래 기록에서 볼 수 있어요.','publication-note'));
  showRuns(container,log);
  if(recent.length){
    const details=el('details',null,'publication-details');
    details.append(el('summary','최근 원문 확인 소식 '+recent.length+'건 · '+koreanDate(latestDate)));
    const entries=el('ul');
    for(const story of recent.slice(0,8)){
      const node=el('li'),link=el('a',story.title);
      link.href='./news.html#story-'+encodeURIComponent(story.id);
      node.append(link,el('small',sourceLabels[story.type]+' · 원문 게시 '+koreanDate(story.published_on)));entries.append(node);
    }
    details.append(entries);
    if(recent.length>8){const more=el('a','사업 소식 전체 보기');more.href='./news.html';details.append(more);}
    container.append(details);
  }
}

function readWatches(){
  try{
    const data=JSON.parse(localStorage.getItem(watchStorage)??'[]');
    return Array.isArray(data)?data.filter(w=>w&&typeof w.townId==='string'&&(w.seen===null||Array.isArray(w.seen))).slice(0,80):[];
  }catch{return [];}
}

export function mountWatches(towns,zones){
  const $=id=>document.getElementById(id);
  const dialog=$('watch-dialog'),container=$('watch-results'),open=$('watch-open'),badge=$('watch-count');
  let items=[],watches=readWatches(),ready=false,error='';
  const key=(town,zone)=>zone??town;
  function find(town,zone){return watches.find(w=>key(w.townId,w.zoneId)===key(town,zone));}
  function news(w){return watchItems(items,w.townId,w.zoneId);}
  function unread(w){return w.seen===null?[]:news(w).filter(i=>!w.seen.includes(i.id));}
  function save(){try{localStorage.setItem(watchStorage,JSON.stringify(watches));error='';return true;}catch{error='브라우저 저장이 차단돼 있어요. 이 탭을 닫으면 관심 구역이 사라질 수 있어요.';return false;}}
  function refresh(){
    const total=new Set(watches.flatMap(w=>unread(w).map(i=>i.id))).size;
    badge.hidden=!total;badge.textContent=total?' '+total:'';
    open.setAttribute('aria-label',total?'관심 구역, 안 읽은 공식 소식 '+total+'건':'관심 구역');
    for(const button of document.querySelectorAll('[data-watch-town]')){
      const active=Boolean(find(button.dataset.watchTown,button.dataset.watchZone||null));
      button.setAttribute('aria-pressed',String(active));button.textContent=active?'관심 구역 저장됨':'관심 구역 저장';
    }
    if(!dialog.open)return;
    container.replaceChildren();
    if(error)container.append(el('p',error,'publication-note'));
    if(!watches.length){container.append(el('p','저장된 구역이 없어요. 지도에서 구역을 열고 ‘관심 구역 저장’을 누르세요.','watch-empty'));return;}
    if(!ready)container.append(el('p','공식 소식을 가져오지 못하면 새 소식 여부를 확인할 수 없어요.','publication-note'));
    for(const w of watches){
      const town=towns.get(w.townId),zone=zones.get(w.zoneId);
      const card=el('article',null,'watch-card'),header=el('div',null,'watch-card-head');
      const label=(zone??town)?.name??'수록 목록에서 찾을 수 없는 구역';
      const title=el(town?'a':'strong',label);
      if(town)title.href=projectUrl(town,zone).pathname;
      const fresh=unread(w),state=el('span',fresh.length?'새 공식 소식 '+fresh.length+'건':ready?'새 공식 소식 없음':'확인 중','buyer-status');
      header.append(title,state);card.append(header);
      const latest=news(w).slice(0,3);
      for(const i of latest){
        const a=el('a',i.title,'watch-story');
        a.href='./news.html#story-'+encodeURIComponent(i.id);card.append(a);
      }
      const actions=el('div',null,'watch-actions');
      if(fresh.length){
        const clear=el('button','읽음 처리');clear.type='button';
        clear.onclick=()=>{w.seen=news(w).map(i=>i.id);save();refresh();container.querySelector('a,button')?.focus();};actions.append(clear);
      }
      const remove=el('button','저장 해제');remove.type='button';remove.setAttribute('aria-label',label+' 저장 해제');
      remove.onclick=()=>{watches=watches.filter(item=>item!==w);save();refresh();(container.querySelector('button')??dialog.querySelector('button'))?.focus();};
      actions.append(remove);card.append(actions);container.append(card);
    }
  }
  open.onclick=()=>{dialog.showModal();refresh();};
  return {
    button(town,zone){
      const b=el('button',find(town.id,zone?.id)?'관심 구역 저장됨':'관심 구역 저장','watch-toggle');
      b.type='button';b.dataset.watchTown=town.id;b.dataset.watchZone=zone?.id??'';
      b.setAttribute('aria-pressed',String(Boolean(find(town.id,zone?.id))));
      b.onclick=()=>{
        const existing=find(town.id,zone?.id);
        if(existing)watches=watches.filter(w=>w!==existing);
        else if(watches.length<80)watches.unshift({townId:town.id,zoneId:zone?.id??null,seen:ready?watchItems(items,town.id,zone?.id).map(i=>i.id):null});
        else{ $('share-status').textContent='이 브라우저에서는 관심 구역을 80개까지 저장할 수 있어요.';return;}
        save();refresh();$('share-status').textContent=error;
      };
      return b;
    },
    loaded(report){
      items=report.items;ready=!report.failed.includes('official');
      if(ready&&watches.some(w=>w.seen===null)){
        for(const w of watches)if(w.seen===null)w.seen=news(w).map(i=>i.id);
        save();
      }
      refresh();
    }
  };
}
