include $(TOPDIR)/rules.mk

PKG_NAME:=taran-core
PKG_VERSION:=0.2.1
PKG_RELEASE:=1

include $(INCLUDE_DIR)/package.mk

define Package/taran-core
  SECTION:=net
  CATEGORY:=Network
  SUBMENU:=VPN
  TITLE:=Taran LAN tunnel manager
  PKGARCH:=all
  DEPENDS:=+uci +jshn +rpcd +firewall4 +ip-full +ca-bundle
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

define Package/taran-core/prerm
#!/bin/sh
[ -n "$$IPKG_INSTROOT" ] || /usr/sbin/taran stop >/dev/null 2>&1 || exit 1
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
