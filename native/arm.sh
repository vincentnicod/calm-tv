#!/bin/sh
# Local cross compilation only. No device, installation or post-install actions.
set -eu
cd "$(dirname "$0")"
sdk="$PWD/target/sdk/arm-webos-linux-gnueabi_sdk-buildroot"
tools="$sdk/bin/arm-webos-linux-gnueabi"
export CARGO_TARGET_ARMV7_UNKNOWN_LINUX_GNUEABI_LINKER="$tools-gcc"
export CARGO_TARGET_ARMV7_UNKNOWN_LINUX_GNUEABI_RUSTFLAGS="-C link-arg=--sysroot=$sdk/arm-webos-linux-gnueabi/sysroot -L native=$PWD/target/sdl/lib -C link-arg=-Wl,-rpath,\$ORIGIN/lib"
# This target counts in software unless told otherwise. Every TV that can load the pinned SDL has VFPv3 and NEON. Numbers are
# still handed over in the ordinary registers, as the libraries of the TV expect.
CARGO_TARGET_ARMV7_UNKNOWN_LINUX_GNUEABI_RUSTFLAGS="$CARGO_TARGET_ARMV7_UNKNOWN_LINUX_GNUEABI_RUSTFLAGS -C target-feature=-soft-float,+neon"
# The program must not name the folders of the computer it was built on, and is then the same on every one.
CARGO_TARGET_ARMV7_UNKNOWN_LINUX_GNUEABI_RUSTFLAGS="$CARGO_TARGET_ARMV7_UNKNOWN_LINUX_GNUEABI_RUSTFLAGS --remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}/registry/src=crates --remap-path-prefix=$PWD=native"
cargo build --offline --locked --release --target armv7-unknown-linux-gnueabi
cargo clippy --offline --locked --target armv7-unknown-linux-gnueabi -- -D warnings
elf=target/armv7-unknown-linux-gnueabi/release/calm-home
"$tools-readelf" -hd "$elf" | grep -E 'Class:|Machine:|Flags:|NEEDED|RPATH|RUNPATH'
python3 package.py
python3 audit.py target/com.cleanyourtv.calm.native_*_arm.ipk target/com.cleanyourtv.live_*_all.ipk
