#!/usr/bin/env python3
"""Build two independent, offline-only OpenWrt 25.12 APK bundles."""
import argparse
import json
from pathlib import Path
import runpy
import subprocess

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
release = runpy.run_path(str(HERE / "bundle-release.py"))
sha, sums, bundle = (release[k] for k in ("sha", "sums", "bundle"))
audit = runpy.run_path(str(HERE / "verify-apk.py"))["audit"]
BOARDS = {
    "r6s": ("r6s", "friendlyarm,nanopi-r6s"),
    "mt6000": ("gl-mt6000", "glinet,gl-mt6000")
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--work", type=Path, default=Path.home() / "work/taran")
    parser.add_argument("--output", type=Path, default=ROOT / "artifacts/taran-0.6.1-openwrt-25.12.7")
    for target in BOARDS:
        parser.add_argument("--" + target, type=Path, required=True)
    args = parser.parse_args()
    if not __debug__:
        raise SystemExit("Do not disable verification with -O")
    archives = {}
    for target, (label, board) in BOARDS.items():
        lock = json.loads((HERE / f"sdk-{label}-25.12.lock.json").read_bytes())
        directory = getattr(args, target).resolve()
        assert json.loads((directory / "sdk.lock.json").read_bytes()) == lock
        assert lock["openwrt_version"] == "25.12.7"
        subprocess.run(["sha256sum", "--quiet", "-c", str(directory / "sources.sha256")], cwd=ROOT, check=True)
        apk = args.work / lock["sdk_file"].removesuffix(".tar.zst") / "staging_dir/host/bin/apk"
        records = audit(directory, lock["package_arch"], apk)
        keys = {"taran-core": "core", "taran-awg": "awg_" + target,
                "luci-app-taran": "luci", "taran-sing-box": "runtime"}
        manifest = {"schema": 1, "version": "0.6.1", "repository": "GitSid2k/Taran",
                    "targets": {target: {"board": board, "target": lock["target"], "firmware_series": "25.12",
                                         "sdk_release": lock["openwrt_version"], "awg": keys["taran-awg"]}},
                    "packages": {keys[p["name"]]: dict(p, release="v0.6.1") for p in records}}
        data = (json.dumps(manifest, indent=2) + "\n").encode()
        script = (ROOT / "tools/router/taran-install.sh").read_text()
        assert script.count("APK_SHA256=''") == script.count("\nAPK_SIZE=0\n") == 1
        script = script.replace("APK_SHA256=''", "APK_SHA256=" + sha(data))
        script = script.replace("\nAPK_SIZE=0\n", f"\nAPK_SIZE={len(data)}\n").encode()
        subprocess.run(["sh", "-n"], input=script, check=True)
        files = {"install.json": data, "taran-install.sh": script,
                 "taran-install.sh.sha256": sums({"taran-install.sh": script}),
                 "README.md": (ROOT / "docs/OPENWRT_2512.md").read_bytes()}
        for p in records:
            content = (directory / p["file"]).read_bytes()
            assert sha(content) == p["sha256"]
            files[p["file"]] = content
        archives[f"taran-0.6.1-{label}-openwrt-25.12.7.zip"] = bundle(files)
    args.output.mkdir(parents=True, exist_ok=True)
    for name, contents in archives.items():
        (args.output / name).write_bytes(contents)
        print(sha(contents), name)
    (args.output / "SHA256SUMS").write_bytes(sums(archives))


if __name__ == "__main__":
    main()
