import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

// Exercise the real form importer without saving UCI or contacting a VPN server.
const source = readFileSync(new URL('../packages/luci-app-taran/htdocs/luci-static/resources/view/taran/settings.js', import.meta.url), 'utf8');
const importerSource = source.slice(0, source.indexOf('return view.extend')) + '\nreturn renderKeyImport;';
const success = { ok: true, values: { protocol: 'amneziawg', awg_config: 'taran-awg:TEST_ONLY', server: 'vpn.example.net', server_port: '51820', enabled: '0' }, warnings: [] };

function harness(call, failWidget = false) {
	const values = {}, nodes = {};
	let calls = 0, checks = 0;
	class Element {
		constructor(tag, attributes, children) { this.tag = tag; this.attributes = attributes || {}; this.children = children || []; this.value = ''; this.textContent = ''; this.disabled = false; }
		addEventListener(name, handler) { this[name] = handler; }
		setAttribute(key, value) { this.attributes[key] = value; }
		removeAttribute(key) { delete this.attributes[key]; }
		focus() { assert.equal(this.disabled, false, 'error focus must work'); }
		matches(selector) { return selector === 'input' && this.tag === 'input'; }
	}
	const E = (tag, attrs, children) => new Element(tag, attrs, children);
	const rpc = { declare(options) {
		assert.equal(options.reject, true);
		return async value => { calls++; assert.equal(value, 'vpn://TEST_ONLY'); return call(); };
	} };
	const render = new Function('rpc', '_', 'E', importerSource)(rpc, s => s, E);
	const section = {
		map: { checkDepends() { checks++; } },
		children: Object.keys(success.values).map(option => ({
			option, triggerValidation() {}, getUIElement() {
				return { node: nodes[option] ||= E('input'), setValue(value) {
					if (failWidget) throw new Error('PRIVATE_TEST_SECRET');
					values[option] = value;
				} };
			}
		}))
	};
	const element = render(section, 'new');
	const [input, , button, , feedback] = element.children;
	input.value = 'vpn://TEST_ONLY';
	return { input, feedback, values, nodes, click: () => button.attributes.click(), calls: () => calls, checks: () => checks };
}

test('AWG import fills and locks endpoints, clears the key and leaves the profile disabled', async () => {
	const h = harness(() => success);
	await h.click();
	assert.deepEqual(h.values, success.values);
	assert.equal(h.nodes.server.readOnly, true);
	assert.equal(h.nodes.server_port.readOnly, true);
	assert.equal(h.input.value, '');
	assert.equal(h.input.disabled, false);
	assert.equal(h.checks(), 1);
	assert.match(h.feedback.textContent, /Поля заполнены/);
});

test('parser errors retain the key and form values, and do not claim a missing package', async () => {
	const h = harness(() => ({ ok: false, error: 'Invalid or unsupported AWG field: RandomTrailers' }));
	await h.click();
	assert.match(h.feedback.textContent, /RandomTrailers/);
	assert.doesNotMatch(h.feedback.textContent, /Установите/);
	assert.deepEqual(h.values, {});
	assert.equal(h.input.value, 'vpn://TEST_ONLY');
	assert.equal(h.input.attributes['aria-invalid'], 'true');
});

test('RPC errors give session recovery advice without leaking request data', async () => {
	const h = harness(() => { throw new Error('RPC permission denied PRIVATE_TEST_SECRET'); });
	await h.click();
	assert.match(h.feedback.textContent, /Выйдите из LuCI/);
	assert.doesNotMatch(h.feedback.textContent, /PRIVATE_TEST_SECRET|Установите/);
	assert.deepEqual(h.values, {});
	assert.equal(h.input.value, 'vpn://TEST_ONLY');
	assert.equal(h.input.disabled, false);
});

test('a form exception is distinct from a failed RPC', async () => {
	const h = harness(() => success, true);
	await h.click();
	assert.match(h.feedback.textContent, /заполнить форму не удалось/);
	assert.doesNotMatch(h.feedback.textContent, /PRIVATE_TEST_SECRET|Установите/);
	assert.equal(h.input.value, 'vpn://TEST_ONLY');
});

test('only one import runs at a time and an error can be retried', async () => {
	let finish;
	const h = harness(() => new Promise(resolve => { finish = resolve; }));
	const pending = h.click();
	assert.equal(h.input.disabled, true);
	await h.click();
	assert.equal(h.calls(), 1);
	finish({ ok: false, error: 'Invalid import request' });
	await pending;
	const retry = h.click();
	finish(success);
	await retry;
	assert.equal(h.calls(), 2);
	assert.deepEqual(h.values, success.values);
});
