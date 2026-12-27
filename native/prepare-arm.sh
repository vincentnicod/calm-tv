#!/bin/sh
# Inputs are local archives only. Use a fresh folder if changing SDK revision.
set -eu
cd "$(dirname "$0")/target"
echo "954333694ab1fe1f7737e81a0be1e3188cdfffc1a119c81c86f5fcebf1857c45  sdk.tar.bz2
4ad566453d113bdd9ee96878176b97d28d9fa70503a62d83d55a351545abb334  SDL.tar.gz" | shasum -a 256 -c -
mkdir -p sdk sdl
if [ ! -x sdk/arm-webos-linux-gnueabi_sdk-buildroot/bin/arm-webos-linux-gnueabi-gcc ]; then
  tar -xjf sdk.tar.bz2 -C sdk
fi
sh sdk/arm-webos-linux-gnueabi_sdk-buildroot/relocate-sdk.sh
tar -xzf SDL.tar.gz -C sdl
echo "f564f7da624cec47168300d017f3ec822f41b5096f0ce1c96873eecd8614d446  sdl/lib/libSDL2-2.0.so.0" | shasum -a 256 -c -
