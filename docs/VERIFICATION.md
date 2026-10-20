# Проверка Taran 0.2.0

## Локальные тесты

`node tests/check.mjs`: набор из 19 проверок.
Проверяются shell/JS/JSON, defaults, включённые и незавершённые профили,
UUID/SNI/REALITY/Vision/пароли, порты и ссылки, JSON-экранирование, отсутствие
секретов в диагностике, версия backend, маршруты DNS в генераторе, фиксированный
RPC/ACL, R6S version drift и регрессия procd reload.
Отдельный тест проверяет START=18 у ранней защиты LAN.

ShellCheck (dash с допустимым для ash local): ошибок уровня warning нет.
Механический UI detector Impeccable: замечаний нет.
Формы VLESS REALITY и Hysteria2, скрытие секретов, сохранение модального
профиля и кнопки страницы состояния проверены визуально в браузере на
**настоящих ресурсах LuCI 24.10** из закреплённого feed. RPC в этом просмотре
заменён тестовыми данными; это не запуск LuCI на R6S.

## Настоящий сетевой стенд

`tests/linux-integration.py` запускается в отдельных **network и mount
namespaces**. Перед изменением сети сценарий проверяет изоляцию от PID 1.
Сети хоста и правила его firewall не меняются. Sysfs перемонтирован только
в приватном mount namespace, чтобы видеть реальные тестовые интерфейсы.

Используются реальные veth LAN/WAN, nftables, iproute2, TUN/gVisor, jshn из
SDK и официальные бинарники sing-box. Тестовые сертификаты и пароли
генерируются в приватной временной папке и удаляются после испытаний.
TLS проверяется с доверием к тестовому CA, без insecure=true.

Проверены следующие серверные/клиентские режимы sing-box 1.14.1:

| Режим | LAN TCP/UDP | DNS UDP/TCP клиента | Сбой и отключение |
| --- | --- | --- | --- |
| VLESS TCP TLS | OK | OK | OK |
| VLESS TCP TLS Vision | OK | OK | OK |
| VLESS WebSocket TLS | OK | OK | OK |
| VLESS TCP REALITY Vision | OK | OK | OK |
| Hysteria2 | OK | OK | OK |
| Hysteria2 Salamander | OK | OK | OK |

Для каждого режима проверяются:
- выход HTTP и UDP с адреса VPN-сервера вместо адреса клиента LAN;
- перехват запросов к постороннему DNS по UDP и TCP;
- блокировка прежнего UDP/DNS conntrack к DNS роутера при переключении;
- блокировка IPv6 при выбранной политике block;
- доступ клиента к HTTP-панели роутера;
- сохранение собственного guard после имитации fw4 reload;
- отсутствие прямого выхода и DNS после завершения backend;
- восстановление прямого доступа только после явного отключения;
- сохранение постороннего экземпляра sing-box.

Дополнительно проверены IPv6 через Hysteria2, DNS AAAA через IPv6,
сохранение рабочей конфигурации при ошибочном UUID, восстановление после
SIGKILL supervisor и повторный старт после сбоя backend.
Ранняя защита проверена без fw4 и без backend: LAN заблокирован,
адрес роутера доступен, явная очистка восстанавливает доступ.

Все итоговые JSON также принимаются `sing-box check` версии 1.13.13.
Сетевые передачи на 1.13.13 отдельно не измерялись.
gRPC не прошёл UDP/DNS сценарий и исключён из поддерживаемых транспортов.

Официальные тестовые архивы проверены по SHA256 из GitHub Release API:
- 1.14.1: `12cb2816b52febb356f6a885b740cc8758c3f30b8ae0ca8edba80f0d2d35343f`
- 1.13.13: `bb99cabf47694625db421ee17898f36cdc1f9c2cb5decf65b12bac8d8437e842`

## Как повторить сетевые испытания

На подготовленной Ubuntu нужны root, unshare/nsenter, nftables, iproute2,
openssl, curl, dnsutils и Python 3. Должны работать отдельные network/mount
namespaces и TUN. Нужен подготовленный SDK в /home/taranbuild/work/taran.

```sh
python3 tests/download-backend.py /home/taranbuild/work/taran/test-backends
sudo unshare -mn python3 tests/linux-integration.py "$PWD" /home/taranbuild/work/taran/test-backends
```

Сценарий скачивания использует только официальный SagerNet/sing-box Release
API и отказывается извлекать бинарник при несовпадении digest.

## SDK и границы доказательства

Три IPK собраны OpenWrt SDK 24.10.2 rockchip/armv8 и прошли verify-ipk.py:
версия, architecture all, зависимости, список файлов, права root/0600/0755,
содержимое JSON и ACL. Секретов пользователя и ELF-бинарников в них нет.

OpenWrt procd на реальном R6S в стенде не запускается: API init/reload
проверяется регрессионными тестами и исходниками rc.common 24.10.2.
Требуется отдельное подтверждение на устройстве:
обновление с 0.1.0, LuCI/RPC, порядок ранней защиты при загрузке,
WAN reconnect, fw4 reload, длительная передача и внешний DNS/IP.
Не проверены скорость, MTU конкретного провайдера и чужие VPN-серверы.
