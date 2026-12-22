// No network or persistence. A result always carries its real parent, even for repeated zone names.
const key=s=>(s??'').normalize('NFKC').toLowerCase().replace(/\s+/g,'');
const clean=s=>key(s).replace(/^\([^)]*\)/,'');
const label=t=>clean(t.name).split(/\d+(?:-\d+)?$/)[0];
const family=s=>s.replace(/(?:본|[\d·]+)동$/,'동');
const code=s=>key(s).replace(/([a-z])-(?=\d)/g,'$1').replace(/제(?=\d)/g,'');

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
  const q=key(question);
  const districts=[...new Set(towns.map(t=>t.district).filter(Boolean))];
  const district=districts.find(d=>q.includes(d))??districts.find(d=>d.length>2 && q.includes(d.slice(0,-1)) && /모아|구역|찾|어디|일대|근처|지역/.test(q));
  const pairs=towns.map(t=>[t,label(t)]);
  const dong=pairs.flatMap(([,name])=>[name,family(name)])
    .filter(name=>name && name.endsWith('동') && q.includes(name)).sort((a,b)=>b.length-a.length)[0];
  const short=!dong && pairs.find(([,n])=>{
    const stem=family(n).replace(/동$/,'');
    return stem.length>=2 && (q===stem || q.includes(stem+'역') || q.includes(stem+'모아') || q.includes(stem+'일대'));
  })?.[1];
  const area=dong||family(short??'');
  const list=rows=>({kind:'places',rows});
  // A known district alone must not swallow an unknown neighbourhood in the same request.
  if(!area && /[가-힣]{2,}동(?:모아타운|일대|찾아|에서|$)/.test(q) && !/공동|활동|변동|우리동네/.test(q))return list([]);
  const parent=towns.find(t=>t.id===selection?.townId);
  const wantsZones=/세부구역|하위구역|구역목록|어떤구역|구역들/.test(q);
  const zcode=code(q).match(/([a-z]?\d+(?:-\d+)?)구역/)?.[1]??
    code(q).match(/[a-z]\d+(?:-\d+)?/)?.[0];
  const matchesZone=z=>code(z.name).match(/([a-z]?\d+(?:-\d+)?)구역/)?.[1]===zcode ||
    (z.drawing_code && code(z.drawing_code)===zcode);
  const explicit=towns.filter(t=>{
    const name=clean(t.name),i=q.indexOf(name);
    return name && i!==-1 && !/[\d-]/.test(q[i+name.length]??'');
  });
  const namedZones=zones.filter(z=>clean(z.name).length>=3 && q.includes(clean(z.name)));
  if(!district && !area && !explicit.length && !namedZones.length && !zcode){
    if(/근처|가까|가장가|주변|근방|인근|내위치|현재위치|여기서|우리동네|현위치|가깝|근거리/.test(q))return {kind:'location'};
    if(/(?:[가-힣]{2,}동|[가-힣]{2,}구)(?:에서|근처|모아타운|일대|찾아|$)/.test(q) && !/구역|강조|공동|활동|변동|우리동/.test(q))return list([]);
    if(wantsZones && parent)return list(zones.filter(z=>z.town_id===parent.id).map(zone=>({town:parent,zone})));
    if(/어디|찾아|목록|보여줘|몇곳|몇개|어떤지역|선택할래/.test(q) && /모아타운|대상지|지역|서울|구역/.test(q))return list(towns.map(town=>({town})));
    return null;
  }
  const parcel=area && q.slice(q.indexOf(area)+area.length).match(/^(\d+(?:-\d+)?)(?![\d-]|구역)/)?.[1];
  const rows=[];
  for(const [town,name] of pairs){
    if(district && town.district!==district)continue;
    if(area && name!==area && family(name)!==area)continue;
    if(explicit.length && !explicit.includes(town))continue;
    if(parcel && clean(town.name).slice(name.length)!==parcel)continue;
    if(!district && !area && !explicit.length && parent && zcode && !namedZones.some(z=>clean(z.name).length>zcode.length+2) && town!==parent)continue;
    if(zcode || namedZones.length || wantsZones){
      for(const zone of zones){
        if(zone.town_id!==town.id || (zcode && !matchesZone(zone)))continue;
        if(namedZones.length && !namedZones.includes(zone))continue;
        if(q.includes('역') && /[가-힣]역\d/.test(q) && !q.includes(code(zone.name).split('구역')[0]+'구역'))continue;
        rows.push({town,zone});
      }
    }else rows.push({town});
  }
  return list(rows);
}
