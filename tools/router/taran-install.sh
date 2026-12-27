#!/bin/sh
# Taran 0.6.1 installer. Only --guarded requests a VPN handover.
set +x
PATH=/usr/sbin:/usr/bin:/sbin:/bin
LC_ALL=C
export PATH LC_ALL
umask 077
API=https://api.github.com/repos/GitSid2k/Taran
OFFLINE=''
# bundle-apk.py pins each board's audited APK manifest in its offline ZIP.
APK_SHA256=''
APK_SIZE=0
FORMAT=ipk
OFFLINE_SHA256=259748702113ad129f598c54180b200075b143f7ed8c6864a36e92a3a4473967
PREFIX=@
WITH_DEPS=0
LOCK=/var/lock/taran-github-install
CURRENT=/root/.taran-github-current
HOOK=/etc/init.d/taran-update-recovery
GUARDED=0; LIMIT=1800; TIMEOUT_SET=0
UPGRADE=0; RESUME=0; POLICY=direct
WORK=''; STATE=''; TOKEN_FILE=''; TTY_MODE=''; LOCKED=0; MUTATING=0; FORCE=0
MODE="${1:-check}"
[ "$#" -eq 0 ] || shift
say() { printf '%s\n' "$*"; }
fail() { say "ERROR: $*" >&2; exit 1; }
usage() {
	say "Usage: sh $0 check|install [--token-file FILE | --offline DIR] [--reinstall] [--guarded [--timeout 180..1800]]"
	say "       sh $0 install --with-deps  (online only, add missing curl, ip-full or matching kmod-tun)"
	say "       sh $0 status|confirm|rollback"
}
case "$MODE" in
	--version) say 'Taran GitHub installer 0.6.1'; exit 0 ;;
	--help|-h) usage; exit 0 ;;
	status|confirm|rollback|__watchdog|__worker|__boot) [ "$#" = 0 ] || { usage; exit 2; } ;;
	__probe) [ "$#" = 2 ] || exit 2 ;;
	check|install)
		while [ "$#" -gt 0 ]; do
			case "$1" in
				--token-file) [ "$#" -ge 2 ] && [ -n "$2" ] || { usage; exit 2; }; TOKEN_FILE="$2"; shift 2 ;;
				--offline)
					[ "$#" -ge 2 ] && [ -n "$2" ] && [ -z "$OFFLINE" ] || { usage; exit 2; }
					OFFLINE="$2"; shift 2 ;;
				--reinstall) FORCE=1; shift ;;
				--with-deps) WITH_DEPS=1; shift ;;
				--guarded) GUARDED=1; shift ;;
				--timeout) [ "$#" -ge 2 ] || { usage; exit 2; }
					LIMIT="$2"; shift 2
					case "$LIMIT" in ''|0*|*[!0-9]*) fail 'Invalid timeout.' ;; esac
					[ "${#LIMIT}" -le 4 ] && [ "$LIMIT" -ge 180 ] && [ "$LIMIT" -le 1800 ] || fail 'Timeout must be 180..1800 seconds.'
					TIMEOUT_SET=1 ;;
				*) usage; exit 2 ;;
			esac
		done
		[ -z "$OFFLINE" ] || [ -z "$TOKEN_FILE" ] || fail 'Do not use a token with --offline.'
		[ "$WITH_DEPS" = 0 ] || [ "$MODE:$GUARDED:$OFFLINE" = install:0: ] || fail '--with-deps requires ordinary online install.'
		[ -z "$APK_SHA256" ] || [ -n "$OFFLINE" ] || fail 'Use the APK bundle with --offline.'
		[ "$TIMEOUT_SET" = 0 ] || [ "$GUARDED" = 1 ] || fail 'Use --timeout with --guarded.'
		;;
	*) usage; exit 2 ;;
esac

installed() {
	if [ "$FORMAT" = apk ]; then
		apk --no-network --repositories-file /dev/null info -e "$1" >/dev/null 2>&1
	else
		opkg status "$1" 2>/dev/null | grep -q '^Status: install .* installed$'
	fi
}
version() {
	if [ "$FORMAT" = apk ]; then
		apk --no-network --repositories-file /dev/null list --installed "$1" 2>/dev/null |
			awk -v prefix="$1-" 'index($1,prefix)==1 && substr($1,length(prefix)+1,1) ~ /[0-9]/ {print substr($1,length(prefix)+1); exit}'
	else
		opkg status "$1" 2>/dev/null | awk '/^Version: / {print $2; exit}'
	fi
}
compare_version() {
	local order
	if [ "$FORMAT" = ipk ]; then opkg compare-versions "$@"; return; fi
	order="$(apk version -t "$1" "$3")" || fail 'Cannot compare APK versions.'
	case "$order" in '>'|'='|'<') ;; *) fail 'Invalid APK version comparison.' ;; esac
	[ "$order" = '>' ] || { [ "$order" = '=' ] && [ "$2" = '>=' ]; }
}
package_install() {
	local mode="$1"
	shift
	if [ "$FORMAT" = ipk ]; then
		if [ "$mode" = check ]; then opkg --noaction install "$@"; else opkg install "$@"; fi
	else
		# Accept only the pinned local files, never external repositories.
		if [ "$mode" = check ]; then set -- --simulate "$@"; fi
		apk --no-network --repositories-file /dev/null add --allow-untrusted "$@"
	fi
}
valid_version() {
	case "$1" in ''|*[!0-9.r-]*) return 1 ;; esac
	printf '%s\n' "$1" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+-r[0-9]+$'
}
jget() { jsonfilter -i "$WORK/manifest.json" -e "$1" 2>/dev/null; }
pkg() { jget "$PREFIX.packages.$1.$2"; }
safe_defaults() {
	[ "$(uci -q get taran.global)" = taran ] || return 1
	uci set taran.global.enabled=0 && uci set taran.global.autostart=0 &&
		uci set taran.global.failure_policy=direct && uci commit taran
}
restore_config() {
	local name="$1" file
	file="$(mktemp "/etc/config/.$name.github.XXXXXX")" || return 1
	if ! cp "$STATE/$name.uci" "$file" || ! chmod 600 "$file" || ! mv "$file" "/etc/config/$name"; then
		rm -f "$file"; return 1
	fi
	uci -q revert "$name"
}
restore_disabled() {
	if [ -f "$STATE/taran.uci" ]; then restore_config taran || return 1; fi
	if [ "$UPGRADE" = 1 ]; then
		# An incomplete package transaction must not launch a broken backend.
		# Keep the user's boot and failure settings for the next attempt.
		uci set taran.global.enabled=0 && uci commit taran
	else
		safe_defaults
	fi
}
cleanup() {
	local result=$?
	trap - EXIT
	if [ -n "$TTY_MODE" ]; then stty "$TTY_MODE" </dev/tty 2>/dev/null || :; fi
	if [ "$MUTATING" = 1 ]; then
		# Package rollback is not promised. Restore profiles in the disabled
		# state and release Taran networking, without stopping another VPN.
		restore_disabled || say "ERROR: Restore profiles manually from $STATE/taran.uci" >&2
		if [ -x /usr/sbin/taran ]; then /usr/sbin/taran stop >> "$STATE/install.log" 2>&1 || :; fi
		printf 'failed\n' > "$STATE/result"
		say "Installation failed; backup and logs: $STATE" >&2
	fi
	if [ -n "$WORK" ]; then
		# WORK is created by mktemp, never loaded from remote data or arguments.
		case "$WORK" in /tmp/taran-github.*) rm -rf "$WORK" ;; esac
	fi
	if [ "$LOCKED" = 1 ]; then rm -f "$LOCK/pid" "$LOCK/state"; rmdir "$LOCK" 2>/dev/null || :; fi
	exit "$result"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP

require_free() {
	local available
	available="$(df -Pk "$1" | awk 'NR==2 {print $4}')"
	case "$available" in ''|*[!0-9]*) fail "Cannot check free space on $1." ;; esac
	[ "$available" -ge "$2" ] || fail "Need at least $2 KiB free on $1. Nothing installed."
}
auth() {
	local token
	if [ -n "$TOKEN_FILE" ]; then
		[ -f "$TOKEN_FILE" ] && [ ! -L "$TOKEN_FILE" ] || fail 'Token file must be a regular file.'
		case "$(stat -c '%u:%a' "$TOKEN_FILE")" in 0:600|0:400) ;; *) fail 'Token file must belong to root with mode 600 or 400.' ;; esac
		token="$(cat "$TOKEN_FILE")" || fail 'Cannot read token file.'
	else
		[ -t 0 ] || fail 'Private repository: run interactively or supply --token-file (root, mode 600).'
		TTY_MODE="$(stty -g </dev/tty)" || fail 'Cannot read terminal settings.'
		printf 'GitHub token (Taran repository, Contents: read; hidden): ' >/dev/tty
		stty -echo </dev/tty || fail 'Cannot hide token input.'
		IFS= read -r token </dev/tty
		stty "$TTY_MODE" </dev/tty; TTY_MODE=''; printf '\n' >/dev/tty
	fi
	case "$token" in ''|*[!a-zA-Z0-9_]*) fail 'Invalid token format.' ;; esac
	[ "${#token}" -le 512 ] || fail 'Invalid token length.'
	printf 'header = "Authorization: Bearer %s"\n' "$token" > "$WORK/auth.conf" || fail 'Cannot prepare GitHub authentication.'
	unset token
}
fetch() {
	local accept="$1" url="$2" output="$3" maximum="$4"
	# -q first disables local curlrc. Auth is not in argv, URLs, logs or
	# cross-host redirects. HTTPS and normal certificate verification stay on.
	HTTP="$(curl -q --config "$WORK/auth.conf" --silent --show-error --fail --location \
		--proto '=https' --proto-redir '=https' --max-redirs 5 --connect-timeout 15 \
		--max-time 300 --retry 2 --max-filesize "$maximum" \
		--header "Accept: $accept" --header 'X-GitHub-Api-Version: 2022-11-28' \
		--output "$output" --write-out '%{http_code}' "$url" 2> "$WORK/fetch.log")"
}
metadata() {
	local id="$1"
	NAME="$(pkg "$id" name)"; VERSION="$(pkg "$id" version)"; ARCH="$(pkg "$id" arch)"
	TAG="$(pkg "$id" release)"; FILE="$(pkg "$id" file)"; HASH="$(pkg "$id" sha256)"; SIZE="$(pkg "$id" size)"
	case "$id:$NAME" in core:taran-core|luci:luci-app-taran|awg_r6s:taran-awg|awg_mt6000:taran-awg|runtime:taran-sing-box|runtime_r6s:taran-sing-box) ;; *) fail 'Invalid package name in manifest.' ;; esac
	valid_version "$VERSION" || fail 'Invalid package version in manifest.'
	if [ "$FORMAT" = apk ]; then
		case "$id:$ARCH" in
			core:noarch|luci:noarch|awg_r6s:aarch64_generic|awg_mt6000:aarch64_cortex-a53|runtime:"$APK_ARCH") ;;
			*) fail 'Package architecture does not match this board.' ;;
		esac
		[ "$FILE" = "${NAME}-${VERSION}.apk" ] || fail 'Invalid APK filename in manifest.'
	else
		case "$ARCH" in all|aarch64_generic|aarch64_cortex-a53) ;; *) fail 'Unsupported manifest architecture.' ;; esac
		[ "$FILE" = "${NAME}_${VERSION}_${ARCH}.ipk" ] || fail 'Invalid package filename in manifest.'
	fi
	case "$TAG" in ''|*[!a-zA-Z0-9.-]*) fail 'Invalid release tag in manifest.' ;; esac
	printf '%s\n' "$TAG" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+([.-][a-zA-Z0-9.-]+)?$' || fail 'Invalid release tag in manifest.'
	[ "${#HASH}" -eq 64 ] || fail 'Invalid package hash in manifest.'
	printf '%s\n' "$HASH" | grep -Eq '^[a-f0-9]{64}$' || fail 'Invalid package hash in manifest.'
	case "$SIZE" in ''|*[!0-9]*) fail 'Invalid package size in manifest.' ;; esac
	[ "${#SIZE}" -le 8 ] && [ "$SIZE" -gt 0 ] && [ "$SIZE" -le 67108864 ] || fail 'Package exceeds size limit.'
	printf '%s\n' "$ARCHITECTURES" | awk -v arch="$ARCH" '$2==arch {ok=1} END {exit !ok}' || fail "Firmware does not accept architecture $ARCH for $NAME."
}
control_field() {
	awk -v key="$1" 'index($0,key ": ")==1 {value=substr($0,length(key)+3); count++} END {if(count!=1) exit 1; print value}' "$WORK/control"
}
check_dependencies() {
	local deps dep name minimum current oldifs
	deps="$(control_field Depends)" || fail 'Missing package dependencies.'
	set -f
	oldifs="$IFS"; IFS=,
	for dep in $deps; do
		IFS="$oldifs"
		dep="$(printf '%s' "$dep" | sed 's/^ *//;s/ *$//')"
		name="${dep%% *}"
		case "$name" in libc|uci|jshn|rpcd|firewall4|ip-full|ca-bundle|uclient-fetch|luci-base|taran-core) ;; *) fail 'Package requests an unsupported dependency; update the installer.' ;; esac
		if [ "$name" = taran-core ]; then current="$(pkg core version)"; else
			installed "$name" || fail "Missing dependency: $name. Install it from your firmware feeds first."
			current="$(version "$name")"
		fi
		if [ "$dep" != "$name" ]; then
			minimum="$(printf '%s\n' "$dep" | sed -n "s/^$name (>= \([^)]*\))$/\1/p")"
			valid_version "$minimum" || fail 'Unsupported dependency constraint; update the installer.'
			opkg compare-versions "$current" '>=' "$minimum" || fail "Installed dependency is too old: $name"
		fi
		IFS=,
	done
	IFS="$oldifs"
	set +f
}
fetch_asset() {
	local index=0 asset='' candidate size digest release remote="$FILE"
	# Both SDKs emit the same APK filenames, including for native binaries.
	[ "$FORMAT" != apk ] || remote="$TARGET-$FILE"
	say "Downloading $remote from $TAG..."
	release="$WORK/release-$TAG.json"
	if [ ! -s "$release" ]; then
		fetch application/vnd.github+json "$API/releases/tags/$TAG" "$release" 1048576 || fail "Cannot read release $TAG (HTTP $HTTP)."
	fi
	[ "$(jsonfilter -i "$release" -e '@.tag_name')" = "$TAG" ] &&
		[ "$(jsonfilter -i "$release" -e '@.draft')" = false ] || fail 'Unexpected or unpublished release.'
	while [ "$index" -lt 256 ]; do
		candidate="$(jsonfilter -i "$release" -e "@.assets[$index].name" 2>/dev/null)"
		[ -n "$candidate" ] || break
		if [ "$candidate" = "$remote" ]; then
			[ -z "$asset" ] || fail 'Duplicate release asset.'
			asset="$(jsonfilter -i "$release" -e "@.assets[$index].id")"
			size="$(jsonfilter -i "$release" -e "@.assets[$index].size")"
			digest="$(jsonfilter -i "$release" -e "@.assets[$index].digest" 2>/dev/null)"
			[ "$size" = "$SIZE" ] || fail 'Release asset size differs from manifest.'
			[ -z "$digest" ] || [ "$digest" = "sha256:$HASH" ] || fail 'Release digest differs from manifest.'
		fi
		index=$((index + 1))
	done
	case "$asset" in ''|*[!0-9]*) fail "Release asset not found: $FILE" ;; esac
	fetch application/octet-stream "$API/releases/assets/$asset" "$WORK/$FILE" "$SIZE" || fail "Download failed for $FILE (HTTP $HTTP)."
}
copy_local() {
	local src="$OFFLINE/$1" dest="$WORK/$2" size="$3"
	[ -f "$src" ] && [ ! -L "$src" ] && [ "$(wc -c < "$src" | tr -d ' ')" = "$size" ] ||
		fail "Missing or invalid local file: $1"
	cp "$src" "$dest" || fail "Cannot stage local file: $1"
}
download_package() {
	metadata "$1"
	if [ -n "$OFFLINE" ]; then
		copy_local "$FILE" "$FILE" "$SIZE"
	else
		fetch_asset "$1"
	fi
	[ "$(wc -c < "$WORK/$FILE" | tr -d ' ')" = "$SIZE" ] || fail 'Downloaded size mismatch.'
	[ "$(sha256sum "$WORK/$FILE" | awk '{print $1}')" = "$HASH" ] || fail 'Downloaded SHA256 mismatch. Nothing installed.'
	if [ "$FORMAT" = apk ]; then
		apk --allow-untrusted verify "$WORK/$FILE" >/dev/null 2>&1 || fail "APK integrity check failed for $NAME."
		apk --allow-untrusted adbdump --format json "$WORK/$FILE" > "$WORK/apk.json" ||
			fail "Cannot inspect APK metadata for $NAME."
		[ "$(jsonfilter -i "$WORK/apk.json" -e '@.info.name')" = "$NAME" ] &&
			[ "$(jsonfilter -i "$WORK/apk.json" -e '@.info.version')" = "$VERSION" ] &&
			[ "$(jsonfilter -i "$WORK/apk.json" -e '@.info.arch')" = "$ARCH" ] ||
			fail 'APK metadata does not match the selected package.'
		return 0
	fi
	tar -xzOf "$WORK/$FILE" ./control.tar.gz > "$WORK/control.tar.gz" || fail 'Invalid IPK container.'
	tar -xzOf "$WORK/control.tar.gz" ./control > "$WORK/control" || fail 'Invalid IPK control data.'
	[ "$(control_field Package)" = "$NAME" ] && [ "$(control_field Version)" = "$VERSION" ] &&
		[ "$(control_field Architecture)" = "$ARCH" ] || fail 'IPK metadata does not match the selected package.'
	check_dependencies
}
pending_checks() {
	[ ! -d /var/run/taran/prepare.lock ] || fail 'Taran is applying settings; wait before upgrading.'
	[ ! -L /etc/config/taran ] || fail 'Refusing to overwrite a symlinked configuration.'
	if [ -f /etc/config/taran ]; then
		pending="$(uci changes taran)" || fail 'Cannot inspect pending Taran edits.'
		[ -z "$pending" ] || fail 'Commit or discard pending Taran edits before upgrading.'
	fi
}

update_checks() {
	local boot
	# A leftover conffile alone is not permission to reconnect. The optional
	# Passwall2 trial has its own disabled baseline and confirmation process.
	UPGRADE=0; RESUME=0; POLICY=direct
	installed taran-core || return 0
	[ "$GUARDED" = 0 ] || return 0
	[ -s /etc/config/taran ] && [ "$(uci -q get taran.global)" = taran ] &&
		[ -x /usr/sbin/taran ] || fail 'Installed Taran or its configuration is incomplete. Nothing changed.'
	UPGRADE=1
	ORIGINAL_HASH="$(config_hash)" || fail 'Cannot read Taran configuration.'
	RESUME="$(uci -q get taran.global.enabled)" || fail 'Cannot determine whether Taran is enabled.'
	boot="$(uci -q get taran.global.autostart || echo 0)"
	POLICY="$(uci -q get taran.global.failure_policy || echo direct)"
	case "$RESUME:$boot:$POLICY" in [01]:[01]:direct|[01]:[01]:block) ;; *) fail 'Invalid Taran startup or failure settings.' ;; esac
	[ "$RESUME" = 1 ] || return 0
	if passwall_running; then fail 'Passwall2 is running. Resolve the VPN conflict before resuming Taran.'; fi
}

resume_taran() {
	local attempt=0
	# apply honours enabled without rewriting the restored UCI file. procd
	# starts the worker asynchronously; a successful reload alone is not ready.
	passwall_running && return 1
	/usr/sbin/taran apply >> "$STATE/install.log" 2>&1 || return 1
	while [ "$attempt" -lt 75 ]; do
		/usr/sbin/taran status > "$STATE/status.json" 2>> "$STATE/install.log" || return 1
		[ "$(jsonfilter -i "$STATE/status.json" -e '@.enabled_requested')" = true ] || return 1
		if [ "$(jsonfilter -i "$STATE/status.json" -e '@.runtime_ready')" = true ]; then
			[ "$(jsonfilter -i "$STATE/status.json" -e '@.failure_policy')" = "$POLICY" ] || return 1
			[ "$POLICY" != block ] || [ "$(jsonfilter -i "$STATE/status.json" -e '@.lan_guard_installed')" = true ] || return 1
			[ "$(config_hash)" = "$ORIGINAL_HASH" ] || return 1
			return 0
		fi
		attempt=$((attempt + 1))
		sleep 1
	done
	return 1
}

phase() { printf '%s\n' "$1" > "$STATE/phase.new" && mv "$STATE/phase.new" "$STATE/phase"; }
result() { cat "$STATE/result" 2>/dev/null || printf pending; }
pending() { [ "$(result)" = pending ]; }
# UTC can jump on routers during NTP sync. The deadline uses uptime.
uptime_seconds() { awk -F. 'NR==1 {print $1}' /proc/uptime; }
before_deadline() {
	[ "$(cat "$STATE/boot-id")" = "$(cat /proc/sys/kernel/random/boot_id)" ] &&
		[ "$(uptime_seconds)" -lt "$(cat "$STATE/deadline")" ]
}
stamp() { awk '{print $22}' "/proc/$1/stat" 2>/dev/null; }

load_state() {
	[ -f "$CURRENT" ] && [ ! -L "$CURRENT" ] || fail 'No saved update session.'
	STATE="$(cat "$CURRENT")"
	case "$STATE" in /root/taran-github.??????) ;; *) fail 'Invalid session path.' ;; esac
	[ "$(readlink -f "$STATE")" = "$STATE" ] && [ -d "$STATE" ] && [ ! -L "$STATE" ] || fail 'Invalid session directory.'
	[ -f "$STATE/installer.sh" ] && [ -f "$STATE/taran.uci" ] && [ -f "$STATE/passwall2.uci" ] && [ -f "$STATE/deadline" ] || fail 'Incomplete backup.'
	case "$MODE:$0" in
		__*:*|*:/root/taran-github.??????/installer.sh)
			[ "$0" = "$STATE/installer.sh" ] || fail 'This installer copy does not belong to the current session.' ;;
	esac
}

release_lock() {
	[ "$(cat "$LOCK/state" 2>/dev/null)" = "$STATE" ] || return 0
	rm -f "$LOCK/state" "$LOCK/pid"
	rmdir "$LOCK" 2>/dev/null || :
}

remove_hook() {
	# Refuse to remove a hook belonging to another transaction.
	if [ ! -L "$HOOK" ] && [ -f "$HOOK" ] && grep -Fq "$STATE/installer.sh" "$HOOK"; then
		"$HOOK" disable >> "$STATE/install.log" 2>&1 || :
		rm -f "$HOOK"
	fi
}

arm_hook() {
	if [ -e "$HOOK" ] || [ -L "$HOOK" ]; then
		[ -f "$HOOK" ] && [ ! -L "$HOOK" ] && grep -Fq "$STATE/installer.sh" "$HOOK" || return 1
		return 0
	fi
	cat > "$HOOK" <<HOOK_BODY
#!/bin/sh /etc/rc.common
START=94
boot() { /bin/sh '$STATE/installer.sh' __boot >> '$STATE/guardian.log' 2>&1; }
start() { boot; }
HOOK_BODY
	chmod 755 "$HOOK" && "$HOOK" enable
}

session_alive() {
	local pid saved
	[ -s "$STATE/$1.pid" ] && read -r pid saved < "$STATE/$1.pid" 2>/dev/null || return 1
	[ -n "$saved" ] && [ "$(stamp "$pid")" = "$saved" ] || return 1
	[ "$(awk '{print $3}' "/proc/$pid/stat" 2>/dev/null)" != Z ] || return 1
	tr '\000' '\n' < "/proc/$pid/cmdline" | grep -Fxq "$STATE/installer.sh" && kill -0 "$pid" 2>/dev/null
}

stop_child() {
	local child="$1" child_stamp="$2" group n
	[ -n "$child_stamp" ] && [ "$(stamp "$child")" = "$child_stamp" ] || return 0
	group="$(awk '{print $5}' "/proc/$child/stat" 2>/dev/null)"
	[ "$group" = "$child" ] || return 0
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
	[ "$(cat "$STATE/boot-id")" = "$(cat /proc/sys/kernel/random/boot_id)" ] || return 0
	if session_alive worker; then
		read -r pid saved < "$STATE/worker.pid"
		kill -STOP "$pid" 2>/dev/null || :
		# Cover the short interval before step() publishes its PID record.
		# /proc exposes the direct child PIDs as a single space-separated list.
		# shellcheck disable=SC2013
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
	local family chain handle pid saved rules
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
		ip "$family" rule del priority 12060 lookup 20260 2>/dev/null || :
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
	# An absent object and a failed deletion both yield nonzero. Check the
	# resulting state before declaring recovery successful.
	[ ! -d /sys/class/net/taran0 ] || return 1
	rules="$(nft list tables)" || return 1
	if printf '%s\n' "$rules" | grep -Fxq 'table inet taran'; then return 1; fi
	for family in -4 -6; do
		rules="$(ip "$family" rule show)" || return 1
		if printf '%s\n' "$rules" | grep -Eq '^12060:.*lookup 20260([[:space:]]|$)'; then return 1; fi
	done
}

step() {
	local seconds="$1" kind="$2" code pid
	shift 2
	pending || return 1
	phase "$kind" || return 1
	# A separate process group lets recovery stop only this command's children.
	setsid timeout -k 5 "$seconds" "$@" >> "$STATE/install.log" 2>&1 &
	pid=$!
	printf '%s %s\n' "$pid" "$(stamp "$pid")" > "$STATE/child.pid.new"
	mv "$STATE/child.pid.new" "$STATE/child.pid"
	wait "$pid"; code=$?
	rm -f "$STATE/child.pid"
	[ "$code" -eq 0 ] && pending && session_alive guardian
}

# Guarded handover starts only with an existing, stopped Taran and live
# Passwall2. Keep the latter running throughout downloads and opkg.
passwall_running() {
	local cmd
	# All matches have the fixed /proc/<numeric PID>/cmdline form.
	# shellcheck disable=SC2013
	for cmd in $(grep -lF '/tmp/etc/passwall2/bin/' /proc/[0-9]*/cmdline 2>/dev/null); do
		tr '\000' '\n' 2>/dev/null < "$cmd" | grep -Eq '/(acl_default|global)\.json$' && return 0
	done
	return 1
}

add_profile() {
	local node="$1" type enabled
	case "$node" in ''|*[!a-zA-Z0-9_]*) INVALID_PROFILE=1; return ;; esac
	config_get type "$node" TYPE
	config_get enabled "$node" enabled 0
	if [ "$type" != node ] || [ "$enabled" != 1 ]; then INVALID_PROFILE=1; return; fi
	case " $SELECTED_NODES " in *" $node "*) ;; *) SELECTED_NODES="${SELECTED_NODES:+$SELECTED_NODES }$node" ;; esac
}

used_rule() {
	local enabled action node
	config_get enabled "$1" enabled 0; config_get action "$1" action direct
	[ "$enabled" = 1 ] && [ "$action" = proxy ] || return 0
	config_get node "$1" node
	add_profile "$node"
}

used_profiles() (
	local mode action node
	. /lib/functions.sh
	config_load taran || exit 1
	SELECTED_NODES=''; INVALID_PROFILE=0
	config_get mode global routing_mode global
	config_get action global default_action proxy
	if [ "$mode" = global ] || [ "$action" = proxy ]; then
		config_get node global active_node
		add_profile "$node"
	fi
	[ "$mode" != rules ] || config_foreach used_rule rule
	[ "$INVALID_PROFILE" = 0 ] && [ -n "$SELECTED_NODES" ] || exit 1
	printf '%s\n' "$SELECTED_NODES"
)

guard_checks() {
	local tool edits flag
	for tool in setsid timeout flock readlink ip nft ln sync cmp; do
		command -v "$tool" >/dev/null 2>&1 || fail "Missing guarded update tool: $tool"
	done
	[ -s /lib/functions.sh ] && [ -r /proc/sys/kernel/random/boot_id ] && [ -r /proc/uptime ] ||
		fail 'Guarded mode needs OpenWrt functions and a Linux boot clock.'
	setsid timeout -k 2 5 /bin/sh -c 'exit 0' >/dev/null 2>&1 || fail 'Guarded mode needs setsid and timeout with -k.'
	[ -f /etc/config/passwall2 ] && [ ! -L /etc/config/passwall2 ] && [ -x /etc/init.d/passwall2 ] ||
		fail 'Guarded mode requires Passwall2. Use ordinary install to preserve Taran state.'
	edits="$(uci changes passwall2)" || fail 'Cannot inspect Passwall2 edits.'
	[ -z "$edits" ] || fail 'Commit or discard pending Passwall2 edits first.'
	[ "$(uci -q get 'passwall2.@global[0].enabled')" = 1 ] && passwall_running ||
		fail 'Passwall2 must already be enabled and running with a global profile.'
	installed taran-core && [ "$(uci -q get taran.global)" = taran ] && [ "$(uci -q get taran.global.enabled)" = 0 ] &&
		[ ! -e /var/run/taran/ready ] && [ ! -d /sys/class/net/taran0 ] ||
		fail 'Guarded mode requires an installed, disabled Taran with a saved configuration.'
	used_profiles >/dev/null || fail 'Select a ready Taran profile for LAN or an enabled proxy rule first.'
	for flag in flow_offloading flow_offloading_hw; do
		[ "$(uci -q get "firewall.@defaults[0].$flag")" != 1 ] || fail 'Disable flow offloading before guarded handover.'
	done
}

clear_probe() {
	local path pid saved
	[ -f "$STATE/probe-path" ] || return 0
	path="$(cat "$STATE/probe-path")"
	case "$path" in /tmp/taran-probe.??????)
		# timeout or SIGKILL may have bypassed the probe's EXIT trap.
		if [ -s "$STATE/probe.pid" ] && read -r pid saved < "$STATE/probe.pid" &&
			[ -n "$saved" ] && [ "$(stamp "$pid")" = "$saved" ] &&
			tr '\000' '\n' < "/proc/$pid/cmdline" | grep -Fxq "$path/probe.json"; then
			kill -TERM "$pid" 2>/dev/null || :
			sleep 1
			[ "$(stamp "$pid")" != "$saved" ] || kill -KILL "$pid" 2>/dev/null || :
		fi
		if [ -d "$path" ] && [ ! -L "$path" ]; then
			rm -f "$path/probe.json" && rmdir "$path" || return 1
		fi ;;
		*) return 1 ;;
	esac
	rm -f "$STATE/probe-path" "$STATE/probe.pid"
}

probe_profile() (
	local node="$1" probe_stage="${2:-before}" dns tag pid='' saved url code ok=1 protocol value index n awg_pid='' scratch
	case "$node" in ''|*[!a-zA-Z0-9_]*) return 1 ;; esac
	scratch="$(mktemp -d /tmp/taran-probe.XXXXXX)" || return 1
	printf '%s\n' "$scratch" > "$STATE/probe-path" || { rmdir "$scratch"; return 1; }
	probe_cleanup() {
		local rc=$?
		trap - EXIT INT TERM
		if [ -n "$pid" ] && [ -n "$saved" ] && [ "$(stamp "$pid")" = "$saved" ]; then
			kill -TERM "$pid" 2>/dev/null || :
			wait "$pid" 2>/dev/null || :
		fi
		if [ -n "$awg_pid" ]; then "$TARAN_AWG" cleanup >/dev/null 2>&1 || rc=1; fi
		clear_probe || rc=1
		exit "$rc"
	}
	trap probe_cleanup EXIT
	trap 'exit 1' INT TERM
	. /lib/functions.sh
	. /usr/lib/taran/awg.sh
	config_load taran || return 1
	config_get value "$node" TYPE
	[ "$value" = node ] || return 1
	config_get protocol "$node" protocol
	config_get value "$node" enabled 0
	[ "$value" = 1 ] || return 1
	case "$protocol" in vless|hysteria2|amneziawg) ;; *) return 1 ;; esac
	if [ "$protocol" = amneziawg ]; then
		[ -x "$TARAN_AWG" ] && taran_awg_needed "$node" || return 1
		index="$(taran_awg_index "$node")" || return 1
		if [ "$probe_stage" = before ]; then
			config_get value "$node" awg_config
			config_get dns global bootstrap_dns 1.1.1.1
			printf '%s\n' "$value" | "$TARAN_AWG" run "$index" "$dns" >/dev/null 2>&1 &
			awg_pid=$!
			for n in $(seq 1 60); do
				kill -0 "$awg_pid" 2>/dev/null || return 1
				[ ! -f "/var/run/taran/awg-$index.ready" ] || break
				sleep 1
			done
		fi
		[ -f "/var/run/taran/awg-$index.ready" ] && "$TARAN_AWG" health || return 1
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
		json_add_array outbounds; taran_render_node "$node" || exit 1; json_close_array
		json_add_object route; json_add_string final "$tag"; json_add_string default_domain_resolver bootstrap; json_close_object
		json_dump
	) > "$scratch/probe.json" || return 1
	sing-box check -c "$scratch/probe.json" > /dev/null 2>&1 || return 1
	sing-box run -c "$scratch/probe.json" > /dev/null 2>&1 &
	pid=$!; saved="$(stamp "$pid")"
	[ -n "$saved" ] || return 1
	printf '%s %s\n' "$pid" "$saved" > "$STATE/probe.pid" || return 1
	sleep 1
	for url in https://www.gstatic.com/generate_204 https://cp.cloudflare.com/generate_204; do
		[ "$(stamp "$pid")" = "$saved" ] && kill -0 "$pid" 2>/dev/null || { ok=0; break; }
		code="$(curl -q --silent --show-error --fail --proxy socks5h://127.0.0.1:10809 --noproxy '' \
			--proto '=https' --connect-timeout 8 --max-time 15 --output /dev/null --write-out '%{http_code}' "$url" 2>/dev/null)" || { ok=0; break; }
		[ "$code" = 204 ] && kill -0 "$pid" 2>/dev/null || { ok=0; break; }
	done
	[ "$ok" = 1 ]
)

runtime_ok() {
	# Worker, watchdog and confirm may run concurrently. Keep each snapshot
	# private so another check cannot truncate it between the two JSON reads.
	local status
	status="$(timeout -k 2 8 /usr/sbin/taran status 2>> "$STATE/install.log")" || return 1
	[ "$(printf '%s\n' "$status" | jsonfilter -e '@.runtime_ready')" = true ] &&
		[ "$(printf '%s\n' "$status" | jsonfilter -e '@.enabled_requested')" = true ]
}

config_hash() {
	local hash
	hash="$(sha256sum /etc/config/taran)" || return 1
	printf '%s\n' "${hash%% *}"
}

check_snapshot() {
	local edits
	edits="$(uci changes taran)" && [ -z "$edits" ] &&
		[ "$(config_hash)" = "$(cat "$STATE/checked-config")" ] && ! passwall_running
}

probe_all() {
	local node
	for node in $USED; do
		step 110 "checking-profiles-$1" /bin/sh "$STATE/installer.sh" __probe "$node" "$1" || return 1
		case "$1" in before|live) printf '%s\n' "$node" >> "$STATE/profiles-$1" || return 1 ;; esac
	done
}

worker_failed() {
	pending || return 0
	touch "$STATE/failure"
	# The worker may be the last process left if the original guard was killed.
	# Let a fresh process recover, as recovery terminates the worker itself.
	if ! session_alive guardian; then
		(trap '' HUP; exec /bin/sh "$STATE/installer.sh" __watchdog) </dev/null >> "$STATE/guardian.log" 2>&1 &
	fi
}

worker() {
	local USED n=0 previous next stage
	trap '' HUP
	trap worker_failed EXIT
	while [ ! -f "$STATE/go" ]; do pending || return 1; sleep 1; done
	previous="$(config_hash)" || return 1
	USED="$(used_profiles)" || return 1
	step 30 validating /usr/sbin/taran validate || return 1
	guard_checks
	[ "$previous" = "$(config_hash)" ] && pending && before_deadline && session_alive guardian || return 1
	touch "$STATE/switch-started" || return 1
	step 65 stopping-passwall2 /etc/init.d/passwall2 stop || return 1
	! passwall_running || return 1
	probe_all before || return 1
	[ "$previous" = "$(config_hash)" ] || return 1
	# taran start invokes prepare through procd, including DNS and SRS validation.
	step 600 starting-taran /usr/sbin/taran start || return 1
	phase waiting-for-runtime || return 1
	while ! runtime_ok; do
		pending && before_deadline && session_alive guardian || return 1
		n=$((n + 1)); [ "$n" -lt 75 ] || return 1; sleep 1
	done
	config_hash > "$STATE/checked-config" || return 1
	[ "$USED" = "$(used_profiles)" ] && check_snapshot || return 1
	# Reuse live AWG interfaces. Never clean them while the LAN is using them.
	probe_all live || return 1
	runtime_ok && check_snapshot && pending && before_deadline || return 1
	phase awaiting-lan-confirmation && touch "$STATE/health.ok" || return 1
	# A ready process can lose upstream connectivity. Keep the worker alive
	# to serialize probes, including one final pass after explicit confirmation.
	next=$(( $(uptime_seconds) + 45 ))
	while pending && before_deadline; do
		sleep 1
		session_alive guardian || return 1
		if [ -f "$STATE/confirm-request" ]; then stage=confirm
		elif [ "$(uptime_seconds)" -ge "$next" ]; then stage=monitor
		else continue
		fi
		probe_all "$stage" && runtime_ok && check_snapshot && before_deadline || return 1
		if [ "$stage" = confirm ]; then
			ln "$STATE/commit-choice" "$STATE/result" 2>/dev/null || return 1
			phase committed
			sync
			finish_guard
			break
		fi
		phase awaiting-lan-confirmation || return 1
		next=$(( $(uptime_seconds) + 45 ))
	done
	if pending; then return 1; fi
	trap - EXIT
}

restart_passwall() {
	local n=0
	timeout -k 5 90 /etc/init.d/passwall2 restart >> "$STATE/install.log" 2>&1 9>&- || return 1
	while ! passwall_running; do
		n=$((n + 1)); [ "$n" -lt 15 ] || return 1; sleep 1
	done
}

finish_guard() {
	remove_hook
	release_lock
}

recover() (
	local reason="$1" ok=1
	# Only one of confirm/rollback can link its choice, even across SSH sessions.
	ln "$STATE/rollback-choice" "$STATE/result" 2>/dev/null || :
	case "$(result)" in
		rolled-back) finish_guard; return 0 ;;
		committed) [ "$reason" != manual ]; return ;;
		rolling-back) ;;
		*) return 1 ;;
	esac
	exec 9>"$STATE/recovery.lock"
	flock -n 9 || { say 'Recovery already in progress.'; return 1; }
	[ "$(result)" = rolling-back ] || return 0
	[ -s "$STATE/rollback-reason" ] || printf '%s\n' "$reason" > "$STATE/rollback-reason"
	phase rolling-back
	stop_transaction || return 1
	clear_probe || ok=0
	# Validation can fail before any service change. Do not interrupt a live
	# Passwall2 if the switch was never attempted.
	if [ ! -f "$STATE/switch-started" ] && passwall_running; then
		printf 'rolled-back\n' > "$STATE/result.new" && mv "$STATE/result.new" "$STATE/result" || return 1
		phase passwall2-unchanged
		finish_guard
		return 0
	fi
	# A failed restore or broken CLI must not prevent releasing the LAN.
	restore_disabled >> "$STATE/install.log" 2>&1 || ok=0
	timeout -k 5 35 /usr/sbin/taran stop >> "$STATE/install.log" 2>&1 9>&- || :
	network_cleanup >> "$STATE/install.log" 2>&1 9>&- || ok=0
	# Passwall2 is only stopped, never disabled. Restore the snapshot if needed.
	if ! cmp -s "$STATE/passwall2.uci" /etc/config/passwall2; then
		restore_config passwall2 || ok=0
	fi
	if [ ! -f "$STATE/restarted" ] || ! passwall_running; then
		restart_passwall || { phase passwall2-restart-failed; return 1; }
		touch "$STATE/restarted"
	fi
	[ "$ok" = 1 ] || { phase cleanup-incomplete; return 1; }
	printf 'rolled-back\n' > "$STATE/result.new" && mv "$STATE/result.new" "$STATE/result" || return 1
	phase rolled-back
	sync
	finish_guard
	say "ROLLED BACK: Taran disabled, Passwall2 process detected. Backup: $STATE"
)

watchdog() {
	local reason
	trap '' HUP
	touch "$STATE/guardian.ready" || return 1
	while [ -d "$STATE" ]; do
		case "$(result)" in committed|rolled-back) finish_guard; return 0 ;; esac
		reason=''
		if [ "$(result)" = rolling-back ]; then reason=retry
		elif ! before_deadline; then reason=confirmation-timeout
		elif [ -f "$STATE/failure" ]; then reason="failed-$(cat "$STATE/phase")"
		elif [ -f "$STATE/go" ] && ! session_alive worker; then reason=worker-disappeared
		elif [ -f "$STATE/health.ok" ]; then
			runtime_ok && check_snapshot || reason='runtime-or-config-changed'
		fi
		if [ -n "$reason" ]; then
			recover "$reason" && return 0
			sleep 5
		else
			sleep 2
		fi
	done
}

start_guard() {
	local pid n=0
	phase arming || fail 'Cannot record guard phase.'
	cat /proc/sys/kernel/random/boot_id > "$STATE/boot-id" &&
		printf '%s\n' "$(( $(uptime_seconds) + LIMIT ))" > "$STATE/deadline" &&
		printf 'rolling-back\n' > "$STATE/rollback-choice" &&
		printf 'committed\n' > "$STATE/commit-choice" &&
		printf '%s\n' "$STATE" > "$LOCK/state" &&
		printf '%s\n' "$STATE" > "$CURRENT.new" && mv "$CURRENT.new" "$CURRENT" ||
		fail 'Cannot save guard state.'
	# opkg has completed while Passwall2 was still running. From now on the
	# protected session (not the SSH client) owns the lock and the deadline.
	# Confirm that this filesystem supports the atomic choice used for rollback.
	ln "$STATE/rollback-choice" "$STATE/link-test" && rm -f "$STATE/link-test" || fail 'Cannot arm atomic recovery.'
	rm -f "$STATE/result" || fail 'Cannot arm transaction.'
	arm_hook || { printf 'not-started\n' > "$STATE/result"; remove_hook; fail 'Cannot enable boot recovery; Passwall2 not stopped.'; }
	sync
	(trap '' HUP; exec /bin/sh "$STATE/installer.sh" __watchdog) </dev/null >> "$STATE/guardian.log" 2>&1 &
	pid=$!
	printf '%s %s\n' "$pid" "$(stamp "$pid")" > "$STATE/guardian.pid"
	while [ ! -f "$STATE/guardian.ready" ]; do
		kill -0 "$pid" 2>/dev/null || { printf 'not-started\n' > "$STATE/result"; remove_hook; fail 'Guardian startup failed.'; }
		n=$((n + 1)); [ "$n" -lt 10 ] || fail 'Guardian startup timeout; inspect recovery status.'
		sleep 1
	done
	LOCKED=0
	(trap '' HUP; exec /bin/sh "$STATE/installer.sh" __worker) </dev/null >> "$STATE/install.log" 2>&1 &
	pid=$!
	printf '%s %s\n' "$pid" "$(stamp "$pid")" > "$STATE/worker.pid" &&
		touch "$STATE/go" || { touch "$STATE/failure"; fail 'Cannot start guarded handover.'; }
	say "GUARDED: $LIMIT seconds for checks and LAN confirmation. Backup/logs: $STATE"
	say "Status: sh $STATE/installer.sh status"
	say "Only after awaiting-lan-confirmation and testing Internet + DNS from LAN: sh $STATE/installer.sh confirm"
	say "Immediate recovery before confirmation: sh $STATE/installer.sh rollback"
}

guard_command() {
	load_state
	case "$MODE" in
		status)
			say "Session: $STATE"; say "Result: $(result)"
			say "Phase: $(cat "$STATE/phase")"
			if pending; then say "Seconds left: $(( $(cat "$STATE/deadline") - $(uptime_seconds) ))"; fi
			if [ -s "$STATE/rollback-reason" ]; then say "Recovery reason: $(cat "$STATE/rollback-reason")"; fi ;;
		confirm)
			[ -f "$STATE/health.ok" ] && pending && before_deadline || fail 'Not ready for confirmation or deadline expired.'
			runtime_ok && check_snapshot && before_deadline || fail 'Runtime or configuration changed; recovery remains armed.'
			touch "$STATE/confirm-request" || fail 'Cannot request final checks.'
			say 'Rechecking HTTPS through each profile before committing...'
			while pending && before_deadline; do sleep 1; done
			[ "$(result)" = committed ] || fail 'Not confirmed. Check recovery status.'
			finish_guard
			say 'CONFIRMED. Taran is active until reboot; Taran autostart is off. Passwall2 boot settings unchanged.' ;;
		rollback) recover manual || fail 'Recovery incomplete or already committed. Check status and logs.' ;;
		__boot)
			case "$(result)" in committed|rolled-back) finish_guard ;; *)
				recover reboot-before-confirmation || {
					(trap '' HUP; exec /bin/sh "$STATE/installer.sh" __watchdog) </dev/null >> "$STATE/guardian.log" 2>&1 &
				} ;;
			esac ;;
		__watchdog) watchdog ;;
		__worker) worker ;;
		__probe) pending && probe_profile "$1" "$2" ;;
	esac
}

[ "$(id -u)" = 0 ] || fail 'Run as root on the router.'
case "$MODE" in
	check|install) ;;
	*) trap - EXIT; guard_command "$@"; exit $? ;;
esac
for tool in ubus uci jsonfilter sha256sum tar stat df awk sed grep mktemp; do
	command -v "$tool" >/dev/null 2>&1 || fail "Required command missing: $tool. Nothing installed."
done
board_json="$(ubus call system board)" || fail 'Cannot identify the router.'
board="$(printf '%s' "$board_json" | jsonfilter -e '@.board_name')"
firmware="$(printf '%s' "$board_json" | jsonfilter -e '@.release.version')"
target="$(printf '%s' "$board_json" | jsonfilter -e '@.release.target')"
case "$board" in
	friendlyarm,nanopi-r6s|friendlyelec,nanopi-r6s) TARGET=r6s; APK_ARCH=aarch64_generic ;;
	glinet,gl-mt6000) TARGET=mt6000; APK_ARCH=aarch64_cortex-a53 ;;
	*) fail 'Supported devices: NanoPi R6S and GL-MT6000.' ;;
esac
[ "$(uname -m)" = aarch64 ] || fail 'Expected aarch64 CPU/userspace.'
series="${firmware%.*}"
printf '%s\n' "$firmware" | grep -Eq '^(24\.10|25\.12)\.[0-9]+$' || fail 'Supported firmware: 24.10.x (opkg) and 25.12.x (apk).'
if [ "$series" = 25.12 ]; then
	FORMAT=apk
	[ -z "$OFFLINE" ] || [ -n "$APK_SHA256" ] || fail 'Use the matching OpenWrt 25.12 APK ZIP and its installer with --offline DIR.'
	command -v apk >/dev/null 2>&1 || fail 'OpenWrt 25.12 requires apk.'
	# --print-arch reports apk-tools' compile-time default, which may
	# be just aarch64. Also verify the actual target-specific libc package.
	case "$(apk --print-arch)" in "$APK_ARCH"|aarch64) ;; *) fail 'Unexpected APK architecture.' ;; esac
	installed_arch="$(apk --no-network --repositories-file /dev/null list --installed libc 2>/dev/null |
		awk '$1 ~ /^libc-[0-9]/ {print $2; exit}')"
	[ "$installed_arch" = "$APK_ARCH" ] || fail 'Installed libc does not match this APK target.'
	[ "$board" != friendlyelec,nanopi-r6s ] || board=friendlyarm,nanopi-r6s
else
	[ -z "$APK_SHA256" ] || fail 'This APK bundle requires OpenWrt 25.12.x.'
	command -v opkg >/dev/null 2>&1 || fail 'OpenWrt 24.10 requires opkg.'
	[ "$board" != friendlyarm,nanopi-r6s ] || board=friendlyelec,nanopi-r6s
fi
case "$TARGET:$target" in r6s:rockchip/armv8|mt6000:mediatek/filogic) ;; *) fail 'Board and target platform do not match.' ;; esac
[ ! -e "$HOOK" ] && [ ! -L "$HOOK" ] || fail 'Finish the pending safe-update recovery first.'
for guard in /var/lock/taran-update-* /var/lock/taran-install-mt6000; do
	[ ! -d "$guard" ] || fail 'Another Taran installer/update lock exists; inspect that transaction first.'
done
if [ "$GUARDED" = 1 ]; then pending_checks; guard_checks; fi
if [ "$FORMAT" = apk ]; then
	ARCHITECTURES="$(printf 'arch noarch 1\narch %s 10\n' "$APK_ARCH")"
else
	ARCHITECTURES="$(opkg print-architecture)" || fail 'Cannot read package architectures.'
	printf '%s\n' "$ARCHITECTURES" | awk -v arch="$APK_ARCH" '$2==arch {ok=1} END {exit !ok}' || fail 'Unsupported package architecture.'
fi
runtime=0
if command -v sing-box >/dev/null 2>&1; then
	sing-box version | grep -Eq '^sing-box version 1\.(13|14)\.[0-9]+$' || fail 'Existing sing-box must be 1.13.x or 1.14.x; it will not be replaced automatically.'
else
	installed sing-box && fail 'sing-box package is installed but its executable is missing; repair it first.'
	runtime=1
fi
for name in libc uci jshn rpcd firewall4 ca-bundle uclient-fetch luci-base; do
	installed "$name" || fail "Missing dependency: $name. Install it from your firmware feeds first; then rerun."
done
require_free /tmp 8192
require_free /root 32768
if [ "$runtime" = 1 ]; then require_free /tmp 40960; require_free /root 163840; fi
memory="$(awk '/^MemAvailable:/ {print $2}' /proc/meminfo)"
case "$memory" in ''|*[!0-9]*) fail 'Cannot check available RAM.' ;; esac
[ "$memory" -ge 65536 ] || fail 'Need at least 64 MiB available RAM.'
say "Device: $board | $target | OpenWrt $firmware | kernel $(uname -r)"
mkdir "$LOCK" 2>/dev/null || fail 'Another GitHub installation is active; inspect its lock before retrying.'
LOCKED=1; printf '%s\n' "$$" > "$LOCK/pid"
WORK="$(mktemp -d /tmp/taran-github.XXXXXX)" || fail 'Cannot create download directory.'
has_tun() { [ -c /dev/net/tun ] && [ -d /sys/class/misc/tun ]; }
if [ "$WITH_DEPS" = 1 ]; then
	set --
	command -v curl >/dev/null 2>&1 || set -- "$@" curl
	installed ip-full || set -- "$@" ip-full
	if ! has_tun; then
		installed kmod-tun && fail 'TUN unavailable despite installed kmod-tun. Check the running kernel.'
		case "$(version kernel)" in
			"$(uname -r)"|"$(uname -r)"[-~]*) set -- "$@" kmod-tun ;;
			*) fail 'Kernel package and running kernel differ. Cannot safely add kmod-tun.' ;;
		esac
	fi
	if [ "$#" -gt 0 ]; then
		pending_checks
		update_checks
		say "Checking firmware dependencies: $*"
		if [ "$FORMAT" = apk ]; then
			apk update && apk add --simulate "$@" > "$WORK/deps.log" 2>&1 || fail 'APK dependency check failed.'
		else
			opkg update && opkg --noaction install "$@" > "$WORK/deps.log" 2>&1 || fail 'IPK dependency check failed.'
		fi
		if grep -Ei 'upgrading|downgrading|purging|removing|replacing|installing kernel([ (]|$)' "$WORK/deps.log" >/dev/null; then
			fail 'Dependency transaction would replace installed packages. Review firmware feeds manually.'
		fi
		pending_checks
		if [ "$FORMAT" = apk ]; then apk add "$@"; else opkg install "$@"; fi || fail 'Failed to add firmware dependencies.'
	fi
fi
has_tun || fail 'TUN is unavailable. Check firmware and kmod-tun.'
installed ip-full || fail 'Missing dependency: ip-full.'
if [ -z "$OFFLINE" ] || [ "$GUARDED" = 1 ]; then
	command -v curl >/dev/null 2>&1 || fail 'curl required for GitHub or guarded probes.'
fi
say "TUN available. Package format: $FORMAT."
if [ -n "$OFFLINE" ]; then
	SCHEMA=1
	OFFLINE="$(CDPATH='' cd -P -- "$OFFLINE" 2>/dev/null && pwd -P)" || fail 'Cannot open local package directory.'
	if [ "$FORMAT" = apk ]; then
		OFFLINE_SHA256="$APK_SHA256"
		copy_local install.json manifest.json "$APK_SIZE"
	else
		copy_local install.json manifest.json 2301
	fi
	[ "$(sha256sum "$WORK/manifest.json" | awk '{print $1}')" = "$OFFLINE_SHA256" ] ||
		fail 'Local manifest SHA256 mismatch.'
else
	SCHEMA=2
	[ "$FORMAT" != apk ] || PREFIX="@.apk.$TARGET"
	: > "$WORK/auth.conf"
	[ -z "$TOKEN_FILE" ] || auth
	manifest_url="$API/contents/tools/releases/install.json?ref=main"
	if ! fetch application/vnd.github.raw+json "$manifest_url" "$WORK/manifest.json" 65536; then
		case "$HTTP:$TOKEN_FILE" in 401:|404:) auth ;; *) fail "Cannot read installation manifest (HTTP $HTTP). Check network, clock and GitHub access." ;; esac
		fetch application/vnd.github.raw+json "$manifest_url" "$WORK/manifest.json" 65536 || fail "GitHub access failed (HTTP $HTTP). Token needs Contents: read for GitSid2k/Taran."
	fi
fi
[ "$(jget '@.schema')" = "$SCHEMA" ] && [ "$(jget '@.repository')" = GitSid2k/Taran ] || fail 'Unsupported installation manifest; download a current installer.'
CHANNEL_VERSION="$(jget '@.version')"
valid_version "$CHANNEL_VERSION-r1" || fail 'Invalid channel version in manifest.'
compare_version "$CHANNEL_VERSION-r1" '>=' '0.6.1-r1' || fail 'Channel predates Taran 0.6.1. Wait for publication or use the matching offline bundle.'
for id in core luci; do
	case "$(pkg "$id" version)" in "$CHANNEL_VERSION"-r*) ;; *) fail 'Channel and package versions do not match.' ;; esac
done
[ "$(jget "$PREFIX.targets.$TARGET.board")" = "$board" ] && [ "$(jget "$PREFIX.targets.$TARGET.target")" = "$target" ] &&
	[ "$(jget "$PREFIX.targets.$TARGET.firmware_series")" = "$series" ] || fail 'Manifest does not support this device/firmware.'
AWG="$(jget "$PREFIX.targets.$TARGET.awg")"
case "$TARGET:$AWG" in r6s:awg_r6s|mt6000:awg_mt6000) ;; *) fail 'Unsupported AWG package mapping.' ;; esac
if [ -n "$OFFLINE" ]; then
	[ -f "$OFFLINE/$(pkg "$AWG" file)" ] || fail 'Wrong or incomplete offline bundle for this board.'
fi
SELECTED="core $AWG luci"
if [ "$runtime" = 1 ]; then
	if [ "$FORMAT:$TARGET" = ipk:r6s ]; then SELECTED="$SELECTED runtime_r6s"; else SELECTED="$SELECTED runtime"; fi
fi
CHANGED=''
for id in $SELECTED; do
	metadata "$id"
	if [ "$FORMAT" = ipk ]; then case "$id:$ARCH" in
		core:all|luci:all|awg_r6s:aarch64_generic|awg_mt6000:aarch64_cortex-a53|runtime:aarch64_cortex-a53|runtime_r6s:aarch64_generic) ;;
		*) fail 'Package architecture does not match the device mapping.' ;;
	esac; fi
	current="$(version "$NAME")"
	if [ "$FORMAT" = apk ] && installed "$NAME"; then
		valid_version "$current" || fail "Cannot read installed version for $NAME."
	fi
	[ -z "$current" ] || ! compare_version "$current" '>' "$VERSION" || fail "Refusing to downgrade $NAME from $current to $VERSION."
	say "$NAME: ${current:-not installed} -> $VERSION ($ARCH)"
	if [ "$FORCE" = 1 ] || ! installed "$NAME" || [ "$current" != "$VERSION" ]; then CHANGED="$CHANGED $id"; fi
done
if [ -z "$CHANGED" ] && [ "$GUARDED" = 0 ]; then
	say 'UP TO DATE. Profiles, flags and running connections were not changed.'
	exit 0
fi
pending_checks
update_checks
if [ "$RESUME" = 1 ]; then
	say 'UPDATE: Installing will restart Taran after package verification. LAN may use the ISP directly during replacement, even with block selected.'
fi
set --
for id in $CHANGED; do download_package "$id"; set -- "$@" "$WORK/$FILE"; done
rm -f "$WORK/auth.conf"
if [ "$FORCE" = 1 ]; then set -- --force-reinstall "$@"; fi
if [ -n "$CHANGED" ]; then
	package_install check "$@" > "$WORK/preflight.log" 2>&1 || fail "$FORMAT preflight failed. Nothing installed; check firmware dependencies."
else
	say 'Packages already current; guarded handover does not require reinstallation.'
	: > "$WORK/preflight.log"
fi
if [ "$GUARDED" = 1 ]; then
	guard_checks
	say 'Guard prerequisites checked. Live VPN probes and switching run only with install --guarded.'
fi
if [ "$MODE" = check ]; then say 'CHECK PASSED: hardware, dependencies and any required downloads. Nothing installed.'; exit 0; fi
# Repeat checks after downloads; no configuration was changed during fetching.
pending_checks
update_checks
STATE="$(mktemp -d /root/taran-github.XXXXXX)" || fail 'Cannot create persistent backup directory.'
cp "$0" "$STATE/installer.sh" && cp "$WORK/manifest.json" "$STATE/manifest.json" &&
	cp "$WORK/preflight.log" "$STATE/preflight.log" || fail 'Cannot save installation records.'
for name in taran passwall2; do
	[ ! -f "/etc/config/$name" ] || cp -p "/etc/config/$name" "$STATE/$name.uci" || fail 'Cannot back up profiles.'
	[ ! -f "$STATE/$name.uci" ] || chmod 600 "$STATE/$name.uci" || fail 'Cannot protect backup.'
done
for id in $SELECTED; do metadata "$id"; printf '%s %s\n' "$NAME" "$(version "$NAME")"; done > "$STATE/versions-before.txt"
if [ "$UPGRADE" = 1 ]; then
	pending_checks
	saved="$(sha256sum "$STATE/taran.uci")" || fail 'Cannot verify saved Taran configuration.'
	[ "${saved%% *}" = "$ORIGINAL_HASH" ] && [ "$(config_hash)" = "$ORIGINAL_HASH" ] ||
		fail 'Taran configuration changed. Retry the update.'
fi
trap '' HUP PIPE
MUTATING=1
printf 'installing\n' > "$STATE/result"
say "Installing with Taran disabled. Backup/logs: $STATE"
if [ -f /etc/config/taran ]; then
	[ "$UPGRADE" = 1 ] || safe_defaults || fail 'Cannot disable Taran before installation.'
	if [ -x /usr/sbin/taran ]; then /usr/sbin/taran stop >> "$STATE/install.log" 2>&1 || fail 'Cannot stop Taran safely.'; fi
fi
if [ -n "$CHANGED" ]; then
	package_install install "$@" >> "$STATE/install.log" 2>&1 || fail 'Package installation failed.'
fi
for id in $SELECTED; do
	metadata "$id"
	installed "$NAME" && [ "$(version "$NAME")" = "$VERSION" ] || fail "Installed version check failed: $NAME"
done
sing-box version | grep -Eq '^sing-box version 1\.(13|14)\.[0-9]+$' || fail 'sing-box cannot run after installation.'
/usr/libexec/taran-amneziawg-go version > "$STATE/awg-version.txt" 2>&1 || fail 'AWG executable cannot run.'
if [ "$UPGRADE" = 1 ]; then
	restore_config taran && [ "$(config_hash)" = "$ORIGINAL_HASH" ] || fail 'Cannot restore the original Taran configuration.'
else
	restore_disabled || fail 'Cannot restore saved profiles in the disabled state.'
fi
if [ "$RESUME" = 1 ]; then
	# Once the original file is restored and packages verified, do not call
	# stop on a failed restart: it clears enabled and any active LAN guard.
	printf 'restart-failed\n' > "$STATE/result"
	MUTATING=0
	say "Resuming Taran with the saved settings. Backup/logs: $STATE"
	resume_taran || fail 'Cannot confirm Taran startup or protection. Settings retained. Check taran status and LAN access. Traffic may be blocked or direct.'
	printf 'installed-running\n' > "$STATE/result"
else
	/usr/sbin/taran status > "$STATE/status.json" 2>&1 || fail 'Taran diagnostics failed.'
	[ "$(jsonfilter -i "$STATE/status.json" -e '@.enabled_requested')" = false ] &&
		[ "$(jsonfilter -i "$STATE/status.json" -e '@.runtime_ready')" = false ] || fail 'Taran was not disabled.'
	printf 'installed-disabled\n' > "$STATE/result"
fi
MUTATING=0
/etc/init.d/rpcd reload >> "$STATE/install.log" 2>&1 || say 'Reload rpcd manually if LuCI reports an RPC error.'
if [ "$GUARDED" = 1 ]; then
	pending_checks
	guard_checks
	start_guard
	exit 0
fi
if [ "$UPGRADE" = 1 ]; then
	if [ "$RESUME" = 1 ]; then
		say "INSTALLED: Taran $CHANNEL_VERSION resumed. Verify Internet and DNS from LAN."
	else
		say "INSTALLED: Taran $CHANNEL_VERSION remains disabled."
	fi
	say 'Profiles, rules, autostart and failure policy preserved.'
else
	say "INSTALLED: Taran $CHANNEL_VERSION. Taran and autostart are off, failure policy is direct."
	say 'Check profiles, turn off other VPNs, then enable Taran and Save & Apply.'
fi
say "Backup/logs: $STATE"
say 'Sign out of LuCI, sign in and refresh.'
