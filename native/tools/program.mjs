// Which Home was tried: the path, debug or release, its checksum, the commit of the sources and whether it was made from them as they are.
// Every tool that draws or measures says this line once, and accept.mjs reads it. Run in native/:
//   node tools/program.mjs target/release/calm-home TOOL
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** Is the program the one of the present source? Cargo writes down what it was made from. */
export function current(app) {
  if (!fs.existsSync(app + '.d')) return false;
  const [made, ...from] = fs
    .readFileSync(app + '.d', 'utf8')
    .trim()
    .split(/(?<!\\) /)
    .map(f => f.replaceAll('\\ ', ' ').replace(/:$/, ''));
  const at = fs.statSync(app).mtimeMs;
  return made === path.resolve(app) && from.length > 50 && from.every(f => fs.existsSync(f) && fs.statSync(f).mtimeMs <= at);
}
export function program(app, tool) {
  if (!fs.existsSync(app)) throw Error(`no ${app}: cargo build ${/release/.test(app) ? '--release ' : ''}first`);
  const sum = createHash('sha256').update(fs.readFileSync(app)).digest('hex');
  const commit = execFileSync('git', ['describe', '--always', '--dirty', '--abbrev=12', '--exclude=*'], { encoding: 'utf8' }).trim();
  const kind = /(^|\/)target\/(debug|release)\/[^/]+$/.exec(app)?.[2] || 'other';
  return `program of ${tool}: ${app}, ${kind}, SHA-256 ${sum}, ${current(app) ? 'made from' : 'NOT made from'} the sources of ${commit}`;
}
if (import.meta.main) {
  try {
    console.log(program(...process.argv.slice(2)));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 1;
  }
}
