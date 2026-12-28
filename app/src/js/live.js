/* ---------- Live TV (plays the user's M3U playlist in the TV's own video player) ---------- */
var LIVE_ICON =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 130 130"><rect width="130" height="130" fill="#ef4f5f"/><rect x="25" y="36" width="80" height="54" rx="13" fill="none" stroke="#fff" stroke-width="8"/><path d="M58 52 L58 74 L77 63 Z" fill="#fff"/><path d="M48 104 H82" stroke="#fff" stroke-width="8" stroke-linecap="round"/></svg>'
  );
/* One direction, one thing. While a channel plays: Up and Down change the channel, OK shows the actions, Left opens the channels, Right the
   programme of this channel, Back goes Home. Every panel closes with Back, one at a time. */
var LIVE = (function () {
  var chans = [],
    groups = [],
    byNum = {},
    byKey = {},
    cur = 0,
    epgNow = {},
    full = {},
    video = null,
    variants = [],
    vi = 0,
    beginT = 0,
    pend = false,
    osdT = 0,
    numT = 0,
    numBuf = '',
    spinT = 0,
    failed = false,
    loaded = false,
    setupT = 0;
  var streams = [],
    si = 0,
    reloads = 0,
    started = false,
    stallT = 0,
    playedT = 0,
    steadyT = 0,
    gen = 0,
    toastT = 0,
    statsT = 0;
  var S = { fav: [], recent: [], failed: {}, hidden: [] },
    F = { cc: '', lang: '', q: '' },
    Q = '',
    fac = { cc: [], lang: [], q: [] },
    searching = false,
    stats = false;
  var A = { open: false, i: 0, items: [] } /* the actions under the banner */,
    L = { open: false, col: 'c', gi: 0, gs: [], ci: 0, list: [] } /* the channels: groups on the left, channels on the right */,
    D = { open: false, c: null, i: 0, list: [], from: false } /* one channel's programme */,
    R = { open: false, i: 0, list: [] } /* the channels watched last (hold OK) */,
    X = { open: false, i: 0, items: [], why: '', more: '', n: 0, t: 0 } /* a channel that does not play */,
    FP = { open: false, i: 0 } /* filters */,
    M = { open: false, i: 0, title: '', items: [] } /* a menu: More, audio and subtitles, a channel's options */,
    PA = { on: false, at: 0, pos: 0, behind: 0, moved: true, t: 0 } /* pause, and how far behind live the picture is */,
    o = { on: false };
  var tuneAt = 0; /* when the channel was chosen, for the timing in perfMark */
  var START_MS = 15000,
    STALL_MS = 8000,
    ROWS = 9,
    GROUPS = 14,
    BANNER_MS = 4000,
    ACTIONS_MS = 8000,
    DIM_MS = 5 * 60000,
    DARK_MS = 15 * 60000,
    AGAIN = [5, 15, 30, 60]; /* seconds before a channel that failed is tried again by itself */
  function lesc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }
  function layer(id, on) {
    $(id).classList.toggle('on', !!on);
  }
  function msg(h) {
    setHtml($('lv-msg'), h);
    layer('lv-msg', true);
  }
  function toastL(s, ms) {
    var e = $('lv-toast');
    e.textContent = s;
    layer('lv-toast', true);
    clearTimeout(toastT);
    toastT = setTimeout(function () {
      layer('lv-toast', false);
    }, ms || 2200);
  }
  function nowS() {
    return Math.floor(Date.now() / 1000);
  }
  function keep(k, v) {
    try {
      localStorage.setItem(k, v);
    } catch (e) {}
  }
  function kept(k) {
    try {
      return localStorage.getItem(k) || '';
    } catch (e) {
      return '';
    }
  }

  /* ---------- names, logos, icons ---------- */
  /* "FR| TF1 FHD" reads as TF1: the country code in front and the quality words behind say nothing on a screen that has groups. The
     quality comes back (dup) when two channels would read the same. */
  function cleanName(n) {
    var s = String(n || '')
      .replace(/^\s*[|\[(]?\s*[A-Z]{2,3}\s*[|:\])]\s*/, '')
      .replace(/(\s+[\[(]?(?:UHD|FHD|HD|SD|4K|HEVC|H265|1080p|720p|RAW)[\])]?)+\s*$/i, '')
      .trim();
    return s || String(n || '');
  }
  function short(n) {
    var w = cleanName(n)
        .replace(/[^\w\u00c0-\u024f\d ]+/g, ' ')
        .trim()
        .split(/\s+/),
      a = w.join(' ');
    if (a.length <= 5) return a;
    if (w.length > 1) {
      var last = /^\d+$/.test(w[w.length - 1]) ? w.pop() : '';
      return (
        w
          .slice(0, 2)
          .map(function (x) {
            return x.charAt(0);
          })
          .join('')
          .toUpperCase() + last
      ).slice(0, 5);
    }
    return a.slice(0, 3);
  }
  /* the letters are under the logo: a logo that does not load is taken away (the error listener below) and they show */
  function tileHtml(c, cls) {
    return '<div class="lt ' + (cls || '') + '"' + logoAttr(c) + '>' + tileText(c) + '</div>';
  }
  function tileText(c) {
    return '<span>' + lesc(short(c.name)) + '</span>';
  }
  function logoAttr(c) {
    return c.logo && !badLogo[c.logo] ? ' data-l="' + lesc(c.logo) + '"' : '';
  }
  var badLogo = {};
  /* Logos: a tile starts with its letters (data-l: the address). A logo that was shown before is put in at once; the others are asked for when
     the list rests, so rows that fly past while an arrow is held load nothing, and each shows only once it is decoded. The last LOGOS are kept. */
  var LOGOS = 40,
    logos = {},
    logoOrder = [],
    logoWait = {},
    logoT = 0,
    logoAt = 0;
  function putLogo(tile, url) {
    var i = logos[url].cloneNode(false);
    tile.removeAttribute('data-l');
    tile.appendChild(i);
  }
  function logosIn(root) {
    var a = root.querySelectorAll('.lt[data-l]'),
      more = false,
      i,
      u;
    if (root.getAttribute('data-l')) a = [root];
    for (i = 0; i < a.length; i++) {
      u = a[i].getAttribute('data-l');
      if (logos[u]) putLogo(a[i], u);
      else more = true;
    }
    if (!more) return;
    var now = Date.now(),
      rested = now - logoAt > 300;
    logoAt = now;
    clearTimeout(logoT);
    logoT = setTimeout(loadLogos, rested ? 30 : 180);
  }
  function loadLogos() {
    var a = $('lv').querySelectorAll('.lt[data-l]'),
      want = {},
      i;
    for (i = 0; i < a.length; i++) want[a[i].getAttribute('data-l')] = 1;
    /* a logo still on its way for a row that is gone gives its place to the ones on screen */
    Object.keys(logoWait).forEach(function (u) {
      if (want[u]) return;
      logoWait[u].onload = logoWait[u].onerror = null;
      logoWait[u].src = '';
      delete logoWait[u];
    });
    Object.keys(want).forEach(function (u) {
      if (!logoWait[u] && !logos[u] && !badLogo[u]) loadLogo(u);
    });
  }
  function loadLogo(u) {
    var img = (logoWait[u] = new Image());
    function ready() {
      if (logoWait[u] !== img) return;
      delete logoWait[u];
      logos[u] = img;
      logoOrder.push(u);
      if (logoOrder.length > LOGOS) delete logos[logoOrder.shift()];
      [].forEach.call($('lv').querySelectorAll('.lt[data-l]'), function (e) {
        if (e.getAttribute('data-l') === u) putLogo(e, u);
      });
    }
    img.alt = '';
    img.decoding = 'async';
    img.onload = function () {
      if (img.decode) img.decode().then(ready, ready);
      else ready();
    };
    img.onerror = function () {
      delete logoWait[u];
      badLogo[u] = 1;
    };
    img.src = u;
  }

  /* ---------- drawing: only what changed ----------
     items: { k: key, s: what it shows, c: class, h: function that gives its HTML, d: data-k, i: data-i, p: programme of its progress line, t: tag }.
     An element with the same key and the same s stays: at most its class changes. Anything else becomes a new element, never new text in an old
     one (webOS 5 can leave the old text on the screen). */
  function sync(box, items) {
    var old = box._r || {},
      now = {},
      moved = false,
      at,
      e,
      x,
      i,
      k;
    for (i = 0; i < items.length; i++) {
      x = items[i];
      e = old[x.k];
      now[x.k] = e && e.parentNode === box && e._s === x.s ? e : null;
    }
    for (k in old)
      if (old[k] !== now[k] && old[k].parentNode === box) {
        box.removeChild(old[k]);
        moved = true;
      }
    at = box.firstChild;
    for (i = 0; i < items.length; i++) {
      x = items[i];
      e = now[x.k];
      if (!e) {
        e = now[x.k] = document.createElement(x.t || 'div');
        e._s = x.s;
        e._c = x.c || '';
        e.className = e._c;
        if (x.d) {
          e.setAttribute('data-k', x.d);
          e.setAttribute('data-i', x.i);
          e._i = x.i;
        }
        if (x.l) e.setAttribute('data-l', x.l);
        if (x.h) e.innerHTML = x.h();
        logosIn(e);
      } else {
        if (e._c !== (x.c || '')) e.className = e._c = x.c || '';
        if (x.d && e._i !== x.i) e.setAttribute('data-i', (e._i = x.i));
      }
      if (x.p) bar(e, x.p);
      if (e === at) at = at.nextSibling;
      else {
        box.insertBefore(e, at);
        moved = true;
      }
    }
    while (at) {
      x = at.nextSibling;
      box.removeChild(at);
      at = x;
    }
    if (moved && OLDGPU && box.parentNode && box.id) {
      /* as setHtml does there, but the rows move into the new box as they are */
      e = box.cloneNode(false);
      while (box.firstChild) e.appendChild(box.firstChild);
      box.parentNode.replaceChild(e, box);
      box = e;
    }
    box._r = now;
    return box;
  }
  function bar(e, p) {
    var b = e._b || (e._b = e.querySelector('.lb i')),
      v = (pct(p) / 100).toFixed(3);
    if (b && e._v !== v) b.style.transform = 'scaleX(' + (e._v = v) + ')';
  }
  /* one text or piece of HTML: a new node when it changed, nothing when not */
  function put(id, h) {
    var e = $(id);
    if (e._h === h) return;
    e.innerHTML = '';
    setHtml(e, h)._h = h;
  }
  function pills(list, at, kind) {
    return list.map(function (it, i) {
      return {
        k: i,
        s: it.label + '|' + (it.icon || ''),
        c: 'lp' + (i === at ? ' f' : ''),
        d: kind,
        i: i,
        h: function () {
          return (it.icon || '') + '<span>' + lesc(it.label) + '</span>';
        },
      };
    });
  }
  var IC = {
    pause:
      '<svg class="ic" viewBox="0 0 24 24"><rect x="5" y="3.5" width="5" height="17" rx="1.6"/><rect x="14" y="3.5" width="5" height="17" rx="1.6"/></svg>',
    play: '<svg class="ic" viewBox="0 0 24 24"><path d="M7 3.8v16.4a.9.9 0 0 0 1.4.75l12-8.2a.9.9 0 0 0 0-1.5l-12-8.2A.9.9 0 0 0 7 3.8z"/></svg>',
    live: '<i class="ldot"></i>',
    go: '<svg class="go" viewBox="0 0 24 24"><path d="M8 4l9 8-9 8z"/></svg>' /* on the row with the focus: Right opens the programme */,
    star: '<svg class="st" viewBox="0 0 24 24"><path d="M12 2l3 7 7 .6-5.3 4.7 1.7 7.2L12 17.8 5.6 21.5l1.7-7.2L2 9.6 9 9z"/></svg>',
    bars: '<svg class="bars" viewBox="0 0 24 24"><rect x="3" y="10" width="4" height="11" rx="2"/><rect x="10" y="4" width="4" height="17" rx="2"/><rect x="17" y="13" width="4" height="8" rx="2"/></svg>',
  };
  function pillHtml(it, i, on, kind) {
    return (
      '<div class="lp' +
      (on ? ' f' : '') +
      '" data-k="' +
      kind +
      '" data-i="' +
      i +
      '">' +
      (it.icon || '') +
      '<span>' +
      lesc(it.label) +
      '</span></div>'
    );
  }

  /* A plain .m3u8 address is set as the element's src (the type is not needed); anything else keeps its <source type> variants. */
  function variantsFor(url) {
    var v = [];
    if (/\.m3u8(\?|$)/.test(url)) return [{ src: url, type: '' }];
    /* An Xtream .ts link plays at once as a plain src (1-2 s); the provider's HLS and a typed .ts on webOS 5/6 only stall until START_MS.
       They stay as fallbacks (issues 9 and 13). */
    if (/\/live\/.+\.ts(\?|$)/.test(url)) {
      v.push({ src: url, type: '' });
      v.push({ src: url.replace(/\.ts(\?|$)/, '.m3u8$1'), type: 'application/x-mpegURL' });
      v.push({ src: url, type: 'application/x-mpegURL' });
      return v;
    }
    v.push({ src: url, type: 'application/x-mpegURL' });
    v.push({ src: url, type: '' });
    return v;
  }

  /* ---------- what the viewer did (kept in the service) ---------- */
  function isFav(c) {
    return !!c && S.fav.indexOf(c.key) >= 0;
  }
  function post(b) {
    api('/api/live/state', b).catch(function () {});
  }
  function without(a, k) {
    return a.filter(function (x) {
      return x !== k;
    });
  }
  function toggleFav(c) {
    if (!c || !c.key) return;
    var on = !isFav(c);
    S.fav = without(S.fav, c.key);
    if (on) S.fav.unshift(c.key);
    post({ op: 'fav', key: c.key, on: on });
    toastL(t(on ? 'Added to favourites' : 'Removed from favourites'));
    if (L.open) relist(true);
    if (A.open) drawActions();
    fillOsd();
  }
  /* favourites keep the order they are given: up and down from a channel's options */
  function moveFav(c, d) {
    var i = S.fav.indexOf(c.key),
      j = i + d;
    if (i < 0 || j < 0 || j >= S.fav.length) return;
    S.fav.splice(j, 0, S.fav.splice(i, 1)[0]);
    post({ op: 'move', key: c.key, to: j });
    relist(true);
  }
  function setHidden(c, on) {
    S.hidden = without(S.hidden, c.key);
    if (on) S.hidden.push(c.key);
    idx = null;
    post({ op: 'hide', key: c.key, on: on });
    toastL(t(on ? 'Channel hidden' : 'Channel shown again'));
    makeGroups();
    relist(true);
  }
  function markPlayed(c) {
    if (!c || !c.key) return;
    S.recent = [c.key].concat(without(S.recent, c.key)).slice(0, 30);
    post({ op: 'recent', key: c.key });
    if (S.failed[c.key]) {
      delete S.failed[c.key];
      post({ op: 'failed', key: c.key, on: false });
    }
  }

  /* ---------- the player: one <video>, several streams per channel, recovery ---------- */
  /* One <video> element for the whole session: creating and destroying it on every channel change makes the TV rebuild its video plane. */
  var lastTime = -1;
  function ensureVideo() {
    if (video) return video;
    var v = document.createElement('video');
    v.autoplay = true;
    video = v;
    /* Not every TV fires 'playing' again after 'waiting' (or at all for some streams), so moving picture time counts as playing too */
    function onPlaying() {
      clearTimeout(spinT);
      clearTimeout(stallT);
      layer('lv-spin', false);
      layer('lv-tune', false);
      if (!started) {
        started = true;
        perfMark('live playing ' + (Date.now() - tuneAt) + ' variant ' + vi + (variants[vi] && variants[vi].type ? ' typed' : ' src'));
        closeFail();
        clearTimeout(playedT);
        clearTimeout(steadyT);
        var c = byNum[cur];
        playedT = setTimeout(function () {
          markPlayed(c);
        }, 3000);
        /* a minute of picture: the next trouble starts with a clean slate */
        steadyT = setTimeout(function () {
          X.n = 0;
          reloads = 0;
        }, 60000);
        keptTracks();
        if ($('lv-osd').classList.contains('on') && !A.open) showOsd();
      }
    }
    v.addEventListener('playing', function () {
      if (!PA.on) onPlaying();
    });
    v.addEventListener('timeupdate', function () {
      if (v.currentTime !== lastTime) {
        lastTime = v.currentTime;
        if (PA.on) return;
        if (!PA.moved) resumed(v.currentTime);
        if (v.currentTime > 0) onPlaying();
      }
    });
    v.addEventListener('waiting', function () {
      if (PA.on) return;
      layer('lv-spin', true);
      if (started) {
        clearTimeout(stallT);
        stallT = setTimeout(stalled, STALL_MS);
      }
    });
    /* capture: a failing <source> reports on the <source>, and that event does not bubble; an old, removed <source> is ignored */
    v.addEventListener(
      'error',
      function (e) {
        if (e.target === v || e.target.parentNode === v) onError();
      },
      true
    );
    $('lv-stage').appendChild(v);
    return v;
  }
  function stopTimers() {
    [spinT, beginT, stallT, playedT, steadyT, PA.t].forEach(clearTimeout);
    pend = false;
  }
  function release() {
    stopTimers();
    if (video) {
      try {
        video.pause();
        video.removeAttribute('src');
        while (video.firstChild) video.removeChild(video.firstChild);
        video.load();
      } catch (e) {}
      if (video.parentNode) video.parentNode.removeChild(video);
      video = null;
    }
  }
  function showTune() {
    $('lv-tune').textContent = streams.length > 1 && si > 0 ? t('Trying stream') + ' ' + (si + 1) + '/' + streams.length : t('Tuning...');
    layer('lv-tune', !X.open);
  }
  function stalled() {
    /* a live stream that stopped: reload it once, then move on */
    if (!video || pend || !started || PA.on) return;
    if (reloads < 1) {
      reloads++;
      startVariant();
    } else onError();
  }
  function onError() {
    if (!video || pend || failed) return; /* one failure can be reported twice (by the <source> and the video) */
    if (PA.on) {
      PA.lost = true; /* the stream ended while the picture was paused: Resume goes back to live */
      return;
    }
    if (vi < variants.length - 1) {
      vi++;
      startVariant();
      return;
    }
    if (si < streams.length - 1) {
      si++;
      reloads = 0;
      variants = variantsFor(streams[si].url);
      vi = 0;
      startVariant();
      return;
    } /* the channel's next stream */
    giveUp();
  }
  function startVariant() {
    clearTimeout(spinT);
    clearTimeout(stallT);
    pend = false;
    started = false;
    failed = false;
    lastTime = -1;
    unpause();
    var v = ensureVideo(),
      d = variants[vi];
    layer('lv-spin', !X.open);
    showTune();
    while (v.firstChild) v.removeChild(v.firstChild);
    if (!d.type) {
      v.src = d.src;
    } else {
      v.removeAttribute('src');
      var src = document.createElement('source');
      src.src = d.src;
      src.type = d.type;
      v.appendChild(src);
      v.load();
    }
    spinT = setTimeout(function () {
      if (v === video && !started && !failed && !(v.readyState >= 3 && !v.paused)) onError();
    }, START_MS);
  }
  var WHY = {
    refused: 'The server refused the stream: it may be blocked in your country or need special request headers.',
    gone: 'The stream was not found (404): the channel is offline or its address has changed.',
    server: 'The stream server reported an error.',
    notvideo: 'The address answers with a web page, not a video.',
    drm: 'This stream is protected by DRM and cannot be played here.',
    unreachable: 'The stream server cannot be reached.',
    slow: 'The stream is too slow to start.',
    ok: 'The stream answers, but the TV could not play it: probably a format it cannot decode.',
    unknown: 'This channel is not available.',
    network: 'The TV has no network connection.',
  };
  /* a wait before the next try only helps when the trouble can pass */
  var PASSES = { network: 1, unreachable: 1, slow: 1, server: 1, refused: 1, unknown: 1 };
  function giveUp() {
    clearTimeout(spinT);
    clearTimeout(stallT);
    layer('lv-spin', false);
    layer('lv-tune', false);
    failed = true;
    var c = byNum[cur],
      g = gen,
      off = navigator.onLine === false;
    if (!c) return;
    /* a TV without network says nothing about the channel: it is not marked, and the tries are not used up */
    if (off) {
      failScreen('network', '');
      again(10);
      return;
    }
    if (c.key && !S.failed[c.key]) {
      S.failed[c.key] = Date.now();
      post({ op: 'failed', key: c.key, on: true });
    }
    if (!X.open) failScreen('', '');
    api('/api/live/probe?key=' + encodeURIComponent(c.key) + '&i=' + si).then(
      function (r) {
        if (g !== gen || !failed) return;
        failScreen(
          WHY[r.reason] ? r.reason : 'unknown',
          [r.status ? 'HTTP ' + r.status : '', r.type || '', r.ms ? r.ms + ' ms' : ''].filter(Boolean).join('  ·  ')
        );
        tryLater(r.reason);
      },
      function () {
        if (g !== gen || !failed) return;
        failScreen('unknown', '');
        tryLater('unknown');
      }
    );
  }
  function tryLater(reason) {
    if (!PASSES[reason] || X.n >= AGAIN.length) return drawFail();
    again(AGAIN[X.n++]);
  }
  function again(sec) {
    var g = gen;
    clearTimeout(X.t);
    X.wait = true;
    drawFail();
    X.t = setTimeout(function () {
      X.wait = false;
      if (o.on && g === gen && failed) retry();
    }, sec * 1000);
  }
  /* the same channel from its first stream, under the screen that says it does not answer */
  function retry() {
    if (navigator.onLine === false) return again(10);
    si = 0;
    vi = 0;
    reloads = 0;
    variants = variantsFor(streams[0].url);
    startVariant();
    drawFail();
  }
  function prevChannel() {
    for (var i = 0; i < S.recent.length; i++) {
      var c = byKey[S.recent[i]];
      if (c && c.num !== cur) return c;
    }
    return null;
  }
  var SILENT = { unreachable: 1, slow: 1 }; /* nothing came back; everything else is an answer that cannot be played */
  function failScreen(why, more) {
    var first = !X.open;
    X.open = true;
    X.why = why;
    X.more = more;
    X.show = first ? false : X.show;
    if (first) X.i = 0;
    closeActions();
    drawFail();
    layer('lv-fail', !L.open && !D.open);
    layer('lv-osd', false);
    clearTimeout(osdT);
  }
  function drawFail() {
    if (!X.open) return;
    var c = byNum[cur],
      p = prevChannel(),
      line = failed ? (X.why ? t(WHY[X.why]) : t('Checking why...')) : t(X.why ? WHY[X.why] : 'Checking why...'),
      then = !failed ? t('Trying again...') : X.wait ? t('It is tried again by itself.') : '';
    X.items = [
      {
        label: t('Try again'),
        fn: function () {
          X.n = 0;
          clearTimeout(X.t);
          retry();
        },
      },
    ];
    if (p)
      X.items.push({
        label: t('Previous channel'),
        fn: function () {
          play(p.num);
        },
      });
    X.items.push({
      label: t('Channels'),
      fn: function () {
        openList();
      },
    });
    if (X.more)
      X.items.push({
        label: t('Details'),
        fn: function () {
          X.show = !X.show;
          drawFail();
        },
      });
    X.i = Math.min(X.i, X.items.length - 1);
    var rows = [
      ['ft', lesc(cleanName(c.name)) + ' ' + lesc(t(SILENT[X.why] ? 'does not answer' : 'cannot be played'))],
      ['fw', lesc(line)],
      ['fw', lesc(X.show ? X.more : then) + '&nbsp;'],
      ['lps', ''],
    ].map(function (x, i) {
      return {
        k: 'f' + i,
        s: x[1],
        c: x[0],
        h: function () {
          return x[1];
        },
      };
    });
    sync(sync($('lv-fail'), rows)._r.f3, pills(X.items, X.i, 'fail'));
  }
  function closeFail() {
    clearTimeout(X.t);
    X.wait = false;
    if (!X.open) return;
    X.open = false;
    layer('lv-fail', false);
  }

  /* defer: while zapping (Up/Down) the new channel starts only once the keys have paused, so skipped channels never reach the provider */
  function play(num, defer) {
    var c = byNum[num];
    if (!c) return;
    gen++;
    cur = num;
    keep('live.last', String(num));
    keep('live.lastKey', c.key);
    tuneAt = Date.now();
    streams = [{ url: c.url, q: c.q }].concat(c.alt);
    si = 0;
    reloads = 0;
    failed = false;
    X.n = 0;
    closeFail();
    variants = variantsFor(c.url);
    vi = 0;
    layer('lv-msg', false);
    stopTimers();
    if (defer) {
      pend = true;
      if (video) {
        try {
          video.pause();
        } catch (e) {}
      }
      started = false;
      unpause();
      layer('lv-spin', true);
      layer('lv-tune', false);
      beginT = setTimeout(function () {
        startVariant();
      }, defer);
    } else startVariant();
    ahead();
    closeActions();
    showOsd();
  }
  function pickStream(i) {
    if (!byNum[cur] || i < 0 || i >= streams.length) return;
    gen++;
    si = i;
    reloads = 0;
    variants = variantsFor(streams[si].url);
    vi = 0;
    closeFail();
    startVariant();
  }

  /* ---------- pause ----------
     The TV keeps what its own buffer holds. Resume goes on from there; when the picture has not moved after 5 s, or the stream ended
     meanwhile, the channel is loaded again and is back live. */
  function unpause() {
    clearTimeout(PA.t);
    PA.on = false;
    PA.behind = 0;
    PA.moved = true;
    PA.lost = false;
  }
  function pause() {
    if (!video || !started || PA.on) return;
    PA.on = true;
    clearTimeout(PA.t);
    /* paused again before the picture moved: the first pause goes on */
    if (PA.moved) {
      PA.at = Date.now();
      PA.pos = video.currentTime;
    }
    clearTimeout(stallT);
    try {
      video.pause();
    } catch (e) {}
    lastKeyAt = Date.now();
  }
  function resume() {
    if (!PA.on) return;
    PA.on = false;
    PA.moved = false;
    if (PA.lost || !video) return toLive();
    var p = video.play();
    if (p && p.catch) p.catch(function () {});
    clearTimeout(PA.t);
    PA.t = setTimeout(function () {
      if (!PA.moved) toLive();
    }, 5000);
  }
  /* the picture moves again: what it skipped on the way is not behind live */
  function resumed(pos) {
    if (Math.abs(pos - PA.pos) < 0.05) return;
    var away = (Date.now() - PA.at) / 1000,
      jump = Math.max(0, pos - PA.pos);
    PA.moved = true;
    clearTimeout(PA.t);
    PA.behind = jump > 5 ? Math.max(0, PA.behind + away - jump) : PA.behind + away;
    if (PA.behind < 5) PA.behind = 0;
    fillOsd();
    if (A.open) drawActions();
  }
  function toLive() {
    toastL(t('Live again'));
    play(cur);
  }
  function togglePause() {
    if (PA.on) resume();
    else pause();
    fillOsd();
    openActions(0);
  }

  /* ---------- the banner and its actions ---------- */
  /* a formatter is expensive to make and cheap to use: one for each language, clock setting and time zone */
  var fmts = {};
  function fmt(opts) {
    var k = LOC + JSON.stringify(opts) + new Date().getTimezoneOffset();
    return fmts[k] || (fmts[k] = new Intl.DateTimeFormat(LOC, opts));
  }
  function hm(ts) {
    var d = new Date(ts * 1000);
    try {
      return fmt(clockOpts()).format(d); /* as the clock of Home: 24 or 12 hours */
    } catch (e) {
      return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
    }
  }
  function dur(sec) {
    var m = Math.max(1, Math.round(sec / 60)),
      h = Math.floor(m / 60);
    return h ? h + ' h ' + ('0' + (m % 60)).slice(-2) : m + ' min';
  }
  /* at: the moment the picture shows, when it is behind live */
  function left(p, at) {
    return t('ends in') + ' ' + dur(p[1] - (at || nowS()));
  }
  function pct(p, at) {
    return Math.max(0, Math.min(100, (((at || nowS()) - p[0]) / (p[1] - p[0])) * 100));
  }
  function fillOsd() {
    var c = byNum[cur];
    if (!c) return;
    var e = epgNow[c.id] || {},
      p = e.now,
      n = e.next,
      q = c.q || (started && video && video.videoHeight >= 2000 ? '4K' : started && video && video.videoHeight >= 700 ? 'HD' : ''),
      chips = '';
    if (q) chips += '<span class="lc">' + q + '</span>';
    if (isFav(c)) chips += IC.star;
    if (PA.on) chips += '<span class="lc a">' + t('Paused') + '</span>';
    else if (PA.behind) chips += '<span class="lc a">' + dur(PA.behind) + ' ' + t('behind live') + '</span>';
    var at = nowS() - Math.round(PA.behind || 0),
      line = p ? hm(p[0]) + ' – ' + hm(p[1]) + '  ·  ' + left(p, at) : c.cats.join(', '),
      logo = c.logo && !badLogo[c.logo] ? c.logo : '',
      items = [
        {
          k: 'tile',
          s: c.num + c.name + '|' + c.logo,
          c: 'lt big',
          l: logo,
          h: function () {
            return tileText(c);
          },
        },
        { k: 'text', s: '', c: 'oi' },
      ];
    if (n)
      items.push({
        k: 'next',
        s: n[0] + n[2],
        c: 'ox',
        h: function () {
          return '<div class="oxl">' + lesc(t('Next')) + '  ·  ' + hm(n[0]) + '</div><div class="oxt">' + lesc(n[2]) + '</div>';
        },
      });
    sync(
      sync($('lv-info'), items)._r.text,
      [
        ['oc', '<span class="onum">' + c.num + '</span><span class="oname">' + lesc(cleanName(c.name)) + '</span>' + chips],
        ['ot', lesc(p ? p[2] : cleanName(c.name))],
        ['os', lesc(line) || '&nbsp;'] /* the line keeps its height: nothing moves when the programme arrives */,
      ].map(function (x) {
        return {
          k: x[0],
          s: x[1],
          c: x[0],
          h: function () {
            return x[1];
          },
        };
      })
    );
    $('lv-obar').style.transform = 'scaleX(' + (p ? pct(p, at) / 100 : 0).toFixed(4) + ')';
    put('lv-oclock', lesc(hm(Date.now() / 1000)));
  }
  /* on a channel change the banner is there at once and stays until 4 s after the picture moves */
  function showOsd() {
    if (L.open || D.open || X.open) return;
    fillOsd();
    layer('lv-osd', true);
    clearTimeout(osdT);
    if (started && !X.open && !PA.on) osdT = setTimeout(hideOsd, A.open ? ACTIONS_MS : BANNER_MS);
  }
  function hideOsd() {
    clearTimeout(osdT);
    closeActions();
    layer('lv-osd', false);
  }
  function actionItems() {
    var c = byNum[cur],
      it = [];
    if (started || PA.on) it.push({ label: t(PA.on ? 'Resume' : 'Pause'), icon: PA.on ? IC.play : IC.pause, fn: togglePause });
    if (PA.behind || PA.on) it.push({ label: t('Back to live'), icon: IC.live, fn: toLive });
    it.push({
      label: t('Programme'),
      fn: function () {
        openDay(c, false);
      },
    });
    if (tracks().any) it.push({ label: t('Audio and subtitles'), fn: openTracks });
    it.push({
      label: t(isFav(c) ? 'Remove from favourites' : 'Favourite'),
      fn: function () {
        toggleFav(c);
      },
    });
    it.push({ label: t('More'), fn: openMore });
    return it;
  }
  function drawActions() {
    A.items = actionItems();
    A.i = Math.max(0, Math.min(A.i, A.items.length - 1));
    sync($('lv-acts'), pills(A.items, A.i, 'act'));
  }
  function openActions(i) {
    if (!byNum[cur]) return;
    A.open = true;
    A.i = i || 0;
    drawActions();
    $('lv-osd').classList.add('acts');
    showOsd();
  }
  function closeActions() {
    if (!A.open) return;
    A.open = false;
    $('lv-osd').classList.remove('acts');
  }

  /* ---------- the guide data ---------- */
  /* ids=a,b for most; an id with a comma in it goes on its own (id=) */
  function epgUrl(ids) {
    var one = [],
      many = ids.filter(function (id) {
        if (id.indexOf(',') < 0) return true;
        one.push('&id=' + encodeURIComponent(id));
        return false;
      });
    return '/api/live/epg?ids=' + encodeURIComponent(many.join(',')) + one.join('');
  }
  function loadEpg(ids, cb) {
    ids = ids.filter(Boolean);
    if (!ids.length) {
      cb && cb();
      return;
    }
    api(epgUrl(ids))
      .then(function (x) {
        if (Object.keys(epgNow).length > 1500) epgNow = {}; /* a long walk through the list does not fill the memory */
        ids.forEach(function (k) {
          epgNow[k] = x[k] || {};
          epgNow[k].at = nowS();
        });
        if (o.on && byNum[cur] && ids.indexOf(byNum[cur].id) >= 0) fillOsd();
        cb && cb();
      })
      .catch(function () {
        cb && cb();
      });
  }
  /* the ids around a place in a list whose programme is not known, 60 at most (the service answers no more) */
  function around(l, i, n) {
    var ids = [],
      seen = {},
      j,
      id;
    for (j = Math.max(0, i - n); j <= Math.min(l.length - 1, i + n) && ids.length < 60; j++) {
      id = l[j].id;
      if (id && !seen[id] && stale(id)) ids.push(id);
      seen[id] = 1;
    }
    return ids;
  }
  /* the guide of the channel and of its neighbours, before Up and Down reach them: the banner has the title at once */
  function ahead() {
    var c = byNum[cur],
      l = zapList(),
      i = l.indexOf(c),
      ids;
    if (!c) return;
    if (i < 0) return loadEpg(stale(c.id) ? [c.id] : []);
    if (around(l, i, 2).length) {
      ids = around(l, i, 8);
      loadEpg(ids);
    }
  }
  /* what is known is asked again when its programme is over and every ten minutes; nothing known (the guide may still be loading) every minute */
  function stale(id) {
    var e = epgNow[id],
      n = nowS();
    return !e || n - e.at > (e.now || e.next ? 600 : 60) || (e.now && e.now[1] <= n) || (!e.now && e.next && e.next[0] <= n);
  }
  function loadDay(c, cb) {
    if (!c || !c.id) return cb();
    if (full[c.id]) return cb();
    api(epgUrl([c.id]) + '&full=1&n=60').then(
      function (x) {
        var l = (x[c.id] && x[c.id].list) || [];
        /* nothing yet: the guide may still be loading, so it is asked again */
        if (l.length) {
          if (Object.keys(full).length > 30) full = {};
          full[c.id] = l;
        }
        cb();
      },
      function () {
        cb();
      }
    );
  }

  /* ---------- the channels: groups, filters, search ---------- */
  var names = null,
    cnames = {};
  function cname(code) {
    if (cnames[code]) return cnames[code];
    var n = '';
    try {
      if (window.Intl && Intl.DisplayNames) {
        names = names || new Intl.DisplayNames([LOC], { type: 'region' });
        n = names.of(code);
      }
    } catch (e) {}
    return (cnames[code] = n || code);
  }
  function passes(c) {
    if (F.cc && c.cc !== F.cc) return false;
    if (F.lang && c.lang !== F.lang) return false;
    if (F.q && c.q !== F.q) return false;
    if (Q) {
      if (!c.find) c.find = (c.name + ' ' + c.cc + ' ' + (c.cc ? cname(c.cc) : '') + ' ' + c.lang + ' ' + c.cats.join(' ')).toLowerCase();
      if (c.find.indexOf(Q) < 0) return false;
    }
    return true;
  }
  function filtered(l) {
    return F.cc || F.lang || F.q || Q ? l.filter(passes) : l;
  }
  /* the channels that are not hidden, all and by category: made once, and again when the channels or the hidden ones change.
     These lists are shared: nothing may change them. */
  var idx = null;
  function index() {
    if (idx) return idx;
    var hid = {},
      all = [],
      cat = Object.create(null);
    S.hidden.forEach(function (k) {
      hid[k] = 1;
    });
    chans.forEach(function (c) {
      if (hid[c.key]) return;
      all.push(c);
      for (var i = 0; i < c.cats.length; i++) (cat[c.cats[i]] = cat[c.cats[i]] || []).push(c);
    });
    return (idx = { hid: hid, all: all, cat: cat });
  }
  function visible(c) {
    return !index().hid[c.key];
  }
  function byKeys(a) {
    return a
      .map(function (k) {
        return byKey[k];
      })
      .filter(Boolean);
  }
  function groupList(g) {
    if (!g || g.k === 'all') return index().all;
    if (g.k === 'fav') return byKeys(S.fav).filter(visible);
    if (g.k === 'rec') return byKeys(S.recent).filter(visible);
    if (g.k === 'hid') return byKeys(S.hidden);
    if (g.k === 'search') return searching || Q ? index().all : []; /* it looks through all channels, not one group */
    return (g.k === 'cat' && index().cat[g.n]) || [];
  }
  function makeGroups() {
    var n = index().cat,
      was = L.gs[L.gi];
    L.gs = [
      { k: 'search', label: t('Search...') } /* first: with forty categories the end of the list is far away */,
      { k: 'fav', label: t('Favourites') },
      { k: 'rec', label: t('Recent') },
    ];
    groups.forEach(function (g) {
      if (n[g]) L.gs.push({ k: 'cat', n: g, label: cleanName(g), sub: n[g].length });
    });
    L.gs.push({
      k: 'all',
      label: t('All (channels)').replace(' (channels)', '') /* short: the column is narrow */,
      title: t('All channels'),
      sub: index().all.length,
    });
    if (S.hidden.length) L.gs.push({ k: 'hid', label: t('Hidden'), sub: S.hidden.length });
    if (fac.cc.length > 1 || fac.lang.length > 1 || fac.q.length > 1) L.gs.push({ k: 'filter', label: t('Filters') });
    if (was) L.gi = groupAt(was.k, was.n);
  }
  function groupAt(k, n) {
    for (var i = 0; i < L.gs.length; i++) if (L.gs[i].k === k && (k !== 'cat' || L.gs[i].n === n)) return i;
    return 1; /* the favourites */
  }
  /* Up and Down stay inside the group the channel was opened from, as on a TV with favourites; a channel opened otherwise uses all of them */
  var zap = null;
  try {
    zap = JSON.parse(kept('live.group') || 'null');
  } catch (e) {}
  function setZap(g) {
    zap = g && (g.k === 'fav' || g.k === 'cat') ? { k: g.k, n: g.n || '' } : null;
    keep('live.group', zap ? JSON.stringify(zap) : '');
  }
  function zapList() {
    var l = zap ? groupList(zap) : [];
    return l.indexOf(byNum[cur]) >= 0 ? l : groupList(null);
  }
  function step(d) {
    var l = zapList(),
      c = byNum[cur],
      i = l.indexOf(c),
      n = l.length;
    if (!n) return;
    if (i >= 0) i = (i + d + n) % n;
    else {
      /* the channel was hidden while it plays: on to its neighbour, not to the first one */
      for (i = 0; i < n && c && l[i].num < c.num; ) i++;
      i = (d > 0 ? i : i - 1 + n) % n;
    }
    if (l[i] === c && started) return showOsd(); /* the only channel: it is not loaded again */
    play(l[i].num, 180);
  }
  function openList() {
    makeGroups();
    var c = byNum[cur],
      g = zap ? groupAt(zap.k, zap.n) : -1;
    if (g < 0 || groupList(L.gs[g]).indexOf(c) < 0)
      g = isFav(c) ? groupAt('fav') : c && c.cats[0] ? groupAt('cat', c.cats[0]) : groupAt('all');
    if (groupList(L.gs[g]).indexOf(c) < 0) g = groupAt('all');
    L.gi = g;
    L.col = 'c';
    L.open = true;
    D.open = false;
    L.list = filtered(groupList(L.gs[L.gi]));
    L.ci = Math.max(0, L.list.indexOf(c));
    panel('list');
    drawList();
    fetchVisible();
  }
  function panel(kind) {
    hideOsd();
    layer('lv-toast', false);
    layer('lv-tune', false);
    layer('lv-fail', false);
    $('lv-panel').setAttribute('data-p', kind);
    $('lv').classList.add('pn');
    layer('lv-panel', true);
  }
  function closePanel() {
    if (!L.open && !D.open) return;
    L.open = false;
    D.open = false;
    endSearch(false);
    FP.open = false;
    layer('lv-filter', false);
    layer('lv-card', false);
    layer('lv-panel', false);
    $('lv').classList.remove('pn');
    if (X.open) {
      layer('lv-fail', true);
    }
  }
  function win(i, n, size) {
    return Math.max(0, Math.min(i - Math.floor((size - 1) / 2), n - size));
  }
  function barHtml(p) {
    return '<div class="lb"><i style="transform:scaleX(' + (pct(p) / 100).toFixed(3) + ')"></i></div>';
  }
  function chanRow(c, i, on) {
    var e = epgNow[c.id],
      p = e && e.now,
      sub = c.key && S.failed[c.key] ? t('Not playing lately') : p ? p[2] : '',
      icon = c.num === cur ? IC.bars : isFav(c) && L.gs[L.gi].k !== 'fav' ? IC.star : '';
    return {
      k: c.num,
      s: [c.name, c.dup ? c.q : '', c.logo, sub, p ? p[0] : '', icon].join('|'),
      c: 'cr' + (on ? ' f' : ''),
      d: 'chan',
      i: i,
      p: p,
      h: function () {
        return (
          '<div class="cn">' +
          c.num +
          '</div>' +
          tileHtml(c) +
          '<div class="ct"><div class="c1">' +
          lesc(cleanName(c.name)) +
          (c.dup && c.q ? '<em>' + c.q + '</em>' : '') +
          '</div>' +
          (sub ? '<div class="c2">' + lesc(sub) + '</div>' : '') +
          (p ? barHtml(p) : '') +
          '</div>' +
          icon +
          IC.go
        );
      },
    };
  }
  function groupRow(g, i) {
    var n = g.k === 'fav' ? S.fav.length || '' : g.sub || '';
    return {
      k: g.k + (g.n || ''),
      s: g.label + '|' + n,
      c: 'gr' + (i === L.gi ? (L.col === 'g' ? ' f' : ' on') : ''),
      d: 'group',
      i: i,
      h: function () {
        return '<b></b><span>' + lesc(g.label) + '</span><em>' + n + '</em>';
      },
    };
  }
  function emptyRow(text) {
    return {
      k: 'none',
      s: text,
      c: 'le',
      h: function () {
        return lesc(text);
      },
    };
  }
  function drawList() {
    var g = L.gs[L.gi],
      a = [],
      s = win(L.gi, L.gs.length, GROUPS),
      i;
    for (i = s; i < Math.min(L.gs.length, s + GROUPS); i++) a.push(groupRow(L.gs[i], i));
    sync($('lv-left'), a);
    a = [];
    s = win(L.ci, L.list.length, ROWS);
    for (i = s; i < Math.min(L.list.length, s + ROWS); i++) a.push(chanRow(L.list[i], i, L.col === 'c' && i === L.ci));
    /* Search and Filters are doors, not lists: nothing beside them until they are opened */
    if (!L.list.length && (Q || !/search|filter/.test(g.k)))
      a.push(
        emptyRow(
          t(
            g.k === 'fav' && !S.fav.length
              ? 'No favourites yet. Press the green button on a channel.'
              : g.k === 'rec' && !S.recent.length
                ? 'Nothing watched yet.'
                : 'No channels match.'
          )
        )
      );
    sync($('lv-rows'), a);
    put('lv-ptitle', lesc(filterText() || g.title || g.label));
  }
  function filterText() {
    var a = [];
    if (F.cc) a.push(cname(F.cc));
    if (F.lang) a.push(F.lang);
    if (F.q) a.push(F.q);
    if (Q) a.push('“' + Q + '”');
    return a.join('  ·  ');
  }
  /* one request at a time, for the rows on screen and 25 on both sides: scrolling on finds the titles there */
  var fetching = false;
  function fetchVisible() {
    if (fetching || !L.open || !around(L.list, L.ci, ROWS).length) return;
    var ids = around(L.list, L.ci, 25);
    if (!ids.length) return;
    fetching = true;
    loadEpg(ids, function () {
      fetching = false;
      if (!o.on || !L.open) return;
      drawList();
      /* not after a request that failed: its ids are still unknown */
      if (epgNow[ids[0]]) fetchVisible();
    });
  }
  /* stay: keep the place in the list (a favourite changed); otherwise start at its top */
  function relist(stay) {
    var c = L.list[L.ci];
    L.list = filtered(groupList(L.gs[L.gi]));
    var at = L.list.indexOf(c);
    L.ci = !stay ? 0 : at >= 0 ? at : Math.max(0, Math.min(L.ci, L.list.length - 1));
    drawList();
    fetchVisible();
  }
  function setGroup(i) {
    L.gi = i;
    relist(false);
  }
  function enterGroup() {
    var k = L.gs[L.gi].k;
    if (k === 'search') return startSearch();
    if (k === 'filter') {
      L.gi = groupAt('all');
      relist(false);
      FP.open = true;
      FP.i = 0;
      drawFilter();
      layer('lv-filter', true);
      return;
    }
    if (L.list.length) {
      L.col = 'c';
      drawList();
    }
  }
  function pickChannel() {
    var c = L.list[L.ci];
    if (!c) return;
    setZap(L.gs[L.gi]);
    if (c.num === cur && started && !X.open) {
      closePanel(); /* already playing: only the panel goes */
      showOsd();
      return;
    }
    closePanel();
    play(c.num);
  }
  function rowOptions() {
    var c = L.list[L.ci],
      it = [];
    if (!c || L.col !== 'c') return;
    it.push({
      label: t(isFav(c) ? 'Remove from favourites' : 'Add to favourites'),
      fn: function () {
        closeMenu();
        toggleFav(c);
      },
    });
    if (L.gs[L.gi].k === 'fav')
      [
        ['Move up', -1],
        ['Move down', 1],
      ].forEach(function (m) {
        it.push({
          label: t(m[0]),
          fn: function () {
            moveFav(c, m[1]);
          },
        });
      });
    var hid = !visible(c);
    it.push({
      label: t(hid ? 'Show this channel again' : 'Hide this channel'),
      fn: function () {
        closeMenu();
        setHidden(c, !hid);
      },
    });
    openMenuL(cleanName(c.name), it);
  }

  /* search: the TV's own keyboard types into an input; the list follows what is typed */
  function startSearch() {
    if (!L.open) openList();
    L.gi = groupAt('search');
    L.col = 'c';
    searching = true;
    relist(false);
    var i = $('lv-search');
    i.value = Q;
    i.placeholder = t('Search...');
    i.style.display = 'block';
    i.focus();
  }
  function endSearch(keepIt) {
    var i = $('lv-search');
    if (!keepIt) {
      Q = '';
      i.value = '';
    }
    if (!searching) return;
    searching = false;
    i.style.display = 'none';
    i.blur();
    if (!Q) L.gi = groupAt('all'); /* nothing was typed: the list stays on what it showed */
    if (L.open) relist(false);
  }
  $('lv-search').addEventListener('input', function () {
    Q = this.value.trim().toLowerCase();
    if (L.open) relist(false);
  });

  /* filters */
  function filterRows() {
    return [
      { k: 'cc', label: t('Country'), val: F.cc ? cname(F.cc) : t('All') },
      { k: 'lang', label: t('Language'), val: F.lang || t('All') },
      { k: 'q', label: t('Quality'), val: F.q || t('All') },
      { k: 'clear', label: t('Clear filters'), val: '' },
    ];
  }
  function drawFilter() {
    sync(
      $('lv-filter'),
      [menuHead(t('Filters'))].concat(
        filterRows().map(function (r, i) {
          return menuRow(r.label, r.k === 'clear' ? '' : '‹ ' + r.val + ' ›', i, i === FP.i, 'filter');
        })
      )
    );
  }
  function stepFilter(k, d) {
    var v = [''].concat(fac[k]),
      i = v.indexOf(F[k]);
    F[k] = v[(i + d + v.length) % v.length];
    relist(false);
    drawFilter();
  }
  function closeFilter() {
    FP.open = false;
    layer('lv-filter', false);
    drawList();
  }
  function pickFilter() {
    if (filterRows()[FP.i].k === 'clear') {
      F = { cc: '', lang: '', q: '' };
      relist(false);
    }
    closeFilter();
  }

  /* ---------- one channel's programme ---------- */
  function openDay(c, from) {
    if (!c) return;
    var g = ++D.gen || (D.gen = 1);
    D.open = true;
    D.from = from;
    D.c = c;
    D.i = 0;
    D.list = full[c.id] || [];
    D.wait = !!c.id && !full[c.id];
    if (!from) {
      makeGroups();
      L.gi = zap ? groupAt(zap.k, zap.n) : groupAt('all');
      L.list = zapList();
      L.ci = Math.max(0, L.list.indexOf(c));
      L.col = 'c';
    }
    L.open = false;
    panel('day');
    drawDay();
    loadDay(c, function () {
      if (g !== D.gen || !D.open) return;
      D.wait = false;
      D.list = (full[c.id] || []).filter(function (p) {
        return p[1] > nowS();
      });
      drawDay();
    });
  }
  function dayName(ts) {
    var d = new Date(ts * 1000),
      a = new Date();
    a.setHours(0, 0, 0, 0);
    var n = Math.floor((d.getTime() - a.getTime()) / 86400000);
    return n === 0 ? t('Today') : n === 1 ? t('Tomorrow') : d.toLocaleDateString(LOC, { weekday: 'long' });
  }
  function dayChan(c, i) {
    return {
      k: 'd' + c.num,
      s: c.name + '|' + c.logo,
      c: 'dc' + (i === L.ci ? ' on' : ''),
      d: 'daychan',
      i: i,
      h: function () {
        return tileHtml(c) + '<span>' + lesc(cleanName(c.name)) + '</span>';
      },
    };
  }
  function dayRow(p, i) {
    var live = p[0] <= nowS(),
      sub = live ? t('now') + '  ·  ' + left(p) : dur(p[1] - p[0]);
    return {
      k: 'p' + p[0] + '-' + p[1],
      s: p[2] + '|' + sub,
      c: 'dr' + (i === D.i ? ' f' : '') + (live ? ' live' : ''),
      d: 'prog',
      i: i,
      p: live ? p : null,
      h: function () {
        return (
          '<div class="dt">' +
          hm(p[0]) +
          '</div><div class="ct"><div class="c1">' +
          lesc(p[2]) +
          '</div><div class="c2">' +
          lesc(sub) +
          '</div>' +
          (live ? barHtml(p) : '') +
          '</div>'
        );
      },
    };
  }
  function drawDay() {
    var a = [],
      s = win(L.ci, L.list.length, ROWS),
      i,
      p;
    for (i = s; i < Math.min(L.list.length, s + ROWS); i++) a.push(dayChan(L.list[i], i));
    sync($('lv-left'), a);
    a = [];
    s = win(D.i, D.list.length, ROWS);
    for (i = s; i < Math.min(D.list.length, s + ROWS); i++) a.push(dayRow(D.list[i], i));
    if (!D.list.length && !D.wait) a.push(emptyRow(t('The guide has nothing for this channel.')));
    sync($('lv-rows'), a);
    p = D.list[D.i];
    put('lv-ptitle', lesc(cleanName(D.c.name) + (p ? '  ·  ' + dayName(Math.max(p[0], nowS())) : '')));
    if (p)
      put(
        'lv-card',
        '<div class="k1">' +
          lesc(cleanName(D.c.name) + '  ·  ' + dayName(Math.max(p[0], nowS())) + ', ' + hm(p[0]) + ' – ' + hm(p[1])) +
          '</div><div class="k2">' +
          lesc(p[2]) +
          '</div>' +
          (p[3] ? '<div class="k3">' + lesc(p[3]) + '</div>' : '') +
          (p[0] <= nowS() || D.c.num !== cur
            ? '<div class="lps">' +
              pillHtml({ label: t(p[0] <= nowS() ? 'Watch' : 'Watch this channel'), icon: IC.play }, D.i, true, 'prog') +
              '</div>'
            : '')
      );
    layer('lv-card', !!p);
  }
  function pickProgramme() {
    var p = D.list[D.i],
      c = D.c;
    if (p && p[0] > nowS() && c.num === cur) return toastL(t('Starts at') + ' ' + hm(p[0]));
    closePanel();
    if (c.num === cur && started) showOsd();
    else play(c.num);
  }
  function dayBack() {
    if (!D.from) return closePanel();
    D.open = false;
    layer('lv-card', false);
    L.open = true;
    panel('list');
    drawList();
    fetchVisible();
  }

  /* ---------- the channels watched last (hold OK) ---------- */
  function openRecent() {
    R.list = byKeys(S.recent)
      .filter(function (c) {
        return c.num !== cur && visible(c);
      })
      .slice(0, 5);
    if (!R.list.length) return toastL(t('Nothing watched yet.'));
    hideOsd();
    R.open = true;
    R.i = 0;
    drawRecent();
    layer('lv-strip', true);
    loadEpg(
      R.list
        .map(function (c) {
          return c.id;
        })
        .filter(function (i) {
          return i && stale(i);
        }),
      function () {
        if (R.open) drawRecent();
      }
    );
  }
  function drawRecent() {
    var e = $('lv-strip');
    if (!e.firstChild) e = setHtml(e, '<div class="sh">' + lesc(t('Watched last')) + '</div><div class="ss"></div>');
    sync(e.lastChild, R.list.map(card));
  }
  function card(c, i) {
    var e = c.id ? epgNow[c.id] : null,
      p = e && e.now;
    return {
      k: c.num,
      s: [c.name, c.logo, p ? p[0] + p[2] : ''].join('|'),
      c: 'mc' + (i === R.i ? ' f' : ''),
      d: 'recent',
      i: i,
      p: p,
      h: function () {
        return cardHtml(c, p, tileHtml(c));
      },
    };
  }
  function cardHtml(c, p, tile) {
    return (
      tile +
      '<div class="ct"><div class="c1">' +
      lesc(cleanName(c.name)) +
      '</div>' +
      (p ? '<div class="c2">' + lesc(p[2]) + '</div>' + barHtml(p) : '') +
      '</div>'
    );
  }
  /* the same cards as HTML, for the favourites on Home (calm.js) */
  function cardsHtml(list, at, kind) {
    return list
      .map(function (c, i) {
        var e = c.id ? epgNow[c.id] : null,
          p = c.now || (e && e.now);
        return (
          '<div class="mc' +
          (i === at ? ' f' : '') +
          '" data-k="' +
          kind +
          '" data-i="' +
          i +
          '">' +
          cardHtml(
            c,
            p,
            '<div class="lt">' +
              tileText(c) +
              (c.logo && !badLogo[c.logo] ? '<img src="' + lesc(c.logo) + '" alt="" decoding="async">' : '') +
              '</div>'
          ) +
          '</div>'
        );
      })
      .join('');
  }
  function closeRecent() {
    R.open = false;
    layer('lv-strip', false);
  }

  /* ---------- menus: More, audio and subtitles, a channel's options ---------- */
  function menuRow(label, val, i, on, kind) {
    return {
      k: i,
      s: label + '|' + (val || ''),
      c: 'mrow' + (on ? ' f' : ''),
      d: kind,
      i: i,
      h: function () {
        return '<div class="ml">' + lesc(label) + '</div><div class="mv">' + lesc(val || '') + '</div>';
      },
    };
  }
  function menuHead(title) {
    return {
      k: 'head',
      s: title,
      t: 'h3',
      h: function () {
        return lesc(title);
      },
    };
  }
  function openMenuL(title, items, at) {
    M.open = true;
    M.title = title;
    M.items = items;
    M.i = at || 0;
    drawMenuL();
    layer('lv-menu', true);
    if (A.open) showOsd();
    clearTimeout(osdT);
  }
  function drawMenuL() {
    var s = win(M.i, M.items.length, 9);
    sync(
      $('lv-menu'),
      [menuHead(M.title)].concat(
        M.items.slice(s, s + 9).map(function (it, i) {
          return menuRow(it.label, typeof it.sub === 'function' ? it.sub() : it.sub, s + i, s + i === M.i, 'menu');
        })
      )
    );
  }
  function closeMenu() {
    M.open = false;
    layer('lv-menu', false);
    if (A.open) {
      drawActions();
      showOsd();
    }
  }
  function openMore() {
    var it = [];
    if (streams.length > 1)
      streams.forEach(function (s, i) {
        it.push({
          label: t('Stream') + ' ' + (i + 1) + (s.q ? '  ' + s.q : ''),
          sub: i === si ? '✓' : '',
          fn: function () {
            closeMenu();
            pickStream(i);
          },
        });
      });
    it.push({
      label: t('Picture, sound, sleep timer'),
      fn: function () {
        closeMenu();
        hideOsd();
        openQuick();
      },
    });
    it.push({
      label: t('Turn the screen off'),
      sub: t('the sound goes on'),
      fn: function () {
        closeMenu();
        hideOsd();
        screenOff();
      },
    });
    it.push({
      label: t('Reload the channel'),
      fn: function () {
        closeMenu();
        play(cur);
      },
    });
    it.push({
      label: t('Stream details'),
      sub: function () {
        return t(stats ? 'On' : 'Off');
      },
      fn: function () {
        setStats(!stats);
        drawMenuL();
      },
    });
    it.push({
      label: t('Channels and login'),
      sub: t('on the phone'),
      fn: function () {
        closeMenu();
        hideOsd();
        setup();
      },
    });
    openMenuL(cleanName(byNum[cur].name), it);
  }
  function screenOff() {
    api('/api/quick', { screen: 'off' }).then(
      function (x) {
        if (!x || !x.ok) toastL(t('Could not turn the screen off'));
      },
      function () {
        toastL(t('Could not turn the screen off'));
      }
    );
  }

  /* audio and subtitles: the lists the TV's player gives for this stream. The choice is by language and kept per channel. */
  function langName(code) {
    try {
      if (code && window.Intl && Intl.DisplayNames) {
        var n = new Intl.DisplayNames([LOC], { type: 'language' }).of(code);
        if (n && n !== code) return n.charAt(0).toUpperCase() + n.slice(1);
      }
    } catch (e) {}
    return code || '';
  }
  function tracks() {
    var a = [],
      s = [],
      i,
      x;
    try {
      x = (video && video.audioTracks) || [];
      for (i = 0; i < x.length; i++) a.push(x[i]);
      x = (video && video.textTracks) || [];
      for (i = 0; i < x.length; i++) if (!x[i].kind || /subtitles|captions/.test(x[i].kind)) s.push(x[i]);
    } catch (e) {}
    return { a: a, s: s, any: a.length > 1 || s.length > 0 };
  }
  function trackName(x, i, w) {
    return x.label || langName(x.language) || w + ' ' + (i + 1);
  }
  function setAudio(i) {
    tracks().a.forEach(function (x, j) {
      if (x.enabled !== (i === j)) x.enabled = i === j;
    });
  }
  function setSubs(i) {
    tracks().s.forEach(function (x, j) {
      x.mode = i === j ? 'showing' : 'disabled';
    });
  }
  function trackStore() {
    try {
      return JSON.parse(kept('live.tracks') || '{}') || {};
    } catch (e) {
      return {};
    }
  }
  function keepTrack(kind, lang) {
    var c = byNum[cur],
      all = trackStore(),
      ks;
    if (!c || !c.key) return;
    all[c.key] = all[c.key] || {};
    all[c.key][kind] = lang;
    ks = Object.keys(all);
    while (ks.length > 100) delete all[ks.shift()];
    keep('live.tracks', JSON.stringify(all));
  }
  function keptTracks() {
    var c = byNum[cur],
      k = c && trackStore()[c.key],
      tr;
    if (!k) return;
    tr = tracks();
    tr.a.forEach(function (x, i) {
      if (k.a && x.language === k.a && !x.enabled) setAudio(i);
    });
    tr.s.forEach(function (x, i) {
      if (k.s && x.language === k.s) setSubs(i);
    });
  }
  function openTracks() {
    var tr = tracks(),
      it = [],
      at = 0;
    if (!tr.any) return toastL(t('This channel has one sound track and no subtitles'));
    if (tr.a.length > 1)
      tr.a.forEach(function (x, i) {
        if (x.enabled) at = i;
        it.push({
          label: t('Audio') + '  ·  ' + trackName(x, i, t('Track')),
          sub: x.enabled ? '✓' : '',
          fn: function () {
            setAudio(i);
            keepTrack('a', x.language || '');
            closeMenu();
          },
        });
      });
    if (tr.s.length) {
      var none = !tr.s.some(function (x) {
        return x.mode === 'showing';
      });
      it.push({
        label: t('No subtitles'),
        sub: none ? '✓' : '',
        fn: function () {
          setSubs(-1);
          keepTrack('s', '');
          closeMenu();
        },
      });
      tr.s.forEach(function (x, i) {
        it.push({
          label: t('Subtitles') + '  ·  ' + trackName(x, i, t('Track')),
          sub: x.mode === 'showing' ? '✓' : '',
          fn: function () {
            setSubs(i);
            keepTrack('s', x.language || '');
            closeMenu();
          },
        });
      });
    }
    openMenuL(t('Audio and subtitles'), it, at);
  }

  /* statistics (More > Stream details): what the TV tells a web page about the picture */
  function statsText() {
    var v = video;
    if (!v) return '';
    var q = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality() : null,
      ahead = 0;
    try {
      if (v.buffered && v.buffered.length) ahead = v.buffered.end(v.buffered.length - 1) - v.currentTime;
    } catch (e) {}
    return (
      (v.videoWidth ? v.videoWidth + '×' + v.videoHeight : 'no picture') +
      '\n' +
      t('buffer') +
      ' ' +
      ahead.toFixed(1) +
      ' s\n' +
      (q ? t('frames') + ' ' + q.totalVideoFrames + ', ' + t('dropped') + ' ' + q.droppedVideoFrames + '\n' : '') +
      t('Stream') +
      ' ' +
      (si + 1) +
      '/' +
      streams.length +
      (reloads ? '  (' + t('reloaded') + ')' : '')
    );
  }
  function setStats(on) {
    stats = on;
    clearInterval(statsT);
    layer('lv-stats', on);
    if (on) {
      $('lv-stats').textContent = statsText();
      statsT = setInterval(function () {
        $('lv-stats').textContent = statsText();
      }, 1000);
    }
  }

  /* ---------- digits: the channel starts at once when no longer number can begin with what was typed ---------- */
  var prefix = null; /* the beginnings of longer numbers, made at the first digit */
  function digit(d) {
    numBuf = (numBuf + d).slice(-5);
    $('lv-numin').textContent = numBuf;
    layer('lv-numin', true);
    clearTimeout(numT);
    if (!prefix) {
      prefix = {};
      chans.forEach(function (c) {
        for (var p = Math.floor(c.num / 10); p && !prefix[p]; p = Math.floor(p / 10)) prefix[p] = 1;
      });
    }
    var typed = parseInt(numBuf, 10),
      longer = !typed || prefix[typed]; /* 0 and 00 wait for the number behind them */
    numT = setTimeout(
      function () {
        var n = parseInt(numBuf, 10);
        numBuf = '';
        layer('lv-numin', false);
        closePanel();
        closeRecent();
        if (byNum[n]) {
          setZap(null);
          play(n);
        } else {
          toastL(t('Channel % does not exist').replace('%', n));
          showOsd();
        }
      },
      longer ? 1500 : 250
    );
  }

  /* ---------- the first time: a code to scan, or an address to type on a phone ---------- */
  var qrUrl = '',
    qrWait = false;
  function qr(url) {
    function draw() {
      try {
        var q = qrcode(0, 'M'),
          cv = $('lv-qr'),
          n,
          cell,
          g,
          r,
          c;
        q.addData(qrUrl);
        q.make();
        n = q.getModuleCount();
        cell = Math.floor(320 / n);
        cv.width = cv.height = cell * n;
        g = cv.getContext('2d');
        g.fillStyle = '#0b0c10';
        for (r = 0; r < n; r++) for (c = 0; c < n; c++) if (q.isDark(r, c)) g.fillRect(c * cell, r * cell, cell, cell);
        $('lv-qrbox').style.visibility = 'visible';
      } catch (e) {}
    }
    qrUrl = url;
    if (window.qrcode) return draw();
    if (qrWait) return;
    qrWait = true;
    var s = document.createElement('script');
    s.src = 'qrcode.js';
    s.onload = function () {
      qrWait = false;
      if (SU) draw();
    };
    /* without it the address and the code are still there to type; the next code tries again */
    s.onerror = function () {
      qrWait = false;
      document.body.removeChild(s);
    };
    document.body.appendChild(s);
  }
  /* also from More, for another login or other categories: the channel goes on behind it, and Back closes it.
     One timer (setupT) for all of it: the next question, or the end of the wait for an answer. An answer counts only while setupN is the
     number it was asked with, so nothing that comes after Back, or after the wait, does anything. */
  var SU = false,
    setupN = 0;
  function setup(again /* a login is saved, but it brings no channels */) {
    var saved = null /* when the login was last changed, as this screen opened */,
      code = '',
      renewAt = 0,
      sentAt = 0,
      msgWas = $('lv-msg').classList.contains('on');
    function say(text) {
      var e = $('lv-setup').querySelector('.s5');
      if (e) e.textContent = text;
    }
    function frame(why) {
      setHtml(
        $('lv-setup'),
        '<div class="s0">' +
          lesc(t('Live TV')) +
          '</div><div class="s1">' +
          lesc(t(loaded || again ? 'Channels and login' : 'Connect your phone')) +
          '</div><div class="s2">' +
          lesc(why || t('Your login is typed on the phone, not with the remote. It stays on this TV.')) +
          '</div>' +
          [t('Point the phone’s camera at the code'), t('Enter what your provider gave you'), t('Choose the categories you want')]
            .map(function (x, i) {
              return '<div class="s3"><i>' + (i + 1) + '</i><span>' + lesc(x) + '</span></div>';
            })
            .join('') +
          '<div class="sq"><div id="lv-qrbox"><canvas id="lv-qr" width="0" height="0"></canvas></div><div class="s4" style="visibility:hidden">' +
          lesc(t('or open')) +
          ' <b class="su"></b></div><div class="s4" style="visibility:hidden">' +
          lesc(t('and type the code')) +
          ' <b class="sc"></b></div><div class="s5"></div></div>'
      );
    }
    function received() {
      setHtml(
        $('lv-setup'),
        '<div class="s0">' +
          lesc(t('Live TV')) +
          '</div><div class="s1">' +
          lesc(t('Received from your phone')) +
          '</div><div class="s2">' +
          lesc(t('Loading channels...')) +
          '</div>'
      );
    }
    function show(p, seconds) {
      var el = $('lv-setup'),
        l = el.querySelectorAll('.s4');
      code = String(p.code);
      renewAt = Date.now() + Math.max(30, (seconds || 600) - 20) * 1000;
      el.querySelector('.su').textContent = String(p.url).replace(/^http:\/\//, '');
      el.querySelector('.sc').textContent = code.replace(/^(\d{3})(\d{3})$/, '$1 $2');
      l[0].style.visibility = l[1].style.visibility = 'visible';
      /* the code travels in the part of the address that is never sent over the network */
      qr(p.url + '/#' + code);
    }
    function next(ms) {
      clearTimeout(setupT);
      setupT = setTimeout(poll, ms);
    }
    function ask(path, body, got) {
      var n = ++setupN;
      function lost() {
        if (n !== setupN || !SU) return;
        setupN++;
        say(t('The helper is not reachable.') + ' ' + t('Trying again...'));
        next(2500);
      }
      clearTimeout(setupT);
      setupT = setTimeout(lost, 8000);
      api(path, body)
        .then(function (x) {
          if (n !== setupN || !SU) return;
          got(x);
        })
        .catch(lost);
    }
    function pair() {
      ask('/api/live/pair', {}, function (p) {
        if (!p.url || !p.code) throw new Error('no code');
        show(p, p.seconds);
        say(t('The code works for ten minutes'));
        next(2500);
      });
    }
    function poll() {
      ask('/api/live/status', null, function (x) {
        if (typeof x.configured !== 'boolean') throw new Error('no status');
        if (saved === null) saved = x.saved;
        if (x.configured && x.saved !== saved) {
          if (!sentAt) {
            sentAt = Date.now();
            received();
          }
          if (x.channels || Date.now() - sentAt > 90000) return restart();
          if (x.state !== 'idle' || !x.error) return next(1000);
          /* the provider said no: say why, with a new code to put it right */
          saved = x.saved;
          sentAt = 0;
          code = '';
          frame(say1(x.error));
        }
        /* no code yet, nearly over, or closed by the service (five wrong codes, a restart) */
        if (!code || !x.pairing || Date.now() > renewAt) return pair();
        if (String(x.pairing.code) !== code) show(x.pairing);
        say(t('The code works for ten minutes'));
        next(2500);
      });
    }
    function restart() {
      closeSetup();
      loaded = false;
      release();
      hideOsd();
      boot();
    }
    SU = {
      back: function () {
        if (sentAt) return restart();
        if (again) return restart();
        if (!loaded) return o.exit();
        closeSetup();
        if (msgWas) layer('lv-msg', true);
      },
    };
    bootN++;
    frame('');
    layer('lv-msg', false);
    layer('lv-setup', true);
    poll();
  }
  function closeSetup() {
    SU = false;
    setupN++;
    clearTimeout(setupT);
    layer('lv-setup', false);
  }
  function facets() {
    function top(k) {
      var n = {};
      chans.forEach(function (c) {
        if (c[k]) n[c[k]] = (n[c[k]] || 0) + 1;
      });
      return Object.keys(n)
        .sort(function (a, b) {
          return n[b] - n[a] || (a < b ? -1 : 1);
        })
        .slice(0, 40);
    }
    fac = {
      cc: top('cc'),
      lang: top('lang'),
      q: ['SD', 'HD', 'FHD', '4K'].filter(function (q) {
        return chans.some(function (c) {
          return c.q === q;
        });
      }),
    };
  }
  var ver = ''; /* what the service calls this state of the channels and the guide */
  function Chan() {}
  function take(x) {
    var names = Object.create(null) /* the first channel of each name */,
      old = byKey,
      l = x.channels,
      i,
      r,
      c,
      n;
    ver = x.v || '';
    idx = null;
    prefix = null;
    groups = x.groups;
    chans = [];
    byNum = {};
    byKey = {};
    for (i = 0; i < l.length; i++) {
      r = l[i];
      /* a channel that stays keeps its object: open lists and menus hold it */
      c = (r[6] && old[r[6]]) || new Chan();
      c.num = r[0];
      c.id = r[1];
      c.name = r[2];
      c.group = r[3];
      c.logo = r[4];
      c.url = r[5];
      c.key = r[6] || '';
      c.cc = r[7] || '';
      c.lang = r[8] || '';
      c.q = r[9] || '';
      c.fl = r[10] || 0;
      c.cats = r[11] || (r[3] ? [r[3]] : []);
      c.alt = (r[12] || []).map(stream);
      c.dup = false; /* another channel reads the same: the quality is shown too */
      c.find = '';
      n = cleanName(c.name).toLowerCase();
      if (names[n]) c.dup = names[n].dup = true;
      else names[n] = c;
      chans.push(c);
      byNum[c.num] = c;
      if (c.key) byKey[c.key] = c;
    }
    facets();
  }
  function stream(a) {
    return { url: a[0], q: a[1] };
  }
  function readState() {
    return api('/api/live/state').then(
      function (st) {
        S = { fav: st.fav || [], recent: st.recent || [], failed: st.failed || {}, hidden: st.hidden || [] };
        idx = null;
      },
      function () {}
    );
  }
  var want = '',
    guideNext = false;
  function firstChannel() {
    var c = byKey[want] || byKey[kept('live.lastKey')] || byNum[parseInt(kept('live.last'), 10)] || byKeys(S.fav)[0] || chans[0];
    want = '';
    return c;
  }
  /* the last three days of a subscription: said once a day, when Live TV opens */
  function subscription(x) {
    var days = Math.ceil((x.until - nowS()) / 86400),
      today = new Date().toDateString();
    if (!x.until || days > 3 || kept('live.until') === today) return;
    keep('live.until', today);
    toastL(
      days < 1
        ? t('The subscription has ended.')
        : t('The subscription ends on') +
            ' ' +
            new Date(x.until * 1000).toLocaleDateString(LOC, { weekday: 'long', day: 'numeric', month: 'long' }),
      8000
    );
  }
  function begin(status) {
    if (status) subscription(status);
    else api('/api/live/status').then(subscription, function () {});
    play(firstChannel().num);
    if (guideNext) {
      guideNext = false;
      openList();
    }
  }
  /* what the service says, in the language of the TV */
  function say1(e) {
    var m = /^server answered (\d+)$/.exec(e);
    return m ? t('The server answered %').replace('%', m[1]) : t(e);
  }
  /* The start: the status, the channels and what the viewer did are asked for together. Only the last start goes on (bootN): leaving and
     coming back, or opening the setup, ends an earlier one. */
  var bootN = 0,
    stuck = false; /* no channels, and OK opens the setup */
  function boot() {
    var n = ++bootN,
      from = Date.now(),
      empty = 0,
      errors = 0;
    function mine() {
      return o.on && n === bootN;
    }
    function later(ms) {
      setTimeout(function () {
        if (mine()) load();
      }, ms);
    }
    function say(text, hint) {
      stuck = !!hint;
      msg(
        '<div>' + lesc(text) + '</div>' + (hint ? '<div class="mh">' + lesc(t('OK: change the login or the categories')) + '</div>' : '')
      );
    }
    function load() {
      var state = readState();
      Promise.all([api('/api/live/status'), api('/api/live/channels')]).then(
        function (r) {
          var s = r[0],
            x = r[1];
          if (!mine()) return;
          if (s.configured === false) return setup();
          if (!x.channels || !x.channels.length) return nothing(s);
          state.then(function () {
            if (!mine()) return;
            take(x);
            loaded = true;
            makeGroups();
            layer('lv-msg', false);
            begin(s);
            refreshIn = 0;
            refreshAgain();
          });
        },
        function () {
          if (!mine()) return;
          say(t('The helper is not reachable.'));
          later(3000);
        }
      );
    }
    function nothing(s) {
      if (s.state !== 'idle' || (!s.error && ++empty < 4)) {
        say(t('Loading channels...'), Date.now() - from > 15000);
        return later(1000);
      }
      /* the provider said no: say so at once, with the way to put it right, and look again now and then */
      say(say1(s.error || 'No channels'), true);
      later(Math.min(300000, 30000 * Math.pow(2, errors++)));
    }
    say(t('Loading channels...'));
    load();
  }

  /* ---------- the OLED panel: nothing stays lit. A paused picture or an open panel dims after 5 minutes without a key; a picture paused for 15
     turns the screen off (LG's own screen-off: the next key ends it) ---------- */
  var lastKeyAt = Date.now(),
    dim = false,
    dark = false;
  function rest() {
    if (!o.on) return;
    var idle = Date.now() - lastKeyAt,
      still = SU || PA.on || L.open || D.open || M.open || X.open || !loaded;
    if (still && idle > DIM_MS && !dim) {
      dim = true;
      layer('lv-dim', true);
    }
    if (PA.on && idle > DARK_MS && !dark) {
      dark = true;
      screenOff();
    }
  }
  /* true: the key only wakes the screen */
  function awake() {
    lastKeyAt = Date.now();
    dark = false;
    if (!dim) return false;
    dim = false;
    layer('lv-dim', false);
    return true;
  }
  setInterval(rest, 20000);
  setInterval(function () {
    if (!o.on || !byNum[cur] || document.hidden) return;
    if (stale(byNum[cur].id)) loadEpg([byNum[cur].id]);
    else if ($('lv-osd').classList.contains('on')) fillOsd();
    if (L.open) fetchVisible();
    else if (D.open && !D.list.length) openDay(D.c, D.from); /* an empty programme: the guide may be there now */
  }, 30000);

  /* ---------- in and out ---------- */
  o.enter = function (guide, key) {
    o.on = true;
    awake();
    weatherShown();
    guideNext = !!guide;
    want = key || '';
    $('lv').classList.add('on');
    if (loaded) {
      /* the favourites may have been changed from Home or by a new playlist: the channels are read again behind the picture */
      begin();
      refreshIn = 0;
      refreshLater(1500);
    } else boot();
  };
  /* The channels are asked for again once the picture is there and no key was pressed for two seconds: reading thousands of them would hold
     up the start. With its version (ver) the service answers in one line while nothing changed; until a guide is there that is asked often. */
  var refreshT = 0,
    refreshIn = 0;
  function refreshLater(ms) {
    clearTimeout(refreshT);
    refreshT = setTimeout(function () {
      if (!o.on || !loaded) return;
      if ((!started && !X.open) || pend || searching || Date.now() - lastKeyAt < 2000) return refreshLater(1000);
      refreshChannels();
    }, ms);
  }
  function refreshAgain() {
    if (!ver) return; /* an older service sends everything each time: only when Live TV opens */
    refreshIn = /-0$/.test(ver) ? Math.min(600000, refreshIn ? refreshIn * 2 : 10000) : 600000;
    refreshLater(refreshIn);
  }
  function refreshChannels() {
    api('/api/live/channels' + (ver ? '?v=' + encodeURIComponent(ver) : '')).then(function (x) {
      if (!o.on || !loaded) return;
      if (x.same || !x.channels) return refreshAgain();
      if (!x.channels.length) {
        /* the playlist was changed or cleared meanwhile */
        loaded = false;
        closeMenu();
        closePanel();
        release();
        hideOsd();
        return boot();
      }
      var c = byNum[cur],
        id;
      take(x);
      if (c && byKey[c.key] === c) cur = c.num;
      else if (c) {
        /* the channel that plays is no longer in the list: it plays on, without a number */
        c.num = '';
        cur = '';
        byNum[cur] = c;
      }
      for (id in epgNow) epgNow[id].at = 0; /* the guide may be another one: shown until the new answer is there */
      full = {};
      makeGroups();
      if (L.open) relist(true);
      else if (D.open && !D.list.length) openDay(D.c, D.from);
      ahead();
      refreshAgain();
    }, refreshAgain);
  }
  o.toggleGuide = function () {
    if (!loaded || SU) return;
    awake();
    closeRecent();
    if (M.open) closeMenu();
    if (L.open || D.open) closePanel();
    else openList();
  };
  o.exit = function () {
    o.on = false;
    bootN++;
    weatherShown();
    closeRecent();
    M.open = false;
    layer('lv-menu', false);
    closeFail();
    closePanel();
    hideOsd();
    setStats(false);
    awake();
    full = {};
    unpause();
    release();
    okUp(true);
    closeSetup();
    clearTimeout(numT);
    clearTimeout(toastT);
    clearTimeout(refreshT);
    clearInterval(setupT);
    numBuf = '';
    ['lv-numin', 'lv-msg', 'lv-setup', 'lv-spin', 'lv-tune', 'lv-toast'].forEach(function (id) {
      layer(id, false);
    });
    $('lv').classList.remove('on');
    homeFavs.read(true);
  };
  /* the cards of Home's row of favourites (calm.js, homeFavs): the service sends each channel with what is on */
  o.homeCards = function (list, at) {
    return cardsHtml(list, at, 'home');
  };

  /* ---------- keys ---------- */
  function mode() {
    return M.open
      ? 'menu'
      : FP.open
        ? 'filter'
        : R.open
          ? 'recent'
          : D.open
            ? 'day'
            : L.open
              ? 'list'
              : X.open
                ? 'fail'
                : A.open
                  ? 'actions'
                  : 'watch';
  }
  /* what OK does now; hold: what holding it does. OK acts when it is released where holding means something else, else at once. */
  function pick() {
    var m = mode();
    if (m === 'menu') M.items[M.i].fn();
    else if (m === 'filter') pickFilter();
    else if (m === 'recent') {
      var c = R.list[R.i];
      closeRecent();
      play(c.num);
    } else if (m === 'day') pickProgramme();
    else if (m === 'list') {
      if (L.col === 'g') enterGroup();
      else pickChannel();
    } else if (m === 'fail') X.items[X.i].fn();
    else if (m === 'actions') A.items[A.i].fn();
    else openActions(0);
  }
  function holds() {
    var m = mode();
    return m === 'watch' || m === 'actions' ? openRecent : m === 'list' && L.col === 'c' ? rowOptions : null;
  }
  var OK = { down: false, at: 0, t: 0, tap: false },
    downKey = 0,
    downAt = 0;
  function okDown() {
    var now = Date.now(),
      h;
    /* webOS repeats keydown while OK is held, sometimes without e.repeat: only the first one counts */
    if (OK.down && now - OK.at < 1500) {
      OK.at = now;
      return;
    }
    OK.down = true;
    OK.at = now;
    h = holds();
    if (!h) {
      OK.tap = false;
      pick();
      return;
    }
    OK.tap = true;
    clearTimeout(OK.t);
    OK.t = setTimeout(function () {
      OK.tap = false;
      h();
    }, 650);
  }
  function okUp(drop) {
    clearTimeout(OK.t);
    OK.down = false;
    if (OK.tap && !drop) {
      OK.tap = false;
      pick();
    }
    OK.tap = false;
  }
  /* lists wrap at both ends; a held arrow stops there */
  function moveIn(i, d, n, held) {
    if (!n) return 0;
    if (i + d >= 0 && i + d < n) return i + d;
    return held ? i : d < 0 ? n - 1 : 0;
  }
  function back() {
    var m = mode();
    if (m === 'menu') closeMenu();
    else if (m === 'filter') closeFilter();
    else if (m === 'recent') closeRecent();
    else if (m === 'day') dayBack();
    else if (m === 'list') {
      if (Q || F.cc || F.lang || F.q) {
        Q = '';
        F = { cc: '', lang: '', q: '' };
        if (L.gs[L.gi].k === 'search') L.gi = groupAt('all');
        relist(false);
      } else closePanel();
    } else if (m === 'actions') hideOsd();
    else o.exit();
  }
  o.keyup = function (e) {
    downKey = 0;
    if (e.keyCode === 13) okUp();
  };
  o.key = function (e) {
    var k = e.keyCode,
      isBack = k === 461 || k === 27 || k === 8,
      now = Date.now(),
      held = !!e.repeat || (downKey === k && now - downAt < 400),
      m,
      d;
    downKey = k;
    downAt = now;
    if (searching) {
      /* the input has the keys; only Enter and Back are ours */
      if (k === 13 || k === 461 || k === 27) {
        e.preventDefault();
        endSearch(k === 13 || !Q);
        OK.down = k === 13;
        OK.at = now;
      }
      return;
    }
    e.preventDefault();
    if (awake()) return;
    if (SU) {
      if (isBack) SU.back();
      return;
    }
    if (!loaded || !byNum[cur]) {
      if (isBack) o.exit();
      else if (k === 13 && !loaded && stuck) setup(true);
      return;
    }
    if (isBack) return back();
    if (k === 13) return okDown();
    m = mode();
    d = k === 38 || k === 37 ? -1 : k === 40 || k === 39 ? 1 : 0;
    /* the same on every screen: the colour keys, the Guide key and digits */
    if (m !== 'menu' && m !== 'filter') {
      if (k === 403) {
        closeRecent();
        openDay(m === 'list' && L.list[L.ci] ? L.list[L.ci] : m === 'day' ? D.c : byNum[cur], m === 'list');
        return;
      }
      if (k === 404) return toggleFav(m === 'list' ? L.list[L.ci] : m === 'day' ? D.c : byNum[cur]);
      if (k === 405) return openTracks();
      if (k === 406) {
        closeRecent();
        D.open = false;
        layer('lv-card', false);
        return startSearch();
      }
      if (k === 458) return o.toggleGuide();
      if ((k >= 48 && k <= 57) || (k >= 96 && k <= 105)) return digit(k >= 96 ? k - 96 : k - 48);
    }
    if (k === 19 || k === 415 || k === 10252) {
      if (k === 19 ? !PA.on : k === 415 ? PA.on : true) togglePause();
      return;
    }
    if (m === 'menu') {
      if (k === 38 || k === 40) M.i = moveIn(M.i, d, M.items.length, held);
      drawMenuL();
    } else if (m === 'filter') {
      if (k === 38 || k === 40) {
        FP.i = moveIn(FP.i, d, 4, held);
        drawFilter();
      } else if (d) {
        var fr = filterRows()[FP.i];
        if (fr.k !== 'clear') stepFilter(fr.k, d);
      }
    } else if (m === 'recent') {
      if (k === 37 || k === 39) {
        R.i = moveIn(R.i, d, R.list.length, held);
        drawRecent();
      } else if (d) closeRecent();
    } else if (m === 'fail') {
      if (k === 37 || k === 39) {
        X.i = moveIn(X.i, d, X.items.length, held);
        drawFail();
      } else zapKey(k);
    } else if (m === 'actions') {
      if (k === 37 || k === 39) {
        A.i = moveIn(A.i, d, A.items.length, held);
        drawActions();
        showOsd();
      } else if (d) hideOsd();
      else zapKey(k);
    } else if (m === 'day') dayKey(k, d, held);
    else if (m === 'list') listKey(k, d, held);
    else if (k === 37) openList();
    else if (k === 39) openDay(byNum[cur], false);
    else if (k === 457) showOsd();
    else zapKey(k);
  };
  function zapKey(k) {
    if (k === 38 || k === 33 || k === 427) step(1);
    else if (k === 40 || k === 34 || k === 428) step(-1);
  }
  function pageKey(k) {
    return k === 33 || k === 427 ? -1 : k === 34 || k === 428 ? 1 : 0;
  }
  function listKey(k, d, held) {
    var n = L.list.length,
      pg = pageKey(k);
    if (k === 38 || k === 40) {
      if (L.col === 'g') return setGroup(moveIn(L.gi, d, L.gs.length, held));
      L.ci = moveIn(L.ci, d, n, held);
    } else if (pg) {
      if (L.col === 'g') return;
      L.ci = Math.max(0, Math.min(n - 1, L.ci + pg * ROWS));
    } else if (k === 37) L.col = 'g';
    else if (k === 39) {
      if (L.col === 'g') return enterGroup();
      if (L.list[L.ci]) return openDay(L.list[L.ci], true);
    } else return;
    drawList();
    fetchVisible();
  }
  function dayKey(k, d, held) {
    var pg = pageKey(k);
    if (k === 38 || k === 40) {
      D.i = moveIn(D.i, d, D.list.length, held);
      drawDay();
    } else if (pg) dayChannel(L.ci + pg);
    else if (k === 37) {
      D.from = true;
      dayBack();
    }
  }
  function dayChannel(i) {
    var from = D.from,
      n = L.list.length;
    if (!n) return;
    L.ci = (i + n) % n;
    openDay(L.list[L.ci], true);
    D.from = from;
  }

  /* ---------- the Magic Remote's pointer and wheel ----------
     Moving it over a playing channel brings the banner with its buttons; everything that takes the focus can be clicked. The wheel scrolls
     lists and does nothing over a bare picture, so a brush of it never changes the channel. */
  var mx = -1,
    my = -1,
    wheelAt = 0;
  function under(ev) {
    var el = ev.target && ev.target.closest ? ev.target.closest('[data-k]') : null;
    return el ? { k: el.getAttribute('data-k'), i: +el.getAttribute('data-i') } : null;
  }
  function focusOn(u) {
    if (u.k === 'act' && A.open && A.i !== u.i) {
      A.i = u.i;
      drawActions();
    } else if (u.k === 'fail' && X.i !== u.i) {
      X.i = u.i;
      drawFail();
    } else if (u.k === 'menu' && M.i !== u.i) {
      M.i = u.i;
      drawMenuL();
    } else if (u.k === 'filter' && FP.i !== u.i) {
      FP.i = u.i;
      drawFilter();
    } else if (u.k === 'recent' && R.i !== u.i) {
      R.i = u.i;
      drawRecent();
    }
  }
  $('lv').addEventListener('mousemove', function (ev) {
    if (!o.on || !loaded || SU) return;
    if (mx < 0 || Math.abs(ev.clientX - mx) + Math.abs(ev.clientY - my) < 24) {
      if (mx < 0) {
        mx = ev.clientX;
        my = ev.clientY;
      }
      return;
    }
    /* a jitter when the remote is picked up for a key press is not a pointer move */
    if (Date.now() - lastKeyAt < 1500 && downAt && Date.now() - downAt < 1500) return;
    mx = ev.clientX;
    my = ev.clientY;
    awake();
    if (mode() === 'watch' && !searching) return openActions(0);
    if (A.open && !M.open) showOsd();
    var u = under(ev);
    if (u) focusOn(u);
  });
  $('lv').addEventListener('click', function (ev) {
    if (!o.on || SU || awake()) return;
    if (!loaded) return stuck && setup(true);
    var u = under(ev),
      m = mode();
    if (!u) {
      if (m === 'menu') closeMenu();
      else if (m === 'recent') closeRecent();
      else if (m === 'list' || m === 'day') {
        if (!(ev.target.closest && ev.target.closest('#lv-panel,#lv-card,#lv-search'))) closePanel();
      } else if (m === 'watch') openActions(0);
      return;
    }
    focusOn(u);
    if (u.k === 'group') {
      L.col = 'g';
      setGroup(u.i);
      if (/search|filter/.test(L.gs[u.i].k)) enterGroup();
    } else if (u.k === 'chan') {
      L.col = 'c';
      L.ci = u.i;
      pickChannel();
    } else if (u.k === 'daychan') dayChannel(u.i);
    else if (u.k === 'prog') {
      D.i = u.i;
      pickProgramme();
    } else if (u.k === 'filter') {
      var r = filterRows()[u.i];
      if (r.k === 'clear') pickFilter();
      else stepFilter(r.k, 1);
    } else pick();
  });
  $('lv').addEventListener('wheel', function (ev) {
    var now = Date.now(),
      m = mode(),
      d = ev.deltaY > 0 ? 1 : ev.deltaY < 0 ? -1 : 0;
    if (!o.on || !d || SU || now - wheelAt < 45) return;
    wheelAt = now;
    awake();
    if (m === 'list') listKey(d < 0 ? 38 : 40, d, true);
    else if (m === 'day') dayKey(d < 0 ? 38 : 40, d, true);
    else if (m === 'menu') {
      M.i = moveIn(M.i, d, M.items.length, true);
      drawMenuL();
    }
  });
  /* a logo that does not load leaves its letters (error events do not bubble: capture) */
  $('lv').addEventListener(
    'error',
    function (ev) {
      var i = ev.target;
      if (!i || i.tagName !== 'IMG') return;
      badLogo[i.getAttribute('src')] = 1;
      i.remove();
    },
    true
  );
  return o;
})();
