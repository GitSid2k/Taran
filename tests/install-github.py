#!/usr/bin/env python3
"""GitHub installer tests with real IPK archives and isolated command doubles.

No network, package manager, credentials or router configuration are accessed.
"""
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import tarfile
import tempfile
import time
import unittest

PROJECT = Path(__file__).resolve().parents[1]
SOURCE = PROJECT / 'tools/router/taran-install.sh'
MANIFEST = PROJECT / 'tools/releases/install.json'
DEPS = ['libc', 'uci', 'jshn', 'rpcd', 'firewall4', 'ip-full', 'ca-bundle', 'uclient-fetch', 'luci-base']
TOKEN = 'github_pat_TEST_ONLY_NOT_A_CREDENTIAL'

DOUBLE = r'''#!/usr/bin/python3
import json, os, pathlib, re, shutil, sys, time
root=pathlib.Path(os.environ['TARAN_FIXTURE_ROOT'])
mode=os.environ.get('TARAN_FIXTURE_MODE','')
name=pathlib.Path(sys.argv[0]).name; args=sys.argv[1:]
def event(text):
    with (root/'events').open('a') as f: f.write(text+'\n')
def load(name):
    path=root/'etc/config'/name
    return json.loads(path.read_text()) if path.exists() else {}
def save(name,data): (root/'etc/config'/name).write_text(json.dumps(data))
def executable(path):
    shutil.copyfile(root/'bin/id',root/path); (root/path).chmod(0o755)
if name=='id': print('0')
elif name=='uname': print('x86_64' if mode=='cpu' else 'aarch64' if args==['-m'] else '6.1.118')
elif name=='df': print('Filesystem 1024-blocks Used Available Capacity Mounted\ntest 1000000 0 '+('10' if mode=='space' else '1000000')+' 0% /')
elif name=='stat': print('0:'+oct(pathlib.Path(args[-1]).stat().st_mode & 0o777)[2:])
elif name=='ubus':
    assert args==['call','system','board'], args
    gl=(root/'gl').exists()
    print(json.dumps({'board_name':'wrong' if mode=='board' else 'glinet,gl-mt6000' if gl else 'friendlyelec,nanopi-r6s',
      'release':{'version':'25.12.5' if mode=='firmware' else '24.10.4' if gl else '24.10.2',
      'target':'wrong' if mode=='target' else 'mediatek/filogic' if gl else 'rockchip/armv8'}}))
elif name=='jsonfilter':
    data=json.loads(pathlib.Path(args[args.index('-i')+1]).read_text() if '-i' in args else sys.stdin.read())
    expression=args[args.index('-e')+1]
    try:
        for field in re.findall(r'\.([a-zA-Z0-9_]+)|\[([0-9]+)\]',expression):
            data=data[field[0]] if field[0] else data[int(field[1])]
    except (KeyError,IndexError): sys.exit(1)
    print(str(data).lower() if isinstance(data,bool) else data)
elif name=='uci':
    args=[a for a in args if a!='-q']; operation=args[0]
    if operation=='changes':
        if mode=='pending': print('taran.global.active_node=unsaved')
    elif operation in ('commit','revert'): event('uci '+operation)
    elif operation=='get':
        fields=args[1].split('.'); data=load(fields[0])
        for field in fields[1:]:
            if field not in data: sys.exit(1)
            data=data[field]
        print(data.get('.type','') if isinstance(data,dict) else data)
    elif operation=='set':
        key,value=args[1].split('=',1); package,section,field=key.split('.')
        data=load(package); data[section][field]=value; save(package,data); event('uci set '+key)
    else: raise AssertionError(args)
elif name=='curl':
    assert args[0]=='-q'
    assert args[args.index('--proto')+1]=='=https'
    assert args[args.index('--proto-redir')+1]=='=https'
    assert not any('github_pat_' in a or 'Authorization:' in a for a in args)
    assert '--insecure' not in args and '--location-trusted' not in args
    auth=pathlib.Path(args[args.index('--config')+1]).read_text()
    output=pathlib.Path(args[args.index('--output')+1]); url=args[-1]
    event('fetch '+url)
    if (root/'private').exists() and 'github_pat_TEST_ONLY_NOT_A_CREDENTIAL' not in auth:
        output.write_text('{}'); print('404',end=''); sys.exit(22)
    manifest=json.loads((root/'manifest.json').read_text())
    entries=list(manifest['packages'].values())
    if '/contents/tools/releases/install.json?ref=main' in url: data=(root/'manifest.json').read_bytes()
    elif '/releases/tags/' in url:
        tag=url.rsplit('/',1)[-1]
        assets=[dict(name=p['file'],id=i+1,size=p['size'],digest='sha256:'+p['sha256']) for i,p in enumerate(entries) if p['release']==tag]
        data=json.dumps({'tag_name':tag,'draft':False,'assets':assets}).encode()
    elif '/releases/assets/' in url:
        p=entries[int(url.rsplit('/',1)[-1])-1]; data=(root/'packages'/p['file']).read_bytes()
        if mode=='download': print('503',end=''); sys.exit(22)
        if mode=='checksum': data=bytes([data[0]^1])+data[1:]
    else: raise AssertionError(url)
    output.write_bytes(data); print('200',end='')
elif name=='opkg':
    db=json.loads((root/'pkgdb').read_text())
    if args==['print-architecture']:
        print('arch all 1\n'+('arch wrong 10' if mode=='arch' else 'arch aarch64_generic 10\narch aarch64_cortex-a53 30'))
    elif args[0]=='status':
        if args[1] not in db: sys.exit(1)
        print('Package: '+args[1]+'\nVersion: '+db[args[1]]+'\nStatus: install user installed')
    elif args[0]=='compare-versions':
        left=tuple(map(int,re.findall(r'\d+',args[1]))); right=tuple(map(int,re.findall(r'\d+',args[3])))
        sys.exit(0 if (left>right if args[2]=='>' else left>=right) else 1)
    elif args[:2]==['--noaction','install']:
        event('preflight'); sys.exit(1 if mode=='preflight' else 0)
    elif args[0]=='install':
        event('install '+','.join(pathlib.Path(a).name for a in args[1:] if not a.startswith('--')))
        (root/'install-started').touch()
        if mode=='hold':
            while not (root/'release').exists(): time.sleep(.01)
        save('taran',{'global':{'.type':'taran','enabled':'0','autostart':'0','failure_policy':'direct'}})
        executable('usr/sbin/taran'); executable('usr/libexec/taran-amneziawg-go')
        if mode=='install-failure': sys.exit(1)
        for a in args[1:]:
            if a.startswith('--'): continue
            package,version,_=pathlib.Path(a).name.split('_',2); db[package]=version
            if package=='taran-sing-box': executable('bin/sing-box')
        if mode=='post-version': db['taran-core']='0.0.0-r1'
        (root/'pkgdb').write_text(json.dumps(db))
    else: raise AssertionError(args)
elif name=='sing-box': print('sing-box version '+('1.12.0' if mode=='runtime' else '1.14.1'))
elif name=='taran':
    if args==['stop']:
        data=load('taran'); data['global']['enabled']='0'; save('taran',data); event('taran stop')
    elif args==['status']: print(json.dumps({'enabled_requested':load('taran')['global']['enabled']=='1'}))
    else: raise AssertionError(args)
elif name=='taran-amneziawg-go': print('Taran 0.5.1 / amneziawg-go v3.1.20260828')
elif name=='rpcd': event('rpcd '+ ' '.join(args))
else: raise AssertionError((name,args))
'''


def tar_bytes(files):
    output = io.BytesIO()
    with tarfile.open(fileobj=output, mode='w:gz') as archive:
        for name, content in files.items():
            member = tarfile.TarInfo('./' + name); member.size = len(content)
            archive.addfile(member, io.BytesIO(content))
    return output.getvalue()


class Install(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory(prefix='taran-github-test-')
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        for folder in ('bin', 'root', 'tmp', 'var/lock', 'var/run/taran', 'etc/config', 'etc/init.d', 'dev/net', 'sys/class/misc/tun', 'proc', 'packages', 'usr/sbin', 'usr/libexec'):
            (self.root / folder).mkdir(parents=True, exist_ok=True)
        (self.root / 'dev/net/tun').touch()
        (self.root / 'proc/meminfo').write_text('MemAvailable: 1000000 kB\n')
        for name in ('id', 'uname', 'df', 'stat', 'ubus', 'jsonfilter', 'uci', 'curl', 'opkg', 'sing-box'):
            self.executable('bin/' + name)
        for name in ('etc/init.d/rpcd', 'usr/sbin/taran', 'usr/libexec/taran-amneziawg-go'):
            self.executable(name)
        self.original = {'global': {'.type': 'taran', 'enabled': '1', 'autostart': '1', 'failure_policy': 'block', 'active_node': 'one'},
                         'one': {'.type': 'node', 'password': 'PRIVATE_PROFILE', 'protocol': 'hysteria2'},
                         'rule': {'.type': 'rule', 'category': 'youtube telegram', 'node': 'one'}}
        self.passwall = b'PRIVATE_PASSWALL_PROFILE\n'
        (self.root / 'etc/config/taran').write_text(json.dumps(self.original))
        (self.root / 'etc/config/passwall2').write_bytes(self.passwall)
        self.db = dict.fromkeys(DEPS, '1.0-r1')
        self.db.update({'taran-core': '0.5.1-r1', 'luci-app-taran': '0.5.1-r1', 'taran-awg': '0.5.1-r1'})
        self.write_db()
        self.manifest = json.loads(MANIFEST.read_text())
        self.make_packages()
        text = SOURCE.read_text()
        text = text.replace('[ -c /dev/net/tun ]', '[ -f /dev/net/tun ]')
        prefixes = ('/root/', '/tmp/', '/var/', '/etc/', '/dev/net/', '/sys/', '/proc/meminfo', '/usr/sbin/taran', '/usr/libexec/taran-amneziawg-go')
        text = re.sub('|'.join(map(re.escape, prefixes)), lambda match: str(self.root) + match[0], text)
        text = text.replace('PATH=/usr/sbin:/usr/bin:/sbin:/bin', 'PATH=' + str(self.root / 'bin') + ':/usr/bin:/bin')
        text = text.replace('require_free /root ', 'require_free ' + str(self.root / 'root') + ' ')
        text = text.replace('require_free /tmp ', 'require_free ' + str(self.root / 'tmp') + ' ')
        self.script = self.root / 'installer.sh'; self.script.write_text(text)
        self.env = {**os.environ, 'TARAN_FIXTURE_ROOT': str(self.root), 'TARAN_FIXTURE_MODE': ''}
        self.shell = [shutil.which('busybox'), 'ash'] if os.environ.get('TARAN_TEST_BUSYBOX') else ['/bin/sh']

    def executable(self, name):
        path = self.root / name; path.write_text(DOUBLE); path.chmod(0o755)

    def write_db(self): (self.root / 'pkgdb').write_text(json.dumps(self.db))

    def make_packages(self, bad_metadata=False, extra_dep=False):
        for key, package in self.manifest['packages'].items():
            deps = {'core': ', '.join(DEPS[:-1]), 'luci': 'libc, luci-base, taran-core (>= ' + self.manifest['packages']['core']['version'] + ')',
                    'runtime': 'libc, ca-bundle'}.get(key, 'libc, taran-core')
            if extra_dep and key == 'core': deps += ', kmod-unsafe'
            arch = 'wrong' if bad_metadata and key == 'core' else package['arch']
            control = f"Package: {package['name']}\nVersion: {package['version']}\nArchitecture: {arch}\nDepends: {deps}\n".encode()
            data = tar_bytes({'debian-binary': b'2.0\n', 'control.tar.gz': tar_bytes({'control': control}), 'data.tar.gz': tar_bytes({})})
            package.update(size=len(data), sha256=hashlib.sha256(data).hexdigest())
            (self.root / 'packages' / package['file']).write_bytes(data)
        (self.root / 'manifest.json').write_text(json.dumps(self.manifest))

    def events(self):
        path = self.root / 'events'; return path.read_text() if path.exists() else ''

    def run_install(self, mode='', action='install', expected=0, options=()):
        self.env['TARAN_FIXTURE_MODE'] = mode
        result = subprocess.run([*self.shell, str(self.script), action, *options], env=self.env, capture_output=True, text=True, timeout=40)
        self.assertEqual(result.returncode, expected, (result.stdout, result.stderr))
        self.assertNotIn('PRIVATE', result.stdout + result.stderr)
        self.assertNotIn(TOKEN, result.stdout + result.stderr)
        self.assertFalse((self.root / 'var/lock/taran-github-install').exists())
        self.assertEqual(list((self.root / 'tmp').iterdir()), [])
        self.assertEqual((self.root / 'etc/config/passwall2').read_bytes(), self.passwall)
        return result

    def assert_untouched(self):
        self.assertNotIn('install ', self.events()); self.assertNotIn('taran stop', self.events())
        self.assertEqual(json.loads((self.root / 'etc/config/taran').read_text()), self.original)

    def assert_preserved_disabled(self):
        config = json.loads((self.root / 'etc/config/taran').read_text())
        self.assertEqual(config['one'], self.original['one']); self.assertEqual(config['rule'], self.original['rule'])
        self.assertEqual([config['global'][key] for key in ('enabled', 'autostart', 'failure_policy')], ['0', '0', 'direct'])

    def test_upgrade_preserves_profiles_and_downloads_before_stopping(self):
        self.run_install(); self.assert_preserved_disabled()
        events = self.events(); self.assertLess(events.rindex('fetch '), events.index('taran stop'))
        self.assertLess(events.index('preflight'), events.index('taran stop'))
        state = next((self.root / 'root').glob('taran-github.*'))
        self.assertEqual(json.loads((state / 'taran.uci').read_text()), self.original)
        self.assertEqual((state / 'taran.uci').stat().st_mode & 0o777, 0o600)
        self.assertEqual((state / 'result').read_text().strip(), 'installed-disabled')

    def test_clean_mt6000_installs_matching_awg_and_missing_runtime(self):
        (self.root / 'gl').touch(); (self.root / 'bin/sing-box').unlink(); (self.root / 'etc/config/taran').unlink()
        self.db = dict.fromkeys(DEPS, '1.0-r1'); self.write_db()
        self.run_install()
        self.assertIn('taran-awg_0.5.1-r1_aarch64_cortex-a53.ipk', self.events())
        self.assertIn('taran-sing-box_1.14.1-r1_aarch64_cortex-a53.ipk', self.events())
        self.assertNotIn('taran stop', self.events())

    def test_r6s_selects_generic_awg(self):
        del self.db['taran-awg']; self.write_db(); self.run_install()
        self.assertIn('taran-awg_0.5.1-r1_aarch64_generic.ipk', self.events())
        self.assertNotIn('taran-sing-box_', self.events())

    def test_check_downloads_and_verifies_without_changes(self):
        self.run_install(action='check'); self.assert_untouched(); self.assertIn('preflight', self.events())
        self.assertEqual(list((self.root / 'root').iterdir()), [])

    def test_current_installation_is_noop_even_when_running(self):
        self.db.update({'taran-core': '0.5.3-r1', 'luci-app-taran': '0.5.3-r1'}); self.write_db()
        self.assertIn('UP TO DATE', self.run_install().stdout); self.assert_untouched()
        self.assertNotIn('/releases/assets/', self.events())

    def test_explicit_reinstall_updates_same_version(self):
        self.db.update({'taran-core': '0.5.3-r1', 'luci-app-taran': '0.5.3-r1'}); self.write_db()
        self.run_install(options=['--reinstall']); self.assert_preserved_disabled(); self.assertIn('install ', self.events())

    def test_hardware_firmware_cpu_arch_space_and_runtime_fail_closed(self):
        for mode in ('board', 'firmware', 'target', 'cpu', 'arch', 'space', 'runtime'):
            with self.subTest(mode=mode): self.run_install(mode=mode, expected=1); self.assert_untouched()

    def test_missing_tun_and_dependency(self):
        (self.root / 'dev/net/tun').unlink(); self.run_install(expected=1); self.assert_untouched()
        (self.root / 'dev/net/tun').touch(); del self.db['ip-full']; self.write_db()
        self.run_install(expected=1); self.assert_untouched()

    def test_newer_package_cannot_be_downgraded(self):
        self.db['taran-core'] = '0.6.0-r1'; self.write_db(); self.run_install(expected=1); self.assert_untouched()

    def test_preparing_and_pending_edits_are_preserved(self):
        self.run_install(mode='pending', expected=1); self.assert_untouched()
        (self.root / 'var/run/taran/prepare.lock').mkdir()
        self.run_install(expected=1); self.assert_untouched()

    def test_network_checksum_and_preflight_failure_do_not_touch_config(self):
        for mode in ('download', 'checksum', 'preflight'):
            with self.subTest(mode=mode): self.run_install(mode=mode, expected=1); self.assert_untouched()

    def test_metadata_and_unknown_dependencies_fail_before_install(self):
        self.make_packages(bad_metadata=True); self.run_install(expected=1); self.assert_untouched()
        self.make_packages(extra_dep=True); self.run_install(expected=1); self.assert_untouched()
        self.make_packages()
        for field, value, error in [('version', '0.5.3-r1\n../../invalid', 'Invalid package version'),
                                    ('release', 'v0.5.3\n../../invalid', 'Invalid release tag'),
                                    ('sha256', 'a' * 64 + '\ninvalid', 'Invalid package hash')]:
            original = self.manifest['packages']['core'][field]
            self.manifest['packages']['core'][field] = value
            (self.root / 'manifest.json').write_text(json.dumps(self.manifest))
            with self.subTest(field=field):
                before = self.events()
                result = self.run_install(expected=1); self.assert_untouched()
                self.assertIn(error, result.stderr)
                self.assertNotIn('/Taran/releases/', self.events()[len(before):])
            self.manifest['packages']['core'][field] = original

    def test_failed_install_restores_profiles_disabled(self):
        self.run_install(mode='install-failure', expected=1); self.assert_preserved_disabled()
        state = next((self.root / 'root').glob('taran-github.*'))
        self.assertEqual((state / 'result').read_text().strip(), 'failed')

    def test_postinstall_version_failure_restores_profiles(self):
        self.run_install(mode='post-version', expected=1); self.assert_preserved_disabled()

    def test_private_repository_token_uses_config_not_argv_and_is_cleaned(self):
        (self.root / 'private').touch(); token = self.root / 'token'; token.write_text(TOKEN); token.chmod(0o600)
        self.run_install(options=['--token-file', str(token)]); self.assert_preserved_disabled()
        for path in (self.root / 'root').rglob('*'):
            if path.is_file(): self.assertNotIn(TOKEN, path.read_text())

    def test_private_without_token_and_insecure_token_file_fail_closed(self):
        (self.root / 'private').touch(); self.run_install(expected=1); self.assert_untouched()
        token = self.root / 'token'; token.write_text(TOKEN); token.chmod(0o644)
        self.run_install(expected=1, options=['--token-file', str(token)]); self.assert_untouched()

    def test_manifest_channel_can_advance_without_changing_installer(self):
        self.manifest['version'] = '0.5.4'
        for key in ('core', 'luci'):
            package = self.manifest['packages'][key]; package.update(version='0.5.4-r1', release='v0.5.4')
            package['file'] = package['name'] + '_0.5.4-r1_all.ipk'
        self.make_packages(); self.run_install(); self.assertIn('taran-core_0.5.4-r1_all.ipk', self.events())

    def test_hangup_during_opkg_does_not_interrupt_install(self):
        self.env['TARAN_FIXTURE_MODE'] = 'hold'
        process = subprocess.Popen([*self.shell, str(self.script), 'install'], env=self.env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        try:
            for _ in range(1000):
                if (self.root / 'install-started').exists() or process.poll() is not None: break
                time.sleep(.01)
            self.assertIsNone(process.poll())
            self.assertTrue((self.root / 'install-started').exists())
            process.send_signal(signal.SIGHUP); (self.root / 'release').touch()
            stdout, stderr = process.communicate(timeout=20)
            self.assertEqual(process.returncode, 0, (stdout, stderr)); self.assert_preserved_disabled()
        finally:
            (self.root / 'release').touch()
            if process.poll() is None: process.terminate(); process.wait(timeout=20)


if __name__ == '__main__': unittest.main(verbosity=2)
