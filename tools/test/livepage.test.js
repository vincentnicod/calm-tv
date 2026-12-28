// The page a phone shows while Live TV is set up (helper/livepage.js), without a browser: its script parses, every language has every sentence,
// labels belong to fields, and no name of a category or text of the page is read as HTML.
const vm = require('vm');
const { ok, req, run } = require('./lib');
const page = req('livepage');

run(async () => {
  const LONG = Object.keys(page.T).filter(k => / /.test(k));
  for (const k of Object.keys(page.T)) {
    const row = page.T[k];
    ok(row.length === page.LANGS.length, 'every language is there: ' + k);
    ok(
      row.every((x, i) => x || (i === 0 && LONG.indexOf(k) >= 0)),
      'and none is empty: ' + k
    );
  }
  for (const l of page.LANGS) {
    const h = page.html(l + '-XX,en;q=0.5'),
      script = h.match(/<script>([\s\S]*)<\/script>/)[1];
    let bad = '';
    try {
      new vm.Script(script);
    } catch (e) {
      bad = e.message;
    }
    ok(!bad, l + ': the script parses ' + bad);
    ok(h.indexOf('<html lang=' + l + '>') > 0 && !/undefined|\[object/.test(h.split('<script>')[0]), l + ': the page is in its language');
    ok(!/<\//.test(script), l + ': nothing in the script can end it');
    const ids = (h.match(/ id=[\w-]+/g) || []).map(x => x.slice(4));
    ok(new Set(ids).size === ids.length, l + ': ids are used once');
    ok(
      (script.match(/\$\('[\w-]+'\)/g) || []).every(x => ids.indexOf(x.slice(3, -2)) >= 0),
      l + ': every element the script uses exists'
    );
    ok(
      ['code', 'server', 'user', 'pass', 'link', 'epg'].every(x => h.indexOf('<label for=' + x + '>') > 0 && ids.indexOf(x) >= 0),
      l + ': every field has its label'
    );
    ok(
      (script.match(/\bt\('[^']+'\)/g) || []).every(x => page.T[x.slice(3, -2)]),
      l + ': every sentence the script asks for exists'
    );
  }
  const h = page.html('en');
  ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(h), 'names from a provider are only ever written as text');
  ok(!/localStorage|sessionStorage|document\.cookie|indexedDB/.test(h), 'nothing is kept in the browser');
  ok(
    !/ name=(server|user|pass|link|code)\b/.test(h) && /<form [^>]*method=post/.test(h),
    'and a form without its script cannot put the login in the address'
  );
  ok(page.html('"><script>alert(1)</script>') === h, 'a language that is not one gives the English page');
});
