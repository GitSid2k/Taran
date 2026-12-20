#!/bin/sh
# UCI values are data. Never evaluate them or include them in diagnostics.
taran_error() {
	TARAN_ERROR_COUNT=$((TARAN_ERROR_COUNT + 1))
	json_add_object ""
	json_add_string field "$1"
	json_add_string code "$2"
	json_add_string message "$3"
	json_close_object
}

taran_uint() {
	case "$1" in ''|*[!0-9]*) return 1 ;; esac
	[ "${#1}" -le 5 ] && [ "$1" -ge "$2" ] && [ "$1" -le "$3" ]
}
taran_port_valid() { taran_uint "$1" 1 65535; }
taran_host_valid() {
	[ -n "$1" ] && [ "${#1}" -le 253 ] || return 1
	case "$1" in -*|.*|*[!a-zA-Z0-9.:-]*) return 1 ;; esac
}
taran_ipv4_valid() {
	printf '%s\n' "$1" | awk -F. 'NF!=4 {exit 1} {for(i=1;i<=4;i++) if($i !~ /^[0-9]+$/ || length($i)>3 || $i>255) exit 1}'
}
taran_device_valid() {
	[ -n "$1" ] && [ "${#1}" -le 15 ] || return 1
	case "$1" in lo|taran0|*[!a-zA-Z0-9_.:-]*) return 1 ;; esac
}

taran_profile_reference() {
	local field="$1" selected="$2" type ready
	case "$selected" in
		''|*[!a-zA-Z0-9_]*) taran_error "$field" invalid_reference "Select an existing ready profile."; return ;;
	esac
	config_get type "$selected" TYPE
	config_get ready "$selected" enabled 0
	[ "$type" = node ] || taran_error "$field" missing_node "The selected profile does not exist."
	[ "$ready" = 1 ] || taran_error "$field" disabled_node "The selected profile must be enabled."
}

# Shared parser for validation and rendering; never expand unvalidated input
# as shell words. Canonical UCI storage is a space-separated scalar, so old
# single-category options remain valid without migration.
taran_categories() {
	[ "${#2}" -le 98304 ] || return 1
	printf '%s\n' "$2" | LC_ALL=C awk -v kind="$1" '
		BEGIN { RS="[ \t\r\n,;]+"; count=0; bad=0 }
		NF {
			item=tolower($0)
			prefix=kind ":"
			if (index(item,prefix)==1) item=substr(item,length(prefix)+1)
			if (length(item)>80 || item !~ /^[a-z0-9][a-z0-9@!_-]*$/) { bad=1; exit }
			if (!(item in seen)) { seen[item]=1; values[++count]=item }
			if (count>1024) { bad=1; exit }
		}
		END {
			if (bad || !count) exit 1
			for (i=1;i<=count;i++) printf "%s%s", i==1 ? "" : " ", values[i]
			printf "\n"
		}'
}

# Parse one destination list. Only canonical, shell-safe tokens leave awk.
# The reader never evaluates user data or uses it as an awk program.
taran_list_entries() {
	[ "${#2}" -le 98304 ] || return 1
	printf '%s\n' "$2" | LC_ALL=C awk -v side="$1" '
		function ipv4(s, p,n,k) {
			n=split(s,p,/[.]/)
			if (n!=4) return 0
			for (k=1;k<=n;k++)
				if (p[k] !~ /^(0|[1-9][0-9]*)$/ || length(p[k])>3 || p[k]+0>255) return 0
			return 1
		}
		function groups(s, p,n,k) {
			if (!length(s)) return 0
			n=split(s,p,":")
			for (k=1;k<=n;k++) if (p[k] !~ /^[a-f0-9]+$/ || length(p[k])>4) return -1
			return n
		}
		function network(s, a,n,v6,j,left,right) {
			n=split(s,a,"/")
			v6=index(a[1],":")
			if (n>2 || (n==2 && (a[2] !~ /^(0|[1-9][0-9]*)$/ || length(a[2])>3 || a[2]+0>(v6 ? 128 : 32)))) return 0
			if (!v6) return ipv4(a[1])
			j=index(a[1],"::")
			if (!j) return groups(a[1])==8
			left=groups(substr(a[1],1,j-1))
			right=groups(substr(a[1],j+2))
			return left>=0 && right>=0 && left+right<8
		}
		function domain(s, p,n,k) {
			if (length(s)>253 || s ~ /^[0-9.]+$/) return 0
			n=split(s,p,/[.]/)
			for (k=1;k<=n;k++)
				if (p[k] !~ /^[a-z0-9][a-z0-9-]*$/ || p[k] ~ /-$/ || length(p[k])>63) return 0
			return n>0
		}
		BEGIN { RS="[\r\n]+"; FS="[ \t,;]+"; prefix=(side=="ip" ? "geoip:" : "geosite:") }
		/^[ \t]*#/ { next }
		{
			for (i=1;i<=NF;i++) {
				if (!length($i)) continue
				t=tolower($i)
				if (index(t,prefix)==1) {
					name=substr(t,length(prefix)+1)
					if (length(name)>80 || name !~ /^[a-z0-9][a-z0-9@!_-]*$/) exit 1
				} else if (side=="ip") {
					if (!network(t)) exit 1
					t="ip_cidr:" t
				} else {
					if (!index(t,":")) t="keyword:" t
					if (t !~ /^(domain|full|keyword):/ || !domain(substr(t,index(t,":")+1))) exit 1
				}
				if (!(t in seen)) {
					if (++count>1024) exit 1
					seen[t]=1
					print t
				}
			}
		}'
}

# Unified, typed input for validation, SRS collection and both rule pipelines.
taran_rule_entries() {
	local kind value domains ips names name
	config_get kind "$1" kind geosite
	case "$kind" in
		geosite|geoip)
			config_get value "$1" category
			names="$(taran_categories "$kind" "$value")" || return 1
			for name in $names; do printf '%s:%s\n' "$kind" "$name"; done ;;
		mixed)
			config_get value "$1" domain_list
			domains="$(taran_list_entries domain "$value")" || return 1
			config_get value "$1" ip_list
			ips="$(taran_list_entries ip "$value")" || return 1
			[ -n "$domains$ips" ] || return 1
			printf '%s\n%s\n' "$domains" "$ips" ;;
		*) return 1 ;;
	esac
}

taran_validate_rule() {
	local section="$1" enabled kind category categories tag action node
	config_get enabled "$section" enabled 0
	case "$enabled" in 0|1) ;; *) taran_error "$section.enabled" invalid_boolean "Expected 0 or 1." ;; esac
	[ "$enabled" = 1 ] || return 0
	TARAN_RULE_COUNT=$((TARAN_RULE_COUNT + 1))
	[ "$TARAN_RULE_COUNT" -le 64 ] || taran_error "$section" too_many_rules "At most 64 enabled rules are supported."
	config_get kind "$section" kind geosite
	case "$kind" in geosite|geoip|mixed) ;; *) taran_error "$section.kind" invalid_rule_kind "Unknown destination list type." ;; esac
	if categories="$(taran_rule_entries "$section")"; then
		for category in $categories; do
			case "$category" in geosite:*|geoip:*) ;; *) continue ;; esac
			tag="${category%%:*}-${category#*:}"
			case " $TARAN_CATEGORY_SEEN " in *" $tag "*) continue ;; esac
			TARAN_CATEGORY_SEEN="$TARAN_CATEGORY_SEEN $tag"
			TARAN_CATEGORY_TOTAL=$((TARAN_CATEGORY_TOTAL + 1))
			if [ "$TARAN_CATEGORY_TOTAL" -gt 1024 ]; then
				taran_error "$section.category" too_many_categories "At most 1024 unique category sets across enabled rules are supported."
				break
			fi
		done
	elif [ "$kind" = mixed ]; then
		taran_error "$section" invalid_destinations "Check domain and IP lists. Enter at least one valid destination, up to 1024 entries and 96 KiB per list."
	else
		taran_error "$section.category" invalid_category "Enter 1 to 1024 category names, separated by whitespace, commas or semicolons. Use only the selected type prefix. Maximum input: 96 KiB."
	fi
	config_get action "$section" action direct
	case "$action" in
		direct|block) ;;
		proxy) config_get node "$section" node; taran_profile_reference "$section.node" "$node" ;;
		*) taran_error "$section.action" invalid_rule_action "Choose direct, block or a profile." ;;
	esac
}

taran_validate_node() {
	local section="$1" type enabled protocol server port value tls flow transport
	config_get type "$section" TYPE
	case "$type" in
		taran) [ "$section" = global ] || taran_error "$section" unexpected_section "Only the named global section is supported."; return ;;
		node) ;;
		rule) taran_validate_rule "$section"; return ;;
		*) taran_error "$section" unsupported_section "Unsupported section type."; return ;;
	esac
	config_get enabled "$section" enabled 0
	case "$enabled" in 0|1) ;; *) taran_error "$section.enabled" invalid_boolean "Expected 0 or 1." ;; esac
	# Draft profiles can be saved before their credentials are complete.
	[ "$enabled" = 1 ] || return 0
	config_get protocol "$section" protocol
	case "$protocol" in
		amneziawg) taran_awg_validate_node "$section"; return ;;
		vless|hysteria2) ;;
		*) taran_error "$section.protocol" unsupported_protocol "Choose VLESS, Hysteria2 or AmneziaWG."; return ;;
	esac
	config_get server "$section" server
	taran_host_valid "$server" || taran_error "$section.server" invalid_server "Use a hostname or an unbracketed IP address."
	config_get port "$section" server_port
	taran_port_valid "$port" || taran_error "$section.server_port" invalid_port "Port must be an integer from 1 to 65535."
	config_get value "$section" tls_server_name
	taran_host_valid "$value" || taran_error "$section.tls_server_name" required_sni "A valid TLS server name is required."
	config_get value "$section" tls_insecure 0
	case "$value" in 0|1) ;; *) taran_error "$section.tls_insecure" invalid_boolean "Expected 0 or 1." ;; esac
	if [ "$protocol" = vless ]; then
		config_get value "$section" uuid
		printf '%s\n' "$value" | grep -Eq '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' ||
			taran_error "$section.uuid" invalid_uuid "Enter a VLESS UUID."
		config_get tls "$section" tls_mode tls
		case "$tls" in tls|reality) ;; *) taran_error "$section.tls_mode" invalid_tls "Choose TLS or REALITY." ;; esac
		config_get flow "$section" flow
		case "$flow" in ''|xtls-rprx-vision) ;; *) taran_error "$section.flow" invalid_flow "Choose no flow or xtls-rprx-vision." ;; esac
		config_get transport "$section" transport tcp
		case "$transport" in tcp|ws) ;; *) taran_error "$section.transport" invalid_transport "Choose TCP or WebSocket." ;; esac
		if [ "$flow" = xtls-rprx-vision ] && [ "$transport" != tcp ]; then
			taran_error "$section.flow" incompatible_flow "Vision requires TCP transport."
		fi
		config_get value "$section" tls_fingerprint chrome
		case "$value" in ''|chrome|firefox|safari|edge|random|randomized) ;; *) taran_error "$section.tls_fingerprint" invalid_fingerprint "Unsupported uTLS fingerprint." ;; esac
		if [ "$tls" = reality ]; then
			config_get value "$section" tls_fingerprint chrome
			[ -n "$value" ] || taran_error "$section.tls_fingerprint" required_fingerprint "REALITY requires a uTLS fingerprint."
			config_get value "$section" reality_public_key
			printf '%s\n' "$value" | grep -Eq '^[A-Za-z0-9_-]{43}$' || taran_error "$section.reality_public_key" invalid_key "Enter a 43-character REALITY public key."
			config_get value "$section" reality_short_id
			case "$value" in *[!0-9a-fA-F]*) taran_error "$section.reality_short_id" invalid_short_id "Use an even number of hexadecimal digits, at most 16." ;; esac
			[ "${#value}" -le 16 ] && [ $((${#value} % 2)) -eq 0 ] || taran_error "$section.reality_short_id" invalid_short_id "Use an even number of hexadecimal digits, at most 16."
			config_get value "$section" tls_insecure 0
			[ "$value" = 0 ] || taran_error "$section.tls_insecure" insecure_reality "REALITY requires verification."
		fi
		if [ "$transport" = ws ]; then
			config_get value "$section" ws_path /
			case "$value" in /*) ;; *) taran_error "$section.ws_path" invalid_path "WebSocket path must start with /." ;; esac
		fi
	else
		config_get value "$section" password
		[ -n "$value" ] && [ "${#value}" -le 4096 ] || taran_error "$section.password" required_password "Enter the Hysteria2 authentication password."
		config_get value "$section" obfs_password
		[ "${#value}" -le 4096 ] || taran_error "$section.obfs_password" invalid_password "The obfuscation password is too long."
		for port in up_mbps down_mbps; do
			config_get value "$section" "$port"
			[ -z "$value" ] || taran_uint "$value" 1 65535 || taran_error "$section.$port" invalid_bandwidth "Use an integer from 1 to 65535 Mbps or leave empty."
		done
	fi
}

taran_validate() {
	local type value active active_type active_enabled enabled valid=1 field
	TARAN_ERROR_COUNT=0
	TARAN_RULE_COUNT=0
	TARAN_CATEGORY_SEEN=''
	TARAN_CATEGORY_TOTAL=0
	taran_header
	json_add_array errors
	if ! config_load taran >/dev/null 2>&1; then
		taran_error global config_unavailable "Unable to read Taran configuration."
	else
		config_get type global TYPE
		[ "$type" = taran ] || taran_error global missing_global "A named global section of type taran is required."
		config_get value global schema_version
		[ "$value" = 1 ] || taran_error global.schema_version unsupported_schema "Expected schema version 1."
		config_get enabled global enabled 0
		case "$enabled" in 0|1) ;; *) taran_error global.enabled invalid_boolean "Expected 0 or 1." ;; esac
		config_get value global autostart 0
		case "$value" in 0|1) ;; *) taran_error global.autostart invalid_boolean "Expected 0 or 1." ;; esac
		config_get value global routing_mode global
		case "$value" in global|rules) ;; *) taran_error global.routing_mode unsupported_mode "Choose global or rules routing." ;; esac
		local routing_mode="$value" default_action
		config_get default_action global default_action proxy
		case "$default_action" in direct|block|proxy) ;; *) taran_error global.default_action invalid_rule_action "Choose direct, block or a profile." ;; esac
		config_get value global failure_policy direct
		case "$value" in direct|block) ;; *) taran_error global.failure_policy unsupported_policy "Choose direct access or block on backend failure." ;; esac
		config_get value global ipv6_policy block
		case "$value" in block|tunnel) ;; *) taran_error global.ipv6_policy invalid_policy "Choose block or tunnel." ;; esac
		config_get value global lan_device br-lan
		taran_device_valid "$value" || taran_error global.lan_device invalid_device "Enter a LAN device name, for example br-lan."
		config_get value global tun_mtu 1400
		taran_uint "$value" 1280 9000 || taran_error global.tun_mtu invalid_mtu "MTU must be from 1280 to 9000."
		for field in dns_server bootstrap_dns; do
			if [ "$field" = dns_server ]; then value=9.9.9.9; else value=1.1.1.1; fi
			config_get value global "$field" "$value"
			taran_ipv4_valid "$value" || taran_error "global.$field" invalid_dns "Enter an IPv4 DNS server address."
		done
		config_foreach taran_validate_node
		config_get active global active_node
		if [ "$routing_mode" = global ] || [ "$default_action" = proxy ]; then
		case "$active" in
			'') if [ "$enabled" = 1 ] && { [ "$routing_mode" = global ] || [ "$default_action" = proxy ]; }; then
				taran_error global.active_node required_node "Select an enabled profile before connecting."
				fi ;;
			*[!a-zA-Z0-9_]*) taran_error global.active_node invalid_reference "Expected a UCI profile identifier." ;;
			*) config_get active_type "$active" TYPE; config_get active_enabled "$active" enabled
				[ "$active_type" = node ] || taran_error global.active_node missing_node "The selected profile does not exist."
				[ "$active_enabled" = 1 ] || taran_error global.active_node disabled_node "The selected profile must be enabled." ;;
		esac
		fi
	fi
	json_close_array
	[ "$TARAN_ERROR_COUNT" -eq 0 ] || valid=0
	json_add_boolean valid "$valid"
	json_add_array warnings
	json_add_string "" "Installation disables Taran and autostart. Blocking on backend failure is optional; direct access is the default."
	json_add_string "" "Router traffic and rule-set downloads use WAN. In rules mode DNS follows domain rules. IP-only criteria do not select DNS."
	json_close_array
	json_dump
	[ "$valid" -eq 1 ]
}
