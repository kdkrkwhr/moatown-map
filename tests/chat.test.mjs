import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createCatalog,validateRequest} from '../chat-core.mjs';
import {askQuestion,endpointFor,openChat} from '../chat-widget.mjs';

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
  assert.match(launcher,/<img src="\/assets\/moatownmap-logo\.png"[^>]*alt=""/);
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
  assert.doesNotMatch(read('chat-widget.mjs'),/localStorage|sessionStorage|innerHTML|OPENAI_API_KEY/);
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
  for(const name of ['location','document','fetch']){
    const previous=Object.getOwnPropertyDescriptor(globalThis,name);
    t.after(()=>{if(previous)Object.defineProperty(globalThis,name,previous);else delete globalThis[name];});
  }
  globalThis.document={getElementById:get,createElement:()=>new Element(),querySelector:()=>meta};
  globalThis.location={origin:'https://map.invalid'};
  let focused=false,release,signal;
  globalThis.fetch=(_,options)=>new Promise(resolve=>{signal=options.signal;release=resolve;});
  const data=fixture(),opener=new Element();
  opener.isConnected=true;
  opener.focus=()=>{focused=true;};
  const show=()=>openChat(opener,{...data,feed:()=>data.official});
  const panel=get('chat-panel'),form=get('chat-form'),log=get('chat-log'),field=get('chat-question');
  panel.querySelector=()=>scroll;
  let chat=show();
  assert.equal(panel.hidden,false);
  assert.equal(opener.attrs['aria-expanded'],'true');
  assert.ok(form.hidden);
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
  chat.setSelection(data.towns[1],zone);
  assert.ok(form.hidden);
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
});
