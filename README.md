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
  <a href="https://github.com/GitSid2k/Taran/releases/tag/v0.6.1">v0.6.1</a>　·　<a href="#installation">Установить или обновить</a>　·　<a href="#первое-подключение">Настройка</a>　·　<a href="#документация">Документация</a>
</p>

**Taran** позволяет выбрать для каждого сайта или сети свой VPN-профиль, прямой доступ или блокировку. Можно отправить весь трафик выбранной LAN через один профиль или задать исключения. AmneziaWG работает в пользовательском пространстве через TUN без модуля ядра AWG.

## Как работают правила

Например, направьте запросы к OpenAI через профиль «США», откройте сайты из `geosite:category-ru` напрямую и заблокируйте рекламные домены. Профиль «Германия» будет обрабатывать остальные соединения, если выбрать его по умолчанию. Чтобы изменить приоритет, перетащите строку за **☰**. Срабатывает **первое совпавшее включённое правило**.

![Таблица правил в LuCI. У OpenAI выбран профиль США, у локальных сайтов Директ, у рекламы блокировка](docs/screenshots/rules.png)

| [Основные настройки](docs/screenshots/settings.png) | [Список узлов](docs/screenshots/profiles.png) | [Редактор правила](docs/screenshots/editor.png) |
| :---: | :---: | :---: |
| [![Выбор режима, автозапуска и профиля по умолчанию](docs/screenshots/settings.png)](docs/screenshots/settings.png) | [![Четыре примера профилей трёх протоколов](docs/screenshots/profiles.png)](docs/screenshots/profiles.png) | [![Отдельные списки доменов и сетей в одном правиле](docs/screenshots/editor.png)](docs/screenshots/editor.png) |

*Скриншоты сделаны на локальном стенде с пакетом luci-app-taran 0.6.0. Профили, адреса и состояние подключения демонстрационные. Нажмите на изображение, чтобы увеличить его.*

<a id="installation"></a>

## Установка и обновление через Termius

**Одна команда для обеих моделей.** Подключитесь к роутеру по SSH из домашней сети как `root`. Закончите правки в LuCI и сделайте приватную резервную копию. Токен GitHub не нужен.

> [!WARNING]
> При обновлении туннель и блокировка LAN временно отключатся. Возможен прямой выход через провайдера даже при выбранном Block. Обычная установка не переключает Passwall2.

```sh
(set -e; f=$(mktemp /tmp/taran.XXXXXX); trap 'rm -f "$f"' EXIT; wget -q -O "$f" https://github.com/GitSid2k/Taran/releases/download/v0.6.1/taran-install.sh; echo "522cc94e1c1cd3f0495a142d567244354e347af5495c1b123b89edd6354938e8  $f" | sha256sum -c -; sh "$f" install --with-deps </dev/null)
```

Установщик определит модель и ветку OpenWrt, проверит архитектуру, свободное место, SHA-256 и метаданные пакетов. При необходимости он добавит `curl`, `ip-full` и совместимый `kmod-tun` из репозиториев прошивки. Нужны LuCI, firewall4, `wget` с HTTPS, `ca-bundle` и доступ к GitHub.

- **Первая установка** оставляет Taran и автозапуск выключенными. Политика при сбое — Direct. Перейдите к [первому подключению](#первое-подключение).
- **Обновление** сохраняет профили, ключи, порядок и назначения правил, автозапуск и политику сбоя. Если Taran был включён, установщик возобновляет подключение. Закрытую копию из `Backup/logs` храните у себя.
- После `INSTALLED` заново войдите в LuCI. Проверьте статус, DNS и интернет с устройства за роутером. `UP TO DATE` означает, что замена пакетов Taran не нужна.

<details>
<summary><strong>Только проверить совместимость без установки</strong></summary>

Для проверки уже нужны `curl`, `ip-full` и работающий TUN. Скрипт может загрузить пакеты во временную папку. При ошибке остановитесь и откройте [инструкцию по диагностике](docs/INSTALL_GITHUB.md).

```sh
(set -e; f=$(mktemp /tmp/taran.XXXXXX); trap 'rm -f "$f"' EXIT; wget -q -O "$f" https://github.com/GitSid2k/Taran/releases/download/v0.6.1/taran-install.sh; echo "522cc94e1c1cd3f0495a142d567244354e347af5495c1b123b89edd6354938e8  $f" | sha256sum -c -; sh "$f" check </dev/null)
```

</details>

## Совместимость

| Модель | Платформа | 24.10.x · opkg · IPK | 25.12.x · apk · APK |
| --- | --- | --- | --- |
| FriendlyElec NanoPi R6S | `rockchip/armv8` | [ZIP 24.10.2](https://github.com/GitSid2k/Taran/releases/download/v0.6.1/taran-0.6.1-r6s-openwrt-24.10.2.zip) | [ZIP 25.12.7](https://github.com/GitSid2k/Taran/releases/download/v0.6.1/taran-0.6.1-r6s-openwrt-25.12.7.zip) |
| GL.iNet GL-MT6000 (Flint 2) | `mediatek/filogic` | [ZIP 24.10.4](https://github.com/GitSid2k/Taran/releases/download/v0.6.1/taran-0.6.1-gl-mt6000-openwrt-24.10.4.zip) | [ZIP 25.12.7](https://github.com/GitSid2k/Taran/releases/download/v0.6.1/taran-0.6.1-gl-mt6000-openwrt-25.12.7.zip) |

В таблице указаны версии SDK. Сборки проверены в изолированной среде. Испытания 0.6.1 на физических роутерах ещё не проводились. Подходят OpenWrt и совместимые сборки FriendlyWrt. NanoPi R5S не поддерживается. Установщик не обновляет прошивку и не переносит пакеты между ветками.

Совместимый sing-box 1.13.x или 1.14.x остаётся на месте. Нужна поддержка gVisor, QUIC и uTLS. Если sing-box отсутствует, установщик добавит комплектный 1.14.1. Для ручной установки выберите один ZIP, сверьте [SHA256SUMS](https://github.com/GitSid2k/Taran/releases/download/v0.6.1/SHA256SUMS) и следуйте инструкции из архива.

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
- В 0.6.1 отсутствуют подписки, ключи администрирования Amnezia, правила по клиентам LAN, автоматическое переключение серверов, gRPC и XHTTP.

## Документация

| Задача | Руководства |
| --- | --- |
| Установка | [GitHub и Termius](docs/INSTALL_GITHUB.md) · [ZIP и зависимости](docs/RELEASE_061.md) · [APK 25.12](docs/OPENWRT_2512.md) · [Переход с Passwall2](docs/GUARDED_054.md) |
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
