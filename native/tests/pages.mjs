// The pages of tools/oldchrome.js, with the same made-up service, in a current browser: every page a TV gets loads, draws and throws no
// error. This finds a broken page and tries the fixtures. It says nothing about Chromium 68 and 79.   node tests/pages.mjs [--shots]
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { open, program } from './browser.mjs';
if (!program) {
  console.error('Chrome was not found: set CHROME to its path');
  process.exit(2);
}
const root = path.join(import.meta.dirname, '..', '..'),
  shots = process.argv.includes('--shots') && path.join(root, 'native', 'target', 'pages');
if (shots) fs.mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (good, name) => (console.log((good ? 'ok   ' : 'FAIL ') + name), good || failed++);

// a page that ships and is not in the list would never meet an old engine
const shipped = fs
  .readdirSync(root)
  .map(d => (d === 'app' ? 'app/index.html' : d + '/app/index.html'))
  .filter(f => fs.existsSync(path.join(root, f)));
const list = fs.readFileSync(path.join(root, 'tools', 'oldchrome.js'), 'utf8');
for (const f of shipped) ok(list.includes(`'${f}'`), f + ' is in the check with the old engines');
ok(/'live', 'build\.mjs'/.test(list), 'the Live TV app is in it too');

const service = spawn(process.execPath, [path.join(root, 'tools', 'oldchrome.js'), '--serve'], { stdio: ['pipe', 'pipe', 'inherit'] });
const gone = new Promise(done => service.once('exit', done));
const first = await Promise.race([new Promise(done => service.stdout.once('data', d => done(String(d)))), gone.then(() => '')]);
if (!first.startsWith('[')) {
  console.log('FAIL the made-up service did not start. ' + first);
  process.exit(1);
}
const browser = await open('');
try {
  for (const [name, what, least] of JSON.parse(first)) {
    browser.errors.length = 0;
    await browser.go(`http://127.0.0.1:8765/${name}.html`);
    const count = `(document.documentElement.outerHTML.match(new RegExp(${JSON.stringify(what)}, 'g')) || []).length`,
      drawn = await browser.until(`location.pathname === '/${name}.html' && ${count} >= ${least}`),
      errors = [await browser.js(`document.documentElement.getAttribute('data-errors') || ''`), ...browser.errors].filter(Boolean);
    ok(drawn, `${name} draws its content (${await browser.js(count)} found, ${least} expected)`);
    ok(!errors.length, `${name} runs without script errors ${errors.join(' ')}`.trim());
    if (shots) await browser.shot(path.join(shots, name + '.png'));
  }
} finally {
  await browser.close();
  service.stdin.end();
  await gone;
}
console.log(failed ? failed + ' check(s) failed' : 'every page a TV gets works in a current browser');
process.exit(failed ? 1 : 0);
