#!/bin/bash
set -euo pipefail

if [ "$(id -u)" != 0 ]; then
	echo "Run as root inside the dedicated TaranBuild Ubuntu distribution." >&2
	exit 1
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends \
	build-essential ca-certificates curl file gawk gettext git \
	libelf-dev libncurses-dev libssl-dev patch perl pkg-config \
	python3 python3-setuptools rsync unzip wget xsltproc zlib1g-dev zstd \
	busybox shellcheck

if ! id taranbuild >/dev/null 2>&1; then
	useradd --create-home --shell /bin/bash taranbuild
fi
install -d -m 0755 -o taranbuild -g taranbuild /home/taranbuild/work
printf '%s\n' 'Linux build prerequisites installed. Build as user taranbuild.'
