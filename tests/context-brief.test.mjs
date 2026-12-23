import test from 'node:test';
import assert from 'node:assert/strict';
import {cpSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {createServer} from 'node:http';
import {once} from 'node:events';

const root=new URL('../',import.meta.url);
const site='https://moatownmap.com';
const manifest=JSON.parse(readFileSync(new URL('moatown-data/latest.json',root),'utf8'));

// Run the real Pages command in a private directory, also on a fresh checkout without /towns/.
function fixture(t){
  const dir=mkdtempSync(join(tmpdir(),'moatown-brief-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  for(const path of ['CNAME','index.html','news.html','qa.html','project-url.mjs','detail-format.mjs',
    'scripts/build-sitemap.mjs','scripts/project-html.mjs','scripts/context-brief.mjs',
    'glossary-translator.mjs','moatown-data/latest.json','moatown-data/news','moatown-data/updates/checks.json','moatown-data/'+manifest.files.towns,
    'moatown-data/'+manifest.files.zones]){
    cpSync(new URL(path,root),join(dir,path),{recursive:true});
  }
  const read=path=>readFileSync(join(dir,path),'utf8');
  const write=(path,value)=>writeFileSync(join(dir,path),typeof value==='string'?value:JSON.stringify(value));
  const json=path=>JSON.parse(read(path));
  const build=()=>execFileSync(process.execPath,['scripts/build-sitemap.mjs'],{cwd:dir,stdio:'pipe'});
  return {read,write,json,build};
}

async function serve(t,read){
  const server=createServer(({url},response)=>{
    try{
      const body=read(url.endsWith('/')?url+'index.html':url);
      response.setHeader('Content-Type',url.endsWith('.json')?'application/json':'text/html');
      response.end(body);
    }catch{response.writeHead(404).end();}
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  return 'http://127.0.0.1:'+server.address().port;
}

test('every published HTML has one reachable JSON for its canonical, without running page scripts',async t=>{
  const {build,read,json}=fixture(t);
  build();
  const host=await serve(t,read);
  const towns=json('moatown-data/'+manifest.files.towns),zones=json('moatown-data/'+manifest.files.zones);
  const urls=[...read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map(m=>m[1]);
  assert.equal(urls.length,3+towns.length+zones.length);
  const seen=new Map();
  for(const url of urls){
    const path=new URL(url).pathname;
    const response=await fetch(host+path);
    assert.equal(response.status,200,url);
    const html=await response.text(),head=html.split('</head>')[0];
    assert.ok(head.includes('<link rel="canonical" href="'+url+'">'),url);
    assert.ok(head.includes('<meta property="og:url" content="'+url+'">'),url);
    if(path==='/' || path.startsWith('/towns/')){
      const endpoints=[...head.matchAll(/<meta name="moatown-chat-endpoint" content="([^"]*)">/g)];
      assert.deepEqual(endpoints.map(m=>m[1]),['https://chat.moatownmap.com/api/chat'],url);
      const mascot=html.match(/id="chat-toggle"[^>]*aria-expanded="false"[^>]*>\s*<img src="([^"]+)"/);
      assert.ok(mascot,url);
      const icon=new URL(mascot[1],new URL(head.match(/<base href="([^"]+)"/)?.[1]??response.url,response.url));
      assert.equal(icon.href,host+'/assets/chat-mascot.webp'+icon.search,url);
      assert.match(icon.search,/^\?v=[0-9a-f]{12}$/,url);
      assert.doesNotMatch(html,/지도 범례|레이어·범례/,url);
      assert.match(html,/id="chat-panel"/,url);
    }
    const links=head.match(/<link [^>]*type="application\/json"[^>]*>/g)??[];
    assert.equal(links.length,1,url);
    assert.match(links[0],/rel="alternate"/);
    assert.match(links[0],/title="AI 컨텍스트 브리프"/);
    const base=new URL(head.match(/<base href="([^"]+)"/)?.[1]??response.url,response.url);
    const link=new URL(links[0].match(/href="([^"]+)"/)[1],base);
    assert.equal(link.origin,host);
    assert.equal(link.pathname,'/briefs'+(path.endsWith('/')?path+'index.json':path.replace('.html','.json')));
    assert.ok(!seen.has(link.pathname));
    const result=await fetch(link);
    assert.equal(result.status,200,url);
    const raw=await result.text(),brief=JSON.parse(raw);
    assert.ok(Buffer.byteLength(raw)<4096,url);
    assert.doesNotMatch(raw,/moatown-watches|localStorage|"seen"|"baseline"/);
    assert.equal(brief.version,1);
    assert.equal(brief.page_url,url);
    assert.ok(brief.title && brief.summary);
    const [,category,town,zone]=path.split('/');
    if(category==='towns'){
      assert.equal(brief.type,zone?'zone':'town');
      assert.equal(brief.town_id,town);
      assert.equal(brief.zone_id,zone||undefined);
      assert.equal(brief.snapshot_date,manifest.snapshot_date);
      assert.equal(brief.coverage,manifest.coverage.status);
      const record=zone?zones.find(z=>z.town_id===town&&z.id===zone):towns.find(r=>r.id===town);
      assert.ok(brief.title.includes(record.name));
      assert.equal(brief.source_url,site+'/moatown-data/'+manifest.files[zone?'zones':'towns']);
      if(brief.stage){
        assert.equal(brief.stage.value,zone?record.stage:record.management_plan_stage);
        assert.match(brief.stage.source_url,/^https:\/\//);
        assert.match(brief.stage.checked_on,/^\d{4}-\d{2}-\d{2}$/);
      }
    }
    seen.set(link.pathname,raw);
  }
  const map=json('briefs/index.json'),news=json('briefs/news.json'),qa=json('briefs/qa.json');
  assert.equal(map.coverage,'partial');
  assert.equal(map.town_count,towns.length);
  assert.equal(map.zone_count,zones.length);
  assert.equal(map.source_url,site+'/moatown-data/latest.json');
  for(const type of ['official','media']){
    const feed=json('moatown-data/news/'+type+'.json');
    assert.equal(news[type].collected_on,feed.collected_on);
    const item=feed.items.find(i=>i.id===news[type].latest.id);
    assert.equal(news[type].latest.title,item.title);
    assert.equal(news[type].latest.source_url,item.url);
    assert.equal(news[type].latest.verified_on,item.verified_on);
  }
  assert.equal(qa.topics.length,3);
  assert.match(qa.topics[0].excerpt,/모아주택/);
  assert.match(qa.topics[0].source_url,/^https:\/\/news.seoul.go.kr/);
  assert.match(qa.topics[1].source_label,/고시문 예시/);
  const [,association,older]=read('qa.html').match(/조합 운영과 업체 선정 확인일 <time datetime="([^"]+)".*기존 문답 확인일 <time datetime="([^"]+)"/);
  assert.deepEqual(qa.topics.map(q=>q.checked_on),[older,older,association]);
  const target=json('briefs/towns/mt-202603-public-010/mz-seoul-11000uq120ps202505310440/index.json');
  const evidence=zones.find(z=>z.id===target.zone_id).field_evidence.stage;
  assert.equal(target.stage.source_as_of,evidence.source_as_of);
  assert.equal(target.stage.checked_on,evidence.checked_on);
  assert.equal(target.stage.source_url,evidence.source_url);
  build();
  for(const [path,raw] of seen)assert.equal(read(path),raw,path);
});

const official='https://www.seoul.go.kr/a?one=1&two=2#page=4';
const proof={source_url:official,checked_on:'2026-11-11',source_as_of:'2026-11-01'};
const town={id:'a',district:'서울',name:'가동',management_plan_stage:'관리계획 승인고시',
  management_plan_notices:[{site:'가동',notice_kind:'신규',notice_url:official,notice_date:'2026-01-02',checked_on:'2026-01-03'}]};
const zone={town_id:'a',id:'b',name:'A&B "1" </title><script>1</script>',stage:'착공',field_evidence:{stage:proof}};
function example(t){
  const files=fixture(t);
  const setRecords=(towns,zones)=>{
    files.write('moatown-data/'+manifest.files.towns,towns);
    files.write('moatown-data/'+manifest.files.zones,zones);
  };
  setRecords([town],[zone]);
  return {...files,setRecords};
}

test('site-specific evidence, escaping and independent official posts survive a rebuild with changed inputs',t=>{
  const {build,read,json,write,setRecords}=example(t);
  const item={id:'post',title:'사업 공고',url:official,classification:'project',published_on:'2026-11-05',
    verified_on:'2026-11-07',related_sites:[{town_id:'a',zone_id:'b'}]};
  const items=[item,...[{town_id:'a'},{town_id:'x',zone_id:'b'},{town_id:'a',zone_id:'sibling'}].map((site,i)=>
    ({...item,id:'other-'+i,published_on:'2026-11-06',related_sites:[site]})),
    {...item,id:'bad',url:'javascript:alert(1)',published_on:'2026-11-07'},
    {...item,id:'unknown',verified_on:null,published_on:'2026-11-07'}];
  write('moatown-data/news/official.json',{source_type:'official',collected_on:'2026-12-01',items});
  build();
  const parent=json('briefs/towns/a/index.json'),child=()=>json('briefs/towns/a/b/index.json');
  assert.equal(parent.stage.source_as_of,'2026-01-02');
  assert.equal(parent.stage.checked_on,'2026-01-03');
  assert.equal(parent.recent_official.id,'other-0');
  assert.equal(child().recent_official.id,'post');
  assert.equal(child().recent_official.published_on,'2026-11-05');
  assert.equal(child().recent_official.verified_on,'2026-11-07');
  assert.deepEqual(child().stage,{...proof,value:'착공'});
  assert.ok(child().title.includes(zone.name));
  assert.ok(read('towns/a/b/index.html').includes('A&amp;B &quot;1&quot; &lt;/title&gt;&lt;script&gt;'));
  assert.ok(!read('towns/a/b/index.html').includes(zone.name));
  setRecords([{...town,management_plan_notices:[]}],[{...zone,stage:null,field_evidence:{stage_review:proof}}]);
  build();
  assert.equal(child().stage,null);
  assert.equal(json('briefs/towns/a/index.json').stage,null);
  assert.doesNotMatch(child().summary,/착공/);
  assert.equal(child().recent_official.id,'post');
});

test('a feed refresh updates the news and exact site even with an unchanged map snapshot',t=>{
  const {build,json,read,write}=example(t);
  const path='moatown-data/news/official.json',detail='briefs/towns/a/b/index.json';
  const post={id:'first',title:'기존 공고',url:official,classification:'project',published_on:'2026-12-12',
    verified_on:'2026-12-13',related_sites:[{town_id:'a',zone_id:'b'}]};
  const feed={source_type:'official',collected_on:'2026-12-14',items:[post]};
  write(path,feed);
  build();
  const previous=json(detail),parent=read('briefs/towns/a/index.json');
  assert.equal(previous.recent_official.id,'first');
  const next={...post,id:'second',title:'추가 공고',url:'https://www.seoul.go.kr/notice?id=2',
    published_on:'2026-12-18',verified_on:'2026-12-20'};
  feed.items.push(next);
  feed.collected_on='2026-12-21';
  write(path,feed);
  build();
  const expected={id:'second',title:'추가 공고',source_url:next.url,published_on:'2026-12-18',verified_on:'2026-12-20'};
  assert.deepEqual(json('briefs/news.json').official.latest,expected);
  assert.equal(json('briefs/news.json').official.collected_on,'2026-12-21');
  assert.deepEqual(json(detail),{...previous,recent_official:expected});
  assert.equal(read('briefs/towns/a/index.json'),parent);
  next.verified_on='2026-12-21';
  write(path,feed);
  build();
  assert.equal(json(detail).recent_official.verified_on,'2026-12-21');
  assert.equal(json('briefs/news.json').official.latest.verified_on,'2026-12-21');
  next.verified_on=null;
  write(path,feed);
  build();
  assert.deepEqual(json(detail),previous);
  assert.equal(json('briefs/news.json').official.latest.id,'first');
});

test('check-only refreshes report partial failures separately from story and stage verification',t=>{
  const {build,json,read,write}=example(t);
  const path='moatown-data/updates/checks.json',map='briefs/index.json';
  const checks={schema_version:1,runs:[]};
  write(path,checks);
  build();
  const news=read('briefs/news.json'),detail=read('briefs/towns/a/b/index.json');
  const previous=json(map);
  assert.equal(previous.latest_check,null);
  const run={checked_at:'2026-12-21T07:03:39+09:00',published_changes:4,
    sources:[{name:'명부',url:official,status:'failed'},{name:'시보',url:official,status:'checked'}]};
  checks.runs.push({...run,checked_at:'2026-12-21T07:04:00'},run,{...run,checked_at:'2026-12-20T22:00:00Z'});
  write(path,checks);
  build();
  assert.deepEqual(json(map),{...previous,latest_check:{source_url:site+'/moatown-data/updates/checks.json',
    checked_at:run.checked_at,sources_checked:1,sources_failed:1,published_changes:4}});
  run.published_changes=null;
  write(path,checks);
  build();
  assert.equal(json(map).latest_check.published_changes,null);
  assert.equal(read('briefs/news.json'),news);
  assert.equal(read('briefs/towns/a/b/index.json'),detail);
});

test('empty, inferred, non-official or undated stages stay unknown without borrowing other dates',t=>{
  const {build,json,setRecords}=example(t);
  const invalid=[{checked_on:null},{checked_on:'2026-02-30'},{checked_on:' '},{source_url:''},{source_url:'https://news.example.org/'},
    {source_url:'https://www.seoul.go.kr@evil.example/'},{source_url:'https://evil.example@www.seoul.go.kr/'},
    {source_url:'javascript:alert(1)'},{kind:'on_site_press_report'},{source_type:'media'},
    {zone_id:'another'},{town_id:'another'},{checked_on:'2026-10-31'}];
  const zones=invalid.map((change,i)=>({...zone,id:'z'+i,last_verified_at:'2026-11-30',field_evidence:{stage:{...proof,...change}}}));
  for(const stage of [null,'','  ','미확인','미고시'])zones.push({...zone,id:'z'+zones.length,stage});
  setRecords([{...town,management_plan_stage:null}],zones);
  build();
  for(const z of zones)assert.equal(json('briefs/towns/a/'+z.id+'/index.json').stage,null,z.id);
  assert.equal(json('briefs/towns/a/index.json').stage,null);
});

test('a scoped child notice cannot certify the parent and a month is not rounded to a day',t=>{
  const {build,json,setRecords}=example(t);
  const scoped={...proof,scope:'가동 A-1',source_as_of:'2026-09'};
  setRecords([{...town,field_evidence:{management_plan_stage:scoped}}],
    [{...zone,name:'가동 A-1구역',field_evidence:{stage:scoped}}]);
  build();
  assert.equal(json('briefs/towns/a/index.json').stage,null);
  const {stage}=json('briefs/towns/a/b/index.json');
  assert.equal(stage.source_as_of,'2026-09');
  assert.equal(stage.scope,'가동 A-1');
});

test('a removed ID retires only untouched generated outputs, never a locally edited page',t=>{
  const {build,read,write,setRecords}=example(t);
  const html='towns/a/b/index.html',json='briefs/towns/a/b/index.json';
  build();
  setRecords([town],[]);
  build();
  assert.doesNotMatch(read('sitemap.xml'),/towns\/a\/b\//);
  for(const path of [html,json])assert.throws(()=>read(path),{code:'ENOENT'});
  setRecords([town],[zone]);
  build();
  const edited=read(html)+'<!-- local change -->';
  write(html,edited);
  setRecords([town],[]);
  assert.throws(build,/towns\/a\/b/);
  assert.equal(read(html),edited);
});

test('duplicate or escaping project IDs and ambiguous discovery links fail the build',t=>{
  const {build,read,write,setRecords}=example(t);
  for(const id of ['../escape','a%2fb','..','',null,'x\\y']){
    setRecords([town],[{...zone,id}]);
    assert.throws(build,/ID/);
  }
  setRecords([town],[zone,zone]);
  assert.throws(build,/ID/);
  setRecords([town],[zone,{...zone,id:'B'}]);
  assert.throws(build,/ID/);
  setRecords([town],[zone]);
  const html=read('qa.html');
  const link=html.match(/<link [^>]*type="application\/json"[^>]*>/)?.[0];
  assert.ok(link);
  for(const replacement of ['',link+link,link.replace('alternate','other'),link.replace('/briefs/qa.json','//example.org/a.json')]){
    write('qa.html',html.replace(link,replacement));
    assert.throws(build,/qa\.html/);
  }
});
