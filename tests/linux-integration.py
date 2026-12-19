#!/usr/bin/env python3
"""Run as root under `unshare -mn`: no host routes or firewall rules are touched.

Uses real sing-box, real jshn, veth LAN/WAN, TCP/UDP DNS and private test TLS.
Credentials and certificates are generated in a temporary directory.
"""
import http.server
import ipaddress
import json
import os
from pathlib import Path
import secrets
import shlex
import shutil
import signal
import socket
import ssl
import struct
import subprocess as sp
import sys
import tempfile
import threading
import time


def run(*args, check=True, **kwargs):
    result = sp.run(args, text=True, stdout=sp.PIPE, stderr=sp.PIPE, **kwargs)
    if check and result.returncode:
        raise RuntimeError((args, result.stdout, result.stderr))
    return result


def serve(dns_log=None, certificate=None, key=None):
    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            body = self.client_address[0].encode()
            self.send_response(200)
            self.end_headers()
            self.wfile.write(body)
        def log_message(self, *_):
            pass
    for address, family in (("0.0.0.0", socket.AF_INET), ("::", socket.AF_INET6)):
        cls = type("HTTP", (http.server.HTTPServer,), {"address_family": family})
        server = cls((address, 18080), Handler, bind_and_activate=False)
        if family == socket.AF_INET6:
            server.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
        server.server_bind(); server.server_activate()
        threading.Thread(target=server.serve_forever, daemon=True).start()
    if certificate:
        class Health(http.server.BaseHTTPRequestHandler):
            def do_GET(self):
                self.send_response(204 if self.path == '/generate_204' else 200); self.end_headers()
            def log_message(self, *_): pass
        health=http.server.HTTPServer(('0.0.0.0',18443),Health)
        context=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(certificate,key)
        health.socket=context.wrap_socket(health.socket,server_side=True)
        threading.Thread(target=health.serve_forever,daemon=True).start()
    def answer(query, peer):
        end = 12
        labels = []
        while query[end]:
            labels.append(query[end+1:end+1+query[end]].decode())
            end += 1 + query[end]
        if dns_log:
            with open(dns_log, "a") as log:
                log.write(json.dumps({"name": ".".join(labels), "source": peer[0]}) + "\n")
        end += 5
        qtype = struct.unpack("!H", query[end-4:end-2])[0]
        data = ipaddress.ip_address("203.0.113.7" if qtype == 1 else "2001:db8::7").packed
        return query[:2] + b"\x81\x80\x00\x01\x00\x01\x00\x00\x00\x00" + query[12:end] + b"\xc0\x0c" + struct.pack("!HHIH", qtype, 1, 30, len(data)) + data
    udp = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); udp.bind(("0.0.0.0", 53))
    def udp_loop():
        while True:
            query, peer = udp.recvfrom(65535)
            udp.sendto(answer(query, peer), peer)
    threading.Thread(target=udp_loop, daemon=True).start()
    def echo_loop(echo):
        while True:
            data, peer = echo.recvfrom(65535)
            echo.sendto(data + b":" + peer[0].encode(), peer)
    # Each alias must reply from the queried destination IP, not the primary
    # address selected by a wildcard UDP socket (connected UDP drops that reply).
    for address in ("10.200.0.2", "203.0.113.7"):
        echo = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); echo.bind((address, 9999))
        threading.Thread(target=echo_loop, args=(echo,), daemon=True).start()
    tcp = socket.socket(); tcp.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1); tcp.bind(("0.0.0.0", 53)); tcp.listen()
    while True:
        connection, peer = tcp.accept()
        with connection:
            size = struct.unpack("!H", connection.recv(2))[0]
            query = b""
            while len(query) < size:
                query += connection.recv(size-len(query))
            response = answer(query, peer)
            connection.sendall(struct.pack("!H", len(response)) + response)


def main():
    for namespace in ("net", "mnt"):
        if os.readlink(f"/proc/self/ns/{namespace}") == os.readlink(f"/proc/1/ns/{namespace}"):
            raise RuntimeError("Refusing to run outside isolated network and mount namespaces")
    run("mount", "--make-rprivate", "/")
    run("mount", "-t", "sysfs", "sysfs", "/sys")
    project = Path(sys.argv[1]).resolve()
    binaries = Path(sys.argv[2]).resolve()
    host = next(Path("/home/taranbuild/work/taran").glob("openwrt-sdk-*/staging_dir/host"))
    processes = []
    with tempfile.TemporaryDirectory(prefix="taran-integration-") as directory:
        work = Path(directory); work.chmod(0o700)
        test_bin = work / "bin"; test_bin.mkdir()
        (test_bin/"sing-box").write_text('#!/bin/sh\nexec ' + shlex.quote(str(binaries/"sing-box-1.14.1")) + ' "$@"\n')
        (test_bin/"sing-box").chmod(0o755)
        test_libs = work / "jshn-libs"; test_libs.mkdir()
        for pattern in ("libubox.so*", "libblobmsg_json.so*", "libjson-c.so*"):
            for library in (host / "lib").glob(pattern): shutil.copyfile(library, test_libs/library.name)
        def spawn(*args, **kwargs):
            process = sp.Popen(args, stdout=sp.DEVNULL, stderr=sp.DEVNULL, **kwargs)
            processes.append(process)
            return process
        def ns(pid, *args, **kwargs):
            return run("nsenter", "-t", str(pid), "-n", "--", *args, **kwargs)
        try:
            class Panel(http.server.BaseHTTPRequestHandler):
                def do_GET(self):
                    self.send_response(200); self.end_headers(); self.wfile.write(b"ROUTER_PANEL")
                def log_message(self, *_): pass
            panel = http.server.ThreadingHTTPServer(("0.0.0.0", 18081), Panel)
            threading.Thread(target=panel.serve_forever, daemon=True).start()
            old_dns = socket.socket(socket.AF_INET, socket.SOCK_DGRAM); old_dns.bind(("0.0.0.0", 53))
            def old_dns_loop():
                while True:
                    query, peer = old_dns.recvfrom(65535)
                    end = 12
                    while query[end]: end += 1 + query[end]
                    end += 5
                    response = query[:2] + b"\x81\x80\x00\x01\x00\x01\x00\x00\x00\x00" + query[12:end] + b"\xc0\x0c\x00\x01\x00\x01\x00\x00\x00\x1e\x00\x04\xc6\x33\x64\x37"
                    old_dns.sendto(response, peer)
            threading.Thread(target=old_dns_loop, daemon=True).start()
            client = spawn("unshare", "-n", "sleep", "600")
            server = spawn("unshare", "-n", "sleep", "600")
            time.sleep(.2)
            run("ip", "link", "set", "lo", "up")
            for device, peer, process, address, address6, remote, remote6 in (
                ("br-lan", "lan-peer", client, "192.168.88.1/24", "fd00:88::1/64", "192.168.88.2/24", "fd00:88::2/64"),
                ("wan-test", "wan-peer", server, "10.200.0.1/24", "fd00:200::1/64", "10.200.0.2/24", "fd00:200::2/64"),
            ):
                run("ip", "link", "add", device, "type", "veth", "peer", "name", peer)
                run("ip", "link", "set", peer, "netns", str(process.pid))
                for flag, addr in (("-4", address), ("-6", address6)):
                    run("ip", flag, "addr", "add", addr, "dev", device)
                run("ip", "link", "set", device, "up")
                ns(process.pid, "ip", "link", "set", "lo", "up")
                ns(process.pid, "ip", "addr", "add", remote, "dev", peer)
                ns(process.pid, "ip", "-6", "addr", "add", remote6, "dev", peer)
                ns(process.pid, "ip", "link", "set", peer, "up")
            ns(client.pid, "ip", "route", "add", "default", "via", "192.168.88.1")
            ns(client.pid, "ip", "-6", "route", "add", "default", "via", "fd00:88::1")
            ns(server.pid, "ip", "route", "add", "default", "via", "10.200.0.1")
            ns(server.pid, "ip", "-6", "route", "add", "default", "via", "fd00:200::1")
            for address in ("10.200.0.3/24", "10.200.0.4/24", "203.0.113.7/32"):
                ns(server.pid, "ip", "addr", "add", address, "dev", "wan-peer")
            run("ip", "route", "add", "203.0.113.7/32", "via", "10.200.0.2")
            run("sysctl", "-w", "net.ipv4.ip_forward=1", "net.ipv6.conf.all.forwarding=1")
            run("nft", "-f", "-", input='table inet fw4 {\n chain forward {\n type filter hook forward priority 0; policy drop;\n ct state established,related accept\n iifname "br-lan" oifname "wan-test" accept\n }\n chain input { type filter hook input priority 0; policy accept; }\n}\n')
            run("openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=test.taran.invalid",
                "-addext", "subjectAltName=DNS:test.taran.invalid,IP:10.200.0.2", "-keyout", str(work/"key.pem"), "-out", str(work/"cert.pem"))
            os.environ["SSL_CERT_FILE"] = str(work/"cert.pem")
            uuid = "00000000-0000-4000-8000-000000000001"
            password = secrets.token_urlsafe(24); obfs = secrets.token_urlsafe(24)
            tls = {"enabled": True, "certificate_path": str(work/"cert.pem"), "key_path": str(work/"key.pem")}
            inbounds = []
            key_output = run(str(binaries/"sing-box-1.14.1"), "generate", "reality-keypair").stdout
            reality_keys = dict(line.split(": ", 1) for line in key_output.splitlines() if ": " in line)
            spawn("nsenter", "-t", str(server.pid), "-n", "--", "openssl", "s_server", "-accept", "8449", "-cert", str(work/"cert.pem"), "-key", str(work/"key.pem"), "-www", "-tls1_3")
            variants = [("vless", "tcp", False, "", 8443), ("vless", "tcp", False, "xtls-rprx-vision", 8444),
                        ("vless", "ws", False, "", 8445), ("vless", "tcp", False, "xtls-rprx-vision", 8450),
                        ("hysteria2", "tcp", False, "", 8447), ("hysteria2", "tcp", True, "", 8448)]
            for protocol, transport, use_obfs, flow, port in variants:
                inbound = {"type": protocol, "listen": "::", "listen_port": port, "tls": tls,
                           "users": [{"uuid": uuid, "flow": flow}] if protocol == "vless" else [{"password": password}]}
                if transport == "ws": inbound["transport"] = {"type": "ws", "path": "/taran"}
                if port == 8450:
                    inbound["tls"] = {"enabled": True, "server_name": "test.taran.invalid", "reality": {
                        "enabled": True, "handshake": {"server": "127.0.0.1", "server_port": 8449},
                        "private_key": reality_keys["PrivateKey"], "short_id": ["abcd"]}}
                if use_obfs: inbound["obfs"] = {"type": "salamander", "password": obfs}
                inbounds.append(inbound)
            inbounds.extend([
                {"type": "vless", "tag": "rules-vless", "listen": "::", "listen_port": 8451, "tls": tls, "users": [{"uuid": uuid}]},
                {"type": "hysteria2", "tag": "rules-hy2", "listen": "::", "listen_port": 8452, "tls": tls, "users": [{"password": password}]}
            ])
            (work/"server.json").write_text(json.dumps({"log": {"disabled": True}, "inbounds": inbounds,
                "outbounds": [{"type": "direct", "tag": "normal"},
                              {"type": "direct", "tag": "via-vless", "inet4_bind_address": "10.200.0.3"},
                              {"type": "direct", "tag": "via-hy2", "inet4_bind_address": "10.200.0.4"}],
                "route": {"rules": [{"inbound": "rules-vless", "action": "route", "outbound": "via-vless"},
                                    {"inbound": "rules-hy2", "action": "route", "outbound": "via-hy2"}], "final": "normal"}}))
            spawn("nsenter", "-t", str(server.pid), "-n", "--", sys.executable, __file__, "serve", str(work/"dns-packets.jsonl"), str(work/'cert.pem'), str(work/'key.pem'))
            run(str(binaries/"sing-box-1.14.1"), "check", "-c", str(work/"server.json"))
            server_log = open(work/"server.log", "w")
            server_process = sp.Popen(["nsenter", "-t", str(server.pid), "-n", "--", str(binaries/"sing-box-1.14.1"), "run", "-c", str(work/"server.json")], stdout=server_log, stderr=server_log)
            processes.append(server_process)
            time.sleep(1)
            assert server_process.poll() is None, (work/"server.log").read_text()
            common = f"""#!/bin/bash
export PATH={shlex.quote(str(test_bin))}:$PATH
jshn() {{ LD_LIBRARY_PATH={shlex.quote(str(test_libs))} {shlex.quote(str(host/'bin/jshn'))} "$@"; }}
. {shlex.quote(str(project/'tests/support/runtime.sh'))}
. {shlex.quote(str(host/'share/libubox/jshn.sh'))}
. {shlex.quote(str(work/'fixture.sh'))}
for lib in core validation awg sing-box runtime; do . {shlex.quote(str(project/'packages/taran-core/files/usr/lib/taran'))}/$lib.sh; done
TARAN_RUN={shlex.quote(str(work/'runtime'))}
uci() {{ case "$*" in *firewall*) printf 0 ;; *enabled*) if [ -f {shlex.quote(str(work/'disabled'))} ]; then printf 0; else printf 1; fi ;; esac; }}
logger() {{ :; }}
ubus() {{ :; }}
case "$1" in prepare) taran_prepare ;; run) taran_run ;; stop) taran_teardown ;; render) taran_render ;; firewall) taran_firewall ;; bootguard) taran_bootguard ;; routeguard) taran_routes_guard br-lan block ;; esac
"""
            wrapper = work/"wrapper.sh"; wrapper.write_text(common)
            def fetch(url="http://10.200.0.2:18080/"):
                return ns(client.pid, "curl", "--noproxy", "*", "-fsS", "--max-time", "3", url, check=False)
            def fixture(protocol, transport, use_obfs, flow, port, ipv6="block", policy="block"):
                config = {"global": {"TYPE": "taran", "schema_version": "1", "enabled": "1", "active_node": "primary", "lan_device": "br-lan",
                                     "ipv6_policy": ipv6, "failure_policy": policy, "dns_server": "10.200.0.2", "bootstrap_dns": "10.200.0.2"},
                          "primary": {"TYPE": "node", "enabled": "1", "protocol": protocol, "server": "10.200.0.2", "server_port": str(port),
                                      "tls_server_name": "test.taran.invalid", "tls_insecure": "0", "tls_fingerprint": "chrome", "uuid": uuid,
                                      "password": password, "transport": transport, "flow": flow, "ws_path": "/taran", "grpc_service_name": "taran"}}
                if use_obfs: config["primary"]["obfs_password"] = obfs
                if port == 8450: config["primary"].update(tls_mode="reality", reality_public_key=reality_keys["PublicKey"], reality_short_id="abcd")
                write_fixture(config)
                return config
            def write_fixture(config):
                text = "SECTIONS=(" + " ".join(shlex.quote(s) for s in config) + ")\n"
                for section, values in config.items():
                    for key, value in values.items(): text += f"CFG[{shlex.quote(section+'.'+key)}]={shlex.quote(value)}\n"
                (work/"fixture.sh").write_text(text)
            # Real updater profile probe. Only the public 204 endpoints are
            # redirected to our TLS server; SOCKS, credentials and sing-box are real.
            updater=(project/'tools/router/taran-install.sh').read_text()
            updater=updater[updater.index('stamp() {'):updater.index('runtime_ok() {')]
            updater=updater.replace('. /lib/functions.sh', ':')
            updater=updater.replace('. /usr/share/libubox/jshn.sh', ':')
            updater=updater.replace('/usr/lib/taran/sing-box.sh',str(project/'packages/taran-core/files/usr/lib/taran/sing-box.sh'))
            updater=updater.replace('/usr/lib/taran/awg.sh',str(project/'packages/taran-core/files/usr/lib/taran/awg.sh'))
            (work/'updater-functions.sh').write_text(updater)
            probe_wrapper=work/'probe-wrapper.sh'
            probe_wrapper.write_text(common.split('case "$1" in prepare)',1)[0] + '\n. ' + shlex.quote(str(work/'updater-functions.sh')) +
                '\nexport PATH=' + shlex.quote(str(test_bin)) + ':$PATH\nSTATE=' + shlex.quote(str(work/'probe')) + '\nmkdir -p "$STATE"\nprobe_profile primary "${1:-before}"\n')
            curl_double=test_bin/'curl'
            curl_double.write_text(f"""#!/usr/bin/python3
import os,sys
args=sys.argv[1:]
assert args[0]=='-q' and args[-1].startswith('https://')
mode=os.environ.get('TARAN_TEST_HTTPS')
wrong=mode=='wrong-code' and 'cloudflare.com' in args[-1]
args[-1]='https://10.200.0.2:18443/'+('portal' if wrong else 'generate_204')
if mode=='untrusted':
    # sing-box needs the private test CA. Only the HTTPS client must distrust it.
    for name in ('SSL_CERT_FILE','SSL_CERT_DIR','CURL_CA_BUNDLE'): os.environ.pop(name,None)
else: args[1:1]=['--cacert',{str(work/'cert.pem')!r}]
os.execv('/usr/bin/curl',['curl']+args)
""")
            curl_double.chmod(0o755)
            for index in (0,4):
                fixture(*variants[index])
                for stage in ('before','live'):
                    checked=run('bash',str(probe_wrapper),stage,check=False)
                    assert checked.returncode==0, ('Updater probe failed',variants[index][0],stage,checked.stderr)
                    assert not (work/'probe/probe-path').exists()
                    assert not (work/'probe/probe.pid').exists()
            for mode in ('wrong-code','untrusted'):
                checked=run('bash',str(probe_wrapper),'live',env=dict(os.environ,TARAN_TEST_HTTPS=mode),check=False)
                assert checked.returncode!=0, ('Unexpected HTTPS success',mode)
                assert not (work/'probe/probe-path').exists()
            broken=fixture(*variants[0]); broken['primary']['server_port']='1'; write_fixture(broken)
            assert run('bash',str(probe_wrapper),check=False).returncode!=0, 'Updater accepted an unreachable profile'
            # A healthy foreign listener must not conceal failure to bind our probe.
            foreign_config=work/'foreign-proxy.json'
            foreign_config.write_text(json.dumps({'log':{'disabled':True},'inbounds':[{'type':'mixed','listen':'127.0.0.1','listen_port':10809}], 'outbounds':[{'type':'direct'}]}))
            foreign=spawn(str(binaries/'sing-box-1.14.1'),'run','-c',str(foreign_config)); time.sleep(.3)
            fixture(*variants[0])
            assert run('bash',str(probe_wrapper),check=False).returncode!=0, 'Foreign listener falsely confirmed a profile'
            assert foreign.poll() is None, 'Updater killed a foreign process'
            foreign.terminate(); foreign.wait(timeout=5)
            temp=run('mktemp','-d','/tmp/taran-probe.XXXXXX').stdout.strip()
            try:
                owned=Path(temp)/'probe.json'
                shutil.copyfile(foreign_config,owned)
                orphan=spawn(str(binaries/'sing-box-1.14.1'),'run','-c',str(owned)); time.sleep(.3)
                assert orphan.poll() is None
                stamp=Path(f'/proc/{orphan.pid}/stat').read_text().split()[21]
                (work/'probe/probe-path').write_text(temp+'\n')
                (work/'probe/probe.pid').write_text(f'{orphan.pid} {stamp}\n')
                run('busybox','ash','-c','. "$1"; STATE="$2"; clear_probe','ash',str(work/'updater-functions.sh'),str(work/'probe'))
                orphan.wait(timeout=4)
                assert not owned.exists() and not (work/'probe/probe.pid').exists()
            finally:
                shutil.rmtree(temp,ignore_errors=True)
            curl_double.unlink()
            print('PASS guarded installer: VLESS/Hysteria2 HTTPS; HTTP 200, untrusted TLS, unreachable profile and occupied port rejected',flush=True)
            assert fetch().stdout == "192.168.88.2", "Baseline direct LAN route is broken"
            old_dns_code = 'import socket,ipaddress; s=socket.socket(socket.AF_INET,socket.SOCK_DGRAM); s.settimeout(1); s.bind(("192.168.88.2",55555)); s.connect(("192.168.88.1",53)); s.send(bytes.fromhex("1234010000010000000000000474657374076578616d706c650000010001"));\ntry: print(ipaddress.ip_address(s.recv(512)[-4:]))\nexcept OSError: print("BLOCKED")'
            assert ns(client.pid, "python3", "-c", old_dns_code).stdout.strip() == "198.51.100.55"
            fixture(*variants[0])
            run("nft", "delete", "table", "inet", "fw4")
            run("bash", str(wrapper), "bootguard")
            assert fetch().stdout == "192.168.88.2", "Legacy early boot guard must not block LAN"
            assert fetch("http://192.168.88.1:18081/").stdout == "ROUTER_PANEL"
            run("bash", str(wrapper), "stop")
            run("nft", "-f", "-", input='table inet fw4 {\n chain forward { type filter hook forward priority 0; policy drop; ct state established,related accept; iifname "br-lan" oifname "wan-test" accept; }\n chain input { type filter hook input priority 0; policy accept; }\n}\n')
            print("PASS early boot leaves LAN and router access unchanged", flush=True)
            for variant in variants:
                print("Testing", variant[:4], flush=True)
                fixture(*variant)
                prepared = run("bash", str(wrapper), "prepare", check=False)
                if prepared.returncode:
                    raise AssertionError((prepared.stderr, (work/"runtime/error").read_text() if (work/"runtime/error").exists() else "no error file", (work/"runtime/check.log").read_text() if (work/"runtime/check.log").exists() else ""))
                # Check the same rendered configuration against the older supported release.
                run(str(binaries/"sing-box-1.13.13"), "check", "-c", str(work/"runtime/config.json"))
                debug_config = json.loads((work/"runtime/config.json").read_text())
                debug_config["log"] = {"level": "debug"}
                (work/"runtime/config.json").write_text(json.dumps(debug_config))
                worker = spawn("bash", str(wrapper), "run")
                for _ in range(100):
                    if (work/"runtime/ready").exists() or worker.poll() is not None: break
                    time.sleep(.1)
                if not (work/"runtime/ready").exists():
                    raise AssertionError(("Worker failed", (work/"runtime/error").read_text(), (work/"runtime/backend.log").read_text(), (work/"runtime/firewall.log").read_text()))
                fetched = fetch()
                assert fetched.stdout == "10.200.0.2", ("LAN HTTP did not traverse the proxy", fetched.stdout, fetched.stderr,
                    (work/"runtime/backend.log").read_text(), run("ip", "-4", "route", "get", "10.200.0.2", "from", "192.168.88.2", "iif", "br-lan").stdout)
                udp_code = 'import socket; s=socket.socket(socket.AF_INET,socket.SOCK_DGRAM); s.settimeout(3); s.sendto(b"taran-udp",("10.200.0.2",9999)); print(s.recv(200).decode())'
                assert ns(client.pid, "python3", "-c", udp_code).stdout.strip() == "taran-udp:10.200.0.2"
                assert fetch("http://192.168.88.1:18081/").stdout == "ROUTER_PANEL", "Router administration was blocked"
                assert ns(client.pid, "python3", "-c", old_dns_code).stdout.strip() != "198.51.100.55", "A pre-existing DNS conntrack flow escaped"
                if variant[4] == 8443:
                    saved = (work/"runtime/config.json").read_bytes()
                    fixture_text = (work/"fixture.sh").read_text()
                    (work/"fixture.sh").write_text(fixture_text.replace(uuid, "invalid-uuid"))
                    assert run("bash", str(wrapper), "prepare", check=False).returncode != 0
                    assert (work/"runtime/config.json").read_bytes() == saved
                    assert fetch().stdout == "10.200.0.2", "Invalid apply interrupted the working connection"
                    (work/"fixture.sh").write_text(fixture_text)
                for transport in ([], ["+tcp"]):
                    answer = ns(client.pid, "dig", "@9.9.9.9", "test.example", "A", "+short", "+time=3", "+tries=1", *transport, check=False)
                    assert answer.returncode == 0, (variant[:4], answer.stdout, (work/"runtime/backend.log").read_text())
                    assert "203.0.113.7" in answer.stdout, ("DNS failed", answer.stdout)
                assert fetch("http://[fd00:200::2]:18080/").returncode != 0, "Blocked IPv6 escaped"
                # Reload only fw4, as OpenWrt does, and confirm Taran guard persists.
                run("nft", "flush", "chain", "inet", "fw4", "forward")
                snippet = (project/"packages/taran-core/files/usr/share/nftables.d/chain-pre/forward/90-taran.nft").read_text()
                run("nft", "-f", "-", input="table inet fw4 {\nchain forward {\nct state established,related accept\n" + snippet + "}\n}\n")
                run("bash", str(wrapper), "firewall")
                assert fetch().stdout == "10.200.0.2"
                # TERM a backend separately from its supervisor: guard must survive.
                backend_pid = int((work/"runtime/backend.pid").read_text())
                os.kill(backend_pid, signal.SIGTERM)
                worker.wait(timeout=10)
                assert fetch().returncode != 0, "Backend crash leaked direct LAN traffic"
                assert ns(client.pid, "dig", "@9.9.9.9", "test.example", "+time=1", "+tries=1", check=False).returncode != 0
                # The same persisted guard/config can recover after a crash.
                if variant[4] == 8443:
                    worker = spawn("bash", str(wrapper), "run")
                    for _ in range(100):
                        if (work/"runtime/ready").exists(): break
                        time.sleep(.1)
                    assert fetch().stdout == "10.200.0.2", "Recovery after backend crash failed"
                    worker.kill(); worker.wait(timeout=5)
                    worker = spawn("bash", str(wrapper), "run")
                    time.sleep(.3)
                    for _ in range(100):
                        if (work/"runtime/ready").exists(): break
                        time.sleep(.1)
                    assert fetch().stdout == "10.200.0.2", "Recovery after supervisor SIGKILL failed"
                    worker.terminate(); worker.wait(timeout=10)
                run("bash", str(wrapper), "stop")
                # Test firewall allowed ordinary WAN forwarding before Taran started.
                run("nft", "add", "rule", "inet", "fw4", "forward", "iifname", "br-lan", "oifname", "wan-test", "accept")
                assert fetch().stdout == "192.168.88.2", "Disconnect did not restore direct LAN access"
                assert server_process.poll() is None, "An unrelated sing-box process was terminated"
                print("PASS real LAN TCP, UDP/TCP DNS, IPv6 block, crash guard, disconnect:", variant[:4], flush=True)
            fixture(*variants[-1], ipv6="tunnel")
            run("bash", str(wrapper), "prepare")
            worker = spawn("bash", str(wrapper), "run")
            for _ in range(100):
                if (work/"runtime/ready").exists(): break
                time.sleep(.1)
            assert fetch("http://[fd00:200::2]:18080/").stdout == "fd00:200::2", "IPv6 was not tunneled"
            assert "2001:db8::7" in ns(client.pid, "dig", "@fd00:88::1", "test.example", "AAAA", "+short", "+time=3", "+tries=1").stdout
            (work/"disabled").touch(); worker.terminate(); worker.wait(timeout=10)
            assert not (work/"runtime/owned").exists(), "Explicit disconnect did not clean up"
            print("PASS real IPv6 tunnel and supervisor cleanup", flush=True)
            (work/"disabled").unlink()
            fixture(*variants[-1], policy="direct")
            run("bash", str(wrapper), "prepare")
            saved = (work/"runtime/config.json").read_bytes()
            (work/"runtime/config.json").write_text('{"invalid":')
            failed = run("bash", str(wrapper), "run", check=False)
            assert failed.returncode != 0
            assert fetch().stdout == "192.168.88.2", "Backend startup error blocked direct LAN"
            (work/"runtime/config.json").write_bytes(saved)
            worker = spawn("bash", str(wrapper), "run")
            for _ in range(100):
                if (work/"runtime/ready").exists(): break
                time.sleep(.1)
            assert fetch().stdout == "10.200.0.2", "Direct policy did not establish VPN"
            os.kill(int((work/"runtime/backend.pid").read_text()), signal.SIGTERM)
            worker.wait(timeout=10)
            assert fetch().stdout == "192.168.88.2", "Direct policy did not restore LAN after backend failure"
            answer = ns(client.pid, "dig", "@192.168.88.1", "test.example", "+short", "+time=2", "+tries=1")
            assert "198.51.100.55" in answer.stdout, ("Local DNS did not recover", answer.stdout)
            for transport in ([], ["+tcp"]):
                answer = ns(client.pid, "dig", "@10.200.0.2", "test.example", "+short", "+time=2", "+tries=1", *transport)
                assert "203.0.113.7" in answer.stdout, ("Direct UDP/TCP DNS did not recover", answer.stdout)
            assert (work/"runtime/config.json").exists(), "Retry configuration was lost"
            print("PASS direct policy: startup failure, VPN traffic, backend crash, direct LAN and DNS recovery", flush=True)
            # Local deterministic upstream for the real preparation/download/check path.
            upstream = work/"upstream"; upstream.mkdir()
            for category, rules in {
                "geosite-test-block": [{"domain": ["blocked.taran.invalid"]}],
                "geosite-test-vless": [{"domain": ["vless.taran.invalid"]}],
                "geosite-test-vless-more": [{"domain": ["vless-more.taran.invalid"]}],
                "geosite-test-hy2": [{"domain": ["hy.taran.invalid"]}],
                "geosite-test-direct": [{"domain": ["direct.taran.invalid"]}],
                "geoip-test-net": [{"ip_cidr": ["10.200.0.3/32"]}],
                "geoip-test-net-more": [{"ip_cidr": ["10.200.0.4/32"]}]
            }.items():
                source = upstream/(category + ".json")
                source.write_text(json.dumps({"version": 3, "rules": rules}))
                run(str(binaries/"sing-box-1.13.13"), "rule-set", "compile", "--output", str(upstream/(category + ".srs")), str(source))
            downloader = test_bin/"uclient-fetch"
            downloader.write_text('#!/bin/bash\nwhile [ "$#" -gt 0 ]; do case "$1" in -O) output="$2"; shift ;; https://*) url="$1" ;; esac; shift; done\n' +
                f'printf "%s\\n" "$url" >> {shlex.quote(str(work/"downloads.log"))}\n' +
                f'cp {shlex.quote(str(upstream))}/"${{url##*/}}" "$output"\n')
            downloader.chmod(0o755)
            config = fixture(*variants[0], policy="direct")
            config["global"].update(routing_mode="rules", default_action="direct", active_node="")
            config["primary"]["server_port"] = "8451"
            config["second"] = dict(config["primary"], protocol="hysteria2", server_port="8452")
            for name, kind, category, action, node in (
                ("ads", "geosite", "test-block", "block", ""),
                ("vless", "geosite", "test-vless, geosite:test-vless-more; test-vless", "proxy", "primary"),
                ("hy", "geosite", "test-hy2", "proxy", "second"),
                ("same_later", "geosite", "test-hy2", "block", ""),
                ("plain", "geosite", "test-direct", "direct", ""),
                ("ip", "geoip", "test-net\ngeoip:test-net-more", "proxy", "second")
            ):
                config[name] = {"TYPE": "rule", "enabled": "1", "kind": kind, "category": category, "action": action, "node": node}
            write_fixture(config)
            run("bash", str(wrapper), "prepare")
            run(str(binaries/"sing-box-1.13.13"), "check", "-c", str(work/"runtime/config.json"))
            debug_config = json.loads((work/"runtime/config.json").read_text())
            debug_config["log"] = {"level": "debug"}
            (work/"runtime/config.json").write_text(json.dumps(debug_config))
            worker = spawn("bash", str(wrapper), "run")
            for _ in range(100):
                if (work/"runtime/ready").exists() or worker.poll() is not None: break
                time.sleep(.1)
            assert (work/"runtime/ready").exists(), (work/"runtime/backend.log").read_text()
            # curl resolves using the DNS interception, then the TUN reverse mapping/sniffer.
            def site(name):
                address = ns(client.pid, "dig", "@9.9.9.9", name, "A", "+short", "+time=2", "+tries=1", check=False)
                if "203.0.113.7" not in address.stdout: return address
                return ns(client.pid, "curl", "--noproxy", "*", "--resolve", name + ":18080:203.0.113.7", "-fsS", "--max-time", "4", "http://" + name + ":18080/", check=False)
            for name, expected in (("vless", "10.200.0.3"), ("vless-more", "10.200.0.3"), ("hy", "10.200.0.4"), ("direct", "10.200.0.1")):
                result = site(name + ".taran.invalid")
                assert result.stdout.strip() == expected, (name, result.stdout, result.stderr, (work/"runtime/backend.log").read_text())
                packets = [json.loads(line) for line in (work/"dns-packets.jsonl").read_text().splitlines()]
                assert any(p["name"] == name + ".taran.invalid" and p["source"] == expected for p in packets), ("DNS used wrong profile", name, packets[-5:])
                # Raw UDP has no HTTP Host/SNI: this exercises DNS reverse mapping.
                udp = 'import socket; s=socket.socket(socket.AF_INET,socket.SOCK_DGRAM); s.settimeout(4); s.sendto(b"geo",("203.0.113.7",9999)); print(s.recv(200).decode())'
                echoed = ns(client.pid, "python3", "-c", udp, check=False)
                assert echoed.stdout.strip() == "geo:" + expected, ("DNS mapping did not route UDP", name, echoed.stderr, (work/"runtime/backend.log").read_text()[-10000:])
            assert "203.0.113.7" not in site("blocked.taran.invalid").stdout, "Blocked geosite DNS returned an address"
            assert ns(client.pid, "curl", "--noproxy", "*", "--resolve", "blocked.taran.invalid:18080:203.0.113.7", "-fsS", "--max-time", "3", "http://blocked.taran.invalid:18080/", check=False).returncode != 0, "Blocked geosite escaped via cached/custom DNS"
            assert fetch("http://10.200.0.3:18080/").stdout == "10.200.0.4", "GeoIP did not choose Hysteria2"
            assert fetch("http://10.200.0.4:18080/").stdout == "10.200.0.4", "Second category in GeoIP group did not choose Hysteria2"
            assert fetch().stdout == "10.200.0.1", "Default direct did not use router WAN"
            saved = (work/"runtime/config.json").read_bytes()
            config["broken"] = {"TYPE": "rule", "enabled": "1", "kind": "geosite", "category": "test-missing", "action": "block"}
            write_fixture(config)
            assert run("bash", str(wrapper), "prepare", check=False).returncode != 0
            assert (work/"runtime/error").read_text().strip() == "rule_set_download_failed"
            assert (work/"runtime/config.json").read_bytes() == saved
            assert site("hy.taran.invalid").stdout.strip() == "10.200.0.4", "Failed rule-set download interrupted working VPN"
            # Invalid SRS must not enter the cache either.
            (upstream/"geosite-test-missing.srs").write_text("not an SRS")
            assert run("bash", str(wrapper), "prepare", check=False).returncode != 0
            assert not (work/"runtime/rule-sets/geosite-test-missing.srs").exists()
            assert (work/"runtime/config.json").read_bytes() == saved
            downloads = (work/"downloads.log").read_text().splitlines()
            assert downloads.count("https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set/geosite-test-hy2.srs") == 1, "Duplicate rule-set was downloaded twice"
            (work/"disabled").touch(); worker.terminate(); worker.wait(timeout=10)
            assert fetch().stdout == "192.168.88.2", "Rule routing stop did not restore LAN"
            (work/"disabled").unlink()
            # Swap the first matching rule to block, then use a blocking fallback.
            del config["broken"]
            config["hy"]["action"] = "block"
            config["global"]["default_action"] = "block"
            write_fixture(config)
            run("bash", str(wrapper), "prepare")
            worker = spawn("bash", str(wrapper), "run")
            for _ in range(100):
                if (work/"runtime/ready").exists(): break
                time.sleep(.1)
            assert fetch().returncode != 0, "Default block allowed unmatched traffic"
            assert site("hy.taran.invalid").returncode != 0 or "203.0.113.7" not in site("hy.taran.invalid").stdout
            assert site("vless.taran.invalid").stdout.strip() == "10.200.0.3", "Explicit profile did not override default block"
            assert site("direct.taran.invalid").stdout.strip() == "10.200.0.1", "Explicit direct did not override default block"
            (work/"disabled").touch(); worker.terminate(); worker.wait(timeout=10)
            assert fetch().stdout == "192.168.88.2"
            (work/"disabled").unlink()
            print("PASS ordered geosite/GeoIP: concurrent VLESS and Hysteria2, direct/block, DNS, cache, download failure preserves working VPN, stop restores LAN", flush=True)
            # Recreate a stale old guard, discard metadata, then simulate uninstall.
            fixture(*variants[0], policy="block")
            run("bash", str(wrapper), "prepare")
            run("bash", str(wrapper), "firewall")
            run("bash", str(wrapper), "routeguard")
            (work/"runtime/owned").unlink(missing_ok=True)
            (work/"runtime/lan").unlink()
            run("nft", "add", "table", "inet", "passwall2_test")
            run("ip", "-4", "rule", "add", "priority", "11000", "lookup", "100")
            assert fetch().returncode != 0
            run("bash", str(wrapper), "stop")
            assert fetch().stdout == "192.168.88.2", "Cleanup without metadata failed"
            assert "11000:" in run("ip", "-4", "rule", "show").stdout
            run("nft", "list", "table", "inet", "passwall2_test")
            assert run("nft", "list", "table", "inet", "taran", check=False).returncode != 0
            assert not run("ip", "-4", "route", "show", "table", "20260", check=False).stdout.strip()
            print("PASS stale-guard cleanup without ownership files preserves foreign firewall and policy rules", flush=True)
        finally:
            for process in reversed(processes):
                if process.poll() is None: process.terminate()
            for process in reversed(processes):
                try: process.wait(timeout=5)
                except sp.TimeoutExpired: process.kill(); process.wait()


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "serve": serve(*sys.argv[2:])
    else: main()
