#!/usr/bin/env node
// Small JSON helper for the shell scripts, so they need node (the service needs it anyway) and not python3.
// Plain ES5 on purpose: older webOS images ship an old node.
var fs = require('fs');
function rj(f, d) {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch (e) {
    return d;
  }
}
function wj(f, o) {
  fs.writeFileSync(f, JSON.stringify(o, null, 2));
}
var a = process.argv.slice(2),
  cmd = a[0];

if (cmd === 'kind') {
  // kind <appinfo.json>  ->  "<id> <type>"
  var o = rj(a[1], {});
  console.log((o.id || '') + ' ' + (o.type || ''));
} else if (cmd === 'newer') {
  // newer <a.json> <b.json>  ->  exit 0 when a's version is higher
  var v = function (f) {
    return String(rj(f, {}).version || '0')
      .split('.')
      .map(function (x) {
        return parseInt(x, 10) || 0;
      });
  };
  var x = v(a[1]),
    y = v(a[2]),
    r = 1;
  for (var i = 0; i < 3; i++) {
    if ((x[i] || 0) !== (y[i] || 0)) {
      r = (x[i] || 0) > (y[i] || 0) ? 0 : 1;
      break;
    }
  }
  process.exit(r);
} else if (cmd === 'options') {
  // options <config.json> <debloat 1|0|''> <inputKey 1|0|''>
  var c = rj(a[1], {}),
    op = (c.options = c.options || {});
  if (op.debloat === undefined) op.debloat = true;
  if (op.inputKey === undefined) op.inputKey = true;
  var was = JSON.stringify({ debloat: op.debloat, inputKey: op.inputKey });
  if (a[2] !== '' && a[2] !== undefined) op.debloat = a[2] === '1';
  if (a[3] !== '' && a[3] !== undefined) op.inputKey = a[3] === '1';
  wj(a[1], c);
  // the setup log shows what the options are and whether this run changed them (an update passes no values and keeps them)
  var now = JSON.stringify({ debloat: op.debloat, inputKey: op.inputKey });
  console.log('[cleanyourtv] options: ' + now + (now === was ? ' (kept)' : ' (were ' + was + ')'));
} else if (cmd === 'opt') {
  // opt <config.json> <name>  ->  1 or 0
  var oo = rj(a[1], {}).options || {};
  console.log(oo[a[2]] === false ? 0 : 1);
} else if (cmd === 'stage') {
  // stage <stock home appinfo.json> <out>
  var h = rj(a[1], {});
  if (h.type !== 'web' && h.type !== 'flutter') {
    // another kind of Home app (native, QML): drop what only applies to that kind
    ['nativeLifeCycleInterfaceVersion', 'containerBasedApp', 'supportQuickStart', 'windowGroup', 'qmlIncludePath', 'qtModules'].forEach(
      function (k) {
        delete h[k];
      }
    );
  }
  h.type = 'web';
  h.main = 'index.html';
  delete h.splashBackground;
  delete h.noSplashOnLaunch;
  h.bgColor = '#000000';
  h.transparent = false;
  fs.writeFileSync(a[2], JSON.stringify(h, null, 1));
} else if (cmd === 'wintype') {
  // wintype <appinfo.json> <type>  ->  set defaultWindowType; exit 0 when it changed, 1 when it already was that
  var wo = rj(a[1], null);
  if (!wo || wo.defaultWindowType === a[2]) process.exit(1);
  wo.defaultWindowType = a[2];
  wj(a[1], wo);
} else if (cmd === 'rmbind') {
  // rmbind  ->  drop our Input-key bind from the inputhook's keybinds.json
  var p = '/home/root/.config/lginputhook/keybinds.json',
    b = rj(p, null);
  if (b) {
    Object.keys(b).forEach(function (k) {
      if (b[k] && String(b[k].command || '').indexOf('cleanyourtv') >= 0) delete b[k];
    });
    fs.writeFileSync(p, JSON.stringify(b));
  }
} else if (cmd === 'localeui') {
  // localeui <settingsservice getSystemSettings reply with localeInfo>  ->  the UI language (de-AT)
  var lr = rj(a[1], {}),
    li = (lr.settings && lr.settings.localeInfo) || {};
  console.log((li.locales && li.locales.UI) || '');
} else if (cmd === 'localetemp' || cmd === 'localeplan') {
  // One parse creates both requests. Reuse only for the exact live reply, including keyboards and time zone.
  var plan = cmd === 'localeplan';
  var raw = plan ? fs.readFileSync(a[1], 'utf8') : '';
  var reply = plan ? JSON.parse(raw) : {};
  var info = reply.settings && reply.settings.localeInfo;
  var lu = plan ? info && info.locales && info.locales.UI : String(a[1] || '');
  var temp = '';
  if (typeof lu === 'string' && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(lu))
    temp = lu.indexOf('-') > 0 ? lu.slice(0, lu.lastIndexOf('-')) : lu + '-' + lu.toUpperCase();
  if (!plan) console.log(temp);
  else {
    if (!temp || reply.returnValue === false) process.exit(1);
    var digest = function (s) {
      return require('crypto').createHash('sha256').update(s).digest('hex');
    };
    var original = JSON.stringify({ settings: { localeInfo: info } });
    info.locales.UI = temp;
    var changed = JSON.stringify({ settings: { localeInfo: info } });
    // settingsservice may reorder fields. Only predict a reply when changing the UI tag alone reproduces it.
    var expected = raw.replace(/("UI"\s*:\s*")[^"]*"/, '$1' + temp + '"');
    var back = JSON.stringify(JSON.parse(expected)) === JSON.stringify(reply) ? digest(expected) : '-';
    var body = [digest(raw), back, lu, temp, original, changed].join('\n') + '\n';
    fs.writeFileSync(a[2], digest(body) + '\n' + body, { mode: 384 });
  }
} else if (cmd === 'localeset') {
  // localeset <getSystemSettings reply with localeInfo> <UI language>  ->  the setSystemSettings request that changes only locales.UI
  var sr = rj(a[1], {}),
    si = sr.settings && sr.settings.localeInfo;
  if (!si || !si.locales || !si.locales.UI || !/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(a[2] || '')) process.exit(1);
  si.locales.UI = a[2];
  console.log(JSON.stringify({ settings: { localeInfo: si } }));
} else {
  console.error('usage: jtool.js kind|newer|options|opt|stage|wintype|rmbind|localeui|localetemp|localeplan|localeset');
  process.exit(2);
}
