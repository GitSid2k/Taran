package main

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"runtime"
	"strconv"
)

func main() {
	// Import runs in rpcd too: cap the upstream device's worker allocation.
	if len(os.Args) < 2 {
		os.Exit(2)
	}
	command := os.Args[1]
	if command != "run" {
		runtime.GOMAXPROCS(2)
	}
	if command == "version" {
		fmt.Println("Taran 0.5.1 / amneziawg-go v3.1.20260828")
		return
	}
	if command == "cleanup" {
		if cleanupAll() != nil {
			os.Exit(1)
		}
		return
	}
	if command == "health" {
		if !healthAll() {
			os.Exit(1)
		}
		return
	}
	input, err := io.ReadAll(io.LimitReader(os.Stdin, inputLimit+1025))
	if err != nil || len(input) > inputLimit+1024 {
		fmt.Fprintln(os.Stderr, "AWG input too large")
		os.Exit(1)
	}
	if command == "import" {
		var request struct {
			Input string `json:"input"`
		}
		if json.Unmarshal(input, &request) != nil {
			json.NewEncoder(os.Stdout).Encode(map[string]any{"ok": false, "error": "Invalid import request"})
			return
		}
		p, e := importProfile(request.Input)
		if e != nil {
			json.NewEncoder(os.Stdout).Encode(map[string]any{"ok": false, "error": e.Error()})
			return
		}
		json.NewEncoder(os.Stdout).Encode(map[string]any{"ok": true, "values": map[string]string{"protocol": "amneziawg", "awg_config": "taran-awg:" + base64.StdEncoding.EncodeToString([]byte(p.canonical())), "server": p.Host, "server_port": p.Port, "label": "AmneziaWG", "enabled": "0"}, "warnings": p.Warnings})
		return
	}
	p, err := parseConf(string(input))
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	switch command {
	case "check":
		return
	case "run":
		if len(os.Args) != 4 {
			os.Exit(2)
		}
		index, e := strconv.Atoi(os.Args[2])
		if e != nil || index < 0 || index >= 8 {
			os.Exit(2)
		}
		if e = runTunnel(p, index, os.Args[3]); e != nil {
			fmt.Fprintln(os.Stderr, e)
			os.Exit(1)
		}
	default:
		os.Exit(2)
	}
}
