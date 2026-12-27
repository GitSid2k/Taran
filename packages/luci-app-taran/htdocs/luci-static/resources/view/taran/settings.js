'use strict';
'require view';
'require form';
'require uci';
'require rpc';
'require taran.validation as validation';
'require taran.share as share';
'require taran.control as control';

var importAwg = rpc.declare({ object: 'taran', method: 'import_awg', params: ['input'], expect: { '': {} }, reject: true });

function endpointReadonly(node, awg) {
	if (!node) return;
	var input = node.matches('input') ? node : node.querySelector('input');
	if (input) {
		input.readOnly = awg;
		input.title = awg ? _('Адрес AWG берётся из конфигурации. Для изменения импортируйте обновлённый файл.') : '';
	}
}
function lockAwgEndpoint(section, sectionId, protocol) {
	section.children.forEach(function(item) {
		if (item.option !== 'server' && item.option !== 'server_port') return;
		var widget = item.getUIElement(sectionId);
		if (widget) endpointReadonly(widget.node, protocol === 'amneziawg');
	});
}
function renderEndpoint(sectionId) {
	var node = form.Value.prototype.renderWidget.apply(this, arguments);
	endpointReadonly(node, uci.get('taran', sectionId, 'protocol') === 'amneziawg');
	return node;
}

function renderKeyImport(section, sectionId) {
	var id = 'taran-key-' + sectionId;
	var feedback = E('p', { 'id': id + '-feedback', 'role': 'status', 'aria-live': 'polite' });
	var input = E('input', {
		'id': id, 'type': 'password', 'class': 'cbi-input-text', 'maxlength': 131072,
		'autocomplete': 'off', 'spellcheck': 'false', 'autocapitalize': 'off',
		'aria-label': _('Ключ подключения'), 'aria-describedby': id + '-help ' + id + '-feedback',
		'placeholder': 'vless://… / hysteria2://… / vpn://…'
	});
	var failure = function(message) {
		input.disabled = false;
		input.setAttribute('aria-invalid', 'true'); feedback.textContent = message; input.focus();
	};
	var apply = function(parsed) {
		// Fill widgets only. GridSection Save/Cancel owns the UCI transaction.
		section.children.forEach(function(item) {
			if (Object.prototype.hasOwnProperty.call(parsed.values, item.option)) {
				var widget = item.getUIElement(sectionId);
				if (widget) widget.setValue(parsed.values[item.option]);
			}
		});
		section.map.checkDepends();
		lockAwgEndpoint(section, sectionId, parsed.values.protocol);
		section.children.forEach(function(item) { item.triggerValidation(sectionId); });
		input.value = ''; input.removeAttribute('aria-invalid');
		feedback.textContent = [_('Поля заполнены. Проверьте их и сохраните профиль. Соединение автоматически не включается.')].concat(parsed.warnings).join(' ');
	};
	var busy = false;
	var fillAwg = function(value) {
		if (busy) return Promise.resolve();
		busy = true; input.disabled = true;
		feedback.textContent = _('Проверка конфигурации AWG…');
		return importAwg(value).then(function(result) {
			if (!result || !result.ok) { failure(result && result.error || _('Не удалось разобрать AWG. Экспортируйте клиентский файл .conf из Amnezia.')); return; }
			try { apply(result); }
			catch (e) { failure(_('AWG проверен, но заполнить форму не удалось. Закройте её без сохранения, обновите страницу и повторите импорт.')); }
		}, function() {
			// A failed LuCI session/RPC call does not mean the AWG package is missing.
			// Never echo transport exceptions: they may contain the submitted key.
			failure(_('LuCI не удалось вызвать проверку AWG. Выйдите из LuCI и войдите снова, затем повторите импорт. Если ошибка повторяется, перезапустите rpcd по SSH.'));
		})
		.finally(function() { busy = false; input.disabled = false; });
	};
	var fill = function() {
		if (busy) return;
		if (/^\s*vpn:\/\//.test(input.value)) return fillAwg(input.value);
		try { apply(share.parse(input.value)); } catch (e) { failure(e.message); }
	};
	var file = E('input', { 'type': 'file', 'accept': '.conf', 'aria-label': _('Файл конфигурации AWG') });
	file.addEventListener('change', function() {
		if (busy || !file.files || !file.files[0]) return;
		var selected = file.files[0]; file.value = '';
		if (selected.size > 65536) { failure(_('Файл AWG слишком большой: максимум 64 КиБ.')); return; }
		selected.text().then(fillAwg).catch(function() { failure(_('Не удалось прочитать файл AWG.')); });
	});
	input.addEventListener('keydown', function(ev) { if (ev.key === 'Enter') { ev.preventDefault(); fill(); } });
	return E('div', {}, [
		input,
		E('p', { 'id': id + '-help', 'class': 'cbi-value-description' }, _('Вставьте ключ соединения или выберите клиентский файл AWG .conf. AWG проверяется на вашем роутере; импорт не включает соединение.')),
		E('button', { 'type': 'button', 'class': 'cbi-button cbi-button-action', 'click': fill }, _('Заполнить по ключу')),
		E('p', {}, [ E('label', {}, [ _('Файл AWG .conf: '), file ]) ]),
		feedback
	]);
}

// Read widgets from their current map, including the GridSection modal. UCI
// alone still contains the old values while the user is editing a profile.
function profileValues(option, section, key, value) {
	var values = Object.assign({}, uci.get('taran', section));
	option.section.children.forEach(function(item) {
		var current = item.formvalue(section);
		if (current != null) values[item.option] = current;
		else if (values[item.option] == null && item.default != null) values[item.option] = item.default;
	});
	values[key] = value;
	return values;
}
function validateProfile(section, value) {
	// Checkbox validators receive the input's enabled value even when unchecked.
	if (this.option === 'enabled' || this.option === 'tls_insecure') value = this.formvalue(section);
	var errors = validation.profile(profileValues(this, section, this.option, value));
	// The ready checkbox also guards errors on another tab or a hidden field.
	return errors[this.option] || (this.option === 'enabled' && Object.keys(errors).length
		? _('Проверьте параметры профиля: ') + errors[Object.keys(errors)[0]] : true);
}
function profileChoices(section, index, value) {
	this.keylist = []; this.vallist = [];
	validation.choices(uci.sections('taran', 'node'), value).forEach(function(choice) { this.value(choice[0], choice[1]); }, this);
	return form.ListValue.prototype.renderWidget.apply(this, arguments);
}
// The inline selector is virtual. Keep action and node as separate UCI options.
// The prefix avoids collisions with profiles named "direct" or "block".
function targetValues(value) {
	return value && value.startsWith('profile:')
		? { action: 'proxy', node: value.slice(8) }
		: { action: value };
}
function targetField(o) {
	o.modalonly = false; o.editable = true; o.rmempty = false;
	o.load = function(id) {
		var rule = uci.get('taran', id);
		return rule.action === 'proxy' ? 'profile:' + (rule.node || '') : (rule.action || 'direct');
	};
	o.renderWidget = function(id, index, value) {
		this.keylist = []; this.vallist = [];
		this.value('direct', _('Директ')); this.value('block', _('Блокировать'));
		var current = targetValues(value);
		if (current.action === 'proxy' && !current.node) this.value('profile:', _('Выберите профиль'));
		validation.choices(uci.sections('taran', 'node'), current.node).forEach(function(choice) {
			if (choice[0]) this.value('profile:' + choice[0], choice[1]);
		}, this);
		return form.ListValue.prototype.renderWidget.apply(this, arguments);
	};
	o.write = function(id, value) {
		var target = targetValues(value);
		uci.set('taran', id, 'action', target.action);
		if (target.node) uci.set('taran', id, 'node', target.node);
	};
}

function validateRule(section, value) {
	if (this.option === 'enabled') value = this.formvalue(section);
	var current = profileValues(this, section, this.option, value);
	// A table checkbox validates the saved rule. The editor validates both
	// visible lists together, including when one of them was cleared.
	if (this.section.destinationLists) {
		var lists = this.section.destinationLists;
		if (current.domain_list !== lists.domain_list || current.ip_list !== lists.ip_list || !current.category)
			current.kind = 'mixed';
	}
	else if (current._target) Object.assign(current, targetValues(current._target));
	var errors = validation.rule(current, uci.sections('taran', 'node'));
	if (this.option === '_target') return errors.node || errors.action || true;
	return errors[this.option] || (this.option === 'enabled' && Object.keys(errors).length
		? _('Проверьте правило. ') + errors[Object.keys(errors)[0]] : true);
}

// LuCI reloads the parent map after a modal save. Keep pending changes in
// sibling widgets local to the form, without saving or committing them.
function saveModal(modalMap, ev) {
	// LuCI removes its widget registry before detaching the old map. Blur
	// first so cross-field validators still see the complete form.
	if (modalMap.root.contains(document.activeElement)) document.activeElement.blur();
	var pending = [];
	this.map.children.forEach(function(group) {
		group.cfgsections().forEach(function(id) {
			if (id === modalMap.section) return;
			group.children.forEach(function(o) {
				if (o.modalonly || !o.getUIElement(id)) return;
				var value = o.formvalue(id);
				var original = o.cfgvalue(id);
				if (value != null && value !== (original != null ? original : o.default || ''))
					pending.push({ field: o, id: id, value: value });
			});
		});
	});
	var map = this.map;
	return form.GridSection.prototype.handleModalSave.call(this, modalMap, ev).then(function() {
		pending.forEach(function(item) {
			var widget = item.field.getUIElement(item.id);
			if (widget) widget.setValue(item.value);
		});
		if (pending.length) map.checkDepends();
	});
}

function renderList() {
	var frame = form.TextValue.prototype.renderWidget.apply(this, arguments);
	var input = frame.querySelector('textarea'), ip = this.option === 'ip_list';
	var counter = E('small', { 'role': 'status', 'aria-live': 'polite' });
	var toolbar = E('div', { 'class': 'taran-prefixes' });
	input.spellcheck = false;
	input.setAttribute('autocapitalize', 'off');
	input.setAttribute('aria-label', this.title);
	function update() {
		var parsed = validation.entries(input.value, ip);
		counter.textContent = parsed.error || _('Записей ') + parsed.values.length + _(' из 1024');
	}
	// Prefix a pasted selection in bulk or insert a fresh line at the caret.
	(ip ? ['geoip:'] : ['domain:', 'full:', 'geosite:', 'keyword:']).forEach(function(prefix) {
		var button = E('button', {
			'type': 'button', 'class': 'cbi-button cbi-button-neutral',
			'disabled': input.disabled || null,
			'title': _('Добавить префикс к выделенным записям или вставить новую строку')
		}, [prefix]);
		button.addEventListener('click', function() {
			var start = input.selectionStart, end = input.selectionEnd;
			var selected = input.value.slice(start, end);
			if (selected) {
				var replacement = selected.replace(/^[ \t]*#.*$|[^\s,;]+/gm, function(token) {
					return token.includes(':') || token.includes('#') ? token : prefix + token;
				});
				input.setRangeText(replacement, start, end, 'select');
			}
			else {
				var at = input.value.indexOf('\n', start);
				if (at < 0) at = input.value.length;
				var newline = at && input.value[at - 1] !== '\n' ? '\n' : '';
				input.setRangeText(newline + prefix, at, at, 'end');
			}
			input.focus();
			input.dispatchEvent(new Event('input', { bubbles: true }));
			input.dispatchEvent(new Event('change', { bubbles: true }));
		});
		toolbar.appendChild(button);
	});
	toolbar.appendChild(counter);
	frame.appendChild(toolbar);
	input.addEventListener('input', update);
	update();
	return frame;
}

function ruleSummary(id, ip) {
	var lists = validation.ruleLists(uci.get('taran', id));
	var parsed = validation.entries(ip ? lists.ip_list : lists.domain_list, ip);
	if (parsed.error) return _('Проверьте список');
	var items = parsed.values, preview = items.slice(0, 2).join(', ');
	if (preview.length > 54) preview = preview.slice(0, 53) + '…';
	return E('span', { 'class': 'taran-preview' }, [(preview || '—') + (items.length > 2 ? ' (+' + (items.length - 2) + ')' : '')]);
}

function editRule(modal, id) {
	var original = uci.get('taran', id), lists = validation.ruleLists(original);
	modal.destinationLists = lists;
	var target = targetValues(this.formvalue(id, '_target'));
	if (target.action && target.action !== original.action) {
		modal.getOption('action').load = function() { return target.action; };
		modal.getOption('action').forcewrite = true;
	}
	if (target.action === 'proxy' && target.node !== original.node) {
		modal.getOption('node').load = function() { return target.node; };
		modal.getOption('node').forcewrite = true;
	}
	// An inline checkbox may have been toggled before the modal was opened.
	var toggle = this.getOption('enabled');
	if (toggle.getUIElement(id))
		modal.getOption('enabled').load = function() { return toggle.formvalue(id); };

	function list(key, title, placeholder, help) {
		var o = modal.option(form.TextValue, key, title);
		o.placeholder = placeholder; o.rows = 7; o.monospace = true; o.wrap = false;
		o.description = help; o.rmempty = true;
		o.load = function() { return lists[key]; };
		o.renderWidget = renderList;
		o.validate = validateRule;
		// Both fields form one destination expression, stored after validation.
		o.write = o.remove = function() {};
	}
	list('domain_list', _('Домены и GeoSite'), 'domain:example.org\nfull:api.example.org\ngeosite:openai',
		_('domain: включает поддомены, full: задаёт точное имя. Без префикса или с keyword: ищется фрагмент имени. Для категорий выделите список и нажмите «geosite:».'));
	list('ip_list', _('IP и GeoIP'), '192.0.2.1\n2001:db8::/32\ngeoip:ru',
		_('IPv4, IPv6, сети CIDR и страны. Выделите коды стран и нажмите «geoip:». IP не влияет на выбор DNS.'));
	var parse = modal.parse;
	modal.parse = function() {
		var d = this.formvalue(id, 'domain_list'), p = this.formvalue(id, 'ip_list');
		if (this.children.some(function(o) { return o.isActive(id) && !o.isValid(id); }))
			return Promise.reject(new Error(_('Проверьте поля правила.')));
		return parse.call(this).then(function() {
			if ((original.category != null || original.kind === 'mixed') &&
				d === lists.domain_list && p === lists.ip_list) return;
			var saved = validation.ruleStorage(d, p);
			['kind', 'category', 'domain_list', 'ip_list'].forEach(function(key) {
				if (saved[key]) uci.set('taran', id, key, saved[key]);
				else uci.unset('taran', id, key);
			});
		});
	};
}

return view.extend({
	load: function() {
		if (!document.getElementById('taran-settings-css'))
			document.head.appendChild(E('link', { id: 'taran-settings-css', rel: 'stylesheet', href: L.resource('taran/settings.css') }));
		return uci.load('taran');
	},
	handleSaveApply: function(ev) {
		return control.saveApply(this.handleSave.bind(this, ev));
	},
	addFooter: function() { return control.footer(this, !this.map || this.map.readonly); },
	render: function() {
		var m = new form.Map('taran', _('Taran'),
			_('Изменения вступают в силу после «Сохранить и применить». Применяются только настройки Taran.'));
		m.tabbed = true;
		this.map = m;
		var s = m.section(form.NamedSection, 'global', 'taran', _('Основные настройки'));
		s.addremove = false;
		s.tab('connection', _('Основное'));
		s.tab('dns', _('DNS'));
		s.tab('network', _('Сеть'));
		var o = s.taboption('connection', form.Flag, 'enabled', _('Включить Taran'));
		o.default = '0'; o.rmempty = false;
		o.description = _('При первой установке Taran выключен. Перед подключением отключите Passwall2 и другие VPN. При обновлении через установщик 0.6.1 включённый Taran подключается снова.');
		o = s.taboption('connection', form.DummyValue, '_runtime', _('Состояние подключения'));
		o.renderWidget = function() { return control.renderStatus(); };
		o.write = function() {}; o.remove = function() {};
		o = s.taboption('connection', form.Flag, 'autostart', _('Подключаться после перезагрузки'));
		o.default = '0'; o.rmempty = false;
		o.description = _('Чтобы подключаться после перезагрузки роутера, включите и Taran, и эту настройку. Для возобновления подключения сразу после обновления автозапуск не требуется.');
		o = s.taboption('connection', form.ListValue, 'routing_mode', _('Режим маршрутизации'));
		o.value('global', _('Весь LAN через профиль')); o.value('rules', _('По правилам'));
		o.default = 'global'; o.rmempty = false;
		o = s.taboption('connection', form.ListValue, 'default_action', _('Если ни одно правило не подошло'));
		o.value('proxy', _('Профиль по умолчанию')); o.value('direct', _('Директ')); o.value('block', _('Блокировать'));
		o.default = 'proxy'; o.rmempty = false; o.depends('routing_mode', 'rules'); o.retain = true;
		o = s.taboption('connection', form.ListValue, 'active_node', _('Профиль по умолчанию'));
		o.depends({ routing_mode: 'global' }); o.depends({ routing_mode: 'rules', default_action: 'proxy' });
		o.renderWidget = profileChoices; o.retain = true;
		o.validate = function(section, value) {
			return validation.active(this.section.formvalue(section, 'enabled'), value, uci.sections('taran', 'node'));
		};
		o.description = _('Черновик можно редактировать, но для подключения нужна отметка «Готов к выбору».');
		o = s.taboption('connection', form.ListValue, 'failure_policy', _('Если процесс VPN остановится'));
		o.value('direct', _('Вернуть прямой доступ'));
		o.value('block', _('Блокировать Интернет')); o.default = 'direct'; o.rmempty = false;
		o.description = _('Блокировка защищает LAN при остановке процесса VPN. Доступность сервера автоматически не проверяется. На время обновления или при выключении Taran блокировка снимается, возможен прямой выход через провайдера.');
		o = s.taboption('network', form.Value, 'lan_device', _('Устройство LAN'));
		o.default = 'br-lan'; o.rmempty = false;
		o.validate = function(section, value) { return validation.device(value); };
		o.description = _('Обычно br-lan. Для смены устройства сначала отключите Taran. Гостевые сети и другие VLAN в этот выбор не входят.');
		o = s.taboption('network', form.ListValue, 'ipv6_policy', _('IPv6 для LAN'));
		o.value('block', _('Блокировать IPv6')); o.value('tunnel', _('Направлять через туннель'));
		o.default = 'block'; o.rmempty = false;
		o.description = _('Для IPv6 через профиль нужна поддержка на VPN-сервере. В режиме правил директ использует обычный IPv6 роутера.');
		o = s.taboption('dns', form.Value, 'dns_server', _('DNS для LAN'));
		o.default = '9.9.9.9'; o.datatype = 'ip4addr'; o.rmempty = false;
		o.description = _('IPv4-адрес DNS. Домены и GeoSite выбирают путь DNS по действию правила. IP и GeoIP на выбор DNS не влияют. Локальные имена .lan пока не поддержаны.');
		o = s.taboption('dns', form.Value, 'bootstrap_dns', _('DNS для поиска VPN-сервера'));
		o.default = '1.1.1.1'; o.datatype = 'ip4addr'; o.rmempty = false;
		o.description = _('IPv4-адрес DNS. Используется напрямую через WAN только для определения адреса сервера подключения.');
		o = s.taboption('network', form.Value, 'tun_mtu', _('MTU туннеля'));
		o.default = '1400'; o.datatype = 'range(1280,9000)'; o.rmempty = false;

		s = m.section(form.GridSection, 'node', _('Список узлов'), _('Добавьте VLESS, Hysteria2 или AmneziaWG. Для AWG выберите клиентский файл .conf или вставьте vpn://. Незавершённый профиль можно сохранить как черновик.'));
		s.anonymous = true; s.addremove = true; s.nodescriptions = true;
		s.handleModalSave = saveModal;
		s.addbtntitle = _('Добавить профиль'); s.modaltitle = _('Параметры профиля');
		s.tab('server', _('Сервер'));
		s.tab('tls', _('TLS / REALITY'));
		s.tab('transport', _('Транспорт и скорость'));
		s.addModalOptions = function(modal, sectionId) {
			if (this.map.readonly) return;
			var importer = modal.taboption('server', form.DummyValue, '_key_import', _('Ключ подключения'));
			importer.renderWidget = function() { return renderKeyImport(modal, sectionId); };
			// The transient key is never a UCI option, including on form Save.
			importer.write = function() {}; importer.remove = function() {};
			modal.children.unshift(modal.children.pop());
		};
		function field(tab, type, key, label, protocol, inTable) {
			var item = s.taboption(tab, type, key, label);
			item.modalonly = inTable ? null : true; item.rmempty = true; item.validate = validateProfile;
			if (protocol) item.depends('protocol', protocol);
			return item;
		}
		o = field('server', form.Value, 'label', _('Название'), null, true);
		o.placeholder = _('Например, основной VLESS');
		o = field('server', form.Flag, 'enabled', _('Готов к выбору'), null, true);
		o.textvalue = function(id) { return this.cfgvalue(id) === '1' ? _('Готов') : _('Черновик'); };
		o.default = '0'; o.rmempty = false;
		o.description = _('Включите после заполнения параметров на всех вкладках. Для сохранения черновика оставьте выключенным.');
		o = field('server', form.ListValue, 'protocol', _('Протокол'), null, true);
		o.value('vless', 'VLESS'); o.value('hysteria2', 'Hysteria2'); o.value('amneziawg', 'AmneziaWG 3.1'); o.default = 'vless'; o.rmempty = false;
		o.onchange = function(ev, sectionId, value) { lockAwgEndpoint(this.section, sectionId, value); };
		o = field('server', form.Value, 'awg_config', _('Конфигурация AWG'), 'amneziawg'); o.password = true;
		o.description = _('Заполняется при импорте файла или vpn://. Содержит приватный ключ. Для изменения параметров импортируйте обновлённую конфигурацию.');
		o = field('server', form.Value, 'server', _('Сервер'), null, true);
		o.renderWidget = renderEndpoint;
		o.placeholder = 'vpn.example.net'; o.description = _('Имя или IP, без https://, порта и квадратных скобок.');
		o = field('server', form.Value, 'server_port', _('Порт'), null, true); o.placeholder = '443';
		o.renderWidget = renderEndpoint;
		o = field('server', form.Value, 'uuid', _('UUID VLESS'), 'vless'); o.password = true;
		o = field('server', form.Value, 'password', _('Пароль Hysteria2'), 'hysteria2'); o.password = true;
		o.description = _('Если сервер использует userpass, укажите имя:пароль целиком.');
		o = field('tls', form.Value, 'tls_server_name', _('Имя сервера TLS (SNI)'));
		o.depends('protocol', 'vless'); o.depends('protocol', 'hysteria2');
		o.placeholder = 'vpn.example.net'; o.description = _('Возьмите SNI из параметров вашего сервера.');
		o = field('tls', form.ListValue, 'tls_mode', _('Защита TLS'), 'vless');
		o.value('tls', 'TLS'); o.value('reality', 'REALITY'); o.default = 'tls';
		o = field('tls', form.ListValue, 'tls_fingerprint', _('Отпечаток uTLS'), 'vless');
		['chrome', 'firefox', 'safari', 'edge', 'random', 'randomized'].forEach(function(value) { o.value(value, value); });
		o.value('', _('Обычный TLS')); o.default = 'chrome';
		o = field('tls', form.Value, 'reality_public_key', _('Открытый ключ REALITY'));
		o.depends({ protocol: 'vless', tls_mode: 'reality' });
		o.description = _('Public key сервера: 43 символа base64url. Приватный ключ сюда не вводится.');
		o = field('tls', form.Value, 'reality_short_id', _('Short ID REALITY'));
		o.depends({ protocol: 'vless', tls_mode: 'reality' });
		o.description = _('До 16 шестнадцатеричных символов, чётное количество. Пустое значение допустимо, если так настроен сервер.');
		o = field('tls', form.Flag, 'tls_insecure', _('Не проверять сертификат')); o.default = '0'; o.rmempty = false;
		o.depends('protocol', 'vless'); o.depends('protocol', 'hysteria2');
		o.description = _('Только для диагностики собственного сервера. Для REALITY отметка должна быть выключена.');
		o = field('transport', form.ListValue, 'transport', _('Транспорт VLESS'), 'vless');
		o.value('tcp', 'TCP'); o.value('ws', 'WebSocket'); o.default = 'tcp';
		o = field('transport', form.ListValue, 'flow', _('Flow VLESS'), 'vless');
		o.value('', _('Без flow')); o.value('xtls-rprx-vision', 'xtls-rprx-vision');
		o.description = _('Vision поддерживается только с TCP. Для WebSocket выберите «Без flow».');
		o = field('transport', form.Value, 'ws_path', _('Путь WebSocket'));
		o.depends({ protocol: 'vless', transport: 'ws' }); o.default = '/';
		o = field('transport', form.Value, 'ws_host', _('Заголовок Host WebSocket'));
		o.depends({ protocol: 'vless', transport: 'ws' });
		o = field('transport', form.Value, 'obfs_password', _('Пароль обфускации Salamander'), 'hysteria2'); o.password = true;
		o.description = _('Оставьте пустым, если обфускация на сервере выключена.');
		o = field('transport', form.Value, 'up_mbps', _('Отправка, Мбит/с'), 'hysteria2');
		o = field('transport', form.Value, 'down_mbps', _('Приём, Мбит/с'), 'hysteria2');
		o.description = _('Пустые поля скорости используют управление перегрузкой по умолчанию.');
		s = m.section(form.GridSection, 'rule', _('Правила маршрутизации'),
			_('В режиме «По правилам» действует первое совпадение сверху вниз. Перетащите строку за ☰, чтобы изменить приоритет. В одном правиле достаточно любого совпадения из двух списков. До 64 включённых правил и 1024 разных наборов GeoSite и GeoIP.'));
		s.anonymous = true; s.addremove = true; s.sortable = true; s.nodescriptions = true;
		s.addbtntitle = _('Добавить правило'); s.modaltitle = _('Правило маршрутизации');
		s.handleModalSave = saveModal;
		// A header sort would also silently reorder routing priorities.
		s.renderHeaderRows = function() {
			var header = form.GridSection.prototype.renderHeaderRows.call(this);
			header.querySelectorAll('[data-sortable-row]').forEach(function(th) { th.removeAttribute('data-sortable-row'); });
			return header;
		};
		s.addModalOptions = editRule;
		function ruleField(type, key, label) {
			var item = s.option(type, key, label);
			item.modalonly = null; item.validate = validateRule;
			return item;
		}
		o = ruleField(form.Flag, 'enabled', _('Включено'));
		o.default = '0'; o.rmempty = false; o.editable = true;
		o = ruleField(form.Value, 'remarks', _('Название'));
		o.placeholder = _('Например, рабочие сайты');
		o.textvalue = function(id) { return '%h'.format(this.cfgvalue(id) || '—'); };
		o = ruleField(form.DummyValue, '_domains', _('Домены и GeoSite'));
		o.modalonly = false; o.textvalue = function(id) { return ruleSummary(id, false); };
		o = ruleField(form.DummyValue, '_networks', _('IP и GeoIP'));
		o.modalonly = false; o.textvalue = function(id) { return ruleSummary(id, true); };
		targetField(ruleField(form.ListValue, '_target', _('Действие / узел')));
		o = ruleField(form.ListValue, 'action', _('Действие'));
		o.modalonly = true;
		o.value('direct', _('Директ')); o.value('block', _('Блокировать')); o.value('proxy', _('Через профиль'));
		o.default = 'direct'; o.rmempty = false;
		o.description = _('Достаточно одного совпадения из любого списка. Разделяйте записи новой строкой, пробелом, запятой или точкой с запятой. Строки с # в начале пропускаются.');
		o = ruleField(form.ListValue, 'node', _('Профиль соединения'));
		o.modalonly = true; o.depends('action', 'proxy'); o.renderWidget = profileChoices; o.retain = true;
		o.description = _('Подходит готовый профиль VLESS, Hysteria2 или AmneziaWG.');
		return m.render();
	}
});
