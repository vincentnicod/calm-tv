/* A QR code and TV approval grant one temporary remote session. Close an unused invitation on Back or hide. */
var phoneState = null,
  phoneRound = 0,
  phoneCode = '',
  phoneApproving = false,
  phoneTimer = 0;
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
        banner('Phone remote off. Access revoked.', 'ok');
      }
    },
    function () {
      banner('Could not reach the service. Check the remote again.', 'err');
    }
  );
}
function phoneRows() {
  if (view !== 'phone') return false;
  var on = phoneState && (phoneState.paired || phoneState.pairing);
  rows.push(
    on
      ? {
          label: 'Turn off and revoke access',
          sub: phoneState.paired ? 'paired' : 'pairing',
          info: {
            t: 'End the session',
            d: 'Disconnect the paired phone and close the network port immediately. A new QR code is required to reconnect.',
          },
          fn: stopPhone,
        }
      : {
          label: 'Pair a phone',
          sub: 'off · scan a QR code',
          info: {
            t: 'Temporary access',
            d: 'Control Home, Switch and Find from a phone on your private network. A single phone can pair for up to eight hours. The remote is off after a service restart.',
          },
          fn: pairPhone,
        }
  );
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
      if (x.paired) {
        phoneState = x;
        closeShare();
        banner('Paired for up to eight hours. Press Home on the phone.', 'ok');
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
        if (x.paired || !x.pairing) {
          phoneState = x;
          closeShare();
          banner(
            x.paired ? 'Paired for up to eight hours. Press Home on the phone.' : 'Pairing expired. Try again.',
            x.paired ? 'ok' : 'err'
          );
        } else {
          if (x.confirmation && !phoneCode) {
            phoneCode = x.confirmation;
            $('qr').width = 1;
            $('qrbox').style.visibility = 'hidden';
            $('share').querySelector('h2').textContent = 'Allow this phone?';
            $('share').querySelector('ol').innerHTML =
              '<li>Check that the same code appears on your phone.</li><li>Only if the codes match, press <b>OK</b> on the remote.</li><li>Press <b>Back</b> to cancel. Access lasts up to eight hours.</li>';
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
