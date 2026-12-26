# Trying the native Home on a TV

A guide for the owner of a rooted TV. The native Home is experimental. Everything was built and tested on a computer, with made-up data, and first tried on one TV with webOS 25 ([what was seen](#seen-on-a-real-tv)). It has not run on webOS 5 and 6. Each part below needs your yes before it runs, and each has its own way back.

## What you get

| | |
|---|---|
| **Calm Native Lab** (`com.cleanyourtv.calm.native`) | The new Home: a program of its own in place of a web page. Same seven designs, dock, menus and languages as Classic |
| **Live TV** (`com.cleanyourtv.live`) | Classic's Live TV as an app of its own, because only a web page gets the TV's video player |
| **Service and manager** (`com.cleanyourtv.manager`) | Classic's service with the additions the new Home uses. Still version 1.10.0: the manager shows the commit behind it |

Classic, Luma and Home Chooser stay installed. Nothing chooses the new Home for you, and no button of the remote is changed.

New, and off or empty until you use it: settings from a phone or computer, earlier settings, own pictures, guest Wi-Fi code, dashboard with widgets, buttons pressed twice or held, named actions, news of updates.

## Before the first step

- The TV is on, Classic works, and nobody is watching for the next hour.
- `ssh root@$TV` works (`$TV` is set below) from your computer. That is the way back when nothing on the screen reacts.
- Home Chooser opens from the TV's app list.
- The candidate is there and whole: `python3 native/verify.py native/target/candidates/verified` has no `FAIL`, and `cat native/target/candidates/verified/COMMIT` names your commit. A new one is built by `sh native/candidate.sh`, and `verified` then leads to it.

Write the TV's address once in the terminal you use. It stays out of all files:

```sh
read -r TV
```

Each trial has a folder of its own on the TV. Name it in the same terminal, with a number that was not used before:

```sh
TRIAL=/media/developer/calm-trial-1
```

## Part 1 • look (H01), changes nothing

The first command only reads. It works without copying anything to the TV:

```sh
ssh root@$TV 'sh -s look' < native/trial/trial.sh
```

It lists the installed apps and their versions, the chosen Home, what starts at power-on, whether LG's Home is replaced in the old way, whether the service answers, and the free space. **Stop here if** LG's Home is `replaced by Classic's old takeover`, if the service does not answer, or if there is less room than a copy needs. **Stop also at `NOT NOW`:** an update is running, or one was cut off and has to be put right first, by a restart or in the manager app. No trial begins on top of that. `look` also names the trials that are on the TV already, with their build, and whether each has ended.

## Part 2 • copy and install (H02)

Copy the candidate into its folder on the TV:

```sh
COPYFILE_DISABLE=1 tar --no-xattrs --uid 0 --gid 0 -cf - -C native/target/candidates/verified . | ssh root@$TV "mkdir $TRIAL && tar xf - -C $TRIAL && chmod 700 $TRIAL && cd $TRIAL && sha256sum -c SHA256SUMS"
```

It has to end with `OK` for every file. `File exists` means that there is a trial in this folder already: nothing was copied, so take the next number. If the copy broke off, take the next number too. A folder that was not copied whole refuses every step.

Keep a copy of what is there now, then install the two new apps next to it:

```sh
ssh root@$TV "sh $TRIAL/trial.sh save"
```

```sh
ssh root@$TV "sh $TRIAL/trial.sh add"
```

`add` checks the packages and then every installed file against their checksums, and says whether anything else changed. The copy holds your settings and keys. It stays on the TV, readable by root only.

Now with the remote: open **Calm Native Lab** from the app list and go through the first table of the worksheet. Leave Home Chooser as it is. The dock and settings come from Classic the first time and are kept apart from then on.

With the present service, some parts of the new Home are missing: the inputs and Find opened with a button of the remote, its settings from a phone or computer, earlier settings, own pictures, guest Wi-Fi, the dashboard and actions. They come with:

```sh
ssh root@$TV "sh $TRIAL/trial.sh service"
```

This replaces the manager and service files, restarts the service and checks the version and build of the process that answers. If the power goes in the middle, run `undo`, before or after the TV has started again: until then the TV starts either the whole earlier service or none. Settings, playlists and usage stay. Classic uses the new service too.

**Until the trial ends, leave "Service 1.10.0 · Update" in the manager alone.** On a test channel it offers the build of that channel, which has the same version number and would put an older service in the place of this one. If it happened, run `undo`: it names what it finds and leaves it until you agree with its code.

Choose the new Home only when the first table is fine: **Home Chooser → Calm Native Lab**. Choose Classic or Luma there to go back, at any time.

## Part 3 • measure (H03)

```sh
ssh root@$TV "sh $TRIAL/trial.sh measure"
```

From the next start, the new Home writes its own times into a small file: numbers only. Start the TV five times from fully off and return to Home ten times from an app. Film the screen with a phone for the times that count, from the press on the remote to the picture. Then:

```sh
ssh root@$TV "sh $TRIAL/trial.sh times"
```

`times` shows the middle, the best and the longest of the present session, and which file they come from. Each time `measure` is switched on a new session begins, so two comparisons never mix. It also says how many starts had no picture or an empty dock, which lines could not be read, and when the file is full. If the present session has no times yet, it says so and shows no others. "NOT ONE MEASUREMENT" means that a session is in two files: write down neither, and run `measure` twice for a new one.

Do the same with Classic chosen. Its times come from the service's log: `sh tools/perf-tv.sh $TV`. Run `measure` again to switch it off. It then names the session: `sh trial.sh times NUMBER` still shows it, and `times` alone lists all of them.

## Going back (H05)

| You want | Do |
|---|---|
| Another Home | Home Chooser → Classic or Luma. Nothing is removed |
| Return the trial programs to their earlier versions, keeping later settings | `ssh root@$TV "sh $TRIAL/trial.sh undo"` |
| To see what is different | `ssh root@$TV "sh $TRIAL/trial.sh compare"` |
| The screen is dark or does not react | `ssh root@$TV "sh $TRIAL/trial.sh home"`. It chooses the Home from before again, or LG's own when that one is gone, says which one it is now, and changes nothing else. It needs no picture, no answer from the service and no room on the disk, and can be run again at any time. If it is still dark after a minute, unplug the TV for a minute. Then `undo` for the rest |
| No SSH either | Unplug the TV for a minute. Home Chooser uses LG's Home when the chosen one is missing. The Homebrew Channel's failsafe mode skips all start scripts after a crash at power-on |

`undo` first checks everything it needs: the copy, the Home from before, room, and whether every file can be read. If something is missing it stops there and has changed nothing. Then it puts back the files of the service and its apps that differ, starts the service and waits until the right one answers, chooses the Home from before if the new one is still chosen, and only then removes the two apps. If the service does not answer, it stops before that and the native Home stays chosen: while its files are half way, a Home that is there is better than one that may be gone. With a dark screen use `home`, before or after it. A Home you chose yourself stays. It removes only what `add` installed; an app of the same name from somewhere else is named and left alone. What it replaces goes to `replaced` in the trial's folder.

**Only what this trial did is taken back.** When somebody else changed a program file since `save`, for example an update in the manager app, `undo` still chooses the Home from before and removes the two apps. It leaves the service as it is, names the files and ends with `NOT FINISHED` and a code. It shows twelve of them, and when there are more, the file that lists them all. If you want all program files as they were at `save` all the same, run `undo` with that code: `ssh root@$TV "sh $TRIAL/trial.sh undo CODE"`. The present files are kept in `replaced`, start scripts too. A link or a folder that somebody put where a program file belongs goes to `replaced/N/in-the-way`; nothing is written through a link. The code fits exactly what was listed. Anything that changes after it needs a new look.

**A trial that has ended is over.** After `undo` the copy in this folder is that of the past. For another trial take a folder with the next number, with the same candidate or a newer one, and begin with `save`. The old folder stays as it is, with its script. The steps refuse a copy that belongs to another build, a second trial while one is open, and a copy that no longer fits what is on the TV. A folder made by an earlier version of this script counts as open. Its own `trial.sh undo` ends it. When it has done that, `touch FOLDER/ended` says so.

**An update that was cut off and is not the trial's own** (`STOP: an update or setup was cut off`): restart the TV, which puts back what was there before that update, and run `undo` again. If the same message stays, use the code it shows.

**`undo` with a code was cut off:** run `undo` again, without the code. It goes on with the files you agreed to, as long as each is still the same, in content and mode. If one of them changed meanwhile, or another one did, it stops before anything is replaced, names it and shows a new code. An earlier code does not work then. When what the trial had written down is lost, it says so and shows a code for everything. Until `undo` has ended, neither it nor a start of the TV runs a mixed service.

**Which folder?** `look` names every trial on the TV, its build, and whether it has ended or is under way. `home` and `undo` also know: from the folder of a trial that has ended, `home` uses the Home from before the one that is under way and names its folder, and `undo` stops and names it. When it is not clear which trial is under way, `home` chooses LG's own Home.

| How `undo` and `compare` end | Code | Meaning |
|---|---|---|
| `everything is as it was before` | 0 | Every program and every setting is the same as when you ran `save` |
| `the programs are as they were before` | 3 | The usual end. Different are only things you or the service changed since then: settings, playlists, usage, the chosen Home, what you entered for the new Home. They are listed by kind and kept |
| `… files differ`, `NOT FINISHED` | 4 | Something else is different, for example Luma was updated, or an app that `add` did not install is there. It is named and was not touched |
| `NOT VERIFIED` | 5 | A file or a tool could not be read, so nobody can say. Restart the TV and run it again |
| `STOP: …` | 1 | It stopped before a step that was not safe. The message says what to do, usually to run it again |

Left on purpose: the settings of Classic as they are then, what you entered for the new Home (`/media/developer/cleanyourtv/native`), and the trial's folder with the copy.

### Classic's settings of before, only if you want them

`undo` keeps what you changed in Classic during the trial. To have the earlier settings back as well, first look what that would do. Name one or more of `home` `settings` `live` `vpn` `voice` `phone` `themes` `usage`:

```sh
ssh root@$TV "sh $TRIAL/trial.sh preview settings"
```

It changes nothing. It says how many files would be replaced, brought back or removed, what you would lose, and ends with a code. The code fits exactly this plan: change something, and you need a new preview. Then, with your code in place of CODE:

```sh
ssh root@$TV "sh $TRIAL/trial.sh restore CODE settings"
```

It stops the service for a moment, keeps the present settings in `settings/1` in the trial's folder (the next time `2`), puts back the earlier ones exactly, and starts the service. If something fails before the first file is replaced, nothing was changed. If it fails later, it says so, and both directions still work. To take it back, use the number in place of the names: `preview 1`, then `restore CODE 1`.

| Group | What it holds |
|---|---|
| `home` | The chosen Home |
| `settings` | Dock, names, icons, design, clock, weather, buttons, options, keys for voice and notifications |
| `live` | Playlists, logins, favourites |
| `vpn` | Tunnels |
| `voice` | The downloaded voice recognition |
| `phone` | Paired phones |
| `themes` | Downloaded designs |
| `usage` | The order by use |

**Not covered** by the copy, `compare`, `undo` or `restore`: LG's own settings, the TV's language, the button file of the input hook (`/home/root/.config/lginputhook/keybinds.json`, which the service writes again from the settings), and what Classic's page remembers in the TV's browser (last input, last channel, the keyboard of Find). A tunnel that is on stays on until the TV restarts. The service's own notes stay, among them its spare copy from the update (`backup/service-prev.tgz`). A folder that was not there before can stay behind empty. The apps' own data, for example of Netflix, is never read or written.

When you are sure you need neither, the last traces go with these two. They cannot be undone:

```sh
ssh root@$TV "rm -r $TRIAL"
```

```sh
ssh root@$TV 'rm -r /media/developer/cleanyourtv/native'
```

## Stop at once if

- the remote does nothing for more than ten seconds, or a press does two things;
- a film, an input or AirPlay is interrupted by Home;
- Home opens by itself, more than once, or LG's Home flashes up again and again;
- sound is missing after leaving an app;
- the TV restarts, or needs much longer to switch on or off.

Then choose Classic in Home Chooser, or run `home` and then `undo`, and note the time. **Share log** in the manager and `sh tools/diagnose.sh $TV` say what happened, with private data masked.

# Worksheet

Build: ____ (`ssh root@$TV "cat $TRIAL/COMMIT"`). Results of another build do not belong in this sheet.

Write numbers and words into the empty cells. No names of devices, networks or channels, so that the sheet can be shared.

## 1. Opened by hand, Classic still chosen (H02)

| Check | Good when | Result |
|---|---|---|
| Opens from the app list | A picture within two seconds, in the right size, nothing cut off at the edges | |
| Text and typefaces | As sharp as Classic. In the designs Original and Lin, LG's own typeface | |
| Dock and settings | Same apps, order, names, design and language as Classic | |
| Arrows, OK, Back, hold OK | Each press counts once, also when held | |
| Wheel and pointer | Focus follows. The pointer can be switched off on Home | |
| An app, then Home button | Classic opens, as it is still the chosen one | |
| An HDMI input | Picture and sound as from Classic | |
| Design, scenery, night, idle screen | No stutter, no stripes, no dark frame between two pictures | |
| Closed and opened again | Settings are kept. That proves its folder can be written | |
| Back to the new Home | Opened again from Classic, from an app and after a quarter of an hour, it is in front within a second each time | |
| First opening of the grid and of Customise after a start | No standstill | |
| `compare` | Only the two new apps | |

## 2. Times and memory (H03)

Every single sample goes into the sheet in [TIMES.md](TIMES.md), the result of it here.

Five starts from fully off, ten returns from an app. Same apps, same inputs, same Quick Start+ setting for both.

| | Classic | Native | Better by |
|---|---|---|---|
| Power button to Home, middle of 5 (film) | | | |
| Longest of 5 | | | |
| LG's Home seen before it, times of 5 | | | |
| First button that works after the picture (film) | | | |
| Home button to picture, middle of 10 (film) | | | |
| Longest of 10 | | | |
| Memory of Home, MB (`times`) | | | |
| Own times: first picture, return, button (`times`) | from the log | | |
| Slow pictures while moving (`times`) | not measured | | |

## 3. Daily use (H04)

| Check | Good when | Result |
|---|---|---|
| HDMI and CEC | Named devices, right input opens, returning to a console or box does not bring Home up | |
| Soundbar | Volume and sound mode as with Classic, no gap after returning | |
| Film of 30 minutes or more | No stutter, Home does not appear, returns with the same focus | |
| Live TV | Pairing from a phone, `.ts` and HLS channels, colour buttons, guide, back to Home, sound frees up after leaving | |
| Switch, Find, inputs, quick settings | Over the running app, Back closes them, no button gets lost | |
| Buttons pressed twice or held | Counted right, the single press is not slow, letting go works after changes | |
| Phone remote | Safari's certificate question once, buttons, typing, volume, power, preview or a clear answer why not | |
| Settings from phone or computer | Preview on the TV, cancel, save, earlier settings | |
| Own pictures | Drawn without a pause, text readable, memory after ten changes | |
| Guest Wi-Fi | A phone reads the code and connects | |
| Dashboard | Weather, world clock, calendar in the right time zone, network, TV | |
| Home Assistant scene | Asks first, then runs once | |
| Voice and picture notifications | Cards over the new Home and over an app | |
| VPN | On, off, paused for the chosen app, on again after it | |
| Night with the TV off | Nothing opens by itself, the clock is right the next day | |
| Service stopped (`pkill -f cleanyourtv/helper.js`) | Home stays usable, the watchdog starts it within a minute | |

## 4. Going back (H05)

| Check | Good when | Result |
|---|---|---|
| Classic chosen in Home Chooser, TV restarted | Classic as before | |
| Luma chosen, TV restarted | Luma as before | |
| `undo` | `the programs are as they were before`, or `everything is as it was before` | |
| TV restarted after it | Classic as before, both apps gone | |

**Decision.** Daily launcher: ____ . Because: ____ . Publishing is a separate decision, and yours alone.

# What only the TV can show

The tests on a computer use stand-ins for all of this.

- **Drawing.** Whether the program starts and draws at all on this webOS, its speed on the TV's graphics chip, weather, own pictures and charts there, LG's typefaces, memory.
- **Starting and returning.** What LG's compositor does with it, the return from inputs, AirPlay and films, LG's Home flashing up before it. The faster start is the point of all this and is still a hope.
- **The folder.** Whether an app may write next to its own files. If not, its settings are only in the service's copy.
- **Buttons.** The colour buttons' codes, the time of a press and a release in the input log, whether changed buttons count at once.
- **LG's services.** Reading networks, switching off, taking the preview picture, picture modes, the pointer.
- **Live TV.** The TV's decoder, colour buttons, surround sound.
- **Other people's services.** A real calendar, Home Assistant, a real guest network, a real update.
- **Installing.** How LG's installer sets owners, how it treats a package with the same version, and whether webOS accepts the line and the key the service adds to its own installed pages.
- **When something breaks.** The power going during an update, a full disk, and Home Chooser after `trial.sh home`.
- **The setup pages** opened from a real phone, and what a sandboxed web page in the TV's browser may ask.
- **webOS 5 and 6.** Node.js 8.12 and Chromium 68 and 79 were not run here. The service's tests pass without everything Node 8.12 lacks (`tools/node8.js`), which does not show its own faults.

# Known differences from Classic

- Live TV always uses the dark colours and LG's typeface, and remembers its last channel apart from Classic's.
- In the design Original the date keeps clear of a very large app name. In Classic it touches it.
- Some small and dimmed texts are a little lighter or darker than in Classic, so that every one can be read (WCAG AA). [COVERAGE.md](COVERAGE.md) lists what differs on purpose.
- The version number of the service is still 1.10.0, as the one you have now. The parts tell each other apart by their build, the commit they were made from, and Home says when they do not belong together. Give it a new number before publishing.

# Seen on a real TV

One LG C4 with webOS 25. The native Home was opened by hand beside Classic, which stayed the chosen Home. The buttons were sent by a program, not with the remote.

| | |
|---|---|
| First picture | 268 to 300 ms after its start |
| Return from Classic and from another app | 16 of 16, after 115 to 207 ms; once after a quarter of an hour in the background |
| First opening of the app grid | No late picture, longest 23 ms |
| First opening of a menu | On the screen at most 138 ms after the press |
| Settings | Kept over closing and opening again |
| Installing, undo, the new service | Worked as described above |

Not seen: the native Home as the chosen one, power-on, an HDMI input, sound, the pointer, and daily use.
