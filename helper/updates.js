// Updates from GitHub releases: which release is on offer (the latest stable one, or the test build of a branch), downloading with a
// SHA-256 check, installing the launcher with a rollback when it does not start, and installing the service package. Used by the
// manager (manager.js) and, without the service, by selfupdate.js.
const fs = require('fs'),
  zlib = require('zlib');
const P = require('./paths'),
  fetch = require('./fetch'),
  exec = require('./exec'),
  { cmp } = require('./version');

const DEFAULT_REPO = 'vincentnicod/calm-tv';
const TEST_TAG = /^test-[a-z0-9-]{1,60}$/;
const apiBase = () => process.env.CYTV_API || 'https://api.github.com';

const readJson = (f, d) => {
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch (_) {
    return d;
  }
};
const readText = f => {
  try {
    return fs.readFileSync(f, 'utf8').trim();
  } catch (_) {
    return '';
  }
};
// the update channel: '' for the stable releases, or a test build tag (test-<branch>). The file can be set by install.sh too.
const channel = () => {
  const t = readText(P.CHANNEL);
  return TEST_TAG.test(t) ? t : '';
};
// the repository: D/source can name another one ("owner/repo [branch]"), for testing
const repo = () => {
  const src = readText(P.SOURCE).split(/\s+/)[0];
  return /^[\w.-]+\/[\w.-]+$/.test(src) ? src : DEFAULT_REPO;
};
const baseRepo = () => apiBase() + '/repos/' + repo();
const releaseUrl = conf => {
  if (conf && conf.releasesUrl) return conf.releasesUrl;
  return baseRepo() + (channel() ? '/releases/tags/' + channel() : '/releases/latest');
};
// plain http only for a test server (CYTV_API) or a custom release source in config.json
const allowHttp = () => !!process.env.CYTV_API || !!readJson(P.CONF, {}).releasesUrl;
const GITHUB = {
  headers: { 'User-Agent': 'cleanyourtv-manager', Accept: 'application/vnd.github+json, application/json, */*' },
  allowHttp,
  redirects: 6,
};
const FILE = { headers: { 'User-Agent': 'cleanyourtv-manager', Accept: 'application/octet-stream, */*' }, allowHttp, redirects: 6 };

// the commit a build was made from (test builds only; a stable install has no BUILD file)
const buildOf = f => {
  const b = readText(f);
  return /^[0-9a-f]{7,40}$/.test(b) ? b : '';
};
const buildInBody = body => {
  const m = /^build:\s*([0-9a-f]{7,40})\s*$/m.exec(String(body || ''));
  return m ? m[1] : '';
};
// what a release says about itself, as plain lines: no markup, no addresses, not the line for the updater
function plainNotes(body) {
  return String(body || '')
    .replace(/\r/g, '')
    .replace(/<[^>\n]{0,300}>/g, '')
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
    .split('\n')
    .filter(l => !/^(build|branch):\s/.test(l) && !/^\s*([-*_]\s*){3,}$/.test(l))
    .map(l =>
      l
        .replace(/^\s*#{1,6}\s*/, '')
        .replace(/^\s*[-*+]\s+/, '\u2022 ')
        .replace(/\*\*|__|`/g, '')
        .replace(/https?:\/\/\S+/g, '')
        .replace(/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/g, '')
        .trim()
    )
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 900);
}
// the name and version in a package (an ar archive with control.tar.gz), {} when it is none. Read before the system is asked to install it
function packageInfo(file) {
  try {
    const b = fs.readFileSync(file);
    if (b.toString('latin1', 0, 8) !== '!<arch>\n') return {};
    for (let at = 8; at + 60 <= b.length; ) {
      const name = b
          .toString('latin1', at, at + 16)
          .trim()
          .replace(/\/$/, ''),
        size = parseInt(b.toString('latin1', at + 48, at + 58), 10);
      if (!(size >= 0)) return {};
      if (name === 'control.tar.gz') {
        const tar = zlib.gunzipSync(b.slice(at + 60, at + 60 + size), { maxOutputLength: 1 << 20 });
        const n = parseInt(tar.toString('latin1', 124, 136), 8);
        if (!/^(\.\/)?control\0/.test(tar.toString('latin1', 0, 100)) || !(n > 0 && n < 65536)) return {};
        const text = tar.toString('utf8', 512, 512 + n),
          field = k => (new RegExp('^' + k + ':\\s*(\\S+)\\s*$', 'm').exec(text) || [])[1] || '';
        return { name: field('Package'), version: field('Version') };
      }
      at += 60 + size + (size % 2);
    }
  } catch (_) {}
  return {};
}
// the files of a release: the launcher and the service package are versioned separately, each needs its .sha256
function parseRelease(j) {
  const assets = {};
  for (const a of j.assets || []) assets[a.name] = a.browser_download_url;
  let frontend = null,
    service = null;
  for (const n of Object.keys(assets)) {
    let m = /^frontend-(\d+\.\d+\.\d+)\.tgz$/.exec(n);
    if (m && assets[n + '.sha256']) frontend = m[1];
    m = /^com\.cleanyourtv\.manager_(\d+\.\d+\.\d+)_all\.ipk$/.exec(n);
    if (m && assets[n + '.sha256']) service = m[1];
  }
  return {
    version: String(j.tag_name || '').replace(/^(v|test-)/, ''),
    frontend,
    service,
    assets,
    build: buildInBody(j.body),
    test: !!channel(),
    notes: plainNotes(j.body),
  };
}
async function latest(conf) {
  const r = await fetch.read(releaseUrl(conf), Object.assign({ totalMs: 45000, totalText: 'no answer from GitHub in time' }, GITHUB));
  return parseRelease(JSON.parse(r.body.toString()));
}
// download a release file and check it against its .sha256
async function download(release, name, dest) {
  const url = release.assets[name],
    shaUrl = release.assets[name + '.sha256'];
  if (!url) throw new Error('release has no ' + name);
  if (!shaUrl) throw new Error('release has no ' + name + '.sha256, refusing to install an unchecked file');
  const want = (await fetch.read(shaUrl, GITHUB)).body.toString().trim().split(/\s+/)[0].toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(want)) throw new Error('bad checksum file');
  const got = (await fetch.toFile(url, dest, FILE)).sha256;
  if (got !== want) {
    try {
      fs.unlinkSync(dest);
    } catch (_) {}
    throw new Error('checksum mismatch');
  }
}
// is the offered file different from what is installed? A newer version always is; a test build also when it is another commit of the
// same version; and a test build installed with the channel back on stable offers the stable release, even an older one.
function differs(offered, installed, offeredBuild, installedBuild) {
  if (!offered) return false;
  if (cmp(offered, installed) > 0) return true;
  if (offeredBuild) return offeredBuild !== installedBuild;
  // a test build installed with the channel back on stable: the release is offered, also one of the same version (a test build carries
  // the version of the release it leads to, but not its files; cleanyourtv-WebOS 91fd032)
  return !!installedBuild;
}

// A stable package omits BUILD. A damaged or unreadable file is never a match.
function installedBuild(file, expected) {
  try {
    const build = fs.readFileSync(file, 'utf8').trim();
    return /^[0-9a-f]{7,40}$/.test(build) && build === expected;
  } catch (e) {
    return e.code === 'ENOENT' && expected === '';
  }
}

function create(ctx) {
  const { luna, config, version } = ctx;
  const D = P.D;
  // Capture once, as /api/version does. The package on disk can change under us.
  const runningBuild = typeof ctx.build === 'string' ? ctx.build : buildOf(D + '/BUILD');
  let job = { state: 'idle', message: '', at: 0 },
    release = null,
    releaseAt = 0,
    releaseErr = '',
    frontendOk = null,
    checking = false;
  const setJob = (state, message) => {
    job = { state, message, at: Date.now() };
  };
  const busy = () => job.state === 'working';
  // ---- an update that ended badly, or that the power cut short ----
  // D/update.json is there while an update runs: {what, from, to, notes, at}. The start after it (a new service, or the previous one put
  // back by bootstrap.sh) reads how it ended and keeps that as D/update-last.json: {what, from, to, notes, at, ok, why}.
  const NOW = D + '/update.json',
    LAST = D + '/update-last.json';
  const write = (f, o) => {
    try {
      fs.writeFileSync(f + '.tmp', JSON.stringify(o));
      fs.renameSync(f + '.tmp', f);
    } catch (_) {}
  };
  const begin = (what, from, to, offered) => {
    const source = offered || release;
    const entry = { what, from, to, notes: (source && source.notes) || '', at: Date.now() };
    if (what === 'service') Object.assign(entry, { fromBuild: runningBuild, toBuild: source.build });
    write(NOW, entry);
  };
  function ended(ok, why) {
    const n = readJson(NOW, null);
    if (n) write(LAST, Object.assign({}, n, { ok, why: ok ? '' : String(why || '').slice(0, 200) }));
    try {
      fs.unlinkSync(NOW);
    } catch (_) {}
  }
  const last = () => {
    const l = readJson(LAST, null);
    return l && typeof l === 'object' && l.to ? l : null;
  };
  // the power went, or a move failed, between the two of swapIn or swapBack: a Home without files. The complete copy goes back
  async function makeWhole() {
    // after a power cut a file can be there without anything in it
    const whole = n => ['/index.html', '/version.json'].every(f => readText(D + n + f));
    const from = whole('/app') ? '' : ['/app.prev', '/app.next'].find(whole);
    if (!from) return false;
    const r = await exec.sh('rm -rf ' + D + '/app && mv ' + D + from + ' ' + D + '/app && sh ' + D + '/stage-home.sh');
    console.log('updates: the launcher was incomplete, ' + (whole('/app') ? 'the copy is back' : 'and could not be put back'));
    return r.ok;
  }
  async function recover() {
    const back = await makeWhole(),
      l = last();
    // it started, said so, and bootstrap.sh still had to go back
    const matches = record => version === record.to && (record.toBuild === undefined || record.toBuild === runningBuild);
    if (
      l &&
      l.what === 'service' &&
      l.ok &&
      !matches(l) &&
      (l.fromBuild === undefined ? cmp(version, l.to) < 0 : version === l.from && runningBuild === l.fromBuild)
    )
      write(LAST, Object.assign({}, l, { ok: false, why: 'the new service did not stay up; the previous one is running' }));
    const n = readJson(NOW, null);
    if (!n) return;
    if (n.what === 'service') ended(matches(n), 'the running service does not match the requested update');
    else ended(!back && frontendInfo().version === n.to, 'it was interrupted; the previous launcher is there');
    await exec.sh('rm -rf ' + D + '/tmp-frontend ' + D + '/tmp-service.ipk');
    const e = last();
    if (e) console.log('updates: ' + e.what + ' ' + e.to + (e.ok ? ' installed' : ' failed: ' + e.why));
  }
  const frontendBuild = () => buildOf(D + '/app/BUILD');
  const frontendInfo = () => readJson(D + '/app/version.json', {});
  const prevInfo = () => readJson(D + '/app.prev/version.json', null);

  async function check() {
    checking = true;
    try {
      release = await latest(config.get());
      releaseErr = '';
    } catch (e) {
      release = null;
      releaseErr = e.message === 'HTTP 404' ? 'no release published yet' : String(e.message || e);
    }
    releaseAt = Date.now();
    checking = false;
    return release;
  }
  // the update part of the manager's status
  function status() {
    const fe = frontendInfo(),
      lat = release;
    const out = {
      service: {
        version,
        build: runningBuild,
        updateTo: lat && differs(lat.service, version, lat.build, runningBuild) ? lat.service : null,
      },
      frontend: {
        version: fe.version || '?',
        build: frontendBuild(),
        previous: (prevInfo() && prevInfo().version) || null,
        updateTo: lat && differs(lat.frontend, fe.version, lat.build, frontendBuild()) ? lat.frontend : null,
      },
      channel: channel(),
      release: lat
        ? { version: lat.version, frontend: lat.frontend, service: lat.service, build: lat.build, test: lat.test, notes: lat.notes }
        : null,
      checkedAt: releaseAt,
      checking,
      checkError: releaseErr,
    };
    if (last()) Object.assign(out, { last: last() });
    return out;
  }
  const stale = () => !checking && Date.now() - releaseAt > 300000;

  // ---- the launcher: D/app is replaced, the old one kept as D/app.prev; a launcher that does not report back is rolled back ----
  // reload-home.sh closes the Home page and launches it again; on webOS 6, where WebAppMgr keeps the old page and there is no
  // renderer process to stop, it restarts webapp-mgr (issue 9: the new launcher never started there and the update rolled back)
  async function reloadHome() {
    await exec.sh('sh ' + D + '/reload-home.sh', 90000);
  }
  const swapIn = src =>
    exec.sh(
      [
        'rm -rf ' + D + '/app.prev',
        'mv ' + D + '/app ' + D + '/app.prev',
        'mv ' + src + ' ' + D + '/app',
        'sh ' + D + '/stage-home.sh',
      ].join(' && ')
    );
  async function swapBack() {
    await exec.sh(
      [
        'rm -rf ' + D + '/app.next',
        'mv ' + D + '/app ' + D + '/app.next',
        'mv ' + D + '/app.prev ' + D + '/app',
        'mv ' + D + '/app.next ' + D + '/app.prev',
        'sh ' + D + '/stage-home.sh',
      ].join(' && ')
    );
    await reloadHome();
  }
  async function waitFrontend(ver, ms) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      if (frontendOk === ver) return true;
      await new Promise(r => setTimeout(r, 1000));
    }
    return false;
  }
  async function updateFrontend(ver) {
    setJob('working', 'Downloading launcher ' + ver);
    const T = D + '/tmp-frontend';
    try {
      if (!release || release.frontend !== ver) await check();
      if (!release || release.frontend !== ver) throw new Error('launcher ' + ver + ' is not in the latest release');
      await exec.sh('rm -rf ' + T + ' && mkdir -p ' + T);
      await download(release, 'frontend-' + ver + '.tgz', T + '/f.tgz');
      setJob('working', 'Checking the download');
      const lst = await exec.sh('tar tzf ' + T + '/f.tgz');
      const names = lst.out.split('\n').filter(Boolean);
      const bad = n => n.startsWith('/') || n.split('/').includes('..') || !(n === 'app' || n.startsWith('app/'));
      if (!lst.ok || !names.length || names.some(bad)) throw new Error('unexpected files in the download');
      if (!(await exec.sh('cd ' + T + ' && tar xzf f.tgz')).ok) throw new Error('could not unpack');
      const nv = readJson(T + '/app/version.json', {});
      if (nv.version !== ver || !fs.existsSync(T + '/app/index.html')) throw new Error('the download is not launcher ' + ver);
      if (nv.minService && cmp(version, nv.minService) < 0)
        throw new Error('needs service ' + nv.minService + ' or newer; update the service first');
      setJob('working', 'Installing launcher ' + ver);
      begin('launcher', frontendInfo().version || '', ver);
      frontendOk = null;
      await swapIn(T + '/app');
      if (frontendInfo().version !== ver) {
        await makeWhole();
        throw new Error('the new launcher could not be put in place; the previous version is back');
      }
      await reloadHome();
      setJob('working', 'Checking that the new launcher starts');
      if (!(await waitFrontend(ver, 40000))) {
        setJob('working', 'The new launcher did not start; rolling back');
        await swapBack();
        throw new Error('the new launcher did not start; the previous version is back');
      }
      ended(true, '');
      setJob('done', 'Launcher ' + ver + ' installed');
    } catch (e) {
      ended(false, e.message || e);
      setJob('error', String(e.message || e));
    }
    await exec.sh('rm -rf ' + T);
  }
  async function rollbackFrontend() {
    if (!prevInfo()) return setJob('error', 'there is no previous version');
    setJob('working', 'Going back to launcher ' + prevInfo().version);
    try {
      await swapBack();
      setJob('done', 'Launcher ' + frontendInfo().version + ' restored');
    } catch (e) {
      setJob('error', String(e.message || e));
    }
  }

  // ---- the service: the system installs the package, then bootstrap.sh update restarts the service (and undoes a failed start) ----
  /**
   * Runs bootstrap.sh, which stops this service on its way. So this ends only when that did not happen: it throws the last thing the script
   * said, which goes where a setup writes too.
   */
  async function restart(ver) {
    const size = () => {
      try {
        return fs.statSync(P.SETUP_LOG).size;
      } catch (_) {
        return 0;
      }
    };
    const before = size();
    const child = exec.detached('sleep 1; sh ' + P.SERVICE_DIR + '/bootstrap.sh update ' + ver + ' >>' + P.SETUP_LOG + ' 2>&1');
    const code = await new Promise(resolve => {
      child.on('exit', c => resolve(c === null ? 1 : c)).on('error', () => resolve(1));
    });
    // The files are there. The next start says how it ended (recover)
    if (code === 0)
      throw Object.assign(new Error('the earlier service is still running. Restart the TV to finish the update'), { waits: true });
    let said = '';
    try {
      said = fs.readFileSync(P.SETUP_LOG).slice(before).toString().trim().split('\n').pop();
    } catch (_) {}
    throw new Error(said.replace(/^\[cleanyourtv\] (ERROR: )?/, '') || 'the setup of the new service did not run');
  }
  async function updateService(ver) {
    setJob('working', 'Downloading service ' + ver);
    const f = D + '/tmp-service.ipk',
      name = 'com.cleanyourtv.manager_' + ver + '_all.ipk';
    try {
      if (!release || release.service !== ver) await check();
      if (!release || release.service !== ver) throw new Error('service ' + ver + ' is not in the latest release');
      const offered = release;
      if (offered.test && !offered.build) throw new Error('the test build has no commit');
      await download(offered, name, f);
      const got = packageInfo(f);
      if (got.name !== 'com.cleanyourtv.manager' || got.version !== ver) throw new Error('the download is not service ' + ver);
      setJob('working', 'Installing service ' + ver);
      begin('service', version, ver, offered);
      const r = await luna('luna://com.webos.appInstallService/dev/install', {
        id: 'com.cleanyourtv.manager',
        ipkUrl: f,
        subscribe: false,
      });
      if (!r.returnValue) throw new Error('the system refused the install: ' + (r.errorText || ''));
      const until = Date.now() + 90000;
      let ok = false;
      while (Date.now() < until && !ok) {
        await new Promise(r2 => setTimeout(r2, 3000));
        const ai = await luna('luna://com.webos.applicationManager/getAppInfo', { id: 'com.cleanyourtv.manager' });
        if (!(ai.appInfo && ai.appInfo.version === ver)) continue;
        ok = installedBuild(P.SERVICE_DIR + '/BUILD', offered.build);
      }
      if (!ok) throw new Error('the install did not finish');
      setJob('working', 'Restarting the service');
      await restart(ver);
    } catch (e) {
      if (!e.waits) ended(false, e.message || e);
      setJob('error', String(e.message || e));
      try {
        fs.unlinkSync(f);
      } catch (_) {}
    }
  }

  // the test builds on offer: one pre-release per branch
  async function tests() {
    try {
      const all = JSON.parse((await fetch.read(baseRepo() + '/releases?per_page=40', GITHUB)).body.toString());
      const builds = all
        .filter(r => r.prerelease && TEST_TAG.test(r.tag_name || ''))
        .slice(0, 20)
        .map(r => {
          let service = null,
            frontend = null;
          for (const a of r.assets || []) {
            let m = /^com\.cleanyourtv\.manager_(\d+\.\d+\.\d+)_all\.ipk$/.exec(a.name);
            if (m) service = m[1];
            m = /^frontend-(\d+\.\d+\.\d+)\.tgz$/.exec(a.name);
            if (m) frontend = m[1];
          }
          const branch = String(r.name || r.tag_name)
            .replace(/^Test build:\s*/, '')
            .slice(0, 60);
          return { tag: r.tag_name, branch, build: buildInBody(r.body), published: r.published_at, service, frontend };
        });
      return { channel: channel(), builds };
    } catch (e) {
      return { channel: channel(), builds: [], error: String(e.message || e) };
    }
  }
  // { tag: "test-<branch>" } or { tag: "" } for the stable releases; returns an error text or ''
  async function setChannel(tag) {
    const t = String(tag || '');
    if (t && !TEST_TAG.test(t)) return 'not a test build';
    if (busy()) return 'an update is running';
    try {
      if (t) fs.writeFileSync(P.CHANNEL, t + '\n');
      else fs.unlinkSync(P.CHANNEL);
    } catch (_) {}
    release = null;
    releaseAt = 0;
    await check();
    return '';
  }

  return {
    check,
    status,
    stale,
    job: () => job,
    busy,
    tests,
    setChannel,
    updateFrontend,
    rollbackFrontend,
    updateService,
    recover,
    frontendLoaded: v => {
      frontendOk = v;
    },
    repo: () =>
      releaseUrl(config.get())
        .replace(/^https?:\/\/[^/]+\/repos\//, '')
        .replace(/\/releases.*$/, ''),
  };
}

module.exports = {
  create,
  installedBuild,
  latest,
  download,
  packageInfo,
  plainNotes,
  differs,
  channel,
  repo,
};
