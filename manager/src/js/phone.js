/* Phone remote: a QR code and an approval on the TV give a device access. Each device has its own permissions and end, changed or revoked
   here (helper/phone.js, helper/devices.js). An unused invitation is closed on Back or hide. */
var phoneState = null,
  phoneRound = 0,
  phoneCode = '',
  phoneApproving = false,
  phoneDevice = '',
  phoneTimer = 0;
var PHONE_TERMS = [
  ['session', 'For 8 hours'],
  ['week', 'For 7 days'],
  ['month', 'For 30 days'],
];
function openPhone() {
  api('/api/phone').then(
    function (x) {
      if (view !== 'main') return;
      phoneState = x;
      push('phone');
    },
    function () {
      banner('Update the TV service to use Phone remote.', 'err');
    }
  );
}
function stopPhone() {
  api('/api/phone', { op: 'off' }).then(
    function (x) {
      phoneState = x;
      if (view === 'phone') {
        idx = 0;
        build();
        draw();
        if (x.error) banner(x.error, 'err');
        else banner('Phone remote off. Access revoked.', 'ok');
      }
    },
    function () {
      banner('Could not reach the service. Check the remote again.', 'err');
    }
  );
}
/* how long a device still has access: "8 h", "12 days" */
function phoneLeft(t) {
  var h = Math.max(1, Math.round((t - Date.now()) / 3600000));
  return h < 48 ? h + ' h left' : Math.round(h / 24) + ' days left';
}
function phoneFind() {
  return ((phoneState && phoneState.devices) || []).filter(function (d) {
    return d.id === phoneDevice;
  })[0];
}
function phoneCall(body, done) {
  api('/api/phone', body).then(
    function (x) {
      if (x.error && !x.devices) return banner(x.error, 'err');
      phoneState = x;
      if (view === 'phone-device' && !phoneFind()) {
        pop();
        if (x.error) idx = 0; // what is left to do comes first
        draw();
      } else if (view === 'phone' || view === 'phone-device') {
        build();
        draw();
      }
      if (x.error) banner(x.error, 'err');
      else if (done) banner(done, 'ok');
    },
    function () {
      banner('Could not reach the service. Check the remote again.', 'err');
    }
  );
}
function openDevice(id) {
  phoneDevice = id;
  push('phone-device');
}
function phoneDeviceRows() {
  var d = phoneFind(),
    all = (phoneState && phoneState.permissions) || {};
  if (!d) {
    rows.push({ label: 'Back', fn: pop });
    return;
  }
  Object.keys(all).forEach(function (p) {
    var on = d.permissions.indexOf(p) >= 0;
    rows.push({
      label: all[p],
      sub: on ? 'allowed' : 'no',
      info: { t: d.name, d: phoneHelp(p) },
      fn: function () {
        var next = d.permissions.filter(function (x) {
          return x !== p;
        });
        phoneCall({ op: 'device', id: d.id, permissions: on ? next : next.concat(p) });
      },
    });
  });
  rows.push({ sep: 1 });
  PHONE_TERMS.forEach(function (t) {
    rows.push({
      label: t[1],
      sub: t[0] === 'session' ? '' : 'also after a restart',
      info: {
        t: 'How long',
        d: 'The time starts now. ' + d.name + ' has ' + phoneLeft(d.expires).replace(' left', '') + ' left at the moment.',
      },
      fn: function () {
        phoneCall({ op: 'device', id: d.id, term: t[0] }, t[1] + ', from now');
      },
    });
  });
  rows.push({ sep: 1 });
  rows.push({
    label: 'Revoke access',
    info: { t: d.name, d: 'Its access ends at once. It needs a new QR code to come back.' },
    fn: function () {
      phoneCall({ op: 'revoke', id: d.id }, 'Access revoked');
    },
  });
  rows.push({ label: 'Back', fn: pop });
}
function phoneHelp(p) {
  return {
    navigate: 'Arrows, OK, Back, Home and Switch, in Calm and in the Switch panel only.',
    type: 'Text typed on the device appears in Find on the TV.',
    open: 'The apps of the dock appear as buttons on the device.',
    volume: 'Louder, quieter and mute.',
    media: 'Play, pause and stop in the app on screen.',
    inputs: 'Change to a connected HDMI device.',
    power: 'Turns the TV off after a second tap on the device.',
    control:
      'The buttons of the remote in every app, also in LG’s settings. Only not in this manager and the Homebrew Channel. Allow it for people you would give the remote to.',
    preview:
      'A small picture of the screen, at most every two seconds. The TV shows a notice when somebody looks. No picture while codes or settings are on screen. Protected films stay black.',
    settings: 'Dock, icons, names, theme and shortcuts of Home, with export and restore.',
  }[p];
}
function phoneRows() {
  if (view === 'phone-device') {
    phoneDeviceRows();
    return true;
  }
  if (view !== 'phone') return false;
  var list = (phoneState && phoneState.devices) || [],
    wrong = phoneState && phoneState.error;
  // until the TV could save or read it, also when this screen is opened again
  if (wrong) {
    rows.push({
      label: 'Try again',
      sub: phoneState.unsaved ? 'a change is not saved' : 'the devices cannot be read',
      info: { t: phoneState.unsaved ? 'Not saved yet' : 'Not read yet', d: wrong },
      fn: function () {
        phoneCall(null, phoneState.unsaved ? 'Saved' : '');
      },
    });
    rows.push({ sep: 1 });
  }
  rows.push({
    label: list.length ? 'Pair another device' : 'Pair a phone',
    sub: list.length || wrong ? '' : 'off · scan a QR code',
    info: {
      t: 'Pair a phone or a computer',
      d: 'It controls Home, Switch and Find from your private network. A new device has these three permissions for eight hours. Choose it here afterwards to allow more or a longer time.',
    },
    fn: pairPhone,
  });
  list.forEach(function (d) {
    rows.push({
      label: d.name,
      sub: phoneLeft(d.expires),
      info: {
        t: d.name,
        d:
          'May do: ' +
          (d.permissions
            .map(function (p) {
              var t = phoneState.permissions[p];
              return t.charAt(0).toLowerCase() + t.slice(1);
            })
            .join(', ') || 'nothing') +
          '. Choose it to change this or to revoke its access.',
      },
      fn: function () {
        openDevice(d.id);
      },
    });
  });
  if (list.length || wrong)
    rows.push({
      label: 'Turn off and revoke access',
      sub: list.length > 1 ? list.length + ' devices' : '',
      info: { t: 'End all access', d: 'Disconnects every device and closes the network port at once.' },
      fn: stopPhone,
    });
  rows.push({ label: 'Back', fn: pop });
  return true;
}
function leavePhone() {
  clearTimeout(phoneTimer);
  phoneRound++;
  phoneCode = '';
  phoneApproving = false;
  $('shareclose').textContent = 'Close';
  $('qr').width = 1;
  $('qrbox').style.visibility = 'hidden';
  $('shareurl').textContent = '';
  shareMode = 'log';
  pop();
  api('/api/phone', { op: 'cancel' }).then(
    function (x) {
      if (view === 'phone') {
        phoneState = x;
        idx = 0;
        build();
        draw();
      }
    },
    function () {
      banner('Could not cancel. Unused codes expire after two minutes.', 'err');
    }
  );
}
function approvePhone() {
  if (view !== 'share' || shareMode !== 'phone' || !phoneCode || phoneApproving || document.hidden) return;
  var n = phoneRound;
  phoneApproving = true;
  api('/api/phone', { op: 'approve', confirmation: phoneCode }).then(
    function (x) {
      if (n !== phoneRound) return;
      if (x.device) {
        phoneState = x;
        closeShare();
        banner('Paired for eight hours. Press Home on the phone.', 'ok');
      } else {
        phoneApproving = false;
        $('sharemsg').textContent = x.error || 'Could not approve. Press Back and try again.';
      }
    },
    function () {
      if (n !== phoneRound) return;
      phoneApproving = false;
      $('sharemsg').textContent = 'Could not approve. Press Back and try again.';
    }
  );
}
function pairPhone() {
  var n = ++phoneRound;
  shareMode = 'phone';
  push('share');
  $('share').style.display = 'block';
  $('share').querySelector('h2').textContent = 'Pair a phone';
  $('share').querySelector('ol').innerHTML =
    '<li>Use your private Wi-Fi. Keep this one-use code private.</li><li>Scan with the camera. Check the certificate fingerprint before pairing. If you cannot verify it, cancel.</li><li>Tap <b>Pair this phone</b>. Then match the code and approve on this TV within two minutes.</li>';
  $('shareurl').textContent = '';
  $('qrbox').style.visibility = 'hidden';
  $('sharemsg').textContent = 'Preparing a secure connection…';
  function current() {
    return n === phoneRound && view === 'share' && shareMode === 'phone';
  }
  function check() {
    if (!current()) return;
    api('/api/phone').then(
      function (x) {
        if (!current()) return;
        if (!x.pairing) {
          phoneState = x;
          closeShare();
          banner('Pairing expired. Try again.', 'err');
        } else {
          if (x.confirmation && !phoneCode) {
            phoneCode = x.confirmation;
            $('qr').width = 1;
            $('qrbox').style.visibility = 'hidden';
            $('share').querySelector('h2').textContent = 'Allow this ' + (x.kind && x.kind !== 'Phone' ? x.kind : 'phone') + '?';
            $('share').querySelector('ol').innerHTML =
              '<li>Check that the same code appears on your phone.</li><li>Only if the codes match, press <b>OK</b> on the remote.</li><li>It may then use Home, Switch, Find and the dock for eight hours. Press <b>Back</b> to cancel.</li>';
            $('sharemsg').textContent = 'Phone confirmation code';
            $('shareurl').textContent = phoneCode;
            $('shareclose').textContent = 'OK · Allow this phone';
          }
          phoneTimer = setTimeout(check, 1200);
        }
      },
      function () {
        if (current()) {
          closeShare();
          banner('Could not check pairing.', 'err');
        }
      }
    );
  }
  api('/api/phone', { op: 'pair' }).then(
    function (x) {
      if (!current()) return;
      if (!x.url) {
        $('sharemsg').textContent = x.error || 'Pairing unavailable.';
        return;
      }
      drawQr(x.url);
      $('qrbox').style.visibility = 'visible';
      $('sharemsg').textContent = 'SHA-256 certificate fingerprint';
      $('shareurl').textContent = x.fingerprint;
      phoneTimer = setTimeout(check, 1200);
    },
    function () {
      if (current()) $('sharemsg').textContent = 'The service did not answer.';
    }
  );
}
document.addEventListener('visibilitychange', function () {
  if (document.hidden && view === 'share' && shareMode === 'phone') closeShare();
});
