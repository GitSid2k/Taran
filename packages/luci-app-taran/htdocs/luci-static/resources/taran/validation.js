'use strict';
'require baseclass';

function host(value) {
	return !!value && value.length <= 253 && /^[A-Za-z0-9:][A-Za-z0-9.:-]*$/.test(value);
}
function uint(value, min, max) {
	return /^[0-9]{1,5}$/.test(value) && Number(value) >= min && Number(value) <= max;
}

// Same grammar as taran_rule_entries. Bare domain text follows Passwall 2
// (substring). Legacy unprefixed *categories* never go through that path.
function ipv4(s) {
	var octets = s.split('.');
	return octets.length === 4 && octets.every(function(p) {
		return /^(0|[1-9][0-9]{0,2})$/.test(p) && Number(p) <= 255;
	});
}
function network(s) {
	var parts = s.split('/'), address = parts[0], v6 = address.includes(':');
	if (parts.length > 2 || (parts.length === 2 &&
		(!/^(0|[1-9][0-9]{0,2})$/.test(parts[1]) || Number(parts[1]) > (v6 ? 128 : 32)))) return false;
	if (!v6) return ipv4(address);
	var halves = address.split('::');
	if (halves.length > 2) return false;
	var groups = halves.flatMap(function(half) { return half ? half.split(':') : []; });
	return (halves.length === 2 ? groups.length < 8 : groups.length === 8) &&
		groups.every(function(g) { return /^[a-f0-9]{1,4}$/.test(g); });
}
function domainName(s) {
	return s.length <= 253 && !/^[0-9.]+$/.test(s) && s.split('.').every(function(part) {
		return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part);
	});
}
function listText(value) {
	return Array.isArray(value) ? value.join('\n') : String(value || '');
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
	ruleLists: function(rule) {
		if (rule.kind === 'mixed') return { domain_list: listText(rule.domain_list), ip_list: listText(rule.ip_list) };
		var kind = rule.kind || 'geosite', parsed = this.categories(rule.category, kind);
		// Keep malformed drafts visible for correction. Never reinterpret them
		// as valid domain keywords on a simple enable/disable.
		var text = parsed.error ? listText(rule.category) : parsed.values.map(function(v) { return kind + ':' + v; }).join('\n');
		return { domain_list: kind === 'geoip' ? '' : text, ip_list: kind === 'geoip' ? text : '' };
	},
	entries: function(value, ip) {
		var text = listText(value), entries = [], seen = new Set(), sets = 0;
		if (new Blob([text]).size > 98304) return { error: _('Поле превышает 96 КиБ.') };
		var lines = text.split(/\r\n?|\n/);
		for (var i = 0; i < lines.length; i++) {
			var line = lines[i].replace(/^[ \t]+|[ \t]+$/g, '');
			if (!line || line.startsWith('#')) continue;
			var tokens = line.split(/[ \t,;]+/).filter(Boolean);
			for (var j = 0; j < tokens.length; j++) {
				if (/[^\x21-\x7e]/.test(tokens[j])) return { error: _('Строка ') + (i + 1) + _('. Для международных имён используйте Punycode.') };
				var item = tokens[j].toLowerCase(), prefix = ip ? 'geoip:' : 'geosite:';
				var geo = item.startsWith(prefix), valid;
				if (geo) valid = /^[a-z0-9][a-z0-9@!_-]{0,79}$/.test(item.slice(prefix.length));
				else if (ip) valid = network(item);
				else {
					if (!item.includes(':')) item = 'keyword:' + item;
					valid = /^(domain|full|keyword):/.test(item) && domainName(item.slice(item.indexOf(':') + 1));
				}
				if (!valid) return { error: _('Строка ') + (i + 1) + _(', элемент ') + (j + 1) +
					(ip ? _('. Ожидается IP, сеть CIDR или geoip:имя.') : _('. Ожидается имя без URL, domain:, full:, keyword: или geosite:.')) };
				if (seen.has(item)) continue;
				seen.add(item);
				entries.push(item);
				if (geo) sets++;
				if (entries.length > 1024) return { error: _('Не более 1024 разных записей в поле.') };
			}
		}
		return { values: entries, sets: sets };
	},
	// Keep single-family categories in the old format where possible.
	ruleStorage: function(domains, ips) {
		var d = this.entries(domains, false), p = this.entries(ips, true);
		if (!d.error && !p.error && !/#/.test(domains + ips)) {
			var only = d.values.length ? d : p, kind = d.values.length ? 'geosite' : 'geoip';
			if (only.sets && only.sets === d.values.length + p.values.length)
				return { kind: kind, category: only.values.map(function(t) { return t.slice(kind.length + 1); }).join(' ') };
		}
		return { kind: 'mixed', domain_list: domains, ip_list: ips };
	},
	rule: function(v, profiles) {
		var errors = {};
		if (v.enabled !== '1') return errors;
		if (v.kind === 'mixed') {
			var d = this.entries(v.domain_list, false), p = this.entries(v.ip_list, true);
			if (d.error) errors.domain_list = d.error;
			if (p.error) errors.ip_list = p.error;
			if (!d.error && !p.error) {
				if (!d.values.length && !p.values.length) errors.domain_list = _('Добавьте хотя бы один домен, IP или категорию.');
				if (d.sets + p.sets > 1024) errors.ip_list = _('Всего допускается до 1024 наборов GeoSite и GeoIP.');
			}
		}
		else {
			if (!['geosite', 'geoip'].includes(v.kind || 'geosite')) errors.kind = _('Неизвестный тип правила.');
			var categories = this.categories(v.category, v.kind || 'geosite');
			if (categories.error || !categories.values.length)
				errors.category = categories.error || _('Добавьте хотя бы одну категорию.');
		}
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
		var result = [['', _('Не выбран')]], labels = new Map(), ports = new Map();
		profiles.forEach(function(node) {
			var label = node.label || node['.name'], key = label + ':' + node.server_port;
			labels.set(label, (labels.get(label) || 0) + 1);
			ports.set(key, (ports.get(key) || 0) + 1);
		});
		profiles.forEach(function(node) {
			var label = node.label || node['.name'];
			if (labels.get(label) > 1)
				label += ' · ' + (node.server_port && ports.get(label + ':' + node.server_port) === 1 ? node.server_port : node['.name']);
			result.push([node['.name'], label + (node.enabled === '1' ? '' : _(' (черновик)'))]);
		});
		if (selected && !profiles.some(function(node) { return node['.name'] === selected; }))
			result.push([selected, _('Удалённый профиль — выберите другой')]);
		return result;
	}
});
