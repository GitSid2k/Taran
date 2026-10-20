# Установка каркаса Taran на NanoPi R6S

Это инструкция для предыдущей версии 0.1.0. Для текущей версии см.
[установку Taran 0.2.2](INSTALL.md).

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

### Через интерфейс LuCI

Скачать три `.ipk` из [релиза v0.1.0](https://github.com/GitSid2k/Taran/releases/tag/v0.1.0)
или распаковать приложенный к нему ZIP. В разделе «Система → Программное
обеспечение → Загрузить пакет» установить файлы по одному в таком порядке:

1. `taran-core_0.1.0-r1_all.ipk` — дождаться успешной установки.
2. `taran-awg_0.1.0-r1_all.ipk` — дождаться успешной установки.
3. `luci-app-taran_0.1.0-r1_all.ipk` — интерфейс LuCI.

`luci-app-taran` требует установленный `taran-core`. LuCI загружает один файл
как `/tmp/upload.ipk`; остальные файлы на компьютере роутеру недоступны.
В стандартных репозиториях OpenWrt пакета `taran-core` нет, поэтому opkg
не сможет автоматически скачать его при установке интерфейса.

### Через SSH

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

### Если LuCI сообщает, что пакет неизвестен

Сочетание `Unknown package 'luci-app-taran'` и
`cannot find dependency taran-core for luci-app-taran` означает, что сначала
нужно установить `taran-core` из того же релиза, затем повторить установку
`luci-app-taran`. Переименование загруженного файла в `/tmp/upload.ipk`
является штатным поведением LuCI.

Все три пакета релиза имеют `Architecture: all`; эта архитектура есть в списке
`opkg print-architecture` целевого NanoPi R6S. Сопутствующая строка
`incompatible with the architectures configured` сама по себе не доказывает
несовместимость ARM64. Сначала устранить указанную выше ошибку зависимости.
Если ошибка архитектуры остаётся после успешной установки `taran-core`,
сохранить полный вывод opkg и повторно проверить `opkg print-architecture`.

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
