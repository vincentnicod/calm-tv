// Builds the Live TV app from Classic's own files, so there is one player and one guide to look after:
//   node live/build.mjs [folder]        (default target/live)
// The page is Classic's Live TV markup, its styles, live.js with a few changes (CHANGES), only the shared functions live.js uses, and shell.js.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const acorn = createRequire(import.meta.url)('../../tools/vendor/acorn.js');
const here = path.dirname(fileURLToPath(import.meta.url)),
  root = path.join(here, '..', '..'),
  read = f => fs.readFileSync(path.join(root, f), 'utf8').trimEnd();
const parse = text => acorn.parse(text, { ecmaVersion: 5 });
const SHARED = ['core', 'clock', 'colour', 'menus'];

// What differs from Classic, which stays as it is.
// - While there are no channels, Classic asks for them again every two seconds, says nothing meanwhile and gives up after eighty. Here the page
//   also asks how the loading goes and goes on as long as it is open: a playlist may take three minutes. Once it has failed the page says why, and
//   asks more slowly. When it turns out that there is no playlist, the setup opens.
// - An answer that got lost (the service starts again) is asked for again, whichever it was.
// - A page that the TV kept looks whether it still has the right playlist before it plays on.
// - Every start has a number: what an earlier one, or one that was left, still waits for changes nothing any more.
const CHANGES = [
  [
    `  function boot() {
`,
    `  var bootNr = 0,
    listOf = '';
  function here(nr) {
    return o.on && nr === bootNr;
  }
  function lost(nr) {
    if (!here(nr)) return;
    msg('<div>' + t('The helper is not reachable.') + '</div>');
    setTimeout(function () {
      if (here(nr)) boot();
    }, 3000);
  }
  function boot() {
    var nr = ++bootNr;
`,
  ],
  ['        if (!s.configured) {', '        if (!here(nr)) return;\n        if (!s.configured) {'],
  [
    `          if (!o.on) return;
          api('/api/live/channels').then(function (x) {
            if (!x.channels.length) {
              if (++tries > 40) {
                msg('<div>' + lesc(s.error || 'No channels') + '</div>');
                return;
              }
              setTimeout(load, 2000);
              return;
            }`,
    `          if (!here(nr)) return;
          api('/api/live/channels').then(function (x) {
            if (!here(nr)) return;
            if (!x.channels || !x.channels.length) {
              if (++tries > 40 && s.state === 'idle') msg('<div>' + lesc(s.error || 'No channels') + '</div>');
              setTimeout(
                function () {
                  if (!here(nr)) return;
                  api('/api/live/status').then(
                    function (now) {
                      if (!here(nr)) return;
                      s = now;
                      if (!s.configured) return setup();
                      if (s.state !== 'idle' || !s.error) return load();
                      msg('<div>' + lesc(s.error) + '</div>');
                      setTimeout(load, 8000);
                    },
                    function () {
                      lost(nr);
                    }
                  );
                },
                tries > 40 ? 10000 : 2000
              );
              return;
            }
            listOf = s.list;`,
  ],
  [
    `                layer('lv-msg', false);
                play(byNum[last]`,
    `                if (!here(nr)) return;
                layer('lv-msg', false);
                play(byNum[last]`,
  ],
  [
    `              });
          });
        })();`,
    `              });
          }, function () {
            lost(nr);
          });
        })();`,
  ],
  [
    `        msg('<div>' + t('The helper is not reachable.') + '</div>');
        setTimeout(function () {
          if (o.on) boot();
        }, 3000);
`,
    '        lost(nr);\n',
  ],
  [
    `    api('/api/live/pair', {}).then(function (p) {
`,
    `    var nr = bootNr;
    api('/api/live/pair', {}).then(function (p) {
      if (!here(nr)) return;
`,
  ],
  [
    `          if (s.configured) {
            clearInterval(setupT);
            boot();
          }
        });
      }, 2500);
    });`,
    `          if (s.configured && here(nr)) {
            clearInterval(setupT);
            boot();
          }
        });
      }, 2500);
    }, function () {
      lost(nr);
    });`,
  ],
  [
    `    if (loaded && byNum[cur]) {
      play(cur);
      if (guideNext) {
        guideNext = false;
        openList();
      }
    } else boot();`,
    `    if (!loaded || !byNum[cur]) return boot();
    var nr = ++bootNr,
      plays = false;
    function on() {
      if (plays || !here(nr)) return;
      plays = true;
      play(cur);
      if (guideNext) {
        guideNext = false;
        openList();
      }
    }
    api('/api/live/status').then(function (s) {
      if (!here(nr)) return;
      if (s.configured && (!s.list || s.list === listOf)) return on();
      release();
      loaded = false;
      chans = [];
      groups = [];
      byNum = {};
      byKey = {};
      cur = 0;
      boot();
    }, on);
    setTimeout(on, 1500); /* a service that says nothing */`,
  ],
];
/** The text with one part of it replaced: a part that is not there exactly once is an error of the build. */
export function changed(text, [from, to]) {
  if (text.split(from).length !== 2) throw new Error('live.js does not have this exactly once: ' + from);
  return text.replace(from, () => to);
}

/** The names a piece of code reads and does not declare itself. */
function names(tree) {
  const out = new Set();
  (function walk(node, scope) {
    if (Array.isArray(node)) return node.forEach(n => walk(n, scope));
    if (!node || typeof node.type !== 'string') return;
    if (/^Function/.test(node.type)) {
      const own = new Set([...scope, 'arguments', ...node.params.map(p => p.name)]);
      if (node.id) own.add(node.id.name);
      declared(node.body, own);
      return walk(node.body, own);
    }
    if (node.type === 'Identifier') return void (scope.has(node.name) || out.add(node.name));
    if (node.type === 'CatchClause') return walk(node.body, new Set([...scope, node.param.name]));
    for (const k of Object.keys(node)) {
      if ((k === 'property' && !node.computed) || (k === 'key' && node.type === 'Property') || k === 'label') continue;
      if (typeof node[k] === 'object') walk(node[k], scope);
    }
  })(tree, declared(tree, new Set()));
  return out;
}
/** Adds what `var` and `function` declare in this function, not in the ones inside it. */
function declared(node, into) {
  (function walk(n) {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!n || typeof n.type !== 'string') return;
    if (n.type === 'FunctionDeclaration') return void into.add(n.id.name);
    if (n.type === 'FunctionExpression') return;
    if (n.type === 'VariableDeclarator') into.add(n.id.name);
    for (const k of Object.keys(n)) if (typeof n[k] === 'object') walk(n[k]);
  })(node);
  return into;
}

export function build() {
  const html = read('app/src/index.html'),
    live = CHANGES.reduce(changed, read('app/src/js/live.js')),
    shell = fs.readFileSync(path.join(here, 'shell.js'), 'utf8').trimEnd();
  // the shared files, cut into their top level pieces
  const pieces = [];
  for (const file of SHARED) {
    const text = read('app/src/js/' + file + '.js');
    for (const node of parse(text).body)
      pieces.push({
        text: text.slice(node.start, node.end),
        gives: declared(node, new Set()),
        needs: names(parse(text.slice(node.start, node.end))),
      });
  }
  const wanted = [names(parse(live)), names(parse(shell))],
    kept = new Set(),
    found = new Set(['LIVE', 'weatherShown']);
  while (wanted.length)
    for (const name of wanted.pop())
      for (const p of pieces) {
        // a statement that declares nothing (more translations) belongs to the names it changes
        if (kept.has(p) || !(p.gives.size ? p.gives.has(name) : p.needs.has(name))) continue;
        kept.add(p);
        p.gives.forEach(n => found.add(n));
        wanted.push(p.needs);
      }
  const script = [...pieces.filter(p => kept.has(p)).map(p => p.text), live, shell].join('\n');
  const missing = [...names(parse(script))].filter(n => !(n in globalThis) && !BROWSER.has(n) && !found.has(n));
  if (missing.length) throw new Error('Live TV uses names that nothing provides: ' + missing.join(', '));

  const lv = /^<div id="lv">.*<\/div>$/m.exec(html);
  if (!lv) throw new Error('No Live TV markup in app/src/index.html');
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Live TV</title>
<meta name="viewport" content="width=1920">
<style>
:root {
  --ink: #f5f6f8;
  --font: "LG Smart UI", "Helvetica Neue", Helvetica, Arial, sans-serif;
}
* {
  box-sizing: border-box;
  margin: 0;
}
html,
body {
  width: 1920px;
  height: 1080px;
  overflow: hidden;
  background: #000;
  color: var(--ink);
  font-family: var(--font);
}
${read('app/src/css/live.css')}
</style></head><body>
${lv[0]}
<script>
${script}
</script></body></html>
`;
}
const BROWSER = new Set(['window', 'document', 'localStorage', 'XMLHttpRequest', 'webOSSystem']);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = path.resolve(process.argv[2] || path.join(here, '..', 'target', 'live'));
  fs.mkdirSync(out, { recursive: true });
  const page = build();
  fs.writeFileSync(path.join(out, 'index.html'), page);
  fs.copyFileSync(path.join(here, 'appinfo.json'), path.join(out, 'appinfo.json'));
  for (const icon of ['icon.png', 'largeIcon.png']) fs.copyFileSync(path.join(root, 'app', icon), path.join(out, icon));
  console.log('Live TV app ' + page.length + ' bytes');
}
