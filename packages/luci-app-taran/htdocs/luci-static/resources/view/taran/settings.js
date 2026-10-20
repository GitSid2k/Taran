'use strict';
'require view';
'require form';
'require uci';

return view.extend({
	load: function() { return uci.load('taran'); },
	render: function() {
		var m = new form.Map('taran', _('Taran: подключения'),
			_('Создайте и сохраните профиль, затем выберите его и включите Taran. Весь трафик выбранного LAN пойдёт через туннель. При сбое Интернет будет заблокирован до восстановления или явного отключения Taran.'));
		var s = m.section(form.NamedSection, 'global', 'taran', _('Подключение'));
		s.addremove = false;
		var o = s.option(form.Flag, 'enabled', _('Включить Taran'));
		o.default = '0'; o.rmempty = false;
		o.description = _('Сохранить и применить запускает или останавливает подключение. Доступ к панели роутера сохраняется.');
		o = s.option(form.ListValue, 'active_node', _('Активный профиль'));
		o.value('', _('Не выбран'));
		uci.sections('taran', 'node', function(node) { o.value(node['.name'], node.label || node['.name']); });
		o.validate = function(section, value) {
			if (!value) return this.section.formvalue(section, 'enabled') === '1' ? _('Выберите сохранённый профиль.') : true;
			return uci.get('taran', value, '.type') === 'node' && uci.get('taran', value, 'enabled') === '1'
				? true : _('Сначала сохраните профиль с отметкой «Готов к выбору».');
		};
		o = s.option(form.Value, 'lan_device', _('Устройство LAN'));
		o.default = 'br-lan'; o.rmempty = false;
		o.description = _('Обычно br-lan. Для смены устройства сначала отключите Taran. Гостевые сети и другие VLAN в этот выбор не входят.');
		o = s.option(form.ListValue, 'ipv6_policy', _('IPv6 для LAN'));
		o.value('block', _('Блокировать IPv6')); o.value('tunnel', _('Направлять через туннель'));
		o.default = 'block'; o.rmempty = false;
		o = s.option(form.ListValue, 'routing_mode', _('Режим маршрутизации'));
		o.value('global', _('Весь трафик выбранного LAN')); o.default = 'global'; o.rmempty = false;
		o = s.option(form.ListValue, 'failure_policy', _('При потере сервера'));
		o.value('block', _('Блокировать Интернет для LAN')); o.default = 'block'; o.rmempty = false;
		o.description = _('Чтобы вернуть прямой доступ вручную, отключите Taran на странице состояния.');
		o = s.option(form.Value, 'dns_server', _('DNS через туннель'));
		o.default = '9.9.9.9'; o.datatype = 'ip4addr'; o.rmempty = false;
		o.description = _('Запросы DNS от LAN по TCP и UDP перенаправляются сюда через подключение.');
		o = s.option(form.Value, 'bootstrap_dns', _('DNS для поиска сервера'));
		o.default = '1.1.1.1'; o.datatype = 'ip4addr'; o.rmempty = false;
		o.description = _('Используется напрямую через WAN только для имени сервера подключения.');
		o = s.option(form.Value, 'tun_mtu', _('MTU туннеля'));
		o.default = '1400'; o.datatype = 'range(1280,9000)'; o.rmempty = false;
		s = m.section(form.GridSection, 'node', _('Профили'));
		s.anonymous = false; s.addremove = true; s.nodescriptions = true;
		s.addbtntitle = _('Добавить профиль'); s.modaltitle = _('Параметры подключения');
		o = s.option(form.Value, 'label', _('Название')); o.rmempty = true;
		o = s.option(form.Flag, 'enabled', _('Готов к выбору')); o.default = '0'; o.rmempty = false;
		o.description = _('Включите после заполнения параметров. Незавершённый профиль можно сохранить без этой отметки.');
		o = s.option(form.ListValue, 'protocol', _('Протокол'));
		o.value('vless', 'VLESS'); o.value('hysteria2', 'Hysteria2'); o.default = 'vless'; o.rmempty = false;
		o = s.option(form.Value, 'server', _('Сервер')); o.datatype = 'host'; o.placeholder = 'vpn.example.net'; o.rmempty = true;
		o = s.option(form.Value, 'server_port', _('Порт')); o.datatype = 'port'; o.placeholder = '443'; o.rmempty = true;
		o.validate = function(section, value) {
			if (!value) return this.section.formvalue(section, 'enabled') === '1' ? _('Укажите порт сервера.') : true;
			return /^[0-9]{1,5}$/.test(value) && Number(value) >= 1 && Number(value) <= 65535 ? true : _('Порт должен быть от 1 до 65535.');
		};
		function field(type, key, label, protocol) {
			var item = s.option(type, key, label); item.modalonly = true; item.rmempty = true;
			if (protocol) item.depends('protocol', protocol);
			return item;
		}
		o = field(form.Value, 'uuid', _('UUID'), 'vless'); o.password = true;
		o = field(form.ListValue, 'tls_mode', _('Защита TLS'), 'vless');
		o.value('tls', 'TLS'); o.value('reality', 'REALITY'); o.default = 'tls';
		o = field(form.ListValue, 'flow', _('Flow'), 'vless');
		o.value('', _('Без flow')); o.value('xtls-rprx-vision', 'xtls-rprx-vision');
		o = field(form.ListValue, 'transport', _('Транспорт'), 'vless');
		o.value('tcp', 'TCP'); o.value('ws', 'WebSocket'); o.default = 'tcp';
		o = field(form.Value, 'tls_server_name', _('Имя сервера TLS (SNI)'));
		o.datatype = 'host'; o.description = _('Имя из настроек вашего сервера. Проверка сертификата включена по умолчанию.');
		o = field(form.Flag, 'tls_insecure', _('Не проверять сертификат')); o.default = '0';
		o.description = _('Только для диагностики собственного сервера с недоверенным сертификатом.');
		o = field(form.ListValue, 'tls_fingerprint', _('Отпечаток uTLS'), 'vless');
		['chrome', 'firefox', 'safari', 'edge', 'random', 'randomized'].forEach(function(value) { o.value(value, value); });
		o.value('', _('Обычный TLS')); o.default = 'chrome';
		o = field(form.Value, 'reality_public_key', _('Открытый ключ REALITY'));
		o.depends({ protocol: 'vless', tls_mode: 'reality' });
		o = field(form.Value, 'reality_short_id', _('Short ID REALITY'));
		o.depends({ protocol: 'vless', tls_mode: 'reality' });
		o = field(form.Value, 'ws_path', _('Путь WebSocket'));
		o.depends({ protocol: 'vless', transport: 'ws' }); o.default = '/';
		o = field(form.Value, 'ws_host', _('Заголовок Host WebSocket')); o.depends({ protocol: 'vless', transport: 'ws' });
		o = field(form.Value, 'password', _('Пароль Hysteria2'), 'hysteria2'); o.password = true;
		o.description = _('Если сервер использует userpass, укажите имя:пароль целиком.');
		o = field(form.Value, 'obfs_password', _('Пароль обфускации Salamander'), 'hysteria2'); o.password = true;
		o.description = _('Оставьте пустым, если обфускация на сервере выключена.');
		o = field(form.Value, 'up_mbps', _('Отправка, Мбит/с'), 'hysteria2'); o.datatype = 'range(1,65535)';
		o = field(form.Value, 'down_mbps', _('Приём, Мбит/с'), 'hysteria2'); o.datatype = 'range(1,65535)';
		o.description = _('Пустые поля скорости используют управление перегрузкой по умолчанию.');
		return m.render();
	}
});
