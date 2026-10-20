import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = path => readFileSync(resolve(root, path), 'utf8');
const core = 'packages/taran-core/files/usr/lib/taran/core.sh';
const init = 'packages/taran-core/files/etc/init.d/taran';
const rpcPlugin = 'packages/taran-core/files/usr/libexec/rpcd/taran';
const views = 'packages/luci-app-taran/htdocs/luci-static/resources/view/taran/';
const bash = process.env.TARAN_TEST_BASH ||
	(process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : '/bin/bash');
assert.ok(existsSync(bash), 'Bash is required; set TARAN_TEST_BASH to its absolute path.');

let passed = 0;
function test(name, fn) {
	fn();
	passed++;
	console.log(`PASS ${name}`);
}
const quote = text => "'" + String(text).replaceAll("'", "'\\''") + "'";
function shell(script, expected = 0) {
	const result = spawnSync(bash, ['--noprofile', '--norc', '-s'], {
		cwd: root, input: script, encoding: 'utf8', timeout: 30000,
		env: { ...process.env, LC_ALL: 'C', BASH_ENV: '' }
	});
	assert.ifError(result.error);
	assert.equal(result.status, expected, result.stderr || result.stdout);
	assert.equal(result.stderr, '', 'Unexpected stderr: ' + result.stderr);
	return result.stdout;
}
function files(dir) {
	return readdirSync(resolve(root, dir), { withFileTypes: true }).flatMap(entry => {
		const path = `${dir}/${entry.name}`;
		return entry.isDirectory() ? files(path) : [path];
	});
}

test('all source files use LF; package JSON and LuCI scripts parse', () => {
	for (const path of [...files('packages'), ...files('tests')]) {
		const source = read(path);
		assert.ok(!source.includes('\r'), `${path}: CRLF`);
		assert.ok(!source.startsWith('\uFEFF'), `${path}: BOM`);
		if (path.endsWith('.json')) JSON.parse(source);
		if (path.endsWith('.js')) new Function(source);
	}
});

test('shell syntax, including init and rpcd entry points', () => {
	const scripts = [...files('packages'), ...files('tests')].filter(path => read(path).startsWith('#!'));
	shell(scripts.map(path => `bash -n ${quote(path)} || exit 1`).join('\n'));
});

// Parse only the literal syntax used by the shipped default UCI file.
// Do not execute configuration as shell code.
function defaultConfig() {
	const config = {};
	let section;
	for (const line of read('packages/taran-core/files/etc/config/taran').split('\n')) {
		if (!line.trim()) continue;
		let match = line.match(/^config (\w+) '(\w+)'$/);
		if (match) {
			section = match[2];
			config[section] = { TYPE: match[1] };
			continue;
		}
		match = line.match(/^\s+option (\w+) '([^']*)'$/);
		assert.ok(match && section, 'Unexpected default UCI syntax');
		config[section][match[1]] = match[2];
	}
	return config;
}
function fixture(config) {
	const lines = [`SECTIONS=(${Object.keys(config).map(quote).join(' ')})`];
	for (const [section, options] of Object.entries(config)) {
		for (const [key, value] of Object.entries(options))
			lines.push(`CFG[${quote(`${section}.${key}`)}]=${quote(value)}`);
	}
	return lines.join('\n');
}
function decodeEvents(output) {
	let result, stack = [], dumped = false;
	const decode = text => Buffer.from(text || '', 'base64').toString('utf8');
	for (const line of output.trimEnd().split('\n')) {
		const [event, rawKey, rawValue] = line.split('\t');
		const key = decode(rawKey), value = decode(rawValue);
		if (event === 'init') {
			result = {}; stack = [result]; continue;
		}
		if (event === 'close') {
			assert.ok(stack.length > 1); stack.pop(); continue;
		}
		if (event === 'dump') {
			assert.equal(stack.length, 1); dumped = true; continue;
		}
		assert.ok(['object', 'array', 'string', 'int', 'boolean'].includes(event), `Unexpected JSON event ${event}`);
		const converted = event === 'object' ? {} : event === 'array' ? [] :
			event === 'int' ? Number(value) : event === 'boolean' ? value === '1' : value;
		const parent = stack.at(-1);
		assert.ok(parent);
		if (Array.isArray(parent)) parent.push(converted);
		else parent[key] = converted;
		if (event === 'object' || event === 'array') stack.push(converted);
	}
	assert.ok(dumped, 'Missing json_dump');
	return result;
}
function backend(config, command = 'validate', expected = 0, extra = '') {
	return decodeEvents(shell(`
. tests/support/runtime.sh
. ${quote(core)}
${fixture(config)}
${extra}
taran_${command}
`, expected));
}
function enabledProfile(protocol = 'vless') {
	const config = defaultConfig();
	config.primary = { TYPE: 'node', enabled: '1', protocol, server: 'vpn.example.net', server_port: '443' };
	config.global.active_node = 'primary';
	return config;
}
function hasError(result, code) {
	assert.equal(result.valid, false);
	assert.equal(result.runtime_available, false);
	assert.ok(result.errors.some(error => error.code === code), JSON.stringify(result));
}

test('default configuration is valid but cannot route traffic', () => {
	const result = backend(defaultConfig());
	assert.equal(result.valid, true);
	assert.equal(result.runtime_available, false);
	assert.deepEqual(result.errors, []);
	const status = backend(defaultConfig(), 'status');
	assert.equal(status.traffic_active, false);
	assert.equal(status.enabled_requested, false);
	assert.equal(status.node_count, 0);
});
test('missing UCI is reported as a failure', () => {
	hasError(backend({}, 'validate', 1, 'CONFIG_FAIL=1'), 'config_unavailable');
	assert.equal(backend({}, 'status', 0, 'CONFIG_FAIL=1').config_loaded, false);
});
test('missing global, future schema and runtime enable are rejected', () => {
	hasError(backend({}, 'validate', 1), 'missing_global');
	const config = defaultConfig();
	config.global.schema_version = '2';
	hasError(backend(config, 'validate', 1), 'unsupported_schema');
	config.global.schema_version = '1';
	config.global.enabled = '1';
	hasError(backend(config, 'validate', 1), 'runtime_unavailable');
});
test('common fields validate for each planned protocol without claiming connectivity', () => {
	for (const protocol of ['vless', 'hysteria2', 'amneziawg']) {
		const result = backend(enabledProfile(protocol));
		assert.equal(result.valid, true);
		assert.equal(result.runtime_available, false);
	}
});
test('unknown protocols and policy values are rejected', () => {
	const config = enabledProfile('wireguard');
	hasError(backend(config, 'validate', 1), 'invalid_protocol');
	for (const field of ['routing_mode', 'failure_policy', 'ipv6_policy', 'enabled']) {
		const invalid = defaultConfig();
		invalid.global[field] = 'unexpected';
		assert.equal(backend(invalid, 'validate', 1).valid, false);
	}
});
test('ports reject zero, overflow, negative and command text', () => {
	for (const port of ['0', '65536', '-1', '99999999999999999999', '443;echo unsafe', '1.5', '']) {
		const config = enabledProfile();
		config.primary.server_port = port;
		hasError(backend(config, 'validate', 1), 'invalid_port');
	}
	for (const port of ['1', '65535', '00008']) {
		const config = enabledProfile();
		config.primary.server_port = port;
		assert.equal(backend(config).valid, true);
	}
});
test('missing or disabled selected profile is rejected', () => {
	const config = enabledProfile();
	config.global.active_node = 'missing';
	hasError(backend(config, 'validate', 1), 'missing_node');
	config.global.active_node = 'primary';
	config.primary.enabled = '0';
	hasError(backend(config, 'validate', 1), 'disabled_node');
});
test('unsafe references and server text are data, never shell instructions', () => {
	const config = enabledProfile();
	config.global.active_node = '$(echo INJECTED >&2)';
	config.primary.server = "host'; echo INJECTED >&2; '";
	const result = backend(config, 'validate', 1);
	hasError(result, 'invalid_reference');
	hasError(result, 'invalid_server');
	assert.ok(!JSON.stringify(result).includes('INJECTED'));
});
test('reports omit endpoint, label and credentials', () => {
	const config = enabledProfile();
	config.primary.label = '<script>private-label</script>';
	config.primary.private_key = 'PRIVATE_SENTINEL';
	config.primary.password = 'PASSWORD_SENTINEL';
	config.primary.server = 'private-endpoint.example';
	for (const command of ['status', 'validate']) {
		const report = JSON.stringify(backend(config, command));
		for (const value of ['PRIVATE_SENTINEL', 'PASSWORD_SENTINEL', 'private-endpoint', 'private-label'])
			assert.ok(!report.includes(value), `${command} leaked ${value}`);
	}
});
test('doctor detects the R6S version discrepancies', () => {
	const report = backend(defaultConfig(), 'doctor', 0, `
uname() { printf '6.1.118\\n'; }
opkg() {
	case "$2" in
		kernel) printf 'Version: 6.6.93~hash-r1\\n' ;;
		sing-box) printf 'Version: 1.13.13-r1\\n' ;;
	esac
}
sing-box() { printf 'sing-box version 1.14.1\\nEnvironment: linux/arm64\\n'; }
nft() { printf 'nftables v1.1.1\\n'; }
dnsmasq() { printf 'Dnsmasq version 2.90\\nCompile time options: IPv6 no-ipset nftset auth DNSSEC\\n'; }
`);
	assert.equal(report.kernel.mismatch, true);
	assert.equal(report.sing_box.mismatch, true);
	assert.equal(report.network.dnsmasq_nftset, true);
	assert.equal(report.tun.functional_tested, false);
	assert.equal(report.amneziawg.protocol_3_1_verified, false);
});
test('matching package suffixes do not produce false mismatches', () => {
	shell(`
. ${quote(core)}
taran_version_mismatch 6.1.118 '6.1.118~hash-r1' && exit 1
taran_version_mismatch 1.14.1 '1.14.1-r1' && exit 1
taran_version_mismatch 1.14.1 '1.14.10-r1' || exit 1
taran_version_mismatch '' '1.14.1-r1' && exit 1
exit 0
`);
});
test('init does nothing when disabled and refuses every attempted enable', () => {
	for (const enabled of ['0', '1', '', 'invalid']) {
		shell(`
. ${quote(init)}
uci() { printf '%s' ${quote(enabled)}; }
logger() { :; }
procd_open_instance() { echo "Unexpected runtime" >&2; exit 99; }
start_service
`, enabled === '0' ? 0 : 1);
	}
});
test('RPC exposes only fixed read methods and rejects unknown calls', () => {
	const methods = JSON.parse(shell(`sh ${quote(rpcPlugin)} list`));
	assert.deepEqual(methods, { status: {}, doctor: {}, validate: {} });
	shell(`sh ${quote(rpcPlugin)} call 'doctor; echo INJECTED'`, 2);
});
test('ACL confines writes to Taran UCI and exposes no shell or filesystem access', () => {
	const acl = JSON.parse(read('packages/luci-app-taran/root/usr/share/rpcd/acl.d/luci-app-taran.json'))['luci-app-taran'];
	assert.deepEqual(acl.write, { uci: ['taran'] });
	assert.deepEqual(acl.read, { ubus: { taran: ['status', 'doctor', 'validate'] }, uci: ['taran'] });
});

// Exercise actual LuCI view functions with minimal API doubles.
function settingsView(config) {
	const options = new Map();
	class MapForm {
		section(kind, name) {
			return {
				formvalue: (section, option) => config[section]?.[option],
				option(type, key) {
					const option = { section: this, choices: [], value(...args) { this.choices.push(args); } };
					options.set(`${name}.${key}`, option);
					return option;
				}
			};
		}
		render() { return Promise.resolve(options); }
	}
	const uci = {
		load: () => Promise.resolve(),
		get: (conf, section, option) => option === '.type' ? config[section]?.TYPE :
			option === undefined ? config[section] : config[section]?.[option],
		sections: (conf, type, cb) => Object.entries(config).filter(([, item]) => item.TYPE === type)
			.forEach(([name, item]) => cb({ ...item, '.name': name }))
	};
	const view = new Function('view', 'form', 'uci', '_', read(views + 'settings.js'))(
		{ extend: value => value }, { Map: MapForm }, uci, value => value);
	view.render();
	return options;
}
test('LuCI accepts an enabled profile and rejects missing selections and bad ports', () => {
	const options = settingsView(enabledProfile());
	assert.equal(options.get('global.active_node').validate('global', 'primary'), true);
	assert.notEqual(options.get('global.active_node').validate('global', 'missing'), true);
	const port = options.get('node.server_port');
	assert.equal(port.validate('primary', '443'), true);
	assert.notEqual(port.validate('primary', '0'), true);
	assert.notEqual(port.validate('primary', ''), true);
	const server = options.get('node.server');
	assert.notEqual(server.validate('primary', ''), true);
	assert.notEqual(server.validate('primary', 'a;echo bad'), true);
});

console.log(`\n${passed} checks passed. SDK build and real OpenWrt/LuCI execution are still required.`);
