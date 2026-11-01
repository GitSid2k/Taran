'use strict';
'require baseclass';

function host(value) {
	return !!value && value.length <= 253 && /^[A-Za-z0-9:][A-Za-z0-9.:-]*$/.test(value);
}
function uint(value, min, max) {
	return /^[0-9]{1,5}$/.test(value) && Number(value) >= min && Number(value) <= max;
}

return baseclass.extend({
	profile: function(values) {
		var errors = {}, v = Object.assign({ tls_mode: 'tls', transport: 'tcp', tls_fingerprint: 'chrome', tls_insecure: '0' }, values);
		if (!v.label || !v.label.trim()) errors.label = _('Укажите название профиля.');
		if (v.enabled !== '1') return errors;
		if (v.protocol === 'amneziawg') {
			if (!/^taran-awg:[A-Za-z0-9+/]+={0,2}$/.test(v.awg_config || '') || (v.awg_config || '').length > 90000)
				errors.awg_config = _('Импортируйте клиентскую конфигурацию AWG из .conf или vpn://.');
			return errors;
		}
		if (!host(v.server)) errors.server = _('Укажите имя сервера или IP без квадратных скобок и номера порта.');
		if (!uint(v.server_port || '', 1, 65535)) errors.server_port = _('Порт должен быть целым числом от 1 до 65535.');
		if (!host(v.tls_server_name)) errors.tls_server_name = _('Укажите имя сервера TLS (SNI) из параметров подключения.');
		if (v.protocol === 'vless') {
			if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v.uuid || ''))
				errors.uuid = _('UUID должен иметь вид xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx.');
			if (v.flow === 'xtls-rprx-vision' && v.transport !== 'tcp') errors.flow = _('Flow Vision работает только с TCP.');
			if (v.tls_mode === 'reality') {
				if (!v.tls_fingerprint) errors.tls_fingerprint = _('Для REALITY выберите отпечаток uTLS, например chrome.');
				if (!/^[A-Za-z0-9_-]{43}$/.test(v.reality_public_key || '')) errors.reality_public_key = _('Открытый ключ REALITY должен содержать 43 символа base64url.');
				if (!/^(?:[0-9a-f]{2}){0,8}$/i.test(v.reality_short_id || '')) errors.reality_short_id = _('Short ID: чётное число шестнадцатеричных символов, не больше 16.');
				if (v.tls_insecure === '1') errors.tls_insecure = _('Для REALITY проверка должна быть включена.');
			}
			if (v.transport === 'ws' && !(v.ws_path || '/').startsWith('/')) errors.ws_path = _('Путь WebSocket должен начинаться с /.');
		}
		else if (v.protocol === 'hysteria2') {
			if (!v.password || new Blob([v.password]).size > 4096) errors.password = _('Укажите пароль Hysteria2 длиной до 4096 байт.');
			if (new Blob([v.obfs_password || '']).size > 4096) errors.obfs_password = _('Пароль Salamander слишком длинный: максимум 4096 байт.');
			['up_mbps', 'down_mbps'].forEach(function(key) {
				if (v[key] && !uint(v[key], 1, 65535)) errors[key] = _('Укажите целое число от 1 до 65535 или оставьте поле пустым.');
			});
		}
		else errors.protocol = _('Выберите VLESS, Hysteria2 или AmneziaWG.');
		return errors;
	},
	device: function(value) {
		return !!value && value.length <= 15 && /^[A-Za-z0-9_.:-]+$/.test(value) && value !== 'lo' && value !== 'taran0'
			? true : _('Укажите устройство LAN, например br-lan: до 15 символов; lo и taran0 использовать нельзя.');
	},
	categories: function(value, kind) {
		var text = Array.isArray(value) ? value.join('\n') : String(value || '');
		if (text.length > 98304) return { values: [], error: _('Список слишком большой: максимум 96 КиБ.') };
		var values = [], seen = Object.create(null), tokens = text.split(/[\s,;]+/).filter(Boolean);
		for (var i = 0; i < tokens.length; i++) {
			var item = tokens[i].toLowerCase();
			if (item.indexOf(kind + ':') === 0) item = item.slice(kind.length + 1);
			if (!/^[a-z0-9][a-z0-9@!_-]{0,79}$/.test(item))
				return { values: [], error: _('Неверная категория №') + (i + 1) + _('. Укажите имя категории или префикс выбранного типа. Домены, IP-адреса и ссылки сюда не подходят.') };
			if (!seen[item]) { seen[item] = true; values.push(item); }
		}
		if (values.length > 1024) return { values: [], error: _('В одном правиле допускается до 1024 разных категорий.') };
		return { values: values, error: null };
	},
	rule: function(v, profiles) {
		var errors = {};
		if (v.enabled !== '1') return errors;
		if (!['geosite', 'geoip'].includes(v.kind || 'geosite')) errors.kind = _('Выберите geosite или geoip.');
		var categories = this.categories(v.category, v.kind || 'geosite');
		if (categories.error || !categories.values.length)
			errors.category = categories.error || _('Добавьте хотя бы одну категорию: youtube, category-ads-all или ru.');
		if (!['direct', 'block', 'proxy'].includes(v.action || 'direct')) errors.action = _('Выберите действие правила.');
		if (v.action === 'proxy') {
			var result = this.active('1', v.node, profiles);
			if (result !== true) errors.node = result;
		}
		return errors;
	},
	active: function(enabled, selected, profiles) {
		if (!selected) return enabled === '1' ? _('Сначала добавьте готовый профиль и выберите его здесь.') : true;
		var node = profiles.find(function(item) { return item['.name'] === selected; });
		return node && node.enabled === '1' ? true : _('Выберите существующий профиль с отметкой «Готов к выбору».');
	},
	choices: function(profiles, selected) {
		var result = [['', _('Не выбран')]];
		profiles.forEach(function(node) {
			result.push([node['.name'], (node.label || node['.name']) + (node.enabled === '1' ? '' : _(' (черновик)'))]);
		});
		if (selected && !profiles.some(function(node) { return node['.name'] === selected; }))
			result.push([selected, _('Удалённый профиль — выберите другой')]);
		return result;
	}
});
