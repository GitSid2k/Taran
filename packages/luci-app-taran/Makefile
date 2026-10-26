include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-taran
PKG_VERSION:=0.4.1
PKG_RELEASE:=1

LUCI_TITLE:=LuCI interface for Taran
LUCI_DEPENDS:=+luci-base +taran-core
LUCI_EXTRA_DEPENDS:=taran-core (>= 0.4.0-r1)
LUCI_PKGARCH:=all

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
