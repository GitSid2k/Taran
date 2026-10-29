package main

import (
	"bytes"
	"compress/zlib"
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"strings"
	"testing"
)

func fixture(t *testing.T) string {
	t.Helper()
	private, e := ecdh.X25519().GenerateKey(rand.Reader)
	if e != nil {
		t.Fatal(e)
	}
	peer, e := ecdh.X25519().GenerateKey(rand.Reader)
	if e != nil {
		t.Fatal(e)
	}
	key := base64.StdEncoding.EncodeToString
	return "[Interface]\nPrivateKey = " + key(private.Bytes()) + "\nAddress = 10.99.0.2/24, fd42::2/64\nJc = 3\nJmin = 20\nJmax = 100\nS1 = 32\nS2 = 40\nS3 = 24\nS4 = 24\nH1 = 101-111\nH2 = 201-211\nH3 = 301-311\nH4 = 401-411\nHeaderProtectionKey = " + key(peer.Bytes()) + "\nContentPaddingAddition = 1-10\nRekeyAfterTime = 110-120\nRekeyTimeout = 4-5\nRejectAfterTime = 170-180\nKeepaliveTimeout = 10-12\nMaxHandshakeAttempts = 15-20\nRandomTrailers = true\nDisableCookies = false\nI1 = <r 20>\n[Peer]\nPublicKey = " + key(peer.PublicKey().Bytes()) + "\nEndpoint = vpn.example.net:51820\nAllowedIPs = 0.0.0.0/0, ::/0\n"
}
func vpnKey(data []byte, compressed bool) string {
	if compressed {
		var b bytes.Buffer
		binary.Write(&b, binary.BigEndian, uint32(len(data)))
		w := zlib.NewWriter(&b)
		w.Write(data)
		w.Close()
		data = b.Bytes()
	}
	return "vpn://" + base64.RawURLEncoding.EncodeToString(data)
}
func TestImportRoundtrip(t *testing.T) {
	conf := fixture(t)
	p, e := parseConf(conf)
	if e != nil {
		t.Fatal(e)
	}
	if p.Peer["PersistentKeepalive"] != "25" || p.Host != "vpn.example.net" {
		t.Fatal("missing values")
	}
	saved := "taran-awg:" + base64.StdEncoding.EncodeToString([]byte(p.canonical()))
	if _, e = parseConf(saved); e != nil {
		t.Fatal(e)
	}
	last, _ := json.Marshal(map[string]string{"config": conf})
	payload, _ := json.Marshal(map[string]any{"containers": []any{map[string]any{"container": "amnezia-awg", "awg": map[string]string{"last_config": string(last)}}}})
	for _, compressed := range []bool{true, false} {
		parsed, e := importProfile(vpnKey(payload, compressed))
		if e != nil || parsed.canonical() != p.canonical() {
			t.Fatalf("vpn roundtrip: %v", e)
		}
	}
	for _, compressed := range []bool{true, false} {
		if _, e = importProfile(vpnKey([]byte(conf), compressed)); e != nil {
			t.Fatal(e)
		}
	}
}

func TestNativeBooleanExports(t *testing.T) {
	conf := fixture(t)
	for _, field := range []string{"RandomTrailers", "DisableCookies"} {
		original := field + " = true"
		if field == "DisableCookies" {
			original = field + " = false"
		}
		for _, tc := range []struct{ input, canonical string }{
			{"on", "true"}, {"ON", "true"}, {"On", "true"}, {"true", "true"}, {"1", "true"},
			{"off", "false"}, {"OFF", "false"}, {"Off", "false"}, {"false", "false"}, {"0", "false"},
		} {
			t.Run(field+"/"+tc.input, func(t *testing.T) {
				raw := strings.Replace(conf, original, field+" = "+tc.input, 1)
				for _, input := range []string{raw, vpnKey([]byte(raw), false), vpnKey([]byte(raw), true)} {
					p, err := importProfile(input)
					if err != nil {
						t.Fatal(err)
					}
					if p.Interface[field] != tc.canonical || !strings.Contains(p.canonical(), field+" = "+tc.canonical+"\n") ||
						!strings.Contains(p.uapi("192.0.2.1:51820"), uapiNames[field]+"="+tc.canonical+"\n") {
						t.Fatal("boolean was not normalized for storage and device")
					}
					saved := "taran-awg:" + base64.StdEncoding.EncodeToString([]byte(p.canonical()))
					if _, err := parseConf(saved); err != nil {
						t.Fatal(err)
					}
				}
			})
		}
		for _, value := range []string{"yes", "no", "2", "-1", "on secret"} {
			_, err := parseConf(strings.Replace(conf, original, field+" = "+value, 1))
			if err == nil || strings.Contains(err.Error(), "secret") {
				t.Fatal("invalid boolean accepted or input exposed")
			}
		}
	}
}
func TestRejectUnsafeConfiguration(t *testing.T) {
	conf := fixture(t)
	for _, text := range []string{
		strings.Replace(conf, "Jc = 3", "PostUp = echo secret", 1),
		strings.Replace(conf, "Jc = 3", "FwMark = 1", 1),
		strings.Replace(conf, "Jc = 3", "Jc = 3\nJc = 4", 1),
		strings.Replace(conf, "H2 = 201-211", "H2 = 105-210", 1),
		strings.Replace(conf, "S1 = 32", "S1 = 0", 1),
		strings.Replace(conf, "Jc = 3", "Jc = 65535", 1),
		strings.Replace(conf, "RekeyTimeout = 4-5", "RekeyTimeout = 0-5", 1),
		strings.Replace(conf, "I1 = <r 20>", "I1 = <r -1>", 1),
		strings.Replace(conf, "I1 = <r 20>", "I1 = <r 4097>", 1),
		strings.Replace(conf, "vpn.example.net:51820", "bad;secret:51820", 1),
		conf + "[Peer]\nPublicKey = secret\n",
		strings.Repeat("x", 65537),
	} {
		if _, e := parseConf(text); e == nil {
			t.Error("accepted unsafe config")
		} else if strings.Contains(e.Error(), "secret") {
			t.Error("leaked input")
		}
	}
}

func TestCustomTimerLiveness(t *testing.T) {
	p, e := parseConf(fixture(t))
	if e != nil {
		t.Fatal(e)
	}
	if p.handshakeLifetime() != 600 {
		t.Fatal("incorrect standard session limit")
	}
	p.Interface["RekeyAfterTime"] = "3600-7200"
	p.Peer["PersistentKeepalive"] = "1200"
	if p.handshakeLifetime() < 8500 {
		t.Fatal("custom idle session would be stopped prematurely")
	}
}
func TestRejectUnsupportedExports(t *testing.T) {
	for _, data := range []string{`{"api_config":{"url":"https://example.net/secret"}}`, `{"containers":[]}`, `{"containers":[{"container":"amnezia-openvpn"}]}`} {
		if _, e := importProfile(vpnKey([]byte(data), true)); e == nil {
			t.Error("accepted export without AWG client")
		}
	}
	var b bytes.Buffer
	binary.Write(&b, binary.BigEndian, uint32(expandedLimit+1))
	b.Write([]byte{0x78, 0x9c})
	if _, e := importProfile("vpn://" + base64.RawURLEncoding.EncodeToString(b.Bytes())); e == nil {
		t.Error("accepted oversized compressed body")
	}
	conf := fixture(t)
	last, _ := json.Marshal(map[string]string{"config": conf})
	c := map[string]any{"container": "amnezia-awg", "awg": map[string]string{"last_config": string(last)}}
	payload, _ := json.Marshal(map[string]any{"containers": []any{c, c}})
	if _, e := importProfile(vpnKey(payload, true)); e == nil {
		t.Error("accepted ambiguous profiles")
	}
}
