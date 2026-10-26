#!/bin/sh
# The optional adapter owns only tawg0..7, tables 20270..277 and priorities
# 12100..107. All configuration enters it on stdin, never in process arguments.
TARAN_AWG=/usr/libexec/taran-amneziawg-go

taran_awg_needed() (
	local selected="$1" mode active action found=0
	config_get mode global routing_mode global
	config_get active global active_node
	config_get action global default_action proxy
	if [ "$mode" != rules ] || [ "$action" = proxy ]; then
		[ "$active" != "$selected" ] || exit 0
	fi
	[ "$mode" = rules ] || exit 1
	needed_rule() {
		local enabled action node
		config_get enabled "$1" enabled 0; config_get action "$1" action direct; config_get node "$1" node
		[ "$enabled" != 1 ] || [ "$action" != proxy ] || [ "$node" != "$selected" ] || found=1
	}
	config_foreach needed_rule rule
	[ "$found" = 1 ]
)

taran_awg_index() (
	local selected="$1" count=0 found=-1
	index_node() {
		local protocol enabled
		config_get protocol "$1" protocol; config_get enabled "$1" enabled 0
		[ "$protocol" = amneziawg ] && [ "$enabled" = 1 ] || return 0
		[ "$1" != "$selected" ] || found="$count"
		count=$((count + 1))
	}
	config_foreach index_node node
	[ "$found" -ge 0 ] && [ "$found" -lt 8 ] || return 1
	printf '%s' "$found"
)

taran_awg_validate_node() {
	local value
	[ -x "$TARAN_AWG" ] || { taran_error "$1.awg_config" awg_missing "Install taran-awg 0.5.0 before enabling AWG profiles."; return; }
	config_get value "$1" awg_config
	printf '%s\n' "$value" | "$TARAN_AWG" check >/dev/null 2>&1 || taran_error "$1.awg_config" invalid_awg "Import a valid single-peer AWG .conf; check keys, addresses and AWG parameters."
	taran_awg_index "$1" >/dev/null || taran_error "$1" too_many_awg "At most eight ready AWG profiles are supported."
}

taran_awg_render_node() {
	local index
	taran_awg_needed "$1" || return 0
	index="$(taran_awg_index "$1")" || return 1
	json_add_object ""
	json_add_string type direct; json_add_string tag "$(taran_node_tag "$1")"
	json_add_string bind_interface "tawg$index"
	json_add_int routing_mark "$((20270 + index))"
	json_close_object
}

taran_awg_prepare_node() {
	local protocol enabled value index
	config_get protocol "$1" protocol; config_get enabled "$1" enabled 0
	[ "$protocol" = amneziawg ] && [ "$enabled" = 1 ] || return 0
	taran_awg_needed "$1" || return 0
	index="$(taran_awg_index "$1")" || { TARAN_AWG_PREPARE_FAILED=1; return 1; }
	config_get value "$1" awg_config
	printf '%s\n' "$value" > "$TARAN_AWG_CANDIDATE/$index.conf" || TARAN_AWG_PREPARE_FAILED=1
}

taran_awg_prepare() (
	# Finish every write before replacing a previously prepared configuration.
	[ ! -L "$TARAN_RUN/awg-configs" ] || return 1
	TARAN_AWG_CANDIDATE="$(mktemp -d "$TARAN_RUN/awg-candidate.XXXXXX")" || return 1
	TARAN_AWG_PREPARE_FAILED=0
	trap 'rm -f "$TARAN_AWG_CANDIDATE/"*.conf; rmdir "$TARAN_AWG_CANDIDATE" 2>/dev/null || :' EXIT
	config_foreach taran_awg_prepare_node node
	[ "$TARAN_AWG_PREPARE_FAILED" = 0 ] || return 1
	# The old directory is retained until the rename succeeds.
	[ ! -e "$TARAN_RUN/awg-configs.old" ] || return 1
	if [ -d "$TARAN_RUN/awg-configs" ]; then
		mv "$TARAN_RUN/awg-configs" "$TARAN_RUN/awg-configs.old" || return 1
	fi
	if ! mv "$TARAN_AWG_CANDIDATE" "$TARAN_RUN/awg-configs"; then
		[ ! -d "$TARAN_RUN/awg-configs.old" ] || mv "$TARAN_RUN/awg-configs.old" "$TARAN_RUN/awg-configs"
		return 1
	fi
	rm -f "$TARAN_RUN/awg-configs.old/"*.conf
	rmdir "$TARAN_RUN/awg-configs.old" 2>/dev/null || :
)

taran_awg_start() {
	local file index bootstrap n pending
	[ ! -x "$TARAN_AWG" ] || "$TARAN_AWG" cleanup || return 1
	config_load taran || return 1
	config_get bootstrap global bootstrap_dns 1.1.1.1
	TARAN_AWG_PIDS=''
	TARAN_AWG_EXPECTED=''
	for file in "$TARAN_RUN/awg-configs/"*.conf; do
		[ -f "$file" ] || continue
		index="${file##*/}"; index="${index%.conf}"
		case "$index" in [0-7]) ;; *) return 1 ;; esac
		TARAN_AWG_EXPECTED="$TARAN_AWG_EXPECTED $index"
		"$TARAN_AWG" run "$index" "$bootstrap" < "$file" > "$TARAN_RUN/awg-$index.log" 2>&1 &
		TARAN_AWG_PIDS="$TARAN_AWG_PIDS $!"
	done
	[ -n "$TARAN_AWG_PIDS" ] || return 0
	for n in $(seq 1 60); do
		pending=0
		for index in $TARAN_AWG_PIDS; do kill -0 "$index" 2>/dev/null || return 1; done
		for file in "$TARAN_RUN/awg-configs/"*.conf; do
			index="${file##*/}"; index="${index%.conf}"
			[ -f "$TARAN_RUN/awg-$index.ready" ] || pending=1
		done
		[ "$pending" != 0 ] || return 0
		sleep 1
	done
	return 1
}

taran_awg_stop() { [ ! -x "$TARAN_AWG" ] || "$TARAN_AWG" cleanup; }

taran_awg_health() {
	local file index expected
	# A running worker monitors its own generation while a new one is prepared.
	if [ "${TARAN_AWG_EXPECTED+x}" = x ]; then
		expected="$TARAN_AWG_EXPECTED"
	else
		expected=''
		for file in "$TARAN_RUN/awg-configs/"*.conf; do
			[ -f "$file" ] || continue
			index="${file##*/}"; expected="$expected ${index%.conf}"
		done
	fi
	for index in $expected; do
		[ -f "$TARAN_RUN/awg-$index.ready" ] && [ -f "$TARAN_RUN/awg-$index.owner" ] || return 1
		[ -x "$TARAN_AWG" ] || return 1
	done
	[ ! -x "$TARAN_AWG" ] || "$TARAN_AWG" health
}

taran_awg_owned_rule() {
	local line="$1" index table mark priority
	for index in 0 1 2 3 4 5 6 7; do
		[ -f "$TARAN_RUN/awg-$index.owner" ] || continue
		table=$((20270 + index)); priority=$((12100 + index)); mark="$(printf '0x%x' "$table")"
		printf '%s\n' "$line" | grep -Eq "^$priority:[[:space:]]+from all fwmark $mark lookup $table[[:space:]]*$" && return 0
	done
	return 1
}
