#!/bin/sh
# Taran GitHub installer v1. No firmware/kernel updates or automatic VPN switch.
set +x
PATH=/usr/sbin:/usr/bin:/sbin:/bin
LC_ALL=C
export PATH LC_ALL
umask 077
API=https://api.github.com/repos/GitSid2k/Taran
LOCK=/var/lock/taran-github-install
WORK=''; STATE=''; TOKEN_FILE=''; TTY_MODE=''; LOCKED=0; MUTATING=0; FORCE=0
MODE="${1:-check}"
[ "$#" -eq 0 ] || shift
say() { printf '%s\n' "$*"; }
fail() { say "ERROR: $*" >&2; exit 1; }
usage() { say "Usage: sh $0 check|install [--token-file FILE] [--reinstall]"; }
case "$MODE" in check|install) ;; *) usage; exit 2 ;; esac
while [ "$#" -gt 0 ]; do
	case "$1" in
		--token-file) [ "$#" -ge 2 ] || { usage; exit 2; }; TOKEN_FILE="$2"; shift 2 ;;
		--reinstall) FORCE=1; shift ;;
		*) usage; exit 2 ;;
	esac
done

installed() { opkg status "$1" 2>/dev/null | grep -q '^Status: install .* installed$'; }
version() { opkg status "$1" 2>/dev/null | awk '/^Version: / {print $2; exit}'; }
valid_version() {
	case "$1" in ''|*[!0-9.r-]*) return 1 ;; esac
	printf '%s\n' "$1" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+-r[0-9]+$'
}
jget() { jsonfilter -i "$WORK/manifest.json" -e "$1" 2>/dev/null; }
pkg() { jget "@.packages.$1.$2"; }
disabled() {
	[ "$(uci -q get taran.global)" = taran ] || return 1
	uci set taran.global.enabled=0 && uci set taran.global.autostart=0 &&
		uci set taran.global.failure_policy=direct && uci commit taran
}
restore_profiles() {
	if [ -f "$STATE/taran.uci" ]; then
		cp "$STATE/taran.uci" /etc/config/taran.github-new &&
			chmod 600 /etc/config/taran.github-new &&
			mv /etc/config/taran.github-new /etc/config/taran || return 1
		uci -q revert taran || return 1
	fi
	disabled
}
cleanup() {
	local result=$?
	trap - EXIT
	if [ -n "$TTY_MODE" ]; then stty "$TTY_MODE" </dev/tty 2>/dev/null || :; fi
	if [ "$MUTATING" = 1 ]; then
		# Package rollback is not promised. Restore profiles in the disabled
		# state and release Taran networking, without stopping another VPN.
		restore_profiles || say "ERROR: Restore profiles manually from $STATE/taran.uci" >&2
		if [ -x /usr/sbin/taran ]; then /usr/sbin/taran stop >> "$STATE/install.log" 2>&1 || :; fi
		printf 'failed\n' > "$STATE/result"
		say "Installation failed; backup and logs: $STATE" >&2
	fi
	if [ -n "$WORK" ]; then
		# WORK is created by mktemp, never loaded from remote data or arguments.
		case "$WORK" in /tmp/taran-github.*) rm -rf "$WORK" ;; esac
	fi
	if [ "$LOCKED" = 1 ]; then rm -f "$LOCK/pid"; rmdir "$LOCK" 2>/dev/null || :; fi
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
	case "$id:$NAME" in core:taran-core|luci:luci-app-taran|awg_r6s:taran-awg|awg_mt6000:taran-awg|runtime:taran-sing-box) ;; *) fail 'Invalid package name in manifest.' ;; esac
	valid_version "$VERSION" || fail 'Invalid package version in manifest.'
	case "$ARCH" in all|aarch64_generic|aarch64_cortex-a53) ;; *) fail 'Unsupported manifest architecture.' ;; esac
	[ "$FILE" = "${NAME}_${VERSION}_${ARCH}.ipk" ] || fail 'Invalid package filename in manifest.'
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
download_package() {
	local id="$1" index=0 asset='' candidate size digest release
	metadata "$id"
	say "Downloading $FILE from $TAG..."
	release="$WORK/release-$TAG.json"
	if [ ! -s "$release" ]; then
		fetch application/vnd.github+json "$API/releases/tags/$TAG" "$release" 1048576 || fail "Cannot read release $TAG (HTTP $HTTP)."
	fi
	[ "$(jsonfilter -i "$release" -e '@.tag_name')" = "$TAG" ] &&
		[ "$(jsonfilter -i "$release" -e '@.draft')" = false ] || fail 'Unexpected or unpublished release.'
	while [ "$index" -lt 256 ]; do
		candidate="$(jsonfilter -i "$release" -e "@.assets[$index].name" 2>/dev/null)"
		[ -n "$candidate" ] || break
		if [ "$candidate" = "$FILE" ]; then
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
	[ "$(wc -c < "$WORK/$FILE" | tr -d ' ')" = "$SIZE" ] || fail 'Downloaded size mismatch.'
	[ "$(sha256sum "$WORK/$FILE" | awk '{print $1}')" = "$HASH" ] || fail 'Downloaded SHA256 mismatch. Nothing installed.'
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

[ "$(id -u)" = 0 ] || fail 'Run as root on the router.'
for tool in opkg ubus uci jsonfilter curl sha256sum tar stat df awk sed grep mktemp; do
	command -v "$tool" >/dev/null 2>&1 || fail "Required command missing: $tool. Nothing installed."
done
board_json="$(ubus call system board)" || fail 'Cannot identify the router.'
board="$(printf '%s' "$board_json" | jsonfilter -e '@.board_name')"
firmware="$(printf '%s' "$board_json" | jsonfilter -e '@.release.version')"
target="$(printf '%s' "$board_json" | jsonfilter -e '@.release.target')"
case "$board" in friendlyelec,nanopi-r6s) TARGET=r6s ;; glinet,gl-mt6000) TARGET=mt6000 ;; *) fail 'Supported devices: NanoPi R6S and GL-MT6000.' ;; esac
[ "$(uname -m)" = aarch64 ] || fail 'Expected aarch64 CPU/userspace.'
printf '%s\n' "$firmware" | grep -Eq '^24\.10\.[0-9]+$' || fail 'Only OpenWrt/FriendlyWrt 24.10.x with opkg is supported. APK firmware is not supported.'
case "$TARGET:$target" in r6s:rockchip/armv8|mt6000:mediatek/filogic) ;; *) fail 'Board and target platform do not match.' ;; esac
[ -c /dev/net/tun ] && [ -d /sys/class/misc/tun ] || fail 'TUN is unavailable. No kernel modules will be installed automatically.'
[ ! -e /etc/init.d/taran-update-recovery ] || fail 'Finish the pending safe-update recovery first.'
for guard in /var/lock/taran-update-* /var/lock/taran-install-mt6000; do
	[ ! -d "$guard" ] || fail 'Another Taran installer/update lock exists; inspect that transaction first.'
done
ARCHITECTURES="$(opkg print-architecture)" || fail 'Cannot read package architectures.'
runtime=0
if command -v sing-box >/dev/null 2>&1; then
	sing-box version | grep -Eq '^sing-box version 1\.(13|14)\.[0-9]+$' || fail 'Existing sing-box must be 1.13.x or 1.14.x; it will not be replaced automatically.'
else
	installed sing-box && fail 'sing-box package is installed but its executable is missing; repair it first.'
	runtime=1
fi
for name in libc uci jshn rpcd firewall4 ip-full ca-bundle uclient-fetch luci-base; do
	installed "$name" || fail "Missing dependency: $name. Install it from your firmware feeds first; then rerun."
done
require_free /tmp 8192
require_free /root 32768
if [ "$runtime" = 1 ]; then require_free /tmp 40960; require_free /root 163840; fi
memory="$(awk '/^MemAvailable:/ {print $2}' /proc/meminfo)"
case "$memory" in ''|*[!0-9]*) fail 'Cannot check available RAM.' ;; esac
[ "$memory" -ge 65536 ] || fail 'Need at least 64 MiB available RAM.'
say "Device: $board | $target | OpenWrt $firmware | kernel $(uname -r)"
say 'TUN available. Firmware and kernel packages will not be changed.'
mkdir "$LOCK" 2>/dev/null || fail 'Another GitHub installation is active; inspect its lock before retrying.'
LOCKED=1; printf '%s\n' "$$" > "$LOCK/pid"
WORK="$(mktemp -d /tmp/taran-github.XXXXXX)" || fail 'Cannot create download directory.'
: > "$WORK/auth.conf"
[ -z "$TOKEN_FILE" ] || auth
manifest_url="$API/contents/tools/releases/install.json?ref=main"
if ! fetch application/vnd.github.raw+json "$manifest_url" "$WORK/manifest.json" 65536; then
	case "$HTTP:$TOKEN_FILE" in 401:|404:) auth ;; *) fail "Cannot read installation manifest (HTTP $HTTP). Check network, clock and GitHub access." ;; esac
	fetch application/vnd.github.raw+json "$manifest_url" "$WORK/manifest.json" 65536 || fail "GitHub access failed (HTTP $HTTP). Token needs Contents: read for GitSid2k/Taran."
fi
[ "$(jget '@.schema')" = 1 ] && [ "$(jget '@.repository')" = GitSid2k/Taran ] || fail 'Unsupported installation manifest; download a current installer.'
CHANNEL_VERSION="$(jget '@.version')"
valid_version "$CHANNEL_VERSION-r1" || fail 'Invalid channel version in manifest.'
for id in core luci; do
	case "$(pkg "$id" version)" in "$CHANNEL_VERSION"-r*) ;; *) fail 'Channel and package versions do not match.' ;; esac
done
[ "$(jget "@.targets.$TARGET.board")" = "$board" ] && [ "$(jget "@.targets.$TARGET.target")" = "$target" ] &&
	[ "$(jget "@.targets.$TARGET.firmware_series")" = 24.10 ] || fail 'Manifest does not support this device/firmware.'
AWG="$(jget "@.targets.$TARGET.awg")"
case "$TARGET:$AWG" in r6s:awg_r6s|mt6000:awg_mt6000) ;; *) fail 'Unsupported AWG package mapping.' ;; esac
SELECTED="core $AWG luci"
[ "$runtime" = 0 ] || SELECTED="$SELECTED runtime"
CHANGED=''
for id in $SELECTED; do
	metadata "$id"
	current="$(version "$NAME")"
	[ -z "$current" ] || ! opkg compare-versions "$current" '>' "$VERSION" || fail "Refusing to downgrade $NAME from $current to $VERSION."
	say "$NAME: ${current:-not installed} -> $VERSION ($ARCH)"
	if [ "$FORCE" = 1 ] || ! installed "$NAME" || [ "$current" != "$VERSION" ]; then CHANGED="$CHANGED $id"; fi
done
if [ -z "$CHANGED" ]; then
	say 'UP TO DATE. Profiles, flags and running connections were not changed.'
	exit 0
fi
pending_checks
set --
for id in $CHANGED; do download_package "$id"; set -- "$@" "$WORK/$FILE"; done
rm -f "$WORK/auth.conf"
if [ "$FORCE" = 1 ]; then set -- --force-reinstall "$@"; fi
opkg --noaction install "$@" > "$WORK/preflight.log" 2>&1 || fail 'opkg preflight failed. Nothing installed; check firmware dependencies.'
if [ "$MODE" = check ]; then say 'CHECK PASSED: hardware, packages, SHA256, metadata and dependencies. Nothing installed.'; exit 0; fi
# Repeat checks after downloads; no configuration was changed during fetching.
pending_checks
STATE="$(mktemp -d /root/taran-github.XXXXXX)" || fail 'Cannot create persistent backup directory.'
cp "$0" "$STATE/installer.sh" && cp "$WORK/manifest.json" "$STATE/manifest.json" &&
	cp "$WORK/preflight.log" "$STATE/preflight.log" || fail 'Cannot save installation records.'
for name in taran passwall2; do
	[ ! -f "/etc/config/$name" ] || cp -p "/etc/config/$name" "$STATE/$name.uci" || fail 'Cannot back up profiles.'
	[ ! -f "$STATE/$name.uci" ] || chmod 600 "$STATE/$name.uci"
done
for id in $SELECTED; do metadata "$id"; printf '%s %s\n' "$NAME" "$(version "$NAME")"; done > "$STATE/versions-before.txt"
trap '' HUP PIPE
MUTATING=1
printf 'installing\n' > "$STATE/result"
say "Installing with Taran disabled. Backup/logs: $STATE"
if [ -f /etc/config/taran ]; then
	disabled || fail 'Cannot disable Taran before installation.'
	if [ -x /usr/sbin/taran ]; then /usr/sbin/taran stop >> "$STATE/install.log" 2>&1 || fail 'Cannot stop Taran safely.'; fi
fi
opkg install "$@" >> "$STATE/install.log" 2>&1 || fail 'Package installation failed.'
restore_profiles || fail 'Cannot restore saved profiles in the disabled state.'
for id in $SELECTED; do
	metadata "$id"
	installed "$NAME" && [ "$(version "$NAME")" = "$VERSION" ] || fail "Installed version check failed: $NAME"
done
sing-box version | grep -Eq '^sing-box version 1\.(13|14)\.[0-9]+$' || fail 'sing-box cannot run after installation.'
/usr/libexec/taran-amneziawg-go version > "$STATE/awg-version.txt" 2>&1 || fail 'AWG executable cannot run.'
/usr/sbin/taran status > "$STATE/status.json" 2>&1 || fail 'Taran diagnostics failed.'
[ "$(jsonfilter -i "$STATE/status.json" -e '@.enabled_requested')" = false ] || fail 'Taran was not disabled.'
MUTATING=0
printf 'installed-disabled\n' > "$STATE/result"
/etc/init.d/rpcd reload >> "$STATE/install.log" 2>&1 || say 'Reload rpcd manually if LuCI reports an RPC error.'
say "INSTALLED: Taran $(jget '@.version'). Profiles preserved; Taran and autostart are off, failure policy is direct."
say "Backup/logs: $STATE"
say 'Sign out of LuCI, sign in and refresh. Check profiles, turn off other VPNs, then enable Taran and Save & Apply.'
