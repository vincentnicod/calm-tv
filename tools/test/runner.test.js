// The runner of these tests (tools/test.js): a file that is wrong, hangs, is ended from outside or says nothing must fail, each with its
// reason, and only a whole run may end with 0.
const fs = require('fs'),
  path = require('path'),
  cp = require('child_process');
const { ok, run, tmp } = require('./lib');
const root = path.join(__dirname, '../..');
run(async () => {
  const dir = path.join(tmp, 'tools');
  fs.mkdirSync(dir);
  fs.mkdirSync(path.join(dir, 'test'));
  fs.copyFileSync(path.join(root, 'tools/test.js'), path.join(dir, 'test.js'));
  const put = (name, text) => fs.writeFileSync(path.join(dir, 'test', name + '.test.js'), text);
  put('good', "console.log('ok   one'); console.log('ok   two');");
  put('wrong', "console.log('ok   one'); console.log('FAIL two'); process.exit(1);");
  put('hangs', "console.log('ok   before it hangs'); setInterval(() => {}, 1000);");
  put('ended', "console.log('ok   before it ends'); process.kill(process.pid, 'SIGTERM'); setInterval(() => {}, 1000);");
  put('throws', "console.log('ok   one'); throw new Error('made up');");
  const go = (...names) => {
    const begun = Date.now();
    const r = cp.spawnSync(process.execPath, [path.join(dir, 'test.js')].concat(names), {
      encoding: 'utf8',
      env: Object.assign({}, process.env, { CALMTV_TEST_LIMIT: '3000' }),
    });
    return { code: r.status, text: r.stdout, took: Date.now() - begun };
  };
  let r = go('good');
  ok(r.code === 0 && /^all 2 checks in 1 files passed/m.test(r.text), 'a good file passes');
  r = go('good', 'wrong');
  ok(
    r.code === 1 && /ended: exit 1, signal null, last check: FAIL two/.test(r.text) && !/^all /m.test(r.text),
    'a wrong one fails the run'
  );
  r = go('hangs');
  ok(
    r.code === 1 &&
      /STOPPED, no end after 3 s: exit null, signal SIGKILL, last check: ok {3}before it hangs/.test(r.text) &&
      r.took < 20000,
    'one that hangs is stopped, and named with its last check'
  );
  r = go('ended');
  ok(r.code === 1 && /ended: exit null, signal SIGTERM, last check: ok {3}before it ends/.test(r.text), 'one ended from outside says so');
  r = go('throws');
  ok(r.code === 1 && /ended: exit 1, signal null/.test(r.text) && /made up/.test(r.text), 'an error outside a check fails too');
  r = go('good', 'not-there');
  ok(r.code === 1 && /no such tests: not-there/.test(r.text), 'a name that is no test is not a run that passed');
});
