#!/bin/sh
# Run by the inputhook when the Guide button is pressed (and Live TV is on): open the Live TV channel guide over whatever is running.
CALM_HOME=com.webos.app.home
if [ -e /media/developer/cleanyourtv/DISABLE ] && [ -f /media/developer/apps/usr/palm/applications/com.cleanyourtv.calm/appinfo.json ]; then
  CALM_HOME=com.cleanyourtv.calm
fi
export PATH=${CYTV_BIN:+$CYTV_BIN:}/usr/bin:/usr/sbin:/bin:/sbin:$PATH
# The native Home cannot read what it is started with: the service hands the request over (helper/native.js). It has the same rule for
# which Home is meant (helper/home.js). When the service does not answer, Live TV is opened directly.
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
if [ -n "$native" ]; then
  ask_native '{"live":true,"guide":true}' ||
    luna-send -n 1 -w 3000 luna://com.webos.applicationManager/launch '{"id":"com.cleanyourtv.live","params":{"live":true,"guide":true}}' </dev/null >/dev/null 2>&1
  exit 0
fi
luna-send -n 1 -w 3000 luna://com.webos.applicationManager/launch '{"id":"'"$CALM_HOME"'","params":{"live":true,"guide":true}}' </dev/null >/dev/null 2>&1
