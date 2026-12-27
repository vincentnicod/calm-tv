#!/bin/sh
# Run by the inputhook when a remote button that can also be pressed twice or held goes down (helper/presses.js): the service tells the
# presses apart. $1 is the button's code, $2 the app of a single press, opened straight away when the service does not answer.
export PATH=${CALMTV_BIN:+$CALMTV_BIN:}/usr/bin:/usr/sbin:/bin:/sbin:$PATH
case "$1" in '' | *[!0-9]*) exit 1 ;; esac
curl -s -f -m 2 -X POST -H 'content-type: application/json' -d "{\"code\":\"$1\"}" http://127.0.0.1:8765/api/press </dev/null >/dev/null 2>&1 && exit 0
exec sh "$(dirname "$0")/appkey.sh" "$2"
