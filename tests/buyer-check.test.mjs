import {test} from 'node:test';
import assert from 'node:assert/strict';
import {addressChecks} from '../buyer-check.mjs';
import {comparableMedian,milestoneOverview} from '../detail-format.mjs';
import {watchItems,publicationSummary,runSummary} from '../map-updates.mjs';

const parent={id:'town',name:'상위 구역',rights_base_date:'2026-11-25',field_evidence:{rights_cutoff_date:{source_url:'https://www.eum.go.kr/'}}};
const zone={id:'zone',town_id:'town',name:'세부 구역'};
const other={...parent,id:'other',name:'이웃 구역'};
const hit=(id,position='inside')=>({position,feature:{properties:{entity_id:id,source_url:'https://www.eum.go.kr/'}}});
const towns=new Map([[parent.id,parent],[other.id,other]]);
const zones=new Map([[zone.id,zone]]);
test('address shows three rows, makes representative point and parent scope explicit',()=>{
  const result=addressChecks([hit('town'),hit('zone','near')],towns,zones);
  assert.deepEqual(result.rows.map(r=>r.title),['구역 포함 근거','권리산정기준일','거래·건축 규제']);
  assert.match(result.rows[0].value,/5m/);
  assert.match(result.rows[1].value,/상위/);
  assert.doesNotMatch(result.rows[1].value,/2026/);
  assert.ok(result.links.some(l=>l.url==='/towns/town/zone/?tab=regulations'));
});
test('an outside or ambiguous address does not imply unregulated land, exclusion or a cutoff date',()=>{
  const empty=addressChecks([],towns,zones);
  assert.match(empty.rows[0].next,/판정하지 않습니다/);
  assert.equal(empty.rows[2].status,'자료 미확인');
  const collision=addressChecks([hit('town'),hit('zone'),hit('other')],towns,zones);
  assert.match(collision.rows[0].value,/여러 곳/);
  assert.equal(collision.rows[1].status,'자료 미확인');
});
test('only a scoped official source and a verified date produce the official badge',()=>{
  assert.equal(addressChecks([hit('town')],towns,zones).rows[1].status,'공식 근거 있음');
  const result=addressChecks([hit('town')],new Map([['town',{...parent,field_evidence:{}}]]),zones);
  assert.equal(result.rows[1].status,'자료 미확인');
});
test('milestone rows distinguish confirmed from missing, with comparator by same scope and dates',()=>{
  const events=[{stage:'조합설립인가 고시',date:'2026-01-01'},{stage:'사업시행계획인가',date:'2026-01-31'}];
  const overview=milestoneOverview(parent,zone,events);
  assert.equal(overview.find(x=>x.label==='심의').known,false);
  assert.equal(overview.find(x=>x.label==='사업주체 구성').known,true);
  const byDays=new Map([['zone',30],['p1',20],['p2',22],['p3',90]]);
  const samples=new Map([[JSON.stringify(['zone',events[0].stage,events[1].stage]),byDays]]);
  assert.deepEqual(comparableMedian({days:30,event:events[0],next:events[1]},parent,zone,samples),{median:22,count:3,difference:8});
  assert.equal(comparableMedian({days:null,event:events[0],next:events[1]},parent,zone,samples),null);
});
test('watch list and freshness cannot confuse an old article or failed source with a verified new official event',()=>{
  const sample={id:'a',type:'official',verified_on:'2026-12-05',published_on:'2026-11-19',related_sites:[{town_id:'town',zone_id:'zone'}]};
  const items=[sample,{...sample,id:'media',type:'media'},{...sample,id:'neighbor',related_sites:[{town_id:'town',zone_id:'neighbor'}]}];
  assert.deepEqual(watchItems(items,'town','zone').map(i=>i.id),['a']);
  assert.equal(watchItems(items,'town',null).length,2);
  const p=publicationSummary('2026-12-02',{feeds:{official:{date:'2026-12-05',count:2}},items,failed:['media']});
  assert.equal(p.snapshot,'2026-12-02');assert.equal(p.latestDate,'2026-12-05');assert.equal(p.checks[1].unavailable,true);
  const executed=runSummary({sources:[{name:'고시',status:'failed'}],published_changes:null});
  assert.deepEqual([executed.checked,executed.failed,executed.changes],[0,1,null]);
});
