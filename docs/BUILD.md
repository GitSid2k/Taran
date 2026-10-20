# Сборка и проверка Taran

## Требования

Сборка выполняется в Linux с OpenWrt SDK/buildroot ветки 24.10 либо совместимым
FriendlyWrt buildroot. Для этой версии нужны только архитектурно независимые
пакеты; SDK обычного OpenWrt не подтверждает совместимость будущих kmod с ядром
FriendlyWrt 6.1.118.

На текущем Windows-компьютере подготовлена Ubuntu 24.04 в WSL 2 под именем
`TaranBuild`. Расположение и зависимости описаны в
[документе окружения](LINUX_ENVIRONMENT.md).

## Сборка в подготовленном окружении

Из PowerShell в каталоге проекта:

```powershell
.\tools\windows\build.ps1
```

Сценарий использует SDK и feeds из `tools/build/sdk.lock.json`, сохраняет
журнал и проверяет готовые архивы. Результаты помещаются в
`artifacts/openwrt-24.10.2-rockchip-armv8/<хеш исходников>/`.
`SHA256SUMS` относится к трём пакетам Taran; дополнительные пакеты зависимостей,
которые может собрать SDK, не включаются в набор для роутера.

## Подключение локального feed

В Linux разместить этот проект, например, в `/work/taran`. В корне SDK добавить
строку в существующий `feeds.conf` (или `feeds.conf.default`, если `feeds.conf`
отсутствует), сохранив штатные feeds:

```text
src-link taran /work/taran/packages
```

Путь должен указывать именно на каталог `packages`.

```sh
./scripts/feeds update -a
./scripts/feeds install -p taran taran-core luci-app-taran taran-awg
make menuconfig
```

Выбрать как модули `taran-core`, `taran-awg` (Network → VPN) и
`luci-app-taran` (LuCI → Applications). Затем:

```sh
make defconfig
make package/taran-core/compile V=s
make package/taran-awg/compile V=s
make package/luci-app-taran/compile V=s
find bin/packages -name '*taran*.ipk'
```

Makefile LuCI подключает `$(TOPDIR)/feeds/luci/luci.mk`: feed `luci` должен
присутствовать. Версии SDK, исходников и контрольные суммы результатов
нужно записать в отчёт сборки перед распространением пакетов.

## Установка после успешной сборки

Передать три `.ipk` на роутер в `/tmp/taran-packages/`. До установки просмотреть
зависимости пакетов. Они не должны включать sing-box, kernel, kmod или AWG-бинарники.
Не запускать `opkg upgrade` и не обходить зависимости.

```sh
opkg install /tmp/taran-packages/taran-core_0.1.0-r1_all.ipk
opkg install /tmp/taran-packages/taran-awg_0.1.0-r1_all.ipk
opkg install /tmp/taran-packages/luci-app-taran_0.1.0-r1_all.ipk
/etc/init.d/rpcd reload
```

Использовать фактические имена файлов из результата сборки, если формат
версии SDK отличается. Перезагрузить страницу LuCI; меню Services → Taran.
Reload rpcd может потребовать повторного входа в LuCI.

```sh
taran status
taran doctor
taran validate
ubus -v list taran
ubus call taran status
ubus call taran validate
```

Для конфигурации по умолчанию ожидается `valid: true`,
`runtime_available: false`, `traffic_active: false`.
`doctor` должен отметить расхождения ядра и sing-box в базе пакетов.
Отсутствие AWG-утилит на этапе каркаса ожидаемо.

Проверить форму LuCI: создать отключённый профиль, сохранить, выбрать его
протокол; при ошибке порта форма должна отказать. Валидация CLI читает
сохранённый UCI, а не несохранённые поля браузера.

## Удаление

```sh
opkg remove luci-app-taran taran-awg taran-core
/etc/init.d/rpcd reload
```

Изменённый UCI — conffile, его сохранение обрабатывается opkg. Не удалять его
вручную без необходимости. Каркас не создаёт правил или туннелей, поэтому
для его удаления не нужно очищать системный firewall.

## Что остаётся проверить

Сборка SDK и аудит архивов выполнены; результат сохранён в
[отчёте сборки](BUILD_REPORT.md). Остаётся проверить реальный запуск rpcd-plugin,
отображение в LuCI и установку/удаление на R6S.
Протоколы пока не реализованы и этим сценарием не проверяются.
