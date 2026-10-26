package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/amnezia-vpn/amneziawg-go/v3/conn"
	"github.com/amnezia-vpn/amneziawg-go/v3/device"
	"github.com/amnezia-vpn/amneziawg-go/v3/tun"
)

const runDir = "/var/run/taran"

type ownership struct {
	Index int
	PID   int
	Start string
}

func (o ownership) iface() string    { return fmt.Sprintf("tawg%d", o.Index) }
func (o ownership) table() string    { return strconv.Itoa(20270 + o.Index) }
func (o ownership) priority() string { return strconv.Itoa(12100 + o.Index) }
func (o ownership) alias() string    { return fmt.Sprintf("taran-awg:%d:%s", o.PID, o.Start) }
func (o ownership) path(suffix string) string {
	return filepath.Join(runDir, fmt.Sprintf("awg-%d.%s", o.Index, suffix))
}
func procStart(pid int) string {
	b, e := os.ReadFile(fmt.Sprintf("/proc/%d/stat", pid))
	if e != nil {
		return ""
	}
	s := strings.LastIndex(string(b), ")")
	if s < 0 {
		return ""
	}
	f := strings.Fields(string(b)[s+1:])
	if len(f) < 20 || f[0] == "Z" {
		return ""
	}
	return f[19]
}
func ip(args ...string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	b, e := exec.CommandContext(ctx, "ip", args...).Output()
	return string(b), e
}
func ipDo(args ...string) error {
	_, e := ip(args...)
	if e != nil {
		return errors.New("AWG network setup failed")
	}
	return nil
}
func writeJSON(path string, v any) error {
	b, e := json.Marshal(v)
	if e != nil {
		return e
	}
	if e = os.WriteFile(path+".tmp", b, 0600); e != nil {
		return e
	}
	return os.Rename(path+".tmp", path)
}
func ownedRead(i int) (ownership, error) {
	var o ownership
	b, e := os.ReadFile((ownership{Index: i}).path("owner"))
	if e != nil {
		return o, e
	}
	e = json.Unmarshal(b, &o)
	if e != nil || o.Index != i || o.PID <= 1 || !number(o.Start, 1, ^uint64(0)) {
		return o, errors.New("Invalid AWG ownership")
	}
	return o, nil
}
func cleanupOwned(o ownership) error {
	alias, e := os.ReadFile("/sys/class/net/" + o.iface() + "/ifalias")
	if e == nil && strings.TrimSpace(string(alias)) != o.alias() {
		return errors.New("AWG interface is owned by another process")
	}
	// Both selectors are supplied: never delete another service's rule by priority.
	for _, family := range []string{"-4", "-6"} {
		_, _ = ip(family, "rule", "del", "pref", o.priority(), "fwmark", o.table(), "lookup", o.table())
		routes, _ := ip(family, "route", "show", "table", o.table())
		if strings.TrimSpace(routes) == "" {
			continue
		}
		if _, e = ip(family, "route", "flush", "table", o.table()); e != nil {
			return errors.New("AWG route cleanup failed")
		}
	}
	if _, e = os.Stat("/sys/class/net/" + o.iface()); e == nil {
		if e = ipDo("link", "del", "dev", o.iface()); e != nil {
			return e
		}
	}
	os.Remove(o.path("ready"))
	os.Remove(o.path("status"))
	return os.Remove(o.path("owner"))
}
func cleanupAll() error {
	var result error
	for i := 0; i < 8; i++ {
		o, e := ownedRead(i)
		if os.IsNotExist(e) {
			continue
		}
		if e != nil {
			result = e
			continue
		}
		if procStart(o.PID) == o.Start {
			exe, _ := os.Readlink(fmt.Sprintf("/proc/%d/exe", o.PID))
			self, _ := os.Executable()
			if strings.TrimSuffix(exe, " (deleted)") != self {
				result = errors.New("Unexpected AWG owner process")
				continue
			}
			_ = syscall.Kill(o.PID, syscall.SIGTERM)
			for n := 0; n < 50 && procStart(o.PID) == o.Start; n++ {
				time.Sleep(100 * time.Millisecond)
			}
			if procStart(o.PID) == o.Start {
				_ = syscall.Kill(o.PID, syscall.SIGKILL)
				time.Sleep(100 * time.Millisecond)
			}
		}
		if _, e = os.Stat(o.path("owner")); os.IsNotExist(e) {
			continue
		}
		if e = cleanupOwned(o); e != nil {
			result = e
		}
	}
	return result
}
func healthAll() bool {
	for i := 0; i < 8; i++ {
		o, e := ownedRead(i)
		if os.IsNotExist(e) {
			continue
		}
		if e != nil || procStart(o.PID) != o.Start {
			return false
		}
		if _, e = os.Stat(o.path("ready")); e != nil {
			return false
		}
		alias, e := os.ReadFile("/sys/class/net/" + o.iface() + "/ifalias")
		if e != nil || strings.TrimSpace(string(alias)) != o.alias() {
			return false
		}
		info, e := os.Stat(o.path("status"))
		if e != nil || time.Since(info.ModTime()) > 10*time.Second {
			return false
		}
	}
	return true
}
func resolveEndpoint(ctx context.Context, p *profile, bootstrap string) (string, error) {
	if a, e := netip.ParseAddr(p.Host); e == nil {
		return net.JoinHostPort(a.String(), p.Port), nil
	}
	b, e := netip.ParseAddr(bootstrap)
	if e != nil || !b.Is4() {
		return "", errors.New("Invalid AWG bootstrap DNS")
	}
	r := &net.Resolver{PreferGo: true, Dial: func(ctx context.Context, network, address string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, network, net.JoinHostPort(b.String(), "53"))
	}}
	addresses, e := r.LookupNetIP(ctx, "ip4", p.Host)
	if e != nil || len(addresses) == 0 {
		return "", errors.New("Cannot resolve AWG endpoint through bootstrap DNS")
	}
	return net.JoinHostPort(addresses[0].String(), p.Port), nil
}
func runTunnel(p *profile, index int, bootstrap string) (result error) {
	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer cancel()
	o := ownership{index, os.Getpid(), procStart(os.Getpid())}
	if info, err := os.Lstat(runDir); err == nil && info.Mode()&os.ModeSymlink != 0 {
		return errors.New("Invalid AWG runtime directory")
	}
	if err := os.MkdirAll(runDir, 0700); err != nil {
		return err
	}
	if err := os.Chmod(runDir, 0700); err != nil {
		return err
	}
	for _, family := range []string{"-4", "-6"} {
		routes, _ := ip(family, "route", "show", "table", o.table())
		rules, e := ip(family, "rule", "show")
		if e != nil || strings.TrimSpace(routes) != "" {
			return errors.New("AWG routing table already in use")
		}
		for _, line := range strings.Split(rules, "\n") {
			if strings.HasPrefix(line, o.priority()+":") {
				return errors.New("AWG rule priority already in use")
			}
		}
	}
	if _, e := os.Stat("/sys/class/net/" + o.iface()); !os.IsNotExist(e) {
		return errors.New("AWG interface already in use")
	}
	f, e := os.OpenFile(o.path("owner"), os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if e != nil {
		return errors.New("AWG ownership already exists")
	}
	e = json.NewEncoder(f).Encode(o)
	f.Close()
	if e != nil {
		return e
	}
	defer func() {
		if e := cleanupOwned(o); e != nil && result == nil {
			result = e
		}
	}()
	dnsCtx, dnsCancel := context.WithTimeout(ctx, 10*time.Second)
	endpoint, e := resolveEndpoint(dnsCtx, p, bootstrap)
	dnsCancel()
	if e != nil {
		return e
	}
	t, e := tun.CreateTUN(o.iface(), p.MTU)
	if e != nil {
		return errors.New("Cannot create AWG userspace TUN")
	}
	defer t.Close()
	if e = ipDo("link", "set", "dev", o.iface(), "alias", o.alias()); e != nil {
		return e
	}
	d := device.NewDevice(t, conn.NewDefaultBind(), device.NewLogger(device.LogLevelSilent, ""))
	defer d.Close()
	if e = d.IpcSet(p.uapi(endpoint)); e != nil {
		return errors.New("Cannot configure AWG engine")
	}
	for _, addr := range p.Addresses {
		bits := 128
		if addr.Addr().Is4() {
			bits = 32
		}
		if e = ipDo("address", "add", fmt.Sprintf("%s/%d", addr.Addr(), bits), "dev", o.iface()); e != nil {
			return e
		}
	}
	if e = ipDo("link", "set", "dev", o.iface(), "up"); e != nil {
		return e
	}
	if e = d.Up(); e != nil {
		return errors.New("Cannot start AWG engine")
	}
	for _, family := range []string{"-4", "-6"} {
		// Keep unreachable installed even when there are no addresses of this family.
		if e = ipDo(family, "route", "add", "unreachable", "default", "metric", "32760", "table", o.table()); e != nil {
			return e
		}
		for _, a := range p.Addresses {
			if (family == "-4") != a.Addr().Is4() {
				continue
			}
			for _, prefix := range p.Allowed {
				if prefix.Addr().Is4() != a.Addr().Is4() {
					continue
				}
				if e = ipDo(family, "route", "replace", prefix.Masked().String(), "dev", o.iface(), "src", a.Addr().String(), "metric", "10", "table", o.table()); e != nil {
					return e
				}
			}
		}
		if e = ipDo(family, "rule", "add", "pref", o.priority(), "fwmark", o.table(), "lookup", o.table()); e != nil {
			return e
		}
	}
	// Strict reverse path checks apply to the decapsulated tunnel, not to WAN.
	if e = os.WriteFile("/proc/sys/net/ipv4/conf/"+o.iface()+"/rp_filter", []byte("0\n"), 0600); e != nil {
		return errors.New("Cannot configure AWG reverse-path filtering")
	}
	started := time.Now()
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return nil
		case <-d.Wait():
			return errors.New("AWG engine stopped")
		case <-ticker.C:
		}
		status, e := d.IpcGet()
		if e != nil {
			return errors.New("AWG status unavailable")
		}
		var handshake, rx, tx int64
		for _, line := range strings.Split(status, "\n") {
			kv := strings.SplitN(line, "=", 2)
			if len(kv) != 2 {
				continue
			}
			v, _ := strconv.ParseInt(kv[1], 10, 64)
			switch kv[0] {
			case "last_handshake_time_sec":
				handshake = v
			case "rx_bytes":
				rx = v
			case "tx_bytes":
				tx = v
			}
		}
		if handshake == 0 {
			if time.Since(started) > 45*time.Second {
				return errors.New("AWG handshake timed out")
			}
			continue
		}
		if time.Now().Unix()-handshake > p.handshakeLifetime() {
			return errors.New("AWG handshake is stale")
		}
		if e = writeJSON(o.path("status"), map[string]any{"handshake": handshake, "rx_bytes": rx, "tx_bytes": tx}); e != nil {
			return e
		}
		if e = os.WriteFile(o.path("ready"), []byte("1\n"), 0600); e != nil {
			return e
		}
	}
}
