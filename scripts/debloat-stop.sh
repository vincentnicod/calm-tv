#!/bin/sh
# Stop LG telemetry/ad daemons and keep the on-demand ones from starting (RAM-only; a reboot restores them unless run from init.d).
export PATH=/usr/bin:/usr/sbin:/bin:/sbin:$PATH
L=/media/developer/cleanyourtv
for s in remotelogger service-logger contentminer nudge; do systemctl stop $s.service 2>&1 | sed "s/^/$s: /"; done
# luna dynamic services: bind a do-nothing stub over the binary so ls-hubd cannot start them
printf '#!/bin/sh\nexit 0\n' > $L/stub-noop; chmod +x $L/stub-noop
# not admanager: Disney+ and HBO Max wait for it at start. A stub left by an earlier version is lifted here
for m in $(awk '$2 ~ /\/usr\/sbin\/admanager$/ {print $2}' /proc/mounts | sort -r); do umount $m 2>/dev/null; done
for b in acr2 sportsalarm adoverlay-service; do
  [ -e /usr/sbin/$b ] || continue
  grep -q " /usr/sbin/$b " /proc/mounts || mount --bind $L/stub-noop /usr/sbin/$b
  pkill -9 -f "^/usr/sbin/$b"
done
HOSTS=${CYTV_HOSTS:-/etc/hosts}   # for the tests
# ad servers (resolved + verified as LG ad endpoints); the marker lets debloat-undo.sh remove them. lgsmartad.com has a server per
# country (nl.ad..., de.ad...) and the TV asks the one of its LG services country: that one is blocked too (cleanyourtv-WebOS, #286)
cc=$(luna-send -n 1 -w 5000 luna://com.webos.settingsservice/getSystemSettings '{"category":"option","keys":["smartServiceCountryCode2"]}' </dev/null 2>/dev/null |
  sed -n 's/.*"smartServiceCountryCode2": *"\([A-Za-z][A-Za-z]\)".*/\1/p' | tr 'A-Z' 'a-z')
ad_hosts="eic.ads.lgtvcommon.com nl.ad.lgsmartad.com nl.info.lgsmartad.com"
[ -n "$cc" ] && [ "$cc" != nl ] && ad_hosts="$ad_hosts $cc.ad.lgsmartad.com $cc.info.lgsmartad.com"
add_hosts() {
  echo "127.0.0.1 $ad_hosts # cleanyourtv-debloat"
  echo "::1 $ad_hosts # cleanyourtv-debloat"
}
# lines of an earlier version without this country's servers: replaced (written in place, as debloat-undo.sh does: $HOSTS may be a
# file mounted over it)
if grep -q "# cleanyourtv-debloat" $HOSTS && ! grep "# cleanyourtv-debloat" $HOSTS | grep -q " ${ad_hosts##* } "; then
  # empty means that another run is writing it right now, or that there is nothing but our lines. It is never left empty
  grep -v "# cleanyourtv-debloat" $HOSTS > /tmp/hosts.new.$$ || { sleep 1; grep -v "# cleanyourtv-debloat" $HOSTS > /tmp/hosts.new.$$; }
  [ -s /tmp/hosts.new.$$ ] || echo "127.0.0.1 localhost" > /tmp/hosts.new.$$
  [ -s /tmp/hosts.new.$$ ] && cat /tmp/hosts.new.$$ > $HOSTS
  rm -f /tmp/hosts.new.$$
fi
if ! grep -q "# cleanyourtv-debloat" $HOSTS; then
  if [ -w $HOSTS ] && add_hosts >> $HOSTS 2>/dev/null; then
    :
  else
    # on some TVs $HOSTS is on the read-only system partition (issue 11): a copy in RAM is mounted over it until the next restart
    cp $HOSTS /tmp/cleanyourtv-hosts && add_hosts >> /tmp/cleanyourtv-hosts && mount --bind /tmp/cleanyourtv-hosts $HOSTS && touch /tmp/cleanyourtv-hosts.mounted \
      || echo "hosts: $HOSTS cannot be changed on this TV; the ad servers are not blocked"
  fi
fi   # end of the ad servers
