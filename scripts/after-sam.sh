#!/bin/sh
# Run after the app manager (sam) was restarted to take over Home (only when rescan-home.sh did not work). Some services keep talking to
# the old sam: on webOS 25 video apps could play with a black picture until videooutputd and umediaserver were restarted, on webOS 26
# HDMI ARC to a soundbar stayed silent until arccontroller was restarted (found by cleanyourtv-WebOS, issues 21 and 122). Which ones is
# decided by helper/tvprofile.js (afterSam), or by the file after-sam-services in the service folder (an empty file: none). Only services
# that exist and run are restarted. Each step is written to /tmp/cleanyourtv-boot.log.
export PATH=${CYTV_BIN:+$CYTV_BIN:}/usr/bin:/usr/sbin:/bin:/sbin:$PATH
L=${CYTV_DIR:-/media/developer/cleanyourtv}
LOG=${CYTV_BOOT_LOG:-/tmp/cleanyourtv-boot.log}
up() { cut -d' ' -f1 /proc/uptime 2>/dev/null; }
sdk=$(luna-send -n 1 -w 5000 -f luna://com.webos.service.tv.systemproperty/getSystemInfo '{"keys":["sdkVersion"]}' </dev/null 2>/dev/null | sed -n 's/.*"sdkVersion": *"\([^"]*\)".*/\1/p')
# LG's Home as it came with the TV (the setup's backup), not our launcher that is mounted over it now
home=$(node $L/jtool.js kind $L/backup/home-appinfo.orig.json 2>/dev/null)
list=$(node $L/tvprofile.js get afterSam --sdk "$sdk" --home "$home" 2>/dev/null)
note=""
if [ -f "$L/after-sam-services" ]; then list=$(tr -c 'a-zA-Z0-9@._-' ' ' < "$L/after-sam-services" 2>/dev/null); note=" (from after-sam-services)"; fi
echo "$(up) after-sam: webOS SDK ${sdk:-unknown}, Home '${home:-unknown}', services: ${list:-none}$note" >> $LOG
for s in $list; do
  systemctl cat "$s.service" >/dev/null 2>&1 || { echo "$(up) after-sam: $s not on this TV" >> $LOG; continue; }
  systemctl is-active "$s" >/dev/null 2>&1 || { echo "$(up) after-sam: $s not running, left alone" >> $LOG; continue; }
  systemctl restart "$s" >/dev/null 2>&1
  echo "$(up) after-sam: restarted $s ($(systemctl is-active "$s" 2>/dev/null))" >> $LOG
done
exit 0
