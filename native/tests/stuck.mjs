// How the rehearsal of the removal (removal.mjs) itself fails: a command that never answers, a wrong result, a worker that ends and an
// interruption. Each has to end soon, with the case, the time, the exit code and the signal apart, count for nothing and leave nothing
// behind.   node tests/stuck.mjs
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const file = fileURLToPath(new URL('removal.mjs', import.meta.url));
const rehearse = (fault, signal) =>
  new Promise(done => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cr-'))),
      begun = performance.now();
    const child = spawn(process.execPath, [file], {
      env: { ...process.env, TMPDIR: dir, CALM_REMOVAL_FAULT: fault, CALM_REMOVAL_STUCK: '4' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let text = '',
      sent = false;
    const more = d => {
      text += d;
      // in the middle of the removals: the checks before them have passed
      if (signal && !sent && /or an unknown option/.test(text)) (sent = true), setTimeout(() => child.kill(signal), 2500);
    };
    child.stdout.on('data', more);
    child.stderr.on('data', more);
    const end = setTimeout(() => child.kill('SIGKILL'), 90000);
    child.on('close', (code, by) => {
      clearTimeout(end);
      const left = fs.readdirSync(dir),
        shells = spawnSync('pgrep', ['-f', dir], { encoding: 'utf8' }).stdout.trim();
      fs.rmSync(dir, { recursive: true, force: true });
      done({ code, by, text, left, shells, took: (performance.now() - begun) / 1000, dir });
    });
  });
const cases = [
  [
    'hang',
    null,
    1,
    /^FAIL packages \[\{"part":\d,"of":8\}\], [\d.]+ s: Error: STOPPED, no command for 4 s: exit null, signal SIGKILL, [\d.]+ s, 40 commands, the last one [a-z-]+$/m,
    'a command that never answers',
  ],
  ['wrong', null, 1, /^FAIL packages \[\{"part":\d,"of":8\}\], [\d.]+ s: AssertionError/m, 'a result that is wrong'],
  [
    'exit',
    null,
    1,
    /^FAIL (?:Error: )?\["packages",\{"part":\d,"of":8\}\]: the worker ended with 7 before its answer$/m,
    'a worker that ends',
  ],
  ['', 'SIGTERM', 143, /^INTERRUPTED by SIGTERM: nothing of this run counts$/m, 'an interruption'],
  ['', 'SIGINT', 130, /^INTERRUPTED by SIGINT: nothing of this run counts$/m, 'Ctrl+C'],
];
const all = await Promise.all(cases.slice(0, 3).map(c => rehearse(c[0], c[1])));
for (const c of cases.slice(3)) all.push(await rehearse(c[0], c[1]));
all.forEach((r, i) => {
  const [, , code, words, name] = cases[i];
  const said = name + ': ' + JSON.stringify({ code: r.code, by: r.by, left: r.left, shells: r.shells }) + '\n' + r.text;
  assert.ok(r.code === code && !r.by && words.test(r.text), said);
  assert.ok(!/the power goes at|the longest removal/.test(r.text), 'it did not pass. ' + said);
  assert.ok(!r.text.includes(r.dir) && !r.text.includes(os.homedir()), 'no private path. ' + said);
  assert.ok(!r.left.length && !r.shells, 'nothing is left. ' + said);
  console.log(`ok   ${name}: exit ${code} after ${r.took.toFixed(0)} s, with its reason; no shell and no folder is left`);
});
