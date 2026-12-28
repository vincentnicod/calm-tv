/* ---------- layout ---------- */
function rebuild() {
  var by = {};
  apps.forEach(function (a) {
    by[a.id] = a;
  });
  var di = dockIds(),
    dock = di.map(function (i) {
      return by[i];
    });
  var rest = apps
    .filter(function (a) {
      return !isHidden(a.id) && di.indexOf(a.id) < 0;
    })
    .sort(byOrder);
  var oldE = rows[r] && rows[r][c],
    keep = oldE && oldE._a ? oldE._a.id : null;
  if (oldE) oldE.classList.remove('f');
  var dk = $('dock'),
    gd = $('grid'),
    bar = $('bar');
  dk.textContent = '';
  gd.textContent = '';
  bar.textContent = '';
  var d = dock.map(function (a) {
    var t = tile(a);
    dk.appendChild(t);
    fit(t, true);
    return t;
  });
  var g = rest.map(function (a) {
    var t = tile(a, !perfReady && (TH.overlay || TH.push) && r < 2);
    gd.appendChild(t);
    fit(t, false);
    return t;
  });
  document.body.classList.toggle('has-grid', g.length > 0);
  var ds = document.body.getAttribute('data-dockstyle');
  if (ds === 'logo' || ds === 'glass' || ds === 'paper') d.forEach(monoTile);
  glassAlign(g, false); /* a tile that left a glass dock for the grid loses its glass position */
  glassAlign(d, ds === 'glass');
  var tb = shownBar()
    .concat([{ label: 'Customise', icon: 'edit', action: 'customize', fixed: true }])
    .map(function (o) {
      var p = document.createElement('div');
      p.className = 'pill';
      p._o = o;
      p.setAttribute('data-icon', o.icon || '');
      p.innerHTML = svg(o.icon) + '<span></span>';
      p.lastChild.textContent = barLabel(o);
      p.setAttribute('data-label', barLabel(o)); /* shown under a round button when it has the focus */
      hit(p);
      bar.appendChild(p);
      return p;
    });
  document.body.classList.toggle('wide-bar', tb.length > 4);
  rows = [tb, d.length ? d : tb];
  for (var i = 0; i < g.length; i += TH.cols) rows.push(g.slice(i, i + TH.cols));
  var nr = Math.min(r, rows.length - 1),
    nc = c;
  if (keep && tiles[keep]) {
    var p = posOf(tiles[keep]);
    if (p) {
      nr = p[0];
      nc = p[1];
    }
  }
  setFocus(nr, nc, true);
  CalmFind.refresh();
}

/* Normalize the saved layout and the live response identically. Synthetic cards are added by the page. */
function layoutKey(list, settings, counts, canSwitch) {
  var rank = Object.keys(counts).sort(function (a, b) {
    return counts[b] - counts[a];
  });
  return JSON.stringify([
    list
      .filter(function (a) {
        return a.id !== '__hdmi' && a.id !== '__live';
      })
      .map(function (a) {
        return [a.id, a.title, a.input, !!a.off, a.icon, !!a.removable, !!a.systemApp];
      }),
    settings,
    canSwitch,
    rank,
  ]);
}
function readyLayout() {
  if (perfReady) return;
  perfReady = true;
  if (standalone) {
    clearStartup();
    clearTimeout(toastT);
    $('toast').classList.remove('on');
    cacheDockIcons();
    if (cfg.theme && cfg.theme.wallpaper) applyTheme(cfg.theme);
  }
  perfMark('launcher ready ' + Math.round(performance.now()));
}

/* One return to Home can send both visibility and relaunch. Only share a recent, still pending read.
   Explicit settings changes always start a new read. A late response must never undo a newer one. */
var loadId = 0,
  loadStarted = 0,
  loadPending = false,
  loadRetry = 0;
function load(resume) {
  var now = performance.now();
  if (resume === true && loadPending && now - loadStarted < 200) return;
  var request = ++loadId;
  loadPending = true;
  loadStarted = now;
  clearTimeout(loadRetry);
  api('/api/apps')
    .then(function (x) {
      if (request !== loadId) return;
      loadPending = false;
      // The app manager can answer with an empty list during boot. Keep the working cached dock.
      if (standalone && (!x.apps || !x.apps.length)) throw new Error('Apps not ready');
      switchAvailable = x.switchAvailable === true;
      phoneListen(x.phoneRemote === true);
      refreshInputs();
      setTimeout(refreshWeather, 0); /* after cfg is read below */
      if (x.version && oldSvc(x.version) && !warned) {
        warned = true;
        toast('The service (' + x.version + ') is older than this launcher needs: update it in the Calm TV manager');
      }
      usage = x.usage || {};
      var sig = layoutKey(x.apps, x.config || {}, usage, switchAvailable);
      retryTileIcons();
      if (sig === lastSig) {
        if (!perfReady) perfMark('launcher reused layout');
        readyLayout();
        return;
      }
      lastSig = sig;
      apps = x.apps.map(function (a) {
        return a.input
          ? { id: a.id, title: a.title, input: a.input, off: !!a.off }
          : { id: a.id, title: a.title, icon: a.icon, systemApp: a.systemApp === true, removable: a.removable === true };
      });
      cfg = x.config || {};
      applyTheme(cfg.theme);
      apps.push({ id: '__hdmi', title: 'HDMI' });
      if (liveOn()) apps.push({ id: '__live', title: t('Live TV') });
      store();
      rebuild();
      if (standalone && perfReady) cacheDockIcons();
      homeFavs.read(true);
      /* the favourites the dock starts with, and their automatic looks, are saved once: the Input key's picker reads them */
      if (!cfg.dock && dockIds().length) saveStartingDock();
      readyLayout();
    })
    .catch(function () {
      if (request !== loadId) return;
      loadPending = false;
      if (!standalone || performance.now() > 30000) toast(t('Helper not reachable, retrying...'));
      if (standalone && !apps.length) showStartup();
      loadRetry = setTimeout(load, standalone && performance.now() < 25000 ? 850 : 3000);
    });
}
