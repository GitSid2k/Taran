'use strict';
'require baseclass';
'require rpc';
'require ui';
'require poll';
'require dom';

var commit = rpc.declare({ object: 'uci', method: 'commit', params: ['config'], reject: true });
var apply = rpc.declare({ object: 'taran', method: 'apply', expect: { '': {} }, reject: true });
var status = rpc.declare({ object: 'taran', method: 'status', expect: { '': {} }, reject: true });
var pending = null, refresh = null, panel = null;
var errors = {
	invalid_configuration: _('Исправьте ошибки профиля и выбранного подключения.'),
	rule_set_download_failed: _('Не удалось загрузить geosite/geoip. Проверьте категорию, доступ к источнику и время роутера.'),
	disable_flow_offloading: _('Отключите программное и аппаратное ускорение потоков в брандмауэре.'),
	conflicting_policy_routing: _('Отключите другой VPN или PBR перед запуском Taran.'),
	unsupported_sing_box: _('Нужен совместимый sing-box 1.13.x или 1.14.x.'),
	sing_box_check_failed: _('sing-box отклонил настройки. Проверьте профиль.'),
	operation_busy: _('Предыдущее применение ещё выполняется. Дождитесь его завершения.'),
	awg_prepare_failed: _('Не удалось подготовить профиль AmneziaWG.'),
	awg_start_failed: _('AmneziaWG не установил соединение. Проверьте профиль и доступность сервера.'),
	awg_stopped: _('Соединение AmneziaWG остановилось.'),
	backend_start_failed: _('sing-box не запустил туннель.'),
	backend_stopped: _('sing-box остановился. Выполняется попытка восстановления.'),
	disconnect_before_changing_lan: _('Выключите Taran и примените настройки перед сменой устройства LAN.'),
	runtime_state_lost: _('Маршруты Taran изменены другой службой. Примените настройки повторно.')
};

function errorText(code) {
	return errors[code] || _('Не удалось применить подключение. Подробности — на странице состояния Taran.');
}

function showStatus(result) {
	if (!panel) return;
	var title = _('Состояние неизвестно'), message = _('Откройте страницу состояния Taran для диагностики.');
	if (result.preparing) {
		title = _('Подготовка подключения…');
		message = _('Загружаются и проверяются категории. Текущая конфигурация сохраняется до окончания проверки.');
		if (Number.isInteger(result.rule_sets_ready) && Number.isInteger(result.rule_sets_total) && result.rule_sets_total > 0)
			message += ' ' + result.rule_sets_ready + ' / ' + result.rule_sets_total;
	}
	else if (result.error_code) {
		title = _('Ошибка применения'); message = errorText(result.error_code);
	}
	else if (result.state === 'ready') {
		title = _('Туннель запущен'); message = _('Проверьте Интернет и DNS с устройства LAN.');
	}
	else if (result.state === 'starting') {
		title = _('Подключается…'); message = _('Дождитесь запуска туннеля; AmneziaWG может потребоваться до минуты.');
	}
	else if (result.state === 'stopped') {
		title = _('Taran выключен'); message = _('Для подключения включите Taran и нажмите «Сохранить и применить».');
	}
	dom.content(panel, [E('strong', {}, [title]), E('p', {}, [message])]);
}

return baseclass.extend({
	// Commit only this form's configuration, then call the dedicated service.
	// Do not rely on config.change delivery or commit unrelated LuCI drafts.
	saveApply: function(save) {
		if (pending) return pending;
		var phase = 'save', modal = false;
		pending = Promise.resolve().then(save).then(function() {
			phase = 'commit'; modal = true;
			ui.showModal(_('Применение Taran'), [E('p', { 'class': 'spinning' }, [_('Сохраняются настройки и обновляется подключение…')])]);
			return commit('taran');
		}).then(function() {
			phase = 'apply';
			return apply();
		}).then(function(result) {
			if (!result || typeof result.enabled_requested !== 'boolean' ||
				['ready', 'starting', 'stopped', 'error'].indexOf(result.state) < 0) throw new Error('Invalid Taran response');
			showStatus(result);
			if (result.apply_queued) {
				ui.addNotification(null, E('p', {}, [_('Настройки сохранены. Применение запрошено; результат появится в состоянии подключения. Загрузка большого списка категорий может занять несколько минут.')]), 'info');
			}
			else if (result.error_code) {
				ui.addNotification(null, E('p', {}, [_('Настройки сохранены. ') + errorText(result.error_code)]), 'error');
			}
			else {
				ui.addNotification(null, E('p', {}, [result.enabled_requested
					? _('Настройки сохранены. Подключение обновляется; текущее состояние показано в форме.')
					: _('Настройки сохранены. Taran выключен.')]), 'info');
			}
			return result;
		}).catch(function() {
			// RPC exceptions may contain request data; never echo their text.
			var message = phase === 'save' ? _('Настройки не сохранены. Исправьте ошибки формы и повторите.')
				: phase === 'commit' ? _('Не удалось сохранить настройки на роутере. Команда запуска не отправлена.')
				: _('Настройки сохранены, но ответ Taran не получен. Проверьте состояние соединения ниже или войдите в LuCI заново.');
			ui.addNotification(null, E('p', {}, [message]), 'error');
			return null;
		}).finally(function() {
			if (modal) ui.hideModal();
			pending = null;
			// Refresh the global change counter without committing other forms.
			Promise.resolve().then(function() { return ui.changes.init(); }).catch(function() {});
		});
		return pending;
	},
	renderStatus: function() {
		if (refresh) poll.remove(refresh);
		panel = E('div', { 'aria-live': 'polite' }, [_('Получение состояния…')]);
		var current = panel;
		refresh = function() {
			return status().then(function(result) { if (panel === current) showStatus(result); }).catch(function() {
				if (panel === current) dom.content(current, [_('Не удалось получить состояние Taran. Войдите в LuCI заново или откройте страницу диагностики.')]);
			});
		};
		poll.add(refresh, 3);
		refresh();
		return panel;
	},
	footer: function(view, readonly) {
		// A scoped Taran commit has no global network-rollback dropdown.
		return E('div', { 'class': 'cbi-page-actions' }, [
			E('button', { 'type': 'button', 'class': 'cbi-button cbi-button-apply important', 'disabled': readonly || null,
				'click': ui.createHandlerFn(view, 'handleSaveApply') }, [_('Save & Apply')]), ' ',
			E('button', { 'type': 'button', 'class': 'cbi-button cbi-button-save', 'disabled': readonly || null,
				'click': ui.createHandlerFn(view, 'handleSave') }, [_('Save')]), ' ',
			E('button', { 'type': 'button', 'class': 'cbi-button cbi-button-reset', 'disabled': readonly || null,
				'click': ui.createHandlerFn(view, 'handleReset') }, [_('Reset')])
		]);
	}
});
