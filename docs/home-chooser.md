# Calm as a standalone Home app

This branch supports an existing Calm installation with a working manager and helper, plus [Home Chooser](https://github.com/webosbrew/home-chooser). Use the same layout, themes, app list and saved configuration as the original launcher. The separate web app has its own browser storage. App-local details such as the most recent HDMI port, keyboard layout and last Live TV channel may start fresh.

## Preparing a matched build

Run the normal checks and build the pages before packaging. The additional switch emits a separate app alongside the usual manager and legacy frontend. Keep the two IPKs from the same commit together.

```sh
node tools/build-pages.js
sh tools/check.sh
CYTV_BUILD=$(git rev-parse --short HEAD) python3 ipk/build.py --chooser
node tools/chooser-check.mjs
```

The browser test uses Node 22 or later and CHROME set to a Chromium executable. It opens the HTML inside the actual IPK, primes the layout, then simulates the helper being offline and returning an empty list before recovering. Keep private user data out of the packages.

## Switching over

1. Back up the installed manager IPK, helper, configuration, channel and launcher. Confirm you can reach the TV independently of Home. Keep another working launcher available.
2. Turn off the manager's legacy **CleanYourTV as Home** switch. Allow the restart and verify stock LG Home is no longer overlaid. Disable any other Home mappings. Keep the helper and its boot entry installed.
3. Open Home Chooser and verify the fallback. Install the matching manager package as an update to your existing Calm service. Use the existing service update procedure with the mount disabled. Avoid new setup. Install the separate **com.cleanyourtv.calm** IPK and open Calm once from the app list. Confirm your saved dock before selecting it.
4. Select Calm in Home Chooser and confirm. The manager opens Home Chooser when there is a choice. Use **Customise → Home** in Calm to visit LG Home, open Luma, or change the persistent selection in Home Chooser. Opening Luma directly leaves Calm selected.
5. Compare a real power-on from full shutdown with the same Quick Start+ and input settings. Check the launch ID, first window, boot cover, first directional input, helper readiness, playback and return from HDMI.

## What changes at startup

webOS opens the app directly. It reads the cached layout and small dock images before the background helper is ready. Local dock actions use the platform launcher during that interval. Remote pairing, updates, settings changes, Switch, Live TV and other helper features require the service. The first successful response refreshes the layout and enables the remaining controls. The original mount, locale rescan and Home app restart are skipped. The service still starts from the usual boot hook.

The original optional debloat setting follows the active Calm selection after Calm reaches the foreground and TV uptime reaches 60 seconds. It is lifted on a visit to LG Home through Calm and when the selection changes away. The existing legacy frontend updater is for the mounted launcher. Update the independent app with its IPK.

## Recovery

Choose Luma in Home Chooser to fall back immediately. If Calm is unresponsive, open Home Chooser independently from the TV's app list. To return to the legacy integration, first restore LG Home in Home Chooser. Verify the legacy manager, backup and channel before enabling its switch again. Avoid selecting a third-party Home while running a mount over stock Home.
