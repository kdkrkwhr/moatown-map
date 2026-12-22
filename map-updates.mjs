import {projectUrl} from './project-url.mjs?v=d21a4fd2d7f9';
import {sourceLabels} from './news.mjs?v=d21a4fd2d7f9';
import {dayNumber} from './detail-format.mjs?v=d21a4fd2d7f9';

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
  const byId=new Map();
  for(const item of items){
    if(item.type==='official' && item.related_sites?.some(x=>x.town_id===townId && (!zoneId || x.zone_id===zoneId)))byId.set(item.id,item);
  }
  const date=item=>validDay(item.verified_on)?item.verified_on:item.published_on;
  return [...byId.values()].sort((a,b)=>date(b).localeCompare(date(a))||b.published_on.localeCompare(a.published_on));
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

const sameSite=(w,townId,zoneId)=>w.townId===townId && (w.zoneId??null)===(zoneId??null);
const validId=id=>typeof id==='string' && /^[\w-]+$/.test(id);
const validStage=value=>typeof value==='string' && value.trim() && !/미확인|미고시|확인 중|자료 없음|정보 없음|알 수 없음|^[-—]$/.test(value.trim());
const validDay=value=>dayNumber(value)!==null && !value.includes('.');
const checkedLabel=value=>validDay(value)?'확인일 '+koreanDate(value):'확인일 미확인';
const savedTime=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',dateStyle:'short',timeStyle:'short'});

function officialFeedReady(report){
  if(!Array.isArray(report?.failed) || report.failed.includes('official') || !Array.isArray(report.items))return false;
  // Do not persist broken feed IDs into an otherwise readable watch list.
  return report.items.every(item=>{
    if(item?.type==='media')return true;
    if(item?.type!=='official' || !validId(item.id) || !validDay(item.published_on))return false;
    return Array.isArray(item.related_sites) && item.related_sites.every(s=>validId(s?.town_id) && (s.zone_id==null || validId(s.zone_id)));
  });
}

// Stage evidence includes press articles, even under "published_project_record".
function officialUrl(value){
  if(typeof value!=='string')return null;
  let url;
  try{url=new URL(value);}catch{return null;}
  if(url.protocol!=='https:' || url.username || url.password || url.port)return null;
  const host=url.hostname;
  return host.endsWith('.go.kr') || ['www.nowon.kr','www.lh.or.kr','www.gangseo.seoul.kr',
    'mas.smc.seoul.kr','dongjak.eminwon.seoul.kr','dart.fss.or.kr'].includes(host)?url.href:null;
}

function stageAtSite(w,towns,zones){
  const town=towns.get(w.townId),zone=w.zoneId?zones.get(w.zoneId):null;
  if(town?.id!==w.townId || (w.zoneId && (zone?.id!==w.zoneId || zone.town_id!==w.townId))){
    return {reason:'수록 목록에서 해당 ID를 확인할 수 없어요. 사업 취소 여부는 미확인입니다.'};
  }
  const site={town,zone},key=zone?'stage':'management_plan_stage',record=zone??town;
  const value=record[key];
  let evidence=record.field_evidence?.[key];
  // A single original approval for this exact site can substantiate an explicit approval value.
  if(!zone && value==='관리계획 승인고시' && !evidence && town.name && Array.isArray(town.management_plan_notices)){
    const originals=town.management_plan_notices.filter(n=>n?.notice_kind==='신규' && n.site===town.name);
    if(originals.length===1)evidence={source_url:originals[0].notice_url,checked_on:originals[0].checked_on};
  }
  const source=officialUrl(evidence?.source_url),checkedOn=evidence?.checked_on;
  if(!validStage(value))return {...site,reason:'단계 자료 미확인 · '+checkedLabel(checkedOn)};
  if(!source || evidence.source_type==='media' || /press_report|media|article/.test(evidence.kind??'')){
    return {...site,reason:'단계의 공식 원문 미확인 · '+checkedLabel(checkedOn)};
  }
  if(!validDay(checkedOn))return {...site,source,reason:'확인일 미확인'};
  const stage={townId:w.townId,zoneId:w.zoneId??null,value:value.trim(),source,checkedOn};
  if(w.baseline && checkedOn<w.baseline.checkedOn)return {...site,reason:'현재 자료의 확인일이 저장한 근거보다 이전이에요.'};
  return {...site,stage};
}

function validBaseline(b,w){
  return b && sameSite(b,w.townId,w.zoneId) && validStage(b.value) && officialUrl(b.source) &&
    validDay(b.checkedOn) && typeof b.savedAt==='string' && Number.isFinite(Date.parse(b.savedAt)) &&
    new Date(b.savedAt).toISOString()===b.savedAt;
}

function readWatches(){
  let raw;
  try{raw=localStorage.getItem(watchStorage);}
  catch{return {watches:[],error:'브라우저 저장소 접근이 차단돼 관심 구역을 불러올 수 없어요.'};}
  const damaged='저장된 관심 구역 자료가 손상돼 확인과 저장을 중단했어요. 기존 자료는 유지됩니다.';
  let data;
  try{data=JSON.parse(raw??'[]');}catch{return {watches:[],error:damaged};}
  if(!Array.isArray(data))return {watches:[],error:damaged};
  const watches=[];
  for(const w of data){
    if(watches.length===80)break;
    if(!validId(w?.townId) || (w.zoneId!=null && !validId(w.zoneId)) ||
       !(w.seen===null || Array.isArray(w.seen) && w.seen.every(validId)) ||
       watches.some(x=>sameSite(x,w.townId,w.zoneId)))continue;
    watches.push(w);
  }
  const error=watches.length!==data.length || watches.some(w=>'baseline' in w && !validBaseline(w.baseline,w))?damaged:'';
  return {watches,raw,error};
}

function originalLink(url,label){
  const link=el('a',label);
  link.href=url;link.target='_blank';link.rel='noopener noreferrer';
  return link;
}
function stageSource(title,stage){
  const line=el('div',null,'watch-source');
  line.append(originalLink(stage.source,title+' 원문 ↗'),el('span',checkedLabel(stage.checkedOn)));
  return line;
}

function renderStage(card,w,site,{blocked,writeError,first,partial,confirm}){
  const area=el('section',null,'watch-stage'),previous=w.baseline,current=site.stage;
  card.append(area);
  area.append(el('h3',w.zoneId?'사업 추진 단계':'관리계획 단계'));
  if(previous)area.append(el('small','비교 기준 저장 · '+savedTime.format(new Date(previous.savedAt)).replaceAll('-','.')+' KST'));
  const reason=site.reason||blocked;
  if(reason || !current || !previous){
    area.append(el('p','비교 불가 · '+(reason||writeError||'저장된 기준 미확인'),'watch-notice'));
    if(site.source)area.append(originalLink(site.source,'단계 원문 ↗'));
    return;
  }
  const changed=previous.value!==current.value;
  const evidenceChanged=previous.source!==current.source || previous.checkedOn!==current.checkedOn;
  if(writeError){
    area.append(el('p','저장 실패 · 마지막으로 저장된 기준을 유지했어요.','watch-notice'));
  }else if(first){
    area.append(el('p','이전 기준 없음 · 현재 단계를 처음 저장했어요.'));
  }else if(!changed){
    area.append(el('p',partial?'비교 제한 · 수록된 단계만 동일해요.':'단계 변경 없음'));
  }
  const value=el('strong',null,changed?'watch-difference':'watch-value');
  if(changed)value.append(el('span',previous.value),el('span','→'),el('span',current.value));
  else value.textContent=current.value;
  area.append(value);
  if(changed || evidenceChanged)area.append(stageSource('이전',previous));
  area.append(stageSource('현재',current));
  if(changed || evidenceChanged){
    const button=el('button','변화 확인 및 기준 갱신','watch-confirm');
    button.type='button';button.onclick=confirm;
    area.append(button);
  }
}

function renderStories(card,stories,fresh,ready){
  const section=el('section',null,'watch-news');
  const state=!ready?'공식 소식 확인 불가':fresh.length?'새 공식 소식 '+fresh.length+'건':'새 공식 소식 없음';
  section.append(el('h3',state));
  const unread=new Set(fresh.map(i=>i.id));
  const ordered=[...fresh,...stories.filter(i=>!unread.has(i.id))];
  const more=el('details');
  if(fresh.length>3)more.append(el('summary','새 소식 '+(fresh.length-3)+'건 더 보기'));
  for(const [index,item] of ordered.slice(0,Math.max(3,fresh.length)).entries()){
    const row=el('div',null,'watch-story');
    const link=el('a',item.title);
    link.href='./news.html#story-'+encodeURIComponent(item.id);
    if(unread.has(item.id))row.append(el('span','새 소식','watch-new'));
    const info=el('div',null,'watch-source');
    const url=officialUrl(item.url),original=url?originalLink(url,'원문 ↗'):el('span','원문 미확인');
    if(url)original.setAttribute('aria-label',item.title+' 원문');
    info.append(original,
      el('span','게시일 '+koreanDate(item.published_on)),el('span',checkedLabel(item.verified_on)));
    row.append(link,info);
    (index<3?section:more).append(row);
  }
  if(fresh.length>3)section.append(more);
  card.append(section);
}

export function mountWatches(towns,zones,coverage){
  const $=id=>document.getElementById(id);
  const dialog=$('watch-dialog'),container=$('watch-results'),open=$('watch-open'),badge=$('watch-count');
  const stored=readWatches(),firstBaselines=new WeakSet();
  let {watches,raw}=stored;
  let items=[],ready=false,feedError='공식 소식을 불러오는 중이에요.',writeError='';
  const partial=coverage?.status==='partial';
  const coverageError=(!partial && coverage?.status!=='complete') ||
    (coverage.town_records!=null && coverage.town_records!==towns.size) ||
    (coverage.zone_records!=null && coverage.zone_records!==zones.size)?'지도 수록 범위를 확인할 수 없어요.':'';
  const find=(town,zone)=>watches.find(w=>sameSite(w,town,zone));
  const news=w=>watchItems(items,w.townId,w.zoneId);
  const unread=(w,stories)=>w.seen===null?[]:stories.filter(i=>!w.seen.includes(i.id));
  const baseline=stage=>({...stage,savedAt:new Date().toISOString()});

  // Initialisation is the only automatic write. Never replace a previously saved stage here.
  function initialise(w){
    if(!ready)return w;
    const next=w.seen===null?{...w,seen:news(w).map(i=>i.id)}:w;
    if(next.baseline || coverageError)return next;
    const {stage}=stageAtSite(w,towns,zones);
    if(!stage)return next;
    const initial=baseline(stage);
    firstBaselines.add(initial);
    return {...next,baseline:initial};
  }
  function save(next){
    if(stored.error)return false;
    try{
      if(localStorage.getItem(watchStorage)!==raw){
        stored.error='저장 목록이 달라졌어요. 새로고침 후 다시 확인하세요.';
        return false;
      }
      const data=JSON.stringify(next);
      localStorage.setItem(watchStorage,data);
      raw=data;watches=next;writeError='';
      return true;
    }catch{
      writeError='저장 실패 · 브라우저 저장 권한과 남은 공간을 확인하세요. 기존 기준은 유지됩니다.';
      return false;
    }
  }
  function edit(w,next,message){
    const index=watches.indexOf(w);
    const saved=save(next?watches.map(x=>x===w?next:x):watches.filter(x=>x!==w));
    refresh(index,saved?message:'');
  }
  function refresh(focusIndex,message=''){
    const rows=watches.map(w=>{
      const stories=news(w);
      return {w,stories,fresh:unread(w,stories)};
    });
    const total=new Set(rows.flatMap(row=>row.fresh.map(i=>i.id))).size;
    badge.hidden=!total;badge.textContent=total?' '+total:'';
    open.setAttribute('aria-label',total?'관심 구역, 안 읽은 공식 소식 '+total+'건':'관심 구역');
    for(const button of document.querySelectorAll('[data-watch-town]')){
      const active=Boolean(find(button.dataset.watchTown,button.dataset.watchZone||null));
      button.setAttribute('aria-pressed',String(active));button.textContent=active?'관심 구역 저장됨':'관심 구역 저장';
    }
    if(!dialog.open)return;
    const error=stored.error||writeError;
    $('watch-status').textContent=error||message;
    container.replaceChildren();
    if(!watches.length){
      if(!stored.error)container.append(el('p','저장된 구역이 없어요. 지도에서 구역을 열고 ‘관심 구역 저장’을 누르세요.','watch-empty'));
      if(focusIndex!=null)dialog.querySelector('button').focus();
      return;
    }
    if(partial)container.append(el('p','일부 자료만 수록돼 있어요. 공식 근거가 있는 단계만 비교하며, 중간 변동은 빠질 수 있어요.','watch-notice'));
    if(feedError)container.append(el('p',feedError,'watch-notice'));
    const cards=[];
    for(const {w,stories,fresh} of rows){
      // Never use a damaged saved value or URL, even for display.
      const safe=stored.error?{...w,baseline:null}:w;
      const site=stageAtSite(safe,towns,zones),{town,zone}=site;
      const card=el('article',null,'watch-card'),header=el('div',null,'watch-card-head');
      card.tabIndex=-1;
      const label=town?[town.name,zone?.name].filter(Boolean).join(' · '):[w.townId,w.zoneId].filter(Boolean).join(' / ');
      card.setAttribute('aria-label',label);
      const title=el(town?'a':'strong',label);
      if(town)title.href=projectUrl(town,zone).pathname;
      header.append(title);card.append(header);
      renderStage(card,safe,site,{
        blocked:stored.error||coverageError||feedError,writeError,partial,first:firstBaselines.has(w.baseline),
        confirm:()=>edit(w,{...w,baseline:baseline(site.stage)},'현재 단계로 비교 기준을 갱신했어요.')
      });
      renderStories(card,stories,fresh,ready && w.seen!==null && Boolean(town || fresh.length));
      const actions=el('div',null,'watch-actions');
      if(fresh.length){
        const clear=el('button','소식 읽음 처리');clear.type='button';
        clear.onclick=()=>edit(w,{...w,seen:stories.map(i=>i.id)},'공식 소식을 읽음 처리했어요.');
        actions.append(clear);
      }
      const remove=el('button','저장 해제');remove.type='button';remove.setAttribute('aria-label',label+' 저장 해제');
      remove.onclick=()=>edit(w,null,'관심 구역 저장을 해제했어요.');
      actions.append(remove);card.append(actions);container.append(card);cards.push(card);
    }
    if(focusIndex!=null)cards[Math.min(focusIndex,cards.length-1)].focus();
  }
  open.disabled=false;
  open.onclick=()=>{dialog.showModal();refresh();};
  return {
    button(town,zone){
      const active=Boolean(find(town.id,zone?.id));
      const b=el('button',active?'관심 구역 저장됨':'관심 구역 저장','watch-toggle');
      b.type='button';b.dataset.watchTown=town.id;b.dataset.watchZone=zone?.id??'';
      b.setAttribute('aria-pressed',String(active));
      b.onclick=()=>{
        const existing=find(town.id,zone?.id);
        if(existing)save(watches.filter(w=>w!==existing));
        else if(watches.length<80)save([initialise({townId:town.id,zoneId:zone?.id??null,seen:null}),...watches]);
        else{ $('share-status').textContent='이 브라우저에서는 관심 구역을 80개까지 저장할 수 있어요.';return;}
        refresh();$('share-status').textContent=stored.error||writeError;
      };
      return b;
    },
    loaded(report){
      ready=officialFeedReady(report);
      feedError=ready?'':'공식 소식을 불러오지 못해 새 소식과 단계 변화를 확인할 수 없어요.';
      items=ready?report.items:[];
      if(ready && !stored.error){
        const next=watches.map(initialise);
        if(next.some((w,i)=>w!==watches[i]))save(next);
      }
      refresh();
    }
  };
}
