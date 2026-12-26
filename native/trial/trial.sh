#!/bin/sh
# The native Home on a real TV, one step at a time, for a trial its owner has approved. Runs on the TV as root, from the folder that
# candidate.sh made. Each step does only what it says and can be run again:
#   sh trial.sh look       changes nothing: what is installed, which Home is chosen, is there room
#   sh trial.sh save       copies the present service, its packages and the chosen Home to before/, next to this script
#   sh trial.sh add        installs the native Home and its Live TV next to the others. Opens and chooses nothing
#   sh trial.sh service    updates Classic's service to the one of this build, which the newer parts of Home need
#   sh trial.sh measure    lets the native Home write down its own times from its next start, or no longer
#   sh trial.sh times      changes nothing: the times of this session, or of the one whose number follows, and the memory of both Homes
#   sh trial.sh compare    changes nothing: what differs from before/
#   sh trial.sh undo       removes both apps, and puts back the service and the chosen Home if this trial changed them. With the code it
#                          shows (undo CODE) also program files that somebody else changed since then
#   sh trial.sh home       for a dark screen: chooses the Home from before again, or LG's own, and nothing else. Needs no service. From the
#                          folder of a trial that has ended it is the Home from before the one that is under way
#   sh trial.sh preview GROUP...        changes nothing: what bringing back these settings of Classic would do, and a code for it
#   sh trial.sh restore CODE GROUP...   does it. What was there goes to settings/N first; N in place of the groups takes it back
# compare and undo end with 0 (everything as before), 3 (the programs as before; only what the person changed since then is kept),
# 4 (something else differs or was left over), 5 (it could not be verified) or 1 (stopped, the message says why).
# The native Home is only ever chosen by hand, in Home Chooser. Luma, Home Chooser and LG's files are never written.
# Each trial has a folder of its own, calm-trial-1, calm-trial-2 and so on, and begins with save. It ends with undo.
export PATH=${CYTV_BIN:+$CYTV_BIN:}/usr/bin:/usr/sbin:/bin:/sbin:$PATH
R=${CYTV_TEST_ROOT:-}   # a folder that stands in for / (native/tests/trial.mjs only; empty on a TV)
WAIT=${CYTV_WAIT:-3}
T=$(cd "$(dirname "$0")" && pwd)
MD=$R/media/developer
D=$MD/cleanyourtv
PALM=$MD/apps/usr/palm
APPS=$PALM/applications
PACKAGES=$PALM/packages
SERVICE=$MD/apps/usr/palm/services/com.cleanyourtv.manager.service
INITD=$R/var/lib/webosbrew/init.d
CHOICE=$R/var/lib/webosbrew/homechooser/home
HOME_ID=com.cleanyourtv.calm.native
LIVE_ID=com.cleanyourtv.live
CLASSIC="com.cleanyourtv.manager com.cleanyourtv.picker com.cleanyourtv.notify com.cleanyourtv.calm"
OTHERS="com.ecklf.luma org.webosbrew.homechooser"
B=$T/before
S=$T/.work     # lists being compared, gone when a step ends
W=$T/record   # what this trial did to the two new apps and the service, one file each
LOCK=$R/tmp/cytv-setup.lock     # bootstrap.sh takes it while it copies files
CUT=$D/backup/unfinished        # there while an update puts files in place, or undo does: whoever starts at boot then starts nothing mixed

say() { echo "[trial] $*"; }
die() { echo "[trial] STOP: $*" >&2; echo "        (build $(build "$T"), $T)" >&2; exit 1; }
build() { b=$(head -c 40 "$1/COMMIT" 2>/dev/null | tr -cd '0-9a-f'); echo "${b:-unknown}"; }
luna() { luna-send -n 1 -w 30000 -f "luna://$1" "$2" </dev/null 2>/dev/null; }
version() { sed -n 's/.*"version" *: *"\([^"]*\)".*/\1/p' "$1/appinfo.json" 2>/dev/null | head -1; }
chosen() { cat "$CHOICE" 2>/dev/null; }
was_home() { [ "$(cat "$B/home")" != chosen ] || cat "$B/chosen"; }   # the Home from before. None, or a file with nothing in it: LG's own
home_name() { if [ -n "$(chosen)" ]; then chosen; else echo "LG's own"; fi; }
# LG's installer removes an app and leaves the folder of its package, empty. Nobody's: neither a link nor a folder that cannot be read
husk() { [ -d "$PACKAGES/$1" ] && [ ! -L "$PACKAGES/$1" ] && [ -z "$(ls -A "$PACKAGES/$1" 2>&1)" ]; }
# whatever there is of an app, also when only a part of it was left behind
traces() {
  for x in "$APPS/$1" "$PACKAGES/$1" "$MD/apps/usr/palm/services/$1"*; do
    [ "$x" != "$PACKAGES/$1" ] || ! husk "$1" || continue
    if [ -e "$x" ] || [ -L "$x" ]; then echo "${x#"$R"}"; fi
  done
}
sum() { sha256sum "$1" | cut -d' ' -f1; }
answers() { curl -s -m 3 http://127.0.0.1:8765/api/version 2>/dev/null | sed -n 's/.*"version":"\([^"]*\)".*/\1/p'; }

# ---- what is there: one line for each file, "KIND MODE CHECKSUM NAME". A link has its target in place of the checksum. Kinds:
#   app       the four apps of Classic and the folder of its service in the package    package   the installer's notes about them
#   service   the program files of the running service                                 boot      what starts at power-on
#   other     Luma and Home Chooser                                                     new       the two apps of this trial
#   home      the chosen Home                switch   LG's Home or the debloat switched off
#   settings  what the person set            usage    what was opened how often         native    what the native Home keeps
#   runtime   what the service writes for itself
# Any file that cannot be read makes the whole list fail: half a list must never look like a match.
files() { # files FOLDER PATH...: "MODE CHECKSUM PATH" for each file in these paths of the folder that exist
  (
    cd "$1" 2>/dev/null || exit 0
    shift
    n=$#
    for f in "$@"; do if [ -e "$f" ] || [ -L "$f" ]; then set -- "$@" "$f"; fi; done
    shift "$n"
    [ $# -gt 0 ] || exit 0
    set -- "$@" ! -path "*applications/$HOME_ID/data/*" ! -path "*applications/$LIVE_ID/data/*" ! -path "*applications/$HOME_ID/measure"
    find "$@" -type f > "$S/found" && LC_ALL=C sort "$S/found" > "$S/names" || exit 1
    if [ -s "$S/names" ]; then
      tr '\n' '\0' < "$S/names" | xargs -0 sha256sum > "$S/sums" || exit 1
      tr '\n' '\0' < "$S/names" | LC_ALL=C xargs -0 ls -ldn > "$S/modes" || exit 1
      awk 'FNR == 1 { part++ }
        part == 1 { name[FNR] = $0; all = FNR; next }
        part == 2 { m[FNR] = substr($1, 1, 10); modes = FNR; next }
        { sub(/^\\/, "", $1); print m[FNR], $1, name[FNR]; sums = FNR }   # a \ in front: sha256sum wrote the name in another way
        END { if (all != modes || all != sums) exit 1 }' "$S/names" "$S/modes" "$S/sums" || exit 1
    fi
    find "$@" -type l > "$S/found" || exit 1
    [ ! -s "$S/found" ] || LC_ALL=C sort "$S/found" | while IFS= read -r f; do printf 'link %s %s\n' "$(readlink "$f" | sed "s|^$R/|/|;s/ /%20/g")" "$f"; done
  )
}
# the kind of each file, from where it is. init.d/15-cleanyourtv-debloat comes and goes with a setting
kinds() {
  awk -v classic=" $CLASSIC " -v others=" $OTHERS " '{
    p = $0; sub(/^[^ ]+ [^ ]+ /, "", p); split(p, at, "/"); id = " " at[2] " "; k = "runtime"
    n = p; sub(/^[^\/]*\//, "", n)
    if (at[1] == "services") k = "app"
    else if (at[1] == "applications" || at[1] == "packages") k = index(classic, id) ? (at[1] == "packages" ? "package" : "app") : index(others, id) ? "other" : "new"
    else if (at[1] == "init.d") k = n == "15-cleanyourtv-debloat" ? "switch" : "boot"
    else if (at[1] == "homechooser") k = "home"
    else if (n ~ /^(app|app\.prev|inputhook|licenses)(\/|$)/ || n ~ /^[^\/]*\.(js|sh)\// || n !~ /\// && (n ~ /\.(js|sh)$/ || n ~ /^1.-cleanyourtv-/ || n == "BUILD" || n == "wireguard-go")) k = "service"
    else if (n ~ /^native\//) k = "native"
    else if (n ~ /^usage\.json/) k = "usage"
    else if (n == "DISABLE" || n == "DISABLE-DEBLOAT") k = "switch"
    else if (n ~ /^(config\.json|picker-mode|channel|source)$/ || n ~ /^(live|vpn|voice|phone|phone-tls|themes)\//) k = "settings"
    print k, $0
  }'
}
places() { for id in "$@"; do echo "applications/$id" "packages/$id"; done; }
# Classic itself, on the TV or as unpacked from a copy: classic PALM FOLDER-OF-CLEANYOURTV FOLDER-OF-INIT.D
classic() {
  files "$1" $(places $CLASSIC) services/com.cleanyourtv.manager.service > "$S/part" && files "$2" cleanyourtv >> "$S/part" && files "$3" init.d >> "$S/part" || return 1
  kinds < "$S/part"
}
state() { # everything a trial could touch, and what must stay untouched
  files "$PALM" $(places $CLASSIC $OTHERS $HOME_ID $LIVE_ID) services/com.cleanyourtv.manager.service > "$S/part" && files "$MD" cleanyourtv >> "$S/part" &&
    files "${INITD%/*}" init.d homechooser/home >> "$S/part" || return 1
  kinds < "$S/part"
}
work() { rm -rf "$S"; mkdir -p "$S" && chmod 700 "$S" || die "cannot write to $T"; trap 'rm -rf "$S"' EXIT; }
# what is different from the copy, as "changed|mode|added|gone KIND NAME" in differences. 0: nothing, 1: something, 2: could not be compared
compared() { # compared BEFORE NOW
  [ -s "$1" ] && [ -s "$2" ] || return 2
  awk '{ n = $0; sub(/^[^ ]+ [^ ]+ [^ ]+ /, "", n) }
    NR == FNR { k[n] = $1; m[n] = $2; s[n] = $3; next }
    { seen[n] = 1 }
    !(n in s) { print "added", $1, n; next }
    s[n] != $3 { print "changed", $1, n; next }
    m[n] != $2 { print "mode", $1, n }
    END { for (n in s) if (!(n in seen)) print "gone", k[n], n; print "end" }' "$1" "$2" > "$S/raw" && LC_ALL=C sort -k 2 "$S/raw" > "$S/d" || return 2
  # the last word of the first program must have come through the second one, with every line before it
  grep -x end "$S/d" >/dev/null && [ "$(wc -l < "$S/raw")" -eq "$(wc -l < "$S/d")" ] || return 2
  grep -v -x end "$S/d" > "$S/differences"
  case $? in 0) return 1 ;; 1) return 0 ;; *) return 2 ;; esac
}
different() { # 0: there are differences
  state > "$S/state" || unverified
  compared "$B/state" "$S/state"
  case $? in 0) return 1 ;; 1) return 0 ;; *) unverified ;; esac
}
unverified() { echo "[trial] NOT VERIFIED: a file or a tool could not be read, so nobody can say whether everything is as before. Nothing more was changed." >&2; exit 5; }
# the differences for people: each file of a program, or their number when there are many. Of settings only how many, since a name can be
# the one of a network or a playlist
MEANT='^[a-z]+ (settings|usage|native|runtime|switch|home) '   # kept on purpose: the person's own changes, and the service's notes
told() {
  awk 'NR == FNR { n[$2]++; next }
    $2 !~ /^(settings|usage|native|runtime)$/ && n[$2] <= 12 { print "  " $0; shown[$2] = 1 }
    { all[$2]++ }
    END { for (k in all) if (!shown[k]) print "  " k ": " all[k] (all[k] == 1 ? " file differs" : " files differ") }' "$S/differences" "$S/differences"
}

# ---- the copy in before/
KEPT="service.tgz apps.tgz boot.tgz state home id size commit"
sound() { # sound FOLDER: complete, readable and as it was written
  [ -f "$1/SHA256SUMS" ] || return 1
  for f in $KEPT; do grep -q "  $f\$" "$1/SHA256SUMS" && [ -r "$1/$f" ] || return 1; done
  (cd "$1" && sha256sum -c SHA256SUMS >/dev/null 2>&1) || return 1
  if [ "$(cat "$1/home")" = chosen ]; then [ -r "$1/chosen" ] && grep -q "  chosen\$" "$1/SHA256SUMS"; else [ "$(cat "$1/home")" = absent ]; fi
}
unpack() { # unpack COPY FOLDER
  mkdir -p "$2" || return 1
  for a in service apps boot; do tar xzpf "$1/$a.tgz" -C "$2" || return 1; done
}

checks() {
  [ -n "$R" ] || [ "$(id -u)" = 0 ] || die "run as root"
  for t in luna-send sha256sum tar find xargs awk sed sort cmp; do command -v $t >/dev/null || { echo "[trial] NOT VERIFIED: this TV has no $t, which the trial needs to compare files. Nothing was changed." >&2; exit 5; }; done
  [ -d "$MD/apps" ] && [ -d "$INITD" ] || die "this is not a TV with the Homebrew Channel"
}
packages() {
  (cd "$T" && sha256sum -c SHA256SUMS >/dev/null 2>&1) || die "the packages do not match SHA256SUMS. Copy the folder again. Nothing was changed."
  HOME_IPK=$(ls "$T/$HOME_ID"_*.ipk) && LIVE_IPK=$(ls "$T/$LIVE_ID"_*.ipk) && MANAGER_IPK=$(ls "$T"/com.cleanyourtv.manager_*.ipk) || die "a package is missing"
}
# The service puts one line into the pages of our apps, and key.js beside them (helper/pagekey.js). Without it a page is the one of its package
unkeyed() { LC_ALL=C sed 's|<script src="key.js"></script>||' "$1" | sha256sum | cut -d' ' -f1; }
# are the files of this app the ones of the package? FILES has their checksums; the installer may write the two manifests anew
installed() { # installed ID VERSION
  [ -n "$2" ] && [ "$(version "$APPS/$1")" = "$2" ] || return 1
  set -- -e "/$1/" -e "/$1.service/"
  [ "$2" = /com.cleanyourtv.manager/ ] && set -- "$@" -e /com.cleanyourtv.picker/ -e /com.cleanyourtv.notify/
  grep "$@" "$T/FILES" > "$S/wanted"
  [ -s "$S/wanted" ] && (
    cd "$MD/apps" && grep -v '/index\.html$' "$S/wanted" > "$S/others" && sha256sum -c "$S/others" >/dev/null 2>&1 &&
      grep '/index\.html$' "$S/wanted" | while read -r x f; do [ "$(unkeyed "$f" 2>/dev/null)" = "$x" ] || exit 1; done
  ); r=$?
  rm -f "$S/wanted" "$S/others"
  return $r
}
ipk_version() { x=${1##*/}; x=${x#*_}; echo "${x%%_*}"; }
install() { # install ID IPK: until every file is there
  v=$(ipk_version "$2")
  n=0
  while [ $n -lt 3 ]; do
    installed "$1" "$v" && return 0
    # what appeared here in the meantime and is not ours is not installed over
    if [ -f "$W/$1" ] && [ "$(whose "$1")" = other ]; then return 1; fi
    luna com.webos.appInstallService/dev/install "{\"id\":\"$1\",\"ipkUrl\":\"$2\",\"subscribe\":false}" >/dev/null
    for i in 1 2 3 4 5 6 7 8; do sleep "$WAIT"; installed "$1" "$v" && return 0; done
    n=$((n + 1))
  done
  return 1
}

# ---- whose app is it? record/ID says what this trial did ("adding", "added", "removing" or "removed", for this copy in before/),
# record/ID.package what its package brings, record/ID.files what was there right after the installation.
records() { mkdir -p "$W" && chmod 700 "$W"; }
note() { # note ID STATE
  records && echo "$2 $(cat "$B/id")" > "$W/$1.new" && mv -f "$W/$1.new" "$W/$1" || die "the trial cannot write down what it does, so it stops here"
}
noted() { # the state of ID, empty when this trial has not touched it
  [ -f "$W/$1" ] || return 0
  read -r a b < "$W/$1"
  [ -n "$b" ] && [ "$b" = "$(cat "$B/id" 2>/dev/null)" ] && echo "$a"
}
# every file of an app with its checksum, without what Home itself writes: data/ and the switch for its times
inventory() {
  set -- "$1" "usr/palm/applications/$1" "usr/palm/packages/$1"
  for x in "$PALM/services/$1"*; do [ ! -d "$x" ] || set -- "$@" "usr/palm/services/${x##*/}"; done
  shift
  files "$MD/apps" "$@" > "$S/all" && sed 's/^[^ ]* \([^ ]*\) /\1  /' "$S/all" | while read -r x f; do
    case "$f" in
      */key.js) continue ;;
      */index.html) x=$(unkeyed "$MD/apps/$f") ;;
    esac
    echo "$x  $f"
  done
}
# none: nothing there. ours: as this trial installed it. part: ours, begun or removed half way. other: anything else, never touched
whose() {
  [ -n "$(traces "$1")" ] || { echo none; return 0; }
  state=$(noted "$1")
  inventory "$1" > "$S/files" 2>/dev/null || { echo other; return 0; }
  case "$state" in
    added) list=$W/$1.files ;;
    # what was noted after the installation, and the package: an installation that never came to its end has no whole list
    removing) list=$S/mine; cat "$W/$1.files" "$W/$1.package" > "$list" 2>/dev/null ;;
    adding) list=$W/$1.package ;;
    *) list=/dev/null ;;
  esac
  if [ "$state" != adding ] && [ -s "$S/files" ] && cmp -s "$S/files" "$list"; then
    echo ours
  elif [ "$state" = removing ] || [ "$state" = adding ]; then
    # every file that is there must be one of ours. The two manifests are the installer's: they must name our version
    v=$(cat "$W/$1.version" 2>/dev/null)
    if [ -f "$APPS/$1/appinfo.json" ] && [ "$(version "$APPS/$1")" != "$v" ]; then
      echo other
    elif grep -v -e "applications/$1/appinfo.json\$" -e "packages/$1/" "$S/files" | grep -v -x -F -f "$list" | grep -q .; then
      echo other
    else
      echo part
    fi
  else
    echo other
  fi
  rm -f "$S/files"
}
no_husk() { # rmdir takes only an empty folder. The installer may still be emptying it
  for i in 1 2 3; do
    if husk "$1"; then rmdir "$PACKAGES/$1" 2>/dev/null; fi
    [ -e "$PACKAGES/$1" ] || return 0
    sleep "$WAIT"
  done
}
remove_app() { # only what this trial installed
  case "$(whose "$1")" in
    none)
      case "$(noted "$1")" in
        added | adding | removing) say "$1 is already gone"; no_husk "$1"; note "$1" removed ;;
      esac ;;
    ours | part)
      note "$1" removing
      rm -f "$APPS/$1/key.js"   # the service's, not the package's: the TV need not know it
      luna com.webos.applicationManager/closeByAppId "{\"id\":\"$1\"}" >/dev/null
      luna com.webos.appInstallService/dev/remove "{\"id\":\"$1\",\"subscribe\":false}" >/dev/null
      for i in 1 2 3 4 5 6 7 8; do [ -d "$APPS/$1" ] || break; sleep "$WAIT"; done
      [ -d "$APPS/$1" ] && die "$1 could not be removed. Remove it in the Homebrew Channel, then run undo again."
      no_husk "$1"
      note "$1" removed
      say "removed $1" ;;
    *)
      say "$1 stays: it is not the one this trial installed ($(version "$APPS/$1" | sed 's/^/version /;s/^version $/no version/'))"
      unresolved="$unresolved $1" ;;
  esac
}
known() { # stops when one of the two apps is not the trial's
  for id in $HOME_ID $LIVE_ID; do
    [ "$(whose $id)" != other ] || die "$id is on the TV and is not the one this trial installed. It is left alone. $1"
  done
}
add_app() { # add_app ID IPK
  known "Nothing more was installed; what the trial did so far is in $W, and undo takes it back."
  [ "$(whose "$1")" = ours ] && return 0
  records && grep "/$1/" "$T/FILES" > "$W/$1.package" && ipk_version "$2" > "$W/$1.version" || die "the trial cannot write down what it does, so it stops here"
  note "$1" adding
  install "$1" "$2" || return 1
  inventory "$1" > "$W/$1.files.new" && mv -f "$W/$1.files.new" "$W/$1.files" && note "$1" added
}

# ---- one trial at a time, each with its own copy
busy() { o=$(readlink "$LOCK" 2>/dev/null) && [ -n "$o" ] && [ "$o" != $$ ] && kill -0 "$o" 2>/dev/null; }
quiet() { ! busy || die "a setup or update is running. Nothing was changed. Wait until it is done."; }
cut_off() { [ -e "$CUT" ] || [ -L "$CUT" ]; }
CUTS="an update or setup was cut off, and the service is half old and half new (cleanyourtv/backup/unfinished)"
other_undo() { [ "$(cat "$CUT" 2>/dev/null)" = trial ]; }
whole_service() {
  cut_off || return 0
  [ -z "$(noted service)" ] || [ "$(noted service)" = back ] || die "$CUTS. This trial began one: run undo. Nothing was changed."
  ! other_undo || die "the undo of another trial was cut off. Run undo with that one's trial.sh: look names it. Nothing was changed."
  die "$CUTS. This trial did not do that. Restart the TV: it then puts the earlier version back by itself. If this stays, update in the manager app. Nothing was changed."
}
undoing_there() { # the folder of another trial whose undo was cut off
  others | while read -r x d; do
    [ "$x" = open ] && read -r a b 2>/dev/null < "$d/record/service" && [ "$a" = undoing ] && [ "$b" = "$(cat "$d/before/id" 2>/dev/null)" ] && echo "$d"
  done
}
ended() { [ -s "$T/ended" ] && [ "$(cat "$T/ended")" = "$(cat "$B/id" 2>/dev/null)" ]; }
# before/ belongs to one build of this script and of the packages
mine() {
  [ -s "$T/COMMIT" ] || die "COMMIT is missing: the candidate was not copied whole. Copy it again into a new folder. Nothing was changed."
  [ -e "$B" ] || return 0
  [ -f "$B/commit" ] || die "before/ was made by an earlier trial.sh. Use that one, or copy the candidate into a new folder. Nothing was changed."
  cmp -s "$B/commit" "$T/COMMIT" || die "before/ belongs to a trial of build $(head -c 40 "$B/commit" | tr -cd '0-9a-f'). Its script is the one of that candidate. Copy this one into a new folder. Nothing was changed."
}
others() { # the folders of other trials with a copy, as "ended FOLDER" or "open FOLDER"
  for d in "$MD"/calm-trial*; do
    [ -e "$d/before" ] && [ "$(cd "$d" && pwd)" != "$T" ] || continue
    if [ -e "$d/ended" ]; then echo "ended $d"; else echo "open $d"; fi
  done
}
under_way() { # the folders of other trials that have changed something on this TV and have not taken it back
  others | while read -r x d; do
    [ "$x" = open ] || continue
    for r in $HOME_ID $LIVE_ID service; do
      [ -f "$d/record/$r" ] && read -r a b < "$d/record/$r" || continue
      case "$a" in removed | back) continue ;; esac
      if [ -n "$b" ] && [ "$b" = "$(cat "$d/before/id" 2>/dev/null)" ]; then echo "$d"; break; fi
    done
  done
}
only_one() {
  o=$(others | sed -n 's/^open //p' | head -n 1)
  [ -z "$o" ] || die "the trial in $o (build $(build "$o")) has not ended. Nothing was changed. Run: sh $o/trial.sh undo. If it is done and this still comes: touch $o/ended"
}
# Before anything new is done: the copy in before/ must be of what is there now, apart from what this trial did itself
begin() {
  quiet
  whole_service
  only_one
  NEW="Copy the candidate into a new folder, for example $MD/calm-trial-2, and run save there. Nothing was changed."
  if ended; then
    # the same copy is right for another round only when nothing at all has changed since
    different && grep -v -E '^[a-z]+ (usage|native|runtime) ' "$S/differences" >/dev/null && die "this trial has ended, and what is on the TV has changed since its copy was made. $NEW"
    rm -f "$T/ended" && rm -rf "${W:?}" || die "cannot write to $T. Nothing was changed."
    return 0
  fi
  different
  strange
  [ -s "$S/strange" ] || return 0
  shown
  die "these program files were changed since save, and not by this trial. Run undo to end it: it leaves them as they are. $NEW"
}
# Which program files differ and are not the work of this trial? Into strange, from the lists of "different". The trial's own are what the
# packages hold, what was there before, and what the service step was seen to leave behind; without that step it changed none.
PROGRAM='^[a-z]+ (app|package|service) |^[a-z]+ boot init\.d/10-cleanyourtv'
strange() {
  how=$(noted service)
  : > "$S/manifests"    # different ones, which the installer may have written: not strange, but noted when an undo begins
  echo > "$S/allowed"   # one empty line, so that no list is without any
  case "$how" in
    begun | done | undoing)
      sed 's/  */ /' "$T/FILES" >> "$S/allowed" && sed 's/^[^ ]* [^ ]* //' "$B/state" >> "$S/allowed" || unverified
      [ ! -s "$W/service.files" ] || sed 's/^[^ ]* [^ ]* //' "$W/service.files" >> "$S/allowed" || unverified ;;
  esac
  { cat "$W/service.files" 2>/dev/null; echo; } > "$S/left"
  grep -E "$PROGRAM" "$S/differences" > "$S/ours"
  [ $? -lt 2 ] || unverified
  awk -v how="$how" -v manifests="$S/manifests" '
    function base(p) { sub(/.*\//, "", p); return p }
    FNR == 1 { part++ }
    part == 1 { x = $1; sub(/^[^ ]+ /, ""); own[x " " base($0)] = 1; next }
    part == 2 { if (NF) { sub(/^[^ ]+ [^ ]+ [^ ]+ /, ""); after[$0] = 1 } next }
    part == 3 { x = $3; sub(/^[^ ]+ [^ ]+ [^ ]+ /, ""); is[$0] = x; next }
    { what = $1; n = $0; sub(/^[^ ]+ [^ ]+ /, "", n) }
    n ~ /^applications\/.*\/key\.js$/ { next }     # the running service puts it there (helper/pagekey.js)
    what == "gone" { if (how == "" || how == "back" || how == "done" && (n in after)) print; next }
    (is[n] " " base(n)) in own { next }
    how == "begun" && n ~ /^(applications|packages)\/.*\/(appinfo|packageinfo)\.json$/ { print > manifests; next }   # the installer may write these anew
    { print }' "$S/allowed" "$S/left" "$S/state" "$S/ours" > "$S/odd" || unverified
  # its line in the pages of our apps is no change either
  while IFS= read -r line; do
    n=${line#* }; n=${n#* }
    case "$n" in
      applications/*/index.html)
        x=$(unkeyed "$PALM/$n" 2>/dev/null)
        awk -v x="$x" 'NF && $1 == x { f = 1 } END { exit !f }' "$S/allowed" && continue
        grep -F " $x $n" "$B/state" >/dev/null && continue ;;
    esac
    printf '%s\n' "$line"
  done < "$S/odd" > "$S/strange"
  # An undo that was cut off goes on with what was agreed to then, as long as it is still the same file. Everything else stays strange
  : > "$S/agreed" || unverified
  [ "$how" = undoing ] && [ -s "$W/approved" ] || return 0
  approving "$S/strange" > "$S/asked" && awk -v out="$S/agreed" 'list == "yes" { yes[$0] = 1; next }
    $0 in yes { print > out; next }
    { what = $1 " " $2; sub(/^[^ ]+ [^ ]+ [^ ]+ [^ ]+ /, ""); print what, $0 }' list=yes "$W/approved" list=asked "$S/asked" > "$S/odd" &&
    [ "$(grep -c . "$S/asked")" = "$(cat "$S/agreed" "$S/odd" | grep -c .)" ] && mv "$S/odd" "$S/strange" || unverified
}
# The files of such a list as they are now, a line for each: "WHAT KIND MODE CHECKSUM NAME", with - - for one that is gone. The lists are told apart
# by a name and not by the number of a line: one of them can be empty
approving() {
  awk 'list == "state" { n = $0; sub(/^[^ ]+ [^ ]+ [^ ]+ /, "", n); is[n] = $2 " " $3; next }
    { n = $0; sub(/^[^ ]+ [^ ]+ /, "", n); print $1, $2, (n in is ? is[n] : "- -"), n }' list=state "$S/state" list=strange "$1"
}
shown() { # the strange ones, for people. A code stands for all of them, so all of them can be read
  head -n 12 "$S/strange" | sed 's/^/  /' >&2
  n=$(grep -c . "$S/strange")
  [ "$n" -gt 12 ] || return 0
  if cp "$S/strange" "$T/changed-files.txt" 2>/dev/null; then echo "  and $((n - 12)) more. All of them: cat $T/changed-files.txt" >&2
  else sed -n '13,$s/^/  /p' "$S/strange" >&2; fi
}

do_look() {
  say "$(sed -n 1p "$R/etc/starfish-release" 2>/dev/null)"
  for id in $CLASSIC $OTHERS $HOME_ID $LIVE_ID; do
    v=$(version "$APPS/$id"); echo "  $id: ${v:-not installed}"
  done
  echo "  the chosen Home: $(home_name)"
  if grep -q " /usr/palm/applications/com.webos.app.home " "${CYTV_MOUNTS:-/proc/mounts}"; then echo "  LG's Home: replaced by Classic's old takeover"; else echo "  LG's Home: untouched"; fi
  echo "  started at power-on: $(ls "$INITD" | tr '\n' ' ')"
  v=$(answers); echo "  the service: ${v:-does not answer}"
  echo "  free: $(($(free_kb) / 1024)) MB, a copy needs about $(($(need_kb) / 1024)) MB"
  if [ -f "$B/state" ]; then echo "  copy of what was here before: yes"; else echo "  copy of what was here before: not yet (save)"; fi
  if [ -s "$T/COMMIT" ]; then
    if [ ! -e "$B" ]; then x="not begun"
    elif [ ! -f "$B/commit" ] || ! cmp -s "$B/commit" "$T/COMMIT"; then x="before/ is of another build, this script cannot use it"
    elif ended; then x="ended"
    else x="under way, undo ends it"; fi
    echo "  this trial: build $(build "$T") in $T, $x"
  fi
  others | while read -r x d; do echo "  another trial: build $(build "$d") in $d, $(if [ "$x" = open ]; then echo "not ended: sh $d/trial.sh undo"; else echo ended; fi)"; done
  if busy; then echo "  NOT NOW: a setup or update is running"; fi
  if cut_off && other_undo; then echo "  NOT NOW: the undo of a trial was cut off. Run undo again with the trial.sh of that trial"
  elif cut_off; then echo "  NOT NOW: $CUTS. Do not begin a trial. Restart the TV, and if this stays, update in the manager app$([ -e "$B" ] && echo ". A trial that is under way: undo")"; fi
}
free_kb() { df -k "$MD" | awk 'NR > 1 { n = $(NF - 2) } END { print n + 0 }'; }
classic_kb() {
  k=0
  for d in "$D" "$SERVICE" $(for id in $CLASSIC; do echo "$APPS/$id" "$PACKAGES/$id"; done); do [ -d "$d" ] && k=$((k + $(du -sk "$d" | cut -f1))); done
  echo $k
}
need_kb() { echo $((2 * $(classic_kb) + 40960)); }   # the copy, unpacked once to look at it, and the two new apps

do_save() {
  packages
  if [ -e "$B" ]; then
    sound "$B" || die "before/ is there but not complete or not as it was written. Look at $B; nothing was changed."
    begin
    say "before/ is there already and stays as it is"; return 0
  fi
  quiet
  whole_service
  only_one
  [ "$(chosen)" != $HOME_ID ] || die "the native Home is the chosen Home already: this would not be a copy of what was before"
  # only what this trial installs may be removed by it later, so nothing of the two may be here yet
  here=$(for id in $HOME_ID $LIVE_ID; do traces $id; done)
  if [ -n "$here" ]; then
    echo "$here" | sed 's/^/  /'
    die "this is here already and was not installed by this trial. Nothing was copied or changed. Keep it and leave the trial, or remove it yourself first."
  fi
  [ -d "$D" ] || die "Classic's service is not installed"
  [ "$(free_kb)" -gt "$(need_kb)" ] || die "not enough room. Nothing was changed."
  umask 077
  N=$B.new
  # the service goes on writing its own files: a copy counts when it holds exactly what is there, else it is made again
  for try in 1 2 3; do
    rm -rf "$N"; mkdir -p "$N" || die "cannot write to $T"
    if copy_all; then
      mv "$N" "$B" && sound "$B" || die "the finished copy could not be put in its place. Run save again."
      say "saved to $B ($(du -sk "$B" | cut -f1) KB, $(wc -l < "$B/state" | tr -d ' ') files noted). It holds your settings: keep it on the TV."
      return 0
    fi
    say "try $try: $why"
  done
  rm -rf "$N"
  die "no complete copy could be made, so the trial does not start. Nothing was changed."
}
copy_all() { # into $N; $why says what went wrong
  why="the service could not be copied"
  (cd "$MD" && tar czf "$N/service.tgz" cleanyourtv) || return 1
  why="the apps could not be copied"
  set --
  for id in $CLASSIC; do
    [ -d "$APPS/$id" ] && set -- "$@" "applications/$id"
    [ -d "$PACKAGES/$id" ] && set -- "$@" "packages/$id"
  done
  [ -d "$SERVICE" ] && set -- "$@" "services/com.cleanyourtv.manager.service"
  (cd "$PALM" && tar czf "$N/apps.tgz" "$@") || return 1
  why="the start scripts could not be copied"
  (cd "${INITD%/*}" && tar czf "$N/boot.tgz" init.d) || return 1
  why="the chosen Home could not be copied"
  if [ -e "$CHOICE" ]; then
    cp -p "$CHOICE" "$N/chosen" && cmp -s "$CHOICE" "$N/chosen" && echo chosen > "$N/home" || return 1
  else
    echo absent > "$N/home" || return 1
  fi
  why="the files could not be listed"
  state > "$N/state" || return 1
  why="the copy could not be unpacked again"
  unpack "$N" "$N/check" || return 1
  why="the copy does not hold what is there"
  classic "$N/check" "$N/check" "$N/check" > "$S/copied" || return 1
  grep -v -E "^(other|new|home) " "$N/state" > "$S/live"
  compared "$S/live" "$S/copied" || return 1
  why="an update began in the meantime"
  ! busy && ! cut_off || return 1
  why="the copy could not be finished"
  rm -rf "$N/check" && cp "$T/COMMIT" "$N/commit" && classic_kb > "$N/size" && { date; echo $$; cat "$N/state"; } | sha256sum | cut -c1-16 > "$N/id" && [ -s "$N/id" ] || return 1
  (cd "$N" && set -- $KEPT && { [ ! -f chosen ] || set -- "$@" chosen; } && sha256sum "$@" > SHA256SUMS) && sync && sound "$N"
}

do_add() {
  sound "$B" || die "there is no complete copy in before/. Run save first"
  packages
  begin
  known "Nothing was installed."
  add_app $HOME_ID "$HOME_IPK" || die "the native Home was not installed completely. Run add again, or undo."
  add_app $LIVE_ID "$LIVE_IPK" || die "Live TV was not installed completely. Run add again, or undo, which removes the native Home too."
  say "installed and checked: Calm Native Lab $(version "$APPS/$HOME_ID"), Live TV $(version "$APPS/$LIVE_ID"). Home is still $(home_name)."
  # after "service" there are other differences, and they are meant
  if different && grep -v '^[a-z]* new ' "$S/differences" > "$S/d"; then mv "$S/d" "$S/differences"; say "besides these two apps, this differs from before/:"; told; else say "nothing else changed"; fi
}

do_service() {
  sound "$B" || die "there is no complete copy in before/. Run save first"
  packages
  begin
  [ "$(chosen)" ] || [ -e "$D/DISABLE" ] || die "Classic replaces LG's Home here in the old way. Choose a Home in Home Chooser first (docs/home-chooser.md)."
  note service begun
  install com.cleanyourtv.manager "$MANAGER_IPK" || die "the manager package was not installed. undo puts the old files back."
  v=$(sed -n "s/^const VERSION = '\(.*\)';/\1/p" "$SERVICE/helper/helper.js" | head -1)
  [ -n "$v" ] && [ -s "$T/COMMIT" ] && cmp -s "$T/COMMIT" "$SERVICE/BUILD" || die "the manager package does not identify this build. Run undo."
  sh "$SERVICE/bootstrap.sh" update "$v" ${CYTV_NO_START:+--no-start} || die "the update failed. Restoration is not verified. Run undo to restore the service and package."
  cmp -s "$T/COMMIT" "$D/BUILD" && ! cut_off || die "the installed build differs from the package. Run undo."
  state > "$W/service.new" && mv -f "$W/service.new" "$W/service.files" && note service done || die "the trial cannot write down what it did. Run undo."
  if [ -n "$CYTV_NO_START" ]; then say "service files copied only. Running service not checked."; return 0; fi
  healthy || die "the running service does not match the installed build. Run undo."
  say "the service of this build is running ($v, $has_b). Settings, usage and playlists were kept."
}

do_compare() {
  sound "$B" || { echo "[trial] NOT VERIFIED: there is no complete copy to compare with" >&2; exit 5; }
  if cut_off; then say "$CUTS"; different && told; return 4; fi
  if ! different; then say "everything is as it was before"; return 0; fi
  told
  if grep '^[a-z]* home ' "$S/differences" >/dev/null; then
    was=$(was_home); [ -n "$was" ] || was="LG's own"
    say "the chosen Home is $(home_name) now, it was $was"
  fi
  n=$(grep -c -v -E "$MEANT" "$S/differences")
  if [ "$n" = 0 ]; then say "the programs are as they were before. What you changed or entered since then is kept."; return 3; fi
  say "$n $([ "$n" = 1 ] && echo file differs || echo files differ)"
  return 4
}

do_measure() {
  [ -d "$APPS/$HOME_ID" ] || die "the native Home is not installed"
  if [ -f "$APPS/$HOME_ID/measure" ]; then
    id=$(active)
    rm -f "$APPS/$HOME_ID/measure"; say "off from the next start of the native Home"
    [ -z "$id" ] || say "what it wrote down: sh trial.sh times $id"
  else
    # each time a session of its own; a file that is nearly full makes room, wherever it is. The last one stays as times-old.txt
    times_files | while read -r f; do
      case "$f" in *-old.txt) continue ;; esac
      if [ "$(wc -c < "$f")" -gt 131072 ]; then mv "$f" "${f%.txt}-old.txt" || say "${f#"$R"} is nearly full and cannot be moved"; fi
    done
    echo "$(date +%s)-$$" > "$APPS/$HOME_ID/measure"; say "on from the next start of the native Home. It writes numbers only."
  fi
}
# next to the program, or in the home folder of the user it runs as: Home takes the first where it can write
times_files() {
  for d in "$APPS/$HOME_ID/data" "$R"/home/*/.calm-native "$R"/var/home/*/.calm-native "$R"/tmp/.calm-native; do
    for n in times.txt times-old.txt; do [ ! -f "$d/$n" ] || echo "$d/$n"; done
  done
}
# the number of a session, or nothing when it is not one
number_of() { printf '%s\n' "$1" | awk 'NR == 1 && /^[0-9-]+$/ && length($0) <= 32 { id = $0 } END { if (NR == 1) print id }'; }
active() { number_of "$(sed 's/^[[:space:]]*//;s/[[:space:]]*$//' "$APPS/$HOME_ID/measure" 2>/dev/null)"; }
# The x spoils a last line that was cut off, so that it is no number (src/times.rs). tools/numbers.mjs reads by the same rules.
sessions() { # sessions FILE: "NUMBER STARTS" for each one in it
  (cat "$1"; echo x) | awk '/^session [0-9-]+$/ && length($2) <= 32 { if (!($2 in n)) o[++c] = $2; n[$2]++ } END { for (i = 1; i <= c; i++) print o[i], n[o[i]] }'
}
all_sessions() { # what could be asked for, and where it is
  times_files | while read -r f; do sessions "$f" | while read -r a b; do echo "  session $a, starts: $b, in ${f#"$R"}"; done; done
}
memory() { # memory NAME PATTERN: of the running programs with this command line
  for p in $(pgrep -f "$2"); do sed -n "s/^VmRSS: *\([0-9]*\) kB/  $1: \1 KB of memory now/p" "$R/proc/$p/status" 2>/dev/null; done
}
do_times() { # do_times [SESSION]: the one being measured when none is given. Never another one in its place
  id=$(number_of "$1")
  if [ -n "$1" ]; then
    [ -n "$id" ] || die "the number of a session looks like 1766500000-812"
  elif [ -f "$APPS/$HOME_ID/measure" ]; then
    id=$(active)
    [ -n "$id" ] || say "the switch for the times holds no number of a session. Run measure twice for a new one."
  elif [ -z "$(times_files)" ]; then say "no times yet. Run measure, then start the native Home."
  else say "measuring is off, so no session is the present one."
  fi
  if [ -n "$id" ]; then
    # the same file can be reached in two ways; that is one
    found=$(last=""; times_files | while read -r f; do
      sessions "$f" | grep "^$id " >/dev/null || continue
      if [ -n "$last" ] && cmp -s "$last" "$f"; then continue; fi
      echo "$f"; last=$f
    done)
    if [ -z "$found" ]; then say "session $id has no times yet. Nothing else is shown in its place."; id=""
    elif [ "$(echo "$found" | wc -l)" -gt 1 ]; then say "NOT ONE MEASUREMENT: session $id is in more than one file. Each is shown by itself, do not mix them."; fi
  fi
  if [ -n "$id" ]; then
    echo "$found" | while read -r f; do echo "  from ${f#"$R"}"; one_session "$f" "$id"; done
  elif [ -n "$(all_sessions)" ]; then
    say "these are there. To see one: sh trial.sh times NUMBER"
    all_sessions
  fi
  memory "native Home" "[c]alm.native/calm-home"
  memory "Classic" "[a]pp-id=com.cleanyourtv.calm"
}
one_session() { # one_session FILE SESSION
  (cat "$1"; echo x) | awk -v want="$2" '
      function number(v) { return v ~ /^[0-9]+$/ && length(v) <= 9 }
      function part(v) { return v ~ /^[0-9]+([.][0-9]+)?$/ && length(v) <= 12 }
      function show(name, list, n, unit,   i, j, t, a) {
        if (!n) return
        split(list, a, " ")
        for (i = 2; i <= n; i++) for (j = i; j > 1 && a[j - 1] + 0 > a[j] + 0; j--) { t = a[j]; a[j] = a[j - 1]; a[j - 1] = t }
        printf "  %s: middle %s, best %s, longest %s %s, %d times\n", name, (a[int((n + 1) / 2)] + a[int(n / 2) + 1]) / 2, a[1], a[n], unit, n
      }
      # as words, or 7 and 07 would be one. What follows a broken number belongs to no session
      $1 ~ /^session/ {
        on = 0
        if ($0 ~ /^session [0-9-]+$/ && length($2) <= 32) { if ($2 "" == want "") { on = 1; starts++ } else if (!($2 in seen)) { seen[$2] = 1; others++ } }
        next
      }
      !on || $0 == "" || $0 == "x" { next }
      { line = $0; $1 = $1; if ($0 != line) { bad++; next } }
      $1 == "first" && (NF == 6 || NF == 8 && $7 == "cards" && number($8)) && $3 == "up" && $5 == "memory" && number($2) && number($4) && number($6) {
        f = f " " $2; nf++; up = up " " $4; m = m " " $6
        if (NF == 8 && !($8 + 0)) empty++
        next
      }
      $1 == "dock" && NF == 2 && number($2) { d = d " " $2; nd++; next }
      $1 == "return" && NF == 2 && number($2) { r = r " " $2; nr++; next }
      $1 == "key" && NF == 2 && number($2) { k = k " " $2; nk++; next }
      $1 == "full" && NF == 1 { full = 1; next }
      $1 == "move" && NF == 5 && number($2) && part($3) && part($4) && number($5) { pictures += $2; late += $5; if ($4 + 0 > worst + 0) worst = $4; next }
      { bad++ }
      END {
        printf "  session %s, %d starts%s\n", want, starts, (others ? ", other sessions in the file: " others : "")
        if (starts > nf) printf "  %d starts without a first picture\n", starts - nf
        if (empty) printf "  %d first pictures without an app in the dock\n", empty
        if (bad) printf "  %d lines cannot be read and do not count\n", bad
        if (full) printf "  the file is full: what came after is missing. Run measure twice for a new session\n"
        show("start of the program to its first picture", f, nf, "ms")
        show("start of the program to an app to open", d, nd, "ms")
        show("power-on to its first picture", up, nf, "s")
        show("memory at the first picture", m, nf, "KB")
        show("in front again to a picture", r, nr, "ms")
        show("button to a picture", k, nk, "ms")
        if (pictures) printf "  pictures of movements: %d, %d of them over 25 ms, longest %s ms\n", pictures, late, worst
      }'
}

# ---- the way back
STAGE=$MD/.calm-trial   # the copy unpacked, on the same disk as what it replaces, so that putting it in place is only a rename
# Everything undo will need, before it changes anything: the copy, the Home from before, room, a place to work in. Sets PUTBACK.
ready() { # ready [CODE]
  rm -rf "${STAGE:?}"   # from an undo that was interrupted: it holds the person's settings
  different   # also says at once when something cannot be read
  PUTBACK=""; ALIEN=""
  # what was agreed to counts for that one undo only
  [ "$(noted service)" = undoing ] || rm -f "$W/approved" || die "cannot write to $T. Nothing was changed."
  case "$(noted service)" in
    begun | done | undoing)
      if grep -E "$PROGRAM" "$S/differences" >/dev/null || cut_off; then PUTBACK=1; fi ;;
    *) [ -z "$(undoing_there)" ] || ! other_undo || whole_service ;;
  esac
  strange
  # An update that was cut off and is not the one of this trial. At its next start the TV puts back what was there before it
  LATER=""
  if cut_off; then
    case "$(noted service)" in begun | undoing) ;; *) LATER=1; echo "unfinished update cleanyourtv/backup/unfinished" >> "$S/strange" ;; esac
  fi
  if [ -s "$S/strange" ]; then
    # files of one version belong together: with one of somebody else among them, all of them stay, unless the person says otherwise
    ALIEN=$({ cat "$B/id" "$S/strange"; while read -r x x n; do grep -F " $n" "$S/state"; done < "$S/strange"; } | sha256sum | cut -c1-8)
    [ ${#ALIEN} = 8 ] || unverified
    [ -z "$1" ] || [ "$1" = "$ALIEN" ] || die "this code does not fit: something changed since undo showed it. Run undo without a code. Nothing was changed."
    [ -z "$LATER" ] || [ -n "$1" ] || ! other_undo ||
      die "the undo of a trial was cut off, and what it had written down is lost. Nothing was changed. To put everything back as it was at save, with the present files kept in $T/replaced: sh $T/trial.sh undo $ALIEN. If the screen is dark: sh $T/trial.sh home"
    [ -z "$LATER" ] || [ -n "$1" ] ||
      die "$CUTS. This trial did not do that. Restart the TV, then run undo again. Nothing was changed. If this stays, everything can be put back as it was at save: sh $T/trial.sh undo $ALIEN. If the screen is dark: sh $T/trial.sh home"
    if cut_off && [ -z "$1" ]; then
      shown
      die "the service is half old and half new, and these program files are of somebody else. Nothing was changed. To put all of them back as they were at save, with the present ones kept in $T/replaced: sh $T/trial.sh undo $ALIEN. If the screen is dark: sh $T/trial.sh home"
    fi
    if [ -n "$1" ]; then
      PUTBACK=1; ALIEN=""
      # with what was agreed to before and is still the same
      records && cat "$S/agreed" > "$W/approved.new" && approving "$S/strange" >> "$W/approved.new" && mv -f "$W/approved.new" "$W/approved" || die "cannot write to $T. Nothing was changed."
    else
      PUTBACK=""; cp "$S/strange" "$S/alien"
    fi
  fi
  if [ -n "$PUTBACK" ]; then
    disk=$(df -P "$MD" | awk 'END { print $1 }')
    for d in "$D" "$PALM" "$T"; do
      [ ! -e "$d" ] || [ "$(df -P "$d" | awk 'END { print $1 }')" = "$disk" ] || die "$d is on another disk than $MD. Nothing was changed."
    done
    [ "$(free_kb)" -gt "$(($(cat "$B/size") + 10240))" ] || die "not enough room to unpack the copy. Nothing was changed."
    (umask 077; mkdir "$STAGE" && : > "$STAGE/try" && rm "$STAGE/try") 2>/dev/null || die "cannot write to $MD. Nothing was changed."
    trap 'rm -rf "$S" "$STAGE"' EXIT
    unpack "$B" "$STAGE" || die "the copy cannot be unpacked. Nothing was changed."
    # what was unpacked must be, file by file, what was noted when it was made
    classic "$STAGE" "$STAGE" "$STAGE" > "$S/unpacked" || unverified
    grep -v -E "^(other|new|home) " "$B/state" > "$S/noted"
    mv "$S/differences" "$S/present"
    compared "$S/noted" "$S/unpacked" || die "the copy does not hold what was noted when it was made. Nothing was changed."
    for f in helper.js 10-cleanyourtv-home watchdog.sh; do [ -s "$STAGE/cleanyourtv/$f" ] || die "the copy has no $f. Nothing was changed."; done
    mv "$S/present" "$S/differences"
  fi
  if ! ended && [ "$(chosen)" = $HOME_ID ]; then
    was=$(was_home)
    if [ -n "$was" ]; then
      [ -f "$APPS/$was/appinfo.json" ] || [ -f "$STAGE/applications/$was/appinfo.json" ] || [ -f "$R/usr/palm/applications/$was/appinfo.json" ] ||
        die "the Home from before ($was) is not installed any more. Choose another one in Home Chooser, then run undo again${ALIEN:+, or take it from the copy: undo $ALIEN}. Nothing was changed."
    fi
    [ -w "${CHOICE%/*}" ] || die "the chosen Home cannot be written. Nothing was changed."
  fi
}
step() { echo "$(date '+%F %T') $*" >> "$W/steps" || die "the trial cannot write down what it does, so it stops here"; }
stuck() { die "$1 could not be put in its place. What was there is in $A. Run undo again: it goes on where it stopped."; }
# Puts back every program file and folder that differs. What is there now goes to replaced/, one numbered folder for each run, and nothing
# in there is ever written over. Interrupted at any point, the next undo finds what still differs and goes on.
put_back() {
  n=1; while [ -e "$T/replaced/$n" ]; do n=$((n + 1)); done
  A=$T/replaced/$n
  records && (umask 077; mkdir -p "$A") || die "cannot write to $T. Nothing was changed."
  cp "$S/differences" "$S/todo"
  step "undo begins, $(grep -c . "$S/todo") files differ"
  # nobody else copies meanwhile, and a start of the TV in between starts nothing that is half old and half new (10-cleanyourtv-home)
  mkdir -p "${LOCK%/*}" "${CUT%/*}"
  busy || rm -f "$LOCK"
  ln -s $$ "$LOCK" 2>/dev/null || die "a setup or update has just started. Nothing was changed."
  trap 'rm -rf "$S" "$STAGE"; rm -f "$LOCK"' EXIT
  if cut_off || grep -E '^[a-z]+ (service|boot) ' "$S/todo" >/dev/null; then
    : > "$W/restart"
    stop_service || die "the running service could not be stopped. No file was replaced. Restart the TV, then run undo again."
  fi
  # after a cut a manifest that the installer wrote is told by this from one that was changed since
  if [ -s "$S/manifests" ]; then
    { cat "$W/approved" 2>/dev/null; approving "$S/manifests"; } > "$W/approved.new" && mv -f "$W/approved.new" "$W/approved" || die "cannot write to $T. No file was replaced."
  fi
  note service undoing
  [ -n "$R" ] || sync   # before anything says that an undo has begun
  if [ ! -s "$CUT" ]; then echo trial > "$CUT.new" && mv -f "$CUT.new" "$CUT" || die "cannot write to $D. No file was replaced."; fi

  # the program files of the service, one at a time: a link to the present file is kept, then the earlier one is renamed over it. So there
  # is never a moment without the file, and a library that LG's input service has loaded is not written into
  # The start script comes last: the one of the update refuses a mixture, an earlier one may not know how
  awk '$2 == "service" { sub(/^[a-z]+ service cleanyourtv\//, $1 " "); if ($2 == "10-cleanyourtv-home") last = $0; else print }
    END { if (last != "") print last }' "$S/todo" > "$S/list"
  while IFS= read -r line; do
    [ "${line%% *}" = added ] || clear_way "${line#* }" || stuck "${line#* }"
  done < "$S/list"
  while IFS= read -r line; do
    what=${line%% *}; f=${line#* }
    [ "$what" = added ] && [ "$f" != 10-cleanyourtv-home ] || continue
    [ -e "$D/$f" ] || [ -L "$D/$f" ] || continue   # it was in the way
    aside "$D/$f" "$A/cleanyourtv/$f" || stuck "$f"
  done < "$S/list"
  while IFS= read -r line; do
    what=${line%% *}; f=${line#* }
    [ "$what" != added ] || continue
    if [ -e "$D/$f" ] || [ -L "$D/$f" ]; then keep "$D/$f" "$A/cleanyourtv/$f" || stuck "$f"; fi
    case "$f" in */*) [ -d "$D/${f%/*}" ] || mkdir -p "$D/${f%/*}" ;; esac
    mv -f "$STAGE/cleanyourtv/$f" "$D/$f" || stuck "$f"
  done < "$S/list"
  [ ! -s "$S/list" ] || step "service: $(grep -c . "$S/list") files"

  # the folders of the apps, each as a whole. A link in the place of one has no / at its end
  sed 's|$|/|' "$S/todo" > "$S/folders" || unverified
  for p in $(for id in $CLASSIC; do echo "applications/$id" "packages/$id"; done) services/com.cleanyourtv.manager.service; do
    grep -F " $p/" "$S/folders" >/dev/null || continue
    if [ ! -e "$STAGE/$p" ]; then
      # not there when the copy was made: only the update of the service brings such a folder; Classic's own app is the person's
      case "$p" in */com.cleanyourtv.calm) continue ;; esac
    fi
    if [ -e "$PALM/$p" ] || [ -L "$PALM/$p" ]; then aside "$PALM/$p" "$A/$p" || stuck "$p"; fi
    if [ -e "$STAGE/$p" ]; then
      mkdir -p "$PALM/${p%/*}" && mv "$STAGE/$p" "$PALM/$p" || { [ ! -e "$A/$p" ] || mv "$A/$p" "$PALM/$p"; stuck "$p"; }
    fi
    step "$p"
  done

  # the start script, on another disk: copied next to its place, then renamed
  if grep -E '^[a-z]+ boot init\.d/10-cleanyourtv' "$S/todo" >/dev/null; then
    sed -n 's|^\([a-z]* \)boot init\.d/|\1|p' "$S/todo" > "$S/list"
    while IFS= read -r line; do
      what=${line%% *}; n=${line#* }
      case "$n" in 10-cleanyourtv*) ;; *) continue ;; esac
      x=$INITD/$n
      if [ "$what" = added ] || [ -d "$x" ]; then aside "$x" "$A/init.d/$n" || stuck "$n"
      elif [ -e "$x" ] || [ -L "$x" ]; then keep "$x" "$A/init.d/$n" || stuck "$n"
      fi
      [ "$what" = added ] || { cp -Pp "$STAGE/init.d/$n" "$INITD/.$n.new" && mv -f "$INITD/.$n.new" "$x"; } || stuck "$n"
    done < "$S/list"
    step "start script"
  fi
  different
  if grep -E "$PROGRAM" "$S/differences" | grep -v "^added [a-z]* [a-z]*/com\.cleanyourtv\.calm/" > "$S/d"; then
    cp "$S/d" "$S/differences"; told
    die "these files are still not as before. What was replaced is in $A. Run undo again."
  fi
  rm -rf "${STAGE:?}"
  [ -n "$R" ] || sync
  # what an update was still copying: nothing uses it, and it was not there before
  for f in files.new app.new; do
    [ -e "$D/$f" ] || continue
    grep -F " cleanyourtv/$f/" "$B/state" >/dev/null || aside "$D/$f" "$A/cleanyourtv/$f" || stuck "$f"
  done
  # every program file was read and is the one of before: only now nothing is half done any more
  aside "$CUT" "$A/cleanyourtv/backup/unfinished" && ! cut_off || die "$CUT could not be put aside. Run undo again."
  [ -n "$R" ] || sync
  rm -f "$LOCK"
  trap 'rm -rf "$S" "$STAGE"' EXIT   # from here on the lock is somebody else's
  note service back
  step "all program files are as before"
  say "the service and its apps are back. The newer files are in $A."
}
keep() { # a second name for the file, or a copy where the disk has no such thing
  { [ -d "${2%/*}" ] || mkdir -p "${2%/*}"; } && { ln "$1" "$2" 2>/dev/null || cp -Pp "$1" "$2"; }
}
# Something else where a file of this name goes: a link or a file in the place of one of its folders, or a folder in its own place. Nothing is
# written through or into it. It gets a number of its own, so that no other file can be put into it there
clear_way() { # clear_way NAME, in the folder of the service
  p=""; rest=$1
  while :; do
    case "$rest" in
      */*)
        p=$p${rest%%/*}; rest=${rest#*/}
        if [ -L "$D/$p" ] || { [ -e "$D/$p" ] && [ ! -d "$D/$p" ]; }; then break; fi
        p=$p/ ;;
      *) p=$p$rest; if [ -d "$D/$p" ]; then break; else return 0; fi ;;
    esac
  done
  i=1; while [ -e "$A/in-the-way/$i" ]; do i=$((i + 1)); done
  mkdir -p "$A/in-the-way/$i" && mv "$D/$p" "$A/in-the-way/$i/${p##*/}"
}
aside() { mkdir -p "${2%/*}" && mv "$1" "$2"; }
# Puts back the Home from before, if the native Home is the chosen one, and reads it back. Another choice is the person's and stays.
home_back() {
  [ "$(chosen)" = $HOME_ID ] || return 0
  was=$(was_home)
  if [ -n "$was" ]; then
    [ -f "$APPS/$was/appinfo.json" ] || [ -f "$R/usr/palm/applications/$was/appinfo.json" ] || no_home "$was is not installed"
    cp -p "$B/chosen" "$CHOICE.new" && cmp -s "$B/chosen" "$CHOICE.new" && mv -f "$CHOICE.new" "$CHOICE" || { rm -f "$CHOICE.new"; no_home "it could not be written"; }
    cmp -s "$B/chosen" "$CHOICE" || no_home "it reads back differently"
  else
    rm -f "$CHOICE"
    [ ! -e "$CHOICE" ] || no_home "the choice could not be taken back"
  fi
  say "Home is $(home_name) again"
  sleep "$WAIT"   # Home Chooser watches this file
  [ "$(chosen)" != $HOME_ID ] || no_home "it was chosen again at once"
}
no_home() { die "the Home from before could not be put back: $1. The native Home stays installed, so that the TV has one. Choose another Home in Home Chooser, then run undo again."; }
# Only the choice, for somebody whose screen stays dark. undo gives Home back when the service answers again, and that can be never. So this
# asks for no service, no room and no whole copy: without the Home from before it is LG's own, which is always there.
# The command may be an old one, from the folder of a trial that has ended. Its copy says which Home there was then, not now: the trial that
# is under way knows that. With none, or more than one, nobody does.
do_home() {
  [ -n "$R" ] || [ "$(id -u)" = 0 ] || die "run as root"
  of=$T
  if [ ! -e "$B" ] || ended; then
    of=$(under_way)
    if [ -e "$B" ]; then x="this trial has ended"; else x="nothing was begun in this folder"; fi
    case "$(echo "$of" | grep -c .)" in
      1) say "$x. The one under way is in $of" ;;
      *) say "$x, and it is not clear which one is under way${of:+: $(echo "$of" | tr '\n' ' ')}"; of="" ;;
    esac
  fi
  if [ "$(chosen)" != $HOME_ID ]; then
    say "the native Home is not the chosen one, so nothing was changed. Chosen: $(home_name)"
  elif [ -z "$of" ] || ! (B=$of/before; home_back) 2>/dev/null; then
    rm -f "$CHOICE"
    [ "$(chosen)" != $HOME_ID ] || die "the chosen Home cannot be written. Unplug the TV for a minute, then run this again."
    say "Home is $(home_name) again: the one from before is not known, not there or could not be written. Choose another one in Home Chooser"
  fi
  say "If the screen is still dark after a minute, unplug the TV for a minute. Both apps and the service are as they were${of:+. For the rest: sh $of/trial.sh undo}"
}
# ---- the running service
running() { pgrep -f "[c]leanyourtv/helper.js"; }
stop_service() {
  pkill -f "[c]leanyourtv/watchdog.sh"
  pkill -f "[1]0-cleanyourtv-home"
  pkill -f "[c]leanyourtv/helper.js"
  for i in 1 2 3 4 5; do [ -n "$(running)" ] || return 0; sleep 1; done
  pkill -9 -f "[c]leanyourtv/helper.js"
  for i in 1 2 3; do [ -n "$(running)" ] || return 0; sleep 1; done
  return 1
}
# Does the service that answers belong to the files in place? Its version and, where these files know how to tell it, its build. An older
# process that kept the port would answer with a build the files do not have, or without the one they have.
right_service() {
  r=$(curl -s -m 3 http://127.0.0.1:8765/api/version 2>/dev/null)
  has_v=$(echo "$r" | sed -n 's/.*"version" *: *"\([^"]*\)".*/\1/p'); has_b=$(echo "$r" | sed -n 's/.*"build" *: *"\([^"]*\)".*/\1/p')
  want_v=$(sed -n "s/^const VERSION = '\(.*\)';/\1/p" "$D/helper.js" | head -1); want_b=""
  if grep -q "build: BUILD" "$D/helper.js"; then want_b=$(cat "$D/BUILD" 2>/dev/null); fi
  [ -n "$want_v" ] && [ "$has_v" = "$want_v" ] && [ "$has_b" = "$want_b" ] && [ -n "$(running)" ]
}
healthy() { # waits for it: 15 tries, as an update does
  for i in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do sleep "$WAIT"; right_service && return 0; done
  return 1
}
start_service() {
  [ -e "$W/restart" ] || return 0
  if [ -z "$CYTV_NO_START" ]; then
    sh "${CYTV_START:-$D/10-cleanyourtv-home}" keep </dev/null   # starts the service and its watchdog where they do not run
    healthy || die "the service of before does not answer as it should (answer: ${has_v:-none} ${has_b}). The native Home stays installed, and what was replaced is in $T/replaced. Restart the TV, then run undo again. If the screen is dark: sh trial.sh home"
    step "the service answers: $has_v $has_b"
  fi
  rm -f "$W/restart"
}

give_back() {
  # Home first, so that the TV is never left with a chosen Home that is gone, and only then the two apps
  home_back
  for id in $HOME_ID $LIVE_ID; do remove_app $id; done
}
do_undo() { # do_undo [CODE]
  sound "$B" || die "there is no complete copy in before/. Nothing was changed."
  quiet
  if ended; then
    o=$(under_way | head -n 1)
    [ -z "$o" ] || die "this trial has ended. The one under way is in $o. Run: sh $o/trial.sh undo. Nothing was changed."
  fi
  ready "$1"
  [ -z "$PUTBACK" ] || put_back
  # nothing differs any more: put back before, and cut off just before that was written down
  if [ -z "$PUTBACK$ALIEN" ] && [ -n "$(noted service)" ]; then note service back; fi
  start_service   # also after an undo that was interrupted between stopping and starting it
  unresolved=""
  if ended; then say "this trial has ended already. Its two apps and the chosen Home are not its business any more."; else give_back; fi
  do_compare
  result=$?
  tar xzOf "$B/service.tgz" cleanyourtv/config.json 2>/dev/null | cmp -s - "$D/config.json" ||
    say "Classic's settings were changed since save and are left as they are. To see what bringing back the earlier ones would do: sh trial.sh preview settings"
  [ -d "$D/native" ] && say "what the native Home kept (its settings, calendar, guest Wi-Fi) is still in $D/native"
  [ -n "$unresolved" ] || finish
  if [ -n "$ALIEN" ]; then
    cp "$S/alien" "$S/strange"
    echo "[trial] NOT FINISHED: these program files were changed after save, and not by this trial. They stay as they are:" >&2
    shown
    if ended; then echo "        Nothing else of this trial is left." >&2; else echo "        So the service of this trial stays with them." >&2; fi
    echo "        To put all program files back as they were at save, with the present ones kept in $T/replaced: sh $T/trial.sh undo $ALIEN" >&2
    exit 4
  fi
  [ -z "$unresolved" ] || { echo "[trial] NOT FINISHED: left alone, because this trial did not install what is there:$unresolved. Remove it by hand if it is not wanted." >&2; exit 4; }
  return $result
}

finish() { # nothing that this trial did is left
  case "$(noted service)" in begun | done | undoing) return 0 ;; esac
  for id in $HOME_ID $LIVE_ID; do case "$(noted $id)" in "" | removed) ;; *) return 0 ;; esac; done
  cp "$B/id" "$T/ended.new" && mv -f "$T/ended.new" "$T/ended" || say "careful: $T/ended could not be written, so this trial does not count as ended. Run undo again."
}

# ---- Classic's own settings, only when they are asked for, one group or more (BUILD.md has the map)
EVERY="home settings live vpn voice phone themes usage"
grouped() { # grouped GROUP...: of a list of files, the ones of these groups, with the group in place of the kind
  awk -v want=" $* " '{
    p = $0; sub(/^[^ ]+ [^ ]+ [^ ]+ /, "", p); n = p; g = ""
    sub(/\/\.calm-new\./, "/", n)   # from a step that was interrupted
    if (n == "homechooser/home" || n == "cleanyourtv/DISABLE") g = "home"
    else if (n == "init.d/15-cleanyourtv-debloat" || n ~ /^cleanyourtv\/(config\.json|picker-mode|channel|source|DISABLE-DEBLOAT)$/) g = "settings"
    else if (n ~ /^cleanyourtv\/usage\.json/) g = "usage"
    else if (n ~ /^cleanyourtv\/(phone|phone-tls)\//) g = "phone"
    else if (n ~ /^cleanyourtv\/(live|vpn|voice|themes)\//) { split(n, at, "/"); g = at[2] }
    if (g != "" && index(want, " " g " ")) { sub(/^[^ ]+ /, ""); print g, $0 }
  } END { print "- - - ." }'   # never empty, so that a list that could not be made is told from one without files
}
at() { case "$1" in cleanyourtv/*) echo "$MD/$1" ;; init.d/*) echo "$INITD/${1#*/}" ;; homechooser/home) echo "$CHOICE" ;; *) return 1 ;; esac; }
tree() { files "$1" cleanyourtv init.d homechooser/home > "$S/part" && kinds < "$S/part" > "$S/kinds" && grouped $CHOICES < "$S/kinds"; }
# What is asked for: groups, or the number of a copy made by an earlier restore. Sets CHOICES, SOURCE (where the files are, empty for
# before/) and WANTED_HOME, and writes the list of how these files should be to want
asked_for() {
  [ $# -gt 0 ] || die "which settings? One or more of: $EVERY"
  if [ $# = 1 ] && [ "$1" != new ] && [ -d "$T/settings/$1" ]; then
    K=$T/settings/$1
    (cd "$K" && sha256sum -c SHA256SUMS >/dev/null 2>&1) && [ -s "$K/list" ] && [ -s "$K/groups" ] || die "the copy in settings/$1 is not complete. Nothing was changed."
    CHOICES=$(cat "$K/groups")
    SOURCE=$K/files
    FROM="settings/$1"
    cp "$K/list" "$S/want" && tree "$SOURCE" > "$S/has" || unverified
    compared "$S/want" "$S/has" || die "the copy in settings/$1 is not as it was written. Nothing was changed."
    WANTED_HOME=$(cat "$SOURCE/homechooser/home" 2>/dev/null)
    return 0
  fi
  SOURCE=""
  WANTED_HOME=$(cat "$B/chosen" 2>/dev/null)
  CHOICES=""
  for g in "$@"; do
    case " $EVERY " in *" $g "*) ;; *) die "\"$g\" is not one of: $EVERY" ;; esac
    case " $CHOICES " in *" $g "*) ;; *) CHOICES="$CHOICES $g" ;; esac
  done
  CHOICES=${CHOICES# }
  FROM="before/ ($(cat "$B/id"))"
  grouped $CHOICES < "$B/state" > "$S/want" || unverified
}
# What would change: differences, from how it is now to how it should be. CODE fits this plan and these files as they are now
plan() {
  state > "$S/state" && grouped $CHOICES < "$S/state" > "$S/now" && [ -s "$S/now" ] && [ -s "$S/want" ] || unverified
  compared "$S/want" "$S/now"
  [ $? -lt 2 ] || unverified
  CODE=$({ echo "$FROM $CHOICES"; cat "$S/want" "$S/now"; } | sha256sum | cut -c1-8)
  [ ${#CODE} = 8 ] || unverified
}
planned() { # the plan for people: numbers only, never a name
  for g in $CHOICES; do
    awk -v g="$g" 'list == "differences" { if ($2 == g) n[$1]++; next }
      $1 == g { have++ }
      END { printf "  %s: %d replaced, %d brought back, %d removed, %d the same\n", g, n["changed"] + n["mode"], n["gone"], n["added"], have - n["changed"] - n["mode"] - n["added"] }' list=differences "$S/differences" list=now "$S/now"
  done
  rest=""
  for g in $EVERY; do case " $CHOICES " in *" $g "*) ;; *) rest="$rest $g" ;; esac; done
  echo "  not touched:${rest:+$rest,} programs, other apps, and what the native Home keeps ($(grep -c '^native ' "$S/state") files)"
}
warnings() {
  for g in $CHOICES; do
    grep "^[a-z]* $g " "$S/differences" >/dev/null || continue
    case "$g" in
      home) say "careful: another Home is on the screen from then on ($(if [ -n "$WANTED_HOME" ]; then echo "$WANTED_HOME"; else echo "LG's own"; fi))" ;;
      settings) say "careful: every setting of Classic is the one of then, also buttons and the keys for voice and notifications" ;;
      live) say "careful: playlists, logins and favourites entered since then go away" ;;
      vpn) say "careful: tunnels entered since then go away. A tunnel that is on now stays on until the TV restarts" ;;
      voice) say "careful: voice may have to be downloaded again" ;;
      phone) say "careful: phones paired since then must be paired again" ;;
      themes) say "careful: designs downloaded since then go away" ;;
      usage) say "careful: the order by use is the one of then" ;;
    esac
  done
}
# Only when Classic's programs are the ones of the copy: its settings of then are read by its programs of then
ready_for_settings() {
  sound "$B" || die "there is no complete copy in before/. Nothing was changed."
  quiet
  ! cut_off || die "$CUTS. Run undo first. Nothing was changed."
  different && grep -E '^[a-z]+ (app|package|service|boot) ' "$S/differences" >/dev/null && die "Classic's programs are not the ones from before. Run undo first. Nothing was changed."
  return 0
}
do_preview() {
  ready_for_settings
  asked_for "$@"
  plan
  say "to be as in $FROM:"
  planned
  [ ! -e "$W/restart" ] || say "careful: an interrupted step left the service stopped. Restart the TV, or run undo."
  if [ ! -s "$S/differences" ]; then say "nothing to do: these settings are as they were"; return 0; fi
  warnings
  say "nothing was changed. The code for exactly this is $CODE. It fits only as long as none of these files changes."
}

do_restore() { # do_restore CODE GROUP...
  asked=$1; shift
  ready_for_settings
  asked_for "$@"
  plan
  fits "$asked"
  if [ ! -s "$S/differences" ]; then start_service; say "nothing to do: these settings are as they were"; return 0; fi

  # everything that can go wrong before something is changed
  case " $CHOICES " in *" home "*)
    [ -z "$WANTED_HOME" ] || [ -f "$APPS/$WANTED_HOME/appinfo.json" ] || [ -f "$R/usr/palm/applications/$WANTED_HOME/appinfo.json" ] ||
      die "the Home of then ($WANTED_HOME) is not installed any more. Leave out home. Nothing was changed."
    [ -w "${CHOICE%/*}" ] || die "the chosen Home cannot be written. Nothing was changed." ;;
  esac
  [ "$(free_kb)" -gt "$(($(cat "$B/size") + $(groups_kb) + 10240))" ] || die "not enough room for a copy of the present settings. Nothing was changed."
  if [ -z "$SOURCE" ]; then
    rm -rf "${STAGE:?}"
    trap 'rm -rf "$S" "$STAGE"' EXIT
    SOURCE=$STAGE
    (umask 077; mkdir "$STAGE" "$STAGE/homechooser") && tar xzpf "$B/service.tgz" -C "$STAGE" && tar xzpf "$B/boot.tgz" -C "$STAGE" &&
      { [ ! -f "$B/chosen" ] || cp -p "$B/chosen" "$STAGE/homechooser/home"; } || die "the copy cannot be unpacked. Nothing was changed."
    mv "$S/differences" "$S/plan"
    tree "$STAGE" > "$S/has" && compared "$S/want" "$S/has" || die "the copy does not hold what was noted when it was made. Nothing was changed."
    mv "$S/plan" "$S/differences"
  fi
  records

  # nobody writes these files from here on
  : > "$W/restart"
  stop_service || die "the running service could not be stopped. No setting was changed. Restart the TV, then begin with preview again."
  plan
  if [ "$asked" != "$CODE" ]; then start_service; die "the service changed one of these files while it was stopped. No setting was changed. Run preview again."; fi
  if ! keep_settings; then
    start_service
    die "no complete copy of the present settings could be made. No setting was changed."
  fi
  step "restore of $CHOICES from $FROM begins, copy in settings/$N"

  while read -r what g p; do
    f=$(at "$p") || partly
    if [ "$what" = added ]; then
      aside "$f" "$K/aside/$p" || partly   # a folder that was not there then stays behind, empty
    else
      [ -d "${f%/*}" ] || (umask 077; mkdir -p "${f%/*}") || partly
      cp -Pp "$SOURCE/$p" "${f%/*}/.calm-new.${f##*/}" && mv -f "${f%/*}/.calm-new.${f##*/}" "$f" || partly
    fi
  done < "$S/differences"
  plan
  [ ! -s "$S/differences" ] || partly
  sync
  step "restore of $CHOICES done"
  # said before the service starts: it may not answer, and then the step stops there
  say "these settings are as in $FROM: $CHOICES. What was there before is in settings/$N."
  say "To take it back: sh trial.sh preview $N"
  start_service
  # the service may write its own files as soon as it runs
  plan
  [ ! -s "$S/differences" ] || say "the service has written $(grep -c . "$S/differences") of these files again since it started"
}
groups_kb() {
  k=0
  for g in $CHOICES; do for d in "$D/$g" "$D/$g-tls"; do [ -d "$d" ] && k=$((k + $(du -sk "$d" | cut -f1))); done; done
  echo $k
}
# The present files of these groups, copied to settings/N and compared with what is there. Sets N and K. An unfinished copy is put away in
# the working folder, which goes when the step ends
keep_settings() {
  N=1; while [ -e "$T/settings/$N" ]; do N=$((N + 1)); done
  K=$T/settings/$N
  new=$T/settings/new
  [ ! -e "$new" ] || mv "$new" "$S/unfinished" || return 1
  copy_settings && mv "$new" "$K" && return 0
  mv "$new" "$S/unfinished2"
  return 1
}
copy_settings() {
  (umask 077; mkdir -p "$new/files") || return 1
  while read -r g mode x p; do
    [ "$g" != - ] || continue
    f=$(at "$p") && (umask 077; mkdir -p "$new/files/${p%/*}") && cp -Pp "$f" "$new/files/$p" || return 1
  done < "$S/now"
  mv "$S/differences" "$S/plan"
  tree "$new/files" > "$S/has" && compared "$S/now" "$S/has" || return 1
  mv "$S/plan" "$S/differences"
  cp "$S/now" "$new/list" && echo "$CHOICES" > "$new/groups" && (cd "$new" && sha256sum list groups > SHA256SUMS) && sync
}
partly() {
  start_service
  die "only a part was put back. All settings from before this step are in settings/$N. To take them back: preview $N. To go on: preview $CHOICES."
}
fits() { # is this the plan the person has seen?
  [ "$1" = "$CODE" ] || die "this code does not fit: something changed since the preview, or these are other groups. Run preview again. Nothing was changed."
}

case "$1" in
  restore) [ $# -gt 2 ] || die "restore needs the code of a preview and the same groups"; shift; checks; work; mine; do_restore "$@" ;;
  preview) shift; checks; work; mine; do_preview "$@" ;;
  home) do_home ;;
  times) checks; work; do_times "$2" ;;
  look) checks; do_look ;;
  measure) checks; work; do_measure ;;
  undo) checks; work; mine; do_undo "$2" ;;
  save | add | service | compare) checks; work; mine; "do_$1" ;;
  *) sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
