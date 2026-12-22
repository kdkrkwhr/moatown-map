import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync,readdirSync} from 'node:fs';
import {join,posix} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {packageRelease,publicDataPath,releaseFiles} from '../scripts/package-release.mjs';

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const serverCode=['server/chat.mjs','server/responses.mjs','server/usage.mjs','server/catalog.mjs','server/sync-data.mjs',
  'server/systemd/moatown-data-sync.service','server/systemd/moatown-data-sync.timer','chat-core.mjs',
  'scripts/context-brief.mjs','detail-format.mjs','project-url.mjs','chat-guide.mjs'].sort();

test('Pages runs the allowlist packager and uploads only its new output directory',()=>{
  const workflow=read('.github/workflows/pages.yml');
  assert.match(workflow,/node scripts\/package-release\.mjs pages "\$RUNNER_TEMP\/moatown-pages"/);
  assert.match(workflow,/actions\/upload-pages-artifact@v4\s+with:\s+path: \$\{\{ runner.temp \}\}\/moatown-pages\s*\n/);
  assert.doesNotMatch(workflow,/^\s*path:\s*\.\/?\s*$/m);
  const files=releaseFiles('pages');
  assert.deepEqual(files.filter(p=>p.startsWith('scripts/')),['scripts/context-brief.mjs']);
  assert.deepEqual(files.filter(p=>/^(?:server|tests|data|\.git)\/|\.env|\.sqlite|\.pem|\.key/i.test(p)),[]);
  for(const file of ['app.mjs','chat-widget.mjs','chat-core.mjs','index.html','qa.html','news.html','CNAME','briefs/index.json',
    'moatown-data/news/official.json','moatown-data/news/media.json','moatown-data/updates/checks.json'])
    assert.ok(files.includes(file),file);
  for(const input of ['.env','news/config.json','plans/secrets.json','../server/chat.mjs','snapshots/2026-12-19/usage.sqlite',
    'snapshots/2026-12-19/../../private/towns.json','updates/local.env.json','buildings/credentials.json'])
    assert.equal(publicDataPath(input),false);
  for(const path of files.filter(p=>p.endsWith('.mjs'))){
    const source=read(path);
    assert.doesNotMatch(source,/OPENAI_API_KEY|process\.env|node:sqlite|node:http/);
    for(const [,ref] of source.matchAll(/(?:from\s*|import\s*\()\s*['"](\.{1,2}\/[^?'"]+\.mjs)/g))
      assert.ok(files.includes(posix.join(posix.dirname(path),ref)),path+' imports '+ref);
  }
  const {coverage}=JSON.parse(read('moatown-data/latest.json'));
  const count=coverage.town_records+coverage.zone_records;
  assert.equal(files.filter(p=>p.startsWith('towns/')).length,count);
  assert.equal(files.filter(p=>p.startsWith('briefs/towns/')).length,count);
});

test('server-code ships only runtime modules and sync units and imports without any public data',async t=>{
  const temp=mkdtempSync(join(tmpdir(),'moatown-code-'));
  t.after(()=>rmSync(temp,{recursive:true,force:true}));
  const dir=join(temp,'code');
  assert.deepEqual(packageRelease('server-code',dir),serverCode);
  assert.deepEqual(readdirSync(dir,{recursive:true}).filter(f=>!['scripts','server',join('server','systemd')].includes(f))
    .map(f=>f.replaceAll('\\','/')).sort(),serverCode);
  const {createChatServer}=await import(pathToFileURL(join(dir,'server/chat.mjs')));
  assert.equal(typeof createChatServer,'function');
});

test('isolated server package contains only runtime code and selected official inputs, and loads offline',async t=>{
  const temp=mkdtempSync(join(tmpdir(),'moatown-pack-'));
  t.after(()=>rmSync(temp,{recursive:true,force:true}));
  const dir=join(temp,'service');
  const files=packageRelease('server',dir);
  const {files:manifest}=JSON.parse(read('moatown-data/latest.json'));
  assert.deepEqual(files,[...serverCode,'moatown-data/latest.json',
    'moatown-data/news/official.json',...Object.values(manifest).map(path=>'moatown-data/'+path)].sort());
  assert.deepEqual(readdirSync(dir,{recursive:true,withFileTypes:true}).filter(f=>f.isFile()).map(f=>f.name).sort(),
    files.map(p=>posix.basename(p)).sort());
  const {loadLocalCatalog}=await import(pathToFileURL(join(dir,'server/chat.mjs')));
  assert.equal(typeof loadLocalCatalog(),'function');
  const {liveCatalog}=await import(pathToFileURL(join(dir,'server/sync-data.mjs')));
  assert.equal(typeof liveCatalog()(Date.now()),'function');
  const timer=readFileSync(join(dir,'server/systemd/moatown-data-sync.timer'),'utf8');
  const service=readFileSync(join(dir,'server/systemd/moatown-data-sync.service'),'utf8');
  assert.deepEqual(timer.split(/\r?\n/).filter(line=>line.startsWith('On')),
    ['07:00','07:30','08:30','10:00','12:00'].map(time=>'OnCalendar=*-*-* '+time+':00 Asia/Seoul'));
  assert.match(timer,/^Persistent=true$/m);
  assert.match(timer,/^Unit=moatown-data-sync\.service$/m);
  assert.match(service,/^ExecStart=\/usr\/bin\/node server\/sync-data.mjs sync --scheduled$/m);
  assert.doesNotMatch(service,/^Restart=/m);
  const cli=(action,file)=>spawnSync(process.execPath,['server/usage.mjs',action],
    {cwd:dir,windowsHide:true,encoding:'utf8',env:{MOATOWN_CHAT_USAGE_FILE:file}});
  const file=join(temp,'private.sqlite');
  assert.notEqual(cli('check',file).status,0);
  assert.notEqual(cli('init',join(dir,'private.sqlite')).status,0);
  const first=cli('init',file);
  assert.equal(first.status,0);
  assert.equal(JSON.parse(first.stdout).tokens,0);
  assert.notEqual(cli('init',file).status,0);
  assert.equal(cli('check',file).stdout,first.stdout);
  assert.throws(()=>packageRelease('server',dir));
  assert.throws(()=>packageRelease('server','release-unsafe-inside-checkout'));
  assert.throws(()=>releaseFiles('other'));
});
