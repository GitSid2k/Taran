import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { luciChecks } from './luci.mjs';
import { shareChecks, share, links as shareLinks } from './share.mjs';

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
		// Git Bash creates many short-lived base64 helpers for the JSON recorder.
		// Large multi-profile fixtures need more time on Windows than in Linux CI.
		cwd: root, input: script, encoding: 'utf8', timeout: process.platform === 'win32' ? 120000 : 30000,
		env: { ...process.env, LC_ALL: 'C', BASH_ENV: '' }
	});
	assert.ifError(result.error);
	assert.equal(result.status, expected, result.stderr || result.stdout);
	assert.equal(result.stderr, '', 'Unexpected stderr: ' + result.stderr);
	return result.stdout;
}
function files(dir) {
	return readdirSync(resolve(root, dir), { withFileTypes: true }).flatMap(entry => {
		if (entry.name === '__pycache__' || entry.name.endsWith('.pyc')) return [];
		const path = `${dir}/${entry.name}`;
		return entry.isDirectory() ? files(path) : [path];
	});
}

test('all source files use LF; package JSON and LuCI scripts parse', () => {
	for (const path of [...files('packages'), ...files('tests'), ...files('tools/router')]) {
		const source = read(path);
		assert.ok(!source.includes('\r'), `${path}: CRLF`);
		assert.ok(!source.startsWith('\uFEFF'), `${path}: BOM`);
		if (path.endsWith('.json')) JSON.parse(source);
		if (path.endsWith('.js')) new Function(source);
	}
});

test('shell syntax, including init and rpcd entry points', () => {
	const scripts = [...files('packages'), ...files('tests'), ...files('tools/router')].filter(path => read(path).startsWith('#!') && !path.endsWith('.py'));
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
. packages/taran-core/files/usr/lib/taran/validation.sh
. packages/taran-core/files/usr/lib/taran/awg.sh
. packages/taran-core/files/usr/lib/taran/sing-box.sh
. packages/taran-core/files/usr/lib/taran/runtime.sh
TARAN_RUN=/tmp/taran-unit-does-not-exist
${fixture(config)}
${extra}
taran_${command}
`, expected));
}
function enabledProfile(protocol = 'vless') {
	const config = defaultConfig();
	config.primary = { TYPE: 'node', enabled: '1', protocol, server: 'vpn.example.net', server_port: '443', tls_server_name: 'vpn.example.net', uuid: '00000000-0000-4000-8000-000000000001', password: 'TEST_ONLY_PASSWORD' };
	config.global.active_node = 'primary';
	return config;
}
function hasError(result, code) {
	assert.equal(result.valid, false);
	assert.ok(result.errors.some(error => error.code === code), JSON.stringify(result));
}

shareChecks(test);
test('imported profiles pass backend validation and preserve credentials in sing-box JSON', () => {
	for (const link of shareLinks) {
		const profile = share.parse(link).values, config = enabledProfile(profile.protocol);
		config.primary = { TYPE: 'node', ...profile };
		assert.equal(backend(config).valid, true);
		const outbound = backend(config, 'render').outbounds[0];
		assert.equal(outbound.type, profile.protocol);
		assert.equal(outbound.server, profile.server);
		assert.equal(outbound.server_port, Number(profile.server_port));
		assert.equal(outbound.tls.server_name, profile.tls_server_name);
		if (profile.protocol === 'vless') assert.equal(outbound.uuid, profile.uuid);
		else assert.equal(outbound.password, profile.password);
		if (profile.obfs_password) assert.equal(outbound.obfs.password, profile.obfs_password);
		if (profile.transport === 'ws') assert.equal(outbound.transport.path, profile.ws_path);
		if (profile.tls_mode === 'reality') assert.equal(outbound.tls.reality.public_key, profile.reality_public_key);
	}
});


test('default configuration stays disabled and valid', () => {
	const result = backend(defaultConfig());
	assert.equal(result.valid, true);
	assert.deepEqual(result.errors, []);
	const status = backend(defaultConfig(), 'status');
	assert.equal(status.runtime_ready, false);
	assert.equal(status.enabled_requested, false);
	assert.equal(status.connectivity_verified, false);
});
test('missing UCI and unsupported schema fail', () => {
	hasError(backend({}, 'validate', 1, 'CONFIG_FAIL=1'), 'config_unavailable');
	const config = defaultConfig(); config.global.schema_version = '2';
	hasError(backend(config, 'validate', 1), 'unsupported_schema');
});
test('enabled VLESS and Hysteria2 profiles validate; AWG requires its adapter', () => {
	for (const protocol of ['vless', 'hysteria2']) assert.equal(backend(enabledProfile(protocol)).valid, true);
	hasError(backend(enabledProfile('amneziawg'), 'validate', 1), 'awg_missing');
});
test('a draft can be saved without credentials; connecting requires a profile', () => {
	const config = enabledProfile(); config.primary = { TYPE: 'node', enabled: '0' }; config.global.active_node = '';
	assert.equal(backend(config).valid, true);
	config.global.enabled = '1';
	hasError(backend(config, 'validate', 1), 'required_node');
});
test('ports, references, DNS and LAN device reject malformed input', () => {
	for (const value of ['0', '65536', '-1', '443;echo INJECTED', '', '999999999999999999']) {
		const config = enabledProfile(); config.primary.server_port = value;
		hasError(backend(config, 'validate', 1), 'invalid_port');
	}
	for (const [field, value, code] of [
		['active_node', '$(echo INJECTED >&2)', 'invalid_reference'],
		['dns_server', '256.1.1.1', 'invalid_dns'], ['lan_device', 'br-lan;echo INJECTED', 'invalid_device']
	]) {
		const config = enabledProfile(); config.global[field] = value;
		const result = backend(config, 'validate', 1); hasError(result, code);
		assert.ok(!JSON.stringify(result).includes('INJECTED'));
	}
	const config = enabledProfile(); config.primary.server_port = '00008';
	assert.equal(backend(config).valid, true);
	assert.equal(backend(config, 'render').outbounds[0].server_port, 8);
});
test('credentials, SNI, REALITY, Vision and bandwidth are validated', () => {
	for (const [field, value, code] of [
		['uuid', 'broken', 'invalid_uuid'], ['tls_server_name', '', 'required_sni'],
		['flow', 'arbitrary', 'invalid_flow'], ['tls_mode', 'none', 'invalid_tls'],
		['transport', 'xhttp', 'invalid_transport'], ['transport', 'grpc', 'invalid_transport']
	]) {
		const config = enabledProfile(); config.primary[field] = value;
		hasError(backend(config, 'validate', 1), code);
	}
	const config = enabledProfile();
	Object.assign(config.primary, { tls_mode: 'reality', reality_public_key: 'a'.repeat(43), reality_short_id: 'abcd', flow: 'xtls-rprx-vision' });
	assert.equal(backend(config).valid, true);
	config.primary.reality_short_id = 'a'; hasError(backend(config, 'validate', 1), 'invalid_short_id');
	config.primary.reality_short_id = 'ab'; config.primary.transport = 'ws';
	hasError(backend(config, 'validate', 1), 'incompatible_flow');
	const hy = enabledProfile('hysteria2'); hy.primary.password = '';
	hasError(backend(hy, 'validate', 1), 'required_password');
	hy.primary.password = 'test'; hy.primary.up_mbps = '0';
	hasError(backend(hy, 'validate', 1), 'invalid_bandwidth');
});
test('rendered configs use profile and direct outbounds, dedicated TUN and tunneled DNS', () => {
	for (const protocol of ['vless', 'hysteria2']) {
		const config = backend(enabledProfile(protocol), 'render');
		assert.equal(config.outbounds.length, 2);
		assert.equal(config.outbounds[0].type, protocol);
		assert.equal(config.route.final, 'proxy');
		assert.equal(config.inbounds[0].interface_name, 'taran0');
		assert.equal(config.inbounds[0].auto_route, false);
		assert.equal(config.dns.servers.find(s => s.tag === 'dns-proxy').detour, 'proxy');
		assert.equal(config.inbounds[2].listen, '127.0.0.1');
		assert.equal(config.outbounds[0].tls.insecure, false);
	}
});
test('REALITY and WebSocket render only applicable transport fields', () => {
	const config = enabledProfile();
	Object.assign(config.primary, { tls_mode: 'reality', reality_public_key: 'a'.repeat(43), reality_short_id: 'abcd' });
	assert.equal(backend(config, 'render').outbounds[0].tls.reality.public_key, 'a'.repeat(43));
	config.primary.tls_mode = 'tls'; config.primary.transport = 'ws';
	config.primary.ws_path = '/path?ed=2048'; config.primary.ws_host = 'ws.example';
	assert.equal(backend(config, 'render').outbounds[0].transport.headers.Host, 'ws.example');
});
test('AWG geo rules select independent marked interfaces; unused AWG profiles are omitted', () => {
	const config = enabledProfile('amneziawg');
	config.backup = { ...config.primary };
	config.unused = { ...config.primary };
	config.global.routing_mode = 'rules';
	config.video = { TYPE: 'rule', enabled: '1', kind: 'geosite', category: 'youtube', action: 'proxy', node: 'backup' };
	config.country = { TYPE: 'rule', enabled: '1', kind: 'geoip', category: 'ru', action: 'proxy', node: 'primary' };
	config.chat = { TYPE: 'rule', enabled: '1', kind: 'mixed', domain_list: 'domain:chat.example', ip_list: '192.0.2.1', action: 'proxy', node: 'backup' };
	const result = backend(config, 'render');
	assert.deepEqual(result.outbounds, [
		{ type: 'direct', tag: 'proxy', bind_interface: 'tawg0', routing_mark: 20270 },
		{ type: 'direct', tag: 'node-backup', bind_interface: 'tawg1', routing_mark: 20271 },
		{ type: 'direct', tag: 'direct' }
	]);
	assert.ok(result.route.rules.some(r => r.rule_set === 'geosite-youtube' && r.outbound === 'node-backup'));
	assert.ok(result.route.rules.some(r => r.rule_set === 'geoip-ru' && r.outbound === 'proxy'));
	assert.ok(result.dns.servers.some(s => s.detour === 'node-backup'));
	assert.ok(result.dns.rules.some(r => r.domain_suffix === 'chat.example' && r.server === 'dns-node-backup'));
	assert.ok(result.route.rules.some(r => r.ip_cidr === '192.0.2.1' && r.outbound === 'node-backup'));
	assert.ok(!result.dns.servers.some(s => s.detour === 'node-unused'));
});

test('password escaping is exact and diagnostics omit secrets and endpoints', () => {
	const config = enabledProfile('hysteria2');
	config.primary.password = 'quote"\\ slash\n$(echo INJECTED >&2)';
	config.primary.obfs_password = 'TEST_ONLY_OBFS';
	assert.equal(backend(config, 'render').outbounds[0].password, config.primary.password);
	for (const command of ['status', 'validate']) {
		const report = JSON.stringify(backend(config, command));
		for (const secret of [config.primary.password, 'TEST_ONLY_OBFS', 'vpn.example.net'])
			assert.ok(!report.includes(secret));
	}
});
test('only supported release families pass the backend version gate', () => {
	for (const version of ['1.13.13', '1.14.1', '1.14.3', '1.12.0', '1.15.0', '1.14.1-beta']) {
		const result = backend(defaultConfig(), 'status', 0,
			"sing-box() { printf '%s\\n' " + quote('sing-box version ' + version) + "; }");
		assert.equal(result.runtime_available, /^1\.(13|14)\.\d+$/.test(version));
	}
});
test('direct and block policies work; rule routing is opt-in and unknown modes are rejected', () => {
	const config = defaultConfig();
	assert.equal(config.global.failure_policy, 'direct');
	assert.equal(config.global.autostart, '0');
	config.global.failure_policy = 'block'; assert.equal(backend(config).valid, true);
	config.global.failure_policy = 'unknown';
	hasError(backend(config, 'validate', 1), 'unsupported_policy');
	config.global.failure_policy = 'block'; config.global.routing_mode = 'rules';
	assert.equal(backend(config).valid, true);
	config.global.routing_mode = 'unknown';
	hasError(backend(config, 'validate', 1), 'unsupported_mode');
});

test('ordered geo rules use distinct profiles, direct and reject, with deduplicated SRS sets', () => {
	const config = enabledProfile();
	config.backup = { ...config.primary, protocol: 'hysteria2', password: 'HY_TEST' };
	config.draft = { TYPE: 'node', enabled: '0' };
	config.global.routing_mode = 'rules';
	config.adblock = { TYPE: 'rule', enabled: '1', kind: 'geosite', category: 'category-ads-all', action: 'block' };
	config.video = { TYPE: 'rule', enabled: '1', kind: 'geosite', category: 'youtube', action: 'proxy', node: 'backup' };
	config.local = { TYPE: 'rule', enabled: '1', kind: 'geoip', category: 'ru', action: 'direct' };
	config.duplicate = { ...config.video, node: 'primary' };
	config.unfinished = { TYPE: 'rule', enabled: '0', category: '../unsafe' };
	assert.equal(backend(config).valid, true);
	const rendered = backend(config, 'render');
	assert.deepEqual(rendered.outbounds.map(n => n.tag), ['proxy', 'node-backup', 'direct']);
	assert.deepEqual(rendered.route.rule_set.map(r => r.tag), ['geosite-category-ads-all', 'geosite-youtube', 'geoip-ru']);
	assert.ok(rendered.route.rule_set.every(r => r.type === 'local' && r.path.endsWith(r.tag + '.srs')));
	assert.deepEqual(rendered.route.rules.slice(5), [
		{ rule_set: 'geosite-category-ads-all', action: 'reject' },
		{ rule_set: 'geosite-youtube', action: 'route', outbound: 'node-backup' },
		{ rule_set: 'geoip-ru', action: 'route', outbound: 'direct' },
		{ rule_set: 'geosite-youtube', action: 'route', outbound: 'proxy' }
	]);
	assert.equal(rendered.dns.reverse_mapping, true);
	assert.equal(rendered.dns.rules[1].server, 'dns-node-backup');
	assert.ok(rendered.dns.rules.every(r => r.rule_set !== 'geoip-ru'));
	config.global.routing_mode = 'global';
	assert.deepEqual(backend(config, 'render').route.rule_set, []);
});

test('geo rules validate category/action/profile references and never interpolate URLs or commands', () => {
	for (const [options, code] of [
		[{ category: '../ru' }, 'invalid_category'], [{ category: 'ru?x=1' }, 'invalid_category'],
		[{ category: 'ru\n../unsafe' }, 'invalid_category'],
		[{ category: '$(echo INJECTED)' }, 'invalid_category'], [{ kind: 'domain' }, 'invalid_rule_kind'],
		[{ action: 'exec' }, 'invalid_rule_action'], [{ action: 'proxy', node: 'missing' }, 'missing_node'],
		[{ action: 'proxy', node: 'bad;id' }, 'invalid_reference']
	]) {
		const config = enabledProfile();
		config.rule = { TYPE: 'rule', enabled: '1', kind: 'geoip', category: 'ru', action: 'direct', ...options };
		hasError(backend(config, 'validate', 1), code);
	}
	const config = defaultConfig();
	Object.assign(config.global, { enabled: '1', routing_mode: 'rules', default_action: 'direct' });
	assert.equal(backend(config).valid, true);
	assert.equal(backend(config, 'render').route.final, 'direct');
	config.global.default_action = 'block';
	assert.equal(backend(config, 'render').route.rules.at(-1).action, 'reject');
	assert.equal(backend(config, 'render').dns.rules.at(-1).action, 'reject');
});

test('category groups share one action, preserve rule order and route geosite DNS through that profile', () => {
	const config = enabledProfile();
	config.global.routing_mode = 'rules';
	config.video = { TYPE: 'rule', enabled: '1', kind: 'geosite', category: 'GEOSITE:YouTube,telegram;\r\nyoutube', action: 'proxy', node: 'primary' };
	config.block = { ...config.video, category: 'telegram category-ads-all', action: 'block' };
	config.local = { TYPE: 'rule', enabled: '1', kind: 'geoip', category: 'RU;geoip:us', action: 'direct' };
	assert.equal(backend(config).valid, true);
	const rendered = backend(config, 'render');
	assert.deepEqual(rendered.route.rules.slice(5), [
		{ rule_set: ['geosite-youtube', 'geosite-telegram'], action: 'route', outbound: 'proxy' },
		{ rule_set: ['geosite-telegram', 'geosite-category-ads-all'], action: 'reject' },
		{ rule_set: ['geoip-ru', 'geoip-us'], action: 'route', outbound: 'direct' }
	]);
	assert.deepEqual(rendered.dns.rules, [
		{ rule_set: ['geosite-youtube', 'geosite-telegram'], action: 'route', server: 'dns-proxy' },
		{ rule_set: ['geosite-telegram', 'geosite-category-ads-all'], action: 'reject' }
	]);
	assert.deepEqual(rendered.route.rule_set.map(r => r.tag), ['geosite-youtube', 'geosite-telegram', 'geosite-category-ads-all', 'geoip-ru', 'geoip-us']);
});

test('category limits count distinct sets across enabled rules and retain old single-category input', () => {
	const config = enabledProfile();
	const categories = Array.from({ length: 1024 }, (_, i) => 'test-' + i).join(' ');
	config.bulk = { TYPE: 'rule', enabled: '1', kind: 'geosite', category: categories, action: 'direct' };
	config.duplicate = { ...config.bulk, category: 'test-0' };
	assert.equal(backend(config).valid, true);
	config.duplicate.category = 'extra';
	hasError(backend(config, 'validate', 1), 'too_many_categories');
	config.duplicate.enabled = '0';
	assert.equal(backend(config).valid, true);
	for (const category of [categories + ' extra', 'a'.repeat(98305), 'geoip:ru', 'safe ../unsafe', 'safe *']) {
		config.bulk.category = category;
		hasError(backend(config, 'validate', 1), 'invalid_category');
	}
});
test('mixed destinations are adjacent alternatives, preserving legacy priority, DNS and actions', () => {
	const config = enabledProfile();
	config.global.routing_mode = 'rules';
	config.backup = { ...config.primary, protocol: 'hysteria2' };
	config.old = { TYPE: 'rule', enabled: '1', kind: 'geosite', category: 'legacy', action: 'direct' };
	config.mixed = { TYPE: 'rule', enabled: '1', kind: 'mixed', action: 'proxy', node: 'backup',
		domain_list: '# example\r\ngeosite:OpenAI, domain:Example.org; full:api.example.org\nExample keyword:example geosite:openai',
		ip_list: 'geoip:US, 192.0.2.9 2001:db8::/32; 192.0.2.9' };
	config.ip = { TYPE: 'rule', enabled: '1', kind: 'mixed', ip_list: '192.0.2.0/24', action: 'block' };
	config.last = { ...config.old, category: 'openai', action: 'block' };
	config.draft = { ...config.mixed, enabled: '0', domain_list: 'bad*' };
	assert.equal(backend(config).valid, true);
	const rendered = backend(config, 'render');
	assert.deepEqual(rendered.route.rule_set.map(r => r.tag), ['geosite-legacy', 'geosite-openai', 'geoip-us']);
	const domains = [{ domain: 'api.example.org' }, { domain_suffix: 'example.org' }, { domain_keyword: 'example' }];
	assert.deepEqual(rendered.route.rules.slice(5), [
		{ rule_set: 'geosite-legacy', action: 'route', outbound: 'direct' },
		...[{ rule_set: ['geosite-openai', 'geoip-us'] }, ...domains, { ip_cidr: ['192.0.2.9', '2001:db8::/32'] }]
			.map(match => ({ ...match, action: 'route', outbound: 'node-backup' })),
		{ ip_cidr: '192.0.2.0/24', action: 'reject' },
		{ rule_set: 'geosite-openai', action: 'reject' }
	]);
	assert.deepEqual(rendered.dns.rules, [
		{ rule_set: 'geosite-legacy', action: 'route', server: 'dns-direct' },
		...[{ rule_set: 'geosite-openai' }, ...domains].map(match => ({ ...match, action: 'route', server: 'dns-node-backup' })),
		{ rule_set: 'geosite-openai', action: 'reject' }
	]);
	config.global.routing_mode = 'global';
	const global = backend(config, 'render');
	assert.deepEqual(global.route.rule_set, []);
	assert.deepEqual(global.dns.rules, []);
	assert.equal(global.route.rules.length, 2);
});
test('destination lists cannot inject commands, select untrusted sources or turn empty into catch-all', () => {
	const config = enabledProfile();
	const invalid = [
		{ domain_list: '# empty' }, { domain_list: 'safe.test;https://bad' }, { domain_list: 'geoip:us' },
		{ domain_list: 'domain:*.bad' }, { domain_list: 'geosite:../bad' }, { domain_list: '$(id)' },
		{ ip_list: 'geosite:ru' }, { ip_list: '1.2.3.4/33' }, { ip_list: ':::/64' }, { ip_list: '256.1.2.3' }
	];
	invalid.forEach((fields, i) => { config['bad' + i] = { TYPE: 'rule', kind: 'mixed', enabled: '1', ...fields }; });
	const result = backend(config, 'validate', 1);
	assert.equal(result.errors.filter(e => e.code === 'invalid_destinations').length, invalid.length);
	assert.doesNotMatch(JSON.stringify(result), /safe\.test|\$\(id\)/);
});
test('firewall generation confines LAN, blocks bypass and intercepts TCP/UDP DNS', () => {
	const output = shell(". tests/support/runtime.sh\n. packages/taran-core/files/usr/lib/taran/validation.sh\n. packages/taran-core/files/usr/lib/taran/runtime.sh\ntaran_firewall_render br-lan block block\n");
	assert.ok(output.includes('iifname "br-lan" oifname != "taran0" drop'));
	assert.ok(output.includes('meta nfproto ipv6 drop'));
	assert.ok(output.includes('th dport 53 redirect to :1053'));
	const direct = shell(". packages/taran-core/files/usr/lib/taran/validation.sh\n. packages/taran-core/files/usr/lib/taran/runtime.sh\ntaran_firewall_render br-lan block direct\n");
	assert.ok(!direct.includes('iifname "br-lan" oifname != "taran0" drop'));
	shell(". packages/taran-core/files/usr/lib/taran/validation.sh\n. packages/taran-core/files/usr/lib/taran/runtime.sh\ntaran_firewall_render 'bad;name' block", 1);
});
test('RPC has fixed actions; internal rendering and shell execution are inaccessible', () => {
	const methods = JSON.parse(shell("sh " + quote(rpcPlugin) + " list"));
	assert.deepEqual(Object.keys(methods).sort(), ['apply', 'doctor', 'import_awg', 'start', 'status', 'stop', 'validate']);
	for (const method of ['prepare', 'teardown', 'render', 'doctor; echo INJECTED'])
		shell("sh " + quote(rpcPlugin) + " call " + quote(method), 2);
	const acl = JSON.parse(read('packages/luci-app-taran/root/usr/share/rpcd/acl.d/luci-app-taran.json'))['luci-app-taran'];
	assert.deepEqual(acl.write, { ubus: { taran: ['start', 'stop', 'apply', 'import_awg'], uci: ['commit'] }, uci: ['taran'] });
});
test('diagnostics detect R6S kernel and binary/package discrepancies', () => {
	const report = backend(defaultConfig(), 'doctor', 0, `
uname() { printf '6.1.118\n'; }
opkg() { case "$2" in kernel) printf 'Version: 6.6.93~hash-r1\n' ;; sing-box) printf 'Version: 1.13.13-r1\n' ;; esac; }
sing-box() { printf 'sing-box version 1.14.1\n'; }
nft() { printf 'nftables v1.1.1\n'; }
dnsmasq() { printf 'Dnsmasq version 2.90\nCompile time options: IPv6 nftset auth DNSSEC\n'; }
`);
	assert.equal(report.kernel.mismatch, true);
	assert.equal(report.sing_box.mismatch, true);
	assert.equal(report.amneziawg.protocol_3_1_verified, false);
});
test('disabled init never starts a procd instance', () => {
	shell(". " + quote(init) + "\nuci() { printf 0; }\n/usr/sbin/taran() { :; }\nprocd_open_instance() { exit 99; }\nstart_service\n");
});

test('invalid reload never opens a procd transaction; valid reload does', () => {
	const setup = ". " + quote(init) + "\nuci() { printf 1; }\n";
	assert.equal(shell(setup + "/usr/sbin/taran() { return 1; }\nrc_procd() { echo UNEXPECTED; }\nreload_service\n", 1), '');
	const output = shell(setup + `
/usr/sbin/taran() { return 0; }
rc_procd() { printf 'transaction:%s\\n' "$1"; "$@"; }
procd_open_instance() { :; }
procd_set_param() { printf '%s\\n' "$*"; }
procd_close_instance() { :; }
reload_service
`);
	assert.ok(output.includes('transaction:taran_procd_instance'));
	assert.ok(output.includes('command /usr/libexec/taran-run'));
});

test('disabled reload retains an empty procd service; reported transaction failures propagate', () => {
	const setup = '. ' + quote(init) + `
uci() { printf 0; }
/usr/sbin/taran() { [ "$1" = teardown ] || exit 99; printf 'teardown\\n'; }
procd_kill() { printf 'unexpected service delete\\n' >&2; return 4; }
procd_open_instance() { exit 99; }
`;
	assert.equal(shell(setup + `
rc_procd() { "$@"; printf 'empty service retained\\n'; }
reload_service
`), 'empty service retained\nteardown\n');
	assert.equal(shell(setup + 'rc_procd() { return 7; }\nreload_service\n', 1), '');
});

test('explicit stop and package removal delete the procd service once, even after repeated stop', () => {
	const setup = '. ' + quote(init) + '\n. packages/taran-core/files/usr/lib/taran/runtime.sh\n' + `
REGISTERED=0
uci() { case "$1" in -q) printf 0 ;; set|commit) return 0 ;; *) exit 99 ;; esac; }
taran_status() { :; }
taran_teardown() { printf 'teardown\\n'; }
/usr/sbin/taran() { taran_teardown; }
rc_procd() { "$@"; REGISTERED=1; }
procd_kill() {
	[ "$REGISTERED" = 1 ] || { printf 'service delete: Not found\\n' >&2; return 4; }
	REGISTERED=0; printf 'service deleted\\n'
}
/etc/init.d/taran() { [ "$1" = reload ] || exit 99; reload_service; }
`;
	const output = shell(setup + `
# Explicit user stop, then the prerm-pkg stop, then default_prerm's stop.
taran_control stop || exit 90
taran_control stop || exit 91
[ "$REGISTERED" = 1 ] || exit 92
procd_kill taran || exit 93
`);
	assert.equal(output, 'teardown\nteardown\nservice deleted\n');
	assert.equal(shell(setup + `
rc_procd() { return 7; }
taran_control stop
`, 1), 'teardown\n', 'failed procd update reports failure but still releases LAN');
});

test('legacy early guard is inert; boot without explicit autostart cannot connect', () => {
	const guard = read('packages/taran-core/files/etc/init.d/taran-guard');
	assert.ok(guard.includes('START=18'));
	assert.ok(!guard.includes('/usr/sbin/taran bootguard'));
	shell('. ' + quote(init) + `
uci() { case "$*" in *autostart*) printf 0 ;; *get*enabled*) printf 1 ;; *) : ;; esac; }
/usr/sbin/taran() { [ "$1" = teardown ] || exit 99; }
start() { exit 99; }
boot
`);
	shell('. packages/taran-core/files/usr/lib/taran/runtime.sh\nnft() { exit 99; }\nip() { exit 99; }\ntaran_bootguard\n');
	shell('sh ' + quote(rpcPlugin) + ' call bootguard', 2);
});

test('network cleanup works without ownership markers and targets only reserved rules', () => {
	const output = shell(`
. packages/taran-core/files/usr/lib/taran/runtime.sh
TARAN_RUN=/tmp/taran-unit-does-not-exist
ip() { printf 'ip %s\\n' "$*"; case "$*" in *'rule del'*) return 2 ;; esac; }
nft() {
	case "$*" in
		'-a list chain inet fw4 forward') printf 'oifname "taran0" accept comment "taran-tun-out" # handle 42\\naccept comment "passwall2" # handle 43\\n' ;;
		'-a list chain inet fw4 input') return 0 ;;
		*) printf 'nft %s\\n' "$*" ;;
	esac
}
taran_network_cleanup
`);
	assert.ok(output.includes('ip -4 rule del priority 12060 lookup 20260'));
	assert.ok(output.includes('ip -6 route flush table 20260'));
	assert.ok(output.includes('nft delete table inet taran'));
	assert.ok(output.includes('nft delete rule inet fw4 forward handle 42'));
	assert.ok(!output.includes('handle 43'));
});

luciChecks(test);

console.log('\n' + passed + ' checks passed. Linux network tests and real R6S verification are separate.');
