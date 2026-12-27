include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-taran
PKG_VERSION:=0.6.1
PKG_RELEASE:=1

LUCI_TITLE:=LuCI interface for Taran
LUCI_DEPENDS:=+luci-base +taran-core
ifeq ($(CONFIG_USE_APK),y)
# FormatDepends reads the entire constraint from the second word.
LUCI_EXTRA_DEPENDS:=taran-core (>=0.6.1-r1)
else
LUCI_EXTRA_DEPENDS:=taran-core (>= 0.6.1-r1)
endif
LUCI_PKGARCH:=all

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
