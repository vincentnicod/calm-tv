# The manager app

**Calm TV** in LG's app list sets up, updates and removes everything. The left side of the screen explains the focused row.

![Manager app](screenshots/manager.jpg)

| Row | Function |
|---|---|
| Back to Calm TV | Only while LG's Home is showing for now (the launcher's **LG Home** button): puts the launcher back as Home without a restart. |
| Home Assistant | Its address and token, a test of the connection, and the **At home** panel. See [Home Assistant](home-assistant.md). |
| Phone remote | Pair a phone to control Calm over the private network or revoke access. See [Phone remote](security.md#phone-remote). |
| Launcher, Service | Installed version; offers an update when the latest release is newer. |
| The last update failed | Only after one that did: which, and why. The previous version is running. |
| Restart to finish the update | Only with the native Home, when new files of the service are in place and the earlier one is still running. |
| Home needs other versions | Only when the installed native Home was made for another service or Live TV. |
| Home and the service do not fit | Only when the two do not understand each other. Apps and inputs still open; Home keeps its settings itself. |
| Home has parts of another build | Only for test builds: the versions are right, but the packages were not built together. |
| Home does not say what it needs | Only when its list of matching parts is missing, damaged or newer than the service can read. |
| What is new | The notes of the version on offer, or of the one installed last. |
| Tell me about updates | Off, every week or every day: one card on Home for each new version. Nothing is installed by itself. |
| Check for updates | Asks GitHub for the latest release. |
| Update channel | Follow the stable releases or a [test build](managing.md#test-builds). |
| Go back to launcher | Appears after a launcher update. |
| Calm TV as Home | Choose LG's Home or ours. The TV restarts. |
| Theme | Choose a theme (with its screenshot and description) from the list on GitHub; **Theme options** has the accent colour and going back. See [Themes](themes.md). |
| Live TV | **Show Live TV** (off hides it in the launcher and Inputs list and leaves the Guide button to LG), the **Playlist** (your provider's login or an M3U address, and the categories to keep, from your phone with a QR code), **Refresh playlist and guide**, **Learn the Guide key**, **Clear recent channels** and **Remove the playlist**. See [Live TV](live-tv.md). |
| Input key | The takeover switch, **Learn the Input key**, **Input key shows** (the Inputs list over the running app, ready in the background or started when pressed, or the launcher's own list) and the optional **Learn the Home key**. See [The Input key](input-key.md). |
| Voice | Optional. Installs the speech recogniser (about 80 MB), learns the voice button, tries it, sets where the text goes. See [Voice](voice.md). |
| Network notifications | Switch, address, token (also as a QR code for a phone) and an example for sending [picture notifications](notifications.md) from other devices. |
| Memory and ads | The [debloat](debloat.md) switch, **Apps kept ready** (which apps LG starts in the background), **Compressed memory** and the **Weekly storage trim** with **Trim now**. See [Debloat](debloat.md#memory-apps-kept-ready-compressed-memory-storage-trim). |
| Share log | A QR code that opens a masked diagnostic report on a phone, with a **Copy** button. |
| Uninstall | Shows first what stays and what goes, and which Home opens afterwards. Then choose **Keep my settings** or **Remove everything** and confirm; **Back** and **Cancel** are first, and looking changes nothing. If something of it changes before you confirm, it is shown again and nothing starts. Either way the service, this app and the two small apps that came with it go, and the TV restarts. Classic, the native Home, Live TV and Home Chooser are apps of their own and stay. It does not start while the chosen Home cannot be found. See [Uninstalling](managing.md#uninstalling). |

## When the service is not running

The manager works without the service for two things: checking for a newer package and installing it, so a broken service can
be repaired from the TV. It follows the same **Update channel** as the service: on a test channel it offers that test build's package.
**Set up now** starts from the options that are already saved (Input key, Debloat), so setting up again does not switch them back
on.

## Share log

**Share log** opens a short-lived page on your local network (port 8768 or higher, a random address, ten minutes). Scan the
QR code with a phone on the same network. It works even when the service is not running, so it can also report a failed setup.

The report is **masked**: addresses, MAC addresses and URL paths are replaced, logins in addresses and the values of `token`, `key`,
`password`, `pass`, `user`, `secret`, `apikey` and the like are removed. It holds the TV model and firmware, the versions, LG's stock Home app, the mounts and
boot scripts, whether our apps are registered, your options, the remote key codes seen by the input hook, the service status, the
setup log, the last lines of the service log and the input hook log. Attach it to bug reports.
