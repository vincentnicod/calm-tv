// Runs the tests in tools/test (each *.test.js on its own, in a fresh process) and prints a summary.
//   node tools/test.js                 all tests with this Node
//   node tools/test.js live theme      only these
//   node tools/test.js --as-node8      without what Node 8.12 lacks, for a computer that cannot run it (node8.js)
//   node tools/test.js --quiet         print only failures and the summary
// tools/check.sh runs this with Node 8.12 (webOS 5 and 6) and with the current Node. Runs on Node 8.
'use strict';
const fs = require('fs'),
  path = require('path'),
  cp = require('child_process');
const dir = path.join(__dirname, 'test');
const args = process.argv.slice(2);
const quiet = args.indexOf('--quiet') >= 0;
const as8 = args.indexOf('--as-node8') >= 0 ? ['-r', path.join(__dirname, 'node8.js')] : []; // see node8.js
const only = args.filter(a => a.indexOf('--') !== 0);
// A file that takes longer than this hangs. The slowest one takes about half a minute alone (the summary of every file says how long)
const LIMIT = Number(process.env.CALMTV_TEST_LIMIT) || 180000;
const unknown = only.filter(n => !fs.existsSync(path.join(dir, n + '.test.js')));
if (unknown.length) {
  console.log('no such tests: ' + unknown.join(', '));
  process.exit(1);
}
const files = fs
  .readdirSync(dir)
  .filter(f => /\.test\.js$/.test(f))
  .filter(f => !only.length || only.indexOf(f.replace(/\.test\.js$/, '')) >= 0)
  .sort();
let failedFiles = [],
  checks = 0;
const t0 = Date.now();
for (const f of files) {
  const begun = Date.now();
  const r = cp.spawnSync(process.execPath, as8.concat(path.join(dir, f)), { encoding: 'utf8', timeout: LIMIT, killSignal: 'SIGKILL' });
  const took = Math.round((Date.now() - begun) / 1000);
  const out = (r.stdout || '') + (r.status !== 0 && r.stderr ? r.stderr : '');
  const lines = out.split('\n').filter(Boolean);
  const okN = lines.filter(l => /^ok {3}/.test(l)).length,
    failN = lines.filter(l => /^FAIL /.test(l)).length;
  checks += okN + failN;
  const good = r.status === 0 && failN === 0;
  if (!good) failedFiles.push(f);
  console.log((good ? 'ok   ' : 'FAIL ') + f + ' (' + okN + ' checks' + (failN ? ', ' + failN + ' failed' : '') + ', ' + took + ' s)');
  // how it ended, and after which check: a test that hangs, one that was ended from outside and one that is wrong are different things
  if (!good)
    console.log(
      '     ' +
        (r.error && /** @type {any} */ (r.error).code === 'ETIMEDOUT' ? 'STOPPED, no end after ' + LIMIT / 1000 + ' s: ' : 'ended: ') +
        'exit ' +
        r.status +
        ', signal ' +
        r.signal +
        ', last check: ' +
        (lines.filter(l => /^(ok|FAIL) /.test(l)).pop() || 'none').slice(0, 120)
    );
  if (!quiet || !good) for (const l of lines) if (!quiet || !/^ok {3}/.test(l)) console.log('     ' + l);
}
console.log(
  '\n' +
    (failedFiles.length
      ? failedFiles.length + ' test file(s) failed: ' + failedFiles.join(', ')
      : 'all ' + checks + ' checks in ' + files.length + ' files passed') +
    ' on Node ' +
    process.version +
    ' (' +
    Math.round((Date.now() - t0) / 1000) +
    ' s)'
);
process.exit(failedFiles.length ? 1 : 0);
