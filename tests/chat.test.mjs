import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createCatalog,validateRequest} from '../chat-core.mjs';
import {createMapCatalog} from '../chat-notices.mjs';
import {validExplanation} from '../chat-guide.mjs';
import {askQuestion,endpointFor,openChat,planTurn,withOutlook} from '../chat-widget.mjs';
import {findPlaces as locate} from '../chat-places.mjs';
import {conversationInput} from '../chat-smalltalk.mjs';

const url='https://www.seoul.go.kr/notice?id=7';
const proof={source_url:url,source_as_of:'2026-10',checked_on:'2026-11-02'};
const town={id:'a',name:'예시동 1',district:'강북구',management_plan_stage:'관리계획 승인고시',
  field_evidence:{management_plan_stage:proof}};
const zone={id:'b',name:'예시 1구역',town_id:'a',stage:'조합설립인가',field_evidence:{stage:proof}};
const post={id:'n',title:'1구역 입찰 공고',classification:'project',published_on:'2026-11-10',verified_on:'2026-11-11',
  url,related_sites:[{town_id:'a',zone_id:'b'}]};
function fixture(){
  return structuredClone({manifest:{snapshot_date:'2026-12-01',coverage:{status:'partial'},files:{towns:'towns.json',zones:'zones.json'}},
    towns:[town,{id:'other',name:'다른동 33',district:'강남구'}],zones:[zone,{...zone,id:'c',name:'예시 2구역'}],
    official:{source_type:'official',items:[post,{...post,id:'newer',title:'1구역 총회',published_on:'2026-11-11'},
      {...post,id:'wrong',related_sites:[{town_id:'a',zone_id:'c'}],published_on:'2026-11-12',verified_on:'2026-11-13'}]}});
}
const input={townId:'a',zoneId:'b',question:'강북구 예시 1구역 진행 단계와 최근 소식은?'};
test('selection, district, keyword and exact notice IDs are resolved before answers',()=>{
  const prepare=createCatalog(fixture());
  const reply=prepare(input);
  assert.equal(reply.coverage,'partial');
  assert.equal(reply.entries[0].fact.source_as_of,'2026-10');
  assert.equal(reply.entries[0].fact.checked_on,'2026-11-02');
  assert.equal(reply.entries[1].fact.value,'1구역 총회');
  const bid=prepare({...input,question:'입찰 공고 알려주세요'}).entries[0].fact;
  assert.deepEqual(bid,{value:post.title,source_url:url,published_on:'2026-11-10',checked_on:'2026-11-11'});
  const parent=prepare({townId:'a',question:'단계와 소식'});
  assert.equal(parent.entries[0].fact.value,town.management_plan_stage);
  assert.equal(parent.entries[1].fact,null);
  for(const fields of [{townId:'other'},{zoneId:'missing'},{question:'강남구 단계'},{question:'다른동 33 단계'},{question:'2구역 추진 단계'}])
    assert.equal(prepare({...input,...fields}).error,'selection');
  assert.equal(prepare({...input,question:'가장 최근 공람 공고'}).entries[0].fact,null);
});
test('no guessed dates, borrowed parent stages, press evidence or unsupported claims',()=>{
  for(const changes of [{source_url:'javascript:void(0)'},{source_url:'https://www.seoul.go.kr.example.org/'},
    {checked_on:'2026-02-29'},{checked_on:null},{zone_id:'c'},{source_type:'media'},{source_as_of:'2027-02'}]){
    const data=fixture();
    Object.assign(data.zones[0].field_evidence.stage,changes);
    data.official.items=data.official.items.map(p=>({...p,verified_on:null}));
    const reply=createCatalog(data)(input);
    assert.ok(reply.entries.every(e=>!e.fact));
  }
  const data=fixture();
  data.zones[0].field_evidence.stage.source_as_of=null;
  const prepare=createCatalog(data);
  assert.equal(prepare(input).entries[0].fact.source_as_of,null);
  for(const question of ['관리계획 단계는?','언제쯤 착공하나요?','투자 수익 예측','날씨','분담금과 조합설립'])
    assert.equal(prepare({...input,question}).error,'topic');
  assert.throws(()=>createCatalog({...data,official:{source_type:'media',items:[post]}}));
});
test('extra plan and contractor facts require scoped official evidence, never estimates from news',()=>{
  const data=fixture(),z=data.zones[0];
  z.planned_units_total=320;z.selected_contractor='가나다';
  z.field_evidence.plan={...proof,planned_units_in_source:320,kind:'management_plan_notice'};
  z.field_evidence.selected_contractor={...proof,kind:'association_selection'};
  const ask=()=>createCatalog(data)({...input,question:'계획 세대수와 시공사는?'}).entries.map(e=>e.fact?.value);
  assert.deepEqual(ask(),['320세대','가나다']);
  z.field_evidence.plan.planned_units_in_source=123;
  z.field_evidence.selected_contractor.kind='contractor_announcement_in_press';
  assert.deepEqual(ask(),[undefined,undefined]);
  z.field_evidence.plan.planned_units_in_source=320;
  z.field_evidence.plan.zone_id='c';
  assert.equal(ask()[0],undefined);
  z.field_evidence.selected_contractor={...proof,kind:'association_selection',contract_terminated:true};
  assert.equal(ask()[1],undefined);
});
test('separate sources and dates for Myeonmok 6 in the December snapshot',()=>{
  const records=file=>JSON.parse(readFileSync(new URL('../moatown-data/snapshots/'+file,import.meta.url),'utf8'));
  const prepare=createCatalog({...fixture(),towns:records('2026-12-18/towns.json'),zones:records('2026-12-19/zones.json')});
  const reply=prepare({townId:'mt-202603-public-010',zoneId:'mz-seoul-11000uq120ps202505310440',question:'단계와 세대수'});
  const [stage,plan]=reply.entries.map(e=>e.fact);
  assert.deepEqual([stage.value,stage.source_as_of,stage.checked_on],['사업시행계획인가','2026-12-17','2026-12-19']);
  assert.deepEqual([plan.value,plan.checked_on],['419세대','2026-12-10']);
  assert.notEqual(plan.source_url,stage.source_url);
});
test('current catalog answers all IDs from the manifest and does not share evidence across levels',()=>{
  const read=path=>JSON.parse(readFileSync(new URL('../moatown-data/'+path,import.meta.url),'utf8'));
  const manifest=read('latest.json');
  const prepare=createCatalog({manifest,towns:read(manifest.files.towns),zones:read(manifest.files.zones),
    official:read('news/official.json')});
  for(const kind of ['towns','zones']){
    for(const r of read(manifest.files[kind])){
      const q={townId:r.town_id??r.id,zoneId:r.town_id?r.id:null,question:'요약'};
      const result=prepare(q);
      assert.equal(result.townId,q.townId);assert.equal(result.zoneId,q.zoneId);
      assert.equal(result.snapshot,manifest.snapshot_date);
      for(const {fact,topic} of result.entries){
        if(!fact)continue;
        assert.ok(fact.checked_on && fact.source_url.startsWith('https://'));
        if(topic==='stage')assert.equal(fact.value,r.town_id?r.stage:r.management_plan_stage);
      }
    }
  }
});
test('only the approved fields and non-sensitive questions pass local validation',async()=>{
  const prepare=createCatalog(fixture());
  for(const question of ['  ','a'.repeat(201),'전화 000-0000-0000 단계','x@example.invalid 소식','주소 103동 101호 단계','https://invalid.test','단계\n소식','단계\u200b']){
    const request={...input,question};
    assert.ok(validateRequest(request));
    const result=await askQuestion(prepare,request,{endpoint:'https://invalid.test/api/chat',post:()=>assert.fail()});
    assert.ok(result.error);
  }
  for(const obj of [{extra:1},{history:[]},{zoneId:'../z'},{townId:null},{townId:[]}])assert.equal(validateRequest({...input,...obj}),'input');
});
test('offline is default and the client never renders a substituted citation, scope or answer',async()=>{
  const prepare=createCatalog(fixture());
  assert.deepEqual(await askQuestion(prepare,input,{post:()=>assert.fail()}),prepare(input));
  const endpoint=endpointFor('http://127.0.0.1:8787/api/chat','http://127.0.0.1:8000');
  for(const value of [endpoint,'https://host/api/chat?debug','https://user@host/api/chat','javascript:alert(1)'])
    assert.throws(()=>endpointFor(value,'https://map.invalid'));
  const call=mutate=>askQuestion(prepare,input,{endpoint,post:async(url,options)=>{
    assert.equal(url,endpoint);
    assert.equal(options.credentials,'omit');assert.equal(options.referrerPolicy,'no-referrer');
    assert.equal(options.redirect,'error');assert.deepEqual(JSON.parse(options.body),input);
    const result=prepare(input);mutate(result);return Response.json(result);
  }});
  for(const mutate of [r=>r.zoneId='c',r=>r.entries[0].fact.source_url='javascript:alert(1)',r=>r.entries[0].fact.value='착공',r=>r.snapshot='2030-01-01'])
    assert.equal((await call(mutate)).error,'unavailable');
  assert.equal((await call(r=>r.entries.reverse())).entries[0].topic,'news');
  assert.equal((await askQuestion(prepare,input,{endpoint,post:async()=>new Response(null,{status:429})})).error,'limit');
});
const changeQuestion='2026년 관리계획 변경고시에서 무엇이 바뀌었나요?';
const gazette='https://event.seoul.go.kr/snews/data/CN_MST/seoulsibo_20260520112133_47006.pdf';
function noticeFixture(){
  const read=file=>JSON.parse(readFileSync(new URL('../moatown-data/snapshots/'+file,import.meta.url),'utf8'));
  const towns=read('2026-12-18/towns.json').filter(t=>['화곡동 1087','화곡동 354','사당동 202-29'].includes(t.name));
  const zones=read('2026-12-19/zones.json').filter(z=>towns.some(t=>t.id===z.town_id));
  return {...fixture(),towns,zones,official:{source_type:'official',items:[]}};
}
const hInput={townId:'mt-202603-public-001',zoneId:null,explain:true,question:changeQuestion};

test('Hwagok 1087 answers the 2026 amendment locally and keeps the 2023 approval as separate stage proof',async()=>{
  const data=noticeFixture(),prepare=createMapCatalog(data);
  const old=createCatalog(data)(hInput);
  assert.equal(old.entries[0].fact.source_as_of,'2023-12-28');
  assert.equal(validExplanation({summary:'2026년 5월 21일에 변경고시가 있었어요.',next:'원문 확인',outlook:'',basis:['stage','guide']},old),false);
  let calls=0;
  const ask=question=>askQuestion(prepare,{...hInput,question},{endpoint:'https://mock.invalid/api/chat',post:()=>{calls++;}});
  for(const q of [changeQuestion,'2026년 관리계획 변경고시의 내용이 뭔가요?','2026년 5월 21일 변경 고시 내용은?','2026-05-21 관리계획 고시','최근 변경 고시 보여줘',
    planTurn('제2026-282호').question,planTurn('2026년에는 뭐가 바뀌었어?').question]){
    const a=await ask(q);
    assert.ok(a.localOnly,q);
    const n=a.plan.record;
    assert.equal(n.number,'서울특별시 고시 제2026-282호');
    assert.deepEqual([n.site,n.date,n.checked,n.url],['화곡1동 1087','2026-05-21','2026-11-25',gazette+'#page=157']);
    assert.match(n.review.summary,/사업성 보정계수.*용적률 완화/);
    assert.match(n.review.summary,/면적과 관계도면은 바뀌지/);
    assert.match(n.review.detail,/확정.*달라졌다고 볼 수는 없어요/);
    assert.deepEqual([n.review.rule,n.review.conditions],[gazette+'#page=159',gazette+'#page=160']);
    assert.deepEqual(a.entries,[]);
  }
  const stage=await ask('지금 어느 단계인가요?');
  assert.deepEqual(stage.entries,old.entries);
  assert.equal(stage.plan.record.date,'2026-05-21');
  assert.equal((await ask('2023년 최초 승인고시')).plan.record.date,'2023-12-28');
  for(const q of ['2025년 변경고시','2026년 5월 22일 관리계획 고시','5월 20일 변경고시','2026-06 변경고시','제2026-281호 관리계획 변경고시']){
    assert.equal((await ask(q)).plan.record,undefined,q);
  }
  assert.equal(calls,0);
});

test('notice scope, provenance, calendar and exact reviewed document are required',()=>{
  const data=noticeFixture(),prepare=createMapCatalog(data);
  const h=data.towns.find(t=>t.id===hInput.townId);
  const other=data.towns.find(t=>t.name==='사당동 202-29');
  const zone=data.zones.find(z=>z.town_id===h.id);
  const n=h.management_plan_notices.find(n=>n.notice_kind==='변경');
  assert.equal(prepare({...hInput,question:'화곡동 354 '+changeQuestion}).error,'selection');
  assert.equal(prepare({...hInput,townId:other.id,zoneId:zone.id}).error,'selection');
  assert.equal(prepare({...hInput,zoneId:zone.id}).plan.town,h.name);
  assert.equal(prepare({...hInput,zoneId:zone.id,question:'현재 단계'}).plan,undefined);
  const sameDay=prepare({...hInput,townId:other.id}).plan.record;
  assert.equal(sameDay.date,n.notice_date);
  assert.notEqual(sameDay.url,n.notice_url);
  assert.equal(sameDay.review,undefined);
  for(const fields of [{site:'화곡동 1087-1'},{town_id:other.id},{zone_id:zone.id},{source_type:'media'},
      {notice_url:'javascript:alert(1)'},{notice_url:'https://seoul.go.kr.example.invalid/news'},{notice_url:''},
      {checked_on:''},{checked_on:'2026-02-30'},{checked_on:'2026-05-20'},{checked_on:'2027-01-01'},
      {notice_date:'2026-04-31'},{notice_number:''}]){
    h.management_plan_notices=[{...n,...fields}];
    assert.equal(prepare(hInput).plan.record,undefined,JSON.stringify(fields));
  }
  const later={...n,notice_date:'2026-11-01',notice_number:'서울특별시 고시 제2026-999호',notice_url:url};
  h.management_plan_notices=[later,n];
  assert.equal(prepare(hInput).plan.record.url,url);
  assert.equal(prepare(hInput).plan.record.review,undefined);
  assert.equal(prepare({...hInput,question:'2026년 5월 변경고시'}).plan.record.url,n.notice_url);
  assert.equal(prepare({...hInput,question:'2026년 5월 변경고시'}).plan.olderChange,true);
  h.management_plan_notices=[n];
  h.field_evidence.management_plan_notices.source_url=url;
  assert.equal(prepare(hInput).plan.record.review,undefined);
  delete h.field_evidence.management_plan_notices;
  assert.equal(prepare(hInput).plan.record.review,undefined);
});

test('failure and rate limits expose only local references and never trigger a retry',async()=>{
  const data=noticeFixture(),prepare=createMapCatalog(data);
  const q={...hInput,question:'2026년 관리계획 변경고시의 영향과 전망은?'};
  const expected=createCatalog(data)(q);
  const endpoint='https://mock.invalid/api/chat';
  const forged='https://example.invalid/unverified';
  for(const [error,respond] of [
    ['limit',()=>new Response(null,{status:429})],['unavailable',()=>new Response(null,{status:503})],
    ['unavailable',()=>new Response('{')],['unavailable',()=>{throw Error('timeout');}],
    ['unavailable',()=>Response.json({...expected,snapshot:'2025-01-01'})],
    ['unavailable',()=>Response.json({...expected,entries:[{topic:'stage',fact:{source_url:forged}}]})],
    ['unavailable',()=>Response.json({...expected,explanation:{summary:forged,basis:['stage'],next:'확인',outlook:''}})]
  ]){
    let calls=0;
    const reply=await askQuestion(prepare,q,{endpoint,post:()=>{calls++;return respond();}});
    assert.equal(calls,1);
    assert.equal(reply.error,error);
    assert.equal(reply.fallback.plan.record.url,gazette+'#page=157');
    assert.equal(reply.fallback.entries[0].fact.source_as_of,'2023-12-28');
    assert.ok(!JSON.stringify(reply).includes(forged));
  }
  let sent;
  const ok=await askQuestion(prepare,q,{endpoint,post:(_,options)=>{sent=JSON.parse(options.body);return Response.json(expected);}});
  assert.deepEqual(sent,q);
  assert.equal(ok.plan.record.date,'2026-05-21');
  assert.deepEqual(ok.entries,expected.entries);
});

test('local area matching and distance sorting preserve town/zone identity',async()=>{
  const {findPlaces,nearby}=await import('../chat-places.mjs');
  const read=p=>JSON.parse(readFileSync(new URL('../moatown-data/'+p,import.meta.url),'utf8'));
  const manifest=read('latest.json'),towns=read(manifest.files.towns),zones=read(manifest.files.zones);
  const places=q=>findPlaces(q,towns,zones);
  const hits=places('서울 강서구 화곡동 사업이 궁금해').rows;
  assert.ok(hits.length>=4 && hits.every(r=>r.town.district==='강서구' && r.town.name.includes('화곡')));
  assert.ok(places('강서구에 있는 모아타운 목록').rows.length>=hits.length);
  assert.equal(places('목록에서 화곡동 354 찾아줘').rows.length,1);
  const zone=places('면목역 6구역은 진행 어때?').rows;
  assert.equal(zone.length,1);
  assert.equal(zone[0].town.id,zone[0].zone.town_id);
  assert.match(zone[0].zone.name,/면목역 6구역/);
  assert.equal(places('강남구 화곡동').rows.length,0);
  assert.equal(places('화곡동 1087 세부구역 목록').rows.length,3);
  assert.equal(places('강서구에 없는동 모아타운').rows.length,0);
  assert.equal(places('화곡동에 있는 A1-1구역').rows.length,1);
  assert.equal(places('여기에서 가까운 곳 알려 줘').kind,'location');
  assert.equal(places('우리 동네 주변 사업은?').kind,'location');
  const [longitude,latitude]=hits[0].town.representative_point.coordinates;
  const near=nearby(towns,{latitude,longitude});
  assert.equal(near[0].town.id,hits[0].town.id);
  assert.equal(near[0].distance,0);
  assert.deepEqual(nearby(towns,{latitude:NaN,longitude}),[]);
});

test('follow-up topics, explicit unknowns and forged prose are checked in the browser',async()=>{
  const prepare=createCatalog(fixture());
  const answer=prepare({explain:true,question:'주민공람이 뭐야?'});
  assert.equal(answer.guide.topic,'review');
  assert.equal(prepare({explain:true,question:'그러면 왜?',context:'review'}).guide.topic,'review');
  const q={...input,explain:true,question:'시공사 선정됐어?'};
  assert.equal(prepare(q).entries[0].fact,null);
  assert.equal(prepare({...q,question:'시공사 전망은 어때?'}).guide.opinion,true);
  const forged={...prepare(q),explanation:{basis:['contractor'],summary:'선정됨',next:'확인하세요',outlook:''}};
  assert.equal((await askQuestion(prepare,q,{endpoint:'https://example.invalid/api/chat',post:async()=>Response.json(forged)})).error,'unavailable');
});

test('the map launcher opens a non-modal panel independent of detail and mobile layer controls',()=>{
  const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8');
  const html=read('index.html');
  const config=[...html.matchAll(/<meta name="moatown-chat-endpoint" content="([^"]*)">/g)];
  assert.equal(config.length,1);
  const endpoint=config[0][1];
  assert.equal(endpointFor(endpoint,'https://moatownmap.com'),'https://chat.moatownmap.com/api/chat');
  const map=html.slice(html.indexOf('<section class="map-stage"'),html.indexOf('</main>'));
  assert.match(map,/<button [^>]*id="chat-toggle"[^>]*aria-controls="chat-panel"[^>]*aria-expanded="false"/);
  const launcher=map.match(/<button [^>]*id="chat-toggle"[\s\S]*?<\/button>/)[0];
  assert.match(launcher,/title="모아타운 AI 챗봇 열기"/);
  const mascot=launcher.match(/<img src="(\.\/assets\/chat-mascot\.webp\?v=[0-9a-f]{12})"[^>]*alt=""/);
  assert.ok(mascot);
  assert.match(launcher,/<span class="chat-invite">AI에게 묻기<\/span>/);
  assert.ok(map.includes('<img class="chat-mark" src="'+mascot[1]+'"'));
  assert.match(html,/class="brand-mark" src="\/assets\/moatownmap-logo\.png"/);
  assert.match(launcher,/<span class="sr-only">모아타운 AI 챗봇 열기<\/span>/);
  assert.doesNotMatch(launcher,/data-tool-icon/);
  assert.match(html,/id="layer-open"[^>]*aria-controls="layer-dialog"/);
  assert.match(html,/id="stage-filter-box"/);
  assert.doesNotMatch(html,/class="legend"|지도 범례|레이어·범례/);
  assert.doesNotMatch(read('qa.html'),/레이어·범례/);
  assert.doesNotMatch(read('app.mjs'),/details\.legend/);
  assert.doesNotMatch(read('styles.css'),/\.legend\b/);
  assert.match(map,/<section id="chat-panel" aria-labelledby="chat-heading"[^>]* hidden>/);
  assert.doesNotMatch(html,/chat-dialog|aria-modal="true"[^>]*id="chat|id="chat-question"[^>]*autofocus/);
  assert.doesNotMatch(read('detail-view.mjs'),/chat-entry|AI 질문|chat-toggle/);
  assert.doesNotMatch(read('chat-widget.mjs'),/showModal|\.inert/);
  assert.match(html,/<div class="chat-body">\s*<div id="chat-selection"[\s\S]*?<div class="chat-scroll"/);
  assert.match(html,/id="chat-log" role="log"/);
  assert.match(html,/for="chat-question"/);
  assert.match(read('app.mjs'),/await import\('\.\/chat-widget\.mjs/);
  assert.match(read('app.mjs'),/chat\?\.setSelection/);
  assert.match(read('styles.css'),/#chat-toggle\s*\{[^}]*bottom:/);
  assert.match(read('styles.css'),/#chat-toggle\.beside-layers\s*\{[^}]*flex-direction:row-reverse/);
  assert.doesNotMatch(read('chat-widget.mjs'),/localStorage|sessionStorage|innerHTML|OPENAI_API_KEY/);
});

test('only an unambiguous sibling question under the selected parent can switch automatically',()=>{
  const data=fixture();
  const a2={...zone,id:'a2',name:'예시동 A2구역',drawing_code:'A2'};
  const a3={...zone,id:'a3',name:'예시동 A3구역',drawing_code:'A3'};
  const elsewhere={...a3,town_id:'other',name:'다른동 A3구역',id:'other3'};
  const zones=[a2,a3,elsewhere];
  const match=q=>locate(q,data.towns,zones,{townId:'a',zoneId:'a2'});
  assert.equal(match('현재 2구역은 어떻게 될까?').kind,'current');
  assert.equal(match('이 구역의 전망은?').kind,'current');
  for(const q of ['그럼 3구역은?','A-3구역 시공사는?', '제 3 구역은 언제 착공할까?','3구역은 지금 어느 단계인가요?']){
    const hit=match(q);
    assert.equal(hit.kind,'sibling');
    assert.equal(hit.row.zone.id,'a3');
    assert.equal(hit.row.town.id,'a');
    assert.match(hit.question,/이 구역/);
  }
  assert.equal(match('다른동 3구역은?').kind,'places');
  assert.equal(match('다른동 3구역은?').rows[0].zone.id,'other3');
  assert.equal(match('3구역 찾아줘').kind,'places');
  assert.equal(match('여기가 3구역인가요?').kind,'places');
  assert.notEqual(match('다른 마을 3구역은?').kind,'sibling');
  assert.equal(match('2구역과 3구역 비교해 줘').kind,'clarify');
  assert.equal(locate('3구역은?',data.towns,zones).kind,'clarify');
  zones.push({...a3,id:'b3',name:'예시동 B3구역',drawing_code:'B3'});
  assert.deepEqual(match('그럼 3구역은?').rows.map(r=>r.zone.id),['a3','b3']);
  assert.equal(match('그럼 A3구역은?').row.zone.id,'a3');
});
test('Sinwol 102-33 A2 and A3 follow their own evidence even with names repeated under 173',()=>{
  const read=path=>JSON.parse(readFileSync(new URL('../moatown-data/'+path,import.meta.url),'utf8'));
  const manifest=read('latest.json'),towns=read(manifest.files.towns),zones=read(manifest.files.zones);
  const town=towns.find(t=>t.name==='신월동 102-33');
  const at=code=>zones.find(z=>z.town_id===town.id && z.drawing_code===code);
  const a2=at('A2'),a3=at('A3'),selection={townId:town.id,zoneId:a2.id};
  const initial=locate('현재 2구역은 어떻게 될까?',towns,zones,selection);
  assert.equal(initial.kind,'current');
  const next=locate('그럼 3구역은?',towns,zones,selection);
  assert.equal(next.kind,'sibling');
  assert.equal(next.row.zone.id,a3.id);
  const other=locate('신월동 173 2구역은?',towns,zones,selection);
  assert.equal(other.kind,'places');
  assert.ok(other.rows.length && other.rows.every(r=>r.town.id!==town.id));
  assert.match(planTurn(other.question,undefined,true).question,/단계/);
  // Pin the notice scenarios independently of tomorrow's news feed.
  const notice=(id,z,title)=>({...post,id,title,related_sites:[{town_id:town.id,zone_id:z.id}]});
  const official={source_type:'official',items:[
    notice('bid',a2,'A-2구역 시공자 선정 입찰공고'),notice('meeting',a3,'3구역 조합원 임시총회 개최 공고')
  ]};
  const prepare=createCatalog({manifest,towns,zones,official});
  const answer=(z,question)=>withOutlook(prepare({townId:town.id,zoneId:z.id,question,explain:true}),prepare);
  const news=r=>r.entries.find(e=>e.topic==='news');
  assert.match(news(answer(a2,initial.question)).fact.value,/입찰/);
  const follow=planTurn(next.question,{subject:'현재 추진 단계',topic:'process',opinion:true},true);
  assert.match(news(answer(a3,follow.question)).fact.value,/임시총회/);
  const noAward={...a2,selected_contractor:null};
  const withoutSelection=createCatalog({manifest,towns,zones:zones.map(z=>z===a2?noAward:z),official});
  const contractor=withOutlook(withoutSelection({...selection,question:'그럼 시공사는?',explain:true}),withoutSelection);
  assert.equal(contractor.entries.find(e=>e.topic==='contractor').fact,null);
  assert.match(news(contractor).hint,/최종 선정/);
});
test('a follow-up carries only a topic and a fixed subject, with fresh explicit subjects taking priority',()=>{
  const previous={subject:'선정 시공사',topic:'contractor',opinion:false};
  assert.match(planTurn('그럼 이 구역은?',previous,true).question,/시공사/);
  assert.match(planTurn('그 근거는?',previous).question,/시공사/);
  const next=planTurn('언제쯤 착공할까?',previous);
  assert.equal(next.subject,'착공');
  assert.equal(next.context,undefined);
  assert.doesNotMatch(next.question,/시공사/);
  const repeat=planTurn('그럼 이 구역은?',{topic:'process',subject:'착공',opinion:true},true);
  assert.match(repeat.question,/착공 전망/);
  assert.match(planTurn('이 구역은?',undefined,true).question,/단계/);
  assert.equal(planTurn('그럼 주민공람은?',previous).subject,'주민공람');
});
test('outlook combines verified stage and exact-scope news without using headlines as stage evidence',()=>{
  const data=fixture();
  function forecast(){
    const prepare=createCatalog(data);
    return withOutlook(prepare({...input,question:'언제쯤 착공할까?',explain:true}),prepare,'착공');
  }
  const first=forecast();
  assert.match(first.outlook.progress,/통합심의/);
  assert.match(first.outlook.risk,/사업비/);
  assert.match(first.outlook.timing,/착공 시점을 확정할 수 없/);
  assert.equal(first.entries[0].fact.checked_on,proof.checked_on);
  assert.equal(first.entries[1].fact.value,'1구역 총회');
  assert.equal(first.entries[1].fact.checked_on,'2026-11-11');
  assert.match(first.entries[1].hint,/의결/);
  assert.match(first.entries[1].hint,/단계 확인일 이후/);
  data.zones[0].stage='사업시행계획인가';
  assert.match(forecast().outlook.progress,/이주와 철거/);
  for(const stage of ['조합설립인가 취소','조합설립인가 반려','사업시행계획 폐지']){
    data.zones[0].stage=stage;
    assert.ok(forecast().outlook.limited);
    assert.equal(forecast().outlook.progress,undefined);
  }
  delete data.zones[0].field_evidence.stage;
  data.official.items=data.official.items.filter(item=>item.id==='wrong');
  const missing=forecast();
  assert.ok(missing.entries.every(e=>!e.fact));
  assert.match(missing.outlook.limited,/확인되지 않아/);
  assert.throws(()=>withOutlook(first,()=>({...first,zoneId:'c'})),/Mismatched/);
});
test('whole casual turns accept Korean spacing, common typos and short forms',()=>{
  const groups=[
    [/안녕하세요/,['안녕','안녕하세요! 😊','안녕하세요 ㅎㅎ','안 녕','안뇽~','안녕하새요','안녕하세여','안녕하세요 반가워요','ㅎㅇ','ㅎㅇㅎㅇ','하이','Hello!']],
    [/모아타운맵 AI/,['넌 누구야?','너는 뭐야','이름이 뭐예요?','자기소개 해줘']],
    [/동네 찾기/,['뭐 할 수 있어?','너 뭐해','뭘 물어보면 돼?','사용법','도와줘','도움말','어떻게 써?']],
    [/도움이/,['고마워','감사합니다!','고마워요 ㅎㅎ','ㄱㅅ','땡큐']],
    [/편하게/,['ㅋㅋㅋ','ㅎㅎ','ㅎㅎㅎㅋㅋ']],
    [/신월동/,['잘 모르겠어','이해가 안 돼요','쉽게 설명해줘']]
  ];
  for(const [pattern,cases] of groups)for(const q of cases)assert.match(conversationInput(q,false).reply,pattern,q);
  assert.match(conversationInput('안녕',true).reply,/보고 계신 구역/);
  assert.match(conversationInput('잘 모르겠어',true,{topic:'contractor'}).reply,/입찰/);
  assert.match(conversationInput('잘 모르겠어',true,{subject:'착공',topic:'process'}).reply,/공사를 시작/);
});
test('mixed questions retain place names, short codes and intent after the salutation',()=>{
  for(const [original,clean] of [
    ['안녕, 신월동은 어떻게 될까?','신월동은 어떻게 될까?'],
    ['안녕하세요! 주민공람은 뭐예요?','주민공람은 뭐예요?'],
    ['ㅎㅇ 그럼 A-3구역은?','그럼 A-3구역은?'],
    ['안녕동에서 찾아줘','안녕동에서 찾아줘'],['하이원 근처','하이원 근처'],
    ['시공사 선정 여부 알려줘 ㅋㅋ','시공사 선정 여부 알려줘 ㅋㅋ'],
    ['모아타운이 뭐야?','모아타운이 뭐야?']
  ]){
    const parsed=conversationInput(original,false);
    assert.equal(parsed.text,clean);
    assert.equal(parsed.reply,undefined);
  }
});
test('the map chat follows selection, rejects stale replies and clears on Escape without trapping focus',async t=>{
  class Element{
    constructor(){this.children=[];this.value='';this.attrs={};}
    focus(){this.focused=true;}
    append(...nodes){this.children.push(...nodes);}
    replaceChildren(){this.children=[];}
    setAttribute(name,value){this.attrs[name]=value;}
    removeAttribute(){}
    getBoundingClientRect(){return {top:230};}
    querySelector(){return new Element();}
    querySelectorAll(){return [prompt];}
  }
  const nodes={},prompt=new Element(),scroll=new Element(),body=new Element();
  scroll.parentElement=body;
  body.getBoundingClientRect=()=>({top:25});
  scroll.getBoundingClientRect=()=>({top:110});
  prompt.textContent='단계';
  const get=id=>nodes[id]??=new Element();
  const meta={content:''};
  for(const name of ['location','document','fetch','navigator']){
    const previous=Object.getOwnPropertyDescriptor(globalThis,name);
    t.after(()=>{if(previous)Object.defineProperty(globalThis,name,previous);else delete globalThis[name];});
  }
  globalThis.document={getElementById:get,createElement:tag=>Object.assign(new Element(),{tag}),querySelector:()=>meta};
  globalThis.location={origin:'https://map.invalid'};
  let focused=false,release,signal;
  globalThis.fetch=(_,options)=>new Promise(resolve=>{signal=options.signal;release=resolve;});
  const data=fixture(),opener=new Element();
  opener.isConnected=true;
  opener.focus=()=>{focused=true;};
  let picked;
  const show=()=>openChat(opener,{...data,feed:()=>data.official,selectPlace:(a,b)=>{
    picked=[a,b];chat.setSelection(data.towns.find(t=>t.id===a),data.zones.find(z=>z.id===b));
  }});
  const panel=get('chat-panel'),form=get('chat-form'),log=get('chat-log'),field=get('chat-question');
  panel.querySelector=()=>scroll;
  let chat=show();
  assert.equal(panel.hidden,false);
  assert.equal(opener.attrs['aria-expanded'],'true');
  assert.equal(form.hidden,false);
  assert.equal(field.disabled,false);
  let sent=0;
  form.requestSubmit=()=>sent++;
  const enter={key:'Enter',preventDefault(){}};
  field.oncompositionstart();
  field.onkeydown(enter);
  field.oncompositionend();
  field.onkeydown({...enter,isComposing:true});
  field.onkeydown({...enter,keyCode:229});
  field.onkeydown({...enter,shiftKey:true});
  assert.equal(sent,0);
  field.onkeydown(enter);
  assert.equal(sent,1);
  field.value='모아타운은 뭔가요?';
  await form.onsubmit(enter);
  assert.equal(log.children.length,1);
  field.value='내 주변 어디야?';
  let requested=0;
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{geolocation:{
    getCurrentPosition(_,denied){requested++;denied();}
  }}});
  await form.onsubmit(enter);
  assert.equal(log.children.length,2);
  const firstButton=node=>node.tag==='button'?node:node.children?.map(firstButton).find(Boolean);
  assert.equal(requested,0);
  firstButton(log.children.at(-1)).onclick();
  assert.equal(requested,1);
  assert.match(get('chat-status').textContent,/지역을 입력/);
  field.value='예시동 찾아줄래';
  await form.onsubmit(enter);
  const choice=firstButton(log.children.at(-1));
  assert.ok(choice);
  await choice.onclick();
  assert.deepEqual(picked,['a',null]);
  chat.setSelection(null,null);
  prompt.textContent='지금 단계는?';
  await prompt.onclick();
  assert.equal(log.children.length,0);
  chat.setSelection(town,zone);
  assert.equal(form.hidden,false);
  assert.match(get('chat-place').textContent,/예시 1구역/);
  await prompt.onclick();
  assert.equal(log.children.length,1);
  // On a short display the selection and conversation share one scroll area.
  body.clientHeight=145;
  body.scrollTop=0;
  await prompt.onclick();
  assert.equal(body.scrollTop,230-25-8);
  field.value='입력 중';
  chat.setSelection(town,zone);
  assert.equal(field.value,'입력 중');
  chat.setSelection(town,null);
  assert.equal(field.value,'');assert.equal(log.children.length,0);
  assert.equal(body.scrollTop,0);
  assert.ok(!panel.hidden);
  assert.doesNotMatch(get('chat-place').textContent,/예시 1구역/);
  field.value='시공사는?';
  await form.onsubmit(enter);
  const textOf=n=>[n.textContent,...n.children.map(textOf)].join(' ');
  assert.match(textOf(log),/자료 미확인/);
  assert.doesNotMatch(textOf(log),/확인 중/);
  assert.equal(get('chat-status').textContent,'');
  // Issue a complete exchange against a simulated copy of the existing server contract.
  const oldPost=globalThis.fetch,requests=[];
  meta.content='https://api.invalid/api/chat';
  get('chat-close').onclick();
  chat=show();
  chat.setSelection(town,zone);
  const prepare=createCatalog(data);
  globalThis.fetch=async(_,options)=>{
    const request=JSON.parse(options.body);
    requests.push(request);
    return Response.json(prepare(request));
  };
  for(const q of ['현재 1구역은 어떻게 될까?','그럼 시공사는?','언제쯤 착공할까?','그럼 2구역은?']){
    field.value=q;
    await form.onsubmit(enter);
    assert.equal(get('chat-status').textContent,'');
  }
  assert.deepEqual(requests.map(r=>r.zoneId),['b','b','b','c']);
  assert.deepEqual(picked,['a','c']);
  assert.equal(log.children.length,4);
  assert.match(requests[3].question,/착공 전망/);
  assert.doesNotMatch(JSON.stringify(requests[3]),/언제쯤|시공사|history|총회/);
  assert.match(textOf(log.children[0]),/예시 1구역/);
  assert.match(textOf(log.children[3]),/예시 2구역/);
  assert.match(textOf(log.children[3]),/지연 변수/);
  assert.doesNotMatch(textOf(log.children[3]),/1구역 총회/);
  chat.setSelection(town,zone);
  assert.equal(log.children.length,0);
  field.value='이 구역은?';
  await form.onsubmit(enter);
  assert.doesNotMatch(requests.at(-1).question,/착공|전망/);
  globalThis.fetch=oldPost;
  field.value='오늘 날씨 어때?';
  await form.onsubmit(enter);
  assert.match(get('chat-status').textContent,/주민공람/);
  chat.setSelection(data.towns[1],zone);
  assert.equal(form.hidden,false);
  assert.equal(get('chat-selection').hidden,true);
  panel.onkeydown({key:'Escape',isComposing:true});
  assert.equal(panel.hidden,false);
  panel.onkeydown({key:'Escape',preventDefault(){},stopPropagation(){}});
  assert.ok(focused && panel.hidden);
  assert.equal(opener.attrs['aria-expanded'],'false');
  meta.content='https://api.invalid/api/chat';
  chat=show();
  chat.setSelection(town,zone);
  const pending=prompt.onclick();
  chat.setSelection(town,data.zones[1]);
  assert.ok(signal.aborted);
  assert.match(get('chat-place').textContent,/예시 2구역/);
  assert.equal(prompt.disabled,false);
  release(Response.json(createCatalog(data)({...input,question:'단계'})));
  await pending;
  assert.equal(log.children.length,0);
  const pendingClose=prompt.onclick();
  get('chat-close').onclick();
  assert.ok(signal.aborted && panel.hidden);
  assert.equal(opener.attrs['aria-expanded'],'false');
  show();
  assert.ok(!panel.hidden && opener.attrs['aria-expanded']==='true');
  get('chat-close').onclick();
  assert.ok(panel.hidden && opener.attrs['aria-expanded']==='false');
  release(Response.json(createCatalog(data)({...input,question:'단계'})));
  await pendingClose;
  assert.equal(log.children.length,0);

  await t.test('local replies preserve choices, subject and safety with a configured endpoint',async()=>{
    const calls=[];
    globalThis.fetch=async(_,options)=>{
      const request=JSON.parse(options.body);
      calls.push(request);
      return Response.json(prepare(request));
    };
    chat=show();
    const submitText=async text=>{
      field.value=text;
      await form.onsubmit(enter);
      return textOf(log.children.at(-1));
    };
    const status=get('chat-status');
    for(const text of ['안녕','ㅎㅇ','넌 누구야?','뭐 할 수 있어?','잘 모르겠어','고마워','ㅋㅋㅋ']){
      const reply=await submitText(text);
      assert.doesNotMatch(reply,/투자|법률|미확인/);
      assert.equal(status.textContent,'');
      assert.equal(field.value,'');
    }
    assert.equal(calls.length,0);
    assert.equal(requested,1);
    assert.match(await submitText('안녕, 예시동은 어떻게 될까?'),/지도 수록본에서 1곳/);
    await submitText('고마워!');
    assert.equal(calls.length,0);
    await submitText('1번');
    assert.equal(calls.length,1);
    assert.equal(calls[0].townId,'a');
    assert.match(calls[0].question,/전망/);
    chat.setSelection(town,zone);
    assert.match(await submitText('안녕하세요, 시공사는?'),/자료 미확인/);
    assert.equal(calls[1].question,'시공사는?');
    assert.match(await submitText('잘 모르겠어'),/입찰/);
    assert.match(await submitText('안뇽'),/보고 계신 구역/);
    await submitText('고마워요');
    assert.equal(calls.length,2);
    await submitText('안녕, 그럼 2구역은?');
    assert.equal(calls[2].zoneId,'c');
    assert.match(calls[2].question,/시공사/);
    assert.doesNotMatch(calls[2].question,/안녕|고마워/);
    assert.match(await submitText('오늘 날씨 어때?'),/선택한 곳/);
    assert.equal(status.attrs['data-state'],'info');
    assert.doesNotMatch(status.textContent,/투자|법률/);
    const last=log.children.at(-1);
    await submitText('안녕, 연락처는 example@example.invalid');
    assert.match(status.textContent,/연락처/);
    assert.equal(log.children.at(-1),last);
    await submitText('안녕, 투자추천 해줘');
    assert.match(status.textContent,/투자/);
    assert.equal(calls.length,3);
    get('chat-close').onclick();
    assert.equal(log.children.length,0);
  });
  await t.test('chat shows the selected notice, its primary links and offline guidance after an AI failure',async()=>{
    Object.assign(data,noticeFixture());
    const h=data.towns.find(t=>t.id===hInput.townId);
    let calls=0;
    globalThis.fetch=async()=>new Response(null,{status:++calls===1?503:429});
    chat=show();
    const status=get('chat-status');
    const links=n=>[...(n.href?[n.href]:[]),...n.children.flatMap(links)];
    const submit=async q=>{
      field.value=q;
      await form.onsubmit(enter);
      return textOf(log.children.at(-1));
    };
    field.value=changeQuestion;
    await form.onsubmit(enter);
    assert.match(status.textContent,/어느 대상지/);
    await submit('화곡동 1087');
    const selected=await submit('1번');
    assert.match(selected,/제2026-282호.*확인일 2026-11-25.*보정계수/);
    assert.deepEqual(links(log.children.at(-1)),[157,159,160].map(p=>gazette+'#page='+p));
    assert.match(await submit(changeQuestion),/2026-05-21 관리계획 변경고시/);
    assert.match(await submit('그럼 무엇이 바뀌었어?'),/면적과 관계도면/);
    assert.match(await submit('화곡동 1087 2026년 변경고시 내용'),/용적률 완화/);
    assert.match(await submit('지금 어느 단계인가요?'),/2023-12-28.*2026-05-21.*사업 단계 진전은 별개/);
    assert.match(await submit('그럼 뭐가 달라졌나요?'),/사업성 보정계수/);
    assert.match(await submit('2025년 변경고시'),/자료 미확인/);
    assert.deepEqual(links(log.children.at(-1)),[]);
    assert.equal(calls,0);
    for(const reason of [/서버에서 AI 응답을 받지 못했어요/,/이용 한도/]){
      assert.match(await submit('관리계획 변경고시 이후 전망은?'),/지도 수록 자료.*2026-05-21/);
      assert.match(status.textContent,reason);
      assert.ok(links(log.children.at(-1)).includes(gazette+'#page=157'));
    }
    chat.setSelection(h,data.zones.find(z=>z.town_id===h.id));
    assert.match(await submit(changeQuestion),/상위 대상지.*세부구역의 단계나 계획 변경을 판단할 수는 없어요/);
    assert.equal(calls,2);
    get('chat-close').onclick();
  });
});
