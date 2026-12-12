#!/bin/sh
# Have LG's app manager (sam) read the folder mounted over LG's Home again, without restarting it. A restart blanks the screen for several
# seconds (and an HDMI input for about 10); this does not. sam scans every app folder again when the UI language changes, so the
# language is set to a nearby one (de-AT -> de, jtool.js localetemp) for a moment and back. The way was found by cleanyourtv-WebOS
# (pull request 274, MIT); this is our own copy of it.
# Exit 0 when sam then reports Home with the type of the folder mounted over it, 1 otherwise: the caller restarts sam then.
# The language is written to locale-ui.restore before the change; "rescan-home.sh restore" (each boot) puts it back if the TV lost power
# in between. Each step is written to /tmp/cleanyourtv-boot.log. The CYTV_ variables are for the tests; on the TV none is set.
export PATH=${CYTV_BIN:+$CYTV_BIN:}/usr/bin:/usr/sbin:/bin:/sbin:$PATH
L=${CYTV_DIR:-/media/developer/cleanyourtv}
H=${CYTV_HOME:-/usr/palm/applications/com.webos.app.home}
LOG=${CYTV_BOOT_LOG:-/tmp/cleanyourtv-boot.log}
R=$L/locale-ui.restore
T=${CYTV_TMP:-/tmp}/cleanyourtv-locale.json
up() { cut -d' ' -f1 /proc/uptime 2>/dev/null; }
readlocale() { luna-send -n 1 -w 5000 -f luna://com.webos.settingsservice/getSystemSettings '{"keys":["localeInfo"]}' </dev/null > $T 2>/dev/null; }
setui() {
  readlocale || return 1
  req=$(node $L/jtool.js localeset $T "$1" 2>/dev/null) || return 1
  luna-send -n 1 -w 5000 luna://com.webos.settingsservice/setSystemSettings "$req" </dev/null 2>/dev/null | grep -q '"returnValue": *true'
}
hometype() {
  luna-send -n 1 -w 5000 -f luna://com.webos.applicationManager/getAppInfo '{"id":"com.webos.app.home"}' </dev/null 2>/dev/null |
    sed -n 's/.*"type": *"\([^"]*\)".*/\1/p' | head -n 1
}

# put back the language saved in locale-ui.restore; 0 when it is back (or there was nothing to put back)
restore() {
  [ -s $R ] || return 0
  ui=$(cat $R)
  if setui "$ui"; then
    rm -f $R
    echo "$(up) rescan-home: the UI language is $ui again" >> $LOG
    return 0
  fi
  return 1
}
# settingsservice not ready (early in a boot): try again in the background every 5 seconds for two minutes, so the language does not stay
# changed for the whole session (and the next boot tries again)
restore_later() {
  [ -n "$CYTV_RESCAN_ONCE" ] && return 0   # uninstall.sh: it tries itself, then removes this folder
  echo "$(up) rescan-home: could not put the UI language back to $(cat $R) yet; trying again for two minutes" >> $LOG
  (
    for i in $(seq 1 24); do
      sleep 5
      restore && exit 0
    done
    echo "$(up) rescan-home: the UI language is still not back; the next start tries again" >> $LOG
  ) </dev/null >/dev/null 2>&1 &
}

# a language change that did not finish (the TV lost power in between)
restore || restore_later
[ "$1" = restore ] && exit 0
# the changed language is still set: a rescan now would take the changed one for the user's own and keep it. Leave both alone; the caller
# restarts sam.
if [ -s $R ]; then
  echo "$(up) rescan-home: the UI language of an earlier run is not back yet, no rescan this time" >> $LOG
  exit 1
fi

want=$(node $L/jtool.js kind $H/appinfo.json 2>/dev/null | cut -d' ' -f2)
[ -n "$want" ] || { echo "$(up) rescan-home: no appinfo.json in $H" >> $LOG; exit 1; }
# the app manager already calls Home what the launcher is: the rescan could not show that it read the folder (LG's Home of the same kind)
before=$(hometype)
if [ "$before" = "$want" ]; then
  echo "$(up) rescan-home: Home is $want already before the rescan, which proves nothing; no rescan" >> $LOG
  exit 1
fi
readlocale
ui=$(node $L/jtool.js localeui $T 2>/dev/null)
tmp=$(node $L/jtool.js localetemp "$ui" 2>/dev/null)
[ -n "$ui" ] && [ -n "$tmp" ] || { echo "$(up) rescan-home: the UI language could not be read" >> $LOG; exit 1; }
echo "$ui" > $R
if ! setui "$tmp"; then
  rm -f $R
  echo "$(up) rescan-home: the UI language could not be changed" >> $LOG
  exit 1
fi
echo "$(up) rescan-home: UI language $tmp for a moment; waiting for the app manager (Home was ${before:-unknown})" >> $LOG
got=""
for i in 1 2 3 4 5 6 7 8 9 10; do
  sleep 1
  got=$(hometype)
  [ "$got" = "$want" ] && break
done
restore || { sleep 2; restore; } || restore_later
if [ "$got" = "$want" ]; then
  echo "$(up) rescan-home: the app manager read the folders again (UI language $tmp for a moment); Home is $got" >> $LOG
  exit 0
fi
echo "$(up) rescan-home: Home is still ${got:-unknown} after the rescan, not $want" >> $LOG
exit 1
