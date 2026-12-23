import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {readFileSync} from 'node:fs';
import {posix} from 'node:path';
import {releaseFiles,publicDataPath} from '../scripts/package-release.mjs';

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');

test('Pages packages the public allowlist and complete browser module graph in a separate directory',()=>{
  const workflow=read('.github/workflows/pages.yml');
  const steps=workflow.split(/\r?\n/).map(line=>line.trim());
  const command='- run: node scripts/package-release.mjs pages "$RUNNER_TEMP/moatown-pages"';
  assert.deepEqual(steps.filter(line=>line.startsWith('- run: node scripts/package-')),[command]);
  const build=steps.indexOf('- run: node scripts/build-sitemap.mjs');
  const tests=steps.indexOf('- run: node --test');
  const upload=steps.filter(line=>line.includes('actions/upload-pages-artifact@'));
  assert.deepEqual(upload,['- uses: actions/upload-pages-artifact@v4']);
  assert.ok(build>=0 && build<tests && tests<steps.indexOf(command) && steps.indexOf(command)<steps.indexOf(upload[0]));
  assert.match(workflow,/actions\/upload-pages-artifact@v4\s+with:\s+path: \$\{\{ runner.temp \}\}\/moatown-pages\s*\n/);
  assert.doesNotMatch(workflow,/^\s*path:\s*\.\/?\s*$/m);
  const files=releaseFiles('pages');
  const cli=fileURLToPath(new URL('../scripts/package-release.mjs',import.meta.url));
  const list=execFileSync(process.execPath,[cli,'pages','--list'],{encoding:'utf8'});
  assert.deepEqual(list.trimEnd().split(/\r?\n/),files);
  assert.equal(new Set(files).size,files.length);
  assert.deepEqual(files.filter(p=>p.startsWith('scripts/')),['scripts/context-brief.mjs']);
  assert.deepEqual(files.filter(p=>/^(?:server|tests|data|\.git(?:hub)?)\/|\.env|\.sqlite|\.db\b|\.pem|\.key|\.service$|\.timer$/i.test(p)),[]);
  assert.ok(!releaseFiles('server-code').includes('chat-smalltalk.mjs'));
  assert.ok(!releaseFiles('server-code').includes('chat-notices.mjs'));
  assert.ok(!releaseFiles('server-code').includes('assets/chat-mascot.webp'));
  for(const file of ['app.mjs','chat-widget.mjs','chat-smalltalk.mjs','chat-notices.mjs','chat-core.mjs','index.html','qa.html','news.html','CNAME','robots.txt',
    'sitemap.xml','.nojekyll','styles.css','assets/moatownmap-logo.png','assets/chat-mascot.webp','briefs/index.json','briefs/qa.json','briefs/news.json',
    'moatown-data/latest.json',
    'moatown-data/news/official.json','moatown-data/news/media.json','moatown-data/updates/checks.json'])
    assert.ok(files.includes(file),file);
  assert.equal(read('CNAME').trim(),'moatownmap.com');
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
  const details=files.filter(p=>p.startsWith('towns/'));
  assert.equal(details.length,count);
  assert.equal(files.filter(p=>p.startsWith('briefs/towns/')).length,count);
});
