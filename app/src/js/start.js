/* first paint straight from the last known layout, then refresh from the helper */
try {
  var cached = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
  if (cached && cached.apps && cached.apps.length) {
    apps = cached.apps;
    switchAvailable = cached.switchAvailable === true;
    cfg = cached.cfg || {};
    applyTheme(cfg.theme);
    usage = cached.usage || {};
    colors = cached.colors || {};
    rebuild();
    // A successful cache draw with a saved dock can stay on screen if the service confirms it.
    if (
      cfg.dock &&
      apps.some(function (a) {
        return a.id === '__hdmi';
      }) &&
      apps.some(function (a) {
        return a.id === '__live';
      }) === liveOn()
    ) {
      lastSig = layoutKey(apps, cfg, usage, switchAvailable);
    }
    perfMark('launcher cached ' + Math.round(performance.now()));
  }
} catch (e) {}
load();
wantInputs();
if (!standalone) api('/api/frontend-ok', { version: VERSION }).catch(function () {}); // lets the manager know an updated launcher started
