# Сборка Taran

Сборка выполняется в Linux. Для R6S используется SDK 24.10.2 rockchip/armv8;
для GL-MT6000 — SDK 24.10.4 mediatek/filogic.
Core и LuCI имеют архитектуру `all`; `taran-awg 0.5.1` содержит статический
Linux ARM64-бинарник (`aarch64_generic` для R6S, `aarch64_cortex-a53` для GL-MT6000).
Модули ядра не собираются.
Совместимость kmod обычного OpenWrt с FriendlyWrt 6.1.118 не предполагается.

## Подготовленное окружение Windows

```powershell
.\tools\windows\build.ps1
# GL-MT6000, OpenWrt 24.10.4:
.\tools\windows\build.ps1 -Target gl-mt6000
```

Сценарий запускает Ubuntu TaranBuild под пользователем taranbuild,
сверяет SHA256 SDK и Go, закрепляет feeds, создаёт снимок исходников и собирает
taran-core, taran-awg и luci-app-taran. Конфигурация SDK, hashes источников,
аудит IPK и сведения о среде сохраняются рядом с пакетами.

Результат: artifacts/openwrt-24.10.2-rockchip-armv8/<source hash>/.
Для GL-MT6000: artifacts/openwrt-24.10.4-mediatek-filogic/<source hash>/.
Журнал: build/logs/sdk-build-*.log.
Linux-среда расположена в build/wsl/ext4.vhdx: это зарегистрированный
дистрибутив WSL, её нельзя удалять как обычный кеш.

## Linux

После установки зависимостей (tools/build/prepare-ubuntu.sh) от непривилегированного
пользователя:

```sh
bash tools/build/build-sdk.sh "$PWD" "$HOME/work/taran"
# GL-MT6000:
bash tools/build/build-sdk.sh "$PWD" "$HOME/work/taran" "$PWD/tools/build/sdk-gl-mt6000.lock.json"
```

Рабочая папка SDK должна быть на Linux filesystem, без пробелов в пути.
Закреплённые URL, SHA256 SDK и refs feeds — tools/build/sdk.lock.json.
Движок amneziawg-go v3.1.20260828 и Go 1.26.10 закреплены в
tools/build/awg.lock.json и packages/taran-awg/src/go.mod/go.sum.
Адаптер собирается с CGO_ENABLED=0, GOOS=linux, GOARCH=arm64.
Сценарий не собирает и не публикует sing-box или kmod для R6S.
Профиль GL-MT6000 дополнительно собирает `taran-sing-box`: переупаковку
неизменённого официального статического musl ARM64 ELF 1.14.1 с лицензией,
без init-службы и сетевой конфигурации. Исходный IPK, ELF и исходный архив
закреплены в `tools/build/sing-box.lock.json`; SDK запрещено повторно strip-овать
этот ELF. Аудит откажет при несовпадении с исходным бинарником.

Архив GL-MT6000 собирается из зафиксированных в Git исходников после проверки
IPK и SHA256, закреплённых в установщике. Архив исходников sing-box скачивается
по `source_url` из `tools/build/sing-box.lock.json`; его SHA256 проверяет сборщик:

```sh
python3 tools/build/bundle-mt6000.py /path/to/built-ipk /path/to/sing-box-1.14.1-source.tar.gz
```

Команда включает исходники Taran из текущего коммита и исходный архив sing-box,
создаёт ZIP, проверяет его содержимое и записывает внешний `.sha256`.
Повторная запись существующего комплекта запрещена.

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

При ручной сборке передайте `TARAN_GO=/absolute/path/to/go1.26.10/bin/go`.
Основной сценарий сам скачивает и проверяет закреплённую версию Go.

## Проверки и установка

```sh
node tests/check.mjs
python3 tools/build/verify-ipk.py /path/to/output
```

[Сетевые испытания](VERIFICATION.md) описаны отдельно. Для 0.6.0 нужны
core и LuCI 0.6.0-r1, AWG 0.5.1-r1 для выбранной модели и совместимый
sing-box. Не применяйте `--force-depends` и не обновляйте kernel/kmod ради Taran.

## Локальная упаковка 0.6.0

Используйте проверенные IPK, перечисленные в `tools/releases/install.json`.
Каталоги в примере содержат уже собранные пакеты. Для `--common` нужны
два IPK с архитектурой all, для `--r6s` нужен AWG generic, для `--mt6000`
нужны AWG и taran-sing-box cortex-a53. Скрипт копирует только перечисленные
файлы и сверяет архив исходников sing-box с `tools/build/sing-box.lock.json`.

```sh
python3 tools/build/bundle-release.py \
  --common artifacts/taran-0.6.0-r6s-offline/upgrade \
  --r6s artifacts \
  --mt6000 artifacts/taran-0.5.1-gl-mt6000-openwrt-24.10.4 \
  --source build/downloads/sing-box-1.14.1-source.tar.gz \
  --output artifacts/v0.6.0
(cd artifacts/v0.6.0 && sha256sum -c SHA256SUMS)
```

Каталог результата должен быть новым. Для повторной проверки выберите другой
путь. Скрипт ничего не публикует. При замене IPK сначала пересчитайте размеры
и SHA-256 в манифесте, затем обновите его размер и хеш в установщике и хеш
самого установщика в обеих инструкциях по SSH.

При подготовке публикации оставьте действующий канал в `main` без изменений
до появления проверенных пакетов в выпуске. Тег `v0.6.0` должен указывать на
проверенную версию исходников с новым установщиком. Вложения выпуска должны
включать все пять отдельных IPK с точными именами из манифеста, оба ZIP,
исходники sing-box, установщик, инструкции и контрольные суммы.
После публикации проверьте вложения и только затем переключите манифест в
`main`. Так действующие установщики не будут искать пакеты в недоступном выпуске.
