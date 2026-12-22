import {createHash} from 'node:crypto';
import {lstatSync,readFileSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createCatalog} from '../chat-core.mjs';
import {dayNumber} from '../detail-format.mjs';
import {sourceUrl} from '../scripts/context-brief.mjs';

export const bundledRoot=fileURLToPath(new URL('../moatown-data/',import.meta.url));
export const manifestFile='latest.json',newsFile='news/official.json';
export const fileLimit=12*1024*1024,totalLimit=96*1024*1024;
export const digest=text=>createHash('sha256').update(text.replaceAll('\r\n','\n')).digest('hex');
const validDay=s=>typeof s==='string' && !s.includes('.') && dayNumber(s)!==null;
const object=x=>x && typeof x==='object' && !Array.isArray(x);
const text=x=>typeof x==='string' && x.trim().length>0;

export class DataError extends Error{}
export function ensure(ok,code){
  if(!ok)throw new DataError(code);
}

// Shared by the Pages allowlist and the stricter JSON-only synchronizer.
const publicData=[
  /^latest\.json$/, /^news\/(official|media)\.json$/, /^updates\/checks\.json$/,
  /^regulations\/establishment-notices\.mjs$/, /^basemap\/seoul-context\.geojson$/,
  /^addresses\/(index|mapo|\d{5})\.json$/,
  /^buildings\/(index|height-review|registry-heights|(beon|myeonmok|sinwol)-(details|height-evidence))\.json$/,
  /^buildings\/mt-[a-z0-9-]+\.geojson$/, /^buildings\/(details|heights)\/mt-[a-z0-9-]+\.json$/,
  /^plans\/(association-layouts|scenes)\/mt-[a-z0-9-]+\.json$/, /^plans\/public-spaces\/mt-[a-z0-9-]+\.geojson$/,
  /^plans\/(citywide-town-programs|citywide-zone-programs|current-site-sources|expanded-index|residential-layout-review|supplemental-town-programs|unplaced-programs)\.json$/,
  /^plans\/(beon|myeonmok|sinwol)\/((design-evidence|visuals)\.json|(public-space|residential-layout|a3-layout)\.geojson)$/,
  /^snapshots\/\d{4}-\d\d-\d\d\/([a-z0-9-]+\/)?(boundaries\.geojson|(excluded|pilot-plans|review|towns|zones)\.json)$/
];
export const publicDataPath=path=>publicData.some(pattern=>pattern.test(path));

const snapshotNames={
  towns:'towns.json',zones:'zones.json',boundaries:'boundaries.geojson',
  excluded:'excluded.json',pilot_plans:'pilot-plans.json',review:'review.json'
};
const unpinned=new Set(['excluded','parcel_index','review']);

export function manifestEntries(m){
  ensure(m?.schema_version===1 && m.timezone==='Asia/Seoul' && validDay(m.snapshot_date) &&
    ['partial','complete'].includes(m.coverage?.status) &&
    ['town_records','zone_records','boundary_features'].every(k=>Number.isSafeInteger(m.coverage[k]) && m.coverage[k]>0) &&
    object(m.files) && object(m.pilot_3d?.hashes),'invalid_manifest');
  const hashes=m.pilot_3d.hashes;
  const entries=Object.entries(m.files);
  ensure(entries.length<=1024 && Object.keys(snapshotNames).every(k=>Object.hasOwn(m.files,k)) &&
    m.files.parcel_index==='addresses/index.json' && Object.keys(hashes).every(k=>Object.hasOwn(m.files,k)),'incomplete_manifest');
  const seen=new Set();
  return entries.map(([key,path])=>{
    ensure(/^[\w-]{1,120}$/.test(key) && typeof path==='string' && path.length<200 && publicDataPath(path) &&
      /^(snapshots|addresses|basemap|buildings|plans)\//.test(path) && !seen.has(path) &&
      !/\/(con|prn|aux|nul|com\d|lpt\d)\//i.test(path),'invalid_path');
    seen.add(path);
    if(path.startsWith('snapshots/') || Object.hasOwn(snapshotNames,key)){
      const [,date,...parts]=path.split('/');
      ensure(validDay(date) && date<=m.snapshot_date && Object.hasOwn(snapshotNames,key) &&
        parts.at(-1)===snapshotNames[key] && (!['towns','zones'].includes(key) || parts.length===1),'invalid_snapshot_path');
    }
    const hash=hashes[key];
    ensure((hash===undefined && unpinned.has(key)) || (typeof hash==='string' && /^[0-9a-f]{64}$/.test(hash)),'invalid_digest');
    return {key,path,hash};
  });
}

export function readText(root,path){
  const file=join(root,path);
  const stat=lstatSync(file);
  ensure(stat.isFile() && stat.size>0 && stat.size<=fileLimit && realpathSync(file)===file,'invalid_file');
  return new TextDecoder('utf-8',{fatal:true}).decode(readFileSync(file));
}

export function parseJson(raw){
  try{return JSON.parse(raw);}catch{throw new DataError('invalid_json');}
}

function validateNews(feed,towns,zones){
  ensure(feed?.schema_version===1 && feed.source_type==='official' && validDay(feed.collected_on) &&
    Array.isArray(feed.items) && feed.items.length>0,'invalid_news');
  const ids=new Set(),urls=new Set();
  for(const item of feed.items){
    ensure(text(item?.id) && text(item.title) && text(item.source) && !ids.has(item.id) && !urls.has(item.url) &&
      sourceUrl(item.url) && (!item.source_type || item.source_type==='official') && (!item.type || item.type==='official') &&
      validDay(item.published_on) && item.published_on<=feed.collected_on &&
      (item.verified_on==null || (validDay(item.verified_on) && item.verified_on>=item.published_on && item.verified_on<=feed.collected_on)) &&
      ['project','proposal','common'].includes(item.classification) && Array.isArray(item.related_sites) &&
      (item.classification==='project')===(item.related_sites.length>0),'invalid_news_item');
    ids.add(item.id);urls.add(item.url);
    for(const site of item.related_sites){
      ensure(towns.has(site?.town_id) && (site.zone_id==null || zones.get(site.zone_id)===site.town_id),'unknown_news_site');
    }
  }
}

// Read a single immutable directory. Validate every direct input, keeping only the Q&A data in memory.
export function readCatalog(root=bundledRoot){
  root=realpathSync(root);
  const checks=[];
  let size=0;
  function read(path,expected){
    const raw=readText(root,path);
    size+=Buffer.byteLength(raw);
    ensure(size<=totalLimit,'catalog_too_large');
    const hash=digest(raw);
    ensure(!expected || hash===expected,'digest_mismatch');
    checks.push([path,hash]);
    return parseJson(raw);
  }
  const manifest=read(manifestFile),official=read(newsFile);
  const inputs=Object.create(null);
  for(const {key,path,hash} of manifestEntries(manifest)){
    const value=read(path,hash);
    if(path.endsWith('.geojson'))ensure(value?.type==='FeatureCollection' && Array.isArray(value.features),'invalid_geojson');
    if(Object.hasOwn(snapshotNames,key) || key==='parcel_index')inputs[key]=value;
    else ensure(object(value) && Object.keys(value).length,'invalid_companion');
  }
  const {towns,zones,boundaries,excluded,pilot_plans,review,parcel_index}=inputs;
  ensure(Array.isArray(towns) && Array.isArray(zones) && towns.every(t=>text(t?.district) && text(t.name)) &&
    zones.every(z=>text(z?.name)),'invalid_records');
  const parents=new Set(towns.map(t=>t.id)),children=new Map(zones.map(z=>[z.id,z.town_id]));
  ensure(boundaries.features.length===manifest.coverage.boundary_features &&
    boundaries.features.every(f=>{
      const p=f?.properties;
      return f?.type==='Feature' && ['Polygon','MultiPolygon'].includes(f.geometry?.type) &&
        Array.isArray(f.geometry.coordinates) && f.geometry.coordinates.length>0 &&
        (p?.entity_type==='town'?parents.has(p.entity_id):p?.entity_type==='zone' && children.has(p.entity_id));
    }),'invalid_boundaries');
  ensure(Array.isArray(excluded) && excluded.every(e=>text(e?.address_raw)) &&
    object(pilot_plans?.towns) && Object.keys(pilot_plans.towns).every(id=>parents.has(id)) &&
    validDay(review?.checked_on) && Array.isArray(review.sources) &&
    parcel_index?.districts && Number.isSafeInteger(parcel_index.count) && parcel_index.count>0,'invalid_companion');
  validateNews(official,parents,children);
  let prepare;
  try{prepare=createCatalog({manifest,towns,zones,official});}catch{throw new DataError('invalid_catalog');}
  return {prepare,manifest,signature:digest(JSON.stringify(checks)),files:checks.length,
    snapshot_date:manifest.snapshot_date,official_collected_on:official.collected_on,coverage:manifest.coverage.status};
}
