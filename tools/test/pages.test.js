// The pages that run on the TV (launcher, manager, picker, notification card): nothing newer than Chromium 68 (webOS 5), and fixes that
// must not come back.
const fs = require('fs'),
  path = require('path'),
  vm = require('vm');
const { root, ok, run } = require('./lib');

run(async () => {
  const pages = ['app', 'manager/app', 'picker/app', 'notify/app'].map(d => path.join(root, d, 'index.html'));
  const rules = [
    [/\?\?|\?\.[A-Za-z_\[(]/, 'optional chaining or ??'],
    [/\|\|=|&&=/, 'logical assignment'],
    [
      /\.(flat|flatMap|matchAll|replaceAll|findLast)\(|\.at\(-?\d|\bObject\.fromEntries\b|\bPromise\.(allSettled|any)\b|\bglobalThis\b|\bstructuredClone\b|\bAbortSignal\.timeout\b/,
      'a function newer than Chromium 68',
    ],
    [
      /\baspect-ratio\s*:|:is\(|:where\(|:has\(|\binset\s*:|:focus-visible|\bcontainer-type|color-mix\(|\b\d+d?v?[sd]vh\b|@layer\b/,
      'CSS newer than Chromium 68',
    ],
  ];
  const bad = [];
  for (const f of pages)
    fs.readFileSync(f, 'utf8')
      .split('\n')
      .forEach((line, i) => {
        for (const r of rules) if (r[0].test(line)) bad.push(path.relative(root, f) + ':' + (i + 1) + ' ' + r[1]);
      });
  ok(!bad.length, 'the pages use nothing newer than Chromium 68' + (bad.length ? ':\n  ' + bad.join('\n  ') : ''));
  // the scripts must be ES5: Chromium 68 knows most of ES2015, but a slip there is a page that stays blank on webOS 5 only
  const acorn = require(path.join(root, 'tools', 'vendor', 'acorn.js'));
  for (const f of pages) {
    const html = fs.readFileSync(f, 'utf8'),
      re = /<script>([\s\S]*?)<\/script>/g;
    let m,
      err = '';
    while ((m = re.exec(html))) {
      try {
        acorn.parse(m[1], { ecmaVersion: 5 });
      } catch (e) {
        err = e.message;
      }
    }
    ok(!err, 'the script of ' + path.relative(root, f) + ' is ES5' + (err ? ': ' + err : ''));
  }
  // flex "gap" is ignored before Chromium 84, and the script that once added the spacing after each redraw made lists jump and left old
  // text behind on webOS 5 (issues 4, 8, 13): flex children are spaced with sibling margins
  const gapBad = [];
  for (const f of pages) {
    const t = fs.readFileSync(f, 'utf8'),
      re = /([^{}]+)\{([^{}]*)\}/g;
    let m;
    while ((m = re.exec(t))) {
      if (/display:\s*(inline-)?flex/.test(m[2]) && /(^|[;\s])(row-|column-)?gap\s*:/.test(m[2]))
        gapBad.push(path.relative(root, f) + ': ' + m[1].trim().split('\n').pop());
    }
  }
  ok(!gapBad.length, 'no flex container uses gap (a sibling margin instead)' + (gapBad.length ? ':\n  ' + gapBad.join('\n  ') : ''));
  ok(
    !fs.existsSync(path.join(root, 'shared', 'flexgap.js')) && !/flexgap/.test(fs.readFileSync(path.join(root, 'ipk', 'build.py'), 'utf8')),
    'no script adds the spacing after a redraw'
  );
  ok(
    !/\.tile\.f\s*\{[^}]*outline/.test(fs.readFileSync(path.join(root, 'app', 'index.html'), 'utf8')) &&
      /\.tile\.f::before\s*\{[^}]*border-radius:/.test(fs.readFileSync(path.join(root, 'app', 'index.html'), 'utf8')) &&
      /\.tile\.fill \.face\s*\{\s*overflow:\s*hidden/.test(fs.readFileSync(path.join(root, 'app', 'index.html'), 'utf8')) &&
      !/\.tile\.fill\s*\{[^}]*overflow/.test(fs.readFileSync(path.join(root, 'app', 'index.html'), 'utf8')),
    'the focus ring has its own rounded corners (an outline is a rectangle before Chromium 94); a picture is cropped by its face, never the tile and its ring'
  );
  const built = require(path.join(root, 'tools', 'build-pages.js'));
  for (const p of built.PAGES)
    ok(
      built.build(p[0]) === fs.readFileSync(path.join(root, p[1]), 'utf8'),
      p[1] + ' is built from ' + p[0] + ' (run: node tools/build-pages.js)'
    );
  // a long device name (HDMI-CEC) is the second line of a chip in the Inputs picker: the line could not shrink, so it was painted outside the
  // card, over the next ones (issue 19). It wraps onto a second line now, ends in an ellipsis there when that is not enough, and the card
  // reserves the two lines so every card's icon and port sit at the same height.
  const pickerPage = fs.readFileSync(path.join(root, 'picker', 'app', 'index.html'), 'utf8'),
    cssRule = (css, sel) => (css.match(new RegExp(sel.replace(/\./g, '\\.') + '\\s*\\{([^}]*)\\}')) || [])[1] || '',
    chipSt = cssRule(pickerPage, '.chip .st'),
    chipTx = cssRule(pickerPage, '.chip .tx');
  ok(
    /-webkit-line-clamp:\s*2/.test(chipSt) &&
      /overflow:\s*hidden/.test(chipSt) &&
      /min-height:\s*2\.4em/.test(chipSt) &&
      !/white-space:\s*nowrap/.test(chipSt) &&
      /text-align:\s*center/.test(chipSt) &&
      /width:\s*100%/.test(chipTx) &&
      /overflow:\s*hidden/.test(cssRule(pickerPage, '.chip')),
    'a long input name stays inside its card in the Inputs picker, on two lines'
  );
  // the favourite star and the menus' right-hand text both had the class st: the star's width squeezed the menu text into a column
  const launcher = fs.readFileSync(path.join(root, 'app', 'index.html'), 'utf8');
  ok(
    !/(^|\n)\s*\.st\s*\{/.test(launcher) && /svg\.st\s*\{\s*width:\s*26px/.test(launcher),
    "the favourite star is styled as svg.st, so the menu's .st text keeps its natural width"
  );
  // the drawn icons (Icon and name) exist twice: in the launcher and in the Input key's picker, which is a page of its own
  const calm = {};
  vm.runInNewContext(
    fs.readFileSync(path.join(root, 'app', 'src', 'js', 'calm.js'), 'utf8'),
    Object.assign(calm, { TXL: {}, $: () => null, document: { addEventListener() {} }, setInterval() {}, window: {} })
  );
  const glLine = /\nvar GL=(\{.*\});\n/.exec(fs.readFileSync(path.join(root, 'picker', 'app', 'index.html'), 'utf8'));
  const GL = glLine ? JSON.parse(glLine[1]) : {};
  const names = Object.keys(calm.GLYPHS || {});
  ok(
    names.length >= 7 &&
      names.join() === Object.keys(GL).join() &&
      names.every(k => GL[k] === calm.GLYPHS[k].svg) &&
      names.every(k => new RegExp('\\.gl-' + k + '\\{').test(fs.readFileSync(path.join(root, 'picker', 'app', 'index.html'), 'utf8'))),
    'the picker draws the same icons as the launcher (calm.js GLYPHS), each with its background'
  );
  // The Theme page of the manager: the native Home has its own designs, so the page must not promise that it shows the one chosen here
  const manager = fs.readFileSync(path.join(root, 'manager', 'app', 'index.html'), 'utf8'),
    themePage = chooser => {
      const page = { st: { home: { chooser } }, said: [], banner() {}, themeCall: (a, b, text) => page.said.push(text) };
      const from = manager.indexOf('function ownDesigns()');
      vm.runInNewContext(manager.slice(from, manager.indexOf('function themeCall(', from)) + "setTheme({ id: 'lin', name: 'Lin' });", page);
      return page.themeText() + ' ' + page.said;
    };
  ok(
    /Customise > Style.*only until.*Lin chosen/.test(themePage('com.cleanyourtv.calm.native')) &&
      !/next time you open Home|Open Home to see it/.test(themePage('com.cleanyourtv.calm.native')) &&
      /textContent = themeText\(\)/.test(manager),
    'with the native Home chosen the Theme page says where its designs are'
  );
  ok(
    ['', 'com.cleanyourtv.calm'].every(id => /next time you open Home\. Lin applied/.test(themePage(id))),
    'and nothing changes there with another Home'
  );
  // The picker's own words, in every language it speaks
  const cut = (from, to) => pickerPage.slice(pickerPage.indexOf(from), pickerPage.indexOf(to, pickerPage.indexOf(from)));
  const wordsOf = locale => {
    const page = { window: {}, navigator: { language: locale } };
    const parts = [
      cut('var TX=', 'var GL='),
      cut('var EN=', 'function $('),
      cut('var EQ=', 'function modeName'),
      cut('var switchText=', 'function stopSwitch'),
    ];
    vm.runInNewContext(parts.join('\n') + '\nvar all=Object.keys(EN).concat(Object.keys(EQ));var said=all.map(t).concat(labels);', page);
    return page;
  };
  const wordless = [];
  for (const l of ['fr', 'de', 'nl', 'es']) {
    const page = wordsOf(l),
      own = Object.assign({}, page.TX[l], page.TQ[l]);
    for (const k of page.all) if (!own[k]) wordless.push(l + ' ' + k);
    for (const k of Object.keys(page.MODES.en)) if (!page.MODES[l][k]) wordless.push(l + ' ' + k);
    if (page.labels.length !== page.switchText.en.length) wordless.push(l + ' Switch');
  }
  ok(!wordless.length, 'every text of the picker is translated' + (wordless.length ? ': ' + wordless.join(', ') : ''));
  ok(
    ['fr Accueil', 'de Home', 'nl Home', 'es Inicio'].every(x => wordsOf(x.slice(0, 2)).labels[5] === x.slice(3)),
    'Home has one name in each language, as in the native Home'
  );
  ok(
    /ß/.test(wordsOf('de-DE').said) && !/ß/.test(wordsOf('de-CH').said) && !/ß/.test(wordsOf('de-LI').said),
    'German is written without ß in Switzerland and Liechtenstein'
  );
  ok(
    wordsOf('en-US').MODES.en.personalized === 'Personalized' && wordsOf('en-GB').MODES.en.personalized === 'Personalised',
    'American English has its own spelling'
  );
  let scans = 0;
  const find = calm.findApp;
  calm.findApp = (re, except) => {
    scans++;
    return find(re, except);
  };
  calm.apps = [{ id: 'one', title: 'Films' }];
  ok(calm.iptvId() === '' && calm.iptvId() === '' && scans === 1, 'an empty name lookup is cached too');
  calm.apps = [{ id: 'two', title: 'IPTV Player' }];
  ok(calm.iptvId() === 'two' && calm.iptvId() === 'two' && scans === 2, 'one name scan per catalogue');
  calm.apps = [];
  ok(calm.iptvId() === '' && scans === 3, 'removing an app invalidates the cached match');
  const loads = [];
  let ms = 0;
  const layout = {
    api() {
      return new Promise(resolve => loads.push(resolve));
    },
    clearTimeout() {},
    performance: { now: () => ms },
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'app', 'src', 'js', 'layout.js'), 'utf8'), layout);
  layout.load(true);
  layout.load(true);
  ok(loads.length === 1, 'overlapping Home events share one pending refresh');
  layout.load();
  ok(loads.length === 2, 'an explicit settings change always refreshes Home');
  ms = 250;
  layout.load(true);
  ok(loads.length === 3, 'an old request cannot block the next return to Home');
  let stale = 0;
  layout.refreshInputs = () => stale++;
  loads[0]({});
  loads[1]({});
  await Promise.resolve();
  await Promise.resolve();
  ok(stale === 0 && layout.loadPending, 'late responses leave the current refresh alone');
  // The real cached startup path, followed by unchanged and changed service responses.
  const calls = [],
    renders = [],
    marks = [];
  const fresh = { apps: [{ id: 'demo', title: 'Demo', icon: 'demo.png' }], config: { dock: ['demo'] }, switchAvailable: true };
  const first = {
    standalone: false,
    localStorage: {
      getItem: () =>
        JSON.stringify({ apps: fresh.apps.concat([{ id: '__hdmi', title: 'HDMI' }]), cfg: fresh.config, switchAvailable: true }),
    },
    CACHE_KEY: 'cache',
    VERSION: 'test',
    lastSig: '',
    perfReady: false,
    performance: { now: () => 2 },
    api(route) {
      if (route === '/api/apps') return new Promise(resolve => calls.push(resolve));
      return Promise.resolve({});
    },
    applyTheme() {},
    liveOn: () => false,
    wantInputs() {},
    refreshWeather() {},
    refreshInputs() {},
    phoneListen() {},
    retryTileIcons() {},
    clearTimeout() {},
    setTimeout() {},
    store() {},
    toast() {},
    perfMark: m => marks.push(m),
  };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'app', 'src', 'js', 'layout.js'), 'utf8'), first);
  first.rebuild = () => renders.push(first.apps[0].title);
  vm.runInNewContext(fs.readFileSync(path.join(root, 'app', 'src', 'js', 'start.js'), 'utf8'), first);
  calls.shift()(fresh);
  await Promise.resolve();
  ok(
    renders.length === 1 && first.perfReady && marks.some(m => /reused layout/.test(m)),
    'warm layout becomes ready without a second render'
  );
  first.load();
  calls.shift()(Object.assign({}, fresh, { apps: [{ id: 'demo', title: 'Changed' }] }));
  await Promise.resolve();
  ok(renders.join(',') === 'Demo,Changed', 'a changed app invalidates the saved layout');
  first.load();
  calls.shift()(Object.assign({}, fresh, { switchAvailable: false }));
  await Promise.resolve();
  ok(renders.length === 3 && !first.switchAvailable, 'a changed toolbar is applied');
  const svc = require(path.join(root, 'helper', 'apps.js'));
  const src = fs.readFileSync(path.join(root, 'helper', 'homeconfig.js'), 'utf8');
  const kept = (/const GLYPHS = (\[[^\]]*\]);/.exec(src) || [])[1] || '[]';
  ok(
    svc && JSON.stringify(JSON.parse(kept.replace(/'/g, '"')).filter(Boolean).sort()) === JSON.stringify(names.slice().sort()),
    'the service keeps exactly the icons the launcher draws'
  );
});
