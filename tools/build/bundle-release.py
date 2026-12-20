#!/usr/bin/env python3
"""Build a local Taran release from explicit IPKs. No network or publishing."""
import argparse
import hashlib
import json
from pathlib import Path
import runpy
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[2]
VERIFY = runpy.run_path(str(ROOT/'tools/build/verify-ipk.py'))['verify']
MANIFEST = ROOT/'tools/releases/install.json'
SCRIPT = ROOT/'tools/router/taran-install.sh'
SOURCE = 'sing-box-1.14.1-source.tar.gz'


def sha(data):
    return hashlib.sha256(data).hexdigest()


def sums(files):
    return ''.join(f'{sha(data)}  {name}\n' for name, data in sorted(files.items())).encode()


def bundle(files):
    files = dict(files, SHA256SUMS=sums(files))
    with tempfile.TemporaryFile() as tmp:
        with zipfile.ZipFile(tmp, 'w') as archive:
            for name, data in sorted(files.items()):
                info = zipfile.ZipInfo(name)
                info.external_attr = 0o100644 << 16
                archive.writestr(info, data, compress_type=zipfile.ZIP_DEFLATED)
        with zipfile.ZipFile(tmp) as archive:
            assert sorted(archive.namelist()) == sorted(files)
            assert all(archive.read(name) == data for name, data in files.items())
        tmp.seek(0)
        return tmp.read()


def main():
    if not __debug__:
        raise SystemExit('Do not disable verification with -O')
    parser = argparse.ArgumentParser(description=__doc__)
    for key in ('common', 'r6s', 'mt6000', 'source', 'output'):
        parser.add_argument('--' + key, type=Path, required=True)
    args = parser.parse_args()
    manifest = json.loads(MANIFEST.read_bytes())
    version = manifest['version']
    assert version == '0.6.0' and manifest['repository'] == 'GitSid2k/Taran'
    packages = manifest['packages']
    script = SCRIPT.read_bytes()
    assert b'\r' not in script
    assert f'OFFLINE_SHA256={sha(MANIFEST.read_bytes())}\n'.encode() in script
    assert f'copy_local install.json manifest.json {MANIFEST.stat().st_size}\n'.encode() in script
    assert f'Taran GitHub installer {version}\''.encode() in script
    common = {'install.json': MANIFEST.read_bytes(), SCRIPT.name: script,
              'taran-install.sh.sha256': sums({SCRIPT.name: script}),
              'README.md': (ROOT/'docs/RELEASE_060.md').read_bytes()}
    assets = dict(common)
    source = args.source.read_bytes()
    lock = json.loads((ROOT/'tools/build/sing-box.lock.json').read_bytes())
    assert sha(source) == lock['source_sha256']
    assets[SOURCE] = source
    inputs = {'core': args.common, 'luci': args.common, 'awg_r6s': args.r6s,
              'awg_mt6000': args.mt6000, 'runtime': args.mt6000}
    assert set(packages) == set(inputs)
    for key, folder in inputs.items():
        entry = packages[key]
        name = entry['file']
        assert name == '{name}_{version}_{arch}.ipk'.format(**entry)
        assert Path(name).name == name and name not in assets
        assert entry['release'] == 'v' + version
        path = folder/name
        assert path.is_file() and not path.is_symlink()
        arch = 'aarch64_generic' if key == 'awg_r6s' else 'aarch64_cortex-a53'
        report = VERIFY(path, arch)
        data = path.read_bytes()
        assert len(data) == entry['size'] and sha(data) == report['sha256'] == entry['sha256']
        for field, expected in [('Package','name'), ('Architecture','arch'), ('Version','version')]:
            assert report['control'][field] == entry[expected], field
        assets[name] = data
    for board, label, release in [('r6s', 'r6s', '24.10.2'), ('mt6000', 'gl-mt6000', '24.10.4')]:
        assert manifest['targets'][board]['awg'] == 'awg_' + board
        assert manifest['targets'][board]['tested_release'] == release
        files = dict(common)
        keys = ['core', 'luci', 'awg_' + board]
        if board == 'mt6000':
            keys.append('runtime')
            files['source/' + SOURCE] = source
        for key in keys:
            name = packages[key]['file']
            files[name] = assets[name]
        assets[f'taran-{version}-{label}-openwrt-{release}.zip'] = bundle(files)
    assets['SHA256SUMS'] = sums(assets)
    # No wildcard copying from artifacts, no overwriting existing bundles.
    args.output.parent.mkdir(parents=True, exist_ok=True)
    if args.output.exists():
        raise SystemExit('Output exists. Use a fresh directory.')
    with tempfile.TemporaryDirectory(dir=args.output.parent) as tmp:
        draft = Path(tmp)/'release'
        draft.mkdir()
        for name, data in assets.items():
            (draft/name).write_bytes(data)
            assert (draft/name).read_bytes() == data
        draft.rename(args.output)
    print('Verified', len(packages), 'IPKs, two deterministic ZIPs and checksums.')


if __name__ == '__main__':
    main()
