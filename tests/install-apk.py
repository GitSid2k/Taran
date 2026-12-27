#!/usr/bin/env python3
"""Exercise the actual ZIP installer and SDK apk in unprivileged fake roots.

Router RPCs, UCI and TUN are fixture doubles. No package scripts, system
database, network access or real VPN connections are used.
"""
import hashlib
import json
import os
from pathlib import Path
import runpy
import shutil
import subprocess
import unittest
import zipfile

fixture = runpy.run_path(str(Path(__file__).with_name("install-github.py")))
PROJECT = fixture["PROJECT"]
OUTPUT = Path(os.environ.get("TARAN_APK_BUNDLES", PROJECT / "artifacts/taran-0.6.1-openwrt-25.12.7"))
WORK = Path(os.environ.get("TARAN_WORK", Path.home() / "work/taran"))

WRAPPER = r"""#!/bin/sh
set -eu
if [ "$1" = --print-arch ]; then
    case "$TARAN_FIXTURE_MODE" in
        arch) echo wrong ;;
        *) echo aarch64 ;;
    esac
    exit
fi
if [ "$TARAN_FIXTURE_MODE" = wronglibc ] && [ "$*" = "--no-network --repositories-file /dev/null list --installed libc" ]; then
    echo 'libc-1.2.5-r5 aarch64_wrong {libc} () [installed]'
    exit 0
fi
case " $* " in
  *" add "*)
    case " $* " in *" --no-network --repositories-file /dev/null add --allow-untrusted "*) ;; *) exit 41 ;; esac
    case " $* " in
        *" --simulate "*) echo preflight >> "$TARAN_FIXTURE_ROOT/events";;
        *) echo "install $*" >> "$TARAN_FIXTURE_ROOT/events";;
    esac
    echo "$@" > "$TARAN_FIXTURE_ROOT/apk.log"
    "$SDK_APK" --root "$DB" --arch "$FIXTURE_ARCH" --usermode --no-scripts "$@" >> "$TARAN_FIXTURE_ROOT/apk.log" 2>&1 ||
        { cat "$TARAN_FIXTURE_ROOT/apk.log" >&2; exit 1; }
    case " $* " in
        *" --simulate "*) exit 0 ;;
        *"taran-sing-box-"*) cp "$TARAN_FIXTURE_ROOT/bin/id" "$TARAN_FIXTURE_ROOT/bin/sing-box" ;;
    esac
    # Mirror the installed default into the fixture's JSON-backed UCI.
    if [ ! -e "$TARAN_FIXTURE_ROOT/etc/config/taran" ]; then
        grep -q "option enabled '0'" "$DB/etc/config/taran"
        printf '%s\n' '{"global":{".type":"taran","enabled":"0","autostart":"0","failure_policy":"direct"}}' > "$TARAN_FIXTURE_ROOT/etc/config/taran"
    fi
    if [ "$TARAN_FIXTURE_MODE" = install-failure ]; then exit 1; fi
    ;;
  *) exec "$SDK_APK" --root "$DB" --arch "$FIXTURE_ARCH" "$@" ;;
esac
"""


class NativeApk(fixture["InstallerFixture"]):
    def setup_board(self, label, old=None, omit=None):
        self.dest = self.root / "apk-bundle"
        self.dest.mkdir()
        with zipfile.ZipFile(OUTPUT / f"taran-0.6.1-{label}-openwrt-25.12.7.zip") as archive:
            for name in archive.namelist():
                self.assertEqual(name, Path(name).name)
            archive.extractall(self.dest)
        subprocess.run(["sha256sum", "--quiet", "-c", "SHA256SUMS"], cwd=self.dest, check=True)
        data = (self.dest / "install.json").read_bytes()
        raw = fixture["SOURCE"].read_text().replace("APK_SHA256=''", "APK_SHA256=" + hashlib.sha256(data).hexdigest())
        raw = raw.replace("\nAPK_SIZE=0\n", f"\nAPK_SIZE={len(data)}\n")
        self.assertEqual(raw, (self.dest / "taran-install.sh").read_text())
        self.script.write_text(self.script.read_text().replace("APK_SHA256=''", "APK_SHA256=" + hashlib.sha256(data).hexdigest())
                               .replace("\nAPK_SIZE=0\n", f"\nAPK_SIZE={len(data)}\n"))
        lock = json.loads((PROJECT / f"tools/build/sdk-{label}-25.12.lock.json").read_text())
        self.apk = str(WORK / lock["sdk_file"].removesuffix(".tar.zst") / "staging_dir/host/bin/apk")
        self.arch = lock["package_arch"]
        self.db_root = self.root / "db"
        self.env.update(FIXTURE_ARCH=self.arch, DB=str(self.db_root), SDK_APK=self.apk)
        if label != "r6s":
            (self.root / "gl").touch()
        (self.root / "bin/opkg").unlink()
        self.executable("bin/apk")
        (self.root / "bin/apk").write_text(WRAPPER)
        ubus = self.root / "bin/ubus"
        ubus.write_text(ubus.read_text().replace("friendlyelec,nanopi-r6s", "friendlyarm,nanopi-r6s")
                        .replace("'24.10.4' if gl else '24.10.2'", "'25.12.7'"))
        deps = {name: "1.0-r1" for name in fixture["DEPS"] if name != omit}
        if old:
            deps.update({"taran-core": old, "luci-app-taran": old})
        stub = self.root / "deps"
        stub.mkdir()
        files = []
        for name, version in deps.items():
            package = self.root / f"{name}-{version}.apk"
            subprocess.run([self.apk, "mkpkg", "--info", "name:" + name, "--info", "version:" + version,
                            "--info", "arch:" + ("noarch" if "taran" in name else self.arch),
                            "--files", stub, "--output", package], check=True)
            files.append(package)
        subprocess.run([self.apk, "--root", self.db_root, "--arch", self.arch, "--no-network", "add",
                        "--usermode", "--no-scripts", "--initdb", "--allow-untrusted", *files],
                       check=True, capture_output=True)
        self.opts = ["--offline", str(self.dest)]

    def run_install(self, *args, **kwargs):
        try:
            return super().run_install(*args, **kwargs)
        except AssertionError:
            log = self.root / "apk.log"
            if log.exists():
                print(log.read_text())
            raise

    def online(self, label, old=None):
        online_script = self.script.read_text()
        self.setup_board(label, old=old)
        self.script.write_text(online_script)
        manifest = PROJECT / "tools/releases/0.6.1-universal.json"
        shutil.copyfile(manifest, self.root / "manifest.json")
        for package in self.dest.glob("*.apk"):
            shutil.copyfile(package, self.root / "packages" / package.name)
        (self.root / "bin/sing-box").unlink()

    def test_online_clean_r6s(self):
        self.online("r6s")
        (self.root / "etc/config/taran").unlink()
        result = self.run_install(options=["--with-deps"])
        self.assertIn("r6s-taran-sing-box-", result.stdout)
        self.assertIn("INSTALLED", result.stdout)
        self.assertNotIn("taran apply", self.events())

    def test_online_update_gl(self):
        self.online("gl-mt6000", old="0.6.0-r1")
        self.run_install(mode="checksum", expected=1)
        self.assert_untouched()
        result = self.run_install(options=["--with-deps"])
        self.assertIn("mt6000-taran-awg-", result.stdout)
        self.assertIn("resumed", result.stdout)
        self.assertEqual((self.root / "etc/config/taran").read_text(), json.dumps(self.original))
        self.assertIn("UP TO DATE", self.run_install(options=["--with-deps"]).stdout)

    def test_clean_board_without_uci(self):
        self.setup_board("gl-mt6000")
        config = self.root / "etc/config/taran"
        config.unlink()
        (self.root / "bin/sing-box").unlink()
        self.assertIn("CHECK PASSED", self.run_install(action="check", options=self.opts).stdout)
        self.assertFalse(config.exists())
        self.assertIn("INSTALLED", self.run_install(options=self.opts).stdout)
        self.assertEqual(json.loads(config.read_text())["global"], {
            ".type": "taran", "enabled": "0", "autostart": "0", "failure_policy": "direct"})
        self.assertNotIn("taran apply", self.events())
        self.assertNotIn("taran stop", self.events())

    def test_r6s_orphan_install_and_noop(self):
        self.setup_board("r6s")
        (self.root / "bin/sing-box").unlink()
        self.assertIn("CHECK PASSED", self.run_install(action="check", options=self.opts).stdout)
        self.assert_untouched()
        self.assertIn("INSTALLED", self.run_install(options=self.opts).stdout)
        self.assert_preserved_disabled()
        self.assertTrue((self.db_root / "usr/bin/sing-box").is_file())
        self.assertTrue((self.db_root / "usr/libexec/taran-amneziawg-go").is_file())
        core = self.db_root / "usr/lib/taran/core.sh"
        versions = subprocess.check_output([*self.shell, "-c", '. "$1"; taran_package_version taran-core; taran_package_version taran-sing-box',
                                            "sh", str(core)], text=True,
                                           env={**self.env, "PATH": str(self.root / "bin") + ":/usr/bin:/bin"})
        self.assertEqual(versions.splitlines(), ["0.6.1-r1", "1.14.1-r1"])
        self.assertEqual((self.db_root / "etc/config/taran").stat().st_mode & 0o777, 0o600)
        self.assertIn("UP TO DATE", self.run_install(options=self.opts).stdout)
        self.assertNotIn("fetch ", self.events())

    def test_mt6000_resume_preserves_settings_and_keeps_runtime(self):
        self.setup_board("gl-mt6000", old="0.6.0-r1")
        self.original["global"]["autostart"] = "0"
        self.original["second"] = {".type": "rule", "kind": "mixed", "action": "block"}
        config = self.root / "etc/config/taran"
        config.write_text(json.dumps(self.original))
        self.assertIn("resumed", self.run_install(options=self.opts).stdout)
        self.assertEqual(config.read_text(), json.dumps(self.original))
        self.assertFalse((self.db_root / "usr/bin/sing-box").exists())
        self.assertLess(self.events().index("preflight"), self.events().index("taran stop"))
        self.assertEqual(self.events().count("taran apply"), 1)

    def test_disabled_upgrade(self):
        self.setup_board("r6s", old="0.6.0-r1")
        self.original["global"]["enabled"] = "0"
        config = self.root / "etc/config/taran"
        config.write_text(json.dumps(self.original))
        self.run_install(options=self.opts)
        self.assertEqual(config.read_text(), json.dumps(self.original))
        self.assertNotIn("taran apply", self.events())

    def test_wrong_board_arch_pending_and_corrupt_package(self):
        self.setup_board("r6s")
        for mode in ("arch", "wronglibc", "board", "target", "pending"):
            self.run_install(mode=mode, options=self.opts, expected=1)
            self.assert_untouched()
        (self.root / "gl").touch()
        self.run_install(options=self.opts, expected=1)
        (self.root / "gl").unlink()
        file = next(self.dest.glob("taran-core-*.apk"))
        content = file.read_bytes()
        file.write_bytes(content[:-1] + bytes([content[-1] ^ 1]))
        self.assertIn("SHA256 mismatch", self.run_install(options=self.opts, expected=1).stderr)
        self.assert_untouched()

    def test_missing_dependency(self):
        self.setup_board("r6s", omit="ip-full")
        self.assertIn("ip-full", self.run_install(options=self.opts, expected=1).stderr)
        self.assert_untouched()

    def test_no_downgrade(self):
        self.setup_board("r6s", old="0.7.0-r1")
        self.assertIn("downgrade", self.run_install(options=self.opts, expected=1).stderr)
        self.assert_untouched()

    def test_failure_recovers_disabled(self):
        self.setup_board("gl-mt6000", old="0.6.0-r1")
        self.assertIn("installation failed", self.run_install(mode="install-failure", options=self.opts, expected=1).stderr)
        saved = json.loads((self.root / "etc/config/taran").read_text())
        self.original["global"]["enabled"] = "0"
        self.assertEqual(saved, self.original)


if __name__ == "__main__":
    unittest.main(verbosity=2)
