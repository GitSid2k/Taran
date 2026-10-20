# Сборка Taran 0.3.0-r1

Установка/обновление отключают VPN, автоподключение и блокировку при сбое,
сохраняя профили. Legacy ранняя служба больше не создаёт блокировку.
Явное отключение и удаление очищают сетевые ресурсы без ownership-файлов.
В режиме direct авария процесса возвращает обычный LAN и DNS; block —
отдельный выбор пользователя после preflight.

[Релиз v0.3.0](https://github.com/GitSid2k/Taran/releases/tag/v0.3.0) ·
[Установка](INSTALL.md) · [Испытания](VERIFICATION.md)

| Пакет | Размер | Architecture |
| --- | --- | --- |
| taran-core_0.3.0-r1_all.ipk | 11761 байт | all |
| taran-awg_0.3.0-r1_all.ipk | 1160 байт | all |
| luci-app-taran_0.3.0-r1_all.ipk | 8322 байт | all |

Core зависит от libc, uci, jshn, rpcd, firewall4, ip-full, ca-bundle.
LuCI дополнительно требует taran-core >= 0.3.0-r1, поэтому старый backend
не сможет обслуживать новые настройки. Kernel/kmod и sing-box не входят
в комплект и автоматически не обновляются. AWG пока не реализован.

## Окружение и происхождение

- Windows + WSL, Ubuntu 24.04.5 LTS, пользователь сборки taranbuild.
- SDK OpenWrt 24.10.2 rockchip/armv8, GCC 13.3.0, musl.
- SHA256 SDK: a5a14d5791989ad552520141e95c11fa54561f567ada9cdc091ec927a5b39f03.
- Исходники пакетов: 4fdb2dc94ce020a96a933354cdf25ced07272c6725c0e743b1d8b25e36ae32fb.
- BUILD_UTC: 2026-10-20T20:10:20Z.
- base: bb59922007043c0a0813d62b0d9f6e801caff9df.
- packages: c7d1a8c1ae976bd0ad94a351d82ee8fbf16a81f0.
- LuCI: d6b13f648339273facc07b173546ace459c1cabe.
- Журнал: build/logs/sdk-build-20261020-230933.log.

Результаты: artifacts/openwrt-24.10.2-rockchip-armv8/4fdb2dc94ce020a96a933354cdf25ced07272c6725c0e743b1d8b25e36ae32fb/.
Рядом находятся конфигурация SDK, feeds, lock, sources.sha256,
SHA256SUMS, package-audit.json и сведения об окружении.
ZIP taran-0.3.0-r1-r6s.zip содержит их вместе с INSTALL.md,
VERIFICATION.md и этим отчётом.

## Контрольные суммы

```text
41f73b61584fb3498b6c9111b2f58a9764b22493efacc0eac76d563b90cdd78e  luci-app-taran_0.3.0-r1_all.ipk
e70b279c5c34bb403418744e98c50e62c93dd5afb7275031eca429072903bb6c  taran-awg_0.3.0-r1_all.ipk
881543303d6e1649cb42d136ddd9182926068849aa9ff62da560d1ec10e8c244  taran-core_0.3.0-r1_all.ipk
```

## Проверки и ограничения

27 регрессионных проверок пройдены. Пять сценариев реальных rc.common,
procd.sh и jshn из SDK с локальным макетом ubus/UCI/backend прошли:
установка, обновление со старым enabled=1/block, offline install,
повторное отключение и одно удаление. Профили сохраняются, автозапуск выключен.

В network/mount namespaces с настоящим sing-box 1.14.1 прошли VLESS TLS TCP,
Vision, WebSocket, REALITY Vision, Hysteria2/Salamander, DNS UDP/TCP, IPv6,
аварии и повторный запуск. Дополнительно подтверждены отсутствие ранней
блокировки, обычный LAN/DNS после аварии в direct и удаление старого guard
без owned/lan при сохранении посторонних таблиц и policy rules.
JSON также прошёл check на 1.13.13. UI проверен в браузере; ошибок JS нет.

Аудит IPK подтвердил defaults, postinst, зависимости, architecture all,
права root/0600/0755, ожидаемые файлы и ACL. Контрольные суммы переноса и ZIP
проверены отдельно. В пакетах нет ELF, приватных ключей или реальных профилей.

На реальный R6S 0.3.0 не устанавливалась. Пользователь ранее сообщил
о блокировке старой версии; результат предложенной очистки пока не получен.
Реальный Passwall2 в стенде не запускался. Автоматическая проверка доступности
удалённого сервера не реализована: direct срабатывает при остановке процесса.
В block до ручного запуска/проверки Taran возможен обычный прямой доступ.
