# Установка каркаса Taran на NanoPi R6S

Версия 0.1.0-r1 содержит диагностику и интерфейс настроек.
Туннели VLESS, Hysteria2 и AmneziaWG, маршрутизация и блокировка трафика
ещё не реализованы. Установка не является включением VPN.

## Файлы

Используются только три пакета Taran с архитектурой `all`:

- `taran-core_0.1.0-r1_all.ipk`
- `taran-awg_0.1.0-r1_all.ipk`
- `luci-app-taran_0.1.0-r1_all.ipk`

Они содержат скрипты и ресурсы LuCI. Зависимости: имеющиеся на OpenWrt
`libc`, `uci`, `jshn`, `rpcd`, `luci-base` и пакеты Taran.
Пакеты sing-box, kernel, kmod и бинарники AWG в этот набор не входят.

## Установка

Распаковать архив на компьютере и передать три `.ipk` и `SHA256SUMS`
на роутер в `/tmp/taran-packages/`. В SSH выполнить:

```sh
cd /tmp/taran-packages
sha256sum -c SHA256SUMS
```

Продолжать только если все три строки заканчиваются `OK`:

```sh
opkg install ./taran-core_0.1.0-r1_all.ipk ./taran-awg_0.1.0-r1_all.ipk ./luci-app-taran_0.1.0-r1_all.ipk
/etc/init.d/rpcd reload
```

При ошибке зависимости сохранить сообщение opkg; не использовать
`--force-depends` или `opkg upgrade` для её обхода. На целевом R6S сведения
о ядре в opkg отличаются от работающего ядра.

Обновить страницу LuCI, при необходимости войти заново. Открыть
Services → Taran (в русской локализации раздел служб может называться иначе).

## Проверка

```sh
taran status
taran doctor
taran validate
ubus call taran status
ubus call taran validate
```

Для начальной конфигурации ожидаются `valid: true`,
`runtime_available: false`, `traffic_active: false`. Диагностика должна
отметить известные расхождения версий ядра и sing-box. Отсутствие
AWG-бинарников для каркаса допустимо.

В интерфейсе можно создать профиль и сохранить общие поля. Он не будет
подключаться к серверу. Протокольные ключи и пароли пока вводить не нужно.

## Удаление

```sh
opkg remove luci-app-taran taran-awg taran-core
/etc/init.d/rpcd reload
```

Сохранение изменённого `/etc/config/taran` обрабатывает opkg как conffile.
Системные настройки sing-box, DNS и firewall каркас не заменяет.
