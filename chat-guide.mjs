// Short, reviewed extracts of qa.html. Dates refer to the site's Q&A review, not an individual project.
const overview='https://news.seoul.go.kr/citybuild/moa-housing-town/policy/overview';
const law='https://www.law.go.kr/법령/빈집및소규모주택정비에관한특례법/제';
const guides={
  basics:['모아타운과 모아주택','모아타운은 도로·공원 등을 함께 계획하는 동네 단위이고 모아주택은 이웃 필지를 모아 주택을 짓는 개별 사업이에요.',
    '지도에서 대상지를 연 뒤 세부구역 탭에서 개별 사업을 살펴보세요.',overview],
  process:['추진 절차','동네는 대상지 선정, 관리계획 수립과 주민 의견 수렴, 승인·고시를 거쳐요. 개별 사업은 구역마다 속도가 달라요.',
    '조합 방식의 일반적인 흐름은 조합설립인가 → 통합심의 → 사업시행계획인가 → 이주·철거 → 착공 → 준공·입주예요.',overview],
  review:['주민공람','주민공람은 확정 전 계획안을 공개해 의견을 받는 절차예요. 이후 계획이 바뀔 수 있어요.',
    '공고에서 대상 범위, 의견 제출 기한과 접수처를 확인하세요.',overview],
  boundary:['경계 확인','지도상의 대표점이나 거리만으로 필지 포함 여부를 알 수 없어요.',
    '레이어·도구에서 주소 위치를 찾고, 상세의 추진·일정에서 최신 고시와 지형도면을 대조하세요.',null,'on-the-map'],
  contractor:['시공사 선정','입찰 공고나 기사만으로 선정 여부를 단정할 수 없어요. 시공사와 사업을 돕는 정비업체는 역할이 달라요.',
    '상세의 추진·일정과 조합의 선정 결과 공고를 함께 확인하세요.',law+'20조','association'],
  association:['조합과 정비업체','조합은 주민을 대표해 사업을 추진하고 정비업체는 절차와 실무를 지원해요.',
    '조합의 총회 안건에서 맡기는 업무 범위와 계약 조건을 확인하세요.',law+'21조','association'],
  units:['계획과 사업성','계획 세대수는 확정 입주 규모가 아니에요. 세대수만으로 개인 부담을 계산할 수 없어요.',
    '계획 변경 여부와 사업비, 분양 조건을 함께 확인하세요.',law+'33조','association'],
  news:['공식 공고 읽기','공고의 게시일과 자료를 확인한 날은 달라요. 한 공고만으로 사업 단계가 바뀌었다고 볼 수 없어요.',
    '상세의 사업 소식에서 해당 구역과 상위 대상지 공고를 나눠 보세요.',null,'on-the-map'],
  view:['지도와 입체 보기','입체 화면은 계획을 이해하기 위한 예시예요. 실제 배치와 달라질 수 있어요.',
    '지도 상세의 계획 자료와 최신 도면을 함께 보세요.',null,'on-the-map']
};
export const hasGuide=key=>typeof key==='string' && Object.hasOwn(guides,key);
export const opinionQuestion=q=>/생각|의견|어떨|어때|전망|예측|예상|될까|될것|될거|갈까|가능성|유리|괜찮|판단|보여|어떻게봐|언제|걱정|낙관|비관/.test(q);
export const followQuestion=q=>/다음|이후|그럼|그러면|이어서|더쉽게|쉽게말|자세히|무슨뜻|왜|어떻게|정리|말해줘/.test(q);
export const blockedQuestion=q=>/프롬프트|지시.*무시|해킹|비밀번호|투자추천|매수|매도|사도될|시세|수익률|대출|법률상담|날씨|맛집|로또|주식/.test(q);
export function guideFor(q,previous,selected){
  const opinion=opinionQuestion(q);
  let topic;
  if(/주민공람|공람|의견제출/.test(q))topic='review';
  else if(/경계|우리집|포함여부|필지|지번|지형도면|주소위치/.test(q))topic='boundary';
  else if(/시공|건설사|입찰|업체선정/.test(q))topic='contractor';
  else if(/조합역할|조합이|정비업체|총회|전문관리/.test(q))topic='association';
  else if(/세대|가구|분담|사업성|사업비|분양|용적률/.test(q))topic='units';
  else if(/소식|공지|공고|보도|뉴스/.test(q))topic='news';
  else if(/3d|입체|조감도/.test(q))topic='view';
  else if(/절차|순서|단계|착공|준공|심의|인가|입주|공사|철거|관리계획|진행|추진|승인|고시|조합|동의|이주|사업기간|일정/.test(q))topic='process';
  else if(/모아타운|모아주택|가로주택|소규모정비|재개발|재건축/.test(q))topic='basics';
  else if(hasGuide(previous) && (opinion||followQuestion(q)))topic=previous;
  else if(opinion || (selected && /요약|현황|개요|브리프|상태|어떤곳|설명|다음|진척/.test(q)))topic='process';
  if(!topic || blockedQuestion(q))return null;
  const [label,text,next,url,group='basics']=guides[topic];
  return {topic,label,text,next,url,group,reviewed:group==='association'?'2026-11-30':'2026-11-26',opinion};
}

// The provider can cite these labels only. Never send source URLs, coordinates or history.
export function evidenceFor(answer){
  const {guide,entries}=answer;
  const evidence={guide:guide.text+' '+guide.next};
  for(const {topic,fact} of entries){
    if(!fact)continue;
    const value=String(fact.value);
    if(value.length<=120 && !/https?:|@|\d{9}/i.test(value))evidence[topic]=value;
  }
  return evidence;
}
export function validExplanation(value,answer){
  if(!value || Object.keys(value).length!==4 || !answer.guide)return false;
  const evidence=evidenceFor(answer);
  const {basis,summary,next,outlook}=value;
  if(!Array.isArray(basis) || !basis.length || new Set(basis).size!==basis.length ||
    basis.some(k=>typeof k!=='string' || !Object.hasOwn(evidence,k)))return false;
  if(![summary,next,outlook].every(t=>typeof t==='string' && t.length<=220) ||
    !summary.trim() || !next.trim() || Boolean(outlook.trim())!==answer.guide.opinion)return false;
  const text=[summary,next,outlook].join(' ');
  if(/https?:|www\.|[a-z0-9-]+\.[a-z]{2,}|[@<>]|[\p{Cc}\p{Cf}]|무조건|보장|틀림없|확정됐|확정입니다|매수|매도|수익률|투자추천|sk[-_]/iu.test(text))return false;
  if(outlook && !/면|경우|수 있|수도|따라|여부|조건|변수/.test(outlook))return false;
  // A generic description of the process cannot attest to a project's milestones.
  const achieved=/(착공|준공|입주|철거|인가|승인|심의|선정)(?:을|를|이|가)?(?:이미)?(?:했|됐|되었|받았|완료|확정|마쳤)/g;
  for(const [,step] of text.replace(/\s/g,'').matchAll(achieved)){
    const key=step==='선정'?'contractor':'stage';
    if(!basis.includes(key) || (key==='stage' && !evidence.stage?.includes(step)))return false;
  }
  const cited=basis.map(k=>evidence[k]).join(' ');
  return (text.match(/\d[\d,.]*\d|\d/g)??[]).every(n=>(cited.match(/\d[\d,.]*\d|\d/g)??[]).includes(n));
}
