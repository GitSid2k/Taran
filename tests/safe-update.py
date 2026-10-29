#!/usr/bin/env python3
"""Updater transaction tests in a private filesystem with service/CLI doubles.

No root, router, host firewall, real opkg or external network is used.
The separate Linux integration test exercises the real SOCKS/TLS profile probe.
"""
import hashlib
import json
import os
import re
from pathlib import Path
import shutil
import signal
import subprocess
import tempfile
import time
import unittest

PROJECT = Path(__file__).resolve().parents[1]
VERSION = os.environ.get('TARAN_TEST_UPDATE_VERSION', '0.4.0')
assert VERSION in ('0.4.0', '0.5.0', '0.5.1')
SOURCE = PROJECT / f'tools/router/taran-safe-update-{VERSION}.sh'
PINS = {name: digest for digest, name in re.findall(r'^([a-f0-9]{64})  (taran-core|taran-awg|luci-app-taran)_', SOURCE.read_text(), re.M)}
assert len(PINS) == 3

def package_file(name):
    arch = 'aarch64_generic' if VERSION != '0.4.0' and name == 'taran-awg' else 'all'
    return f'{name}_{VERSION}-r1_{arch}.ipk'

DOUBLE = r'''#!/usr/bin/python3
import json, os, pathlib, sys, time
root = pathlib.Path(os.environ['TARAN_FIXTURE_ROOT'])
mode = os.environ.get('TARAN_FIXTURE_MODE', '')
name = pathlib.Path(sys.argv[0]).name
args = sys.argv[1:]
def event(value):
    with (root/'events').open('a') as stream: stream.write(value + '\n')
def load(package): return json.loads((root/'etc/config'/package).read_text())
def save(package, data):
    target=root/'etc/config'/package
    temporary=target.with_name(package+'.'+str(os.getpid()))
    temporary.write_text(json.dumps(data, sort_keys=True)); temporary.replace(target)
if name == 'id': print('0')
elif name == 'sync': event('sync')
elif name == 'df': print('Filesystem 1024-blocks Used Available Capacity Mounted\ntest 100000 1 99999 1% /')
elif name == 'ubus':
    if args[:3] == ['call','system','board']:
        print(json.dumps({'board_name':'wrong' if mode=='board' else 'friendlyelec,nanopi-r6s', 'release':{'version':'24.10.2'}}))
    else: event('ubus '+' '.join(args)); print('{}')
elif name == 'jsonfilter':
    if mode=='status-race' and os.environ.get('TARAN_FIXTURE_PROBE_ID')=='reader':
        (root/'reader-waiting').touch()
        while not (root/'release-reader').exists(): time.sleep(.01)
    data=json.loads(pathlib.Path(args[args.index('-i')+1]).read_text() if '-i' in args else sys.stdin.read())
    key=args[args.index('-e')+1][2:]
    for field in key.split('.'): data=data[field]
    print(str(data).lower() if isinstance(data,bool) else data)
elif name == 'uci':
    args=[a for a in args if a!='-q']; operation=args[0]
    if operation=='changes':
        if mode=='pending-edit': print('private staged value')
    elif operation in ('revert','commit'): pass
    else:
        key, sep, value=args[1].partition('=')
        package, section, *field=key.split('.')
        if section in ('@global[0]','@defaults[0]'): section='global'
        data=load(package)
        if operation=='get':
            found=data.get(section,{}).get(field[0] if field else '.type')
            if found is None: sys.exit(1)
            print(found)
        elif operation=='set':
            data[section][field[0]]=value; save(package,data)
elif name == 'opkg':
    if args[0]=='status':
        version='0.6.0-r1' if mode=='downgrade' else (os.environ['TARAN_FIXTURE_VERSION']+'-r1' if (root/'installed').exists() else '0.3.0-r1')
        print('Package: '+args[1]+'\nVersion: '+version+'\nStatus: install user installed')
    elif args[0]=='compare-versions': sys.exit(0 if args[1]>args[3] else 1)
    elif args[0]=='--noaction':
        event('opkg preflight'); sys.exit(1 if mode=='dependency' else 0)
    elif args[0]=='install':
        event('opkg install begun')
        if mode=='slow-install': time.sleep(4)
        if mode=='install-failure': sys.exit(1)
        save('taran', {'global':{'.type':'taran','enabled':'0'}})
        (root/'installed').touch(); event('opkg install completed')
elif name=='taran':
    action=args[0]; event('taran '+action)
    data=load('taran')
    if action=='status':
        if mode=='status-race' and os.environ.get('TARAN_FIXTURE_PROBE_ID')=='writer':
            (root/'writer-waiting').touch()
            while not (root/'release-writer').exists(): time.sleep(.01)
        ready=data['global'].get('enabled')=='1' and mode!='runtime-failure' and not (root/'lose-runtime').exists()
        print(json.dumps({'runtime_ready':ready,'enabled_requested':data['global'].get('enabled')=='1'}))
    elif action=='start': data['global']['enabled']='1'; save('taran',data)
    elif action=='stop':
        if mode=='core-stop-failure': sys.exit(1)
        data['global']['enabled']='0'; save('taran',data)
    elif action=='prepare' and mode=='prepare-failure': sys.exit(1)
    elif action=='validate' and mode=='validation-failure': sys.exit(1)
elif name=='passwall2':
    event('passwall2 '+args[0])
    if args[0]=='enabled': sys.exit(0 if (root/'passwall-boot').exists() else 1)
    if args[0]=='stop': (root/'passwall-stopped').touch()
    if args[0]=='restart':
        (root/'passwall-stopped').unlink(missing_ok=True)
        if mode=='restart-once' and not (root/'retried').exists():
            (root/'retried').touch(); sys.exit(1)
elif name=='rpcd': event('rpcd reload')
elif name=='taran-amneziawg-go': event('awg cleanup')
elif name=='ip':
    event('ip '+' '.join(args))
    if 'del' in args: sys.exit(2)
elif name=='nft':
    event('nft '+' '.join(args))
    if args[:2]==['-a','list']: print('accept comment "taran-tun-out" # handle 42\naccept comment "passwall2" # handle 43')
elif name=='sing-box': print('sing-box version 1.14.1')
else: raise AssertionError((name,args))
'''


class Updater(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='taran-update-test-')
        self.root = Path(self.temporary.name)
        for folder in ('root', 'var/lock', 'var/run', 'etc/config', 'etc/init.d', 'usr/sbin', 'usr/libexec', 'bin', 'lib', 'packages'):
            (self.root/folder).mkdir(parents=True, exist_ok=True)
        self.config = {'global': {'.type':'taran', 'enabled':'1', 'autostart':'1', 'failure_policy':'block',
                                 'routing_mode':'global', 'active_node':'primary'},
                       'primary': {'.type':'node', 'enabled':'1', 'protocol':'vless', 'uuid':'PRIVATE-TEST-UUID'}}
        (self.root/'etc/config/taran').write_text(json.dumps(self.config))
        (self.root/'etc/config/passwall2').write_text(json.dumps({'global':{'.type':'global','enabled':'1','node':'PRIVATE-PW-NODE'}}))
        (self.root/'etc/config/firewall').write_text(json.dumps({'global':{'flow_offloading':'0','flow_offloading_hw':'0'}}))
        (self.root/'passwall-boot').touch()
        for name in ('id','df','ubus','uci','opkg','jsonfilter','ip','nft','sing-box','sync'):
            self.executable('bin/'+name, DOUBLE)
        for name in ('taran',): self.executable('usr/sbin/'+name, DOUBLE)
        if VERSION!='0.4.0': self.executable('usr/libexec/taran-amneziawg-go', DOUBLE)
        for name in ('passwall2','rpcd'): self.executable('etc/init.d/'+name, DOUBLE)
        self.executable('etc/rc.common', '#!/bin/sh\n. "$1"\ncase "$2" in enable|disable) exit 0 ;; *) "$2" ;; esac\n')
        (self.root/'lib/functions.sh').write_text('''
config_load() { :; }
config_get() {
    local v
    v="$(uci -q get "taran.$2.$3")" || v="${4:-}"
    read -r "$1" <<EOF
$v
EOF
}
config_foreach() { :; }
''')
        source = SOURCE.read_text()
        for name, pin in PINS.items():
            content = ('fixture '+name).encode()
            (self.root/'packages'/package_file(name)).write_bytes(content)
            source = source.replace(pin, hashlib.sha256(content).hexdigest())
        source = source.replace('PATH=/usr/sbin:/usr/bin:/sbin:/bin', 'PATH='+str(self.root/'bin')+':/usr/bin:/bin')
        # Test-only relocation: production retains fixed router paths and pins.
        for path in ('/root/', '/var/', '/etc/', '/usr/sbin/', '/usr/libexec/', '/lib/functions.sh'):
            source = source.replace(path, str(self.root)+path)
        self.router_shell=['/bin/sh']
        if os.environ.get('TARAN_TEST_BUSYBOX'):
            busybox=shutil.which('busybox')
            assert busybox, 'busybox is required for this test variant'
            self.executable('bin/router-sh', '#!/bin/sh\nexec '+busybox+' ash "$@"\n')
            source=source.replace('/bin/sh',str(self.root/'bin/router-sh'))
            self.router_shell=[busybox,'ash']
            self.executable('bin/timeout', '#!/bin/sh\nexec '+busybox+' timeout "$@"\n')
            self.executable('bin/setsid', '#!/bin/sh\nexec '+busybox+' setsid "$@"\n')
        # This suite tests orchestration, not Internet or cryptography.
        source = source.replace('[ "$(id -u)" = 0 ]', '''probe_profile() {
    [ "${TARAN_FIXTURE_MODE:-}" != probe-failure ]
}
[ "$(id -u)" = 0 ]''')
        self.script = self.root/'updater.sh'
        self.script.write_text(source)
        self.env = {**os.environ, 'TARAN_FIXTURE_ROOT':str(self.root), 'TARAN_FIXTURE_MODE':'', 'TARAN_FIXTURE_VERSION':VERSION}
        self.state = None

    def executable(self, path, text):
        file=self.root/path; file.write_text(text); file.chmod(0o755)

    def command(self, *args):
        return subprocess.run([*self.router_shell,str(self.script),*map(str,args)], env=self.env, capture_output=True, text=True, timeout=90)

    def start(self, mode='', expect=0):
        self.env['TARAN_FIXTURE_MODE']=mode
        result=self.command(self.root/'packages',180)
        self.assertEqual(result.returncode,expect,(result.stdout,result.stderr))
        pointer=self.root/('root/.taran-update-'+VERSION.replace('.', '')+'-current')
        if pointer.exists(): self.state=Path(pointer.read_text().strip())
        return result

    def wait(self, condition, limit=30):
        end=time.monotonic()+limit
        while time.monotonic()<end:
            if condition(): return
            time.sleep(.1)
        logs={str(p.relative_to(self.root)):p.read_text(errors='replace')[-5000:] for p in self.root.rglob('*.log')}
        self.fail(str(logs))

    def value(self, name):
        file=self.state/name
        return file.read_text().strip() if file.exists() else ''

    def rolled_back(self):
        self.wait(lambda:self.value('result')=='rolled-back')
        restored=json.loads((self.root/'etc/config/taran').read_text())
        self.assertEqual(restored['primary'],self.config['primary'])
        self.assertEqual([restored['global'][k] for k in ('enabled','autostart','failure_policy')], ['0','0','direct'])
        self.assertFalse((self.root/'passwall-stopped').exists())
        events=(self.root/'events').read_text()
        self.assertIn('passwall2 restart',events)
        self.assertNotIn('delete rule inet fw4 forward handle 43',events)
        self.assertIn('delete rule inet fw4 forward handle 42',events)

    def tearDown(self):
        if self.state and not self.value('result') in ('rolled-back','committed'):
            self.command('rollback')
        # Helpers exit on terminal result; avoid deleting files under a live guardian.
        if self.state and (self.state/'guardian.pid').exists():
            pid=int((self.state/'guardian.pid').read_text().split()[0])
            end=time.monotonic()+4
            while Path(f'/proc/{pid}').exists() and time.monotonic()<end: time.sleep(.1)
        self.temporary.cleanup()

    def test_success_requires_explicit_lan_confirmation(self):
        self.start(); self.wait(lambda:self.value('phase')=='awaiting-lan-confirmation')
        self.assertFalse((self.state/'result').exists())
        self.assertTrue((self.root/'passwall-stopped').exists())
        self.assertEqual(self.command('confirm').returncode,0)
        self.assertEqual(self.value('result'),'committed')
        self.assertFalse((self.root/'etc/init.d/taran-update-recovery').exists())
        config=json.loads((self.root/'etc/config/taran').read_text())
        self.assertEqual(config['primary'],self.config['primary'])
        self.assertEqual(config['global']['autostart'],'0')
        self.assertEqual(self.command('rollback').returncode,0)
        self.rolled_back()

    def test_bad_hash_does_not_change_services_or_config(self):
        (self.root/'packages'/package_file('taran-core')).write_bytes(b'tampered')
        self.start(expect=1)
        self.assertEqual(json.loads((self.root/'etc/config/taran').read_text()),self.config)
        self.assertFalse((self.root/'events').exists())

    def test_readonly_preflights_reject_board_dependencies_and_pending_edits(self):
        for mode in ('board','dependency','pending-edit','downgrade'):
            with self.subTest(mode=mode):
                self.start(mode,expect=1)
                self.assertEqual(json.loads((self.root/'etc/config/taran').read_text()),self.config)
                self.assertFalse((self.root/'passwall-stopped').exists())

    def test_failures_restore_profiles_and_passwall2(self):
        for mode in ('install-failure','validation-failure','probe-failure','prepare-failure','restart-once'):
            with self.subTest(mode=mode):
                self.start(mode)
                if mode=='restart-once':
                    self.wait(lambda:self.value('phase')=='awaiting-lan-confirmation')
                    (self.state/'deadline').write_text('0\n')
                self.rolled_back()

    def test_no_confirmation_or_changed_config_cannot_commit(self):
        self.start(); self.wait(lambda:self.value('phase')=='awaiting-lan-confirmation')
        config=json.loads((self.root/'etc/config/taran').read_text())
        config['primary']['uuid']='changed'; (self.root/'etc/config/taran').write_text(json.dumps(config))
        self.assertNotEqual(self.command('confirm').returncode,0)
        (self.state/'deadline').write_text('0\n'); self.rolled_back()

    def test_worker_sigkill_waits_for_bounded_opkg_before_recovery(self):
        self.start('slow-install')
        self.wait(lambda:(self.root/'events').exists() and 'opkg install begun' in (self.root/'events').read_text())
        self.wait(lambda:(self.state/'child.pid').exists())
        self.assertNotEqual(self.command('confirm').returncode,0)
        pid=int((self.state/'worker.pid').read_text().split()[0]); os.kill(pid,signal.SIGKILL)
        self.rolled_back()
        events=(self.root/'events').read_text()
        self.assertLess(events.index('opkg install completed'),events.index('passwall2 restart'))

    def test_hup_does_not_abort_detached_worker_and_second_install_is_rejected(self):
        self.start('slow-install')
        pid=int((self.state/'worker.pid').read_text().split()[0]); os.kill(pid,signal.SIGHUP)
        self.assertNotEqual(self.command(self.root/'packages',180).returncode,0)
        self.wait(lambda:self.value('phase')=='awaiting-lan-confirmation')
        confirmed=self.command('confirm')
        self.assertEqual(confirmed.returncode,0,(confirmed.stdout,confirmed.stderr))

    def test_concurrent_runtime_checks_keep_independent_status_snapshots(self):
        # Pause a reader after status returns, then start another status call.
        # A shared redirected file would now be truncated under the first reader.
        source=self.script.read_text()
        function=source[source.index('runtime_ok() {'):source.index('\nworker() {')]
        env={**self.env, 'PATH':str(self.root/'bin')+':/usr/bin:/bin',
             'STATE':str(self.root), 'TARAN_FIXTURE_MODE':'status-race'}
        processes=[]
        try:
            for identity in ('reader','writer'):
                processes.append(subprocess.Popen([*self.router_shell,'-c',function+'\nruntime_ok'],
                    env={**env,'TARAN_FIXTURE_PROBE_ID':identity}, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True))
                self.wait(lambda:(self.root/(identity+'-waiting')).exists())
            (self.root/'release-reader').touch()
            output=processes[0].communicate(timeout=10)
            self.assertEqual(processes[0].returncode,0,output)
            (self.root/'release-writer').touch()
            output=processes[1].communicate(timeout=10)
            self.assertEqual(processes[1].returncode,0,output)
        finally:
            (self.root/'release-reader').touch(); (self.root/'release-writer').touch()
            for process in processes:
                if process.poll() is None: process.terminate()
                process.communicate(timeout=10)

    def test_stale_pid_record_does_not_kill_foreign_process(self):
        self.start(); self.wait(lambda:self.value('phase')=='awaiting-lan-confirmation')
        foreign=subprocess.Popen(['sleep','60'])
        try:
            (self.state/'worker.pid').write_text(str(foreign.pid)+' 0\n')
            self.assertEqual(self.command('rollback').returncode,0)
            self.rolled_back(); self.assertIsNone(foreign.poll())
        finally:
            foreign.terminate(); foreign.wait()

    def test_reboot_recovery_ignores_old_pids(self):
        self.start(); self.wait(lambda:self.value('phase')=='awaiting-lan-confirmation')
        # Same path used by the persistent boot hook; stale worker has exited.
        self.assertEqual(self.command('__boot').returncode,0)
        self.rolled_back()

    def test_runtime_loss_before_confirmation_recovers(self):
        self.start(); self.wait(lambda:self.value('phase')=='awaiting-lan-confirmation')
        (self.root/'lose-runtime').touch(); self.rolled_back()

    @unittest.skipUnless(VERSION!='0.4.0', 'AWG was introduced in 0.5.0')
    def test_core_stop_failure_still_cleans_awg_before_passwall(self):
        self.start('core-stop-failure'); self.wait(lambda:self.value('phase')=='awaiting-lan-confirmation')
        self.assertEqual(self.command('rollback').returncode,0)
        self.rolled_back()
        events=(self.root/'events').read_text()
        self.assertLess(events.index('awg cleanup'),events.index('passwall2 restart'))


if __name__=='__main__': unittest.main(verbosity=2)
