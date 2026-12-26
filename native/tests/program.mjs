// The comparisons with Classic try the program they are given, and say which one: with stand-ins where the debug and the release build draw
// different pictures, and Classic's page is the same as one of them.   node tests/program.mjs
import { createHash } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Repo, end, ok, put } from './repo.mjs';

const real = join(import.meta.dirname, '../tools');
const repo = new Repo();
for (const name of ['program.mjs', 'compare.py', 'parity.py', 'languages.py', 'designs.py'])
  repo.put('native/tools/' + name, readFileSync(join(real, name)));
repo.put('themes/index.json', '{"themes": [{"id": "lin"}]}');
// a white square whose place is the focus, SHIFT pixels too far to the right
const DRAW = `import json, sys
from PIL import Image
KEYS = ["", "Right", "Right,Down", "Right,Down,Up,Up"]
def draw(state, file, shift=0):
    image = Image.new("RGB", (1920, 1080))
    image.paste("white", (100 + state * 200 + shift, 600, 400 + state * 200 + shift, 900))
    image.save(file, compress_level=1)
def home(shift):
    def one(args):
        value = lambda name: args[args.index(name) + 1] if name in args else ""
        draw(KEYS.index(value("--play")), value("--shot"), shift)
    if sys.argv[1] == "--tour":
        for line in open(sys.argv[2]):
            one(json.loads(line))
            print('{"texts": []}')
    else:
        one(sys.argv[1:])
`;
repo.put('native/target/debug/draw.py', DRAW);
repo.put('native/target/release/draw.py', DRAW);
repo.put(
  'tools/render-calm.mjs',
  `import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
const out = process.argv[process.argv.indexOf('--out') + 1];
mkdirSync(out, { recursive: true });
execFileSync('python3', ['-c', 'import sys; sys.path.insert(0, "target/debug"); from draw import *\\nfor i, name in enumerate(["home", "right", "grid", "bar"]): draw(i, sys.argv[1] + "/" + name + ".png")', out]);
`
);
const build = (kind, shift) =>
  put(repo.path(`native/target/${kind}/calm-home`), `#!/usr/bin/env python3\nfrom draw import home\nhome(${shift})\n`, 0o755);
build('release', 0);
build('debug', 300);
const commit = repo.commit();
const RELEASE = 'target/release/calm-home',
  DEBUG = 'target/debug/calm-home';
const sum = file =>
  createHash('sha256')
    .update(readFileSync(repo.path('native/' + file)))
    .digest('hex');
const says = (r, tool, file, kind) =>
  r.text.split('\n').filter(l => l === `program of ${tool}: ${file}, ${kind}, SHA-256 ${sum(file)}, NOT made from the sources of ${commit}`)
    .length === 1;
const TOOLS = [
  ['parity.py', 'lin-fr-CH-home'],
  ['languages.py', 'en-GB'],
  ['designs.py', 'lin'],
];
const run = (tool, ...args) => repo.run('sh', ['-c', 'cd native && exec python3 "$@"', 'x', 'tools/' + tool, ...args], { DISPLAY: ':0' });
for (const [tool, one] of TOOLS) {
  let r = run(tool, RELEASE, one);
  ok(r.code === 0 && says(r, tool, RELEASE, 'release'), tool + ' tries the release build it is given, and says so', r.code + r.text);
  r = run(tool, one);
  ok(
    r.code !== 0 && says(r, tool, DEBUG, 'debug'),
    tool + ' tries the debug build without a path, says so, and sees that it differs',
    r.code + r.text
  );
}
// the other way round: a good debug build says nothing about the release build
build('release', 300);
build('debug', 0);
for (const [tool, one] of TOOLS) {
  const release = run(tool, RELEASE, one),
    debug = run(tool, one);
  ok(
    release.code !== 0 && says(release, tool, RELEASE, 'release') && debug.code === 0,
    tool + ' sees a release build that differs while the debug build is well',
    release.text + debug.text
  );
}
rmSync(repo.path('native/' + RELEASE));
for (const [tool, one] of TOOLS) {
  const r = run(tool, RELEASE, one);
  ok(
    r.code === 1 && /no target\/release\/calm-home: cargo build --release first/.test(r.text) && !/^program/m.test(r.text),
    tool + ' takes no other one when it is not there',
    r.text
  );
}
ok(run('parity.py', RELEASE, DEBUG).code === 1, 'and never two');
end('the comparisons try the program they are given');
