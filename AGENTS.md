# Calm TV for LG webOS: briefing for AI assistants

**The native Home in `native/` is experimental.** It is tried on a TV only with the owner's own yes to each step, following [the guide](native/TRIAL.md). Results from a real TV and from stand-ins are never mixed.

Read this first when you help someone with this project, either to find out what is wrong on their TV or to fix a bug in the code.
The full documentation is in `docs/` (published at https://github.com/vincentnicod/calm-tv/tree/main/docs); the page for you is `docs/ai.md`.

## What it is

A launcher that replaces LG's Home on a **rooted** LG webOS TV, plus a root service on the TV: Live TV from the user's own playlist, an Inputs
list on the remote's Input key, picture notifications, optional voice, themes, a debloat of LG's ads, and a manager app that sets up,
updates and removes everything. Everything is applied at boot with mounts in RAM; nothing under `/usr`, `/etc` or the firmware is changed on
disk, and a reboot without the boot scripts brings LG's Home back.

## Where things are

| Symptom or feature | Look at |
|---|---|
| The launcher page (home screen, menus, Live TV player) | `app/src/` (CSS and ES5 script per area), built into `app/index.html` by `tools/build-pages.js` |
| The root service: how the parts are wired | `helper/helper.js` (port 8765, loopback only), `helper/server.js`; one module per part (`docs/development/internals.md`) |
| Who may use the service: `Host`, origin, the key of our own pages (off with the file `page-key-off`) | `helper/server.js`, `helper/pagekey.js`, `tools/test/pagekey.test.js`, `tools/key-check.mjs` |
| Settings (`config.json`) and who changed them | `helper/config.js`: change settings only with `config.update(source, fn)`; changes are logged |
| Anything that differs between TVs (webOS version, firmware) | `helper/tvprofile.js`, also asked by `scripts/bootstrap.sh` |
| Apps, icons, usage, launching, running apps (Back on Home) | `helper/apps.js`, `helper/running.js` |
| Which Home is ours (LG's with the takeover, Classic's app, the native Home), and the native Home's settings and start requests | `helper/home.js`, `helper/native.js`, `helper/nativefolder.js` (the folder Home may write in), `native/` |
| Downloads, programs, luna, TV paths | `helper/fetch.js`, `helper/exec.js`, `helper/luna.js`, `helper/paths.js` |
| The manager app and its API (updates, options, keys) | `manager/src/` (built into `manager/app/index.html`), `helper/manager.js`, `helper/updates.js`, `helper/selfupdate.js` |
| After a failed update, notes of a version, news of updates, parts that belong together | `helper/updates.js` (`recover`), `helper/updatenews.js`, `helper/matched.js`, `tools/test/recovery.test.js` |
| The Input key, the Inputs list over the running app | `helper/inputkey.js`, `helper/inputhook.js`, `helper/picker.js`, `picker/app/`, `scripts/inputkey.sh` |
| Taught buttons pressed twice or held, and per app | `helper/presses.js`, `scripts/presskey.sh`, `tools/test/presses.test.js` |
| The native Home's optional dashboard and its widgets | `native/src/dashboard.rs`, `widgets.rs`, `dashboard_view.rs`, `helper/widgets.js`, `helper/widgetsources.js` (where their data comes from), `helper/calendar.js` |
| The trial of the native Home on a TV: candidate, steps, undo, worksheet | `native/TRIAL.md`, `native/candidate.sh`, `native/trial/trial.sh`, `native/tests/trial.mjs`, `native/audit.py` |
| What a build has passed, and whether it can be accepted | `native/accept.mjs`, `native/acceptance.json`, `native/verify.py` |
| Named actions and Home Assistant scenes | `helper/actions.js`, `native/src/actions.rs`, `helper/answers.js` (haScenes, haRun) |
| Home Assistant: the connection, the At home panel, what may be chosen | `helper/answers.js` (haCfg, haCall), `helper/house.js`, `picker/app/` (panel `house`), `helper/editorpage.js`, `manager/src/js/screens.js` (houseRows), `tools/house-check.mjs` |
| The Network panel and the optional shortcuts on Switch | `helper/network.js`, `picker/app/` (panel `network`), `tools/switch-check.mjs` |
| Quick settings (picture, sound, sleep timer, screen off) and remote buttons given to apps | `helper/quick.js`, `picker/app/` (panels `quick` and `sleep`), `helper/inputkey.js` (`/api/remap`), `scripts/appkey.sh` |
| Home takeover at boot, rollback, undo | `scripts/10-calmtv-home` (log `/tmp/calmtv-boot.log`), `scripts/rescan-home.sh` (no sam restart), `scripts/after-sam.sh`, `scripts/stage-home.sh`, `scripts/undo-home.sh`, `scripts/bootstrap.sh`; tests in `tools/test/boot.test.js` |
| Slow power-on, power-off that restarts the TV | `scripts/power-report.sh` (in Share log: power-on reason, Quick Start+, crash reports, the last start second by second from `/var/log/bootd.log`) |
| Memory and ads: apps kept ready (preload), compressed memory (zram), storage trim | `helper/preload.js`, `helper/zram.js`, `helper/fstrim.js`, `manager/src/js/memory.js`, `scripts/debloat-stop.sh` |
| The VPN (WireGuard tunnel, routes, DNS, kill switch, pause for apps) | `helper/vpn.js`, `scripts/vpn.sh`, `app/src/js/vpn.js`, `third-party/wireguard-go/` (`build.sh` rebuilds the binary) |
| The hidden System panel (memory, processor, top processes, temperature, network, storage, OLED panel hours) | `helper/system.js`, `helper/oled.js`, `app/src/js/calm.js` (systemPanel) |
| The watchdog: restarts a stopped service, falls back to LG's Home | `scripts/watchdog.sh` (log `/tmp/calmtv-boot.log`, `/tmp/calmtv-helper.crash.log`) |
| Live TV: channels, guide, favourites, the provider's login, the phone page | `helper/live.js`, `helper/livelist.js`, `helper/liveguide.js`, `helper/xtream.js`, `helper/livepair.js`, `helper/livepage.js` and `app/src/js/live.js` |
| Picture notifications | `notify/app/`, `helper/notify.js`, `helper/notifyapi.js` |
| Phone remote: paired devices and their permissions, the page they open | `helper/phone.js`, `helper/editor.js` with `helper/editorpage.js` `helper/backup.js`, `helper/gallery.js` and `helper/guest.js` (Home's settings, files and copies of them, own pictures, the guest Wi-Fi; the checks shared with Classic are in `helper/homeconfig.js`), `helper/devices.js`, `helper/remote.js` (the remote's buttons), `helper/preview.js` (the screen's picture), `helper/phonepage.js`, `manager/src/js/phone.js` |
| Voice (Moonshine, OpenRouter, Home Assistant) | `helper/voice.js` (microphone, recogniser), `helper/answers.js` (Assist, OpenRouter, your server), `voice/` |
| Themes | `helper/themeschema.js` (the schema), `helper/theme.js` (downloads), `themes/` (read from GitHub), `docs/themes.md` |
| The report people attach to issues | `helper/sharelog.js` (`node sharelog.js --print` prints it), what it hides: `helper/mask.js` |
| Node 8 compatibility helpers, diagnostics | `helper/netcompat.js`, `helper/diag.js` |
| Build and checks | `ipk/build.py`, `tools/build-pages.js`, `tools/check.sh`, the tests in `tools/test/` |

## Facts about the TV that matter

- Test TV: LG OLED65G26LA, webOS 25 (SDK 10), Node.js 16. **webOS 5 and 6 have Node.js 8.12** and an older Chromium (68 on webOS 5, 79 on
  webOS 6). The userland is 32-bit ARM on a 64-bit kernel.
- The root filesystem, `/usr` and `/etc` are read-only. Writable: `/media/developer`, `/var`, `/tmp`. Use bind mounts, never write into `/usr`.
- Where things are on the TV: `/media/developer/calmtv/` (service files, `config.json`, `app/`, `live/`, `themes/`, `backup/`),
  `/var/lib/webosbrew/init.d/` (boot scripts, run by the Homebrew Channel), `/media/developer/calmtv-setup.log` (setup log),
  `/tmp/calmtv-helper.log` (service log), `/tmp/lginput-hook-lginput2.log` (input hook).
- Root SSH works with a key (`ssh root@<tv-ip>`). `luna-send` must have stdin redirected: `luna-send -n 1 -w 5000 -f <uri> '<json>' </dev/null`.
- The service listens on `127.0.0.1:8765` (use `curl` on the TV). Other ports: 8766 Live TV pairing, 8767 network notifications (opt-in),
  8768+ share log, 8769 voice setup, 8770 VPN setup. These are short-lived or off by default.
- Going back to LG's Home: manager app > Calm TV as Home off, or `sh /media/developer/calmtv/undo-home.sh`. For now only: the
  launcher's LG Home button (`undo-home.sh temp`), back with the manager's Back to Calm TV or a restart. If a boot crashes,
  the Homebrew Channel's failsafe mode skips the boot scripts.
- A TV's own state can be the problem: a stuck media pipeline (black video, no sound) is cleared by a reboot; check
  `luna://com.webos.media/getActivePipelines` before blaming the code.

## Rules

1. **Do not touch the user's TV without being asked.** Start read-only (`tools/diagnose.sh`, the report, `ps`, `cat`, `luna-send` queries).
   Propose every change (restart, edit, install, delete) and wait for a yes, and name the command that undoes it. Never reboot, uninstall,
   delete files or change boot scripts on your own.
2. **Never put private data in the repository, an issue or a pull request:** no playlist addresses, access keys, tokens, IP addresses,
   user or device names, webhook addresses. Mask them. `tools/diagnose.sh` and Share log already mask what they can; read the output.
3. **The service must run on Node.js 8.12** (webOS 5/6): no `??`, `?.`, `fs.rmSync`, `fs.cpSync`, `mkdirSync({recursive})`, `crypto.randomInt`,
   `fs.promises`, global `URL`, `http.get(url, options)`, and no `timeout` option on child processes (use `diag.execFile`). Use
   `helper/netcompat.js`. **The pages are written for Chromium 68 and up**: ES5 style, only transform and opacity animate (the GPU is weak),
   no flex `gap` (Chromium before 84 ignores it): space flex children with sibling margins.
4. **A fix needs a test** in `tools/test/` (the file of that area) when it can be tested without a TV, and everything must pass:
   `sh tools/check.sh` (the tests under Node 8.12.0, downloaded once with a pinned checksum, and the current Node; the built pages).
   `tools/test/api.test.js` compares every API reply with a recorded one: a reply that changes needs a reason. Say plainly what was
   checked on a real TV and what was not.
5. **Documentation must match the code.** Change the page in `docs/` when behaviour changes, and the README if it is mentioned there.
6. **Licence:** the project is MIT. Do not copy code from GPL projects; describe behaviour and write your own.
7. **Do not release, tag, force-push or change repository settings.** The maintainer does that. Work on a branch; every branch push publishes a
   test build (a pre-release named `test-<branch>`) that people can install from the manager app (Update channel).

## Commands

```sh
sh tools/check.sh                  # every check: tests under Node 8.12.0 and the current Node, built pages
sh tools/check.sh --chromium       # also the pages in Chromium 68 and 79 (webOS 5 and 6), as CI does
npm install                        # once: TypeScript, ESLint and Prettier for check.sh (development only, nothing is shipped)
npm run format                     # formats the code (Prettier) and rebuilds the pages
node tools/test.js live            # one area of tests (the files in tools/test)
node tools/test.js --as-node8      # the tests without what Node 8.12 lacks, for a Mac that cannot run that Node (tools/node8.js)
node tools/build-pages.js          # builds app/index.html and manager/app/index.html from app/src and manager/src
python3 ipk/build.py               # writes dist/: the package and the launcher bundle with .sha256 files
node tools/theme-docs.js           # regenerates the settings table in docs/themes.md from helper/themeschema.js
node tools/theme-index.js          # writes themes/index.json
node tools/theme-preview.mjs <id>  # renders a theme in headless Chrome (Node 22+)
node tools/live-check.mjs          # Live TV in headless Chrome with a made-up provider: every screen and key (--out <folder>: pictures)
node tools/live-perf.mjs           # how fast those screens are, to compare two checkouts (--at <folder>)
sh tools/diagnose.sh <tv-ip> > calmtv-diagnose.txt   # read-only report from a TV over SSH
sh tools/perf-tv.sh <tv-ip>        # read-only timings from a TV: launcher, Input key, Live TV
```

## Things that have gone wrong before (check these first)

- Never copy over a file a running process has loaded (`cp` rewrites it in place): the input hook library is loaded in LG's input
  service, and an update that copied over it crashed `lginput2` (a C4, December 2026). Copy next to it and rename (`bootstrap.sh`).
- These TVs switch processor cores off and on: an offline core drops out of the `cpu` line of `/proc/stat`, so its totals go backwards
  between two readings. Work shares out core by core (`system.js`, `cpuDelta`).
- `/var/log/bootd.log` has the last start second by second (`scripts/power-report.sh` reads it): look there before guessing why the
  launcher came up late. A delayed "reopen Home" step once took the user out of the app they had just opened: open Home only while Home or
  nothing is in front, checked right before.
- A hidden overlay app can keep the remote (webOS 6.5); the Input key then starts the picker on demand and closes it. The `running` list of
  the app manager lags by seconds after a start or close: do not make decisions from one reading.
- Closing from the page (`window.close`, `PalmSystem.hide`) does nothing on some builds: the service closes apps with
  `applicationManager/closeByAppId`.
- Node's `timeout` option on child processes is avoided on purpose (a `uv_close` assertion on Node 8); use `diag.execFile`. After an abnormal
  exit the next start logs the last operations (`/tmp/calmtv-run.json`); they appear in the report.
- `bootstrap.sh` copies only `helper/*.js` and `scripts/*` to the TV. Anything else the service needs must be copied there too, or be read
  from somewhere else (themes are read from GitHub for that reason).
- Update checks and downloads must always end: a dropped connection emits `aborted` on the response, not an error on the request.
- webOS 5's Chromium can leave old text in the compositor when a list is redrawn: the launcher swaps elements instead of rewriting them.
- Settings were lost when two parts read and rewrote `config.json` around each other (issues 6, 7): use `config.update`, which logs
  every change of an option or key with its source.
- A per-TV rule written in a module or a script drifts from the others: put it in `helper/tvprofile.js`.
- Edit the pages in `app/src` and `manager/src`, then `node tools/build-pages.js`; the built files are what the TV loads.
- Themes are data; a theme must never contain CSS or script. The schema in `helper/themeschema.js` is the only source of what a theme can set.
