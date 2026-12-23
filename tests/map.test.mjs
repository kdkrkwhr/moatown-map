import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {filterTowns,projectRows,resolveSelection,pointLatLng,loadSnapshot,zoneStage,elapsedMonths} from '../app.mjs';
const read=u=>JSON.parse(fs.readFileSync(new URL(u,import.meta.url),'utf8'));
test('the stage legend covers every published zone stage and keeps missing values distinct',()=>{
  const manifest=read('../moatown-data/latest.json');
  const zones=read('../moatown-data/'+manifest.files.zones);
  for(const zone of zones)assert.equal(zoneStage(zone.stage).label,zone.stage ?? '미확인');
  assert.equal(new Set(zones.map(zone=>zoneStage(zone.stage).ink)).size,new Set(zones.map(zone=>zone.stage)).size);
});
test('housing breakdowns reconcile with the published plan for their own zone',()=>{
  const manifest=read('../moatown-data/latest.json');
  const zones=read('../moatown-data/'+manifest.files.zones);
  const coverage=manifest.coverage;
  assert.equal(zones.filter(z=>z.selected_contractor).length,coverage.zones_with_contractor);
  assert.equal(zones.filter(z=>z.planned_units_total!=null).length,coverage.zone_records_with_plan_numbers);
  for(const zone of zones){
    const rows=zone.unit_types ?? zone.published_private_area_bands;
    if(rows)assert.equal(rows.reduce((sum,row)=>sum+row.units,0),zone.planned_units_total);
    if(zone.unit_types){
      assert.ok(zone.unit_types.every(row=>row.type && Number(row.private_area_m2)>0));
      assert.ok(zone.field_evidence.plan.attachment_name);
      assert.ok(zone.field_evidence.stage.approval_date<=zone.field_evidence.plan.source_as_of);
      assert.ok(Object.values(zone.approved_allocation).reduce((a,b)=>a+b,0)<=zone.planned_units_total);
    }
    if(zone.selected_contractor)assert.ok(zone.field_evidence.selected_contractor.source_url.startsWith('https://'));
  }
  const bun=zones.find(z=>z.name==='번동1구역');
  assert.deepEqual(bun.previous_plan.published_private_area_bands.filter(row=>row.type==='임대').map(row=>[row.privateAreaBandM2,row.units]),[['40 초과~50 이하',12],['50 초과',18]]);
  assert.equal(bun.housing_allocation.rental,18);
  assert.equal(bun.field_evidence.plan.notice_number,'서울특별시 고시 제2026-566호');
});
test('management notices stay scoped to each address in a joint listing',()=>{
  const manifest=read('../moatown-data/latest.json');
  const towns=read('../moatown-data/'+manifest.files.towns);
  const notices=towns.flatMap(t=>t.management_plan_notices ?? []);
  assert.equal(notices.length,manifest.coverage.management_plan_notice_records);
  assert.equal(towns.filter(t=>t.management_plan_notices?.length).length,manifest.coverage.towns_with_management_plan_notices);
  const joint=towns.find(t=>t.name==='등촌2동 515-44');
  assert.deepEqual(joint.management_plan_notices.filter(n=>Number.isInteger(n.zone_count)).map(n=>[n.site,n.zone_count]),[['등촌2동 515-44',4],['등촌2동 520-3',2]]);
  assert.deepEqual(joint.management_plan_notices.filter(n=>n.notice_number?.includes('2026-282')).map(n=>n.site).sort(),['등촌동 515-44','등촌동 520-3']);
});
test('published milestone intervals use calendar months and only apply to the cited project group',()=>{
  const manifest=read('../moatown-data/latest.json');
  const towns=read('../moatown-data/'+manifest.files.towns);
  const zones=read('../moatown-data/'+manifest.files.zones);
  const group=towns.find(town=>town.id==='mt-202603-public-034');
  const history=group.published_timeline;
  assert.equal(history.zone_ids.length,5);
  assert.ok(history.zone_ids.every(id=>zones.find(z=>z.id===id)?.town_id===group.id));
  const dates=history.events.map(event=>event.month);
  assert.deepEqual(dates.slice(1).map((end,i)=>elapsedMonths(dates[i],end)),[15,17]);
  assert.equal(elapsedMonths(dates[2],dates[1]),null);
  assert.equal(elapsedMonths(undefined,dates[1]),null);
});
test('no-coordinate towns remain discoverable, combined with district filter',()=>{
  const towns=read('../moatown-data/snapshots/2026-11-24/towns.json');
  assert.equal(filterTowns(towns,'','').length,138);
  const town=towns.find(x=>!x.representative_point);
  assert.ok(filterTowns(towns,town.name.replaceAll(' ',''),town.district).includes(town));
  assert.equal(filterTowns(towns,town.name,'없는구').length,0);
});
test('a list district leaves map projects and matching child zones in other districts available',()=>{
  const towns=[{id:'a',district:'강서구',name:'화곡동 1087'},{id:'b',district:'양천구',name:'신월동 173'}];
  const groups=new Map(towns.map(t=>[t.id,[{id:t.id+'1',name:'1구역',stage:'착공'},{id:t.id+'2',name:'2구역',stage:'조합설립인가'}]]));
  const run=filters=>projectRows(towns,groups,[],{district:'강서구',...filters});
  const all=run({});
  assert.deepEqual(all.rows.map(r=>r.town.id),['a']);
  assert.deepEqual(all.mapRows.map(r=>r.town.id),['a','b']);
  const stages=run({query:'착공'});
  assert.deepEqual(stages.rows.map(r=>r.zone.id),['a1']);
  assert.deepEqual(stages.mapRows.map(r=>r.zone.id),['a1','b1']);
  const outside=run({query:'신월동'});
  assert.equal(outside.rows.length,0);
  assert.deepEqual(outside.mapRows.map(r=>r.town.id),['b']);
  const archived=towns.map(t=>({district:t.district,name_raw:t.name}));
  const canceled=projectRows(towns,groups,archived,{district:'양천구',plan:'canceled'});
  assert.deepEqual(canceled.rows,[{excluded:archived[1]}]);
  assert.ok(canceled.mapRows.every(row=>!row.town));
});

test('single and clustered district markers zoom without narrowing the map or selecting a project',async t=>{
  const {createProjectMap}=await import('../map-engine.mjs');
  const rect={left:0,top:0,width:32,height:24,right:32,bottom:24};
  function element(){
    return {classList:{toggle(){},contains(){return false;}},dataset:{},children:[],style:{},hidden:true,
      append(...nodes){this.children.push(...nodes);},replaceChildren(){this.children=[];},remove(){},
      setAttribute(){},addEventListener(name,fn){this[name]=fn;},querySelector:s=>s==='.dialog-head button'?element():null,
      getBoundingClientRect:()=>rect,cloneNode:element,showModal(){this.open=true;},close(){this.open=false;}};
  }
  const nodes={},get=id=>nodes[id]??=element();
  for(const id of ['explorer','map-search-dock'])get(id).getBoundingClientRect=()=>({width:0,height:0,right:0,bottom:0});
  const container={...element(),clientHeight:600,parentElement:element(),
    getBoundingClientRect:()=>({...rect,width:800,height:600,right:800,bottom:600})};
  const names=['강서구','양천구','구로구'];
  const towns=names.map((district,i)=>({district,id:String(i),name:'대상지'+i,
    representative_point:{type:'Point',coordinates:[100+i*160,200]}}));
  const features=names.map((name,i)=>({properties:{name,kind:'label'},geometry:{coordinates:[i?350:100,120]}}));
  for(const key of ['document','location','ResizeObserver','fetch']){
    const old=Object.getOwnPropertyDescriptor(globalThis,key);
    t.after(()=>{if(old)Object.defineProperty(globalThis,key,old);else delete globalThis[key];});
  }
  globalThis.document={getElementById:get,createElement:element,querySelectorAll:()=>[],addEventListener(){}};
  globalThis.location={search:''};
  globalThis.ResizeObserver=class{observe(){}};
  globalThis.fetch=async()=>({ok:true,json:async()=>({features})});
  const markers=[],fits=[];
  let zoom=11;
  class Point{constructor(x,y){this.x=x;this.y=y;}}
  const sdk={
    Point,Size:Point,LatLng:class extends Point{constructor(lat,lng){super(lng,lat);}},
    Map:class{
      getZoom(){return zoom;}setZoom(z){zoom=z;}setMapTypeId(){}
      getSize(){return {width:800,height:600};}getProjection(){return {fromCoordToOffset:p=>p};}
      fitBounds(points){fits.push(points.map(p=>p.x));zoom=12;}
    },
    Marker:class{
      constructor(props){Object.assign(this,props);markers.push(this);}
      getMap(){return this.map;}setMap(map){this.map=map;}getIcon(){return this.icon;}
      getPosition(){return this.position;}setPosition(p){this.position=p;}
    },
    MapTypeId:{},CadastralLayer:class{setMap(){}},
    Event:{addListener(obj,name,fn){obj[name]=fn;},removeListener(){}}
  };
  const rows=towns.map(town=>({town})),ids=new Set(towns.map(t=>t.id));
  const map=createProjectMap(sdk,container,{townById:new Map(towns.map(t=>[t.id,t])),zoneById:new Map(),
    boundaries:{features:[]},districtCounts:new Map(names.map(n=>[n,1])),districtStages:new Map(),
    select:()=>assert.fail('Unexpected project selection'),
    view:()=>({current:{},rows,visible:ids,townHits:ids,visibleZones:new Set(),filtered:false})});
  await new Promise(resolve=>setImmediate(resolve));
  const pin=cls=>markers.find(m=>m.map && m.icon.content.className===cls);
  const check=(x)=>{
    assert.deepEqual(fits.at(-1),[x]);
    assert.ok(zoom>12);
    map.render();
    assert.deepEqual(markers.filter(m=>m.map).map(m=>m.title),towns.map(t=>t.name));
  };
  pin('district-label').click({});
  check(100);
  zoom=11;map.render();
  pin('map-cluster').click({});
  const member=get('cluster-members').children.map(li=>li.children[0]).find(btn=>btn.children[0].textContent==='양천구');
  member.onclick();
  check(260);
  zoom=11;map.render();
  const before=fits.length;
  get('measure').click();
  pin('district-label').click({});
  assert.equal(fits.length,before);
  assert.match(get('measure-status').textContent,/도착점/);
});

test('deep link rejects a zone assigned to another town, yet supports zone alone',()=>{
  const map=new Map([['a',{id:'a'}],['b',{id:'b'}]]);
  const zones=new Map([['z',{id:'z',town_id:'a'}]]);
  assert.deepEqual(resolveSelection('?town=b&zone=z',map,zones),{townId:'b',zoneId:null});
  assert.deepEqual(resolveSelection('?zone=z',map,zones),{townId:'a',zoneId:'z'});
});
test('GeoJSON longitude/latitude becomes map latitude/longitude exactly once',()=>{
  assert.deepEqual(pointLatLng({type:'Point',coordinates:[127.01,37.55]}),[37.55,127.01]);
  assert.equal(pointLatLng(null),null);
});
test('production snapshot loads from the custom domain root with all layers present',async()=>{
 const paths=[];
 const get=async u=>{paths.push(new URL(u).pathname);return {ok:true,json:async()=>read('..'+new URL(u).pathname)}};
 const data=await loadSnapshot('https://moatownmap.com/',get);
 const coverage=data.manifest.coverage;
 assert.equal(data.towns.length,coverage.town_records);
 assert.equal(data.towns.filter(t=>pointLatLng(t.representative_point)).length,coverage.representative_points);
 assert.equal(data.zones.length,coverage.zone_records);
 assert.equal(data.boundaries.features.filter(f=>f.properties.entity_type==='town').length,coverage.town_reference_boundaries);
 assert.equal(data.boundaries.features.filter(f=>f.properties.entity_type==='zone').length,coverage.zone_reference_boundaries);
 assert.ok(paths.every(x=>x.startsWith('/moatown-data/')));
});

test('point-only towns appear in results and selections without duplicating polygons',async()=>{
  const {showReferencePin}=await import('../app.mjs');
  const visible=new Set(['with-shape','point-only']);
  const polygons=new Set(['with-shape']);
  assert.equal(showReferencePin('point-only',null,visible,polygons),true);
  assert.equal(showReferencePin('with-shape','with-shape',visible,polygons),false);
  assert.equal(showReferencePin('point-only','point-only',visible,polygons),true);
  assert.equal(showReferencePin('point-only','point-only',new Set(),polygons),true);
  assert.equal(showReferencePin('point-only',null,new Set(),polygons),false);
});

test('normal and hybrid keep the cadastral overlay independent and support older map links',async()=>{
  const {mapSettings}=await import('../map-engine.mjs');
  assert.deepEqual(mapSettings('?map=detail&town=a'),{hybrid:false,cadastral:false});
  assert.deepEqual(mapSettings('?map=hybrid&cadastral=1&zone=b'),{hybrid:true,cadastral:true});
  assert.deepEqual(mapSettings('?cadastral=1'),{hybrid:false,cadastral:true});
});
test('fit padding compensates only the part of the panel that covers the map',async()=>{
  const {fitPadding}=await import('../map-engine.mjs');
  const box=(left,top,width,height)=>({left,top,width,height,right:left+width,bottom:top+height});
  const map=box(0,60,1200,720);
  assert.deepEqual(fitPadding(map,box(0,60,370,720)),{top:50,right:50,bottom:50,left:420});
  assert.equal(fitPadding(box(370,60,830,720),box(0,60,370,720)).left,50);
  assert.equal(fitPadding(map,box(0,560,1200,220)).bottom,270);
  const phone=box(0,42,390,802),dock=box(0,42,390,105);
  assert.deepEqual(fitPadding(phone,box(8,675,374,146),dock),{top:152,right:47,bottom:216,left:47});
  // Open chat takes the place of the mobile sheet, or a strip on the right on a wide map.
  assert.deepEqual(fitPadding(map,box(812,242,372,510)),{top:50,right:438,bottom:50,left:50});
  assert.deepEqual(fitPadding(map,box(704,93,480,660)),{top:50,right:546,bottom:50,left:50});
  const chat=fitPadding(phone,box(8,264,374,557),dock);
  assert.ok(chat.bottom>580 && chat.top+chat.bottom<phone.height);
  const tall=fitPadding(phone,box(8,165,374,656),dock);
  assert.ok(tall.bottom>650 && tall.left<10);
  assert.ok(phone.height-tall.top-tall.bottom>0);
});
test('only an obscured selection shifts to the nearest free map position without zoom',async()=>{
  const {chatDisplacement}=await import('../map-engine.mjs');
  const box=(left,top,right,bottom)=>({left,top,right,bottom});
  const canvas=box(300,50,1300,850),chat=box(850,150,1280,820);
  assert.equal(chatDisplacement(canvas,chat,box(600,300,750,350)),null);
  assert.equal(chatDisplacement(canvas,chat,box(1340,300,1360,340)),null);
  assert.deepEqual(chatDisplacement(canvas,chat,box(830,300,890,350)),{x:-48,y:0});
  assert.deepEqual(chatDisplacement(canvas,chat,box(1000,135,1080,165)),{x:0,y:-23});
  const phone=box(0,48,390,850),sheet=box(8,310,382,828),pin=box(140,380,220,420);
  assert.deepEqual(chatDisplacement(phone,sheet,pin),{x:0,y:-118});
  const tool=box(740,280,830,390);
  assert.deepEqual(chatDisplacement(canvas,chat,box(830,300,890,350),[tool]),{x:-48,y:-78});
  assert.equal(chatDisplacement(phone,sheet,pin,[box(0,48,390,310)]),null);
});
test('straight-line distances include a consistently rounded walking estimate',async()=>{
  const {distanceText}=await import('../map-engine.mjs');
  assert.equal(distanceText(340),'직선 약 340m · 도보 약 5분');
  assert.equal(distanceText(1200),'직선 약 1.2km · 도보 약 18분');
});
test('geocoding rejects ambiguous, unavailable and non-Seoul coordinates',async()=>{
  const {geocodeSeoul}=await import('../address-reference.mjs');
  const row={roadAddress:'서울특별시 중구 세종대로 110',x:'126.978',y:'37.566'};
  const mock=(rows,status=200)=>({Status:{OK:200},geocode(_,done){done(status,{v2:{addresses:rows,meta:{totalCount:rows.length}}});}});
  assert.deepEqual(await geocodeSeoul('서울시청',mock([row])),{label:row.roadAddress,point:[126.978,37.566]});
  assert.equal(await geocodeSeoul('광장',mock([row,row])),null);
  assert.equal(await geocodeSeoul('부산',mock([{...row,roadAddress:'부산광역시 중구'}])),null);
  await assert.rejects(geocodeSeoul('서울',mock([],500)));
});
test('static Seoul context contains all 25 distinct Korean district names and local road/water geometry',()=>{
  const resource='../moatown-data/basemap/seoul-context.geojson';
  assert.ok(fs.statSync(new URL(resource,import.meta.url)).size < 350_000,'overview context must stay below 350 KB');
  const source=read(resource);
  const byKind=kind=>source.features.filter(f=>f.properties.kind===kind);
  assert.equal(source.type,'FeatureCollection');
  assert.equal(byKind('district').length,25);
  const labels=byKind('label');
  assert.equal(new Set(labels.map(f=>f.properties.name)).size,25);
  for(const f of labels){
    assert.match(f.properties.name,/^[가-힣]+구$/);
    const [lat,lon]=pointLatLng(f.geometry);
    assert.ok(lat>37.4 && lat<37.72 && lon>126.7 && lon<127.2);
  }
  assert.ok(byKind('road').length);
  const han=byKind('water').find(f=>f.properties.name==='한강');
  assert.ok(han && ['Polygon','MultiPolygon'].includes(han.geometry.type),'real named Han River water polygon');
});
