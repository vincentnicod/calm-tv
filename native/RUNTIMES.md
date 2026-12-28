# Runtimes: what ran and what did not

webOS 5 and 6 have Node.js 8.12 and the browser engines Chromium 68 and 79. The TV this was tried on runs webOS 25, with newer ones. A check with something newer, or with something that only looks old, never counts as one with the real thing. These are five separate results.

| Runtime | Where it is on this Mac | Result on 23 December 2026 |
|---|---|---|
| Modern Node, `v24.14.1` arm64 | installed | **Passed.** 1466 checks in 48 files (`node tools/test.js`) |
| The same Node without what 8.12 lacks ([tools/node8.js](../tools/node8.js)) | the same program | **Passed, and is no Node 8.** 1466 checks (`--as-node8`). It finds a use of something newer. The bugs, timing and TLS of Node 8 are not in it |
| Node.js `8.12.0` itself | a program unpacked earlier in `~/.cache/calmtv`, x86-64. It no longer counts: see below | **Did not run.** `Bad CPU type in executable`: this Mac is arm64 and has no Rosetta |
| Chromium 68 (revision 555668) itself | not downloaded | **Did not run.** Exists for x86-64 only |
| Chromium 79 (revision 706915) itself | not downloaded | **Did not run.** Exists for x86-64 only |

This Mac has no virtual machine or container program either. The modern browser of the local checks is Brave (Chromium 157, `CHROME=` for another).

## Which pages each check loads

| Page | Static rules (ES5, nothing newer than Chromium 68) | Modern browser | Chromium 68 and 79 |
|---|---|---|---|
| Launcher (Classic) | `tools/test/pages.test.js` | `tools/calm-check.mjs`, `tools/theme-preview.mjs` | [tools/oldchrome.js](../tools/oldchrome.js) |
| Manager | the same | `tools/c4-check.mjs`, `tools/removal-check.mjs` | the same |
| Picker: Inputs, Quick settings | the same | `tools/switch-check.mjs`, `tools/house-check.mjs`, `tools/c4-check.mjs` | the same |
| Notification card | the same | `native/tests/pages.mjs` | the same |
| Live TV app, built by [live/build.mjs](live/build.mjs) | ES5 only, by its build | `native/tests/live.mjs`, `native/tests/pages.mjs` | the same, built on the spot |
| Native Home | is no page | is no page | not needed |

`native/tests/pages.mjs` opens every page of the old-engine check, with the same made-up service, in the modern browser: all seven draw and throw no error (Brave, Chromium 157). It fails when a page that ships is missing from the list. It is part of `native/check.sh` and says nothing about Chromium 68 and 79.

## How to run the missing ones

On an Intel Mac, a Mac with Rosetta or Linux x86-64, with Node 22 or later installed too. It downloads about 200 MB once, checked against pinned sums, and contacts no TV:

```sh
sh tools/check.sh --chromium
```

The cache keeps the archives. Every run compares them with the checksums in [check.sh](../tools/check.sh) and [engines.js](../tools/engines.js), unpacks them into a new folder and asks the programs for their version: `v8.12.0`, and Chromium 68 and 79. Each page also has to be opened by the version it is counted for. Another archive or another version ends with 1 before a single test. A program that lies unpacked in the cache is never started, so the archive of Node 8.12.0 (about 16 MB) is downloaded once more where only the program is. `tools/test/scripts.test.js` and `tools/test/engines.test.js` try this with made-up programs, which says nothing about the real ones.

Where the old programs cannot run, as on this Mac, the same command downloads nothing, runs the rest and ends with 3 and the word INCOMPLETE. The same where an archive is missing and cannot be downloaded. That is no pass.
