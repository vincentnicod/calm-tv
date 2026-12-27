/* ---------- tiles (built once per app, reused across rebuilds) ---------- */
/* A tile is the picture (.face, which crops a picture that fills it) and its name under it (.cap). A tile is rebuilt when its name or
   drawn icon changes (calm.js, look); the HDMI card's name follows the inputs and is updated in place (hdmiPaint). */
function tile(a, deferIcon) {
  var lk = look(a),
    sig = (a.icon || '') + '|' + lk.glyph + '|' + (a.id === '__hdmi' ? '' : lk.label);
  /* a kept tile takes the app's latest details: the first paint comes from the saved list, which can be older (no removable) */
  if (tiles[a.id] && tiles[a.id]._sig === sig) {
    tiles[a.id]._a = a;
    if (!deferIcon && tiles[a.id]._startIcon) tiles[a.id]._startIcon();
    tiles[a.id].classList.toggle('nosignal', !!a.off);
    return tiles[a.id];
  }
  var d = document.createElement('div'),
    tint = document.createElement('div'),
    face = document.createElement('div'),
    cap = document.createElement('div');
  d.className = 'tile' + (a.sys ? ' sys' : '') + (a.off ? ' nosignal' : '');
  d._a = a;
  d._sig = sig;
  tiles[a.id] = d;
  hit(d);
  tint.className = 'tint'; /* the app's colour on a focused card (dock.style card) */
  face.className = 'face';
  cap.className = 'cap';
  cap.textContent = lk.label;
  d.appendChild(tint);
  d.appendChild(face);
  d.appendChild(cap);
  if (a.sys) {
    face.innerHTML = svg(a.icon) + '<div class="slab">' + 'LG Home' + '</div>';
    return d;
  }
  if (lk.glyph) {
    glyphTile(d, face, lk.glyph);
    if (a.id === '__hdmi') hdmiPaint();
    return d;
  }
  var known = colors[a.id];
  if (known) {
    paint(d, known);
    d._col = known;
  }
  var i = new Image();
  i.alt = '';
  i.decoding = 'async';
  d._i = i;
  if (standalone || !known) i.crossOrigin = 'anonymous';
  i.onload = function () {
    d._iconFailed = false;
    if (standalone && d.parentNode && d.parentNode.id === 'dock' && !d._cachedIcon) cacheDockIcons();
    if (d._iconText) {
      d._iconText.remove();
      d._iconText = null;
    }
    if (!i.parentNode) face.appendChild(i);
    if (!colors[a.id]) {
      var col = iconColor(i, a.id);
      d._col = col;
      paint(d, col);
      fit(d, !!(d.parentNode && d.parentNode.id === 'dock'));
      if (!col.t) {
        colors[a.id] = col;
        storeSoon();
      }
      if (rows[r] && rows[r][c] === d) glowNow(d);
    }
  };
  i.onerror = function () {
    d._iconFailed = true;
    i.remove();
    if (!d._iconText) {
      var t = document.createElement('div');
      t.className = 't';
      t.textContent = lk.label;
      d._iconText = t;
      face.appendChild(t);
    }
    if (!colors[a.id]) {
      var f = hsl2rgb(hashHue(a.id), 0.42, 0.42);
      paint(d, { c: f, b: hsl2rgb(hashHue(a.id), 0.4, 0.2) });
    }
  }; /* not remembered: a failed load must not pin a made-up colour */
  d._startIcon = function () {
    d._startIcon = null;
    var cachedIcon = standalone && !perfReady && dockIds().indexOf(a.id) >= 0 && dockIcon(a);
    i.src = a.id === '__live' ? LIVE_ICON : cachedIcon || API + '/icon/' + encodeURIComponent(a.id);
    if (cachedIcon) d._cachedIcon = true;
    face.appendChild(i);
    if (i.decode) i.decode().catch(function () {});
  };
  if (deferIcon) {
    // Hidden grid pictures must not compete with visible dock images or hold up the window load event.
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        if (tiles[a.id] === d && d._startIcon && d.parentNode) d._startIcon();
      });
    });
  } else d._startIcon();
  return d;
}

/* the first paint can beat the service, and a kept tile is not drawn again: once the service answers, icons that failed are asked for
   again, twice at most. The text stays until a picture really loads. The dock's white logos have their own picture (calm.js, retryMono). */
function retryTileIcons() {
  Object.keys(tiles).forEach(function (id) {
    var d = tiles[id];
    if (id === '__live') return;
    retryMono(d);
    if (d._cachedIcon && d._i) {
      d._cachedIcon = false;
      d._i.src = API + '/icon/' + encodeURIComponent(id);
      return;
    }
    if (!d._iconFailed || !d._i || (d._iconTries || 0) >= 2) return;
    d._iconFailed = false;
    d._iconTries = (d._iconTries || 0) + 1;
    d._i.src = API + '/icon/' + encodeURIComponent(id) + '?retry=' + d._iconTries;
  });
}

/* ---------- ambient glow: two layers cross-fade, updated only once focus settles ---------- */
function glowNow(e) {
  var col = TH.glow || e.style.getPropertyValue('--c') || '74,84,112';
  if (col === gColor) return;
  gColor = col;
  var on = gSide ? $('gB') : $('gA'),
    off = gSide ? $('gA') : $('gB');
  gSide ^= 1;
  on.style.setProperty('--c', col);
  on.classList.add('on');
  off.classList.remove('on');
}
function glowSoon(e) {
  clearTimeout(gT);
  gT = setTimeout(function () {
    glowNow(e);
  }, 110);
}
