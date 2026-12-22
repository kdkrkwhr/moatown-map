import {closeSync,fsyncSync,lstatSync,mkdirSync,openSync,readdirSync,realpathSync,renameSync,rmSync,unlinkSync,writeFileSync} from 'node:fs';
import {basename,dirname,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {bundledRoot,DataError,digest,ensure,fileLimit,manifestEntries,manifestFile,newsFile,parseJson,readCatalog,readText,totalLimit} from './catalog.mjs';
import {kstDay} from './usage.mjs';

const source='https://moatownmap.com/moatown-data/';
const appRoot=realpathSync(fileURLToPath(new URL('../',import.meta.url)));
const stateName='state.json';
const releaseName=/^release-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const iso=now=>new Date(now).toISOString();
const timestamp=s=>typeof s==='string' && Number.isFinite(Date.parse(s)) && iso(s)===s;
const codeOf=e=>e instanceof DataError?e.message:'local_io';
const cutoff=now=>Date.parse(kstDay(now,7)+'T07:00:00+09:00');
// Treat weak, malformed or unusually long validators as a cache miss.
const strongTag=value=>typeof value==='string' && /^"[a-z0-9._:+/=-]{1,128}"$/i.test(value);

function directory(path){
  ensure(typeof path==='string' && isAbsolute(path),'data_directory_required');
  const root=realpathSync(path);
  const outside=rel=>isAbsolute(rel) || rel==='..' || rel.startsWith('..'+sep);
  ensure(lstatSync(root).isDirectory() && outside(relative(appRoot,root)) && outside(relative(root,appRoot)),
    'invalid_data_directory');
  return root;
}

function loadState(root){
  let raw;
  try{raw=readText(root,stateName);}
  catch(e){if(e.code==='ENOENT')return {version:1,result:'not_synced'};throw e;}
  const state=parseJson(raw);
  ensure(state?.version===1 && ['ok','running','failed'].includes(state.result) &&
    timestamp(state.last_attempt_at) && (state.active?timestamp(state.last_success_at):
      state.active==null && state.result!=='ok' && state.previous==null && state.last_success_at==null) &&
    (!state.error || /^[a-z0-9_]{1,60}$/.test(state.error)),'invalid_state');
  for(const ref of [state.active,state.previous]){
    if(ref)ensure(releaseName.test(ref.id) && /^[0-9a-f]{64}$/.test(ref.signature),'invalid_state');
  }
  return state;
}

function dataPath(root,ref){
  if(!ref)return bundledRoot;
  const path=join(root,ref.id,'moatown-data');
  ensure(realpathSync(path)===path,'invalid_release');
  return path;
}

function loadRelease(root,ref){
  const data=readCatalog(dataPath(root,ref));
  ensure(!ref || data.signature===ref.signature,'damaged_release');
  return data;
}

// Only an absent bundle permits a code-only start. Missing files inside an existing
// bundle or active release must never silently disable the rollback checks.
function baseline(root,state){
  if(!state.active && !lstatSync(resolve(bundledRoot),{throwIfNoEntry:false}))return null;
  return loadRelease(root,state.active);
}

function describe(data,state,mode,now){
  const last=state.last_success_at??null;
  const age=date=>date?(Date.parse(kstDay(now))-Date.parse(date))/86400000:null;
  return {status:state.result,mode,coverage:data?.coverage??null,snapshot_date:data?.snapshot_date??null,
    official_collected_on:data?.official_collected_on??null,snapshot_age_days:age(data?.snapshot_date),
    official_age_days:age(data?.official_collected_on),last_attempt_at:state.last_attempt_at??null,last_success_at:last,
    overdue:!last || Date.parse(last)<cutoff(now)};
}

// Read the small pointer per request, pin one generation for the entire answer. This also
// catches a 07:00 job finishing after the first request, and news-only changes on the same day.
export function liveCatalog(dataDir){
  let cached;
  return now=>{
    let state,root;
    try{
      root=dataDir?directory(dataDir):null;
      state=root?loadState(root):{result:'not_configured'};
      ensure(!cached?.id || state.active,'missing_pointer');
      const id=state.active?.id??null;
      const period=id?null:kstDay(now,7);
      if(!cached || cached.id!==id || cached.signature!==state.active?.signature || cached.period!==period){
        cached={id,period,signature:state.active?.signature,data:loadRelease(root,state.active)};
      }
    }catch{
      state={...state,result:'read_failed'};
      if(!cached){
        try{cached={data:loadRelease(root,state.previous)};}
        catch{cached={data:readCatalog()};}
      }
    }
    const status=describe(cached.data,state,state.result==='read_failed'?'fallback':cached.id?'synced':'packaged',now);
    const {prepare}=cached.data;
    return input=>({...prepare(input),data_status:status});
  };
}

export function inspectSync(dataDir,now=Date.now()){
  const root=directory(dataDir),state=loadState(root);
  const data=baseline(root,state);
  return {...describe(data,state,state.active?'synced':data?'packaged':'empty',now),error:state.error??null,
    release:state.active?.id??null,files:data?.files??0};
}

function flushDirectory(path){
  if(process.platform==='win32')return;
  const fd=openSync(path,'r');
  try{fsyncSync(fd);}finally{closeSync(fd);}
}

function saveState(root,state,afterRename){
  const temp=join(root,'.state-'+randomUUID());
  try{
    writeFileSync(temp,JSON.stringify(state)+'\n',{flag:'wx',mode:0o600,flush:true});
    renameSync(temp,join(root,stateName));
  }catch(e){
    if(e.code!=='EEXIST')rmSync(temp,{force:true});
    throw e;
  }
  afterRename?.();
  flushDirectory(root);
}

function downloader(get){
  let total=0;
  const overall=AbortSignal.timeout(8*60_000);
  return async (path,previousTag)=>{
    // The only callers supply fixed control paths or fully validated manifest entries.
    const url=source+path;
    const signal=AbortSignal.any([overall,AbortSignal.timeout(15000)]);
    try{
      const headers={Accept:'application/json, application/geo+json, application/octet-stream'};
      if(strongTag(previousTag))headers['If-None-Match']=previousTag;
      const response=await get(url,{method:'GET',credentials:'omit',redirect:'error',cache:'no-store',headers,signal});
      const direct=!response.redirected && (!response.url || response.url===url);
      const tag=response.headers.get('etag');
      if(direct && response.status===304 && !response.body && headers['If-None-Match'] && (tag===null || tag===previousTag)){
        signal.throwIfAborted();
        return {raw:null,etag:previousTag};
      }
      if(response.status!==200 || !direct ||
        !response.body || /html/i.test(response.headers.get('content-type')??'')){
        await response.body?.cancel();
        throw new DataError('http_response');
      }
      const limit=path===manifestFile?1024*1024:fileLimit;
      if(Number(response.headers.get('content-length'))>limit){
        await response.body.cancel();
        throw new DataError('file_too_large');
      }
      let bytes=0;
      const chunks=[];
      for await(const chunk of response.body){
        bytes+=chunk.byteLength;total+=chunk.byteLength;
        ensure(bytes<=limit && total<=totalLimit,'file_too_large');
        chunks.push(chunk);
      }
      signal.throwIfAborted();
      return {raw:new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)),etag:strongTag(tag)?tag:null};
    }catch(e){
      if(e instanceof DataError)throw e;
      throw new DataError(signal.aborted?'timeout':'download_failed');
    }
  };
}

function checkDates(candidate,base,today){
  for(const key of ['snapshot_date','official_collected_on']){
    ensure(candidate[key]<=today,'future_source_date');
    if(base)ensure(candidate[key]>=base[key],'older_source_date');
  }
  for(const [key,path] of Object.entries(base?.manifest.files??{})){
    if(path.startsWith('snapshots/'))ensure(candidate.manifest.files[key]?.split('/')[1]>=path.split('/')[1],'older_snapshot_file');
  }
}

// Only these files can change independently of the manifest's hashes. A late
// correction may keep the same publication date, so never compare dates alone.
async function readPublication(download,prior){
  const controls=new Map(),etags={};
  let unchanged=Boolean(prior);
  async function control(path){
    const local=prior?.paths.has(path)?readText(prior.root,path):null;
    const result=await download(path,local!==null?prior.etags?.[path]:null);
    const raw=result.raw??local;
    if(result.etag)etags[path]=result.etag;
    if(raw!==local)unchanged=false;
    controls.set(path,raw);
    return parseJson(raw);
  }
  const entries=manifestEntries(await control(manifestFile));
  const official=await control(newsFile);
  ensure(official?.schema_version===1 && official.source_type==='official' && Array.isArray(official.items),'invalid_news');
  for(const {path,hash} of entries)if(!hash)await control(path);
  return {controls,entries,unchanged,etags};
}

async function stageData(stage,previousRoot,base,download,{controls,entries,etags},clock){
  const directories=new Set([stage]);
  function save(path,raw){
    const file=join(stage,path);
    mkdirSync(dirname(file),{recursive:true,mode:0o700});
    for(let dir=dirname(file);dir!==stage;dir=dirname(dir))directories.add(dir);
    writeFileSync(file,raw,{flag:'wx',mode:0o600,flush:true});
  }
  for(const [path,raw] of controls)save(path,raw);
  for(const {path,hash} of entries){
    if(!hash)continue;
    let raw;
    if(previousRoot){
      try{
        const local=readText(previousRoot,path);
        if(digest(local)===hash)raw=local;
      }catch(e){if(e.code!=='ENOENT')throw e;}
    }
    raw??=(await download(path)).raw;
    ensure(digest(raw)===hash,'digest_mismatch');
    save(path,raw);
  }
  const data=readCatalog(stage);
  checkDates(data,base,kstDay(clock()));
  // The publisher has no cross-file release token for these inputs. Reject a moving publication.
  for(const [path,raw] of [...controls].reverse()){
    const current=await download(path);
    ensure(current.raw===raw,'publication_changed');
    if(current.etag)etags[path]=current.etag;
    else delete etags[path];
  }
  for(const dir of [...directories].sort((a,b)=>b.length-a.length))flushDirectory(dir);
  return data;
}

// get is mandatory for library calls. Only the explicit "sync" command supplies live fetch.
export async function syncData({dataDir,get,clock=Date.now,scheduled=false}){
  ensure(typeof get==='function','missing_transport');
  const root=directory(dataDir),lock=join(root,'sync.lock');
  try{closeSync(openSync(lock,'wx',0o600));}
  catch(e){throw new DataError(e.code==='EEXIST'?'already_running':'lock_failed');}
  let stage,attempt;
  try{
    const state=loadState(root),now=clock();
    if(!state.active)ensure(!readdirSync(root).some(name=>releaseName.test(name)),'missing_pointer');
    attempt={...state,result:'running',last_attempt_at:iso(now),error:null};
    saveState(root,attempt);
    const base=baseline(root,state);
    const previousRoot=state.active?dataPath(root,state.active):null;
    const last=Date.parse(state.last_success_at);
    // A missed or failed morning run must still get a full validation at the next slot.
    const recheck=scheduled && state.result==='ok' && last>=cutoff(now) && last<=now;
    const download=downloader(get);
    const publication=await readPublication(download,recheck?{
      root:previousRoot,etags:state.active.etags,
      paths:new Set([manifestFile,newsFile,...Object.values(base.manifest.files)])
    }:null);
    let candidate=base;
    const next={...attempt,result:'ok'};
    if(!publication.unchanged){
      const id='release-'+randomUUID();
      const path=join(root,id);
      mkdirSync(path,{mode:0o700});
      stage=path;
      const input=join(path,'moatown-data');
      mkdirSync(input,{mode:0o700});
      candidate=await stageData(input,previousRoot,base,download,publication,clock);
      if(candidate.signature!==state.active?.signature){
        flushDirectory(path);flushDirectory(root);
        next.previous=state.active??null;
        next.active={id,signature:candidate.signature};
      }
    }
    next.active={...next.active,etags:publication.etags};
    next.last_success_at=iso(clock());
    const changed=state.active?.id!==next.active.id;
    // A failed rename must leave the stage disposable. Once visible, readers may hold it.
    saveState(root,next,()=>{if(changed)stage=null;});
    return {...describe(candidate,next,'synced',clock()),files:candidate.files,changed,
      check:publication.unchanged?'recheck':'full'};
  }catch(e){
    if(attempt)saveState(root,{...attempt,result:'failed',error:codeOf(e)});
    throw new DataError(codeOf(e));
  }finally{
    try{
      // Only the private directory created by this attempt can be discarded.
      if(stage && dirname(stage)===root && releaseName.test(basename(stage)) && realpathSync(stage)===stage)
        rmSync(stage,{recursive:true});
    }finally{unlinkSync(lock);}
  }
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const dataDir=process.env.MOATOWN_CHAT_DATA_DIR;
    const action=process.argv[2];
    const scheduled=process.argv.length===4 && action==='sync' && process.argv[3]==='--scheduled';
    ensure(scheduled || (process.argv.length===3 && ['sync','status'].includes(action)),'use_sync_or_status');
    const result=action==='sync'?await syncData({dataDir,get:fetch,scheduled}):inspectSync(dataDir);
    console.log(JSON.stringify(result,null,2));
    if(result.status!=='ok' || result.overdue)process.exitCode=1;
  }catch(e){
    console.error('Catalog sync unavailable: '+codeOf(e));
    process.exitCode=1;
  }
}
