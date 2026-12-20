import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mountWatches} from '../map-updates.mjs';

const records=(day,type)=>JSON.parse(readFileSync(new URL('../moatown-data/snapshots/'+day+'/'+type+'.json',import.meta.url)));
const townId='mt-202603-resident-023',parentId='mt-202603-public-010',zoneId='mz-seoul-11000uq120ps202505310440';
const oldTowns=records('2026-12-11','towns'),towns=records('2026-12-18','towns');
const oldTown=oldTowns.find(t=>t.id===townId),town=towns.find(t=>t.id===townId),parent=towns.find(t=>t.id===parentId);
const oldZone=records('2026-12-11','zones').find(z=>z.id===zoneId);
const zones=records('2026-12-19','zones'),zone=zones.find(z=>z.id===zoneId);
const story={id:'a',type:'official',title:'공식 문서',url:'https://www.seoul.go.kr/doc',published_on:'2026-12-18',
  verified_on:'2026-12-19',related_sites:[{town_id:parentId,zone_id:zoneId}]};
const report={items:[story],failed:[]};
const key='moatown-watches-v1';

// Exercise the same buttons and persistence boundary as the browser, without a DOM dependency.
class Element {
  constructor(tag){this.tag=tag;this.children=[];this.dataset={};}
  append(...children){this.children.push(...children);}
  replaceChildren(...children){this.children=children;}
  setAttribute(name,value){this[name]=value;}
  showModal(){this.open=true;}
  focus(){globalThis.document.activeElement=this;}
  querySelector(tag){return this.all().find(n=>n.tag===tag);}
  all(){return [this,...this.children.flatMap(child=>child.all())];}
  get textContent(){return [this.text,...this.children.map(child=>child.textContent)].filter(Boolean).join(' ');}
  set textContent(text){this.children=[];this.text=text;}
}
function browser(t,initial=[]){
  let raw=typeof initial==='string'?initial:JSON.stringify(initial);
  const storage={
    getItem(k){assert.equal(k,key);if(this.blocked)throw Error('blocked');return raw;},
    setItem(k,value){assert.equal(k,key);if(this.full)throw Error('quota');raw=value;},
    read:()=>JSON.parse(raw)
  };
  for(const name of ['document','localStorage']){
    const previous=Object.getOwnPropertyDescriptor(globalThis,name);
    t.after(()=>{if(previous)Object.defineProperty(globalThis,name,previous);else delete globalThis[name];});
  }
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:storage});
  function load({townRows=[town,parent],zoneRows=[zone],status='partial',coverage={status},feed=report}={}){
    const nodes={};
    const get=id=>nodes[id]??=new Element(id);
    get('watch-dialog').append(new Element('button'));
    globalThis.document={getElementById:get,createElement:tag=>new Element(tag),querySelectorAll:()=>[]};
    const byId=rows=>new Map(rows.map(r=>[r.id,r]));
    const watches=mountWatches(byId(townRows),byId(zoneRows),coverage);
    if(feed)watches.loaded(feed);
    get('watch-open').onclick();
    const all=()=>get('watch-results').all();
    return {watches,get,all,save:(town,zone)=>watches.button(town,zone).onclick(),
      text:()=>[get('watch-status'),get('watch-results'),get('share-status')].map(n=>n.textContent).join(' '),
      click(pattern){const button=all().find(n=>n.tag==='button'&&pattern.test(n.textContent));assert.ok(button,String(pattern));button.onclick();},
      links:()=>all().filter(n=>n.tag==='a').map(n=>n.href)};
  }
  return {storage,load};
}

test('first save and v1 migration use the first reliable stage and retain seen IDs',t=>{
  const {load,storage}=browser(t,[{townId,zoneId:null,seen:['old']}]);
  const view=load({feed:null});
  view.save(parent,zone);
  assert.ok(storage.read().every(w=>!w.baseline));
  view.watches.loaded(report);
  assert.match(view.text(),/이전 기준 없음/);
  assert.doesNotMatch(view.text(),/→/);
  const [child,whole]=storage.read();
  assert.equal(child.baseline.value,zone.stage);
  assert.equal(whole.baseline.value,town.management_plan_stage);
  assert.deepEqual(child.seen,['a']);
  assert.deepEqual(whole.seen,['old']);
  assert.match(view.text(),/일부/);
  const partial=load();
  assert.match(partial.text(),/제한/);
  assert.doesNotMatch(partial.text(),/변경 없음/);
  assert.match(load({status:'complete'}).text(),/변경 없음/);
});

test('actual town stage and both citations persist across reload until explicit confirmation',t=>{
  const {load,storage}=browser(t);
  load({townRows:[oldTown]}).save(oldTown);
  const before=storage.read()[0].baseline;
  for(let n=0;n<2;n++){
    const view=load();
    assert.match(view.text(),/관리계획 수립안 주민 재공람\s*→\s*관리계획 승인고시/);
    for(const record of [oldTown,town]){
      const e=record.field_evidence.management_plan_stage;
      assert.ok(view.links().includes(e.source_url));
      assert.ok(view.text().includes(e.checked_on.replaceAll('-','.')));
    }
    assert.deepEqual(storage.read()[0].baseline,before);
  }
  load().click(/기준 갱신/);
  assert.equal(storage.read()[0].baseline.value,town.management_plan_stage);
  assert.doesNotMatch(load().text(),/→/);
});

test('news read and stage confirmation are independent, with one badge per official ID',t=>{
  const {load,storage}=browser(t);
  const first=load({zoneRows:[oldZone],feed:{items:[],failed:[]}});
  first.save(parent);
  first.save(parent,oldZone);
  const view=load({feed:{items:[story,{...story,id:'b',type:'media',title:'기사'}],failed:[]}});
  assert.equal(view.get('watch-count').textContent.trim(),'1');
  assert.match(view.text(),/사업시행계획인가 진행 중\s*→\s*사업시행계획인가/);
  assert.match(view.text(),/게시일 2026.12.18/);
  assert.match(view.text(),/확인일 2026.12.19/);
  assert.ok(view.links().includes(story.url));
  assert.doesNotMatch(view.text(),/기사/);
  view.click(/읽음 처리/);
  assert.match(view.text(),/→/);
  assert.deepEqual(storage.read().map(w=>w.seen),[['a'],[]]);
  view.click(/기준 갱신/);
  assert.deepEqual(storage.read().map(w=>w.seen),[['a'],[]]);
  assert.doesNotMatch(view.text(),/→/);
  view.click(/읽음 처리/);
  assert.equal(view.get('watch-count').hidden,true);
});

test('missing or mismatched IDs never inherit another site’s value or link',t=>{
  const {load,storage}=browser(t);
  load().save(parent,zone);
  const before=storage.read();
  for(const options of [{zoneRows:[]},{townRows:[town]},{zoneRows:[{...zone,town_id:townId}]}]){
    const view=load(options);
    assert.match(view.text(),/ID를 확인할 수 없어요/);
    assert.doesNotMatch(view.text(),/→|변경 없음|기준 갱신/);
    assert.ok(!view.links().some(link=>link.startsWith('/towns/')));
    assert.deepEqual(storage.read(),before);
  }
});

test('missing stages, unverified dates, press, unsafe links and older evidence cannot replace the baseline',t=>{
  const {load,storage}=browser(t);
  load().save(parent,zone);
  const before=storage.read();
  const withEvidence=fields=>({...zone,field_evidence:{stage:{...zone.field_evidence.stage,...fields}}});
  for(const [row,reason] of [
    [{...zone,stage:null},/단계 자료 미확인/],
    [{...zone,stage:'미확인'},/단계 자료 미확인/],
    [withEvidence({checked_on:null}),/확인일 미확인/],
    [withEvidence({checked_on:'2026-02-30'}),/확인일 미확인/],
    [withEvidence({source_url:null}),/공식 원문 미확인/],
    [withEvidence({source_url:'javascript:alert(1)'}),/공식 원문 미확인/],
    [withEvidence({source_url:'https://seoul.go.kr.example.com/'}),/공식 원문 미확인/],
    [withEvidence({source_type:'media'}),/공식 원문 미확인/],
    [withEvidence({source_url:'https://www.hankyung.com/article',kind:'published_project_record'}),/공식 원문 미확인/],
    [oldZone,/이전이에요/]
  ]){
    const view=load({zoneRows:[row],status:'complete'});
    assert.match(view.text(),reason);
    assert.doesNotMatch(view.text(),/변경 없음|→|기준 갱신/);
    assert.deepEqual(storage.read(),before);
  }
});

test('only an explicit approval with one exact original notice can supply a missing town citation',t=>{
  const target=towns.find(t=>t.id==='mt-202603-public-001');
  const {load,storage}=browser(t);
  const ambiguous={...target,management_plan_notices:[...target.management_plan_notices,target.management_plan_notices[0]]};
  load({townRows:[ambiguous]}).save(ambiguous);
  assert.ok(!storage.read()[0].baseline);
  load({townRows:[{...target,management_plan_stage:null}]});
  assert.ok(!storage.read()[0].baseline);
  const valid=load({townRows:[target]});
  assert.match(valid.text(),/이전 기준 없음/);
  assert.ok(valid.links().includes(target.management_plan_notices[0].notice_url));
  assert.equal(storage.read()[0].baseline.checkedOn,target.management_plan_notices[0].checked_on);
});

test('official feed failure delays first capture and blocks comparisons without advancing seen or stage',t=>{
  const {load,storage}=browser(t);
  const feed={items:[{...story,type:'media'}],failed:['official']};
  const first=load({feed});
  first.save(parent,zone);
  assert.deepEqual(storage.read(),[{townId:parentId,zoneId,seen:null}]);
  assert.match(first.text(),/공식 소식을 불러오지 못해/);
  assert.doesNotMatch(first.text(),/변경 없음|새 공식 소식 없음/);
  load({feed:{items:[{...story,id:null}],failed:[]}});
  assert.deepEqual(storage.read(),[{townId:parentId,zoneId,seen:null}]);
  load({zoneRows:[oldZone]});
  const before=storage.read();
  const failed=load({feed,status:'complete'});
  assert.doesNotMatch(failed.text(),/→|변경 없음|기준 갱신|소식 없음/);
  assert.deepEqual(storage.read(),before);
  assert.match(load({feed:{...report,failed:['media']}}).text(),/→/);
});

test('quota errors preserve acknowledged values and seen IDs, including after reload',t=>{
  const {load,storage}=browser(t);
  load({zoneRows:[oldZone],feed:{items:[],failed:[]}}).save(parent,oldZone);
  const before=storage.read();
  storage.full=true;
  const view=load();
  view.click(/기준 갱신/);
  assert.match(view.text(),/저장 실패/);
  assert.match(view.text(),/→/);
  assert.doesNotMatch(view.text(),/변경 없음/);
  view.click(/읽음 처리/);
  assert.deepEqual(storage.read(),before);
  assert.equal(view.get('watch-count').hidden,false);
  storage.full=false;
  const again=load();
  assert.match(again.text(),/→/);
  again.click(/기준 갱신/);
  assert.equal(storage.read()[0].baseline.value,zone.stage);
  assert.deepEqual(storage.read()[0].seen,[]);
});

test('failed initial migration retains the old list and recovers on a later successful load',t=>{
  const initial=[{townId,zoneId:null,seen:['old']}];
  const {load,storage}=browser(t,initial);
  storage.full=true;
  const failed=load();
  assert.match(failed.text(),/저장 실패/);
  assert.doesNotMatch(failed.text(),/처음 저장했어요|변경 없음/);
  assert.deepEqual(storage.read(),initial);
  storage.full=false;
  assert.match(load().text(),/이전 기준 없음/);
  assert.deepEqual(storage.read()[0].seen,['old']);
});

test('unknown coverage or an incomplete download cannot create a baseline or claim equality',t=>{
  const {load,storage}=browser(t,[{townId,zoneId:null,seen:[]}]);
  for(const coverage of [null,{status:'complete',town_records:3},{status:'partial',zone_records:7}]){
    const view=load({coverage});
    assert.match(view.text(),/수록 범위/);
    assert.doesNotMatch(view.text(),/변경 없음|동일해요/);
    assert.ok(!storage.read()[0].baseline);
  }
  assert.match(load().text(),/이전 기준 없음/);
});

test('a stale tab cannot restore a previous baseline after the watch was removed elsewhere',t=>{
  const {load,storage}=browser(t);
  load({townRows:[oldTown]}).save(oldTown);
  const view=load();
  storage.setItem(key,'[]');
  view.click(/기준 갱신/);
  assert.match(view.text(),/새로고침/);
  assert.deepEqual(storage.read(),[]);
});

test('blocked reads, broken JSON and malformed baselines cannot overwrite valid storage or expose URLs',t=>{
  const {load,storage}=browser(t);
  storage.blocked=true;
  const blocked=load();
  blocked.save(town);
  assert.match(blocked.text(),/차단/);
  assert.deepEqual(storage.read(),[]);
  storage.blocked=false;
  for(const data of ['{','null',JSON.stringify([{townId,seen:['a',null]}]),
    JSON.stringify([{townId,zoneId:null,seen:[],baseline:{source:'javascript:evil()'}}])]){
    storage.setItem(key,data);
    const view=load();
    view.save(parent,zone);
    assert.match(view.text(),/손상/);
    assert.equal(storage.getItem(key),data);
    assert.ok(!view.links().includes('javascript:evil()'));
  }
});

test('removing and re-registering starts over, while 80 distinct watches remain the maximum',t=>{
  const {load,storage}=browser(t);
  load({townRows:[oldTown]}).save(oldTown);
  const view=load();
  view.click(/저장 해제/);
  assert.equal(document.activeElement,view.get('watch-dialog').querySelector('button'));
  assert.deepEqual(storage.read(),[]);
  view.save(town);
  assert.match(view.text(),/이전 기준 없음/);
  assert.doesNotMatch(view.text(),/→/);
  assert.equal(storage.read()[0].baseline.value,town.management_plan_stage);
  const limit=Array.from({length:80},(_,i)=>({townId:'town-'+i,zoneId:null,seen:[]}));
  storage.setItem(key,JSON.stringify(limit));
  const full=load();
  full.save(town);
  assert.match(full.text(),/80개/);
  assert.deepEqual(storage.read(),limit);
});

test('duplicate official IDs count once, missing verification stays unknown, and unread stories remain reachable',t=>{
  const {load}=browser(t,[{townId:parentId,zoneId,seen:[]}]);
  const items=[story,story,...[1,2,3].map(id=>({...story,id:'item-'+id,verified_on:null}))];
  const view=load({feed:{items,failed:[]}});
  assert.equal(view.get('watch-count').textContent.trim(),'4');
  assert.equal(view.links().filter(link=>link.startsWith('./news.html#story-')).length,4);
  assert.match(view.text(),/확인일 미확인/);
  assert.match(view.text(),/1건 더 보기/);
});
