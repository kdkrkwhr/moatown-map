import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtempSync,readFileSync,rmSync,writeFileSync,unlinkSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {clientAddress,createChatServer,localOptions,serverOptions} from '../server/chat.mjs';
import {dailyBudget,initializeUsage,kstDay,readStats,readUsage} from '../server/usage.mjs';
import {responsesAdapter} from '../server/responses.mjs';
import {createCatalog} from '../chat-core.mjs';

const input={townId:'mock-town',zoneId:'mock-zone',question:'단계와 세대수'};
function load(){
  const evidence={source_url:'https://www.seoul.go.kr/fixture',checked_on:'2026-12-10'};
  return createCatalog({
    manifest:{snapshot_date:'2026-12-19',files:{towns:'towns.json',zones:'zones.json'}},
    towns:[{id:input.townId,district:'중랑구',name:'예시동'}],
    zones:[{id:input.zoneId,town_id:input.townId,name:'예시 1구역',stage:'사업시행계획인가',planned_units_total:419,
      field_evidence:{stage:evidence,planned_units_total:{...evidence,kind:'approved_project_plan'}}}],
    official:{source_type:'official',items:[]}
  });
}
const origin='https://map.invalid',endpoint='https://provider.invalid/v1/responses';
const config={MOATOWN_CHAT_MODE:'responses',MOATOWN_CHAT_PORT:'8787',MOATOWN_CHAT_ORIGIN:origin,
  MOATOWN_CHAT_USAGE_FILE:'injected-by-test.sqlite',
  OPENAI_MODEL:'fixture-model',OPENAI_RESPONSES_URL:endpoint,OPENAI_API_KEY:'test-only',
  MOATOWN_CHAT_PER_MINUTE:'30',MOATOWN_CHAT_DAILY_REQUESTS:'100',MOATOWN_CHAT_DAILY_TOKENS:'60000',
  MOATOWN_CHAT_MAX_INPUT_TOKENS:'4096',MOATOWN_CHAT_MAX_OUTPUT_TOKENS:'128',
  MOATOWN_CHAT_CONCURRENT:'2',MOATOWN_CHAT_TIMEOUT_MS:'1000'};
function success(result={order:['units','stage'],followUp:'news'}){
  return {status:'completed',usage:{input_tokens:210,output_tokens:36},output:[
    {type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(result)}]}]};
}
function storePath(t){
  const dir=mkdtempSync(join(tmpdir(),'moatown-usage-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return join(dir,'usage.sqlite');
}
function store(t,clock=Date.now){
  const file=storePath(t);
  initializeUsage(file,clock());
  return file;
}
async function run(t,overrides={},usageFile=store(t,overrides.clock)){
  const options={...localOptions,origin,load,...overrides,usageFile,limits:{...localOptions.limits,...overrides.limits}};
  const server=createChatServer(options);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  function close(){
    if(!server.listening)return;
    const done=once(server,'close');
    server.closeAllConnections();server.close();return done;
  }
  t.after(close);
  const address='http://127.0.0.1:'+server.address().port;
  const send=async (request=input,{method='POST',path='/api/chat',headers={}}={})=>{
    const response=await fetch(address+path,{method,headers:{Origin:origin,'Content-Type':'application/json',...headers},
      body:method==='POST'?(typeof request==='string'?request:JSON.stringify(request)):undefined});
    return {status:response.status,body:response.status===204?null:await response.json(),headers:response.headers};
  };
  return Object.assign(send,{close});
}
test('guided answers use bounded evidence, bill general questions and reject invented claims',async t=>{
  const file=store(t), calls=[];
  let reply={summary:'동네와 개별 사업을 나누어 보세요.',next:'계획을 살펴보세요.',outlook:'',basis:['guide']};
  const options=serverOptions({...config,OPENAI_MODEL:'gpt-6-luna',MOATOWN_CHAT_MAX_INPUT_TOKENS:'2048',
    MOATOWN_CHAT_MAX_OUTPUT_TOKENS:'1024'},async(_,opts)=>{
    calls.push(JSON.parse(opts.body));return Response.json(success(reply));
  });
  const send=await run(t,options,file);
  const general={explain:true,question:'모아타운과 모아주택은 뭐가 다른가요?'};
  const a=await send(general);
  assert.equal(a.status,200);
  assert.deepEqual(a.body.explanation,reply);
  assert.equal(readUsage(file).tokens,3072);
  assert.equal(calls[0].store,false);
  assert.ok(calls[0].input.includes(general.question));
  assert.ok(!calls[0].input.includes('http'));
  assert.equal((await send({...general,coordinates:[127,37]})).status,400);
  assert.equal((await send({...general,question:'연락처 알려줘'})).status,400);
  assert.equal(calls.length,1);
  const request={...input,explain:true,question:'이게 어떻게 될 것 같아?'};
  reply={summary:'인가 단계예요.',next:'후속 공고를 확인하세요.',outlook:'계획이 바뀌면 일정도 달라질 수 있어요.',basis:['stage']};
  const b=await send(request);
  assert.equal(b.status,200);
  assert.equal(b.body.entries[0].fact.value,'사업시행계획인가');
  assert.ok(calls[1].input.includes('사업시행계획인가'));
  assert.ok(!calls[1].input.includes(input.zoneId));
  for(const bad of [{basis:['contractor']},{next:'https://example.invalid'},{outlook:'2028년 입주 확정'},{summary:'이미 착공했어요.'}]){
    const before=reply;reply={...reply,...bad};
    assert.equal((await send(request)).status,503);
    reply=before;
  }
  assert.equal(readUsage(file).tokens,6*3072);
});
test('no server secret access in mock mode, no live defaults or insecure endpoints',()=>{
  const env={MOATOWN_CHAT_USAGE_FILE:'test.sqlite',get OPENAI_API_KEY(){assert.fail('unexpected credential access');}};
  assert.deepEqual(serverOptions(env),{...localOptions,usageFile:'test.sqlite'});
  assert.deepEqual(serverOptions(Object.assign(Object.create(env),{MOATOWN_CHAT_MODE:'mock'})),serverOptions(env));
  for(const key of Object.keys(config)){
    if(key==='MOATOWN_CHAT_MODE')continue;
    assert.throws(()=>serverOptions({...config,[key]:''},()=>assert.fail()));
  }
  for(const value of ['http://invalid/v1/responses','https://user@invalid/v1/responses','https://invalid/?key=example'])
    assert.throws(()=>responsesAdapter({endpoint:value,apiKey:'dummy'}));
  assert.throws(()=>createChatServer({...localOptions,origin:'*'}));
  assert.throws(()=>createChatServer({...localOptions,origin:'http://public.invalid'}));
});
test('loopback POST mock returns cited facts, checks origin, method, body size, format and privacy',async t=>{
  const send=await run(t,{limits:{perMinute:40}});
  const ok=await send();
  assert.equal(ok.status,200);
  assert.equal(ok.headers.get('cache-control'),'no-store');
  assert.equal(ok.headers.get('access-control-allow-origin'),origin);
  assert.equal(ok.body.entries[0].fact.value,'사업시행계획인가');
  assert.ok(!JSON.stringify(ok.body).includes(input.question));
  assert.equal((await send(input,{method:'OPTIONS'})).status,204);
  assert.equal((await send(input,{headers:{Origin:'https://other.invalid'}})).status,403);
  assert.equal((await send(input,{path:'/api/chat?question=invalid'})).status,404);
  assert.equal((await send(input,{method:'GET'})).status,405);
  assert.equal((await send(input,{headers:{'Content-Type':'text/plain'}})).status,415);
  assert.equal((await send('a'.repeat(2049))).status,413);
  for(const body of ['{','null',{...input,question:'000-0000-0000 단계'},{...input,townId:'not-selected'},{...input,address:'private'}])
    assert.equal((await send(body)).status,400);
});
test('Responses adapter sends only the minimum structured question, never trusts prose and preserves verified evidence',async t=>{
  let calls=0;
  const send=await run(t,serverOptions(config,async(url,opts)=>{
    calls++;assert.equal(url,endpoint);
    assert.equal(opts.headers.Authorization,'Bearer test-only');
    assert.equal(opts.redirect,'error');assert.ok(opts.signal instanceof AbortSignal);
    const body=JSON.parse(opts.body);
    assert.equal(body.model,'fixture-model');assert.equal(body.store,false);
    assert.equal(body.max_output_tokens,128);
    assert.equal(body.text.format.type,'json_schema');assert.equal(body.text.format.strict,true);
    assert.deepEqual(JSON.parse(body.input),{question:input.question,candidates:['stage','units']});
    assert.ok(!opts.body.includes(input.townId));assert.ok(!opts.body.includes(input.zoneId));
    return Response.json(success());
  }));
  const answer=await send();
  assert.equal(answer.status,200);
  assert.equal(answer.body.followUp,'news');
  assert.deepEqual(answer.body.entries.map(e=>e.fact.value),['419세대','사업시행계획인가']);
  assert.equal(answer.body.entries[0].fact.checked_on,'2026-12-10');
  assert.equal((await send({...input,question:'다른 2구역 단계'})).status,400);
  assert.equal((await send({...input,question:'날씨'})).status,400);
  assert.equal((await send({...input,question:'전화 000-0000-0000 단계'})).status,400);
  const unknown=await send({townId:input.townId,question:'선정 시공사'});
  assert.equal(unknown.body.entries[0].fact,null);
  assert.equal(calls,1);
});
test('malformed, incomplete, refused, over-budget and failing provider responses are opaque and never retried',async t=>{
  const cases=[
    ()=>new Response('sensitive error',{status:429}),
    ()=>{throw Error('private data');},
    ()=>Response.json({...success(),status:'incomplete'}),
    ()=>Response.json({...success(),usage:{input_tokens:7000,output_tokens:5}}),
    ()=>Response.json({...success(),usage:{input_tokens:2,output_tokens:500}}),
    ()=>Response.json({...success(),output:[{type:'message',role:'assistant',content:[{type:'refusal'}]}]}),
    ()=>Response.json(success({order:['stage','stage'],followUp:'news'})),
    ()=>Response.json(success({order:['units','stage'],followUp:'javascript:bad'})),
    ()=>Response.json(success({order:['news','stage'],followUp:'none'})),
    ()=>Response.json(success({order:['units','stage'],followUp:'news',source_url:'forged'})),
    ()=>new Response('invalid')
  ];
  let calls=0;
  const send=await run(t,serverOptions(config,async()=>cases[calls++]()));
  for(const _ of cases){
    const answer=await send();
    assert.equal(answer.status,503);assert.deepEqual(answer.body,{error:'unavailable'});
  }
  assert.equal(calls,cases.length);
});
test('rolling IP window ignores spoofed IP headers, daily request cap resets at KST midnight',async t=>{
  let now=Date.parse('2026-12-20T23:58:00+09:00');
  const send=await run(t,{clock:()=>now,limits:{perMinute:1,dailyRequests:2}});
  assert.equal((await send()).status,200);
  assert.equal((await send(input,{headers:{'X-Forwarded-For':'192.0.2.22'}})).status,429);
  now+=60000;
  assert.equal((await send()).status,200);
  assert.equal((await send()).status,429);
  now+=60000;
  assert.equal((await send()).status,200);
});
test('trusted loopback proxy requires an overwritten address and keeps per-IP counters distinct',async t=>{
  const send=await run(t,{trustLocalProxy:true,limits:{perMinute:1}});
  const from=ip=>send(input,{headers:{'X-Real-IP':ip}});
  assert.equal((await send()).status,403);
  assert.equal((await from('x, y')).status,403);
  assert.equal((await from('192.0.2.1')).status,200);
  assert.equal((await from('192.0.2.1')).status,429);
  assert.equal((await from('192.0.2.2')).status,200);
});
test('direct clients cannot forge their IP and the trusted proxy path accepts only one canonical address',()=>{
  function address(peer,real,trust=true){
    return clientAddress({socket:{remoteAddress:peer},headersDistinct:{
      'x-real-ip':real,'x-forwarded-for':['192.0.2.99'],forwarded:['for=192.0.2.99']
    }},trust);
  }
  assert.equal(address('192.0.2.8',['192.0.2.9'],false),'192.0.2.8');
  assert.equal(address('192.0.2.8',['192.0.2.9']),null);
  for(const headers of [undefined,[],['192.0.2.7','192.0.2.8'],['::1%lo'],['192.0.2.7:1234'],['192.0.2.7, 192.0.2.8']])
    assert.equal(address('127.0.0.1',headers),null);
  assert.equal(address('127.0.0.1',['::ffff:c000:209']),'192.0.2.9');
  assert.equal(address('127.0.0.1',['2001:0DB8:0:0:0:0:0:1']),'2001:db8::1');
});
test('only budgeted valid questions affect distinct clients, including unknown facts and upstream errors',async t=>{
  const file=store(t);
  const options=serverOptions({...config,MOATOWN_CHAT_TRUST_LOCAL_PROXY:'1',MOATOWN_CHAT_DAILY_TOKENS:'4224'},
    async()=>new Response(null,{status:500}));
  const send=await run(t,options,file);
  const from=(ip,question=input)=>send(question,{headers:{'X-Real-IP':ip}});
  assert.equal((await send(input,{method:'OPTIONS'})).status,204);
  assert.equal((await send(input,{method:'GET',path:'/api/stats'})).status,404);
  assert.equal((await send(input,{method:'GET',path:'/api/chat/stats'})).status,404);
  assert.equal((await send()).status,403);
  assert.equal((await from('192.0.2.1',{...input,question:'날씨'})).status,400);
  assert.equal((await from('192.0.2.2')).status,503);
  assert.equal((await from('192.0.2.3')).status,429);
  assert.equal((await from('192.0.2.4',{townId:input.townId,question:'시공사'})).status,200);
  const day=kstDay(Date.now());
  assert.deepEqual(readStats(file),[{day,requests:4,accepted:2,visitors:2,partial:false}]);
});
test('distinct estimates survive parallel requests and restart and ignore untrusted forwarding headers',async t=>{
  const file=store(t);
  const send=await run(t,{trustLocalProxy:true,limits:{concurrent:10}},file);
  const replies=await Promise.all(['192.0.2.11','::ffff:192.0.2.11','::ffff:c000:20b','2001:db8::1','2001:0db8:0:0:0:0:0:1']
    .map(ip=>send(input,{headers:{'X-Real-IP':ip}})));
  assert.ok(replies.every(r=>r.status===200));
  assert.equal(readStats(file)[0].visitors,2);
  await send.close();
  const restarted=await run(t,{trustLocalProxy:true},file);
  await restarted(input,{headers:{'X-Real-IP':'192.0.2.11'}});
  assert.equal(readStats(file)[0].visitors,2);
  await restarted.close();
  const direct=await run(t,{},file);
  for(const ip of ['192.0.2.55','192.0.2.56'])await direct(input,{headers:{'X-Forwarded-For':ip,'X-Real-IP':ip}});
  const [row]=readStats(file);
  assert.deepEqual(row,{day:kstDay(Date.now()),requests:8,accepted:8,visitors:3,partial:false});
  const bytes=readFileSync(file);
  for(const value of [input.question,'192.0.2.11','2001:db8','127.0.0.1',input.townId,config.OPENAI_API_KEY])
    assert.ok(!bytes.includes(value));
});
test('daily token cap reserves before fetch, failed requests are charged, excessive input is rejected before fetch',async t=>{
  let calls=0;
  const fake=async()=>{calls++;return new Response(null,{status:500});};
  const send=await run(t,serverOptions({...config,MOATOWN_CHAT_DAILY_TOKENS:'4224'},fake));
  assert.equal((await send()).status,503);
  assert.equal((await send()).status,429);
  const small=await run(t,serverOptions({...config,MOATOWN_CHAT_MAX_INPUT_TOKENS:'100'},fake));
  assert.equal((await small()).status,503);
  assert.equal(calls,1);
});
test('concurrency cap and timer abort a stalled provider without retaining a question',async t=>{
  let started,aborted=false;
  const pending=new Promise(resolve=>{started=resolve;});
  const send=await run(t,serverOptions({...config,MOATOWN_CHAT_TIMEOUT_MS:'300',MOATOWN_CHAT_CONCURRENT:'1'},
    async(_,opts)=>new Promise((_,reject)=>{
      started();
      opts.signal.addEventListener('abort',()=>{aborted=true;reject(Error('aborted'));});
    })));
  const first=send();
  await pending;
  assert.equal((await send()).status,429);
  assert.equal((await first).status,503);
  assert.ok(aborted);
});

test('parallel requests cannot overbook the last two reservations; only counts survive restart',async t=>{
  const file=store(t);
  let calls=0;
  const options=serverOptions({...config,MOATOWN_CHAT_CONCURRENT:'12',MOATOWN_CHAT_DAILY_TOKENS:'8448'},async()=>{
    calls++;
    assert.ok(readUsage(file).tokens>=4224*calls);
    await new Promise(resolve=>setTimeout(resolve,40));
    return Response.json(success());
  });
  const send=await run(t,options,file);
  const results=await Promise.all(Array.from({length:10},()=>send()));
  assert.equal(results.filter(r=>r.status===200).length,2);
  assert.equal(results.filter(r=>r.status===429).length,8);
  assert.equal(calls,2);
  await send.close();
  const state=readUsage(file);
  assert.equal(state.tokens,8448);assert.equal(state.requests,10);
  for(const value of [input.question,input.zoneId,input.townId,config.OPENAI_API_KEY,'127.0.0.1'])
    assert.equal(readFileSync(file).includes(value),false);
  assert.throws(()=>initializeUsage(file));
  const restarted=await run(t,options,file);
  assert.equal((await restarted()).status,429);assert.equal(calls,2);
});

test('a failed provider call is already charged on disk and a new process cannot spend it again',async t=>{
  const file=store(t);
  const options=serverOptions({...config,MOATOWN_CHAT_DAILY_REQUESTS:'1'},async()=>{
    assert.equal(readUsage(file).tokens,4224);
    return new Response(null,{status:500});
  });
  const send=await run(t,options,file);
  assert.equal((await send()).status,503);
  await send.close();
  const code=`import {dailyBudget} from '${new URL('../server/usage.mjs',import.meta.url).href}';
    const reserve=dailyBudget(process.argv[1],${JSON.stringify(options.limits)});
    if(reserve(Date.now(),true))process.exitCode=1;`;
  execFileSync(process.execPath,['--input-type=module','-e',code,file],{windowsHide:true,stdio:'pipe'});
  const restarted=await run(t,options,file);
  assert.equal((await restarted()).status,429);
  assert.equal(readUsage(file).requests,1);
});

test('KST midnight during an outstanding call starts a new day once; a late failure never refunds it',async t=>{
  let now=Date.parse('2026-12-21T23:59:59+09:00'),finish,start;
  const clock=()=>now,file=store(t,clock);
  const waiting=new Promise(resolve=>{start=resolve;});
  let calls=0;
  const options={clock,...serverOptions({...config,MOATOWN_CHAT_DAILY_REQUESTS:'1'},async()=>{
    if(++calls===1)return new Promise(resolve=>{finish=resolve;start();});
    return Response.json(success());
  })};
  const send=await run(t,options,file);
  const first=send();
  await waiting;
  assert.equal((await send()).status,429);
  now+=1000;
  assert.equal((await send()).status,200);
  finish(new Response(null,{status:500}));
  assert.equal((await first).status,503);
  assert.deepEqual(readUsage(file),{day:'2026-12-22',requests:1,tokens:4224});
  await send.close();
  const again=await run(t,options,file);
  assert.equal((await again()).status,429);
  now-=1000;
  assert.equal((await again()).status,503);
  assert.equal(calls,2);
});

function dailyIdentifiers(file){
  const db=new DatabaseSync(file,{readOnly:true});
  try{
    return {
      salts:db.prepare('SELECT salt FROM totals WHERE salt IS NOT NULL').all().map(r=>Buffer.from(r.salt)),
      hashes:db.prepare('SELECT fingerprint FROM seen').all().map(r=>Buffer.from(r.fingerprint))
    };
  }finally{db.close();}
}

test('idle KST midnight deletes the previous salt and fingerprints, keeping only daily aggregates',async t=>{
  let now=Date.parse('2026-12-21T23:59:59+09:00');
  const clock=()=>now,file=store(t,clock);
  const reserve=dailyBudget(file,localOptions.limits,clock);
  reserve(now,true,'192.0.2.11');
  reserve(now,true,'192.0.2.11');
  const before=dailyIdentifiers(file);
  assert.equal(before.hashes.length,1);
  t.mock.timers.enable({apis:['setTimeout']});
  const server=createChatServer({...localOptions,usageFile:file,load,clock});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try{
    now+=1000;
    t.mock.timers.tick(1000);
    const after=dailyIdentifiers(file);
    assert.equal(after.hashes.length,0);assert.equal(after.salts.length,1);
    assert.ok(!before.salts[0].equals(after.salts[0]));
    for(const value of [...before.salts,...before.hashes])assert.ok(!readFileSync(file).includes(value));
    assert.deepEqual(readStats(file,{now}),[
      {day:'2026-12-22',requests:0,accepted:0,visitors:0,partial:false},
      {day:'2026-12-21',requests:2,accepted:2,visitors:1,partial:false}
    ]);
    reserve(now,true,'192.0.2.11');
    const current=dailyIdentifiers(file);
    assert.equal(current.hashes.length,1);
    assert.ok(!before.hashes[0].equals(current.hashes[0]));
    assert.equal(readStats(file,{now,day:'2026-12-22'})[0].visitors,1);
    assert.equal(readStats(file,{now,day:'2026-12-21'})[0].requests,2);
    assert.deepEqual(readStats(file,{now,day:'2026-12-19'}),[]);
  }finally{server.close();}
});

test('an offline interval is cleaned up on startup or stats access, without inventing missed dates',t=>{
  for(const restart of [true,false]){
    let now=Date.parse('2026-10-05T06:00:00+09:00');
    const clock=()=>now,file=store(t,clock);
    dailyBudget(file,localOptions.limits,clock)(now,true,'192.0.2.25');
    now+=3*86400000;
    if(restart)dailyBudget(file,localOptions.limits,clock);
    else readStats(file,{now});
    assert.equal(dailyIdentifiers(file).hashes.length,0);
    assert.deepEqual(readStats(file,{now}).map(r=>r.day),['2026-10-08','2026-10-05']);
  }
});

test('old ledgers migrate once with original ceilings and explicitly partial visitor figures',t=>{
  const now=Date.parse('2026-12-01T06:00:00+09:00'),day=kstDay(now);
  const file=storePath(t);
  const db=new DatabaseSync(file);
  try{
    db.exec('CREATE TABLE daily (id INTEGER PRIMARY KEY CHECK(id=1), day TEXT NOT NULL, requests INTEGER NOT NULL, tokens INTEGER NOT NULL, digest TEXT NOT NULL) STRICT');
    const digest=createHash('sha256').update(JSON.stringify([1,day,11,2500])).digest('hex');
    db.prepare('INSERT INTO daily VALUES(1,?,?,?,?)').run(day,11,2500,digest);
  }finally{db.close();}
  const reserve=dailyBudget(file,{...localOptions.limits,dailyRequests:12},()=>now);
  assert.deepEqual(readUsage(file),{day,requests:11,tokens:2500});
  assert.deepEqual(readStats(file,{now}),[{day,requests:11,accepted:0,visitors:0,partial:true}]);
  assert.ok(reserve(now,true,'192.0.2.7'));
  assert.ok(!reserve(now,true,'192.0.2.8'));
  assert.deepEqual(readStats(file,{now:now+86400000,day}),[{day,requests:12,accepted:1,visitors:1,partial:true}]);
});

test('stats command reports only daily counts and explains the IP estimate',t=>{
  const now=Date.now(),file=store(t,()=>now);
  const reserve=dailyBudget(file,localOptions.limits,()=>now);
  reserve(now,true,'192.0.2.8');
  reserve(now,true,'192.0.2.8');
  const {salts,hashes}=dailyIdentifiers(file);
  const cli=(...args)=>execFileSync(process.execPath,['server/usage.mjs','stats',...args],
    {encoding:'utf8',env:{MOATOWN_CHAT_USAGE_FILE:file},windowsHide:true,stdio:'pipe'});
  for(const text of [cli(),cli(kstDay(now))]){
    assert.ok(text.includes(kstDay(now)+'\t2\t2\t1'));
    assert.match(text,/추정 이용자 수.*고유 IP/);
    assert.match(text,/실제 사람 수와 다를 수 있습니다/);
    assert.ok(!text.includes('192.0.2.8'));
    for(const value of [...salts,...hashes])assert.ok(!text.includes(value.toString('hex')));
  }
  assert.match(cli('2000-01-01'),/집계 기록이 없습니다/);
  assert.throws(()=>cli('2026-02-30'));
});

test('missing, truncated or logically damaged usage blocks startup and active requests without calling the provider',async t=>{
  for(const damage of ['missing','truncated','trailing','checksum','row']){
    const file=store(t);
    let calls=0;
    const options=serverOptions(config,async()=>{calls++;return Response.json(success());});
    const send=await run(t,options,file);
    if(damage==='missing')unlinkSync(file);
    else if(damage==='truncated')writeFileSync(file,'invalid');
    else if(damage==='trailing')writeFileSync(file,'invalid',{flag:'a'});
    else{
      const db=new DatabaseSync(file);
      try{db.exec(damage==='row'?'DELETE FROM daily':'UPDATE daily SET tokens=100');}finally{db.close();}
    }
    const before=existsSync(file)?readFileSync(file):null;
    const response=await send();
    assert.equal(response.status,503);assert.deepEqual(response.body,{error:'unavailable'});
    assert.throws(()=>createChatServer({...options,usageFile:file}));
    assert.deepEqual(existsSync(file)?readFileSync(file):null,before);
    assert.equal(calls,0);
  }
});

test('commit blocked by a reader fails closed and releases no budget to the adapter',async t=>{
  const file=store(t);
  let calls=0;
  const options=serverOptions(config,async()=>{calls++;return Response.json(success());});
  const send=await run(t,options,file);
  const lock=new DatabaseSync(file);
  try{
    lock.exec('BEGIN; SELECT * FROM daily');
    assert.equal((await send()).status,503);assert.equal(calls,0);
  }finally{lock.close();}
  assert.equal(readUsage(file).requests,0);
  assert.equal((await send()).status,200);assert.equal(calls,1);
});
