# Service API

The service runs as root on `127.0.0.1:8765` and answers JSON. It is what the launcher, the manager and the other apps use, and
you can call it from a shell on the TV (for example over SSH).

!!! note "Who may call it"
    Requests from web pages with an `http(s)` origin are refused, so a page opened in the TV's browser cannot drive the service.
    Local apps and scripts (no `Origin` header) are accepted.

| Endpoint | Purpose |
|---|---|
| `GET /api/apps` | Installed apps (with `removable`), config, usage, version |
| `POST /api/launch` `{id, params}` | Launch an app. Optional `fromFind` or `fromSwitch` requests recheck availability and discard launch parameters. |
| `GET /api/switch`, `POST /api/switch/open` | Earlier destinations and explicit overlay launch. The launcher checks `switchAvailable` in the apps reply. |
| `GET /api/phone`, `POST /api/phone` | Session state and manager actions (`op` is `pair`, `approve` with the matching `confirmation`, `cancel` or `off`). Pairing requires Manager in front. Keep the returned invitation private. |
| `GET /api/phone/wait` | One pending request per paired surface (Home by default, or `?surface=switch`). Active sessions set `phoneRemote` in the apps and Switch replies. |
| `GET /api/system` | Memory, swap, processor use and load, uptime, and the processes that use the most memory (the hidden System panel); where the TV has them, the chip's temperature, Wi-Fi signal and network speed, free storage, flash wear and the OLED panel's counters |
| `GET /api/oled` | The OLED panel's counters, read only: hours of use, hours until the next Pixel Refresher, cycles done, failures (`{}` on a TV without them) |
| `POST /api/power/off` | Switch the TV off completely (a cold start next time, no Wake-on-LAN), unlike the remote's standby |
| `POST /api/inputs/pin` `{id, on}` | Put an input on Home (`id`: its input app) or take it off; it is listed in `/api/apps` with `input` and `off` |
| `POST /api/uninstall` `{id}` | Uninstall an app with LG's own uninstall; only apps the TV marks removable, never the Homebrew Channel, `safeupdate`, `appupdateblocker` or CleanYourTV's own apps |
| `POST /api/lg-home`, `POST /api/manager/back-home` | LG's Home for now, without a restart (the launcher's **LG Home** button), and back to ours (the manager's **Back to CleanYourTV**) |
| `GET /api/vpn`, `POST /api/vpn` `{on, kill, server}`, `/api/vpn/pause-for` `{id, on}`, `/api/vpn/remove` `{id}`, `/api/vpn/pair`, `/api/vpn/pair/stop` | The VPN: its state (`none`, `off`, `starting`, `connected`, `waiting`, `paused`, `error`; `blocked` while the kill switch holds the traffic without a tunnel), the last handshake and traffic, switching it, the apps that pause it, and the page to add a server ([VPN](vpn.md)) |
| `GET /api/preload`, `POST /api/preload` `{id, enabled?, mode?, type?}` or `{id, reset: true}` | LG's preload policy (which apps it starts in the background): `{available, modes, types, apps: [{id, enabled, allowed, mode, type, memory, managed, saved, base, safe}]}`; `safe` apps (Home, the inputs, Live TV, ours) cannot be changed. A change is saved (`options.preloadPolicy`) and set again after each start and wake ([Debloat](debloat.md)) |
| `GET /api/zram`, `POST /api/zram` `{size}` | Compressed memory: `{available, on, size, stored, ram, other, memAvailable, setting, sizes}`; `size` 256, 512, 768, 1024 (MB) or 0 for off (`options.zram`) |
| `GET /api/trim`, `POST /api/trim` `{on}` or `{now: true}` | The weekly trim of the built-in storage: `{available, on, partitions, last, nextDue, running}`; `now` trims at once and adds `result` (`options.trim`) |
| `GET /api/inputs` | HDMI inputs and their state |
| `GET /api/quick`, `POST /api/quick` `{picture\|sound\|sleep: value}`, `{sleep: "more"}`, `{screen: "off"}`, `{open: "quick"}` | Quick settings: LG's picture mode, sound mode and sleep timer with the values the TV offers (and when a timer set here ends); setting one, 20 more minutes, screen off, and showing the panel over the screen ([Launcher](launcher.md#quick-settings)) |
| `GET /api/running`, `POST /api/running/close` `{id}` or `{all: true}` | The running apps the launcher can close, and closing them (only listed apps; never Home or CleanYourTV's own apps) |
| `POST /api/notify` | Picture notification (on the network: `POST :8767/notify` with the token) |
| `GET /api/voice/status`, `POST /api/voice/install`, `/uninstall`, `/set`, `/listen`, `/ask`, `/forget`, `/ha-test`, `/ha-agents` | Optional voice function and AI chat |
| `GET /api/theme/list`, `POST /api/theme/set`, `/revert` | Themes for the home screen; see [Themes](themes.md) |
| `GET /api/live/status`, `/api/live/channels`, `/api/live/epg` | Live TV data |
| `POST /api/live/settings`, `/api/live/refresh`, `/api/live/reset` | Live TV setup |
| `GET /api/manager/status` | Versions, updates, options, hook state |
| `GET /api/version` | The service's version |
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
