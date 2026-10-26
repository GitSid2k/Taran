'use strict';
'require baseclass';
'require taran.validation as validation';

// Parse locally, without fetching a subscription or sending the original URI.
// All errors are fixed messages: neither credentials nor query values are echoed.
function fail(message) { throw new Error(message); }
function decode(value) {
	var result;
	try { result = decodeURIComponent(value); }
	catch (e) { fail(_('В ключе повреждено кодирование %XX. Скопируйте ссылку целиком.')); }
	if (/[\x00-\x1f\x7f]/.test(result)) fail(_('Ключ содержит недопустимые управляющие символы.'));
	return result;
}
function flag(value) {
	if (value == null || value === '0' || value === 'false') return '0';
	if (value === '1' || value === 'true') return '1';
	fail(_('Параметр проверки сертификата должен быть 0, 1, false или true.'));
}

return baseclass.extend({
	parse: function(input) {
		if (typeof input !== 'string' || !input.trim()) fail(_('Вставьте ключ подключения.'));
		if (input.length > 16384) fail(_('Ключ слишком длинный: максимум 16 384 символа. Вставьте одну ссылку соединения.'));
		var text = input.trim(), match = /^(vless|hysteria2|hy2):\/\/([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/i.exec(text);
		if (!match) fail(_('Нужна полная ссылка vless://, hysteria2:// или hy2://. UUID, ключ REALITY и ссылка подписки отдельно не подходят.'));
		if (/\s/.test(match[2] + (match[3] || ''))) fail(_('Внутри ссылки есть пробелы или переносы. Скопируйте один ключ целиком.'));
		var protocol = match[1].toLowerCase() === 'vless' ? 'vless' : 'hysteria2';
		var endpoint = /^([^@]+)@(\[[^\]]+\]|[^:/@]+)(?::([^/]+))?\/?$/.exec(match[2]);
		if (!endpoint) fail(_('В ключе нужны реквизиты, адрес сервера и порт; IPv6 указывается в квадратных скобках.'));
		var auth = decode(endpoint[1]), server = endpoint[2], port = endpoint[3];
		if (server[0] === '[') {
			try { new URL('http://' + server + '/'); }
			catch (e) { fail(_('Некорректный IPv6-адрес сервера.')); }
			server = server.slice(1, -1);
		}
		if (port == null && protocol === 'hysteria2') port = '443';
		if (!/^[0-9]{1,5}$/.test(port || '') || Number(port) < 1 || Number(port) > 65535)
			fail(_('Нужен один порт от 1 до 65535. Диапазоны и смена портов пока не поддерживаются.'));
		var params = Object.create(null);
		if (match[3]) match[3].split('&').forEach(function(pair) {
			var index = pair.indexOf('=');
			if (index < 1) fail(_('Параметры ключа должны иметь вид имя=значение.'));
			var key = decode(pair.slice(0, index)), value = decode(pair.slice(index + 1));
			if (Object.prototype.hasOwnProperty.call(params, key)) fail(_('В ключе повторяется параметр. Уберите неоднозначность в исходной ссылке.'));
			params[key] = value;
		});
		var allowed = protocol === 'vless'
			? ['encryption', 'security', 'type', 'sni', 'fp', 'pbk', 'sid', 'flow', 'path', 'host', 'headerType', 'spx', 'allowInsecure', 'insecure']
			: ['sni', 'insecure', 'obfs', 'obfs-password'];
		if ('alpn' in params) fail(_('Ключ задаёт ALPN. Эта версия Taran пока не умеет переносить ALPN; параметры нельзя пропустить.'));
		if ('pinSHA256' in params || 'pcs' in params || 'vcn' in params)
			fail(_('Ключ задаёт закрепление сертификата. Этот способ проверки пока не поддерживается Taran.'));
		if ('ech' in params || 'pqv' in params)
			fail(_('Ключ задаёт ECH или дополнительную проверку REALITY, которые пока не поддерживаются Taran.'));
		if (Object.keys(params).some(function(key) { return !allowed.includes(key); }))
			fail(_('Ключ содержит неподдерживаемые параметры. Используйте совместимую ссылку или ручную настройку профиля.'));
		var label = match[4] ? decode(match[4]).trim() : '';
		if (label.length > 128) fail(_('Название из ключа слишком длинное: максимум 128 символов.'));
		var values = {
			label: label || (protocol === 'vless' ? 'VLESS' : 'Hysteria2') + ' · ' + server,
			enabled: '1', protocol: protocol, server: server, server_port: String(Number(port)),
			tls_server_name: params.sni == null ? server : params.sni, tls_insecure: '0',
			uuid: '', password: '', tls_mode: 'tls', tls_fingerprint: 'chrome',
			reality_public_key: '', reality_short_id: '', transport: 'tcp', flow: '',
			ws_path: '/', ws_host: '', obfs_password: '', up_mbps: '', down_mbps: ''
		}, warnings = [];
		if (protocol === 'vless') {
			if (params.encryption != null && params.encryption !== 'none') fail(_('Поддерживается только VLESS encryption=none.'));
			if (!['tls', 'reality'].includes(params.security)) fail(_('Для VLESS нужен security=tls или security=reality. Соединения без TLS пока не поддерживаются.'));
			values.uuid = auth;
			values.tls_mode = params.security;
			values.transport = params.type || 'tcp';
			if (values.transport === 'raw') values.transport = 'tcp';
			if (!['tcp', 'ws'].includes(values.transport)) fail(_('Поддерживаются TCP и WebSocket. Ключи gRPC, XHTTP и других транспортов пока не поддерживаются.'));
			if (params.headerType && params.headerType !== 'none') fail(_('Маскировка TCP через headerType пока не поддерживается.'));
			values.flow = params.flow || '';
			if (!['', 'xtls-rprx-vision'].includes(values.flow)) fail(_('Поддерживается только flow xtls-rprx-vision или соединение без flow.'));
			values.tls_fingerprint = params.fp == null ? 'chrome' : params.fp;
			if (!['chrome', 'firefox', 'safari', 'edge', 'random', 'randomized'].includes(values.tls_fingerprint)) fail(_('Отпечаток uTLS из ключа не поддерживается.'));
			if ('allowInsecure' in params && 'insecure' in params) fail(_('Ключ задаёт проверку сертификата дважды. Оставьте один параметр.'));
			values.tls_insecure = flag(params.allowInsecure == null ? params.insecure : params.allowInsecure);
			if (values.tls_mode === 'reality') {
				if (values.transport !== 'tcp') fail(_('Для REALITY в Taran используйте TCP.'));
				values.reality_public_key = params.pbk || '';
				values.reality_short_id = params.sid || '';
				if (params.spx) warnings.push(_('Параметр spx не используется sing-box и не переносится.'));
			}
			else if ('pbk' in params || 'sid' in params || 'spx' in params) fail(_('Параметры REALITY требуют security=reality.'));
			if (values.transport === 'ws') {
				values.ws_path = params.path == null ? '/' : params.path;
				values.ws_host = params.host || '';
				if (!values.ws_path.startsWith('/')) fail(_('Путь WebSocket должен начинаться с /.'));
				if (/[?&]ed=/.test(values.ws_path)) fail(_('WebSocket early data пока не поддерживается. Нужен ключ без параметра ed в пути.'));
			}
			else if (params.path || params.host) fail(_('Параметры path и host поддерживаются только для WebSocket.'));
		}
		else {
			values.password = auth;
			values.tls_insecure = flag(params.insecure);
			if (params.obfs != null && params.obfs !== 'salamander') fail(_('Поддерживается только обфускация Salamander.'));
			if (params.obfs === 'salamander' && !params['obfs-password']) fail(_('Для Salamander нужен obfs-password.'));
			if (params['obfs-password'] && params.obfs !== 'salamander') fail(_('Пароль обфускации требует obfs=salamander.'));
			values.obfs_password = params['obfs-password'] || '';
		}
		var errors = validation.profile(values);
		if (Object.keys(errors).length) fail(errors[Object.keys(errors)[0]]);
		if (values.tls_insecure === '1') warnings.push(_('В ключе отключена проверка сертификата. Проверьте настройку TLS перед сохранением.'));
		return { values: values, warnings: warnings };
	}
});
