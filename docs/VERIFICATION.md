# Проверка Taran 0.3.0

## Установка, обновление и загрузка

`node tests/check.mjs`: 27 проверок — валидация, JSON, секреты, RPC/ACL,
версии backend, procd reload, отключённый автозапуск, отсутствие ранней
блокировки, очистка без ownership-файлов и пять проверок форм LuCI.

`tests/procd-lifecycle.py` использует настоящие rc.common/procd.sh/jshn
из закреплённого OpenWrt SDK 24.10.2 с локальными макетами ubus/UCI/backend.
Пять сценариев прошли:

- postinst при свежей установке, последующий start/boot без VPN;
- postinst поверх enabled=1/autostart=1/failure_policy=block: все три настройки
  выключены, профиль сохранён, start не создаёт instance, boot не подключается;
- offline image install не меняет конфигурацию и сетевое состояние хоста;
- одно явное отключение и последующее удаление службы;
- повторное отключение и одно удаление без ошибки Not found.

Это не испытание полного opkg, демона procd или настоящего Passwall2.

```sh
python3 tests/procd-lifecycle.py "$PWD" /home/taranbuild/work/taran/openwrt-sdk-24.10.2-rockchip-armv8_gcc-13.3.0_musl.Linux-x86_64
```

## Сетевой стенд 0.3.0

`tests/linux-integration.py` выполнен под root в отдельных network/mount
namespaces Ubuntu/WSL. Сеть Windows и роутера не менялась.
Используются настоящие nftables/iproute2/jshn, veth LAN/WAN, DNS и sing-box 1.14.1.

| Сценарий | Результат |
| --- | --- |
| Legacy early boot guard без fw4/backend | LAN и панель доступны, блокировки нет |
| VLESS TLS TCP, Vision, WebSocket TLS, REALITY Vision | TCP/UDP LAN и DNS UDP/TCP проходят через VPN |
| Hysteria2 и Salamander | TCP/UDP LAN и DNS UDP/TCP проходят через VPN |
| Режим block: авария backend, IPv6 block, fw4 reload | Обход заблокирован до явного отключения |
| SIGKILL supervisor, повторный старт и неверное применение | Восстановление проходит, неверный UUID не заменяет рабочий JSON |
| IPv6 tunnel и явное отключение | IPv6/AAAA через VPN, после отключения очистка |
| Direct: ошибка запуска backend | LAN остаётся доступен напрямую |
| Direct: рабочий VPN и авария backend | VPN передаёт трафик; затем возвращается обычный LAN и DNS |
| Direct: DNS после аварии | Работают локальный DNS и внешний DNS по UDP/TCP |
| Старые блокирующие nft/rules/routes без owned/lan | Очистка восстанавливает LAN |
| Чужая nft-таблица и policy rule | Сохраняются после очистки Taran |

В direct очищаются сетевые правила, но сохраняется JSON для повторной попытки
procd. Политика обработки аварии хранится в переменной процесса: EXIT trap
может выполняться после выхода из функции и потери её локальных переменных.
Все конфигурации матрицы также прошли sing-box check версии 1.13.13.

```sh
sudo unshare -mn python3 tests/linux-integration.py "$PWD" /home/taranbuild/work/taran/test-backends
```

Тестовые архивы backend получены из официальных GitHub Releases и проверены:

- 1.14.1: `12cb2816b52febb356f6a885b740cc8758c3f30b8ae0ca8edba80f0d2d35343f`.
- 1.13.13: `bb99cabf47694625db421ee17898f36cdc1f9c2cb5decf65b12bac8d8437e842`.

## LuCI и IPK

В браузере с настоящими ресурсами LuCI 24.10 проверены выключенные Taran и
автозапуск, выбранный по умолчанию обычный доступ при остановке VPN, подписи
новых настроек. Ошибок JavaScript нет; UI detector не нашёл замечаний.
Проверки профилей VLESS/Hysteria2, UUID/REALITY/Vision и маскировка секретов
сохраняются от 0.2.1 и покрыты регрессионным набором.

IPK собраны SDK 24.10.2 rockchip/armv8. verify-ipk.py проверяет metadata,
architecture all, права, ACL, ожидаемые файлы, postinst со сбросом трёх флагов,
выключенные defaults и отсутствие вызова bootguard в ранней службе.
Новый LuCI требует taran-core >= 0.3.0-r1. В пакетах нет ELF и реальных ключей.

## Границы доказательства

Ранее пользователь подтвердил установку core 0.2.1 на R6S, затем сообщил
о блокировке после перезагрузки, помехах Passwall2 и сохранении проблемы после
удаления. Команды восстановления предоставлены; их результат не подтверждён.
Версия 0.3.0 на R6S ещё не устанавливалась нами и не подтверждена пользователем.
Нужны проверка установки/перезагрузки с реальным Passwall2, подключение к его
VPN-серверам и проверка удаления на этой FriendlyWrt.

Direct реагирует на остановку процесса, а не на недоступность удалённого сервера
при живом sing-box. В block до запуска/проверки Taran возможен прямой доступ:
режим защиты с первых секунд загрузки намеренно убран. Устойчивая работа после
SIGKILL supervisor зависит от перезапуска procd. Остаточные NAT conntrack-сессии
могут требовать повторного DNS-запроса/нового соединения. Скорость не измерялась.
