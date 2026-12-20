import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = path => readFileSync(resolve(root, path), 'utf8');
const identity = value => value;
const validation = new Function('baseclass', '_', read('packages/luci-app-taran/htdocs/luci-static/resources/taran/validation.js'))({ extend: identity }, identity);
const vless = { label: 'Основной', enabled: '1', protocol: 'vless', server: 'vpn.example.net', server_port: '443',
	'tls_server_name': 'www.example.net', uuid: '00000000-0000-4000-8000-000000000001' };

export function luciChecks(test) {
	test('LuCI AWG profiles need imported configuration and can be selected by geo rules', () => {
		const awg = { label: 'AWG', protocol: 'amneziawg', enabled: '1', awg_config: 'taran-awg:dGVzdA==' };
		assert.deepEqual(validation.profile(awg), {});
		assert.ok(validation.profile({ ...awg, awg_config: '' }).awg_config);
		assert.deepEqual(validation.rule({ enabled: '1', kind: 'geoip', category: 'ru', action: 'proxy', node: 'awg' }, [{ ...awg, '.name': 'awg' }]), {});
	});
	test('LuCI drafts can be incomplete; ready profiles require server, port, SNI and credentials', () => {
		assert.deepEqual(validation.profile({ label: 'Черновик', enabled: '0', uuid: 'unfinished' }), {});
		assert.ok(validation.profile({ label: ' ', enabled: '0' }).label);
		const errors = validation.profile({ label: 'Новый', enabled: '1', protocol: 'vless' });
		assert.deepEqual(Object.keys(errors).sort(), ['server', 'server_port', 'tls_server_name', 'uuid']);
		assert.deepEqual(validation.profile(vless), {});
		assert.deepEqual(validation.profile({ ...vless, server: '2001:db8::1', server_port: '00443' }), {});
		assert.deepEqual(validation.profile({ ...vless, server: '::1' }), {});
		for (const port of ['0', '65536', '4.5', '-1', '000443']) assert.ok(validation.profile({ ...vless, server_port: port }).server_port);
		assert.ok(validation.profile({ ...vless, server: 'https://vpn.example.net' }).server);
	});
	test('LuCI checks REALITY keys, short IDs, verification and Vision transport together', () => {
		const reality = { ...vless, tls_mode: 'reality', reality_public_key: 'a'.repeat(43), reality_short_id: '' };
		assert.deepEqual(validation.profile(reality), {});
		for (const id of ['a', 'zz', 'a'.repeat(18)]) assert.ok(validation.profile({ ...reality, reality_short_id: id }).reality_short_id);
		assert.ok(validation.profile({ ...reality, reality_public_key: 'a'.repeat(42) }).reality_public_key);
		assert.ok(validation.profile({ ...reality, tls_fingerprint: '' }).tls_fingerprint);
		assert.ok(validation.profile({ ...reality, tls_insecure: '1' }).tls_insecure);
		assert.ok(validation.profile({ ...vless, transport: 'ws', flow: 'xtls-rprx-vision' }).flow);
		assert.ok(validation.profile({ ...vless, transport: 'ws', ws_path: 'path' }).ws_path);
		assert.deepEqual(validation.profile({ ...vless, transport: 'ws', ws_path: '/path', flow: '' }), {});
	});
	test('LuCI Hysteria2 validates its own credentials and byte limits without echoing secrets', () => {
		const hy = { ...vless, protocol: 'hysteria2', uuid: '', password: 'user:secret', obfs_password: '' };
		assert.deepEqual(validation.profile(hy), {});
		assert.ok(validation.profile({ ...hy, password: '' }).password);
		const secret = 'я'.repeat(2049);
		const errors = validation.profile({ ...hy, password: secret, obfs_password: secret, up_mbps: '65536', down_mbps: '1.5' });
		assert.deepEqual(Object.keys(errors).sort(), ['down_mbps', 'obfs_password', 'password', 'up_mbps']);
		assert.ok(!JSON.stringify(errors).includes(secret));
		assert.deepEqual(validation.profile({ ...hy, password: 'я'.repeat(2048), up_mbps: '1', down_mbps: '65535' }), {});
	});
	test('LuCI profile choices follow adds, renames, drafts and removals without changing UCI IDs', () => {
		const nodes = [{ '.name': 'old_named', label: 'Основной', enabled: '1' }, { '.name': 'cfg000001', label: 'Запасной', enabled: '0' }];
		assert.equal(validation.active('0', '', nodes), true);
		assert.notEqual(validation.active('1', '', nodes), true);
		assert.equal(validation.active('1', 'old_named', nodes), true);
		assert.notEqual(validation.active('0', 'cfg000001', nodes), true);
		assert.match(validation.choices(nodes)[2][1], /черновик/);
		nodes[1] = { ...nodes[1], label: 'Готовый', enabled: '1' };
		assert.deepEqual(validation.choices(nodes)[2], ['cfg000001', 'Готовый']);
		nodes.shift();
		assert.notEqual(validation.active('1', 'old_named', nodes), true);
		assert.match(validation.choices(nodes, 'old_named').at(-1)[1], /Удалённый/);
		for (const device of ['', 'lo', 'taran0', 'bad;name', 'a'.repeat(16)]) assert.notEqual(validation.device(device), true);
		assert.equal(validation.device('br-lan.10'), true);
	});
	test('duplicate profile captions use ports or stable UCI names without disclosing credentials', () => {
		const first = { '.name': 'aaa', enabled: '1', protocol: 'amneziawg', label: 'AWG', server_port: '51001', awg_config: 'DO_NOT_SHOW' };
		const other = { ...first, '.name': 'bbb', server_port: '51002' };
		assert.deepEqual(validation.choices([first, other]).slice(1), [['aaa', 'AWG · 51001'], ['bbb', 'AWG · 51002']]);
		other.server_port = first.server_port;
		assert.deepEqual(validation.choices([first, other]).slice(1), [['aaa', 'AWG · aaa'], ['bbb', 'AWG · bbb']]);
	});
	test('LuCI modal validation reads unsaved widget values, including fields on other tabs', () => {
		const config = { global: { enabled: '0' }, profile: { ...vless, uuid: 'invalid-saved-uuid' } };
		const widgets = {};
		class Option {
			constructor(section, key) { this.section = section; this.option = key; }
			value() {} depends() {}
			formvalue() { return widgets[this.option] ?? null; }
		}
		class Section {
			constructor() { this.children = []; }
			tab() {}
			option(type, key) { const item = new Option(this, key); this.children.push(item); return item; }
			taboption(tab, type, key) { const item = new Option(this, key); this.children.push(item); return item; }
		}
		class Map {
			constructor() { this.sections = []; }
			section() { const section = new Section(); this.sections.push(section); return section; }
			render() { return this; }
		}
		const uci = { get: (name, section) => config[section], sections: () => [],
			set: (name, section, key, value) => { config[section][key] = value; } };
		const form = { Map, NamedSection: Section, GridSection: Section, Value: Option, Flag: Option, ListValue: Option };
		const view = new Function('view', 'form', 'uci', 'validation', '_', 'rpc', read('packages/luci-app-taran/htdocs/luci-static/resources/view/taran/settings.js'))({ extend: identity }, form, uci, validation, identity, { declare: () => () => { throw Error('Unexpected RPC'); } });
		const map = view.render(), section = map.sections[1];
		assert.equal(map.tabbed, true);
		const target = map.sections[2].children.find(item => item.option === '_target');
		config.rule = { enabled: '1', kind: 'geosite', category: 'original', action: 'proxy', node: 'direct' };
		assert.equal(target.load('rule'), 'profile:direct');
		target.write('rule', 'block');
		assert.equal(config.rule.node, 'direct', 'changing to block retains the last node');
		target.write('rule', 'profile:other');
		assert.deepEqual(config.rule, { enabled: '1', kind: 'geosite', category: 'original', action: 'proxy', node: 'other' });
		const uuid = section.children.find(item => item.option === 'uuid');
		assert.equal(uuid.validate('profile', vless.uuid), true, 'edited valid UUID overrides stale UCI');
		assert.notEqual(uuid.validate('profile', 'invalid-typed-uuid'), true);
		widgets.uuid = vless.uuid;
		widgets.transport = 'ws'; widgets.flow = 'xtls-rprx-vision';
		const ready = section.children.find(item => item.option === 'enabled');
		widgets.enabled = '0';
		assert.equal(ready.validate('profile', '1'), true, 'unchecked Flag receives enabled value from its validator');
		widgets.enabled = '1';
		assert.match(ready.validate('profile', '1'), /Vision/);
		widgets.flow = '';
		assert.equal(ready.validate('profile', '1'), true);
	});
	test('LuCI rules accept direct/block and require a ready selected profile', () => {
		const nodes = [{ '.name': 'one', enabled: '1' }, { '.name': 'draft', enabled: '0' }];
		const rule = { enabled: '1', kind: 'geosite', category: 'youtube', action: 'proxy', node: 'one' };
		assert.deepEqual(validation.rule(rule, nodes), {});
		for (const node of ['', 'removed', 'draft']) assert.ok(validation.rule({ ...rule, node }, nodes).node);
		for (const action of ['direct', 'block']) assert.deepEqual(validation.rule({ ...rule, action, node: '' }, nodes), {});
		for (const category of ['../ru', 'geoip:ru', 'x?y', 'https://example.net']) assert.ok(validation.rule({ ...rule, category }, nodes).category);
		assert.deepEqual(validation.rule({ enabled: '0' }, nodes), {});
	});
	test('LuCI category lists normalize separators, matching prefixes and duplicates in input order', () => {
		const parsed = validation.categories('GEOSITE:YouTube, telegram;\r\ncategory-ads-all\tyoutube  geosite:google@!cn', 'geosite');
		assert.deepEqual(parsed, { values: ['youtube', 'telegram', 'category-ads-all', 'google@!cn'], error: null });
		assert.deepEqual(validation.categories(['RU', 'geoip:us', 'ru'], 'geoip').values, ['ru', 'us']);
		for (const input of ['geoip:ru', 'good\n../bad', '$(id)', 'good,https://example.net', 'x'.repeat(81)])
			assert.ok(validation.categories(input, 'geosite').error);
		const rule = { enabled: '1', kind: 'geosite', category: 'youtube\ntelegram', action: 'direct' };
		assert.deepEqual(validation.rule(rule, []), {});
		assert.ok(validation.rule({ ...rule, category: ', ; \n' }, []).category);
	});
	test('legacy rules open with explicit prefixes and keep single-type storage', () => {
		const old = { kind: 'geosite', category: ['YouTube', 'geosite:GitHub', 'youtube'] };
		const lists = validation.ruleLists(old);
		assert.deepEqual(lists, { domain_list: 'geosite:youtube\ngeosite:github', ip_list: '' });
		assert.deepEqual(validation.ruleStorage(lists.domain_list, ''), { kind: 'geosite', category: 'youtube github' });
		assert.deepEqual(validation.ruleStorage('', 'geoip:RU geoip:us geoip:ru'), { kind: 'geoip', category: 'ru us' });
		assert.equal(validation.ruleLists({ category: 'openai' }).domain_list, 'geosite:openai');
		assert.equal(validation.ruleLists({ kind: 'geoip', category: 'ru' }).ip_list, 'geoip:ru');
	});
	test('mixed editor accepts domain selectors, networks, comments and separate category namespaces', () => {
		const domains = '# note\r\nGeoSite:OpenAI, domain:Example.Org; Full:api.example.org\ncdn keyword:CDN';
		const ips = 'geoip:US 192.0.2.1 192.0.2.0/24 2001:db8::/32 ::1 ::/0';
		assert.deepEqual(validation.entries(domains, false).values,
			['geosite:openai', 'domain:example.org', 'full:api.example.org', 'keyword:cdn']);
		const saved = validation.ruleStorage(domains, ips);
		assert.equal(saved.kind, 'mixed');
		assert.deepEqual(validation.ruleLists(saved), { domain_list: domains, ip_list: ips });
		assert.deepEqual(validation.rule({ ...saved, enabled: '1', action: 'block' }, []), {});
		assert.deepEqual(validation.rule({ ...saved, enabled: '1', domain_list: '' }, []), {});
		assert.ok(validation.rule({ ...saved, enabled: '1', action: 'proxy', node: 'gone' }, []).node);
		assert.ok(validation.rule({ ...saved, enabled: '1', domain_list: '# empty', ip_list: '' }, []).domain_list);
		assert.deepEqual(validation.rule({ kind: 'mixed', enabled: '0', domain_list: '../draft' }, []), {});
		assert.equal(validation.ruleStorage('# keep\ngeosite:youtube', '').kind, 'mixed');
	});
	test('bulk editor checks entry positions and bounds without echoing input', () => {
		for (const token of ['.example', 'bad-.com', 'a..b', 'domain:', 'https://example.org', 'geoip:ru', 'geosite:../bad', '192.0.2.1', 'a'.repeat(64)]) {
			const error = validation.entries('# note\ndomain:valid.example, ' + token, false).error;
			assert.match(error, /Строка 2, элемент 2/);
			assert.equal(error, validation.entries('# note\nvalid.example invalid!secret', false).error);
		}
		for (const token of ['1.2.3', '1.2.3.04', '1.2.3.256', '1.2.3.4/33', ':::/64', '1::2::3', '::/129', '::a:b:c:d:e:f:a:b', 'geosite:us'])
			assert.ok(validation.entries(token, true).error, token);
		const domains = Array.from({ length: 1024 }, (_, i) => 'geosite:test-' + i).join('\n');
		assert.equal(validation.entries(domains, false).sets, 1024);
		assert.ok(validation.entries(domains + '\nnew', false).error);
		assert.ok(validation.entries('#' + 'я'.repeat(50000), false).error);
		assert.ok(validation.rule({ enabled: '1', kind: 'mixed', domain_list: domains, ip_list: 'geoip:us' }, []).ip_list);
	});
	test('LuCI handles 1024 categories, deduplicates before counting and rejects oversized lists', () => {
		const list = Array.from({ length: 1024 }, (_, i) => 'test-' + i);
		assert.equal(validation.categories(list.join('\n'), 'geosite').values.length, 1024);
		assert.equal(validation.categories(list.concat(list).join(','), 'geosite').values.length, 1024);
		assert.ok(validation.categories(list.concat('extra').join('\n'), 'geosite').error);
		assert.ok(validation.categories('a'.repeat(98305), 'geosite').error);
	});
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	let count = 0;
	luciChecks((name, fn) => { fn(); count++; console.log('PASS ' + name); });
	console.log(`${count} LuCI checks passed.`);
}
