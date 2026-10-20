# Архитектура Taran 0.2

## Профили и генерация

UCI /etc/config/taran (0600) — источник настроек. Схема сохраняет номер 1:
старые общие поля совместимы; новые значения имеют defaults. Незавершённый
профиль сохраняется с enabled=0. Включённые профили проходят проверку
протокольных параметров. Доступны VLESS TLS/REALITY TCP/Vision/WS и Hysteria2
с необязательным Salamander. Значения UCI никогда не выполняются как shell.

Генератор sing-box.sh использует jshn, включая экранирование секретов.
Конфигурация содержит один proxy outbound; прямого fallback нет.
DNS tunnel-dns использует detour proxy. Отдельный bootstrap resolver
резолвит имя endpoint через WAN. Router-originated пакеты не направляются
в TUN, поэтому endpoint и bootstrap не попадают в петлю.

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
В таблице заранее есть unreachable default; после готовности TUN добавляется
default dev taran0 с меньшей метрикой. При исчезновении интерфейса маршрут
через него удаляет ядро, а unreachable сохраняет блокировку.

Независимая таблица inet taran:
- блокирует исходящий из выбранного LAN forward вне taran0;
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

START=18 у taran-guard создаёт защиту до firewall/network при enabled=1.
Основной backend стартует через procd с START=95. Порядок загрузки требует
проверки на FriendlyWrt; в Linux-стенде проверяются сами правила.

Taran отказывает в запуске при flow offloading, чужих policy rules,
занятых зарезервированных ресурсах или несовместимом backend.
Чужие маршруты, DNS и конфигурация системного sing-box не заменяются.

## Жизненный цикл

procd управляет /usr/libexec/taran-run. Supervisor запускает только свой
sing-box, ждёт TUN, добавляет маршруты и отмечает ready.
TERM завершает собственный дочерний процесс. После сбоя защита остаётся;
procd respawn ограничен пятью быстрыми отказами. Для восстановления после
SIGKILL сохраняется PID backend; перед завершением проверяются cmdline
с путём конфигурации Taran и имя процесса. killall не используется.

reload_service проверяет параметры до открытия транзакции rc_procd.
Это важно: rc.common не открывает её для пользовательского reload_service.
Недопустимый профиль не должен удалять работающий procd instance.

CLI start сохраняет enabled=1; apply применяет сохранённые настройки.
CLI stop сохраняет enabled=0, останавливает instance и убирает собственные
правила и runtime JSON. Обычная остановка backend без отключения Taran
оставляет блокировку. Смена LAN требует явного stop.

## CLI, RPC и секреты

Чтение: status, doctor, validate. Запись: только фиксированные start, stop,
apply без пользовательских команд или путей. ACL разрешает UCI taran и
эти действия; доступа к shell и произвольным файлам нет.
RPC возвращает ошибку в JSON даже при неудачной операции, чтобы LuCI её показал.

Runtime directory /var/run/taran имеет 0700; JSON, PID и журналы создаются
с umask 077. Диагностика не содержит endpoints, UUID, паролей, ключей или
сырого backend log. runtime_ready не является доказательством успешного
handshake: connectivity_verified=false до внешней проверки клиентом.

## Неподдерживаемое

AWG, gRPC, XHTTP, импорт ссылок, доменные правила, несколько LAN/VLAN,
прямой fallback, локальные имена dnsmasq и весь трафик самого роутера.

## Технические источники

- [sing-box TUN](https://sing-box.sagernet.org/configuration/inbound/tun/)
- [VLESS](https://sing-box.sagernet.org/configuration/outbound/vless/)
- [Hysteria2](https://sing-box.sagernet.org/configuration/outbound/hysteria2/)
- [DNS servers](https://sing-box.sagernet.org/configuration/dns/server/)
- [OpenWrt rc.common](https://github.com/openwrt/openwrt/blob/v24.10.2/package/base-files/files/etc/rc.common)
