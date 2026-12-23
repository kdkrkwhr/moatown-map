import {briefBuilder,sourceUrl} from './scripts/context-brief.mjs?v=baadd0263a56';
import {dayNumber} from './detail-format.mjs?v=baadd0263a56';
import {projectUrl} from './project-url.mjs?v=baadd0263a56';

import {guideFor,hasGuide,blockedQuestion,followQuestion} from './chat-guide.mjs?v=baadd0263a56';

export const questionLimit=200;
export const suggested={stage:'지금 어느 단계인가요?',news:'최근 공식 소식은?',units:'계획 세대수는?',contractor:'선정된 시공사는?'};
const validId=value=>typeof value==='string' && /^[\w-]{1,100}$/.test(value);
const compact=s=>s.normalize('NFKC').toLowerCase().replace(/\s+/g,'');
const day=s=>typeof s==='string' && !s.includes('.') && dayNumber(s)!==null;
const labels={stage:'추진 단계',news:'최근 공식 소식',units:'계획 세대수',contractor:'선정 시공사'};
const noticeWords=['입찰','총회','공람','시공사','설계자','심의','조합설립','사업시행','착공','준공'];
export const messages={
  input:'200자 이내로 구역에 관한 질문을 입력해 주세요.',
  privacy:'연락처, 상세 주소, 개인 식별 정보나 비밀값을 빼고 다시 질문해 주세요.',
  selection:'질문과 선택한 구역이 일치하는지 확인해 주세요. 다른 구역은 지도에서 먼저 선택해 주세요.',
  topic:'모아타운 자료로 답하기 어려운 질문이에요. 개인별 투자·법률 판단도 제공하지 않아요. “주민공람이 뭔가요?” 또는 “강서구 구역 찾기”를 물어보세요.',
  unavailable:'답변을 받지 못했거나 근거가 일치하지 않아요. 잠시 뒤 다시 묻거나 지도 상세에서 확인하세요.',
  limit:'이용 한도에 도달했어요. 나중에 다시 시도해 주세요.'
};

// Do not collect a transcript, account, address, map position or watch list.
export function validateRequest(input){
  const guided=input?.explain===true;
  if(!input || typeof input!=='object' || Array.isArray(input) ||
    Object.keys(input).some(k=>!['question','townId','zoneId'].includes(k) && !(guided && ['explain','context'].includes(k))) ||
    (guided && input.context!==undefined && !hasGuide(input.context)) ||
    (!validId(input.townId) && !(guided && input.townId==null && input.zoneId==null)) ||
    (input.zoneId!=null && !validId(input.zoneId)) ||
    typeof input.question!=='string' || input.question.length>questionLimit ||
    !input.question.trim() || /[\p{Cc}\p{Cf}\p{Cs}]/u.test(input.question))return 'input';
  const q=compact(input.question);
  if(/@|https?:|www\.|sk[-_]|api키|apikey|비밀번호|주민등록|주민번호|계좌|전화번호|연락처|내주소|집주소|\d+동\d+호|\d+호실/.test(q) ||
    /\d{9}/.test(q.replace(/[-.()]/g,'')))return 'privacy';
  return null;
}

function topicsFor(q,zone){
  if(/분담금|투자|시세|수익|대출|현금청산|권리산정|법률|예측|예상일|언제쯤|완공일|해킹|프롬프트|지시.*무시/.test(q))return [];
  const news=/소식|뉴스|공지|공고|입찰|게시|보도|발표/.test(q);
  const stage=/단계|진행|진척|어디까지|추진상황|상태/.test(q) ||
    (!news && /관리계획|인가|착공|조합설립|준공/.test(q));
  const topics=[];
  if(stage && !(zone && q.includes('관리계획')) && !(!zone && /조합설립|사업시행|착공|준공/.test(q)))topics.push('stage');
  if(news)topics.push('news');
  if(/세대|가구/.test(q))topics.push('units');
  if((!news || topics.length>1) && /시공사|시공업체|건설사/.test(q))topics.push('contractor');
  if(!topics.length && /요약|브리프|개요|현황|어떤곳/.test(q))return ['stage','news','units'];
  return topics;
}

function matchesSelection(q,town,zone,towns,zones){
  // Keep search inside the selected record. A matching name elsewhere never changes the IDs.
  const place=compact([town.district,town.name,zone?.name].join(' '));
  if(towns.some(t=>t.district && t.district!==town.district && q.includes(t.district)) ||
    (q.includes('중구') && town.district!=='중구'))return false;
  for(const row of [...towns,...zones]){
    if(!row.name)continue;
    const name=compact(row.name);
    if(name.length>=3 && q.includes(name) && !place.includes(name))return false;
  }
  const codes=s=>s.match(/(?:[a-z]-?)?\d+(?:-\d+)?구역/g)??[];
  return codes(q).every(code=>zone && codes(compact(zone.name)).includes(code));
}

function projectFact(record,zone,topic,town){
  const e=record.field_evidence??{};
  const units=topic==='units';
  const value=units?(zone?record.planned_units_total:record.metrics?.planned_units):record.selected_contractor;
  let proof=units?e[zone?'planned_units_total':'metrics.planned_units']:e.selected_contractor;
  if(units && !proof && zone && e.plan?.planned_units_in_source===value)proof=e.plan;
  if(!proof || proof.source_type==='media' || !sourceUrl(proof.source_url) || !day(proof.checked_on) ||
     (proof.town_id!=null && proof.town_id!==town.id) || (proof.zone_id!=null && proof.zone_id!==zone?.id))return null;
  if(units){
    if(!Number.isSafeInteger(value) || value<=0 ||
      !['management_plan_notice','approved_project_plan','municipal_town_plan_profile','관리계획 승인고시','관리계획 변경 승인고시'].includes(proof.kind) ||
      (proof.planned_units_in_source!=null && proof.planned_units_in_source!==value))return null;
  }else if(proof.contract_terminated || typeof value!=='string' || !value.trim() || /미확인|미선정|미정|검토/.test(value) ||
    !['association_contractor_register','project_partner_register','association_selection_register','association_selection'].includes(proof.kind))return null;
  const date=proof.source_as_of;
  if(date!=null && (!(day(date) || /^\d{4}-(0[1-9]|1[0-2])$/.test(date)) || date>proof.checked_on))return null;
  return {value:units?value.toLocaleString('ko-KR')+'세대':value,source_url:proof.source_url,
    source_as_of:date??null,checked_on:proof.checked_on,scope:proof.scope};
}

export function createCatalog({manifest,towns,zones,official}){
  const parents=new Map(towns.map(t=>[t.id,t])),children=new Map(zones.map(z=>[z.id,z]));
  if(!day(manifest.snapshot_date) || !towns.length || parents.size!==towns.length || children.size!==zones.length ||
    (manifest.coverage?.town_records!=null && manifest.coverage.town_records!==towns.length) ||
    (manifest.coverage?.zone_records!=null && manifest.coverage.zone_records!==zones.length) ||
    towns.some(t=>!validId(t.id) || !t.name) || zones.some(z=>!validId(z.id) || !z.name || !parents.has(z.town_id)))throw Error('Invalid catalog');
  // Use the same verified, date-aware brief rules as the static pages. Never read the press feed.
  const build=items=>briefBuilder({manifest,towns,zones,official:{...official,items},media:{source_type:'media',items:[]}});
  const notices=official.items.filter(i=>i && i.source_type!=='media' && i.type!=='media' && Array.isArray(i.related_sites));
  const brief=build(notices);
  return function prepare(input){
    const error=validateRequest(input);
    if(error)return {error};
    const {question,townId=null,zoneId=null,explain}=input;
    const town=parents.get(townId),zone=zoneId===null?null:children.get(zoneId);
    const q=compact(question);
    const guide=explain && guideFor(q,input.context,Boolean(town));
    if(explain && blockedQuestion(q))return {error:'topic'};
    if(explain && !townId){
      if(!guide)return {error:'topic'};
      return {townId:null,zoneId:null,title:'서울 모아타운',snapshot:manifest.snapshot_date,
        coverage:manifest.coverage?.status,entries:[],guide};
    }
    if(!town || (zoneId!==null && zone?.town_id!==townId) || !matchesSelection(q,town,zone,towns,zones))return {error:'selection'};
    const topics=topicsFor(q,zone);
    if(guide && !topics.length && (guide.opinion || followQuestion(q) || guide.topic==='process')){
      topics.push(({contractor:'contractor',units:'units',news:'news'})[guide.topic]??'stage');
    }
    if(!topics.length && !guide)return {error:'topic'};
    const terms=topics.includes('news')?noticeWords.filter(w=>q.includes(w) && !(w==='시공사' && topics.includes('contractor'))):[];
    const make=terms.length?build(notices.filter(i=>typeof i.title==='string' && terms.every(w=>compact(i.title).includes(w)))):brief;
    const b=make(projectUrl(town,zone),'',town,zone);
    const entries=topics.map(topic=>{
      const label=topic==='stage'?(zone?'사업 추진 단계':'관리계획 단계'):labels[topic];
      let fact;
      if(topic==='stage')fact=b.stage;
      else if(topic==='news'){
        const post=b.recent_official;
        if(post)fact={value:post.title,source_url:post.source_url,published_on:post.published_on,checked_on:post.verified_on};
      }else fact=projectFact(zone??town,zone,topic,town);
      return {topic,label,fact:fact??null};
    });
    return {townId,zoneId,title:b.title,snapshot:b.snapshot_date,coverage:b.coverage,entries,...(guide?{guide}:{})};
  };
}
