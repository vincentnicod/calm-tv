// Drive Find through the public API with a minimal document. No TV, service, timers or external libraries.
const vm = require('vm'),
  fs = require('fs'),
  path = require('path');
const { root, ok, run } = require('./lib');
const source = file => fs.readFileSync(path.join(root, 'app/src/js', file + '.js'), 'utf8');
function element() {
  const children = [];
  let value = '';
  return {
    children,
    classList: {
      add() {
        this.active = true;
      },
      remove() {
        this.active = false;
      },
    },
    setAttribute(k, v) {
      this[k] = v;
    },
    appendChild(n) {
      children.push(n);
      n.remove = () => children.splice(children.indexOf(n), 1);
    },
    set textContent(s) {
      value = s;
      children.length = 0;
    },
    get textContent() {
      return value + children.map(n => n.textContent).join('');
    },
  };
}
function fixture(storage, lang) {
  const body = element(),
    launches = [],
    ports = [],
    env = {
      launches,
      ports,
      document: { body, createElement: element },
      TXL: {},
      t: k => (env.TXL[lang] || {})[k] || k,
      svg: k => k,
      localStorage: storage,
      lastKey: 0,
      usage: { music: 7 },
      apps: [
        { id: 'video', title: 'YouTube AdFree' },
        { id: 'music', title: 'Musique + Radio' },
        { id: 'two', title: '2.0 / Alpha' },
        { id: 'a', title: 'Bär' },
        { id: 'b', title: 'Bär 2' },
        { id: 'c', title: 'Bär 3' },
        { id: 'd', title: 'Bär 4' },
        { id: 'e', title: 'Bär 5' },
        { id: 'f', title: 'Bär 6' },
        { id: 'hdmi2', title: 'Décodeur', input: 2 },
        { id: 'hidden', title: 'Secret hidden' },
        { id: 'os', title: 'Secret OS', sys: true },
        { id: 'com.webos.app.home', title: 'Secret Home' },
        { id: 'com.cleanyourtv.manager', title: 'Secret Manager' },
        { id: '__live', title: 'Secret live' },
        { id: 'invalid id', title: 'Secret invalid' },
      ],
      inputs: [
        { appId: 'hdmi2', port: 2, label: 'Décodeur' },
        { appId: 'hdmi3', port: 3, label: 'HDMI 3' },
        { appId: 'console', port: 4, label: 'Console' },
      ],
      look: a => ({ label: a.id === 'video' ? 'YouTube' : a.title }),
      devName: d => d.label,
      isHidden: id => id === 'hidden',
      rememberInput: port => ports.push(port),
      launch: id => launches.push(id),
    };
  vm.runInNewContext(source('theme') + '\n' + source('find'), env);
  const all = n => [n].concat(...n.children.map(all)),
    by = cls => all(body).filter(n => n.className === cls),
    keys = () => by('cf-key').map(n => n.textContent),
    hit = k =>
      by('cf-key')
        .find(n => n.textContent === k)
        .onclick(),
    selected = () =>
      all(body)
        .filter(n => n.classList.active)
        .map(n => n.textContent)
        .join('|'),
    labels = () =>
      by('cf-name')
        .map(n => n.textContent)
        .join('|');
  return { env, by, keys, hit, selected, labels, f: env.CalmFind };
}
run(async () => {
  const values = {},
    storage = {
      getItem: k => values[k],
      setItem: (k, v) => {
        values[k] = v;
      },
    };
  const { env, by, keys, hit, selected, labels, f } = fixture(storage, 'en');
  ok(!f.active() && !f.key(13) && !f.wheel(1), 'closed Find leaves the remote alone');
  f.open();
  ok(
    f.active() && selected() === 'Q' && keys().join('').startsWith('1234567890QWERTZUIOPÜASDFGHJKLÖÄYXCVBNM') && !keys().includes("'"),
    'default QWERTZ, umlauts, digits and no apostrophe'
  );
  ok(labels().split('|')[0] === 'Musique + Radio' && by('cf-result').length === 5, 'suggestions favour usage and render only one page');
  f.key(40);
  f.key(40);
  f.key(40);
  f.key(13);
  ok(
    selected() === 'QWERTY ⇄' && keys().join('').includes('QWERTYUIOPASDFGHJKLZXCVBNM') && !keys().includes("'"),
    'layout change preserves key focus and offers QWERTY'
  );
  const again = fixture(storage, 'de');
  again.f.open();
  ok(
    again.keys().includes('QWERTY ⇄') && again.keys().includes('Leertaste') && again.env.TXL.de.Find === 'Suchen',
    'layout persists across page loads and text follows the language'
  );
  hit('QWERTY ⇄');
  hit('B');
  hit('Ä');
  hit('R');
  ok(
    selected() === 'R' && labels().split('|')[0] === 'Bär' && !env.launches.length,
    'pointer input matches umlauts and keeps typing focus'
  );
  hit('Space');
  hit('2');
  const backspace = by('cf-key').find(n => n['aria-label'] === 'Delete letter');
  ok(
    backspace && /<svg /.test(backspace.innerHTML) && /currentColor/.test(backspace.innerHTML),
    'backspace uses a visible, labelled icon independent of TV fonts'
  );
  backspace.onclick();
  ok(by('cf-text')[0].textContent === 'BÄR ', 'space, digit, and backspace keys');
  hit('Clear search');
  ok(!by('cf-text')[0].textContent, 'clear erases search text');
  f.open('bar');
  for (let i = 0; i < 6; i++) f.wheel(1);
  ok(selected() === 'Bär 6' && labels().split('|').length === 5, 'wheel scrolls to matches past the first page');
  f.key(37);
  ok(selected() === 'Clear search', 'Left returns to the previous keyboard key');
  f.key(39);
  f.key(38);
  ok(selected() === 'Bär', 'Right returns to results, Up reaches their first page');
  f.open('secret');
  ok(!labels() && by('cf-empty').length === 1, 'hidden, system, internal and invalid entries are excluded');
  [
    'org.webosbrew.hbchannel',
    'org.webosbrew.safeupdate',
    'org.webosbrew.appupdateblocker',
    'com.webos.app.devmode',
    'com.palm.app.settings',
    'com.lge.shell',
    'org.webosports.terminal',
    'another.shell',
    'osutility',
  ].forEach(id => env.apps.push({ id, title: 'Sensitive', systemApp: id === 'osutility' }));
  f.open('sensitive', true);
  ok(f.active() && !env.launches.length && !labels(), 'phone requests cannot open management or operating system apps');
  env.inputs.push(
    { appId: 'com.webos.app.hdmi1', port: 1, label: 'Disc player', hdmiPlugIn: true },
    { appId: 'com.webos.app.hdmi5', port: 5, label: 'Unplugged', hdmiPlugIn: false }
  );
  f.open('disc');
  ok(labels() === 'Disc player', 'named LG HDMI input is eligible');
  f.open('unplugged', true);
  ok(!labels() && !env.launches.length, 'disconnected inputs do not launch');
  f.open('hdmi');
  ok(by('cf-result').length === 3, 'named HDMI devices only, no duplicate pinned input');
  f.open('decodeur');
  ok(!env.launches.length && labels() === 'Décodeur', 'phone typing only focuses the matching input');
  f.key(13);
  ok(!f.active() && env.launches.join() === 'hdmi2' && env.ports.join() === '2', 'explicit OK opens a remembered input once');
  f.open('adfree');
  ok(labels() === 'YouTube', 'a renamed app remains searchable by original title');
  f.open('musique.radio', true);
  ok(!f.active() && env.launches[1] === 'music', 'explicit phone action opens a valid punctuation-folded match');
  f.open('...', true);
  f.open('does not exist', true);
  ok(env.launches.length === 2 && f.active(), 'empty and unmatched submissions never launch');
  f.open();
  f.key(50);
  f.key(96);
  f.key(8, { key: 'Backspace' });
  f.key(48);
  ok(selected() === '2.0 / Alpha' && by('cf-text')[0].textContent === '20', 'remote and numpad digits type, keyboard Backspace edits');
  f.open('bar');
  env.apps = env.apps.filter(a => a.id !== 'a');
  f.key(13);
  ok(env.launches.length === 2 && !labels().split('|').includes('Bär'), 'an app removed just before OK cannot launch a different one');
  f.open('bar');
  env.apps = env.apps.filter(a => a.id !== 'b');
  f.refresh();
  ok(selected() === 'Q', 'focus falls back to keyboard if the selected item disappears');
  f.open('<b>hi</b>' + 'x'.repeat(100));
  ok(by('cf-text')[0].textContent.length === 64 && !by('cf-text')[0].innerHTML, 'untrusted query is bounded plain text');
  ok(!f.key(175) && f.key(461) && !f.active() && !by('cf').length, 'system keys pass through and Back clears the overlay');
  ok(Object.keys(values).length === 1 && Object.values(values)[0] === 'QWERTZ', 'only the layout was saved');
});
