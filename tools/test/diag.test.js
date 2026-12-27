// Running programs (exec.js, diag.js): the time limit is kept without Node's own (which can abort Node 8), output limits, and the last
// operations survive a process that died.
const fs = require('fs'),
  path = require('path'),
  cp = require('child_process');
const { ok, req, run, sleep, helper } = require('./lib');
const diag = req('diag'),
  exec = req('exec');

run(async () => {
  const dx = (cmd, args, o) => new Promise(res => diag.execFile(cmd, args, o || {}, (e, out, err) => res({ e, out, err })));
  let r = await dx('/bin/sh', ['-c', 'echo hi; echo oops 1>&2']);
  ok(r.e === null && r.out === 'hi\n' && r.err === 'oops\n', 'execFile returns stdout and stderr');
  r = await dx('/bin/sh', ['-c', 'exit 3']);
  ok(r.e && r.e.code === 3, 'a failing command reports its exit code');
  const t0 = Date.now();
  r = await dx('/bin/sh', ['-c', 'sleep 5'], { timeout: 300 });
  ok(r.e && r.e.killed === true && Date.now() - t0 < 2000, 'a command that takes too long is killed once and reported');
  r = await dx('/nonexistent/command', []);
  ok(r.e && /ENOENT/.test(String(r.e.code || r.e.message)), 'a missing command is reported');
  r = await dx('/bin/sh', ['-c', 'head -c 3000000 /dev/zero | tr "\\0" "a"'], { maxBuffer: 1000 });
  ok(r.e === null && r.out.length >= 1000 && r.out.length < 200000, 'output beyond maxBuffer is dropped, not a crash');

  // printed in pieces that end inside a letter: \303 \251 is é
  r = await dx('/bin/sh', ['-c', "printf '\\303'; sleep 0.1; printf '\\251'; printf '\\303' 1>&2; sleep 0.1; printf '\\251' 1>&2"]);
  ok(r.out === 'é' && r.err === 'é', 'letters stay whole, whatever piece they come in (' + r.out + ', ' + r.err + ')');
  let x = await exec.sh('echo a; exit 2');
  ok(x.ok === false && x.code === 2 && x.out === 'a\n', 'exec.sh resolves with the exit code and the output, it never rejects');
  x = await exec.run('/bin/sh', ['-c', 'sleep 5'], { timeout: 200 });
  ok(x.ok === false && /timed out/.test(x.error), 'exec.run keeps the time limit');
  ok(
    exec.shSync('echo sync') === 'sync\n' &&
      /failed|not found/.test(exec.shSync('exit 1; ', 2000) + exec.shSync('nonexistent-cmd-xyz 2>&1')),
    'exec.shSync for the report collector'
  );
  // no more files can be opened: a program that cannot be started is an answer too. In a process of its own, with a low limit
  const starved =
    "const fs = require('fs'), exec = require('" +
    path.join(helper, 'exec') +
    "'); const held = []; console.error = () => {};" +
    "try { for (;;) held.push(fs.openSync('/dev/null', 'r')); } catch (_) {}" +
    "exec.run('/bin/sh', ['-c', 'true']).then(r => setTimeout(() => {" +
    "held.forEach(f => fs.closeSync(f)); console.log(r.ok + ' ' + /EMFILE/.test(r.error)); process.exit(0); }, 100));";
  x = await exec.run('/bin/sh', ['-c', 'ulimit -n 64; exec "$0" "$@"', process.execPath, '-e', starved], { timeout: 20000 });
  ok(
    x.out === 'false true\n',
    'with too many files open a program is not started, and the service goes on (' + (x.out + x.err).slice(0, 200) + ')'
  );
  {
    const real = cp.spawn,
      error = console.error;
    let said = '';
    cp.spawn = (cmd, args, o) => real('/nonexistent' + cmd, args, o);
    console.error = m => (said += m);
    exec.detached('true');
    cp.spawn = real;
    await sleep(200);
    console.error = error;
    ok(/ENOENT/.test(said), 'a program left to run by itself that does not start is logged, and the service goes on (' + said + ')');
  }
  const luna = req('luna');
  const lr = await luna('luna://x/y', {}, { timeout: 2000 });
  ok(lr.returnValue === false && typeof lr.errorText === 'string', 'luna without luna-send answers returnValue false, never throws');

  diag.note('request', 'GET http://192.168.1.3:36400/live/user/secret/123.m3u8');
  ok(
    diag.ops().some(o => /\/live\/\*\/\*\/123/.test(o)) && !diag.ops().some(o => /secret/.test(o)),
    'logged operations hide the credentials of a stream address'
  );
  fs.writeFileSync(
    process.env.CALMTV_RUNFILE,
    JSON.stringify({ pid: 999999, started: 1790000000, ops: ['1790000001 exec luna-send -n 1', '1790000002 request GET http://x/y'] })
  );
  const logged = [];
  const oe = console.error;
  console.error = function () {
    logged.push([].slice.call(arguments).join(' '));
  };
  diag.start();
  console.error = oe;
  ok(
    logged.length === 1 && /ended without a clean exit/.test(logged[0]) && /luna-send/.test(logged[0]),
    'a start that finds the file of a dead process logs its last operations'
  );
  ok(JSON.parse(fs.readFileSync(process.env.CALMTV_RUNFILE, 'utf8')).pid === process.pid, 'the file now belongs to the running process');
});
