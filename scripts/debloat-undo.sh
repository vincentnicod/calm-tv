#!/bin/sh
# Undo debloat-stop.sh: restart the systemd daemons, remove the stubs and the hosts lines (dynamic services start on demand again).
export PATH=/usr/bin:/usr/sbin:/bin:/sbin:$PATH
for b in acr2 admanager sportsalarm adoverlay-service; do   # admanager: a stub from an earlier version
  for m in $(awk -v b="/usr/sbin/$b" 'substr($2,length($2)-length(b)+1)==b {print $2}' /proc/mounts | sort -r); do umount $m 2>/dev/null; done
done
for s in remotelogger service-logger contentminer nudge; do systemctl start $s.service; done
# the copy in RAM that debloat-stop.sh mounts where /etc/hosts is read-only, but only while it is what /etc/hosts shows: a table mounted
# over it later (lifesgoodwithoutspying's, the Homebrew Channel's update block) is not ours to unmount. Otherwise the marked lines in /etc/hosts
if [ -e /tmp/calmtv-hosts.mounted ] && [ /etc/hosts -ef /tmp/calmtv-hosts ]; then umount /etc/hosts 2>/dev/null && rm -f /tmp/calmtv-hosts /tmp/calmtv-hosts.mounted; fi
if grep -q "# calmtv-debloat" /etc/hosts; then
  grep -v "# calmtv-debloat" /etc/hosts > /tmp/hosts.new && cat /tmp/hosts.new > /etc/hosts; rm -f /tmp/hosts.new
fi
