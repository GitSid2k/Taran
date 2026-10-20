'use strict';
'require view';
'require rpc';

var callStatus = rpc.declare({ object: 'taran', method: 'status', expect: { '': {} }, reject: true });
var callDoctor = rpc.declare({ object: 'taran', method: 'doctor', expect: { '': {} }, reject: true });
var callValidate = rpc.declare({ object: 'taran', method: 'validate', expect: { '': {} }, reject: true });

function shown(value) {
	return value === undefined || value === null || value === '' ? _('Unknown') : String(value);
}

function yesNo(value) {
	return value === true ? _('Yes') : value === false ? _('No') : _('Unknown');
}

function row(label, value) {
	return E('tr', { 'class': 'tr' }, [
		E('td', { 'class': 'td left' }, [ label ]),
		E('td', { 'class': 'td left' }, [ shown(value) ])
	]);
}

return view.extend({
	load: function() {
		// Let LuCI display RPC failures; do not turn unavailable data into success.
		return Promise.all([ callStatus(), callDoctor(), callValidate() ]).then(function(data) {
			if (data.some(function(item) { return item.schema_version !== 1; }))
				throw new Error(_('Invalid Taran diagnostics response.'));
			return data;
		});
	},

	render: function(data) {
		var status = data[0], doctor = data[1], validation = data[2];
		var kernel = doctor.kernel || {}, sing = doctor.sing_box || {};
		var tun = doctor.tun || {}, network = doctor.network || {}, awg = doctor.amneziawg || {};
		var messages = (doctor.warnings || []).concat(validation.warnings || []);
		var errors = validation.errors || [];

		return E('div', {}, [
			E('h2', {}, [ _('Taran') ]),
			E('p', { 'class': 'alert-message warning' }, [
				_('Development scaffold. No tunnel is running. Routing, DNS and traffic blocking are not implemented.')
			]),
			E('table', { 'class': 'table' }, [
				row(_('Version'), status.version),
				row(_('Configuration loaded'), yesNo(status.config_loaded)),
				row(_('Common settings valid'), yesNo(validation.valid)),
				row(_('Profiles'), status.node_count),
				row(_('Running kernel'), kernel.running),
				row(_('Kernel package'), kernel.package),
				row(_('Kernel version mismatch'), yesNo(kernel.mismatch)),
				row(_('sing-box binary'), sing.path),
				row(_('sing-box version'), sing.running_version),
				row(_('sing-box package'), sing.package),
				row(_('sing-box version mismatch'), yesNo(sing.mismatch)),
				row(_('TUN device present'), yesNo(tun.device_present)),
				row(_('TUN driver registered'), yesNo(tun.driver_registered)),
				row(_('nftables'), network.nft_version),
				row(_('dnsmasq'), network.dnsmasq_version),
				row(_('dnsmasq nftset'), yesNo(network.dnsmasq_nftset)),
				row(_('AWG adapter installed'), yesNo(awg.adapter_installed)),
				row(_('amneziawg-go found'), yesNo(awg.go_binary_present)),
				row(_('awg tools found'), yesNo(awg.tools_present)),
				row(_('AWG 3.1 connection verified'), yesNo(awg.protocol_3_1_verified))
			]),
			E('h3', {}, [ _('Configuration errors') ]),
			errors.length ? E('ul', {}, errors.map(function(error) {
				return E('li', {}, [ shown(error.field) + ': ' + shown(error.message) ]);
			})) : E('p', {}, [ _('No common-field errors. Protocol credentials are not checked yet.') ]),
			E('h3', {}, [ _('Diagnostics') ]),
			E('ul', {}, messages.map(function(message) {
				// Render values as text; never insert backend output as HTML.
				return E('li', {}, [ String(message) ]);
			})),
			E('p', {}, [ _('Reload this page after applying settings to refresh diagnostics.') ])
		]);
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
