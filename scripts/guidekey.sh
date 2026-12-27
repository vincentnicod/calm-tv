#!/bin/sh
# Run by the inputhook when the Guide button is pressed (and Live TV is on): open the Live TV channel guide over whatever is running.
CALM_HOME=com.webos.app.home
if [ -e /media/developer/calmtv/DISABLE ] && [ -f /media/developer/apps/usr/palm/applications/com.calmtv.calm/appinfo.json ]; then
  CALM_HOME=com.calmtv.calm
fi
export PATH=${CALMTV_BIN:+$CALMTV_BIN:}/usr/bin:/usr/sbin:/bin:/sbin:$PATH
# The native Home cannot read what it is started with: the service hands the request over (helper/native.js). It has the same rule for
# which Home is meant (helper/home.js). When the service does not answer, Live TV is opened directly.
NATIVE=${CALMTV_NATIVE:-/media/developer/apps/usr/palm/applications/com.calmtv.calm.native/appinfo.json}
CHOICE=${CALMTV_CHOICE:-/var/lib/webosbrew/homechooser/home}
native=""
if [ -f "$NATIVE" ]; then
  if [ "$(cat "$CHOICE" 2>/dev/null)" = com.calmtv.calm.native ]; then native=1
  elif [ "$CALM_HOME" = com.webos.app.home ] && [ -e "${CALMTV_DIR:-/media/developer/calmtv}/DISABLE" ]; then native=1; fi
fi
ask_native() {
  curl -s -m 4 -X POST -H 'content-type: application/json' -d "{\"id\":\"com.webos.app.home\",\"params\":$1}" http://127.0.0.1:8765/api/launch </dev/null 2>/dev/null | grep -q '"returnValue": *true'
}
if [ -n "$native" ]; then
  ask_native '{"live":true,"guide":true}' ||
    luna-send -n 1 -w 3000 luna://com.webos.applicationManager/launch '{"id":"com.calmtv.live","params":{"live":true,"guide":true}}' </dev/null >/dev/null 2>&1
  exit 0
fi
luna-send -n 1 -w 3000 luna://com.webos.applicationManager/launch '{"id":"'"$CALM_HOME"'","params":{"live":true,"guide":true}}' </dev/null >/dev/null 2>&1
