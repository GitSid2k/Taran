#!/usr/bin/env python3
"""Fetch official Linux test binaries and verify GitHub release asset digests."""
import hashlib
import json
from pathlib import Path
import sys
import tarfile
import urllib.request

root = Path(sys.argv[1]).resolve()
root.mkdir(parents=True, exist_ok=True)
for version in ("1.14.1", "1.13.13"):
    request = urllib.request.Request(
        f"https://api.github.com/repos/SagerNet/sing-box/releases/tags/v{version}",
        headers={"User-Agent": "Taran-integration-tests"})
    release = json.load(urllib.request.urlopen(request, timeout=60))
    name = f"sing-box-{version}-linux-amd64.tar.gz"
    asset = next(a for a in release["assets"] if a["name"] == name)
    expected = asset.get("digest", "")
    if not expected.startswith("sha256:"):
        raise RuntimeError("The release API did not provide an asset SHA256")
    archive = root / name
    if not archive.exists():
        urllib.request.urlretrieve(asset["browser_download_url"], archive)
    actual = "sha256:" + hashlib.sha256(archive.read_bytes()).hexdigest()
    assert actual == expected, (name, actual, expected)
    with tarfile.open(archive) as package:
        member = next(m for m in package.getmembers() if m.name.endswith("/sing-box") and m.isfile())
        binary = root / f"sing-box-{version}"
        binary.write_bytes(package.extractfile(member).read())
        binary.chmod(0o755)
    (root / f"{name}.sha256").write_text(expected + "\n")
    print(f"Verified official sing-box {version}: {expected}", flush=True)
