#!/bin/sh
# CleanYourTV for LG webOS: uninstaller. Run on the TV as root:  sh /media/developer/cleanyourtv/uninstall.sh
# Restores LG's Home and services, gives the Input key back to LG, removes the apps, the boot scripts and
# /media/developer/cleanyourtv. (The inputhook stays loaded in LG's input process until the next reboot; without
# a bind it does nothing.) Pass --keep-config to keep your settings and usage history: helper/retain.js says what that is. The guest
# Wi-Fi, the calendar's address, paired devices, Live TV sources and VPN servers are never kept.
export PATH=/usr/bin:/usr/sbin:/bin:/sbin:$PATH
D=/media/developer/cleanyourtv
INITD=/var/lib/webosbrew/init.d
[ "$(id -u)" = 0 ] || { echo "run as root"; exit 1; }
# --keep-config with a mistake in it must not become a removal of everything
for a in "$@"; do case "$a" in --keep-config|--no-reboot) ;; *) echo "[cleanyourtv] Nothing was removed: the options are --keep-config and --no-reboot, not $a" >&2; exit 1 ;; esac; done
# Home Chooser and separate packages belong to their installers. Preserve both
# the selection and its target, including Classic, Native, Live TV and Luma.
# When a step fails or its result cannot be told, the rest is not done, the TV does not restart, and the same command goes on.
CHANGED=0
again="sh $D/uninstall.sh${*:+ $*}"
# What is wrong, on the TV too: from the manager nobody sees more. After a colon follows the command, alone on its line to be copied
unfinished() {
  state="NOT FINISHED"; toast="the removal is not finished"
  [ $CHANGED = 1 ] || { state="Nothing was removed"; toast="nothing was removed"; }
  echo "[cleanyourtv] $state: $1" >&2
  case "$1" in *:) echo "$again" >&2 ;; esac
  luna-send -n 1 -w 3000 luna://com.webos.notification/createToast "{\"sourceId\":\"com.webos.app.home\",\"message\":\"CleanYourTV: $toast\"}" </dev/null >/dev/null 2>&1
  exit 1
}
check_home() {
  [ "$(node "$D/home.js" check-removal)" = ready ] || unfinished "the Home is not verified. Choose an installed Home in Home Chooser, then run it again:"
}
# Is a program running? 0: yes, 1: no. Anything else is not an answer
alive() {
  pgrep -f "$1" >/dev/null 2>&1
  case $? in 0) return 0 ;; 1) return 1 ;; *) unfinished "it cannot be told what is running. Restart the TV, then run it again:" ;; esac
}
stop() {
  alive "$1" || return 0
  pkill -f "$1"
  for i in 1 2 3 4 5 6 7 8 9 10; do alive "$1" || return 0; sleep 1; done
  pkill -9 -f "$1"
  for i in 1 2 3 4 5; do alive "$1" || return 0; sleep 1; done
  unfinished "$2 does not stop. Restart the TV, then run it again:"
}
# The debloat waits a minute after the start of the TV. The scripts that change something end by themselves and are not cut off: a table of
# hosts could be left half written
DEBLOAT="[1]5-cleanyourtv-debloat"; SCRIPTS="[d]ebloat-stop.sh|[d]ebloat-undo.sh|cleanyourtv/[v]pn.sh"
settle() {
  i=0
  while alive "$SCRIPTS"; do
    i=$((i + 1))
    [ $i -le 60 ] || unfinished "the debloat or the VPN is still being changed. Restart the TV, then run it again:"
    sleep 1
  done
}
WATCHDOG="[c]leanyourtv/watchdog.sh"; OLD_WATCHDOG="[1]0-cleanyourtv-home"; SERVICE="[c]leanyourtv/helper.js"; SETUP="[b]ootstrap.sh"
# Nothing of ours that writes or starts something may run
quiet() {
  ! alive "$SETUP|$WATCHDOG|$OLD_WATCHDOG|$SERVICE|$DEBLOAT|$SCRIPTS" || unfinished "the service or a setup was started meanwhile. Wait until it is done, then run it again:"
}
there() { [ -e "$1" ] || [ -L "$1" ]; }
# A copy beside $D, checked before anything is removed and made again when the service has stopped
KEEP=0; case " $* " in *" --keep-config "*) KEEP=1 ;; esac
keep_settings() { [ $KEEP = 0 ] || [ "$(node "$D/retain.js")" = kept ]; }
# One removal at a time: a second one would take what the first one runs for a setup, or go on after it. Each makes the next free link in RAM
# with its process in it. Links are never deleted, so no two removals can take the same one, and one whose process has ended, however it
# ended, holds nobody up. With the time the process started, because numbers of processes are used again
LOCK=/tmp/cytv-uninstall
born() { set -- $(cat "/proc/$1/stat" 2>/dev/null); echo "${1:-} ${22:-}"; }
me=$(born $$); n=1
[ "$me" != " " ] || unfinished "/proc cannot be read. Restart the TV, then run it again:"
while :; do
  ln -s "$me" "$LOCK.$n" 2>/dev/null
  holder=$(ls -ld "$LOCK.$n" 2>/dev/null); holder=${holder##* -> }
  [ "$holder" != "$me" ] || break
  [ -n "$holder" ] || unfinished "it cannot be told whether another removal is running. Restart the TV, then run it again:"
  [ "$(born "${holder%% *}")" != "$holder" ] || { echo "[cleanyourtv] A removal is already running. This one did nothing." >&2; exit 1; }
  n=$((n + 1))
done
alive "$SETUP" && unfinished "a setup or an update is running. Wait until it is done, then run it again:"
check_home
keep_settings || unfinished "the settings could not be kept."
CHANGED=1
rm -f $INITD/10-cleanyourtv-home $INITD/15-cleanyourtv-debloat
for f in $INITD/10-cleanyourtv-home $INITD/15-cleanyourtv-debloat; do ! there $f || unfinished "the boot script $f could not be deleted. Restart the TV, then run it again:"; done
# our apps must not be what the TV tries to come back to: close them and point the boot's "last app" at LG's Home
for id in com.cleanyourtv.manager com.cleanyourtv.picker com.cleanyourtv.notify; do
  luna-send -n 1 -w 3000 luna://com.webos.applicationManager/closeByAppId "{\"id\":\"$id\"}" </dev/null >/dev/null 2>&1
done
last_app() {
  case "$(node $D/removal.js last-app)" in changed|other|unreadable|none) ;; *) unfinished "the app the TV opens after a restart could not be set to LG's Home. Restart the TV, then run it again:" ;; esac
}
last_app
# The watchdog first: it would start the service again. The service before what it would set again (VPN, key binds, debloat)
stop "$WATCHDOG" "the watchdog"
stop "$OLD_WATCHDOG" "the watchdog"   # of a version before watchdog.sh
stop "$SERVICE" "the service"
stop "$DEBLOAT" "the debloat"
settle
debloat_off() {
  [ ! -f $D/debloat-undo.sh ] || sh $D/debloat-undo.sh check </dev/null || unfinished "some of LG's services are still blocked. Restart the TV, then run it again:"
}
[ ! -f $D/debloat-undo.sh ] || sh $D/debloat-undo.sh </dev/null
debloat_off
# a UI language the takeover left changed (settingsservice may be slow to answer: tried for up to 20 seconds)
if [ -s $D/locale-ui.restore ]; then
  ui=$(cat $D/locale-ui.restore)
  for i in 1 2 3 4; do
    CYTV_RESCAN_ONCE=1 sh $D/rescan-home.sh restore </dev/null
    [ -s $D/locale-ui.restore ] || break
    sleep 5
  done
  [ -s $D/locale-ui.restore ] && echo "the UI language could not be set back to $ui: choose it again in LG's settings (General > System > Language)"
fi
# the VPN's tunnel, routes and firewall rules
if [ -f $D/vpn.sh ]; then
  sh $D/vpn.sh down </dev/null
  [ "$(sh $D/vpn.sh status </dev/null)" = "process=0 tunnel=0 routes=0 kill=0" ] || unfinished "the VPN is not off. Restart the TV, then run it again:"
fi
# our Input-key bind
node $D/jtool.js rmbind || unfinished "the Input key could not be given back to LG. Repair or delete that file, then run it again:"
home_mounted() { grep -q " /usr/palm/applications/com.webos.app.home " /proc/mounts; case $? in 0) return 0 ;; 1) return 1 ;; *) unfinished "/proc/mounts cannot be read. Restart the TV, then run it again:" ;; esac; }
case " $* " in *" --no-reboot "*) if home_mounted; then
  sh $D/undo-home.sh temp </dev/null
  home_mounted && unfinished "LG's Home is not back. Restart the TV, then run it again:"
fi ;; esac
# The service may have written a last time. Only a copy of that state will do
quiet
keep_settings || unfinished "the service is stopped, the apps and all settings in $D are still there. Make room or restart the TV, then run it again:"
# What counts is what is there after a request, not what the TV answers: it can take longer, or say yes and do nothing. Only the folders
# of an app the TV does not know any more are deleted here.
APPS=/media/developer/apps/usr/palm
app_state() { # installed, files, absent or unknown. The two other apps show how this TV says no and yes (removal.js)
  { luna-send -n 1 -w 10000 -f luna://com.webos.applicationManager/listApps '{}'
    for app in "$1" com.cleanyourtv.none com.webos.app.home; do
      echo; echo =====
      luna-send -n 1 -w 5000 -f luna://com.webos.applicationManager/getAppInfo "{\"id\":\"$app\"}"
    done; } </dev/null 2>/dev/null | node $D/removal.js app "$1"
}
ask_remove() { luna-send -n 1 -w 20000 -f luna://com.webos.appInstallService/dev/remove "{\"id\":\"$1\",\"subscribe\":false}" </dev/null 2>/dev/null; }
delete() { for f in "$@"; do rm -rf "$f"; ! there "$f" || unfinished "$f could not be deleted. Restart the TV, then run it again:"; done; }
BY_HAND="Nothing of it was deleted. Restart the TV, then run it again. If it says the same then, remove that app in LG's Home first:"
remove_package() {
  check_home; quiet
  for i in 1 2 3; do state=$(app_state $1); [ "$state" = unknown ] || break; sleep 2; done
  reply=none
  case $state in installed|files)
    reply=$(ask_remove $1 | node $D/removal.js reply)
    for i in 1 2 3 4 5 6 7 8 9 10; do state=$(app_state $1); [ "$state" != absent ] || break; sleep 2; done ;;
  esac
  case $state in
    # the app first: with its folder but no package the TV would list it again after a restart and refuse to remove it
    absent|files) delete $APPS/applications/$1 $APPS/packages/$1 ;;
    installed) unfinished "$1 is still installed (answer of the TV: $reply). $BY_HAND" ;;
    *) unfinished "it cannot be told whether $1 is installed. $BY_HAND" ;;
  esac
}
# Picker and Notify came with the manager's package and go with it, so an answer about one of them alone says nothing. The TV's list can
# show them until it starts again
for id in com.cleanyourtv.picker com.cleanyourtv.notify; do
  if there $APPS/packages/$id; then remove_package $id; else check_home; quiet; ask_remove $id >/dev/null; fi
done
remove_package com.cleanyourtv.manager
delete $APPS/applications/com.cleanyourtv.picker $APPS/applications/com.cleanyourtv.notify $APPS/services/com.cleanyourtv.manager.service
check_home; quiet; debloat_off
last_app # closing the manager can have been written down only after the first time
# At every moment the settings are in $D, $D.keep or $D.removed (helper/retain.js). bootstrap.sh finds them there after a power cut.
if [ $KEEP = 1 ]; then
  [ "$(node "$D/retain.js" finish)" = finished ] || { [ ! -f "$D/uninstall.sh" ] || unfinished "the apps are removed, the settings are not in their place yet. Restart the TV, then run it again:"
      unfinished "the apps are removed. See above for the folder that is left"; }
else
  # what an interrupted removal left goes too. The programs for another try go last, when nothing private is there any more
  [ "$(node "$D/removal.js" clean)" = clean ] || unfinished "the apps are removed, what is named above is not. Restart the TV, then run it again:"
  rm -rf $D
  ! there $D || { there $D/uninstall.sh || unfinished "the apps and all settings are removed, only programs are left in $D. Restart the TV, then delete that folder"
    unfinished "the apps and all settings are removed, only programs are left in $D. Restart the TV, then run it again:"; }
fi
echo "[cleanyourtv] removed. Home Chooser and standalone apps left in place."
case " $* " in *" --no-reboot "*) ;; *) sleep 2; reboot ;; esac
