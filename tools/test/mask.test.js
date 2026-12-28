// What is hidden in the texts people share: helper/mask.js (Share log, the service's last operations) and the same rules in tools/diagnose.sh.
const cp = require('child_process'),
  fs = require('fs'),
  path = require('path');
const { root, ok, req, run } = require('./lib');
const mask = req('mask'),
  diag = req('diag');

run(async () => {
  // made-up logins: J0E is the user, S3CRET the password; nothing of either may be left
  const lines = {
    'an address with a login in front': 'GET http://J0E:S3CRET@h.tv/x',
    'a password with a slash': 'GET http://J0E:S3C/RET@h.tv/x',
    'a password with an at sign': 'GET http://J0E:S3CRET@S3CRET@h.tv:80/x',
    'a question right after the port': 'http://h.tv:80?username=J0E&password=S3CRET',
    'a whole link': "open 'http://h.tv/get.php?username=J0E&password=S3)CRET&type=m3u'",
    'a channel': 'http://h.tv:8080/live/J0E/S3CRET/12.ts',
    'a channel without its host': 'play /live/J0E/S3CRET/12.ts',
    'a film without its host': 'play /movie/J0E/S3CRET/12.mkv',
    'an episode without its host': 'play /series/J0E/S3CRET/12.mkv ok',
    'a short channel without its host': 'play /J0E/S3CRET/12',
    'a stream of another kind': 'rtmp://J0E:S3CRET@h.tv/x',
    'an address inside another': 'http%3A%2F%2Fh.tv%2Flive%2FJ0E%2FS3CRET%2F1.ts',
    'a question on its own': 'username=J0E&password=S3CRET',
    'JSON': '{"user":"J0E","pass":"S3CRET"}',
    'JSON with quotes in the value': '{"user":"J0E","password":"a\\"S3CRET\\\\","n":1}',
    'JSON with a number': '{"password": 530333}',
    'JSON with a longer name': '{"accessToken":"S3CRET","llm_api_key":"S3CRET"}',
    'JSON in JSON': '{"log":"{\\"password\\":\\"a\\\\\\"S3CRET\\",\\"n\\":1}"}',
    'a link in JSON': '{"url":"http://h.tv/x?p=a\\"S3CRET"}',
    'a token': 'authorization: Bearer S3CRET.J0E',
  };
  const left = t => /J0E|S3C|RET|530333/.test(t);
  const sh = fs.readFileSync(path.join(root, 'tools', 'diagnose.sh'), 'utf8'),
    from = sh.indexOf('mask() {'),
    fn = sh.slice(from, sh.indexOf('\n}\n', from) + 3);
  const all = Object.keys(lines);
  const perl = cp.spawnSync('sh', ['-c', fn + 'mask'], { input: all.map(k => lines[k]).join('\n') + '\n', encoding: 'utf8' });
  const out = perl.stdout.split('\n');
  ok(perl.status === 0 && out.length === all.length + 1, 'diagnose.sh masks line by line ' + perl.stderr);
  all.forEach((k, i) => {
    ok(!left(mask.text(lines[k])), 'report: ' + k + ': ' + mask.text(lines[k]));
    ok(!left(out[i]), 'diagnose.sh: ' + k + ': ' + out[i]);
    if (!/JSON|link in/.test(k)) ok(!left(mask.op(lines[k])), 'operation: ' + k + ': ' + mask.op(lines[k]));
  });

  // what is needed to find a fault stays
  const keep =
    'curl 127.0.0.1:8765/api/live/status luna://com.webos.media/get /media/developer/calmtv/live/settings.json {"keys":{"guide":"406"}}';
  ok(mask.text(keep) === keep, 'the service, luna and file names stay');
  ok(
    mask.text('http://127.0.0.1:8765/api http://h.tv/a 192.168.1.4 aa:bb:cc:dd:ee:ff') ===
      'http://127.0.0.1/… http://h.tv/… x.x.x.x xx:xx:xx:xx:xx:xx',
    'hosts by name stay, addresses in numbers do not'
  );
  ok(mask.text('https://10.0.0.7:8123/x') === 'https://x.x.x.x/…', 'also in an address');
  ok(
    mask.op('GET http://h.tv:8080/player_api.php?username=J0E') === 'GET http://h.tv:8080/player_api.php',
    'an operation says what was asked, without the question'
  );
  diag.note('request', 'GET http://h.tv/' + 'x'.repeat(76) + '/live/J0E/S3CRET/12.ts');
  ok(!diag.ops().some(left), 'an operation is masked before it is cut to its length');
  const t0 = process.cpuUsage().user;
  for (const s of ['http://', '/live/', '"token":"', 'a.', '\\"', '"'].map(x => x.repeat(30000))) mask.text(s);
  const took = Math.round((process.cpuUsage().user - t0) / 1000);
  ok(took < 2000, 'a long odd text is masked quickly (' + took + ' ms)');
});
