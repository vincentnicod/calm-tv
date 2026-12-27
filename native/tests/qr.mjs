// The codes of third-party/qrcode-generator for the texts on stdin, as rows of # and spaces (tests/qr.rs).
import fs from 'node:fs';
import vm from 'node:vm';
const file = new URL('../../third-party/qrcode-generator/qrcode.js', import.meta.url);
const box = vm.createContext({});
vm.runInContext(fs.readFileSync(file, 'utf8') + ';this.make = qrcode', box);
box.make.stringToBytes = text => [...Buffer.from(text)];
const texts = JSON.parse(fs.readFileSync(0, 'utf8'));
const codes = texts.map(text => {
  const q = box.make(0, 'M');
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  return Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => (q.isDark(y, x) ? '#' : ' ')).join(''));
});
process.stdout.write(JSON.stringify(codes));
