#!/bin/sh
# Every check before a push or a release, in one command:
#   sh tools/check.sh
# 1. the tests (tools/test.js) under Node.js 8.12.0, the version on webOS 5 and 6 (downloaded once from nodejs.org; the archive is
#    kept in ~/.cache/cleanyourtv, and every run checks its checksum, unpacks it anew and asks the program for its version; on an
#    Apple-silicon Mac the x64 build runs through Rosetta);
# 2. the same tests under the Node.js of this computer, when it is a different version;
# 3. the pages built from their sources are up to date (tools/build-pages.js --check);
#    types, lint and formatting (tools/lint.js), when the development tools are installed (npm install);
# 4. with --chromium: the pages in Chromium 68 and 79, the engines of webOS 5 and 6 (tools/oldchrome.js, about 200 MB downloaded once).
# Nothing is installed and nothing leaves this machine, apart from the one Node download.
# A computer that cannot run Node 8.12.0 (an Apple-silicon Mac without Rosetta) downloads nothing, runs the rest and ends with 3: incomplete.
# The same without the archive and without a way to get it, or with CYTV_OFFLINE=1, which downloads nothing at all. Another program in its place ends with 1, before a single test.
set -e
cd "$(dirname "$0")/.."
case "$(uname -s)-$(uname -m)" in
  Darwin-*)               P=darwin-x64;   H=ca131b84dfcf2b6f653a6521d31f7a108ad7d83f4d7e781945b2eca8172064aa ;;
  Linux-x86_64)           P=linux-x64;    H=3df19b748ee2b6dfe3a03448ebc6186a3a86aeab557018d77a0f7f3314594ef6 ;;
  Linux-aarch64|Linux-arm64) P=linux-arm64; H=781ecf1ecb14b4c671ef0732988636282d6fb7071c4bd52567f663b008796bc9 ;;
  Linux-armv7l)           P=linux-armv7l; H=9c564069c5c9f0c9062cb399db02670c79fc4a2a079e67edcc5785a73a663f6e ;;
  *) echo "no Node 8.12.0 build known for $(uname -sm)"; exit 1 ;;
esac
C="${XDG_CACHE_HOME:-$HOME/.cache}/cleanyourtv"; A="$C/node-v8.12.0-$P.tar.gz"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT; trap 'exit 130' INT; trap 'exit 143' TERM
REAL=1; WHY=
if [ "$(uname -s)-$(uname -m)" = Darwin-arm64 ] && ! arch -x86_64 /usr/bin/true 2>/dev/null; then
  WHY="Node 8.12.0 and the old Chromium need Rosetta on this Mac"
elif [ ! -f "$A" ] && [ -n "$CYTV_OFFLINE" ]; then
  WHY="Node 8.12.0 is not in the cache, and CYTV_OFFLINE forbids a download"
elif [ ! -f "$A" ]; then
  mkdir -p "$C"
  { curl -fsSL "https://nodejs.org/dist/v8.12.0/node-v8.12.0-$P.tar.gz" -o "$T/n.tgz" && cp "$T/n.tgz" "$A.$$" && mv "$A.$$" "$A"; } ||
    WHY="Node 8.12.0 is not in the cache and could not be downloaded"
fi
if [ -n "$WHY" ]; then
  REAL=0; N8=node
  echo "NOT RUN: $WHY. Instead: this Node without what 8.12 lacks (tools/node8.js), which is no Node 8."
  echo; echo "== tests on Node $(node --version) without what Node 8.12 lacks"
  node tools/test.js --as-node8 --quiet
else
  G=$( (sha256sum "$A" 2>/dev/null || shasum -a 256 "$A") | cut -d' ' -f1)
  [ "$G" = "$H" ] || { rm -f "$A"; echo "FAIL $A was not the pinned Node 8.12.0 (another checksum), it is deleted"; exit 1; }
  tar -xzf "$A" -C "$T"
  N8="$T/node-v8.12.0-$P/bin/node"
  V=$("$N8" --version 2>&1) || true
  [ "$V" = v8.12.0 ] || { echo "FAIL this is not Node 8.12.0, it says: ${V:-nothing}"; exit 1; }
fi
if [ $REAL = 1 ]; then
  echo "== tests on Node $("$N8" --version) (webOS 5 and 6)"
  "$N8" tools/test.js --quiet
fi
if [ $REAL = 0 ] || { command -v node >/dev/null && [ "$(node --version)" != "$("$N8" --version)" ]; }; then
  echo; echo "== tests on Node $(node --version)"
  node tools/test.js --quiet
fi
if [ -f tools/build-pages.js ]; then
  echo; echo "== pages"
  "$N8" tools/build-pages.js --check
fi
if command -v node >/dev/null; then
  echo; echo "== types, lint, formatting"
  node tools/lint.js
fi
if [ "$1" = "--chromium" ] && [ $REAL = 1 ]; then
  echo; echo "== pages in old Chromium"
  R=0; "$N8" tools/oldchrome.js ${CYTV_SHOTS:+--shots "$CYTV_SHOTS"} || R=$?
  if [ $R = 3 ]; then echo; echo "INCOMPLETE: what ran has passed. Chromium 68 and Chromium 79 did not run."; fi
  [ $R = 0 ] || exit $R
fi
if [ $REAL = 0 ]; then
  echo; echo "INCOMPLETE: what ran has passed. Node 8.12.0$([ "$1" = "--chromium" ] && echo ", Chromium 68 and Chromium 79") did not run."
  exit 3
fi
echo; echo "all checks passed"
