import {projectUrl} from './project-url.mjs?v=a0c1175fc0e6';

const permitIndex='https://land.seoul.go.kr/land/other/appointStatusSeoul.do';
const landUse='https://www.eum.go.kr/web/ar/lu/luLandDet.jsp';
const day=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)?value.replaceAll('-','.'):null;
const byRef=(url,label)=>/^https:\/\//.test(url??'')?{url,label}:null;

export function addressChecks(hits,townById,zoneById){
  const results=hits.map(({feature,position})=>{
    const p=feature.properties,zone=zoneById.get(p.entity_id);
    const town=townById.get(p.parent_town_id??zone?.town_id??p.entity_id);
    return town?{p,position,zone,town}:null;
  }).filter(Boolean);
  const townHits=results.filter(r=>!r.zone);
  const candidates=townHits.length?townHits:results;
  const uniqueTowns=[...new Map(candidates.map(r=>[r.town.id,r.town])).values()];
  const single=uniqueTowns.length===1?uniqueTowns[0]:null;
  const zoneHits=results.filter(r=>r.zone && r.town.id===single?.id);
  const zone=zoneHits.length===1?zoneHits[0].zone:null;
  const owner=zone??single;
  const primary=zoneHits.length===1?zoneHits[0]:zoneHits.length>1?null:candidates.length===1?candidates[0]:null;
  const links=[];
  for(const {town,zone} of [...zoneHits,...candidates]){
    const url=projectUrl(town,zone).pathname+'?tab=regulations';
    if(!links.some(link=>link.url===url))links.push({url,label:(zone??town).name+' 권리·규제'});
  }
  const boundaryLinks=[...new Map((primary?[primary]:zoneHits.length>1?zoneHits:candidates).map(({p})=>[p.source_url,byRef(p.source_url,'경계 출처 보기')])).values()].filter(Boolean);
  const dateRule=owner?.rights_base_date??owner?.rights_cutoff_date;
  const history=owner?.rights_cutoff_history??[];
  const parentOnly=zone && !dateRule && !history.length && Boolean(single?.rights_base_date||single?.rights_cutoff_date||single?.rights_cutoff_history?.length);
  const cutoff=day(dateRule),rightsNotice=owner?.field_evidence?.rights_cutoff_date;
  const rightsRefs=(cutoff?[byRef(rightsNotice?.source_url,rightsNotice?.notice_number??'기준일 고시 원문')]:
    [...new Map(history.map(h=>[h.evidence?.source_url,byRef(h.evidence?.source_url,h.evidence?.notice_number??'범위별 고시')])).values()]).filter(Boolean).slice(0,3);
  const localPermit=owner?.land_transaction_permit;
  const permit=localPermit??single?.land_transaction_permit;
  const permitEvidence=(localPermit?owner:single)?.field_evidence?.land_transaction_permit;
  const connected=primary?primary.position==='near'?'참고 경계 5m 이내':'참고 경계 안에 표시됨':results.length?'참고 경계 여러 곳과 대조됨':'수록 참고 경계 안에서 찾지 못함';
  return {links:links.slice(0,5),rows:[
    {title:'구역 포함 근거',status:'추가 확인 필요',value:connected,
      next:results.length?(uniqueTowns.length>1?uniqueTowns.map(t=>t.name).join(' · ')+' · 각 고시의 필지 조서를 확인하세요.':
        '주소점 대조 결과입니다. 필지 전체 또는 호실의 포함 여부는 최신 고시의 지형도면·조서에서 확인하세요.'):
        '지도에 반영되지 않은 경계가 있을 수 있어요. 사업구역 밖이나 분양 제외로 판정하지 않습니다.',refs:boundaryLinks},
    {title:'권리산정기준일',status:cutoff&&rightsRefs.length?'공식 근거 있음':parentOnly||history.length?'추가 확인 필요':'자료 미확인',
      value:cutoff&&rightsRefs.length?cutoff+' · '+owner.name+' 수록 고시':history.length?'적용 범위에 따라 기준일이 달라요':parentOnly?'상위 모아타운에 기준일 고시가 있어요':'이 주소에 연결할 기준일 근거 미확인',
      next:'편입·제척과 권리 변동은 고시 원문에서 확인하세요. 건물의 사용승인일만으로 분양 대상이나 현금청산 여부를 판단할 수 없습니다.',refs:rightsRefs},
    {title:'거래·건축 규제',status:permit?'추가 확인 필요':'자료 미확인',
      value:permit?(permit.roads_only?'도로 한정 공고 기록 있음':'구역 공고 기록 있음'):'이 필지의 적용 여부 미확인',
      next:'거래는 지목·면적과 최신 지정 공고, 신축·분할은 관할 구청의 인허가 기준을 확인하세요.',
      refs:[byRef(permitEvidence?.source_document??permitEvidence?.source_url,'수록 지정 공고'),byRef(permitIndex,'서울시 허가구역'),byRef(landUse,'토지이음 지번 조회')].filter(Boolean)}
  ]};
}

export function makeCheckCard(check){
  const section=document.createElement('div');section.className='buyer-checklist';
  for(const row of check.rows){
    const details=document.createElement('details');details.className='buyer-check-row';
    const summary=document.createElement('summary');
    const copy=document.createElement('span');copy.className='buyer-row-copy';
    const title=document.createElement('span');title.className='buyer-row-title';title.textContent=row.title;
    const value=document.createElement('strong');value.textContent=row.value;copy.append(title,value);
    const tag=document.createElement('span');tag.className='buyer-status';tag.dataset.known=String(row.status==='공식 근거 있음');tag.textContent=row.status;
    summary.append(copy,tag);
    const body=document.createElement('div');body.className='buyer-row-body';
    const note=document.createElement('p');note.textContent=row.next;body.append(note);
    for(const ref of row.refs){
      const link=document.createElement('a');link.href=ref.url;link.target='_blank';link.rel='noopener noreferrer';link.textContent=ref.label+' ↗';body.append(link);
    }
    details.append(summary,body);section.append(details);
  }
  if(check.links.length){
    const nav=document.createElement('nav');nav.className='buyer-project-links';nav.setAttribute('aria-label','관련 구역 상세');
    for(const item of check.links){const a=document.createElement('a');a.href=item.url;a.textContent=item.label+' →';nav.append(a);}
    section.append(nav);
  }
  return section;
}
