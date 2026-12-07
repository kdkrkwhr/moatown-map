import {establishmentNotices} from './moatown-data/regulations/establishment-notices.mjs?v=a0c1175fc0e6';
import {formatValue,unitsChange,projectIntervals,comparableMedian,medianDuration,milestoneOverview,projectStage,awardHistories,contractorProcedure,procedureParticipants,procedureSchedule} from './detail-format.mjs?v=a0c1175fc0e6';
import {projectUrl} from './project-url.mjs?v=a0c1175fc0e6';
import {metricGlossary,translateStage} from './glossary-translator.mjs?v=a0c1175fc0e6';
import {decorativeEmoji,toolIcon} from './ui-icons.mjs?v=a0c1175fc0e6';
export {projectUrl};

const pending='미고시';
const date=v=>formatValue(v,'date');
function el(tag,text,cls){
  const node=document.createElement(tag);
  if(text!=null)node.textContent=text;
  if(cls)node.className=cls;
  return node;
}
function link(url,title){
  try{if(new URL(url).protocol!=='https:')return null;}catch{return null;}
  const a=el('a',title,'source-link');a.href=url;a.target='_blank';a.rel='noopener noreferrer';a.append(toolIcon('external'));return a;
}
function termButton(title,term,note,proof){
  const button=el('button');
  button.type='button';button.title=term.detail;
  button.setAttribute('aria-haspopup','dialog');button.setAttribute('aria-controls','metric-dialog');
  button.addEventListener('click',()=>{
    const dialog=document.getElementById('metric-dialog');
    dialog.querySelector('h2').textContent=title;
    const body=dialog.querySelector('.metric-description');
    body.replaceChildren(el('p',term.summary,'term-lead'),el('p',term.detail));
    if(note)body.append(el('p',note));
    const source=link(proof,'근거 자료 열기');if(source)body.append(source);
    dialog.querySelector('.stage-walkthrough').open=false;
    dialog.showModal();
  });
  return button;
}
function field(list,label,value){
  const row=el('div'),v=value==null || value===''?pending:value;
  row.append(el('dt',label),el('dd',v,v===pending?'unverified':''));
  if(v===pending)row.lastElementChild.title=metricGlossary.missing.summary;
  row.dataset.known=String(v!==pending);
  const firstMissing=list.querySelector('[data-known="false"]');
  list.insertBefore(row,v!==pending?firstMissing:null);
  return row;
}
function section(container,id,title){
  const card=el('section',null,'detail-section');card.id='detail-'+id;
  const heading=el('h3',title);heading.id=card.id+'-heading';card.setAttribute('aria-labelledby',heading.id);
  card.append(heading);container.append(card);return card;
}
const notice=(text)=>el('p',text,'notice');
export function showUnplacedProgram(pane,record){
  const card=section(pane,'unplaced-plan','건축 계획 원문');
  const stats=el('dl',null,'facts');
  field(stats,'계획 범위',record.scope);
  field(stats,'계획 세대수',formatValue(record.units,'세대'));
  field(stats,'계획 최고 층수',record.floors?record.floors+'층':null);
  if(record.building_count)field(stats,'계획 동 수',record.building_count+'동');
  if(record.height_m)field(stats,'계획 최고 높이',record.height_m+'m');
  card.append(stats,notice('이 계획의 3D 배치 보류 · '+record.reason));
  if(record.note)card.append(el('p',record.note));
  const proof=link(record.source_url,'계획 원문'+(record.source_as_of?' · '+date(record.source_as_of):''));
  if(proof)card.append(proof);
  for(const other of record.separate_scopes??[]){
    const facts=[other.units&&formatValue(other.units,'세대'),other.floors&&other.floors+'층'].filter(Boolean);
    const row=el('p',other.scope+' · '+facts.join(' · ')+' ');
    const ref=link(other.source_url,'구역 원문 · '+date(other.source_as_of));
    if(ref)row.append(ref);
    card.append(row);
  }
  const seen=new Set([record.source_url]);
  for(const [field,e] of Object.entries(record.field_evidence??{})){
    if(!e?.source_url || seen.has(e.source_url))continue;
    seen.add(e.source_url);
    const label={boundary_revision:'범위 변경 고시',review:'사업 추진 현황',site_area_m2:'면적 근거',floors:'층수 근거'}[field]??'관련 근거';
    const extra=link(e.source_url,label+(e.source_as_of?' · '+date(e.source_as_of):''));
    if(extra)card.append(el('br'),extra);
  }
  pane.prepend(card);
}
const listOf=v=>Array.isArray(v)?v:[];
function plannedZoningLabel(areas){
  const rows=listOf(areas).filter(a=>Number(a?.planned_sqm)>0).sort((a,b)=>b.planned_sqm-a.planned_sqm);
  if(!rows.length)return null;
  const top=rows[0];
  return top.label+' '+formatValue(top.planned_sqm,'㎡').split(' (')[0]+(rows.length>1?' 외 '+(rows.length-1)+'개 용도':'')+' (고시 계획안)';
}
export function boundaryLabel(boundary){
  if(!boundary)return null;
  if(boundary.reference_label)return boundary.reference_label;
  if(boundary.scope==='association_project_area')return '인가 고시도 참고 경계';
  if(boundary.scope==='management_plan_project_area')return '관리계획도 참고 경계';
  return boundary.boundary_status==='legal'?'법정 경계':'참고 경계';
}
export function boundaryDrawingTitle(boundary){
  const page=boundary.pdf_page??boundary.source_page??boundary.page??boundary.source_url?.match(/#page=(\d+)$/)?.[1];
  const location=page && /^\d+$/.test(page)?page+'쪽':page;
  return [boundary.notice_number??boundary.source_label,'경계 도면',location].filter(Boolean).join(' · ');
}
const values=r=>({
  area:r.metrics?.area_sqm??r.area_sqm??r.project_area_m2??r.area_m2,
  planned:r.metrics?.planned_units??r.planned_units??r.planned_units_total,
  existing:r.metrics?.existing_units??r.existing_units,
  owners:r.metrics?.owner_count??r.owner_count
});

function citedField(grid,label,value,evidence){
  const row=field(grid,label,value);
  if(!evidence?.source_url || value===pending || value==null)return row;
  const page=evidence.source_page??evidence.pdf_page??evidence.source_section;
  const asOf=evidence.source_as_of?date(evidence.source_as_of):evidence.checked_on && '열람 '+date(evidence.checked_on);
  const caption=[asOf,typeof page==='number'?page+'쪽':page,'근거'].filter(Boolean).join(' · ');
  const source=link(evidence.source_url,caption);
  if(source){
    source.title=[evidence.scope,evidence.note].filter(Boolean).join(' · ');
    row.append(source);
  }
  return row;
}

function comparablePlan(r,otherKey){
  const e=r.field_evidence??{},other=e['metrics.'+otherKey],plan=e['metrics.planned_units']??e.plan;
  if(!other && !e['metrics.planned_units'])return otherKey==='existing_units' || Boolean(e.metrics?.source_url && e.metrics.source_url===plan?.source_url);
  return Boolean(other?.source_url && other.source_url===plan?.source_url && other.source_as_of===plan?.source_as_of &&
    (!other.planned_units_in_source || other.planned_units_in_source===values(r).planned) && other.scope===plan.scope);
}

function cutoffLabel(r){
  if(r.rights_base_date??r.rights_cutoff_date)return date(r.rights_base_date??r.rights_cutoff_date);
  return r.rights_cutoff_history?.length?'범위별 기준 확인':pending;
}

function planLabel(e){
  if(!e?.kind)return null;
  if(/historical|이전|종전/.test(e.kind))return '이전 공개안';
  if(/draft|public_inspection|공람/.test(e.kind))return '주민공람안';
  if(e.kind==='management_plan_notice' || e.kind.includes('승인고시'))return '관리계획 고시';
  if(e.kind==='municipal_town_plan_profile')return '서울시 대상지 소개';
  if(e.kind==='integrated_review')return '통합심의안';
  return null;
}

const ruleUnknown='자료 미확인';
const permitIndex='https://land.seoul.go.kr/land/other/appointStatusSeoul.do';
const buildingLaw='https://law.go.kr/lsLinkCommonInfo.do?chrClsCd=010202&lsJoLnkSeq=1032311233';

function permitLabel(p,snapshot){
  if(typeof p?.designated!=='boolean')return ruleUnknown;
  if(!p.designated)return '미지정 기록';
  if(p.end_date && snapshot && p.end_date<snapshot)return '수록 공고 기간 종료';
  if(p.start_date && snapshot && p.start_date>snapshot)return '지정 예정';
  if(p.designation_level==='legal_dong')return p.roads_only?'법정동 내 도로 한정':'법정동 공고 확인';
  return p.roads_only?'고시 범위 내 도로 한정':'지정 공고 확인';
}

export function buildingActionRule(record){
  const e=record?.field_evidence?.stage?.kind==='municipal_association_notice'?record.field_evidence.stage:
    Object.hasOwn(establishmentNotices,record?.id)?establishmentNotices[record.id]:null;
  // A gazette of establishment is a trigger, not a subsequent review, correction or application.
  if(record?.stage!=='조합설립인가' || e?.kind!=='municipal_association_notice' ||
     !e.notice_number || !e.association_site || !e.source_url || !/^\d{4}-\d{2}-\d{2}$/.test(e.source_as_of??'') ||
     !['https://www.eum.go.kr/web/gs/gv/gvGosiDet.jsp','https://eum.go.kr/web/gs/gv/gvGosiDet.jsp'].some(prefix=>e.source_url.startsWith(prefix+'?')) ||
     date(e.source_as_of)===pending)return null;
  const effective=new Date(e.source_as_of+'T00:00:00Z');
  effective.setUTCDate(effective.getUTCDate()+1);
  return {effective:effective.toISOString().slice(0,10),evidence:e};
}

export function regulationOverview(r,town,snapshot){
  const child=r!==town, parentCutoff=child && cutoffLabel(town)!==pending;
  const parentPermit=child && typeof town.land_transaction_permit?.designated==='boolean';
  return {
    cutoff:cutoffLabel(r)===pending?(parentCutoff?'상위 대상지 고시 확인':ruleUnknown):cutoffLabel(r),
    permit:r.land_transaction_permit?permitLabel(r.land_transaction_permit,snapshot):parentPermit?'상위 대상지 공고 확인':ruleUnknown,
    building:buildingActionRule(r)
  };
}

function ruleCard(container,title,value,note,detailText){
  const details=el('details',null,'rule-card');
  const summary=el('summary'),key=el('span',title,'rule-name'),headline=el('strong',value,'rule-value');
  const row=el('span',null,'rule-summary-text');
  row.append(key,headline,el('span',note,'rule-note'));
  summary.append(row,el('span','⌄','rule-chevron'));
  summary.lastChild.setAttribute('aria-hidden','true');
  const body=el('div',null,'rule-body');
  if(detailText)body.append(el('p',detailText));
  details.append(summary,body);container.append(details);
  return body;
}

function addRuleSource(body,e,title){
  const source=link(e?.source_document??e?.source_url,e?.notice_number??title);
  const checked=e?.checked_on;
  if(source || checked){
    const footer=el('div',null,'rule-source');
    if(source)footer.append(source);
    if(checked)footer.append(el('small','원문 확인 '+date(checked)));
    body.append(footer);
  }
}

function recordRule(body,heading,note,e){
  const entry=el('div',null,'rule-entry');
  entry.append(el('strong',heading));
  if(note)entry.append(el('p',note));
  addRuleSource(entry,e,'공식 원문');
  body.append(entry);
}

function parentButton(body,openTownRules){
  if(!openTownRules)return;
  const button=el('button','상위 모아타운 규제 보기','source-link');
  button.type='button';button.addEventListener('click',openTownRules);body.append(button);
}

function regulations(card,r,town,boundary,cityRule,openTownRules,snapshot){
  const labels=regulationOverview(r,town,snapshot),p=r.land_transaction_permit;
  card.append(el('p','구역별 공식 자료 요약 · '+date(snapshot)+' 수록본 기준','rules-as-of'));
  const rights=ruleCard(card,'권리산정기준일',labels.cutoff,'분양받을 분양받을 권리를 산정하는 기준',
    '이 날짜만으로 개별 분양 대상인지 판단할 수 없고, 거래나 건축 자체를 금지하는 표시도 아닙니다.');
  const evidence=r.field_evidence?.rights_cutoff_date;
  if(cutoffLabel(r)!==pending && cutoffLabel(r)!=='범위별 기준 확인')
    recordRule(rights,'대상 기록의 기준일 · '+cutoffLabel(r),evidence?.scope,evidence);
  const rightsRecords=listOf(r.rights_cutoff_history);
  for(const h of rightsRecords)recordRule(rights,[date(h.date),h.status,h.scope].filter(Boolean).join(' · '),h.condition,h.evidence);
  if(labels.cutoff==='상위 대상지 고시 확인'){
    rights.append(el('p','상위 대상지에 기준일 기록이 있습니다. 이 세부구역에 같은 날짜가 그대로 적용된다는 뜻은 아닙니다.'));
    parentButton(rights,openTownRules);
  }
  if(labels.cutoff===ruleUnknown)rights.append(el('p','수록된 근거가 없습니다. 서울시·관할 구청의 최신 고시를 확인하세요.'));

  const permit=ruleCard(card,'토지거래허가구역',labels.permit,'지정 범위·지목·기간 확인',
    '여기서는 수록된 공고만 보여줍니다. 별도 주택 지정 등 다른 공고가 겹칠 수 있으니 개별 필지의 지목·면적·최신 공고를 확인하세요.');
  const range=(from,to)=>[from&&date(from),to&&date(to)].filter(Boolean).join(' ~ ');
  if(p){
    const proof=r.field_evidence?.land_transaction_permit;
    recordRule(permit,[permitLabel(p,snapshot),range(p.start_date,p.end_date)].filter(Boolean).join(' · '),
      p.scope??(p.roads_only?'지목이 도로인 토지':null),{...proof,notice_number:p.notice_number??proof?.notice_number});
  }
  if(!p && labels.permit==='상위 대상지 공고 확인'){
    permit.append(el('p','이 세부구역 전체에 지정된 것으로 보지 않습니다.'));
    parentButton(permit,openTownRules);
  }
  if(cityRule)recordRule(permit,['서울 전역 도로 지정 공고',range(cityRule.start_date,cityRule.end_date)].filter(Boolean).join(' · '),cityRule.scope,cityRule.evidence);
  addRuleSource(permit,{source_url:permitIndex},'서울시 최신 지정 현황');

  const action=labels.building;
  const building=ruleCard(card,'건축·개발행위',action?'행위허가 기준 확인':ruleUnknown,'신축·토지분할 등은 별도 확인',
    action?'공식 조합설립인가 고시에서 해당 세부 사업시행구역의 법정 허가 기준을 확인했습니다.':
      '이 구역에 적용되는 별도 건축 제한 공고 또는 법정 적용 시작일을 수록 자료에서 확인하지 못했습니다. 제한이 없다는 뜻은 아닙니다.');
  if(action)recordRule(building,'고시 다음 날 · '+date(action.effective),
    (action.evidence.association_site??r.name)+' 일대 사업시행구역에 해당하는 경우. 조합설립인가 취소, 별도 제한 및 개별 허가 가능 여부는 관할 구청 확인.',action.evidence);
  building.append(el('p','소규모주택정비사업의 법정 사업시행구역에서는 법에서 정한 고시 다음 날부터 건축물 건축, 토지 분할·합병 등 일부 행위에 별도 허가가 필요할 수 있습니다.'));
  addRuleSource(building,{source_url:buildingLaw},'소규모주택정비법 제23조의3');
  addRuleSource(building,{source_url:'https://www.eum.go.kr/web/ar/lu/luLandDet.jsp'},'토지이음에서 지번별 토지이용계획 확인');
  card.append(el('p','지도 경계는 참고용입니다. 계약·건축 전 개별 필지와 호실은 최신 고시의 도면·조서 및 관할 구청에서 확인하세요.','rule-caution'));
  const boundaryHistory=el('details',null,'rule-card legal-history');
  boundaryHistory.append(el('summary','편입·제척 및 경계 변경 이력'));
  const historyBody=el('div',null,'rule-body');
  const scopedHistory=listOf(r.rights_cutoff_history).filter(h=>/제척|편입|추가|축소|변경|실효/.test([h.scope,h.status].join(' ')))
    .toSorted((a,b)=>String(b.evidence?.source_as_of??b.date).localeCompare(String(a.evidence?.source_as_of??a.date)));
  for(const h of scopedHistory){
    recordRule(historyBody,[date(h.evidence?.source_as_of??h.date),h.scope].filter(Boolean).join(' · '),h.status+' · 권리산정기준일 기록 '+date(h.date),h.evidence);
  }
  if(!scopedHistory.length)historyBody.append(el('p','이 상세 화면에 연결된 편입·제척 변경 기록이 아직 없습니다.'));
  if(boundary?.kind==='official_notice_drawing')addRuleSource(historyBody,{source_url:boundary.source_url},boundaryDrawingTitle(boundary));
  const currentNotice=r.field_evidence?.management_plan_stage;
  if(currentNotice?.source_url)addRuleSource(historyBody,currentNotice,'관리계획 근거');
  historyBody.append(el('p','변경 범위는 원문 도면·필지 조서에서 확인하세요. 전후 공식 경계를 모두 대조하지 않은 지역은 지도에서 차이를 표시하지 않습니다.'));
  boundaryHistory.append(historyBody);card.append(boundaryHistory);
  if(r.risk_info?.notes)card.append(notice(r.risk_info.notes));
}

const reviewedContractorLabel='선정 결과 미확인';
function unknownStageLabel(record){
  const review=record?.field_evidence?.stage_review;
  if(review?.state==='town_planning_context')return review.context_label+' · 개별 단계 미확인';
  if(review?.state==='scope_mismatch')return '변경 전 구역 · 단계 미확인';
  return review?'구역 전체 단계 미확인':pending;
}

function associationFields(grid,projects){
  for(const project of projects){
    const row=field(grid,project.project_name+' 시공사',project.selected_contractor);
    row.dataset.award=project.project_name;
    const evidence=project.field_evidence.selected_contractor;
    const dates=[evidence.selection_date && '선정일 '+date(evidence.selection_date),evidence.contract_date && '계약일 '+date(evidence.contract_date)];
    if(project.scope_note)row.append(el('small',project.scope_note,'scope-note'));
    row.append(el('small',[project.registered_address,...dates].filter(Boolean).join(' · ')));
    if(Number.isFinite(project.owner_count)){
      const proof=project.field_evidence.owner_count;
      row.append(el('small','기존 조합 토지등소유자 '+formatValue(project.owner_count,'명')));
      const registry=link(proof?.source_url,'조합 사업개요');if(registry)row.append(registry);
    }
    if(project.rights_cutoff_date){
      row.append(el('small','조합 사업의 권리산정기준일 '+date(project.rights_cutoff_date)));
      const source=link(project.field_evidence.rights_cutoff_date?.source_url,'구청 추진현황');if(source)row.append(source);
    }
    if(evidence.note)row.append(el('small',evidence.note));
    const source=link(evidence.source_url,evidence.source_title);
    if(source)row.append(source);
    if(project.scope_note)for(const proof of evidence.supporting_sources??[]){
      const supporting=link(proof.url,proof.title);if(supporting)row.append(supporting);
    }
  }
}

function zoneContractorText(zone){
  if(zone.selected_contractor)return zone.selected_contractor;
  return (zone.contractor_projects??[]).map(p=>p.project_name+' · '+p.selected_contractor+' (조합 범위)').join(', ')||null;
}

export function procedureScheduleLine(procedure){
  const {label,cutoff}=procedureSchedule(procedure.schedule);
  const line=el('small',label,'procedure-schedule');
  if(cutoff!==null){
    line.dataset.cutoff=String(cutoff);
    line.dataset.schedule=procedureSchedule(procedure.schedule,null).label;
  }
  return line;
}

function contractorField(grid,r,children){
  if(r.contractor_projects?.length){
    associationFields(grid,r.contractor_projects);
    if(!children.length && !r.selected_contractor)return;
  }
  const confirmed=children.filter(child=>child.selected_contractor);
  if(!r.selected_contractor && confirmed.length){
    const names=[...new Set(confirmed.map(child=>child.selected_contractor.replace(/주식회사|㈜|\(주\)/g,'').trim()))];
    const row=field(grid,'세부 구역 시공사',names.join(' · '));
    row.append(el('small',children.length+'개 구역 중 '+confirmed.length+'곳 확인'));
    return;
  }
  const procedure=contractorProcedure(r);
  if(procedure){
    const row=field(grid,'시공사 선정 절차',procedure.stage);
    row.dataset.award='procedure';
    for(const text of procedureParticipants(procedure))row.append(el('small',text));
    row.append(procedureScheduleLine(procedure),el('small','자료 확인 '+date(procedure.checked_on)));
    for(const proof of procedure.sources){
      const source=link(proof.url,proof.title);if(source)row.append(source);
    }
    return;
  }
  const row=field(grid,children.length?'세부 구역 시공사':'시공사',r.selected_contractor);
  if(!r.selected_contractor){
    const review=r.field_evidence?.contractor_review;
    if(review){
      const value=row.querySelector('dd');
      value.textContent=reviewedContractorLabel;
      value.removeAttribute('title');
      row.append(el('small',review.note));
      const source=link(review.source_url,review.source_title);
      if(source)row.append(source);
    }
    return;
  }
  const e=r.field_evidence?.selected_contractor;
  if(!e)return;
  row.dataset.award='1';
  const source=link(e.source_url,e.source_title??'시공사 확인 자료');
  if(e.selection_date)row.append(el('small','선정일 '+date(e.selection_date)));
  if(e.note)row.append(el('small',e.note));
  if(source)row.append(source);
}

function metrics(panel,r,children){
  const {area,existing,planned,owners}=values(r),m=r.metrics??{},e=r.field_evidence??{};
  const scale=section(panel,'scale','규모·세대'),grid=el('dl',null,'metrics');
  scale.append(grid);
  function areaField(label,sqm,evidence){
    const formatted=formatValue(sqm,'㎡');
    const [metric,pyeong]=formatted.split(' (');
    const row=citedField(grid,label,metric,evidence);
    if(pyeong)row.querySelector('dd').append(el('small','('+pyeong,'area-conversion'));
    for(const entry of listOf(evidence?.table_values)){
      if(!Number.isFinite(entry.area_m2))continue;
      const source=link(entry.source_url,entry.table+' · '+formatValue(entry.area_m2)+'㎡');
      if(source)row.append(source);
    }
  }
  areaField(r.project_area_label??'구역 면적',area,e['metrics.area_sqm']??e.area_m2??e.project_area_m2);
  if(Number.isFinite(r.housing_site_area_m2) && r.housing_site_area_m2!==area){
    areaField('공동주택용지 면적',r.housing_site_area_m2,e.housing_site_area_m2);
  }
  if(Number.isFinite(r.gross_floor_area_m2)){
    areaField('계획 연면적',r.gross_floor_area_m2,e.gross_floor_area_m2);
  }
  if(r.project_name)citedField(grid,'등록 사업장명',r.project_name,e.project_name);
  field(grid,'필지 수',formatValue(m.parcel_count??r.parcel_count,'필지'));
  citedField(grid,'기존 세대수',formatValue(existing,'세대'),e['metrics.existing_units']);
  const plan=citedField(grid,'계획 세대수',formatValue(planned,'세대'),e['metrics.planned_units']??e.plan);
  const kind=planLabel(e['metrics.planned_units']??e.plan);
  if(kind && !r.plan_scenario)plan.append(el('small',kind));
  if(r.plan_scenario)plan.append(el('small',r.plan_scenario));
  if(r.stage==='사업시행계획 폐지')plan.append(el('small','폐지 전 공표 수치'));
  if(comparablePlan(r,'existing_units') && Number.isFinite(existing)&&Number.isFinite(planned))plan.append(el('small',unitsChange(existing,planned)));
  const ownerRow=citedField(grid,'토지등소유자 수',formatValue(owners,'명'),e['metrics.owner_count']);
  if(e['metrics.owner_count']?.display_scope)ownerRow.append(el('small',e['metrics.owner_count'].display_scope));
  if(owners==null && e.owner_count_review){
    const review=el('details'),source=link(e.owner_count_review.source_url,'검토한 원문');
    review.append(el('summary','미확인 사유'),el('small',e.owner_count_review.note));
    if(source)review.append(source);
    ownerRow.append(review);
  }
  const ratio=r.stage==='조합설립인가 취소'?null:m.planned_units_per_owner??(owners>0 && Number.isFinite(planned) && comparablePlan(r,'owner_count')?Number((planned/owners).toFixed(2)):null);
  const ratioEvidence=e.planned_units_per_owner;
  const ratioRow=citedField(grid,'소유자 1명당 계획 세대수',formatValue(ratio,'세대'),ratioEvidence);
  if(ratio!=null && ratioEvidence?.denominator_owner_count===owners && Number.isFinite(ratioEvidence.numerator_planned_units)){
    if(ratioEvidence.display_scope)ratioRow.append(el('small',ratioEvidence.display_scope));
    ratioRow.append(el('small','같은 자료의 계획 '+formatValue(ratioEvidence.numerator_planned_units,'세대')+' ÷ 소유자 '+formatValue(owners,'명')));
  }
  if(r.owner_count_note)scale.append(notice(r.owner_count_note));
  const allocation=r.housing_allocation??{},approved=r.approved_allocation??{},c=r.contract_scope??{};
  for(const [label,value] of [['조합원 분양',approved.member??allocation.members],['일반 분양',approved.general??allocation.general],['계획 임대',allocation.rental],['분양 합계',allocation.sale_total],['보류지',approved.reserve??allocation.reserve],['계약 당시 공사 규모',c.units]]){
    const key={'계획 임대':'rental','분양 합계':'sale_total'}[label];
    const proof=e['housing_allocation.'+key]??e.housing_allocation;
    const title=key==='rental' && proof?.kind==='management_plan_public_inspection'?'계획 임대 (주민공람안)':label;
    citedField(grid,title,formatValue(value,'세대'),proof);
  }
  for(const published of listOf(r.approved_supply_history)){
    citedField(grid,'승인고시 당시 임대',formatValue(published.rental,'세대'),published.evidence);
  }
  contractorField(grid,r,children);
  const contract=e.selected_contractor??{};
  const contractLabel=contract.contract_date?'시공사 계약일':contract.source_as_of?'시공사 자료 기준일':'시공사 자료 확인일';
  field(grid,contractLabel,date(contract.contract_date??contract.source_as_of??contract.checked_on??e.contractor_review?.checked_on??r.contractor_projects?.[0]?.field_evidence?.selected_contractor?.checked_on));
  const signed=r.construction_contract;
  if(Number.isFinite(signed?.amount_krw)){
    const tax=signed.vat_included===false?' (부가세 별도)':signed.vat_included===true?' (부가세 포함)':'';
    citedField(grid,'공사 계약금액',formatValue(signed.amount_krw,'원')+tax,e.construction_contract);
  }
  if(Number.isFinite(signed?.months_from_commencement)){
    citedField(grid,'계약상 공사기간','실착공일부터 '+formatValue(signed.months_from_commencement,'개월'),e.construction_contract);
  }
  field(grid,'계획 자료 기준일',date(e.plan?.source_as_of));
  if(r.previous_plan){
    const previous=r.previous_plan,when=previous.evidence?.source_as_of;
    const label=previous.evidence?.kind==='management_plan_public_inspection'?'이전 공람안':'이전 계획';
    const units=formatValue(previous.planned_units_total,'세대');
    const rental=Number.isInteger(previous.rental_units)?' (임대 '+formatValue(previous.rental_units,'세대')+' 포함)':'';
    citedField(grid,[label,when && date(when)].filter(Boolean).join(' · '),units+rental,previous.evidence);
  }
  const types=[...listOf(r.unit_types),...listOf(r.published_private_area_bands)];
  for(const a of types){
    if(!a || typeof a!=='object')continue;
    const surface=a.private_area_m2!=null?formatValue(Number(a.private_area_m2),'㎡'):a.privateAreaBandM2?a.privateAreaBandM2+'㎡':pending;
    field(grid,[a.type,surface].filter(Boolean).join(' · '),formatValue(a.units,'세대'));
  }
  if(!types.length)field(grid,'세부 주택형',typeof r.unit_types==='string'?r.unit_types:null);
  if(e.plan?.state?.includes('not_latest'))scale.append(notice('공개 당시의 계획값입니다. 최신 인가·분양계획과 차이가 있을 수 있습니다.'));
  if(e.plan?.scope)scale.append(notice([e.plan.scope,e.plan.note].filter(Boolean).join(' · ')));
  if(r.plan_review_note){
    const warning=notice(r.plan_review_note.note),ref=link(r.plan_review_note.source_url,'변경고시 확인');
    if(ref)warning.append(el('br'),ref);
    scale.append(warning);
  }
  for(const [key,record] of Object.entries(r.documented_allocation??{})){
    const label=key==='rental'?'임대':'분양';
    citedField(grid,'다른 공표안의 '+label,formatValue(record.value,'세대')+' (전체 '+formatValue(record.planned_units,'세대')+')',record.evidence);
  }
  if(r.published_program){
    const p=r.published_program;
    const description=[p.scope,formatValue(p.units,'세대'),p.floors && p.floors+'층',p.height_m && p.height_m+'m',p.building_count && p.building_count+'개 동'].filter(Boolean);
    citedField(grid,'별도 공표 계획',description.join(' · '),p);
  }

  const building=section(panel,'building','건축·용도'),facts=el('dl',null,'facts');
  building.append(facts);
  if(Number.isFinite(m.planned_parking_spaces))citedField(facts,'계획 주차대수',formatValue(m.planned_parking_spaces,'대'),e['metrics.planned_parking_spaces']);
  if(Number.isFinite(m.planned_landscape_pct))citedField(facts,'계획 조경 비율',(e['metrics.planned_landscape_pct']?.qualifier??'')+formatValue(m.planned_landscape_pct,'%'),e['metrics.planned_landscape_pct']);
  const aging=m.aging_ratio??r.aging_ratio,age=citedField(facts,'고시 당시 노후도',formatValue(aging,'%'),e['metrics.aging_ratio']);
  if(Number.isFinite(aging)&&aging>=0&&aging<=100){
    const meter=el('div',null,'aging-meter'),bar=el('progress');bar.max=100;bar.value=aging;bar.setAttribute('aria-label','노후도');
    meter.append(bar);age.querySelector('dd').append(meter,el('small','비교선 50.0%'));
  }
  field(facts,'국공유지 비율',formatValue(m.public_land_ratio??r.public_land_ratio,'%'));
  const zoning=r.zoning??{};
  field(facts,'현재 용도지역',zoning.before??zoning.observed?.names?.join(' · '));
  citedField(facts,zoning.plan_as_of?'고시 당시 계획 용도지역':'계획 용도지역',zoning.after??plannedZoningLabel(zoning.areas),e['zoning.areas']);
  field(facts,'종상향 계획',typeof zoning.upgrade_planned==='boolean'?(zoning.upgrade_planned?'있음':'없음'):null);
  for(const a of listOf(zoning.areas))field(facts,a.label,formatValue(a.before_sqm,'㎡')+' → '+formatValue(a.planned_sqm,'㎡'));
  field(facts,'용도지역 관찰 범위',zoning.observed?.names?.length?(zoning.observed.scope==='representative_point'?'대표 위치':'참고 외곽 내부'):null);
  field(facts,'계획 조건',zoning.condition??r.plan_scenario);
  for(const [label,value,unit,key] of [['최고 지상 층수',r.max_floors_above_ground??c.floors_above_ground,'층','max_floors_above_ground'],['지하 층수',r.floors_below_ground??c.floors_below_ground,'층','floors_below_ground'],['최고 높이',r.height_m,'m','height_m'],['건폐율',r.building_coverage_pct,'%','building_coverage_pct'],['용적률',r.floor_area_ratio_pct,'%','floor_area_ratio_pct'],['계획 동 수',r.building_count,'동','building_count']]){
    citedField(facts,label,(e[key]?.qualifier?e[key].qualifier+' ':'')+formatValue(value,unit),e[key]);
  }
}

function comparison({median,count,difference},unit){
  const label=difference===0?'중앙값과 같음':formatValue(Math.abs(difference),unit)+(difference<0?' 짧음':' 김');
  return el('span','수록 '+count+'곳 중앙값 '+formatValue(median,unit)+' · '+label,'benchmark '+(difference<0?'faster':difference>0?'slower':''));
}

function progressOverview(town,zone,intervals){
  const list=el('ol',null,'overview-steps');
  list.setAttribute('aria-label',zone?'세부 사업구역 확인 단계':'모아타운 관리계획 확인 단계');
  for(const step of milestoneOverview(town,zone,intervals.map(x=>x.event))){
    const row=el('li');row.dataset.confirmed=String(step.known);
    row.append(el('strong',step.label),el('small',step.known?(step.date?date(step.date):'단계 확인'):'기록 미확인'));
    list.append(row);
  }
  const block=el('div',null,'progress-overview');
  block.append(el('h4','공개자료로 확인된 단계'),list,el('p','빈 단계는 미진행이 아니라 수록 기록 미확인입니다. 다음 단계 날짜는 예측하지 않습니다.'));
  return block;
}

function timeline(card,town,zone,snapshot,stats,intervals){
  const speed=metricGlossary.speed,help=termButton(speed.label,speed);
  help.className='glossary-help';help.append(decorativeEmoji(speed.emoji),speed.label+' 읽는 법');
  card.append(progressOverview(town,zone,intervals),help);
  const items=el('ol',null,'milestone-list');
  for(const step of intervals){
    const {event,label}=step,item=el('li'),head=el('div',null,'milestone-head');
    const name=el('strong',event.stage),term=translateStage(event.stage)??translateStage(event.stage?.replace(/ 고시$/,''));
    if(term){name.prepend(decorativeEmoji(term.emoji));name.title=term.summary;}
    head.append(name,el('time',event.date?date(event.date):'단계 일자 미확인'));
    item.append(head);
    if(event.date || label!==pending)item.append(el('span',label,'duration '+(label.includes('진행 중')?'in-progress':label===pending?'unverified':'')));
    if(event.scope)item.append(el('small',event.scope));
    const proof=link(event.source_url,'단계 원문');
    if(proof)item.append(proof);
    const match=comparableMedian(step,town,zone,stats.samples);
    if(match)item.append(comparison(match,'일'));
    else if(!zone && event.stage==='대상지 선정' && step.next?.stage==='관리계획 승인고시' && stats.months.has(town.id) && stats.months.size>1){
      const months=stats.months.get(town.id),others=[...stats.months].filter(([id])=>id!==town.id).map(([,n])=>n);
      const median=medianDuration(others);
      item.append(comparison({median,count:others.length,difference:months-median},'개월'));
    }
    items.append(item);
  }
  card.append(items,el('small','경과일 기준 '+date(snapshot),'detail-caption'));
  if(!items.querySelector('.benchmark')){
    const hint=el('small','동일 구간 중앙값 비교 · '+pending,'detail-caption');
    hint.title='두 단계의 날짜와 비교할 다른 사업장의 소요 기간이 확인되면 표시합니다.';card.append(hint);
  }
  for(const n of zone?[]:listOf(town.management_plan_notices)){
    const count=Number.isInteger(n.zone_count)?' · 서울시 수록 '+formatValue(n.zone_count,'곳'):'';
    card.append(notice(n.site+' · '+date(n.notice_date)+' 관리계획 고시'+count));
  }
  if(!zone && town.selection_track)card.append(el('small','선정 방식 · '+town.selection_track,'detail-caption'));
  const e=zone?(zone.field_evidence?.stage??zone.field_evidence?.stage_review):town.field_evidence?.management_plan_stage;
  if(e?.source_as_of)card.append(el('small','추진 단계 자료 기준 '+date(e.source_as_of),'detail-caption'));
  if(e?.note){
    const item=notice(e.note),ref=link(e.source_url,e.notice_number??'단계 확인 원문');
    if(ref)item.append(el('br'),ref);
    card.append(item);
  }
  if(e?.association_site)card.append(el('small','인가 고시 지번 · '+e.association_site,'detail-caption'));
  const scoped=zone?.field_evidence?.stage_review?.scoped_events??zone?.field_evidence?.stage?.scoped_events??[];
  if(scoped.length){
    card.append(el('h4','관련 사업별 확인 이력'));
    for(const event of scoped){
      const row=notice([event.project_name,event.stage,event.date && date(event.date)].filter(Boolean).join(' · '));
      const proof=link(event.source_url,'이력 원문');
      if(proof)row.append(el('br'),proof);
      card.append(row);
    }
  }
  const awards=awardHistories(zone??town);
  if(awards.length)card.append(el('h4','시공사 선정·계약 이력'));
  for(const award of awards){
    const group=el('div',null,'award-history');
    group.append(el('strong',[award.scope && award.scope+' (조합 범위)',award.company].filter(Boolean).join(' · ')));
    for(const event of award.events)group.append(el('small',event.label+' · '+date(event.date)));
    for(const source of award.sources){
      const proof=link(source.url,source.title);
      if(proof)group.append(proof);
    }
    card.append(group);
  }
}

export function comparePlans(children){
  const known=children.filter(child=>{
    const n=values(child).planned;
    return Number.isSafeInteger(n) && n>=0;
  });
  const first=known[0],plan=first?.field_evidence?.plan;
  const samePlan=known.length===children.length && plan?.kind==='management_plan_notice' && !plan.state?.includes('not_latest') && plan.state!=='conflicting_published_units' &&
    plan.source_url && plan.source_as_of && plan.notice_number && known.every(child=>{
      const evidence=child.field_evidence?.plan;
      return evidence?.kind===plan.kind && evidence.source_url===plan.source_url &&
        evidence.source_as_of===plan.source_as_of && evidence.notice_number===plan.notice_number &&
        evidence.table===plan.table && evidence.state===plan.state && child.plan_scenario===first.plan_scenario;
    });
  return {known:known.length,total:samePlan?known.reduce((sum,child)=>sum+values(child).planned,0):null};
}

function comparisonTable(town,children,zone,select,badge){
  const table=el('table',null,'zone-comparison');
  table.append(el('caption','세부구역 비교'));
  const headers=table.createTHead().insertRow();
  for(const title of ['구역','추진 단계','시공사','계획 세대수·기준일']){
    const th=el('th',title);th.scope='col';headers.append(th);
  }
  const body=table.createTBody();
  for(const child of children){
    const row=body.insertRow(),button=el('button',child.drawing_code??child.name);
    button.type='button';button.setAttribute('aria-label',child.name+' 지도에서 보기');
    if(child.id===zone?.id){
      row.className='is-current';button.setAttribute('aria-label',child.name+' 선택됨 · 지도에서 보기');
    }
    row.insertCell().append(button);
    const selectChild=()=>select(town.id,child.id,true);
    button.addEventListener('click',selectChild);
    row.addEventListener('click',event=>{if(!event.target.closest('button'))selectChild();});
    row.insertCell().append(child.stage?badge(child.stage,true):el('span',unknownStageLabel(child),'unverified'));
    const contractor=zoneContractorText(child)??contractorProcedure(child)?.stage;
    row.insertCell().append(el('span',contractor??(child.field_evidence?.contractor_review?reviewedContractorLabel:pending),contractor?'':'unverified'));
    const n=values(child).planned,asOf=child.field_evidence?.plan?.source_as_of;
    const origin=child.stage==='사업시행계획 폐지'?'폐지 전 계획':planLabel(child.field_evidence?.plan);
    const cell=row.insertCell();
    cell.append(el('strong',n==null && child.previous_plan?'최신 배분 미확인':formatValue(n,'세대')),el('small',[origin,asOf?date(asOf):'기준일 미고시'].filter(Boolean).join(' · ')));
    if(n==null && child.previous_plan)cell.append(el('small',previousPlanLabel(child)));
  }
  return table;
}

function previousPlanLabel(record){
  const previous=record.previous_plan;
  return [previous.label??'이전 공람안',date(previous.evidence?.source_as_of),formatValue(previous.planned_units_total,'세대')].filter(Boolean).join(' · ');
}

export function subAreaCardRows(child,boundary){
  const sizes=values(child);
  const siteOnly=sizes.area==null && Number.isFinite(child.housing_site_area_m2);
  // Keep the same five rows in every card; uncertain values change style, never position.
  const entries=[
    ['대표 지번',child.registered_address],
    ['계획',sizes.planned==null && child.previous_plan?'최신 배분 미확인':formatValue(sizes.planned,'세대')],
    [siteOnly?'공동주택용지':child.project_area_label??'면적',formatValue(siteOnly?child.housing_site_area_m2:sizes.area,'㎡')],
    ['시공사',zoneContractorText(child)??contractorProcedure(child)?.stage],
    ['지도 위치',boundaryLabel(boundary)??(child.representative_point?'대표 지번 핀':child.field_evidence?.location_review?'세부구역 위치 미확인':null)]
  ];
  if(sizes.planned==null && child.previous_plan)entries.push(['이전 계획',previousPlanLabel(child)]);
  if(!child.registered_address && child.representative_point_evidence?.address)entries.push(['지도 표시용 필지',child.representative_point_evidence.address]);
  return entries.map(([label,value])=>{
    const fallback=label==='시공사' && child.field_evidence?.contractor_review?reviewedContractorLabel:pending;
    return [label,value||fallback,!value||value===pending];
  });
}

function subAreas(panel,town,zone,children,boundaries,select,badge){
  const review=town.sub_area_review;
  if(review?.note){
    const info=notice(review.note);
    const refs=(review.sources??[]).map(source=>link(source.url,source.title??'구역 확인 원문')).filter(Boolean);
    if(refs.length===1)info.append(el('br'),refs[0]);
    if(refs.length>1){
      const sources=el('details',null,'pilot-evidence');
      sources.append(el('summary','확인 원문 '+refs.length+'건'));
      for(const ref of refs){const row=el('p');row.append(ref);sources.append(row);}
      info.append(sources);
    }
    panel.append(info);
  }
  const locationReview=zone?.field_evidence?.location_review;
  if(locationReview?.note){
    const info=notice(locationReview.note);
    const source=link(locationReview.source_url,locationReview.source_label??'지도 위치 확인 원문');
    if(source)info.append(el('br'),source);
    panel.append(info);
  }
  if(zone?.association_boundaries?.length){
    const info=notice('보라색 파선은 아래 고시에 실린 사업시행구역입니다. 관리계획의 구역선과 범위를 비교할 수 있습니다.');
    for(const record of zone.association_boundaries){
      const proof=record.properties;
      const source=link(proof.source_url,[proof.source_label,date(proof.source_as_of),formatValue(proof.source_area_m2,'㎡')].join(' · '));
      if(source)info.append(el('br'),source);
      if(proof.display_note)info.append(el('br'),proof.display_note);
      const tracedArea=proof.registration?.digitized_area_m2;
      if(Number.isFinite(tracedArea)){
        info.append(el('br'),'도면에서 판독한 참고 면적 '+formatValue(Math.round(tracedArea*10)/10,'㎡'));
      }
    }
    panel.append(info);
  }
  if(zone?.plan_overlays?.length){
    const info=notice('주황색 파선은 주민공람안에서 지하주차장 연결을 계획한 도로입니다. 지도에는 승인된 개별 사업구역 경계를 함께 표시합니다.');
    for(const {properties} of zone.plan_overlays){
      const source=link(properties.source_url,[properties.name,date(properties.source_as_of),'공람 도면'].join(' · '));
      if(source)info.append(el('br'),source);
    }
    panel.append(info);
  }
  const selectedBoundary=zone && boundaries.get(zone.id);
  if(selectedBoundary?.kind==='official_notice_drawing'){
    const details=el('details',null,'pilot-evidence');
    details.append(el('summary','지도 경계의 기준과 원문'));
    if(selectedBoundary.display_note)details.append(el('p',selectedBoundary.display_note));
    const source=link(selectedBoundary.source_url,boundaryDrawingTitle(selectedBoundary));
    if(source)details.append(source);
    panel.append(details);
  }
  const refs=(zone??town).registered_project_references;
  if(refs?.length){
    const block=el('details',null,'pilot-evidence');
    block.append(el('summary','서울시 대장에서 대조한 사업장 '+refs.length+'곳'));
    for(const ref of refs){
      const row=el('p');
      row.append(el('strong',ref.name),el('br'),ref.address+' · '+ref.match_label);
      if(ref.area_sqm)row.append(el('br'),'대장 면적 '+formatValue(ref.area_sqm,'㎡'));
      if(ref.stage)row.append(el('br'),'대장 기재 단계 '+ref.stage);
      row.append(el('br'),link(ref.source_url,'서울시 사업대장 · '+date(ref.source_as_of)));
      block.append(row);
    }
    panel.append(block);
  }
  if(town.contractor_projects?.length){
    const card=section(panel,'association-contractors','조합별 시공사');
    const facts=el('dl',null,'metrics');
    card.append(el('p','조합이 발주한 사업별로 선정 업체와 대표 지번을 표시합니다.'),facts);
    associationFields(facts,town.contractor_projects);
    if(!children.length)return;
  }
  if(!children.length){
    if(!review?.note)panel.append(notice(town.risk_info?.is_canceled?'세부 구역 미고시 · 대상지 선정 취소':'대상지 단위 추진 중 (세부 구역 미고시)'));
    return;
  }
  const ordered=[...children].sort((a,b)=>(a.drawing_code??a.name).localeCompare(b.drawing_code??b.name,'ko',{numeric:true}));
  panel.append(comparisonTable(town,ordered,zone,select,badge));
  const list=el('ul',null,'sub-area-cards');list.setAttribute('aria-label',town.name+' 세부 사업구역');
  for(const child of ordered){
    const item=el('li'),button=el('button'),head=el('span',null,'sub-card-head');
    button.type='button';button.dataset.zone=child.id;button.setAttribute('aria-label',child.name+' 상세 보기');
    if(zone?.id===child.id)button.setAttribute('aria-current','true');
    head.append(el('strong',child.name),child.stage?badge(child.stage,true):el('span',unknownStageLabel(child),'status-tag unverified'));
    if(child.drawing_code && !child.name.includes(child.drawing_code))head.firstChild.prepend(child.drawing_code+' · ');
    button.append(head);
    for(const [label,value,unverified] of subAreaCardRows(child,boundaries.get(child.id))){
      const line=el('span',null,'sub-card-field');line.append(el('span',label),el('span',value,unverified?'unverified':null));button.append(line);
    }
    button.addEventListener('click',()=>select(town.id,child.id));item.append(button);list.append(item);
  }
  panel.append(list);
}

function publisher(url){
  const h=new URL(url).hostname;
  if(h==='cleanup.seoul.go.kr')return '정비사업 정보몽땅';
  if(h.endsWith('eum.go.kr'))return '토지이음 고시정보';
  if(h==='event.seoul.go.kr')return '서울시보';
  if(h==='data.seoul.go.kr')return '서울 열린데이터광장';
  if(h==='land.seoul.go.kr')return '서울 부동산정보광장';
  if(h.endsWith('seoul.go.kr'))return '서울특별시';
  if(h.endsWith('ycc.go.kr'))return '양천구의회';
  if(h.endsWith('data.go.kr'))return '공공데이터포털';
  return h;
}
export function reportIssueUrl(town,zone){
  const record=zone??town;
  const map=projectUrl(town,zone);
  const issue=new URL('https://github.com/kdkrkwhr/moatown-map/issues/new');
  const name=record.name.startsWith(town.district+' ')?record.name:town.district+' '+record.name;
  issue.searchParams.set('title','[정보 제보] '+name);
  const context=['대상지명: '+town.name,'자치구: '+town.district];
  if(town.id || town.matched_baseline_id)context.push('대상지 ID: '+(town.id??town.matched_baseline_id));
  else context.push('취소 이력 식별 주소: '+town.address_raw);
  if(zone)context.push('세부 구역명: '+zone.name,'세부 구역 ID: '+zone.id);
  context.push('지도: '+map.href,'','제보 내용 (오류 또는 현장 소식):','','근거 자료 또는 확인일:');
  issue.searchParams.set('body',context.join('\n'));
  return issue.href;
}

function sources(card,r,snapshot,boundary,events,registryUrl,reportUrl){
  const footer=el('footer',null,'detail-sources');
  const facts=el('dl',null,'facts'),docs=new Map(),refs=new Map();
  function add(url,title,asOf,collection=refs){
    if(!link(url,'원문'))return;
    if(!collection.has(url))collection.set(url,{name:title||publisher(url),asOf});
  }
  if(boundary?.kind==='official_notice_drawing')add(boundary.source_url,boundaryDrawingTitle(boundary),boundary.source_as_of,docs);
  for(const item of listOf(r.official_links))add(item?.url,item?.title,item?.date,docs);
  for(const n of listOf(r.management_plan_notices)){
    add(n.notice_url??n.archive_url??n.source_url,n.notice_number??n.site+' 관리계획 자료',n.notice_date,docs);
    if(n.archive_url)add(n.archive_url,n.site+' 관리계획 자료',n.notice_date);
  }
  for(const [key,e] of Object.entries(r.field_evidence??{})){
    if(!e?.source_url)continue;
    const labels={plan:'사업 계획',stage:'추진 단계',metrics:'사업 규모',registered_address:'대표 지번',selected_contractor:'시공사',zoning:'용도지역',observed_zoning:'용도지역도'};
    add(e.source_url,e.source_title??e.notice_number??labels[key],e.source_as_of);
    for(const item of listOf(e.supporting_sources))add(item.url,item.title,item.source_as_of);
    if(e.notice_number)add(e.source_url,e.notice_number,e.source_as_of,docs);
  }
  for(const project of listOf(r.contractor_projects)){
    const e=project.field_evidence.selected_contractor;
    add(e.source_url,project.project_name+' · '+project.selected_contractor,e.source_as_of);
    for(const item of listOf(e.supporting_sources))add(item.url,item.title,item.source_as_of);
  }
  for(const e of [r.representative_point_evidence,boundary,r.previous_plan?.evidence,...listOf(r.rights_cutoff_history).map(h=>h.evidence)])add(e?.source_url,e?.notice_number,e?.source_as_of);
  for(const e of events)add(e.source_url,e.stage+' 이력',null);
  for(const url of Object.values(r.sources??{}))add(url,null,r.source_as_of);
  const all=[...new Set([...docs.keys(),...refs.keys()])];
  field(facts,'자료 기준일',date(snapshot));
  field(facts,'원자료 기준일',date(r.source_as_of));
  field(facts,'데이터 출처',[...new Set(all.map(publisher))].join(' · ')||null);
  field(facts,'최종 확인일',date(r.last_verified_at??r.field_evidence?.identity?.checked_on??r.representative_point_evidence?.checked_on));
  footer.append(facts,el('h4','고시·공고 원문 링크'));
  function links(container,entries){
    for(const [url,v] of entries)container.append(link(url,v.name+(v.asOf?' · '+date(v.asOf):'')));
  }
  const box=el('div',null,'official-docs');links(box,docs);
  if(!docs.size)box.append(el('span',pending,'unverified'));
  footer.append(box);
  const projectUrl=r.sources?.projectOverview??r.sources?.project_overview;
  const registry=link(projectUrl, '정비사업 정보몽땅 · 사업개요')??link(registryUrl,'정비사업 정보몽땅 · 사업장 검색');
  if(registry)footer.append(registry);
  const more=el('details',null,'provenance');more.append(el('summary','항목별 근거 자료'));
  const other=el('div',null,'official-docs');links(other,refs);
  if(!refs.size)other.append(el('span',pending,'unverified'));more.append(other);footer.append(more);
  const report=link(reportUrl,'정보 수정 제보');report.classList.add('report-link');
  footer.append(report);card.append(footer);
}

function summary(container,town,zone,intervals,badge,copyLink,comparison,openRules,watch){
  const r=zone??town,header=el('header',null,'project-summary');
  const identity=el('div',null,'summary-identity'),place=el('div'),title=el('h2',r.name);
  title.tabIndex=-1;
  place.append(el('span',zone?[town.district,town.name].join(' · '):town.district,'detail-district'),title);
  const copy=el('button',null,'copy-link');copy.type='button';copy.title='링크 복사';copy.setAttribute('aria-label',copy.title);
  copy.addEventListener('click',copyLink);
  identity.append(place,copy);header.append(identity);
  const stage=projectStage(town,zone);
  const badges=el('div',null,'summary-badges');
  const stageNode=stage?badge(stage):el('span',zone?.field_evidence?.stage_review?unknownStageLabel(zone):'추진 단계 '+pending,'status-tag unverified');
  badges.append(stageNode);
  const toggle=el('button',null,'summary-toggle'),label=el('span'),arrow=el('span',null,'chevron');
  const body=el('div',null,'summary-body');
  body.id='project-summary-body';toggle.type='button';toggle.setAttribute('aria-controls',body.id);
  arrow.setAttribute('aria-hidden','true');toggle.append(label,arrow);badges.append(toggle);header.append(badges);
  function setOpen(open){
    container.dataset.summaryOpen=String(open);
    body.hidden=!open;toggle.setAttribute('aria-expanded',String(open));
    label.textContent=open?'요약 접기':'요약 펼치기';
  }
  setOpen(container.dataset.summaryOpen==='true');
  toggle.addEventListener('click',()=>setOpen(body.hidden));
  if(r.risk_info?.is_canceled===true)header.append(el('p','선정 취소·철회 · '+(r.risk_info.cancel_reason??'사유 미고시'),'cancel-notice'));
  header.append(body);
  const actions=el('div',null,'summary-actions');
  const rules=el('button','권리·규제 보기','regulation-entry');
  rules.type='button';rules.setAttribute('aria-controls','pane-regulations');
  rules.addEventListener('click',openRules);actions.append(rules);
  if(watch)actions.append(watch());
  body.append(actions);
  const stageTerm=translateStage(stage??'미확인');
  if(stageTerm){
    const guide=termButton(stage??'추진 단계 미확인',stageTerm,null,(zone??town).field_evidence?.[zone?'stage':'management_plan_stage']?.source_url);
    guide.className='stage-explainer';
    guide.append(el('strong','쉽게 이해하기'),el('span',stageTerm.summary));
    body.append(guide);
  }
  const stats=r.aging_reference,metricCards=el('div',null,'decision-metrics');
  const ages=stats?stats.year+'년 기준 · 내부 '+countBuildings(stats.total)+' 중 사용승인 후 30년 이상으로 확인된 건물 '+countBuildings(stats.over_30)+'. 20년 이상 '+formatValue(stats.rate_20,'%')+' · 연식 미상 '+countBuildings(stats.unknown):'참고 경계와 건물 연식을 대조할 자료가 필요합니다.';
  function countBuildings(n){return formatValue(n,'동');}
  for(const [term,value,note,proof] of [
    [metricGlossary.rights,cutoffLabel(r)===pending?ruleUnknown:cutoffLabel(r),r.rights_notice_no??r.field_evidence?.rights_cutoff_date?.notice_number,r.field_evidence?.rights_cutoff_date?.source_url],
    [metricGlossary.age,Number.isFinite(r.aging_rate)?formatValue(r.aging_rate,'%'):'산출중',ages,stats?.source_url]
  ]){
    const button=termButton(term.label+' · '+value,term,note,proof);
    const label=el('small');label.append(decorativeEmoji(term.emoji),term.label);
    button.append(label,el('strong',value));metricCards.append(button);
  }
  body.append(metricCards);
  const {area,planned,existing}=values(r);
  const current=intervals.find(step=>step.label.includes('진행 중'))??intervals.at(-1);
  const elapsed=current?.terminal?(intervals.at(-2)??current):current;
  const full=elapsed?.label??pending;
  const short=full.replace(/^현재 /,'').replace(/ 진행 중$| 소요 \(.*\)$/,'');
  const kpis=el('dl',null,'summary-kpis');
  const unitLabel=r.stage==='사업시행계획 폐지'?'폐지 전 계획 세대수':planned==null && comparison?.total!=null?'수록 구역 계획 합계':'계획 세대수';
  const unitValue=formatValue(planned??comparison?.total,'세대');
  for(const [label,value,note] of [
    ['총 면적',formatValue(area,'평')],[unitLabel,unitValue,comparablePlan(r,'existing_units')&&Number.isFinite(existing)&&Number.isFinite(planned)?unitsChange(existing,planned):null],
    ['단계 경과일',short,full.includes('진행 중')?'진행 중':elapsed?.days!=null?'소요':null]
  ]){
    const card=el('div');card.append(el('dt',label),el('dd',value,value===pending?'unverified':null));
    if(note)card.append(el('small',note));kpis.append(card);
  }
  body.append(kpis);
  badges.append(el('span',unitLabel+' '+unitValue,'sheet-plan-count'));
  return {header,body};
}

function detailTabs(container,areasLabel){
  const nav=el('div',null,'detail-tabs'),buttons=[],panels={};
  nav.setAttribute('role','tablist');nav.setAttribute('aria-label','구역 상세 정보');
  container.append(nav);
  function activate(key){
    for(const button of buttons){
      const selected=button.dataset.tab===key;
      button.setAttribute('aria-selected',String(selected));button.tabIndex=selected?0:-1;
      panels[button.dataset.tab].hidden=!selected;
    }
    if(key==='areas'){
      const pane=panels.areas,selected=pane.querySelector('.sub-area-cards [aria-current="true"]');
      if(selected){
        const card=selected.getBoundingClientRect(),view=pane.getBoundingClientRect();
        if(card.top<view.top || card.height>view.height)pane.scrollTop+=card.top-view.top;
        else if(card.bottom>view.bottom)pane.scrollTop+=card.bottom-view.bottom;
      }
    }
  }
  for(const [key,label] of [['schedule','추진·일정'],['business','사업성'],['regulations','권리·규제'],['areas',areasLabel]]){
    const button=el('button',label),panel=el('div',null,'detail-pane');
    button.type='button';button.id='tab-'+key;button.dataset.tab=key;
    button.setAttribute('role','tab');button.setAttribute('aria-controls','pane-'+key);
    panel.id='pane-'+key;panel.tabIndex=0;
    panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby',button.id);
    panel.hidden=true;panels[key]=panel;
    button.addEventListener('click',()=>activate(key));
    button.addEventListener('keydown',event=>{
      const i=buttons.indexOf(button),n=buttons.length;
      const index={ArrowRight:(i+1)%n,ArrowLeft:(i+n-1)%n,Home:0,End:n-1}[event.key];
      if(index===undefined)return;
      event.preventDefault();buttons[index].focus();activate(buttons[index].dataset.tab);
    });
    buttons.push(button);nav.append(button);container.append(panel);
  }
  return {panels,activate};
}

export function renderProjectDetail(container,{town,zone,children,boundaries,snapshot,cityRule,registryUrl,stats,select,badge,copyLink,expandDetail,initialTab,award,openPilot,openPlan,openTownRules,association,watch}){
  const r=zone??town,boundary=boundaries.get(r.id),intervals=projectIntervals(town,zone,snapshot);
  const comparison=!zone && children.length?comparePlans(children):null;
  const {header,body}=summary(container,town,zone,intervals,badge,copyLink,comparison,()=>{
    expandDetail?.();activate('regulations');panels.regulations.scrollTop=0;panels.regulations.focus({preventScroll:true});
  },watch);
  if(openPilot){
    const button=el('button',association?'공개 배치도 3D':'3D 보기','pilot-entry');
    button.prepend(toolIcon('cube'));
    button.type='button';button.setAttribute('aria-haspopup','dialog');button.setAttribute('aria-controls','pilot-viewer');
    button.addEventListener('click',openPilot);
    header.querySelector('.copy-link').before(button);
  }
  container.append(header);
  const areasLabel=children.length?'세부구역 ('+children.length+')':town.sub_area_review?.reported_count?
    '공개 구역 ('+town.sub_area_review.reported_count+')':town.contractor_projects?.length?'사업조합 ('+town.contractor_projects.length+')':'세부구역 (0)';
  const {panels,activate}=detailTabs(container,areasLabel);
  if(comparison){
    const cta=el('button',null,'compare-areas');cta.type='button';cta.setAttribute('aria-controls','pane-areas');
    cta.append(el('strong','세부구역 '+children.length+'곳 '+(children.length===1?'보기':'비교')),el('span','계획 세대수 '+comparison.known+'곳 확인'));
    cta.addEventListener('click',()=>{expandDetail?.();activate('areas');panels.areas.scrollTop=0;panels.areas.focus({preventScroll:true});});
    body.append(cta);
  }
  const steps=section(panels.schedule,'timeline','추진 타임라인');
  if(openPlan){
    const button=el('button',association?'공개 배치도 3D 보기':'건축 후 예상 3D 보기','pilot-text-button');button.prepend(toolIcon('cube'));
    button.type='button';button.setAttribute('aria-haspopup','dialog');button.setAttribute('aria-controls','pilot-viewer');
    button.onclick=openPlan;steps.append(button);
  }
  timeline(steps,town,zone,snapshot,stats,intervals);
  const diagram=document.querySelector('#metric-dialog .stage-walkthrough').cloneNode(true);
  diagram.open=false;steps.append(diagram);
  section(panels.schedule,'news','사업 소식').append(el('div',null,'related-news'));
  const records=section(panels.schedule,'sources','출처 및 기준일');
  sources(records,r,snapshot,boundary,intervals.map(step=>step.event),registryUrl,reportIssueUrl(town,zone));
  metrics(panels.business,r,zone?[]:children);
  const missing=metricGlossary.missing,missingButton=termButton(missing.label,missing);
  missingButton.className='glossary-help missing-help';missingButton.textContent='‘미고시’는 무슨 뜻인가요?';
  if(panels.business.querySelector('.unverified'))panels.business.prepend(missingButton);
  regulations(section(panels.regulations,'regulation','권리·규제'),r,town,boundary,cityRule,openTownRules,snapshot);
  subAreas(panels.areas,town,zone,children,boundaries,select,badge);
  activate(initialTab??(zone?'areas':'schedule'));
  if(award){
    const pane=zone?panels.business:panels.areas;
    const row=pane.querySelector('[data-award="'+CSS.escape(award)+'"]');
    if(row){
      row.classList.add('award-focus');row.tabIndex=-1;
      pane.scrollTop+=row.getBoundingClientRect().top-pane.getBoundingClientRect().top-12;
    }
  }
}
