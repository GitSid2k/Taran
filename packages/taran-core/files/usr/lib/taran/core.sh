#!/bin/sh
# Diagnostics never return credentials, endpoints or raw backend logs.
taran_header() {
	local available=0
	taran_backend_supported && available=1
	json_init
	json_add_int schema_version 1
	json_add_string version "0.6.1"
	json_add_string stage "lan-tun"
	json_add_boolean runtime_available "$available"
}

taran_count_node() { TARAN_NODE_COUNT=$((TARAN_NODE_COUNT + 1)); }
taran_status() {
	local loaded=0 requested=0 enabled ready=0 protected=0 network=0 autostart=0 policy=direct pid error='' state=stopped lan preparing=0 done=0 total=0
	TARAN_NODE_COUNT=0
	if config_load taran >/dev/null 2>&1; then
		loaded=1
		config_get enabled global enabled 0
		config_get policy global failure_policy direct
		config_get autostart global autostart 0
		[ "$enabled" != 1 ] || requested=1
		config_foreach taran_count_node node
	fi
	if [ -f "$TARAN_RUN/worker.pid" ]; then
		pid="$(cat "$TARAN_RUN/worker.pid")"
		case "$pid" in ''|*[!0-9]*) ;; *)
			if kill -0 "$pid" 2>/dev/null && [ -f "$TARAN_RUN/ready" ] && [ -d /sys/class/net/taran0 ]; then ready=1; fi ;;
		esac
	fi
	[ ! -f "$TARAN_RUN/failure_policy" ] || policy="$(cat "$TARAN_RUN/failure_policy")"
	if nft list table inet taran >/dev/null 2>&1; then
		network=1
		if nft list chain inet taran protect_forward 2>/dev/null | grep -Fq 'oifname != "taran0" drop'; then protected=1; fi
	fi
	if [ "$ready" = 1 ]; then
		lan="$(cat "$TARAN_RUN/lan")"
		if [ "$network" != 1 ] || ! ip -4 route show table 20260 | grep -Fq 'default dev taran0' ||
			! ip -4 rule show | grep -Fq "iif $lan lookup 20260"; then
			ready=0; error=runtime_state_lost
		fi
	fi
	if [ -f "$TARAN_RUN/error" ]; then
		error="$(head -n 1 "$TARAN_RUN/error")"
		case "$error" in *[!a-z_]*|'') error=runtime_failed ;; esac
	fi
	if [ "$ready" = 1 ] && ! taran_awg_health; then ready=0; error=awg_stopped; fi
	if [ "$requested" = 1 ]; then
		state=starting
		[ -z "$error" ] || state=error
		[ "$ready" = 0 ] || state=ready
	fi
	if [ -d "$TARAN_RUN/prepare.lock" ]; then
		preparing=1
		if [ -f "$TARAN_RUN/rule-progress" ]; then
			read -r done total < "$TARAN_RUN/rule-progress"
			case "$done" in ''|*[!0-9]*) done=0 ;; esac
			case "$total" in ''|*[!0-9]*) total=0 ;; esac
			[ "${#done}" -le 4 ] || done=0
			[ "${#total}" -le 4 ] || total=0
		fi
	fi
	taran_header
	json_add_boolean config_loaded "$loaded"
	json_add_boolean enabled_requested "$requested"
	json_add_boolean autostart "$autostart"
	json_add_string failure_policy "$policy"
	json_add_boolean runtime_ready "$ready"
	json_add_boolean lan_guard_installed "$protected"
	json_add_boolean connectivity_verified 0
	json_add_boolean apply_queued "${TARAN_APPLY_QUEUED:-0}"
	json_add_boolean preparing "$preparing"
	json_add_int rule_sets_ready "$done"
	json_add_int rule_sets_total "$total"
	json_add_string state "$state"
	json_add_string error_code "$error"
	json_add_int node_count "$TARAN_NODE_COUNT"
	json_add_string message "Ready means process, TUN and routes started. Verify Internet and DNS from a LAN client."
	json_dump
}

taran_package_version() {
	if command -v apk >/dev/null 2>&1; then
		apk --no-network list --installed "$1" 2>/dev/null |
			awk -v prefix="$1-" 'index($1,prefix)==1 && substr($1,length(prefix)+1,1) ~ /[0-9]/ {print substr($1,length(prefix)+1); exit}'
		return
	fi
	command -v opkg >/dev/null 2>&1 || return 0
	opkg status "$1" 2>/dev/null | awk '/^Version: / { print $2; exit }'
}

taran_version_mismatch() {
	[ -n "$1" ] && [ -n "$2" ] || return 1
	case "$2" in
		"$1"|"$1"-*|"$1"~*) return 1 ;;
		*) return 0 ;;
	esac
}

taran_doctor() {
	local kernel kernel_package sing_path sing_version sing_package nft_version dns_version
	local tun_node=0 tun_driver=0 nftset=0 kernel_mismatch=0 sing_mismatch=0
	local awg_adapter=0 awg_go=0 awg_tools=0

	kernel="$(uname -r)"
	kernel_package="$(taran_package_version kernel)"
	sing_package="$(taran_package_version sing-box)"
	[ -n "$sing_package" ] || sing_package="$(taran_package_version taran-sing-box)"
	sing_path="$(command -v sing-box 2>/dev/null)"
	sing_version=""
	if [ -n "$sing_path" ]; then
		sing_version="$(sing-box version 2>/dev/null | awk '$1 == "sing-box" && $2 == "version" { print $3; exit }')"
	fi
	nft_version="$(nft --version 2>/dev/null | head -n 1)"
	dns_version="$(dnsmasq --version 2>/dev/null)"
	case "$dns_version" in *" nftset "*) nftset=1 ;; esac
	dns_version="$(printf '%s\n' "$dns_version" | head -n 1)"
	[ -c /dev/net/tun ] && tun_node=1
	[ -d /sys/class/misc/tun ] && tun_driver=1
	[ -f /usr/lib/taran/adapters/amneziawg.json ] && awg_adapter=1
	[ -x /usr/libexec/taran-amneziawg-go ] && awg_go=1
	command -v awg >/dev/null 2>&1 && awg_tools=1
	taran_version_mismatch "$kernel" "$kernel_package" && kernel_mismatch=1
	taran_version_mismatch "$sing_version" "$sing_package" && sing_mismatch=1

	taran_header
	json_add_object kernel
	json_add_string running "$kernel"
	json_add_string package "$kernel_package"
	json_add_boolean mismatch "$kernel_mismatch"
	json_close_object
	json_add_object sing_box
	json_add_string path "$sing_path"
	json_add_string running_version "$sing_version"
	json_add_string package "$sing_package"
	json_add_boolean mismatch "$sing_mismatch"
	json_add_boolean compatibility_verified 0
	json_close_object
	json_add_object tun
	json_add_boolean device_present "$tun_node"
	json_add_boolean driver_registered "$tun_driver"
	json_add_boolean functional_tested 0
	json_close_object
	json_add_object network
	json_add_string nft_version "$nft_version"
	json_add_string dnsmasq_version "$dns_version"
	json_add_boolean dnsmasq_nftset "$nftset"
	json_close_object
	json_add_object amneziawg
	json_add_boolean adapter_installed "$awg_adapter"
	json_add_boolean go_binary_present "$awg_go"
	json_add_boolean tools_present "$awg_tools"
	json_add_boolean protocol_3_1_verified 0
	json_add_string engine_version "v3.1.20260828"
	json_add_string implementation "userspace"
	json_close_object
	json_add_array warnings
	[ "$kernel_mismatch" -eq 0 ] ||
		json_add_string "" "Running kernel differs from package metadata. Do not force-install kernel modules."
	[ "$sing_mismatch" -eq 0 ] ||
		json_add_string "" "sing-box binary version differs from package metadata."
	[ -n "$kernel_package" ] ||
		json_add_string "" "Kernel package version is unavailable."
	[ -n "$sing_version" ] ||
		json_add_string "" "sing-box is missing or its version could not be read."
	[ "$tun_node" -eq 1 ] && [ "$tun_driver" -eq 1 ] ||
		json_add_string "" "TUN device or driver registration is missing."
	[ "$nftset" -eq 1 ] ||
		json_add_string "" "dnsmasq nftset support was not detected."
	json_add_string "" "Diagnostics do not verify protocol compatibility or tunnel connectivity."
	json_close_array
	json_dump
}
