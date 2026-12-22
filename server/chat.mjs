// Node 24+ only. No environment file loading or static file serving.
import {createServer} from 'node:http';
import {createHash,randomBytes} from 'node:crypto';
import {isIP,SocketAddress} from 'node:net';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {readCatalog} from './catalog.mjs';
import {liveCatalog} from './sync-data.mjs';
import {responsesAdapter} from './responses.mjs';
import {evidenceFor,validExplanation} from '../chat-guide.mjs';
import {dailyBudget,kstDay} from './usage.mjs';

export const minimumNode='24.0.0';
if(Number(process.versions.node.split('.')[0])<24)throw Error('Node '+minimumNode+' or later required');

const minute=60_000;
export function loadLocalCatalog(root){
  return readCatalog(root instanceof URL?fileURLToPath(root):root).prepare;
}

// The publisher swaps a complete local data directory. Re-read on first use after 07:00 KST.
// An invalid replacement must not silently pass yesterday's data off as today's.
export function morningCatalog(load=loadLocalCatalog){
  let current,loadedDay,retryAt=0;
  return now=>{
    const day=kstDay(now,7);
    if(day!==loadedDay){
      if(now<retryAt)throw Error('Catalog unavailable');
      retryAt=now+minute;
      const next=load();
      if(typeof next!=='function')throw Error('Invalid catalog');
      current=next;loadedDay=day;retryAt=0;
    }
    return current;
  };
}

// Local examples, never deployed automatically. Provide reviewed limits and an exact frontend origin in production.
export const localOptions={
  origin:'http://127.0.0.1:8000',port:8787,model:'',
  limits:{perMinute:10,dailyRequests:200,dailyTokens:200000,maxInputTokens:1024,maxOutputTokens:64,concurrent:4,timeoutMs:6000}
};

// Only this opt-in branch reads the server credential. No production defaults.
export function serverOptions(env,post){
  const usageFile=env.MOATOWN_CHAT_USAGE_FILE;
  if(!usageFile)throw Error('Configure MOATOWN_CHAT_USAGE_FILE');
  const data=env.MOATOWN_CHAT_DATA_DIR?{dataDir:env.MOATOWN_CHAT_DATA_DIR}:{};
  if(!env.MOATOWN_CHAT_MODE || env.MOATOWN_CHAT_MODE==='mock')return {...localOptions,usageFile,...data};
  if(env.MOATOWN_CHAT_MODE!=='responses')throw Error('Invalid chat mode');
  const number=key=>{
    const value=env['MOATOWN_CHAT_'+key];
    if(!/^[1-9]\d{0,8}$/.test(value))throw Error('Configure MOATOWN_CHAT_'+key);
    return Number(value);
  };
  const port=number('PORT');
  if(port>65535 || !env.MOATOWN_CHAT_ORIGIN || !env.OPENAI_MODEL?.trim())throw Error('Missing server settings');
  return {port,usageFile,...data,origin:env.MOATOWN_CHAT_ORIGIN,model:env.OPENAI_MODEL,trustLocalProxy:env.MOATOWN_CHAT_TRUST_LOCAL_PROXY==='1',
    limits:{perMinute:number('PER_MINUTE'),dailyRequests:number('DAILY_REQUESTS'),dailyTokens:number('DAILY_TOKENS'),
      maxInputTokens:number('MAX_INPUT_TOKENS'),maxOutputTokens:number('MAX_OUTPUT_TOKENS'),
      concurrent:number('CONCURRENT'),timeoutMs:number('TIMEOUT_MS')},
    adapter:responsesAdapter({apiKey:env.OPENAI_API_KEY,endpoint:env.OPENAI_RESPONSES_URL,post})};
}

// The quota and the estimate must use the same canonical address. Never trust a forwarded chain.
export function clientAddress(req,trustLocalProxy){
  let ip=req.socket.remoteAddress;
  if(trustLocalProxy){
    // Only when the loopback reverse proxy overwrites the header and is the sole caller.
    const headers=req.headersDistinct['x-real-ip'];
    if(ip!=='127.0.0.1' || headers?.length!==1)return null;
    ip=headers[0];
  }
  if(!ip || ip.includes('%'))return null;
  const family=isIP(ip);
  if(family===4)return ip;
  if(family!==6)return null;
  const canonical=new SocketAddress({address:ip,family:'ipv6'}).address;
  return canonical.replace(/^::ffff:(?=\d+\.)/,'');
}

// Transient per-IP windows never enter the daily ledger.
function minuteBudget(perMinute){
  const recent=new Map();
  let day,salt;
  function rollover(now){
    const today=kstDay(now);
    if(day===today)return;
    recent.clear();
    salt=randomBytes(16);
    day=today;
  }
  const admit=(ip,now)=>{
    rollover(now);
    for(const [id,times] of recent)if(times.at(-1)<=now-minute)recent.delete(id);
    const id=createHash('sha256').update(salt).update(ip).digest('hex');
    const times=(recent.get(id)??[]).filter(t=>t>now-minute);
    if(times.length>=perMinute)return false;
    times.push(now);recent.set(id,times);
    return true;
  };
  admit.rollover=rollover;
  return admit;
}

// Remove yesterday's identifiers even on an idle server. Startup and each reservation
// also advance the date, so a restart, clock change or delayed timer cannot skip cleanup.
function scheduleMidnight(server,clock,admit,reserve){
  let timer;
  function schedule(retry=false){
    const now=clock();
    const next=Date.parse(kstDay(now)+'T00:00:00+09:00')+86400000;
    timer=setTimeout(()=>{
      admit.rollover(clock());
      try{reserve.rollover();}
      catch{
        console.error('Daily usage cleanup failed. Retrying in one minute.');
        schedule(true);
        return;
      }
      schedule();
    },retry?minute:next-now);
    timer.unref();
  }
  server.on('listening',()=>schedule());
  server.on('close',()=>clearTimeout(timer));
}

async function readQuestion(req){
  const chunks=[];
  let length=0;
  for await(const chunk of req){
    length+=chunk.length;
    if(length>2048)throw Error('Too large');
    chunks.push(chunk);
  }
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
}

// An optional server-only adapter may rank already matched topic IDs. It receives no record,
// browser history or IP. It must enforce both token ceilings incl. prompt overhead and honor signal.
async function rank(adapter,model,question,answer,limits,signal){
  const topics=answer.entries.map(e=>e.topic);
  const stopped=new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('Timeout')),{once:true}));
  const guidance=answer.guide?{evidence:evidenceFor(answer),opinion:answer.guide.opinion,scope:answer.zoneId?'zone':answer.townId?'town':'general'}:{};
  const result=await Promise.race([stopped,adapter({model,question,topics:[...topics],...guidance,
    maxInputTokens:limits.maxInputTokens,maxOutputTokens:limits.maxOutputTokens,signal})]);
  if(answer.guide){
    if(!validExplanation(result,answer))throw Error('Invalid explanation');
    return {...answer,explanation:result};
  }
  const {order,followUp}=result;
  if(!Array.isArray(order) || order.length!==topics.length || new Set(order).size!==topics.length ||
     !order.every(t=>topics.includes(t)))throw Error('Invalid topic order');
  if(followUp!=='none' && (!['stage','news','units','contractor'].includes(followUp) || topics.includes(followUp)))
    throw Error('Invalid follow-up');
  return {...answer,entries:order.map(t=>answer.entries[topics.indexOf(t)]),followUp};
}

export function createChatServer({origin,limits,usageFile,model='',adapter=null,load,dataDir,clock=Date.now,trustLocalProxy=false}){
  const u=new URL(origin);
  if(u.origin!==origin || !(u.protocol==='https:' || (u.protocol==='http:' && ['localhost','127.0.0.1'].includes(u.hostname))))throw Error('Invalid origin');
  for(const key of Object.keys(localOptions.limits)){
    if(!Number.isSafeInteger(limits?.[key]) || limits[key]<1)throw Error('Missing limit '+key);
  }
  if(Boolean(adapter)!==Boolean(model) || (adapter && typeof adapter!=='function'))throw Error('Configure both adapter and model');
  const catalog=load?morningCatalog(load):liveCatalog(dataDir);
  const admit=minuteBudget(limits.perMinute),reserve=dailyBudget(usageFile,limits,clock);
  let active=0;
  const server=createServer({maxHeaderSize:8192,requestTimeout:10000,headersTimeout:8000},async(req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('Vary','Origin');
    res.setHeader('X-Content-Type-Options','nosniff');
    function send(status,result){
      res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});
      res.end(result?JSON.stringify(result):undefined);
    }
    const fail=(status,error)=>send(status,{error});
    if(req.url!=='/api/chat')return fail(404,'input');
    if(req.headers.origin!==origin)return fail(403,'input');
    res.setHeader('Access-Control-Allow-Origin',origin);
    if(req.method==='OPTIONS'){
      res.setHeader('Access-Control-Allow-Methods','POST');
      res.setHeader('Access-Control-Allow-Headers','Content-Type');
      return send(204);
    }
    if(req.method!=='POST')return fail(405,'input');
    if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(req.headers['content-type']??'') || req.headers['content-encoding'])return fail(415,'input');
    if(Number(req.headers['content-length'])>2048)return fail(413,'input');
    const now=clock();
    const ip=clientAddress(req,trustLocalProxy);
    if(!ip)return fail(403,'input');
    if(active>=limits.concurrent || !admit(ip,now))return fail(429,'limit');
    active++;
    try{
      let input,answer;
      try{input=await readQuestion(req);}catch{answer={error:'input'};}
      if(!answer){
        try{answer=catalog(clock())(input);}catch{answer={error:'unavailable'};}
      }
      const needsTokens=!answer.error && (answer.entries.some(e=>e.fact) ||
        Boolean(answer.guide && (!answer.entries.length || answer.guide.opinion)));
      // Count and debit together at dispatch, after the body has arrived. Never refund on failure.
      if(!reserve(clock(),needsTokens,answer.error?null:ip))return fail(429,'limit');
      if(answer.error==='unavailable')return fail(503,'unavailable');
      if(answer.error)return fail(400,answer.error);
      if(!needsTokens || !adapter)return send(200,answer);
      const cancel=new AbortController();
      res.once('close',()=>cancel.abort());
      const timer=setTimeout(()=>cancel.abort(),limits.timeoutMs);
      try{
        const reply=await rank(adapter,model,input.question,answer,limits,cancel.signal);
        send(200,reply);
      }finally{clearTimeout(timer);}
    }catch{if(!res.destroyed)fail(503,'unavailable');}
    finally{active--;}
  });
  scheduleMidnight(server,clock,admit,reserve);
  server.setTimeout(10000);
  return server;
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const options=serverOptions(process.env);
    createChatServer(options).listen(options.port,'127.0.0.1',()=>{
      console.log((options.adapter?'Responses':'Local mock')+' · http://127.0.0.1:'+options.port+'/api/chat');
    });
  }catch{
    console.error('Chat startup blocked. Verify server settings and the initialized usage store.');
    process.exitCode=1;
  }
}
