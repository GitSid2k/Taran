# Сборка Taran 0.2.1-r1

Собраны три обновлённых IPK для NanoPi R6S с FriendlyWrt/OpenWrt 24.10.2.
Обновлены настройки LuCI: вкладки подключения и сети/DNS, формы профилей,
проверка ввода и создание профиля без технического имени UCI.
Логика sing-box, LAN TUN, DNS и блокировки при сбое осталась от 0.2.0.

[Релиз v0.2.1](https://github.com/GitSid2k/Taran/releases/tag/v0.2.1) ·
[Установка](INSTALL.md) · [Проверки](VERIFICATION.md)

| Файл | Размер | Архитектура |
| --- | --- | --- |
| taran-core_0.2.1-r1_all.ipk | 10940 байт | all |
| taran-awg_0.2.1-r1_all.ipk | 1160 байт | all |
| luci-app-taran_0.2.1-r1_all.ipk | 8140 байт | all |

Зависимости core: libc, uci, jshn, rpcd, firewall4, ip-full, ca-bundle.
AWG зависит от core, LuCI — от luci-base и core. Kernel/kmod, sing-box и
бинарники AWG в комплект не входят и автоматически не обновляются.

## Окружение

- Windows, WSL 3.0.3.0, Ubuntu 24.04.5 LTS; пользователь taranbuild.
- SDK OpenWrt 24.10.2 rockchip/armv8, GCC 13.3.0, musl.
- SHA256 SDK: `a5a14d5791989ad552520141e95c11fa54561f567ada9cdc091ec927a5b39f03`.
- Снимок исходников: `e5cb2a9832efd1872f743311bce0f0efe8ceadb22bffc4a7e5826b9b4e02a591`.
- UTC сборки: 2026-10-20T19:14:47Z.
- base: `bb59922007043c0a0813d62b0d9f6e801caff9df`.
- packages: `c7d1a8c1ae976bd0ad94a351d82ee8fbf16a81f0`.
- LuCI: `d6b13f648339273facc07b173546ace459c1cabe`.
- Журнал: build/logs/sdk-build-20261020-221414.log.

Результаты находятся в
artifacts/openwrt-24.10.2-rockchip-armv8/e5cb2a9832efd1872f743311bce0f0efe8ceadb22bffc4a7e5826b9b4e02a591/.

Рядом сохранены конфигурация SDK, refs feeds, lock, SHA256 каждого исходника,
контрольные суммы IPK и аудит. ZIP taran-0.2.1-r1-r6s.zip содержит эти сведения
вместе с INSTALL.md и VERIFICATION.md.

## SHA256

```text
55bde52bfaa0c4c3a65940a1b6e78102d136d3ccb91ee097a865584b5c81ef19  taran-core_0.2.1-r1_all.ipk
4105dbef6c517d2d90effc7b567be0eac61aeea1ca402f2cacaf294917cc6d64  taran-awg_0.2.1-r1_all.ipk
39cc2d1afa58d2eff20b6062b09f9c8243324a19b2b73794843642bdd0544672  luci-app-taran_0.2.1-r1_all.ipk
```

## Проверки

24 локальные проверки пройдены. В браузере проверены настоящие компоненты
LuCI 24.10.2 с тестовым UCI/RPC: создание и сохранение черновика, параметры
Hysteria2 и VLESS REALITY, проверка обязательных полей и UUID, выбор профиля,
обновление названий и вкладки сети/DNS. Ошибок JavaScript не обнаружено.

Сетевая матрица на sing-box 1.14.1 прошла в версии 0.2.0 для VLESS TLS TCP,
Vision, WebSocket, REALITY Vision, Hysteria2 и Salamander. TCP/UDP LAN,
DNS UDP/TCP, IPv6, отказы и очистка описаны в VERIFICATION.md.
Для изменений интерфейса 0.2.1 сетевые испытания повторно не запускались.

Аудит SDK подтвердил metadata, зависимости, architecture all, ожидаемые
файлы и права, ACL и отключённую конфигурацию по умолчанию.
Конфигурация UCI — 0600, исполняемые точки входа — 0755.
В IPK нет ELF, устройств, ссылок, приватных ключей или реальных профилей.
Контрольные суммы проверены после переноса из Linux.

## Требует проверки на R6S

Обновление до 0.2.1, реальный procd/rpcd, порядок boot guard на FriendlyWrt,
перезапуск WAN/firewall и длительная работа с вашим VPN-сервером.
Пакеты на роутер в рамках разработки не устанавливались.
Неподтверждённые свойства не обозначаются как успешные испытания устройства.
