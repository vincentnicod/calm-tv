# Troubleshooting

- **Black screen after switching or rebooting.** Wait a minute; if it stays black, restart the TV. If the new Home does not come
  up, the setup removes the boot scripts and restarts the TV with LG's Home by itself.
- **LG's Home stays after a restart.** The launcher on the TV can be incomplete, for example because the storage was full. Then it is not
  put in place, and `/tmp/calmtv-boot.log` (in **Share log**) says so. Make room, then set up again in the manager app.
- **It takes about 30 seconds from power-on to Calm TV.** With LG's **Quick Start+** off, every power-on is a full start: LG's own
  start takes about 15 seconds and shows LG's Home, and the Homebrew Channel runs the boot scripts only at about 26 seconds. From this
  version the takeover no longer restarts LG's app manager on webOS 24 and newer (no black screen) and opens Home only while Home or nothing is in front, so an app or input you chose stays. Quick Start+
  on wakes the TV in a few seconds with Calm TV already there, at the cost of more power in standby. **Share log** shows the last start
  second by second under _Power and boot timing_.
- **The TV restarts when you switch it off.** LG runs the recovery of a crash report at power-off. The boot script removes the one report
  the takeover can cause (LG's AirPlay service); _Power and boot timing_ in **Share log** lists the reports that are still kept.
- **The Home button opens LG's full-screen Home, not Calm TV.** Some TVs have a Home Style setting. Set TV Settings > General >
  Home Settings > Home Style to Basic.
- **An app is missing from the grid.** Check **Hidden apps** in Customise. Apps without a launch icon are not listed.
- **After a firmware update removed root.** Re-root, then run the [install command](install.md#1-install-the-manager-app) and the setup again.
- **The Input key opens LG's picker.** Check the Input key switch in the manager app and run **Learn the Input key**.
- **A loading circle appears every half minute and the remote stops responding until you hold Back.** The Input key can show the
  Inputs list over the running app with a small app that the service starts in the background. On webOS 6.5 (reports) the TV closes that
  app again and it keeps the remote. From v1.5.13 webOS before 10 starts the app only when the key is pressed and closes it after use,
  and on any TV the service switches to that when it had to start the background app three times in ten minutes
  (`picker.mode: ondemand` in `config.json`). **Input key** > **Input key shows** chooses by hand; switching the Input key off entirely
  gives the key back to LG.
- **The manager list does not show Share log or Uninstall.** Before v1.5.13 the list could not scroll; update, then move down: the
  list scrolls and fades where more rows are hidden.
- **Text appears twice in menus or the Live TV list on webOS 5 (blurred, overlapping).** webOS 5's browser (Chromium 68) can keep the old
  text when a list is redrawn. From v1.5.13 the launcher swaps the list for a fresh element there instead of rewriting it.
- **The service restarts by itself.** On some TVs Node.js 8 stops with `uv_close: Assertion ... failed`. From v1.5.13 the service
  logs its last operations when it finds that the previous run ended without a clean exit; they appear in **Share log** under the
  service log, so a report names the cause.
- **`FAILED_IPKG_INSTALL`.** Remove the `com.calmtv.manager` entry marked `half-installed` from
  `/media/developer/apps/var/lib/opkg/status` and install again.
- **Live TV shows the setup code again.** No login or playlist address is saved: it was removed, or the last step on the phone (**Send to
  the TV**) was not done. [Set it up](live-tv.md#setting-it-up) again.
- **The phone cannot open the Live TV setup page.** The phone must be on the same home network as the TV: switch off mobile data and any VPN on
  it, and do not use a guest network. Open the address as the TV shows it, with the numbers. The page closes after ten minutes without use, after five wrong codes and once the categories are sent; open it
  again on the TV for a new code.
- **Live TV shows a message instead of channels.** The login was refused, the subscription ended, or the provider did not answer. Open the
  setup page from the manager app (**Live TV** > **Playlist**), choose **Change the login** and press **Connect**: it says which.
- **A channel does not play, or none does.** The screen says why; [what each reason means](live-tv.md#when-a-channel-does-not-play). If
  somebody watches with the same login elsewhere, see [One screen at a time](live-tv.md#one-screen-at-a-time).
- **Films or series of the playlist are missing in Live TV.** They are skipped on purpose; Live TV shows channels only.
- **A channel is missing in Live TV.** Its category may be off (**OK** > **More** > **Channels and login**), it may be in the group **Hidden**, or
  it may be another stream of a channel with the same name (**OK** > **More**).
- **Live TV has no programme for a channel.** The provider's guide may not have it, or the guide is still loading. **Live TV** > **Refresh
  playlist and guide** in the manager app reads it again; for an M3U playlist, check that a guide address was entered.
- **The Live TV favourites are gone after a change of provider.** They are emptied when the server or the user name
  changes: they are remembered by the channel's number at the old provider. Choose them again.
- **"Update failed" with a reason.** The setup script of the service stopped, and the reason is its last line. The whole log is
  `/media/developer/calmtv-setup.log`. Solve it (often: make room) and update again. **Restart the TV to finish the update** means that the
  new files are there and only the start of the new service is missing.
- **"The settings cannot be read".** The TV's disk did not give the settings file, so a change would have written over it. Nothing was
  changed. Restart the TV and try again. A file that is damaged stays as `config.json.damaged` in `/media/developer/calmtv`.
- **Something is broken after an update.** A launcher or service that does not start is replaced by the previous version
  automatically. **Go back to launcher** in the manager returns to the previous launcher by hand.
- **An app shows its name instead of its icon after a start.** Home can draw before the service is up. Icons that failed are asked for again
  when the service answers, at most twice per tile; an icon that stays missing does not exist on the TV.
- **Back to LG's Home right now.** In the manager, **Calm TV as Home** off, or `sh /media/developer/calmtv/undo-home.sh`
  over SSH. For a moment only (to change something in LG's Home): Customise > **LG Home** in the launcher, then **Back to Calm TV**
  in the manager.

## Reporting a problem

An AI assistant can help you read the report and find the cause: see [Working on problems with an AI assistant](ai.md).

Open an [issue](https://github.com/vincentnicod/calm-tv/issues) and attach the output of **Share log**
(manager app, see [The manager app](manager.md#share-log)). It is masked, so it does not contain your addresses or keys. Say which
TV and firmware you have and what you expected.
