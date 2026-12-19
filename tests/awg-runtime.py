"""Called inside awg-integration.py's private network/mount namespaces."""
import json
import os
from pathlib import Path
import shlex
import shutil
import signal
import time


def check(project,work,binary,backends,run,launch):
    host=next(Path('/home/taranbuild/work/taran').glob('openwrt-sdk-*/staging_dir/host'))
    libs=work/'libs';libs.mkdir()
    for pattern in ('libubox.so*','libblobmsg_json.so*','libjson-c.so*'):
        for lib in (host/'lib').glob(pattern):shutil.copyfile(lib,libs/lib.name)
    commands=work/'bin';commands.mkdir()
    sing=commands/'sing-box';sing.symlink_to(backends/'sing-box-1.14.1')
    config={
        'global':{'TYPE':'taran','schema_version':'1','enabled':'1','routing_mode':'global','active_node':'primary','lan_device':'br-lan','failure_policy':'direct','ipv6_policy':'block','dns_server':'10.90.0.1','bootstrap_dns':'192.0.2.2'},
        'primary':{'TYPE':'node','enabled':'1','protocol':'amneziawg','awg_config':(work/'client-0.conf').read_text()},
        # Unused ready profiles must not require a reachable endpoint.
        'unused':{'TYPE':'node','enabled':'1','protocol':'amneziawg','awg_config':(work/'client-1.conf').read_text().replace('192.0.2.6','192.0.2.250')},
    }
    fixture='SECTIONS=('+ ' '.join(shlex.quote(s) for s in config)+')\n'
    for section,values in config.items():
        for k,v in values.items():fixture+=f'CFG[{shlex.quote(section+"."+k)}]={shlex.quote(v)}\n'
    (work/'fixture.sh').write_text(fixture)
    shell=f'''#!/bin/bash
export PATH={shlex.quote(str(commands))}:/usr/sbin:/usr/bin:/sbin:/bin
umask 077
jshn() {{ LD_LIBRARY_PATH={shlex.quote(str(libs))} {shlex.quote(str(host/'bin/jshn'))} "$@"; }}
. {shlex.quote(str(project/'tests/support/runtime.sh'))}
. {shlex.quote(str(host/'share/libubox/jshn.sh'))}
. {shlex.quote(str(work/'fixture.sh'))}
for lib in core validation awg sing-box runtime; do . {shlex.quote(str(project/'packages/taran-core/files/usr/lib/taran'))}/$lib.sh; done
TARAN_AWG={shlex.quote(str(binary))}
uci() {{ case "$*" in *firewall*) printf 0 ;; *enabled*) if [ -f {shlex.quote(str(work/'disabled'))} ]; then printf 0; else printf 1; fi ;; esac; }}
logger() {{ :; }}
ubus() {{ :; }}
'''
    wrapper=work/'runtime.sh';wrapper.write_text(shell+'\ncase "$1" in prepare) taran_prepare ;; run) taran_run ;; stop) taran_teardown ;; esac\n')
    run('ip','link','add','br-lan','type','bridge')
    run('ip','addr','add','192.168.90.1/24','dev','br-lan');run('ip','link','set','br-lan','up')
    run('ip','netns','add','awg-lan')
    run('ip','link','add','lan-parent','type','veth','peer','name','lan-child')
    run('ip','link','set','lan-parent','master','br-lan');run('ip','link','set','lan-parent','up')
    run('ip','link','set','lan-child','netns','awg-lan')
    run('ip','-n','awg-lan','addr','add','192.168.90.2/24','dev','lan-child')
    run('ip','-n','awg-lan','link','set','lan-child','up');run('ip','-n','awg-lan','link','set','lo','up')
    run('ip','-n','awg-lan','route','add','default','via','192.168.90.1')
    Path('/proc/sys/net/ipv4/ip_forward').write_text('1\n')
    run('ip','-n','awg-peer-0','rule','add','pref','100','to','192.168.90.0/24','lookup','main')
    run('nft','-f','-',input='table inet fw4 {\n chain forward { type filter hook forward priority 0; policy drop; ct state established,related accept; iifname "br-lan" oifname "wan0" accept; }\n chain input { type filter hook input priority 0; policy accept; }\n}\n')
    def fetch():return run('ip','netns','exec','awg-lan','curl','-fsS','--noproxy','*','--max-time','5','http://10.90.0.1:18080/').stdout
    assert fetch()=='192.168.90.2','baseline LAN failed'
    prepared=run('bash',str(wrapper),'prepare',check=False)
    assert prepared.returncode==0,(prepared.stderr,Path('/var/run/taran/check.log').read_text())
    assert not Path('/sys/class/net/tawg0').exists(),'prepare connected AWG'
    worker=launch(['bash',str(wrapper),'run'],'taran-worker')
    for _ in range(70):
        if Path('/var/run/taran/ready').exists():break
        assert worker.poll() is None,'Taran worker exited'
        time.sleep(1)
    else:raise AssertionError('LAN runtime did not become ready')
    assert fetch()=='10.90.0.2','LAN did not use AWG'
    assert not Path('/sys/class/net/tawg1').exists(),'unused AWG was started'
    query='1234010000010000000000000474657374076578616d706c650000010001'
    code='import socket; s=socket.socket(socket.AF_INET,socket.SOCK_DGRAM);s.settimeout(5);s.sendto(bytes.fromhex("'+query+'"),("192.168.90.1",53));print(s.recv(512)[-4:].hex())'
    assert run('ip','netns','exec','awg-lan','python3','-c',code).stdout.strip()=='cb007107'
    assert '10.90.0.2' in (work/'http-0.ready.dns').read_text(),'DNS escaped AWG'
    print('PASS full Taran: LAN TCP, tunneled DNS, handshake-before-takeover, unused profile ignored',flush=True)
    # Real new-updater HTTPS probe; only endpoint URLs are redirected to the
    # private TLS server. Certificate verification and SOCKS routing stay real.
    updater=(project/'tools/router/taran-install.sh').read_text()
    updater=updater[updater.index('stamp() {'):updater.index('runtime_ok() {')]
    updater=updater.replace('. /lib/functions.sh',':').replace('. /usr/share/libubox/jshn.sh',':')
    updater=updater.replace('. /usr/lib/taran/awg.sh',':').replace('/usr/lib/taran/sing-box.sh',str(project/'packages/taran-core/files/usr/lib/taran/sing-box.sh'))
    updater=updater.replace('/usr/libexec/taran-amneziawg-go',str(binary))
    (work/'update-functions.sh').write_text(updater)
    probe=work/'probe.sh';probe.write_text(shell+'\n. '+shlex.quote(str(work/'update-functions.sh'))+'\nexport PATH='+shlex.quote(str(commands))+':$PATH\nSTATE='+shlex.quote(str(work/'probe'))+'\nmkdir -p "$STATE"\nprobe_profile primary "${1:-before}"\n')
    curl=commands/'curl'
    curl_source='#!/usr/bin/python3\nimport os,sys\na=["https://10.90.0.1:18443/generate_204" if x.startswith("https://") else x for x in sys.argv[1:]]\nos.execv("/usr/bin/curl",["curl","--cacert",'+repr(str(work/'cert.pem'))+']+a)\n'
    curl.write_text(curl_source);curl.chmod(0o755)
    live=run('bash',str(probe),'live',check=False,timeout=55)
    assert live.returncode==0,live.stderr
    assert fetch()=='10.90.0.2','live probe interrupted LAN or cleaned the live tunnel'
    print('PASS guarded handover: HTTPS over the existing AWG interface leaves LAN running',flush=True)
    curl.unlink()
    owner=json.loads(Path('/var/run/taran/awg-0.owner').read_text());os.kill(owner['PID'],signal.SIGKILL)
    worker.wait(timeout=15)
    assert not Path('/var/run/taran/ready').exists()
    assert fetch()=='192.168.90.2','AWG crash did not restore direct LAN'
    (work/'disabled').touch();run('bash',str(wrapper),'stop')
    assert not Path('/sys/class/net/taran0').exists()
    assert not Path('/sys/class/net/tawg0').exists()
    print('PASS full Taran: AWG crash releases LAN and stop removes its network resources',flush=True)
    curl.write_text(curl_source);curl.chmod(0o755)
    result=run('bash',str(probe),check=False,timeout=100)
    assert result.returncode==0,result.stderr
    assert not Path('/sys/class/net/tawg0').exists(),'updater probe left AWG active'
    print('PASS new safe updater: authenticated AWG + real HTTPS, isolated probe cleanup',flush=True)
    fixture_path=work/'fixture.sh'
    # A wrong endpoint alone is insufficient: a configured server can initiate
    # and roam the peer back to its real address. A wrong public key cannot.
    public_line=lambda path:next(line for line in path.read_text().splitlines() if line.startswith('PublicKey = '))
    fixture_path.write_text(fixture_path.read_text().replace(public_line(work/'client-0.conf'),public_line(work/'client-1.conf')))
    result=run('bash',str(probe),check=False,timeout=100)
    assert result.returncode!=0,'unauthenticated AWG profile passed the updater probe'
    assert not Path('/sys/class/net/tawg0').exists(),'failed probe left AWG active'
    assert fetch()=='192.168.90.2','failed probe changed the LAN route'
    print('PASS new safe updater: wrong peer key fails without taking LAN or leaving routes',flush=True)
