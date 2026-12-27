#!/usr/bin/env node
// What differs between TVs, in one place. The facts about a TV (model, firmware, webOS SDK version, LG's Home app, Node.js version)
// go in, the decisions every other part follows come out:
//   pickerMode     how the Input key shows the Inputs by default: 'overlay' (the picker over the running app, kept ready) on webOS 25
//                  (SDK 10), the only version where that was tried; 'ondemand' (started on the key, closed after use) everywhere else: on
//                  webOS 6.5 a hidden overlay app kept the remote and showed a loading circle (issues 5 and 6), and SDK 11 (webOS 26) has
//                  not been tried. A choice in the manager wins.
//   notifyWindow   the window type of the notification app: 'topui' (above every app, the remote stays with the app) from SDK 10 on;
//                  older TVs refuse to start an app of that type and get 'overlay', also when the SDK version is unknown.
//   homeSupported  LG's Home is the flutter or web app the launcher was written for; other kinds need "Set up anyway" (--force).
//   tested, testedNote  the firmware or SDK is in compat.json (a trailing * matches a prefix).
//   legacyNode     Node.js before 10 (webOS 5 and 6): the service avoids what Node 8 lacks (see AGENTS.md).
//   rescanHome     1 where LG's Home is the Flutter app (webOS 24 and newer): the boot script has the app manager read the launcher's
//                  folder through a moment of another UI language (scripts/rescan-home.sh) instead of restarting it. 0 elsewhere: where
//                  LG's Home is the web kind (webOS 5 and 6) the app manager already calls it "web", so the rescan proves nothing, and
//                  the web engine keeps LG's page; there sam is restarted as before.
//   afterSam       the services scripts/after-sam.sh restarts after the app manager (sam) was restarted for the takeover, which happens
//                  only when rescan-home.sh did not work. With the flutter or web Home: on webOS 25 (SDK 10) videooutputd and umediaserver
//                  (video apps played with a black picture now and then), on webOS 26 (SDK 11) arccontroller and umediaserver (HDMI ARC
//                  silent, black video). Found by the upstream project (issues 21, 122, pull request 73). A file after-sam-services in the
//                  service folder replaces the list on one TV.
// To support a new kind of TV, change the rules here and add a case to tools/test/tvprofile.test.js.
//
// In the service: tvprofile.create({luna}) -> { get(), refresh() }, saved in tv.json.
// From the setup script (shell), with the facts it read itself:
//   node tvprofile.js get <decision> [--sdk 10.2.2] [--firmware 33.23.05] [--home "com.webos.app.home flutter"] [--compat f.json ...]
//   node tvprofile.js show [same options]      prints the whole profile as JSON
const fs = require('fs');

function sdkMajor(sdk) {
  const n = parseInt(String(sdk || '').split('.')[0], 10);
  return isNaN(n) ? 0 : n;
}
function compatMatch(entries, firmware, sdk) {
  // an entry's "firmware" is a firmware version, an SDK version or a firmware prefix ending in *
  for (const e of entries || []) {
    const w = (e && e.firmware) || '';
    if (!w) continue;
    if (firmware === w || sdk === w || (w.charAt(w.length - 1) === '*' && String(firmware || '').indexOf(w.slice(0, -1)) === 0))
      return e.note || 'listed';
  }
  return '';
}
// facts: {model, firmware, sdk, home ("com.webos.app.home flutter"), node ("v8.12.0")}; compat: the entries of compat.json files
function decide(facts, compat) {
  const f = facts || {};
  const major = sdkMajor(f.sdk);
  const homeKind = String(f.home || '');
  const nodeMajor = parseInt(String(f.node || process.version).replace(/^v/, ''), 10) || 0;
  const testedNote = compatMatch(compat, f.firmware, f.sdk);
  return {
    model: f.model || '',
    firmware: f.firmware || '',
    sdk: f.sdk || '',
    sdkMajor: major,
    home: homeKind,
    node: f.node || process.version,
    pickerMode: major === 10 ? 'overlay' : 'ondemand',
    notifyWindow: major >= 10 ? 'topui' : 'overlay',
    homeSupported: homeKind === 'com.webos.app.home flutter' || homeKind === 'com.webos.app.home web',
    tested: !!testedNote,
    testedNote,
    legacyNode: nodeMajor > 0 && nodeMajor < 10,
    rescanHome: homeKind === 'com.webos.app.home flutter',
    afterSam: !/\s(?:flutter|web)$/.test(homeKind)
      ? ''
      : major === 11
        ? 'arccontroller umediaserver'
        : major === 10
          ? 'videooutputd umediaserver'
          : '',
  };
}
const readJson = (file, d) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (_) {
    return d;
  }
};
const compatEntries = files =>
  [].concat.apply(
    [],
    (files || []).map(f => readJson(f, {}).entries || [])
  );
// the kind of LG's Home from its stock appinfo.json: "<id> <type>"
const homeKindOf = file => {
  const a = readJson(file, null);
  return a ? (a.id || '') + ' ' + (a.type || '') : '';
};

// the service's view: facts from luna once after start, kept in tv.json
function create(ctx) {
  const P = require('./paths');
  let profile = readJson(P.TV, null) || decide({}, []);
  async function refresh() {
    const r = await ctx.luna('luna://com.webos.service.tv.systemproperty/getSystemInfo', {
      keys: ['modelName', 'firmwareVersion', 'sdkVersion'],
    });
    if (r.returnValue === false) return profile;
    const backup = P.D + '/backup/home-appinfo.orig.json';
    const home = homeKindOf(fs.existsSync(backup) ? backup : P.HOME_APP + '/appinfo.json');
    profile = decide(
      { model: r.modelName, firmware: r.firmwareVersion, sdk: r.sdkVersion, home, node: process.version },
      compatEntries(P.COMPAT)
    );
    try {
      fs.writeFileSync(P.TV + '.tmp', JSON.stringify(profile, null, 1));
      fs.renameSync(P.TV + '.tmp', P.TV);
    } catch (_) {}
    return profile;
  }
  return { get: () => profile, refresh };
}

module.exports = { decide, create, sdkMajor, compatMatch, compatEntries, homeKindOf };

if (require.main === module) {
  const a = process.argv.slice(2);
  const val = k => {
    const i = a.indexOf(k);
    return i >= 0 ? a[i + 1] || '' : '';
  };
  const compat = [];
  for (let i = a.indexOf('--compat') + 1; i > 0 && i < a.length && a[i].indexOf('--') !== 0; i++) compat.push(a[i]);
  const p = decide({ model: val('--model'), firmware: val('--firmware'), sdk: val('--sdk'), home: val('--home') }, compatEntries(compat));
  if (a[0] === 'show') console.log(JSON.stringify(p, null, 1));
  else if (a[0] === 'get' && a[1] in p) console.log(typeof p[a[1]] === 'boolean' ? (p[a[1]] ? 1 : 0) : p[a[1]]);
  else {
    console.error(
      'usage: node tvprofile.js get <' + Object.keys(p).join('|') + '> | show  [--sdk v] [--firmware v] [--home kind] [--compat files]'
    );
    process.exit(2);
  }
}
