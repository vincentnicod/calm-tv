#!/bin/sh
# Calm TV service bootstrap. Runs as root on the TV, from the service folder of the installed package:
#   sh bootstrap.sh install [--no-debloat] [--no-input-key] [--debloat] [--input-key] [--no-start] [--no-verify] [--force]
#   sh bootstrap.sh update <version>      after the manager installed a newer package (restarts the service, undoes it if it fails)
#   sh bootstrap.sh restore               at boot: puts the earlier service files back when an update was cut off among them
# It copies the service files to /media/developer/calmtv, installs the boot scripts, replaces LG's Home and starts the service.
# Idempotent: running it again repairs a broken install. What differs between TVs (the notification window type, whether the
# firmware is in the compatibility list, whether LG's Home is a kind we support) is decided by helper/tvprofile.js, the same rules the
# service follows. The steps are the functions below; the order is at the end of the file.
export PATH=/usr/bin:/usr/sbin:/bin:/sbin:$PATH
S=$(cd "$(dirname "$0")" && pwd)
R=${CALMTV_TEST_ROOT:-}                 # a folder that stands in for / (tools/test/scripts.test.js only; empty on a TV)
MD=$R/media/developer
D=$MD/calmtv
INITD=$R/var/lib/webosbrew/init.d
J="node $S/scripts/jtool.js"          # JSON helper (node, not python3)
TV="node $S/helper/tvprofile.js"      # per-TV decisions
HOME_DIR=$R/usr/palm/applications/com.webos.app.home

MODE=${1:-install}; [ $# -gt 0 ] && shift
WANT=""; [ "$MODE" = update ] && { WANT=$1; shift; }
DEBLOAT=""; INPUTKEY=""; START=1; VERIFY=1; FORCE=0
for a in "$@"; do
  case "$a" in
    --no-debloat) DEBLOAT=0 ;; --debloat) DEBLOAT=1 ;;
    --no-input-key) INPUTKEY=0 ;; --input-key) INPUTKEY=1 ;;
    --no-start) START=0 ;; --no-verify) VERIFY=0 ;; --force) FORCE=1 ;;
    *) echo "unknown option: $a"; exit 1 ;;
  esac
done

say() { echo "[calmtv] $*"; }
warn() { echo "[calmtv] WARNING: $*" >&2; }
die() { echo "[calmtv] ERROR: $*" >&2; exit 1; }
luna() { luna-send -n 1 -w 5000 -f "luna://$1" "$2" </dev/null 2>/dev/null; }
svc_version() { sed -n "s/^const VERSION = '\(.*\)';/\1/p" "$1" | head -1; }
service_answers() {
  # Compare the running process to the package, even when the old and new versions are identical.
  reply=$(curl -s -m 3 -w '\n%{http_code}' http://127.0.0.1:8765/api/version) || return 1
  printf '%s' "$reply" | node "$S/scripts/jtool.js" service "$S"
}
opt() { $J opt "$D/config.json" "$1"; }
# A whole file or the one of before: the copy is made beside it, compared, then renamed. A process that has the old one loaded keeps that
# (a copy over the input hook library once made LG's input service crash).
put() {
  cmp -s "$1" "$2" && return 0
  cp "$1" "$2.new" && cmp -s "$1" "$2.new" && mv -f "$2.new" "$2" && return 0
  rm -f "$2.new"
  return 1
}
# The launcher's page is there to its end. The boot script asks the same before it covers LG's Home
whole() { grep -q '</html>' "$1/index.html" 2>/dev/null && [ -s "$1/version.json" ]; }
flush() { [ -n "$R" ] || sync; }
# something failed after the new service files were put in place
stop() {
  if [ -z "$SAVED" ]; then
    [ "$MODE" = install ] && die "$1 The boot scripts were not touched."
    die "$1 There is no earlier version to go back to: update or set up again."
  fi
  restore_service || die "$1 The previous service files could not be put back either. Keep backup/service-prev.tgz for recovery."
  die "$1 The previous service files are back. Running service not verified."
}
# One setup, update or restoring at a time: two would copy over each other's files. The lock names its process, and /tmp is empty after a boot
LOCK=$R/tmp/calmtv-setup.lock
alone() {
  mkdir -p "${LOCK%/*}"
  if ! ln -s $$ "$LOCK" 2>/dev/null; then
    other=$(readlink "$LOCK")
    [ -n "$other" ] && kill -0 "$other" 2>/dev/null && die "another setup or update is running. Nothing was changed. Wait until it is done."
    rm -f "$LOCK"; ln -s $$ "$LOCK" 2>/dev/null
    [ "$(readlink "$LOCK")" = $$ ] || die "another setup or update has just started. Nothing was changed."
  fi
  trap 'rm -f "$LOCK"' EXIT
}

# ---- checks before anything is changed ----
preflight() {
  [ -n "$R" ] || [ "$(id -u)" = 0 ] || die "run as root"
  if [ "$MODE" = install ] && [ -s "$R/var/lib/webosbrew/homechooser/home" ]; then
    die "Home Chooser has an active selection. Use update for an existing service or first restore LG Home in Home Chooser."
  fi
  # from the moment the manager starts it (helper/manager.js), before there is anything else to see of it
  ! pgrep -f "$D/uninstall[.]sh" >/dev/null 2>&1 || die "a removal is running. Nothing was set up. Wait until it is done."
  command -v luna-send >/dev/null || die "this does not look like webOS (no luna-send)"
  # the earlier name of this project: two sets of boot scripts would both want Home and the same port
  for old in "$MD/cleanyourtv/helper.js" "$INITD/10-cleanyourtv-home"; do
    [ ! -e "$old" ] || die "this TV still has the version with the earlier name ($old). Uninstall it in its own manager app first, then set up again. Nothing was changed."
  done
  [ -d "$INITD" ] || die "$INITD not found: root with the Homebrew Channel is required (https://rootmy.tv)"
  [ -w $MD ] || die "/media/developer is not writable"
  for t in tar node; do command -v $t >/dev/null || die "missing tool: $t"; done
  # hard requirements: --force does not skip these (older webOS has no systemd and an old Node that cannot run the service)
  command -v systemctl >/dev/null || die "this TV has no systemd (webOS older than 5): Calm TV needs a newer webOS and cannot be set up here. Nothing was changed."
  node -e '(()=>1)()' >/dev/null 2>&1 || die "this TV's Node.js ($(node -v 2>&1 | head -1)) is too old for the service: Calm TV needs a newer webOS and cannot be set up here. Nothing was changed."
  [ -f $S/helper/helper.js ] && [ -f $S/scripts/10-calmtv-home ] || die "the service files are incomplete in $S"
  [ -f $HOME_DIR/appinfo.json ] || die "stock Home app not found at $HOME_DIR"
  if grep -q " $HOME_DIR " /proc/mounts && [ ! -f $D/backup/home-appinfo.orig.json ]; then
    die "Home is already replaced but no backup exists; reboot the TV once, then run this again"
  fi
}

# ---- what this TV is ----
detect() {
  info=$(luna com.webos.service.tv.systemproperty/getSystemInfo '{"keys":["modelName","firmwareVersion","sdkVersion"]}')
  model=$(echo "$info" | sed -n 's/.*"modelName": *"\([^"]*\)".*/\1/p')
  fw=$(echo "$info" | sed -n 's/.*"firmwareVersion": *"\([^"]*\)".*/\1/p')
  sdk=$(echo "$info" | sed -n 's/.*"sdkVersion": *"\([^"]*\)".*/\1/p')
}

# The notification app's window type (tvprofile.js: "topui" from SDK 10, "overlay" before and when the SDK is unknown). The package
# always ships "topui", so this runs on every install and update; a change needs the system app manager to read the app again
# (ensure_apps restarts it, the screen blinks once).
NOTIFY_CHANGED=0
fix_notify_window() {
  NA=$MD/apps/usr/palm/applications/com.calmtv.notify/appinfo.json
  [ -f $NA ] || return 0
  want=$($TV get notifyWindow --sdk "$sdk")
  [ -n "$want" ] || want=overlay
  $J wintype "$NA" "$want"
  case $? in
    0) NOTIFY_CHANGED=1; say "picture notifications use the $want window on this TV (webOS SDK ${sdk:-unknown})" ;;
    1) ;; # it is that already
    *) die "the picture notifications could not be set up for this TV: is its storage full?" ;;
  esac
}

# Settings that uninstall.sh --keep-config kept: a power cut or a full disk can leave them beside the folder they belong in. Before anything
# is made here (helper/retain.js). When it cannot tell which ones are right, or cannot put them in place,
# the setup stops and none of them are deleted.
take_kept() {
  found=$(CALMTV_DIR=$D node $S/helper/retain.js recover) || die "the settings of an earlier installation need a look first, see above. None of them were deleted, and the setup did not start."
  [ -z "$found" ] || printf '%s\n' "$found" | while read -r line; do say "$line"; done
}

# A firmware in the compatibility list is set up without --force (a newer copy of the list is fetched from the repository when possible).
# Otherwise LG's Home must be the flutter or web kind the launcher was written for, or the user chose "Set up anyway" (--force).
check_compat() {
  say "TV: ${model:-unknown model}, firmware ${fw:-?}, webOS SDK ${sdk:-?}"
  mkdir -p $D
  COMPATREPO=$(cut -d' ' -f1 $D/source 2>/dev/null); [ -n "$COMPATREPO" ] || COMPATREPO=vincentnicod/calm-tv
  [ -z "$R" ] && curl -fsSL -m 6 "https://raw.githubusercontent.com/$COMPATREPO/main/compat.json" -o /tmp/calmtv-compat.json 2>/dev/null && node -e 'JSON.parse(require("fs").readFileSync("/tmp/calmtv-compat.json","utf8"))' 2>/dev/null && cp /tmp/calmtv-compat.json $D/compat.json
  COMPATNOTE=$($TV get testedNote --firmware "$fw" --sdk "$sdk" --compat $D/compat.json $S/compat.json)

  SRCINFO=$D/backup/home-appinfo.orig.json; [ -f "$SRCINFO" ] || SRCINFO=$HOME_DIR/appinfo.json
  HOMEKIND=$($J kind "$SRCINFO" 2>/dev/null)
  case "$HOMEKIND" in com.webos.app.home*) HOMEID=1 ;; *) HOMEID=0 ;; esac
  if [ -n "$COMPATNOTE" ] && [ $HOMEID = 1 ]; then
    say "this firmware is in the compatibility list ($COMPATNOTE); LG's Home app is '${HOMEKIND#com.webos.app.home }'"
  elif [ "$($TV get homeSupported --home "$HOMEKIND")" = 1 ]; then
    warn "firmware ${fw:-?} is not in the compatibility list; continuing because LG's Home is the flutter or web kind this was written for. The original state is saved and a failed start restarts the TV with LG's Home."
  elif [ $FORCE = 1 ]; then
    warn "firmware ${fw:-?} is not in the compatibility list and LG's Home app is '${HOMEKIND:-unreadable}', not the flutter or web app this was tested with; continuing because of --force"
  else
    die "LG's Home app looks different from what this expects (found: ${HOMEKIND:-unreadable}; firmware ${fw:-?} is not in the compatibility list). To try anyway use 'Set up anyway' in the app, or run bootstrap.sh install --force. The original is saved and a failed start is rolled back with a restart."
  fi
}

# ---- the version in use, and the way back to it ----
# From the first new file to the answer of the new service, backup/unfinished is there. Whatever happens in between, the version of before
# comes back whole: here when a step fails, at the next boot when the power went (10-calmtv-home), or when somebody tries again
# (settle). From the moment the launcher is changed too it says "launcher", and in its second line which one is the launcher of before.
digest() { if command -v sha256sum >/dev/null; then sha256sum; elif command -v md5sum >/dev/null; then md5sum; else cksum; fi; }
launcher_id() ( # one number for all files of a launcher and their names. Fails when one of them cannot be read
  cd "$1" 2>/dev/null || exit 1
  list=$(find . -type f) && [ -n "$list" ] || exit 1
  sums=$(printf '%s\n' "$list" | LC_ALL=C sort | while IFS= read -r f; do n=$(digest < "$f") && [ -n "$n" ] || exit 1; echo "$n $f"; done) || exit 1
  printf '%s\n' "$sums" | digest | cut -d' ' -f1
)
# Where is the launcher of before? 0: in app.prev, to be put back. 3: in its place, never moved or back already. 2: neither is the one the
# note names. 1: something could not be read, or the note is none of ours, so nobody can say
launcher_before() {
  note=$(cat backup/unfinished) || return 1
  case "$note" in "") return 3 ;; launcher | launcher[!a-z]*) ;; *) return 1 ;; esac
  was=$(printf '%s\n' "$note" | sed -n 's/^was //p')
  [ -n "$was" ] || return 2
  for d in app.prev app; do
    [ -e $d ] || continue
    is=$(launcher_id $d) || return 1
    if [ "$is" = "$was" ] && whole $d; then [ $d = app ] && return 3; return 0; fi
  done
  return 2
}
# What the package puts into $D, by its name there. config.json and compat.json belong to the TV once they are there.
targets() (
  cd "$S" || exit 1
  for f in helper/*.js scripts/*; do [ ! -f "$f" ] || echo "${f##*/}"; done
  for f in inputhook/* licenses/* BUILD; do [ ! -f "$f" ] || echo "$f"; done
  [ ! -f vpn/wireguard-go ] || echo wireguard-go
)
# where a file of $D comes from
source_of() {
  case "$1" in
    wireguard-go) echo "$S/vpn/$1" ;;
    */* | BUILD) echo "$S/$1" ;;
    *) if [ -f "$S/helper/$1" ]; then echo "$S/helper/$1"; else echo "$S/scripts/$1"; fi ;;
  esac
}
# The archive has every file of the running version that an update can replace, BUILD with the code it describes, and backup/service-added:
# the files this update brings that are not there yet. It is checked before it takes the place of a usable one. Extractions stay private.
save_service() (
  umask 077
  cd "$D" || exit 1
  # never of a mixture: the archive there is the last good one (settle)
  [ ! -e backup/unfinished ] || exit 1
  [ -s helper.js ] && [ -s 10-calmtv-home ] || exit 1
  work=$(mktemp -d backup/service.XXXXXX) || exit 1
  trap 'rm -rf "$work" backup/service-added' EXIT
  targets > "$work/targets" || exit 1
  : > backup/service-added || exit 1
  set -- backup/service-added
  for file in *.js *.sh 1?-calmtv-* inputhook licenses BUILD; do
    [ ! -e "$file" ] || set -- "$@" "$file"
  done
  while read -r file; do
    if [ ! -e "$file" ]; then echo "$file" >> backup/service-added || exit 1; continue; fi
    case "$file" in
      *.js | *.sh | 1?-calmtv-* | */* | BUILD) ;;
      wireguard-go) cmp -s "$file" "$S/vpn/$file" || set -- "$@" "$file" ;;   # some megabytes, and mostly the same
      *) set -- "$@" "$file" ;;
    esac
  done < "$work/targets"
  tar czf "$work/previous.tgz" "$@" && tar tzf "$work/previous.tgz" > "$work/files" || exit 1
  for file in "$@"; do grep -q "^$file/*\$" "$work/files" || exit 1; done
  flush
  mv -f "$work/previous.tgz" backup/service-prev.tgz && : > backup/unfinished || exit 1
  flush
)
# Exit code 2: there is no usable archive, or the launcher that belongs to it is gone. 1: something else is in the way, and both are still
# good. Either way the note stays, and until both were found to be good nothing was changed.
restore_service() (
  cd "$D" || exit 1
  tar tzf backup/service-prev.tgz >/dev/null 2>&1 || exit 2
  if [ -e backup/unfinished ]; then launcher_before; launcher=$?; else launcher=3; fi
  case $launcher in 0 | 3) ;; *) exit $launcher ;; esac
  work=$(mktemp -d backup/restore.XXXXXX) || exit 1
  trap 'rm -rf "$work"' EXIT
  tar xzf backup/service-prev.tgz -C "$work" || exit 1
  [ -s "$work/helper.js" ] && [ -s "$work/10-calmtv-home" ] || exit 2
  # What says that the update is finished goes first (copy_files): cut off here, it was not, and the next boot goes on.
  [ -e backup/unfinished ] || : > backup/unfinished || exit 1
  if [ -f "$work/BUILD" ]; then mv -f "$work/BUILD" BUILD || exit 1
  else rm -f BUILD || exit 1; fi
  # Move whole files over the installed copies. The input service can still be using the old inode.
  mkdir -p inputhook licenses || exit 1
  for f in "$work"/helper.js "$work"/* "$work"/inputhook/* "$work"/licenses/*; do
    [ -f "$f" ] || continue
    mv -f "$f" "${f#"$work"/}" || exit 1
  done
  # What the update added goes. An archive of before 2.0 does not say: those files stay, and nothing of the old version loads them
  if [ -f "$work/backup/service-added" ]; then
    while read -r f; do
      case "$f" in "" | /* | *..*) continue ;; esac
      rm -f "$f" && [ ! -e "$f" ] || exit 1
    done < "$work/backup/service-added"
  fi
  rmdir licenses 2>/dev/null
  # The launcher this update replaced. home-overlay.staged goes too: the folder that comes back is older than it (10-calmtv-home)
  if [ $launcher = 0 ]; then
    rm -rf app.new home-overlay.staged
    [ ! -e app ] || mv app app.new || exit 1
    mv app.prev app || exit 1
    launcher_before
    [ $? = 3 ] || exit 1
  fi
  rm -rf app.new files.new
  flush
  rm -f backup/unfinished && [ ! -e backup/unfinished ] || exit 1
)
# The undo of a trial (native/trial/trial.sh) leaves this word while it puts files back. Only that script has what belongs in their place
not_a_trial() { [ "$(cat $D/backup/unfinished 2>/dev/null)" != trial ] || die "the undo of a trial was cut off. Run trial.sh undo again. Nothing was changed."; }
# An update that was cut off, and somebody tries again before a boot has put things back: first the version of before, whole. The files
# there now are never taken for a version to go back to
settle() {
  [ -e $D/backup/unfinished ] || return 0
  not_a_trial
  restore_service
  case $? in
    0) say "an earlier update was cut off: the service files of before are back first" ;;
    2)
      warn "an earlier setup or update was cut off, and there is no usable copy of the version before. This one goes in without a way back."
      # what is left of the launcher of before is kept beside, as the archive is
      if [ -e $D/app.prev ]; then rm -rf $D/app.prev.damaged; mv $D/app.prev $D/app.prev.damaged || die "app.prev is not whole and could not be set aside. Nothing was replaced."; fi
      [ ! -e $D/backup/service-prev.tgz ] || mv -f $D/backup/service-prev.tgz $D/backup/service-prev.tgz.damaged || die "backup/service-prev.tgz is damaged and could not be set aside. Nothing was replaced."
      NOBACK=1 ;;
    *) die "an earlier update was cut off, and the service files of before could not be put back: is the TV's storage full? Their copy is still there." ;;
  esac
}
SAVED=""; NOBACK=""
backup() {
  mkdir -p $D/backup
  [ -f $D/backup/home-appinfo.orig.json ] || put $HOME_DIR/appinfo.json $D/backup/home-appinfo.orig.json ||
    die "LG's Home could not be saved: is the TV's storage full? Nothing was set up."
  [ -f $D/backup/hosts.orig ] || cp /etc/hosts $D/backup/hosts.orig
  [ -f $D/backup/processes.orig.txt ] || { ps > $D/backup/processes.orig.txt 2>&1; systemctl list-units --no-legend > $D/backup/units.orig.txt 2>&1; date > $D/backup/date.txt; }
  # an update, and a setup over an existing service, keep the running version's files, so a failed one can be undone
  if [ -z "$NOBACK" ] && { [ "$MODE" = update ] || { [ -s $D/helper.js ] && [ -s $D/10-calmtv-home ]; }; }; then
    save_service || die "could not back up the existing service. Its files were not replaced."
    SAVED=1
  else
    : > $D/backup/unfinished || die "the TV's storage cannot be written. Nothing was set up."
  fi
}

# ---- the service files ----
# All of them are copied beside the ones in use and compared before the first is renamed into place. helper.js has the version and BUILD the
# commit: they say that an update is finished (helper/updates.js, recover), so they come last, when the rest is on the disk.
copy_files() {
  new=$D/files.new
  rm -rf $new; mkdir $new && cp $S/helper/*.js $S/scripts/* $new/ || { rm -rf $new; return 1; }
  for f in $S/helper/*.js $S/scripts/*; do cmp -s "$f" "$new/${f##*/}" || { rm -rf $new; return 1; }; done
  # as they have to be before they are in place: root runs them at boot and from the Input key's hook, and nobody else may write them
  chmod 755 $new/*.sh $new/1?-calmtv-* && chmod -R go-w $new || return 1
  flush
  for f in $new/*; do
    [ "$f" = $new/helper.js ] || mv -f "$f" "$D/${f##*/}" || return 1
  done
  mkdir -p $D/inputhook $D/live $D/vpn $D/licenses || return 1
  for f in $S/inputhook/* $S/licenses/*; do [ ! -f "$f" ] || put "$f" "$D/${f#"$S"/}" || return 1; done
  chmod 755 $D/inputhook/ezinject || return 1
  if [ -f $S/vpn/wireguard-go ]; then put $S/vpn/wireguard-go $D/wireguard-go && chmod 755 $D/wireguard-go || return 1; fi
  [ -f $D/config.json ] || put $S/config.example.json $D/config.json || return 1
  [ -f $D/compat.json ] || put $S/compat.json $D/compat.json || return 1
  flush
  mv -f $new/helper.js $D/helper.js && rmdir $new || return 1
  if [ -f $S/BUILD ]; then put $S/BUILD $D/BUILD || return 1; else rm -f $D/BUILD || return 1; fi   # the commit of a test build
  # root runs these files at boot and from the Input-key hook: nobody else may write them (the dev partition is world-writable)
  chmod -R go-w $D $S 2>/dev/null
  chmod go-w $D $D/inputhook $D/inputhook/* && chmod 700 $D/live $D/vpn && chmod 600 $D/config.json || return 1
  for f in $D/usage.json $D/live/* $D/vpn/*; do [ ! -f "$f" ] || chmod 600 "$f" || return 1; done
  return 0
}
# every file of the package is there as it is in the package, and nothing says any more that the update is under way
finished() {
  targets > $D/backup/files || return 1
  while read -r f; do cmp -s "$(source_of "$f")" "$D/$f" || { rm -f $D/backup/files; return 1; }; done < $D/backup/files
  rm -f $D/backup/files
  [ -f $S/BUILD ] || [ ! -e $D/BUILD ] || return 1
  flush
  rm -f $D/backup/unfinished && [ ! -e $D/backup/unfinished ] || return 1
  flush
}

# ---- the launcher that ships with the package, unless a newer one is already installed ----
install_launcher() {
  if ! whole $D/app || $J newer $S/payload/app/version.json $D/app/version.json || { [ -f $S/payload/app/BUILD ] && ! cmp -s $S/payload/app/BUILD $D/app/BUILD; } ||
    { [ -f $D/app/BUILD ] && [ ! -f $S/payload/app/BUILD ]; }; then   # a test build's launcher, the release of the same version
    rm -rf $D/app.new; mkdir $D/app.new && cp $S/payload/app/* $D/app.new/ || { rm -rf $D/app.new; return 1; }
    for f in $S/payload/app/*; do cmp -s "$f" "$D/app.new/${f##*/}" || { rm -rf $D/app.new; return 1; }; done
    whole $D/app.new || return 1
    if whole $D/app; then
      # the way back brings app.prev from here on. Without that note, no room for example, the launcher in use stays where it is
      was=$(launcher_id $D/app) && [ -n "$was" ] && rm -rf $D/app.prev && printf 'launcher\nwas %s\n' "$was" > $D/backup/unfinished.new &&
        mv -f $D/backup/unfinished.new $D/backup/unfinished && flush && mv $D/app $D/app.prev || return 1
    else rm -rf $D/app; fi
    mv $D/app.new $D/app || { mv $D/app.prev $D/app; return 1; }
    say "launcher $(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' $D/app/version.json) in place"
    FRONTEND_NEW=1
  fi
  return 0
}

# ---- options (stored in config.json, changed later in the manager). An update passes no values: the user's choices stay. ----
set_options() {
  $J options "$D/config.json" "$DEBLOAT" "$INPUTKEY" || return 1
  DEBLOAT=$(opt debloat) || return 1
  [ -n "$CALMTV_REPO" ] && echo "$CALMTV_REPO ${CALMTV_REF:-main}" > $D/source
  [ "$MODE" = install ] && rm -f $D/DISABLE $D/DISABLE-DEBLOAT   # setting up selects our Home; an update keeps the choice
  return 0
}

boot_scripts() {
  ln -sf $D/10-calmtv-home $INITD/10-calmtv-home || return 1
  if [ "$DEBLOAT" = 1 ]; then ln -sf $D/15-calmtv-debloat $INITD/15-calmtv-debloat; else rm -f $INITD/15-calmtv-debloat; fi || return 1
  VERSION=$(svc_version $D/helper.js)
  say "service $VERSION installed in $D; boot scripts in $INITD"
}

# The picker and notification apps ship in the same package as the manager, but the system app manager only learns about the extra
# apps when it restarts. Restart it once if they are missing (the screen blinks).
ensure_apps() {
  missing=0
  for id in com.calmtv.picker com.calmtv.notify; do
    [ -d $MD/apps/usr/palm/applications/$id ] && ! luna com.webos.applicationManager/getAppInfo "{\"id\":\"$id\"}" | grep -q '"returnValue": true' && missing=1
  done
  [ $NOTIFY_CHANGED = 1 ] && missing=1
  [ $missing = 0 ] && return 0
  say "registering the overlay apps (the screen blinks once)"
  (sleep 3; pkill -9 -f /usr/palm/applications/airplay/LunaExecutable) </dev/null >/dev/null 2>&1 &
  systemctl restart sam
  for i in $(seq 1 60); do systemctl is-active sam >/dev/null && break; sleep 2; done
  sleep 10
  pkill -f "[a]pp-id=com.webos.app.home"; sleep 2
  luna-send -n 1 -w 10000 -f luna://com.webos.applicationManager/launch '{"id":"com.webos.app.home"}' </dev/null >/dev/null
}

# ---- an update: restart the service on the new files; go back to the previous files if it does not answer ----
restart_for_update() {
  say "restarting the service"
  pkill -f "[c]almtv/watchdog.sh"   # the boot script below starts the one of the new files
  pkill -f "[1]0-calmtv-home"       # the watchdog of a version before watchdog.sh
  pkill -f "[c]almtv/helper.js"; sleep 1
  sh $D/10-calmtv-home keep </dev/null
  ok=0
  for i in $(seq 1 15); do
    sleep 3
    hv=$(service_answers)
    [ -n "$hv" ] && [ "$hv" = "$WANT" ] && { ok=1; break; }
  done
  [ $ok = 0 ] || finished || { ok=0; hv="$hv, but its files are not complete"; }
  if [ $ok = 0 ]; then
    warn "the new service (${hv:-not answering}) did not come up; going back to the previous files"
    [ -n "$SAVED" ] || die "there is no earlier version to go back to: update or set up again."
    pkill -f "[c]almtv/watchdog.sh"
    pkill -f "[c]almtv/helper.js"; sleep 1
    restore_service || die "service restoration incomplete. Keep backup/service-prev.tgz for recovery."
    echo "update to $WANT failed at $(date)" > $D/last-error.txt
    sh $D/10-calmtv-home keep </dev/null
    warn "previous service files restored. Restart not verified. Check the service before continuing."
    exit 1
  fi
  say "service $WANT is running"
  ensure_apps
  # the overlay apps and the launcher may have new pages: restart the hidden picker (the service starts it again) and reload Home
  luna-send -n 1 -w 3000 luna://com.webos.applicationManager/closeByAppId '{"id":"com.calmtv.picker"}' </dev/null >/dev/null 2>&1
  if [ "$FRONTEND_NEW" = 1 ] && grep -q " $HOME_DIR " /proc/mounts; then
    sh $D/reload-home.sh </dev/null
  fi
}

# ---- a new install: start everything ----
start_install() {
  say "starting (on older TVs the screen blinks once while the system app manager restarts)"
  pkill -f "[c]almtv/helper.js"; pkill -f "[l]una-send -i -f"; sleep 1
  sh $D/10-calmtv-home open </dev/null
  [ "$DEBLOAT" = 1 ] && sh $D/debloat-stop.sh </dev/null
}

# ---- check that the new Home came up; roll back if not ----
verify() {
  say "checking that the new Home came up..."
  ok=0
  for i in $(seq 1 40); do
    sleep 3
    type=$(luna com.webos.applicationManager/getAppInfo '{"id":"com.webos.app.home"}' | sed -n 's/.*"type": *"\([^"]*\)".*/\1/p' | head -1)
    hv=$(service_answers)
    if [ "$type" = web ] && [ -n "$hv" ] && [ "$hv" = "$VERSION" ]; then ok=1; break; fi
  done
  if [ $ok = 0 ]; then
    warn "the new Home did not come up (app type: ${type:-none}, service: ${hv:-not answering}); rolling back"
    # restoring LG's Home live does not always work; without the boot scripts a restart brings it back
    cp /tmp/calmtv-helper.log $MD/calmtv-setup.log.service 2>/dev/null
    rm -f $INITD/10-calmtv-home $INITD/15-calmtv-debloat
    echo '{"lastAppId":"com.webos.app.home"}' > $R/var/luna/preferences/bootd_last_foreground_app_id.json 2>/dev/null
    (sleep 4; reboot) </dev/null >/dev/null 2>&1 &
    die "rolled back: the boot scripts are removed and the TV restarts with LG's Home. Details: /media/developer/calmtv-setup.log and calmtv-setup.log.service"
  fi
}

finish() {
  ensure_apps
  say "done. Hold OK on an app to customise the dock, or use the Customise button at the top right."
  [ -d $R/usr/palm/applications/com.webos.app.fullhome ] && say "This TV also has LG's full-screen Home. If the Home button opens that instead of Calm TV: TV Settings > General > Home Settings > Home Style > Basic."
  say "Back to LG's Home any time: switch off 'Calm TV as Home' in the manager app, or run: sh $D/undo-home.sh"
}

# ---- the order ----
if [ "$MODE" = restore ]; then
  [ -e $D/backup/unfinished ] || exit 0
  alone
  not_a_trial
  restore_service || die "an update was cut off, and the earlier service files could not be put back. Update again in the manager app."
  say "an update was cut off. The earlier service files are back"
  exit 0
fi
preflight
alone
take_kept
settle
detect
[ "$MODE" = install ] && check_compat
backup
fix_notify_window
copy_files || stop "The service files could not be copied: is the TV's storage full?"
install_launcher || stop "The launcher could not be copied: is the TV's storage full?"
set_options || stop "The options could not be saved: is the TV's storage full?"
boot_scripts || stop "The boot script could not be linked in $INITD."
# with a start, an update is finished when the new service has answered (restart_for_update)
if [ $START = 0 ] || [ "$MODE" = install ]; then finished || stop "The service files are not complete."; fi
if [ $START = 0 ]; then say "done. Everything takes effect at the next reboot."; exit 0; fi
if [ "$MODE" = update ]; then restart_for_update; exit 0; fi
start_install
[ $VERIFY = 1 ] && verify
finish
