# Сборка Taran 0.2.2-r1

Собраны три обновлённых IPK для NanoPi R6S с FriendlyWrt/OpenWrt 24.10.2.
Исправлено предупреждение service delete (Not found) при обновлении пакета.
Явное отключение оставляет пустую регистрацию procd с триггером UCI;
последующая остановка из стандартного обработчика удаляет службу один раз.
Профили и интерфейс LuCI сохранены от 0.2.1. Правила LAN TUN, DNS и
блокировки при сбое не менялись.

[Релиз v0.2.2](https://github.com/GitSid2k/Taran/releases/tag/v0.2.2) ·
[Установка](INSTALL.md) · [Проверки](VERIFICATION.md)

| Файл | Размер | Архитектура |
| --- | --- | --- |
| taran-core_0.2.2-r1_all.ipk | 11069 байт | all |
| taran-awg_0.2.2-r1_all.ipk | 1165 байт | all |
| luci-app-taran_0.2.2-r1_all.ipk | 8136 байт | all |

Зависимости core: libc, uci, jshn, rpcd, firewall4, ip-full, ca-bundle.
AWG зависит от core, LuCI — от luci-base и core. Kernel/kmod, sing-box и
бинарники AWG в комплект не входят и автоматически не обновляются.

## Окружение

- Windows, WSL 3.0.3.0, Ubuntu 24.04.5 LTS; пользователь taranbuild.
- SDK OpenWrt 24.10.2 rockchip/armv8, GCC 13.3.0, musl.
- SHA256 SDK: `a5a14d5791989ad552520141e95c11fa54561f567ada9cdc091ec927a5b39f03`.
- Снимок исходников: `1399df71bd018ce1d8ac238c733062008d117db941872fb60bd6184ae36c9eef`.
- UTC сборки: 2026-10-20T19:26:17Z.
- base: `bb59922007043c0a0813d62b0d9f6e801caff9df`.
- packages: `c7d1a8c1ae976bd0ad94a351d82ee8fbf16a81f0`.
- LuCI: `d6b13f648339273facc07b173546ace459c1cabe`.
- Журнал: build/logs/sdk-build-20261020-222532.log.

Результаты находятся в
artifacts/openwrt-24.10.2-rockchip-armv8/1399df71bd018ce1d8ac238c733062008d117db941872fb60bd6184ae36c9eef/.

Рядом сохранены конфигурация SDK, refs feeds, lock, SHA256 каждого исходника,
контрольные суммы IPK и аудит. ZIP taran-0.2.2-r1-r6s.zip содержит эти сведения
вместе с INSTALL.md и VERIFICATION.md.

## SHA256

```text
45e53ab924fba1a04120863d5863d3c1817e6bd4fd188adadce768e164ab6272  taran-core_0.2.2-r1_all.ipk
459717d672c77310630557bb5f621988f9e35771c03ece5c9d5c3cb62522dda4  taran-awg_0.2.2-r1_all.ipk
4832f3321e8dbbcbdfe3717ed912cb4590a9497ea9dde4ff321274966b170ced  luci-app-taran_0.2.2-r1_all.ipk
```

## Проверки

26 локальных проверок пройдены. Дополнительно tests/procd-lifecycle.py
проверил настоящие rc.common, procd.sh и jshn из SDK с локальными макетами
ubus/UCI/backend: одно и два отключения, пустой instances, сохранённый UCI
trigger и одно последующее удаление без stderr. Старый код на том же стенде
воспроизводит предупреждение Not found. Полный opkg и демон procd не запускались.

Формы LuCI проверены в браузере при выпуске 0.2.1: создание и сохранение
черновика, параметры Hysteria2/VLESS REALITY, проверка полей и UUID,
выбор профиля, обновление названий, вкладки сети/DNS. В 0.2.2 UI не менялся.

Сетевая матрица на sing-box 1.14.1 прошла в версии 0.2.0 для VLESS TLS TCP,
Vision, WebSocket, REALITY Vision, Hysteria2 и Salamander. TCP/UDP LAN,
DNS UDP/TCP, IPv6, отказы и очистка описаны в VERIFICATION.md.
Для исправления жизненного цикла службы 0.2.2 сетевые испытания повторно не запускались.

Аудит SDK подтвердил metadata, зависимости, architecture all, ожидаемые
файлы и права, ACL и отключённую конфигурацию по умолчанию.
Конфигурация UCI — 0600, исполняемые точки входа — 0755.
В IPK нет ELF, устройств, ссылок, приватных ключей или реальных профилей.
Контрольные суммы проверены после переноса из Linux.

## Требует проверки на R6S

Обновление до 0.2.2, реальный procd/rpcd, порядок boot guard на FriendlyWrt,
перезапуск WAN/firewall и длительная работа с вашим VPN-сервером.
Установка core 0.2.1-r1 на R6S подтверждена пользователем: пакет installed,
state=stopped, runtime_available=true, профилей нет. Версия 0.2.2 на роутере
и реальные подключения VLESS/Hysteria2 ещё не проверены.
Неподтверждённые свойства не обозначаются как успешные испытания устройства.
