// Every place on the TV the service reads or writes. The environment variables point them elsewhere for the tests on a computer
// (tools/test); on the TV none of them is set.
const env = process.env;

const D = env.CYTV_DIR || '/media/developer/cleanyourtv';
const SERVICE_DIR = env.CYTV_SERVICE_DIR || '/media/developer/apps/usr/palm/services/com.cleanyourtv.manager.service';

module.exports = {
  D, // the service's own folder: helper files, config.json, the launcher (app/), Live TV data, themes
  SERVICE_DIR, // the installed package (the manager app's service folder)
  CONF: D + '/config.json',
  USAGE: D + '/usage.json',
  TV: D + '/tv.json', // what tvprofile.js found out about this TV
  PRELOAD_BASE: D + '/preload-base.json', // what LG's preload policy had before we changed it (preload.js); kept over reboots
  CHOICE: env.CYTV_CHOICE || '/var/lib/webosbrew/homechooser/home',
  CALM_INFO: env.CYTV_CALM_INFO || '/media/developer/apps/usr/palm/applications/com.cleanyourtv.calm/appinfo.json',
  NATIVE_INFO: env.CYTV_NATIVE_INFO || '/media/developer/apps/usr/palm/applications/com.cleanyourtv.calm.native/appinfo.json',
  LIVE_INFO: env.CYTV_LIVE_INFO || '/media/developer/apps/usr/palm/applications/com.cleanyourtv.live/appinfo.json',
  NATIVE: D + '/native', // the native Home's own settings (native.js); nothing else writes there
  DISABLE: D + '/DISABLE', // present while LG's Home is chosen
  PICKER_MODE: D + '/picker-mode', // read by scripts/inputkey.sh
  CHANNEL: D + '/channel', // the update channel (a test build tag)
  SOURCE: D + '/source', // "owner/repo [branch]": another repository, for testing
  LIVE: env.CYTV_LIVE_DIR || D + '/live',
  VPN: env.CYTV_VPN_DIR || D + '/vpn', // the VPN's servers: their WireGuard files hold private keys
  PHONE: D + '/phone', // the devices with longer access to the phone remote, and its certificate
  HOOK: D + '/inputhook',
  APP: D + '/app',
  COMPAT: [D + '/compat.json', SERVICE_DIR + '/compat.json'],
  INITD: '/var/lib/webosbrew/init.d',
  SETUP_LOG: env.CYTV_SETUP_LOG || '/media/developer/cytv-setup.log',
  SERVICE_LOG: '/tmp/cleanyourtv-helper.log',
  RUNFILE: env.CYTV_RUNFILE || '/tmp/cytv-run.json',
  HOOK_CFG: env.CYTV_HOOK_CFG || '/home/root/.config/lginputhook',
  HOOK_LOG: env.CYTV_HOOK_LOG || '/tmp/lginput-hook-lginput2.log',
  LASTAPP: '/var/luna/preferences/bootd_last_foreground_app_id.json',
  PROC: env.CYTV_PROC || '/proc',
  ZRAM: env.CYTV_ZRAM || '/sys/block/zram0', // the zram device's settings and counters (zram.js)
  SYSBLOCK: env.CYTV_SYSBLOCK || '/sys/block', // the block devices, for the eMMC's discard support (fstrim.js)
  SYS: env.CYTV_SYS || '/sys',
  PNWASH: env.CYTV_PNWASH || '/mnt/lg/cmn_data/pnwash', // the OLED panel's own counters (read only)
  APPS: env.CYTV_APPS || '/media/developer/apps/usr/palm/applications', // the installed apps, ours among them
  HOME_APP: '/usr/palm/applications/com.webos.app.home',
  FULLHOME_APP: '/usr/palm/applications/com.webos.app.fullhome',
  // child processes find the system tools first, as in a login shell on the TV
  ENV: Object.assign({}, env, { PATH: '/usr/bin:/usr/sbin:/bin:/sbin:' + (env.PATH || '') }),
};
