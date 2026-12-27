include $(TOPDIR)/rules.mk

PKG_NAME:=taran-core
PKG_VERSION:=0.6.1
PKG_RELEASE:=1

include $(INCLUDE_DIR)/package.mk

define Package/taran-core
  SECTION:=net
  CATEGORY:=Network
  SUBMENU:=VPN
  TITLE:=Taran LAN tunnel manager
  PKGARCH:=all
  DEPENDS:=+uci +jshn +rpcd +firewall4 +ip-full +ca-bundle +uclient-fetch
endef

define Package/taran-core/description
  VLESS and Hysteria2 profiles, dedicated sing-box process, LAN TUN and DNS.
  Uses the existing sing-box binary after a version and configuration check.
endef

define Package/taran-core/conffiles
/etc/config/taran
endef

define Build/Compile
endef

ifeq ($(CONFIG_USE_APK),y)
# APK calls default_postinst (including init.d start) before postinst-pkg.
# Refuse a fresh raw APK install over an enabled orphan configuration.
# The bundled installer backs up and disables it before the transaction.
define Package/taran-core/preinst
#!/bin/sh
[ -z "$$IPKG_INSTROOT" ] || exit 0
[ "$$PKG_UPGRADE" != 1 ] || exit 0
[ ! -e /etc/config/taran ] || [ "$$(uci -q get taran.global.enabled)" = 0 ] || exit 1
endef
endif

define Package/taran-core/postinst
#!/bin/sh
[ -z "$$IPKG_INSTROOT" ] || exit 0
# On upgrade default_postinst calls init.d/taran start (not boot). Let it
# honour enabled, independently of the user's boot and failure settings.
[ "$$PKG_UPGRADE" != 1 ] || exit 0
# A fresh install must stay off even with a leftover conffile.
if [ "$$(uci -q get taran.global)" = taran ]; then
	uci set taran.global.enabled=0 || exit 1
	uci set taran.global.autostart=0 || exit 1
	uci set taran.global.failure_policy=direct || exit 1
	uci commit taran || exit 1
fi
ubus call service delete '{"name":"taran"}' >/dev/null 2>&1 || :
/usr/sbin/taran teardown || exit 1
exit 0
endef

define Package/taran-core/prerm
#!/bin/sh
[ -z "$$IPKG_INSTROOT" ] || exit 0
# default_prerm stops procd and service_stopped tears down the tunnel.
# A user-requested "taran stop" would also commit enabled=0 before upgrade.
[ "$$PKG_UPGRADE" != 1 ] || exit 0
/usr/sbin/taran stop >/dev/null 2>&1 || {
	ubus call service delete '{"name":"taran"}' >/dev/null 2>&1 || :
	/usr/sbin/taran teardown || exit 1
}
exit 0
endef

define Package/taran-core/install
	$(INSTALL_DIR) $(1)/etc/config $(1)/etc/init.d
	$(INSTALL_CONF) ./files/etc/config/taran $(1)/etc/config/taran
	$(INSTALL_BIN) ./files/etc/init.d/taran $(1)/etc/init.d/taran
	$(INSTALL_BIN) ./files/etc/init.d/taran-guard $(1)/etc/init.d/taran-guard
	$(INSTALL_DIR) $(1)/usr/sbin $(1)/usr/lib/taran/adapters $(1)/usr/libexec/rpcd
	$(INSTALL_BIN) ./files/usr/sbin/taran $(1)/usr/sbin/taran
	$(INSTALL_DATA) ./files/usr/lib/taran/*.sh $(1)/usr/lib/taran/
	$(INSTALL_DATA) ./files/usr/lib/taran/adapters/*.json $(1)/usr/lib/taran/adapters/
	$(INSTALL_BIN) ./files/usr/libexec/rpcd/taran $(1)/usr/libexec/rpcd/taran
	$(INSTALL_BIN) ./files/usr/libexec/taran-run $(1)/usr/libexec/taran-run
	$(INSTALL_DIR) $(1)/usr/share/nftables.d/chain-pre/forward $(1)/usr/share/nftables.d/chain-pre/input
	$(INSTALL_DATA) ./files/usr/share/nftables.d/chain-pre/forward/*.nft $(1)/usr/share/nftables.d/chain-pre/forward/
	$(INSTALL_DATA) ./files/usr/share/nftables.d/chain-pre/input/*.nft $(1)/usr/share/nftables.d/chain-pre/input/
endef

$(eval $(call BuildPackage,taran-core))
