// The check for features the TVs lack (tools/compat.js): each rule finds a planted example, a guarded use passes, and the shipped code is clean.
const path = require('path');
const { ok, run } = require('./lib');
const compat = require(path.join(__dirname, '..', 'compat'));

const NODE = [
  ['a?.b', '?.'],
  ['a ?? b', '??'],
  ['a ??= b', '??='],
  ['a ||= b', '||='],
  ['try { f(); } catch { g(); }', 'catch without'],
  ['async function f() { for await (const x of y) g(x); }', 'for await'],
  ['async function* f() {}', 'async generator'],
  ['import("fs")', 'import()'],
  ['class A { x = 1; }', 'class field'],
  ['f(1n)', 'BigInt'],
  ['f(1_000)', 'number with _'],
  ['/a.b/s', 'flag'],
  ['/(?<=a)b/', 'lookbehind'],
  ['new RegExp("(?<!a)b")', 'lookbehind'],
  ['/(?<y>a)/', 'named group'],
  ['/\\p{L}/u', 'property escape'],
  ['[1].flat()', '.flat'],
  ['s.matchAll(r)', '.matchAll'],
  ['s.replaceAll("a", "b")', '.replaceAll'],
  ['a.at(-1)', '.at'],
  ['p.finally(f)', '.finally'],
  ['s.trimEnd()', '.trimEnd'],
  ['Object.fromEntries(x)', 'fromEntries'],
  ['Promise.allSettled(x)', 'allSettled'],
  ['Promise.any(x)', 'Promise.any'],
  ['new URL(x)', 'global URL'],
  ['new TextDecoder()', 'global TextDecoder'],
  ['new AbortController()', 'global AbortController'],
  ['fetch(x)', 'global fetch'],
  ['queueMicrotask(f)', 'queueMicrotask'],
  ['globalThis.x', 'globalThis'],
  ['process.hrtime.bigint()', 'hrtime.bigint'],
  ['const s = require("stream"); s.pipeline(a, b)', 'stream.pipeline'],
  ['const { pipeline } = require("stream")', 'stream.pipeline'],
  ['require("stream").finished(a, f)', 'stream.finished'],
  ['const { Readable } = require("stream"); Readable.from(x)', 'Readable.from'],
  ['const fs = require("fs"); fs.promises.readFile(x)', 'fs.promises'],
  ['const fs = require("fs"); fs.rmSync(x)', 'fs.rmSync'],
  ['const fs = require("fs"); fs.mkdirSync(x, { recursive: true })', 'recursive'],
  ['const fs = require("fs"); fs.readdirSync(x, { withFileTypes: true })', 'withFileTypes'],
  ['require("worker_threads")', 'worker_threads'],
  ['require("timers/promises")', 'timers/promises'],
  ['require("node:fs")', 'node:fs'],
  ['const h = require("http"); h.get(u, { agent: a }, f)', 'address, options'],
  ['const h = require("https"); h.request(u, o, f)', 'address, options'],
  ['b.toString("base64url")', 'base64url'],
  ['b.readBigUInt64LE(0)', 'readBigUInt64LE'],
  ['const z = require("zlib"); z.createBrotliDecompress()', 'Brotli'],
  ['res.writableEnded', 'writableEnded'],
  ['const c = require("crypto"); c.randomUUID()', 'randomUUID'],
];
const PAGE = [
  ['a?.b', '?.'],
  ['a ?? b', '??'],
  ['[1].flat()', '.flat'],
  ['e.replaceChildren()', 'replaceChildren'],
  ['e.toggleAttribute("x")', 'toggleAttribute'],
  ['new Intl.DisplayNames([l], o)', 'DisplayNames'],
  ['new Intl.RelativeTimeFormat(l)', 'RelativeTimeFormat'],
  ['d.toLocaleString(l, { dateStyle: "short" })', 'dateStyle'],
  ['new ResizeObserver(f).observe(e, { box: "border-box" })', 'ResizeObserver'],
  ['c.roundRect(0, 0, 1, 1, 1)', 'roundRect'],
  ['window.queueMicrotask(f)', 'queueMicrotask'],
  ['structuredClone(x)', 'structuredClone'],
];
const CSS = [
  ['.a{display:flex;gap:8px}', 'gap'],
  ['.a{display:flex}\n.a{column-gap:8px}', 'gap'],
  ['.a{inset:0}', 'inset'],
  ['.a{aspect-ratio:1}', 'aspect-ratio'],
  ['.a:is(.b,.c){top:0}', ':is'],
  ['.a:where(.b){top:0}', ':where'],
  ['.a:focus-visible{top:0}', ':focus-visible'],
  ['.a:not(.b,.c){top:0}', ':not'],
  ['.a{width:clamp(1px,2vw,3px)}', 'clamp'],
  ['.a{width:calc(1px + min(1px,2px))}', 'clamp'],
  ['.a{backdrop-filter:blur(2px)}', 'backdrop-filter'],
  ['.a{scrollbar-gutter:stable}', 'scrollbar'],
  ['.a{background:conic-gradient(red,blue)}', 'conic'],
  ['.a{color:color-mix(in srgb,red,blue)}', 'colour'],
  ['.a{height:100dvh}', 'unit'],
  ['.a{overflow:clip}', 'overflow'],
  ['.a{rotate:3deg}', 'rotate'],
  ['.a{.b{top:0}}', 'nested'],
  ['@layer x{.a{top:0}}', '@layer'],
];
// what must not be reported
const FINE = {
  node: [
    'const o = { ...a }; for (const x of y) f(x);',
    'async function f() { await g(); }',
    'const { URL } = require("url"); new URL(x)',
    'const h = require("http"); h.get({ host: a }, f); h.request(o, res => g(res)); h.get(o, cb)',
    'if (typeof TextDecoder !== "undefined") new TextDecoder()',
    'const u = typeof URL === "function" ? new URL(x) : null',
    'x.at = 3; f(x.at, x.description)',
    'const l = require("./live"); l.at(3)',
    '/a/y.test(s)',
    '// a?.b ?? c\nf("a ?? b")',
  ],
  page: [
    'if (window.Intl && Intl.DisplayNames) { new Intl.DisplayNames([l], o) }',
    'var o = new ResizeObserver(f); o.observe(e); e.append(x)',
    'if (e.replaceChildren) e.replaceChildren(); else e.innerHTML = ""',
  ],
  css: [
    '.a{display:grid;gap:8px}',
    '.a{width:20px;width:clamp(1px,2vw,3px)}',
    '@supports (inset:0){.a{inset:0}}',
    '.a{box-shadow:inset 0 0 1px red;transform:scale(1.1) rotate(3deg)}',
    '/* inset:0 */ .a{content:"min(1)";left:0}',
    '.a{appearance:none;-webkit-appearance:none}',
  ],
};
const scan = (kind, code) => (kind === 'css' ? compat.css(code) : compat.script(code, kind));

run(async () => {
  [
    ['node', NODE],
    ['page', PAGE],
    ['css', CSS],
  ].forEach(g => {
    const missed = g[1].filter(x => !scan(g[0], x[0]).some(o => o.what.indexOf(x[1]) >= 0)).map(x => x[0]);
    ok(
      !missed.length,
      g[1].length + ' planted examples are found (' + g[0] + ')' + (missed.length ? ', except:\n  ' + missed.join('\n  ') : '')
    );
  });
  Object.keys(FINE).forEach(k => {
    const wrong = FINE[k].filter(x => scan(k, x).length).map(x => x + ' -> ' + scan(k, x)[0].what);
    ok(
      !wrong.length,
      'what the older engine has, or a guarded use, passes (' + k + ')' + (wrong.length ? ', except:\n  ' + wrong.join('\n  ') : '')
    );
  });
  const p = compat.page('<html>\n<style>\n.a{inset:0}</style>\n<script>\n\nf(a ?? b)</script>');
  ok(p.length === 2 && p[0].line === 3 && p[1].line === 6, 'a finding in a page names its line');
  const bad = compat.shipped();
  ok(!bad.length, 'the shipped code uses nothing newer than Node 8.12 and Chromium 68' + (bad.length ? ':\n  ' + bad.join('\n  ') : ''));
});
