# Debloat

An optional clean-up of LG's ads and telemetry. It is on by default in the setup and has a switch in the
[manager app](manager.md).

## What it does

About a minute after every boot, the debloat:

- **stops** the systemd services `remotelogger`, `service-logger`, `contentminer` and `nudge`;
- **prevents** `acr2`, `sportsalarm` and `adoverlay-service` from starting (not `admanager`: Disney+ and HBO Max wait for it at start), by mounting a do-nothing stub over each
  program (in RAM; the real files are not changed);
- **adds** `eic.ads.lgtvcommon.com`, `nl.ad.lgsmartad.com`, `nl.info.lgsmartad.com` and the two `lgsmartad.com` servers of the
  TV's own LG services country (`de.ad...` and `de.info...` on a German TV) to `/etc/hosts`, pointing at `127.0.0.1`
  and `::1` and marked `# cleanyourtv-debloat` (other entries are untouched). Where `/etc/hosts` is on the read-only system partition, a copy
  with these lines is kept in RAM (`/tmp/cleanyourtv-hosts`) and mounted over it until the next restart.

Nothing is uninstalled. It applies only while the launcher is Home, because LG's own Home needs some of those services to start;
switching back to LG's Home lifts the debloat first.

## Memory: apps kept ready, compressed memory, storage trim

Three more switches sit next to the debloat in the manager app's **Memory and ads**. They come from
[cleanyourtv-WebOS](https://github.com/lasharor/cleanyourtv-WebOS) (MIT), where they were tried on webOS 25 TVs.

- **Apps kept ready.** LG starts some apps in the background so they open faster (on an LG C4: YouTube, Netflix, Amazon, the browser,
  every HDMI input, about 20 in all) and keeps them in memory. Switching one off prevents future preloads and leaves running sessions alone. To close an app explicitly,
  press Back on Home and choose it from Running apps. LG's preload manager forgets the change at every restart and sometimes resets it, so the service sets it again after the
  start, after each wake and every 5 minutes. Home, the inputs, Live TV, our own apps and the apps LG manages itself are not listed and stay as LG set them; **Back to what LG set**
  restores LG's own values. They are written to `preload-base.json` before an app is changed for the first time, and read again after a firmware update; when the TV cannot
  write or read that file, nothing is changed and the screen says so. When an app was changed before its value was ever written down, Reset says that LG's value is not known and
  forgets the choice: after a restart of the TV LG sets its own again, and from then on it is known.
- **Compressed memory.** The kernel's zram, unused by LG: memory apps are not using is kept compressed in RAM (lz4) before the TV moves it
  to its slower swap on the built-in storage. 256 MB to 1 GB; set again at each start of the service, nothing is written to disk. Off needs
  enough free memory for the pages to come back, and says so when there is not.
- **Weekly storage trim.** LG never tells the built-in flash which blocks are free. With this on, five minutes after a start and when
  the last trim is a week old, `fstrim` runs on the writable partitions (not the key partitions). **Trim now** runs it at once.

## Turning it off

Switch **Debloat** off in the manager app. It starts the stopped services again, unmounts the stubs and removes the marked
hosts lines. To pause it without the manager, create `/media/developer/cleanyourtv/DISABLE-DEBLOAT`.

## What it does not do

It does not block updates: firmware update blocking (for example with the Homebrew Channel's tools) is separate and is not touched.
It does not claim to remove all tracking. It stops the services listed above and nothing else.
