<p align="center">
  <a href="README.md">Русский</a>　·　<strong>English</strong>
</p>

<p align="center">
  <img src="docs/branding/taran-banner.png" alt="Taran" width="100%">
</p>

<h1 align="center">VPN and policy routing for OpenWrt</h1>

<p align="center">
  <strong>AmneziaWG 3.1　·　VLESS　·　Hysteria2</strong><br>
  Manage your home network’s traffic in LuCI on OpenWrt and FriendlyWrt.
</p>

<p align="center">
  <a href="https://github.com/GitSid2k/Taran/releases/tag/v0.6.1">v0.6.1</a>　·　<a href="#installation">Install or update</a>　·　<a href="#first-connection">Setup</a>　·　<a href="#documentation">Documentation</a>
</p>

**Taran** lets you choose a VPN profile, a direct connection or a block action for each destination. Send an entire LAN through one profile or set exceptions for specific sites and networks. AmneziaWG runs in userspace over TUN without an AWG kernel module.

## How routing works

For example, route OpenAI through a US profile, send sites in `geosite:category-ru` directly to your ISP and block ad domains. Use a German profile for everything else. Drag **☰** to change the order. **The first enabled rule that matches wins.**

![LuCI routing table showing a US profile for OpenAI, direct access for local sites and a block rule for ads](docs/screenshots/rules.png)

| [Settings](docs/screenshots/settings.png) | [Profiles](docs/screenshots/profiles.png) | [Rule editor](docs/screenshots/editor.png) |
| :---: | :---: | :---: |
| [![Mode, start on boot and default profile](docs/screenshots/settings.png)](docs/screenshots/settings.png) | [![Four sample profiles using three protocols](docs/screenshots/profiles.png)](docs/screenshots/profiles.png) | [![Domain and network lists for a single rule](docs/screenshots/editor.png)](docs/screenshots/editor.png) |

*Screenshots show the Russian interface from the Taran 0.6.0 LuCI package with simulated profiles, addresses and connection status. Select an image to enlarge it.*

<a id="installation"></a>

## Install and update with Termius

**Use the same command on both routers.** Connect over SSH as `root` from your LAN. Finish pending LuCI edits and make a private backup first. No GitHub token is required.

> [!WARNING]
> Package replacement temporarily stops the tunnel and removes the LAN guard. Traffic may go directly through your ISP even in Block mode. A regular installation does not switch to Passwall2.

```sh
(set -e; f=$(mktemp /tmp/taran.XXXXXX); trap 'rm -f "$f"' EXIT; wget -q -O "$f" https://github.com/GitSid2k/Taran/releases/download/v0.6.1/taran-install.sh; echo "522cc94e1c1cd3f0495a142d567244354e347af5495c1b123b89edd6354938e8  $f" | sha256sum -c -; sh "$f" install --with-deps </dev/null)
```

The installer detects the board and OpenWrt series, then checks architecture, storage, SHA-256 and package metadata. It can add missing `curl`, `ip-full` and a compatible `kmod-tun` from your firmware feeds. You need LuCI, firewall4, `wget` with HTTPS, `ca-bundle` and GitHub access.

- **New installation** leaves Taran and start on boot off, with Direct as the failure policy. Continue to [First connection](#first-connection).
- **An upgrade** preserves profiles, keys, rule order and destinations, start on boot and failure policy. Taran reconnects if previously enabled. Keep the backup shown under `Backup/logs` private.
- After `INSTALLED` sign back in to LuCI. Check status, DNS and internet access from a LAN client. `UP TO DATE` means the installed Taran packages are current.

<details>
<summary><strong>Check compatibility without installing anything</strong></summary>

This check requires `curl`, `ip-full` and a working TUN device. It may download packages to a temporary directory. Stop on any error. See the [troubleshooting guide in Russian](docs/INSTALL_GITHUB.md).

```sh
(set -e; f=$(mktemp /tmp/taran.XXXXXX); trap 'rm -f "$f"' EXIT; wget -q -O "$f" https://github.com/GitSid2k/Taran/releases/download/v0.6.1/taran-install.sh; echo "522cc94e1c1cd3f0495a142d567244354e347af5495c1b123b89edd6354938e8  $f" | sha256sum -c -; sh "$f" check </dev/null)
```

</details>

## Compatibility

| Model | Target | 24.10.x · opkg · IPK | 25.12.x · apk · APK |
| --- | --- | --- | --- |
| FriendlyElec NanoPi R6S | `rockchip/armv8` | [ZIP 24.10.2](https://github.com/GitSid2k/Taran/releases/download/v0.6.1/taran-0.6.1-r6s-openwrt-24.10.2.zip) | [ZIP 25.12.7](https://github.com/GitSid2k/Taran/releases/download/v0.6.1/taran-0.6.1-r6s-openwrt-25.12.7.zip) |
| GL.iNet GL-MT6000 (Flint 2) | `mediatek/filogic` | [ZIP 24.10.4](https://github.com/GitSid2k/Taran/releases/download/v0.6.1/taran-0.6.1-gl-mt6000-openwrt-24.10.4.zip) | [ZIP 25.12.7](https://github.com/GitSid2k/Taran/releases/download/v0.6.1/taran-0.6.1-gl-mt6000-openwrt-25.12.7.zip) |

The table lists SDK versions. Tests ran in isolated environments. Version 0.6.1 has yet to be tested on physical routers. Use OpenWrt or a compatible FriendlyWrt build. The NanoPi R5S is unsupported. The installer does not upgrade firmware or migrate packages between release series.

The installer keeps an existing sing-box 1.13.x or 1.14.x. Your build needs gVisor, QUIC and uTLS. If absent, the installer adds the bundled 1.14.1. For offline installation select one ZIP, verify [SHA256SUMS](https://github.com/GitSid2k/Taran/releases/download/v0.6.1/SHA256SUMS) and follow the instructions in the archive.

## First connection

1. Open **Services → Taran → Настройки** (Settings), then **Список узлов → Добавить профиль** (Profiles → Add profile).
2. Paste a link and select **Заполнить по ключу** (Fill from link) or choose an AWG client file. Check the fields, name the profile, select **Готов к выбору** (Ready for selection) and save it. Draft profiles cannot be used for connections.
3. Under **Основные настройки** (General settings), select a default profile. For exceptions, choose **По правилам** (Rules mode) and add entries under **Правила маршрутизации** (Routing rules).
4. Before connecting, disable flow offloading and competing routing services such as another VPN, PBR or mwan3. Select **Включить Taran** (Enable Taran) and **Save & Apply**.
5. Test internet access, DNS and individual routes from a LAN device. The ready indicator confirms the process, TUN device and routes. It does not verify reachability of external sites.

| Protocol | Import | Features |
| --- | --- | --- |
| AmneziaWG 3.1 | Client `.conf` or `vpn://` | Up to eight ready AWG profiles, handshake checks |
| VLESS | `vless://` | TCP with TLS or REALITY, Vision, WebSocket with TLS |
| Hysteria2 | `hysteria2://` or `hy2://` | Salamander and bandwidth settings |

### Example rule

To route OpenAI through the US, choose **Через профиль** (Via profile), select your US profile and paste these lines into **Домены и GeoSite** (Domains and GeoSite).

```text
geosite:openai
domain:chatgpt.com
```

Leave **IP и GeoIP** (IP and GeoIP) empty. `geoip:us` matches US **destination addresses**. The profile determines the exit country. A single match in either list is sufficient. Use `domain:` for a domain and its subdomains, `full:` for an exact name and `keyword:` or a bare string for a substring. The IP list accepts IPv4, IPv6, CIDR and GeoIP entries.

## Limits and failure handling

- Taran routes the selected LAN. Other VLANs and the router’s own traffic are outside that scope. IPv6 can be blocked or tunneled.
- Domains and GeoSite affect DNS. IP, CIDR and GeoIP match connections. VPN server names use a separate bootstrap resolver over WAN. DNS interception does not serve local dnsmasq names such as `*.lan`.
- Taran downloads required [SagerNet rule sets](https://sing-box.sagernet.org/configuration/rule-set/) over HTTPS via WAN and caches them in memory until reboot. There is no scheduled refresh. Client-side DoH, ECH and shared IP addresses can affect domain matching.
- If the VPN process stops unexpectedly, direct access resumes by default. You can opt into LAN blocking. Explicitly stopping or removing Taran clears its rules in either mode. The service does not continuously probe internet access through the remote server.
- Version 0.6.1 does not support subscriptions, Amnezia admin keys, per-client LAN rules, automatic server failover, gRPC or XHTTP.

## Documentation

The detailed guides below are in Russian.

| Task | Guides |
| --- | --- |
| Installation | [GitHub and Termius](docs/INSTALL_GITHUB.md) · [ZIP and dependencies](docs/RELEASE_061.md) · [APK 25.12](docs/OPENWRT_2512.md) · [Passwall2 handover](docs/GUARDED_054.md) |
| Configuration | [Import links](docs/IMPORT_LINKS.md) · [AmneziaWG](docs/AWG.md) · [Rule editor](docs/RULES_060.md) |
| Development | [Architecture](docs/ARCHITECTURE.md) · [Roadmap](docs/DEVELOPMENT_PLAN.md) · [NanoPi R6S](docs/TARGET_NANOPI_R6S.md) |
| Build and test | [Linux and WSL](docs/LINUX_ENVIRONMENT.md) · [Build](docs/BUILD.md) · [Build report](docs/BUILD_REPORT.md) · [Verification](docs/VERIFICATION.md) |

<details>
<summary><strong>Commands, packages and earlier versions</strong></summary>

`taran-core` validates configuration and manages sing-box, TUN, nftables and DNS. `luci-app-taran` provides the UI. `taran-awg` adds the AmneziaWG userspace engine.

| Command | Purpose |
| --- | --- |
| `taran status` · `taran doctor` · `taran validate` | Check status, inspect the environment or validate settings |
| `taran start` · `taran stop` | Persist the enabled or disabled state. Stopping restores direct access |
| `taran apply` | Apply the saved configuration |

Use Node.js 22+ and Bash to run `node tests/check.mjs` locally. On a prepared Windows build host, run `.\tools\windows\build.ps1`.

[Categories in 0.5.3](docs/CATEGORIES_053.md) · [Apply in 0.5.2](docs/APPLY_052.md) · [Release 0.5.1](https://github.com/GitSid2k/Taran/releases/tag/v0.5.1) · [GL-MT6000](docs/GL_MT6000.md) · [R6S update](docs/SAFE_UPDATE_051.md)

</details>

[Report an issue](https://github.com/GitSid2k/Taran/issues/new) · Include the router model, firmware and Taran version. Remove keys, server addresses, connection links and configuration data before posting.

<p align="center">
  <a href="docs/branding/taran-logo.png"><img src="docs/branding/taran-logo.png" width="74" alt="Taran logo"></a><br>
  <a href="https://github.com/GitSid2k/Taran/actions/workflows/checks.yml"><img src="https://github.com/GitSid2k/Taran/actions/workflows/checks.yml/badge.svg?branch=main" alt="Checks on main"></a>
</p>
