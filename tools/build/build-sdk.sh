#!/bin/bash
set -euo pipefail
export LC_ALL=C
# Exclude Windows PATH entries (spaces break SDK prerequisite checks).
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
umask 022

project="$(realpath "${1:?Usage: build-sdk.sh PROJECT_PATH [WORK_PATH] [SDK_LOCK]}")"
work="$(realpath -m "${2:-$HOME/work/taran}")"
lock="$(realpath "${3:-$project/tools/build/sdk.lock.json}")"
if [ "$(id -u)" = 0 ]; then
	echo "Build as an unprivileged Linux user, not root." >&2
	exit 1
fi
case "$work" in
	/mnt/*|*" "*) echo "Use a Linux filesystem path without spaces for WORK_PATH." >&2; exit 1 ;;
esac
test -f "$lock"
mkdir -p "$work"
exec 9>"$work/build.lock"
flock -n 9 || { echo "Another Taran build is using $work." >&2; exit 1; }

read_lock() { python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))[sys.argv[2]])' "$lock" "$1"; }
sdk_file="$(read_lock sdk_file)"
sdk_url="$(read_lock sdk_url)"
sdk_hash="$(read_lock sdk_sha256)"
package_format="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("package_format", "ipk"))' "$lock")"
package_arch="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1])).get("package_arch", "aarch64_generic"))' "$lock")"
[ "$package_format" = ipk ] || { echo 'This build script currently supports IPK SDKs only.' >&2; exit 1; }
target_id="openwrt-$(read_lock openwrt_version)-$(read_lock target | tr / -)"
package_names=(taran-core taran-awg luci-app-taran)
include_sing_box="$(python3 -c 'import json,sys; print(int(json.load(open(sys.argv[1])).get("include_sing_box", False)))' "$lock")"
[ "$include_sing_box" = 0 ] || package_names+=(taran-sing-box)
sdk="$work/${sdk_file%.tar.zst}"
download="$project/build/downloads/$sdk_file"
mkdir -p "$project/build/downloads" "$project/build/logs"
if [ ! -f "$download" ]; then
	curl --fail --location --retry 3 --output "$download.part" "$sdk_url"
	mv "$download.part" "$download"
fi
printf '%s  %s\n' "$sdk_hash" "$download" | sha256sum -c -

if [ ! -d "$sdk" ]; then
	tar --zstd -xf "$download" -C "$work"
fi
test -f "$sdk/include/toplevel.mk"

source_hash="$(
	cd "$project"
	find packages -type f -print0 | sort -z | xargs -0 sha256sum | sha256sum | cut -d' ' -f1
)"
snapshot="$work/sources/$source_hash"
mkdir -p "$snapshot"
rsync -a --chmod=D755,F644 "$project/packages/" "$snapshot/"

python3 - "$lock" "$snapshot" "$sdk/feeds.conf" <<'PY'
import json, sys
lock, snapshot, destination = sys.argv[1:]
data = json.load(open(lock))
with open(destination, "w") as out:
    for feed in data["feeds"]:
        separator = ";" if feed["kind"] == "tag" else "^"
        out.write(f'src-git {feed["name"]} {feed["url"]}{separator}{feed["ref"]}\n')
    out.write(f"src-link taran {snapshot}\n")
PY

cd "$sdk"
awg_go="$(bash "$project/tools/build/prepare-go.sh" "$project" "$work")"
./scripts/feeds update -a
./scripts/feeds install -p taran "${package_names[@]}"
# Keep the SDK's fixed target; select only the requested packages and dependencies.
cat > .config <<'EOF'
CONFIG_ALL=n
CONFIG_ALL_KMODS=n
CONFIG_ALL_NONSHARED=n
CONFIG_SIGNED_PACKAGES=n
CONFIG_PACKAGE_taran-core=m
CONFIG_PACKAGE_taran-awg=m
CONFIG_PACKAGE_luci-app-taran=m
EOF
[ "$include_sing_box" = 0 ] || printf '%s\n' 'CONFIG_PACKAGE_taran-sing-box=m' >> .config
make defconfig
jobs="${TARAN_BUILD_JOBS:-4}"
case "$jobs" in ''|*[!0-9]*) echo "Invalid TARAN_BUILD_JOBS" >&2; exit 1 ;; esac
[ "$jobs" -ge 1 ] && [ "$jobs" -le 64 ]
for package in "${package_names[@]}"; do
	make "package/$package/clean" V=s
	make -j"$jobs" "package/$package/compile" TARAN_GO="$awg_go" V=s
done

output="$work/results/$target_id/$source_hash"
mkdir -p "$output"
for package in "${package_names[@]}"; do
	version="$(sed -n 's/^PKG_VERSION:=//p' "$snapshot/$package/Makefile")"
	release="$(sed -n 's/^PKG_RELEASE:=//p' "$snapshot/$package/Makefile")"
	pattern="${package}_${version}-r${release}_*.ipk"
	mapfile -t matches < <(find "$sdk/bin/packages" -type f -name "$pattern")
	if [ "${#matches[@]}" -ne 1 ]; then
		echo "Expected exactly one output for $package, got ${#matches[@]}." >&2
		exit 1
	fi
	cp "${matches[0]}" "$output/"
done
cp .config "$output/sdk.config"
cp feeds.conf "$output/feeds.conf"
cp "$lock" "$output/sdk.lock.json"
cp "$project/tools/build/awg.lock.json" "$output/awg.lock.json"
[ "$include_sing_box" = 0 ] || cp "$project/tools/build/sing-box.lock.json" "$output/sing-box.lock.json"
(
	cd "$project"
	find packages -type f -print0 | sort -z | xargs -0 sha256sum
) > "$output/sources.sha256"
{
	printf 'SDK_SHA256=%s\nSOURCE_SHA256=%s\n' "$sdk_hash" "$source_hash"
	printf 'BUILD_UTC=%s\n' "$(date -u +%FT%TZ)"
	"$awg_go" version
	for feed in base packages luci; do
		printf '%s=' "$feed"
		git -C "feeds/$feed" rev-parse HEAD
	done
	uname -a
	cat /etc/os-release
} > "$output/build-environment.txt"
verify_packages() {
	python3 "$project/tools/build/verify-ipk.py" "$1" "$package_arch" "$include_sing_box"
}
verify_packages "$output"
published="$project/artifacts/$target_id/$source_hash"
mkdir -p "$published"
# Export ordinary files without POSIX metadata operations on Windows DrvFS.
# Permissions inside the IPK archives have already been verified.
cp "$output/"* "$published/"
verify_packages "$published"
printf '\nBuild output: %s\n' "$published"
