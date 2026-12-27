#!/usr/bin/env python3
"""Inspect packages without installing or extracting them onto the host."""
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import re
import sys
import tarfile

EXPECTED = {
    "taran-core": {
        "depends": {"libc", "uci", "jshn", "rpcd", "firewall4", "ip-full", "ca-bundle", "uclient-fetch"},
        "files": {
            "etc/config/taran": 0o600,
            "etc/init.d/taran": 0o755,
            "etc/init.d/taran-guard": 0o755,
            "usr/sbin/taran": 0o755,
            "usr/libexec/rpcd/taran": 0o755,
            "usr/lib/taran/core.sh": 0o644,
            "usr/lib/taran/validation.sh": 0o644,
            "usr/lib/taran/sing-box.sh": 0o644,
            "usr/lib/taran/runtime.sh": 0o644,
            "usr/lib/taran/awg.sh": 0o644,
            "usr/libexec/taran-run": 0o755,
            "usr/share/nftables.d/chain-pre/forward/90-taran.nft": 0o644,
            "usr/share/nftables.d/chain-pre/input/90-taran.nft": 0o644,
            "usr/lib/taran/adapters/sing-box.json": 0o644,
        },
    },
    "taran-awg": {
        "depends": {"libc", "taran-core"},
        "files": {"usr/lib/taran/adapters/amneziawg.json": 0o644, "usr/libexec/taran-amneziawg-go": 0o755,
                  **{f"usr/share/licenses/taran-awg/{name}.txt": 0o644 for name in ["amneziawg-go", "go", "x-crypto", "x-net", "x-sys"]}},
    },
    "luci-app-taran": {
        "depends": {"libc", "luci-base", "taran-core"},
        "files": {
            "www/luci-static/resources/view/taran/settings.js": 0o644,
            "www/luci-static/resources/view/taran/status.js": 0o644,
            "www/luci-static/resources/taran/validation.js": 0o644,
            "www/luci-static/resources/taran/share.js": 0o644,
            "usr/share/luci/menu.d/luci-app-taran.json": 0o644,
            "usr/share/rpcd/acl.d/luci-app-taran.json": 0o644,
        },
    },
}
RUNTIME = {
    "depends": {"libc", "ca-bundle"},
    "files": {"usr/bin/sing-box": 0o755, **{
        f"usr/share/licenses/taran-sing-box/{name}": 0o644
        for name in ("LICENSE", "COPYING", "SOURCE.txt")
    }},
}


def normalized(name):
    path = PurePosixPath(name)
    if path.is_absolute() or ".." in path.parts:
        raise ValueError(f"Unsafe archive path: {name}")
    return str(path)


def members(archive):
    result = {}
    for member in archive.getmembers():
        name = normalized(member.name)
        if name in result:
            raise ValueError(f"Duplicate archive path: {name}")
        result[name] = member
    return result


def fields(text):
    return dict(line.split(": ", 1) for line in text.splitlines()
                if ": " in line and not line.startswith((" ", "\t")))


def verify(package, architecture="aarch64_generic"):
    with tarfile.open(package, "r:*") as outer:
        entries = members(outer)
        assert set(entries) - {"."} == {"debian-binary", "control.tar.gz", "data.tar.gz"}
        assert outer.extractfile(entries["debian-binary"]).read() == b"2.0\n"
        control_bytes = outer.extractfile(entries["control.tar.gz"]).read()
        data_bytes = outer.extractfile(entries["data.tar.gz"]).read()
    with tarfile.open(fileobj=io.BytesIO(control_bytes), mode="r:gz") as control:
        entries = members(control)
        metadata = fields(control.extractfile(entries["control"]).read().decode())
        name = metadata["Package"]
        assert name in EXPECTED or name == "taran-sing-box", f"Unexpected package: {name}"
        expected = RUNTIME if name == "taran-sing-box" else EXPECTED[name]
        rules_ui = {"0.6.0-r1", "0.6.1-r1"}
        apply_ui = {"0.5.2-r1", "0.5.3-r1"} | rules_ui
        if name == "luci-app-taran" and metadata["Version"] in apply_ui:
            expected = {**expected, "files": {**expected["files"],
                "www/luci-static/resources/taran/control.js": 0o644}}
        if name == "luci-app-taran" and metadata["Version"] in rules_ui:
            expected = {**expected, "files": {**expected["files"],
                "www/luci-static/resources/taran/settings.css": 0o644}}
        assert metadata["Architecture"] == (architecture if name in ("taran-awg", "taran-sing-box") else "all"), metadata
        versions = {"1.14.1-r1"} if name == "taran-sing-box" else {"0.5.1-r1"}
        if name == "luci-app-taran": versions.add("0.5.2-r1")
        if name in ("taran-core", "luci-app-taran"): versions.update({"0.5.3-r1"} | rules_ui)
        assert metadata["Version"] in versions, metadata
        if name == "taran-sing-box":
            assert metadata.get("Provides") == "sing-box", metadata
            assert metadata.get("Conflicts") == "sing-box", metadata
        dependencies = {re.split(r"\s|\(", item.strip(), 1)[0]
                        for item in metadata.get("Depends", "").split(",") if item.strip()}
        assert dependencies <= expected["depends"], (name, dependencies)
        assert expected["depends"] - {"libc"} <= dependencies, (name, dependencies)
        if name == "luci-app-taran":
            minimum = metadata["Version"] if metadata["Version"] in ({"0.5.3-r1"} | rules_ui) else "0.5.1-r1"
            assert f"taran-core (>= {minimum})" in metadata["Depends"], metadata
        scripts = {}
        for entry in entries.values():
            assert not entry.issym() and not entry.islnk(), entry.name
            if entry.isfile() and entry.name.split("/")[-1] in {
                "preinst", "postinst", "prerm", "postrm", "conffiles",
                "preinst-pkg", "postinst-pkg", "prerm-pkg", "postrm-pkg",
            }:
                scripts[normalized(entry.name)] = control.extractfile(entry).read().decode()
        if name == "taran-core":
            assert "/etc/config/taran" in scripts.get("conffiles", "")
            assert "taran.global.enabled=0" in scripts.get("postinst-pkg", "")
            assert "taran.global.autostart=0" in scripts.get("postinst-pkg", "")
            assert "taran.global.failure_policy=direct" in scripts.get("postinst-pkg", "")
            if metadata["Version"] == "0.6.1-r1":
                for action, mutation in (("prerm-pkg", "/usr/sbin/taran stop"), ("postinst-pkg", "uci set")):
                    script = scripts[action]
                    assert script.index('[ "$PKG_UPGRADE" != 1 ] || exit 0') < script.index(mutation)

    with tarfile.open(fileobj=io.BytesIO(data_bytes), mode="r:gz") as data:
        entries = members(data)
        payload = {}
        for path, entry in entries.items():
            assert entry.isdir() or entry.isfile(), f"Unexpected link/device: {path}"
            assert entry.uid == 0 and entry.gid == 0, f"Unexpected owner: {path}"
            if entry.isfile():
                content = data.extractfile(entry).read()
                if path == "usr/bin/sing-box":
                    assert hashlib.sha256(content).hexdigest() == "0be5d1228b7769bfb46a0a453822d2c104b6928d2d071a5104a315f4c408fb01", "Upstream runtime binary changed"
                if path in ("usr/libexec/taran-amneziawg-go", "usr/bin/sing-box"):
                    # ELF64 little endian, AArch64 (EM_AARCH64=183). Static Go
                    # binaries must have no PT_INTERP / PT_DYNAMIC segments.
                    import struct
                    assert content[:6] == b"\x7fELF\x02\x01"
                    assert struct.unpack_from("<H", content, 18)[0] == 183
                    phoff = struct.unpack_from("<Q", content, 32)[0]
                    size, count = struct.unpack_from("<HH", content, 54)
                    assert all(struct.unpack_from("<I", content, phoff + i * size)[0] not in (2, 3) for i in range(count))
                else:
                    assert not content.startswith(b"\x7fELF"), f"Unexpected native binary: {path}"
                    assert b"\r\n" not in content, f"CRLF in {path}"
                payload[path] = {"mode": oct(entry.mode & 0o777), "bytes": entry.size}
                if path.endswith(".json"):
                    json.loads(content)
        # LuCI may install its standard uci-defaults cache invalidation hook.
        extras = set(payload) - set(expected["files"])
        assert all(path.startswith("etc/uci-defaults/") for path in extras), (name, extras)
        if name == "taran-sing-box":
            assert not extras, extras
            assert not any(key.endswith("-pkg") or key == "conffiles" for key in scripts), scripts
        for path, mode in expected["files"].items():
            assert path in entries, f"Missing {path}"
            assert entries[path].mode & 0o777 == mode, (path, payload[path])
        if name == "taran-core":
            config = data.extractfile(entries["etc/config/taran"]).read().decode()
            assert "option enabled '0'" in config
            assert "option autostart '0'" in config
            assert "option failure_policy 'direct'" in config
            assert "bootguard" not in data.extractfile(entries["etc/init.d/taran-guard"]).read().decode()
        if name == "luci-app-taran":
            acl = json.load(data.extractfile(entries["usr/share/rpcd/acl.d/luci-app-taran.json"]))
            expected_write = {"uci": ["taran"], "ubus": {"taran": ["start", "stop", "apply", "import_awg"]}}
            if metadata["Version"] in apply_ui: expected_write["ubus"]["uci"] = ["commit"]
            assert acl["luci-app-taran"]["write"] == expected_write
    return {
        "file": package.name, "sha256": hashlib.sha256(package.read_bytes()).hexdigest(),
        "control": metadata, "payload": payload, "installation_scripts": scripts,
    }


def main():
    directory = Path(sys.argv[1]).resolve()
    architecture = sys.argv[2] if len(sys.argv) > 2 else "aarch64_generic"
    assert architecture in ("aarch64_generic", "aarch64_cortex-a53"), architecture
    include_runtime = len(sys.argv) > 3 and sys.argv[3] == "1"
    packages = sorted(directory.glob("*.ipk"))
    count = 4 if include_runtime else 3
    assert len(packages) == count, f"Expected {count} packages, found {len(packages)}"
    reports = [verify(package, architecture) for package in packages]
    assert {r["control"]["Package"] for r in reports} == set(EXPECTED) | ({"taran-sing-box"} if include_runtime else set())
    (directory / "package-audit.json").write_text(
        json.dumps(reports, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    (directory / "SHA256SUMS").write_text(
        "".join(f'{r["sha256"]}  {r["file"]}\n' for r in reports), encoding="ascii")
    print(f"Verified {count} IPK packages: metadata, dependencies, file modes, payload and disabled default.")


if __name__ == "__main__":
    main()
