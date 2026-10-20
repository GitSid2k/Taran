include $(TOPDIR)/rules.mk

PKG_NAME:=taran-awg
PKG_VERSION:=0.2.2
PKG_RELEASE:=1

include $(INCLUDE_DIR)/package.mk

define Package/taran-awg
  SECTION:=net
  CATEGORY:=Network
  SUBMENU:=VPN
  TITLE:=Taran AmneziaWG adapter scaffold
  PKGARCH:=all
  DEPENDS:=+taran-core
endef

define Package/taran-awg/description
  AmneziaWG 3.1 adapter declaration for Taran.
  Does not install AWG binaries or kernel modules.
endef

define Build/Compile
endef

define Package/taran-awg/install
	$(INSTALL_DIR) $(1)/usr/lib/taran/adapters
	$(INSTALL_DATA) ./files/usr/lib/taran/adapters/amneziawg.json $(1)/usr/lib/taran/adapters/
endef

$(eval $(call BuildPackage,taran-awg))
