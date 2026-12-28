function aiHelp() {
  return 'Chat with a language model through OpenRouter. Run these on the TV (ssh):\n\ncurl -X POST localhost:8765/api/voice/set -d \'{"llm":{"key":"sk-or-...","model":"openrouter/auto"}}\'\ncurl -X POST localhost:8765/api/voice/set -d \'{"llm":{"enabled":true}}\'\n\nOptional: "system" sets the instructions. Ask by text from anywhere on the TV:\ncurl -X POST localhost:8765/api/voice/ask -d \'{"text":"What is the capital of Peru?"}\'\n\nSpoken and typed questions go to OpenRouter and the model you chose; no audio does. The key stays on the TV.\n\nHome Assistant (Assist), with a long-lived access token:\ncurl -X POST localhost:8765/api/voice/set -d \'{"ha":{"url":"http://homeassistant.local:8123","token":"..."}}\'\nOptional: "route" is ha-first, ha-only or ai-only; "selfSigned":true accepts a self-signed certificate; "agent" is a conversation entity.';
}
function liveRefresh() {
  api('/api/live/status').then(
    function (r) {
      lv = r;
      if (view === 'livetv') {
        build();
        if (idx >= rows.length) idx = 0;
        draw();
      }
    },
    function () {}
  );
}
function openNotifyQr() {
  if (!napi || !napi.enabled) {
    banner('Switch notifications on first', 'err');
    return;
  }
  shareMode = 'notify';
  push('share');
  $('share').style.display = 'block';
  $('shareurl').textContent = '';
  $('qrbox').style.visibility = 'hidden';
  $('share').querySelector('h2').textContent = 'Notification address and token';
  $('share').querySelector('ol').innerHTML =
    '<li>Phone on the <b>same Wi-Fi</b> as the TV.</li><li>Scan the code with the camera and open the page: it shows the address and the token with <b>Copy</b> buttons.</li><li>The token is a <b>secret</b>: anyone who sees this code while it is open can read it.</li>';
  $('sharemsg').textContent = 'Preparing\u2026';
  api('/api/manager/notify-api', { page: true }).then(
    function (r) {
      if (view !== 'share') return;
      if (!r.pageUrl) {
        $('sharemsg').textContent = 'The notification listener is not running.';
        return;
      }
      drawQr(r.pageUrl);
      $('qrbox').style.visibility = 'visible';
      $('shareurl').textContent = r.pageUrl;
      $('sharemsg').textContent =
        'The page opens for ten minutes. It is not encrypted: the token travels over your Wi-Fi, so use a network you trust.';
    },
    function () {
      $('sharemsg').textContent = 'The service did not answer.';
    }
  );
}
function openLiveTv() {
  api('/api/live/status').then(
    function (r) {
      lv = r;
      push('livetv');
    },
    function () {
      lv = null;
      push('livetv');
    }
  );
}
/* The phone page for Live TV. It is over when the login or the categories were saved after this screen opened (status.saved changes), when the
   page closed (pairing is gone: time over, five wrong codes) or when the service is silent for a minute. */
var livePairRun = 0;
function openLivePair() {
  var run = ++livePairRun /* an earlier opening of this screen stops asking */,
    saved = null,
    code = '',
    silent = 0;
  shareMode = 'live';
  push('share');
  $('share').style.display = 'block';
  $('shareurl').textContent = '';
  $('qrbox').style.visibility = 'hidden';
  $('share').querySelector('h2').textContent = 'Set up Live TV';
  $('share').querySelector('ol').innerHTML =
    '<li>Phone on the <b>same Wi-Fi</b> as the TV.</li><li>Scan the code with the camera.</li><li>Enter what your provider gave you, or a playlist address, and choose the categories.</li>';
  $('sharemsg').textContent = 'Preparing\u2026';
  function here() {
    return run === livePairRun && view === 'share' && shareMode === 'live';
  }
  function over(text) {
    livePairRun++;
    $('qrbox').style.visibility = 'hidden';
    $('shareurl').textContent = '';
    $('sharemsg').textContent = text;
  }
  function show(r) {
    code = String(r.code);
    drawQr(r.url + '/#' + code); /* the part after # is never sent over the network */
    $('qrbox').style.visibility = 'visible';
    $('shareurl').textContent = r.url + '   code ' + code;
    $('sharemsg').textContent =
      'The page stays open for ten minutes, longer while you use it. It is not encrypted: the login or the playlist address you type travels over your Wi-Fi.';
  }
  function poll() {
    if (!here()) return;
    api('/api/live/status').then(
      function (s2) {
        if (!here()) return;
        silent = 0;
        if (s2.configured && s2.saved !== saved) {
          livePairRun++;
          lv = s2;
          closeShare();
          banner('Live TV is set up', 'ok');
          return;
        }
        if (!s2.pairing)
          return over(
            'The page has closed: the time was over, or too many wrong codes were typed. Go back and open it again for a new code.'
          );
        if (String(s2.pairing.code) !== code) show(s2.pairing);
        setTimeout(poll, 2000);
      },
      function () {
        if (!here()) return;
        if (++silent > 20) return over('The service did not answer.');
        setTimeout(poll, 3000);
      }
    );
  }
  /* what is saved now is asked first: the list behind this screen may not know it yet */
  api('/api/live/status')
    .then(function (s1) {
      saved = s1.saved;
      return api('/api/live/pair', {});
    })
    .then(function (r) {
      if (!here()) return;
      show(r);
      setTimeout(poll, 2000);
    })
    .catch(function () {
      if (here()) over('The service did not answer.');
    });
}
function openTheme() {
  banner('Loading themes\u2026', 'work');
  api('/api/theme/list').then(
    function (r) {
      if (r.error) {
        banner(r.error, 'err');
        return;
      }
      banner(
        r.catalogue && !r.catalogue.ok ? 'Could not reach GitHub (' + r.catalogue.error + '): showing the themes on this TV.' : '',
        r.catalogue && !r.catalogue.ok ? 'err' : ''
      );
      th = r;
      push('theme');
      for (var k = 0; k < rows.length; k++)
        if (rows[k].sub && /^selected/.test(rows[k].sub)) {
          idx = k;
          draw();
          break;
        }
    },
    function () {
      banner('The service did not answer', 'err');
    }
  );
}
/* The native Home has a Style list of its own. It follows the theme chosen here only until it has settings of its own (helper/native.js) */
function ownDesigns() {
  return !!(st && st.home && st.home.chooser === 'com.calmtv.calm.native');
}
function themeText() {
  return ownDesigns()
    ? 'Your Home, Calm (native), has its own designs: on Home, Customise > Style. It follows the theme chosen here only until you change a first setting there.'
    : 'Choose how Home looks. The change shows the next time you open Home.';
}
function setTheme(b) {
  var n = b.name;
  delete b.name;
  banner('Getting ' + n + '\u2026', 'work');
  themeCall(
    '/api/theme/set',
    b,
    n + (ownDesigns() ? ' chosen. Calm (native) shows it only while it has no settings of its own.' : ' applied. Open Home to see it.')
  );
}
function themeCall(path, b, msg, back) {
  api(path, b, 60000).then(
    function (r) {
      if (r.error) {
        banner(r.error, 'err');
        return;
      }
      th = r;
      banner(msg, 'ok');
      if (back) pop();
      else {
        build();
        draw();
      }
    },
    function () {
      banner('The service did not answer', 'err');
    }
  );
}
function openChannel() {
  banner('Looking for test builds\u2026', 'work');
  api('/api/manager/tests').then(
    function (r) {
      banner('');
      tst = r;
      push('channel');
      for (var k = 0; k < rows.length; k++)
        if (rows[k].sub && /^selected/.test(rows[k].sub)) {
          idx = k;
          draw();
          break;
        }
    },
    function () {
      banner('The service did not answer', 'err');
    }
  );
}
function setChannel(tag) {
  banner('Switching\u2026', 'work');
  api('/api/manager/channel', { tag: tag }).then(
    function (s) {
      if (s.error) {
        banner(s.error, 'err');
        return;
      }
      st = s;
      pop();
      banner(
        tag
          ? 'Following ' + tag.replace(/^test-/, '') + '. If the Launcher or Service row offers an update, that is the test build.'
          : 'Back on the stable releases',
        'ok'
      );
    },
    function () {
      banner('The service did not answer', 'err');
    }
  );
}
function openModels() {
  banner('Loading the model list\u2026', 'work');
  api('/api/voice/models').then(
    function (r) {
      if (r.error) {
        banner(r.error, 'err');
        return;
      }
      banner('');
      mdl = [{ id: 'openrouter/auto', name: 'Auto (OpenRouter picks)', price: null }].concat(r.picks);
      var cur = ((vo || {}).llm || {}).model;
      if (
        cur &&
        !mdl.some(function (x) {
          return x.id === cur;
        })
      )
        mdl.splice(1, 0, { id: cur, name: cur, price: null });
      push('models');
      for (var k = 0; k < rows.length; k++)
        if (rows[k].sub && /selected$/.test(rows[k].sub)) {
          idx = k;
          draw();
          break;
        }
    },
    function () {
      banner('The service did not answer', 'err');
    }
  );
}
function haTest() {
  banner('Asking Home Assistant\u2026', 'work');
  api('/api/voice/ha-test', {}).then(
    function (r) {
      if (r.error) {
        banner(r.error, 'err');
        return;
      }
      banner('Connected to ' + (r.name || 'Home Assistant') + (r.version ? ' ' + r.version : ''), 'ok');
    },
    function () {
      banner('The service did not answer', 'err');
    }
  );
}
// Home Assistant: one place for its address and token (kept with Voice, which need not be installed) and for the "At home" panel
var house = null,
  houseOff = 0;
function openHouse() {
  houseOff = 0;
  Promise.all([api('/api/voice/status'), api('/api/house')]).then(
    function (r) {
      vo = r[0];
      house = r[1];
      push('house');
    },
    function () {
      banner('The service did not answer', 'err');
    }
  );
}
function houseRows() {
  var ha = (vo && vo.ha) || {},
    on = !!ha.configured,
    n = (house && house.things && house.things.length) || 0;
  rows.push({
    label: 'Connection',
    sub: on
      ? ha.url.replace(/^https?:\/\//, '').replace(/\/.*/, '') + ' \u00B7 OK to test it'
      : 'not connected \u00B7 set up from your phone',
    fn: on ? haTest : openPair,
  });
  rows.push({ label: 'Set up from your phone', sub: 'address and access token', fn: openPair });
  rows.push({
    label: 'At home panel',
    sub: n
      ? n + (n === 1 ? ' thing' : ' things') + ' \u00B7 OK to open it'
      : on
        ? 'choose what it shows on a paired phone'
        : 'connect Home Assistant first',
    dim: !on,
    fn: function () {
      if (!on) return;
      if (!n) return openPhone();
      api('/api/house', { open: true }).then(
        function (r) {
          if (!r.ok) banner('The panel did not open', 'err');
        },
        function () {
          banner('The service did not answer', 'err');
        }
      );
    },
  });
  if (on)
    rows.push({
      label: 'Disconnect',
      sub: 'forgets the address and the token',
      fn: function () {
        if (Date.now() - houseOff > 8000) {
          houseOff = Date.now();
          banner('OK again to disconnect Home Assistant', 'work');
          return;
        }
        houseOff = 0;
        api('/api/voice/set', { ha: { clear: true } }).then(
          function (x) {
            if (x.error) return banner(x.error, 'err');
            vo = x;
            banner('Home Assistant is disconnected', 'ok');
            build();
            idx = 0;
            draw();
          },
          function () {
            banner('The service did not answer', 'err');
          }
        );
      },
    });
  rows.push({ sep: true });
  rows.push({ label: 'Back', fn: pop });
}
function openAgents() {
  banner('Asking Home Assistant\u2026', 'work');
  api('/api/voice/ha-agents').then(
    function (r) {
      if (r.error) {
        banner(r.error, 'err');
        return;
      }
      banner('');
      agl = r.agents || [];
      push('agents');
      var cur = ((vo || {}).ha || {}).agent;
      for (var k = 0; k < rows.length; k++)
        if (rows[k].sub && /selected$/.test(rows[k].sub)) {
          idx = k;
          draw();
          break;
        }
    },
    function () {
      banner('The service did not answer', 'err');
    }
  );
}
function pickAgent(id) {
  api('/api/voice/set', { ha: { agent: id } }).then(
    function (x) {
      if (x.error) {
        banner(x.error, 'err');
        return;
      }
      vo = x;
      banner(id ? 'Agent: ' + id : 'Default agent', 'ok');
      pop();
    },
    function () {
      banner('The service did not answer', 'err');
    }
  );
}
function pickModel(id) {
  api('/api/voice/set', { llm: { model: id } }).then(
    function (x) {
      if (x.error) {
        banner(x.error, 'err');
        return;
      }
      vo = x;
      banner('Model: ' + id, 'ok');
      pop();
    },
    function () {
      banner('The service did not answer', 'err');
    }
  );
}
function openPair() {
  shareMode = 'pair';
  pairBase = (vo && vo.pairedAt) || 0;
  push('share');
  $('share').style.display = 'block';
  $('shareurl').textContent = '';
  $('qrbox').style.visibility = 'hidden';
  $('share').querySelector('h2').textContent = 'Set up from your phone';
  $('share').querySelector('ol').innerHTML =
    '<li>Phone on the <b>same Wi-Fi</b> as the TV.</li><li>Scan the code with the camera.</li><li>Enter your <b>OpenRouter key</b> and model, or your <b>Home Assistant</b> address and access token, and tap <b>Save</b>.</li>';
  $('sharemsg').textContent = 'Preparing\u2026';
  api('/api/voice/pair', {}).then(
    function (r) {
      if (view !== 'share') return;
      drawQr(r.url);
      $('qrbox').style.visibility = 'visible';
      $('shareurl').textContent = r.url;
      $('sharemsg').textContent =
        'The page stays open for ten minutes, or until you save. It is not encrypted: the key travels over your Wi-Fi, so use a network you trust.';
      pollPair(0);
    },
    function () {
      $('sharemsg').textContent = 'The service did not answer.';
    }
  );
}
function pollPair(n) {
  if (view !== 'share' || shareMode !== 'pair') return;
  api('/api/voice/status').then(
    function (v) {
      if (v.pairedAt > pairBase) {
        vo = v;
        closeShare();
        banner('Saved', 'ok');
        return;
      }
      if (!v.pairing && n > 1) {
        $('sharemsg').textContent = 'The page has closed. Close this and try again.';
        return;
      }
      setTimeout(function () {
        pollPair(n + 1);
      }, 2000);
    },
    function () {
      setTimeout(function () {
        pollPair(n + 1);
      }, 3000);
    }
  );
}
function voiceRefresh() {
  clearTimeout(pollT);
  api('/api/voice/status').then(
    function (v) {
      vo = v;
      var j = v.job || {};
      if (j.state === 'working') banner(j.message, 'work');
      else if (j.state === 'error') banner(j.message, 'err');
      else if (v.listening) banner('Listening…', 'work');
      else banner('');
      if (view === 'voice') {
        build();
        if (idx >= rows.length) idx = 0;
        draw();
      }
      if (j.state === 'working' || v.listening) pollT = setTimeout(voiceRefresh, 1000);
      else
        api('/api/manager/status').then(function (s) {
          st = s;
        });
    },
    function () {
      pollT = setTimeout(voiceRefresh, 2000);
    }
  );
}
