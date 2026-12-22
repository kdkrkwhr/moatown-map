import {DatabaseSync} from 'node:sqlite';
import {createHash,randomBytes} from 'node:crypto';
import {openSync,closeSync,lstatSync,realpathSync} from 'node:fs';
import {basename,dirname,isAbsolute,join,relative,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const root=realpathSync(fileURLToPath(new URL('../',import.meta.url)));
const schema='CREATE TABLE daily (id INTEGER PRIMARY KEY CHECK(id=1), day TEXT NOT NULL, requests INTEGER NOT NULL, tokens INTEGER NOT NULL, digest TEXT NOT NULL) STRICT';
const totalsSchema=`CREATE TABLE totals (
  day TEXT PRIMARY KEY, requests INTEGER NOT NULL, accepted INTEGER NOT NULL, visitors INTEGER NOT NULL,
  partial INTEGER NOT NULL CHECK(partial IN (0,1)), salt BLOB CHECK(salt IS NULL OR length(salt)=32),
  CHECK(requests>=accepted AND accepted>=visitors AND visitors>=0)
) STRICT, WITHOUT ROWID`;
const seenSchema='CREATE TABLE seen (fingerprint BLOB PRIMARY KEY CHECK(length(fingerprint)=32)) STRICT, WITHOUT ROWID';
export const kstDay=(ms,cutoff=0)=>new Date(ms+(9-cutoff)*3600000).toISOString().slice(0,10);
const validDay=day=>/^\d{4}-\d\d-\d\d$/.test(day) && Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0,10)===day;
const hash=fields=>createHash('sha256').update(JSON.stringify(fields));
const checksum=({day,requests,tokens,accepted,visitors,partial,salt})=>
  hash([2,day,requests,tokens,accepted,visitors,partial]).update(salt).digest('hex');

function requireValid(ok){
  if(!ok)throw Error('Usage store unavailable');
}

function location(file){
  requireValid(typeof file==='string' && isAbsolute(file) && /^[\w-]+\.sqlite$/.test(basename(file)));
  const directory=realpathSync(dirname(file));
  const rel=relative(root,directory);
  requireValid(isAbsolute(rel) || rel==='..' || rel.startsWith('..'+sep));
  return join(directory,basename(file));
}

function startDay(db,day,requests=0,tokens=0){
  const state={day,requests,tokens,accepted:0,visitors:0,partial:requests>0?1:0,salt:randomBytes(32)};
  db.prepare('INSERT INTO totals VALUES (?,?,0,0,?,?)').run(day,requests,state.partial,state.salt);
  db.prepare('INSERT OR REPLACE INTO daily VALUES (1,?,?,?,?)').run(day,requests,tokens,checksum(state));
  return state;
}

function createStatistics(db,day,requests,tokens){
  db.exec(totalsSchema);
  db.exec(seenSchema);
  db.exec('PRAGMA user_version=2');
  return startDay(db,day,requests,tokens);
}

// Explicit first provisioning only. Never recreate a missing, damaged or exhausted store on startup.
export function initializeUsage(file,now=Date.now()){
  const path=location(file);
  closeSync(openSync(path,'wx',0o600));
  const db=new DatabaseSync(path);
  try{
    db.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=EXTRA; BEGIN IMMEDIATE');
    db.exec(schema);
    createStatistics(db,kstDay(now));
    db.exec('COMMIT');
  }finally{db.close();}
}

function validateFile(path){
  const stat=lstatSync(path);
  requireValid(stat.isFile() && stat.nlink===1 && stat.size>0);
  return stat;
}

function loadState(db){
  const version=db.prepare('PRAGMA user_version').get().user_version;
  const objects=db.prepare('SELECT sql FROM sqlite_schema').all().map(o=>o.sql);
  requireValid(objects.includes(schema));
  const rows=db.prepare('SELECT * FROM daily').all();
  requireValid(rows.length===1 && rows[0].id===1);
  const {day,requests,tokens,digest}=rows[0];
  requireValid(validDay(day) && Number.isSafeInteger(requests) && requests>=0 && Number.isSafeInteger(tokens) && tokens>=0);
  if(version===0){
    // The original ledger retained just one day. Never infer visitors from its request counter.
    requireValid(objects.length===1 && digest===hash([1,day,requests,tokens]).digest('hex'));
    return createStatistics(db,day,requests,tokens);
  }
  requireValid(version===2 && objects.length===3 && objects.includes(totalsSchema) && objects.includes(seenSchema));
  const active=db.prepare('SELECT * FROM totals WHERE salt IS NOT NULL').all();
  requireValid(active.length===1 && active[0].day===day && active[0].requests===requests);
  const state={...active[0],tokens};
  requireValid(checksum(state)===digest && db.prepare('SELECT count(*) AS n FROM seen').get().n===state.visitors);
  return state;
}

function advance(db,state,now){
  const today=kstDay(now);
  requireValid(state.day<=today);
  if(state.day===today)return state;
  // No per-client rows or salt in the historical totals. Erase both in the same commit.
  db.exec('DELETE FROM seen');
  requireValid(db.prepare('UPDATE totals SET salt=NULL WHERE day=?').run(state.day).changes===1);
  return startDay(db,today);
}

// Reopen and validate on every reservation so deletion, replacement, damage or write failure
// during a running process cannot fall back to memory. Closing rolls back uncommitted work.
function transaction(path,identity,work){
  const stat=validateFile(path);
  requireValid(stat.dev===identity.dev && stat.ino===identity.ino);
  const db=new DatabaseSync(path);
  try{
    // Allow a short concurrent console query to finish before refusing a reservation.
    db.exec('PRAGMA busy_timeout=250; PRAGMA trusted_schema=OFF; PRAGMA synchronous=EXTRA; PRAGMA secure_delete=ON; PRAGMA temp_store=MEMORY; BEGIN IMMEDIATE');
    const locked=validateFile(path);
    requireValid(locked.dev===identity.dev && locked.ino===identity.ino);
    requireValid(db.prepare('PRAGMA journal_mode').get().journal_mode==='delete');
    requireValid(db.prepare('PRAGMA page_count').get().page_count*db.prepare('PRAGMA page_size').get().page_size===locked.size);
    requireValid(db.prepare('PRAGMA integrity_check').get().integrity_check==='ok');
    const result=work(db,loadState(db));
    db.exec('COMMIT');
    return result;
  }finally{db.close();}
}

export function readUsage(file,now){
  const path=location(file);
  return transaction(path,validateFile(path),(db,state)=>{
    const {day,requests,tokens}=now===undefined?state:advance(db,state,now);
    return {day,requests,tokens};
  });
}

export function readStats(file,{now=Date.now(),day}={}){
  if(day!==undefined)requireValid(validDay(day));
  const path=location(file);
  return transaction(path,validateFile(path),(db,state)=>{
    advance(db,state,now);
    const columns='SELECT day,requests,accepted,visitors,partial FROM totals';
    const rows=day===undefined?db.prepare(columns+' ORDER BY day DESC LIMIT 30').all():
      db.prepare(columns+' WHERE day=?').all(day);
    return rows.map(row=>({...row,partial:Boolean(row.partial)}));
  });
}

export function dailyBudget(file,limits,clock=Date.now){
  const path=location(file),identity=validateFile(path);
  let last;
  const bound=limits.maxInputTokens+limits.maxOutputTokens;
  requireValid(Number.isSafeInteger(bound) && bound>0);
  function apply(now,request){
    let granted=false;
    last=transaction(path,identity,(db,state)=>{
      requireValid(!last || state.day>last.day ||
        (state.day===last.day && state.requests>=last.requests && state.tokens>=last.tokens));
      const current=advance(db,state,now);
      if(request && current.requests<limits.dailyRequests){
        current.requests++;
        const debit=request.needsTokens?bound:0;
        granted=debit<=limits.dailyTokens-current.tokens;
        if(granted)current.tokens+=debit;
        if(granted && request.client){
          const fingerprint=createHash('sha256').update(current.salt).update(request.client).digest();
          current.visitors+=db.prepare('INSERT INTO seen VALUES (?) ON CONFLICT DO NOTHING').run(fingerprint).changes;
          current.accepted++;
        }
        const {day,requests,tokens,accepted,visitors}=current;
        requireValid(db.prepare('UPDATE totals SET requests=?,accepted=?,visitors=? WHERE day=?')
          .run(requests,accepted,visitors,day).changes===1);
        requireValid(db.prepare('UPDATE daily SET requests=?,tokens=?,digest=? WHERE id=1')
          .run(requests,tokens,checksum(current)).changes===1);
      }
      return {day:current.day,requests:current.requests,tokens:current.tokens};
    });
    return granted;
  }
  const reserve=(now,needsTokens,client)=>apply(now,{needsTokens,client});
  reserve.rollover=()=>apply(clock());
  reserve.rollover();
  return reserve;
}

function printStats(rows,day){
  console.log('챗봇 서버 일별 통계 (한국시간) · '+(day??'최근 30개 집계일'));
  console.log('날짜(KST)\t집계 요청 수\t유효 요청 수\t추정 이용자 수(고유 IP)');
  for(const {day,requests,accepted,visitors,partial} of rows){
    const display=n=>partial?(n?n+' 이상':'미확인'):String(n);
    console.log([day,requests,display(accepted),display(visitors),partial?'부분 집계':''].join('\t').trimEnd());
  }
  if(!rows.length)console.log('해당 날짜의 집계 기록이 없습니다.');
  if(rows.some(r=>r.partial))console.log('부분 집계일에는 통계 도입 전의 유효 요청 수와 고유 IP 수가 포함되지 않습니다.');
  console.log('집계 요청은 일일 한도에 반영된 건수입니다. 유효 요청은 입력 검증과 한도 검사를 통과한 질문으로, 응답 실패도 포함합니다.');
  console.log('추정 이용자 수는 유효 요청의 IP를 하루 한 번씩 센 값입니다. 공유 IP와 주소 변경 등으로 실제 사람 수와 다를 수 있습니다.');
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const file=process.env.MOATOWN_CHAT_USAGE_FILE;
    const [, ,action,day]=process.argv;
    if(action==='stats' && process.argv.length<=4 && (day===undefined || validDay(day)))printStats(readStats(file,{day}),day);
    else if((action==='init' || action==='check') && process.argv.length===3){
      if(action==='init')initializeUsage(file);
      console.log(JSON.stringify(readUsage(file,Date.now())));
    }else{
      console.error('사용법  node server/usage.mjs stats [YYYY-MM-DD]  |  check  |  init');
      process.exitCode=1;
    }
  }catch{
    console.error('Usage store unavailable. Check the private path, owner, permissions and integrity. Do not reset the store.');
    process.exitCode=1;
  }
}
