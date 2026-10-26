import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = name => readFileSync(new URL('../packages/luci-app-taran/htdocs/luci-static/resources/' + name, import.meta.url), 'utf8');
const identity = value => value;
const validation = new Function('baseclass', '_', read('taran/validation.js'))({ extend: identity }, identity);
export const share = new Function('baseclass', 'validation', '_', read('taran/share.js'))({ extend: identity }, validation, identity);
const uuid = '00000000-0000-4000-8000-000000000001';
const base = `vless://${uuid}@vpn.example.net:443?security=tls`;
export const links = [
	base,
	`vless://${uuid}@vpn.example.net:8443?encryption=none&security=reality&type=tcp&flow=xtls-rprx-vision&sni=www.example.net&fp=chrome&pbk=${'a'.repeat(43)}&sid=abcd&spx=%2F#REALITY`,
	base + '&type=ws&host=cdn.example.net&path=%2Fws%3Ftoken%3Da%2Bb#WebSocket',
	'hysteria2://user%3Apa%40ss%2Bword@hy.example.net/?sni=hy.example.net&obfs=salamander&obfs-password=foo%26bar#Hysteria',
	'hy2://secret@[2001:db8::1]:8443?sni=hy.example.net'
];

export function shareChecks(test) {
	test('share links import TLS, REALITY Vision, WebSocket, Hysteria2 and IPv6 with exact credentials', () => {
		for (const link of links) assert.deepEqual(validation.profile(share.parse(link).values), {});
		const reality = share.parse(links[1]);
		assert.equal(reality.values.tls_mode, 'reality');
		assert.equal(reality.values.reality_public_key, 'a'.repeat(43));
		assert.equal(reality.values.reality_short_id, 'abcd');
		assert.equal(reality.values.flow, 'xtls-rprx-vision');
		assert.match(reality.warnings[0], /spx/);
		assert.equal(share.parse(links[2]).values.ws_path, '/ws?token=a+b');
		const hy = share.parse(links[3]).values;
		assert.equal(hy.password, 'user:pa@ss+word');
		assert.equal(hy.server_port, '443');
		assert.equal(hy.obfs_password, 'foo&bar');
		assert.equal(share.parse(links[4]).values.server, '2001:db8::1');
		assert.equal(share.parse('hy2://user:pa+ss%2521@hy.example.net').values.password, 'user:pa+ss%21');
		assert.equal(share.parse(' \n' + base + '#%D0%9C%D0%BE%D1%81%D0%BA%D0%B2%D0%B0%20%F0%9F%87%B7%F0%9F%87%BA\n').values.label, 'Москва 🇷🇺');
		assert.equal(share.parse(base).values.tls_server_name, 'vpn.example.net');
		assert.equal(share.parse(base + '&type=raw').values.transport, 'tcp');
		assert.equal(share.parse(base + '&allowInsecure=1').values.tls_insecure, '1');
		assert.match(share.parse(base + '&allowInsecure=1').warnings[0], /сертификата/);
	});
	test('share links reject unsupported semantics instead of silently changing the connection', () => {
		for (const suffix of ['&type=grpc', '&type=xhttp', '&flow=unknown', '&type=ws&flow=xtls-rprx-vision',
			'&headerType=http', '&encryption=mlkem768', '&fp=unknown', '&alpn=h2', '&ech=config', '&pqv=key',
			'&pinSHA256=aa', '&pcs=aa', '&vcn=example.net', '&unknown=value', '&path=%2F', '&pbk=key',
			'&insecure=2', '&insecure=1&allowInsecure=0', '&type=ws&path=%2F%3Fed%3D2048'])
			assert.throws(() => share.parse(base + suffix), Error, suffix);
		for (const link of [base.replace('security=tls', 'security=none'), base.replace('?security=tls', ''),
			links[1].replace('type=tcp', 'type=ws'), links[1].replace('#REALITY', '&insecure=1#REALITY'),
			'hy2://secret@hy.example.net:443,8443', 'hy2://secret@hy.example.net:4000-5000',
			'hy2://secret@hy.example.net?obfs=gecko', 'hy2://secret@hy.example.net?obfs=salamander',
			'hy2://secret@hy.example.net?obfs-password=secret', 'hy2://secret@hy.example.net?upmbps=100'])
			assert.throws(() => share.parse(link), Error);
	});
	test('share link errors never echo input, reject ambiguity and limit hostile input', () => {
		const secret = 'PRIVATE_TEST_SECRET';
		const bad = ['', null, 'https://example.net/subscription', uuid, 'vpn://blob',
			base + '&sni=one&sni=two', base + '&%73ni=one&sni=two', base + '&__proto__=x',
			base + '&constructor=x', base + '&sni=%ZZ', base + '&sni=%C0%80', base + '&sni=bad%0Aname',
			base + '&sni=', base + '&fp=', base + '&=value', base + '&sni', base + '&',
			base.replace(uuid, secret), base.replace(':443', ':0'), base.replace(':443', ':65536'),
			base.replace(':443', ''), base.replace('vpn.example.net', 'bad host'), base + '\n' + base,
			'hy2://@example.net', 'hy2://a@b@example.net', 'hy2://secret@[not-ip]:443',
			'hy2://secret@2001:db8::1:443', 'hy2://a%00b@example.net', 'hy2://a%0Db@example.net',
			'hy2://' + 'я'.repeat(2049) + '@example.net', base + '#' + 'x'.repeat(129), 'x'.repeat(16385)];
		for (const link of bad) {
			assert.throws(() => share.parse(link), error => !error.message.includes(secret) && !error.message.includes('vless://' + uuid));
		}
	});
	test('LuCI import updates only new-profile widgets, clears the key, and leaves invalid attempts unchanged', () => {
		const fields = Object.keys(share.parse(links[0]).values), widgets = {};
		let renderedMap, checks = 0;
		class Element {
			constructor(tag, attributes, children) { this.tag = tag; this.attributes = attributes || {}; this.children = children || []; this.value = ''; this.textContent = ''; }
			addEventListener() {} setAttribute(key, value) { this.attributes[key] = value; }
			removeAttribute(key) { delete this.attributes[key]; } focus() {}
		}
		const E = (tag, attributes, children) => new Element(tag, attributes, children);
		class Option {
			constructor(section, key) { this.section = section; this.option = key; }
			value() {} depends() {} triggerValidation() {}
			getUIElement() { return { setValue: value => { widgets[this.option] = value; } }; }
		}
		class Section {
			constructor(map) { this.map = map; this.children = []; } tab() {}
			option(type, key) { const item = new Option(this, key); this.children.push(item); return item; }
			taboption(tab, type, key) { return this.option(type, key); }
		}
		class Map {
			constructor() { this.sections = []; this.addedSection = 'new'; }
			section() { const section = new Section(this); this.sections.push(section); return section; }
			render() { return this; } checkDepends() { checks++; }
		}
		const form = { Map, Value: Option, Flag: Option, ListValue: Option, DummyValue: Option, NamedSection: Section, GridSection: Section };
		const uci = { get() { throw new Error('Import must not write UCI or access the network'); } };
		const view = new Function('view', 'form', 'uci', 'validation', 'share', '_', 'E', read('view/taran/settings.js'))({ extend: identity }, form, uci, validation, share, identity, E);
		renderedMap = view.render();
		const profiles = renderedMap.sections[1];
		const modal = new Section(renderedMap);
		fields.forEach(key => modal.option(Option, key));
		profiles.addModalOptions(modal, 'existing');
		assert.equal(modal.children.length, fields.length, 'no accidental replacement of existing profile');
		renderedMap.readonly = true; profiles.addModalOptions(modal, 'new');
		assert.equal(modal.children.length, fields.length);
		renderedMap.readonly = false; profiles.addModalOptions(modal, 'new');
		const importer = modal.children[0];
		assert.equal(importer.option, '_key_import');
		const element = importer.renderWidget();
		const input = element.children[0], button = element.children[2], feedback = element.children[3];
		assert.equal(input.attributes.type, 'password');
		input.value = links[1]; button.attributes.click();
		assert.equal(input.value, ''); assert.equal(checks, 1);
		assert.deepEqual(widgets, share.parse(links[1]).values);
		assert.match(feedback.textContent, /spx/);
		input.value = links[3]; button.attributes.click();
		assert.deepEqual(widgets, share.parse(links[3]).values, 'reimport clears obsolete REALITY/WS fields');
		const before = { ...widgets };
		input.value = 'invalid'; button.attributes.click();
		assert.deepEqual(widgets, before);
		assert.equal(input.attributes['aria-invalid'], 'true');
		assert.equal(input.value, 'invalid');
		importer.write(); importer.remove();
	});
}
