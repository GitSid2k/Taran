'use strict';
'require view';
'require rpc';
'require ui';
'require poll';
'require dom';

var callStatus = rpc.declare({ object: 'taran', method: 'status', expect: { '': {} }, reject: true });
var callDoctor = rpc.declare({ object: 'taran', method: 'doctor', expect: { '': {} }, reject: true });
var callValidate = rpc.declare({ object: 'taran', method: 'validate', expect: { '': {} }, reject: true });
var controls = {};
['start', 'stop', 'apply'].forEach(function(method) {
	controls[method] = rpc.declare({ object: 'taran', method: method, expect: { '': {} }, reject: true });
});
var errors = {
	unsupported_sing_box: _('Нужен sing-box версии 1.13.x или 1.14.x с поддержкой gVisor, QUIC и uTLS.'),
	invalid_configuration: _('Исправьте ошибки профиля в настройках.'),
	rule_set_download_failed: _('Не удалось загрузить geosite/geoip. Проверьте категорию, доступ к raw.githubusercontent.com и время роутера. Работающая конфигурация сохранена.'),
	disable_flow_offloading: _('Отключите программное и аппаратное ускорение потоков в настройках брандмауэра.'),
	conflicting_policy_routing: _('Обнаружены другие правила маршрутизации. Отключите PBR или другой VPN перед запуском Taran.'),
	lan_device_missing: _('Устройство LAN не найдено. Проверьте его имя в настройках.'),
	disconnect_before_changing_lan: _('Сначала отключите Taran, затем измените устройство LAN.'),
	sing_box_check_failed: _('sing-box отклонил конфигурацию. Проверьте профиль и возможности установленного sing-box.'),
	tun_missing: _('Устройство TUN недоступно.'),
	backend_start_failed: _('sing-box не запустил TUN. Поведение LAN определяется выбранной настройкой при остановке VPN.'),
	backend_stopped: _('sing-box остановился. Выполняется попытка восстановления; поведение LAN определяется настройкой при остановке VPN.'),
	firewall_failed: _('Не удалось применить правила брандмауэра Taran.'),
	operation_busy: _('Уже выполняется другая операция. Повторите через несколько секунд.')
	,strict_reverse_path_filter: _('В системе включён строгий rp_filter. Проверьте настройки обратной фильтрации перед запуском Taran.')
	,runtime_state_lost: _('Маршруты или правила Taran изменены другой службой. Примените настройки повторно или отключите Taran.')
};
function shown(value) { return value === undefined || value === '' ? '—' : String(value); }
function yesNo(value) { return value ? _('Да') : _('Нет'); }
function row(label, value) { return E('tr', { 'class': 'tr' }, [E('td', { 'class': 'td' }, [label]), E('td', { 'class': 'td' }, [shown(value)])]); }
function summary(status) {
	var states = { stopped: _('Отключено'), starting: _('Запускается'), ready: _('Туннель запущен'), error: _('Ошибка подключения') };
	if (status.preparing || status.apply_queued) return [
		E('h3', {}, [_('Применение настроек…')]),
		E('p', {}, [_('Большой список категорий может загружаться несколько минут. Дождитесь результата.')]),
		E('p', {}, [status.rule_sets_total > 0 ? _('Подготовлено категорий: ') + status.rule_sets_ready + ' / ' + status.rule_sets_total : ''])
	];
	return [
		E('h3', {}, [states[status.state] || _('Состояние неизвестно')]),
		E('p', {}, [errors[status.error_code] || status.error_code || (status.runtime_ready
			? _('Процесс, TUN и маршруты запущены. Проверьте Интернет и DNS на устройстве LAN: запуск ещё не подтверждает доступность сервера.')
			: _('Для подключения сохраните профиль в настройках и нажмите «Подключить».'))]),
		E('p', {}, [_('Блокировка прямого выхода LAN установлена: ') + yesNo(status.lan_guard_installed)])
	];
}
return view.extend({
	load: function() { return Promise.all([callStatus(), callDoctor(), callValidate()]); },
	render: function(data) {
		var status = data[0], doctor = data[1], validation = data[2];
		var state = E('div', { 'aria-live': 'polite' }, summary(status)), buttons = [];
		function action(method) {
			buttons.forEach(function(button) { button.disabled = true; });
			return controls[method]().then(function(result) { dom.content(state, summary(result)); })
				.catch(function(error) { ui.addNotification(null, E('p', {}, [String(error)]), 'error'); })
				.finally(function() { buttons.forEach(function(button) { button.disabled = false; }); });
		}
		[['start', _('Подключить')], ['stop', _('Отключить')], ['apply', _('Применить сохранённые настройки')]].forEach(function(item) {
			buttons.push(E('button', { 'class': 'cbi-button ' + (item[0] === 'start' ? 'cbi-button-apply' : 'cbi-button-action'),
				'type': 'button', 'click': function() { return action(item[0]); } }, [item[1]]));
		});
		poll.add(function() { return callStatus().then(function(result) { dom.content(state, summary(result)); }); }, 3);
		var kernel = doctor.kernel || {}, sing = doctor.sing_box || {};
		return E('div', {}, [
			E('h2', {}, ['Taran']),
			E('p', {}, [E('a', { 'href': L.url('admin', 'services', 'taran', 'settings') }, [_('Настроить подключение и профили')])]),
			state, E('div', { 'class': 'cbi-page-actions' }, buttons),
			E('p', {}, [_('Отключение Taran снимает его маршруты. AmneziaWG работает через отдельный пакет taran-awg без замены ядра. Для автоматического возврата к Passwall2 при обновлении используйте скрипт безопасного обновления.')]),
			E('table', { 'class': 'table' }, [
				row(_('Версия Taran'), status.version), row(_('Профили'), status.node_count),
				row(_('Конфигурация верна'), yesNo(validation.valid)),
				row(_('Версия sing-box'), sing.running_version), row(_('Версия sing-box по opkg'), sing.package),
				row(_('Работающее ядро'), kernel.running), row(_('Ядро по opkg'), kernel.package)
			]),
			E('h3', {}, [_('Ошибки настроек')]),
			(validation.errors || []).length ? E('ul', {}, validation.errors.map(function(error) {
				return E('li', {}, [shown(error.field) + ': ' + shown(error.message)]);
			})) : E('p', {}, [_('Ошибок в сохранённых профилях нет.')]),
			E('h3', {}, [_('Диагностика')]),
			E('ul', {}, (doctor.warnings || []).map(function(message) { return E('li', {}, [String(message)]); }))
		]);
	},
	handleSaveApply: null, handleSave: null, handleReset: null
});
