/* Memory and ads: the debloat, the apps LG keeps ready in the background (preload), compressed memory (zram) and the weekly trim of the
   built-in storage. The service parts are helper/preload.js, helper/zram.js and helper/fstrim.js (from the upstream project). */
var mem = { pre: null, z: null, tr: null, names: {} };
function memLoad(then) {
  var n = 3,
    done = function () {
      if (--n === 0 && then) then();
    },
    get = function (p, k) {
      api(p).then(
        function (r) {
          mem[k] = r;
          done();
        },
        function () {
          mem[k] = null;
          done();
        }
      );
    };
  get('/api/preload', 'pre');
  get('/api/zram', 'z');
  get('/api/trim', 'tr');
  api('/api/apps').then(
    function (r) {
      ((r && r.apps) || []).forEach(function (a) {
        mem.names[a.id] = a.title;
      });
      if (view === 'preload') {
        build();
        draw();
      }
    },
    function () {}
  );
}
function openMemory() {
  memLoad(function () {
    push('memory');
  });
}
function memCall(p, body, msg) {
  banner(msg || 'Working…', 'work');
  api(p, body, 200000).then(
    function (r) {
      if (p === '/api/preload') mem.pre = r;
      if (p === '/api/zram') mem.z = r;
      if (p === '/api/trim') mem.tr = r;
      banner(r && r.error ? r.error : '', r && r.error ? 'err' : '');
      build();
      draw();
    },
    function () {
      // a long trim outlasts the request; it goes on in the service, whose answer then shows it running
      if (p === '/api/trim' && body && body.now)
        memLoad(function () {
          banner(
            mem.tr && mem.tr.running ? 'Still trimming; it finishes by itself' : 'The service did not answer',
            mem.tr && mem.tr.running ? '' : 'err'
          );
          build();
          draw();
        });
      else banner('The service did not answer', 'err');
    }
  );
}
function memName(id) {
  var known = {
    'com.webos.app.home': 'Home',
    'com.webos.app.livetv': 'Live TV',
    'com.webos.app.browser': 'Web browser',
    'com.webos.app.voice': 'LG voice',
    'com.webos.app.livemenu': 'Live TV menu',
    'com.webos.app.miracast': 'Screen Share',
    'com.webos.app.miracast-overlay': 'Screen Share (overlay)',
    'com.webos.app.lgchannels': 'LG Channels',
    airplay: 'AirPlay',
  };
  var h = /^com\.webos\.app\.hdmi(\d)$/.exec(id);
  return mem.names[id] || known[id] || (h ? 'HDMI ' + h[1] : id);
}
function mb(n) {
  return n >= 1024 ? Math.round(n / 102.4) / 10 + ' GB' : n + ' MB';
}
function trimWhen(t) {
  if (!t || !t.last) return 'never';
  var d = Math.floor((Date.now() - t.last.at) / 86400000);
  return (d < 1 ? 'today' : d === 1 ? 'yesterday' : d + ' days ago') + (t.last.ok ? '' : ' (with an error)');
}
/* the rows of the three screens; true when this view is one of them */
function memoryRows() {
  if (view === 'memory') {
    rows.push({
      label: 'Debloat LG’s ads and telemetry',
      sub: onoff(st.options.debloat),
      fn: function () {
        opt({ debloat: !st.options.debloat });
      },
    });
    var pre = mem.pre,
      off = 0;
    ((pre && pre.apps) || []).forEach(function (a) {
      if (a.saved && !a.enabled && (!a.base || a.base.enabled)) off++;
    });
    rows.push({
      label: 'Apps kept ready',
      sub: !pre ? 'the service did not answer' : !pre.available ? 'not on this TV' : off ? off + ' no longer kept ready' : 'as LG set them',
      dim: !pre || !pre.available,
      info: {
        t: 'Apps kept ready',
        d: 'LG starts some apps in the background so they open faster, and keeps them in memory. Turning preloading off leaves open sessions alone. The app may start more slowly next time. Home, the inputs, Live TV and the apps LG manages itself are not listed and stay as they are.',
      },
      fn:
        pre && pre.available
          ? function () {
              push('preload');
              if (pre.error) banner(pre.error, 'err');
            }
          : null,
    });
    var z = mem.z;
    rows.push({
      label: 'Compressed memory',
      sub: !z
        ? 'the service did not answer'
        : !z.available
          ? 'not on this TV'
          : z.on
            ? mb(z.size) + ' · ' + z.stored + ' MB kept in ' + z.ram + ' MB'
            : 'Off',
      dim: !z || !z.available,
      info: {
        t: 'Compressed memory',
        d: 'Keeps the memory apps are not using in RAM, compressed, before the TV moves it to its slower storage. It helps when many apps are open. Nothing is written to the TV; it is set again at each start.',
      },
      fn:
        z && z.available
          ? function () {
              push('zram');
            }
          : null,
    });
    var tr = mem.tr;
    rows.push({
      label: 'Weekly storage trim',
      sub: !tr ? 'the service did not answer' : !tr.available ? 'not on this TV' : onoff(tr.on) + ' · last ' + trimWhen(tr),
      dim: !tr || !tr.available,
      info: {
        t: 'Weekly storage trim',
        d: 'LG never tells the built-in flash storage which space is free, so writing gets slower and wears it more. Once a week, a few minutes after the TV starts, this tells it. Nothing else changes.',
      },
      fn:
        tr && tr.available
          ? function () {
              memCall('/api/trim', { on: !tr.on });
            }
          : null,
    });
    if (tr && tr.available)
      rows.push({
        label: 'Trim now',
        sub: tr.running
          ? 'trimming…'
          : tr.last && tr.last.mounts
            ? tr.last.mounts.length + (tr.last.mounts.length === 1 ? ' partition' : ' partitions') + ' last time'
            : '',
        fn: function () {
          memCall('/api/trim', { now: true }, 'Trimming the storage… this can take a minute');
        },
      });
    rows.push({ sep: true });
    rows.push({ label: 'Back', fn: pop });
    return true;
  }
  if (view === 'preload') {
    var list = ((mem.pre && mem.pre.apps) || []).filter(function (a) {
      return a.allowed && !a.managed && !a.safe;
    });
    list.sort(function (a, b) {
      return memName(a.id).toLowerCase() < memName(b.id).toLowerCase() ? -1 : 1;
    });
    list.forEach(function (a) {
      rows.push({
        label: memName(a.id),
        sub:
          (a.enabled ? 'kept ready' : 'not kept ready') +
          (a.memory ? ' · about ' + a.memory + ' MB' : '') +
          (a.saved ? ' · your choice' : ''),
        fn: function () {
          memCall('/api/preload', { id: a.id, enabled: !a.enabled });
        },
      });
    });
    if (!list.length) rows.push({ label: 'No app can be changed on this TV', dim: true, fn: null });
    rows.push({ sep: true });
    rows.push({
      label: 'Back to what LG set',
      sub: 'every app',
      fn: function () {
        var todo = list.filter(function (a) {
          return a.saved;
        });
        banner('Putting every app back to what LG set\u2026', 'work');
        // one that failed keeps its mark, and what was said about it is shown at the end
        var error = '',
          note = '';
        var next = function (r) {
          if (r) {
            error = error || r.error || '';
            note = note || r.note || '';
          }
          var a = todo.shift();
          if (a)
            api('/api/preload', { id: a.id, reset: true }).then(next, function () {
              next({ error: 'The service did not answer' });
            });
          else
            memLoad(function () {
              banner(error || note || 'Back to what LG set', error ? 'err' : '');
              build();
              draw();
            });
        };
        next();
      },
    });
    rows.push({ label: 'Back', fn: pop });
    return true;
  }
  if (view === 'zram') {
    var zz = mem.z || { sizes: [] };
    rows.push({
      label: 'Off',
      sub: zz.on ? '' : 'selected',
      fn: function () {
        memCall('/api/zram', { size: 0 }, 'Switching compressed memory off…');
      },
    });
    (zz.sizes || []).forEach(function (s) {
      rows.push({
        label: mb(s),
        sub: zz.on && zz.setting === s ? 'selected' : s === 512 ? 'a good start' : '',
        fn: function () {
          memCall('/api/zram', { size: s }, 'Switching compressed memory on…');
        },
      });
    });
    rows.push({ sep: true });
    rows.push({ label: 'Back', fn: pop });
    return true;
  }
  return false;
}
