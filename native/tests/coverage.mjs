// COVERAGE.md names tests and ways in. Both have to be there.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const at = path => new URL(path, import.meta.url);
const read = path => readFileSync(at(path), 'utf8');
const table = read('../COVERAGE.md');
const rust = readdirSync(at('.'))
  .filter(name => name.endsWith('.rs'))
  .map(name => read('./' + name))
  .join('\n');
const rows = table
  .split('## Ways in')[1]
  .split('\n## ')[0]
  .split('\n')
  .filter(line => line.startsWith('| '))
  .slice(1);
for (const row of rows) {
  const [, way, seen, service, fails, tests] = row.split(' | ').length === 5 ? ['', ...row.split(' | ')] : [];
  assert(way && seen && service && fails, 'a full row: ' + row);
  const named = [...tests.matchAll(/`([^`]+)`/g)].map(m => m[1]);
  assert(named.length, 'a test for ' + way);
  for (const name of named) {
    const there = /\W/.test(name) ? existsSync(at('../' + name)) || existsSync(at('../../' + name)) : rust.includes(`fn ${name}(`);
    assert(there, `${way} names ${name}, which is not there`);
  }
}
const home = read('../src/home.rs');
const actions = home.split('Command::Action(name) => match')[1].split('_ =>')[0];
const names = [...actions.matchAll(/"([a-z]+)" =>/g)].map(m => m[1]);
assert(names.length >= 10);
for (const name of names) assert(table.includes('Button `' + name + '`'), 'a row for the button ' + name);
for (const [, path] of table.matchAll(/`(tools\/[\w./-]+)`/g))
  assert(existsSync(at('../' + path)) || existsSync(at('../../' + path)), path);
console.log(`Coverage table: ${rows.length} ways in, ${names.length} buttons, every named test exists`);
