include $(TOPDIR)/rules.mk

PKG_NAME:=taran-core
PKG_VERSION:=0.1.0
PKG_RELEASE:=1

include $(INCLUDE_DIR)/package.mk

define Package/taran-core
  SECTION:=net
  CATEGORY:=Network
  SUBMENU:=VPN
  TITLE:=Taran configuration and diagnostics scaffold
  PKGARCH:=all
  DEPENDS:=+uci +jshn +rpcd
endef

define Package/taran-core/description
  Configuration, read-only diagnostics and RPC for Taran.
  This scaffold does not start tunnels or change routing.
endef

define Package/taran-core/conffiles
/etc/config/taran
endef

define Build/Compile
endef

define Package/taran-core/install
	$(INSTALL_DIR) $(1)/etc/config $(1)/etc/init.d
	$(INSTALL_CONF) ./files/etc/config/taran $(1)/etc/config/taran
	$(INSTALL_BIN) ./files/etc/init.d/taran $(1)/etc/init.d/taran
	$(INSTALL_DIR) $(1)/usr/sbin $(1)/usr/lib/taran/adapters $(1)/usr/libexec/rpcd
	$(INSTALL_BIN) ./files/usr/sbin/taran $(1)/usr/sbin/taran
	$(INSTALL_DATA) ./files/usr/lib/taran/*.sh $(1)/usr/lib/taran/
	$(INSTALL_DATA) ./files/usr/lib/taran/adapters/*.json $(1)/usr/lib/taran/adapters/
	$(INSTALL_BIN) ./files/usr/libexec/rpcd/taran $(1)/usr/libexec/rpcd/taran
endef

$(eval $(call BuildPackage,taran-core))
