#!/bin/sh
# Collects a read-only diagnostic report from a rooted TV over SSH and prints it, with addresses and secrets masked, so it can be saved and
# given to an AI assistant (or attached to a bug report). It changes nothing on the TV.
#   sh tools/diagnose.sh <tv-ip> > calmtv-diagnose.txt
# Needs SSH access as root with a key (the Homebrew Channel's setup). READ THE FILE before you share it: masking is best effort.
IP="$1"
[ -n "$IP" ] || { echo "usage: sh tools/diagnose.sh <tv-ip> > calmtv-diagnose.txt" >&2; exit 2; }

# hides what should not leave the house: the login, path and question of addresses, IP and MAC addresses, the user and password in the path of a
# stream, the values of tokens, keys and passwords, long hex strings. The same rules as helper/mask.js, which has the reasons: change both.
# (perl is on macOS and Linux; sed on macOS has no word boundaries)
mask() {
  perl -pe '
    BEGIN {
      $secret = q{(?:[\w.-]*(?:token|passw(?:or)?d|secret|api_?key|user_?name|psk|authorization)|key|pass|user|bearer)};
      sub host {
        my ($scheme, $rest) = @_;
        my ($before, $after) = $rest =~ m{^([^/?\#]*)(.*)$}s;
        return $scheme . "<address>" if $after =~ /\@/;
        $before =~ s/^.*\@//s;
        my ($h) = $before =~ /^(\[[0-9a-fA-F:.]+\]|[^:]*)/;
        return $scheme . "<address>" unless length $h;
        return $scheme . $h . "/<path>";
      }
    }
    s{\b(?:https?|rtmps?)%3A%2F%2F[^\s"\x27<>&]+}{<address>}gi;
    s{\b((?:https?|rtmps?|rtsps?|wss?|ftps?|mms|udp|rtp|srt)://)((?:\\.|[^\s"<>\\])+)}{host($1, $2)}gie;
    s{/(live|movie|series|timeshift)/[^/\s"\x27<>]+/[^/\s"\x27<>]+}{/$1/*/*}g;
    s{(^|[\s"\x27=(,])/[^/\s"\x27<>]+/[^/\s"\x27<>]+/(\d+(?:\.\w{2,4})?)(?=$|[\s"\x27?),|\\])}{$1/*/*/$2}g;
    s{\b(username|password|passwd|pass|token|access_token|api_?key|secret)=[^\s&"\x27<>]+}{$1=<hidden>}gi;
    s{("$secret"\s*:\s*")(?:\\.|[^"\\])*}{$1<hidden>}gi;
    s{("$secret"\s*:\s*)-?\d[\d.]*}{$1"<hidden>"}gi;
    s{(\\"$secret\\"\s*:\s*\\")(?:\\\\\\"|\\\\|[^"\\])*}{$1<hidden>}gi;
    s#Bearer [A-Za-z0-9._~+/=-]+#Bearer <token>#g;
    s#\b(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}\b#<mac>#g; s#\b[0-9a-fA-F]{32,}\b#<hex>#g;
    s#\b(?!127\.|0\.0\.0\.0)\d{1,3}(?:\.\d{1,3}){3}\b#<ip>#g'
}

ssh -o BatchMode=yes -o ConnectTimeout=8 "root@$IP" 'sh -s' <<'REMOTE' | mask
D=/media/developer/calmtv
export PATH=/usr/bin:/usr/sbin:/bin:/sbin:$PATH
echo "===== diagnose.sh ($(date -u +%Y-%m-%dT%H:%M:%SZ)) ====="
echo; echo "===== The Calm TV report (the same as Share log) ====="
node $D/sharelog.js --print 2>&1
echo; echo "===== System ====="
uname -a; echo "uptime: $(cut -d' ' -f1 /proc/uptime) s"; free 2>/dev/null | head -3; df -h /media/developer 2>/dev/null | tail -1
echo; echo "===== Foreground app ====="
luna-send -n 1 -w 3000 -f luna://com.webos.applicationManager/getForegroundAppInfo '{}' </dev/null 2>&1 | grep -E '"appId"|returnValue'
echo; echo "===== Running apps (ids) ====="
luna-send -n 1 -w 3000 -f luna://com.webos.applicationManager/running '{}' </dev/null 2>&1 | grep -E '"id"' | head -40
echo; echo "===== Media pipelines (a managed one that is not foreground can mean black video; a reboot clears it) ====="
luna-send -n 1 -w 4000 -f luna://com.webos.media/getActivePipelines '{}' </dev/null 2>&1 | grep -E '"type"|"sub_type"|"is_foreground"|"is_managed"|"app_id"|"resource"' | head -80
echo; echo "===== Processes (ours, then the ten that use the most memory) ====="
# webOS has procps: a bare ps lists only this shell's own processes
{ ps -eo pid,etime,rss,pcpu,args 2>/dev/null || ps; } | grep -E 'helper\.js|watchdog|picker|wireguard|voiceconductor|node ' | grep -v grep | cut -c1-160
ps -eo pid,rss,pcpu,args --sort=-rss 2>/dev/null | head -n 11 | cut -c1-160   # procps only; BusyBox ps has no sorting
echo; echo "===== The service: version, Node.js, which parts run (/api/service) and the TV profile (/api/tv) ====="
curl -s -m 3 http://127.0.0.1:8765/api/service 2>&1; echo
curl -s -m 3 http://127.0.0.1:8765/api/tv 2>&1; echo
echo; echo "===== Settings changes in the service log (who changed an option or a key) ====="
grep -E '^config: ' /tmp/calmtv-helper.log 2>/dev/null | tail -20
echo; echo "===== Input key mode (overlay, ondemand or launcher) and picker state ====="
cat $D/picker-mode 2>&1
echo; echo "===== config.json (secrets hidden) ====="
node -e 'var c=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));(function m(o){for(var k in o){if(/token|key|secret|password|url|webhook|playlist/i.test(k)&&typeof o[k]==="string"&&o[k])o[k]="<set>";else if(o[k]&&typeof o[k]==="object")m(o[k])}})(c);console.log(JSON.stringify(c,null,1))' $D/config.json 2>&1
echo; echo "===== Themes on the TV ====="
ls $D/themes 2>&1
echo; echo "===== The service's last operations (a start that finds a dead process logs them) ====="
cat /tmp/calmtv-run.json 2>&1
echo; echo "===== Live TV status ====="
curl -s -m 3 http://127.0.0.1:8765/api/live/status 2>&1
echo; echo "===== VPN (no keys; addresses hidden) ====="
curl -s -m 5 http://127.0.0.1:8765/api/vpn 2>&1 | sed 's/"code":"[0-9]*"/"code":"<hidden>"/; s/"url":"[^"]*"/"url":"<hidden>"/'
echo; [ -f $D/vpn.sh ] && sh $D/vpn.sh status 2>&1
tail -20 /tmp/calmtv-vpn.log 2>/dev/null | sed -E 's/[0-9]{1,3}(\.[0-9]{1,3}){3}/<ip>/g'
echo
REMOTE
