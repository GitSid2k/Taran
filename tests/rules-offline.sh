#!/bin/bash
# Offline check using only an existing SDK host directory and test backends.
set -eo pipefail
host="${1:?path to staging_dir/host}"
bins="${2:?path to test-backends}"
. tests/support/runtime.sh
. "$host/share/libubox/jshn.sh"
. packages/taran-core/files/usr/lib/taran/core.sh
. packages/taran-core/files/usr/lib/taran/validation.sh
. packages/taran-core/files/usr/lib/taran/awg.sh
. packages/taran-core/files/usr/lib/taran/sing-box.sh
. packages/taran-core/files/usr/lib/taran/runtime.sh
TARAN_RUN=$(mktemp -d)
trap 'rm -rf "$TARAN_RUN"' EXIT
mkdir "$TARAN_RUN/rule-sets"
ln -s "$host"/lib/{libubox,libblobmsg_json,libjson-c}.so* "$TARAN_RUN/"
jshn() { LD_LIBRARY_PATH="$TARAN_RUN" "$host/bin/jshn" "$@"; }
sing-box() { "$sb" "$@"; }
SECTIONS=(global first new last)
CFG=([global.TYPE]=taran [global.schema_version]=1 [global.routing_mode]=rules
	[global.default_action]=direct [first.TYPE]=rule [first.kind]=geosite
	[first.enabled]=1 [first.action]=block [first.category]=test
	[new.TYPE]=rule [new.kind]=mixed [new.enabled]=1 [new.action]=direct
	[new.domain_list]='domain:example.net full:test.example.org geosite:example cdn'
	[new.ip_list]='geoip:docs 192.0.2.8 2001:db8::/32'
	[last.TYPE]=rule [last.enabled]=1 [last.kind]=mixed [last.action]=block [last.ip_list]='198.51.100.0/24')
for version in 1.13.13 1.14.1; do
	sb="$bins/sing-box-$version"
	for tag in geosite-test geosite-example geoip-docs; do
		match='"domain":["example.org"]'
		if [ "$tag" = geoip-docs ]; then match='"ip_cidr":["203.0.113.0/24"]'; fi
		printf '{"version":3,"rules":[{%s}]}\n' "$match" > "$TARAN_RUN/source.json"
		"$sb" rule-set compile --output "$TARAN_RUN/rule-sets/$tag.srs" "$TARAN_RUN/source.json"
	done
	taran_validate > "$TARAN_RUN/report.json"
	taran_render > "$TARAN_RUN/test.json"
	"$sb" check -c "$TARAN_RUN/test.json"
	echo "PASS offline SDK jshn + sing-box $version mixed rules and DNS"
done

CFG[new.domain_list]='domain:bad..domain'
if taran_render > "$TARAN_RUN/invalid.json"; then
	echo 'Invalid rule was silently omitted' >&2
	exit 1
fi
test ! -s "$TARAN_RUN/invalid.json"
echo 'PASS invalid destination aborts rendering before JSON output'
