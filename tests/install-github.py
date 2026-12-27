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
MANIFEST = PROJECT / 'tools/releases/0.6.1.json'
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
    if args[:3]==['call','service','delete']:
        event('ubus service delete'); sys.exit(0)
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
        if mode=='pending-pw' and args[1]=='passwall2': print('PRIVATE_EDIT')
    elif operation in ('commit','revert'): event('uci '+operation)
    elif operation=='get':
        fields=args[1].split('.'); data=load(fields[0])
        if fields[1]=='@global[0]': fields[1]='global'
        if fields[1]=='@defaults[0]': print('1' if mode=='flow' else '0'); sys.exit(0)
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
    prefix=''
    if 'apk' in manifest:
        board='mt6000' if (root/'gl').exists() else 'r6s'
        prefix=board+'-'
        entries=list(manifest['apk'][board]['packages'].values())
    if '/contents/tools/releases/install.json?ref=main' in url:
        if mode!='legacy' and not prefix: manifest['schema']=2
        data=json.dumps(manifest).encode()
    elif '/releases/tags/' in url:
        tag=url.rsplit('/',1)[-1]
        assets=[dict(name=prefix+p['file'],id=i+1,size=p['size'],digest='sha256:'+p['sha256']) for i,p in enumerate(entries) if p['release']==tag]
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
    elif args==['update']: event('dep update')
    elif args[:2]==['--noaction','install']:
        if mode=='dep-upgrade': print('Upgrading kernel on root')
        event('preflight'); sys.exit(1 if mode=='preflight' else 0)
    elif args[0]=='install' and args[1] in ('ip-full','kmod-tun'):
        event('deps '+' '.join(args[1:]))
        for dep in args[1:]:
            db[dep]='1.0-r1'
            if dep=='kmod-tun': (root/'dev/net/tun').touch()
        (root/'pkgdb').write_text(json.dumps(db))
    elif args[0]=='install':
        assert load('taran').get('global',{}).get('enabled','0')=='0'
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
elif name=='sync': pass
elif name=='ip':
    event('ip '+' '.join(args))
    if 'del' in args: sys.exit(2)
elif name=='nft':
    event('nft '+' '.join(args))
    if args[:2]==['-a','list']: print('comment "taran-tun-out" # handle 42\ncomment "passwall2" # handle 43')
    if args==['list','tables'] and (root/'leftover').exists(): print('table inet taran')
elif name=='passwall2':
    event('passwall2 '+args[0])
    marker=root/'pw-proc/101/cmdline'
    if args==['stop']:
        if mode!='pw-stuck': marker.unlink(missing_ok=True)
        if mode=='pw-stop-error': sys.exit(1)
    elif args==['restart']:
        if mode=='retry' and not (root/'retry').exists():
            (root/'retry').touch(); sys.exit(1)
        if mode!='no-process' or (root/'permit-restart').exists():
            marker.write_bytes((str(root)+'/tmp/etc/passwall2/bin/xray\0-c\0/acl_default.json\0').encode())
    else: raise AssertionError(args)
elif name=='taran':
    if args==['stop']:
        if mode=='core-stop-error' and (root/'handover').exists(): sys.exit(1)
        data=load('taran'); data['global']['enabled']='0'; save('taran',data); event('taran stop')
    elif args==['status']:
        cfg=load('taran')['global']; enabled=cfg['enabled']=='1'
        ready=enabled and not (root/'lost').exists()
        if mode=='wait' and not (root/'waited').exists():
            (root/'waited').touch(); ready=False
        event('status '+str(ready))
        print(json.dumps({'enabled_requested':enabled,'runtime_ready':ready,
          'failure_policy':cfg.get('failure_policy','direct'),
          'lan_guard_installed':ready and mode!='no-guard' and cfg.get('failure_policy')=='block'}))
    elif args==['apply']:
        event('taran apply')
        assert load('taran')['global']['enabled']=='1'
        if mode=='apply-error': sys.exit(1)
    elif args==['validate']:
        event('validate')
        if mode=='validation-error': sys.exit(1)
    elif args==['start']:
        event('taran start'); (root/'handover').touch()
        if mode=='start-error': sys.exit(1)
        data=load('taran'); data['global']['enabled']='1'; save('taran',data)
    else: raise AssertionError(args)
elif name=='taran-amneziawg-go':
    if args==['cleanup']: event('awg cleanup')
    else: print('Taran 0.5.1 / amneziawg-go v3.1.20260828')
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


class InstallerFixture(unittest.TestCase):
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
        prefixes = ('/root/', '/tmp/', '/var/', '/etc/', '/dev/net/', '/sys/', '/proc/meminfo', '/usr/sbin/taran', '/usr/libexec/taran-amneziawg-go', '/lib/functions.sh', '/usr/lib/taran/', '/usr/share/libubox/')
        text = re.sub(r'(?<!/proc)(?:' + '|'.join(map(re.escape, prefixes)) + ')',
                      lambda match: str(self.root) + match[0], text)
        text = text.replace('PATH=/usr/sbin:/usr/bin:/sbin:/bin', 'PATH=' + str(self.root / 'bin') + ':/usr/bin:/bin')
        text = text.replace('require_free /root ', 'require_free ' + str(self.root / 'root') + ' ')
        text = text.replace('require_free /tmp ', 'require_free ' + str(self.root / 'tmp') + ' ')
        text = text.replace('/proc/[0-9]*/cmdline', str(self.root)+'/pw-proc/[0-9]*/cmdline')
        self.script = self.root / 'installer.sh'; self.script.write_text(text)
        self.env = {**os.environ, 'TARAN_FIXTURE_ROOT': str(self.root), 'TARAN_FIXTURE_MODE': ''}
        self.shell = [shutil.which('busybox'), 'ash'] if os.environ.get('TARAN_TEST_BUSYBOX') else ['/bin/sh']

    def executable(self, name):
        path = self.root / name; path.write_text(DOUBLE); path.chmod(0o755)

    def write_db(self): (self.root / 'pkgdb').write_text(json.dumps(self.db))

    def mark_current(self):
        for key in ('core', 'luci'):
            package = self.manifest['packages'][key]
            self.db[package['name']] = package['version']
        self.write_db()

    def make_packages(self, bad_metadata=False, extra_dep=False):
        for key, package in self.manifest['packages'].items():
            deps = {'core': ', '.join(DEPS[:-1]), 'luci': 'libc, luci-base, taran-core (>= ' + self.manifest['packages']['core']['version'] + ')',
                    'runtime': 'libc, ca-bundle', 'runtime_r6s': 'libc, ca-bundle'}.get(key, 'libc, taran-core')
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

class Install(InstallerFixture):
    def assert_restored(self):
        self.assertEqual((self.root/'etc/config/taran').read_text(), json.dumps(self.original))
        self.assertEqual(self.events().count('taran apply'), int(self.original['global']['enabled']))
        self.assertNotIn('taran start', self.events())
        self.assertNotIn('passwall2 ', self.events())

    def offline_fixture(self):
        # Verify the script against its versioned offline manifest before
        # replacing the IPK sizes and hashes with the test fixture.
        original = MANIFEST.read_bytes()
        fixture = (self.root/'manifest.json').read_bytes()
        bundle = self.root/'packages'
        (bundle/'install.json').write_bytes(fixture)
        script = self.script.read_text()
        pin = hashlib.sha256(original).hexdigest()
        size = f'copy_local install.json manifest.json {len(original)}'
        self.assertIn('OFFLINE_SHA256=' + pin, script)
        self.assertIn(size, script)
        self.script.write_text(script.replace(pin, hashlib.sha256(fixture).hexdigest())
                               .replace(size, f'copy_local install.json manifest.json {len(fixture)}'))
        return bundle

    def test_offline_preserves_ordered_mixed_rules_and_uses_no_github(self):
        self.original.update({
            'vpn': {'.type':'node', 'protocol':'amneziawg', 'awg_config':'PRIVATE_EXAMPLE'},
            'mixed': {'.type':'rule', 'kind':'mixed', 'domain_list':'domain:example.org geosite:youtube',
                      'ip_list':'geoip:us 192.0.2.0/24', 'action':'proxy', 'node':'vpn'},
            'last': {'.type':'rule', 'kind':'geosite', 'category':'test', 'action':'block'}})
        (self.root/'etc/config/taran').write_text(json.dumps(self.original))
        bundle = self.offline_fixture()
        self.run_install(options=['--offline', str(bundle)])
        self.assert_restored()
        result = json.loads((self.root/'etc/config/taran').read_text())
        self.assertEqual(list(result), list(self.original))
        for section in self.original:
            if section != 'global': self.assertEqual(result[section], self.original[section])
        self.assertNotIn('fetch ', self.events())
        self.assertIn('preflight', self.events())

    def test_offline_rejects_tampering_or_wrong_bundle_before_stop(self):
        bundle = self.offline_fixture()
        args = ['--offline', str(bundle)]
        self.run_install(options=args + ['--token-file', 'unused'], expected=1)
        self.assert_untouched()
        for key in ('core', 'awg_r6s', 'manifest'):
            with self.subTest(key=key):
                path = bundle/('install.json' if key=='manifest' else self.manifest['packages'][key]['file'])
                data = path.read_bytes()
                if key == 'awg_r6s': path.unlink()
                else: path.write_bytes(bytes([data[0]^1])+data[1:])
                self.run_install(options=args, expected=1)
                self.assert_untouched()
                path.write_bytes(data)
        self.assertNotIn('fetch ', self.events())
        self.assertNotIn('preflight', self.events())

    def test_rejects_stale_online_channel(self):
        self.manifest['version'] = '0.6.0'
        (self.root/'manifest.json').write_text(json.dumps(self.manifest))
        self.assertIn('Channel predates', self.run_install(expected=1).stderr)
        self.assert_untouched()

    def test_r6s_rejects_cross_device_awg_even_if_opkg_accepts_both(self):
        self.manifest['packages']['awg_r6s'] = self.manifest['packages']['awg_mt6000']
        (self.root/'manifest.json').write_text(json.dumps(self.manifest))
        self.assertIn('device mapping', self.run_install(expected=1).stderr)
        self.assert_untouched()

    def test_upgrade_preserves_profiles_and_downloads_before_stopping(self):
        self.run_install(); self.assert_restored()
        events = self.events(); self.assertLess(events.rindex('fetch '), events.index('taran stop'))
        self.assertLess(events.index('preflight'), events.index('taran stop'))
        state = next((self.root / 'root').glob('taran-github.*'))
        self.assertEqual(json.loads((state / 'taran.uci').read_text()), self.original)
        self.assertEqual((state / 'taran.uci').stat().st_mode & 0o777, 0o600)
        self.assertEqual((state / 'result').read_text().strip(), 'installed-running')
        self.assertLess(events.index('install '), events.index('taran apply'))
        self.assertEqual(events.count('taran stop'), 1)
        self.assertNotIn('uci set taran.global.failure_policy', events)

    def test_enabled_without_boot_resumes_and_waits_for_worker(self):
        # Stock OpenWrt 24.10 BusyBox builds can omit timeout. Expose only
        # the tools needed by the normal install and status polling path.
        for tool in ('awk','cat','chmod','cp','grep','gzip','mkdir','mktemp','mv','rm','rmdir',
                     'sed','sha256sum','sleep','tar','tr','wc'):
            (self.root/'bin'/tool).symlink_to(shutil.which(tool))
        self.script.write_text(self.script.read_text().replace(':/usr/bin:/bin\n', '\n'))
        self.original['global'].update(autostart='0', failure_policy='direct')
        (self.root/'etc/config/taran').write_text(json.dumps(self.original))
        result = self.run_install(mode='wait')
        self.assert_restored()
        self.assertIn('status False\nstatus True', self.events())
        self.assertIn('resumed', result.stdout)

    def test_disabled_with_autostart_and_block_stays_disabled(self):
        (self.root/'gl').touch()
        self.original['global']['enabled']='0'
        (self.root/'etc/config/taran').write_text(json.dumps(self.original))
        result = self.run_install()
        self.assert_restored()
        self.assertIn('remains disabled', result.stdout)

    def test_orphan_config_does_not_autoconnect(self):
        del self.db['taran-core']; self.write_db()
        self.run_install()
        self.assert_preserved_disabled()
        self.assertNotIn('taran apply', self.events())
        self.assertNotIn('taran start', self.events())

    def test_incomplete_config_or_running_passwall_refuses_before_stop(self):
        marker = self.root/'pw-proc/101/cmdline'
        marker.parent.mkdir(parents=True)
        marker.write_bytes((str(self.root)+'/tmp/etc/passwall2/bin/xray\0-c\0/acl_default.json\0').encode())
        self.assertIn('Passwall2 is running', self.run_install(expected=1).stderr)
        self.assert_untouched()
        marker.unlink()
        self.original['global']['enabled']='invalid'
        (self.root/'etc/config/taran').write_text(json.dumps(self.original))
        self.run_install(expected=1)
        self.assert_untouched()
        (self.root/'etc/config/taran').unlink()
        self.run_install(expected=1)
        self.assertNotIn('taran stop', self.events())
        self.assertNotIn('install ', self.events())

    def test_unconfirmed_restart_keeps_config_and_does_not_remove_guard(self):
        self.script.write_text(self.script.read_text().replace('"$attempt" -lt 75', '"$attempt" -lt 1'))
        for mode in ('apply-error', 'no-guard', 'wait'):
            with self.subTest(mode=mode):
                self.write_db()
                (self.root/'events').unlink(missing_ok=True)
                result = self.run_install(mode=mode, expected=1)
                self.assert_restored()
                self.assertNotIn('INSTALLED:', result.stdout)
                self.assertIn('Cannot confirm', result.stderr)
                self.assertEqual(self.events().count('taran stop'), 1)
                self.assertNotIn('taran stop', self.events().split('taran apply')[1])
                for path in (self.root/'root').glob('taran-github.*/result'):
                    self.assertEqual(path.read_text().strip(), 'restart-failed')

    def test_r6s_auto_deps_and_missing_runtime(self):
        (self.root/'bin/sing-box').unlink()
        (self.root/'dev/net/tun').unlink()
        (self.root/'etc/config/taran').unlink()
        self.db = {name: '1.0-r1' for name in DEPS if name != 'ip-full'}
        self.db['kernel'] = '6.1.118~build-r1'
        self.write_db()
        self.run_install(options=['--with-deps'])
        self.assertIn('deps ip-full kmod-tun', self.events())
        self.assertIn('taran-sing-box_1.14.1-r1_aarch64_generic.ipk', self.events())
        self.assertNotIn('taran apply', self.events())

    def test_auto_deps_refuse_check_wrong_kernel_pending_or_replacements(self):
        del self.db['ip-full']
        self.db['kernel'] = '6.6.93-r1'
        self.write_db()
        opts = ['--with-deps']
        self.run_install(action='check', options=opts, expected=1)
        self.run_install(mode='pending', options=opts, expected=1)
        tun = self.root/'dev/net/tun'
        tun.unlink()
        self.run_install(options=opts, expected=1)
        self.assertNotIn('dep update', self.events())
        tun.touch()
        self.run_install(mode='dep-upgrade', options=opts, expected=1)
        self.assertNotIn('deps ip-full', self.events())
        self.assert_untouched()

    def test_online_rejects_legacy_channel(self):
        self.run_install(mode='legacy', expected=1)
        self.assert_untouched()

    def test_clean_mt6000_installs_matching_awg_and_missing_runtime(self):
        (self.root / 'gl').touch(); (self.root / 'bin/sing-box').unlink(); (self.root / 'etc/config/taran').unlink()
        self.db = dict.fromkeys(DEPS, '1.0-r1'); self.write_db()
        self.run_install()
        self.assertIn('taran-awg_0.5.1-r1_aarch64_cortex-a53.ipk', self.events())
        self.assertIn('taran-sing-box_1.14.1-r1_aarch64_cortex-a53.ipk', self.events())
        self.assertNotIn('taran stop', self.events())
        self.assertNotIn('taran apply', self.events())
        self.assertNotIn('taran start', self.events())
        self.assertEqual(json.loads((self.root/'etc/config/taran').read_text())['global'],
                         {'.type':'taran','enabled':'0','autostart':'0','failure_policy':'direct'})

    def test_r6s_selects_generic_awg(self):
        del self.db['taran-awg']; self.write_db(); self.run_install()
        self.assertIn('taran-awg_0.5.1-r1_aarch64_generic.ipk', self.events())
        self.assertNotIn('taran-sing-box_', self.events())

    def test_check_downloads_and_verifies_without_changes(self):
        self.run_install(action='check'); self.assert_untouched(); self.assertIn('preflight', self.events())
        self.assertEqual(list((self.root / 'root').iterdir()), [])

    def test_current_installation_is_noop_even_when_running(self):
        self.mark_current()
        self.assertIn('UP TO DATE', self.run_install().stdout); self.assert_untouched()
        self.assertNotIn('/releases/assets/', self.events())

    def test_explicit_reinstall_updates_same_version(self):
        self.mark_current()
        self.run_install(options=['--reinstall']); self.assert_restored(); self.assertIn('install ', self.events())

    def test_hardware_firmware_cpu_arch_space_and_runtime_fail_closed(self):
        for mode in ('board', 'firmware', 'target', 'cpu', 'arch', 'space', 'runtime'):
            with self.subTest(mode=mode): self.run_install(mode=mode, expected=1); self.assert_untouched()

    def test_missing_tun_and_dependency(self):
        (self.root / 'dev/net/tun').unlink(); self.run_install(expected=1); self.assert_untouched()
        (self.root / 'dev/net/tun').touch(); del self.db['ip-full']; self.write_db()
        self.run_install(expected=1); self.assert_untouched()

    def test_newer_package_cannot_be_downgraded(self):
        self.db['taran-core'] = '99.0.0-r1'; self.write_db(); self.run_install(expected=1); self.assert_untouched()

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
        version = self.manifest['version']
        for field, value, error in [('version', f'{version}-r1\n../../invalid', 'Invalid package version'),
                                    ('release', f'v{version}\n../../invalid', 'Invalid release tag'),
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

    def assert_incomplete_upgrade(self):
        expected = {**self.original, 'global': dict(self.original['global'], enabled='0')}
        self.assertEqual(json.loads((self.root/'etc/config/taran').read_text()), expected)
        self.assertNotIn('taran apply', self.events())
        self.assertNotIn('taran start', self.events())
        state = next((self.root / 'root').glob('taran-github.*'))
        self.assertEqual(json.loads((state/'taran.uci').read_text()), self.original)
        self.assertEqual((state / 'result').read_text().strip(), 'failed')

    def test_failed_install_restores_profiles_disabled(self):
        self.run_install(mode='install-failure', expected=1); self.assert_incomplete_upgrade()

    def test_postinstall_version_failure_restores_profiles(self):
        self.run_install(mode='post-version', expected=1); self.assert_incomplete_upgrade()

    def test_private_repository_token_uses_config_not_argv_and_is_cleaned(self):
        (self.root / 'private').touch(); token = self.root / 'token'; token.write_text(TOKEN); token.chmod(0o600)
        self.run_install(options=['--token-file', str(token)]); self.assert_restored()
        for path in (self.root / 'root').rglob('*'):
            if path.is_file(): self.assertNotIn(TOKEN, path.read_text())

    def test_private_without_token_and_insecure_token_file_fail_closed(self):
        (self.root / 'private').touch(); self.run_install(expected=1); self.assert_untouched()
        token = self.root / 'token'; token.write_text(TOKEN); token.chmod(0o644)
        self.run_install(expected=1, options=['--token-file', str(token)]); self.assert_untouched()

    def test_manifest_channel_can_advance_without_changing_installer(self):
        self.manifest['version'] = '0.6.2'
        for key in ('core', 'luci'):
            package = self.manifest['packages'][key]; package.update(version='0.6.2-r1', release='v0.6.2')
            package['file'] = package['name'] + '_0.6.2-r1_all.ipk'
        self.make_packages(); self.run_install(); self.assertIn('taran-core_0.6.2-r1_all.ipk', self.events())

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
            self.assertEqual(process.returncode, 0, (stdout, stderr)); self.assert_restored()
        finally:
            (self.root / 'release').touch()
            if process.poll() is None: process.terminate(); process.wait(timeout=20)


class Guarded(InstallerFixture):
    """Run the real session/guard logic, with an isolated router and probe double."""
    def setUp(self):
        super().setUp()
        self.state = None
        self.original['global'].update(enabled='0', autostart='0')
        self.original['one']['enabled'] = '1'
        self.config = self.root / 'etc/config/taran'
        self.config.write_text(json.dumps(self.original))
        self.passwall = json.dumps({'global': {'enabled': '1', 'node': 'PRIVATE_PASSWALL'}}).encode()
        (self.root / 'etc/config/passwall2').write_bytes(self.passwall)
        self.marker = self.root / 'pw-proc/101/cmdline'
        self.marker.parent.mkdir(parents=True)
        self.marker.write_bytes((str(self.root)+'/tmp/etc/passwall2/bin/xray\0-c\0/acl_default.json\0').encode())
        for name in ('ip','nft','sync'): self.executable('bin/'+name)
        self.executable('etc/init.d/passwall2')
        self.hook = self.root / 'etc/init.d/taran-update-recovery'
        self.lock = self.root / 'var/lock/taran-github-install'
        rc = self.root / 'etc/rc.common'
        rc.write_text('#!/bin/sh\n. "$1"\ncase "$2" in enable|disable) exit 0 ;; *) "$2" ;; esac\n')
        rc.chmod(0o755)
        (self.root/'lib').mkdir()
        (self.root/'lib/functions.sh').write_text(r"""
config_load() { :; }
config_get() {
    local v key="$3"
    [ "$key" != TYPE ] || key='.type'
    if [ "$key" = .type ]; then v="$(uci -q get "taran.$2")"
    else v="$(uci -q get "taran.$2.$key")" || v="${4:-}"; fi
    read -r "$1" <<EOF
$v
EOF
}
config_foreach() { "$1" rule; "$1" again; "$1" ignored; }
""")
        source = self.script.read_text()
        source = source.replace('$(uptime_seconds) + 45', '$(uptime_seconds) + ${TARAN_FIXTURE_INTERVAL:-45}')
        # Boot IDs, clocks, process groups and locks remain real Linux primitives.
        if os.environ.get('TARAN_TEST_BUSYBOX'):
            for tool in ('ash', 'setsid', 'timeout'):
                path = self.root/'bin'/tool
                path.write_text('#!/bin/sh\nexec '+shutil.which('busybox')+' '+tool+' "$@"\n')
                path.chmod(0o755)
            source = source.replace('/bin/sh', str(self.root / 'bin/ash'))
        source = source.replace('[ "$(id -u)" = 0 ]', r"""
probe_profile() {
    printf 'probe %s %s\n' "$1" "$2" >> "$TARAN_FIXTURE_ROOT/events"
    case "$TARAN_FIXTURE_MODE:$2" in
      fail-before:before|fail-live:live|fail-monitor:monitor|fail-confirm:confirm) return 1 ;;
      hang:before) sleep 60 ;;
    esac
    return 0
}
[ "$(id -u)" = 0 ]""")
        self.script.write_text(source)

    def command(self, *args, expected=0):
        result = subprocess.run([*self.shell, str(self.script), *args], env=self.env,
                                capture_output=True, text=True, timeout=45)
        self.assertEqual(result.returncode, expected, (result.stdout, result.stderr))
        self.assertNotIn('PRIVATE', result.stdout + result.stderr)
        return result.stdout

    def start(self, mode='', current=True):
        self.env['TARAN_FIXTURE_MODE'] = mode
        if current:
            self.mark_current()
        output = self.command('install','--guarded','--timeout','180')
        self.state = Path((self.root/'root/.taran-github-current').read_text().strip())
        self.assertIn('GUARDED', output)
        self.assertEqual(list((self.root/'tmp').iterdir()), [])

    def value(self, name):
        path = self.state/name
        return path.read_text().strip() if path.exists() else ''

    def wait(self, condition, seconds=35):
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            if condition(): return
            time.sleep(.1)
        self.fail((self.events()[-1200:], self.value('phase'), self.value('result'),
                   self.value('guardian.log')[-500:], self.value('install.log')[-500:]))

    def ready(self):
        self.wait(lambda: (self.state/'health.ok').exists() or self.value('result'))
        self.assertEqual(self.value('phase'), 'awaiting-lan-confirmation', self.value('install.log'))
        self.assertTrue(self.hook.exists() and self.lock.exists())
        self.assertFalse(self.marker.exists())

    def recovered(self):
        self.wait(lambda: self.value('result') == 'rolled-back' and not self.lock.exists())
        self.assertTrue(self.marker.exists())
        self.assertFalse(self.hook.exists())
        self.assert_preserved_disabled()
        self.assertEqual((self.root/'etc/config/passwall2').read_bytes(), self.passwall)
        events = self.events()
        self.assertLess(events.index('awg cleanup'), events.index('passwall2 restart'))
        self.assertIn('delete rule inet fw4 forward handle 42', events)
        self.assertNotIn('handle 43', events)
        self.assertNotIn('passwall2 enable', events)
        self.assertNotIn('passwall2 disable', events)

    def tearDown(self):
        if self.state and self.value('result') not in ('committed','rolled-back'):
            self.command('rollback')
            self.wait(lambda: self.value('result') == 'rolled-back')
        if self.state:
            self.wait(lambda: not self.lock.exists())

    def test_preconditions_and_dry_run_never_switch(self):
        self.assertIn('0.6.1', self.command('--version'))
        self.assertIn('--guarded', self.command('--help'))
        self.command('check','--guarded')
        self.assertIn('preflight', self.events())
        for mode in ('flow','pending-pw','checksum','preflight'):
            self.env['TARAN_FIXTURE_MODE'] = mode
            self.command('install','--guarded',expected=1)
        self.env['TARAN_FIXTURE_MODE'] = ''
        self.command('install','--guarded','--timeout','5',expected=1)
        self.marker.unlink()
        self.command('install','--guarded',expected=1)
        self.assert_untouched()
        self.assertNotIn('passwall2 stop', self.events())
        self.assertFalse(self.hook.exists())

    def test_reject_empty_or_disabled_profiles(self):
        installed = self.db.pop('taran-core')
        self.write_db()
        self.command('install','--guarded',expected=1)
        self.assert_untouched()
        self.db['taran-core'] = installed
        self.write_db()
        self.original['global'].update(routing_mode='rules', default_action='direct')
        self.config.write_text(json.dumps(self.original))
        self.command('install','--guarded',expected=1)
        self.original['rule'].update(enabled='1', action='proxy')
        self.original['one']['enabled']='0'
        self.config.write_text(json.dumps(self.original))
        self.command('install','--guarded',expected=1)
        self.assert_untouched()

    def test_install_then_confirm_with_distinct_used_profiles(self):
        (self.root/'gl').touch()
        self.original['global'].update(routing_mode='rules', default_action='proxy')
        self.original['two'] = {'.type':'node','enabled':'1','protocol':'amneziawg'}
        self.original['rule'].update(enabled='1', action='proxy', node='two')
        self.original['again'] = self.original['rule'].copy()
        self.original['ignored'] = {'enabled':'0','action':'proxy','node':'invalid'}
        self.config.write_text(json.dumps(self.original))
        self.start(current=False)
        self.ready()
        self.assertIn('awaiting-lan-confirmation', self.command('status'))
        self.command('install','--guarded',expected=1)
        self.command('confirm')
        self.assertEqual(self.value('result'), 'committed')
        self.assertFalse(self.hook.exists() or self.lock.exists())
        self.assertEqual(json.loads(self.config.read_text())['global']['enabled'], '1')
        events = self.events()
        self.assertLess(events.index('install '), events.index('passwall2 stop'))
        self.assertEqual([s for s in events.splitlines() if s.startswith('probe ')],
                         ['probe one before','probe two before','probe one live','probe two live',
                          'probe one confirm','probe two confirm'])
        self.assertNotIn('passwall2 restart', events)
        self.command('rollback',expected=1)

    def test_current_packages_can_switch_and_recover_manually(self):
        self.start('core-stop-error')
        self.ready()
        self.assertNotIn('install ', self.events())
        self.command('rollback')
        self.recovered()
        self.command('confirm',expected=1)

    def test_failures_restore_passwall2(self):
        for mode in ('fail-before','fail-live','start-error','pw-stuck','pw-stop-error'):
            with self.subTest(mode=mode):
                (self.root/'events').write_text('')
                self.start(mode)
                self.recovered()
                self.assertIn('failed-',self.value('rollback-reason'))
                if mode in ('fail-before','pw-stuck','pw-stop-error'):
                    self.assertNotIn('taran start',self.events())

    def test_reboot_and_deadline_retry(self):
        self.start('retry')
        self.ready()
        (self.state/'deadline').write_text('0\n')
        self.command('confirm',expected=1)
        self.recovered()
        self.assertGreaterEqual(self.events().count('passwall2 restart'), 2)
        self.start()
        self.ready()
        subprocess.run([str(self.hook),'boot'],check=True,env=self.env,timeout=30)
        self.recovered()

    def test_ssh_hangup_and_killed_worker_recover(self):
        self.start('hang')
        self.wait(lambda: 'probe one before' in self.events())
        pid=int(self.value('worker.pid').split()[0])
        os.kill(pid, signal.SIGHUP)
        self.command('confirm',expected=1)
        os.kill(pid, signal.SIGKILL)
        self.recovered()

    def test_successful_restart_without_process_does_not_finish_recovery(self):
        self.start('no-process')
        self.ready()
        try:
            (self.root/'lost').touch()
            self.wait(lambda: self.value('phase')=='passwall2-restart-failed')
            self.assertEqual(self.value('result'), 'rolling-back')
            self.assertTrue(self.hook.exists() and self.lock.exists())
            self.assertFalse(self.marker.exists())
        finally:
            (self.root/'permit-restart').touch()
        self.recovered()
        self.assertGreaterEqual(self.events().count('passwall2 restart'), 2)

    def test_killed_guardian_is_replaced_and_recovers(self):
        self.start()
        self.ready()
        os.kill(int(self.value('guardian.pid').split()[0]), signal.SIGKILL)
        self.recovered()

    def test_leftover_taran_firewall_keeps_recovery_armed(self):
        self.start()
        self.ready()
        try:
            (self.root/'leftover').touch()
            (self.root/'lost').touch()
            self.wait(lambda: self.value('phase')=='cleanup-incomplete')
            self.assertEqual(self.value('result'), 'rolling-back')
            self.assertTrue(self.hook.exists() and self.lock.exists() and self.marker.exists())
        finally:
            (self.root/'leftover').unlink(missing_ok=True)
        self.recovered()
        self.assertEqual(self.events().count('passwall2 restart'), 1)

    def test_guarded_opkg_failure_keeps_existing_passwall_running(self):
        self.env['TARAN_FIXTURE_MODE'] = 'install-failure'
        self.command('install','--guarded',expected=1)
        self.assertTrue(self.marker.exists())
        self.assertNotIn('passwall2 stop',self.events())
        self.assertNotIn('passwall2 restart',self.events())
        self.assertFalse(self.hook.exists() or self.lock.exists())
        self.assert_preserved_disabled()

    def test_validation_rejection_does_not_restart_existing_passwall(self):
        self.start('validation-error')
        self.wait(lambda: self.value('result') == 'rolled-back' and not self.lock.exists())
        self.assertTrue(self.marker.exists())
        self.assertNotIn('passwall2 stop', self.events())
        self.assertNotIn('passwall2 restart', self.events())
        self.assertFalse(self.hook.exists())

    def test_runtime_loss_and_config_change(self):
        self.start()
        self.ready()
        (self.root/'lost').touch()
        self.recovered()
        (self.root/'lost').unlink()
        self.start()
        self.ready()
        self.config.write_text(self.config.read_text()+'\n')
        self.command('confirm',expected=1)
        self.recovered()

    def test_failed_real_connection_even_with_healthy_runtime(self):
        self.env['TARAN_FIXTURE_INTERVAL']='3'
        self.start('fail-monitor')
        self.ready()
        self.recovered()
        self.assertIn('probe one monitor',self.events())
        del self.env['TARAN_FIXTURE_INTERVAL']
        self.start('fail-confirm')
        self.ready()
        self.command('confirm',expected=1)
        self.recovered()
        self.assertIn('probe one confirm',self.events())


if __name__ == '__main__': unittest.main(verbosity=2)
