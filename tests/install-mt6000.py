#!/usr/bin/env python3
"""Install-only safety tests with package, UCI and service doubles; no network."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import unittest

PROJECT = Path(__file__).resolve().parents[1]
SOURCE = PROJECT/'tools/router/taran-install-0.5.1-gl-mt6000.sh'
PINS = re.findall(r'^([a-f0-9]{64})  (\S+\.ipk)$', SOURCE.read_text(), re.M)
assert len(PINS) == 4
DEPS = ['libc','uci','jshn','rpcd','firewall4','ip-full','ca-bundle','uclient-fetch','luci-base']

DOUBLE = r'''#!/usr/bin/python3
import json, os, pathlib, shutil, sys
root=pathlib.Path(os.environ['TARAN_FIXTURE_ROOT'])
mode=os.environ.get('TARAN_FIXTURE_MODE','')
name=pathlib.Path(sys.argv[0]).name
args=sys.argv[1:]
def event(value):
    with (root/'events').open('a') as f: f.write(value+'\n')
def load(name):
    path=root/'etc/config'/name
    return json.loads(path.read_text()) if path.exists() else {}
def save(name,data): (root/'etc/config'/name).write_text(json.dumps(data))
if name=='id': print('0')
elif name=='df': print('Filesystem 1024-blocks Used Available Capacity Mounted\ntest 1000000 0 1000000 0% /')
elif name=='ubus':
    if args==['call','system','board']:
        print(json.dumps({'board_name':'wrong' if mode=='board' else 'glinet,gl-mt6000','release':{'version':'25.12.5' if mode=='firmware' else '24.10.4','target':'mediatek/filogic'}}))
    elif args[:3]==['call','service','list']:
        print(json.dumps({'taran':{'instances':{'main':{'running':mode=='running'}}}}))
    else: raise AssertionError(args)
elif name=='jsonfilter':
    data=json.loads(sys.stdin.read()); expr=args[args.index('-e')+1]
    if expr=='@.taran.instances.*.running': print(str(data['taran']['instances']['main']['running']).lower())
    else:
        for field in expr[2:].split('.'): data=data[field]
        print(data)
elif name=='uci':
    args=[x for x in args if x!='-q']; command=args[0]
    if command=='changes':
        if not (root/'etc/config'/args[1]).exists(): sys.exit(1)
        if mode=='pending': print('taran.global.active_node=unsaved')
    elif command in ('commit','revert'): pass
    elif command=='get':
        fields=args[1].split('.'); data=load(fields[0])
        for field in fields[1:]:
            if field not in data: sys.exit(1)
            data=data[field]
        print(data.get('.type','') if isinstance(data,dict) else data)
    elif command=='set':
        key,value=args[1].split('=',1); package,section,option=key.split('.')
        data=load(package); data[section][option]=value; save(package,data)
    else: raise AssertionError(args)
elif name=='opkg':
    db=json.loads((root/'pkgdb').read_text())
    if args[0]=='print-architecture': print('arch all 1\narch '+('wrong' if mode=='arch' else 'aarch64_cortex-a53')+' 10')
    elif args[0]=='status':
        if args[1] not in db: sys.exit(1)
        print('Package: '+args[1]+'\nVersion: '+db[args[1]]+'\nStatus: install user installed')
    elif args[0]=='compare-versions': sys.exit(0 if args[1]>args[3] else 1)
    elif args[:2]==['--noaction','install']:
        event('preflight'); sys.exit(1 if mode=='preflight' else 0)
    elif args[0]=='install':
        event('install '+','.join(pathlib.Path(x).name for x in args[1:]))
        save('taran',{'global':{'.type':'taran','enabled':'0','autostart':'0','failure_policy':'direct'}})
        if mode=='install-failure': sys.exit(1)
        for file in args[1:]:
            package,version,_=pathlib.Path(file).name.split('_',2)
            db[package]=version
            if package=='taran-sing-box': shutil.copyfile(root/'bin/opkg',root/'bin/sing-box'); (root/'bin/sing-box').chmod(0o755)
        (root/'pkgdb').write_text(json.dumps(db))
    else: raise AssertionError(args)
elif name=='sing-box': print('sing-box version '+('1.12.0' if mode=='unsupported' else '1.14.1'))
elif name=='rpcd': event('rpcd '+ ' '.join(args))
else: raise AssertionError((name,args))
'''


class Install(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(prefix='taran-mt6000-')
        self.root=Path(self.tmp.name)
        for folder in ('bin','root','var/lock','etc/config','etc/init.d','dev/net','sys/class/misc/tun','packages'):
            (self.root/folder).mkdir(parents=True,exist_ok=True)
        (self.root/'dev/net/tun').touch()
        (self.root/'pkgdb').write_text(json.dumps(dict.fromkeys(DEPS,'1.0-r1')))
        for name in ('id','df','ubus','jsonfilter','uci','opkg'): self.executable('bin/'+name)
        self.executable('etc/init.d/rpcd')
        text=SOURCE.read_text()
        for digest,name in PINS:
            content=('fixture '+name).encode()
            (self.root/'packages'/name).write_bytes(content)
            text=text.replace(digest,hashlib.sha256(content).hexdigest())
        text=text.replace('PATH=/usr/sbin:/usr/bin:/sbin:/bin','PATH='+str(self.root/'bin')+':/usr/bin:/bin')
        # No host devices are created; this suite tests installation sequencing.
        text=text.replace('[ -c /dev/net/tun ]','[ -f /dev/net/tun ]')
        for prefix in ('/root','/var/','/etc/','/dev/','/sys/'):
            text=text.replace(prefix,str(self.root)+prefix)
        self.script=self.root/'installer.sh'; self.script.write_text(text)
        self.env={**os.environ,'TARAN_FIXTURE_ROOT':str(self.root),'TARAN_FIXTURE_MODE':''}
        self.shell=[shutil.which('busybox'),'ash'] if os.environ.get('TARAN_TEST_BUSYBOX') else ['/bin/sh']

    def executable(self,path):
        dest=self.root/path; dest.write_text(DOUBLE); dest.chmod(0o755)

    def run_install(self,mode='',action='install',expected=0):
        self.env['TARAN_FIXTURE_MODE']=mode
        result=subprocess.run([*self.shell,str(self.script),action,str(self.root/'packages')],env=self.env,capture_output=True,text=True,timeout=30)
        self.assertEqual(result.returncode,expected,(result.stdout,result.stderr))
        self.assertNotIn('PRIVATE',result.stdout+result.stderr)
        return result

    def events(self):
        return (self.root/'events').read_text() if (self.root/'events').exists() else ''

    def existing(self):
        self.profile={'global':{'.type':'taran','enabled':'0','autostart':'1','failure_policy':'block'},'node':{'password':'PRIVATE-TEST','protocol':'hysteria2'}}
        (self.root/'etc/config/taran').write_text(json.dumps(self.profile))
        (self.root/'etc/config/passwall2').write_text('PRIVATE-PW-PROFILE')

    def assert_disabled(self):
        config=json.loads((self.root/'etc/config/taran').read_text())
        self.assertEqual(config['global']['enabled'],'0')
        self.assertEqual(config['global']['autostart'],'0')
        self.assertEqual(config['global']['failure_policy'],'direct')

    def test_fresh_without_passwall_installs_disabled_and_adds_runtime(self):
        self.run_install(); self.assert_disabled()
        self.assertIn('taran-sing-box_',self.events())
        self.assertNotIn('passwall',self.events())
        self.assertNotIn(' start',self.events())

    def test_existing_profiles_survive_and_compatible_backend_is_kept(self):
        self.existing(); self.executable('bin/sing-box')
        backend=(self.root/'bin/sing-box').read_bytes()
        self.run_install(); self.assert_disabled()
        config=json.loads((self.root/'etc/config/taran').read_text())
        self.assertEqual(config['node'],self.profile['node'])
        self.assertEqual((self.root/'etc/config/passwall2').read_text(),'PRIVATE-PW-PROFILE')
        self.assertEqual((self.root/'bin/sing-box').read_bytes(),backend)
        self.assertNotIn('taran-sing-box_',self.events())
        backup=next((self.root/'root').glob('taran-install-mt6000.*'))
        self.assertEqual(backup.stat().st_mode & 0o777,0o700)
        self.assertEqual((backup/'taran.uci').stat().st_mode & 0o777,0o600)

    def test_wrong_device_firmware_and_arch_fail_before_install(self):
        for mode in ('board','firmware','arch'):
            self.run_install(mode,expected=1)
        self.assertEqual(self.events(),'')

    def test_hash_mismatch_prevents_install(self):
        (self.root/'packages'/PINS[0][1]).write_bytes(b'corrupt')
        self.run_install(expected=1); self.assertNotIn('install ',self.events())

    def test_dependency_missing_does_not_fetch_or_install(self):
        db=json.loads((self.root/'pkgdb').read_text()); del db['ip-full']
        (self.root/'pkgdb').write_text(json.dumps(db))
        self.run_install(expected=1); self.assertEqual(self.events(),'')

    def test_running_service_or_enabled_setting_are_rejected(self):
        self.run_install('running',expected=1)
        self.existing(); self.profile['global']['enabled']='1'
        (self.root/'etc/config/taran').write_text(json.dumps(self.profile))
        self.run_install(expected=1); self.assertEqual(self.events(),'')

    def test_pending_edits_are_rejected(self):
        self.existing(); self.run_install('pending',expected=1)
        self.assertEqual(self.events(),'')

    def test_unsupported_backend_is_not_replaced(self):
        self.executable('bin/sing-box'); self.run_install('unsupported',expected=1)
        self.assertEqual(self.events(),'')

    def test_package_preflight_failure_does_not_install(self):
        self.run_install('preflight',expected=1)
        self.assertEqual(self.events(),'preflight\n')

    def test_partial_install_failure_restores_disabled_profiles(self):
        self.existing(); self.run_install('install-failure',expected=1); self.assert_disabled()
        self.assertEqual(json.loads((self.root/'etc/config/taran').read_text())['node'],self.profile['node'])
        self.assertEqual((self.root/'etc/config/passwall2').read_text(),'PRIVATE-PW-PROFILE')

    def test_downgrade_is_rejected(self):
        db=json.loads((self.root/'pkgdb').read_text()); db['taran-core']='0.6.0-r1'
        (self.root/'pkgdb').write_text(json.dumps(db))
        self.run_install(expected=1); self.assertEqual(self.events(),'')

    def test_check_only_does_not_install(self):
        self.run_install(action='check'); self.assertEqual(self.events(),'preflight\n')
        self.assertFalse((self.root/'etc/config/taran').exists())

    def test_missing_tun_does_not_install_kernel_modules(self):
        (self.root/'dev/net/tun').unlink()
        self.run_install(expected=1); self.assertEqual(self.events(),'')

    def tearDown(self): self.tmp.cleanup()


if __name__=='__main__': unittest.main(verbosity=2)
