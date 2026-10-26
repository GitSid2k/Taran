# AWG 3.1 in Taran 0.5.0

Implemented and tested in isolated Linux network namespaces. Physical R6S,
real Passwall2 recovery, throughput and long-duration tests remain outstanding.
The previous 0.4.x packages do not support AWG.

The userspace engine is the official amneziawg-go v3.1.20260828, commit
`b5928efb6ca19f0153958460c3d141f04abc5c2e`, under its MIT license. Taran supplies
a small launcher around its device/tun/conn packages, not a kernel module.
No changes to the R6S kernel or its package database are needed.

Implemented behavior and acceptance checks:

1. Strict, bounded import of single-peer native `.conf` and Amnezia client
   `vpn://` exports (base64url, optional Qt qCompress, JSON last_config/config).
   Reject shell hooks, unknown directives, ambiguous multi-profile keys and
   subscriptions/admin keys without a ready client configuration. Never fetch
   URLs or run imported commands. Keep private keys out of errors and logs.
2. Up to eight independent AWG tunnels. Each sing-box outbound binds to its
   assigned device and routing mark. Per-profile tables have an unreachable
   fallback, including IPv6 without a configured tunnel address. No WAN default
   route changes. All cleanup is limited to resources owned by Taran.
3. Validate before activation, wait for an authenticated handshake before LAN
   takeover, monitor the AWG worker, and remove its resources on stop/failure.
   Installation leaves Taran disabled; existing profiles are preserved.
4. LuCI import, protected configuration field, profile choices in geosite/geoip
   rules; clearly report unsupported export types.
5. Build static ARM64 userspace binary and IPKs with pinned source/toolchain,
   inspect package dependencies and ELF architecture. Test parser edge cases,
   real AWG 3.1 traffic in network namespaces, lifecycle cleanup and rollback.
6. Provide a version-pinned safe updater with backups, isolated per-profile
   connectivity probes, timeout/boot recovery to Passwall2 and LAN confirmation.

Validation results:

- Go parser tests with the race detector: native and compressed imports, invalid
  and ambiguous exports, unsafe directives, packet size bounds, custom timers.
- `tests/awg-integration.py`: two authenticated AWG 3.1 peers with header protection,
  padding and random trailers; TCP/UDP IPv4/IPv6; per-profile geosite/geoip through
  sing-box 1.13.13 and 1.14.1; orphan cleanup, full LAN runtime and tunneled DNS.
- `tests/awg-runtime.py`: unused profiles ignored, crash returns direct LAN;
  real updater HTTPS/SOCKS probe with certificate verification; wrong peer key
  fails without replacing the LAN route and the temporary tunnel is removed.
- `tests/linux-integration.py`: existing VLESS/Hysteria2, DNS, ordered geo rules,
  explicit block/direct policies and cleanup regression tests passed.
- Stock OpenWrt procd lifecycle tests preserve profiles and leave installation off.
- LuCI browser checks: both imports, masked credentials, read-only endpoint,
  explicit profile readiness, selecting AWG for geosite, rejecting invalid key.

Handshake liveness uses a minimum 600-second bound extended for custom rekey,
reject, retry and persistent-keepalive timers. It is not a continuous Internet
availability test. Only the safe-update transaction restarts Passwall2 automatically.
The launcher is statically linked Linux/ARM64 with no kernel ABI dependency;
upstream source and Go toolchain are pinned in `tools/build/awg.lock.json`.

Reference implementations inspected: amneziawg-go at the commit above,
amneziawg-tools v3.1.20260812 (`ee0f0a9aa34ff0a0da4b3433b9512781cfe02843`),
amnezia-client (`3121775a6f53ae1da0581fa50eac1e8b6df5a398`).
