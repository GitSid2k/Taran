#!/usr/bin/env python3
"""Real AWG 3.1 + sing-box tests. Run as root ONLY under unshare -mn.

No router, public VPN endpoint, credentials or host networking are used.
"""
import base64
import http.server
import json
import os
from pathlib import Path
import shlex
import signal
import socket
import socketserver
import struct
import ssl
import subprocess as sp
import sys
import tempfile
import threading
import time
from cryptography.hazmat.primitives.asymmetric.x25519 import X25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, PrivateFormat, PublicFormat, NoEncryption


def run(*args, check=True, **kwargs):
    r = sp.run(args, text=True, capture_output=True, **kwargs)
    if check and r.returncode:
        raise RuntimeError((args, r.stdout, r.stderr))
    return r


def serve(index):
    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            self.send_response(200); self.end_headers(); self.wfile.write(self.client_address[0].encode())
        def log_message(self, *_): pass
    for host, family in [(f'10.90.{index}.1', socket.AF_INET), (f'fd90:{index}::1', socket.AF_INET6)]:
        cls = type('Server', (http.server.HTTPServer,), {'address_family': family})
        server = cls((host, 18080), Handler, bind_and_activate=False)
        if family == socket.AF_INET6: server.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
        # HTTPServer.server_bind() performs reverse DNS, which is intentionally
        # unavailable in this isolated topology. Bind without that lookup.
        socketserver.TCPServer.server_bind(server)
        server.server_name='awg-test';server.server_port=18080;server.server_activate()
        threading.Thread(target=server.serve_forever, daemon=True).start()
    def echo(s):
        while True:
            b, peer = s.recvfrom(2048)
            print('echo received',peer,flush=True)
            s.sendto(b + b':' + peer[0].encode(), peer)
    for host, family in [(f'10.90.{index}.1', socket.AF_INET), (f'fd90:{index}::1', socket.AF_INET6)]:
        s = socket.socket(family, socket.SOCK_DGRAM)
        if family == socket.AF_INET6: s.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
        s.bind((host, 9999)); threading.Thread(target=echo, args=(s,), daemon=True).start()
    def answer(query,peer):
        with Path(sys.argv[3]+'.dns').open('a') as log:log.write(peer[0]+'\n')
        end=12
        while query[end]:end+=1+query[end]
        end+=5
        return query[:2]+b'\x81\x80\x00\x01\x00\x01\x00\x00\x00\x00'+query[12:end]+b'\xc0\x0c'+struct.pack('!HHIH',1,1,30,4)+bytes([203,0,113,7])
    dns=socket.socket(socket.AF_INET,socket.SOCK_DGRAM);dns.bind((f'10.90.{index}.1',53))
    def dns_loop():
        while True:
            query,peer=dns.recvfrom(4096);dns.sendto(answer(query,peer),peer)
    threading.Thread(target=dns_loop,daemon=True).start()
    class Health(Handler):
        def do_GET(self): self.send_response(204);self.end_headers()
    health=http.server.HTTPServer((f'10.90.{index}.1',18443),Health,bind_and_activate=False)
    socketserver.TCPServer.server_bind(health);health.server_name='health';health.server_port=18443;health.server_activate()
    context=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(Path(sys.argv[3]).parent/'cert.pem',Path(sys.argv[3]).parent/'key.pem')
    health.socket=context.wrap_socket(health.socket,server_side=True)
    threading.Thread(target=health.serve_forever,daemon=True).start()
    Path(sys.argv[3]).touch()
    while True: time.sleep(10)


def main():
    for ns in ('mnt', 'net'):
        assert os.readlink('/proc/self/ns/' + ns) != os.readlink('/proc/1/ns/' + ns), 'Use unshare -mn'
    binary, backends = Path(sys.argv[1]).resolve(), Path(sys.argv[2]).resolve()
    assert os.geteuid() == 0
    run('mount', '--make-rprivate', '/')
    run('mount', '-t', 'sysfs', 'sysfs', '/sys')
    Path('/var/run/taran').mkdir(exist_ok=True)
    run('mount', '-t', 'tmpfs', '-o', 'mode=700', 'tmpfs', '/var/run/taran')
    # Private namespace registry: never replace existing host namespaces.
    Path('/run/netns').mkdir(exist_ok=True)
    run('mount', '-t', 'tmpfs', 'tmpfs', '/run/netns')
    run('ip', 'link', 'set', 'lo', 'up')
    processes = []; logs = []
    with tempfile.TemporaryDirectory(prefix='taran-awg-') as folder:
        work = Path(folder)
        run('openssl','req','-x509','-newkey','rsa:2048','-nodes','-keyout',str(work/'key.pem'),'-out',str(work/'cert.pem'),'-days','1','-subj','/CN=AWG test','-addext','subjectAltName=IP:10.90.0.1,IP:10.90.1.1')
        def launch(args, name, stdin=None):
            log = (work / (name + '.log')).open('w+'); logs.append((name, log))
            p = sp.Popen(args, stdin=stdin, stdout=log, stderr=log, start_new_session=True); processes.append(p); return p
        def pair():
            k = X25519PrivateKey.generate()
            return (base64.b64encode(k.private_bytes(Encoding.Raw, PrivateFormat.Raw, NoEncryption())).decode(),
                    base64.b64encode(k.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)).decode())
        hpk = pair()[0]
        params = f'''Jc = 3
Jmin = 20
Jmax = 60
S1 = 32
S2 = 40
S3 = 24
S4 = 24
H1 = 101-111
H2 = 201-211
H3 = 301-311
H4 = 401-411
HeaderProtectionKey = {hpk}
ContentPaddingAddition = 1-10
RandomTrailers = true
DisableCookies = false
RekeyAfterTime = 110-120
RekeyTimeout = 4-5
RejectAfterTime = 170-180
KeepaliveTimeout = 10-12
MaxHandshakeAttempts = 15-20
I1 = <r 20>
'''
        if os.environ.get('TARAN_TEST_AWG_MODE') == 'plain': params = ''
        clients = []
        try:
            for i in range(2):
                ns = 'awg-peer-' + str(i)
                run('ip', 'netns', 'add', ns)
                run('ip', 'link', 'add', 'wan'+str(i), 'type', 'veth', 'peer', 'name', 'peer'+str(i))
                run('ip', 'link', 'set', 'peer'+str(i), 'netns', ns)
                run('ip', 'addr', 'add', f'192.0.2.{i*4+1}/30', 'dev', 'wan'+str(i))
                run('ip', 'link', 'set', 'wan'+str(i), 'up')
                if i == 0: run('ip','route','add','default','via','192.0.2.2')
                run('ip', '-n', ns, 'addr', 'add', f'192.0.2.{i*4+2}/30', 'dev', 'peer'+str(i))
                run('ip', '-n', ns, 'link', 'set', 'peer'+str(i), 'up')
                run('ip', '-n', ns, 'link', 'set', 'lo', 'up')
                run('ip','-n',ns,'route','add','default','via',f'192.0.2.{i*4+1}')
                client, server = pair(), pair()
                def config(private, public, address, endpoint, port, endpoint_port=51820):
                    return f'[Interface]\nPrivateKey = {private}\nAddress = {address}\nListenPort = {port}\n'+params+f'[Peer]\nPublicKey = {public}\nEndpoint = {endpoint}:{endpoint_port}\nAllowedIPs = 0.0.0.0/0, ::/0\nPersistentKeepalive = 1\n'
                server_conf = work / f'server-{i}.conf'
                server_conf.write_text(config(server[0], client[1], f'10.90.{i}.1/24, fd90:{i}::1/64', f'192.0.2.{i*4+1}', 51820, 51820+i))
                client_conf = work / f'client-{i}.conf'
                client_conf.write_text(config(client[0], server[1], f'10.90.{i}.2/24, fd90:{i}::2/64', f'192.0.2.{i*4+2}', 51820+i))
                # Server response routing has its own mark-bound table too.
                command = 'mount -t tmpfs -o mode=700 tmpfs /var/run/taran && exec '+shlex.quote(str(binary))+' run 0 1.1.1.1 < '+shlex.quote(str(server_conf))
                launch(['ip','netns','exec',ns,'unshare','-m','sh','-c',command],f'server-{i}')
                with client_conf.open() as inp: clients.append(launch([str(binary),'run',str(i),'1.1.1.1'],f'client-{i}',inp))
                # Replies from server applications are not sing-box sockets.
                run('ip','-n',ns,'rule','add','pref','12200','from',f'10.90.{i}.1','lookup','20270')
                run('ip','-n',ns,'-6','rule','add','pref','12200','from',f'fd90:{i}::1','lookup','20270')
            for _ in range(60):
                if all(Path(f'/var/run/taran/awg-{i}.ready').exists() for i in range(2)): break
                assert all(p.poll() is None for p in clients), 'AWG client exited'
                time.sleep(1)
            else: raise AssertionError('handshake timeout')
            print('PASS two real AWG 3.1 handshakes', flush=True)
            for i in range(2):
                launch(['ip','netns','exec','awg-peer-'+str(i),sys.executable,__file__,'serve',str(i),str(work/f'http-{i}.ready')],f'http-{i}')
            for _ in range(50):
                if all((work/f'http-{i}.ready').exists() for i in range(2)):break
                time.sleep(.1)
            else: raise AssertionError('Test servers did not start')
            if os.environ.get('TARAN_TEST_CAPTURE'):
                launch(['tcpdump','-ni','any','-l','udp port 9999'],'capture-client')
                for i in range(2): launch(['ip','netns','exec','awg-peer-'+str(i),'tcpdump','-ni','any','-vv','-l','udp port 9999'],f'capture-server-{i}')
                time.sleep(1)
            for i in range(2):
                for host,family in [(f'10.90.{i}.1',socket.AF_INET),(f'fd90:{i}::1',socket.AF_INET6)]:
                    print('UDP probe',host,flush=True)
                    s=socket.socket(family,socket.SOCK_DGRAM); s.settimeout(5)
                    s.setsockopt(socket.SOL_SOCKET,socket.SO_BINDTODEVICE,f'tawg{i}'.encode()+b'\0')
                    s.setsockopt(socket.SOL_SOCKET,36,20270+i)
                    s.sendto(b'awg-udp',(host,9999)); response=s.recv(2048);s.close()
                    assert response.startswith(b'awg-udp:'),response
            print('PASS IPv4 and IPv6 UDP through separate profiles',flush=True)
            for version in ('1.13.13','1.14.1'):
                matches=[backends/('sing-box-'+version)]+[p for p in backends.rglob('sing-box') if version in str(p)]
                candidates=[p for p in matches if p.is_file() and os.access(p,os.X_OK)]
                if not candidates:
                    candidates=list(backends.glob(f'**/{version}/sing-box'))
                assert candidates, f'Missing sing-box {version}'
                sing=str(candidates[0])
                geo=work/'geo.json'; geo.write_text(json.dumps({'version':3,'rules':[{'ip_cidr':['10.90.1.0/24','fd90:1::/64']}]}))
                site=work/'site.json';site.write_text(json.dumps({'version':3,'rules':[{'domain':['awg.test']}]}))
                cfg={'log':{'disabled':True},'inbounds':[{'type':'mixed','listen':'127.0.0.1','listen_port':10819}],
                     'outbounds':[{'type':'direct','tag':f'awg{i}','bind_interface':f'tawg{i}','routing_mark':20270+i} for i in range(2)],
                     'dns':{'servers':[{'type':'hosts','tag':'hosts','predefined':{'awg.test':['10.90.0.1']}}],'final':'hosts'},
                     'route':{'default_domain_resolver':'hosts','final':'awg0','rule_set':[{'type':'local','format':'source','tag':'geosite-test','path':str(site)},{'type':'local','format':'source','tag':'geoip-test','path':str(geo)}],
                              'rules':[{'rule_set':'geosite-test','action':'route','outbound':'awg0'},{'rule_set':'geoip-test','action':'route','outbound':'awg1'}]}}
                path=work/'sing.json';path.write_text(json.dumps(cfg));run(sing,'check','-c',str(path))
                process=launch([sing,'run','-c',str(path)],'sing-'+version);time.sleep(1)
                for host,expected in [('awg.test','10.90.0.2'),('10.90.1.1','10.90.1.2'),('[fd90:1::1]','fd90:1::2')]:
                    body=run('curl','-fsS','--max-time','8','--noproxy','','--proxy','socks5h://127.0.0.1:10819',f'http://{host}:18080/').stdout
                    assert body==expected,(host,body)
                process.terminate();process.wait(5)
                print(f'PASS sing-box {version}: TCP, geosite/geoip and per-profile source addresses',flush=True)
            clients[0].kill();clients[0].wait(5)
            assert run(str(binary),'health',check=False).returncode==1
            run(str(binary),'cleanup')
            for i in range(2):
                assert run('ip','link','show',f'tawg{i}',check=False).returncode!=0
                assert not Path(f'/var/run/taran/awg-{i}.owner').exists()
                for family in ('-4','-6'):
                    assert f'lookup {20270+i}' not in run('ip',family,'rule','show').stdout
            print('PASS process failure detection, orphan cleanup and route removal',flush=True)
            from importlib.machinery import SourceFileLoader
            runtime_tests=SourceFileLoader('awg_runtime',str(Path(__file__).with_name('awg-runtime.py'))).load_module()
            runtime_tests.check(Path(__file__).resolve().parents[1],work,binary,backends,run,launch)
        except Exception:
            print(run('ip','rule','show').stdout,run('ip','route','show','table','all').stdout,file=sys.stderr)
            for i in range(2):
                print('status',i,Path(f'/var/run/taran/awg-{i}.status').read_text() if Path(f'/var/run/taran/awg-{i}.status').exists() else 'missing',file=sys.stderr)
                print(run('ip','-n','awg-peer-'+str(i),'route','show','table','all',check=False).stdout,file=sys.stderr)
                print(run('ip','netns','exec','awg-peer-'+str(i),'sh','-c','cat /proc/net/snmp; cat /proc/sys/net/ipv4/conf/all/rp_filter; ss -lun; ip rule show',check=False).stdout,file=sys.stderr)
            for name,log in logs:
                log.flush();log.seek(0);print(name,log.read()[-2000:],file=sys.stderr)
            raise
        finally:
            for p in reversed(processes):
                if p.poll() is None:
                    os.killpg(p.pid,signal.SIGTERM)
                    try:p.wait(8)
                    except sp.TimeoutExpired:os.killpg(p.pid,signal.SIGKILL);p.wait()


if __name__=='__main__':
    serve(int(sys.argv[2])) if len(sys.argv)>1 and sys.argv[1]=='serve' else main()
