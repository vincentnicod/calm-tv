/* Uninstall: what stays and what goes, compared before anything is asked for. The service says it (helper/removal.js, preview); looking changes
   nothing. Without an answer nothing is claimed, and only the removal of everything is offered, as it always was.
   shown: the answer that is being confirmed. Yes counts only while the last answer is the same, and the service compares it once more.
   sent: '', 'asking' while the request is on its way, 'started' */
var removal = { seen: null, asked: false, keep: false, round: 0, shown: null, sent: '', timer: 0 };
var REMOVAL_KINDS = {
  settings: 'your settings',
  voiceKeys: 'voice keys',
  usage: 'usage history',
  native: 'the native Home\u2019s settings',
  actions: 'your actions',
  pictures: 'your pictures',
  devices: 'paired devices',
  guest: 'guest Wi-Fi',
  calendar: 'calendar address',
  fetched: 'dashboard data',
  notifyToken: 'notification token',
  live: 'Live TV sources',
  vpn: 'VPN servers',
  voice: 'the speech recogniser',
};
var REMOVAL_HOMES = {
  lg: 'LG\u2019s Home',
  classic: 'Classic',
  native: 'the native Home',
  live: 'Live TV',
  luma: 'Luma',
  chooser: 'Home Chooser',
  other: 'the Home you chose',
};
function removalView() {
  return view === 'removal' || view === 'confirm-uninstall';
}
function removalLoad(quiet) {
  var round = ++removal.round,
    done = function (r) {
      if (round !== removal.round) return;
      var s = r && r.kinds ? r : null;
      removal.asked = false;
      if (s || !removal.sent) removal.seen = s; /* a removal stops the service: what was seen stays on the screen */
      if (!removalView()) return;
      if (removal.sent === 'started' && s && !s.running) {
        removal.sent = '';
        banner('The removal stopped. The reason is in /media/developer/cytv-setup.log.', 'err');
        if (view === 'confirm-uninstall') removalBack();
      }
      /* the service can come back, or stop, while nobody touches the remote */
      if (!s || removal.sent)
        removal.timer = setTimeout(function () {
          if (removalView()) removalLoad(true);
        }, 5000);
      if (view === 'confirm-uninstall' && !removal.sent && JSON.stringify(s) !== JSON.stringify(removal.shown)) {
        banner(s ? 'What is there has changed. Look again.' : 'The service did not answer', 'err');
        removalBack();
      }
      build();
      draw();
    };
  clearTimeout(removal.timer);
  if (!quiet) {
    removal.seen = null;
    removal.asked = true;
    if (removalView()) {
      build();
      draw();
    }
  }
  api('/api/manager/removal', null, 10000).then(done, function () {
    done(null);
  });
}
function openRemoval() {
  if (removal.sent === 'started') removal.sent = '';
  removalLoad();
  push('removal');
}
/* from the question to the comparison, on its first row */
function removalBack() {
  pop();
  idx = 0;
}
function removalStart() {
  if (removal.sent) return;
  removal.sent = 'asking';
  removal.round++; /* an answer that is still on its way is of before this */
  clearTimeout(removal.timer);
  build();
  draw();
  banner('Checking the selected Home\u2026', 'work');
  var failed = function (why) {
    removal.sent = '';
    banner(why, 'err');
    if (view === 'confirm-uninstall') removalBack();
    if (!removalView()) return;
    removalLoad();
  };
  /* Keeping has a request of its own: a service from before it knows none of that name and starts nothing */
  api(removal.keep ? '/api/manager/uninstall-keep' : '/api/manager/uninstall', removal.shown ? { seen: removal.shown.id } : {}).then(
    function (r) {
      if (!r || r.returnValue !== true)
        return failed(
          removal.keep && r && r.error === 'unknown action'
            ? 'This service cannot keep the settings. Nothing was removed.'
            : (r && r.error) || 'The service did not answer'
        );
      removal.sent = 'started';
      banner('Removal requested. The TV will restart when removal finishes.', 'work');
      if (removalView()) removalLoad(true);
    },
    function () {
      failed('The service did not answer');
    }
  );
}
/* the names of what is there, or could be */
function removalNames(stays) {
  return removal.seen.kinds
    .filter(function (k) {
      return k.there !== false && (stays === undefined || k.stays === stays);
    })
    .map(function (k) {
      return REMOVAL_KINDS[k.id] || 'more';
    });
}
function removalHas(id) {
  return removal.seen.kinds.some(function (k) {
    return k.id === id && k.there !== false;
  });
}
function removalText(keep) {
  var s = removal.seen;
  if (!s)
    return removal.asked
      ? 'Looking at what is there\u2026'
      : 'The service did not say what is there.' + (keep ? '' : ' This removes all settings, keys and paired devices.');
  if (s.issue) return s.issue;
  if (keep && s.keepIssue) return s.keepIssue + '\n\nNothing has changed.';
  var stay = keep ? removalNames(true) : [],
    go = removalNames(keep ? false : undefined);
  if (keep && !stay.length) return 'There are no settings to keep.';
  var unsure = s.kinds.some(function (k) {
    return k.there === null;
  })
    ? ' Not all of it could be checked.'
    : '';
  if (!keep) return 'Goes: ' + (go.join(', ') || 'no settings are there') + '.\n\nNone of it can be brought back.' + unsure;
  return (
    'Stays: ' +
    stay.join(', ') +
    '.\n\n' +
    (go.length ? 'Goes: ' + go.join(', ') + '.\n\n' : '') +
    'A new setup finds what stays.' +
    (removalHas('devices') ? ' Devices have to be paired again.' : '') +
    (removalHas('voiceKeys') ? ' Voice keys stay on this TV: remove everything before you give it away.' : '') +
    '\n\nA copy is made first. If there is no room for it, your settings and the apps stay.' +
    unsure
  );
}
function removalAbout() {
  var s = removal.seen,
    d = 'Nothing is removed yet. Either way the service, this app, the Inputs list and picture notifications go, and the TV restarts.';
  if (!s) return d + '\n\n' + removalText(true);
  if (s.apps.length)
    d +=
      '\n\nThese apps stay, without what the service does for them: ' +
      s.apps
        .map(function (a) {
          return REMOVAL_HOMES[a];
        })
        .join(', ') +
      '.';
  return (
    d +
    '\n\n' +
    (s.issue || (s.home === 'unknown' ? 'Which Home opens afterwards cannot be told.' : 'Home afterwards: ' + REMOVAL_HOMES[s.home] + '.'))
  );
}
/* the rows of the comparison and of the question; true when this is the view */
function removalRows() {
  if (!removalView()) return false;
  var s = removal.seen,
    wait = removal.asked || removal.sent,
    canKeep = s && !s.issue && !s.keepIssue && removalNames(true).length;
  if (view === 'confirm-uninstall') {
    rows.push({ label: removal.sent ? 'Back' : 'Cancel', fn: pop });
    rows.push({
      label: removal.keep ? 'Yes, remove it and keep my settings' : 'Yes, remove CleanYourTV',
      sub: removal.sent ? 'requested' : wait ? 'looking again\u2026' : removal.keep ? 'the TV restarts' : 'settings too, the TV restarts',
      dim: !!wait,
      info: { t: removal.keep ? 'Keep my settings' : 'Remove everything', d: removalText(removal.keep) },
      fn: wait ? null : removalStart,
    });
    return true;
  }
  rows.push({ label: 'Back', info: { t: 'What happens', d: removalAbout() }, fn: pop });
  rows.push({ sep: true });
  [true, false].forEach(function (keep) {
    var can = !wait && (keep ? canKeep : !(s && s.issue));
    rows.push({
      label: keep ? 'Keep my settings' : 'Remove everything',
      sub: can
        ? keep
          ? 'for a new setup'
          : 'settings too'
        : wait
          ? '\u2026'
          : !s
            ? 'cannot be told'
            : s.issue || s.keepIssue
              ? 'not possible now'
              : 'nothing to keep',
      dim: !can,
      info: { t: keep ? 'Keep my settings' : 'Remove everything', d: removalText(keep) },
      fn: can
        ? function () {
            removal.keep = keep;
            removal.shown = s;
            banner('');
            push('confirm-uninstall');
          }
        : null,
    });
  });
  return true;
}
/* back from Home Chooser: another Home can be chosen now */
document.addEventListener('visibilitychange', function () {
  if (!document.hidden && removalView() && removal.sent !== 'asking') removalLoad(!!removal.sent);
});
