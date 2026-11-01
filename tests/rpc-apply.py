#!/usr/bin/env python3
"""Verify detached RPC applies with isolated fake commands, no router/network."""
import json
from pathlib import Path
import shutil
import subprocess
import tempfile
import time

project = Path(__file__).resolve().parents[1]
plugin = (project / 'packages/taran-core/files/usr/libexec/rpcd/taran').read_text()
interpreters = [['sh']]
if shutil.which('busybox'):
    interpreters.append(['busybox', 'ash'])

for interpreter in interpreters:
    with tempfile.TemporaryDirectory(prefix='taran-rpc-') as directory:
        root = Path(directory)
        cli = root / 'taran'
        cli.write_text('''#!/bin/sh
case "$1" in
apply)
    touch "$(dirname "$0")/started"
    while [ ! -f "$(dirname "$0")/release" ]; do sleep .02; done
    touch "$(dirname "$0")/finished"
    ;;
status) printf '{"state":"starting","enabled_requested":true,"apply_queued":%s}\n' "${TARAN_APPLY_QUEUED:-0}" ;;
*) exit 99 ;;
esac
''')
        cli.chmod(0o755)
        rpc = root / 'rpc'
        rpc.write_text(plugin.replace('/usr/sbin/taran', str(cli)))
        try:
            # A synchronous apply or leaked stdout/stderr pipe would time out.
            result = subprocess.run([*interpreter, str(rpc), 'call', 'apply'],
                                    input='', text=True, capture_output=True, timeout=3, check=True)
            assert result.stderr == '', result.stderr
            assert json.loads(result.stdout)['apply_queued'] == 1
            for _ in range(100):
                if (root / 'started').exists(): break
                time.sleep(.01)
            assert (root / 'started').exists()
            assert not (root / 'finished').exists(), 'Apply must still be alive after RPC exits'
        finally:
            (root / 'release').touch()
            for _ in range(200):
                if (root / 'finished').exists(): break
                time.sleep(.01)
        assert (root / 'finished').exists(), 'Detached operation did not finish'
        print('PASS detached RPC apply closes inherited pipes and completes under ' + ' '.join(interpreter))

validation = (project / 'packages/taran-core/files/usr/lib/taran/validation.sh').read_text()
for interpreter in interpreters:
    def parse(value, kind='geosite', valid=True):
        result = subprocess.run([*interpreter, '-c', validation + '\ntaran_categories "$1" "$2"', 'test', kind, value],
                                text=True, capture_output=True, timeout=5)
        assert (result.returncode == 0) == valid, (kind, result.returncode, result.stderr)
        return result.stdout.strip()
    assert parse('GEOSITE:YouTube, telegram;\r\nyoutube\tgeosite:google@!cn') == 'youtube telegram google@!cn'
    assert parse('RU;geoip:us\nru', 'geoip') == 'ru us'
    values = ['test-' + str(i) for i in range(1024)]
    assert parse(','.join(values + values)).split() == values
    for value in [' '.join(values + ['extra']), 'x' * 98305, 'geoip:ru', 'safe\n../unsafe', 'safe *', '$(echo unsafe)', ',; \n']:
        parse(value, valid=False)
    print('PASS bulk category parser, deduplication, invalid tokens and limits under ' + ' '.join(interpreter))
