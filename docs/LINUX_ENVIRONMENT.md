# Linux окружение Taran

Для сборки создан отдельный дистрибутив **TaranBuild** на Ubuntu 24.04 в
WSL 2. Установлен WSL 3.0.3.0 из официального MSI Microsoft с проверкой
SHA256 и подписи Authenticode. Компонент Windows Virtual Machine Platform
уже был включён; перезагрузка при подготовке не потребовалась.

## Расположение

| Ресурс | Путь |
| --- | --- |
| Диск Ubuntu в Windows | `D:\Projects\Taran\build\wsl\ext4.vhdx` |
| Пользователь сборки | `taranbuild` |
| Рабочий каталог Linux | `/home/taranbuild/work/taran` |
| Исходники из Windows | `/mnt/d/Projects/Taran` |
| Загрузки | `build/downloads/` в проекте |
| Журналы | `build/logs/` в проекте |
| Результаты | `artifacts/openwrt-24.10.2-rockchip-armv8/<хеш исходников>/` |

Каталог `build/wsl` содержит установленную ОС, а не временные файлы сборки.
Не удалять его при очистке build-кеша. SDK и его кеш находятся внутри
Linux в рабочем каталоге, указанном выше.

## Работа из Windows

Войти в оболочку без прав root:

```powershell
wsl -d TaranBuild -u taranbuild
```

Собрать пакеты из PowerShell в каталоге проекта:

```powershell
.\tools\windows\build.ps1
```

Сценарий записывает журнал, проверяет архив SDK, копирует снимок исходников
в файловую систему Linux и выполняет сборку от пользователя `taranbuild`.
После сборки проверяет содержимое IPK и создаёт `SHA256SUMS`,
`package-audit.json`, `sources.sha256`, `sdk.config`, `feeds.conf`,
`sdk.lock.json` и `build-environment.txt`.

## Компоненты окружения

Зависимости устанавливает `tools/build/prepare-ubuntu.sh`: GCC/G++, make,
Git, Python 3, Perl, gettext, ncurses, OpenSSL и другие инструменты SDK.
Для проверки shell добавлены BusyBox и ShellCheck.

Параметры SDK и refs feeds находятся в `tools/build/sdk.lock.json`.
Скачивается SDK 24.10.2 для `rockchip/armv8`, GCC 13.3.0, musl, host Linux x86_64.
Feeds packages и LuCI закреплены по commits из официального `feeds.buildinfo`
релиза 24.10.2; base — по тегу v24.10.2. Фактические commits записываются
рядом с каждой сборкой.

SDK работает на Linux ext4. Запуск под root и сборка в `/mnt/*` запрещены
сценарием, чтобы сохранить корректные права и чувствительность к регистру.
Windows PATH исключается только внутри процесса сборки.

## Повторная подготовка

`tools/windows/install-wsl.ps1` предназначен для установки уже скачанного
и проверенного MSI от администратора. Он сохраняет результат в
`build/logs/wsl-install-result.json` и не перезагружает Windows.

Дистрибутив был создан командой:

```powershell
wsl --install Ubuntu-24.04 --name TaranBuild --location D:\Projects\Taran\build\wsl --no-launch --version 2 --web-download
```

На уже подготовленной системе повторно создавать дистрибутив не нужно.
Установка зависимостей при необходимости:

```powershell
wsl -d TaranBuild -u root --exec bash /mnt/d/Projects/Taran/tools/build/prepare-ubuntu.sh
```

## Источники

- [Установка WSL](https://learn.microsoft.com/en-us/windows/wsl/install)
- [Релиз WSL 3.0.3](https://github.com/microsoft/WSL/releases/tag/3.0.3)
- [SDK OpenWrt 24.10.2 rockchip armv8](https://downloads.openwrt.org/releases/24.10.2/targets/rockchip/armv8/)
- [Закреплённые feeds OpenWrt](https://downloads.openwrt.org/releases/24.10.2/targets/rockchip/armv8/feeds.buildinfo)
