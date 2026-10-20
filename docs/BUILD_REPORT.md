# Сборка Taran 0.2.0-r1

Собраны три обновлённых IPK для NanoPi R6S с FriendlyWrt/OpenWrt 24.10.2.
Результат: VLESS и Hysteria2, профили LuCI, отдельный sing-box, LAN TUN,
клиентский DNS и блокировка при сбое.

[Релиз v0.2.0](https://github.com/GitSid2k/Taran/releases/tag/v0.2.0) ·
[Установка](INSTALL.md) · [Проверки](VERIFICATION.md)

| Файл | Размер | Архитектура |
| --- | --- | --- |
| taran-core_0.2.0-r1_all.ipk | 10938 байт | all |
| taran-awg_0.2.0-r1_all.ipk | 1161 байт | all |
| luci-app-taran_0.2.0-r1_all.ipk | 6106 байт | all |

Зависимости core: libc, uci, jshn, rpcd, firewall4, ip-full, ca-bundle.
AWG зависит от core, LuCI — от luci-base и core. Kernel/kmod, sing-box и
бинарники AWG в комплект не входят и автоматически не обновляются.

## Окружение

- Windows, WSL 3.0.3.0, Ubuntu 24.04.5 LTS; пользователь taranbuild.
- SDK OpenWrt 24.10.2 rockchip/armv8, GCC 13.3.0, musl.
- SHA256 SDK: `a5a14d5791989ad552520141e95c11fa54561f567ada9cdc091ec927a5b39f03`.
- Снимок исходников: `637d35b0e76f23f61226c4c4b2803caad3a16d4ecea3c800e92092856b088921`.
- UTC сборки: 2026-10-20T18:52:27Z.
- base: `bb59922007043c0a0813d62b0d9f6e801caff9df`.
- packages: `c7d1a8c1ae976bd0ad94a351d82ee8fbf16a81f0`.
- LuCI: `d6b13f648339273facc07b173546ace459c1cabe`.
- Журнал: build/logs/sdk-build-20261020-215130.log.

Результаты находятся в
artifacts/openwrt-24.10.2-rockchip-armv8/637d35b0e76f23f61226c4c4b2803caad3a16d4ecea3c800e92092856b088921/.

Рядом сохранены конфигурация SDK, refs feeds, lock, SHA256 каждого исходника,
контрольные суммы IPK и аудит. ZIP taran-0.2.0-r1-r6s.zip содержит эти сведения
вместе с INSTALL.md и VERIFICATION.md.

## SHA256

```text
00db10c9b1466d4f99cbd9e41fd0ae436568cb5da608da4a33ed23c8e779bfc3  taran-core_0.2.0-r1_all.ipk
c9ed4f305a2c89170fbe7046b6e34eddfea22d82934dc3996fdb119e749205da  taran-awg_0.2.0-r1_all.ipk
82797b0a5f66995a08afde9ef095a0ac5a0a9112872955e530c2ff28ad693ab8  luci-app-taran_0.2.0-r1_all.ipk
```

## Проверки

19 локальных проверок пройдены. Сетевая матрица на настоящем sing-box 1.14.1
прошла для VLESS TLS TCP, Vision, WebSocket, REALITY Vision, Hysteria2 и
Salamander. Проверены TCP/UDP LAN, DNS UDP/TCP, IPv6, доступ к роутеру,
отказ backend, ошибочное применение, SIGKILL supervisor и очистка после stop.
Ранняя защита испытана без fw4 и backend.

Аудит SDK подтвердил metadata, зависимости, architecture all, ожидаемые
файлы и права, ACL и отключённую конфигурацию по умолчанию.
Конфигурация UCI — 0600, исполняемые точки входа — 0755.
В IPK нет ELF, устройств, ссылок, приватных ключей или реальных профилей.
Контрольные суммы проверены после переноса из Linux.

## Требует проверки на R6S

Обновление 0.1.0 → 0.2.0, реальный procd/rpcd, порядок boot guard на FriendlyWrt,
перезапуск WAN/firewall и длительная работа с вашим VPN-сервером.
Пакеты на роутер в рамках разработки не устанавливались.
Неподтверждённые свойства не обозначаются как успешные испытания устройства.
