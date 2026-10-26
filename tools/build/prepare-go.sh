#!/bin/bash
set -euo pipefail
project="${1:?project}"; work="${2:?work}"
lock="$project/tools/build/awg.lock.json"
version="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["go_version"])' "$lock")"
hash="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["go_linux_amd64_sha256"])' "$lock")"
archive="$project/build/downloads/go$version.linux-amd64.tar.gz"
mkdir -p "$project/build/downloads" "$work/toolchains/go$version"
if [ ! -f "$archive" ]; then
	curl -fL --retry 3 "https://go.dev/dl/go$version.linux-amd64.tar.gz" -o "$archive.part"
	mv "$archive.part" "$archive"
fi
printf '%s  %s\n' "$hash" "$archive" | sha256sum -c - >&2
if [ ! -x "$work/toolchains/go$version/bin/go" ]; then
	tar -xzf "$archive" --strip-components=1 -C "$work/toolchains/go$version"
fi
printf '%s\n' "$work/toolchains/go$version/bin/go"
