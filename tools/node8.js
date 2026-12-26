// Takes away what Node 8.12 (webOS 5 and 6) does not have, for a computer that cannot run that Node (an Apple-silicon Mac without Rosetta):
//   node -r ./tools/node8.js tools/test/updates.test.js        one area
//   node tools/test.js --as-node8                              all of them
// It finds a use of something newer. It is no Node 8: its own bugs and timing are only there, so sh tools/check.sh stays the real check.
'use strict';
const gone = (o, names) => {
  for (const n of names)
    if (o && n in o)
      try {
        delete o[n];
        if (n in o) Object.defineProperty(o, n, { value: undefined, configurable: true });
      } catch (_) {
        throw new Error('node8.js could not remove ' + n);
      }
};
const missing = what => {
  const e = new TypeError(what + ' does not exist on Node 8.12');
  console.error('FAIL ' + e.stack);
  process.exitCode = 1;
  return e;
};
const own = f => /[\\/](helper|scripts|tools)[\\/]/.test((new Error().stack || '').split('\n')[f] || '');
const real = {};
for (const m of [
  'fs',
  'http',
  'https',
  'crypto',
  'zlib',
  'stream',
  'events',
  'util',
  'timers',
  'child_process',
  'os',
  'net',
  'buffer',
  'perf_hooks',
  'readline',
])
  real[m] = require(m);

// options that are newer than the function: Node 8 ignores them, and does something else
const wrap = (o, name, newer) => {
  const f = o[name];
  o[name] = function () {
    const args = [].slice.call(arguments);
    if (own(3) && newer(args)) throw missing(name + ' used like this');
    return f.apply(this, args);
  };
  Object.assign(o[name], f);
};
const option = key => args => args.some(a => a && typeof a === 'object' && !Buffer.isBuffer(a) && a[key]);
for (const n of ['mkdir', 'mkdirSync']) wrap(real.fs, n, option('recursive'));
for (const n of ['rmdir', 'rmdirSync']) wrap(real.fs, n, option('recursive'));
for (const n of ['readdir', 'readdirSync']) wrap(real.fs, n, option('withFileTypes'));
const twice = args => typeof args[0] === 'string' && args[1] && typeof args[1] === 'object';
for (const m of ['http', 'https']) for (const n of ['get', 'request']) wrap(real[m], n, twice);

// a response that ended well says 'finish' and no 'close' there: only one that was cut off does
const say = real.http.ServerResponse.prototype.emit;
real.http.ServerResponse.prototype.emit = function (name) {
  return name === 'close' && this.writableFinished ? false : say.apply(this, arguments);
};

gone(real.fs, ['rm', 'rmSync', 'cp', 'cpSync', 'promises', 'opendir', 'opendirSync', 'readv', 'writev', 'readvSync', 'writevSync']);
gone(real.crypto, ['randomInt', 'randomUUID', 'scrypt', 'scryptSync', 'generateKeyPair', 'generateKeyPairSync', 'createPrivateKey']);
gone(real.crypto, ['createPublicKey', 'createSecretKey', 'sign', 'verify', 'hkdf', 'hkdfSync', 'X509Certificate', 'hash']);
gone(real.zlib, [
  'brotliCompress',
  'brotliCompressSync',
  'brotliDecompress',
  'brotliDecompressSync',
  'createBrotliCompress',
  'createBrotliDecompress',
]);
gone(real.stream, ['pipeline', 'finished', 'promises', 'compose', 'addAbortSignal']);
gone(real.stream.Readable, ['from']);
gone(real.events, ['once', 'on']);
gone(real.util, ['styleText', 'parseArgs', 'stripVTControlCharacters', 'types']);
gone(real.timers, ['promises']);
gone(real.os, ['version', 'machine', 'availableParallelism']);
gone(real.net, ['BlockList', 'SocketAddress']);
gone(process, ['getBuiltinModule', 'resourceUsage', 'constrainedMemory', 'availableMemory']);
gone(process.hrtime, ['bigint']);
gone(Array.prototype, ['flat', 'flatMap', 'at', 'findLast', 'findLastIndex', 'toSorted', 'toReversed', 'toSpliced', 'with']);
gone(String.prototype, ['trimStart', 'trimEnd', 'matchAll', 'replaceAll', 'at', 'isWellFormed', 'toWellFormed']);
gone(Object, ['fromEntries', 'hasOwn', 'groupBy']);
gone(Promise, ['allSettled', 'any', 'withResolvers', 'try']);
gone(Promise.prototype, ['finally']);
for (const T of [Uint8Array, Uint16Array, Int16Array, Int32Array, Float32Array])
  gone(Object.getPrototypeOf(T.prototype), ['at', 'findLast']);
gone(global, [
  'URL',
  'URLSearchParams',
  'TextDecoder',
  'TextEncoder',
  'fetch',
  'AbortController',
  'AbortSignal',
  'structuredClone',
  'queueMicrotask',
]);
gone(global, ['BigInt', 'BigInt64Array', 'BigUint64Array', 'globalThis', 'performance', 'atob', 'btoa', 'WeakRef', 'FinalizationRegistry']);
gone(global, ['Headers', 'Request', 'Response', 'FormData', 'Blob', 'WebSocket', 'Event', 'EventTarget', 'crypto', 'navigator']);
