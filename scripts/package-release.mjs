// Usage: node scripts/package-release.mjs pages|server|server-code --list|<new directory outside the checkout>
import {execFileSync} from 'node:child_process';
import {constants,copyFileSync,lstatSync,mkdirSync,readFileSync,realpathSync,writeFileSync} from 'node:fs';
import {basename,dirname,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {publicDataPath,manifestEntries,readCatalog} from '../server/catalog.mjs';
export {publicDataPath};

const root=realpathSync(fileURLToPath(new URL('../',import.meta.url)));
const paths=list=>list.trim().split(/\s+/);
const shared=paths('chat-core.mjs chat-guide.mjs scripts/context-brief.mjs detail-format.mjs project-url.mjs');
const server=paths('server/chat.mjs server/responses.mjs server/usage.mjs server/catalog.mjs server/sync-data.mjs '+
  'server/systemd/moatown-data-sync.service server/systemd/moatown-data-sync.timer');
const pages=paths('index.html news.html qa.html styles.css favicon.ico robots.txt sitemap.xml CNAME .nojekyll '+
  'app.mjs address-reference.mjs buyer-check.mjs chat-widget.mjs chat-smalltalk.mjs chat-notices.mjs chat-places.mjs detail-view.mjs glossary-translator.mjs '+
  'map-engine.mjs map-updates.mjs marker-clusters.mjs news-page.mjs news.mjs pilot-scene.mjs pilot-simulation.mjs '+
  'pilot-viewer.mjs project-search.mjs ui-icons.mjs vendor/earcut-3.0.2/earcut.mjs vendor/earcut-3.0.2/LICENSE.txt '+
  'vendor/turf/boolean-point-in-polygon.mjs vendor/turf/LICENSE.txt '+
  'briefs/index.json briefs/news.json briefs/qa.json');
const assets=paths('Pretendard-LICENSE.txt PretendardVariable.woff2 empty-search.svg fonts/Jalnan-LICENSE.pdf '+
  'fonts/JalnanGothic.otf fonts/README.md moatownmap-logo.png chat-mascot.webp neighborhood.webp onboarding-banner.webp seoul-panorama.webp '+
  'stage-guide-diagram.svg beon/existing-site-2026-05.jpg beon/masterplan-2026-05.jpg '+
  'sinwol/existing-site-2026-05.jpg sinwol/masterplan-2026-05.jpg myeonmok/existing-site-2026-05.png myeonmok/masterplan-2026-05.png');
const docs=paths('data-sources.md product-spec.html project-status.html architecture.md basemap.md images/readme-preview.png '+
  '3d-city-results.md 3d-pilot-results.md 3d-pilot.md 3d-plan-coverage.md 3d-public-space-audit.md 3d-residential-layouts.md '+
  'citywide-links-2026-11-27.md contractor-audit-2026-11-26.md data-audit-2026-11-25.md data-enrichment-2026-11-24.md '+
  'five-town-boundaries-2026-11-27.md four-town-boundaries-2026-11-27.md four-town-projects-2026-11-30.md '+
  'notice-zones-owners-2026-11-27.md pilot-plan-sources.md stage-audit-2026-11-26.md sub-area-review-2026-11-24.md '+
  'twelve-zone-boundaries-2026-11-30.md zone-locations-2026-11-27.md');

function source(path){
  const file=join(root,path),stat=lstatSync(file);
  if(!stat.isFile() || stat.nlink!==1 || realpathSync(file)!==file)throw Error('Expected a regular release file');
  return file;
}
const json=path=>JSON.parse(readFileSync(source(path),'utf8'));

export function releaseFiles(target){
  if(target==='server-code')return [...server,...shared].sort();
  if(!['server','pages'].includes(target))throw Error('Choose pages, server or server-code');
  const latest='moatown-data/latest.json',manifest=json(latest);
  const records=['towns','zones'].map(key=>{
    const name=manifest.files[key];
    if(!new RegExp('^snapshots/\\d{4}-\\d\\d-\\d\\d/'+key+'\\.json$').test(name))throw Error('Invalid snapshot path');
    return 'moatown-data/'+name;
  });
  const inputs=[latest,'moatown-data/news/official.json',...records];
  if(target==='server'){
    const data=readCatalog(join(root,'moatown-data'));
    const files=manifestEntries(data.manifest).map(({path})=>'moatown-data/'+path);
    return [...server,...shared,latest,'moatown-data/news/official.json',...files].sort();
  }

  const data=execFileSync('git',['--no-optional-locks','ls-files','-z','--','moatown-data/'],{cwd:root,encoding:'utf8'})
    .split('\0').filter(path=>path.startsWith('moatown-data/') && publicDataPath(path.slice('moatown-data/'.length)));
  const required=[...inputs,'moatown-data/news/media.json','moatown-data/updates/checks.json',
    'moatown-data/regulations/establishment-notices.mjs',...Object.values(manifest.files).map(f=>'moatown-data/'+f)];
  if(!required.every(path=>data.includes(path)))throw Error('Missing or unapproved public input');
  const generated=[];
  const [towns,zones]=records.map(json);
  const ids=new Set(towns.map(t=>t.id));
  function add(id,child){
    if(!ids.has(id) || !/^[\w-]+$/.test(id) || (child!==undefined && !/^[\w-]+$/.test(child)))throw Error('Invalid public ID');
    const stem='towns/'+id+'/'+(child===undefined?'':child+'/')+'index';
    generated.push(stem+'.html','briefs/'+stem+'.json');
  }
  for(const town of towns)add(town.id);
  for(const zone of zones)add(zone.town_id,zone.id);
  const files=[...pages,...shared,...assets.map(p=>'assets/'+p),...docs.map(p=>'docs/'+p),...data,...generated];
  if(new Set(files.map(p=>p.toLowerCase())).size!==files.length)throw Error('Duplicate public paths');
  return files.sort();
}

export function packageRelease(target,destination){
  const files=releaseFiles(target);
  const absolute=resolve(destination);
  const output=join(realpathSync(dirname(absolute)),basename(absolute));
  const rel=relative(root,output);
  if(!isAbsolute(rel) && !rel.startsWith('..'+sep))throw Error('Choose a directory outside the checkout');
  mkdirSync(output); // Reject an existing target, including stale or manually added files.
  for(const name of files){
    const path=join(output,name);
    mkdirSync(dirname(path),{recursive:true});
    const input=source(name);
    if(name==='vendor/turf/boolean-point-in-polygon.mjs'){
      // The bundled module's source labels include the original builder's local user directory.
      const code=readFileSync(input,'utf8').replace(/^\/\/ [a-z]:\/Users\/[^\r\n]*?\/node_modules\//gmi,'// node_modules/');
      writeFileSync(path,code,{flag:'wx'});
    }else copyFileSync(input,path,constants.COPYFILE_EXCL);
  }
  return files;
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const [, ,target,destination]=process.argv;
  if(destination==='--list')console.log(releaseFiles(target).join('\n'));
  else if(destination)console.log(target,packageRelease(target,destination).length,'files');
  else throw Error('Use --list or provide a new output directory');
}
