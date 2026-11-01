import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../packages/luci-app-taran/htdocs/luci-static/resources/taran/control.js', import.meta.url), 'utf8');
const settings = readFileSync(new URL('../packages/luci-app-taran/htdocs/luci-static/resources/view/taran/settings.js', import.meta.url), 'utf8');
const identity = x => x;
const secret = 'PRIVATE_TEST_PASSWORD';
const running = { enabled_requested: true, state: 'starting', error_code: '' };
function harness(options = {}) {
    const events = [], notices = [], timers = new Set();
    let panel, saved = false, committed = false, form = { enabled: '1', profile: 'new' };
    let live = { enabled: '1', profile: 'old' }, committedForm = { ...live };
    const foreignDraft = { network: { address: 'TEST_ONLY_PENDING_ADDRESS' } };
    const E = (tag, attrs, children) => ({ tag, attrs: attrs || {}, children: children || [] });
    const rpc = { declare(spec) {
        assert.equal(spec.reject, true);
        return async function(...args) {
            const method = `${spec.object}.${spec.method}`; events.push(method);
            if (method === 'uci.commit') {
                assert.deepEqual(args, ['taran']); assert.equal(saved, true);
                if (options.commit) return options.commit();
                committedForm = { ...form }; committed = true;
                return 0;
            }
            if (method === 'taran.apply') {
                assert.equal(committed, true, 'Do not reload before committing the form');
                if (options.apply) return options.apply();
                live = { ...committedForm };
                return { ...running, enabled_requested: live.enabled === '1', state: live.enabled === '1' ? 'starting' : 'stopped' };
            }
            if (method === 'taran.status') return options.status ? options.status() : running;
            throw Error('Unexpected RPC: ' + method);
        };
    } };
    const ui = {
        showModal() { events.push('modal'); }, hideModal() { events.push('hide'); },
        addNotification(_, node, type) { notices.push({ node, type }); },
        changes: { init() { events.push('indicator'); } },
        createHandlerFn(view, name) { return (...args) => view[name](...args); }
    };
    const control = new Function('baseclass', 'rpc', 'ui', 'poll', 'dom', '_', 'E', source)(
        { extend: identity }, rpc, ui,
        { add(fn) { timers.add(fn); }, remove(fn) { timers.delete(fn); } },
        { content(node, children) { node.children = children; } }, identity, E);
    const save = async () => {
        events.push('save');
        if (options.save) await options.save();
        saved = true;
    };
    return { control, events, notices, timers, foreignDraft, save, form,
        live: () => live, start: () => control.saveApply(save),
        panel: () => (panel = control.renderStatus()), text: () => JSON.stringify(panel || notices) };
}

test('Save & Apply commits the chosen profile before directly applying it, with no config-change event', async () => {
    const h = harness(); await h.start();
    assert.deepEqual(h.events.filter(x => x.includes('.') || x === 'save'), ['save', 'uci.commit', 'taran.apply']);
    assert.equal(h.live().profile, 'new');
    assert.deepEqual(h.foreignDraft, { network: { address: 'TEST_ONLY_PENDING_ADDRESS' } });
    assert.equal(h.notices[0].type, 'info');
});

test('saving a disabled configuration applies the disconnect and never forces enabled=1', async () => {
    const h = harness(); h.form.enabled = '0'; await h.start();
    assert.equal(h.live().enabled, '0'); assert.match(h.text(), /Taran выключен/);
});

test('form validation failure cannot commit or call Taran', async () => {
    const h = harness({ save: () => { throw Error(secret); } }); await h.start();
    assert.equal(h.events.some(x => x.includes('.')), false);
    assert.doesNotMatch(h.text(), /PRIVATE/); assert.equal(h.notices[0].type, 'error');
});

test('failed commit cannot apply an older configuration', async () => {
    const h = harness({ commit: () => { throw Error(secret); } }); await h.start();
    assert.equal(h.events.includes('taran.apply'), false); assert.equal(h.live().profile, 'old');
    assert.doesNotMatch(h.text(), /PRIVATE/); assert.match(h.text(), /Команда запуска не отправлена/);
});

test('RPC failure does not claim success or leak exception data; retry is allowed', async () => {
    let calls = 0;
    const h = harness({ apply: () => { if (++calls === 1) throw Error(secret); return running; } });
    await h.start(); assert.equal(h.notices[0].type, 'error'); assert.doesNotMatch(h.text(), /PRIVATE/);
    await h.start(); assert.equal(calls, 2); assert.equal(h.notices[1].type, 'info');
});

test('rejected new profile is shown as an error even while the old tunnel is ready', async () => {
    const h = harness({ apply: () => ({ ...running, state: 'ready', error_code: 'sing_box_check_failed' }) });
    await h.start(); assert.equal(h.notices[0].type, 'error'); assert.match(h.text(), /отклонил/);
});

test('an empty or malformed reply is never interpreted as a successful disconnect', async () => {
    const h = harness({ apply: () => ({}) }); await h.start();
    assert.equal(h.notices[0].type, 'error'); assert.doesNotMatch(h.text(), /Taran выключен/);
});

test('double click shares one save/commit/apply transaction', async () => {
    let release;
    const h = harness({ save: () => new Promise(resolve => { release = resolve; }) });
    const first = h.start(), second = h.start(); assert.equal(first, second);
    await Promise.resolve(); release(); await first;
    assert.equal(h.events.filter(x => x === 'uci.commit').length, 1);
    assert.equal(h.events.filter(x => x === 'taran.apply').length, 1);
});

test('settings wires Save & Apply to saving the form first and leaves Save alone', async () => {
    const h = harness();
    const view = new Function('view', 'rpc', 'control', settings)({ extend: identity }, { declare: () => () => {} }, h.control);
    assert.equal(Object.hasOwn(view, 'handleSave'), false);
    view.handleSave = h.save;
    await view.handleSaveApply(); assert.equal(h.live().profile, 'new');
});

test('status polling shows delayed AWG failure in the settings form and does not call start', async () => {
    const h = harness({ status: () => ({ ...running, state: 'error', error_code: 'awg_start_failed' }) });
    h.panel(); await Promise.all([...h.timers].map(fn => fn()));
    assert.match(h.text(), /AmneziaWG не установил/); assert.equal(h.events.includes('taran.apply'), false);
});

test('form rerender replaces its status poller; a status failure never changes configuration', async () => {
    const h = harness({ status: () => { throw Error(secret); } });
    h.panel(); h.panel(); assert.equal(h.timers.size, 1);
    await Promise.all([...h.timers].map(fn => fn()));
    assert.match(h.text(), /Не удалось получить/); assert.doesNotMatch(h.text(), /PRIVATE/);
    assert.equal(h.events.includes('uci.commit'), false);
});

test('footer respects read-only access and has no misleading global rollback option', () => {
    const h = harness(), view = { handleSaveApply() {}, handleSave() {}, handleReset() {} };
    const footer = h.control.footer(view, true);
    const buttons = footer.children.filter(x => typeof x === 'object');
    assert.equal(buttons.length, 3);
    assert.ok(buttons.every(button => button.attrs.disabled === true));
    assert.doesNotMatch(JSON.stringify(footer), /unchecked/);
});

test('queued long apply is acknowledged without claiming a completed connection or disconnect', async () => {
    const h = harness({ apply: () => ({ ...running, enabled_requested: false, state: 'ready', apply_queued: true }) });
    await h.start();
    assert.match(h.text(), /Применение запрошено/);
    assert.doesNotMatch(h.text(), /Taran выключен/);
});

test('category preparation progress takes precedence over the previous tunnel state', async () => {
    const h = harness({ status: () => ({ ...running, state: 'ready', preparing: true, rule_sets_ready: 7, rule_sets_total: 120 }) });
    h.panel(); await Promise.all([...h.timers].map(fn => fn()));
    assert.match(h.text(), /7 \/ 120/);
    assert.match(h.text(), /Подготовка подключения/);
    assert.doesNotMatch(h.text(), /Туннель запущен/);
});
