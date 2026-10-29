include $(TOPDIR)/rules.mk

PKG_NAME:=taran-sing-box
PKG_VERSION:=1.14.1
PKG_RELEASE:=1
PKG_LICENSE:=GPL-3.0-or-later
PKG_SOURCE:=sing-box_1.14.1_openwrt_aarch64_cortex-a53.ipk
PKG_SOURCE_URL:=https://github.com/SagerNet/sing-box/releases/download/v1.14.1/
PKG_HASH:=706e127fe7606be746fc2e245cb396d99768afdd6921509647f2915263b07b77

include $(INCLUDE_DIR)/package.mk

# Preserve the pinned upstream ELF byte-for-byte, including its build metadata.
RSTRIP:=:
STRIP:=:

define Package/taran-sing-box
  SECTION:=net
  CATEGORY:=Network
  SUBMENU:=VPN
  TITLE:=Upstream sing-box runtime for Taran
  DEPENDS:=@aarch64 +ca-bundle
  PROVIDES:=sing-box
  CONFLICTS:=sing-box
endef

define Package/taran-sing-box/description
  Unmodified official sing-box 1.14.1 static musl ARM64 binary.
  No init service, example listener, network configuration or kernel modules.
  Optional on clean routers; keep an existing compatible sing-box instead.
endef

define Build/Prepare
	$(INSTALL_DIR) $(PKG_BUILD_DIR)/upstream
	tar -xzf $(DL_DIR)/$(PKG_SOURCE) -C $(PKG_BUILD_DIR) data.tar.gz
	tar -xzf $(PKG_BUILD_DIR)/data.tar.gz -C $(PKG_BUILD_DIR)/upstream \
		./usr/bin/sing-box ./usr/share/licenses/sing-box/LICENSE
endef

define Build/Compile
endef

define Package/taran-sing-box/install
	$(INSTALL_DIR) $(1)/usr/bin $(1)/usr/share/licenses/taran-sing-box
	$(INSTALL_BIN) $(PKG_BUILD_DIR)/upstream/usr/bin/sing-box $(1)/usr/bin/sing-box
	$(INSTALL_DATA) $(PKG_BUILD_DIR)/upstream/usr/share/licenses/sing-box/LICENSE $(1)/usr/share/licenses/taran-sing-box/LICENSE
	$(INSTALL_DATA) ./files/usr/share/licenses/taran-sing-box/* $(1)/usr/share/licenses/taran-sing-box/
endef

$(eval $(call BuildPackage,taran-sing-box))
