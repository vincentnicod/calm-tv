# Security

## What this changes on a TV

Calm TV runs a service **as root** on a rooted TV. It listens on `127.0.0.1:8765` only. A few short-lived pages open on the
local network on request, and an optional notification endpoint is off by default.

| Port | What | When it is open |
|---|---|---|
| 8765 (`127.0.0.1` only) | The service API | Always; see [Service API](api.md) |
| 8766 | Live TV setup page | While you set up Live TV: a 6-digit code shown on the TV, ten minutes (longer while the phone uses it, half an hour at most), closed after five wrong codes. It answers only when it is addressed by the TV's IP address, so a web site cannot reach it through the phone's browser. Plain HTTP: the login typed there can be read by someone watching your home network at that moment. The page never shows the saved password |
| 8767 | Network notifications | Only when you switch it on in the manager app; needs a token |
| 8768 and up | Share-log page | Ten minutes, at a random address, with a masked report |
| 8769 | Voice setup page | Ten minutes, at a random 128-bit address, closed after saving |
| 8770 | VPN setup page | While you add a VPN server: a 6-digit code shown on the TV, ten minutes, closed after five wrong codes ([VPN](vpn.md)) |
| 8771 (HTTPS) | Phone remote | Only during an invitation or while a device has access, on one private IPv4 interface |

What the setup changes on the TV is listed in [What it changes on the TV](tv-changes.md).

## Phone remote

Choose **Manager → Phone remote → Pair a phone** on a trusted private network. Scan with the iPhone Camera. Anyone who sees the QR can use it once within two minutes. Back cancels an unused code. No pairing codes belong in reports or screenshots.

The service creates a temporary certificate at pairing time using OpenSSL. Safari may warn that the certificate is untrusted. **Verify its SHA-256 fingerprint against the TV before pairing. Cancel if you cannot verify it.** A TV without the utility or a usable certificate cannot start pairing. An administrator may provision a unique certificate for the TV address and its matching private key under the service data directory in `phone-tls/cert.pem` and `phone-tls/key.pem`. The key must be private to the owner. There is no plain HTTP fallback.

Tap **Pair this phone**. Match the code on both screens and press **OK on the TV remote**. Press Back if the codes differ. The phone cannot see favourites or send commands before approval. After approval, tap **Home** on the phone. A new device can navigate Calm Home, Switch and Find, open eligible dock apps and send search text. Typing displays text on the TV. Confirm a match with OK or **Open first result**. The remote cannot type within streaming apps or operate the manager. It has no general interface to the webOS service bus.

The owner can also allow volume, playback, inputs and power. Volume and playback buttons go through LG's own network remote service on the TV, the one LG's phone app uses. The service presses only a fixed list of buttons. Turning the TV off needs a second tap. Inputs are limited to the connected HDMI devices Home shows.

Two more permissions reach further and are allowed one by one. **Control every app** sends the buttons of the remote to whatever is in front. It never works in the manager app or the Homebrew Channel, where a device could otherwise give itself more. **See a picture of the screen** gives a small picture, at most one every two seconds for all devices together, only while the page asks. The TV shows a notice when a device starts to look. There is no picture while the manager, settings, an account page or a setup code is on screen, or while the screen is off. The TV itself leaves protected films out, they stay black. A picture is deleted as soon as it is read and is never kept or logged. If the service stops at that moment, it deletes the picture when it starts again.

**Edit the Home settings** covers what Customise on the TV can change in the native Home, plus Live TV and the remote buttons already taught on the TV. The service checks every value, and a new top button can only start an app without parameters. Nothing is kept before **Save**. Tokens, keys and the options that change the TV are never shown or accepted. When the TV and a device change the same setting, the device is asked which one to keep.

A device with this permission can also save the settings as a file and read one back. The file never contains Live TV sources, VPN keys, voice keys or the access of paired devices, and it says so itself. It has a version and a checksum: damaged files, files of another program and files from a newer version are refused, and nothing changes. Reading a file only fills the page. It takes effect with **Save**. Before that the TV keeps a copy of the present settings (`native/copies`, the five newest, for root only). **Go back** on the device or **Customise → Earlier settings** on the TV brings one back.

Before changing Live TV, buttons or press rules, or restoring earlier settings, the service saves and checks a fresh copy. If that fails, the edit stops. If a later step fails, the service tries to undo the changes. The editor identifies any groups still changed and the copy to restore. After a power cut during Save, reopen the editor and check the settings. If only part of the edit survived, use **Go back** to restore the copy from just before the edit, then try again.

The same permission lets a device add pictures of your own behind Home. The page crops a picture and draws it again, and the service keeps only the parts of the JPEG needed to draw it, so the place, date, camera and any text in a photo are gone. At most 12 pictures stay on the TV (`native/pictures`, for root only). They are never in a settings file and never sent anywhere else.

It also covers the **guest Wi-Fi**, which is off until someone enters a network. The password is kept in `native/guest.json`, for root only. It is not in the settings, their files or copies, or the log, and it is never sent back to a device. Home shows the network as a code to scan under **Customise → Guest Wi-Fi**, with the password hidden until OK is pressed. The code disappears after two minutes, with any other button, or when another app opens. While it is on the screen, paired devices get no picture of the screen. Anyone who can see the TV can join, so use a separate guest network.

Home draws these labels without caching them and blocks diagnostic screenshots of the guest screen. The service records a random screen identifier in `native/guest-view` before returning the credentials to Home. This marker contains no Wi-Fi details. It keeps phone previews blocked after a service restart until the matching dismissal and three more seconds. The end of those seconds is not a time of day, so setting the clock does not change it. If the service cannot tell how many have passed, it waits all three again. Home sends the dismissal only after it has drawn another picture. If another app opens over the code, the preview stays off until you return to Home, because the code can still be visible beneath a panel that covers only part of the screen. Several identifiers can be waiting, and each needs its own dismissal, so an older Home cannot end the protection of a newer one. If Home crashed or a dismissal was lost, the next Home that starts or returns reads which ones are waiting and ends those it does not show. A new start of the TV ends them too. After going back to an older service or Home, the preview can stay off for longer; showing and closing the code once, or restarting the TV, ends that. A capture is discarded if the foreground app changes, a guest code appears, the phone loses permission or the screen state cannot be verified.

The native Home's dashboard can show your calendar. **Customise → Dashboard → Hide private details from phones** hides its titles on the TV while a paired device looks at the screen. It is off by default and can only be changed on the TV: a paired device neither sees nor changes it, and earlier settings do not bring another value back. With it on:

| Widget | Hidden | Still to be seen |
|---|---|---|
| Calendar | Every title, also when only **Busy** is shown | The day and the time, so that something is planned |

Places, descriptions, people and account names of a calendar never reach Home, with or without this setting. A bar of a fixed length takes the place of what is hidden, so nothing moves and its length says nothing. While a device looks, Home says **A paired device sees this screen**. The details come back about six seconds after the last device has stopped, lost its connection or lost its permission.

The order is always the same: a device asks, the service tells Home, Home draws without the details, and only when that is on the screen and three more seconds have passed is there a picture. Until then the device is told that something private is on the screen. The service uses the same protection as for the guest Wi-Fi, with a list of its own in `native/dashboard-view`, so the guest code stays protected whatever this setting is. Home shows details only while it has an identifier from that list. If Home does not answer, was restarted or is too old to know the setting, there is no picture. If the identifier cannot be written, for example because the storage is full, the details stay hidden. If you open another app straight from the dashboard while details are on it, there is no picture until you return to Home.

The setting covers this widget only. The network's name and favourite channels stay visible, and so does any other app when it is open.

Up to six devices can have access. **Manager → Phone remote** lists them with plain names such as "iPhone 2". Choose one to allow or refuse each permission, to give it 8 hours, 7 days or 30 days, or to revoke it. New permissions can only be given there, on the TV. The service checks every request against them, whatever the page on the device shows.

A device is recognised by a random token in a Secure, HttpOnly cookie. The service keeps only its SHA-256. Access for eight hours lives in memory and ends with the service. Access for 7 or 30 days is kept in `phone/` in the service's folder, for root only, with the certificate the device has already accepted. The port opens again about 20 seconds after a restart. Taking access away counts at once. When the TV cannot save that, **Phone remote** in the manager says so each time it is opened and offers **Try again**, and the TV tries by itself every 30 seconds: until it is saved, a restart can bring the access back. If the TV gets another address, pair again. A TV that starts without a network can have a clock from 1970. Until the clock is right, devices with longer access are kept but not let in.

**Revoke access** disconnects one device and **Turn off and revoke access** all of them, at once. The log names devices, permissions and refusals. It never holds a token, a code, an address or what was typed. Do not forward the port. When the TV cannot save a change of access, it counts at once, the manager says that it was not saved, and the TV tries again: until then a restart would undo it.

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

## Dashboard

The dashboard starts off. Home only requests widget data while the dashboard is open. Closing it or switching apps cancels pending requests and clears private results from Home. Changing the widget list or revoking a calendar also invalidates earlier replies. The widget picker clears private results while it covers the dashboard. A screen with private widgets is excluded from Home’s diagnostic screenshots and label cache.

**Home** uses a private reply for at most 90 seconds from the start of the request, or less if the service says it expires sooner. With an older service that gives no expiry time the limit is 60 seconds. If a refresh fails, Home drops the private results. The public weather forecast can still be shown offline with a stale indicator.

**The service** keeps private results in memory to avoid fetching the same data on every visit. Removing a widget from the saved selection clears its private result. Maximum retention after a successful fetch is listed below.

| Source | Service retention | Storage |
|---|---|---|
| Network and TV health | 5 minutes | Memory |
| Live TV favourites | 30 minutes | Memory |
| Calendar events | 24 hours | Memory |
| Public forecast from Open-Meteo | 24 hours of offline use | Local forecast cache in `native/widgets-cache.json` |

**Calendar** stays off until a paired device with permission to edit Home settings supplies an ICS address. Anyone with that address can read the calendar. The service keeps it in `native/calendar.json` with access restricted to root. The address stays out of the phone’s replies and settings backups. Logs show only the server name. While the widget is in use the service fetches the calendar over HTTPS at most once every 15 minutes. **Only when something is planned** hides titles from Home. Events marked private always hide their titles. Other titles may be visible to people in the room and paired devices with screen preview permission.

The network and health widgets show the name of the Wi-Fi network and figures from the TV. They send no data outside the TV.

## Updates

Nothing is downloaded or installed until you choose an update in the manager. With **Tell me about updates** (off by default) the service
asks GitHub for the latest release once a day or a week, no earlier than ten minutes after it started; like any request this shows GitHub the
TV's public address. Each file is checked against its SHA-256, and the package's own name and version are read before the TV is asked to
install it. The notes of a version are shown as plain text without links.

## Named actions

They can only be made or changed on a paired device that may change Home's settings; Home sends the id of one, never its steps. A step is one
of a fixed list: there is no command, no address and no service of Home Assistant other than turning on a scene or a script. Those use the
address and token entered for Home Assistant, which never leave the service. What a script does is up to your Home Assistant, so an action with one
asks on the TV first unless its maker chose **Run at once**. That choice is made on the paired device and counts for every step. Whoever holds the
remote can press a button that runs an action. A yes is for the steps that were on the screen: Home and the panel send their version, and the service
compares it before the first step. A button knows only the id of its action. The list of scenes is read only when an action is edited. The log
has the kind of a step that failed, not its name.

## Home Assistant

Off until an address and a token are entered. The **At home** panel reaches only what was chosen on a paired device that may change Home's
settings, eight things at most, and only lights, switches, fans, heating, blinds, speakers, scenes, scripts and sensors. The service refuses every other
kind, also when it is written into the settings by hand: locks, alarms, cameras and people cannot be read or changed. Home Assistant has
blinds, garage doors and gates in one group (`cover`). Only an awning, a blind, a curtain, a shade or a shutter is taken. The service asks for
the type when it is chosen, each time it is shown and right before it moves, and one without a type stays out. What a speaker plays is not told. For each kind there
is a fixed list of requests: on, off, stop, a brightness, a position, a volume, a temperature within the limits of the heating, running a scene, and running a script after
a second OK. The panel has no password, so whoever holds the remote can use it.

The address and the token never leave the service, neither to a page nor into the log or Share log. The names of the things you chose are in
`config.json`, for root only. The log has the kind of a thing that changed, not its name.

## Quick settings

The panel changes LG's own picture mode, sound mode and sleep timer through LG's settings service, and only to a value the TV itself
lists, when you choose it; **Turn off** turns the screen off. Nothing goes on the network. After **Turn off** the service reads the
input hook's log of button presses, only to turn the screen on again at the next button, and stops at that button, at the power button
or after six hours.

The **Network** panel asks LG's connection manager how the TV is connected, only while the panel is open. It shows the name of the Wi-Fi
network and whether there is internet. No address of the TV or the router leaves the service.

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

## Which pages may use the service

The service can do everything on the TV, so a web page opened in the TV's browser must not reach it. It looks at three things.

| What | When | Refused with 403 |
|---|---|---|
| The name it was called by (`Host`) | Always | Everything but `127.0.0.1` and `localhost`, with its own port or none. So a web page cannot reach it under a name of its own that leads to the TV |
| The origin | Always | Every `http(s)` page, and local apps that say another name than ours (webOS 6) |
| A key, for the origin `null` | Only when the points below hold | A page without the key |

Our own pages are local files, and the browser gives them the origin `null`. A **sandboxed frame** in any web page has the same one. To
tell them apart, the service makes a random key on this TV. It writes a small `key.js` beside each installed page of ours and one line at the
top of the page that loads it. A page without the key is refused only when all of this holds:

- Every installed page of ours has the line and the present key, and had them already before the TV was last restarted. Waking up from
  standby, also with Quick Start+, is no restart.
- The key has arrived from the manager, and from the launcher where Classic is the Home. So open the manager once after a restart.
- The file that switches the check off is not there.

**Otherwise a sandboxed frame can still use the service**, as in all versions before this check. That is so after the first start of a
version with it, and after each update of the launcher, the manager package or Live TV, until the TV restarts. It stays so on a TV where
the key does not work or cannot be written. The log of the service says `pages: the key is in 4 of 4` when it has changed them.

What the check does not do:

- Another **app installed on the TV** can read the key, and any program on the TV can ask without one.
- The icons of apps (`/icon/`) stay readable for such a frame, because a page asks for pictures without the key.
- A web page can still load an address of the service as a picture without seeing the answer. Such requests change no setting.

If Home or the manager does not reach the service after a restart, switch the check off over SSH. It works at once and stays off:

```sh
ssh root@<tv-ip> touch /media/developer/calmtv/page-key-off
```

Delete the file to switch it on again. The key is in `page-key.json` in the same folder, for root only. It is in no address, log, report,
copy of the settings or reply. An uninstall removes it, also when the settings stay. A Live TV or Classic app that you keep still has its
line and a `key.js` that opens nothing any more.

## Limits to know about

- Any app on the TV can already run root commands through the Homebrew Channel; apps are not a security boundary on a rooted TV.
- `/media/developer` is world-writable on webOS. The setup removes group and other write access from this project's files and
  keeps the playlist and settings files owner-only, but the parent folder remains writable.
- Programs on the TV and other installed apps can use the service, see
  [Which pages may use the service](#which-pages-may-use-the-service).

!!! tip "Move from telnet to SSH"
    A rooted TV often has an unauthenticated telnet server open on the local network. Turn telnet off and SSH on in the
    Homebrew Channel's settings.

## Reporting

Open a private security advisory on the [GitHub repository](https://github.com/vincentnicod/calm-tv/security/advisories),
or an issue that does not include exploit details.
