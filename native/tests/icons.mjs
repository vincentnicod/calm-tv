// Classic's own colour.js and makeMono (calm.js), unchanged, on pixels given by tests/icons.rs: a JSON list of {id, 16, 64, 160}, the RGBA
// values of the icon drawn on a canvas of that size. Prints what Classic makes of each.
import fs from 'node:fs';
import vm from 'node:vm';
const read = name => fs.readFileSync(new URL('../../app/src/js/' + name, import.meta.url), 'utf8');
const calm = read('calm.js');
const from = calm.indexOf('function makeMono('),
  to = calm.indexOf('/* ---------- Style (Customise)');
if (from < 0 || to < from) throw Error('makeMono has moved');
let icon, made;
const document = {
  createElement: () => {
    const c = { width: 0, height: 0 };
    c.getContext = () => ({
      drawImage() {},
      getImageData: () => ({ data: icon[c.width] }),
      createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
      putImageData: d => made.push(d),
    });
    c.toDataURL = () => 'data:' + made.length;
    return c;
  },
};
const context = vm.createContext({ document, Math, String });
vm.runInContext(read('colour.js') + calm.slice(from, to), context);
const cases = JSON.parse(fs.readFileSync(0, 'utf8'));
const results = cases.map(c => {
  icon = c;
  made = [];
  const img = { naturalWidth: 160, naturalHeight: 160 };
  const colour = context.iconColor(img, c.id),
    mono = context.makeMono(img);
  const logo = mono.fail ? null : { w: made[0].width, h: made[0].height, alpha: [...made[0].data].filter((_, i) => i % 4 === 3) };
  return { colour, logo };
});
process.stdout.write(JSON.stringify(results));
