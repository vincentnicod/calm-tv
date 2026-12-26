// One question to the TV is one program (helper/luna.js), and none is left when it does not answer in time.
const fs = require('fs'),
  path = require('path');
const { ok, run, req, tmp } = require('./lib');

run(async () => {
  const bin = path.join(tmp, 'bin'),
    seen = path.join(tmp, 'pid');
  fs.mkdirSync(bin);
  // says its own number, its parent and what it was asked, then answers or not
  fs.writeFileSync(
    path.join(bin, 'luna-send'),
    '#!/bin/sh\necho "$$ $PPID" > "' +
      seen +
      '"\nread x && exit 9\ncase "$*" in *slow*) exec sleep 30;; esac\nprintf \'{"returnValue":true,"asked":"%s"}\' "$6"\n',
    { mode: 0o755 }
  );
  const P = req('paths');
  P.ENV.PATH = bin + ':' + P.ENV.PATH;
  const luna = req('luna');
  const r = await luna("luna://com.example/it's $(x)", {});
  ok(r.returnValue === true && r.asked === "luna://com.example/it's $(x)", 'the question arrives as it is, and nothing waits on the input');
  ok(fs.readFileSync(seen, 'utf8') === fs.readFileSync(seen, 'utf8').split(' ')[0] + ' ' + process.pid + '\n', 'no shell stays in between');
  const alive = pid => {
    try {
      return process.kill(pid, 0);
    } catch (_) {
      return false;
    }
  };
  const late = await luna('luna://com.example/slow', {}, { timeout: 400 });
  const pid = Number(fs.readFileSync(seen, 'utf8').split(' ')[0]);
  await new Promise(done => setTimeout(done, 100));
  ok(
    late.returnValue === false && late.errorText && pid > 0 && !alive(pid),
    'one that does not answer in time is stopped: ' + late.errorText
  );
});
