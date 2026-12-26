#!/bin/sh
# Run by the inputhook when the Guide button is pressed (and Live TV is on): open the Live TV channel guide over whatever is running.
CALM_HOME=com.webos.app.home
if [ -e /media/developer/cleanyourtv/DISABLE ] && [ -f /media/developer/apps/usr/palm/applications/com.cleanyourtv.calm/appinfo.json ]; then
  CALM_HOME=com.cleanyourtv.calm
fi
export PATH=/usr/bin:/usr/sbin:/bin:/sbin:$PATH
luna-send -n 1 -w 3000 luna://com.webos.applicationManager/launch '{"id":"'"$CALM_HOME"'","params":{"live":true,"guide":true}}' </dev/null >/dev/null 2>&1
