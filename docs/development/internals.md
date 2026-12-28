# Internals

## The pieces

| Piece | Runs as | Notes |
|---|---|---|
| The **service** (`helper.js` and modules) | Node.js, root, started by the boot script | Listens on `127.0.0.1:8765`; bridges the web pages to `luna-send` (LG's service bus), serves app icons, runs Live TV, notifications, voice, the manager API and the input hook. |
| The **launcher** (`app/index.html`) | A web app in LG's web runtime, mounted as LG's Home | Reads apps and settings from the service. |
| **Manager**, **picker**, **notify** | Web apps installed from the package | The picker and notify apps are hidden; the service starts them. |
| The **input hook** | Injected into LG's input processes | Runs a command when a bound remote key is pressed. |

## The service

`helper/helper.js` only wires the parts together. Each part is a module with `create(ctx)` that returns its name, the paths it answers
(`paths` or a `prefix`), `handle(req, res, path, body)` and an optional `start()`. A part that fails to load is left out and listed at
`GET /api/service`; the others keep working.

| Module | What it is |
|---|---|
| `paths.js` | Every place on the TV the service reads or writes; the tests move them with environment variables. |
| `config.js` | The settings in `config.json`. `config.update(source, fn)` reads, changes and writes in one step, so two parts never overwrite each other's settings. Only a missing file means that there are none yet: while the file cannot be read, a change is refused and reading gives what was read last, or the defaults. A damaged file is kept once as `config.json.damaged` before a change writes a new one. Every change of an option, a learned key or the Input-key mode is logged with its source (`config: options.inputKey true -> false (manager)`), which shows up in Share log. |
| `tvprofile.js` | Everything that differs between TVs: the Input key's default mode, the notification window type, whether the firmware is in `compat.json`, whether LG's Home is a supported kind. The service saves it in `tv.json` (`GET /api/tv`); the setup script asks the same rules (`node tvprofile.js get notifyWindow --sdk 10.2.2`). |
| `exec.js`, `luna.js`, `fetch.js` | The one way to start a program (time limits without Node's own `timeout` option, which can abort Node 8), to call `luna-send`, and to download (redirects, gzip, size and time limits, dropped connections). |
| `store.js` | The files a part keeps for itself. A file that cannot be read for a moment is never replaced, a damaged one is set aside as `<file>.damaged` before the next change, and a new one is flushed before it takes the place of the old one. |
| `server.js`, `web.js` | The HTTP server with the rules about `Host` and origin, and small reply helpers. |
| `pagekey.js` | The key that tells our pages from a sandboxed frame of a web page: puts `key.js` and one line into the installed pages (never into `app/`, only its staged copy), notices when one was replaced, and says when a page without the key can be refused ([Security](../security.md#which-pages-may-use-the-service)). |
| `apps.js`, `running.js` | The app list, icons, usage, launching and the launcher's own settings; the running apps to close (Back on Home). |
| `inputkey.js`, `inputhook.js`, `picker.js` | The Input key: the hook in LG's input processes, the key binds, the Inputs picker. |
| `house.js` | The At home panel: a few chosen things of Home Assistant, read and changed through `answers.js`. |
| `quick.js` | Quick settings: LG's picture mode, sound mode and sleep timer through LG's settings service, screen off, and the sleep timer's warning a minute before. The panel is the picker app's (`picker/app`, launch parameter `panel`). |
| `system.js`, `oled.js` | The hidden System panel's readings from `/proc`, LG's own `/proc/lg/pm/temperature`, the flash chip's wear and, read only, the OLED panel's counters (`/mnt/lg/cmn_data/pnwash`, `panelcontroller/getPanelUsageTime` in 10-minute units). Each reading is left out where a TV does not have its source. |
| `retain.js` | What `uninstall.sh --keep-config` keeps: a fixed list, copied beside the folder with a seal and read back before anything is removed. Its last step puts the copy in the folder's place, and `bootstrap.sh` asks it to settle what an interrupted removal left |
| `removal.js` | What `uninstall.sh` looks at: the app opened after a restart (changed only when it is exactly one of the manager package), whether an app is still there (a no counts only when the TV says the same about an app that never existed, and yes about LG's Home), the full removal of the settings with what interrupted removals left, and what the manager shows before a removal (`preview`, by the lists of `retain.js`). `native/tests/removal.mjs` runs the script on made-up TVs |
| `preload.js`, `zram.js`, `fstrim.js` | From the upstream project: LG's preload policy per app (set again after each start, wake and every 5 minutes), compressed memory in RAM (zram, set at each start), the weekly `fstrim` of the writable partitions. The manager's Memory and ads screen (`manager/src/js/memory.js`). |
| `vpn.js` | The VPN: WireGuard files (checked, kept root-only in `vpn/`), the keys given to `wireguard-go` over its control socket, a check every 30 seconds, the pause while a chosen app is in front (`apps.watchForeground`), the setup page on port 8770. `scripts/vpn.sh` sets the routes, the DNS redirect, the kill switch and blocks IPv6, all in RAM. |
| `manager.js`, `updates.js`, `debloat.js` | The manager's API, updates from GitHub releases with rollback, switching the debloat. |
| `live.js`, `livelist.js`, `liveguide.js`, `xtream.js`, `livepair.js`, `livepage.js` | Live TV: `live.js` keeps the channels and what the viewer did, and decides when they are read again; `livelist.js` reads a playlist and `liveguide.js` a guide, both as a stream in short turns, so a guide of 100 MB is never in memory as a whole (it is kept in `guide.dat`, with an index in memory); `xtream.js` talks to a provider's API; `livepair.js` serves the setup page to a phone, `livepage.js` is that page. |
| `notify.js`, `notifyapi.js` | One feature each. |
| `theme.js`, `themeschema.js` | Themes: `themeschema.js` holds every setting a theme can make, the checks and how a theme becomes CSS variables; `theme.js` reads themes from GitHub and keeps them on the TV. |
| `voice.js`, `answers.js` | Voice: the microphone, the recogniser, the phone setup page; `answers.js` asks Home Assistant, a language model or your server. |
| `selfupdate.js`, `sharelog.js` | Programs the manager runs when the service is not running. |
| `mask.js` | Hides logins, addresses and tokens in what people share. `tools/diagnose.sh` has the same rules in perl: change both. |

## The pages

The launcher and the manager are built from source files: `app/src` and `manager/src` hold `index.html` with `@include` lines and the
CSS and script files they name. `node tools/build-pages.js` writes `app/index.html` and `manager/app/index.html`, the single files
the TV loads; the built files are committed, so an update and the theme preview read them as before. The picker and the notification
card are small and stay single files.

## How the launcher becomes Home

1. `10-calmtv-home` runs at boot and starts the service.
2. `stage-home.sh` builds a directory holding the launcher plus an `appinfo.json` derived from this TV's own stock Home (saved in
   `backup/home-appinfo.orig.json` the first time), switched to the web type.
3. The script **bind-mounts** that directory over `/usr/palm/applications/com.webos.app.home` and has the system app manager (`sam`)
   read it. On a stock Flutter Home, `rescan-home.sh` skips the rescan if the registered type has already changed to web.
   Otherwise it triggers a rescan with a temporary locale change, checks immediately and polls for registration.
   Older TVs with a stock web Home and failed rescans still require restarting `sam`
   (then `after-sam.sh`). It opens the launcher only while Home or nothing is in front ([At boot](../tv-changes.md#at-boot)).
4. A **watchdog** (`scripts/watchdog.sh`, one per boot, also while LG's Home shows) checks every 10 seconds that the service answers. It
   starts a stopped service again, less often when it keeps stopping, and keeps the log of the run that ended. If our Home stays
   unreachable for about a minute, it restores LG's Home until the next restart.

Nothing is written under `/usr`: the mount disappears at reboot. `DISABLE` in `/media/developer/calmtv` makes the script skip it.

### Measuring a cold start

Compare remote-key power-ons with Quick Start+ off and Home selected. Keep active-input boots separate.
The launch request, cached layout and service-ready marks all precede the actual display on some TVs.
On webOS 25, compare the uptime timestamps in the following logs for the same boot.

- `/var/log/bootd.log` records the first app choice and foreground transitions.
- `/tmp/calmtv-boot.log` records startup, overlay, registration, request and completion.
- `/tmp/calmtv-helper.log` records the cached layout and whether the first live response reused it.
- `/var/log/messages` may include Flutter's `NL_HOME_SHOWN` and surface-manager's `NL_VSC` records. The first
  Home can be LG's own app underneath the boot logo. Identify Calm by the window becoming visible after
  the type changes to web and the launcher starts. The two apps use the same ID.

The Homebrew hook remains the earliest entry point used by this project. No launcher change can shorten
the portion of a cold start before that hook. The boot worker starts service checks in parallel with
mounting Home, and requests launch without another splash after the foreground and mount checks pass.

## Updates and rollback

- **Launcher.** The manager downloads `launcher-<version>.tgz` and its `.sha256`, checks the list of files in the archive (only
  `app/...`), unpacks, checks `version.json`, swaps it in (the old one becomes `app.prev`), reloads Home and waits up to 40 seconds
  for the new launcher to report that it started. If it does not, the previous launcher is swapped back.
- **Service.** The manager downloads the package, installs it with the system's app installer and runs `bootstrap.sh update`. It keeps the
  running version in `backup/service-prev.tgz` (every file an update can replace, and a list of those it adds), copies the new files beside
  the ones in use, compares them, renames them over, changes the launcher when the package has another one, restarts the service and waits
  for it to answer with the new version. `backup/unfinished` is there from the copy of the earlier version until that answer. While it is
  there, the way back is the whole earlier version, service and launcher: when a step fails, when the service does not answer, at the
  next boot after a power cut, and when somebody starts an update or a setup again. The manager reports a failed update.
  A boot that cannot put it back starts neither the service nor the launcher: LG's Home, or the Home chosen in Home Chooser, stays, and
  every boot tries again. The note also says which launcher is the one of before, by a checksum: when neither the kept one nor the one in
  use is that one, nothing is put back by halves. When the copy itself is damaged, the next update or setup goes in without a way back and says so. Only one setup or
  update runs at a time. `helper.js` (with the version) and `BUILD` come last. The manager's job looks at how the script ends: when it ends
  while the earlier service still runs, the job fails with its last line and the next try can start.
  What does not go back: the package itself (the manager, picker and notification apps stay the newer ones, which work with an
  older service), the settings (kept as they are), the native Home and the choice in Home Chooser (never touched). A copy made by a version
  before 2.0 has no list of added files: those stay in the folder, and nothing of the earlier version loads them.
- **Setup.** The launcher is copied to `app.new`, compared and renamed. When a file, the launcher or the options cannot be written, the
  setup stops before the boot scripts are linked. The boot script mounts only a whole launcher: a page that ends in `</html>`, a
  `version.json` and an `appinfo.json`. Otherwise LG's Home stays, and `/tmp/calmtv-boot.log` says so.
- **Test builds.** Same flows, from a pre-release; the commit in a `BUILD` file is how two builds with one version number are told apart.

## Older webOS versions

webOS 5 and 6 ship Node.js 8, and webOS 6 has Chromium 79.

- `helper/netcompat.js` supplies `URL`, `URLSearchParams`, `crypto.randomInt`, `mkdir -p` and the `http(s).get(url, options)` form.
- What differs between versions is decided in `helper/tvprofile.js`: the picker is started on demand and the notification window is an
  `overlay` before webOS 25 (SDK 10).
- The pages do not use flex `gap`, which Chromium before 84 ignores: spacing between flex children is a sibling margin
  (`.row > * + * { margin-left: 22px; }`). Grid `gap` is fine from Chromium 66. The focus ring of a tile is a `::before` with its own
  radius, because Chromium before 94 draws an `outline` as a rectangle.
- The service accepts the `file://<appId>-webos` origin that webOS 6 apps send, for our own apps and the Home slot only.
- `scripts/reload-home.sh` restarts `webapp-mgr` on webOS 6, where a relaunch alone keeps the old page.

!!! note "Not yet tried on a webOS 5 or 6 TV"
    These changes follow a community fork for webOS 6 and a report from a webOS 5.6.2 TV. The service is tested under Node 8.12.0
    (`sh tools/check.sh`) and the pages in a current Chrome with the detection switched off, but not on a TV of those versions.

## Things that were tried

!!! info "A native launcher"
    A launcher written in C with SDL2 (so it draws on the GPU without the web runtime) was built and run as LG's Home on a
    webOS 25 TV. It worked, started quickly and used about as much memory and CPU as the web launcher, but LG's compositor shows
    "Do you want to exit the app?" when Back is pressed in a native app, and setting a key mask on the window did not stop it. It
    is kept on the `native-launcher` branch for reference and is not part of the project.
