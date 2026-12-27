// Run just the health predicate. No service, network, bootstrap entry point or process control.
const fs = require('fs'),
  path = require('path'),
  cp = require('child_process');
const { root, tmp, ok, run } = require('./lib');

run(async () => {
  const script = fs.readFileSync(path.join(root, 'scripts/bootstrap.sh'), 'utf8');
  fs.mkdirSync(path.join(tmp, 'scripts'));
  fs.copyFileSync(path.join(root, 'scripts/jtool.js'), path.join(tmp, 'scripts/jtool.js'));
  const predicate = script.slice(script.indexOf('service_answers()'), script.indexOf('opt()'));
  const version = '1.10.0',
    build = '0123456789ab';
  const current = { version, build };
  const check = (reply, http, exit) => {
    const result = cp.spawnSync(
      'sh',
      [
        '-c',
        [
          'curl() { printf "%s" "$REPLY"; case "$*" in *http_code*) printf "\\n%s" "$STATUS" ;; esac; return "$EXIT"; }',
          predicate,
          'service_answers',
        ].join('\n'),
      ],
      {
        encoding: 'utf8',
        env: Object.assign({}, process.env, {
          S: tmp,
          REPLY: typeof reply === 'string' ? reply : JSON.stringify(reply),
          STATUS: String(http || 200),
          EXIT: String(exit || 0),
        }),
      }
    );
    return result.status === 0 && result.stdout.trim() === version;
  };
  const file = path.join(tmp, 'BUILD');
  ok(check({ version }), 'stable package, release responder');
  ok(!check(current), 'stable package, a test build still answers');
  fs.mkdirSync(path.join(tmp, 'payload'));
  fs.mkdirSync(path.join(tmp, 'payload/app'));
  fs.writeFileSync(path.join(tmp, 'payload/app/BUILD'), build + '\n');
  ok(!check({ version }), 'missing service build in a test package');
  fs.writeFileSync(file, build + '\n');
  ok(check(current), 'matching version and build');
  ok(!check({ version }), 'a previous process without a build');
  ok(!check({ version, build: '0123456789ac' }), 'a different build with the same version');
  ok(!check({ version: '1.9.0', build }), 'a different version');
  ok(!check(JSON.stringify(current).slice(0, -1)), 'truncated response');
  ok(!check(current, 503) && !check(current, 302), 'an HTTP failure or redirect with matching body');
  ok(!check(current, 200, 28), 'a timed out request with matching bytes');
  fs.writeFileSync(file, 'broken');
  ok(!check({ version }) && !check({ version, build: 'broken' }), 'broken build metadata is never a release');
});
