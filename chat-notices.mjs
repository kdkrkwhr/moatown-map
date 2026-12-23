// Browser-only. Keep the server's fact/guide comparison independent of map annotations.
import {createCatalog} from './chat-core.mjs?v=baadd0263a56';
import {opinionQuestion} from './chat-guide.mjs?v=baadd0263a56';
import {sourceUrl} from './scripts/context-brief.mjs?v=baadd0263a56';
import {dayNumber} from './detail-format.mjs?v=baadd0263a56';

const compact=s=>s.normalize('NFKC').replace(/\s+/g,'');
const site=s=>typeof s==='string'?compact(s).replace(/(?:번지)?일대$/,''):'';
function sameSite(a,b){
  const left=site(a),right=site(b);
  // The map can say 화곡동 and the Gazette 화곡1동. Never drop a parcel suffix
  // or merge two different numbered neighbourhoods.
  const parent=s=>s.replace(/(?:본|[\d·]+)동/,'동');
  return Boolean(left && right) && (left===right || parent(left)===right || left===parent(right));
}
const day=s=>typeof s==='string' && /^\d{4}-\d\d-\d\d$/.test(s) && dayNumber(s)!==null;
const number=/제?((?:19|20)\d{2})[-–](\d+)호/;
const date=/((?:19|20)\d{2})(?:년|[./-])(?:(\d{1,2})(?:월|[./-])?(\d{1,2})?일?)?/;
const revision=/변경|바뀌|바뀐|바꾸|달라|개정|보정계수/;

export function noticeIntent(question){
  const q=compact(question);
  if(/시공사|시공업체|건설사|권리산정|조합설립|사업시행계획인가|정비구역지정/.test(q))return;
  if(!/관리계획|변경고시|승인고시|최초고시|사업성보정계수/.test(q) && !number.test(q) &&
     !(date.test(q) && /고시|변경|바뀌|달라/.test(q)))return;
  if(revision.test(q))return 'change';
  if(/신규|최초|원안|처음|승인고시|승인일/.test(q))return 'initial';
  if(q.includes('고시') || number.test(q))return 'notice';
}

// Separate a parcel and a year before place lookup removes whitespace.
export function noticeLocation(question){
  return question.normalize('NFKC').replace(/([동\d])\s+(?=(?:19|20)\d{2}(?:년|[./-]))/g,'$1·');
}

function period(q){
  const ref=q.match(number);
  const text=q.replace(number,'');
  const when=text.match(date);
  const md=!when && text.match(/(\d{1,2})월(?:(\d{1,2})일)?/);
  const parts=when||md;
  const key=parts?parts.slice(1).filter(Boolean).map(s=>s.padStart(2,'0')).join('-'):'';
  return {key,monthOnly:Boolean(md),ref:ref?ref[1]+'-'+ref[2]+'호':''};
}

const gazette='https://event.seoul.go.kr/snews/data/CN_MST/seoulsibo_20260520112133_47006.pdf';
const scoped=(proof,town)=>proof && (proof.source_type==null || proof.source_type==='official') && proof.type!=='media' &&
  !/press_report|media|article/.test(proof.kind??'') && proof.zone_id==null &&
  (proof.scope==null || sameSite(proof.scope,town.name)) &&
  (proof.district==null || proof.district===town.district) &&
  (proof.town_id==null || proof.town_id===town.id);

// Manually checked Seoul Gazette 4150, PDF pp. 157–160. These are shared rules,
// not a new FAR, unit count or project milestone for any individual zone.
function reviewedChange(town,n,url){
  const proof=town.field_evidence?.management_plan_notices;
  if(n.notice_kind!=='변경' || n.notice_number!=='서울특별시 고시 제2026-282호' || n.notice_date!=='2026-05-21' ||
     !scoped(proof,town) || proof.kind!=='official_management_plan_notice' ||
     proof.notice_number!==n.notice_number || proof.source_as_of!==n.notice_date ||
     proof.checked_on!==n.checked_on || sourceUrl(proof.source_url)!==url || sourceUrl(n.source_url)!==url ||
     ![157,158,159].includes(proof.pdf_page) || url!==gazette+'#page='+proof.pdf_page)return;
  return {
    summary:'임대주택 공급·인수계획에 사업성 보정계수를 적용하는 용적률 완화 기준이 새로 생겼어요. 관리지역 면적과 관계도면은 바뀌지 않았어요.',
    detail:'서울시와 해당 사업구역의 평균 공시지가를 비교해 계수를 정해요. 적용하려면 세입자 주거안정 대책을 인정받아야 해요. 임대주택 공급·인수계획은 개별 사업시행계획인가 때 확정돼요. 이 고시만으로 이곳의 실제 용적률이나 세대수가 달라졌다고 볼 수는 없어요.',
    rule:gazette+'#page=159',conditions:gazette+'#page=160'
  };
}

function noticesFor(town,snapshot){
  const notices=town.management_plan_notices;
  if(!Array.isArray(notices))return [];
  return notices.flatMap(n=>{
    if(!scoped(n,town) || !sameSite(n.site,town.name) ||
       !['변경','신규','승인'].includes(n.notice_kind) || !day(n.notice_date) || !day(n.checked_on) ||
       n.notice_date>n.checked_on || n.checked_on>snapshot ||
       typeof n.notice_number!=='string' || compact(n.notice_number).match(number)?.[1]!==n.notice_date.slice(0,4))return [];
    const url=sourceUrl(n.notice_url);
    if(!url)return [];
    return [{site:n.site,kind:n.notice_kind,number:n.notice_number,date:n.notice_date,checked:n.checked_on,
      url,review:reviewedChange(town,n,url)}];
  }).sort((a,b)=>b.date.localeCompare(a.date));
}

function selectNotice(town,answer,question,intent){
  const {key,monthOnly,ref}=period(question);
  const changes=!intent || intent==='change';
  const records=noticesFor(town,answer.snapshot);
  const matches=records.filter(n=>
    (!changes || n.kind==='변경') && (intent!=='initial' || n.kind!=='변경') &&
    n.date.slice(monthOnly?5:0).startsWith(key) && (!ref || compact(n.number).endsWith(ref)));
  if(!intent && !matches.length)return;
  const latest=matches[0];
  return {town:town.name,request:[key,ref,changes?'변경고시':intent==='initial'?'최초 승인고시':'관리계획 고시'].filter(Boolean).join(' '),
    record:latest,hasEarlier:matches.some(n=>n.date!==latest.date),
    olderChange:latest?.kind==='변경' && latest!==records.find(n=>n.kind==='변경')};
}

export function createMapCatalog(data){
  const prepare=createCatalog(data);
  return input=>{
    const answer=prepare(input);
    if(answer.error || !input.explain || !answer.townId)return answer;
    const q=compact(input.question),intent=noticeIntent(q);
    const stage=!answer.zoneId && answer.entries.some(e=>e.topic==='stage');
    if(!intent && !stage)return answer;
    const town=data.towns.find(t=>t.id===answer.townId);
    const plan=selectNotice(town,answer,q,intent);
    if(!plan)return answer;
    const simpleStage=stage && /단계|어디까지|진행상황|추진상황|진척|현재상태/.test(q) &&
      !/다음|이후|절차|순서|왜|의미|방법|조건|일정|기간|전망|앞으로|어떻게될/.test(q);
    const forecast=opinionQuestion(q.replace(/보여줘|보여주세요|언제였|언제나왔|언제고시됐/g,'')) || /전망|향후|앞으로|다음단계/.test(q);
    const general=/절차|순서|방법|무슨뜻|의미|필요한서류/.test(q) ||
      (/무엇인가|뭔가/.test(q) && !/내용|변경점|차이|달라진|바뀐/.test(q) && !date.test(q) && !number.test(q));
    if((intent || simpleStage) && !forecast && !general && answer.entries.every(e=>e.topic==='stage')){
      const {guide,...local}=answer;
      return {...local,localOnly:true,plan,entries:intent?[]:answer.entries};
    }
    return {...answer,plan};
  };
}
