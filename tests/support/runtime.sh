#!/bin/bash
# Test doubles only. Production uses OpenWrt UCI and libubox jshn.
# JSON calls are recorded as base64 events and decoded by check.mjs.

declare -A CFG=()
declare -a SECTIONS=()

config_load() {
	[ "${CONFIG_FAIL:-0}" = "0" ]
}

config_get() {
	local __lookup="$2.$3"
	printf -v "$1" '%s' "${CFG[$__lookup]-${4:-}}"
}

config_foreach() {
	local __callback="$1" __filter="${2:-}" __section
	shift
	[ "$#" -eq 0 ] || shift
	for __section in "${SECTIONS[@]}"; do
		if [ -z "$__filter" ] || [ "${CFG[$__section.TYPE]}" = "$__filter" ]; then
			"$__callback" "$__section" "$@"
		fi
	done
}

json_event() {
	printf '%s\t%s\t%s\n' "$1" \
		"$(printf '%s' "${2:-}" | base64 | tr -d '\n\r')" \
		"$(printf '%s' "${3:-}" | base64 | tr -d '\n\r')"
}

json_init() { json_event init; }
json_add_object() { json_event object "$1"; }
json_add_array() { json_event array "$1"; }
json_close_object() { json_event close; }
json_close_array() { json_event close; }
json_add_string() { json_event string "$1" "$2"; }
json_add_int() { json_event int "$1" "$2"; }
json_add_boolean() { json_event boolean "$1" "$2"; }
json_dump() { json_event dump; }
