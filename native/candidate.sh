#!/bin/sh
# One commit as a candidate for a trial: target/candidates/COMMIT has the three packages, their checksums and trial.sh.
# Everything is built twice, in two folders, and must come out the same. Then it is audited, and the whole trial is rehearsed on a made-up
# TV. All of that happens in a folder of its own. Only what has passed everything gets its name, and target/candidates/verified leads to it.
# Whatever goes wrong or stops before, the candidates that were there stay as they are, and "verified" leads where it did.
# Nothing is installed or sent anywhere.
set -eu
cd "$(dirname "$0")"
here=$PWD
root=$(cd .. && pwd)
sources() { # the commit of the sources, when nothing in them is changed
  changed=$(git status --porcelain --untracked-files=no) || return 1
  [ -z "$changed" ] || { echo "commit first: a candidate belongs to one commit" >&2; return 1; }
  git rev-parse --short=12 HEAD
}
commit=$(sources)
out=target/candidates
mkdir -p "$out"
work=$(mktemp -d "$here/$out/building.XXXXXX")
jobs=
ended() {
  code=$?
  trap - EXIT HUP INT TERM
  for job in $jobs; do kill "$job" 2>/dev/null || true; done
  rm -rf "$work/copy" "$work/copy.tar" 2>/dev/null || true
  if [ $code = 0 ]; then rm -rf "$work"; else echo "NO CANDIDATE. Those that were there are as before. What was made of this one is in $work"; fi
  exit $code
}
trap ended EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM
both() { # waits for the two jobs, and is as good as the worse one
  set -- $jobs
  a=0; b=0
  wait "$1" || a=$?
  wait "$2" || b=$?
  jobs=
  [ $a = 0 ] || return $a
  return $b
}
step() { # step NAME COMMAND...: the output goes to a file, and is shown when it did not work
  log=$work/$1.log; shift
  code=0
  "$@" > "$log" 2>&1 || code=$?
  [ $code = 0 ] || { echo "$1 $2 ended with $code:"; grep -v '^ok' "$log" | tail -40; return $code; }
}
packages() { # packages FOLDER OUT: those of the sources in FOLDER
  rm -f "$1"/native/target/com.cleanyourtv.calm.native_*_arm.ipk "$1"/native/target/com.cleanyourtv.live_*_all.ipk
  cd "$1/native"
  . ./env.sh
  CYTV_BUILD=$commit sh arm.sh
  CYTV_BUILD=$commit CYTV_DIST=$2 python3 "$1/ipk/build.py"
  cp target/com.cleanyourtv.calm.native_*_arm.ipk target/com.cleanyourtv.live_*_all.ipk "$2/"
}
make() { # the same in a shell of its own, which stops at the first command that fails
  (set -e; packages "$1" "$2") > "$2.log" 2>&1
}

# seconds, before the builds that take minutes
step manager python3 audit.py --manager
echo "the manager holds what packages.json says"

git -C "$root" archive -o "$work/copy.tar" "$commit"
mkdir -p "$work/copy"
tar xf "$work/copy.tar" -C "$work/copy"
mkdir -p "$work/copy/native/target"
for part in sdk sdl; do ln -s "$here/target/$part" "$work/copy/native/target/$part"; done
make "$root" "$work/first" &
jobs=$!
make "$work/copy" "$work/second" &
jobs="$jobs $!"
both || { code=$?; tail -20 "$work/first.log" "$work/second.log"; exit $code; }
step pair python3 verify.py --pair "$work/first" "$work/second"
echo "two builds in different folders are the same"

new=$work/candidate
mkdir "$new"
cp "$work"/first/*.ipk "$work/copy/native/trial/trial.sh" "$new/"
echo "$commit" > "$new/COMMIT"
python3 audit.py --files "$new"/*.ipk > "$new/FILES"
(cd "$new" && shasum -a 256 *.ipk trial.sh FILES COMMIT > SHA256SUMS && cat SHA256SUMS)
step whole python3 verify.py "$new" --build "$commit"
step audit python3 audit.py "$new"/*.ipk
step audit-tests python3 tests/audit.py "$new"
node tests/fixture.mjs "$new" &
jobs=$!
node tests/trial.mjs "$new" &
jobs="$jobs $!"
both
# many short cases: in four parts at once
parts=
for part in 1 2 3 4; do
  node tests/recovery.mjs --packaged "$new" --part $part/4 > "$work/recovery$part.log" 2>&1 &
  parts="$parts $!"
done
jobs=$parts
recovery=0
for job in $parts; do wait "$job" || recovery=$?; done
jobs=
for part in 1 2 3 4; do
  if [ $recovery = 0 ]; then tail -n 1 "$work/recovery$part.log"; else grep -A 12 -e '^FAIL' "$work/recovery$part.log" || tail -n 5 "$work/recovery$part.log"; fi
done
[ $recovery = 0 ] || exit $recovery

# still what was built and tried, of the commit that is still here
step again python3 verify.py "$new" --build "$commit"
[ "$(sources)" = "$commit" ] || { echo "the sources changed in the meantime"; exit 1; }
if [ -e "$out/$commit" ]; then
  diff -r "$new" "$out/$commit" || { echo "there is another candidate of $commit already, it stays: $out/$commit"; exit 1; }
else
  mv "$new" "$out/$commit"
fi
# the one name everything else looks at changes in a single step
ln -s "$commit" "$work/verified"
python3 -c 'import os, sys; os.replace(sys.argv[1], sys.argv[2])' "$work/verified" "$out/verified"
echo "verified candidate $commit: $here/$out/$commit"
