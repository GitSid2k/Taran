include $(TOPDIR)/rules.mk

PKG_NAME:=taran-awg
PKG_VERSION:=0.5.1
PKG_RELEASE:=1
PKG_LICENSE:=MIT BSD-3-Clause

# build-sdk.sh supplies a SHA256-verified Go toolchain. No kernel ABI dependency.
TARAN_GO?=go

include $(INCLUDE_DIR)/package.mk

define Package/taran-awg
  SECTION:=net
  CATEGORY:=Network
  SUBMENU:=VPN
  TITLE:=Taran AmneziaWG 3.1 userspace adapter
  DEPENDS:=@aarch64 +taran-core
endef

define Package/taran-awg/description
  Official amneziawg-go engine with Taran import, lifecycle and routing support.
  Static ARM64 userspace binary; no kernel modules or automatic connection.
endef

define Build/Prepare
	$(INSTALL_DIR) $(PKG_BUILD_DIR)
	$(CP) ./src/. $(PKG_BUILD_DIR)/
endef

define Build/Compile
	cd $(PKG_BUILD_DIR) && CGO_ENABLED=0 GOOS=linux GOARCH=arm64 GOTOOLCHAIN=local \
		$(TARAN_GO) build -mod=readonly -buildvcs=false -trimpath -ldflags='-s -w -buildid=' -o taran-amneziawg-go .
endef

define Package/taran-awg/install
	$(INSTALL_DIR) $(1)/usr/lib/taran/adapters
	$(INSTALL_DATA) ./files/usr/lib/taran/adapters/amneziawg.json $(1)/usr/lib/taran/adapters/
	$(INSTALL_DIR) $(1)/usr/libexec
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/taran-amneziawg-go $(1)/usr/libexec/
	$(INSTALL_DIR) $(1)/usr/share/licenses/taran-awg
	$(INSTALL_DATA) ./files/usr/share/licenses/taran-awg/*.txt $(1)/usr/share/licenses/taran-awg/
endef

define Package/taran-awg/prerm
#!/bin/sh
[ -z "$$IPKG_INSTROOT" ] || exit 0
/usr/sbin/taran stop >/dev/null 2>&1 || exit 1
/usr/libexec/taran-amneziawg-go cleanup
endef

$(eval $(call BuildPackage,taran-awg))
