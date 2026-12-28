# Testing and CI

## All checks in one command

```sh
sh tools/check.sh
```

runs everything a push or a release needs:

1. the tests in `tools/test` under **Node.js 8.12.0**, the version webOS 5 and 6 ship (downloaded once from nodejs.org. The
   archive stays in `~/.cache/calmtv`; every run checks its checksum, unpacks it anew and wants the program to say `v8.12.0`);
2. the same tests under the Node.js of your computer, when it is another version;
3. a check that the launcher and the manager pages are built from their sources (`node tools/build-pages.js --check`).

With `--chromium` it also runs every page a TV gets (launcher, manager, Inputs picker, notification card, the native Home's Live TV app) in **Chromium 68 and 79**, the browser engines of
webOS 5 and 6 (`tools/oldchrome.js`, headless, against a stand-in service): a page that throws a script error there or does not draw
its tiles, rows, inputs, card or channels fails the check. `node native/tests/pages.mjs` opens the same pages in a current browser. The engines are Chromium snapshots from Google's storage (`tools/engines.js`, about 100 MB each,
downloaded once). Every run checks the archives against pinned SHA-256 sums and unpacks them anew, and an engine has to say the version it is
counted for, before the first page and with each page. `CALMTV_SHOTS=<folder>` keeps a screenshot of every page per engine; CI keeps them as an
artifact of each run.

An Apple-silicon Mac without Rosetta can run neither Node 8.12.0 nor the old engines. There the command downloads nothing, runs the rest,
and ends with code 3 and `INCOMPLETE`: that is not a pass. The same where an archive is missing and cannot be downloaded. Another program in the
place of Node 8.12.0 or of an old engine ends with code 1.

Nothing leaves your machine apart from the downloads. One area of tests on its own: `node tools/test.js live` (the names are
the files in `tools/test` without `.test.js`), or `node tools/test/live.test.js`.

## Types, lint and formatting

`package.json` lists the development tools: TypeScript, ESLint and Prettier. None of them is shipped; the service and the pages have no
dependencies. After `npm install` once, `tools/check.sh` (or `node tools/lint.js`) also runs:

- **TypeScript** on the service (`helper/*.js`), from the code and its JSDoc comments, without compiling anything (`tsconfig.json`).
  It found a missing `http` import in the voice setup page that no test had reached.
- **ESLint** on the service, the scripts and the tools, and on the script of every page the TV loads, as ES5 with the TV's globals
  (`eslint.config.js`): a name that is used but never defined, a variable declared twice, unreachable code.
- **Prettier** in check mode. `npm run format` formats the code and rebuilds the pages.

## The tests

Each file in `tools/test` is a small program that prints one line per check (`ok` or `FAIL`) and runs in a fresh process with its own
temporary folder; `helper/paths.js` points the service's folders there. Local servers stand in for GitHub, playlists, Home Assistant
and the TV's own services.

| File | What it checks |
|---|---|
| `api.test.js` | Starts the real service (`helper/helper.js`) with a stand-in for `luna-send` and calls the routes of the [service API](../api.md) (Memory and ads has its own tests). The replies must equal `tools/test/golden/api.json`, recorded from version 1.5.16: a change inside the service cannot change what the launcher, the manager and the scripts see. Record again (`--record`) only when a change of the API is intended. |
| `service.test.js` | Every service file parses and loads; nothing needs a Node newer than 8.12 (optional chaining, `fs.rmSync`, the `timeout` option of an asynchronous child process, ...); TV paths only in `paths.js`. |
| `pages.test.js` | The page scripts are ES5 (parsed with a vendored copy of acorn), nothing in the pages is newer than Chromium 68, and the built pages match their sources. |
| `tvprofile.test.js` | The per-TV decisions for webOS 5, 6.5, 25 and 26 and an unknown TV, from the service and from the shell; the boot takeover's `rescanHome` and `afterSam`. |
| `boot.test.js` | The Home takeover at boot with stand-ins for `luna-send`, `mount`, `systemctl` and the rest: the rescan and the `sam` fallback, an input or app in front left alone, no answer from the app manager, the web Home, the background start and its guard, the fast start, the AirPlay crash report, a language left changed; `power-report.sh`. |
| `preload.test.js`, `zram.test.js`, `fstrim.test.js` | Memory and ads (from the upstream project): the preload policy, compressed memory, the weekly storage trim, with stand-ins for LG's preload manager, `/proc` and `/sys/block`. `node tools/saved-check.mjs` shows in a browser what the manager says while the TV's disk refuses. |
| `scripts.test.js` | The shell scripts parse; an update keeps the options the user chose; the setup asks `tvprofile.js`; the debloat's `/etc/hosts` lines (the country servers, on a file) and fallback; the language helpers of `jtool.js`. |
| `manager.test.js` | Options, keys and the Input-key modes in the manager API; the settings store and its change log. |
| `updates.test.js` | Update checks against a stand-in for the GitHub API: stable and test channels, builds of one version, a dropped connection. |
| `fetch.test.js`, `netcompat.test.js`, `diag.test.js` | The HTTP client (redirects, gzip, limits, dropped connections, time limits), the Node 8 compatibility layer, starting programs. |
| `pagekey.test.js` | Who may use the service: `Host`, the key in the installed pages, when a page without it is refused and what opens the service again. `node tools/key-check.mjs` tries it in a browser, with a web page that attacks. |
| `live*.test.js`, `xtream.test.js` | Live TV: playlists and guides with what providers really send, also in pieces of a few bytes (`livelist`); reading again, failures, another provider, a restart (`liverefresh`); a disk that refuses or a service that ends at any moment (`live`, `live-disk`); the phone page and strangers on the network (`livepair`, `livepage`); a badly behaved provider (`liveodd`, `livesafe`). |
| `mask.test.js` | What the report, the diagnosis script and the last operations hide. |
| `theme.test.js`, `voice.test.js`, `notifyapi.test.js`, `picker.test.js` | One feature each. |

A fix needs a test that fails without it, whenever the bug can be reproduced without a TV.

## Pages

The built pages are plain HTML files, so they can be opened in a desktop Chrome with a small mock of the service on
`127.0.0.1:8765` and driven with scripted key events (`tools/theme-preview.mjs` does this for the home screen). That is how the launcher, Live TV and manager screens are checked before they
go to a TV. The mock needs to answer `/api/apps`, `/api/live/*` and `/api/manager/*` with the shapes in [Service API](../api.md).

!!! note "What cannot be checked on a computer"
    Playback of real streams, the TV's remote and pointer, the on-screen keyboard and anything that depends on LG's compositor
    need a TV.

## Timings on a TV

The launcher, the Inputs picker, the Input key and Live TV write short `perf` lines to the service log: how long the launcher takes to
draw (from the saved layout, and with the service's answer), how long from the Input key to the picker on screen, and how long from
choosing a channel to moving picture. After using the TV for a while,

```sh
sh tools/perf-tv.sh <tv-ip>
```

prints them (read-only, over SSH).

`node tools/live-perf.mjs` measures Live TV's screens in a browser on your computer, with 10,000 made-up channels and a slowed-down
processor: from a key to the painted answer, the work each key makes, memory. `--at <folder>` measures another checkout, to compare two
versions one after the other; the numbers are not those of a TV. `tools/oldchrome.js` prints the launcher's time in Chromium 68 and 79 on your computer, which is
only a rough comparison: a TV is slower.

## Continuous integration

| Workflow | When | What |
|---|---|---|
| `test-build.yml` | Every push to a branch other than `main` | Runs `tools/check.sh --chromium`, builds the package with the commit in a `BUILD` file and publishes it as the pre-release `test-<branch>` |
| `checks.yml` | Pull requests and pushes to `main` | Runs `tools/check.sh --chromium` and builds the package |
| `docs.yml` | Pushes that touch the documentation | Builds this site; deploys it to GitHub Pages from `main` |

A test build appears in the manager app's **Update channel** list; see [Test builds](../managing.md#test-builds).

## Documentation

```sh
python3 -m venv .venv && . .venv/bin/activate
pip install zensical
zensical serve      # http://localhost:8000, rebuilds on change
zensical build --clean
```
