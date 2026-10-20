#!/bin/sh
# Sourced after OpenWrt functions.sh and jshn.sh. Never source user configuration.

taran_header() {
	json_init
	json_add_int schema_version 1
	json_add_string version "0.1.0"
	json_add_string stage "scaffold"
	json_add_boolean runtime_available 0
}

taran_count_node() {
	TARAN_NODE_COUNT=$((TARAN_NODE_COUNT + 1))
}

taran_status() {
	local loaded=0 requested=0 enabled
	TARAN_NODE_COUNT=0
	if config_load taran >/dev/null 2>&1; then
		loaded=1
		config_get enabled global enabled
		[ "$enabled" = "1" ] && requested=1
		config_foreach taran_count_node node
	fi
	taran_header
	json_add_boolean config_loaded "$loaded"
	json_add_boolean enabled_requested "$requested"
	json_add_boolean traffic_active 0
	json_add_int node_count "$TARAN_NODE_COUNT"
	json_add_string message "Scaffold only. Tunnels, DNS and routing are not implemented."
	json_dump
}

# Only field names and fixed messages are returned, never option values.
taran_error() {
	TARAN_ERROR_COUNT=$((TARAN_ERROR_COUNT + 1))
	json_add_object ""
	json_add_string field "$1"
	json_add_string code "$2"
	json_add_string message "$3"
	json_close_object
}

taran_port_valid() {
	case "$1" in
		''|*[!0-9]*) return 1 ;;
	esac
	[ "${#1}" -le 5 ] && [ "$1" -ge 1 ] && [ "$1" -le 65535 ]
}

taran_validate_section() {
	local section="$1" type protocol enabled server port
	config_get type "$section" TYPE
	case "$type" in
		taran)
			[ "$section" = "global" ] ||
				taran_error "$section" unexpected_section "Only the named global section is supported."
			return
			;;
		node) ;;
		*)
			taran_error "$section" unsupported_section "Unsupported section type."
			return
			;;
	esac

	config_get protocol "$section" protocol
	case "$protocol" in
		vless|hysteria2|amneziawg) ;;
		*) taran_error "$section.protocol" invalid_protocol "Choose vless, hysteria2 or amneziawg." ;;
	esac
	config_get enabled "$section" enabled
	case "$enabled" in
		0|1) ;;
		*) taran_error "$section.enabled" invalid_boolean "Expected 0 or 1." ;;
	esac
	config_get server "$section" server
	config_get port "$section" server_port
	if [ "$enabled" = "1" ] && [ -z "$server" ]; then
		taran_error "$section.server" required "An enabled profile needs a server."
	fi
	# Basic metadata check, not a DNS lookup or full IP address validator.
	case "$server" in
		*[!a-zA-Z0-9.:-]*)
			taran_error "$section.server" invalid_server "Use a hostname or an unbracketed IP address."
			;;
	esac
	if [ "$enabled" = "1" ] || [ -n "$port" ]; then
		taran_port_valid "$port" ||
			taran_error "$section.server_port" invalid_port "Port must be an integer from 1 to 65535."
	fi
}

taran_validate() {
	local type schema enabled active mode failure ipv6 active_type active_enabled valid=1
	TARAN_ERROR_COUNT=0
	taran_header
	json_add_array errors
	if ! config_load taran >/dev/null 2>&1; then
		taran_error global config_unavailable "Unable to read the Taran UCI configuration."
	else
		config_get type global TYPE
		[ "$type" = "taran" ] ||
			taran_error global missing_global "A named global section of type taran is required."
		config_get schema global schema_version
		[ "$schema" = "1" ] ||
			taran_error global.schema_version unsupported_schema "Expected schema version 1."
		config_get enabled global enabled
		case "$enabled" in
			0) ;;
			1) taran_error global.enabled runtime_unavailable "The scaffold cannot start tunnels. Keep Taran disabled." ;;
			*) taran_error global.enabled invalid_boolean "Expected 0 or 1." ;;
		esac
		config_get mode global routing_mode
		case "$mode" in
			global|rules) ;;
			*) taran_error global.routing_mode invalid_mode "Choose global or rules." ;;
		esac
		config_get failure global failure_policy
		case "$failure" in
			block|direct) ;;
			*) taran_error global.failure_policy invalid_policy "Choose block or direct." ;;
		esac
		config_get ipv6 global ipv6_policy
		case "$ipv6" in
			block|tunnel) ;;
			*) taran_error global.ipv6_policy invalid_policy "Choose block or tunnel." ;;
		esac
		config_foreach taran_validate_section
		config_get active global active_node
		case "$active" in
			'') ;;
			*[!a-zA-Z0-9_]*)
				taran_error global.active_node invalid_reference "Expected a UCI profile identifier."
				;;
			*)
				config_get active_type "$active" TYPE
				config_get active_enabled "$active" enabled
				if [ "$active_type" != "node" ]; then
					taran_error global.active_node missing_node "The selected profile does not exist."
				elif [ "$active_enabled" != "1" ]; then
					taran_error global.active_node disabled_node "The selected profile must be enabled."
				fi
				;;
		esac
	fi
	json_close_array
	[ "$TARAN_ERROR_COUNT" -eq 0 ] || valid=0
	json_add_boolean valid "$valid"
	json_add_array warnings
	json_add_string "" "Only common profile fields are checked. Protocol credentials and runtime are not implemented."
	json_add_string "" "Routing, DNS, IPv6 and failure policies are stored but not enforced."
	json_close_array
	json_dump
	[ "$valid" -eq 1 ]
}

taran_package_version() {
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
	command -v amneziawg-go >/dev/null 2>&1 && awg_go=1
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
	json_close_object
	json_add_array warnings
	[ "$kernel_mismatch" -eq 0 ] ||
		json_add_string "" "Running kernel differs from opkg metadata. Do not force-install kernel modules."
	[ "$sing_mismatch" -eq 0 ] ||
		json_add_string "" "sing-box binary version differs from opkg metadata."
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
