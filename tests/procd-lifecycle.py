#!/usr/bin/env python3
"""Exercise stock OpenWrt rc.common/procd.sh with a file-backed ubus stub.

No root, router, real ubus, routes or firewall changes are required.
The CLI and init script are real; only backend work, UCI and ubus are stubbed.
"""
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
import tempfile


def main():
    project, sdk = (Path(value).resolve() for value in sys.argv[1:3])
    host = sdk / "staging_dir/host"
    stock = sdk / "feeds/base/package"
    runtime = project / "packages/taran-core/files/usr/lib/taran/runtime.sh"
    init = project / "packages/taran-core/files/etc/init.d/taran"
    with tempfile.TemporaryDirectory(prefix="taran-procd-") as temporary:
        root = Path(temporary)
        for folder in ("lib/functions", "usr/share/libubox", "var/lock", "bin", "libs", "etc"):
            (root / folder).mkdir(parents=True)
        for src, dest in (
            (stock / "base-files/files/etc/rc.common", "etc/rc.common"),
            (stock / "base-files/files/lib/functions.sh", "lib/functions.sh"),
            (stock / "base-files/files/lib/functions/service.sh", "lib/functions/service.sh"),
            (stock / "system/procd/files/procd.sh", "lib/functions/procd.sh"),
            (host / "share/libubox/jshn.sh", "usr/share/libubox/jshn.sh"),
        ):
            shutil.copyfile(src, root / dest)
        for pattern in ("libjson-c.so*", "libblobmsg_json.so*", "libubox.so*"):
            for library in (host / "lib").glob(pattern):
                shutil.copyfile(library, root / "libs" / library.name)
        with (root / "lib/functions.sh").open("a") as stream:
            stream.write('''
/usr/sbin/taran() { [ "$1" = teardown ] || return 99; }
''')
        (root / "bin/jshn").write_text(
            "#!/bin/sh\nLD_LIBRARY_PATH=" + shlex.quote(str(root / "libs")) + " " +
            shlex.quote(str(host / "bin/jshn")) + ' "$@"\n')
        (root / "bin/uci").write_text('''#!/usr/bin/python3
import json, os, pathlib, sys
path = pathlib.Path(os.environ['TARAN_TEST_UCI'])
state = json.loads(path.read_text()) if path.exists() else {'taran.global':'taran', 'taran.global.enabled':'0'}
args = [arg for arg in sys.argv[1:] if arg != '-q']
if args[0] == 'get': print(state.get(args[1], ''))
elif args[0] == 'set':
    key, value = args[1].split('=',1); state[key] = value; path.write_text(json.dumps(state))
elif args[0] != 'commit': raise AssertionError(args)
''')
        (root / "bin/ubus").write_text('''#!/usr/bin/python3
import json, os, pathlib, sys
path = pathlib.Path(os.environ['TARAN_TEST_STATE'])
state = json.loads(path.read_text()) if path.exists() else {}
method, request = sys.argv[3], json.loads(sys.argv[4])
with open(os.environ['TARAN_TEST_EVENTS'], 'a') as events:
    events.write(json.dumps({'method':method, 'request':request}) + '\\n')
if method == 'set':
    state[request['name']] = request
elif method == 'delete':
    if request['name'] not in state:
        print('Command failed: ubus call service delete (Not found)', file=sys.stderr)
        sys.exit(4)
    del state[request['name']]
else:
    raise AssertionError(method)
path.write_text(json.dumps(state))
print('{}')
''')
        for binary in (root / "bin").iterdir():
            binary.chmod(0o755)
        env = {**os.environ, "PATH": str(root / "bin") + ":" + os.environ["PATH"],
               "IPKG_INSTROOT": str(root), "TARAN_TEST_STATE": str(root / "state.json"),
               "TARAN_TEST_EVENTS": str(root / "events.jsonl"), "TARAN_TEST_UCI": str(root / "uci.json")}

        def execute(args, live=False, **kwargs):
            result = subprocess.run(args, env={**env, "IPKG_INSTROOT": ""} if live else env,
                                    text=True, capture_output=True, timeout=15, **kwargs)
            assert result.returncode == 0, (args, result.stdout, result.stderr)
            assert result.stderr == "", result.stderr
            return result

        makefile = (project / "packages/taran-core/Makefile").read_text()
        postinst = makefile.split('define Package/taran-core/postinst\n',1)[1].split('\nendef',1)[0].replace('$$','$')
        for old in (False, True):
            config = {'taran.global':'taran', 'taran.global.enabled':'1' if old else '0',
                      'taran.global.failure_policy':'block', 'taran.global.autostart':'1',
                      'taran.saved_profile.password':'TEST_ONLY_PROFILE_PRESERVED'}
            (root / 'uci.json').write_text(json.dumps(config))
            execute(['bash','-s'], live=True, input='/usr/sbin/taran() { [ "$1" = teardown ]; }\n' + postinst)
            config = json.loads((root / 'uci.json').read_text())
            assert config['taran.global.enabled'] == '0' and config['taran.global.autostart'] == '0'
            assert config['taran.global.failure_policy'] == 'direct'
            assert config['taran.saved_profile.password'] == 'TEST_ONLY_PROFILE_PRESERVED'
            execute(['bash',str(root / 'etc/rc.common'),str(init),'start'])
            assert json.loads((root / 'state.json').read_text())['taran']['instances'] == {}
            config['taran.global.enabled'] = '1'
            (root / 'uci.json').write_text(json.dumps(config))
            execute(['bash',str(root / 'etc/rc.common'),str(init),'boot'])
            assert json.loads((root / 'uci.json').read_text())['taran.global.enabled'] == '0'
            print('PASS package postinst, disabled start and boot; preserved profiles:', 'upgrade' if old else 'fresh install')
        before = (root / 'uci.json').read_bytes()
        execute(['bash','-s'], input='/usr/sbin/taran() { exit 99; }\n' + postinst)
        assert (root / 'uci.json').read_bytes() == before
        print('PASS offline image installation does not touch live config or network')

        for stops in (1, 2):
            for file in (root / "state.json", root / "events.jsonl"):
                file.unlink(missing_ok=True)
            # The explicit stop is also the action used by prerm-pkg.
            script = f'''
. {shlex.quote(str(runtime))}
taran_status() {{ :; }}
taran_teardown() {{ :; }}
/etc/init.d/taran() {{ bash {shlex.quote(str(root / 'etc/rc.common'))} {shlex.quote(str(init))} "$@"; }}
'''
            execute(["bash", "-s"], input=script + "\n".join(["taran_control stop || exit 1"] * stops))
            service = json.loads((root / "state.json").read_text())["taran"]
            assert service["instances"] == {}, service
            assert service["triggers"], "Disabled service lost its UCI reload trigger"
            # This is the second stop issued by stock default_prerm.
            execute(["bash", str(root / "etc/rc.common"), str(init), "stop"])
            assert json.loads((root / "state.json").read_text()) == {}
            events = [json.loads(line) for line in (root / "events.jsonl").read_text().splitlines()]
            assert [item["method"] for item in events] == ["set"] * stops + ["delete"], events
            print(f"PASS stock OpenWrt init: {stops} explicit stop(s), retained trigger, one package deletion")


if __name__ == "__main__":
    main()
