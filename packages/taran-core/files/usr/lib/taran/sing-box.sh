#!/bin/sh
# Called only after validation. jshn performs all JSON escaping.
taran_node_tag() {
	local active
	config_get active global active_node
	if [ "$1" = "$active" ]; then printf proxy; else printf 'node-%s' "$1"; fi
}

taran_collect_rule_set() {
	local section="$1" enabled category categories tag
	config_get enabled "$section" enabled 0
	[ "$enabled" = 1 ] || return 0
	categories="$(taran_rule_entries "$section")" || { TARAN_RULE_INVALID=1; return 1; }
	for category in $categories; do
		case "$category" in geosite:*|geoip:*) ;; *) continue ;; esac
		tag="${category%%:*}-${category#*:}"
		case " $TARAN_RULE_SETS " in *" $tag "*) ;; *) TARAN_RULE_SETS="$TARAN_RULE_SETS $tag" ;; esac
	done
}

taran_collect_rule_sets() {
	local mode
	TARAN_RULE_SETS=''
	TARAN_RULE_INVALID=0
	config_get mode global routing_mode global
	[ "$mode" != rules ] || config_foreach taran_collect_rule_set rule
	[ "$TARAN_RULE_INVALID" = 0 ]
}

taran_render_rule_set() {
	json_add_object ""
	json_add_string type local; json_add_string tag "$1"; json_add_string format binary
	json_add_string path "$TARAN_RUN/rule-sets/$1.srs"
	json_close_object
}

# Emit adjacent alternatives with the same action so a local destination
# never depends on also matching a downloaded set, or vice versa.
taran_render_rule() {
	local section="$1" dns_rule="${2:-0}" enabled entries item action node
	local sets='' exact='' suffix='' keywords='' ips='' field values value
	config_get enabled "$section" enabled 0
	[ "$enabled" = 1 ] || return 0
	entries="$(taran_rule_entries "$section")" || { TARAN_RULE_INVALID=1; return 1; }
	for item in $entries; do
		if [ "$dns_rule" = 1 ]; then
			case "$item" in geoip:*|ip_cidr:*) continue ;; esac
		fi
		value="${item#*:}"
		case "$item" in
			geosite:*|geoip:*) sets="$sets ${item%%:*}-$value" ;;
			full:*) exact="$exact $value" ;;
			domain:*) suffix="$suffix $value" ;;
			keyword:*) keywords="$keywords $value" ;;
			ip_cidr:*) ips="$ips $value" ;;
		esac
	done
	config_get action "$section" action direct
	if [ "$action" = proxy ]; then
		config_get node "$section" node
		action="$(taran_node_tag "$node")"
	fi
	for field in rule_set domain domain_suffix domain_keyword ip_cidr; do
		case "$field" in
			rule_set) values="$sets" ;;
			domain) values="$exact" ;;
			domain_suffix) values="$suffix" ;;
			domain_keyword) values="$keywords" ;;
			ip_cidr) values="$ips" ;;
		esac
		[ -n "$values" ] || continue
		values="${values# }"
		json_add_object ""
		case "$values" in
			*' '*)
				json_add_array "$field"
				for value in $values; do json_add_string "" "$value"; done
				json_close_array ;;
			*) json_add_string "$field" "$values" ;;
		esac
		if [ "$action" = block ]; then
			json_add_string action reject
		else
			json_add_string action route
			if [ "$dns_rule" = 1 ]; then json_add_string server "dns-$action"; else json_add_string outbound "$action"; fi
		fi
		json_close_object
	done
}

taran_render_dns_node() {
	local node="$1" enabled protocol
	config_get enabled "$node" enabled 0
	[ "$enabled" = 1 ] || return 0
	config_get protocol "$node" protocol
	if [ "$protocol" = amneziawg ]; then taran_awg_needed "$node" || return 0; fi
	json_add_object ""
	json_add_string type udp; json_add_string tag "dns-$(taran_node_tag "$node")"
	json_add_string server "$dns"; json_add_string detour "$(taran_node_tag "$node")"
	json_close_object
}

taran_render() {
	local node ipv6 dns bootstrap mtu mode final_action tag
	config_load taran || return 1
	config_get node global active_node
	config_get mode global routing_mode global
	config_get final_action global default_action proxy
	[ "$mode" = rules ] || final_action=proxy
	if [ "$final_action" = proxy ]; then [ -n "$node" ] || return 1; fi
	taran_collect_rule_sets || return 1
	config_get ipv6 global ipv6_policy block
	config_get dns global dns_server 9.9.9.9
	config_get bootstrap global bootstrap_dns 1.1.1.1
	config_get mtu global tun_mtu 1400
	json_init
	json_add_object log
	json_add_boolean disabled 1
	json_close_object
	json_add_object dns
	json_add_array servers
	json_add_object ""
	json_add_string type udp; json_add_string tag bootstrap; json_add_string server "$bootstrap"
	json_close_object
	json_add_object ""
	json_add_string type udp; json_add_string tag dns-direct; json_add_string server "$dns"
	json_close_object
	config_foreach taran_render_dns_node node
	json_close_array
	# A terminal block uses a DNS catch-all reject; final remains a valid tag.
	if [ "$final_action" = block ]; then json_add_string final dns-direct; else json_add_string final "dns-$final_action"; fi
	if [ "$mode" = rules ]; then json_add_boolean reverse_mapping 1; fi
	json_add_boolean independent_cache 1
	json_add_array rules
	if [ "$mode" = rules ]; then config_foreach taran_render_rule rule 1; fi
	if [ "$final_action" = block ]; then json_add_object ""; json_add_string action reject; json_close_object; fi
	json_close_array
	[ "$ipv6" != block ] || json_add_string strategy ipv4_only
	json_close_object
	json_add_array inbounds
	json_add_object ""
	json_add_string type tun; json_add_string tag lan-tun; json_add_string interface_name taran0
	json_add_array address
	json_add_string "" 172.31.255.1/30
	[ "$ipv6" != tunnel ] || json_add_string "" fd76:7461:7261::1/126
	json_close_array
	json_add_int mtu "$(( $(printf '%s' "$mtu" | sed 's/^0*//') ))"
	json_add_boolean auto_route 0
	json_add_string stack gvisor
	json_close_object
	json_add_object ""
	json_add_string type direct; json_add_string tag lan-dns; json_add_string listen "::"; json_add_int listen_port 1053
	json_close_object
	json_add_object ""
	json_add_string type mixed; json_add_string tag diagnostic-proxy; json_add_string listen 127.0.0.1; json_add_int listen_port 10808
	json_close_object
	json_close_array
	json_add_array outbounds
	# Keep the active node first for backwards compatibility with diagnostics.
	[ -z "$node" ] || taran_render_node "$node"
	config_foreach taran_render_other_node node
	json_add_object ""
	json_add_string type direct; json_add_string tag direct
	json_close_object
	json_close_array
	json_add_object route
	if [ "$final_action" = block ]; then json_add_string final direct; else json_add_string final "$final_action"; fi
	json_add_string default_domain_resolver bootstrap
	json_add_array rule_set
	for tag in $TARAN_RULE_SETS; do taran_render_rule_set "$tag"; done
	json_close_array
	json_add_array rules
	json_add_object ""
	json_add_array inbound; json_add_string "" lan-dns; json_close_array
	json_add_string action hijack-dns; json_close_object
	json_add_object ""
	json_add_int port 53; json_add_string action hijack-dns; json_close_object
	if [ "$mode" = rules ]; then
		# Preserve the client's destination IP for UDP. Reverse mapping is only
		# routing metadata, not a request for the remote server to resolve again.
		json_add_object ""; json_add_string action route-options; json_add_boolean udp_disable_domain_unmapping 1; json_close_object
		json_add_object ""; json_add_string action sniff; json_add_string timeout 500ms; json_close_object
		# Resolve domain destinations before GeoIP matching, using the DNS rules.
		json_add_object ""; json_add_string action resolve; json_close_object
		config_foreach taran_render_rule rule
	fi
	if [ "$final_action" = block ]; then json_add_object ""; json_add_string action reject; json_close_object; fi
	json_close_array
	json_close_object
	[ "$TARAN_RULE_INVALID" = 0 ] || return 1
	json_dump
}

taran_render_other_node() {
	[ "$1" = "$node" ] || taran_render_node "$1"
}

taran_render_node() {
	local node="$1" protocol value tls transport enabled type
	config_get type "$node" TYPE
	[ "$type" = node ] || return 0
	config_get enabled "$node" enabled 0
	[ "$enabled" = 1 ] || return 0
	config_get protocol "$node" protocol
	if [ "$protocol" = amneziawg ]; then taran_awg_render_node "$node"; return; fi
	json_add_object ""
	json_add_string type "$protocol"; json_add_string tag "$(taran_node_tag "$node")"
	config_get value "$node" server; json_add_string server "$value"
	config_get value "$node" server_port
	# Strip leading zeroes before passing an integer to jshn.
	json_add_int server_port "$(printf '%s' "$value" | sed 's/^0*//')"
	if [ "$protocol" = vless ]; then
		config_get value "$node" uuid; json_add_string uuid "$value"
		config_get value "$node" flow; [ -z "$value" ] || json_add_string flow "$value"
		config_get transport "$node" transport tcp
	else
		config_get value "$node" password; json_add_string password "$value"
		for tls in up_mbps down_mbps; do
			config_get value "$node" "$tls"; [ -z "$value" ] || json_add_int "$tls" "$(printf '%s' "$value" | sed 's/^0*//')"
		done
		config_get value "$node" obfs_password
		if [ -n "$value" ]; then
			json_add_object obfs; json_add_string type salamander; json_add_string password "$value"; json_close_object
		fi
	fi
	json_add_object tls
	json_add_boolean enabled 1
	config_get value "$node" tls_server_name; json_add_string server_name "$value"
	config_get value "$node" tls_insecure 0; json_add_boolean insecure "$value"
	if [ "$protocol" = vless ]; then
		config_get value "$node" tls_fingerprint chrome
		if [ -n "$value" ]; then
			json_add_object utls; json_add_boolean enabled 1; json_add_string fingerprint "$value"; json_close_object
		fi
		config_get tls "$node" tls_mode tls
		if [ "$tls" = reality ]; then
			json_add_object reality; json_add_boolean enabled 1
			config_get value "$node" reality_public_key; json_add_string public_key "$value"
			config_get value "$node" reality_short_id; json_add_string short_id "$value"
			json_close_object
		fi
	fi
	json_close_object
	if [ "$protocol" = vless ]; then
		config_get transport "$node" transport tcp
		if [ "$transport" != tcp ]; then
			json_add_object transport; json_add_string type "$transport"
			if [ "$transport" = ws ]; then
				config_get value "$node" ws_path /; json_add_string path "$value"
				config_get value "$node" ws_host
				if [ -n "$value" ]; then json_add_object headers; json_add_string Host "$value"; json_close_object; fi
			fi
			json_close_object
		fi
	fi
	json_close_object
}
