package main

import (
	"bytes"
	"compress/zlib"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/netip"
	"regexp"
	"strconv"
	"strings"
)

const inputLimit = 128 * 1024
const expandedLimit = 256 * 1024

type profile struct {
	Interface  map[string]string
	Peer       map[string]string
	Addresses  []netip.Prefix
	Allowed    []netip.Prefix
	Host, Port string
	MTU        int
	Warnings   []string
}

// Explicit ordering also makes the canonical saved configuration reproducible.
var interfaceKeys = []string{"PrivateKey", "Address", "ListenPort", "MTU", "DNS", "Jc", "Jmin", "Jmax", "S1", "S2", "S3", "S4", "H1", "H2", "H3", "H4", "I1", "I2", "I3", "I4", "I5", "HeaderProtectionKey", "ContentPaddingAddition", "RekeyAfterTime", "RekeyTimeout", "RejectAfterTime", "KeepaliveTimeout", "MaxHandshakeAttempts", "RandomTrailers", "DisableCookies"}
var peerKeys = []string{"PublicKey", "PresharedKey", "Endpoint", "AllowedIPs", "PersistentKeepalive"}
var uapiNames = map[string]string{
	"PrivateKey": "private_key", "ListenPort": "listen_port", "HeaderProtectionKey": "header_protection_key",
	"ContentPaddingAddition": "content_padding_addition", "RekeyAfterTime": "rekey_after_time", "RekeyTimeout": "rekey_timeout", "RejectAfterTime": "reject_after_time", "KeepaliveTimeout": "keepalive_timeout", "MaxHandshakeAttempts": "max_handshake_attempts", "RandomTrailers": "random_trailers", "DisableCookies": "disable_cookies",
}

func contains(list []string, s string) bool {
	for _, v := range list {
		if v == s {
			return true
		}
	}
	return false
}
func bad(field string) error { return fmt.Errorf("Invalid or unsupported AWG field: %s", field) }
func keyHex(s string) (string, error) {
	b, err := base64.StdEncoding.Strict().DecodeString(s)
	if err != nil || len(b) != 32 || bytes.Equal(b, make([]byte, 32)) {
		return "", errors.New("Expected a nonzero 32-byte base64 key")
	}
	return hex.EncodeToString(b), nil
}
func number(s string, min, max uint64) bool {
	if s == "" {
		return false
	}
	for _, r := range s {
		if r < '0' || r > '9' {
			return false
		}
	}
	v, err := strconv.ParseUint(s, 10, 64)
	return err == nil && v >= min && v <= max
}
func rangeValue(s string, max uint64) bool {
	p := strings.Split(s, "-")
	if len(p) > 2 || !number(p[0], 0, max) {
		return false
	}
	if len(p) == 1 {
		return true
	}
	if !number(p[1], 0, max) {
		return false
	}
	a, _ := strconv.ParseUint(p[0], 10, 64)
	b, _ := strconv.ParseUint(p[1], 10, 64)
	return a <= b
}
func prefixes(s string) ([]netip.Prefix, error) {
	var out []netip.Prefix
	for _, part := range strings.Split(s, ",") {
		p, err := netip.ParsePrefix(strings.TrimSpace(part))
		if err != nil || p.Addr().Is4In6() || p.Addr().IsMulticast() {
			return nil, bad("Address / AllowedIPs")
		}
		out = append(out, p)
	}
	if len(out) > 32 {
		return nil, bad("too many networks")
	}
	return out, nil
}

var packetTag = regexp.MustCompile(`^<([a-z]+)(?: ([^<> ]+))?>`)

func packetTemplate(s string) bool {
	total, count := 0, 0
	for s != "" {
		m := packetTag.FindStringSubmatch(s)
		if m == nil {
			return false
		}
		count++
		if count > 64 {
			return false
		}
		s = strings.TrimSpace(s[len(m[0]):])
		switch m[1] {
		case "r", "rc", "rd", "dz":
			if !number(m[2], 0, 4096) {
				return false
			}
			n, _ := strconv.Atoi(m[2])
			total += n
		case "b":
			b, e := hex.DecodeString(strings.TrimPrefix(m[2], "0x"))
			if e != nil || len(b) == 0 {
				return false
			}
			total += len(b)
		case "t":
			if m[2] != "" {
				return false
			}
			total += 4
		case "d", "ds":
			if m[2] != "" {
				return false
			} // I packets have no source payload.
		default:
			return false
		}
		if total > 4096 {
			return false
		}
	}
	return total > 0
}
func parseConf(raw string) (*profile, error) {
	if strings.HasPrefix(strings.TrimSpace(raw), "taran-awg:") {
		data, err := base64.StdEncoding.Strict().DecodeString(strings.TrimPrefix(strings.TrimSpace(raw), "taran-awg:"))
		if err != nil {
			return nil, bad("saved configuration")
		}
		raw = string(data)
	}
	if len(raw) > 65536 || strings.ContainsRune(raw, 0) {
		return nil, bad("configuration size")
	}
	p := &profile{Interface: map[string]string{}, Peer: map[string]string{}, MTU: 1280, Warnings: []string{}}
	section := ""
	seenInterface, seenPeer := false, false
	for _, line := range strings.Split(strings.ReplaceAll(raw, "\r\n", "\n"), "\n") {
		line = strings.TrimSpace(strings.SplitN(line, "#", 2)[0])
		if line == "" {
			continue
		}
		if line == "[Interface]" {
			if seenInterface || seenPeer {
				return nil, bad("duplicate Interface")
			}
			seenInterface = true
			section = "interface"
			continue
		}
		if line == "[Peer]" {
			if !seenInterface || seenPeer {
				return nil, bad("exactly one Peer required")
			}
			seenPeer = true
			section = "peer"
			continue
		}
		parts := strings.SplitN(line, "=", 2)
		if len(parts) != 2 || section == "" {
			return nil, bad("configuration syntax")
		}
		k, v := strings.TrimSpace(parts[0]), strings.TrimSpace(parts[1])
		if v == "" || len(v) > 8192 {
			return nil, bad("empty or oversized value")
		}
		for _, r := range v {
			if r < 32 || r == 127 {
				return nil, bad("control character")
			}
		}
		fields, allowed := p.Interface, interfaceKeys
		if section == "peer" {
			fields, allowed = p.Peer, peerKeys
		}
		if !contains(allowed, k) {
			return nil, errors.New("Unsupported AWG directive; shell hooks, routing overrides and multiple peers are not accepted")
		}
		if _, ok := fields[k]; ok {
			return nil, bad("duplicate directive")
		}
		fields[k] = v
	}
	if !seenInterface || !seenPeer {
		return nil, bad("Interface / Peer")
	}
	for _, pair := range []struct {
		m        map[string]string
		k        string
		required bool
	}{{p.Interface, "PrivateKey", true}, {p.Peer, "PublicKey", true}, {p.Peer, "PresharedKey", false}, {p.Interface, "HeaderProtectionKey", false}} {
		if pair.m[pair.k] == "" && !pair.required {
			continue
		}
		if _, err := keyHex(pair.m[pair.k]); err != nil {
			return nil, bad(pair.k)
		}
	}
	var err error
	p.Addresses, err = prefixes(p.Interface["Address"])
	if err != nil {
		return nil, err
	}
	seen4, seen6 := false, false
	for _, addr := range p.Addresses {
		if addr.Addr().IsUnspecified() || addr.Addr().IsLoopback() || addr.Addr().IsLinkLocalUnicast() {
			return nil, bad("Address")
		}
		if addr.Addr().Is4() {
			if seen4 {
				return nil, bad("one IPv4 address per profile")
			}
			seen4 = true
		} else {
			if seen6 {
				return nil, bad("one IPv6 address per profile")
			}
			seen6 = true
		}
	}
	p.Allowed, err = prefixes(p.Peer["AllowedIPs"])
	if err != nil {
		return nil, err
	}
	p.Host, p.Port, err = net.SplitHostPort(p.Peer["Endpoint"])
	if err != nil || !number(p.Port, 1, 65535) || p.Host == "" || len(p.Host) > 253 {
		return nil, bad("Endpoint")
	}
	for _, r := range p.Host {
		if !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '.' || r == '-' || r == ':') {
			return nil, bad("Endpoint")
		}
	}
	if strings.Contains(p.Host, ":") {
		if _, e := netip.ParseAddr(p.Host); e != nil {
			return nil, bad("Endpoint")
		}
	}
	for k, v := range p.Interface {
		switch {
		case k == "PrivateKey" || k == "Address" || k == "HeaderProtectionKey":
		case k == "DNS":
			for _, a := range strings.Split(v, ",") {
				if _, e := netip.ParseAddr(strings.TrimSpace(a)); e != nil {
					return nil, bad("DNS")
				}
			}
			p.Warnings = append(p.Warnings, "DNS from the file is not applied; Taran uses its LAN DNS settings and routing rules.")
		case k == "MTU":
			if !number(v, 1280, 9000) {
				return nil, bad(k)
			}
			p.MTU, _ = strconv.Atoi(v)
		case k == "ListenPort":
			if !number(v, 0, 65535) {
				return nil, bad(k)
			}
		case k == "Jc":
			if !number(v, 0, 128) {
				return nil, bad(k)
			}
		case k == "Jmin" || k == "Jmax" || strings.HasPrefix(k, "S"):
			if !number(v, 0, 4096) {
				return nil, bad(k)
			}
		case len(k) == 2 && k[0] == 'H':
			if !rangeValue(v, 4294967295) {
				return nil, bad(k)
			}
		case len(k) == 2 && k[0] == 'I':
			if !packetTemplate(v) {
				return nil, bad(k)
			}
		case k == "RandomTrailers" || k == "DisableCookies":
			// awg-tools exports on/off; the Go device's UAPI expects true/false.
			// Normalize before saving as well as before passing to the device.
			switch strings.ToLower(v) {
			case "on", "true", "1":
				p.Interface[k] = "true"
			case "off", "false", "0":
				p.Interface[k] = "false"
			default:
				return nil, bad(k)
			}
		default:
			if !rangeValue(v, 65535) {
				return nil, bad(k)
			}
			if k != "ContentPaddingAddition" && !number(strings.Split(v, "-")[0], 1, 65535) {
				return nil, bad(k)
			}
		}
	}
	if v := p.Peer["PersistentKeepalive"]; v != "" && !number(v, 0, 65535) {
		return nil, bad("PersistentKeepalive")
	}
	min, _ := strconv.Atoi(p.Interface["Jmin"])
	max, _ := strconv.Atoi(p.Interface["Jmax"])
	if min > max {
		return nil, bad("Jmin / Jmax")
	}
	// Keep a bounded liveness signal even for profiles exported without keepalive.
	if p.Peer["PersistentKeepalive"] == "" || p.Peer["PersistentKeepalive"] == "0" {
		p.Peer["PersistentKeepalive"] = "25"
		p.Warnings = append(p.Warnings, "PersistentKeepalive is set to 25 seconds for handshake and tunnel monitoring.")
	}
	if err = validateEngine(p); err != nil {
		return nil, err
	}
	return p, nil
}

// Custom AWG 3.1 timers can legitimately keep a session key longer than the
// standard WireGuard defaults. Do not label an idle but valid session stale.
func (p *profile) handshakeLifetime() int64 {
	maximum := func(field string, fallback int64) int64 {
		value := p.Interface[field]
		if value == "" {
			return fallback
		}
		parts := strings.Split(value, "-")
		n, _ := strconv.ParseInt(parts[len(parts)-1], 10, 64)
		return n
	}
	keepalive, _ := strconv.ParseInt(p.Peer["PersistentKeepalive"], 10, 64)
	limit := maximum("RekeyAfterTime", 120) + maximum("RejectAfterTime", 180) + keepalive + maximum("RekeyTimeout", 5)*maximum("MaxHandshakeAttempts", 20)
	if limit < 600 {
		return 600
	}
	return limit
}

func (p *profile) canonical() string {
	var b strings.Builder
	for _, part := range []struct {
		name   string
		keys   []string
		values map[string]string
	}{{"Interface", interfaceKeys, p.Interface}, {"Peer", peerKeys, p.Peer}} {
		fmt.Fprintf(&b, "[%s]\n", part.name)
		for _, k := range part.keys {
			if v := part.values[k]; v != "" {
				fmt.Fprintf(&b, "%s = %s\n", k, v)
			}
		}
		b.WriteByte('\n')
	}
	return b.String()
}
func (p *profile) uapi(endpoint string) string {
	var b strings.Builder
	for _, k := range interfaceKeys {
		v := p.Interface[k]
		if v == "" || k == "Address" || k == "DNS" || k == "MTU" {
			continue
		}
		name := uapiNames[k]
		if name == "" {
			name = strings.ToLower(k)
		}
		if k == "PrivateKey" || k == "HeaderProtectionKey" {
			v, _ = keyHex(v)
		}
		fmt.Fprintf(&b, "%s=%s\n", name, v)
	}
	pub, _ := keyHex(p.Peer["PublicKey"])
	fmt.Fprintf(&b, "replace_peers=true\npublic_key=%s\n", pub)
	if v := p.Peer["PresharedKey"]; v != "" {
		h, _ := keyHex(v)
		fmt.Fprintf(&b, "preshared_key=%s\n", h)
	}
	fmt.Fprintf(&b, "endpoint=%s\npersistent_keepalive_interval=%s\nreplace_allowed_ips=true\n", endpoint, p.Peer["PersistentKeepalive"])
	for _, prefix := range p.Allowed {
		fmt.Fprintf(&b, "allowed_ip=%s\n", prefix.Masked())
	}
	return b.String()
}

func importProfile(raw string) (*profile, error) {
	raw = strings.TrimSpace(raw)
	if len(raw) > inputLimit {
		return nil, bad("input size")
	}
	if !strings.HasPrefix(raw, "vpn://") {
		return parseConf(raw)
	}
	encoded := strings.TrimRight(strings.TrimPrefix(raw, "vpn://"), "=")
	data, err := base64.RawURLEncoding.Strict().DecodeString(encoded)
	if err != nil {
		return nil, errors.New("Invalid vpn:// encoding")
	}
	if len(data) > 4 && data[0] != '{' && data[0] != '[' {
		n := binary.BigEndian.Uint32(data[:4])
		if n == 0 || n > expandedLimit {
			return nil, bad("compressed size")
		}
		reader, e := zlib.NewReader(bytes.NewReader(data[4:]))
		if e != nil {
			return nil, errors.New("Invalid compressed vpn:// export")
		}
		data, e = io.ReadAll(io.LimitReader(reader, expandedLimit+1))
		reader.Close()
		if e != nil || len(data) != int(n) {
			return nil, errors.New("Invalid compressed vpn:// length")
		}
	}
	if len(data) > expandedLimit {
		return nil, bad("expanded size")
	}
	if bytes.HasPrefix(data, []byte("[Interface]")) {
		return parseConf(string(data))
	}
	var root map[string]json.RawMessage
	if json.Unmarshal(data, &root) != nil {
		return nil, errors.New("Expected an Amnezia client export")
	}
	// Never interpret subscription URLs, SSH credentials or arbitrary nested text.
	var containers []map[string]json.RawMessage
	if json.Unmarshal(root["containers"], &containers) != nil {
		return nil, errors.New("This key has no AWG client configuration; export a native .conf from Amnezia")
	}
	var configs []string
	for _, c := range containers {
		var name string
		_ = json.Unmarshal(c["container"], &name)
		if name != "amnezia-awg" && name != "amnezia-awg2" {
			continue
		}
		var awg map[string]json.RawMessage
		if json.Unmarshal(c["awg"], &awg) != nil {
			continue
		}
		last := awg["last_config"]
		var text string
		if json.Unmarshal(last, &text) == nil {
			last = []byte(text)
		}
		var client map[string]json.RawMessage
		if json.Unmarshal(last, &client) != nil {
			continue
		}
		var conf string
		if json.Unmarshal(client["config"], &conf) == nil && conf != "" {
			configs = append(configs, conf)
		}
	}
	if len(configs) != 1 {
		return nil, errors.New("Export exactly one AWG client profile as .conf or vpn://; subscription and server-management keys are not supported")
	}
	return parseConf(configs[0])
}
