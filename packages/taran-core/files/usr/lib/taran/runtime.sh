#!/bin/sh
# Reserved resources: taran0, table 20260, rule priority 12060, inet taran.
TARAN_RUN=/var/run/taran

taran_backend_version() {
	sing-box version 2>/dev/null | awk '$1=="sing-box" && $2=="version" {print $3; exit}'
}
taran_backend_supported() {
	taran_backend_version | grep -Eq '^1\.(13|14)\.[0-9]+$'
}
taran_private_dir() {
	[ ! -L "$TARAN_RUN" ] || return 1
	mkdir -p "$TARAN_RUN" && chmod 700 "$TARAN_RUN"
}
taran_runtime_error() {
	taran_private_dir || return 1
	printf '%s\n' "$1" > "$TARAN_RUN/error"
	logger -t taran "Taran: $1. See taran status and /var/run/taran/check.log (root only)."
	return 1
}
taran_preflight() {
	local lan field value family line
	taran_backend_supported || { taran_runtime_error unsupported_sing_box; return 1; }
	[ -c /dev/net/tun ] || { taran_runtime_error tun_missing; return 1; }
	for value in nft ip ubus; do command -v "$value" >/dev/null 2>&1 || { taran_runtime_error missing_network_tool; return 1; }; done
	config_load taran || return 1
	config_get lan global lan_device br-lan
	[ -d "/sys/class/net/$lan" ] || { taran_runtime_error lan_device_missing; return 1; }
	for field in flow_offloading flow_offloading_hw; do
		value="$(uci -q get "firewall.@defaults[0].$field")"
		[ "$value" != 1 ] || { taran_runtime_error disable_flow_offloading; return 1; }
	done
	if nft list ruleset 2>/dev/null | grep -Eq 'flowtable[[:space:]]|flow[[:space:]]+(add|offload)'; then
		taran_runtime_error disable_flow_offloading; return 1
	fi
	if [ "$(cat /proc/sys/net/ipv4/conf/all/rp_filter 2>/dev/null)" = 1 ]; then
		taran_runtime_error strict_reverse_path_filter; return 1
	fi
	# Any other policy routing may precede our LAN rule or bypass its guard.
	for family in -4 -6; do
		if ! (
		while IFS= read -r line; do
			case "$line" in
				0:*|32766:*|32767:*|'') ;;
				12060:*) [ -f "$TARAN_RUN/owned" ] && printf '%s' "$line" | grep -Fq "iif $lan lookup 20260" || exit 1 ;;
				*) exit 1 ;;
			esac
		done <<EOF
$(ip "$family" rule show)
EOF
		); then taran_runtime_error conflicting_policy_routing; return 1; fi
	done
	# Existing reserved TUN/table resources are allowed only after our first start.
	if [ -d /sys/class/net/taran0 ] && [ ! -f "$TARAN_RUN/owned" ]; then
		taran_runtime_error tun_name_in_use; return 1
	fi
	if [ ! -f "$TARAN_RUN/owned" ]; then
		if nft list table inet taran >/dev/null 2>&1; then taran_runtime_error firewall_table_in_use; return 1; fi
		value="$(ip -4 route show table 20260 2>/dev/null)$(ip -6 route show table 20260 2>/dev/null)"
		[ -z "$value" ] || { taran_runtime_error routing_table_in_use; return 1; }
	fi
	if ! nft list chain inet fw4 forward >/dev/null 2>&1 || ! nft list chain inet fw4 input >/dev/null 2>&1; then
		taran_runtime_error firewall4_unavailable; return 1;
	fi
}

taran_prepare() {
	local candidate lan ipv6 old_lan generation=0
	taran_private_dir || return 1
	# mkdir is available on every OpenWrt; this lock is held only for preparation.
	mkdir "$TARAN_RUN/prepare.lock" 2>/dev/null || { taran_runtime_error operation_busy; return 1; }
	(
		trap 'rmdir "$TARAN_RUN/prepare.lock"' EXIT
		taran_validate > "$TARAN_RUN/validation.json" || { taran_runtime_error invalid_configuration; exit 1; }
		taran_preflight || exit 1
		config_load taran || exit 1
		config_get lan global lan_device br-lan
		config_get ipv6 global ipv6_policy block
		if [ -f "$TARAN_RUN/owned" ]; then
			old_lan="$(cat "$TARAN_RUN/lan")"
			[ "$old_lan" = "$lan" ] || { taran_runtime_error disconnect_before_changing_lan; exit 1; }
		fi
		candidate="$(mktemp "$TARAN_RUN/candidate.XXXXXX")" || exit 1
		trap 'rm -f "$candidate"; rmdir "$TARAN_RUN/prepare.lock"' EXIT
		taran_render > "$candidate" || exit 1
		chmod 600 "$candidate"
		sing-box check -c "$candidate" > "$TARAN_RUN/check.log" 2>&1 || { taran_runtime_error sing_box_check_failed; exit 1; }
		# Never replace a working config when validation or sing-box check fails.
		mv -f "$candidate" "$TARAN_RUN/config.json" || exit 1
		printf '%s\n' "$lan" > "$TARAN_RUN/lan"
		printf '%s\n' "$ipv6" > "$TARAN_RUN/ipv6"
		[ ! -f "$TARAN_RUN/generation" ] || generation="$(cat "$TARAN_RUN/generation")"
		case "$generation" in ''|*[!0-9]*) generation=0 ;; esac
		[ "${#generation}" -lt 9 ] || generation=0
		printf '%s\n' "$((generation + 1))" > "$TARAN_RUN/generation"
		rm -f "$TARAN_RUN/error"
	)
}

taran_firewall_render() {
	local lan="$1" ipv6="$2"
	taran_device_valid "$lan" || return 1
	case "$ipv6" in block|tunnel) ;; *) return 1 ;; esac
	cat <<EOF
table inet taran {
	chain protect_forward {
		type filter hook forward priority -10; policy accept;
		oifname "taran0" iifname != "$lan" drop
EOF
	[ "$ipv6" != block ] || printf '\t\tiifname "%s" meta nfproto ipv6 drop\n' "$lan"
	cat <<EOF
		iifname "$lan" oifname != "taran0" drop
	}
	chain protect_input {
		type filter hook input priority -10; policy accept;
		iifname != { "$lan", "lo" } meta l4proto { tcp, udp } th dport { 1053, 10808 } drop
		# Existing conntrack DNS flows may bypass a newly installed NAT redirect.
		iifname "$lan" tcp dport 53 reject with tcp reset
		iifname "$lan" udp dport 53 reject with icmpx type port-unreachable
	}
	chain dns_redirect {
		type nat hook prerouting priority -101; policy accept;
		iifname "$lan" meta l4proto { tcp, udp } th dport 53 redirect to :1053
	}
}
EOF
}

taran_guard() {
	local lan ipv6
	[ -f "$TARAN_RUN/lan" ] || return 0
	lan="$(cat "$TARAN_RUN/lan")"; ipv6="$(cat "$TARAN_RUN/ipv6")"
	{
		if nft list table inet taran >/dev/null 2>&1; then printf 'delete table inet taran\n'; fi
		taran_firewall_render "$lan" "$ipv6"
	} > "$TARAN_RUN/firewall.nft" || return 1
	nft -c -f "$TARAN_RUN/firewall.nft" > "$TARAN_RUN/firewall.log" 2>&1 || return 1
	nft -f "$TARAN_RUN/firewall.nft" >> "$TARAN_RUN/firewall.log" 2>&1 || return 1
}

taran_firewall() {
	taran_guard || return 1
	# The packaged fw4 snippets do the same on subsequent firewall reloads.
	if ! nft list chain inet fw4 forward | grep -Fq 'taran-tun-out'; then
		nft insert rule inet fw4 forward oifname taran0 accept comment '"taran-tun-out"' || return 1
	fi
	if ! nft list chain inet fw4 forward | grep -Fq 'taran-tun-return'; then
		nft insert rule inet fw4 forward iifname taran0 ct state established,related accept comment '"taran-tun-return"' || return 1
	fi
	if ! nft list chain inet fw4 input | grep -Fq 'taran-dns-in'; then
		nft insert rule inet fw4 input meta l4proto '{ tcp, udp }' th dport 1053 accept comment '"taran-dns-in"' || return 1
	fi
}

taran_bootguard() {
	local enabled lan ipv6
	config_load taran || return 1
	config_get enabled global enabled 0
	[ "$enabled" = 1 ] || return 0
	config_get lan global lan_device br-lan
	config_get ipv6 global ipv6_policy block
	taran_device_valid "$lan" || return 1
	case "$ipv6" in block|tunnel) ;; *) return 1 ;; esac
	taran_private_dir || return 1
	printf '%s\n' "$lan" > "$TARAN_RUN/lan"
	printf '%s\n' "$ipv6" > "$TARAN_RUN/ipv6"
	: > "$TARAN_RUN/owned"
	# Runs before firewall/network startup; no fw4 chains or WAN are required.
	taran_guard || { taran_runtime_error boot_guard_failed; return 1; }
}

taran_routes_guard() {
	local lan="$1" family
	for family in -4 -6; do
		ip "$family" route replace unreachable default table 20260 metric 32760 || return 1
		if ! ip "$family" rule show | grep -Fq "iif $lan lookup 20260"; then
			ip "$family" rule add priority 12060 iif "$lan" lookup 20260 || return 1
		fi
	done
}
taran_routes_up() {
	local ipv6="$1"
	ip -4 route replace default dev taran0 table 20260 metric 10 || return 1
	if [ "$ipv6" = tunnel ]; then ip -6 route replace default dev taran0 table 20260 metric 10 || return 1; fi
}
taran_stop_orphan() {
	local pid n
	[ -f "$TARAN_RUN/backend.pid" ] || return 0
	pid="$(cat "$TARAN_RUN/backend.pid")"
	case "$pid" in ''|*[!0-9]*) return 0 ;; esac
	# A reused PID must never cause an unrelated process to be terminated.
	if [ -r "/proc/$pid/cmdline" ] && grep -aqF "$TARAN_RUN/config.json" "/proc/$pid/cmdline"; then
		case "$(cat "/proc/$pid/comm" 2>/dev/null)" in
			sing-box*)
				kill "$pid" 2>/dev/null || :
				for n in 1 2 3 4 5; do kill -0 "$pid" 2>/dev/null || break; sleep 1; done
				if [ -r "/proc/$pid/cmdline" ] && grep -aqF "$TARAN_RUN/config.json" "/proc/$pid/cmdline"; then kill -KILL "$pid" 2>/dev/null || :; fi
				;;
		esac
	fi
	rm -f "$TARAN_RUN/backend.pid"
}
taran_teardown() {
	local lan family
	[ -f "$TARAN_RUN/owned" ] || return 0
	lan="$(cat "$TARAN_RUN/lan")"
	taran_device_valid "$lan" || return 1
	taran_stop_orphan
	for family in -4 -6; do
		ip "$family" rule del priority 12060 iif "$lan" lookup 20260 2>/dev/null || :
		ip "$family" route flush table 20260 2>/dev/null || :
	done
	# Restore direct access only after explicit disconnect (enabled=0).
	nft delete table inet taran 2>/dev/null || :
	rm -f "$TARAN_RUN/owned" "$TARAN_RUN/ready" "$TARAN_RUN/error" "$TARAN_RUN/config.json"
}

taran_run() {
	local lan ipv6 result n old_pid
	TARAN_CHILD=0
	taran_private_dir || return 1
	[ "$(uci -q get taran.global.enabled)" = 1 ] || return 0
	if [ -f "$TARAN_RUN/worker.pid" ]; then
		old_pid="$(cat "$TARAN_RUN/worker.pid")"
		case "$old_pid" in ''|*[!0-9]*) ;; *)
			if kill -0 "$old_pid" 2>/dev/null && grep -aq /usr/libexec/taran-run "/proc/$old_pid/cmdline"; then return 1; fi ;;
		esac
	fi
	printf '%s\n' "$$" > "$TARAN_RUN/worker.pid"
	rm -f "$TARAN_RUN/ready"
	# shellcheck disable=SC2317
	cleanup() {
		trap - TERM INT EXIT
		[ "$TARAN_CHILD" -eq 0 ] || { kill "$TARAN_CHILD" 2>/dev/null || :; wait "$TARAN_CHILD" 2>/dev/null || :; }
		rm -f "$TARAN_RUN/ready" "$TARAN_RUN/worker.pid" "$TARAN_RUN/backend.pid"
		# On crash/restart guard routes and nft stay installed, fail closed.
		[ "$(uci -q get taran.global.enabled)" != 0 ] || taran_teardown
	}
	trap 'cleanup; exit 0' TERM INT
	trap cleanup EXIT
	lan="$(cat "$TARAN_RUN/lan")"; ipv6="$(cat "$TARAN_RUN/ipv6")"
	# Establish the blocking guard before starting a backend or adding a TUN route.
	: > "$TARAN_RUN/owned"
	taran_firewall || { taran_runtime_error firewall_failed; return 1; }
	taran_routes_guard "$lan" || { taran_runtime_error route_guard_failed; return 1; }
	taran_stop_orphan
	sing-box run -c "$TARAN_RUN/config.json" > "$TARAN_RUN/backend.log" 2>&1 &
	TARAN_CHILD=$!
	printf '%s\n' "$TARAN_CHILD" > "$TARAN_RUN/backend.pid"
	for n in 1 2 3 4 5 6 7 8 9 10; do
		kill -0 "$TARAN_CHILD" 2>/dev/null || break
		[ ! -d /sys/class/net/taran0 ] || break
		sleep 1
	done
	if ! kill -0 "$TARAN_CHILD" 2>/dev/null || [ ! -d /sys/class/net/taran0 ]; then
		taran_runtime_error backend_start_failed; return 1
	fi
	# Change only the owned TUN device; strict global rp_filter is rejected above.
	if [ -e /proc/sys/net/ipv4/conf/taran0/rp_filter ]; then
		printf '0\n' > /proc/sys/net/ipv4/conf/taran0/rp_filter || return 1
	fi
	taran_routes_up "$ipv6" || { taran_runtime_error route_install_failed; return 1; }
	: > "$TARAN_RUN/ready"
	rm -f "$TARAN_RUN/error"
	wait "$TARAN_CHILD"; result=$?; TARAN_CHILD=0
	taran_runtime_error backend_stopped
	[ "$result" -ne 0 ] || result=1
	return "$result"
}

taran_control() {
	local action="$1" previous result=0
	case "$action" in
		stop)
			uci set taran.global.enabled=0 && uci commit taran || return 1
			# Empty the procd instance but retain registration for config triggers
			# and the package framework's subsequent, single service deletion.
			if /etc/init.d/taran reload >/dev/null 2>&1; then
				taran_teardown || result=1
			else
				result=1
			fi
			;;
		start)
			previous="$(uci -q get taran.global.enabled)"
			uci set taran.global.enabled=1 && uci commit taran || return 1
			if ! /etc/init.d/taran reload >/dev/null 2>&1; then
				uci set "taran.global.enabled=$previous"; uci commit taran
				result=1
			fi
			;;
		apply) /etc/init.d/taran reload >/dev/null 2>&1 || result=1 ;;
	esac
	taran_status
	return "$result"
}
