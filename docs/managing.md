# Updating and uninstalling

## Updating

Open **CleanYourTV**. The **launcher** (the home screen) and the **service** (the background part) update separately from the
latest GitHub release, each checked against its SHA-256 file.

- A launcher that does not start is replaced by the previous one, and a service that does not start by the previous files.
- **Go back to launcher** returns to the previous launcher version after an update.
- Before the setup, the app offers a newer package by itself.
- Running the [install command](install.md#1-install-the-manager-app) again also updates.

## Update channel

**Update channel** in the manager app chooses where updates come from.

| Channel | What it follows |
|---|---|
| **Stable releases** | The latest published release. This is the default. |
| **Test: *branch*** | A test build of a branch, made for people who are asked to try a change. |

### Test builds

When a change needs to be tried on a TV the maintainer does not have, it is put on a branch. Every push to a branch other than
`main` builds the package (`.github/workflows/test-build.yml`) and publishes it as a **pre-release** named `test-<branch>`.
The stable updater never sees pre-releases.

| | |
|---|---|
| Choose a test build | **Update channel** lists the test builds (branch, commit, date). Pick one, then install it with the **Launcher** and **Service** rows. |
| Back to the stable releases | **Update channel** > **Stable releases**. The stable release is offered again, also when it is older than the test build. |
| Install from scratch | `ssh root@<tv-ip> 'curl -fsSL https://raw.githubusercontent.com/vincentnicod/calm-tv/<branch>/install.sh \| CYTV_BRANCH=<branch> sh'`. The manager then follows that branch. |
| Same version number | A test build records its commit in a `BUILD` file, so a newer push of the same version is still offered. |

!!! warning "A test build can be less finished than a release"
    It is checked against its SHA-256 file like any release, but nobody has signed it. See [Security](security.md#test-builds).

## Switching between LG's Home and the launcher

Switching restarts the TV (about a minute).

| Action | How |
|---|---|
| LG's Home for now | Customise > **LG Home** in the launcher (or the **LG Home** top button, added in Customise > **Top buttons**). No restart, about a minute with a black screen; the launcher stays the Home the TV starts with, and the debloat is lifted while LG's Home shows. |
| Back from LG's Home for now | **Back to CleanYourTV** in the manager app (from LG's app list), or restart the TV. |
| Use LG's Home | **CleanYourTV as Home** off in the manager app. |
| Use the launcher again | **CleanYourTV as Home** on, from LG's app list. |
| Over SSH | `touch /media/developer/cleanyourtv/DISABLE; reboot` for LG's Home, `rm /media/developer/cleanyourtv/DISABLE; reboot` for ours. |
| Failed boot | The Homebrew Channel's failsafe mode skips all boot scripts; reboot again. |

While LG's Home is selected the service still runs, so the manager app and the Input key keep working.

## Uninstalling

**Uninstall** in the manager app compares two ways before it asks:

| Choice | What it does |
|---|---|
| Keep my settings | The same as `--keep-config` below. A new setup finds your settings. Your voice keys stay on the TV with them, paired devices have to be paired again |
| Remove everything | Nothing of yours stays, also no voice keys. Choose this before you give the TV away |

The screen names what is there on your TV, the separate apps that stay and the Home that opens afterwards. It only looks: nothing is copied, removed or restarted until you confirm. What it cannot find out it does not claim. Whether there is room for the copy of your settings shows only when it is made; if there is none, your settings and the apps stay ([when](#when-it-is-not-finished)). **Keep my settings** is not offered when the settings cannot be read, when an earlier removal was not finished, or when the service does not say what is there.

Your confirmation is for what the screen shows. When something of it changes before you press **Yes**, for example the chosen Home, nothing is removed and the comparison is shown again. **Keep my settings** is never sent to an older service that would remove everything instead. Only one removal runs at a time: a second one, also over SSH, says that one is already running and does nothing.

Over SSH:

```sh
sh /media/developer/cleanyourtv/uninstall.sh
```

Removal checks that LG Home and the selected Home are installed. If the selected app is missing or belongs to the manager package, select an installed standalone Home or LG Home in Home Chooser before retrying.

The manager removes its service, Picker, Notify, boot scripts and key bindings. Standalone Classic, Native, Live TV, Luma and Home Chooser stay installed. The Home Chooser selection stays as it was. Features that depend on the service will be unavailable. If you want LG Home to open at startup, select it in Home Chooser before removing the service.

`--no-reboot` skips the restart. `--keep-config` keeps your settings in `/media/developer/cleanyourtv`, and a new setup finds them there. It keeps `config.json` (with your own voice keys), the usage history, the native Home's settings, their copies on the TV, your actions and your pictures. It does not keep the guest Wi-Fi, the calendar's address, paired devices, the token for network notifications, Live TV sources, VPN servers and what the dashboard fetched. The copy is made and read back before anything is removed. If that fails, for example because the storage is full, nothing is removed. To delete kept settings later, delete that folder.

When the service has stopped, the copy is checked against the settings once more, and made again if the service still wrote something. If there is no room for that, the settings and the apps stay, but the boot scripts are deleted by then: make room and run the command again, or set up again.

### When it is not finished

Every step is looked at before the next one starts. If something fails or cannot be told, the script says **NOT FINISHED** and why, removes nothing more and does not restart the TV. Settings you asked to keep are not lost then. If it stopped before the first change, it says **Nothing was removed** instead. An option it does not know also stops it there. Over SSH you see the reason and, on a line of its own, the command to run again. From the manager app you see a short message on the TV, and the reason is in `/media/developer/cytv-setup.log`.

| Reason | What to do |
|---|---|
| The service, the watchdog, the debloat or the VPN does not stop, or LG's services are still blocked | Restart the TV, then run the same command again |
| A setup or an update is running | Wait until it is done, then run it again |
| "A removal is already running" | Nothing: the other one goes on and restarts the TV. This one did nothing |
| An app is still installed, or the TV does not say whether it is | Restart the TV, then run it again. Nothing of that app was deleted by hand. If it says the same again, remove the app that is named yourself, in LG's Home or from a computer with `ares-install --remove`, then run the command once more: with the app gone from the TV's list and from the disk it goes on |
| It does not go on after that either | CleanYourTV is off by then and does not start again, so nothing has to be done in a hurry. Set up again in the manager app if it is still there, or delete `/media/developer/cleanyourtv` over SSH. It holds your settings |
| The Input key could not be given back | Repair or delete the file that is named, then run it again |
| Something could not be deleted or copied | Restart the TV, and make room if the storage is full. Then run it again |
| A file of your settings "is damaged now", and an earlier copy "has it from before" | Set up again: that puts the good one back and keeps the damaged one beside it, with `.damaged` at the end of its name. Then uninstall again |

The same command goes on where it stopped: `sh /media/developer/cleanyourtv/uninstall.sh`, with the same options. The service no longer starts by then, so the manager app can only set up again. After that it can uninstall again. Without SSH that is the way: set up, then uninstall. If `uninstall.sh` is gone, all apps are removed and only folders are left; the table below says what they are.

| You can see beside `/media/developer/cleanyourtv` | What it is |
|---|---|
| `cleanyourtv.keep`, `.keep.old`, `.keep.part` | Copies of the settings, without what gives access to something else |
| `cleanyourtv.removed` | The whole folder of before. It can hold private data, such as VPN keys |
| `cleanyourtv.keep.new` | A copy a setup was making, or what is left of the folder of before. It can hold private data. Nothing in it is needed once a setup went through |
| `cytv-keep` | The copy an older version made. It can hold private data, such as the guest Wi-Fi |

A new setup looks at these first. It puts the newest whole settings back and deletes the rest. Settings that are in use are never replaced by an older copy. Only a file that is missing or cannot be read comes back from the copy, and all pictures when their whole folder is missing. A picture you deleted stays deleted, unless other settings are missing or damaged too: then the disk is more likely the reason, and the picture comes back and is named. A file that cannot be read is not written over: it stays beside the good one, for example as `config.json.damaged`.

If a setup cannot tell which settings are right, or cannot put them in place, it stops, says why and deletes none of them. Once they are in place it goes on. A folder that can have other settings, or that could not be deleted, is then named in a warning in `/media/developer/cytv-setup.log` and stays: look what is in it, then delete it over SSH.

See [what changes on the TV](tv-changes.md) for details.
