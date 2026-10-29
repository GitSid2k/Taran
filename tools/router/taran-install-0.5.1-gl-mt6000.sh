#!/bin/sh
# Install only: never start Taran, stop another VPN, or change the WAN route.
PATH=/usr/sbin:/usr/bin:/sbin:/bin
export PATH
LC_ALL=C
export LC_ALL
umask 077
VERSION=0.5.1-r1
RUNTIME_VERSION=1.14.1-r1
LOCK=/var/lock/taran-install-mt6000
STATE=''
MODE="${1:-}"
BUNDLE="${2:-}"

say() { printf '%s\n' "$*"; }
fail() { say "ERROR: $*" >&2; exit 1; }
installed() { opkg status "$1" 2>/dev/null | grep -q '^Status: install .* installed$'; }
version() { opkg status "$1" 2>/dev/null | awk '/^Version: / {print $2; exit}'; }
disabled() {
	uci set taran.global.enabled=0 && uci set taran.global.autostart=0 &&
		uci set taran.global.failure_policy=direct && uci commit taran
}
restore_profile() {
	[ ! -f "$STATE/taran.uci" ] || { cp "$STATE/taran.uci" /etc/config/taran && chmod 600 /etc/config/taran && uci -q revert taran; } || return 1
	[ "$(uci -q get taran.global)" != taran ] || disabled
}
release_lock() {
	[ "$(cat "$LOCK/state" 2>/dev/null)" = "$STATE" ] || return 0
	rm -f "$LOCK/state"
	rmdir "$LOCK" 2>/dev/null || :
}

case "$MODE" in
	check|install) [ -n "$BUNDLE" ] || fail 'Specify the extracted package directory.' ;;
	*) say "Usage: sh $0 check|install PACKAGE_DIRECTORY"; exit 2 ;;
esac
[ "$(id -u)" = 0 ] || fail 'Run as root on the router.'
for tool in opkg uci ubus jsonfilter sha256sum readlink; do
	command -v "$tool" >/dev/null 2>&1 || fail "Required command missing: $tool. Nothing changed."
done
board="$(ubus call system board)" || fail 'Cannot identify router.'
[ "$(printf '%s' "$board" | jsonfilter -e '@.board_name')" = glinet,gl-mt6000 ] || fail 'Only GL.iNet GL-MT6000 is supported.'
[ "$(printf '%s' "$board" | jsonfilter -e '@.release.version')" = 24.10.4 ] || fail 'Expected OpenWrt 24.10.4. Do not use these IPK on OpenWrt 25.12.'
[ "$(printf '%s' "$board" | jsonfilter -e '@.release.target')" = mediatek/filogic ] || fail 'Expected mediatek/filogic.'
opkg print-architecture | awk '$2=="aarch64_cortex-a53" {ok=1} END {exit !ok}' || fail 'Expected aarch64_cortex-a53 package architecture.'
[ -c /dev/net/tun ] && [ -d /sys/class/misc/tun ] || fail 'TUN is missing; no kernel modules will be installed automatically.'
[ ! -e /etc/init.d/taran-update-recovery ] || fail 'Finish the pending Taran update or rollback first.'
[ "$(uci -q get taran.global.enabled)" != 1 ] || fail 'Turn Taran off and verify Internet access before installing.'
services="$(ubus call service list '{"name":"taran"}')" || fail 'Cannot inspect Taran service state.'
printf '%s' "$services" | jsonfilter -e '@.taran.instances.*.running' | grep -q true && fail 'Taran is running; turn it off first.'
if [ -f /etc/config/taran ]; then
	pending="$(uci changes taran)" || fail 'Cannot inspect pending Taran edits.'
	[ -z "$pending" ] || fail 'Save or discard pending Taran edits in LuCI first.'
fi
missing=''
for name in libc uci jshn rpcd firewall4 ip-full ca-bundle uclient-fetch luci-base; do
	installed "$name" || missing="$missing $name"
done
[ -z "$missing" ] || fail "Install missing user-space dependencies from your firmware feeds first:$missing. Nothing changed."

need_runtime=0
if command -v sing-box >/dev/null 2>&1; then
	sing-box version | grep -Eq '^sing-box version 1\.(13|14)\.[0-9]+$' || fail 'Existing sing-box is unsupported; it will not be replaced. Expected 1.13.x or 1.14.x.'
else
	installed sing-box && fail 'An installed sing-box package has no executable. Repair it first.'
	need_runtime=1
fi
for name in taran-core taran-awg luci-app-taran taran-sing-box; do
	[ "$name" != taran-sing-box ] || [ "$need_runtime" != 0 ] || continue
	target="$VERSION"; [ "$name" != taran-sing-box ] || target="$RUNTIME_VERSION"
	current="$(version "$name")"
	[ -z "$current" ] || ! opkg compare-versions "$current" '>' "$target" || fail "Refusing to downgrade $name."
done
[ "$(df -Pk /root | awk 'NR==2 {print $4}')" -ge 163840 ] || fail 'Need at least 160 MiB free on /root for the runtime and backup.'
BUNDLE="$(readlink -f "$BUNDLE")" || fail 'Invalid package directory.'
[ -d "$BUNDLE" ] || fail 'Package directory is missing.'
mkdir "$LOCK" 2>/dev/null || fail 'Another installation is active; inspect it before retrying.'
trap release_lock EXIT
STATE="$(mktemp -d /root/taran-install-mt6000.XXXXXX)" || fail 'Cannot create backup directory.'
printf '%s\n' "$STATE" > "$LOCK/state" || fail 'Cannot record installation lock.'
mkdir "$STATE/packages" || fail 'Cannot create package staging directory.'
for file in taran-core_0.5.1-r1_all.ipk taran-awg_0.5.1-r1_aarch64_cortex-a53.ipk luci-app-taran_0.5.1-r1_all.ipk taran-sing-box_1.14.1-r1_aarch64_cortex-a53.ipk; do
	[ -f "$BUNDLE/$file" ] && [ ! -L "$BUNDLE/$file" ] || fail "Missing regular package: $file"
	cp "$BUNDLE/$file" "$STATE/packages/" || fail 'Cannot stage packages.'
done
cat > "$STATE/packages/EXPECTED.sha256" <<'HASHES'
e95705a97887f033ba87f17d6fa6b7b5826ad7b463893b330c861013ad5dba72  taran-core_0.5.1-r1_all.ipk
38592c5f5ac0dcf07705a2dc54845a39b20fe1d2723d4cd6743b7d16d9cd37e9  taran-awg_0.5.1-r1_aarch64_cortex-a53.ipk
fc1dbbf59bf289156069413dfb3d7c4227d673053d11d701a4d17b21766dbf9f  luci-app-taran_0.5.1-r1_all.ipk
6c0cecd93f1a4e833fc7cc5e53cdf6985044569a04787da2a787e4c3d904a264  taran-sing-box_1.14.1-r1_aarch64_cortex-a53.ipk
HASHES
(cd "$STATE/packages" && sha256sum -c EXPECTED.sha256) || fail 'IPK SHA256 mismatch; nothing installed.'
set -- "$STATE/packages/taran-core_0.5.1-r1_all.ipk" "$STATE/packages/taran-awg_0.5.1-r1_aarch64_cortex-a53.ipk" "$STATE/packages/luci-app-taran_0.5.1-r1_all.ipk"
[ "$need_runtime" = 0 ] || set -- "$@" "$STATE/packages/taran-sing-box_1.14.1-r1_aarch64_cortex-a53.ipk"
opkg --noaction install "$@" > "$STATE/preflight.log" 2>&1 || fail "opkg preflight failed; see $STATE/preflight.log. Nothing installed."
[ "$MODE" = install ] || { say "CHECK PASSED. Optional runtime needed: $need_runtime. Logs: $STATE"; exit 0; }
for name in taran passwall2; do
	[ ! -f "/etc/config/$name" ] || cp "/etc/config/$name" "$STATE/$name.uci" || fail 'Cannot back up profiles.'
done
# Keep a local install alive if SSH disconnects. All opkg output remains in
# the protected log; there is no VPN switch or connection test in this mode.
trap '' HUP
say "Installing with Taran disabled. Backup/logs: $STATE"
printf 'installing\n' > "$STATE/result"
if ! opkg install "$@" >> "$STATE/install.log" 2>&1; then
	restore_profile || fail "Install and profile restoration failed. Backup: $STATE"
	printf 'failed\n' > "$STATE/result"
	fail "Package install failed. Taran remains disabled; inspect $STATE/install.log."
fi
restore_profile || fail "Cannot restore disabled Taran configuration; backup: $STATE"
[ "$(uci -q get taran.global)" = taran ] && disabled || fail 'Taran default configuration is missing.'
for name in taran-core taran-awg luci-app-taran; do
	installed "$name" && [ "$(version "$name")" = "$VERSION" ] || fail "Installed version check failed: $name"
done
sing-box version | grep -Eq '^sing-box version 1\.(13|14)\.[0-9]+$' || fail 'The installed sing-box cannot run; Taran remains disabled.'
[ "$need_runtime" = 0 ] || { installed taran-sing-box && [ "$(version taran-sing-box)" = "$RUNTIME_VERSION" ]; } || fail 'Runtime package verification failed.'
/etc/init.d/rpcd reload >> "$STATE/install.log" 2>&1 || say 'LuCI service reload failed; restart rpcd manually.'
printf 'installed-disabled\n' > "$STATE/result"
say "INSTALLED: Taran $VERSION is disabled; profiles preserved. Backup/logs: $STATE"
say 'Sign out of LuCI, sign in again and refresh the page. Configure and test a profile before enabling Taran.'
