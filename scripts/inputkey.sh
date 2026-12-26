#!/bin/sh
# Run by the inputhook when the remote's Input button is pressed: show the Inputs picker over the current app.
# The service writes how in picker-mode: overlay = the picker app that was started hidden at boot (instant), ondemand = start the picker app
# now and let it close itself after use (older webOS, where a hidden overlay kept the remote), launcher = the launcher's own Inputs list.
# If the picker app is missing, open the launcher's Inputs list instead.
CALM_HOME=com.webos.app.home
if [ -e /media/developer/cleanyourtv/DISABLE ] && [ -f /media/developer/apps/usr/palm/applications/com.cleanyourtv.calm/appinfo.json ]; then
  CALM_HOME=com.cleanyourtv.calm
fi
export PATH=${CYTV_BIN:+$CYTV_BIN:}/usr/bin:/usr/sbin:/bin:/sbin:$PATH
# The native Home cannot read what it is started with: the service hands the request over (helper/native.js). It has the same rule for
# which Home is meant (helper/home.js). When the service does not answer, Home itself is opened.
NATIVE=${CYTV_NATIVE:-/media/developer/apps/usr/palm/applications/com.cleanyourtv.calm.native/appinfo.json}
CHOICE=${CYTV_CHOICE:-/var/lib/webosbrew/homechooser/home}
native=""
if [ -f "$NATIVE" ]; then
  if [ "$(cat "$CHOICE" 2>/dev/null)" = com.cleanyourtv.calm.native ]; then native=1
  elif [ "$CALM_HOME" = com.webos.app.home ] && [ -e "${CYTV_DIR:-/media/developer/cleanyourtv}/DISABLE" ]; then native=1; fi
fi
ask_native() {
  curl -s -m 4 -X POST -H 'content-type: application/json' -d "{\"id\":\"com.webos.app.home\",\"params\":$1}" http://127.0.0.1:8765/api/launch </dev/null 2>/dev/null | grep -q '"returnValue": *true'
}
[ -n "$native" ] && CALM_HOME=com.cleanyourtv.calm.native
read UP _ < /proc/uptime   # when the key was pressed, for tools/perf-tv.sh (logged after the work is done)
mark() { (curl -s -m 2 "http://127.0.0.1:8765/api/log?m=perf%20key%20$1%20$UP" </dev/null >/dev/null 2>&1 &); }
M=$(cat /media/developer/cleanyourtv/picker-mode 2>/dev/null)
HOME_INPUTS='{"id":"'"$CALM_HOME"'","params":{"inputs":true}}'
home_inputs() {
  if [ -n "$native" ] && ask_native '{"inputs":true}'; then return; fi
  luna-send -n 1 -w 3000 luna://com.webos.applicationManager/launch "$HOME_INPUTS" </dev/null >/dev/null 2>&1
}
if [ "$M" = launcher ]; then
  home_inputs
  mark launcher
  exit 0
fi
# the panel is named every time: the same app also shows Quick settings (helper/quick.js)
if [ "$M" = ondemand ]; then P='{"id":"com.cleanyourtv.picker","params":{"panel":"inputs","ondemand":true}}'; else P='{"id":"com.cleanyourtv.picker","params":{"panel":"inputs"}}'; fi
r=$(luna-send -n 1 -w 3000 luna://com.webos.applicationManager/launch "$P" </dev/null 2>/dev/null)
case "$r" in *'"returnValue":true'*) mark "$M"; exit 0 ;; esac
home_inputs
