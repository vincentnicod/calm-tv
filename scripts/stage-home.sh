#!/bin/sh
# Build the directory that gets bind-mounted over LG's Home: the launcher page plus an appinfo.json derived
# from this TV's own stock Home (nothing of LG's is shipped in the repo). Safe to re-run while mounted.
# Only what changed is copied, so a boot does not copy the launcher's files (several MB) again while the TV is still busy starting;
# a file that is gone from app/ is removed. home-overlay.staged records when this ran: 10-cleanyourtv-home skips this script when no
# launcher file is newer (after cleanyourtv-WebOS, pull request 313); it is not written when something could not be copied.
L=${CYTV_DIR:-/media/developer/cleanyourtv}
S=$L/home-overlay
OK=1
mkdir -p $S
for f in $L/app/*; do
  [ -f "$f" ] || continue
  n=${f##*/}
  [ -f "$S/$n" ] && [ ! "$f" -nt "$S/$n" ] && cmp -s "$f" "$S/$n" && continue
  cp "$f" "$S/$n.new" && mv -f "$S/$n.new" "$S/$n" || OK=0
done
for f in $S/*; do
  n=${f##*/}
  case "$n" in appinfo.json) continue ;; esac
  [ -f "$f" ] || continue
  [ -e "$L/app/$n" ] || rm -f "$f"
done
node $L/jtool.js stage "$L/backup/home-appinfo.orig.json" "$S/appinfo.json" || OK=0
[ $OK = 1 ] || { rm -f $L/home-overlay.staged; exit 1; }
touch $L/home-overlay.staged
