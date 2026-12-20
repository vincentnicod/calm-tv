# Security

## What this changes on a TV

CleanYourTV runs a service **as root** on a rooted TV. It listens on `127.0.0.1:8765` only. A few short-lived pages open on the
local network on request, and an optional notification endpoint is off by default.

| Port | What | When it is open |
|---|---|---|
| 8765 (`127.0.0.1` only) | The service API | Always; see [Service API](api.md) |
| 8766 | Live TV pairing page | While you set up Live TV: a 6-digit code shown on the TV, ten minutes |
| 8767 | Network notifications | Only when you switch it on in the manager app; needs a token |
| 8768 and up | Share-log page | Ten minutes, at a random address, with a masked report |
| 8769 | Voice setup page | Ten minutes, at a random 128-bit address, closed after saving |
| 8770 | VPN setup page | While you add a VPN server: a 6-digit code shown on the TV, ten minutes, closed after five wrong codes ([VPN](vpn.md)) |
| 8771 (HTTPS) | Phone remote | Only during an invitation or a paired session, on one private IPv4 interface |

What the setup changes on the TV is listed in [What it changes on the TV](tv-changes.md).

## Phone remote

Choose **Manager → Phone remote → Pair a phone** on a trusted private network. Scan with the iPhone Camera. Anyone who sees the QR can use it once within two minutes. Back cancels an unused code. No pairing codes belong in reports or screenshots.

The service creates a temporary certificate at pairing time using OpenSSL. Safari may warn that the certificate is untrusted. **Verify its SHA-256 fingerprint against the TV before pairing. Cancel if you cannot verify it.** A TV without the utility or a usable certificate cannot start pairing. An administrator may provision a unique certificate for the TV address and its matching private key under the service data directory in `phone-tls/cert.pem` and `phone-tls/key.pem`. The key must be private to the owner. There is no plain HTTP fallback.

Tap **Pair this phone**. Match the code on both screens and press **OK on the TV remote**. Press Back if the codes differ. The phone cannot see favourites or send commands before approval. After approval, tap **Home** on the phone. One phone can navigate Calm Home, Switch and Find, open eligible dock apps and send search text. Typing displays text on the TV. Confirm a match with OK or **Open first result**. The remote cannot type within streaming apps or operate the manager. It has no general interface to the webOS service bus.

The session uses a Secure, HttpOnly cookie and lasts up to eight hours. Choose **Turn off and revoke access** to disconnect immediately. Restarting the service also clears access. Do not forward the port.

## Network notifications

Off until switched on in the manager app. It then listens on port 8767 for `POST /notify` with `Authorization: Bearer <token>`
(a random 192-bit token kept in `config.json`, readable by root only). It exposes only the notification call. Wrong tokens lock
an address out for ten minutes, requests are limited to 20 a minute and 32 KB, and an optional `allow` list restricts addresses.
It is plain HTTP: the token can be read by anyone who can watch the traffic on your network.

**Show as QR code** in the manager makes the same port serve one more page, `GET /t/<24 random characters>`, for ten minutes: it shows the address and the
token so a phone can copy them. The address is created when the code is shown (96 bits of randomness), follows the same allow list, and stops
working after ten minutes, when notifications are switched off or the service restarts. Anyone who sees the code on the screen, or can read
the traffic, can read the token while it is open; **New token** replaces it.

## Themes

The manager downloads the theme list, screenshots, theme files and wallpapers from `raw.githubusercontent.com` (the `main` branch of this
repository) over HTTPS, when you open **Theme** or choose a theme. They are data only: the service checks every value against its list,
limits the sizes (theme 32 KB, wallpaper 1.5 MB, screenshot 600 KB), checks that images are images and refuses anything else. There is
no script or CSS in a theme. Anything merged into `main` becomes available to every TV, which is the same trust you place in the
releases of this repository; there is no signature.

## Weather

Off until you turn it on in the launcher (Customise > Weather). Then the service asks [Open-Meteo](https://open-meteo.com) for the
current temperature and sky of your city, at most every 15 minutes: the request carries the city's coordinates and, like any request,
the TV's public address. No account and no key; nothing else about the TV is sent. Customise > Weather > Off stops it. Choosing the
city (Customise > City) sends nothing: sunrise and sunset are worked out on the TV.

## Quick settings

The panel changes LG's own picture mode, sound mode and sleep timer through LG's settings service, and only to a value the TV itself
lists, when you choose it; **Turn off** turns the screen off. Nothing goes on the network. After **Turn off** the service reads the
input hook's log of button presses, only to turn the screen on again at the next button, and stops at that button, at the power button
or after six hours.

## Voice

Optional and off by default. Installing it downloads files over HTTPS from PyPI, Ubuntu's archive and Moonshine's model server;
each file is checked against a SHA-256 value written in the code, and a mismatch stops the install. The recogniser is a 64-bit
program started by the root service with its own copy of the C library; it reads audio from a pipe and prints text.

- Audio from the remote's microphone is held in memory only while recognising.
- Only the recognised text is sent, and only to the address you set (plain `http://` is possible: the token is then visible on
  your network) and, if you switch on AI chat, to `openrouter.ai` over HTTPS with your OpenRouter key and the model you chose.
  OpenRouter and that model's provider see the text.
- The phone setup page is a short-lived page on the local network (port 8769, a random 128-bit address, ten minutes, closed after
  saving, plain HTTP: the key is visible on the network while it is typed).
- With Home Assistant set up, the recognised text goes to the address you set, with your long-lived access token (plain `http://` is
  possible: the token is then visible on your network; a self-signed certificate is accepted only when you switch that on).
- The keys and the token are kept in `config.json` (readable by root only) and are never returned by the service.
- Pausing LG's voice assistant sends it SIGSTOP; nothing of LG's is modified.

## Trust

Everything it installs comes from this repository's GitHub releases and runs as root. Releases carry a SHA-256 file, which
detects corruption but **not a compromised repository**. Download only from the release page of this repository.

## Test builds

The manager's **Update channel** can follow a test build: a pre-release named `test-<branch>` that GitHub Actions publishes for
each branch push. It is opt-in and off by default; the stable updater only reads the latest non-pre-release. A test build is
downloaded over HTTPS from the repository the TV already updates from and checked against the `.sha256` file in the same release,
so the check protects against a damaged download, not against someone who can publish to the repository (the same is true of
stable releases, which are not signed yet). The tag name is checked (`test-` and lower-case letters, digits and hyphens) and the
files must be the package and launcher names the updater already expects.

## Limits to know about

- Any app on the TV can already run root commands through the Homebrew Channel; apps are not a security boundary on a rooted TV.
- `/media/developer` is world-writable on webOS. The setup removes group and other write access from this project's files and
  keeps the playlist and settings files owner-only, but the parent folder remains writable.
- The service API refuses requests from web pages (any `http(s)` origin); local apps and scripts are accepted.

!!! tip "Move from telnet to SSH"
    A rooted TV often has an unauthenticated telnet server open on the local network. Turn telnet off and SSH on in the
    Homebrew Channel's settings.

## Reporting

Open a private security advisory on the [GitHub repository](https://github.com/vincentnicod/calm-tv/security/advisories),
or an issue that does not include exploit details.
