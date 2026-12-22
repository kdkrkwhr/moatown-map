// No network or persistence. A result always carries its real parent, even for repeated zone names.
const key=s=>(s??'').normalize('NFKC').toLowerCase().replace(/\s+/g,'');
const clean=s=>key(s).replace(/^\([^)]*\)/,'');
const label=t=>clean(t.name).split(/\d+(?:-\d+)?$/)[0];
const family=s=>s.replace(/(?:본|[\d·]+)동$/,'동');
const code=s=>key(s).replace(/([a-z])-(?=\d)/g,'$1').replace(/제(?=\d)/g,'');

// Only omit the letter of a whole code. A2 and A-2 can mean "2구역", but A1-2 cannot.
const zoneToken=/(?:제\s*)?([a-z]\s*-?\s*\d+(?:\s*-\s*\d+)?|\d+(?:\s*-\s*\d+)?)(?:\s*번)?\s*구역|([a-z]\s*-?\s*\d+(?:\s*-\s*\d+)?)/gi;
const currentZone=/(?:이|이쪽|그|해당|현재|지금|선택한|선택된|보고있는|누른|찍은|우리)(?:세부|사업)?구역/;
const different=/(?:다른|옆|이웃|인근|나머지)(?:세부|사업)?구역|말고|제외하고|아니라|비교해/;
function zoneCodes(zone){
  const drawn=code(zone.drawing_code).replace(/구역$/,'');
  const named=code(zone.name).match(/([a-z]?\d+(?:-\d+)?)구역/)?.[1];
  return [drawn,named].filter(Boolean);
}
function matchesCode(zone,ref){
  return zoneCodes(zone).some(c=>c===ref || c.replace(/^[a-z]/,'')===ref);
}

export function nearby(towns,{longitude:x,latitude:y}){
  if(!Number.isFinite(x)||!Number.isFinite(y)||Math.abs(x)>180||Math.abs(y)>90)return [];
  const rad=Math.PI/180;
  return towns.flatMap(town=>{
    const p=town.representative_point;
    if(p?.type!=='Point'||p.coordinates?.length!==2||!p.coordinates.every(Number.isFinite))return [];
    const [lon,lat]=p.coordinates;
    if(Math.abs(lon)>180||Math.abs(lat)>90)return [];
    const a=Math.sin((lat-y)*rad/2)**2+Math.cos(y*rad)*Math.cos(lat*rad)*Math.sin((lon-x)*rad/2)**2;
    return [{town,distance:Math.round(12742000*Math.asin(Math.sqrt(Math.min(1,a))))}];
  }).sort((a,b)=>a.distance-b.distance).slice(0,5);
}

export function findPlaces(question,towns,zones,selection){
  const text=question.normalize('NFKC'),q=key(text);
  const refs=new Set(Array.from(text.matchAll(zoneToken),m=>code(m[1]??m[2])));
  // Keep the parcel and a following numbered zone separate, e.g. "신월동 173 2구역".
  const location=refs.size?key(text.replace(zoneToken,'#')):q;
  const districts=[...new Set(towns.map(t=>t.district).filter(Boolean))];
  const district=districts.find(d=>q.includes(d))??districts.find(d=>d.length>2 && q.includes(d.slice(0,-1)) && /모아|구역|찾|어디|일대|근처|지역/.test(q));
  const pairs=towns.map(t=>[t,label(t)]);
  const dongs=pairs.flatMap(([,name])=>[name,family(name)])
    .filter(name=>name && name.endsWith('동') && q.includes(name)).sort((a,b)=>b.length-a.length);
  const [dong]=dongs;
  const short=!dong && pairs.find(([,n])=>{
    const stem=family(n).replace(/동$/,'');
    return stem.length>=2 && (q===stem || q.includes(stem+'역') || q.includes(stem+'모아') || q.includes(stem+'일대'));
  })?.[1];
  const area=dong||family(short??'');
  const list=rows=>({kind:'places',rows});
  const clarify={kind:'clarify'};
  const refers=currentZone.test(q);
  // A known district alone must not swallow an unknown neighbourhood in the same request.
  if(!area && /[가-힣]{2,}동(?:모아타운|일대|찾아|에서|$)/.test(q) && !/공동|활동|변동|우리동네/.test(q))return list([]);
  if(refs.size || refers){
    if(dongs.some(name=>!dong.includes(name)) || districts.some(d=>d!==district && q.includes(d)))return clarify;
    if(!area && /[가-힣]{2,}동(?:의|에있는|쪽|현재|이|해당|선택한)*(?:#|구역)/.test(location))return clarify;
    if(!district && /[가-힣]{2,}구(?:의|에있는|쪽|현재|이|해당|선택한)*(?:#|구역)/.test(location))return clarify;
    if(!area && /\d+(?:-\d+)?(?:쪽|에있는|번지|일대|#)/.test(location))return clarify;
  }
  const parent=towns.find(t=>t.id===selection?.townId);
  const selected=parent && zones.find(z=>z.id===selection.zoneId && z.town_id===parent.id);
  const wantsZones=/하위구역|구역목록|어떤구역|구역들/.test(q) || (!refers && q.includes('세부구역'));
  const navigating=wantsZones || /찾아|목록|이동해|확대해|검색해|지도에(?:서)?보여|표시해/.test(q);
  if(refs.size>1 || /(?:\d+)(?:와|과|랑|,|·|및|하고)[a-z]?\d+구역/.test(q) ||
    different.test(q) && (refs.size || refers || q.includes('구역')))return clarify;
  const [zcode]=refs;
  const explicit=towns.filter(t=>{
    const name=clean(t.name),i=location.indexOf(name);
    return name && i!==-1 && !/[\d-]/.test(location[i+name.length]??'');
  });
  // Generic names such as "2구역" also occur inside unrelated A2 and A12 labels.
  const namedZones=zones.filter(z=>{
    const name=clean(z.name);
    return name.length>=3 && !/^[a-z]?\d+(?:-\d+)?(?:번)?구역$/.test(code(name)) && q.includes(name);
  });
  const scoped=Boolean(district || area || explicit.length || namedZones.length);
  if(!scoped && !parent && (refers || zcode))return clarify;
  if(!scoped && refers && !zcode && !navigating){
    if(selected)return {kind:'current'};
    return list(zones.filter(z=>z.town_id===parent.id).map(zone=>({town:parent,zone})));
  }
  if(!scoped && !zcode){
    if(/근처|가까|가장가|주변|근방|인근|내위치|현재위치|여기서|우리동네|현위치|가깝|근거리/.test(q))return {kind:'location'};
    if(/(?:[가-힣]{2,}동|[가-힣]{2,}구)(?:에서|근처|모아타운|일대|찾아|$)/.test(q) && !/구역|강조|공동|활동|변동|우리동/.test(q))return list([]);
    if(wantsZones && parent)return list(zones.filter(z=>z.town_id===parent.id).map(zone=>({town:parent,zone})));
    if(/어디|찾아|목록|보여줘|몇곳|몇개|어떤지역|선택할래/.test(q) && /모아타운|대상지|지역|서울|구역/.test(q))return list(towns.map(town=>({town})));
    return null;
  }
  const parcel=area && location.slice(location.indexOf(area)+area.length).match(/^(\d+(?:-\d+)?)(?![\d-]|구역)/)?.[1];
  const rows=[];
  for(const [town,name] of pairs){
    if(district && town.district!==district)continue;
    if(area && name!==area && family(name)!==area)continue;
    if(explicit.length && !explicit.includes(town))continue;
    if(parcel && clean(town.name).slice(name.length)!==parcel)continue;
    if(!scoped && parent && zcode && town!==parent)continue;
    if(zcode || namedZones.length || wantsZones){
      for(const zone of zones){
        if(zone.town_id!==town.id || (zcode && !matchesCode(zone,zcode)))continue;
        if(namedZones.length && !namedZones.includes(zone))continue;
        if(short && /[가-힣]역\d/.test(q) && !q.includes(code(zone.name).split('구역')[0]+'구역'))continue;
        rows.push({town,zone});
      }
    }else rows.push({town});
  }
  // Keep the server's strict ID/code checks. Normalize only a resolved self-reference,
  // never a competing code, an unrelated district or a duplicate under another parent.
  if(!navigating && rows.length && (zcode || namedZones.length)){
    const question=text.replace(zoneToken,'이 구역');
    if(selected && rows.length===1){
      const [row]=rows;
      if(row.zone===selected)return {kind:'current',question};
      // A bare sibling code is local to the selected parent. Named places still need a choice.
      const lead=location.split('#')[0];
      if(zcode && !scoped && !refers && row.town===parent &&
        /^(?:그럼|그러면|그렇다면|근데|그런데|그리고|이번엔|이번에는|혹시|지금|현재|다음은|바로옆|옆에있는|그옆|또)*$/.test(lead) &&
        !/비교|아니|맞아|맞나요|#인가요|#이야[?!.]*$|제외|대신|같은구역|다른동/.test(location)){
        return {kind:'sibling',row,question};
      }
    }
    return {kind:'places',rows,question};
  }
  return list(rows);
}
