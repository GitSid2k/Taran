#!/usr/bin/env python3
"""Audit native OpenWrt APK v3 packages without installing or running them."""
import hashlib
import json
from pathlib import Path
import runpy
import struct
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
IPK = runpy.run_path(str(HERE / "verify-ipk.py"))
EXPECTED = {**IPK["EXPECTED"], "taran-sing-box": IPK["RUNTIME"]}
VERSIONS = {"taran-core": "0.6.1-r1", "luci-app-taran": "0.6.1-r1",
            "taran-awg": "0.5.1-r1", "taran-sing-box": "1.14.1-r1"}


def inspect(package, architecture, apk):
    def read(*args):
        return subprocess.check_output([str(apk), "--allow-untrusted", *args, str(package)])

    assert package.is_file() and not package.is_symlink()
    read("verify")
    raw = json.loads(read("adbdump", "--format", "json"))
    info, scripts = raw["info"], raw["scripts"]
    name, version = info["name"], info["version"]
    assert name in EXPECTED and version == VERSIONS[name]
    assert package.name == f"{name}-{version}.apk"
    assert info["arch"] == (architecture if name in ("taran-awg", "taran-sing-box") else "noarch")
    assert not info["origin"].startswith("/")
    deps = set(EXPECTED[name]["depends"])
    modes = dict(EXPECTED[name]["files"])
    modes[f"lib/apk/packages/{name}.list"] = 0o644
    if name == "luci-app-taran":
        deps.remove("taran-core")
        deps.add("taran-core>=0.6.1-r1")
        for file in ("control.js", "settings.css"):
            modes["www/luci-static/resources/taran/" + file] = 0o644
    if name == "taran-core":
        for suffix in ("conffiles", "conffiles_static"):
            modes[f"lib/apk/packages/taran-core.{suffix}"] = 0o644
        assert 'export PKG_UPGRADE=1' in scripts["post-upgrade"]
        assert 'export PKG_UPGRADE=1' in scripts["pre-upgrade"]
        assert 'taran.global.enabled' in scripts["pre-install"]
        assert 'taran.global.enabled=0' in scripts["post-install"]
        assert '[ "$PKG_UPGRADE" != 1 ] || exit 0' in scripts["post-upgrade"]
    if name == "taran-sing-box":
        assert "sing-box=" + version in info["provides"]
    assert sorted(info["depends"]) == sorted(deps), info["depends"]
    files = {}
    for directory in raw["paths"]:
        for item in [directory, *directory.get("files", [])]:
            assert item["acl"]["user"] == item["acl"]["group"] == "root"
            assert "target" not in item
        for file in directory.get("files", []):
            path = IPK["normalized"](directory["name"] + "/" + file["name"])
            assert path not in files
            assert file["acl"]["mode"] == modes.get(path), (path, file["acl"], modes.get(path))
            files[path] = file["hash"]
    assert files.keys() == modes.keys(), files.keys() ^ modes.keys()
    with tempfile.TemporaryDirectory() as dest:
        read("extract", "--no-chown", "--destination", dest)
        for path, digest in files.items():
            data = (Path(dest) / path).read_bytes()
            assert hashlib.sha256(data).hexdigest() == digest, path
            if path.endswith(".json"):
                json.loads(data)
            if path == "lib/apk/packages/taran-core.conffiles":
                assert data.strip() == b"/etc/config/taran"
            if path == "etc/config/taran":
                for option in (b"enabled '0'", b"autostart '0'", b"failure_policy 'direct'"):
                    assert b"option " + option in data
            if path == "usr/share/rpcd/acl.d/luci-app-taran.json":
                assert json.loads(data)["luci-app-taran"]["write"] == {
                    "uci": ["taran"], "ubus": {"uci": ["commit"], "taran": ["start", "stop", "apply", "import_awg"]}}
            if path in ("usr/bin/sing-box", "usr/libexec/taran-amneziawg-go"):
                assert data[:6] == b"\x7fELF\x02\x01" and struct.unpack_from("<H", data, 18)[0] == 183
                off = struct.unpack_from("<Q", data, 32)[0]
                size, count = struct.unpack_from("<HH", data, 54)
                assert all(struct.unpack_from("<I", data, off + i * size)[0] not in (2, 3) for i in range(count))
            if path == "usr/bin/sing-box":
                assert digest == json.loads((HERE / "sing-box.lock.json").read_bytes())["binary_sha256"]
    return dict(name=name, version=version, file=package.name, arch=info["arch"],
                sha256=hashlib.sha256(package.read_bytes()).hexdigest(), size=package.stat().st_size)


def audit(folder, arch, apk):
    if not __debug__:
        raise RuntimeError("Do not disable verification with -O")
    assert arch in ("aarch64_generic", "aarch64_cortex-a53")
    reports = [inspect(file, arch, apk) for file in sorted(folder.glob("*.apk"))]
    assert len(reports) == len(EXPECTED) and {r["name"] for r in reports} == EXPECTED.keys()
    return reports


if __name__ == "__main__":
    folder = Path(sys.argv[1]).resolve()
    packages = audit(folder, sys.argv[2], sys.argv[3])
    (folder / "package-audit.json").write_text(json.dumps(packages, indent=2) + "\n")
    (folder / "SHA256SUMS").write_text("".join(f'{p["sha256"]}  {p["file"]}\n' for p in packages))
    print("Verified four APKs, dependencies, file permissions, ARM64 binaries and disabled defaults.")
