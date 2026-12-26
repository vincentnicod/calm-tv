/* Only the separate IPK has this marker. The normal mounted page keeps its old behaviour. */
var standalone = document.documentElement.getAttribute('data-calm-home') === 'standalone';
var startupPanel = null;
function clearStartup() {
  if (startupPanel) startupPanel.remove();
  startupPanel = null;
}
function showStartup() {
  if (startupPanel || document.hidden || apps.length) return;
  startupPanel = document.createElement('div');
  startupPanel.style.cssText = 'position:fixed;left:8%;bottom:12%;font:400 40px sans-serif;color:white';
  startupPanel.textContent = 'Calm';
  document.body.appendChild(startupPanel);
}
/* webOS can bring Home up before the Homebrew startup scripts. Use the platform directly
   for a local tile press during that window. Find, phone and Switch keep their service checks. */
function directLaunch(id, params) {
  var Bridge = window.WebOSServiceBridge || window.PalmServiceBridge;
  var bridge,
    timer,
    done = false;
  function finish(ok) {
    if (done) return;
    done = true;
    clearTimeout(timer);
    try {
      if (bridge) bridge.cancel();
    } catch (e) {}
    if (!ok && !document.hidden) toast(t('Could not open') + ' ' + id);
  }
  if (!Bridge || !/^[a-zA-Z0-9_.-]{1,120}$/.test(id) || id === 'com.cleanyourtv.calm') return finish(false);
  try {
    bridge = new Bridge();
    timer = setTimeout(function () {
      finish(false);
    }, 5000);
    bridge.onservicecallback = function (message) {
      try {
        finish(JSON.parse(message).returnValue === true);
      } catch (e) {
        finish(false);
      }
    };
    bridge.call('luna://com.webos.applicationManager/launch', JSON.stringify({ id: id, params: params || {} }));
  } catch (e) {
    finish(false);
  }
}

/* Small per-dock thumbnails, kept separately so a full quota cannot invalidate the settings.
   Never save credentials, input URLs or private page content in the IPK. */
var dockCacheKey = 'calm.dock.images.v1',
  iconTimer = 0;
function dockIcon(a) {
  try {
    var entry = JSON.parse(localStorage.getItem(dockCacheKey) || '{}')[a.id];
    if (entry && entry.icon === a.icon && /^data:image\/png;base64,/.test(entry.src)) return entry.src;
  } catch (e) {}
  return '';
}
function cacheDockIcons() {
  clearTimeout(iconTimer);
  iconTimer = setTimeout(function () {
    var images = {};
    dockIds()
      .slice(0, 8)
      .forEach(function (id) {
        var d = tiles[id],
          i = d && d._i;
        if (!i || id === '__live') return;
        var saved = dockIcon(d._a);
        if (saved) images[id] = { icon: d._a.icon, src: saved };
        if (!i.naturalWidth || !i.complete || i.src.indexOf('data:') === 0) return;
        try {
          var canvas = document.createElement('canvas'),
            scale = Math.min(1, 192 / Math.max(i.naturalWidth, i.naturalHeight));
          canvas.width = Math.max(1, Math.round(i.naturalWidth * scale));
          canvas.height = Math.max(1, Math.round(i.naturalHeight * scale));
          canvas.getContext('2d').drawImage(i, 0, 0, canvas.width, canvas.height);
          var src = canvas.toDataURL('image/png');
          if (src.length < 200000) images[id] = { icon: d._a.icon, src: src };
        } catch (e) {}
      });
    try {
      var json = JSON.stringify(images);
      if (localStorage.getItem(dockCacheKey) !== json) localStorage.setItem(dockCacheKey, json);
    } catch (e) {}
  }, 450);
}
