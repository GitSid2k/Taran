# Архитектура Taran 0.4

## Профили и генерация

UCI /etc/config/taran (0600) — источник настроек. Схема сохраняет номер 1:
старые общие поля совместимы; новые значения имеют defaults. Незавершённый
профиль сохраняется с enabled=0. Включённые профили проходят проверку
протокольных параметров. Доступны VLESS TLS/REALITY TCP/Vision/WS и Hysteria2
с необязательным Salamander. Значения UCI никогда не выполняются как shell.

Генератор sing-box.sh использует jshn, включая экранирование секретов.
Конфигурация содержит outbound каждого готового профиля и direct. Профиль
по умолчанию сохраняет tag proxy, остальные получают node-<UCI id>.
Каждому профилю соответствует DNS server с detour в его outbound.
Direct DNS и bootstrap используют WAN. Router-originated пакеты не направляются
в TUN, поэтому endpoint, загрузки баз и bootstrap не попадают в петлю.

В routing_mode=global весь LAN использует active_node. В routing_mode=rules
секции rule применяются в порядке UCI: kind=geosite|geoip, category, enabled,
action=direct|block|proxy и node для proxy. Не более 64 включённых правил.
default_action=proxy|direct|block задаёт остаточный маршрут; active_node
обязателен лишь для default_action=proxy или global. Новые правила выключены.
Блокировка использует action=reject, устаревшего block outbound нет.

Категории ограничены строчными a-z, цифрами, @!_-; URL и пути произвольно
задать нельзя. Перед применением uclient-fetch по HTTPS скачивает только
недостающие SRS из SagerNet/sing-geosite или sing-geoip в /var/run/taran/rule-sets.
Таймаут запроса 20 секунд, размер ограничен ulimit. sing-box decompile проверяет
файл до атомарного rename; повторные ссылки на один набор дедуплицируются.
Кеш в RAM неизменяем во время работы и сохраняется при stop до перезагрузки.
Автообновление баз и зеркала пока отсутствуют. TLS использует системный
libustream; Taran не принуждает заменять установленный TLS backend.

После DNS hijack выполняются route-options, sniff и resolve, затем пользовательские правила.
udp_disable_domain_unmapping сохраняет исходный IP UDP-пакета: DNS-карта
используется для выбора правила, без повторного резолвинга имени на VPN-сервере.
DNS reverse_mapping связывает адреса с доменами. Geosite отдельно формирует
DNS route/reject в том же порядке среди geosite-правил; GeoIP действует после
резолвинга, DNS для него идёт по default_action. При default_action=block
добавляются завершающие reject и для DNS, и для соединений. Поэтому при
смешении GeoIP/geosite DNS-решение не является доказательством маршрута соединения:
у трафика общий порядок всех правил, у DNS — только доменных.

Перед применением выполняются валидация, preflight версии/сети и
sing-box check. Новый JSON заменяет рабочий файл атомарным rename только
после успеха. Неудачная проверка не заменяет рабочую конфигурацию.
Подготовка сериализована mkdir-lock. LuCI не получает JSON backend.
При успешной подготовке меняется generation-файл в списке procd file:
повторное применение перезапускает instance даже при том же JSON и позволяет
восстановить маршруты, изменённые другой службой.

## Маршруты и firewall

sing-box создаёт taran0 с auto_route=false и стеком gVisor.
Таблица 20260 и правило iif LAN priority 12060 принадлежат Taran.
В режиме block в таблице заранее есть unreachable default; после готовности
TUN добавляется default dev taran0 с меньшей метрикой. В режиме direct
unreachable отсутствует; правила и DNS устанавливаются только после готовности
TUN, а при аварии процесса удаляются. Direct — значение по умолчанию.

Независимая таблица inet taran:
- в режиме block блокирует исходящий из выбранного LAN forward вне taran0;
- блокирует IPv6 либо разрешает его только через TUN;
- перенаправляет клиентские UDP/TCP 53 на DNS listener 1053;
- ограничивает доступ к DNS listener интерфейсом LAN и loopback.

Уже существующие conntrack-соединения к DNS роутера могут обойти новую NAT
запись. Поэтому входящий от LAN TCP/UDP 53, который не был перенаправлен,
отклоняется до fw4: TCP получает reset, UDP — port-unreachable.
Повторный запрос с новым соединением проходит через DNS listener Taran.

В fw4 установлены snippets chain-pre для передачи в/из taran0 и DNS.
При первом старте правила также вставляются в работающие цепочки fw4.
Обычный fw4 reload восстанавливает эти snippets, не удаляя inet taran.
Локальный доступ к адресам роутера обрабатывает local routing table до
policy rule и не попадает в forward-блокировку.

Legacy taran-guard с START=18 оставлен как пустой совместимый stub.
При установке postinst выключает enabled, autostart и переводит failure_policy
в direct даже при сохранении старого conffile. Профили не переписываются.
Основной backend имеет START=95; boot запускает его только при autostart=1
и enabled=1. Без autostart boot сбрасывает enabled и очищает старые правила.

Taran отказывает в запуске при flow offloading, чужих policy rules,
занятых зарезервированных ресурсах или несовместимом backend.
Чужие маршруты, DNS и конфигурация системного sing-box не заменяются.

## Жизненный цикл

procd управляет /usr/libexec/taran-run. Supervisor запускает только свой
sing-box, ждёт TUN, добавляет маршруты и отмечает ready.
TERM завершает собственный дочерний процесс. После сбоя в block защита остаётся,
а в direct сетевые правила удаляются с сохранением JSON для повторной попытки;
procd respawn ограничен пятью быстрыми отказами. Для восстановления после
SIGKILL сохраняется PID backend; перед завершением проверяются cmdline
с путём конфигурации Taran и имя процесса. killall не используется.

reload_service проверяет параметры до открытия транзакции rc_procd.
Это важно: rc.common не открывает её для пользовательского reload_service.
Недопустимый профиль не должен удалять работающий procd instance.

CLI start сохраняет enabled=1; apply применяет сохранённые настройки.
CLI stop сохраняет enabled=0, останавливает instance и убирает собственные
правила и runtime JSON. service_stopped также очищает сетевые ресурсы.
Очистка не зависит от owned/lan-файлов: используются зарезервированные
inet taran, таблица 20260, priority 12060 с lookup 20260 и только собственные
комментарии правил fw4. Чужие таблицы/правила не удаляются. Смена LAN требует stop.

## CLI, RPC и секреты

Чтение: status, doctor, validate. Запись: только фиксированные start, stop,
apply, а также import_awg с текстом профиля без пользовательских команд или путей. ACL разрешает UCI taran и
эти действия; доступа к shell и произвольным файлам нет.
RPC возвращает ошибку в JSON даже при неудачной операции, чтобы LuCI её показал.

Runtime directory /var/run/taran имеет 0700; JSON, PID и журналы создаются
с umask 077. Диагностика не содержит endpoints, UUID, паролей, ключей или
сырого backend log. runtime_ready не является доказательством успешного
доступа в Интернет: AWG ожидает handshake, но connectivity_verified=false
до внешней проверки клиентом.

## AmneziaWG 3.1

Отдельный `/usr/libexec/taran-amneziawg-go` использует официальные Go-пакеты
device/tun/conn. Каждый используемый профиль получает `tawg0..7`, таблицу
`20270..20277`, такой же fwmark и приоритет `12100..12107`. sing-box направляет
outbound через bind_interface/routing_mark. Таблицы содержат unreachable default,
чтобы отсутствие разрешённого маршрута или IPv6-адреса не выпускало трафик в WAN.
Глобальный WAN-маршрут не заменяется. PID/start-time и alias интерфейса
ограничивают очистку ресурсами Taran. [Подробности](AWG_IMPLEMENTATION.md).

## Неподдерживаемое

gRPC, XHTTP, импорт подписок, произвольные домены/CIDR, несколько LAN/VLAN,
проверка доступности удалённого сервера, локальные имена dnsmasq и весь трафик самого роутера.
Распознавание geosite не гарантируется при клиентском DoH, ECH или общем IP
и устаревшей DNS-карте; FakeIP не используется.

## Технические источники

- [sing-box TUN](https://sing-box.sagernet.org/configuration/inbound/tun/)
- [VLESS](https://sing-box.sagernet.org/configuration/outbound/vless/)
- [Hysteria2](https://sing-box.sagernet.org/configuration/outbound/hysteria2/)
- [DNS servers](https://sing-box.sagernet.org/configuration/dns/server/)
- [Rule sets](https://sing-box.sagernet.org/configuration/rule-set/)
- [Rule actions](https://sing-box.sagernet.org/configuration/route/rule_action/)
- [DNS reverse mapping](https://sing-box.sagernet.org/configuration/dns/#reverse_mapping)
- [OpenWrt rc.common](https://github.com/openwrt/openwrt/blob/v24.10.2/package/base-files/files/etc/rc.common)
