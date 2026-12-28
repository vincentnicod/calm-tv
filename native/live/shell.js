/* Live TV in an app of its own, opened by the native Home. This part only starts it, passes it the keys and leaves. Everything
   between those is Classic's own live.js. ES5, for Chromium 68. */
var HOME = 'com.calmtv.calm.native',
  leaving = false,
  closeT = 0;
/* live.js tells Classic's weather picture that it is covered. There is none here. */
function weatherShown() {}
/* Classic's row of favourites over the dock, which Live TV tells of changes: the native Home has none yet. */
var homeFavs = { read: function () {} };
function params() {
  try {
    return JSON.parse(webOSSystem.launchParams || '{}') || {};
  } catch (e) {
    return {};
  }
}
function shut() {
  /* the picture is released first, so the TV gets its video decoder back even when it keeps the page */
  if (LIVE.on) LIVE.exit();
  window.close();
}
/* Back in Live TV shows Home again. The app closes once Home is there, or when the service does not answer. */
function leave() {
  if (leaving) return;
  leaving = true;
  api('/api/launch', { id: HOME }).then(shut, shut);
  setTimeout(shut, 4000);
}
function enter() {
  var p = params();
  cfg.clock = p.clock;
  LIVE.enter(p.guide === true);
}
document.addEventListener('keydown', function (e) {
  if (!LIVE.on) return;
  LIVE.key(e);
  if (!LIVE.on) leave();
});
/* OK acts when it is released where holding it means something else */
document.addEventListener('keyup', function (e) {
  if (!LIVE.on) return;
  LIVE.keyup(e);
  if (!LIVE.on) leave();
});
document.addEventListener('webOSRelaunch', function () {
  clearTimeout(closeT);
  leaving = false;
  if (!LIVE.on) enter();
  else if (params().guide === true) LIVE.toggleGuide(); /* the Guide button while Live TV is open */
});
document.addEventListener('visibilitychange', function () {
  clearTimeout(closeT);
  if (document.hidden) {
    if (LIVE.on) LIVE.exit();
    closeT = setTimeout(shut, 1000);
  } else if (!LIVE.on && !leaving) enter();
});
if (!document.hidden) enter();
