import {existsSync,mkdirSync,readFileSync,unlinkSync,writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {briefPath,projectUrl} from '../project-url.mjs';
import {projectHtml} from './project-html.mjs';
import {briefBuilder} from './context-brief.mjs';

const manifestUrl=new URL('../moatown-data/latest.json',import.meta.url);
const readJson=url=>JSON.parse(readFileSync(url,'utf8'));
const manifest=readJson(manifestUrl);
const {files,snapshot_date}=manifest;
const readHtml=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const template=readHtml('index.html');
const root='https://'+readFileSync(new URL('../CNAME',import.meta.url),'utf8').trim()+'/';
const urls=[];
const children=new Map();
const towns=readJson(new URL(files.towns,manifestUrl));
const zones=readJson(new URL(files.zones,manifestUrl));
// Output directories must also be unique on case-insensitive filesystems.
function registerId(ids,id){
  if(typeof id!=='string' || !/^[\w-]+$/.test(id) || ids.has(id.toLowerCase()))return false;
  ids.add(id.toLowerCase());
  return true;
}
const townIds=new Set();
for(const town of towns){
  if(!registerId(townIds,town.id) || !town.district)throw Error('대상지 ID·자치구 확인 필요 '+town.id);
  children.set(town.id,[]);
}
const zoneIds=new Set();
for(const zone of zones){
  const group=children.get(zone.town_id);
  if(!group || !registerId(zoneIds,zone.id))throw Error('세부구역 또는 상위 대상지 ID 확인 필요 '+zone.id);
  group.push(zone);
}
const log=new URL('updates/checks.json',manifestUrl);
const brief=briefBuilder({manifest,towns,zones,checks:existsSync(log)?readJson(log):null,
  official:readJson(new URL('news/official.json',manifestUrl)),media:readJson(new URL('news/media.json',manifestUrl))});
const output=path=>new URL('..'+path,import.meta.url);
const signature=(html,json)=>createHash('sha256').update(html).update(json).digest('hex');
function publish(url,html,town,zone){
  const path=briefPath(url);
  const head=html.split('</head>',1)[0];
  const links=head.match(/<link [^>]*type="application\/json"[^>]*>/g)??[];
  const canonical=head.match(/<link rel="canonical"[^>]*>/g)??[];
  if(!path || links.length!==1 || !links[0].includes('rel="alternate"') || !links[0].includes('href="'+path+'"') ||
    canonical.length!==1 || !canonical[0].includes('href="'+url.href+'"')){
    throw Error(url.pathname+' canonical·브리프 링크 확인 필요');
  }
  const json=JSON.stringify(brief(url,html,town,zone))+'\n';
  mkdirSync(new URL('.',output(path)),{recursive:true});
  writeFileSync(output(path),json);
  if(town){
    mkdirSync(output(url.pathname),{recursive:true});
    writeFileSync(output(url.pathname+'index.html'),html+'<!-- moatown-build '+signature(html,json)+' -->\n');
  }
  urls.push(url.href);
}
publish(new URL(root),template);
for(const file of ['news.html','qa.html'])publish(new URL(file,root),readHtml(file));
for(const town of towns){
  const group=children.get(town.id);
  for(const zone of [null,...group]){
    const url=projectUrl(town,zone,root);
    publish(url,projectHtml(template,town,zone,group,snapshot_date,root),town,zone);
  }
}

// Retire only unchanged page/brief pairs from our previous build. Never clear a directory.
const sitemap=output('/sitemap.xml');
const current=new Set(urls);
if(existsSync(sitemap)){
  for(const [,href] of readFileSync(sitemap,'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)){
    if(current.has(href) || !href.startsWith(root+'towns/'))continue;
    const url=new URL(href),path=briefPath(url);
    if(!path || href!==url.href)continue;
    const page=output(url.pathname+'index.html'),data=output(path);
    if(!existsSync(page) || !existsSync(data))continue;
    const html=readFileSync(page,'utf8'),marker=/<!-- moatown-build ([a-f0-9]{64}) -->\n$/.exec(html);
    if(!marker || marker[1]!==signature(html.slice(0,marker.index),readFileSync(data))){
      throw Error(url.pathname+' 이전 생성물이 변경되어 보존했습니다.');
    }
    unlinkSync(data);
    unlinkSync(page);
  }
}
const entries=urls.map(url=>'  <url><loc>'+url.replaceAll('&','&amp;')+'</loc></url>');
const xml=['<?xml version="1.0" encoding="UTF-8"?>','<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',...entries,'</urlset>',''];
writeFileSync(sitemap,xml.join('\n'));
writeFileSync(new URL('../robots.txt',import.meta.url),'User-agent: *\nAllow: /\n\nSitemap: '+root+'sitemap.xml\n');
