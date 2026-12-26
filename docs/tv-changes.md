# What it changes on the TV

At boot the takeover of Home and the debloat's `/etc/hosts` lines are applied in RAM, as mounts; the UI language changes for a moment
and back (where LG's Home is the Flutter app); and, if you switched them on, compressed memory (a zram swap and `vm/page-cluster`) and
the preload policy you chose are set again ([Debloat](debloat.md#memory-apps-kept-ready-compressed-memory-storage-trim)). Everything else is stored in
the writable partitions listed below and stays after a reboot until you uninstall. Nothing under `/usr`, `/etc` or the firmware
is modified on disk, and a reboot without the boot scripts brings LG's Home back.

The optional voice download (about 80 MB) is stored in `/media/developer/cleanyourtv/voice` and stays until **Remove voice** or the
uninstall. Optional features contact other services only when you switch them on; see [Security](security.md).

## Files

| Where | What |
|---|---|
| `/media/developer/cleanyourtv/` | The service (`helper.js` and modules), the launcher (`app/`), scripts, `config.json`, `usage.json`, the backup of the original state in `backup/`, downloaded themes in `themes/`, Live TV data in `live/`, the optional voice download in `voice/`, the VPN's servers in `vpn/` and its tunnel program `wireguard-go`, LG's own preload policy as it was (`preload-base.json`), the last storage trim (`trim.json`), the key of our own pages (`page-key.json`); for the boot: the staged launcher (`home-overlay/`, `home-overlay.staged`), the rescan decision (`home-way`), a private cache of locale requests (`home-locale.plan`), a UI language waiting to be put back (`locale-ui.restore`), the boot guard (`boot-unfinished`), a zram change in progress (`zram-applying`) and, made by hand, `home-rescan-off`, `after-sam-services` and `page-key-off` |
| `/media/developer/apps/usr/palm/applications/` | The apps `com.cleanyourtv.manager`, `.picker` and `.notify`. The service writes `key.js` beside the page of each of our apps, and one line into the page ([Security](security.md#which-pages-may-use-the-service)) |
| `/media/developer/apps/usr/palm/services/com.cleanyourtv.manager.service/` | The installed package contents |
| `/var/lib/webosbrew/init.d/` | Boot scripts `10-cleanyourtv-home` and, with debloat on, `15-cleanyourtv-debloat` (links into the folder above) |
| `/home/root/.config/lginputhook/keybinds.json` | Our binds for the Input key, the voice and Guide keys and the remote buttons given to apps or to Quick settings (Customise > Remote buttons, run `appkey.sh`); other binds are left alone, and the uninstall removes ours. A damaged file stays beside it as `keybinds.json.damaged`, also after the uninstall |
| `/media/developer/cytv-setup.log` | The setup log |

## At boot

1. The Homebrew Channel runs the boot scripts in `/var/lib/webosbrew/init.d/` (about 26 seconds after power-on on an LG C4; LG's own Home
   shows from about 15 seconds until then).
2. `10-cleanyourtv-home` starts itself again in the background, so the Homebrew Channel's failsafe flag clears at once. It starts the
   service and, unless `/media/developer/cleanyourtv/DISABLE` exists, **bind-mounts** a directory holding the launcher over LG's Home app
   (`/usr/palm/applications/com.webos.app.home`). The directory's `appinfo.json` is derived from this TV's own stock Home, so nothing of
   LG's is shipped. The launcher is staged again (`stage-home.sh`) only after an update.
3. The app manager (`sam`) is made to read the mounted folder. Where LG's Home is the Flutter app (webOS 24 and newer; `helper/tvprofile.js`,
   `rescanHome`), it first checks whether the app manager already sees the web launcher. If so, it skips the language change.
   Otherwise `rescan-home.sh` sets the UI language to a nearby one for a moment (de-AT to de) and back, which makes it scan every
   app folder. No restart, no black screen. The language waiting to be put back is kept
   in `locale-ui.restore`, so a power cut in between is undone at the next boot. Only where that does not work is `sam` restarted
   (a few seconds of black screen; always on webOS 5 and 6), followed by `after-sam.sh` for the services this TV needs restarted after it
   (`helper/tvprofile.js`, `afterSam`; a file `after-sam-services` replaces the list, a file `home-rescan-off` skips the rescan).
   An update prepares both requests in advance. The boot script checks the entire current locale response and cache checksum
   before using them. If the keyboard, time zone or language changes, it rebuilds the requests. On restore it reads the settings
   again and preserves any intervening changes to other fields.
4. LG's own Home is stopped and the launcher opened, but only while Home or nothing is in front: an input or an app you already opened is
   left as it is. When the app manager does not answer, nothing is opened (the next Home press opens the launcher). The manager's
   **Back to CleanYourTV** also opens the launcher over the manager.
5. On some TVs the language change makes LG's AirPlay service abort, and LG keeps the crash report for the next power-off, which then
   restarts the TV instead of switching it off. That one report (and no other), newer than the language change, is removed; its name and form differ by firmware.
6. About a minute later the debloat runs, if it is on.

The bind mount lives in RAM. A reboot without the boot scripts, or the Homebrew Channel's failsafe mode, leaves LG's Home as it was. A
file `boot-unfinished` is there while the takeover runs: a TV that hung or lost power in the middle of it starts with LG's Home once, and
takes over again at the next start (a normal power-off stops the script, which removes the file). Each step is written to `/tmp/cleanyourtv-boot.log`, which Share log includes with the timing of the last start.
This way of taking over Home was worked out by [cleanyourtv-WebOS](https://github.com/lasharor/cleanyourtv-WebOS) (MIT).

## Processes and ports

| What | Port |
|---|---|
| The service (`node helper.js`), running as root | `127.0.0.1:8765` |
| The input hook, injected into LG's input service (`lginput2`; other input processes only on firmware without it) | none |
| With the VPN on: `wireguard-go cytv0` (the tunnel), its routes, the `iptables` chains `CYTV_VPN_DNS` (nat) and `CYTV_VPN` (kill switch), all in RAM ([VPN](vpn.md)) | none |
| Short-lived pages (Live TV pairing, share log, voice setup, VPN setup) and the optional notification endpoint | [Security](security.md#what-this-changes-on-a-tv) |

## What the uninstall removes

The manager package owns Manager, Picker, Notify and the service. Its uninstaller also removes the boot scripts, Input and voice key bindings, debloat changes and the service folder at `/media/developer/cleanyourtv`. The `--keep-config` option retains settings and usage history, without anything that gives access to something else ([the list](managing.md#uninstalling)).

Classic, Native and Live TV are separate packages. A trial records the apps it installs and can undo those specific installations. The manager has no ownership record for them and leaves them alone. Luma and Home Chooser, including its selection, are independent as well. The uninstaller checks the installed Home manifests before starting and before each package removal. The manager counts as removed when the TV no longer lists it, not when it answers yes. A refused or unclear answer about it is not taken for a no: then nothing of it is deleted by hand. Picker and Notify come with its package and go with it; the TV can list them until it restarts. The app the TV opens after a restart changes to LG's Home only when it is Manager, Picker or Notify. This is checked again at the end of the removal.

What stays on purpose:

- The apps of their own named above, with their data, and the Home Chooser selection.
- Binds in `keybinds.json` that do not run a script of ours, and the folder they are in.
- The logs of the last setup, `/media/developer/cytv-setup.log` and `cytv-setup.log.service`. Delete them when you like.
- With `--keep-config`, the kept settings in `/media/developer/cleanyourtv`.
- Until the next restart: the input hook in LG's input service (without a bind it does nothing), LG's preload policy as last set, compressed memory, and the logs and the uninstaller's lock (`cytv-uninstall.1`) in `/tmp`. This matters only with `--no-reboot`.

If the power goes while it is removing, or it says NOT FINISHED, run [the same command again](managing.md#when-it-is-not-finished). When `uninstall.sh` itself is gone already, only `/media/developer/cleanyourtv` and [folders beside it](managing.md#uninstalling) can be left: delete them, or set up again, which takes the kept settings and deletes the rest.
