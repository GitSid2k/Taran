'use strict';
'require view';
'require form';
'require uci';

return view.extend({
	load: function() {
		return uci.load('taran');
	},

	render: function() {
		var m = new form.Map('taran', _('Taran settings'),
			_('Scaffold only: these settings do not start tunnels or enforce routing, DNS, IPv6 or blocking policies. Protocol credentials will be added with the runtime.'));
		var s = m.section(form.NamedSection, 'global', 'taran', _('General'));
		s.addremove = false;
		var o = s.option(form.ListValue, 'active_node', _('Selected profile'));
		o.value('', _('None'));
		uci.sections('taran', 'node', function(node) {
			o.value(node['.name'], node.label || node['.name']);
		});
		o.validate = function(section, value) {
			if (!value)
				return true;
			return uci.get('taran', value, '.type') === 'node' && uci.get('taran', value, 'enabled') === '1'
				? true : _('Select an enabled, saved profile. Save profiles before selecting them.');
		};

		o = s.option(form.ListValue, 'routing_mode', _('Routing mode'));
		o.value('global', _('All selected traffic'));
		o.value('rules', _('By rules (not implemented)'));
		o.rmempty = false;

		o = s.option(form.ListValue, 'failure_policy', _('When the tunnel fails'));
		o.value('block', _('Block selected traffic'));
		o.value('direct', _('Allow direct access'));
		o.rmempty = false;

		o = s.option(form.ListValue, 'ipv6_policy', _('IPv6 policy'));
		o.value('block', _('Block selected IPv6 traffic'));
		o.value('tunnel', _('Route through the tunnel'));
		o.rmempty = false;

		s = m.section(form.GridSection, 'node', _('Profiles'));
		s.anonymous = false;
		s.addremove = true;
		s.nodescriptions = true;
		s.addbtntitle = _('Add profile');

		o = s.option(form.Value, 'label', _('Name'));
		o.rmempty = true;

		o = s.option(form.Flag, 'enabled', _('Available for selection'));
		o.default = '0';
		o.rmempty = false;

		o = s.option(form.ListValue, 'protocol', _('Protocol'));
		o.value('vless', 'VLESS');
		o.value('hysteria2', 'Hysteria2');
		o.value('amneziawg', 'AmneziaWG 3.1');
		o.default = 'vless';
		o.rmempty = false;

		o = s.option(form.Value, 'server', _('Server'));
		o.datatype = 'host';
		o.placeholder = 'vpn.example.net';
		o.rmempty = true;
		o.validate = function(section, value) {
			var enabled = this.section.formvalue(section, 'enabled');
			if (enabled === '1' && !value)
				return _('An enabled profile needs a server.');
			return !value || /^[a-zA-Z0-9.:-]+$/.test(value)
				? true : _('Use a hostname or an unbracketed IP address.');
		};

		o = s.option(form.Value, 'server_port', _('Port'));
		o.datatype = 'port';
		o.placeholder = '443';
		o.rmempty = true;
		o.validate = function(section, value) {
			var enabled = this.section.formvalue(section, 'enabled');
			if (!value)
				return enabled === '1' ? _('An enabled profile needs a port.') : true;
			return /^[0-9]{1,5}$/.test(value) && Number(value) >= 1 && Number(value) <= 65535
				? true : _('Port must be an integer from 1 to 65535.');
		};

		return m.render();
	}
});
