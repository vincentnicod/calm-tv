#!/bin/sh
# Calm TV for LG webOS: uninstaller. Run on the TV as root:  sh /media/developer/calmtv/uninstall.sh
# Restores LG's Home and services, gives the Input key back to LG, removes the apps, the boot scripts and
# /media/developer/calmtv. (The inputhook stays loaded in LG's input process until the next reboot; without
# a bind it does nothing.) Pass --keep-config to keep your settings (config.json) and usage history.
export PATH=/usr/bin:/usr/sbin:/bin:/sbin:$PATH
D=/media/developer/calmtv
INITD=/var/lib/webosbrew/init.d
[ "$(id -u)" = 0 ] || { echo "run as root"; exit 1; }
rm -f $INITD/10-calmtv-home $INITD/15-calmtv-debloat
# our apps must not be what the TV tries to come back to: close them and point the boot's "last app" at LG's Home
for id in com.calmtv.manager com.calmtv.picker com.calmtv.notify; do
  luna-send -n 1 -w 3000 luna://com.webos.applicationManager/closeByAppId "{\"id\":\"$id\"}" </dev/null >/dev/null 2>&1
done
LASTAPP=/var/luna/preferences/bootd_last_foreground_app_id.json
grep -q calmtv $LASTAPP 2>/dev/null && echo '{"lastAppId":"com.webos.app.home"}' > $LASTAPP
[ -f $D/debloat-undo.sh ] && sh $D/debloat-undo.sh </dev/null
# a UI language the takeover left changed (settingsservice may be slow to answer: tried for up to 20 seconds)
if [ -s $D/locale-ui.restore ]; then
  ui=$(cat $D/locale-ui.restore)
  for i in 1 2 3 4; do
    CALMTV_RESCAN_ONCE=1 sh $D/rescan-home.sh restore </dev/null
    [ -s $D/locale-ui.restore ] || break
    sleep 5
  done
  [ -s $D/locale-ui.restore ] && echo "the UI language could not be set back to $ui: choose it again in LG's settings (General > System > Language)"
fi
[ -f $D/vpn.sh ] && sh $D/vpn.sh down </dev/null   # the VPN's tunnel, routes and firewall rules
pkill -f "[c]almtv/watchdog.sh"   # it would restart the service
pkill -f "[1]0-calmtv-home"       # the watchdog of a version before watchdog.sh
pkill -f "[c]almtv/helper.js"
# our Input-key bind
node $D/jtool.js rmbind 2>/dev/null
case " $* " in *" --no-reboot "*) if grep -q " /usr/palm/applications/com.webos.app.home " /proc/mounts; then sh $D/undo-home.sh temp </dev/null; fi ;; esac
KEEP=0; case " $* " in *" --keep-config "*) KEEP=1 ;; esac
if [ $KEEP = 1 ]; then mkdir -p /media/developer/calmtv-keep; cp $D/config.json $D/usage.json /media/developer/calmtv-keep/ 2>/dev/null; fi
for id in com.calmtv.picker com.calmtv.notify com.calmtv.live com.calmtv.manager; do
  luna-send -n 1 -w 20000 -f luna://com.webos.appInstallService/dev/remove "{\"id\":\"$id\",\"subscribe\":false}" </dev/null >/dev/null 2>&1
  rm -rf /media/developer/apps/usr/palm/packages/$id /media/developer/apps/usr/palm/applications/$id
done
rm -rf /media/developer/apps/usr/palm/services/com.calmtv.manager.service
rm -rf $D
[ $KEEP = 1 ] && { mkdir -p $D; mv /media/developer/calmtv-keep/* $D/ 2>/dev/null; rmdir /media/developer/calmtv-keep; }
echo "[calmtv] removed. Restarting the TV so that LG's Home and services come back."
case " $* " in *" --no-reboot "*) ;; *) sleep 2; reboot ;; esac
