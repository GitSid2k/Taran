# Сборка Taran

Сборка выполняется в Linux с OpenWrt SDK 24.10.2, rockchip/armv8.
Все пакеты Taran архитектурно независимы. Совместимость kmod обычного
OpenWrt с ядром FriendlyWrt 6.1.118 этим не подтверждается.

## Подготовленное окружение Windows

```powershell
.\tools\windows\build.ps1
```

Сценарий запускает Ubuntu TaranBuild под пользователем taranbuild,
сверяет SHA256 SDK, закрепляет feeds, создаёт снимок исходников и собирает
taran-core, taran-awg и luci-app-taran. Конфигурация SDK, hashes источников,
аудит IPK и сведения о среде сохраняются рядом с пакетами.

Результат: artifacts/openwrt-24.10.2-rockchip-armv8/<source hash>/.
Журнал: build/logs/sdk-build-*.log.
Linux-среда расположена в build/wsl/ext4.vhdx: это зарегистрированный
дистрибутив WSL, её нельзя удалять как обычный кеш.

## Linux

После установки зависимостей (tools/build/prepare-ubuntu.sh) от непривилегированного
пользователя:

```sh
bash tools/build/build-sdk.sh "$PWD" "$HOME/work/taran"
```

Рабочая папка SDK должна быть на Linux filesystem, без пробелов в пути.
Закреплённые URL, SHA256 SDK и refs feeds — tools/build/sdk.lock.json.
Сценарий не собирает и не публикует sing-box или kmod для R6S.

## Ручное подключение feed

В существующий feeds.conf SDK добавить:

```text
src-link taran /work/taran/packages
```

```sh
./scripts/feeds update -a
./scripts/feeds install -p taran taran-core luci-app-taran taran-awg
make menuconfig
make defconfig
make package/taran-core/compile V=s
make package/taran-awg/compile V=s
make package/luci-app-taran/compile V=s
```

## Проверки и установка

```sh
node tests/check.mjs
python3 tools/build/verify-ipk.py /path/to/output
```

[Сетевые испытания](VERIFICATION.md) и [установка на R6S](INSTALL.md)
описаны отдельно. Для обновления установить все три пакета одной версии;
не применять --force-depends и не обновлять kernel/kmod ради Taran.
