'use strict';
'require view';
'require form';
'require uci';
'require taran.validation as validation';
'require taran.share as share';

function renderKeyImport(section, sectionId) {
	var id = 'taran-key-' + sectionId;
	var feedback = E('p', { 'id': id + '-feedback', 'role': 'status', 'aria-live': 'polite' });
	var input = E('input', {
		'id': id, 'type': 'password', 'class': 'cbi-input-text', 'maxlength': 16384,
		'autocomplete': 'off', 'spellcheck': 'false', 'autocapitalize': 'off',
		'aria-label': _('Ключ подключения'), 'aria-describedby': id + '-help ' + id + '-feedback',
		'placeholder': 'vless://… / hysteria2://… / hy2://…'
	});
	var fill = function() {
		var parsed;
		try { parsed = share.parse(input.value); }
		catch (e) {
			input.setAttribute('aria-invalid', 'true');
			feedback.textContent = e.message;
			input.focus();
			return;
		}
		// Fill widgets only. GridSection Save/Cancel owns the UCI transaction.
		section.children.forEach(function(item) {
			if (Object.prototype.hasOwnProperty.call(parsed.values, item.option)) {
				var widget = item.getUIElement(sectionId);
				if (widget) widget.setValue(parsed.values[item.option]);
			}
		});
		section.map.checkDepends();
		section.children.forEach(function(item) { item.triggerValidation(sectionId); });
		input.value = ''; input.removeAttribute('aria-invalid');
		feedback.textContent = [_('Поля заполнены. Проверьте их и сохраните профиль. Соединение автоматически не включается.')].concat(parsed.warnings).join(' ');
	};
	input.addEventListener('keydown', function(ev) { if (ev.key === 'Enter') { ev.preventDefault(); fill(); } });
	return E('div', {}, [
		input,
		E('p', { 'id': id + '-help', 'class': 'cbi-value-description' }, _('Вставьте одну ссылку соединения целиком. Для ручной настройки оставьте поле пустым.')),
		E('button', { 'type': 'button', 'class': 'cbi-button cbi-button-action', 'click': fill }, _('Заполнить по ключу')),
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
function validateRule(section, value) {
	if (this.option === 'enabled') value = this.formvalue(section);
	var errors = validation.rule(profileValues(this, section, this.option, value), uci.sections('taran', 'node'));
	return errors[this.option] || (this.option === 'enabled' && Object.keys(errors).length
		? _('Проверьте правило: ') + errors[Object.keys(errors)[0]] : true);
}

return view.extend({
	load: function() { return uci.load('taran'); },
	render: function() {
		var m = new form.Map('taran', _('Настройки Taran'),
			_('Добавьте готовые профили соединений. Для выборочной маршрутизации включите режим «По правилам» и назначьте каждому правилу директ, блокировку или профиль. Затем сохраните настройки и включите Taran.'));
		var s = m.section(form.NamedSection, 'global', 'taran', _('Общие настройки'));
		s.addremove = false;
		s.tab('connection', _('Подключение'));
		s.tab('network', _('Сеть и DNS'));
		var o = s.taboption('connection', form.Flag, 'enabled', _('Включить Taran'));
		o.default = '0'; o.rmempty = false;
		o.description = _('После установки Taran выключен. При включении трафик выбранного LAN обрабатывается Taran; перед запуском отключите Passwall2 и другие VPN.');
		o = s.taboption('connection', form.Flag, 'autostart', _('Подключаться после перезагрузки'));
		o.default = '0'; o.rmempty = false;
		o.description = _('По умолчанию выключено. Подключение при загрузке возможно, только если включены и Taran, и эта отметка. Установка обновления отключает обе настройки.');
		o = s.taboption('connection', form.ListValue, 'routing_mode', _('Режим маршрутизации'));
		o.value('global', _('Весь LAN через профиль')); o.value('rules', _('По правилам geosite / geoip'));
		o.default = 'global'; o.rmempty = false;
		o = s.taboption('connection', form.ListValue, 'default_action', _('Если ни одно правило не подошло'));
		o.value('proxy', _('Профиль по умолчанию')); o.value('direct', _('Директ — обычное подключение')); o.value('block', _('Блокировать'));
		o.default = 'proxy'; o.rmempty = false; o.depends('routing_mode', 'rules');
		o = s.taboption('connection', form.ListValue, 'active_node', _('Профиль по умолчанию'));
		o.depends({ routing_mode: 'global' }); o.depends({ routing_mode: 'rules', default_action: 'proxy' });
		o.renderWidget = profileChoices;
		o.validate = function(section, value) {
			return validation.active(this.section.formvalue(section, 'enabled'), value, uci.sections('taran', 'node'));
		};
		o.description = _('Черновик можно редактировать, но для подключения нужна отметка «Готов к выбору».');
		o = s.taboption('connection', form.ListValue, 'failure_policy', _('Если процесс VPN остановится'));
		o.value('direct', _('Вернуть обычный доступ в Интернет'));
		o.value('block', _('Блокировать Интернет для LAN')); o.default = 'direct'; o.rmempty = false;
		o.description = _('Блокировка включается только по вашему выбору и после проверки конфигурации. Доступность удалённого сервера автоматически не проверяется. Выключение Taran снимает его правила в обоих режимах.');
		o = s.taboption('network', form.Value, 'lan_device', _('Устройство LAN'));
		o.default = 'br-lan'; o.rmempty = false;
		o.validate = function(section, value) { return validation.device(value); };
		o.description = _('Обычно br-lan. Для смены устройства сначала отключите Taran. Гостевые сети и другие VLAN в этот выбор не входят.');
		o = s.taboption('network', form.ListValue, 'ipv6_policy', _('IPv6 для LAN'));
		o.value('block', _('Блокировать IPv6')); o.value('tunnel', _('Направлять через туннель'));
		o.default = 'block'; o.rmempty = false;
		o.description = _('Для IPv6 через профиль нужна поддержка на VPN-сервере. В режиме правил директ использует обычный IPv6 роутера.');
		o = s.taboption('network', form.Value, 'dns_server', _('DNS для LAN'));
		o.default = '9.9.9.9'; o.datatype = 'ip4addr'; o.rmempty = false;
		o.description = _('IPv4-адрес DNS. В режиме правил geosite выбирает путь DNS по своему действию, для geoip используется путь по умолчанию. Локальные имена .lan пока не поддержаны.');
		o = s.taboption('network', form.Value, 'bootstrap_dns', _('DNS для поиска VPN-сервера'));
		o.default = '1.1.1.1'; o.datatype = 'ip4addr'; o.rmempty = false;
		o.description = _('IPv4-адрес DNS. Используется напрямую через WAN только для определения адреса сервера подключения.');
		o = s.taboption('network', form.Value, 'tun_mtu', _('MTU туннеля'));
		o.default = '1400'; o.datatype = 'range(1280,9000)'; o.rmempty = false;

		s = m.section(form.GridSection, 'node', _('Профили'), _('Добавьте VLESS или Hysteria2 по ключу подключения или заполните параметры вручную. Незавершённый профиль можно сохранить как черновик.'));
		s.anonymous = true; s.addremove = true; s.nodescriptions = true;
		s.addbtntitle = _('Добавить профиль'); s.modaltitle = _('Параметры профиля');
		s.tab('server', _('Сервер'));
		s.tab('tls', _('TLS / REALITY'));
		s.tab('transport', _('Транспорт и скорость'));
		s.addModalOptions = function(modal, sectionId) {
			if (this.map.readonly || this.map.addedSection !== sectionId) return;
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
		o.default = '0'; o.rmempty = false;
		o.description = _('Включите после заполнения параметров на всех вкладках. Для сохранения черновика оставьте выключенным.');
		o = field('server', form.ListValue, 'protocol', _('Протокол'), null, true);
		o.value('vless', 'VLESS'); o.value('hysteria2', 'Hysteria2'); o.default = 'vless'; o.rmempty = false;
		o = field('server', form.Value, 'server', _('Сервер'), null, true);
		o.placeholder = 'vpn.example.net'; o.description = _('Имя или IP, без https://, порта и квадратных скобок.');
		o = field('server', form.Value, 'server_port', _('Порт'), null, true); o.placeholder = '443';
		o = field('server', form.Value, 'uuid', _('UUID VLESS'), 'vless'); o.password = true;
		o = field('server', form.Value, 'password', _('Пароль Hysteria2'), 'hysteria2'); o.password = true;
		o.description = _('Если сервер использует userpass, укажите имя:пароль целиком.');
		o = field('tls', form.Value, 'tls_server_name', _('Имя сервера TLS (SNI)'));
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
		s = m.section(form.GridSection, 'rule', _('Правила geosite / geoip'),
			_('Работают в режиме «По правилам», сверху вниз до первого совпадения. Изменяйте порядок строк. Нужные наборы SagerNet загружаются через WAN при применении и хранятся до перезагрузки. Ошибка загрузки сохраняет работающую конфигурацию.'));
		s.anonymous = true; s.addremove = true; s.sortable = true;
		s.addbtntitle = _('Добавить правило');
		s.addModalOptions = function(modal) {
			modal.children.forEach(function(item) {
				if (item.option === 'category') item.description = _('Примеры geosite: youtube, telegram, category-ads-all. Примеры geoip: ru, us. Только имя категории из SagerNet, без префикса.');
				if (item.option === 'node') item.description = _('Выберите любой готовый VLESS или Hysteria2. При удалении профиля замените его во всех включённых правилах.');
			});
		};
		function ruleField(type, key, label) {
			var item = s.option(type, key, label); item.modalonly = null; item.validate = validateRule; return item;
		}
		o = ruleField(form.Flag, 'enabled', _('Включено')); o.default = '0'; o.rmempty = false; o.editable = true;
		o = ruleField(form.ListValue, 'kind', _('Тип'));
		o.value('geosite', _('geosite — домены')); o.value('geoip', _('geoip — IP назначения')); o.default = 'geosite'; o.rmempty = false;
		o = ruleField(form.Value, 'category', _('Категория'));
		o.placeholder = 'youtube'; o.rmempty = true;
		o = ruleField(form.ListValue, 'action', _('Действие'));
		o.value('direct', _('Директ')); o.value('block', _('Блокировать')); o.value('proxy', _('Через профиль'));
		o.default = 'direct'; o.rmempty = false;
		o.textvalue = function(section) {
			var action = this.cfgvalue(section) || 'direct';
			return { direct: _('Директ'), block: _('Блокировать'), proxy: _('Через профиль') }[action] || '%h'.format(action);
		};
		o = ruleField(form.ListValue, 'node', _('Профиль соединения'));
		o.depends('action', 'proxy'); o.renderWidget = profileChoices;
		o.textvalue = function(section) {
			if (uci.get('taran', section, 'action') !== 'proxy') return '—';
			var node = this.cfgvalue(section);
			return '%h'.format(node ? (uci.get('taran', node, 'label') || node) : _('Не выбран'));
		};
		return m.render();
	}
});
