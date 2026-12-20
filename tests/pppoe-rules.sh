#!/bin/sh
# No privileges or live network required. Only the ip reads below are mocked.
set -eu
. packages/taran-core/files/usr/lib/taran/awg.sh
# shellcheck source=packages/taran-core/files/usr/lib/taran/runtime.sh
. "${1:-packages/taran-core/files/usr/lib/taran/runtime.sh}"
TARAN_RUN="$(mktemp -d)"
trap 'rm -f "$TARAN_RUN/owned" "$TARAN_RUN/awg-1.owner"; rmdir "$TARAN_RUN"' EXIT
addresses='15: pppoe-example    inet 100.64.0.12 peer 100.64.0.1/32 scope global pppoe-example
21: br-lan    inet 192.168.1.1/24 scope global br-lan'
basic='0:	from all lookup local
32766:	from all lookup main'
rules="$basic"
ip() {
	case "$*" in
		"-4 -o addr show up scope global") printf '%s\n' "$addresses"; return "${addr_rc:-0}" ;;
		"-4 rule show"|"-6 rule show") printf '%s\n' "$rules"; return "${rule_rc:-0}" ;;
		*) return 99 ;;
	esac
}
check() {
	actual=reject
	if taran_check_rules "${2:--4}" br-lan; then actual=allow; fi
	[ "$actual" = "$1" ] || { printf 'Expected %s, got %s for %s\n' "$1" "$actual" "$rules" >&2; exit 1; }
}
check allow
check allow -6
rule_rc=1 check reject
rules='' check reject
rules='0:	from all lookup local
10000:	from 100.64.0.12 lookup main
12060:	from all iif br-lan lookup 20260
12101:	from all fwmark 0x4f2f lookup 20271
20000:	from all to 100.64.0.12 lookup main
32766:	from all lookup main
32767:	from all lookup default
90015:	from all iif lo lookup main'
check reject
touch "$TARAN_RUN/owned"
check reject
touch "$TARAN_RUN/awg-1.owner"
check allow
check reject -6
addr_rc=1 check reject
addresses='15: pppoe-example inet 100.64.0.12/32 scope global pppoe-example' check allow
addresses='15: pppoe-example inet 100.64.0.12/24 scope global pppoe-example' check reject
addresses='15: eth0 inet 100.64.0.12/32 scope global eth0' check reject
addresses='16: pppoe-example inet 100.64.0.12/32 scope global pppoe-example' check reject
for other in \
	'10000: from 192.168.1.1 lookup main' \
	'10000: from 100.64.0.12 lookup vpn' \
	'10000: from 100.64.0.12 lookup main suppress_prefixlength 0' \
	'10000: from all lookup main' \
	'10000: from 100.64.0.0/24 lookup main' \
	'20000: from all to 100.64.0.1 lookup main' \
	'20000: from all to 100.64.0.12 lookup 200' \
	'90015: from all iif br-lan lookup main' \
	'90015: from all iif lo lookup vpn' \
	'90016: from all iif lo lookup main' \
	'11000: from all fwmark 0x1 lookup 100' \
	'12100: from all fwmark 0x4f2e lookup 20270'; do
	rules="$basic
$other" check reject
done
echo 'PASS PPPoE with owned LAN and AWG rules, reject competing policy routes'
