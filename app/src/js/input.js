/* ---------- input: tap OK to open, hold OK for options ---------- */
var lastMove = 0,
  snapT = 0,
  downT = 0,
  held = false,
  downEnter = false,
  swallowUp = false,
  pressT = 0,
  lastKey = 0,
  lastMX = -1,
  lastMY = -1,
  lastEnter = 0,
  menuHold = false;
function hit(e) {
  e.addEventListener('mousedown', function () {
    held = false;
    clearTimeout(pressT);
    pressT = setTimeout(function () {
      held = true;
      options(e);
    }, 650);
  });
  e.addEventListener('mouseup', function () {
    clearTimeout(pressT);
  });
  e.addEventListener('click', function () {
    if (held) {
      held = false;
      return;
    }
    act(e);
  });
}
function options(e) {
  if (standalone && !perfReady) return toast(t('Helper not reachable, retrying...'));
  if (e._a && !e._a.sys) appMenu(e._a);
  else if (e._o && !e._o.fixed) barMenu(e._o);
}

/* Pointer focus follows real pointer movement only: a tile sliding under a still cursor, a cursor jitter when
   the remote is picked up, or a pointer move right after a button press must not steal the focus. */
document.addEventListener('mousemove', function (ev) {
  if (stack.length || LIVE.on || CalmFind.active() || Date.now() - lastKey < 1500) return;
  if (lastMX < 0) {
    lastMX = ev.clientX;
    lastMY = ev.clientY;
    return;
  }
  if (Math.abs(ev.clientX - lastMX) + Math.abs(ev.clientY - lastMY) < 24) return;
  lastMX = ev.clientX;
  lastMY = ev.clientY;
  var fav = ev.target.closest ? ev.target.closest('.favs .mc') : null,
    el = ev.target.closest ? ev.target.closest('.tile,.pill') : null,
    p = el && posOf(el);
  if (fav) homeFavs.focus(+fav.getAttribute('data-i')); /* the pointer on a favourite over the dock */
  if (p) homeFavs.close();
  if (p && !(p[0] === r && p[1] === c)) setFocus(p[0], p[1]);
});

document.addEventListener('keydown', function (e) {
  var k = e.keyCode;
  lastKey = Date.now();
  if (LIVE.on) {
    LIVE.key(e);
    return;
  }
  if (CalmFind.active()) {
    if (k === 13) {
      if (downEnter && lastKey - lastEnter < 1500) {
        lastEnter = lastKey;
        e.preventDefault();
        return;
      }
      downEnter = swallowUp = true;
      lastEnter = lastKey;
    }
    if (findKey(k, e)) e.preventDefault();
    return;
  }
  if (stack.length) {
    if (k === 13) {
      if (downEnter && Date.now() - lastEnter < 1500) {
        lastEnter = Date.now();
        e.preventDefault();
        return;
      }
      downEnter = true;
      lastEnter = Date.now();
      swallowUp = true;
      /* a row with a hold action (an input) opens on release; held, it shows its options */
      var mh = stack[stack.length - 1],
        heldRow = mh.items[mh.idx];
      if (heldRow && heldRow.hold) {
        menuHold = true;
        held = false;
        clearTimeout(downT);
        downT = setTimeout(function () {
          held = true;
          heldRow.hold();
        }, 650);
        e.preventDefault();
        return;
      }
    }
    if (menuKey(k)) e.preventDefault();
    return;
  }
  if (RB.on) {
    RB.key(k, e.repeat); /* the Remote buttons screen */
    e.preventDefault();
    return;
  }
  if (!rows[r] || !rows[r].length) return;
  if (homeFavs.key(k)) {
    e.preventDefault(); /* the favourites over the dock */
    return;
  }
  if ((TH.overlay || TH.push) && r >= 2 && (k === 461 || k === 27 || k === 8)) {
    setFocus(1, Math.min(c, rows[1].length - 1));
    e.preventDefault();
    return;
  } /* Back closes the grid overlay */
  if (k === 461 || k === 27 || k === 8) {
    runningMenu();
    e.preventDefault();
    return;
  } /* Back on the home screen: the running apps */
  if (zeroKey(k)) {
    e.preventDefault(); /* 0 three times: the hidden System panel */
    return;
  }
  var n = dockKey(k);
  if (n) {
    if (!e.repeat) openNth(n); /* 1-9 and the colour keys: the dock's apps */
    e.preventDefault();
    return;
  }
  if (k >= 37 && k <= 40) {
    if (!duplicateWheelKey(k)) moveHome(k, e.repeat);
  } else if (k === 13) {
    /* webOS repeats keydown while OK is held, sometimes without e.repeat: only the first one starts the hold timer */
    if (!downEnter || Date.now() - lastEnter > 1500) {
      downEnter = true;
      held = false;
      clearTimeout(downT);
      var t = rows[r][c];
      t.classList.add('press');
      downT = setTimeout(function () {
        held = true;
        t.classList.remove('press');
        options(t);
      }, 650);
    }
    lastEnter = Date.now();
  } else return;
  e.preventDefault();
});
document.addEventListener('keyup', function (e) {
  if (LIVE.on) {
    lastKey = Date.now();
    downEnter = false;
    LIVE.keyup(e);
    return;
  }
  if (e.keyCode !== 13) return;
  lastKey = Date.now();
  clearTimeout(downT);
  if (homeFavs.ok) {
    homeFavs.ok = false;
    downEnter = false;
    if (homeFavs.on) homeFavs.open(homeFavs.i);
    return;
  }
  var pr = document.querySelector('.press');
  if (pr) pr.classList.remove('press');
  if (menuHold) {
    var wasHeld = held;
    menuHold = false;
    swallowUp = false;
    downEnter = false;
    held = false;
    if (!wasHeld) pickMenu();
    return;
  }
  if (swallowUp) {
    swallowUp = false;
    downEnter = false;
    return;
  }
  if (downEnter && !held && rows[r] && rows[r][c] && !CalmFind.active()) act(rows[r][c]);
  downEnter = false;
  held = false;
});
/* launching Home with {inputs:true} opens the Inputs list */
function wantInputs() {
  var p = {};
  try {
    p = JSON.parse(webOSSystem.launchParams || '{}');
  } catch (e) {}
  if (p && p.calmFind === true) {
    if (RB.on) RB.close();
    closeMenus();
    showFind(p.calmFromSwitch === true);
    return;
  }
  CalmFind.close();
  if (p && p.inputs) {
    closeMenus();
    inputsMenu();
  } else if (p && p.live && liveOn()) {
    closeMenus();
    LIVE.enter(!!p.guide);
  }
}
document.addEventListener('webOSRelaunch', function () {
  var p = {};
  try {
    p = JSON.parse(webOSSystem.launchParams || '{}');
  } catch (e) {}
  if (LIVE.on && p && p.guide && liveOn()) {
    LIVE.toggleGuide();
    return;
  } /* the Guide button while Live TV is open */
  if (LIVE.on) LIVE.exit();
  homeFavs.close(); /* the Home key: back to the dock */
  load(true);
  wantInputs();
});
document.addEventListener('visibilitychange', function () {
  if (document.hidden) {
    if (LIVE.on) LIVE.exit();
    phoneListen(false);
    CalmFind.close();
    clearTimeout(pressT);
    clearTimeout(downT);
    held = downEnter = menuHold = swallowUp = false;
    var pressed = document.querySelector('.press');
    if (pressed) pressed.classList.remove('press');
    closeRunningMenu();
  } else {
    tick();
    load(true);
  }
});

function tick() {
  if (document.hidden) return;
  var d = new Date(),
    time = $('time'),
    date = $('date'),
    stamp,
    day;
  try {
    stamp = d.toLocaleTimeString(LOC, clockOpts());
    day = d.toLocaleDateString(LOC, { weekday: 'long', day: 'numeric', month: 'long' }) + weatherText() + vpnText();
  } catch (e) {
    stamp = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  }
  if (time.textContent !== stamp) time.textContent = stamp;
  if (day !== undefined && date.textContent !== day) date.textContent = day;
}
setInterval(tick, 15000);
tick();
