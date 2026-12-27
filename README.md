# Calm TV

![Rust](https://img.shields.io/badge/native_Home-Rust-b7410e) ![webOS](https://img.shields.io/badge/LG_webOS-5_and_newer-a50034) ![Licence](https://img.shields.io/badge/licence-MIT-3a7d44)

A calm, fast home screen for rooted LG webOS TVs: a quiet picture, a clock, and the few things you watch, one press away.

It comes in two forms that share the same designs, menus and service:

| | **Classic** | **Calm Native** |
|---|---|---|
| Written in | JavaScript, a web page | **Rust**, a program of its own (SDL2, OpenGL ES) |
| Status | What you install today | Experimental: in [`native/`](native/), built from the sources |
| Runs on | webOS 5 and newer | Tried on one TV with webOS 25 |
| Becomes Home with | The manager app, or Home Chooser | [Home Chooser](https://github.com/webosbrew/home-chooser) |

![Paysage, the default style](docs/screenshots/calm-home.jpg)

> [!NOTE]
> **LG's system files are not modified.** Classic takes over Home with a mount that exists only in RAM, so a reboot without the boot
> scripts brings LG's Home back. Everything is stored in `/media/developer/calmtv`, and the uninstall removes it.

## Calm Native, the Home in Rust

Classic is a web page, drawn by the TV's browser engine. Calm Native is one program that draws the screen itself:

- **All seven styles**, the dock, the app grid, the menus and the five languages of Classic, redrawn in Rust and compared with it picture by picture.
- **Quick to appear.** On a TV with webOS 25 the first picture came 268 to 300 ms after its start.
- **Its own copy of the settings.** It starts from Classic's and leaves them alone, so you can go back at any time.
- **More than Classic:** an optional dashboard with widgets, larger text and stronger contrast, named actions, own pictures, and
  buttons of the remote that do something else when pressed twice or held.

![Calm Native: this picture is drawn by the Rust program, with made-up apps](docs/screenshots/native-home.jpg)

It does not replace everything. The background service on the TV is still JavaScript (Node.js), and Live TV is a separate web app, because only a web
page gets the TV's video player.

**It is not released.** It was opened by hand on one TV; it has not been the chosen Home, started with the TV or been in daily use.
[What was seen on a TV](native/TRIAL.md#seen-on-a-real-tv) · [Build it](native/BUILD.md) · [What each Home has](docs/launcher.md#two-homes)

## What it does

**Seven styles**, switched at once in Customise › Style, with nothing to download:

| Style | |
|---|---|
| **Paysage** (default) | A lake at dusk, a thin clock on the water, one line of white logos; the focused one in a white pill. |
| **Verre** | Alpine peaks at blue hour and frosted-glass tiles; the focused tile grows and brightens. |
| **Éditorial** | Warm slate, a large serif clock, and the apps set as words, with no icons. |
| **Lin** | Warm linen, black type and paper cards. Bright in a dark room. |
| **Aurore** | A soft aurora that takes on the focused app's colour, a thin clock in the centre, glass pills. |
| **Calm** | Near-black, a large light clock and four dark cards lit in their app's colour. |
| **Original** | The first layout. |

![Verre, Éditorial, Lin, Aurore, Calm and Original](docs/screenshots/styles.jpg)

- **Your apps first.** The dock starts with the HDMI device that is on, your TV provider's app and YouTube, found by their names. Change it with the remote.
- **HDMI.** OK goes straight to the device that is on. With several, it asks once and remembers.
- **Switch and Find.** Go back to one of the last three things you had open, or search apps and inputs.
- **Quick settings** over whatever is playing: picture, sound, a sleep timer and screen off.
- **Remote buttons.** Give any app button to another app, an input or Quick settings.
- **Phone remote**, off by default: type and control the TV from a paired phone.
- **The time of day.** The scenes follow sunrise and sunset, worked out on the TV. An idle screen protects the OLED, and night mode dims Home.
- **Live TV from your own M3U playlist.** The project provides no channels and no playlists.
- **More, all optional:** weather, picture notifications, voice, a WireGuard VPN, and stopping LG's ads and telemetry.

Home's menus follow the TV's language: English, French, German, Dutch and Spanish. The manager app and the page on a paired phone are in
English only. The project has no server and no account, and collects no data.

## Before you install

- **The TV must be rooted** with the [Homebrew Channel](https://webosbrew.org) ([rootmy.tv](https://rootmy.tv), or the method for your
  firmware). Developer Mode alone is not enough. webOS 5 (2020) or newer.
- Turn on **SIMPLINK (HDMI-CEC)** in LG's settings: the HDMI card then shows the device's name and can wake it.

## Install

This installs Classic, the service and the manager app. Calm Native is not part of it.

On your computer, with your TV's address:

```sh
ssh root@192.168.1.50 'curl -fsSL https://raw.githubusercontent.com/vincentnicod/calm-tv/main/install.sh | CALMTV_BRANCH=main sh'
```

Then on the TV, open **Calm TV** in the app list and choose **Set up now**. It takes about a minute; on webOS 5 and 6 the screen blinks once. The
details are in [docs/install.md](docs/install.md).

## Updating

Every push to `main` runs every check (the tests under Node 8.12, the pages in Chromium 68 and 79, the engines of older TVs) and, if they
pass, publishes a pre-release named `test-main`. The manager app on the TV offers it under **Launcher** and **Service**.

## Going back

| To | How |
|---|---|
| LG's Home | Manager app › **Calm TV as Home** off, or `sh /media/developer/calmtv/undo-home.sh` |
| LG's Home for a moment | Customise › **LG Home** (**Home** with Home Chooser) in the launcher; back with the manager's **Back to Calm TV** or a restart |
| The original layout | Customise › **Style** › **Original** |
| Nothing at all | Manager app › **Uninstall** |

A failed boot: the Homebrew Channel's failsafe mode skips all boot scripts; reboot again.

## Checks

```sh
node tools/test.js              # the tests (sh tools/check.sh also runs them under Node 8.12 and checks the built pages)
node tools/lint.js              # types, lint, the pages as ES5, formatting (npm ci once)
node tools/calm-check.mjs       # the launcher in a browser, with the remote's keys
node tools/render-calm.mjs      # screenshots of every screen (--theme <id>)
python3 ipk/build.py            # the package and the launcher bundle, in dist/
```

Calm Native is in `native/` (Rust; its checks run with `cd native && . ./env.sh && sh check.sh`). Classic's sources are in `app/src` (built into `app/index.html` by `node tools/build-pages.js`); the styles are in `helper/theme.js`;
the backgrounds are painted by `design/scenes/bake.mjs`. [AGENTS.md](AGENTS.md) is the map of the code.

## Licence

MIT. See [LICENSE](LICENSE). The package also contains third-party files, listed with their licences in [THIRD-PARTY.md](THIRD-PARTY.md),
including the typefaces (SIL Open Font License).

Classic began from an earlier MIT project and still uses parts of it: [THIRD-PARTY.md](THIRD-PARTY.md) names it and says which. Calm Native
is new code.

Calm TV is an independent project: it is not affiliated with, endorsed by or supported by LG Electronics. LG and webOS are trademarks of LG
Electronics. This modifies a running TV with root access; use it at your own risk.
