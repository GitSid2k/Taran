#!/usr/bin/env python3
"""Bundle audited GL-MT6000 IPK, pinned installer and corresponding source."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import zipfile


def sha(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('packages', type=Path)
    parser.add_argument('sing_box_source', type=Path)
    args = parser.parse_args()
    project = Path(__file__).resolve().parents[2]
    packages = args.packages.resolve()
    source = args.sing_box_source.resolve()
    git = ['git', '-c', f'safe.directory={project}', '-C', str(project)]
    subprocess.run([*git, 'diff', '--quiet', 'HEAD'], check=True)
    revision = subprocess.check_output([*git, 'rev-parse', 'HEAD'], text=True).strip()
    lock = json.loads((project/'tools/build/sing-box.lock.json').read_text())
    assert sha(source) == lock['source_sha256'], 'Upstream source archive checksum mismatch'
    sdk = json.loads((packages/'sdk.lock.json').read_text())
    assert sdk == json.loads((project/'tools/build/sdk-gl-mt6000.lock.json').read_text())
    for line in (packages/'sources.sha256').read_text().splitlines():
        digest, name = line.split('  ', 1)
        assert name.startswith('packages/') and '..' not in Path(name).parts
        assert sha(project/name) == digest, f'Source differs from build: {name}'
    subprocess.run([sys.executable, str(project/'tools/build/verify-ipk.py'),
                    str(packages), 'aarch64_cortex-a53', '1'], check=True)
    installer = project/'tools/router/taran-install-0.5.1-gl-mt6000.sh'
    pins = dict((name, digest) for digest, name in re.findall(
        r'^([a-f0-9]{64})  (\S+\.ipk)$', installer.read_text(), re.M))
    ipks = sorted(packages.glob('*.ipk'))
    assert set(pins) == {path.name for path in ipks} and len(pins) == 4
    for path in ipks:
        assert sha(path) == pins[path.name], f'Installer pin mismatch: {path.name}'

    stem = 'taran-0.5.1-gl-mt6000-openwrt-24.10.4'
    stage = project/'artifacts'/stem
    destination = project/'artifacts'/(stem+'.zip')
    assert not stage.exists() and not destination.exists(), 'Bundle already exists; preserve released files'
    (stage/'source').mkdir(parents=True)
    (stage/'build-info').mkdir()
    for path in ipks:
        shutil.copyfile(path, stage/path.name)
    shutil.copyfile(installer, stage/installer.name)
    shutil.copyfile(project/'docs/GL_MT6000.md', stage/'README.md')
    for name in ('package-audit.json', 'build-environment.txt', 'sdk.config',
                 'sdk.lock.json', 'awg.lock.json', 'sing-box.lock.json',
                 'feeds.conf', 'sources.sha256'):
        shutil.copyfile(packages/name, stage/'build-info'/name)
    for name in ('BUILD_REPORT.md', 'VERIFICATION.md'):
        shutil.copyfile(project/'docs'/name, stage/'build-info'/name)
    (stage/'build-info/COMMIT').write_text(revision+'\n')
    shutil.copyfile(source, stage/'source/sing-box-1.14.1-source.tar.gz')
    subprocess.run([*git, 'archive', '--format=tar.gz',
                    '--prefix=taran/', '--output='+str(stage/'source/taran-source.tar.gz'),
                    revision], check=True)
    paths = sorted(path for path in stage.rglob('*') if path.is_file())
    (stage/'SHA256SUMS').write_text(''.join(
        f'{sha(path)}  {path.relative_to(stage).as_posix()}\n' for path in paths), encoding='ascii')
    with zipfile.ZipFile(destination, 'x', zipfile.ZIP_DEFLATED, compresslevel=6) as archive:
        for path in sorted(path for path in stage.rglob('*') if path.is_file()):
            archive.write(path, path.relative_to(stage).as_posix())
    with zipfile.ZipFile(destination) as archive:
        assert archive.testzip() is None, 'ZIP CRC failed'
        for line in archive.read('SHA256SUMS').decode().splitlines():
            digest, name = line.split('  ', 1)
            assert hashlib.sha256(archive.read(name)).hexdigest() == digest, name
    checksum = f'{sha(destination)}  {destination.name}\n'
    Path(str(destination)+'.sha256').write_text(checksum, encoding='ascii')
    print('Verified ZIP contents and SHA256:', destination)
    print(checksum, end='')


if __name__ == '__main__':
    main()
