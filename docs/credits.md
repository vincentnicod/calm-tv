# Credits and licences

CleanYourTV for LG webOS is **MIT** licensed (see `LICENSE` in the repository). The package also contains the following unmodified
third-party files. They are separate programs that our service starts; none of our code is linked with them.

## inputhook

The files in `third-party/inputhook/` (installed to `/media/developer/cleanyourtv/inputhook/` on the TV) are taken unchanged from the
release `org.webosbrew.inputhook` 1.5.1 of [Simon34545/lginputhook](https://github.com/Simon34545/lginputhook). They inject a small
hook into LG's input process so a remote button can run a command; we use it for the Input button.

| File | What it is | Licence | Source |
|---|---|---|---|
| `ezinject` | process injector | Zlib | [smx-smx/ezinject](https://github.com/smx-smx/ezinject) |
| `libinputhookpp.so` | the hook library (it statically contains frida-gum) | GPL-3.0 | [sundermann/inputhookpp](https://github.com/sundermann/inputhookpp) |
| lginputhook (the app is not shipped; its key ids and config format are used) | button remapper | BSD-3-Clause | [Simon34545/lginputhook](https://github.com/Simon34545/lginputhook) |

!!! info "GPL-3.0 notice for `libinputhookpp.so`"
    The file is distributed unmodified, in the form it has in the inputhook 1.5.1 release. Its corresponding source code is the
    `inputhookpp` project linked above (with frida-gum). Anyone who received this package can ask for that source from this
    repository's issue tracker, and we will provide it. This applies to that library only, not to the rest of the project.

## Code from cleanyourtv-WebOS

Calm TV started from [cleanyourtv-WebOS](https://github.com/lasharor/cleanyourtv-WebOS) (MIT, copyright cleanyourtv-WebOS
contributors, the same licence and notice as `LICENSE`). In December 2026 these parts were brought over from its `dev` branch
(commit `9e103b6`): `helper/preload.js`, `helper/zram.js` and `helper/fstrim.js` with their tests (copied, a header names the source),
and, written again for this project, the Home takeover without an app manager restart (`scripts/rescan-home.sh`, the language helpers in
`scripts/jtool.js`), the background boot with its guard, the fast start, the AirPlay crash report removal, `scripts/after-sam.sh`, the
per-country ad servers of the debloat, a fix to the update channel and the stale Live TV guide check.

## VPN (wireguard-go)

`third-party/wireguard-go/wireguard-go` (installed to `/media/developer/cleanyourtv/wireguard-go` on the TV) is
[wireguard-go](https://git.zx2c4.com/wireguard-go) 0.0.20250522 (commit `f333402bd9cbe0f3eeb02507bd14e23d7d639280`), unmodified, built
for 32-bit ARM Linux by `third-party/wireguard-go/build.sh` (Go 1.27.3, reproducible; hashes in `third-party/wireguard-go/SHA256SUMS`).
It runs the VPN's tunnel; our service talks to it over its control socket and is not linked with it.

| Component | Licence | Source |
|---|---|---|
| wireguard-go, copyright WireGuard LLC | MIT (`LICENSE-wireguard-go-MIT.txt`) | [git.zx2c4.com/wireguard-go](https://git.zx2c4.com/wireguard-go) |
| Go standard library and `golang.org/x/crypto`, `x/net`, `x/sys` (compiled into it) | BSD-3-Clause (`LICENSE-go-BSD-3-Clause.txt`) | [go.dev](https://go.dev/LICENSE) |

## Voice (optional download)

Nothing below is shipped in the package; the manager app downloads it on request. `voice/cytv-asr` (MIT, source in `voice/asr.c`)
is built against the Moonshine C header.

| Component | Licence | Source |
|---|---|---|
| Moonshine speech engine and models (`moonshine-voice` 0.1.5) | MIT | [moonshine-ai/moonshine](https://github.com/moonshine-ai/moonshine) |
| ONNX Runtime (inside the `moonshine-voice` package) | MIT | [microsoft/onnxruntime](https://github.com/microsoft/onnxruntime) |
| 64-bit GNU C library, libstdc++, libgcc (from `ubuntu-base` 22.04.5) | LGPL-2.1 / GPL-3.0 with runtime library exception | Ubuntu source packages `glibc` and `gcc-12` |

## qrcode-generator

`third-party/qrcode-generator/qrcode.js` is [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) 1.4.4 by Kazuhiko
Arase, unmodified, licensed under the MIT license. The manager app loads it to draw QR codes.

## Typefaces

The styles use Manrope, Geist, Instrument Serif, Instrument Sans, Hanken Grotesk and Sora, each by its project's authors, shipped with the
launcher as `app/font-*.woff2` under the SIL Open Font License 1.1 (each licence next to it as `app/font-*-OFL.txt`).

## Design

The home-screen design follows the Android TV project [CleanYourTV](https://github.com/Gathin23/cleanyourtv) (MIT). No code from
it is used.

Where the chip's temperature and the OLED panel's counters are on the TV, and the units of those counters, are taken from the
documentation of [Glasshouse](https://github.com/rorygallagher2024/glasshouse) by Rory Gallagher (MIT). No code from it is used.

## This documentation

Built with [Zensical](https://zensical.org).
