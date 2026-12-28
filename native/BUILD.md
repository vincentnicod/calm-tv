# Native Calm • local build

## Local settings size and recovery

The profile and the last shared configuration used for merging each have a 256 KiB UTF-8 JSON budget.
The helper stores the profile alone. Home can store both in one file with eight additional bytes for the
`,"base":` field. A rejected write keeps the previous readable copy. A directory sync error after rename
means the new file may already be visible but durability is unknown. Display-cache writes are independent.

## Reference and boundaries

Luma [v3.26.0](https://github.com/ecklf/lg-luma/tree/d534cc81a40448436ea33d45ac87fd562b032274) resolves to commit `d534cc81a40448436ea33d45ac87fd562b032274`. Use the immutable revision when reviewing changes. No Luma source or artwork was imported. Its code is MIT, copyright 2026 Luma contributors. Preserve its [notice](https://github.com/ecklf/lg-luma/blob/d534cc81a40448436ea33d45ac87fd562b032274/license) if importing code. Its asset terms are separate.

| Upstream reference | Boundary in Calm |
|---|---|
| Cargo.toml, src/main.rs, platform, luna, app-subscription | Use a separate executable and package. Platform events enter a local model. No Luma helper, takeover, credentials or activation in desktop builds. |
| sdl_events, keyboard_devices, input-refresh, gamepad | SDL2 drives the window and injected test events. Keep existing remote mapping out of this process. |
| renderer, egl_damage, text_rendering, vector-geometry | OpenGL on macOS and ES 2 on webOS. Share the portable GL subset. Use Classic assets and check the seven styles independently. |
| model, companion, widget-runtime, tv-helper | Use Classic's API with isolated native settings. Review extra features individually. Never load those services as part of the build. |

Cargo.lock pins dependency checksums. SDL2 bindings are MIT, SDL2 itself uses zlib, GL bindings use Apache-2.0, serde and serde_json use MIT or Apache-2.0. `notices.py` collects the licence text of every crate the ARM build links, checks that each comes from crates.io with a checksum and has a licence that fits an MIT project, and `package.py` puts them into the package as `THIRD-PARTY.txt`. Only local engineering artifacts are produced here.

## Desktop prerequisites

Validated on Apple Silicon macOS with Apple command line tools, Rust 1.94.1, Node 24 and Python 3. Rust minimum declared is 1.89. In native/ run `cargo fetch --locked` once and `python3 -m pip install --target target/build-tools cmake==3.31.6` if CMake is unavailable. The Mac uses bundled SDL2. Desktop Linux needs SDL2 development libraries. Run `sh check.sh`; `sh check.sh --code` leaves out the candidates. No SDK or hardware is required for desktop tests.

## Cross compilation

Use Rust target `armv7-unknown-linux-gnueabi` (soft calling convention) with `-C target-feature=-soft-float,+neon` (`arm.sh`): without it the target counts in software, ten times slower on a C4. rustc calls both names unstable and says so at every build. Cortex-A9 and the Apple Silicon webosbrew toolchain webos-d7ed7ee.6. Verified the compiler reports arm-webos-linux-gnueabi. The SDK stub lacks the required display backend. Use SDL-webOS 2.30.12-webos.5, soname libSDL2-2.0.so.0. The archive and library digests come from Luma's pinned tools/webos-runtime.mjs. SDK SHA-256 recorded from the initial download, matching GitHub's published asset size of 145888279 bytes. The SDK and archives belong under ignored target/ and must never be committed.

After fetching dependencies, run `. ./env.sh && cargo build --locked --offline`. With a local graphical session, `target/debug/calm-home --smoke` opens a window, draws test tiles, verifies pixels, queues Right, rechecks focus and exits. Without --smoke use arrows and Escape. This checks the desktop shell only.

On Apple Silicon in native/ with Rust dependencies already fetched, prepare the local cross build once.

```sh
rustup target add armv7-unknown-linux-gnueabi
mkdir -p target
curl -fLsS --max-time 260 -o target/sdk.tar.bz2 https://github.com/webosbrew/native-toolchain/releases/download/webos-d7ed7ee.6/arm-webos-linux-gnueabi_sdk-buildroot_darwin-arm64.tar.bz2
curl -fLsS --max-time 70 -o target/SDL.tar.gz https://github.com/webosbrew/SDL-webOS/releases/download/release-2.30.12-webos.5/SDL2-2.30.12-webos.tar.gz
sh prepare-arm.sh
sh arm.sh
```

Repeat `sh arm.sh` offline after edits. A release build is made as one unit (`lto`, one codegen unit): the ARM program is 9 % smaller (8.39 instead of 9.26 MB, the package 4 %), drawing is as quick or a little quicker on a Mac, and the build takes 1 min 50 s instead of 1 min 22 s. The GCC wrapper on this host requires an explicit sysroot. ARM Rust startup expects getauxval, missing from the SDK libc, so src/auxv.rs reads the process's own auxiliary vector on ARM Linux. Validate its behaviour on hardware only during the later trial. The IPK in target/ is a local development build with a simulated catalogue. Do not select it as Home.

## Renderer assets

SDL selects OpenGL on the desktop and GLES2 on ARM. The 24 MiB cache budget applies to uploaded RGBA texture payloads, excluding the framebuffer, driver allocations and temporary decoding buffers. Native art is prepared from the existing repo fonts and SVG definitions. The static Manrope and Geist instances are covered by the original SIL OFL files in ../app, included in the IPK. To regenerate with Python 3 and Node, use the following commands from native/.

```sh
python3 -m pip install --target target/art-tools fonttools==4.60.2 brotli==1.1.0 resvg-py==0.2.6
PYTHONPATH=target/art-tools python3 tools/assets.py
```

## Home lifecycle

The ARM manifest opts into lifecycle v2. The [pinned SDL-webOS runtime](https://github.com/webosbrew/SDL-webOS/blob/release-2.30.12-webos.5/src/core/webos/SDL_webos_init.c) handles application registration, asks for the window to be raised on a relaunch and issues Quit on close. It does that in the thread of the bus and does not send the request, so behind another app nothing happens until the main thread wakes (measured on a C4). `lifecycle::listen` therefore hears what SDL writes down about a relaunch and wakes the main thread, which raises the window itself. `audit.py` checks that the packaged SDL still writes it in these words. Calm requests Home and Back events only for its own surface. It does not register a second bus connection, request an automatic relaunch or intercept global keys. Real window delivery, Home Chooser routing and suspended playback still require the separate C4 trial.

## Local controls and comparison

Run the following commands inside native/ on the Mac. The comparison needs Node, Brave or Chrome, Python Pillow and NumPy. Both previews use the same synthetic fixture. The Classic renderer starts a temporary local server.

```sh
. ./env.sh
cargo build --offline --locked
node ../tools/render-calm.mjs --native-reference --locale fr-FR --out target/classic
target/debug/calm-home --full --capture --smoke
python3 tools/compare.py
target/debug/calm-home --offline --smoke
```

Run without --smoke to explore the local Home screen with arrow keys, wheel and pointer. Down opens the grid. Backspace and Home return to the dock. Escape exits the Mac window. Use --reduced-motion to skip transitions. The local preview emits intents for pending actions and cannot control another device.

## More Home previews

Choose the design with `--theme`. The desktop cache is separate for each design. These examples use a synthetic French catalogue and a fixed clock. An app without artwork shows its name.

```sh
for name in verre editorial lin aurore calm original
do
  node ../tools/render-calm.mjs --native-reference --locale fr-FR --out "target/classic-$name" --theme "$name"
  target/debug/calm-home --smoke --full --capture --theme "$name"
done
python3 tools/themes.py
CALM_EMBEDDED_FONTS=1 target/debug/calm-home --smoke --theme editorial
```

Classic's regular serif subset contains no digits. The Mac renderer reads the system Georgia face when available, as the browser does. Other builds use the complete [Instrument Serif regular face](https://github.com/google/fonts/tree/main/ofl/instrumentserif) under the project's existing OFL notice. Its checksum is in tools/assets.py. No system fonts ship in the IPK. The last command above exercises the embedded face on a Mac. Text metrics may differ on the C4.

## Designs drawn from the theme schema

`src/schema.rs` ports `helper/themeschema.js`: the same keys, ranges, defaults and clamping. `src/scene.rs` turns a checked theme into the Home screen, following `resolve` and `home.css`. `tests/themes.rs` runs Classic's own code on every shipped theme and 400 generated ones and compares the result. All seven designs and downloaded themes use this path. `python3 tools/themes.py lin aurore` compares chosen designs, including the open grid.

Fonts carry only the weights the designs use, and a missing weight takes the nearest one by the CSS rules. fontdue reads the older `kern` table only, so a six-word toolbar can end up to 5 px wider than in Chromium. The system face is read at run time from LG's font folder, macOS or Linux, with Geist as the embedded stand-in. The LG file names were seen on a C4 with webOS 10.2.

On desktop Linux, `xvfb-run -s "-screen 0 1920x1080x24" target/debug/calm-home --smoke --full --capture --theme lin` works without a display. Compare Éditorial on a Mac, since Classic takes its digits from Georgia.
Calm and Original use the platform's own face. On Linux the Classic reference page is given the same Liberation Sans file as the native preview, so differences come from drawing and not from font choice.

## App icons, weather and pressed tiles

`src/icons.rs` is Classic's `colour.js` and `makeMono` in Rust: the tile colour, the light under the focus and the plain logo come from the icon itself. `src/link.rs` asks the service for three icons at a time, dock first, and tries a failing one three times. Dock icons are kept with the display cache, so the next start shows them without the service. `tests/icons.rs` compares the analysis with Classic's own script.

`src/weather.rs` draws the city's weather over the designs' landscapes. It moves only while Home can be seen and stands still with reduced motion. Look at one kind with its weather code: `--sample-weather 61` is rain, 2 partly cloudy, 3 covered, 45 fog, 51 drizzle, 71 snow, 95 a storm.

A tile gets smaller while OK is held on it. It turns paler for up to four seconds while its app opens.

`tests/contract.mjs` lists every service request and text of Classic's Home. Each is in the native Home or has a written reason why not. It runs with `cargo test --test service`.

## Structure and scripted previews

`src/stage.rs` says what is drawn and in which order; a page that covers Home comes without it. `src/home.rs` owns the settings in use, the focus and the menus, and answers with effects. The desktop shell keeps every effect in memory. `src/store.rs` reads built-in and downloaded themes by the rules of `helper/theme.js`, `src/menu.rs` holds the lists, and `src/words.rs` the texts from `art/words.json`. After changing texts in `app/src/js`, run `node tools/words.mjs`. Where Classic's own words are wrong, the native Home says something else: one list, `tools/corrections.mjs`, which the comparisons with Classic lay over its page (`tests/steps.mjs`, `../tools/render-calm.mjs --native-reference`). It also has the names that Classic never translates and the American spellings. `src/words.rs` writes ss for ß in Switzerland and Liechtenstein. `%s` is the place of a name. `tests/words.rs` fails when a text in `src/` has no translation in one of the four languages.

Who does what, from the remote to the screen. Each part knows only those above it, except `main.rs`, which knows all of them:

| Part | Modules | It may | It never |
| --- | --- | --- | --- |
| State | `home.rs`, and what it holds: `settings.rs` (whose settings are in use, and what the service has of them), `navigation.rs`, `menu.rs`, `finder.rs`, `remote.rs`, `dashboard.rs`, `health.rs`, `vpn.rs` … | change through `event`, `tick`, `run`, `receive` and `answer`, each given the time | read a clock or a file, draw, measure a text, or talk to the service |
| Requests | `Effect` and `Ask` in `home.rs`, `service.rs` | leave in order through `take_effects`. A reply counts once, by its token | be sent from here |
| Design | `schema.rs`, `layout.rs`, `store.rs`, `easier.rs` | read the design files | know what is in focus |
| Places | `scene/places.rs`: `bar`, `dock`, `grid`, `cell` and `hit`, and `menu_layout` in `scene.rs`. For their pages `dashboard_view.rs`, `finder_view.rs` and `remote_view.rs` | measure texts | draw. Painting and `hit` ask the same functions, so the pointer finds what is seen |
| Painting | the rest of `scene.rs`, the `_view` modules, `render.rs`, `pictures.rs` | keep textures | change Home |
| Connection | `link.rs`, `client.rs`, `startup.rs`, `lifecycle.rs`, `keep.rs` | send effects, on threads of their own, and hand replies back | decide what a reply means |

`tests/traces.rs` guards moves between them. One test takes 4000 random steps in each of five kinds of design, with keys, pointer, lost answers, returns and changed apps. It does so twice and compares every focus, page, request and wait. The other asks in all 15 designs what the pointer finds on every eighth pixel, and that each name lies on what it names. Write both down before a move and after it, and compare:

```sh
CALMTV_TRACE=target/a.txt CALMTV_PLACES=target/b.txt cargo test --test traces
```

`CALMTV_WALK=1`, `2` and so on take other walks.

A scripted preview runs on its own clock and saves one picture. Keys are SDL names plus `ok`, `hold`, `back` and `wait`.

```sh
target/debug/calm-home --theme lin --play "Up,ok" --shot target/menu.png --locale de-DE
target/debug/calm-home --theme warm --themes ../themes --shot target/warm.png
```

WebP wallpapers added the `image-webp` and `quick-error` crates. Run `cargo fetch --locked` once before the next offline build.

`CHROME=<browser> python3 tools/languages.py [PROGRAM]` compares Home in six locales, with ordinary and very long names (`fixtures/long.json`). `src/find.rs` holds the search rules, with accents and case folded as in Classic. Names in scripts without a bundled typeface show question marks (B11a).

## Every design, language and overlay at once

`node tools/matrix.mjs` draws 2386 views in a few processes (`--tour FILE`, desktop only: one line of options for each picture) and takes seconds. It fails when a view drawn a second time, in another order, is a different picture, when the idle clock does not move or shows more than time and date, when a view has no text or not the texts it had, when the textures go over their budget, when the letters of the time, the date, the large name and the buttons come nearer than 8 px, when anything but the name of an app ends in “…”, or when a text is hard to read.

Every text of every view is listed in `tools/controls.txt`: the made-up apps, names and values of `fixtures/` and the words of Home. A text that leaves a view fails, also when others stay and the picture is the same each time. So does one that is hidden by an edge, one that is now cut to less than two thirds of its width, a new one, and a view that is missing, new or newly dim. The run ends with Home without its dock, judged as if it had one, to see that this is noticed. A guest's Wi-Fi, a person's own picture and a real service or its files are never drawn here (`PRIVATE` in `tools/contrast.mjs`): the run refuses a view with such an option, so nothing of them can get into a list.

Every text is measured against the pixels that were behind it, faded ones too, in pieces as wide as a letter: the worst piece counts. The limit is WCAG AA: 4.5, or 3 from 24 px, or bold from 19 px, compared without rounding. The rules are in `tools/contrast.mjs`, tested by `tests/contrast.mjs`. The same control in the same design is one cause, and `tools/contrast.json` has the lowest ratio accepted for each: a text below the limit fails, and so does one that got worse by more than 0.1. After a wanted change, look at the pictures and at `target/matrix/changes.txt`, then give the code the run ended with: `node tools/matrix.mjs --accept CODE`. It writes both files for exactly these changes and refuses any other code; `git diff` shows them once more. A text below the limit is never accepted that way. Such a text needs an entry in `exceptions` with its `ratio`, a `reason` and a `picture`. There are none. Views named `easier-…` have all three choices of `src/easier.rs` on (`--easier contrast=strong,focus=clear,text=large`). Their limit is stricter, WCAG AAA: 7, or 4.5 for large text. They must also say every word of the same view without the choices: larger text may cut nothing and lose no line. `--hour 12` draws a landscape by day. The idle screen is dim on purpose: its time and date must be there and are not measured. `target/matrix/low.json` lists what is below the limit, with its place, ink and background.

What this does not see: it is a sample. One pixel in seven is read, and a tenth of each piece may be worse, so a small spot or a line one pixel high behind a letter does not count (`legible` in `src/render.rs`, with tests for small and faded text, a bright patch behind one letter and a gradient). What is drawn over a text afterwards, buttons that are only an icon, and movement between two pictures are not measured either.

`python3 tools/designs.py [PROGRAM]` then compares Home of all designs with Classic's page in about a minute, with the first and with the second app of the dock focused: the picture, and where the focus is.

Some things are stronger than in Classic, to stay readable: labels without a pill of their own in front of clouds and rain, the names and numbers beside the focus in Éditorial, the small detail on a selected row when the accent is a middling colour, rows that stand back, and a lighter shadow above the name of a tile in light designs. In Horizon all apps begin a few pixels lower, so that the ring of the focused tile does not cut the names of the dock. Find closes for the idle screen, as in Classic. A menu stays open in both. In the designs with a large app name, that name starts lower when the date stands under the time; in Classic the two touch. Éditorial's date stands below the figures that reach under their line.

## The same as Classic, in four separate results

`python3 tools/parity.py [PROGRAM]` compares the native Home with Classic's page: Home, the second app of the dock, the grid and the toolbar, reached with the same keys in both. It covers the seven built-in designs in fr-FR, Paysage and Lin in six languages, and both with long names and with names in other scripts: 21 cases in about a minute and a half. Time, apps, language, size and fonts are the same on both sides. Each case has four results that never stand for one another: `repeat` (two starts give one picture), `likeness` (the picture against Classic's, with a limit for each design), `readable` (WCAG AA) and `interaction` (where the focus goes). All numbers are in `target/parity/report.json`. A difference over the limits is saved beside it as one picture: Classic, native and the difference, with the affected rectangle.

**Which program.** `parity.py`, `languages.py`, `designs.py` and `matrix.mjs` try `target/debug/calm-home`, for quick work, unless a path is given, such as `target/release/calm-home`. The first line says which one it was, for example `program of parity.py: target/release/calm-home, release, SHA-256 ..., made from the sources of 6e47368fbd84` (`tools/program.mjs`; `NOT made from` when a source is newer than the program, `-dirty` with changes that are not committed). A result of the debug build says nothing about the release build: `node tests/program.mjs` tries that with stand-ins that differ. On a very busy computer Classic's page can be photographed before its movement has ended: its half of the difference picture is then dim, and the case has to run again.

What is known to differ: Original and its relatives have their large name lower (its rows are left out), the row of Éditorial is up to 22 px wider, and Original's buttons are in Arial instead of Helvetica Neue. The other eight designs are in `tools/designs.py`.

## Starts, long runs and outages

`tests/endurance.rs` runs Home for days on a clock of its own: 1000 quick returns, twelve hours behind a film, a day on Home, a service that comes and goes 200 times and 5000 apps. A dashboard under an open menu, 60 random runs of keys and events, and every other scenario fail as soon as Home waits 0 ms four times in a row: what is due must be done, or not be due. On that clock Home wakes every 2 s in front (every 60 s behind an app) and draws nothing without a reason; `--nocapture` prints how often it woke, drew and asked. This says nothing about the processor of a TV.

`node tools/starts.mjs` measures the release build (`starts`, `returns` or `pictures` after it runs these parts). It begins only while nothing is being built here and with a program that is newer than its source. `--small` takes the debug build and one start of each case, to try the tool; its times mean nothing. They describe this Mac and are never to be compared with a TV. [TIMES.md](TIMES.md) has the last results and an empty sheet for the C4.

- **Starts.** A new and a used TV, each with a service that is well, answers after 400 ms, is not there, or takes connections and says nothing: 8 cases, 12 runs of each in turns. The state of the service is proven during every run. All runs are in `target/starts*.json` (in the folder `CALMTV_OUT` when that is set), also the failed ones, with totals, missing answers and their reasons, middle and worst of the good ones in ms. A file from before keeps its date in its name.
- **What is timed** (`src/probe.rs`, `--probe WAIT`, desktop only), from the start of the program on a clock that never goes back: `first` picture with its number of `cards`, `ways` (the toolbar with Customise, the way out without a service), `dock` (it shows an app), `usable` (OK would open one: a dock kept from last time shows its apps before the service has answered), and one press as soon as the dock is there, else on the toolbar after WAIT ms: `queued`, `handled` (Home has taken it) and `submitted` (the picture after it), with the places `from` and `to`. Later presses never change these.
- **When a start counts.** The press came to Home, the focus was still where it was aimed from, it led to the expected place, and the picture after it shows that place. Then `times.txt`, which Home times by itself, must have this one start under its own session, with the same first picture, the same dock and the same key. Anything else is counted as missing, with the reason (`missing`, `judge` in `tools/numbers.mjs`).
- **Tried with OK.** After the timed starts each case runs once more with `--try`: from the toolbar to LG Home, Luma and Home Chooser, OK on Home Chooser, then OK on the first app of the dock. With the service both reach it. Without it the ways out are listed, and a kept dock opens nothing. What a TV then opens without the service cannot be seen here.
- **What is not Home's** is kept apart: `window` is the third of a second this Mac takes before a new window gets its events, `own` is the same key in `times.txt`, from the moment Home had it.
- **Returns.** 4000 times away and back with 300 apps, once with a service that goes in the middle: one picture and one movement each, no app started, no growing memory.
- **Pictures.** 1080 in one process, then a TV with 1500 apps. The limit of 24 MiB for textures says nothing about the rest, so this looks at the whole process. A Mac keeps the memory of saved pictures after Home gave it back; `MallocLargeCache=0` turns that off for this check, which then finds a loss of 0.1 MB with each picture.

Two things came out of it. Behind an app Home sleeps until something happens, with one look a minute instead of one every two seconds. And each typeface is read when it is first drawn (`Faces` in `src/render.rs`): a design uses two or three of the 21.

## Behaviour compared with Classic

`src/service.rs` names the requests Home makes of the service. `Effect::Call` carries one out and `Home::answer` takes the reply. A request without an answer ends after 25 seconds. Settings only ever leave Home as `Effect::Save`, for the native profile. After the first change here, a new inventory no longer replaces them, except for the service's own options.

`tests/steps.rs` plays the same steps through Classic's menu scripts (`tests/steps.mjs`, unchanged sources on a stand-in document) and the native Home, with the same synthetic replies. It compares menus, messages, settings, dock, toolbar and requests. Add a scenario there when porting another menu.

`every_way_in_leads_back_to_where_it_began` in `tests/link.rs` starts Home as after an ordinary boot and goes with keys only into Find, Inputs, Switch, Quick settings, app options, Customise, Earlier settings, Guest Wi-Fi, Dashboard and Actions, and back out. Back returns to the button, app or row it began on. Guest Wi-Fi and the Dashboard fill the screen in the place of the menu, so from Customise they lead back to its button on Home. The focus follows its toolbar button when a phone or the service adds or takes away another one.

[COVERAGE.md](COVERAGE.md) lists each way into Home with what is seen, what the service does, what happens when that fails and the tests, then what is not covered and what differs from Classic on purpose. Add a row for a new button: `node tests/coverage.mjs` asks for it.

`tests/gestures.rs` sends whole gestures through Home and counts what they start: pointer and arrows in turn, the wheel, a held and a doubled press, coming back from an input or AirPlay, Home pressed again and again, and a TV without apps or service. One thing differs from Classic: pressing OK again on an app that is already opening does nothing. Another app opens at once, and so does the same one after a failure, a return to Home or four seconds.

## Find and the phone

OK on Find opens the search over Home: `cargo run -- --play "Up,Right,ok,N,E"`. Letters, digits, Backspace and Delete of a keyboard work, Back closes it. `tests/steps.rs` presses thousands of fixed keys in Classic's own `find.js` and in `src/finder.rs` and compares text, keys, focus, results and requests.

A paired phone is answered through `GET /api/phone/wait`, one request at a time and only while Home is in front (`src/phone.rs`). It reaches Home, Find and the saved dock, never a menu or a setting. The desktop keeps such a request open without a connection. The keyboard layout, the last HDMI port and the last known inputs are kept as `Memory`, apart from the settings. The text typed is never kept.

## Inputs

`--fixture hdmi` puts the HDMI card first in the dock and pins one input. The card follows Classic's choice of device, name and port (`src/inputs.rs`). `tests/steps.rs` compares it with Classic's page, and pinning with the service's own `helper/apps.js` on settings in memory.

Two things differ on purpose. Pins are written to this Home's own settings (`pinnedInputs`) instead of `POST /api/inputs/pin`, so Classic keeps its own. An input opened with Open in the options of its tile counts as the last one used, as it does with OK. An answer that arrives after Home was left opens nothing.

## Running apps, Switch and the service

`tests/service.rs` sends every request of the native Home through Classic's own service code (`helper/apps.js`, `helper/running.js`) on a made-up TV and hands the real reply back. Add a part of the service to `tests/service.mjs` to test another feature the same way.

Switch stays Classic's separate overlay app. Home asks the service to open it, gives up the remote while it is in front and returns to the same place. The list of running apps closes when Home is left, and an answer that arrives after that opens nothing.

`Home::relaunched` takes the parameters Home is started with (`calmFind`, `calmFromSwitch`, `inputs`, `live`, `guide`). The pinned SDL runtime raises the window on a relaunch and offers no call to read its parameters, so the service keeps them for a few seconds and hands them over on `GET /api/native/wait` (next section).

## The service connection and the kept settings

On the TV Home talks to the shared service on 127.0.0.1:8765 (`src/client.rs`, one short thread per request, at most 12). The desktop keeps its made-up TV unless `--service 127.0.0.1:PORT` names a real one, with `--data FOLDER` for its files:

```sh
mkdir -p target/tv && node tests/server.mjs target/tv 8790     # the real server and parts on a made-up TV
target/debug/calm-home --service 127.0.0.1:8790 --data target/tv/own
```

`helper/home.js` decides which Home is meant. The native one gets Calm's own actions when it is the chosen Home, or when Classic's app is not installed. Classic, Luma and LG's Home are started exactly as before. `helper/native.js` answers for it only: its protocol version, the TV's language, a copy of its settings and why it was started. An older service without this part works too, but cannot say why Home was started.

The first start speaks the language of the TV's menus: webOS starts its apps with `LANG=C`, but its own file with the language can be read in the jail of the app (`words::system`). What the service says later wins and is kept.

webOS runs Home as a user of its own in a jail, where the folder of its package belongs to root. Home cannot make `data/` there. It asks the service once (`GET /api/native?folder=1`), and `helper/nativefolder.js` makes the folder for the user that the running program has. With a service that does not know the question nothing is kept beside the program.

Settings are kept twice, in the app's own folder (`data/`, or `~/.calm-native` when that cannot be written) and by the service in `native/profile.json`. An update of the package can remove the first one. Home reads the service's copy before it hands over anything, and the service gives the revisions. Home's own file also has `base`, the settings both had in common last. What differs from it was changed here and is still to be handed over:

| Home and the service | What happens |
|---|---|
| Home has no settings of its own, the service has some | Home takes them. What Home only shows of Classic is never handed over |
| The same settings | Nothing is written, the revision stays. So a lost answer or a second try does no harm |
| Only the service's changed | Home takes them |
| Only Home's changed | Handed over once |
| Both changed, different settings | Joined by the service (`merge` in `helper/editor.js`); names of different apps count as different settings |
| Both changed the same setting | Nothing is written. Home asks which one counts (`src/clash.rs`), once by itself and then in Customise. Both stay where they are until then, also over a restart. The service's earlier settings go to the earlier copies when Home's count. An answer that did not arrive is sent again, but counts only for the two it was about |
| The service's last file is damaged | It says that it gave the one before (`older`). Home hands over what it has only when the service had agreed to later settings of it than these; else the table above applies. A power cut does not damage it: the file is there at every moment |
| No answer, or one without a profile | Home goes on with what it has and hands over nothing |

Names of inputs, the last input and the TV's language are no settings: they are kept in Home's file without a new revision and go along with the next change. Until the first change here, Classic's settings are followed and only read. Home cannot send a request that changes `config.json`, the theme or the takeover: `client.rs` refuses it.

When the service does not answer, Home draws what it kept, asks again (six quick tries, two minutes of slower ones, then once a minute while it is in front) and opens dock apps that LG itself still lists through `luna-send-pub` or `luna-send`. An app is never started twice: once the service was reached, no other way is tried.

To check on the TV: which of the two folders can be written, whether the app may run `luna-send-pub`, and whether it can read `/media/developer/calmtv/themes`.

`node tests/identity.mjs` covers the choice of Home, start requests, storage, LG's ad services, the VPN and the remote's keys next to Classic and Luma. `tests/link.rs` runs Home against the real server, and against ones that are old, away, hanging or broken.

## Settings from a paired device

A device with the permission "Edit the Home settings" changes the kept profile through `helper/editor.js`. The service hands Home two kinds of news on the request Home holds open (`/api/native/wait`): `preview` shows settings without keeping them, `changed` means a newer profile is there. A preview ends with the first button, after two minutes, when another app comes in front or when the device ends it. `Home::profile` always returns the real settings, so a preview never reaches a file.

Both sides can change settings at the same time. Different settings are merged. For the same setting the device is asked. If both save in the same moment, the service joins them, and the TV's own change wins where they differ. `cargo test --test link` runs this with the service's real parts, `node ../tools/editor-check.mjs` with the real page in a browser.

### Files and earlier settings

`helper/backup.js` writes and reads the settings file (`calm-tv-settings`, version 1) and keeps five copies on the TV before a device changes something. When the format changes, raise `VERSION` and keep reading the older ones: `tools/test/backup.test.js` has one of each kind, also the profile this Home keeps and Classic's settings. Home shows **Earlier settings** in Customise only while the service has copies.

**Status and copies** (`src/health.rs`) reads the same list, and with `?id=` what going back to one would change. It asks when it is opened and every ten seconds while its first page is in front, and writes nothing. A new setting needs its name in `src/clash.rs`, and in `USUAL` of `backup.js` what it is like when nobody chose it. The preview answers from `fixtures/copies.json`; with `--leaves` it answers once and then no more.

### Own pictures

`helper/gallery.js` keeps up to 12 pictures. The setting `pictures` `{on, show, every: day|hour|off, contrast: soft|normal|strong}` says which ones Home shows. `src/pictures.rs` chooses today's or this hour's, `client.rs` reads it beside the drawing and keeps the last one next to the settings, so it is there before the service. Every picture is measured in 576 areas and darkened (lightened for a light design) until text reaches the chosen contrast. To see one behind a design on a desktop:

```sh
target/debug/calm-home --theme verre --picture photo.jpg --contrast normal --shot target/picture.png
```

### Dashboard

An optional page of widgets on a grid of 4 by 3, off by default: `src/dashboard.rs` (places, keys), `src/widgets.rs` (what each widget says) and `src/dashboard_view.rs` (drawing). Customise shows its row only when the service names `widgets` among what it can do (`GET /api/native`). Turning it on adds one button above the dock, or asks which one it replaces when there are twelve; no key of Home changes. It closes with Back, with Home, when another app opens and when the idle screen is due. `helper/widgets.js` gets the data within limits and `Home` asks for it only while the page is open. The preview shows made-up data from `fixtures/widgets.json`. `--actions` opens the list of named actions with two made-up ones. To see the dashboard, use `--dashboard`, for example with `--sample-weather 3 --play "Right" --shot target/dashboard.png`.

### Remote buttons pressed twice or held

`helper/presses.js` tells the presses apart. The hook runs its command when a button goes down and logs every press and release, so nothing in the hook changed. `tools/test/presses.test.js` plays a remote against the real hook log format, with a repeating button, a slow start of the command and simulated HDMI devices. `--presses` shows the rows in the desktop preview. Not checked yet on a TV: how fast the script starts, and whether the hook notices changed binds at once.

### Guest Wi-Fi

`helper/guest.js` keeps the network and hands it over only while Home shows it (`POST /api/native/guest`). `src/guest.rs` draws the code and `src/qr.rs` makes it, versions 1 to 12 with correction level M. `cargo test --test qr` compares every version with the encoder of the manager. `--guest` shows a made-up network in the desktop preview.

## Quick settings and Remote buttons

Picture mode, sound mode, sleep timer, its warning and screen off stay in Classic's overlay panel and in LG's own settings. Home asks the service to open the panel. The Remote buttons screen (`src/remote.rs`, `src/remote_view.rs`) stays open while a button is taught, because that button still opens its own app once. The Home button then only brings the result into view.

At most six cards are on screen and the list follows the focus. The desktop answers every lesson with a made-up button. To see it, use `--play "Up,Right,Right,Right,Right,Right,ok,Down,ok,ok,Down,Down,ok"`.

## Live TV

Live TV is a web app of its own, `com.calmtv.live` (`live/`), because only a page gets the TV's video player. `live/build.mjs` builds it from Classic's files: the markup, `live.css`, `live.js` with a few changes (`CHANGES`) and only the shared functions it uses, and next to it `qrcode.js` for the setup with a phone. `live/shell.js` starts it, gives it the keys, also when they are released, and goes back to Home.

Home opens it through the service with `live`, `guide` and `clock`. With Live TV switched off, Home never opens it. The app releases the video as soon as it is hidden and closes after a second, so it uses no memory while Home is on screen.

Differences from Classic: a page that the TV kept looks whether it still has the right playlist before it plays on, and **More** does not offer the panel for the picture and the sound, which belongs to Classic's Home (the changes in `live.js`; the build stops when such a place is not there exactly once). Classic's row of favourite channels over the dock does not exist in the native Home; the favourites are in Live TV itself. The colours are always the dark ones, since the dark text of a light design is unreadable there, and the typeface is LG's. The last channel is kept by this app, apart from Classic's. Favourites and recent channels are the service's and stay shared.

`node tests/live.mjs` tests the app in a headless Chrome or Brave with the real `helper/live.js`, a made-up playlist and films recorded by the browser. Its three parts, `guide`, `player` and `waits`, run at the same time. The player part waits less long for a dead stream than the TV does. `--shots` keeps pictures in `target/`. The pairing page listens on port 8766 for a few seconds.

The Guide button on the remote (`scripts/guidekey.sh`) asks the service for Live TV when the native Home is in use, and starts this app itself when the service does not answer.

## VPN

`src/vpn.rs` shows the service's VPN: its state after the date, the top button, the menu in Customise and the row in an app's menu that pauses it. Home reads it once at the start, every 20 seconds while it is on, and on each return. Server files and keys never reach Home. The simulator's phone sends a made-up server a moment after the pairing page opens.

Names in menu rows are never shortened for their detail now. A long detail goes on two lines, so the pairing address can always be read.

The service ignores the `com.calmtv.` overlays when it decides whether to pause the VPN. Our Homes and Live TV count, so the VPN is on again after leaving an app that pauses it.

## Voice, notifications and Home Assistant

These stay in the service and the manager app, unchanged. A notification or a voice card opens in its own window over whatever is in front. The native Home starts and shows none of it, and drops the settings `voice`, `notifyApi` and `vpn` should they ever arrive, so no token can reach its files.

`node tests/interfaces.mjs` runs the real service parts with made-up senders and a made-up Home Assistant: off by default, refused senders, a replaced token, switching off, lockout, failures and what is left in replies, the log and Share log. The microphone and the speech recogniser need the TV.

## System panel and upkeep

0 three times on Home opens the System panel (`src/system.rs`): memory, processor, network, storage, the OLED panel's own counters and the largest programs. It reads every two seconds while it is open and Home is in front, and never otherwise.

Preloading, debloat, memory compression, storage trimming, diagnostics and the manager stay in the service. `node tests/upkeep.mjs` runs the real parts and the boot script with the native Home as the chosen one. The old takeover of LG's Home (the mount) stays off in every case, and the manager refuses to start it.

## Names in other scripts

The packaged typefaces cover Latin. LG's own faces (`LG_Smart_UI-Regular`, `-Bold`, `-Light`) hold 14,000 glyphs, and reading one completely took a C4 0.9 seconds and 50 MB. They are mapped like the other fonts of the TV, and only the letters that are drawn are read (`fallback::Mapped`). Any other character is looked up in the fonts of the system the first time it is drawn: `/usr/share/fonts` on the TV and desktop Linux, `/System/Library/Fonts` on a Mac. At most six fonts are opened, as memory maps, and at most 24 searches are made. A sign no font has is left out and an unknown letter shows as `?`.

`--fixture scripts` shows Japanese, Korean, Arabic, Hebrew, Greek, Cyrillic and Chinese names. `CALM_EMBEDDED_FONTS=1` turns the lookup off. Arabic is joined and set from right to left in a simplified way. Characters shared by Chinese and Japanese take the shapes of the first font found. Which fonts LG installs is only known after the TV trial.

## What is in the packages

`sh arm.sh` ends with `audit.py`, which opens the finished packages. [packages.json](packages.json) says what each of the three holds: its control fields, the manifest of every app in it, every file, which files may be run, what each program is made for and loads (read from the finished file), the checksums of the programs that are taken as they are, and the licence of each program, library and typeface of others. The notices must be those of `Cargo.lock` at that moment. Anything else is a mistake, in either direction. After a change that is meant, look at what the new file is, its mode, what it loads and what it reads, and correct that entry by hand. `python3 audit.py --accept PACKAGE.ipk ...` writes all lists anew; read the difference in Git, for it accepts whatever is there. With all three packages it also checks that they are of one build and expect each other's versions. The manager is there to set up a TV, so the rules about taking over, keys and settings do not apply to it, and the audit says so.

It fails for scripts that run at installation, private data (this computer's folder names, name and Git address, keys, home network addresses), words of the Home takeover, the input hook or other launchers' settings, asked permissions, files outside the app's own folder, wrong file modes and missing licences. It then looks for private data in everything Git keeps. `python3 tests/audit.py FOLDER` breaks 45 things, one at a time, in good packages of that folder and wants the right complaint for each. Give the audit any other package too: `python3 audit.py ../dist/*.ipk`.

`python3 audit.py --manager` needs no package: it builds the manager of the present sources in a folder of its own, audits it and deletes it. That takes three seconds and says from which commit it was and the checksum. `dist/`, `target/` and the candidates are neither read nor written, so an old package cannot stand in for the new one. A new file in `helper/` or `scripts/` fails here until `packages.json` names it. It is the first check of `check.sh`, of the acceptance and of `candidate.sh`, before anything is built there. `python3 tests/audit.py --manager` breaks this package, and tries the command in a copy of the sources.

`arm.sh` replaces the folder names of this computer in the program, so two builds in different places are the same.

SDL's own library contains code that reads gamepads from `/dev/input`. Home starts only the screen and events of SDL.

## A candidate for a trial

`sh candidate.sh` turns one commit into `target/candidates/COMMIT`: the packages of the native Home, its Live TV and the matching service, `trial.sh`, the commit, the checksum of every file they put on a TV (`FILES`) and of the packages themselves (`SHA256SUMS`). `target/candidates/verified` leads to the last one that passed. It refuses uncommitted changes and installs nothing.

Everything happens in a folder of its own, `target/candidates/building.*`: the manager against `packages.json`, which takes seconds; two builds, in this checkout and in a copy somewhere else, that must have the same three packages byte for byte; `verify.py`; the audit and its own checks; the rehearsals with the packaged script, the one of recoveries in four parts at once. Then `verify.py` looks once more, the sources must still be that commit, the folder gets its name, and `verified` changes in one step. When anything fails or stops before that, the script says `NO CANDIDATE`, the earlier candidates stay as they are, and the folder is kept with its logs. It may be deleted. A second build of the same commit has to give the same files; another result is refused and the first one stays. `target/candidate` (c38a3a519d70) and `target/candidate-99b7fc55` are from before this and are never written to.

`python3 verify.py FOLDER` looks at any candidate and changes nothing: the files are exactly those of its manifest and unchanged, there is one package of each part, the builds they name are its commit, `FILES` is theirs and `trial.sh` is the script of that commit. `--build COMMIT` also wants every package to name that commit; 99b7fc55 is older than that rule and passes only without it.

`node tests/builder.mjs` tries the real `candidate.sh` in a disposable repository with stand-ins for the slow parts: 18 things that go wrong, the power cut after every command, and 14 spoiled candidates for `verify.py`.

`trial/trial.sh` runs on the TV, only after its owner has approved the trial. [The owner guide](TRIAL.md) has the commands and the worksheet. Its steps are `look`, `save`, `add`, `service`, `measure`, `times`, `compare`, `undo` and `home`. No step chooses the native Home or writes to Luma, Home Chooser or LG's files. What each way back changes is [below](#what-classic-keeps-and-what-a-way-back-changes).

`node tests/trial.mjs target/candidates/verified` rehearses all of it on a folder that stands in for a TV. Classic of `27ac0b7` is built and set up there by its own scripts, and the real Luma and Home Chooser packages are used where `../../c4-luma-test` has them. Every file is compared before and after, also after a damaged package, an installation that stops half way, an app that cannot be removed, a broken service update, a TV without room, and a dark screen with a service that never answers. The installer, the app manager and the running service are stand-ins, so how LG's real installer behaves is for the trial.

### Acceptance

`sh check.sh` is for the work on the code. It ends well without a candidate, and it goes on where an older candidate no longer fits the audit; it prints `NOT RUN` then. That is no acceptance.

```sh
node accept.mjs run SUITE     # one suite of acceptance.json, in the background: some take minutes
node accept.mjs all           # every suite that has not passed yet, then the decision
node accept.mjs               # what is there and what is missing for the present commit
node accept.mjs COMMIT        # the same for an earlier one, after which only native/*.md changed
```

[acceptance.json](acceptance.json) names the suites, the command of each, the words it has to say (`says`), the files it has to leave with the fields they need (`keep`), and the Home it has to try with the tools that must say so (`program`). Set `CHROME` where the browser is not found, and run `starts` with nothing else going on. `accept.mjs` ends with 0 only when every suite has passed on that very commit and the candidate of the commit is whole, is the one of the recorded build, and is `verified`. It ends with 1 when something failed and with 3 when it is incomplete: no result, one of another commit, a suite that ended with 3 or printed `NOT RUN`, `INCOMPLETE` or `skipped:`, no browser, no Node 8.12, a run that was cut off, a log that was changed or is gone, or a result older than 14 days or dated in the future. Stopped by a signal, it stops the suite with everything that began in it, writes that down and ends with 128 and the number of the signal (130 for Ctrl-C).

Every run has a folder in `target/acceptance/COMMIT/SUITE/` with its log, and nothing writes to it again. A suite writes its numbers to the folder `CALMTV_OUT`, which is `out/` in there, new and empty: no file from another run, whatever its date, and none of a run at the same time can count. Half a file and one without its fields count for nothing. `result.json` has the commit, the computer and its tools, the times, how it ended, the outcome with its reason, how many lines failed or were skipped, how many tests cargo ignored, and the checksums of the files and of the program.

The pictures, the comparisons and the starts are those of the release build, made with `--locked`. Each tool has to say that it tried `target/release/calm-home`, made from this very commit, and the file has to be the same at the end. After a failure the next run needs `--because "what is different"`, and the decision shows both. A suite that needs another computer (`legacy`) is run there on the same commit, and its folder is copied here.

`node accept.mjs all` goes through the suites in their order. What has passed for this commit stays and is not run again; what failed runs again only with `--because`. A suite that fails does not keep the others from running, except `manager`: without it there is no candidate, and nothing that takes long begins. Nothing is downloaded (`CALMTV_OFFLINE`, for `tools/check.sh` and the old browsers): what is not on this computer is named and leaves it incomplete. Run `sh tools/check.sh --chromium` once by hand to fetch Node 8.12 and the old browsers.

What `accept.mjs` prints names no person, home folder, address or key. The line that begins with `For the log:` says all of it at once. The logs in `target/` are kept as they were written.

`node tests/accept.mjs` tries the decisions with made-up builds.

### Desktop removal rehearsal

From `native/`, run `node tests/removal.mjs` with no arguments. It creates its own temporary tree and rejects unsafe roots, links, changed markers and unreviewed source before running a redirected copy. Only the test commands are on its search path. They record service, package and power requests and simulate file operations inside that tree. The chooser probe checks the test command independently. The rehearsal compares file hashes and permissions for all four combinations of the retention and reboot flags.

When changing `uninstall.sh`, review its paths, redirects, shell builtins and commands before updating the pinned digest in the test. Add stubs and assertions for new operations. Never run the production uninstaller on the desktop.

### What Classic keeps, and what a way back changes

Three scopes, never mixed:

| Scope | Changes | Leaves |
|---|---|---|
| `undo` | Program files of the service and its four apps, the start script, the native Home as the chosen one, the two new apps | Everything in the table below, and every other app |
| Restoring Classic's data, only the groups asked for, after a preview | The files of these groups: exactly the bytes, modes and links of `before/`. A file that was not there then goes away. All of it is kept first, so it can be taken back | The other groups, programs, and what the native Home keeps |
| Never by a step of the trial | | `native/` in the service's folder (profile, earlier settings, pictures, calendar, guest Wi-Fi, named actions, widgets' data), the trial's folder, `data/` of the two new apps until they are removed |

`before/state` lists every file that was there. A file that is not in the list was absent, so nothing else has to be written down for it. Paths are in the service's folder unless they begin with `/`.

| Group | Files | What it is | Written by |
|---|---|---|---|
| `home` | `/var/lib/webosbrew/homechooser/home` | the chosen Home | Home Chooser |
| | `DISABLE` | LG's Home in place of Classic's old takeover | `home.js`, `undo-home.sh`, `bootstrap.sh` |
| `settings` | `config.json`: `dock` `hidden` `sort` `clock` `topbar` `tiles` (icons, names and sizes) `hdmi` (names of inputs) `idle` `night` `weather` `place` | what Classic's page saves | `apps.js` |
| | `config.json`: `theme` | design and accent | `theme.js` |
| | `config.json`: `pinnedInputs` | inputs on Home | `apps.js` |
| | `config.json`: `keys` `remap` `presses` `picker` | learned buttons, buttons given to apps, pressed twice or held, how the Inputs list opens | `manager.js`, `inputkey.js` |
| | `config.json`: `options` | debloat, Input key, Live TV, Switch, storage, memory | `manager.js`, `preload.js`, `zram.js`, `fstrim.js` |
| | `config.json`: `notifyApi` `voice` `vpn` `releasesUrl` | notifications from the network, voice, the VPN's switches, another source of updates | `notifyapi.js`, `voice.js`, `vpn.js`, by hand |
| | `picker-mode`, `channel`, `source` | how the Inputs list opens (for the script), the update channel, another repository | `inputkey.js`, `updates.js` |
| | `DISABLE-DEBLOAT`, `/var/lib/webosbrew/init.d/15-calmtv-debloat` | the debloat at power-on | `debloat.js`, `bootstrap.sh` |
| `live` | `live/` | playlists and logins, guide, favourites, last channel | `live.js` |
| `vpn` | `vpn/` | tunnels with their keys | `vpn.js` |
| `voice` | `voice/` | the recogniser, downloaded on request (its keys are in `config.json`) | `voice.js` |
| `phone` | `phone/`, `phone-tls/` | paired devices, the certificate | `devices.js`, `phone.js` |
| `themes` | `themes/` | downloaded designs | `theme.js` |
| `usage` | `usage.json` | what was opened how often | `apps.js` |

In no group, because the service makes them again or they describe the TV and not a choice: `tv.json`, `preload-base.json`, `compat.json`, `backup/`, `trim.json`, `update.json`, `update-last.json`, `update-news.json`, `last-error.txt`.

Outside the service's folder, and in neither the copy nor a comparison:

- The language: Classic has no setting of its own and follows the TV's.
- `/home/root/.config/lginputhook/keybinds.json`: which command a button runs. The service writes its own binds again from `config.json` within 30 seconds of its start and leaves those of others alone.
- What Classic's page remembers in the TV's browser: the last pictures and names of Home for a fast start, the last input and its devices, the keyboard of Find, the last channel. It is made again while Classic is used.
- LG's settings (picture, sound, network) and which apps LG keeps ready.

`src/times.rs` writes the native Home's own times, for a trial only: a file named `measure` next to the program switches it on (`trial.sh measure`), and nothing is written without it. On a computer, `--data FOLDER` with that file in the folder does the same. The file is next to the program, or in the home folder of the user when Home cannot write there. `trial.sh times` and `tools/numbers.mjs` look in all of these places, also in the `times-old.txt` that made room, for the session whose number is in `measure` or was asked for. When it is missing, or in two files, they say so and never take another one.

## Which parts belong together

Home, its Live TV and the service are three packages. Each says what it is, and none is trusted for having the right name or version:

| Where | What it says |
|---|---|
| Home, `parts.json` | `schema` (1), `build` (the commit, empty when nobody gave one), `service` (the oldest version that has all it needs), `live` (its Live TV), `protocols` (`from`, `to`) |
| Live TV and the service, `BUILD` | the commit, only with one |
| The running service, `/api/version` and `/api/native` | its version and `build`, read once when it starts: new files do not change what an earlier process says |
| `/api/native` | also `protocols` and `can`, the features by name |

`candidate.sh` gives all three the commit (`CALMTV_BUILD`). `package.py` reads Home's protocols from `src/link.rs` and refuses to build a package when
the service of the same sources speaks none of them. These builds are for local trials: none is a public release or has its own version number.

A protocol gets a new number when an older side could do harm by not knowing the difference. A new feature gets a name in `can` instead.

| Protocol | What is said |
|---|---|
| 1, never released | settings and actions without what they were based on; the service said `protocol: 1` |
| 2 | a change says which settings it began from, a yes which steps were on the screen |

Home uses the newest protocol both sides speak. Without one it lists and opens apps, shows the inputs and keeps its settings itself, and it sends the service
nothing of its own. The field of protocol 1 is gone, so that a Home from then does the same with a service of today.

Home asks `/api/native` again with every new list of the apps: at a start, on the way back to Home and after an outage. Another process can take over the port
without Home noticing a pause, so each answer replaces what the one before could do. The manager compares the running process with the files in its
folder (`replaced` in `helper/matched.js`) and asks for a restart when they differ. Nothing is started, stopped or installed because of it.

`node tests/pairs.mjs --table` runs the real Homes and services of today, of candidate 99b7fc55 (old) and of Classic 1.10.0 with each other on made-up TVs, each with
Live TV 0.1.0, without it and with 0.0.9. Apps open in all 18, no other Home is chosen and nothing is installed or removed. Live TV opens whenever it is
installed. A scene and the sleep timer, both made to run at once, are pressed once each without a yes:

| Home | Service | Manager, with Live TV 0.1.0 | none or 0.0.9 | Settings kept by | Carried out |
|---|---|---|---|---|---|
| today | today | match | missing: Live TV | both | the timer; the scene asks |
| today | old | match (see below) | Live TV | Home | nothing, and nothing is asked for |
| today | Classic 1.10.0 | says nothing | says nothing | Home | nothing, and nothing is asked for |
| old | today | unknown, incomplete | the same | Home | the timer; the scene is refused |
| old | old | match | Live TV | both | both, the scene without a question |
| old | Classic 1.10.0 | says nothing | says nothing | Home | nothing |

The manager's answer comes from the service, so an older service can only say what it knew: the one of 99b7fc55 compares version numbers, finds 1.10.0 in both and
calls that a match. Home finds out by itself and stays with what works. After a trial's `service` step the manager is the one of today.
