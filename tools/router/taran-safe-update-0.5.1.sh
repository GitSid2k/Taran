#!/bin/sh
# Taran safe updater 0.5.1, revision 1. Run locally on the NanoPi R6S, as root.
# No downloaded scripts, global firewall flushes or kernel upgrades.
PATH=/usr/sbin:/usr/bin:/sbin:/bin
export PATH
LC_ALL=C
export LC_ALL
umask 077

VERSION=0.5.1-r1
CURRENT=/root/.taran-update-051-current
LOCK=/var/lock/taran-update-051
HOOK=/etc/init.d/taran-update-recovery
STATE=''

say() { printf '%s\n' "$*"; }
fail() { say "ERROR: $*" >&2; exit 1; }
phase() { printf '%s\n' "$1" > "$STATE/phase.new" && mv "$STATE/phase.new" "$STATE/phase"; }
result() { cat "$STATE/result" 2>/dev/null || printf pending; }
pending() { [ "$(result)" = pending ]; }
stamp() { awk '{print $22}' "/proc/$1/stat" 2>/dev/null; }

load_state() {
	[ -f "$CURRENT" ] && [ ! -L "$CURRENT" ] || fail 'No saved update session.'
	STATE="$(cat "$CURRENT")"
	case "$STATE" in /root/taran-update-051.*) ;; *) fail 'Invalid session path.' ;; esac
	[ "$(readlink -f "$STATE")" = "$STATE" ] && [ -d "$STATE" ] && [ ! -L "$STATE" ] || fail 'Invalid session directory.'
	[ -f "$STATE/updater.sh" ] && [ -f "$STATE/taran.uci" ] || fail 'Incomplete backup.'
}

release_lock() {
	[ "$(cat "$LOCK/state" 2>/dev/null)" = "$STATE" ] || return 0
	rm -f "$LOCK/state"
	rmdir "$LOCK" 2>/dev/null || :
}

remove_hook() {
	# Refuse to remove a hook belonging to another transaction.
	if [ -f "$HOOK" ] && grep -Fq "$STATE/updater.sh" "$HOOK"; then
		"$HOOK" disable >> "$STATE/update.log" 2>&1 || :
		rm -f "$HOOK"
	fi
}

arm_hook() {
	if [ -e "$HOOK" ] || [ -L "$HOOK" ]; then
		[ -f "$HOOK" ] && [ ! -L "$HOOK" ] && grep -Fq "$STATE/updater.sh" "$HOOK" || return 1
		return 0
	fi
	cat > "$HOOK" <<HOOK_BODY
#!/bin/sh /etc/rc.common
START=94
boot() { /bin/sh '$STATE/updater.sh' __boot >> '$STATE/guardian.log' 2>&1; }
start() { boot; }
HOOK_BODY
	chmod 755 "$HOOK" && "$HOOK" enable
}

worker_alive() {
	local pid saved
	read -r pid saved < "$STATE/worker.pid" 2>/dev/null || return 1
	[ -n "$saved" ] && [ "$(stamp "$pid")" = "$saved" ] || return 1
	[ "$(awk '{print $3}' "/proc/$pid/stat" 2>/dev/null)" != Z ] || return 1
	grep -aqF "$STATE/updater.sh" "/proc/$pid/cmdline" && kill -0 "$pid" 2>/dev/null
}

stop_child() {
	local child="$1" child_stamp="$2" group n kind
	[ -n "$child_stamp" ] && [ "$(stamp "$child")" = "$child_stamp" ] || return 0
	group="$(awk '{print $5}' "/proc/$child/stat" 2>/dev/null)"
	[ "$group" = "$child" ] || return 0
	kind="$(cat "$STATE/step-kind" 2>/dev/null)"
	if [ "$kind" = opkg ]; then
		# Let an in-flight package transaction finish within its own 120s
		# timeout before restoring configuration. Never race opkg writes.
		n=0
		while [ "$(stamp "$child")" = "$child_stamp" ] && [ "$(awk '{print $3}' "/proc/$child/stat" 2>/dev/null)" != Z ] && [ "$n" -lt 130 ]; do sleep 1; n=$((n + 1)); done
	fi
	if [ "$(stamp "$child")" = "$child_stamp" ]; then
		kill -TERM "-$child" 2>/dev/null || :
		sleep 2
		[ "$(stamp "$child")" != "$child_stamp" ] || kill -KILL "-$child" 2>/dev/null || :
		n=0
		while [ "$(stamp "$child")" = "$child_stamp" ] && [ "$(awk '{print $3}' "/proc/$child/stat" 2>/dev/null)" != Z ]; do
			n=$((n + 1)); [ "$n" -le 5 ] || return 1; sleep 1
		done
	fi
}

stop_transaction() {
	local pid='' saved child child_stamp
	if worker_alive; then
		read -r pid saved < "$STATE/worker.pid"
		kill -STOP "$pid" 2>/dev/null || :
		# Cover the short interval before step() publishes its PID record.
		for child in $(cat "/proc/$pid/task/$pid/children" 2>/dev/null); do
			stop_child "$child" "$(stamp "$child")" || return 1
		done
	fi
	# This record survives a worker SIGKILL and adoption of its children.
	if [ -f "$STATE/child.pid" ]; then
		read -r child child_stamp < "$STATE/child.pid"
		stop_child "$child" "$child_stamp" || return 1
	fi
	[ -z "$pid" ] || [ "$(stamp "$pid")" != "$saved" ] || kill -KILL "$pid" 2>/dev/null || :
}

network_cleanup() {
	local family chain handle pid saved
	# Only the resources reserved by Taran, including pre-0.3 leftovers.
	timeout -k 5 20 ubus call service delete '{"name":"taran"}' >/dev/null 2>&1 || :
	if [ -f /var/run/taran/backend.pid ]; then
		pid="$(cat /var/run/taran/backend.pid)"
		case "$pid" in ''|*[!0-9]*) ;; *)
			saved="$(stamp "$pid")"
			if [ -n "$saved" ] && grep -aqF '/var/run/taran/config.json' "/proc/$pid/cmdline" &&
				[ "$(cat "/proc/$pid/comm" 2>/dev/null)" = sing-box ]; then
				kill -TERM "$pid" 2>/dev/null || :
				sleep 1
				[ "$(stamp "$pid")" != "$saved" ] || kill -KILL "$pid" 2>/dev/null || :
			fi ;;
		esac
	fi
	for family in -4 -6; do
		while ip "$family" rule del priority 12060 lookup 20260 2>/dev/null; do :; done
		ip "$family" route flush table 20260 2>/dev/null || :
	done
	nft delete table inet taran 2>/dev/null || :
	for chain in forward input; do
		for handle in $(nft -a list chain inet fw4 "$chain" 2>/dev/null | awk '/comment "taran-(tun-out|tun-return|dns-in)"/ && $(NF-1)=="handle" {print $NF}'); do
			case "$handle" in ''|*[!0-9]*) continue ;; esac
			nft delete rule inet fw4 "$chain" handle "$handle" 2>/dev/null || :
		done
	done
	# Recovery must not depend solely on the core CLI/init remaining usable.
	if [ -x /usr/libexec/taran-amneziawg-go ]; then
		timeout -k 5 50 /usr/libexec/taran-amneziawg-go cleanup || return 1
	fi
}

disable_taran() {
	uci set taran.global.enabled=0 && uci set taran.global.autostart=0 &&
		uci set taran.global.failure_policy=direct && uci commit taran
}

recover() {
	local reason="$1" guardian_pid
	if [ "$(result)" = committed ]; then
		[ "$reason" = manual ] || return 0
		mkdir "$LOCK" 2>/dev/null || return 1
		printf '%s\n' "$STATE" > "$LOCK/state"
		arm_hook || return 1
		cp "$STATE/rollback-choice" "$STATE/result.new" && mv "$STATE/result.new" "$STATE/result" || return 1
		(trap '' HUP; exec /bin/sh "$STATE/updater.sh" __watchdog) </dev/null >> "$STATE/guardian.log" 2>&1 &
		guardian_pid=$!
		printf '%s %s\n' "$guardian_pid" "$(stamp "$guardian_pid")" > "$STATE/guardian.pid"
	fi
	# A hard link arbitrates confirmation versus rollback atomically.
	ln "$STATE/rollback-choice" "$STATE/result" 2>/dev/null || :
	[ "$(result)" != committed ] || return 0
	exec 9>"$STATE/recovery.lock"
	flock -n 9 || { say 'Recovery already running; use status.'; return 0; }
	[ "$(result)" != rolled-back ] || return 0
	printf '%s\n' "$reason" > "$STATE/rollback-reason"
	phase rolling-back
	stop_transaction || return 1
	# Restore profiles even if opkg was interrupted or the old init is broken.
	cp "$STATE/taran.uci" /etc/config/taran || return 1
	chmod 600 /etc/config/taran
	# Discard only Taran's pending UCI delta before reading the restored file.
	uci -q revert taran || :
	disable_taran || return 1
	timeout -k 5 30 /usr/sbin/taran stop >> "$STATE/update.log" 2>&1 9>&- || :
	network_cleanup >> "$STATE/update.log" 2>&1 9>&- || return 1
	cp "$STATE/passwall2.uci" /etc/config/passwall2 || return 1
	chmod 600 /etc/config/passwall2
	uci -q revert passwall2 || :
	# Do not change the saved Passwall2 boot preference.
	if [ "$(cat "$STATE/passwall2-boot")" = 1 ]; then
		/etc/init.d/passwall2 enable >> "$STATE/update.log" 2>&1 || return 1
	else
		/etc/init.d/passwall2 disable >> "$STATE/update.log" 2>&1 || return 1
	fi
	timeout -k 5 60 /etc/init.d/passwall2 restart >> "$STATE/update.log" 2>&1 9>&- || return 1
	printf 'rolled-back\n' > "$STATE/result.new" && mv "$STATE/result.new" "$STATE/result" || return 1
	phase rolled-back
	sync
	remove_hook
	release_lock
	say "ROLLED BACK: Taran disabled; Passwall2 restart completed. Backup: $STATE"
}

step() {
	local seconds="$1" kind="$2" code pid
	shift 2
	pending || return 1
	printf '%s\n' "$kind" > "$STATE/step-kind"
	# A separate process group lets recovery stop only this command's children.
	setsid timeout -k 5 "$seconds" "$@" >> "$STATE/update.log" 2>&1 &
	pid=$!
	printf '%s %s\n' "$pid" "$(stamp "$pid")" > "$STATE/child.pid.new"
	mv "$STATE/child.pid.new" "$STATE/child.pid"
	wait "$pid"; code=$?
	rm -f "$STATE/child.pid"
	printf 'idle\n' > "$STATE/step-kind"
	[ "$code" -eq 0 ] && pending
}

used_rule() {
	local enabled action node
	config_get enabled "$1" enabled 0; config_get action "$1" action direct
	[ "$enabled" = 1 ] && [ "$action" = proxy ] || return 0
	config_get node "$1" node
	case " $USED " in *" $node "*) ;; *) USED="$USED $node" ;; esac
}

probe_profile() {
	local node="$1" dns tag pid saved url code ok=1 protocol value index n awg_pid
	. /lib/functions.sh
	. /usr/lib/taran/awg.sh
	config_load taran || return 1
	config_get protocol "$node" protocol
	if [ "$protocol" = amneziawg ]; then
		[ -x "$TARAN_AWG" ] || return 1
		index="$(taran_awg_index "$node")" || return 1
		config_get value "$node" awg_config
		config_get dns global bootstrap_dns 1.1.1.1
		# The supervisor and boot rollback also call taran teardown if this
		# bounded subprocess is killed before its EXIT cleanup can run.
		trap '/usr/libexec/taran-amneziawg-go cleanup >/dev/null 2>&1' EXIT
		printf '%s\n' "$value" | "$TARAN_AWG" run "$index" "$dns" >> "$STATE/probe-awg.log" 2>&1 &
		awg_pid=$!
		for n in $(seq 1 60); do
			kill -0 "$awg_pid" 2>/dev/null || return 1
			[ ! -f "/var/run/taran/awg-$index.ready" ] || break
			sleep 1
		done
		[ -f "/var/run/taran/awg-$index.ready" ] || return 1
	fi
	(
		. /lib/functions.sh
		. /usr/share/libubox/jshn.sh
		. /usr/lib/taran/sing-box.sh
		. /usr/lib/taran/awg.sh
		config_load taran || exit 1
		config_get dns global bootstrap_dns 1.1.1.1
		tag="$(taran_node_tag "$node")"
		json_init
		json_add_object log; json_add_boolean disabled 1; json_close_object
		json_add_object dns; json_add_array servers
		json_add_object ''; json_add_string type udp; json_add_string tag bootstrap; json_add_string server "$dns"; json_close_object
		json_close_array; json_add_string final bootstrap; json_close_object
		json_add_array inbounds; json_add_object ''
		json_add_string type mixed; json_add_string listen 127.0.0.1; json_add_int listen_port 10809
		json_close_object; json_close_array
		json_add_array outbounds; taran_render_node "$node"; json_close_array
		json_add_object route; json_add_string final "$tag"; json_add_string default_domain_resolver bootstrap; json_close_object
		json_dump
	) > "$STATE/probe.json" || return 1
	sing-box check -c "$STATE/probe.json" >> "$STATE/update.log" 2>&1 || return 1
	sing-box run -c "$STATE/probe.json" >> "$STATE/probe.log" 2>&1 &
	pid=$!; saved="$(stamp "$pid")"
	printf '%s %s\n' "$pid" "$saved" > "$STATE/probe.pid"
	sleep 1
	for url in https://www.gstatic.com/generate_204 https://cp.cloudflare.com/generate_204; do
		kill -0 "$pid" 2>/dev/null || { ok=0; break; }
		code="$(curl --silent --show-error --fail --proxy socks5h://127.0.0.1:10809 --noproxy '' \
			--proto '=https' --connect-timeout 8 --max-time 15 --output "$STATE/probe.body" --write-out '%{http_code}' "$url" 2>> "$STATE/probe.log")" || { ok=0; break; }
		[ "$code" = 204 ] && kill -0 "$pid" 2>/dev/null || { ok=0; break; }
	done
	if [ "$(stamp "$pid")" = "$saved" ]; then
		kill -TERM "$pid" 2>/dev/null || :
		wait "$pid" 2>/dev/null || :
	fi
	rm -f "$STATE/probe.json" "$STATE/probe.body" "$STATE/probe.pid"
	[ "$ok" = 1 ]
}

runtime_ok() {
	# Worker, watchdog and confirm may run concurrently. Keep each snapshot
	# private so another check cannot truncate it between the two JSON reads.
	local status
	status="$(timeout -k 2 8 /usr/sbin/taran status 2>> "$STATE/update.log")" || return 1
	[ "$(printf '%s\n' "$status" | jsonfilter -e '@.runtime_ready')" = true ] &&
		[ "$(printf '%s\n' "$status" | jsonfilter -e '@.enabled_requested')" = true ]
}

worker() {
	local mode action node n
	trap '' HUP
	trap 'printf "worker-failed\n" > "$STATE/failure"' EXIT
	while [ ! -f "$STATE/go" ]; do sleep 1; done
	phase installing
	disable_taran || return 1
	step 35 stop /usr/sbin/taran stop || step 20 stop /usr/sbin/taran teardown || return 1
	step 120 opkg opkg install "$STATE/packages/taran-core_0.5.1-r1_all.ipk" "$STATE/packages/taran-awg_0.5.1-r1_aarch64_generic.ipk" "$STATE/packages/luci-app-taran_0.5.1-r1_all.ipk" || return 1
	for node in taran-core taran-awg luci-app-taran; do
		[ "$(opkg status "$node" | awk '/^Version: / {print $2; exit}')" = "$VERSION" ] || return 1
		opkg status "$node" | grep -q '^Status: install .* installed$' || return 1
	done
	cp "$STATE/taran.uci" /etc/config/taran && chmod 600 /etc/config/taran || return 1
	uci -q revert taran || :
	disable_taran || return 1
	step 15 rpcd /etc/init.d/rpcd reload || return 1
	step 15 validation /usr/sbin/taran validate || return 1
	. /lib/functions.sh
	config_load taran || return 1
	USED=''
	config_get mode global routing_mode global; config_get action global default_action proxy
	if [ "$mode" = global ] || [ "$action" = proxy ]; then config_get node global active_node; USED="$node"; fi
	[ "$mode" != rules ] || config_foreach used_rule rule
	[ -n "$(printf '%s' "$USED" | tr -d ' ')" ] || { say 'No used ready VPN profile; keeping Passwall2.'; return 1; }
	phase stopping-passwall2
	step 60 passwall2 /etc/init.d/passwall2 stop || return 1
	phase checking-profiles
	for node in $USED; do
		case "$node" in ''|*[!a-zA-Z0-9_]*) return 1 ;; esac
		# Probe as a bounded subprocess, so watchdog recovery can terminate it
		# together with its private sing-box and curl children.
		step 100 probe /bin/sh "$STATE/updater.sh" __probe "$node" || return 1
		printf '%s\n' "$node" >> "$STATE/profiles-checked"
	done
	phase preparing-lan
	step 180 prepare /usr/sbin/taran prepare || return 1
	step 180 start /usr/sbin/taran start || return 1
	n=0
	while ! runtime_ok; do pending || return 1; n=$((n + 1)); [ "$n" -lt 75 ] || return 1; sleep 1; done
	sha256sum /etc/config/taran | awk '{print $1}' > "$STATE/checked-config"
	printf 'ready\n' > "$STATE/health.ok"
	phase awaiting-lan-confirmation
	trap - EXIT
	# The guardian owns the remaining deadline. A lost SSH session cannot
	# acknowledge a LAN test or leave an unconfirmed installation active.
	return 0
}

watchdog() {
	trap '' HUP
	: > "$STATE/guardian.ready"
	while :; do
		[ -d "$STATE" ] || exit 1
		case "$(result)" in committed|rolled-back) exit 0 ;; esac
		if [ "$(result)" = rolling-back ] || [ -f "$STATE/failure" ] ||
			[ "$(date +%s)" -ge "$(cat "$STATE/deadline")" ]; then
			recover 'failed-or-confirmation-timeout' >> "$STATE/guardian.log" 2>&1 || :
		elif [ -f "$STATE/go" ] && [ ! -f "$STATE/health.ok" ] && ! worker_alive; then
			recover 'worker-disappeared' >> "$STATE/guardian.log" 2>&1 || :
		elif [ -f "$STATE/health.ok" ] && ! runtime_ok; then
			recover 'runtime-lost-before-confirmation' >> "$STATE/guardian.log" 2>&1 || :
		fi
		sleep 2
	done
}

check_bundle() {
	local bundle="$1" name arch
	for name in taran-core taran-awg luci-app-taran; do
		arch=all; [ "$name" != taran-awg ] || arch=aarch64_generic
		[ -f "$bundle/${name}_${VERSION}_${arch}.ipk" ] && [ ! -L "$bundle/${name}_${VERSION}_${arch}.ipk" ] || fail "Missing regular IPK: $name"
		cp "$bundle/${name}_${VERSION}_${arch}.ipk" "$STATE/packages/" || fail 'Cannot copy IPK.'
	done
	cat > "$STATE/packages/EXPECTED.sha256" <<'HASHES'
5d922c5d07e5685fb6475b58191abe27ef5241d41758c75b973c5c1ca56e3c7b  taran-core_0.5.1-r1_all.ipk
eb9701638b50e66df387296a4f026ec978114168f7044b428d400b9f9f70b943  taran-awg_0.5.1-r1_aarch64_generic.ipk
26d9fcf791f42366dc57583502c60acb4df450bb18577c8f782dca18117bc8f6  luci-app-taran_0.5.1-r1_all.ipk
HASHES
	(cd "$STATE/packages" && sha256sum -c EXPECTED.sha256) || fail 'IPK SHA256 mismatch; nothing installed.'
	for name in taran-core taran-awg luci-app-taran; do
		local installed
		installed="$(opkg status "$name" 2>/dev/null | awk '/^Version: / {print $2; exit}')"
		[ -z "$installed" ] || ! opkg compare-versions "$installed" '>' "$VERSION" || fail "Refusing to downgrade $name."
	done
	timeout -k 5 60 opkg --noaction install "$STATE/packages/"*.ipk > "$STATE/opkg-preflight.log" 2>&1 || fail "opkg preflight failed; see $STATE/opkg-preflight.log"
}

install() {
	local bundle="$1" seconds="${2:-1800}" tool board boot=0 pid
	case "$seconds" in ''|0*|*[!0-9]*) fail 'Timeout must be 180..1800 seconds without leading zeroes.' ;; esac
	[ "${#seconds}" -le 4 ] && [ "$seconds" -ge 180 ] && [ "$seconds" -le 1800 ] || fail 'Timeout must be 180..1800 seconds.'
	for tool in opkg uci ubus jsonfilter sha256sum setsid timeout flock curl sing-box ip nft readlink; do
		command -v "$tool" >/dev/null 2>&1 || fail "Required command missing: $tool. No services changed."
	done
	# Require native dependencies up front; the actual transaction consists
	# only of the three pinned Taran IPK files.
	for tool in libc uci jshn rpcd firewall4 ip-full ca-bundle uclient-fetch luci-base; do
		opkg status "$tool" 2>/dev/null | grep -q '^Status: install .* installed$' || fail "Required installed package missing: $tool. No services changed."
	done
	sing-box version | grep -Eq '^sing-box version 1\.(13|14)\.[0-9]+$' || fail 'Expected sing-box 1.13.x or 1.14.x.'
	board="$(ubus call system board)" || fail 'Cannot identify router.'
	[ "$(printf '%s' "$board" | jsonfilter -e '@.board_name')" = friendlyelec,nanopi-r6s ] || fail 'Only NanoPi R6S is supported.'
	[ "$(printf '%s' "$board" | jsonfilter -e '@.release.version')" = 24.10.2 ] || fail 'Expected FriendlyWrt/OpenWrt 24.10.2.'
	[ -x /etc/init.d/passwall2 ] && [ -f /etc/config/passwall2 ] || fail 'Passwall2 is required for recovery.'
	[ "$(uci -q get 'passwall2.@global[0].enabled')" = 1 ] || fail 'Passwall2 must already be configured and enabled.'
	[ "$(uci -q get taran.global)" = taran ] || fail 'Existing Taran configuration not found.'
	for tool in flow_offloading flow_offloading_hw; do
		[ "$(uci -q get "firewall.@defaults[0].$tool")" != 1 ] || fail 'Disable flow offloading in LuCI before updating/testing.'
	done
	[ ! -e "$HOOK" ] && [ ! -L "$HOOK" ] || fail 'Recovery hook already exists; inspect the previous session.'
	[ "$(df -Pk /root | awk 'NR==2 {print $4}')" -ge 32768 ] || fail 'Need at least 32 MiB free on /root.'
	mkdir "$LOCK" 2>/dev/null || fail 'Another update is active; use status or rollback.'
	trap 'release_lock' EXIT
	STATE="$(mktemp -d /root/taran-update-051.XXXXXX)" || fail 'Cannot create backup.'
	printf '%s\n' "$STATE" > "$LOCK/state"
	mkdir "$STATE/packages" || fail 'Cannot create package staging directory.'
	check_bundle "$bundle"
	uci changes taran > "$STATE/uci-changes" || fail 'Cannot inspect UCI changes.'
	[ ! -s "$STATE/uci-changes" ] || fail 'Save or discard pending Taran edits in LuCI first.'
	uci changes passwall2 > "$STATE/uci-changes" || fail 'Cannot inspect Passwall2 edits.'
	[ ! -s "$STATE/uci-changes" ] || fail 'Save or discard pending Passwall2 edits first.'
	cp /etc/config/taran "$STATE/taran.uci" && cp /etc/config/passwall2 "$STATE/passwall2.uci" || fail 'Backup failed.'
	cp "$(readlink -f "$0")" "$STATE/updater.sh" && chmod 700 "$STATE/updater.sh" || fail 'Cannot save recovery script.'
	/etc/init.d/passwall2 enabled && boot=1
	printf '%s\n' "$boot" > "$STATE/passwall2-boot"
	printf 'rolling-back\n' > "$STATE/rollback-choice"
	printf 'committed\n' > "$STATE/commit-choice"
	printf '%s\n' "$(( $(date +%s) + seconds ))" > "$STATE/deadline"
	printf '%s\n' "$STATE" > "$CURRENT.new" && mv "$CURRENT.new" "$CURRENT" || fail 'Cannot save session pointer.'
	# Persistent, synchronous recovery before Taran START=95 and Passwall2=99.
	arm_hook || fail 'Cannot arm boot recovery.'
	sync
	(trap '' HUP; exec /bin/sh "$STATE/updater.sh" __watchdog) </dev/null >> "$STATE/guardian.log" 2>&1 &
	pid=$!
	printf '%s %s\n' "$pid" "$(stamp "$pid")" > "$STATE/guardian.pid"
	boot=0
	while [ ! -f "$STATE/guardian.ready" ]; do
		kill -0 "$pid" 2>/dev/null || fail 'Guardian failed to start.'
		boot=$((boot + 1)); [ "$boot" -lt 10 ] || fail 'Guardian startup timed out.'; sleep 1
	done
	(trap '' HUP; exec /bin/sh "$STATE/updater.sh" __worker) </dev/null >> "$STATE/update.log" 2>&1 &
	pid=$!
	printf '%s %s\n' "$pid" "$(stamp "$pid")" > "$STATE/worker.pid"
	: > "$STATE/go"
	trap - EXIT
	say "Update running; deadline in $seconds seconds. Backup/logs: $STATE"
	say "Status:   sh $STATE/updater.sh status"
	say "After testing Internet and DNS on a LAN client: sh $STATE/updater.sh confirm"
	say "Immediate recovery: sh $STATE/updater.sh rollback"
}

[ "$(id -u)" = 0 ] || fail 'Run as root on the router.'
case "${1:-}" in
	status|confirm|rollback|__worker|__watchdog|__boot|__probe)
		load_state
		case "$1" in
			status)
				say "Session: $STATE"; say "Result: $(result)"
				say "Phase: $(cat "$STATE/phase" 2>/dev/null)"
				say "Deadline (Unix seconds): $(cat "$STATE/deadline")"
				[ ! -f "$STATE/rollback-reason" ] || say "Recovery reason: $(cat "$STATE/rollback-reason")" ;;
			confirm)
				[ -f "$STATE/health.ok" ] && pending && [ "$(date +%s)" -lt "$(cat "$STATE/deadline")" ] || fail 'Not ready for LAN confirmation or deadline expired.'
				runtime_ok || fail 'Taran is no longer ready; recovery remains armed.'
				[ "$(sha256sum /etc/config/taran | awk '{print $1}')" = "$(cat "$STATE/checked-config")" ] || fail 'Configuration changed after checks; recovery remains armed.'
				[ "$(date +%s)" -lt "$(cat "$STATE/deadline")" ] || fail 'Confirmation deadline expired.'
				ln "$STATE/commit-choice" "$STATE/result" 2>/dev/null || fail 'Recovery already started.'
				sync
				remove_hook; release_lock
				say 'CONFIRMED: Taran remains active; autostart remains off. Backups retained.' ;;
			rollback) recover manual ;;
			__boot) recover reboot-before-confirmation ;;
			__watchdog) watchdog ;;
			__worker) worker ;;
			__probe) probe_profile "$2" ;;
		esac ;;
	''|-h|--help) say "Usage: sh $0 PACKAGE_DIRECTORY [TIMEOUT_SECONDS=1800] | status | confirm | rollback" ;;
	*) install "$@" ;;
esac
