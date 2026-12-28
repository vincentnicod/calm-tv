// What the TVs lack: the service's code against Node 8.12, the pages' scripts and styles against Chromium 68 (webOS 5). Read from the
// code, without running it, so it works on a computer that has neither engine. tools/lint.js and tools/test/compat.test.js use it.
//   node tools/compat.js     every shipped file; exit 1 when something is found
// A feature behind a test of itself (if (Intl.DisplayNames) ..., typeof x, @supports, an older value of the same property before it) passes.
'use strict';
const fs = require('fs'),
  path = require('path');
const root = path.join(__dirname, '..');
const acorn = require('./vendor/acorn');

const set = s => new Set(s.split(' '));
// names that exist nowhere in the older engine, by how they are used
const BOTH = {
  methods: set(
    'flat flatMap matchAll replaceAll at findLast findLastIndex toSorted toReversed toSpliced isWellFormed getOrInsert allSettled fromEntries hasOwn groupBy'
  ),
  globals: set('globalThis queueMicrotask structuredClone WeakRef FinalizationRegistry AggregateError BigInt BigInt64Array BigUint64Array'),
  statics: set(
    'Promise.any Promise.withResolvers Promise.try Intl.DisplayNames Intl.ListFormat Intl.RelativeTimeFormat Intl.Locale Intl.Segmenter AbortSignal.timeout AbortSignal.any crypto.randomUUID'
  ),
};
const NODE = {
  name: 'Node 8.12',
  methods: set(
    'finally trimStart trimEnd trimLeft trimRight readBigInt64LE readBigInt64BE readBigUInt64LE readBigUInt64BE writeBigInt64LE writeBigInt64BE writeBigUInt64LE writeBigUInt64BE writableEnded writableFinished readableEnded writableLength readableLength writableNeedDrain readableObjectMode hasRef closeAllConnections closeIdleConnections'
  ),
  globals: set(
    'URL URLSearchParams TextDecoder TextEncoder AbortController AbortSignal fetch Headers Request Response FormData Blob performance crypto atob btoa Event EventTarget MessageChannel WebSocket ReadableStream'
  ),
  statics: set(
    'stream.pipeline stream.finished stream.promises stream.compose stream.addAbortSignal Readable.from Readable.fromWeb fs.promises fs.rm fs.rmSync fs.cp fs.cpSync fs.opendir fs.opendirSync fs.readv fs.readvSync fs.writev fs.writevSync fs.openAsBlob fs.statfs fs.statfsSync process.hrtime.bigint process.resourceUsage process.getActiveResourcesInfo process.report process.allowedNodeEnvironmentFlags events.once events.on util.types util.parseArgs util.stripVTControlCharacters util.styleText util.isDeepStrictEqual crypto.randomInt crypto.scrypt crypto.scryptSync crypto.hkdf crypto.hkdfSync crypto.generateKeyPair crypto.generateKeyPairSync crypto.createPrivateKey crypto.createPublicKey crypto.createSecretKey crypto.webcrypto crypto.hash crypto.sign crypto.verify zlib.createBrotliDecompress zlib.createBrotliCompress zlib.brotliDecompress zlib.brotliDecompressSync zlib.brotliCompress zlib.brotliCompressSync zlib.createZstdDecompress zlib.crc32 os.availableParallelism os.version os.machine os.setPriority os.getPriority url.fileURLToPath url.pathToFileURL url.urlToHttpOptions Intl.PluralRules Buffer.copyBytesFrom assert.rejects assert.strict'
  ),
  modules:
    /^(node:.*|worker_threads|timers\/promises|fs\/promises|stream\/promises|dns\/promises|diagnostics_channel|async_hooks\/.*|perf_hooks|trace_events|wasi|util\/types)$/,
};
const PAGE = {
  name: 'Chromium 68',
  methods: set(
    'replaceChildren toggleAttribute getAnimations requestVideoFrameCallback adoptedStyleSheets contentBoxSize borderBoxSize devicePixelContentBoxSize roundRect createConicGradient getHTML setHTMLUnsafe checkVisibility scheduler'
  ),
  globals: set('OffscreenCanvas CompressionStream DecompressionStream CSSStyleSheet EyeDropper Highlight reportError Sanitizer Temporal'),
  statics: set(
    'navigator.wakeLock navigator.mediaSession navigator.userAgentData navigator.scheduling document.startViewTransition CSS.registerProperty Element.prototype.replaceChildren'
  ),
};

// these are read, the others count only when they are called (an object of ours may have a field called at)
const READ = /^(writable|readable)|BoxSize$|^adoptedStyleSheets$/;
// every violation in a script: [{ line, what }]
function script(code, target) {
  const out = [];
  const T = target === 'page' ? PAGE : NODE;
  const add = (n, what) => out.push({ line: n.loc ? n.loc.start.line : 1, what: what + ' (not in ' + T.name + ')' });
  // the newest grammar, so that the feature can be named
  let ast;
  try {
    ast = acorn.parse(code, {
      ecmaVersion: 'latest',
      sourceType: 'script',
      locations: true,
      allowHashBang: true,
      allowReturnOutsideFunction: true,
    });
  } catch (e) {
    return [{ line: (e.loc && e.loc.line) || 1, what: 'does not parse: ' + e.message }];
  }
  const text = n => code.slice(n.start, n.end).replace(/\s+/g, '');
  const mods = {}; // local name -> module, from const x = require('x') and const { a: b } = require('x')
  const declared = new Set();
  const declare = p => {
    if (!p) return;
    if (p.type === 'Identifier') declared.add(p.name);
    else if (p.type === 'ObjectPattern') p.properties.forEach(q => declare(q.value || q.argument));
    else if (p.type === 'ArrayPattern') p.elements.forEach(declare);
    else if (p.type === 'AssignmentPattern') declare(p.left);
    else if (p.type === 'RestElement') declare(p.argument);
  };
  const required = n =>
    n && n.type === 'CallExpression' && n.callee.name === 'require' && n.arguments[0] && typeof n.arguments[0].value === 'string'
      ? n.arguments[0].value.replace(/^node:/, '')
      : '';
  const each = (n, up, fn) => {
    fn(n, up);
    const next = up.concat(n);
    Object.keys(n).forEach(k => {
      const v = n[k];
      if (k === 'loc') return;
      if (Array.isArray(v)) v.forEach(x => x && x.type && each(x, next, fn));
      else if (v && typeof v.type === 'string') each(v, next, fn);
    });
  };
  each(ast, [], n => {
    if (n.type === 'VariableDeclarator') {
      declare(n.id);
      if (n.id.type === 'Identifier' && required(n.init)) mods[n.id.name] = required(n.init);
    }
    if (n.params) n.params.forEach(declare);
    if (n.id && /^(Function|Class)/.test(n.type)) declare(n.id);
    if (n.type === 'CatchClause') declare(n.param);
  });
  const has = (kind, name) => BOTH[kind].has(name) || T[kind].has(name);
  // behind a test of the same thing, or itself that test
  const guarded = (n, up) => {
    const me = text(n);
    const chain = up.concat(n);
    let k = up.length - 1;
    while (k >= 0 && (up[k].type === 'LogicalExpression' || up[k].operator === '!')) k--;
    const cond = k >= 0 && k < up.length - 1 && up[k].test === chain[k + 1];
    if (cond) return true;
    for (let i = up.length - 1; i >= 0; i--) {
      const p = up[i],
        child = chain[i + 1];
      if (p.type === 'UnaryExpression' && (p.operator === 'typeof' || p.operator === '!') && child === n) return true;
      const test = p.type === 'LogicalExpression' ? p.left : p.type === 'IfStatement' || p.type === 'ConditionalExpression' ? p.test : null;
      if (!test) continue;
      if (child === test) {
        if (child === n) return true;
      } else if (text(test).split(me).length > 1 && !/^\w/.test(text(test).split(me)[1])) return true;
    }
    return false;
  };
  const prop = (o, name) =>
    o && o.type === 'ObjectExpression' && o.properties.find(p => p.key && (p.key.name === name || p.key.value === name));
  each(ast, [], (n, up) => {
    const parent = up[up.length - 1] || {};
    // syntax
    if (n.type === 'ChainExpression') add(n, 'optional chaining ?.');
    if (n.type === 'LogicalExpression' && n.operator === '??') add(n, 'the ?? operator');
    if (n.type === 'AssignmentExpression' && /^(\?\?|\|\||&&)=$/.test(n.operator)) add(n, 'the ' + n.operator + ' operator');
    if (n.type === 'CatchClause' && !n.param && target !== 'page') add(n, 'catch without a name');
    if (n.type === 'ForOfStatement' && n.await) add(n, 'for await');
    if (/^Function|^ArrowFunction/.test(n.type) && n.async && n.generator) add(n, 'an async generator');
    if (n.type === 'ImportExpression' || (n.type === 'MetaProperty' && n.meta.name === 'import')) add(n, 'import()');
    if (/^(PropertyDefinition|PrivateIdentifier|StaticBlock)$/.test(n.type)) add(n, 'a class field');
    if (n.type === 'Literal' && n.bigint) add(n, 'a BigInt');
    if (n.type === 'Literal' && typeof n.raw === 'string' && /^\d[\d.a-fx]*_/i.test(n.raw)) add(n, 'a number with _');
    const re =
      n.type === 'Literal' && n.regex
        ? [n.regex.pattern, n.regex.flags]
        : /^(New|Call)Expression$/.test(n.type) && n.callee.name === 'RegExp' && n.arguments[0]
          ? [n.arguments[0].value, (n.arguments[1] || {}).value].map(x => (typeof x === 'string' ? x : ''))
          : null;
    if (re) {
      if (/[dv]/.test(re[1]) || (target !== 'page' && /s/.test(re[1]))) add(n, 'the regular expression flag ' + re[1]);
      if (target !== 'page' && /\(\?<[=!]/.test(re[0])) add(n, 'a lookbehind');
      if (target !== 'page' && /\(\?<[A-Za-z_$]/.test(re[0])) add(n, 'a named group');
      if (target !== 'page' && /u/.test(re[1]) && /\\p\{/i.test(re[0])) add(n, 'a unicode property escape');
    }
    // names
    if (n.type === 'Identifier' && has('globals', n.name) && !declared.has(n.name)) {
      const key =
        (parent.type === 'MemberExpression' && parent.property === n && !parent.computed) ||
        (parent.type === 'Property' && parent.key === n && !parent.shorthand);
      if (!key && !guarded(n, up)) add(n, 'the global ' + n.name);
    }
    if (n.type === 'MemberExpression') {
      const name = n.computed ? n.property.value : n.property.name;
      if (typeof name === 'string') {
        const objs = [text(n.object).replace(/^(window|global|self)\./, '')];
        const mod = (n.object.type === 'Identifier' && mods[n.object.name]) || required(n.object);
        if (mod) objs.push(mod);
        const st = objs.map(o => o + '.' + name).find(x => has('statics', x));
        const own = n.object.type === 'ThisExpression' || (mod && /^[./]/.test(mod));
        if (st && !guarded(n, up)) add(n, st);
        else if (
          !st &&
          !own &&
          has('methods', name) &&
          (READ.test(name) || parent.callee === n) &&
          !(parent.type === 'AssignmentExpression' && parent.left === n) &&
          !guarded(n, up)
        )
          add(n, '.' + name);
        if (/^(window|global|self)$/.test(n.object.name) && has('globals', name) && !guarded(n, up)) add(n, 'the global ' + name);
      }
    }
    if (n.type === 'VariableDeclarator' && n.id.type === 'ObjectPattern' && required(n.init))
      n.id.properties.forEach(p => {
        const st = p.key && required(n.init) + '.' + p.key.name;
        if (st && has('statics', st)) add(p, st);
      });
    if (n.type !== 'CallExpression' && n.type !== 'NewExpression') return;
    const a = n.arguments;
    if (target !== 'page') {
      if (
        n.callee.name === 'require' &&
        a[0] &&
        typeof a[0].value === 'string' &&
        NODE.modules.test(a[0].value) &&
        a[0].value !== 'perf_hooks'
      )
        add(n, "require('" + a[0].value + "')");
      const c = n.callee;
      if (c.type === 'MemberExpression') {
        const o = text(c.object),
          mod = mods[o] || required(c.object) || o,
          f = c.property.name;
        if (/^https?$/.test(mod) && /^(get|request)$/.test(f) && a.length > 1 && !/Function/.test(a[1].type)) {
          const cb = a.length === 2 && a[1].type === 'Identifier' && a[0].type !== 'Literal' && a[0].type !== 'TemplateLiteral';
          if (!cb) add(n, mod + '.' + f + '(address, options)');
        }
        if (mod === 'fs' && /^(mkdir|rmdir)(Sync)?$/.test(f) && a.some(x => prop(x, 'recursive'))) add(n, 'fs.' + f + ' recursive');
        if (mod === 'fs' && /^readdir(Sync)?$/.test(f) && a.some(x => prop(x, 'withFileTypes') || prop(x, 'recursive')))
          add(n, 'fs.' + f + ' withFileTypes or recursive');
        if (a.some(x => x.value === 'base64url')) add(n, 'the base64url encoding');
      }
    } else {
      a.forEach(x => {
        ['dateStyle', 'timeStyle', 'hourCycle', 'fractionalSecondDigits', 'dayPeriod'].forEach(k => {
          if (prop(x, k) && /toLocale|DateTimeFormat/.test(text(n.callee))) add(x, 'the date option ' + k);
        });
        if (/\.observe$/.test(text(n.callee)) && prop(x, 'box')) add(x, 'ResizeObserver options');
      });
    }
  });
  return out;
}

// [property, value, what]: a declaration that matches both is newer than Chromium 68
const CSS_NEW = [
  [/^inset(-|$)/, /./, 'inset'],
  [/^aspect-ratio$/, /./, 'aspect-ratio'],
  [/^(-webkit-)?backdrop-filter$/, /./, 'backdrop-filter'],
  [/^scrollbar-(gutter|width|color)$/, /./, 'scrollbar-gutter, -width, -color'],
  [
    /^(content-visibility|contain-intrinsic-.*|accent-color|container(-.*)?|text-wrap.*|text-underline-offset|text-decoration-thickness)$/,
    /./,
    '',
  ],
  [/^(translate|rotate|scale|offset-anchor|offset-position|view-transition-name|animation-timeline|animation-composition)$/, /./, ''],
  [/^(margin|padding|border)-(inline|block)$/, /./, 'a logical shorthand'],
  [/^(margin|padding)-(inline|block)-(start|end)$/, /./, 'a logical property'],
  [/^mask(-.*)?$/, /./, 'mask without -webkit-'],
  [/^(appearance|line-clamp)$/, /./, 'a property without -webkit-'],
  [/^overflow(-[xy])?$/, /\bclip\b/, 'overflow: clip'],
  [/^white-space$/, /break-spaces/, 'break-spaces'],
  [/./, /(^|[^-\w])(clamp|min|max|round|mod|abs|sign)\(/, 'clamp(), min() or max()'],
  [/./, /conic-gradient\(/, 'conic-gradient()'],
  [/./, /(^|[^-\w])(color-mix|color|oklch|oklab|lab|lch|hwb|light-dark|image-set)\(/, 'a newer colour or value function'],
  [/./, /(^|[^-\w])env\(/, 'env()'],
  [/./, /(^|[^-\w.#])\d*\.?\d+(d|s|l)v[hwib]\b|\d(cq[wh]|lh|rlh)\b/, 'a newer unit'],
];
// every violation in a style sheet
function css(code) {
  const out = [];
  const src = code
    .replace(/\/\*[\s\S]*?\*\//g, c => c.replace(/[^\n]/g, ' '))
    .replace(/"[^"\n]*"|'[^'\n]*'/g, s => s[0] + '_'.repeat(s.length - 2) + s[0]);
  const rules = [];
  const stack = [];
  const lineAt = i => src.slice(0, i).split('\n').length;
  let from = 0,
    depth = 0;
  const flush = i => {
    const raw = src.slice(from, i),
      at = from + (raw.length - raw.replace(/^\s+/, '').length),
      top = stack[stack.length - 1];
    const k = raw.indexOf(':');
    if (top && k > 0) top.decls.push({ p: raw.slice(0, k).trim().toLowerCase(), v: raw.slice(k + 1).trim(), line: lineAt(at) });
    from = i + 1;
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (depth > 0) continue;
    else if (c === ';') flush(i);
    else if (c === '{') {
      const raw = src.slice(from, i),
        r = { sel: raw.trim().replace(/\s+/g, ' '), line: lineAt(from + raw.length - raw.replace(/^\s+/, '').length), decls: [] };
      r.safe = stack.some(s => s.safe) || /^@supports/.test(r.sel);
      if (stack.length && !/^@/.test(stack[stack.length - 1].sel)) out.push({ line: r.line, what: 'a nested rule' });
      stack.push(r);
      rules.push(r);
      from = i + 1;
    } else if (c === '}') {
      flush(i);
      stack.pop();
    }
  }
  const display = {};
  rules.forEach(r =>
    r.decls.forEach(d => {
      if (d.p === 'display') r.sel.split(',').forEach(s => (display[s.trim()] = (display[s.trim()] || '') + ' ' + d.v));
    })
  );
  rules.forEach(r => {
    if (r.safe) return;
    if (/^@(layer|container|property|scope|starting-style|view-transition)/.test(r.sel))
      out.push({ line: r.line, what: r.sel.split(' ')[0] });
    const s =
      /:(is|where|has|focus-visible|placeholder-shown-x|modal|user-valid|user-invalid)\b|::(marker|part|view-transition)|:not\([^()]*[,\s>][^()]*\)/.exec(
        r.sel
      );
    if (s && r.sel[0] !== '@') out.push({ line: r.line, what: 'the selector ' + s[0] });
    r.decls.forEach((d, i) => {
      const old = r.decls.slice(0, i).some(e => e.p === d.p) || r.decls.some(e => e.p === '-webkit-' + d.p);
      CSS_NEW.forEach(x => {
        if (x[0].test(d.p) && x[1].test(d.v) && !old) out.push({ line: d.line, what: x[2] || d.p });
      });
      if (/^(row-|column-)?gap$/.test(d.p) && !/^0(px)?$/.test(d.v)) {
        const own = r.decls.filter(e => e.p === 'display').map(e => e.v);
        const how = own.length
          ? own.join(' ')
          : r.sel
              .split(',')
              .map(s => display[s.trim()] || '')
              .join(' ');
        if (!/grid/.test(how) && !r.decls.some(e => /^(grid-template|columns|column-count)/.test(e.p)))
          out.push({ line: d.line, what: 'gap outside a grid (flex ignores it)' });
      }
    });
  });
  return out.map(o => ({ line: o.line, what: o.what + ' (not in Chromium 68)' }));
}

// the scripts and styles of a page, at the lines they have in it
function page(html) {
  let out = [];
  html.replace(/<(script|style)\b([^>]*)>([\s\S]*?)<\/\1>/g, (all, tag, attrs, body, at) => {
    if (/application\/json/.test(attrs)) return;
    const before = html.slice(0, at + all.indexOf('>') + 1).split('\n').length - 1;
    out = out.concat((tag === 'style' ? css(body) : script(body, 'page')).map(o => ({ line: o.line + before, what: o.what })));
  });
  return out;
}

function files(dir, ext) {
  const d = path.join(root, dir);
  if (!fs.existsSync(d)) return [];
  return fs
    .readdirSync(d)
    .filter(f => f.endsWith(ext))
    .map(f => dir + '/' + f);
}
// every shipped file: ["file:line  what"]
function shipped() {
  const out = [];
  const read = f => fs.readFileSync(path.join(root, f), 'utf8');
  const add = (f, list) => list.forEach(o => out.push(f + ':' + o.line + '  ' + o.what));
  files('helper', '.js')
    .concat(files('scripts', 'jtool.js'))
    .forEach(f => add(f, script(read(f), 'node')));
  // node -e '...' in the shell scripts
  fs.readdirSync(path.join(root, 'scripts')).forEach(f => {
    const s = read('scripts/' + f);
    s.replace(/\s-e\s+'([^']*)'/g, (all, body, at) => {
      if (!/\b(require|process|JSON)\b/.test(body)) return;
      const before = s.slice(0, at).split('\n').length - 1;
      add(
        'scripts/' + f,
        script(body, 'node').map(o => ({ line: o.line + before, what: o.what }))
      );
    });
  });
  ['app/src', 'manager/src'].forEach(d => {
    files(d + '/js', '.js').forEach(f => add(f, script(read(f), 'page')));
    files(d + '/css', '.css').forEach(f => add(f, css(read(f))));
  });
  ['picker/app/index.html', 'notify/app/index.html'].forEach(f => add(f, page(read(f))));
  // these only refine it: an older phone leaves them out and the page still works
  // this one is opened on a phone: env() (Chromium 69, Safari 11.1) is only the room for its home bar
  add(
    'helper/livepage.js (as served)',
    page(require('../helper/livepage').html('en')).filter(
      o => !/^(env\(\)|clamp\(\)|the selector :focus-visible|content-visibility|contain-intrinsic-size|gap outside)/.test(o.what)
    )
  );
  return out;
}

module.exports = { script, css, page, shipped };
if (require.main === module) {
  const bad = shipped();
  if (bad.length) console.log(bad.join('\n'));
  process.exit(bad.length ? 1 : 0);
}
