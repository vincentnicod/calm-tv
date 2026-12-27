/* Switch is always explicit. Home can also be launched by the picker with a request to show Find. */
var switchOpening = false,
  findFromSwitch = false;
function openSwitch(fromFind) {
  if (standalone && !perfReady) return toast(t('Helper not reachable, retrying...'));
  if (switchOpening) return;
  if (!switchAvailable) return toast(t('Switch is unavailable'));
  switchOpening = true;
  function done(x) {
    switchOpening = false;
    if (!x || x.returnValue !== true) toast(t('Switch is unavailable'));
  }
  api('/api/switch/open', { fromFind: fromFind === true }).then(done, function () {
    done();
  });
}
function showFind(fromSwitch) {
  findFromSwitch = fromSwitch === true;
  CalmFind.open();
}
function findKey(k, e) {
  var handled = CalmFind.key(k, e);
  if (!CalmFind.active() && findFromSwitch && handled && (k === 461 || k === 27 || k === 8)) {
    findFromSwitch = false;
    openSwitch(true);
  }
  return handled;
}

/* Wheel and D-pad use the same focus and a single target. Avoid replaying a detent as an arrow. */
var wheelTime = -1000,
  arrowTime = -1000,
  arrowCode = 0,
  wheelCode = 0,
  wheelSample = 0,
  wheelSum = 0;
function duplicateWheelKey(k) {
  var now = performance.now();
  if (now - wheelTime < 36 && (k === wheelCode || (wheelCode === 37 && k === 38) || (wheelCode === 39 && k === 40))) return true;
  arrowTime = now;
  arrowCode = k;
  return false;
}
function snapMove(repeat) {
  var now = performance.now();
  if (repeat || now - lastMove < 90) {
    document.body.classList.add('snap');
    clearTimeout(snapT);
    snapT = setTimeout(function () {
      document.body.classList.remove('snap');
    }, 180);
  }
  lastMove = now;
}
function moveHome(k, repeat) {
  if (!rows[r] || !rows[r].length) return;
  var len = rows[r].length;
  snapMove(repeat);
  if (k === 37 && c > 0) setFocus(r, c - 1);
  else if (k === 39 && c < len - 1) setFocus(r, c + 1);
  else if (k === 38 && r > 0) setFocus(r - 1, mapCol(len, rows[r - 1].length, c));
  else if (k === 40 && r < rows.length - 1) setFocus(r + 1, mapCol(len, rows[r + 1].length, c));
}
document.addEventListener(
  'wheel',
  function (e) {
    if (document.hidden || LIVE.on || e.ctrlKey) return;
    var delta = e.deltaY || e.deltaX;
    if (!delta) return;
    e.preventDefault();
    if (wake() || downEnter || menuHold) return;
    var now = performance.now(),
      step = delta > 0 ? 1 : -1,
      code = step > 0 ? 39 : 37;
    if (now - wheelSample > 180 || wheelSum * step < 0) wheelSum = 0;
    wheelSample = now;
    wheelSum += delta * (e.deltaMode ? 40 : 1);
    if (Math.abs(wheelSum) < 30) return;
    wheelSum = 0;
    if (now - arrowTime < 36 && (arrowCode === code || arrowCode === code + 1)) return;
    wheelTime = now;
    wheelCode = code;
    lastKey = Date.now();
    if (CalmFind.active()) return CalmFind.wheel(delta);
    if (stack.length) return menuKey(code + 1);
    if (RB.on) return RB.key(code + 1, false);
    if (!rows[r]) return;
    if (r >= 2 && ((step > 0 && c === rows[r].length - 1 && r + 1 < rows.length) || (step < 0 && c === 0 && r > 2))) {
      snapMove(true);
      setFocus(r + step, step > 0 ? 0 : rows[r - 1].length - 1);
    } else moveHome(code, true);
  },
  { passive: false }
);

/* Paired phone input is scoped to Calm. Never synthesise system keys or activate privileged menus. */
var phoneRequest = null,
  phoneRetry = 0,
  phoneEnabled = false;
function phoneDispatch(event) {
  if (document.hidden || LIVE.on || RB.on || stack.length || downEnter) return;
  var keys = { left: 37, right: 39, up: 38, down: 40, ok: 13, back: 461 },
    k = keys[event.action];
  wake();
  lastKey = Date.now();
  if (event.action === 'find' && typeof event.query === 'string') {
    if (!CalmFind.active()) findFromSwitch = false;
    CalmFind.open(event.query, event.first === true);
    return;
  }
  if (event.action === 'favourite') {
    var id = event.id;
    if (typeof id === 'string' && dockIds().indexOf(id) >= 0 && (cfg.dock || [])[event.index - 1] === id) {
      CalmFind.close();
      launch(id, null, true);
    }
    return;
  }
  if (typeof k !== 'number') return;
  if (CalmFind.active()) return findKey(k);
  if (!rows[r] || !rows[r][c]) return;
  if (k === 461) {
    if (r >= 2) setFocus(1, Math.min(c, rows[1].length - 1));
  } else if (k === 13) {
    var entry = rows[r][c];
    if (entry._o && (entry._o.action === 'find' || entry._o.action === 'switch')) act(entry);
    else if (entry._a && !entry._a.sys && entry._a.id.charAt(0) !== '_') launch(entry._a.id, null, true);
  } else moveHome(k, false);
}
function phoneListen(enabled) {
  phoneEnabled = enabled;
  if (!enabled || document.hidden) {
    clearTimeout(phoneRetry);
    phoneRetry = 0;
    var pending = phoneRequest;
    phoneRequest = null;
    if (pending) pending.abort();
    return;
  }
  if (phoneRequest || phoneRetry) return;
  var x = (phoneRequest = new XMLHttpRequest());
  x.open('GET', API + '/api/phone/wait');
  x.timeout = 30000;
  function retry() {
    if (phoneRequest !== x) return;
    phoneRequest = null;
    phoneRetry = setTimeout(function () {
      phoneRetry = 0;
      phoneListen(phoneEnabled);
    }, 2500);
  }
  x.ontimeout = x.onerror = retry;
  x.onload = function () {
    if (x !== phoneRequest) return;
    if (x.status !== 200) return retry();
    var msg;
    try {
      msg = JSON.parse(x.responseText);
    } catch (e) {
      return retry();
    }
    phoneRequest = null;
    if (!msg || msg.off || document.hidden) return phoneListen(false);
    if (msg.action) phoneDispatch(msg);
    phoneListen(phoneEnabled);
  };
  x.send();
}
