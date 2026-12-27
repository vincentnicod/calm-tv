// The person's own pictures (helper/gallery.js): what is taken, what is cut out of a file, the limit, and Home's setting for them.
const fs = require('fs'),
  path = require('path');
const { ok, run, call, req, memoryConfig, root } = require('./lib');
const photo = name => fs.readFileSync(path.join(root, 'app', name + '.jpg'));
const segment = (m, text) => {
  const b = Buffer.from(text, 'latin1'),
    h = Buffer.alloc(4);
  h[0] = 0xff;
  h[1] = m;
  h.writeUInt16BE(b.length + 2, 2);
  return Buffer.concat([h, b]);
};
run(async () => {
  const gallery = req('gallery');
  const base = photo('scene-lin'),
    whole = Buffer.concat([
      base.slice(0, 2),
      segment(0xe1, 'Exif\0\0GPS 46.2 N made-up-place'),
      segment(0xe1, 'http://ns.adobe.com/xap/1.0/\0<xmp>made-up-name</xmp>'),
      segment(0xe2, 'ICC_PROFILE\0made-up-camera'),
      segment(0xed, 'Photoshop 3.0\0made-up-caption'),
      segment(0xfe, 'made-up-comment'),
      base.slice(2),
      Buffer.from('made-up-second-picture-after-the-end'),
    ]);
  const b = gallery.plain(whole);
  ok(b && !/made-up|Exif|adobe/.test(b.toString('latin1')), 'place, name, camera, comment and whatever follows the picture are cut out');
  ok(gallery.plain(b).equals(b) && b.slice(-2).equals(Buffer.from([0xff, 0xd9])), 'what is left is a whole picture');
  ok(b.length > base.length - 700 && b.length < base.length + 30, 'and nothing of the drawing is lost');
  const wide = (w, h) => {
    const c = Buffer.from(b);
    for (let i = 2; ; i += 2 + c.readUInt16BE(i + 2))
      if (c[i + 1] === 0xc0 || c[i + 1] === 0xc2) {
        c.writeUInt16BE(h, i + 5);
        c.writeUInt16BE(w, i + 7);
        return c;
      }
  };
  ok(
    gallery.plain(wide(1280, 720)) &&
      !gallery.plain(wide(1920, 1200)) &&
      !gallery.plain(wide(16000, 9000)) &&
      !gallery.plain(wide(160, 90)),
    'only 16:9 and of a useful size'
  );
  let harmless = true;
  for (let i = 0; i < 400; i++) {
    const c = Buffer.from(b.slice(0, 3000 + i));
    c[(i * 7919) % c.length] = i & 255;
    try {
      const r = gallery.plain(c);
      if (r && r.length > c.length + 18) harmless = false;
    } catch (_) {
      harmless = false;
    }
  }
  ok(harmless && !gallery.plain(b.slice(0, 5000)), 'damaged and cut files are refused without an error');
  ok(
    [null, '', Buffer.alloc(0), Buffer.from('<svg onload=x>'.repeat(20)), Buffer.alloc(2000000, 0xff)].every(x => !gallery.plain(x)),
    'so is everything else'
  );

  const first = gallery.add(whole);
  ok(/^[0-9a-f]{16}$/.test(first.id) && gallery.add(base).id === first.id && gallery.list().length === 1, 'the same picture is kept once');
  const file = path.join(process.env.CALMTV_DIR, 'native', 'pictures', first.id + '.jpg');
  ok((fs.statSync(file).mode & 0o077) === 0 && gallery.read(first.id).equals(b), 'for root only');
  ok(!gallery.read('../../config') && !gallery.read('') && !gallery.remove('../' + first.id), 'only by its name');
  // different ones: another density of the lines in the entropy part is not needed, a restart table says nothing and differs
  const other = n => Buffer.concat([base.slice(0, 2), segment(0xdd, String.fromCharCode(0, n)), segment(0xdd, '\0\0'), base.slice(2)]);
  for (let i = 1; i < gallery.MOST; i++) gallery.add(other(i));
  ok(gallery.list().length === 12 && gallery.add(other(99)).error === 'full', 'twelve at most');
  ok(gallery.add(base).id === first.id, 'one that is there is still welcome');

  // the setting
  const second = gallery.list().find(x => x !== first.id);
  const set = gallery.setting({ show: [first.id, 'x', first.id, second, '0'.repeat(16)], every: 'minute', contrast: 9 });
  ok(
    set.show.join() === [first.id, second].join() && set.every === 'day' && set.contrast === 'normal' && set.on === true,
    'only pictures that are there, each once'
  );
  process.env.CALMTV_NATIVE_INFO = file;
  const parts = {},
    ctx = { config: memoryConfig({ dock: ['a'] }), luna: async () => ({}), feature: n => parts[n] || null };
  parts.native = req('native').create(ctx);
  const editor = req('editor').create(ctx),
    backup = req('backup').create(ctx);
  const c = editor.current().config;
  let r = await editor.save({ base: c, config: Object.assign({}, c, { pictures: set }) }, 'iPhone');
  ok(r.ok && parts.native.profile().config.pictures.show.length === 2, 'Home gets it with its other settings');
  ok(!/"pictures":/.test(backup.toFile().file) && !backup.toFile().file.includes(first.id), 'a settings file has neither');
  r = await backup.check(JSON.stringify({ schemaVersion: 1, config: { sort: 'alpha' } }));
  ok(r.config.pictures.show.length === 2, 'and leaves them as they are');
  ok(
    (await editor.drop(first.id)).ok && parts.native.profile().config.pictures.show.join() === second && !fs.existsSync(file),
    'a removed one leaves the settings too'
  );
  ok((await editor.drop(first.id)).error === 'gone', 'once');
  const got = await call(parts.native, '/api/native/picture/' + second);
  ok(got.code !== 404 && (await call(parts.native, '/api/native/picture/' + first.id)).code === 404, 'Home reads them from the service');
  const read = fs.readFileSync;
  try {
    fs.readFileSync = () => {
      throw Object.assign(new Error('unavailable'), { code: 'EIO' });
    };
    ok((await call(parts.native, '/api/native/picture/' + second)).code === 503, 'temporary storage failure is not a missing file');
    ok(!gallery.read(second), 'a phone gets no picture on error');
  } finally {
    fs.readFileSync = read;
  }
  const write = fs.writeFileSync;
  fs.writeFileSync = () => {
    throw Object.assign(new Error('full'), { code: 'ENOSPC' });
  };
  r = gallery.add(other(50));
  fs.writeFileSync = write;
  ok(r.error === 'space' && gallery.list().length === 11, 'without room nothing is left behind');
});
