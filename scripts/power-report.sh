#!/bin/sh
# Read-only, for Share log (helper/sharelog.js) and tools/diagnose.sh: how the TV was switched on, its power state, what tvpowerd logged about power-offs, the
# crash reports LG keeps for the next power-off (a fault there makes the TV restart instead of switching off), and the timing of the last
# start from LG's boot log: when LG's Home, then ours, came to the front. A remote power-on with Quick Start+ off is a cold boot.
export PATH=${CALMTV_BIN:+$CALMTV_BIN:}/usr/bin:/usr/sbin:/bin:/sbin:$PATH
BOOTD=${CALMTV_BOOTD_LOG:-/var/log/bootd.log}
val() { sed -n "s/.*\"$1\": *\"\([^\"]*\)\".*/\1/p" | head -n 1; }
echo "power-on reason: $(luna-send -n 1 -w 3000 -f luna://com.webos.service.tvpower/power/getPowerOnReason '{}' </dev/null 2>/dev/null | val reason)"
echo "power state: $(luna-send -n 1 -w 3000 -f luna://com.webos.service.tvpower/power/getPowerState '{}' </dev/null 2>/dev/null | val state)"
echo "Quick Start+: $(luna-send -n 1 -w 3000 -f luna://com.webos.settingsservice/getSystemSettings '{"category":"option","keys":["quickStartMode"]}' </dev/null 2>/dev/null | val quickStartMode)"
echo "uptime: $(cut -d' ' -f1 /proc/uptime 2>/dev/null) s"
grep -h tvpowerd /var/log/messages 2>/dev/null | grep -E 'NL_POWER_STATE|PowerOffReason|rebootByFault' | tail -n 6
echo "crash reports kept for the next power-off: $(ls /tmp/var/log/reports/librdx 2>/dev/null | wc -l | tr -d " ")"
echo "the last start (seconds since power-on):"
grep -E '^PERFORMANCE|is foreground$|foreground is empty' "$BOOTD" 2>/dev/null |
  sed -n 's/^[A-Z]*( *\([0-9]*\)\.\([0-9]\)[0-9]*) : [A-Za-z]*) /\1.\2 /p' |
  awk '$1 + 0 < 120' | head -n 30
exit 0
