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
umask 077
T=${CYTV_TMP:-/tmp}/cleanyourtv-locale.$$.json
PLAN=$L/home-locale.plan
trap 'rm -f "$T" "$PLAN.new.$$"' EXIT
up() { cut -d' ' -f1 /proc/uptime 2>/dev/null; }
readlocale() { luna-send -n 1 -w 5000 -f luna://com.webos.settingsservice/getSystemSettings '{"keys":["localeInfo"]}' </dev/null > $T 2>/dev/null; }
sendui() {
  luna-send -n 1 -w 5000 luna://com.webos.settingsservice/setSystemSettings "$1" </dev/null 2>/dev/null | grep -q '"returnValue": *true'
}
digest256() {
  if command -v sha256sum >/dev/null; then sha256sum; else shasum -a 256; fi | cut -d' ' -f1
}
makeplan() {
  node "$L/jtool.js" localeplan "$T" "$PLAN.new.$$" 2>/dev/null && mv "$PLAN.new.$$" "$PLAN"
}
loadplan() {
  [ -s "$PLAN" ] || return 1
  {
    IFS= read -r checksum && IFS= read -r from && IFS= read -r back &&
    IFS= read -r ui && IFS= read -r tmp && IFS= read -r original && IFS= read -r changed
  } < "$PLAN" || return 1
  [ -n "$from" ] && [ "$from" = "$live" ] && [ -n "$checksum" ] &&
    [ "$checksum" = "$(printf '%s\n' "$from" "$back" "$ui" "$tmp" "$original" "$changed" | digest256)" ]
}
setui() {
  readlocale || return 1
  if [ -n "$saved" ] && [ "$saved" = "$1" ] && [ -n "$back" ] && [ "$back" = "$(digest256 < "$T")" ]; then
    sendui "$original"
  else
    # If settings changed or this is crash recovery, merge the UI tag into the latest live values.
    req=$(node $L/jtool.js localeset "$T" "$1" 2>/dev/null) || return 1
    sendui "$req"
  fi
}
saved=""
# Warm the cache during installation. This mode never changes a setting or touches crash recovery.
if [ "$1" = prepare ]; then
  [ ! -s "$R" ] && readlocale && makeplan
  exit $?
fi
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

if [ "$1" = flutter ] && grep -q '^ "type": "web",\{0,1\}$' "$H/appinfo.json"; then
  want=web
else
  want=$(node $L/jtool.js kind $H/appinfo.json 2>/dev/null | cut -d' ' -f2)
fi
[ -n "$want" ] || { echo "$(up) rescan-home: no appinfo.json in $H" >> $LOG; exit 1; }
before=$(hometype)
if [ "$before" = "$want" ]; then
  # Only a change of kind proves SAM read our overlay. Old LG web Homes still require the restart.
  if [ "$1" = flutter ] && [ "$want" = web ]; then
    echo "$(up) rescan-home: web Home already registered; no language change" >> $LOG
    exit 0
  fi
  echo "$(up) rescan-home: Home is $want already before the rescan, which proves nothing; no rescan" >> $LOG
  exit 1
fi
readlocale || exit 1
live=$(digest256 < "$T")
if loadplan; then
  echo "$(up) rescan-home: prepared locale matches" >> $LOG
elif ! makeplan || ! loadplan; then
  echo "$(up) rescan-home: the UI language could not be read" >> $LOG
  exit 1
fi
saved=$ui
echo "$ui" > "$R.new" && mv "$R.new" "$R" || exit 1
: > "${CYTV_STAMP:-/tmp/cleanyourtv-rescan.stamp}"
if ! sendui "$changed"; then
  # A timeout can also mean the request was applied but the acknowledgement was lost.
  restore || restore_later
  echo "$(up) rescan-home: the UI language could not be changed" >> $LOG
  exit 1
fi
echo "$(up) rescan-home: UI language $tmp for a moment; waiting for the app manager (Home was ${before:-unknown})" >> $LOG
got=""
# Keep checking through the first two seconds rather than falling into one-second sleeps after 400 ms.
for i in now fast fast fast fast soon soon soon soon soon soon soon soon 1 2 3 4 5 6 7 8 9 10; do
  case "$i" in
    now) ;;
    fast) usleep 100000 2>/dev/null || continue ;;
    soon) usleep 200000 2>/dev/null || continue ;;
    *) sleep 1 ;;
  esac
  got=$(hometype)
  if [ "$got" = "$want" ]; then
    echo "$(up) rescan-home: registered $got Home" >> "$LOG"
    break
  fi
done
restore || { sleep 2; restore; } || restore_later
if [ "$got" = "$want" ]; then
  echo "$(up) rescan-home: the app manager read the folders again (UI language $tmp for a moment); Home is $got" >> $LOG
  exit 0
fi
echo "$(up) rescan-home: Home is still ${got:-unknown} after the rescan, not $want" >> $LOG
exit 1
