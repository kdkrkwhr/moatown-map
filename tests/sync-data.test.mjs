import test from 'node:test';
import assert from 'node:assert/strict';
import fs,{existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {packageRelease} from '../scripts/package-release.mjs';
import {bundledRoot,digest,fileLimit,manifestEntries,manifestFile,newsFile} from '../server/catalog.mjs';
import {syncData,liveCatalog,inspectSync} from '../server/sync-data.mjs';
import {syncNotice} from '../chat-widget.mjs';

const base='https://moatownmap.com/moatown-data/';
const now=Date.parse('2098-02-01T07:02:00+09:00');
const question={townId:'t',zoneId:'z',question:'단계와 소식'};
function workspace(t){
  const path=mkdtempSync(join(tmpdir(),'moatown-sync-'));
  t.after(()=>rmSync(path,{recursive:true,force:true}));
  return path;
}
function transport(lookup){
  const calls=[];
  async function get(url,options){
    assert.ok(url.startsWith(base) && !url.slice(base.length).includes('..'));
    assert.equal(options.method,'GET');
    assert.equal(options.redirect,'error');
    assert.equal(options.credentials,'omit');
    assert.equal(options.cache,'no-store');
    const tag=options.headers['If-None-Match'];
    assert.deepEqual(Object.keys(options.headers),tag?['Accept','If-None-Match']:['Accept']);
    assert.ok(options.signal instanceof AbortSignal);
    const path=url.slice(base.length);
    calls.push(path);
    const raw=lookup(path,calls.filter(p=>p===path).length,tag);
    return raw instanceof Response?raw:new Response(raw,{headers:{'Content-Type':'application/json'}});
  }
  return Object.assign(get,{calls});
}
function fixture(){
  const files={towns:'snapshots/2098-01-28/towns.json',zones:'snapshots/2098-01-31/zones.json',
    boundaries:'snapshots/2098-01-26/boundaries.geojson',review:'snapshots/2098-01-25/review.json',
    pilot_plans:'snapshots/2098-01-26/pilot-plans.json',excluded:'snapshots/2098-01-22/citywide-links/excluded.json',
    parcel_index:'addresses/index.json',buildings:'buildings/index.json'};
  const proof={source_url:'https://www.seoul.go.kr/example',source_as_of:'2098-01-12',checked_on:'2098-01-15'};
  const data={
    towns:[{id:'t',name:'예시동',district:'강서구'}],
    zones:[{id:'z',town_id:'t',name:'예시 1구역',stage:'조합설립인가',field_evidence:{stage:proof}}],
    boundaries:{type:'FeatureCollection',features:[{type:'Feature',properties:{entity_type:'town',entity_id:'t'},
      geometry:{type:'Polygon',coordinates:[[[1,1],[2,3],[2,2],[1,1]]]}}]},
    excluded:[],pilot_plans:{towns:{}},review:{checked_on:'2098-01-25',sources:[]},
    parcel_index:{districts:[],count:1},buildings:{towns:{}}
  };
  const hashes=Object.fromEntries(Object.keys(files).filter(k=>!['parcel_index','review','excluded'].includes(k))
    .map(k=>[k,digest(JSON.stringify(data[k]))]));
  const manifest={schema_version:1,snapshot_date:'2098-01-31',timezone:'Asia/Seoul',files,
    coverage:{status:'partial',town_records:1,zone_records:1,boundary_features:1},pilot_3d:{hashes}};
  const news={schema_version:1,source_type:'official',collected_on:'2098-01-31',
    items:[{id:'notice',classification:'project',source:'서울시',title:'첫 소식',url:proof.source_url,
      related_sites:[{town_id:'t',zone_id:'z'}],published_on:'2098-01-16',verified_on:'2098-01-18'}]};
  const body=path=>{
    if(path===manifestFile)return JSON.stringify(manifest);
    if(path===newsFile)return JSON.stringify(news);
    const key=Object.keys(files).find(k=>files[k]===path);
    if(!key)throw Error('unexpected request');
    return JSON.stringify(data[key]);
  };
  return {data,manifest,files,news,body,hashes};
}
const sync=(dataDir,get,time=now)=>syncData({dataDir,get,clock:()=>time});
const at=time=>Date.parse('2098-02-01T'+time+':00+09:00');
const scheduled=(dataDir,get,time)=>syncData({dataDir,get,clock:()=>time,scheduled:true});

async function codeOnly(t){
  const root=workspace(t),code=join(root,'code'),dataDir=join(root,'catalog');
  packageRelease('server-code',code);
  mkdirSync(dataDir);
  const api=await import(pathToFileURL(join(code,'server/sync-data.mjs')));
  return {api,code,dataDir,run:(get,time=now,scheduled=false)=>api.syncData({dataDir,get,clock:()=>time,scheduled})};
}

test('code-only first sync publishes nothing until the final check, then serves the entire release and rechecks',async t=>{
  const {api,dataDir,run}=await codeOnly(t),f=fixture(),reader=api.liveCatalog(dataDir);
  let during;
  const get=transport((path,n)=>{
    if(path===manifestFile && n===2){
      during=api.inspectSync(dataDir,now);
      assert.throws(()=>reader(now));
    }
    return f.body(path);
  });
  const first=await run(get);
  assert.deepEqual(get.calls.slice(0,2),['latest.json','news/official.json']);
  assert.equal(during.status,'running');
  assert.equal(during.release,null);
  assert.equal(during.files,0);
  assert.equal(first.check,'full');
  assert.equal(first.files,10);
  assert.equal(first.changed,true);
  const status=api.inspectSync(dataDir,now);
  assert.equal(status.mode,'synced');
  assert.equal(status.status,'ok');
  assert.equal(status.snapshot_date,'2098-01-31');
  assert.equal(status.official_collected_on,'2098-01-31');
  assert.deepEqual(readdirSync(dataDir).sort(),[status.release,'state.json'].sort());
  for(const path of [manifestFile,newsFile,...Object.values(f.files)]){
    assert.equal(readFileSync(join(dataDir,status.release,'moatown-data',path),'utf8'),f.body(path));
  }
  const answer=reader(now)(question);
  assert.equal(answer.entries[0].fact.value,'조합설립인가');
  assert.equal(answer.entries[1].fact.value,'첫 소식');
  const again=transport(f.body);
  assert.equal((await run(again,at('07:30'),true)).check,'recheck');
  assert.equal(again.calls.length,5);
  f.news.items[0].title='후속 소식';
  assert.equal((await run(transport(f.body),at('08:30'),true)).changed,true);
  assert.equal(reader(at('08:31'))(question).entries[1].fact.value,'후속 소식');
});

test('code-only failures stay unavailable without an active release and scheduled retry can bootstrap',async t=>{
  const {api,dataDir,run}=await codeOnly(t),reader=api.liveCatalog(dataDir);
  const initial=api.inspectSync(dataDir,now);
  assert.equal(initial.status,'not_synced');
  assert.equal(initial.mode,'empty');
  assert.equal(initial.snapshot_date,null);
  assert.equal(initial.official_age_days,null);
  assert.throws(()=>reader(now));
  const cases=[
    ['http_response',()=>new Response(null,{status:503})],
    ['invalid_news',(f,p)=>p===newsFile?'{}':f.body(p)],
    ['invalid_path',(f,p)=>p===manifestFile?f.body(p).replace(f.files.review,'../escape.json'):f.body(p)],
    ['download_failed',(f,p)=>{if(p===f.files.zones)throw Error('interrupted');return f.body(p);}],
    ['digest_mismatch',(f,p)=>p===f.files.towns?'[]':f.body(p)],
    ['future_source_date',(f,p)=>p===manifestFile?f.body(p).replace('2098-01-31','2098-02-02'):f.body(p)],
    ['future_source_date',(f,p)=>p===newsFile?f.body(p).replace('2098-01-31','2098-02-02'):f.body(p)],
    ['publication_changed',(f,p,n)=>f.body(p)+(p===newsFile && n===2?' ':'')]
  ];
  for(const [error,body] of cases){
    const f=fixture(),get=transport((p,n)=>body(f,p,n));
    await assert.rejects(run(get,now,true),{message:error});
    if(error==='invalid_path')assert.deepEqual(get.calls,[manifestFile]);
    const status=api.inspectSync(dataDir,now);
    assert.equal(status.status,'failed');
    assert.equal(status.error,error);
    assert.equal(status.release,null);
    assert.equal(status.last_success_at,null);
    assert.equal(status.files,0);
    assert.deepEqual(readdirSync(dataDir),['state.json']);
    assert.throws(()=>reader(now));
  }
  const retry=await run(transport(fixture().body),at('07:30'),true);
  assert.equal(retry.check,'full');
  assert.equal(retry.status,'ok');
  assert.equal(reader(at('07:31'))(question).entries[1].fact.value,'첫 소식');
});

test('code-only failed first pointer rename leaves no orphan blocking a clean retry',async t=>{
  const {api,dataDir,run}=await codeOnly(t),f=fixture(),rename=fs.renameSync;
  const pointer=join(dataDir,'state.json');
  const mock=t.mock.method(fs,'renameSync',(from,to)=>{
    if(to===pointer && JSON.parse(readFileSync(from)).result==='ok')throw Error('write failure');
    return rename(from,to);
  });
  syncBuiltinESMExports();
  try{
    await assert.rejects(run(transport(f.body)),/local_io/);
  }finally{
    mock.mock.restore();
    syncBuiltinESMExports();
  }
  assert.equal(api.inspectSync(dataDir,now).status,'failed');
  assert.deepEqual(readdirSync(dataDir),['state.json']);
  assert.throws(()=>api.liveCatalog(dataDir)(now));
  assert.equal((await run(transport(f.body))).status,'ok');
});

test('code-only server retains its first good release across source and companion date regressions',async t=>{
  const {api,dataDir,run}=await codeOnly(t),initial=fixture();
  initial.manifest.snapshot_date=initial.news.collected_on='2098-02-01';
  const first=await run(transport(initial.body),at('07:00'),true);
  const active=api.inspectSync(dataDir,now).release;
  for(const key of ['snapshot_date','official_collected_on','review']){
    const f=fixture();
    if(key!=='snapshot_date')f.manifest.snapshot_date='2098-02-01';
    if(key!=='official_collected_on')f.news.collected_on='2098-02-01';
    if(key==='review')f.files.review='snapshots/2098-01-24/review.json';
    f.news.items[0].title='후퇴한 자료';
    await assert.rejects(run(transport(f.body),at('07:30'),true),
      {message:key==='review'?'older_snapshot_file':'older_source_date'});
    const status=api.inspectSync(dataDir,at('07:30'));
    assert.equal(status.release,active);
    assert.equal(status.last_success_at,first.last_success_at);
    assert.equal(api.liveCatalog(dataDir)(at('07:31'))(question).entries[1].fact.value,'첫 소식');
    assert.deepEqual(readdirSync(dataDir).sort(),[active,'state.json'].sort());
  }
});

test('code-only bootstrap never bypasses a missing pointer, damaged active release or incomplete packaged inputs',async t=>{
  const {api,code,dataDir,run}=await codeOnly(t),f=fixture();
  await run(transport(f.body));
  const pointer=join(dataDir,'state.json'),state=JSON.parse(readFileSync(pointer));
  const get=transport(f.body);
  rmSync(pointer);
  await assert.rejects(run(get),/missing_pointer/);
  writeFileSync(pointer,JSON.stringify({...state,result:'failed',active:null}));
  await assert.rejects(run(get),/invalid_state/);
  writeFileSync(pointer,JSON.stringify(state));
  rmSync(join(dataDir,state.active.id,'moatown-data',f.files.zones));
  await assert.rejects(run(get));
  assert.equal(JSON.parse(readFileSync(pointer)).active.id,state.active.id);
  const incomplete=join(code,'moatown-data');
  mkdirSync(incomplete);
  writeFileSync(join(incomplete,manifestFile),f.body(manifestFile));
  const fresh=workspace(t);
  await assert.rejects(api.syncData({dataDir:fresh,get,clock:()=>now}));
  assert.deepEqual(get.calls,[]);
});

test('bounded morning checks catch a same-date feed correction, a later map and an unpinned-only edit',async t=>{
  const dir=workspace(t),f=fixture(),reader=liveCatalog(dir);
  const first=await scheduled(dir,transport(f.body),at('07:00'));
  assert.equal(first.check,'full');
  const before=inspectSync(dir,at('07:01'));
  const controls=[manifestFile,newsFile,f.files.excluded,f.files.review,f.files.parcel_index];
  const get=transport(f.body);
  const unchanged=await scheduled(dir,get,at('07:30'));
  assert.equal(unchanged.check,'recheck');
  assert.equal(unchanged.changed,false);
  assert.deepEqual(get.calls.slice().sort(),controls.slice().sort());
  assert.equal(inspectSync(dir,at('07:30')).release,before.release);
  assert.equal(unchanged.snapshot_age_days,1);
  assert.equal(unchanged.official_age_days,1);
  assert.equal(unchanged.last_success_at,new Date(at('07:30')).toISOString());
  const pinned=reader(at('07:30'));
  f.news.items[0].title='오전 배포 정정';
  const lateNews=transport(f.body);
  const news=await scheduled(dir,lateNews,at('08:30'));
  assert.equal(news.check,'full');
  assert.equal(news.changed,true);
  assert.deepEqual(lateNews.calls.slice().sort(),[...controls,...controls].sort());
  assert.equal(pinned(question).entries[1].fact.value,'첫 소식');
  assert.equal(reader(at('08:31'))(question).entries[1].fact.value,'오전 배포 정정');
  f.data.zones[0].stage='사업시행계획인가';
  f.hashes.zones=digest(JSON.stringify(f.data.zones));
  const lateMap=transport(f.body);
  assert.equal((await scheduled(dir,lateMap,at('10:00'))).changed,true);
  assert.deepEqual(lateMap.calls.filter(path=>!controls.includes(path)),[f.files.zones]);
  assert.equal(reader(at('10:01'))(question).entries[0].fact.value,'사업시행계획인가');
  f.data.review.checked_on='2098-01-29';
  assert.equal((await scheduled(dir,transport(f.body),at('12:00'))).changed,true);
  const status=inspectSync(dir,at('12:01'));
  const raw=readFileSync(join(dir,status.release,'moatown-data',f.files.review),'utf8');
  assert.equal(JSON.parse(raw).checked_on,'2098-01-29');
  assert.equal(readdirSync(dir).filter(p=>p.startsWith('release-')).length,4);
});

test('only verified strong per-file ETags allow 304 reuse; manual and next KST day still run full checks',async t=>{
  const dir=workspace(t),f=fixture();
  const response=path=>new Response(f.body(path),{headers:{ETag:'"'+digest(f.body(path))+'"'}});
  const full=()=>transport((path,n,tag)=>{assert.equal(tag,undefined);return response(path);});
  const conditions=[];
  const conditional=()=>transport((path,n,tag)=>{
    const current=response(path);
    if(!tag)return current;
    conditions.push(path);
    if(tag!==current.headers.get('ETag'))return current;
    return new Response(null,{status:304,headers:{ETag:tag}});
  });
  await scheduled(dir,full(),at('07:00'));
  const check=conditional();
  const again=await scheduled(dir,check,at('07:30'));
  assert.equal(again.changed,false);
  assert.equal(conditions.length,5);
  assert.deepEqual(conditions,check.calls);
  f.news.items[0].title='수정된 소식';
  const changed=await scheduled(dir,conditional(),at('08:30'));
  assert.equal(changed.changed,true);
  assert.equal(liveCatalog(dir)(at('08:30'))(question).entries[1].fact.value,'수정된 소식');
  const invalid=transport(()=>new Response(null,{status:304,headers:{ETag:'"wrong"'}}));
  await assert.rejects(scheduled(dir,invalid,at('10:00')),/http_response/);
  assert.equal(inspectSync(dir,at('10:00')).last_success_at,changed.last_success_at);
  assert.equal((await scheduled(dir,full(),at('12:00'))).check,'full');
  assert.equal((await sync(dir,full(),at('13:00'))).check,'full');
  const tomorrow=at('07:00')+86400000;
  assert.equal(inspectSync(dir,tomorrow).overdue,true);
  assert.equal((await scheduled(dir,full(),tomorrow)).check,'full');
  await assert.rejects(sync(dir,transport(()=>new Response(null,{status:304})),tomorrow+1),/http_response/);
});

test('weak validators and new companion paths require a body; aborted updates cannot replace cached validators',async t=>{
  const dir=workspace(t),f=fixture();
  const initial=transport(path=>new Response(f.body(path),{headers:{
    ETag:path===newsFile?'W/"old"':'"original"'
  }}));
  await scheduled(dir,initial,at('07:00'));
  const before=inspectSync(dir,at('07:00'));
  f.files.review='snapshots/2098-01-31/review.json';
  const interrupted=transport((path,n,tag)=>{
    if(n===1 && path===manifestFile)assert.equal(tag,'"original"');
    if(path===newsFile || path===f.files.review)assert.equal(tag,undefined);
    if(path===f.files.review)return new Response(null,{status:304});
    return new Response(f.body(path),{headers:{ETag:'"new"'}});
  });
  await assert.rejects(scheduled(dir,interrupted,at('07:30')),/http_response/);
  assert.ok(interrupted.calls.includes(f.files.review));
  const failed=JSON.parse(readFileSync(join(dir,'state.json'),'utf8'));
  assert.equal(failed.active.id,before.release);
  assert.equal(failed.active.etags[manifestFile],'"original"');
  assert.equal(failed.active.etags[newsFile],undefined);
  assert.equal(failed.last_success_at,before.last_success_at);
  assert.equal((await scheduled(dir,transport(f.body),at('08:30'))).changed,true);
});

test('an outage or moving Pages publication preserves the last good release until the next scheduled check',async t=>{
  const dir=workspace(t),f=fixture();
  const outage=()=>transport(()=>new Response(null,{status:503}));
  await assert.rejects(scheduled(dir,outage(),at('07:00')),/http_response/);
  const recovery=await scheduled(dir,transport(f.body),at('07:30'));
  assert.equal(recovery.check,'full');
  const active=inspectSync(dir,at('07:30')).release;
  await assert.rejects(scheduled(dir,outage(),at('08:30')),/http_response/);
  const reader=liveCatalog(dir);
  assert.equal(reader(at('08:31'))(question).data_status.status,'failed');
  f.news.items[0].title='늦게 올라온 소식';
  const moving=transport((path,n)=>f.body(path)+(path===newsFile && n===2?' ':''));
  await assert.rejects(scheduled(dir,moving,at('10:00')),/publication_changed/);
  const status=inspectSync(dir,at('10:00'));
  assert.equal(status.release,active);
  assert.equal(status.last_success_at,recovery.last_success_at);
  assert.equal(status.error,'publication_changed');
  assert.equal(reader(at('10:01'))(question).entries[1].fact.value,'첫 소식');
  assert.ok(!existsSync(join(dir,'sync.lock')));
  await scheduled(dir,transport(f.body),at('12:00'));
  assert.equal(reader(at('12:01'))(question).entries[1].fact.value,'늦게 올라온 소식');
  assert.equal(inspectSync(dir,at('12:01')).status,'ok');
});

test('offline mirror of the full checkout includes every exact direct reference and rechecks unpinned inputs',async t=>{
  const dir=workspace(t);
  const manifest=JSON.parse(readFileSync(join(bundledRoot,manifestFile)));
  const paths=manifestEntries(manifest);
  const allowed=new Set([manifestFile,newsFile,...paths.map(e=>e.path)]);
  const get=transport(path=>{
    assert.ok(allowed.has(path));
    return readFileSync(join(bundledRoot,path));
  });
  const result=await sync(dir,get);
  assert.deepEqual(new Set(get.calls),allowed);
  assert.equal(result.files,allowed.size);
  const root=join(dir,inspectSync(dir,now).release,'moatown-data');
  for(const path of allowed){
    assert.ok(readFileSync(join(root,path)).equals(readFileSync(join(bundledRoot,path))),path);
    const pinned=paths.find(e=>e.path===path)?.hash;
    assert.equal(get.calls.filter(p=>p===path).length,pinned?1:2);
  }
  const count=get.calls.length;
  const check=await scheduled(dir,get,at('07:30'));
  assert.equal(check.check,'recheck');
  assert.equal(check.changed,false);
  const controls=[manifestFile,newsFile,...paths.filter(e=>!e.hash).map(e=>e.path)];
  assert.deepEqual(get.calls.slice(count).sort(),controls.sort());
  assert.deepEqual(readdirSync(dir).sort(),[inspectSync(dir,at('07:30')).release,'state.json'].sort());
});

test('07:00 hot swap, news-only refresh, stable re-run, and late data are distinguishable',async t=>{
  const dir=workspace(t),f=fixture(),reader=liveCatalog(dir);
  const initial=reader(now);
  assert.equal(initial(question).data_status.status,'not_synced');
  const first=await sync(dir,transport(f.body));
  assert.equal(first.changed,true);assert.equal(first.coverage,'partial');
  const pinned=reader(now);
  assert.equal(pinned(question).entries[1].fact.value,'첫 소식');
  f.news.collected_on='2098-02-01';
  f.news.items[0].title='변경된 소식';
  f.news.items[0].verified_on='2098-01-29';
  const get=transport(f.body);
  const next=await sync(dir,get,now+5000);
  assert.ok(!get.calls.includes(f.files.towns));
  assert.equal(next.snapshot_date,'2098-01-31');
  assert.equal(next.official_collected_on,'2098-02-01');
  assert.equal(pinned(question).entries[1].fact.value,'첫 소식');
  const answer=reader(now+5001)(question);
  assert.equal(answer.entries[1].fact.value,'변경된 소식');
  assert.equal(answer.entries[1].fact.checked_on,'2098-01-29');
  assert.equal(answer.entries[0].fact.checked_on,'2098-01-15');
  assert.equal(answer.data_status.status,'ok');
  assert.match(syncNotice(answer.data_status),/2098-01-31.*2098-02-01/);
  const current=inspectSync(dir,now+5001);
  assert.equal((await sync(dir,transport(f.body),now+6000)).changed,false);
  assert.equal(inspectSync(dir,now+6001).release,current.release);
  assert.equal(inspectSync(dir,now+86400000).overdue,true);
  assert.equal(readdirSync(dir).filter(p=>p.startsWith('release-')).length,2);
});

test('a new dated zone snapshot switches atomically and a broken relationship cannot supersede it',async t=>{
  const dir=workspace(t),f=fixture(),reader=liveCatalog(dir);
  await sync(dir,transport(f.body));
  const previous=reader(now);
  f.files.zones='snapshots/2098-02-01/zones.json';
  f.manifest.snapshot_date='2098-02-01';
  const zone=f.data.zones[0];
  zone.stage='사업시행계획인가';
  f.hashes.zones=digest(JSON.stringify(f.data.zones));
  const download=transport(f.body);
  const result=await sync(dir,download,now+1000);
  assert.ok(download.calls.includes(f.files.zones));
  assert.equal(result.official_age_days,1);
  assert.equal(result.snapshot_age_days,0);
  assert.equal(previous(question).entries[0].fact.value,'조합설립인가');
  assert.equal(reader(now+2000)(question).entries[0].fact.value,'사업시행계획인가');
  const path=join(dir,inspectSync(dir,now+2000).release,'moatown-data');
  assert.ok(existsSync(join(path,f.files.towns)) && existsSync(join(path,f.files.zones)));
  assert.ok(!existsSync(join(path,'snapshots/2098-01-31/zones.json')));
  zone.town_id='missing';
  f.hashes.zones=digest(JSON.stringify(f.data.zones));
  await assert.rejects(sync(dir,transport(f.body),now+3000),/unknown_news_site|invalid_catalog/);
  assert.equal(liveCatalog(dir)(now+4000)(question).entries[0].fact.value,'사업시행계획인가');
});

test('a missing companion, mismatched hashes, invalid feed or moving source never replace the last good set',async t=>{
  const dir=workspace(t);
  await sync(dir,transport(fixture().body));
  const before=inspectSync(dir,now);
  const reader=liveCatalog(dir);
  const cases=[
    ['http_response',(f,p)=>p===f.files.review?new Response(null,{status:404}):f.body(p)],
    ['http_response',()=>new Response(null,{status:302,headers:{Location:'https://outside.invalid/'}})],
    ['invalid_json',(f,p)=>p===newsFile?'{broken':f.body(p)],
    ['invalid_news',(f,p)=>p===newsFile?JSON.stringify({...f.news,source_type:'media'}):f.body(p)],
    ['invalid_news_item',(f,p)=>p===newsFile?f.body(p).replace('www.seoul.go.kr','example.invalid'):f.body(p)],
    ['unknown_news_site',(f,p)=>p===newsFile?f.body(p).replace('"zone_id":"z"','"zone_id":"other"'):f.body(p)],
    ['publication_changed',(f,p,n)=>f.body(p)+(p===manifestFile && n===2?' ':'')],
    ['publication_changed',(f,p,n)=>f.body(p)+(p===newsFile && n===2?' ':'')],
    ['publication_changed',(f,p,n)=>f.body(p)+(p===f.files.excluded && n===2?' ':'')],
    ['older_source_date',(f,p)=>p===newsFile?f.body(p).replace('2098-01-31','2098-01-30'):f.body(p)],
    ['future_source_date',(f,p)=>p===newsFile?f.body(p).replace('2098-01-31','2098-02-02'):f.body(p)],
    ['file_too_large',()=>new Response('{}',{headers:{'content-length':String(fileLimit+1)}})],
    ['download_failed',()=>{throw Error('fixture network interruption');}],
    ['invalid_catalog',(f,p)=>p===manifestFile?f.body(p).replace('"town_records":1','"town_records":2'):f.body(p)],
    ['digest_mismatch',(f,p)=>p===manifestFile?f.body(p).replace(f.hashes.zones,'a'.repeat(64)):f.body(p)]
  ];
  for(const [code,make] of cases){
    const f=fixture();
    await assert.rejects(sync(dir,transport((p,n)=>make(f,p,n)),now+1000),{message:code});
    const status=inspectSync(dir,now+1001);
    assert.equal(status.release,before.release);
    assert.equal(status.last_success_at,before.last_success_at);
    assert.equal(status.error,code);
    const answer=reader(now+1001)(question);
    assert.equal(answer.entries[1].fact.value,'첫 소식');
    assert.match(syncNotice(answer.data_status),/동기화 실패/);
    assert.ok(!existsSync(join(dir,'sync.lock')));
    assert.equal(readdirSync(dir).filter(p=>p.startsWith('release-')).length,1);
  }
  await sync(dir,transport(fixture().body),now+2000);
  assert.equal(reader(now+2001)(question).data_status.status,'ok');
});

test('manifest rejects missing, external, ambiguous, escaping and invalid snapshot references before requesting them',async t=>{
  for(const path of ['../../outside','/etc/hosts','https://other.invalid/towns.json','snapshots/2098-01-28/%2e%2e/towns.json',
    'snapshots/2098-02-30/towns.json','snapshots/2098-01-28/towns.json?next','snapshots\\2098-01-28\\towns.json',null]){
    const f=fixture();f.files.towns=path;
    assert.throws(()=>manifestEntries(f.manifest));
  }
  const dir=workspace(t),f=fixture();
  delete f.files.zones;
  const get=transport(f.body);
  await assert.rejects(sync(dir,get));
  assert.deepEqual(get.calls,[manifestFile]);
  const status=inspectSync(dir,now);
  assert.equal(status.status,'failed');assert.equal(status.mode,'packaged');
  assert.equal(status.last_success_at,null);
});

test('one writer at a time; an incomplete run leaves active readers pinned and a damaged new generation falls back',async t=>{
  const dir=workspace(t),f=fixture();
  await sync(dir,transport(f.body));
  let ready,proceed;
  const started=new Promise(resolve=>{ready=resolve;});
  const resume=new Promise(resolve=>{proceed=resolve;});
  f.news.items[0].title='다음 자료';
  const pending=sync(dir,async(...args)=>{ready();await resume;return transport(f.body)(...args);},now+500);
  await started;
  assert.equal(liveCatalog(dir)(now+501)(question).entries[1].fact.value,'첫 소식');
  assert.equal(inspectSync(dir,now+501).status,'running');
  await assert.rejects(sync(dir,transport(f.body)),{message:'already_running'});
  proceed();await pending;
  const status=inspectSync(dir,now+502);
  writeFileSync(join(dir,status.release,'moatown-data',f.files.zones),'[]');
  const answer=liveCatalog(dir)(now+503)(question);
  assert.equal(answer.entries[1].fact.value,'첫 소식');
  assert.equal(answer.data_status.status,'read_failed');
  assert.match(syncNotice(answer.data_status),/읽기 실패/);
});
