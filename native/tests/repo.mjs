// A disposable repository for the tests of the builder and the acceptance: the real scripts, and small stand-ins for what they
// start. The stand-ins do as $FAULT says; the real scripts know nothing of it. It is a folder of its own, no TV and no network.
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  lstatSync,
  readlinkSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const native = fileURLToPath(new URL('..', import.meta.url));
export const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'calm-repo-')));
process.on('exit', () => rmSync(scratch, { recursive: true, force: true }));
export const put = (file, text, mode) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  if (mode) chmodSync(file, mode);
};
const env = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
  PYTHONDONTWRITEBYTECODE: '1',
};
for (const name of Object.keys(env)) if (/^(GIT_DIR|GIT_WORK_TREE|GIT_INDEX_FILE|CYTV_|FAULT)/.test(name)) delete env[name];

/** The checksums of a folder, links by what they say. */
export function tree(folder, skip = /^$/) {
  const out = {};
  const walk = (at, name) => {
    for (const n of readdirSync(at).sort()) {
      const f = join(at, n),
        full = name + n;
      if (skip.test(full)) continue;
      const s = lstatSync(f);
      if (s.isSymbolicLink()) out[full] = '-> ' + readlinkSync(f);
      else if (s.isDirectory()) walk(f, full + '/');
      else out[full] = s.mode.toString(8) + ' ' + createHash('sha256').update(readFileSync(f)).digest('hex');
    }
  };
  walk(folder, '');
  return out;
}

// ---- stand-ins. pack.py writes a package as package.py and ipk/build.py do, with next to nothing in it
const PACK = `import gzip, io, json, os, sys, tarfile
def pack(out, app, arch, files):
    def tgz(files):
        b = io.BytesIO()
        with tarfile.open(fileobj=b, mode="w", format=tarfile.GNU_FORMAT) as t:
            for name, data in sorted(files.items()):
                i = tarfile.TarInfo(name); i.size = len(data); i.mtime = 1761000000
                t.addfile(i, io.BytesIO(data))
        return gzip.compress(b.getvalue(), mtime=0)
    whole = b"!<arch>\\n"
    control = f"Package: {app}\\nVersion: 0.1.0\\nArchitecture: {arch}\\n".encode()
    for name, data in (("debian-binary", b"2.0\\n"), ("control.tar.gz", tgz({"./control": control})), ("data.tar.gz", tgz(files))):
        whole += f"{name:16}{0:<12}{0:<6}{0:<6}{'100644':8}{len(data):<10}\`\\n".encode() + data + b"\\n" * (len(data) % 2)
    open(os.path.join(out, f"{app}_0.1.0_{arch}.ipk"), "wb").write(whole)
fault = os.environ.get("FAULT", "")
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
second = not os.path.exists(os.path.join(root, ".git"))
build = os.environ["CYTV_BUILD"]
source = open(os.path.join(root, "native/src.txt"), "rb").read() + (b"stamp" if fault == "stamp" else b"")
`;
const STAND_INS = {
  'native/env.sh': '# nothing\n',
  'native/src.txt': 'one\n',
  'native/trial/trial.sh': '#!/bin/sh\necho trial\n',
  'native/pack.py': PACK,
  'native/arm.sh': `set -eu
cd "$(dirname "$0")"
case "\${FAULT:-}" in first-build) [ ! -e ../.git ] || exit 7 ;; second-build) [ -e ../.git ] || exit 7 ;; esac
python3 - <<'PY'
import sys; sys.path.insert(0, ".")
from pack import *
app = "usr/palm/applications/com.cleanyourtv."
parts = {"build": "0123456789ab" if fault == "other-build" else build}
if fault != "missing-package":
    pack("target", "com.cleanyourtv.calm.native", "arm", {"./" + app + "calm.native/calm-home": source, "./" + app + "calm.native/parts.json": json.dumps(parts).encode()})
pack("target", "com.cleanyourtv.live", "all", {"./" + app + "live/index.html": source + (b"x" if second and fault == "differ" else b""), "./" + app + "live/BUILD": build.encode()})
PY
`,
  'ipk/build.py': `import os, shutil, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "native"))
from pack import *
out = os.environ["CYTV_DIST"]
shutil.rmtree(out, ignore_errors=True); os.makedirs(out)
if fault == "manager-build": sys.exit(5)
service = "./usr/palm/services/com.cleanyourtv.manager.service/"
if not (second and fault == "short-pair"):
    pack(out, "com.cleanyourtv.manager", "all", {service + "helper/helper.js": source, service + "BUILD": build.encode()})
if second and fault == "extra-in-second": pack(out, "com.cleanyourtv.calm", "all", {"./x": b"x"})
`,
  // reading packages is the real audit.py, its judgement is not: these packages are nothing
  'native/audit.py': `import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from audit_real import *
fault = os.environ.get("FAULT")
if __name__ == "__main__":
    if sys.argv[1] == "--files": files(sys.argv[2:])
    elif sys.argv[1] == "--manager":
        if fault == "drift": print("ok   one\\nFAIL its files\\n     not expected: helper/extra.js"); sys.exit(1)
        print("ok   the manager")
    elif fault == "audit": print("ok   one\\nFAIL nothing private"); sys.exit(1)
    else: print("ok   audit")
`,
  'native/tests/audit.py': `import os, sys
if os.environ.get("FAULT") == "audit-skipped": print("NOT RUN: these packages do not pass audit.py themselves"); sys.exit(3)
print("the audit sees every broken package")
`,
  'native/tests/fixture.mjs': `if (process.env.FAULT === 'fixture') process.exit(1);\nconsole.log('the fixture is sound');\n`,
  'native/tests/trial.mjs': `import fs from 'node:fs';
const folder = process.argv.at(-1), fault = process.env.FAULT;
if (fault === 'slow') await new Promise(done => setTimeout(done, 20000));
if (fault === 'altered') fs.appendFileSync(folder + '/com.cleanyourtv.live_0.1.0_all.ipk', 'x');
if (fault === 'left-over') fs.writeFileSync(folder + '/notes.txt', 'x');
if (fault === 'trial') { console.log('1 failed'); process.exit(1); }
if (!fs.existsSync(folder + '/SHA256SUMS')) process.exit(9);
console.log('the rehearsal passed');
`,
  'native/tests/recovery.mjs': `import fs from 'node:fs';
const fault = process.env.FAULT;
if (fault === 'recovery') process.exit(1);
if (fault === 'recovery-dies') process.kill(process.pid, 'SIGKILL');
if (fault === 'moved') fs.appendFileSync(new URL('../src.txt', import.meta.url), 'x');
console.log('recovery passed, 1 checks');
`,
  'native/target/sdk/x': 'x',
  'native/target/sdl/x': 'x',
  '.gitignore': '/native/target/\n__pycache__/\n/dist/\n',
};
// candidate.sh, verify.py and the rest are the real ones
const REAL = ['candidate.sh', 'verify.py', 'accept.mjs'];

export class Repo {
  constructor(from) {
    this.at = mkdtempSync(join(scratch, 'r-'));
    if (from) cpSync(from.at, this.at, { recursive: true, verbatimSymlinks: true, preserveTimestamps: true });
    else {
      for (const [name, text] of Object.entries(STAND_INS)) put(join(this.at, name), text);
      for (const name of REAL) put(join(this.at, 'native', name), readFileSync(join(native, name)));
      put(join(this.at, 'native/audit_real.py'), readFileSync(join(native, 'audit.py')));
      this.git('init', '-q');
    }
  }
  path(name) {
    return join(this.at, name);
  }
  read(name) {
    return readFileSync(this.path(name), 'utf8');
  }
  put(name, text) {
    put(this.path(name), text);
  }
  /** Runs something in it: {code, text}. */
  run(command, args, more = {}) {
    const r = spawnSync(command, args, { cwd: this.at, encoding: 'utf8', env: { ...env, ...more } });
    return { code: r.status, text: r.stdout + r.stderr };
  }
  git(...args) {
    const r = this.run('git', args);
    if (r.code) throw Error('git ' + args.join(' ') + '\n' + r.text);
    return r.text.trim();
  }
  commit(message = 'change') {
    this.git('add', '-A');
    this.git('commit', '-q', '--allow-empty', '-m', message);
    return this.git('rev-parse', '--short=12', 'HEAD');
  }
  node(script, ...args) {
    return this.run(process.execPath, [this.path('native/' + script), ...args]);
  }
}
export { env };
let bad = 0;
export const ok = (good, name, more = '') => {
  console.log((good ? 'ok   ' : 'FAIL ') + name + (good ? '' : '\n' + String(more).replace(/^/gm, '     ')));
  if (!good) bad++;
};
export const end = said => {
  console.log(bad ? `${bad} failed` : said);
  process.exitCode = bad ? 1 : 0;
};
