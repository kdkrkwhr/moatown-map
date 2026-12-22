import {dayNumber} from '../detail-format.mjs?v=d21a4fd2d7f9';

const text=value=>typeof value==='string'?value.trim():'';
const day=value=>dayNumber(value)!==null && !value.includes('.')?value:null;
const officialHosts=new Set(['www.nowon.kr','www.lh.or.kr','www.gangseo.seoul.kr',
  'mas.smc.seoul.kr','dongjak.eminwon.seoul.kr','dart.fss.or.kr']);

export function sourceUrl(value,official=true){
  if(!/^https:\/\/[^\s\\]+$/i.test(text(value)) || !URL.canParse(value))return null;
  const url=new URL(value);
  if(url.username || url.password || url.port)return null;
  if(official && !url.hostname.endsWith('.go.kr') && !officialHosts.has(url.hostname))return null;
  return url.href;
}

// Do not promote a display fallback, an investigation note or a related story to a stage.
function stageFact(town,zone){
  const record=zone??town,key=zone?'stage':'management_plan_stage';
  const value=text(record[key]);
  if(!value || /미확인|미고시|확인 중|자료 없음|정보 없음|알 수 없음|^[-—]$/.test(value))return null;
  let proof=record.field_evidence?.[key];
  if(!proof && !zone && value==='관리계획 승인고시' && text(record.name)){
    const originals=(record.management_plan_notices??[]).filter(n=>n.site===record.name && n.notice_kind==='신규');
    if(originals.length===1){
      const n=originals[0];
      proof={source_url:n.notice_url,source_as_of:n.notice_date,checked_on:n.checked_on};
    }
  }
  const url=sourceUrl(proof?.source_url),checked=day(proof?.checked_on);
  if(!url || !checked || proof.source_type==='media' || /press_report|media|article/.test(proof.kind??''))return null;
  if(proof.town_id!=null && proof.town_id!==town.id || proof.zone_id!=null && proof.zone_id!==zone?.id)return null;
  const scope=text(proof.scope);
  if(!zone && scope && scope!==town.name)return null;
  const date=proof.source_as_of;
  const asOf=/^\d{4}-(0[1-9]|1[0-2])$/.test(date)?date:day(date);
  if(asOf && asOf>checked)return null;
  return {value,source_url:url,source_as_of:asOf,checked_on:checked,scope:scope||undefined};
}

function stories(feed,type){
  if(feed.source_type!==type || !Array.isArray(feed.items))throw Error(type+' 소식 형식 확인 필요');
  return feed.items.filter(item=>text(item?.id) && text(item.title) && day(item.published_on) &&
    day(item.verified_on) && item.published_on<=item.verified_on && sourceUrl(item.url,type==='official'))
    .sort((a,b)=>b.published_on.localeCompare(a.published_on));
}

function story(item){
  if(!item)return null;
  const {id,title,url,published_on,verified_on}=item;
  return {id,title,source_url:url,published_on,verified_on};
}

// Read only the site's own static templates. The footer binds review dates to topic IDs.
function plain(value){
  const entities={amp:'&',lt:'<',gt:'>',quot:'"','#39':"'"};
  return text(value).replace(/<[^>]+>/g,'').replace(/&(amp|lt|gt|quot|#39);/g,(_,key)=>entities[key]);
}

function topics(html,url){
  const dates=new Map();
  for(const [,date,ids] of html.matchAll(/<time datetime="([^"]*)" data-topics="([^"]+)">/g)){
    for(const id of ids.split(' '))dates.set(id,day(date));
  }
  const groups=html.matchAll(/<h2 class="qa-group" id="([\w-]+)">([^<]+)<\/h2>\s*<details>([\s\S]*?)<\/details>/g);
  return Array.from(groups,([,id,topic,body])=>{
    const reference=body.match(/<p class="qa-source">.*?<\/a>/s)?.[0]??'';
    return {
      topic,section_url:url.href+'#'+id,checked_on:dates.get(id)??null,
      question:plain(body.match(/<summary>(.*?)<\/summary>/s)?.[1]),
      excerpt:plain(body.match(/<div class="qa-answer">\s*<p>(.*?)<\/p>/s)?.[1]),
      source_label:plain(reference),source_url:sourceUrl(plain(reference.match(/href="([^"]+)"/)?.[1]))
    };
  });
}

// A check run describes the map's publication log. Its time never verifies an individual fact.
function latestCheck(checks,source_url){
  if(checks?.schema_version!==1 || !Array.isArray(checks.runs))return null;
  const run=checks.runs.filter(r=>/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/.test(r?.checked_at) &&
    day(r.checked_at.slice(0,10)) && Number.isFinite(Date.parse(r.checked_at)) && Array.isArray(r.sources))
    .sort((a,b)=>Date.parse(b.checked_at)-Date.parse(a.checked_at))[0];
  if(!run)return null;
  const {checked_at,sources,published_changes}=run;
  const count=status=>sources.filter(s=>text(s?.name) && s.status===status).length;
  return {source_url,checked_at,sources_checked:count('checked'),sources_failed:count('failed'),
    published_changes:Number.isInteger(published_changes) && published_changes>=0?published_changes:null};
}

export function briefBuilder({manifest,towns,zones,official,media,checks}){
  const posts=stories(official,'official'),reports=stories(media,'media');
  const snapshot={snapshot_date:day(manifest.snapshot_date),coverage:manifest.coverage?.status??null};
  return function brief(url,html,town,zone){
    const page={version:1,page_url:url.href};
    const dataUrl=file=>new URL('/moatown-data/'+file,url).href;
    if(!town){
      page.title=plain(html.match(/<title>(.*?)<\/title>/s)?.[1]);
      page.summary=plain(html.match(/<meta name="description" content="([^"]+)"/)?.[1]);
      if(url.pathname==='/qa.html')return {...page,type:'qa',topics:topics(html,url)};
      if(url.pathname==='/news.html'){
        const feed=(type,input,items)=>({source_url:dataUrl('news/'+type+'.json'),collected_on:day(input.collected_on),latest:story(items[0])});
        return {...page,type:'news',official:feed('official',official,posts),media:feed('media',media,reports)};
      }
      return {...page,type:'map',...snapshot,source_url:dataUrl('latest.json'),town_count:towns.length,zone_count:zones.length,
        limitations:manifest.coverage?.limitations??[],latest_check:latestCheck(checks,dataUrl('updates/checks.json'))};
    }
    const title=[town.district,town.name,zone?.name].map(text).filter(Boolean).join(' · ');
    const stage=stageFact(town,zone);
    const label=zone?'사업 추진 단계':'관리계획 단계';
    const summary=stage?label+'는 ‘'+stage.value+'’입니다.':'공식 자료로 '+label+'를 확인하기 어렵습니다.';
    const recent=posts.find(item=>item.classification==='project' && item.related_sites?.some(s=>
      s.town_id===town.id && (s.zone_id??null)===(zone?.id??null)));
    return {...page,type:zone?'zone':'town',title,summary,
      town_id:town.id,zone_id:zone?.id,...snapshot,source_url:dataUrl(zone?manifest.files.zones:manifest.files.towns),
      stage,recent_official:story(recent)};
  };
}
