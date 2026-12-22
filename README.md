<p align="center">
  <strong>Русский</strong>　·　<a href="README.en.md">English</a>
</p>

<p align="center">
  <img src="docs/branding/taran-banner.png" alt="Taran" width="100%">
</p>

<h1 align="center">VPN и маршрутизация для OpenWrt</h1>

<p align="center">
  <strong>AmneziaWG 3.1　·　VLESS　·　Hysteria2</strong><br>
  Управляйте трафиком домашней сети в LuCI на OpenWrt и FriendlyWrt.
</p>

<p align="center">
  <a href="https://github.com/GitSid2k/Taran/releases/tag/v0.6.0">v0.6.0</a>　·　<a href="#установка-и-обновление-через-termius">Установка</a>　·　<a href="#обновление-одной-командой">Обновление</a>　·　<a href="#первое-подключение">Настройка</a>　·　<a href="#документация">Документация</a>
</p>

**Taran** позволяет выбрать для каждого сайта или сети свой VPN-профиль, прямой доступ или блокировку. Можно отправить весь трафик выбранной LAN через один профиль или задать исключения. AmneziaWG работает в пользовательском пространстве через TUN без модуля ядра AWG.

## Как работают правила

Например, направьте запросы к OpenAI через профиль «США», откройте сайты из `geosite:category-ru` напрямую и заблокируйте рекламные домены. Профиль «Германия» будет обрабатывать остальные соединения, если выбрать его по умолчанию. Чтобы изменить приоритет, перетащите строку за **☰**. Срабатывает **первое совпавшее включённое правило**.

![Таблица правил в LuCI. У OpenAI выбран профиль США, у локальных сайтов Директ, у рекламы блокировка](docs/screenshots/rules.png)

| [Основные настройки](docs/screenshots/settings.png) | [Список узлов](docs/screenshots/profiles.png) | [Редактор правила](docs/screenshots/editor.png) |
| :---: | :---: | :---: |
| [![Выбор режима, автозапуска и профиля по умолчанию](docs/screenshots/settings.png)](docs/screenshots/settings.png) | [![Четыре примера профилей трёх протоколов](docs/screenshots/profiles.png)](docs/screenshots/profiles.png) | [![Отдельные списки доменов и сетей в одном правиле](docs/screenshots/editor.png)](docs/screenshots/editor.png) |

*Скриншоты сделаны на локальном стенде с пакетом luci-app-taran 0.6.0. Профили, адреса и состояние подключения демонстрационные. Нажмите на изображение, чтобы увеличить его.*

## Совместимость

| Роутер | Система для сборки | Платформа | Комплект |
| --- | --- | --- | --- |
| FriendlyElec NanoPi R6S | FriendlyWrt / OpenWrt 24.10.2 | `rockchip/armv8` | [ZIP для R6S](https://github.com/GitSid2k/Taran/releases/download/v0.6.0/taran-0.6.0-r6s-openwrt-24.10.2.zip) |
| GL.iNet GL-MT6000 (Flint 2) | OpenWrt 24.10.4 | `mediatek/filogic` | [ZIP для GL-MT6000](https://github.com/GitSid2k/Taran/releases/download/v0.6.0/taran-0.6.0-gl-mt6000-openwrt-24.10.4.zip) |

Установщик принимает эти две модели на OpenWrt/FriendlyWrt **24.10.x** с `opkg` и рабочим TUN. Проверяйте конкретную прошивку перед установкой. NanoPi R5S и OpenWrt 25.12 с APK в версии 0.6.0 не поддерживаются.

- **sing-box** нужен версии 1.13.x или 1.14.x с gVisor, QUIC и uTLS. Совместимая сборка остаётся на месте. Если её нет, установщик из GitHub может добавить 1.14.1 при поддержке `aarch64_cortex-a53` в opkg.
- **Для установки из ZIP** на R6S нужен уже установленный sing-box. В комплект GL-MT6000 он входит. Сверьте [SHA-256](https://github.com/GitSid2k/Taran/releases/download/v0.6.0/SHA256SUMS) и откройте [инструкцию по установке из архива](docs/RELEASE_060.md).

## Установка и обновление через Termius

Подключитесь к роутеру по SSH из локальной сети как `root`. Команды одинаковы для обеих моделей. Аккаунт и токен GitHub не нужны.

[Первая установка одной командой](#установка-с-нуля-одной-командой) · [Обновление одной командой](#обновление-одной-командой) · [Сначала проверить совместимость](#1-скачать-установщик-и-проверить-совместимость)

Установщик определит модель и архитектуру, проверит зависимости, SHA-256 пакетов и совместимость через `opkg --noaction`.

**Уже работает Passwall2?** Для пробного перехода с проверкой профилей и возвратом при ошибке используйте [отдельную инструкцию](docs/GUARDED_054.md). Обычная установка Passwall2 не переключает.

### 1. Скачать установщик и проверить совместимость

Этот шаг сохраняет проверенный скрипт в `/root/taran-install.sh`. Команда `check` проверяет устройство и нужные пакеты без установки Taran и переключения VPN. Нужны `curl` и `ca-bundle`. При их отсутствии выполните `opkg update && opkg install curl ca-bundle`.

```sh
(
  cd /root || exit 1
  [ ! -d taran-install.sh ] || exit 1
  f=$(mktemp ./taran.XXXXXX) || exit 1
  trap 'rm -f "$f"' EXIT
  curl -q -fsSL --proto '=https' --max-time 120 -o "$f" \
    https://github.com/GitSid2k/Taran/releases/download/v0.6.0/taran-install.sh &&
  echo "85a882a406972345e47b160a65d552dfb829d5cd0a8a1f34d7e5d2a401a43a36  $f" | sha256sum -c - &&
  mv -f "$f" taran-install.sh &&
  sh /root/taran-install.sh check
)
```

При **`CHECK PASSED`** переходите к шагу 2. При **`UP TO DATE`** версии уже совпадают и подключение не меняется. При ошибке или запросе токена нажмите **Ctrl+C** и [проверьте доступ и зависимости](docs/INSTALL_GITHUB.md#если-проверка-не-прошла).

### 2. Установить Taran или обновить пакеты

> [!WARNING]
> При замене пакетов работающий туннель отключится. Возможен прямой выход через провайдера. Установщик **0.6.0** оставляет Taran и автозапуск выключенными и выбирает **Direct** при сбое. Перед обновлением завершите правки в LuCI и сохраните отдельную резервную копию.

После успешной проверки выполните команду из того же сеанса SSH.

```sh
sh /root/taran-install.sh install
```

В дальнейшем повторить проверку можно командой `sh /root/taran-install.sh check`. Можно также воспользоваться одной из команд ниже.

### Установка с нуля одной командой

<details>
<summary><strong>Показать команду для нового роутера</strong></summary>

Используйте только при первой установке. Вставьте весь блок в Termius. Если нет `curl`, блок установит его и `ca-bundle`, затем скачает и проверит скрипт 0.6.0.

```sh
(
  set -e
  cd /root
  command -v curl >/dev/null || {
    opkg update
    opkg install curl ca-bundle
  }
  f=$(mktemp ./taran.XXXXXX)
  trap 'rm -f "$f"' EXIT
  curl -q -fsSL --proto '=https' --max-time 120 \
    https://github.com/GitSid2k/Taran/releases/download/v0.6.0/taran-install.sh -o "$f"
  echo "85a882a406972345e47b160a65d552dfb829d5cd0a8a1f34d7e5d2a401a43a36  $f" | sha256sum -c -
  mv -f "$f" /root/taran-install.sh
  sh /root/taran-install.sh install </dev/null
)
```

После `INSTALLED` войдите в LuCI заново. Туннель и автозапуск пока выключены. Перейдите к [первому подключению](#первое-подключение).

</details>

### Обновление одной командой

Сохраните резервную копию и завершите правки в LuCI. **При замене пакетов туннель отключится, блокировка снимется, возможен прямой выход через провайдера.** Версия 0.6.0 отключает автозапуск. Автоматического возврата к Passwall2 в этом режиме нет.

<details>
<summary><strong>Показать команду обновления с сохранением профилей, ключей и правил</strong></summary>

Нужны `curl` и `ca-bundle`. Подходит и после установки через LuCI. Блок проверяет наличие Taran и его конфигурации, скачивает установщик и сверяет SHA-256. Версии пакетов задаёт [канал обновлений](tools/releases/install.json).

```sh
(
  set -e
  cd /root
  opkg status taran-core | grep -q '^Status: install .* installed$' &&
    [ -s /etc/config/taran ] && [ "$(uci -q get taran.global)" = taran ] || {
      echo 'Не найден установленный Taran или его конфигурация. Обновление отменено.' >&2
      exit 1
    }
  f=$(mktemp ./taran-update.XXXXXX)
  trap 'rm -f "$f"' EXIT
  curl -q -fsSL --proto '=https' --max-time 120 \
    https://github.com/GitSid2k/Taran/releases/download/v0.6.0/taran-install.sh -o "$f"
  echo "85a882a406972345e47b160a65d552dfb829d5cd0a8a1f34d7e5d2a401a43a36  $f" | sha256sum -c -
  sh "$f" install </dev/null
)
```

Перед заменой установщик создаёт закрытую копию `/etc/config/taran` и затем восстанавливает профили, ключи, правила, их порядок и назначения. Путь к копии указан в `Backup/logs`. Не публикуйте её содержимое. При ошибке сохраните копию и [проверьте причину](docs/INSTALL_GITHUB.md#если-проверка-не-прошла).

</details>

После **`INSTALLED`** войдите в LuCI заново, проверьте профили и порядок правил. При необходимости верните автозапуск и блокировку, включите Taran и нажмите **Сохранить и применить**. При **`UP TO DATE`** ничего делать не нужно.

## Первое подключение

1. В LuCI откройте **Службы → Taran → Настройки → Список узлов → Добавить профиль**.
2. Вставьте ссылку и нажмите **Заполнить по ключу** или выберите клиентский файл AWG. Проверьте поля, дайте профилю понятное имя, отметьте **Готов к выбору** и сохраните. Черновик остаётся недоступен для подключения.
3. В **Основных настройках** выберите профиль по умолчанию. Для исключений включите режим **По правилам** и добавьте строки на вкладке **Правила маршрутизации**.
4. Перед запуском отключите ускорение потоков (flow offloading) и конкурирующие механизмы маршрутизации, включая другой VPN, PBR и mwan3. Включите Taran и нажмите **Сохранить и применить**.
5. Проверьте интернет, DNS и нужные маршруты с устройства в LAN. Статус «Туннель запущен» подтверждает готовность процесса, TUN и маршрутов. Доступность внешних сайтов проверяется отдельно.

| Протокол | Импорт | Возможности |
| --- | --- | --- |
| AmneziaWG 3.1 | Клиентский `.conf` или `vpn://` | До восьми готовых AWG-профилей, проверка handshake |
| VLESS | `vless://` | TCP с TLS или REALITY, Vision, WebSocket с TLS |
| Hysteria2 | `hysteria2://` или `hy2://` | Salamander и настройка скорости |

### Пример правила

Чтобы отправить OpenAI через США, выберите действие **Через профиль** и узел **США**. Вставьте в поле **Домены и GeoSite** два условия.

```text
geosite:openai
domain:chatgpt.com
```

Оставьте поле **IP и GeoIP** пустым. `geoip:us` выбирает американские **адреса назначения**. Страну выхода определяет профиль. Для срабатывания достаточно одного условия из любого поля. `domain:` включает поддомены, `full:` задаёт точное имя, строка без префикса ищет фрагмент имени. [Все форматы и примеры](docs/RULES_060.md).

## Ограничения и защита

- Taran обрабатывает выбранную LAN. Другие VLAN и трафик роутера не включаются автоматически. IPv6 можно блокировать или направлять через TUN.
- Для DNS применяются домены и GeoSite. IP, CIDR и GeoIP влияют на соединения. Имена VPN-серверов разрешаются через отдельный DNS напрямую по WAN. Локальные имена dnsmasq (`*.lan`) при перехвате DNS не обслуживаются.
- Нужные [наборы SagerNet](https://sing-box.sagernet.org/configuration/rule-set/) загружаются по HTTPS через WAN и кешируются в памяти до перезагрузки. Автообновления по расписанию нет. Собственный DoH, ECH и общие IP могут мешать распознаванию доменов.
- При аварии процесса VPN по умолчанию возвращается прямой доступ. Блокировка LAN включается отдельно. Явное отключение или удаление Taran снимает его правила в обоих режимах. Постоянной проверки интернета через удалённый сервер нет.
- В 0.6.0 отсутствуют подписки, ключи администрирования Amnezia, правила по клиентам LAN, автоматическое переключение серверов, gRPC и XHTTP.

## Документация

| Задача | Руководства |
| --- | --- |
| Установка | [GitHub и Termius](docs/INSTALL_GITHUB.md) · [ZIP и зависимости](docs/RELEASE_060.md) · [Переход с Passwall2](docs/GUARDED_054.md) |
| Настройка | [Импорт ссылок](docs/IMPORT_LINKS.md) · [AmneziaWG](docs/AWG.md) · [Редактор правил](docs/RULES_060.md) |
| Разработка | [Архитектура](docs/ARCHITECTURE.md) · [План](docs/DEVELOPMENT_PLAN.md) · [NanoPi R6S](docs/TARGET_NANOPI_R6S.md) |
| Сборка и тесты | [Linux и WSL](docs/LINUX_ENVIRONMENT.md) · [Сборка](docs/BUILD.md) · [Отчёт](docs/BUILD_REPORT.md) · [Проверки](docs/VERIFICATION.md) |

<details>
<summary><strong>Команды, пакеты и предыдущие версии</strong></summary>

`taran-core` проверяет конфигурацию и управляет sing-box, TUN, nftables и DNS. `luci-app-taran` предоставляет интерфейс. `taran-awg` добавляет пользовательский движок AmneziaWG.

| Команда | Назначение |
| --- | --- |
| `taran status` · `taran doctor` · `taran validate` | Состояние, диагностика и проверка настроек |
| `taran start` · `taran stop` | Сохранить включение или отключение. Остановка возвращает прямой доступ |
| `taran apply` | Применить сохранённую конфигурацию |

Для локальных проверок нужны Node.js 22+ и Bash. Выполните `node tests/check.mjs`. Для сборки на подготовленном Windows-компьютере используйте `.\tools\windows\build.ps1`.

[Категории 0.5.3](docs/CATEGORIES_053.md) · [Применение 0.5.2](docs/APPLY_052.md) · [Релиз 0.5.1](https://github.com/GitSid2k/Taran/releases/tag/v0.5.1) · [GL-MT6000](docs/GL_MT6000.md) · [Обновление R6S](docs/SAFE_UPDATE_051.md)

</details>

[Сообщить о проблеме](https://github.com/GitSid2k/Taran/issues/new) · Укажите модель, прошивку и версию Taran. Удалите из сообщения ключи, адреса серверов, ссылки подключения и содержимое конфигурации.

<p align="center">
  <a href="docs/branding/taran-logo.png"><img src="docs/branding/taran-logo.png" width="74" alt="Логотип Taran"></a><br>
  <a href="https://github.com/GitSid2k/Taran/actions/workflows/checks.yml"><img src="https://github.com/GitSid2k/Taran/actions/workflows/checks.yml/badge.svg?branch=main" alt="Проверки основной ветки"></a>
</p>
