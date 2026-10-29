#!/usr/bin/env python3
"""Real host opkg resolver against the built IPK in an isolated offline root."""
import hashlib
import io
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile

packages, sdk, upstream = (Path(x).resolve() for x in sys.argv[1:4])
opkg = sdk/'staging_dir/host/bin/opkg'
deps = ['libc','uci','jshn','rpcd','firewall4','ip-full','ca-bundle','uclient-fetch','luci-base']

def binary(package):
    with tarfile.open(package,'r:*') as outer:
        payload=outer.extractfile(next(x for x in outer if x.name.endswith('data.tar.gz'))).read()
    with tarfile.open(fileobj=io.BytesIO(payload),mode='r:gz') as archive:
        return archive.extractfile(next(x for x in archive if x.name.lstrip('./')=='usr/bin/sing-box')).read()

assert hashlib.sha256(upstream.read_bytes()).hexdigest()=='706e127fe7606be746fc2e245cb396d99768afdd6921509647f2915263b07b77'
runtime=packages/'taran-sing-box_1.14.1-r1_aarch64_cortex-a53.ipk'
print('Expected upstream ELF SHA256:',hashlib.sha256(binary(upstream)).hexdigest(),flush=True)
assert binary(runtime)==binary(upstream), 'The upstream runtime binary must remain unchanged'
print('PASS runtime binary is byte-for-byte identical to the SHA256-pinned official OpenWrt build')
print('Runtime ELF SHA256:',hashlib.sha256(binary(runtime)).hexdigest())

with tempfile.TemporaryDirectory(prefix='taran-opkg-mt6000-') as tmp:
    root=Path(tmp); database=root/'usr/lib/opkg'; database.mkdir(parents=True)
    (root/'tmp').mkdir()
    if len(sys.argv)>4:
        executable=root/'runtime-elf'; executable.write_bytes(binary(runtime))
        metadata=subprocess.check_output([sys.argv[4],'version','-m',str(executable)],text=True)
        for required in ('GOOS=linux','GOARCH=arm64','with_gvisor','with_quic','with_utls','with_musl'):
            assert required in metadata, 'Missing runtime build feature: '+required
        print('PASS upstream build metadata includes Linux ARM64, musl, gVisor, QUIC and uTLS')
    status=database/'status'
    status.write_text(''.join(f'Package: {name}\nVersion: 999.0-r1\nArchitecture: all\nStatus: install ok installed\n\n' for name in deps))
    conf=root/'opkg.conf'
    conf.write_text('dest root /\nlists_dir ext /var/opkg-lists\narch all 1\narch noarch 1\narch aarch64_cortex-a53 10\n')
    prefix=[str(opkg),'-f',str(conf),'--offline-root',str(root)]
    before=status.read_bytes()
    result=subprocess.run([*prefix,'--noaction','install',*map(str,sorted(packages.glob('*.ipk')))],text=True,capture_output=True)
    assert result.returncode==0,(result.stdout,result.stderr)
    assert status.read_bytes()==before, 'Dry-run changed the database'
    assert not (root/'usr/bin/sing-box').exists(), 'Dry-run installed a payload'
    print('PASS real opkg resolves all four packages on an isolated aarch64_cortex-a53 root without writes')
    with status.open('a') as out:
        out.write('Package: sing-box\nVersion: 1.14.1\nArchitecture: aarch64_cortex-a53\nStatus: install ok installed\n\n')
    result=subprocess.run([*prefix,'--noaction','install',str(runtime)],text=True,capture_output=True)
    assert result.returncode!=0 and 'conflict' in (result.stdout+result.stderr).lower(),(result.stdout,result.stderr)
    print('PASS runtime package refuses to replace a separate installed sing-box')
