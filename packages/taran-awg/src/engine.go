package main

import (
	"errors"
	"os"
	"sync"

	"github.com/amnezia-vpn/amneziawg-go/v3/conn"
	"github.com/amnezia-vpn/amneziawg-go/v3/device"
	"github.com/amnezia-vpn/amneziawg-go/v3/tun"
)

// A down, in-memory device lets the pinned upstream parser check template
// syntax, header ranges and AWG 3.1 constraints without opening TUN or UDP.
type checkTun struct {
	done   chan struct{}
	events chan tun.Event
	once   sync.Once
}

func (t *checkTun) File() *os.File                               { return nil }
func (t *checkTun) Read(_ [][]byte, _ []int, _ int) (int, error) { <-t.done; return 0, os.ErrClosed }
func (t *checkTun) Write(_ [][]byte, _ int) (int, error)         { return 0, os.ErrClosed }
func (t *checkTun) MTU() (int, error)                            { return 1280, nil }
func (t *checkTun) Name() (string, error)                        { return "validation", nil }
func (t *checkTun) Events() <-chan tun.Event                     { return t.events }
func (t *checkTun) Close() error                                 { t.once.Do(func() { close(t.done); close(t.events) }); return nil }
func (t *checkTun) BatchSize() int                               { return 1 }
func validateEngine(p *profile) error {
	t := &checkTun{done: make(chan struct{}), events: make(chan tun.Event)}
	d := device.NewDevice(t, conn.NewDefaultBind(), device.NewLogger(device.LogLevelSilent, ""))
	defer d.Close()
	if err := d.IpcSet(p.uapi("192.0.2.1:1")); err != nil {
		return errors.New("AWG engine rejected configuration; check header ranges, padding, keys and packet templates")
	}
	return nil
}
