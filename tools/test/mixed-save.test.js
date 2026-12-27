// A paired editor commits a profile and three settings owned by the service.
const fs = require('fs'),
  path = require('path');
const { ok, run, req, memoryConfig, tmp } = require('./lib');
run(async () => {
  process.env.CALMTV_NATIVE_INFO = path.join(tmp, 'native.json');
  const config = memoryConfig({ options: { liveTv: true, debloat: false } });
  let buttons = { 435: 'film' },
    presses = { 435: { double: 'news' } },
    fault = '',
    failUndo = false,
    writes = 0;
  const changed = group => {
    writes++;
    if (fault === group) {
      fault = '';
      throw new Error('fixture error');
    }
  };
  const parts = {
    manager: {
      setOptions: async o => {
        if (failUndo && o.liveTv) throw new Error('cannot undo');
        config.update('fixture', c => {
          c.options.liveTv = o.liveTv;
        });
        changed('liveTv');
      },
    },
    inputkey: {
      buttons: () => buttons,
      presses: () => presses,
      setButtons: b => {
        buttons = b;
        changed('buttons');
      },
      setPresses: p => {
        presses = p;
        changed('presses');
      },
    },
  };
  const ctx = { config, feature: n => parts[n], now: () => 1700000000000 };
  parts.native = req('native').create(ctx);
  const backup = req('backup').create(ctx),
    editor = backup.editor;
  parts.native.edit({ theme: { id: 'lin', accent: '' }, future: 42 });
  const edit = parts.native.edit;
  parts.native.edit = c => {
    const reply = edit(c);
    changed('profile');
    return reply;
  };
  const start = editor.current().raw,
    base = editor.current().config;
  const next = Object.assign({}, base, {
    theme: { id: 'verre', accent: '' },
    liveTv: false,
    buttons: { 435: 'news' },
    presses: { 435: { long: 'film' } },
  });
  const send = change => backup.save({ base, config: Object.assign({}, next, change) }, 'fixture');
  const same = req('editor').same;
  for (const bad of [
    { buttons: { 999: 'film' } },
    { presses: { 435: { long: 'bad id' } } },
    { liveTv: 'yes' },
    { theme: { id: '../other' } },
  ]) {
    const r = await send(bad);
    ok(r.error && !writes && !backup.list().length, 'invalid group stops before a snapshot or a change');
  }
  const original = fs.writeFileSync;
  fs.writeFileSync = (f, ...args) => {
    if (typeof f === 'number' || String(f).includes('/copies/')) throw new Error('no room');
    return original(f, ...args);
  };
  let r;
  try {
    r = await send();
  } finally {
    fs.writeFileSync = original;
  }
  ok(r.error === 'copy' && !writes && same(editor.current().raw, start), 'a regular mixed save requires a good copy');
  for (const group of ['liveTv', 'buttons', 'presses', 'profile']) {
    fault = group;
    r = await send();
    ok(r.error === 'reverted' && same(editor.current().raw, start) && !fault, 'reverted after ' + group);
    const saved = backup.list()[0];
    const data = JSON.parse(fs.readFileSync(path.join(process.env.CALMTV_DIR, 'native/copies', saved.id + '.json'), 'utf8'));
    ok(same(data.config, start), 'the exact pre-change copy is available after ' + group);
  }
  fault = 'presses';
  failUndo = true;
  r = await send();
  ok(
    r.error === 'partial' && same(r.remaining, ['liveTv']) && r.copy === backup.list()[0].id,
    'a failed rollback names only the setting still changed and its recovery copy'
  );
  failUndo = false;
  r = await backup.back(r.copy);
  ok(r.ok && same(editor.current().raw, start), 'the reported copy recovers the remaining setting');
  r = await send();
  ok(
    r.ok &&
      !config.options().liveTv &&
      !config.options().debloat &&
      buttons[435] === 'news' &&
      presses[435].long === 'film' &&
      editor.current().raw.future === 42,
    'a clean retry commits the desired groups'
  );
  // Use the real remapping history. An attempted change and its rollback must be invisible to Undo.
  config.update('fixture', c => {
    c.remap = { 435: 'film' };
    c.presses = { 435: { double: 'news' } };
  });
  ctx.inputhook = { cleanRemap: req('inputhook').cleanRemap, ensure() {} };
  ctx.profile = { get: () => ({}) };
  const input = (parts.inputkey = req('inputkey').create(ctx));
  const change = () => {
    const base = editor.current().config;
    return backup.save(
      { base, config: Object.assign({}, base, { clock: '12', buttons: { 435: 'news' }, presses: { 435: { long: 'film' } } }) },
      'fixture'
    );
  };
  fault = 'profile';
  r = await change();
  ok(
    r.error === 'reverted' && !input.undoable() && input.buttons()[435] === 'film' && input.presses()[435].double === 'news',
    'a rolled back save leaves no remote undo entries'
  );
  r = await change();
  ok(
    r.ok &&
      input.undoable() === 1 &&
      input.undo() &&
      !input.undoable() &&
      input.buttons()[435] === 'film' &&
      input.presses()[435].double === 'news',
    'one undo restores both remote groups after a successful save'
  );
});
