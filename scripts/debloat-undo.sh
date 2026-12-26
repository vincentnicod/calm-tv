#!/bin/sh
# Undo debloat-stop.sh: restart the systemd daemons, remove the stubs and the hosts lines (dynamic services start on demand again).
# "check" changes nothing: exit code 0 when no stub and no line of ours is left, 1 when there is one or it cannot be read (uninstall.sh).
export PATH=/usr/bin:/usr/sbin:/bin:/sbin:$PATH
if [ "$1" = check ]; then
  awk '$2 ~ /\/usr\/sbin\/(acr2|admanager|sportsalarm|adoverlay-service)$/ { left = 1 } END { exit (left || !NR) }' /proc/mounts || exit 1
  grep -q "# cleanyourtv-debloat" /etc/hosts
  [ $? = 1 ]; exit
fi
for b in acr2 admanager sportsalarm adoverlay-service; do   # admanager: a stub from an earlier version
  for m in $(awk -v b="/usr/sbin/$b" 'substr($2,length($2)-length(b)+1)==b {print $2}' /proc/mounts | sort -r); do umount $m 2>/dev/null; done
done
for s in remotelogger service-logger contentminer nudge; do systemctl start $s.service; done
# the copy in RAM that debloat-stop.sh mounts where /etc/hosts is read-only, but only while it is what /etc/hosts shows: a table mounted
# over it later (lifesgoodwithoutspying's, the Homebrew Channel's update block) is not ours to unmount. Otherwise the marked lines in /etc/hosts
if [ -e /tmp/cleanyourtv-hosts.mounted ] && [ /etc/hosts -ef /tmp/cleanyourtv-hosts ]; then umount /etc/hosts 2>/dev/null && rm -f /tmp/cleanyourtv-hosts /tmp/cleanyourtv-hosts.mounted; fi
if grep -q "# cleanyourtv-debloat" /etc/hosts; then
  # empty means that another run is writing it right now, or that there is nothing but our lines. It is never left empty
  grep -v "# cleanyourtv-debloat" /etc/hosts > /tmp/hosts.new.$$ || { sleep 1; grep -v "# cleanyourtv-debloat" /etc/hosts > /tmp/hosts.new.$$; }
  [ -s /tmp/hosts.new.$$ ] || echo "127.0.0.1 localhost" > /tmp/hosts.new.$$
  [ -s /tmp/hosts.new.$$ ] && cat /tmp/hosts.new.$$ > /etc/hosts
  rm -f /tmp/hosts.new.$$
fi
