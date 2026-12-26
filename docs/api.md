# Service API

The service runs as root on `127.0.0.1:8765` and answers JSON. It is what the launcher, the manager and the other apps use, and
you can call it from a shell on the TV (for example over SSH).

!!! note "Who may call it"
    Programs on the TV (no `Origin` header) are accepted. `Host` has to be `127.0.0.1` or `localhost`, with port 8765 or none, or missing.
    Pages with an `http(s)` origin are refused. A page with the origin `null` is accepted when it is ours: it then sends the key of this
    TV in the `Accept` header (`helper/pagekey.js`). One without the key is refused only once the service knows that all our pages have it, see
    [Which pages may use the service](security.md#which-pages-may-use-the-service). A refusal is a 403 with `{error}`.

| Endpoint | Purpose |
|---|---|
| `GET /api/apps` | Installed apps (with `removable`), config, usage, version |
| `POST /api/launch` `{id, params}` | Launch an app. Optional `fromFind` or `fromSwitch` requests recheck availability and discard launch parameters. |
| `GET /api/switch`, `POST /api/switch/open` | Earlier destinations and explicit overlay launch. The launcher checks `switchAvailable` in the apps reply. |
| `GET /api/phone`, `POST /api/phone` | The paired devices and manager actions. `op` is `pair`, `approve` with the matching `confirmation`, `device` with an `id` and new `permissions` or `term` (`session`, `week`, `month`), `revoke` with an `id`, `cancel` or `off`. While a change could not be saved every answer has `unsaved: true` and an `error`; the next request tries again. The first three require Manager in front. Keep the returned invitation private. |
| `GET /api/phone/wait` | One pending request per paired surface (Home by default, or `?surface=switch`). Active sessions set `phoneRemote` in the apps and Switch replies. |
| `GET /api/native`, `GET /api/native/profile`, `POST /api/native/profile` `{profile, base, prefer, seen}`, `GET /api/native/wait`, `GET /api/native/copies`, `GET /api/native/copies?id=<id>`, `POST /api/native/copies` `{id}`, `GET /api/native/picture/<id>`, `POST /api/native/guest` `{show}`, `POST /api/native/masks` `{view}` | For the native Home only: what this service offers it (`protocols: {from, to}`, the ones it speaks; `version` and `build`; `can`, the features by name, without the parts that are missing; `copies`, how many earlier settings there are, and `guest`, whether there is a guest Wi-Fi, both apart from the settings and their `revision`; with `?folder=1`, which Home adds when it cannot write beside its program, `folder`: whether the service has made it a folder there, `helper/nativefolder.js`; `guarded`, only while there are any, the identifiers of guest screens that still hold back the preview, and `details`, the same for the private details of the dashboard), the copy of its own settings (in `native/`, never in `config.json`), which joins them with changes from a paired device by comparing them with `base`, what Home's changes began with, and answers 409 with `conflicts` when both changed the same setting (`helper/native.js`), one held request that tells it why it was started, shows a preview from a paired device or says that newer settings are kept, the earlier settings (`helper/backup.js`: `copies`, null when the disk does not say, each with `at`, its time, 0 when the clock was not set yet; `unreadable`, how many are damaged; `now` and `up`, the time and how long the service runs; `revision`, the settings it keeps; with `id` only what going back to that one would change, `changes: [{key, count}]` or `{key, order}`, never what is in it, and 409 with `gone` or `unreadable`) the person's own pictures (`helper/gallery.js`) and the guest Wi-Fi while it is on the screen (`helper/guest.js`). With **Hide private details from phones** on, Home adds `?mask=none` or `?mask=<look>` to the held request, what it has heard last, and is told at once when that changes: `{mask: <look>}` when a device begins to look, `{mask: null}` when nobody does any more. `POST /api/native/masks` says that the details shown with the identifier `view` are no longer on the screen (`helper/masks.js`) |
| `GET /api/system` | Memory, swap, processor use and load, uptime, and the processes that use the most memory (the hidden System panel); where the TV has them, the chip's temperature, Wi-Fi signal and network speed, free storage, flash wear and the OLED panel's counters |
| `GET /api/oled` | The OLED panel's counters, read only: hours of use, hours until the next Pixel Refresher, cycles done, failures (`{}` on a TV without them) |
| `POST /api/power/off` | Switch the TV off completely (a cold start next time, no Wake-on-LAN), unlike the remote's standby |
| `POST /api/inputs/pin` `{id, on}` | Put an input on Home (`id`: its input app) or take it off; it is listed in `/api/apps` with `input` and `off` |
| `POST /api/uninstall` `{id}` | Uninstall an app with LG's own uninstall; only apps the TV marks removable, never the Homebrew Channel, `safeupdate`, `appupdateblocker` or CleanYourTV's own apps |
| `POST /api/lg-home`, `POST /api/manager/back-home` | LG's Home for now, without a restart (the launcher's **LG Home** button), and back to ours (the manager's **Back to CleanYourTV**) |
| `GET /api/vpn`, `POST /api/vpn` `{on, kill, server}`, `/api/vpn/pause-for` `{id, on}`, `/api/vpn/remove` `{id}`, `/api/vpn/pair`, `/api/vpn/pair/stop` | The VPN: its state (`none`, `off`, `starting`, `connected`, `waiting`, `paused`, `error`; `blocked` while the kill switch holds the traffic without a tunnel), the last handshake and traffic, switching it, the apps that pause it, and the page to add a server ([VPN](vpn.md)) |
| `GET /api/preload`, `POST /api/preload` `{id, enabled?, mode?, type?}` or `{id, reset: true}` | LG's preload policy (which apps it starts in the background): `{available, modes, types, apps: [{id, enabled, allowed, mode, type, memory, managed, saved, base, safe}]}`; `safe` apps (Home, the inputs, Live TV, ours) cannot be changed. A change is saved (`options.preloadPolicy`) and set again after each start and wake. `base` is what LG had set, or null when that is not known. `error`: nothing was changed; `note`: a reset without LG's value ([Debloat](debloat.md)) |
| `GET /api/zram`, `POST /api/zram` `{size}` | Compressed memory: `{available, on, size, stored, ram, other, memAvailable, setting, sizes}`; `size` 256, 512, 768, 1024 (MB) or 0 for off (`options.zram`) |
| `GET /api/trim`, `POST /api/trim` `{on}` or `{now: true}` | The weekly trim of the built-in storage: `{available, on, partitions, last, nextDue, running}`; `now` trims at once and adds `result` (`options.trim`) |
| `GET /api/inputs` | HDMI inputs and their state |
| `GET /api/presses`, `POST /api/presses` `{code, slot, id, app?}`, `{code, app, keep}`, `{undo: true}` | What taught buttons do when pressed twice (`double`) or held (`long`), also while one app, `hdmi` or `live` is in front; `keep` leaves the button to it. Replies list the buttons with notes on conflicts (`helper/presses.js`) |
| `POST /api/presses` `{try: true, front?, buttons?, presses?}`, then `{try: <id>, front?, code?, slot?, stop?}` every second | A test of the taught buttons: a press is only said, never carried out or kept. `front` pretends that an app, `hdmi` or `live` is open; `code` and `slot` stand for a press without the remote. Replies `{try: {id, blind, ready, left, last}}`, or `{try: null, ended}` once it is over: `stop`, `time` (a minute without a press), `gone` (not asked for four seconds) or `other` (begun somewhere else) |
| `POST /api/press` `{code}`, `{run}` | From `scripts/presskey.sh` and `appkey.sh`: such a button went down, or an action of a single press |
| `GET /api/native/widgets?kinds=forecast,...` | What the widgets of the native Home's dashboard show: `{widgets: {<kind>: {data, at, stale} \| {loading} \| {error} \| {missing}}, again}`, at once from memory; new data is read behind that (`helper/widgets.js`, sources in `helper/widgetsources.js`). With `&guard=new` or `&guard=<id>` the reply has a `guard`, an identifier, when private details may be shown; without one, and with `&guard=no`, Home hides them (`helper/masks.js`) |
| `GET /api/native/actions`, `POST /api/native/actions` `{id, confirmed, version}` | The named actions with their steps and the `version` of each definition (nothing is asked or sent for this), and one carried out: `{ok, done}` or `{error, done, step}`. One with `ask` is refused with `{error: 'confirm', action}` unless `confirmed` is `true`; `action` is what is kept now. `ask` is always on for a scene, a script and the screen off (`chosen` is what its maker chose), and these need the `version` the viewer saw. A version that is not the kept one is refused for every action. A Home from before versions sends none: it can run the others, and shows the list again for these. Closing the connection stops before the next step (`helper/actions.js`) |
| `GET /api/network`, `POST /api/network` `{vpn}` | The Network panel: `{link, name, online, vpn}`, without addresses; turns an existing VPN on or off (`helper/network.js`) |
| `GET /api/quick`, `POST /api/quick` `{picture\|sound\|sleep: value}`, `{sleep: "more"}`, `{screen: "off"}`, `{open: "quick"}` | Quick settings: LG's picture mode, sound mode and sleep timer with the values the TV offers (and when a timer set here ends); setting one, 20 more minutes, screen off, and showing the panel over the screen ([Launcher](launcher.md#quick-settings)) |
| `GET /api/running`, `POST /api/running/close` `{id}` or `{all: true}` | The running apps the launcher can close, and closing them (only listed apps; never Home or CleanYourTV's own apps) |
| `POST /api/notify` | Picture notification (on the network: `POST :8767/notify` with the token) |
| `GET /api/voice/status`, `POST /api/voice/install`, `/uninstall`, `/set`, `/listen`, `/ask`, `/forget`, `/ha-test`, `/ha-agents` | Optional voice function and AI chat |
| `GET /api/theme/list`, `POST /api/theme/set`, `/revert` | Themes for the home screen; see [Themes](themes.md) |
| `GET /api/live/status`, `/api/live/channels`, `/api/live/epg` | Live TV data |
| `POST /api/live/settings`, `/api/live/refresh`, `/api/live/reset` | Live TV setup |
| `GET /api/manager/status` | Versions, updates, options, hook state. `service.build` identifies the running process even after its files have changed. A stable release reports an empty string. |
| `GET /api/manager/removal` | What a removal would leave, only read: `{home, issue, apps, keepIssue, kinds: [{id, stays, there}], id}`. `id` is the same as long as the rest is; a request to remove sends it back. While a removal runs there is also `running: true`, `issue` says so and `id` is empty. `home` opens afterwards (`lg`, `classic`, `native`, `luma`, `live`, `other` or `unknown`), `apps` are the separate ones that stay. `issue` says why no removal can start now, `keepIssue` why the settings cannot be kept. `stays` is for the removal that keeps them, by the lists of `helper/retain.js`; `there` is `null` when it cannot be told. No values, names of devices or paths |
| `POST /api/manager/uninstall-keep` `{seen}` | Starts `uninstall.sh --keep-config`. `seen` is the `id` of the comparison above; when what is there has changed since, the answer is 409 and nothing starts. It is a request of its own so that a service from before it answers 404 instead of removing everything |
| `POST /api/manager/uninstall` `{seen}` | Starts `uninstall.sh`: everything goes. `seen` as above, but older manager apps do not send it and are not asked for it. With a `keep` other than `false` it is refused. Both answer 409 with the reason while a removal cannot start, also when one is running |
| `GET /api/version` | The service's version, and `build`, the commit it was made from, when the package has one. Both are those of the running process, also when its files were replaced meanwhile |
| `GET /api/tv` | What the service found out about this TV and the decisions that follow from it (Input key mode, notification window, tested firmware) |
| `GET /api/service` | The service's version, its Node.js version and which parts are running (a part that failed to load is listed with the reason) |

## Examples

```sh
# launch an app
curl -X POST localhost:8765/api/launch -d '{"id":"com.palm.app.settings"}'

# show a picture notification without a token (from the TV itself)
curl -X POST localhost:8765/api/notify -d '{"title":"Hello","text":"From a shell","seconds":8}'

# the service version and updates
curl -s localhost:8765/api/manager/status
```

See the pages for [Live TV](live-tv.md), [Picture notifications](notifications.md) and [Voice](voice.md) for their bodies.
