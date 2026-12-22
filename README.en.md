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
  <a href="https://github.com/GitSid2k/Taran/releases/tag/v0.6.0">v0.6.0</a>　·　<a href="#install-and-update-with-termius">Install</a>　·　<a href="#one-command-update">Update</a>　·　<a href="#first-connection">Setup</a>　·　<a href="#documentation">Documentation</a>
</p>

**Taran** lets you choose a VPN profile, a direct connection or a block action for each destination. Send an entire LAN through one profile or set exceptions for specific sites and networks. AmneziaWG runs in userspace over TUN without an AWG kernel module.

## How routing works

For example, route OpenAI through a US profile, send sites in `geosite:category-ru` directly to your ISP and block ad domains. Use a German profile for everything else. Drag **☰** to change the order. **The first enabled rule that matches wins.**

![LuCI routing table showing a US profile for OpenAI, direct access for local sites and a block rule for ads](docs/screenshots/rules.png)

| [Settings](docs/screenshots/settings.png) | [Profiles](docs/screenshots/profiles.png) | [Rule editor](docs/screenshots/editor.png) |
| :---: | :---: | :---: |
| [![Mode, start on boot and default profile](docs/screenshots/settings.png)](docs/screenshots/settings.png) | [![Four sample profiles using three protocols](docs/screenshots/profiles.png)](docs/screenshots/profiles.png) | [![Domain and network lists for a single rule](docs/screenshots/editor.png)](docs/screenshots/editor.png) |

*Screenshots show the Russian interface from the Taran 0.6.0 LuCI package with simulated profiles, addresses and connection status. Select an image to enlarge it.*

## Compatibility

| Router | Build target | Platform | Bundle |
| --- | --- | --- | --- |
| FriendlyElec NanoPi R6S | FriendlyWrt / OpenWrt 24.10.2 | `rockchip/armv8` | [R6S ZIP](https://github.com/GitSid2k/Taran/releases/download/v0.6.0/taran-0.6.0-r6s-openwrt-24.10.2.zip) |
| GL.iNet GL-MT6000 (Flint 2) | OpenWrt 24.10.4 | `mediatek/filogic` | [GL-MT6000 ZIP](https://github.com/GitSid2k/Taran/releases/download/v0.6.0/taran-0.6.0-gl-mt6000-openwrt-24.10.4.zip) |

The installer accepts these two boards running OpenWrt or FriendlyWrt **24.10.x** with `opkg` and a working TUN device. Run the compatibility check on your firmware first. Version 0.6.0 does not support the NanoPi R5S or OpenWrt 25.12 with APK.

- **sing-box** must be 1.13.x or 1.14.x with gVisor, QUIC and uTLS. The installer keeps compatible builds. If sing-box is missing, the online installer can add 1.14.1 when opkg accepts `aarch64_cortex-a53`.
- **Offline bundles** include sing-box for GL-MT6000. The R6S bundle requires an existing installation. Verify the [ZIP checksum](https://github.com/GitSid2k/Taran/releases/download/v0.6.0/SHA256SUMS) and extract the matching archive. In a private directory on the router, run `sha256sum -c taran-install.sh.sha256 && sh ./taran-install.sh check --offline .` before using `sh ./taran-install.sh install --offline .`. The same interruption and backup precautions below apply.

## Install and update with Termius

Connect to the router over SSH as `root` from the local network. Both boards use the same commands. No GitHub account or token is required.

[One-command install](#one-command-installation) · [One-command update](#one-command-update) · [Check compatibility first](#1-download-the-installer-and-check-compatibility)

The installer detects the board and architecture, checks dependencies and package hashes, and runs `opkg --noaction` before making changes.

**Already using Passwall2?** Ordinary installation leaves it alone. To try Taran with profile checks and recovery, see the [guarded handover guide](docs/GUARDED_054.md) in Russian. This separate mode requires a running Passwall2 instance and an existing, disabled Taran configuration. It requires explicit confirmation after you test internet access and DNS from the LAN.

### 1. Download the installer and check compatibility

The following block saves the verified script to `/root/taran-install.sh`. The `check` command verifies the device and required packages without installing Taran or switching VPNs. If `curl` or `ca-bundle` is missing, run `opkg update && opkg install curl ca-bundle` first.

```sh
(
  cd /root || exit 1
  [ ! -d taran-install.sh ] || exit 1
  f=$(mktemp ./taran.XXXXXX) || exit 1
  trap 'rm -f "$f"' EXIT
  curl -q -fsSL --proto '=https' --max-time 120 -o "$f" \
    https://github.com/GitSid2k/Taran/releases/download/v0.6.0/taran-install.sh &&
  echo "85a882a406972345e47b160a65d552dfb829d5cd0a8a1f34d7e5d2a401a43a36  $f" | sha256sum -c - &&
  mv -f "$f" taran-install.sh &&
  sh /root/taran-install.sh check
)
```

Continue to step 2 after **`CHECK PASSED`**. **`UP TO DATE`** means no package changes are needed. If you see a token prompt, press **Ctrl+C**. Check the router clock, DNS and HTTPS access to GitHub. Stop on a checksum mismatch.

### 2. Install or update packages

> [!WARNING]
> Replacing packages interrupts a running tunnel. Traffic may go directly through your ISP. Installer **0.6.0** leaves Taran and start on boot disabled and sets the failure policy to **Direct**. Finish pending LuCI edits and make a separate backup before updating.

After a successful check, run this command in the same SSH session.

```sh
sh /root/taran-install.sh install
```

Next time, run `sh /root/taran-install.sh check` to check for updates. You can also use one of the shortcuts below.

### One-command installation

<details>
<summary><strong>Show the command for a fresh installation</strong></summary>

Use this only for a new installation. Paste the entire block into Termius. If `curl` is missing, it installs `curl` and `ca-bundle` before downloading and verifying the 0.6.0 script.

```sh
(
  set -e
  cd /root
  command -v curl >/dev/null || {
    opkg update
    opkg install curl ca-bundle
  }
  f=$(mktemp ./taran.XXXXXX)
  trap 'rm -f "$f"' EXIT
  curl -q -fsSL --proto '=https' --max-time 120 \
    https://github.com/GitSid2k/Taran/releases/download/v0.6.0/taran-install.sh -o "$f"
  echo "85a882a406972345e47b160a65d552dfb829d5cd0a8a1f34d7e5d2a401a43a36  $f" | sha256sum -c -
  mv -f "$f" /root/taran-install.sh
  sh /root/taran-install.sh install </dev/null
)
```

After `INSTALLED`, sign back into LuCI. Taran and start on boot are off. Continue to [First connection](#first-connection).

</details>

### One-command update

Back up your configuration and finish pending LuCI edits. **Package replacement stops the tunnel and removes its LAN guard. Traffic may go directly through your ISP.** Installer 0.6.0 disables start on boot. This mode does not automatically switch back to Passwall2.

<details>
<summary><strong>Show the update command that keeps profiles, keys and routing rules</strong></summary>

Requires `curl` and `ca-bundle`. This also works after installing through LuCI. The block checks for an existing installation and configuration, downloads the installer and verifies its SHA-256. Package versions come from the [update channel](tools/releases/install.json).

```sh
(
  set -e
  cd /root
  opkg status taran-core | grep -q '^Status: install .* installed$' &&
    [ -s /etc/config/taran ] && [ "$(uci -q get taran.global)" = taran ] || {
      echo 'Taran or its configuration is missing. Update cancelled.' >&2
      exit 1
    }
  f=$(mktemp ./taran-update.XXXXXX)
  trap 'rm -f "$f"' EXIT
  curl -q -fsSL --proto '=https' --max-time 120 \
    https://github.com/GitSid2k/Taran/releases/download/v0.6.0/taran-install.sh -o "$f"
  echo "85a882a406972345e47b160a65d552dfb829d5cd0a8a1f34d7e5d2a401a43a36  $f" | sha256sum -c -
  sh "$f" install </dev/null
)
```

Before replacing packages, the installer makes a private copy of `/etc/config/taran`. It restores profiles, keys, rule order and profile assignments. The path appears under `Backup/logs`. Keep the backup private and retain it if an error occurs.

</details>

After **`INSTALLED`**, sign back into LuCI and review your profiles and rules. Restore your preferred start-on-boot and failure settings, enable Taran and select **Save & Apply**. **`UP TO DATE`** means the running connection was left untouched.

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
- Version 0.6.0 does not support subscriptions, Amnezia admin keys, per-client LAN rules, automatic server failover, gRPC or XHTTP.

## Documentation

The detailed guides below are in Russian.

| Task | Guides |
| --- | --- |
| Installation | [GitHub and Termius](docs/INSTALL_GITHUB.md) · [ZIP and dependencies](docs/RELEASE_060.md) · [Passwall2 handover](docs/GUARDED_054.md) |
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
