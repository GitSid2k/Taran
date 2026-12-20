# Установка и обновление Taran из GitHub по SSH

Здесь описан обычный режим. Для пробного перехода с работающего Passwall2
предназначен [режим с проверкой соединений и возвратом](GUARDED_054.md)
в установщике 0.6.0. При переходе с Passwall2 используйте команды
`check --guarded` и `install --guarded` из этой инструкции по пробному переходу.

Один скрипт [`taran-install.sh`](../tools/router/taran-install.sh) определяет
модель роутера, скачивает подходящие IPK из GitHub и проверяет их перед
установкой. Для выпуска 0.6.0 подготовлены **core/LuCI 0.6.0-r1 и AWG 0.5.1-r1**.
Если sing-box отсутствует, добавляется `taran-sing-box 1.14.1-r1`.
Существующий sing-box 1.13.x/1.14.x сохраняется.

| Устройство | Прошивка | Пакет AWG |
| --- | --- | --- |
| FriendlyElec NanoPi R6S | FriendlyWrt/OpenWrt 24.10.x, `rockchip/armv8` | `aarch64_generic` |
| GL.iNet GL-MT6000 | OpenWrt 24.10.x, `mediatek/filogic` | `aarch64_cortex-a53` |

Сборки подготовлены для R6S 24.10.2 и GL-MT6000 24.10.4. Проверка установщика
допускает другие исправления 24.10.x при совпадении платформы и архитектур
opkg; это не означает испытаний на каждой прошивке. Неизвестные устройства,
OpenWrt 25.12/APK и отсутствие рабочего TUN останавливают установку.
Ядро и модули ядра установщик не меняет.

## Установка из архива и доступ к каналу

Проверка GitHub требует, чтобы выпуск `v0.6.0` уже содержал все пять IPK, а
манифест в `main` указывал на этот выпуск или более новый. Скрипт 0.6.0
останавливается, если сервер предлагает старый канал. Пока выпуск не опубликован,
используйте [комплект для своей модели](RELEASE_060.md). Для проверки без GitHub
и без установки в папке комплекта выполните `sh ./taran-install.sh check --offline .`.
В этом режиме токен не нужен, сверяются закреплённый манифест и необходимые IPK.
При отсутствии файла скрипт не загружает его из сети. На R6S для локального
комплекта требуется уже установленный совместимый sing-box.

## Первый запуск с этого компьютера

В PowerShell замените `IP_РОУТЕРА` настоящим LAN-адресом:

```powershell
$Router = "IP_РОУТЕРА"
scp -O "D:\Projects\Taran\tools\router\taran-install.sh" "root@${Router}:/root/taran-install.sh"
if ($LASTEXITCODE -ne 0) { throw "Не удалось передать установщик" }
ssh -t "root@$Router" "sh /root/taran-install.sh check"
```

`check` проверяет устройство, свободное место, зависимости, доступ к GitHub,
контрольные суммы и метаданные нужных пакетов, затем запускает
`opkg --noaction`. Пакеты, настройки и службы не изменяются. Если выбранные
версии уже установлены, выводится `UP TO DATE`, скачивание IPK не требуется.

Для установки или обновления:

```powershell
ssh -t "root@$Router" "sh /root/taran-install.sh install"
```

На другом компьютере можно скачать `taran-install.sh` из
[релиза 0.6.0](https://github.com/GitSid2k/Taran/releases/tag/v0.6.0)
после входа в GitHub и заменить локальный путь в `scp`.
Установщик сохраняется в `/root`, поэтому после перезагрузки передавать его
повторно не нужно. Архивы IPK на компьютер скачивать не требуется.

## Доступ к приватному репозиторию

GitSid2k/Taran сейчас приватный. Нужен GitHub fine-grained personal access
token с доступом к **этому репозиторию** и разрешением **Contents: Read-only**.
Создание токена: [настройки GitHub](https://github.com/settings/personal-access-tokens/new).
Если у аккаунта нет доступа к репозиторию, токен сам по себе его не предоставит.

При запросе `GitHub token ... hidden` вставьте токен и нажмите Enter: символы
не отображаются. Используйте `ssh -t`, чтобы был доступен интерактивный терминал.
Не вставляйте токен в команду или переписку. Скрипт хранит его только во
временном файле с закрытыми правами и удаляет до установки пакетов; токен
не записывается в резервную копию и не передаётся в аргументах curl.
На следующем запуске его потребуется ввести снова.

Для автоматизации есть `--token-file /защищённый/путь`: только обычный файл
владельца root с правами `600` или `400`. Указанный пользователем файл скрипт
не удаляет. GitHub позволяет читать содержимое и релизы приватного репозитория
с разрешением Contents: read. [GitHub Contents API](https://docs.github.com/en/rest/repos/contents),
[GitHub Release Assets API](https://docs.github.com/en/rest/releases/assets).

## Первый запуск прямо на роутере

Если передавать файл с компьютера неудобно, подключитесь по SSH как root.
Проверьте `command -v curl`. Если curl или сертификаты отсутствуют, сначала
установите их из штатных источников **вашей** прошивки:

```sh
opkg update && opkg install curl ca-bundle
```

Затем вставьте целиком следующий блок. Он запросит токен скрыто, скачает
закреплённый выпуск установщика, сверит его SHA256, сохранит в `/root` и
запустит проверку. Пакеты Taran на этом шаге не устанавливаются.

```sh
(
  set +x
  umask 077
  taran_boot="$(mktemp -d /tmp/taran-bootstrap.XXXXXX)" || exit 1
  taran_tty=''
  trap '[ -z "$taran_tty" ] || stty "$taran_tty" </dev/tty; rm -f "$taran_boot/token" "$taran_boot/curl.conf" "$taran_boot/taran-install.sh"; rmdir "$taran_boot"' EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM HUP
  taran_tty="$(stty -g </dev/tty)" || exit 1
  printf 'GitHub token (Contents: read, hidden): ' >/dev/tty
  stty -echo </dev/tty || exit 1
  IFS= read -r taran_token </dev/tty
  stty "$taran_tty" </dev/tty; taran_tty=''; printf '\n' >/dev/tty
  case "$taran_token" in ''|*[!a-zA-Z0-9_]*) printf 'Invalid token\n'; exit 1 ;; esac
  [ "${#taran_token}" -le 512 ] || exit 1
  printf '%s\n' "$taran_token" > "$taran_boot/token"
  printf 'header = "Authorization: Bearer %s"\n' "$taran_token" > "$taran_boot/curl.conf"
  unset taran_token
  curl -q --config "$taran_boot/curl.conf" --fail --silent --show-error --location \
    --proto '=https' --proto-redir '=https' --max-redirs 5 \
    --connect-timeout 15 --max-time 120 --max-filesize 65536 \
    --header 'Accept: application/vnd.github.raw+json' \
    --header 'X-GitHub-Api-Version: 2022-11-28' \
    'https://api.github.com/repos/GitSid2k/Taran/contents/tools/router/taran-install.sh?ref=v0.6.0' \
    --output "$taran_boot/taran-install.sh" || exit 1
  printf '%s  %s\n' '85a882a406972345e47b160a65d552dfb829d5cd0a8a1f34d7e5d2a401a43a36' "$taran_boot/taran-install.sh" | sha256sum -c - || exit 1
  [ ! -L /root/taran-install.sh ] || exit 1
  cp "$taran_boot/taran-install.sh" /root/taran-install.sh || exit 1
  chmod 600 /root/taran-install.sh || exit 1
  sh /root/taran-install.sh check --token-file "$taran_boot/token"
)
```

После `CHECK PASSED` или `UP TO DATE` установка и все последующие обновления
выполняются одной командой в SSH-сеансе:

```sh
sh /root/taran-install.sh install
```

В ней используется опубликованный канал
[`tools/releases/install.json`](../tools/releases/install.json) из `main`,
а не случайный последний тег GitHub. При обновлении канала скрипт выбирает
новые версии автоматически. Неизвестная схема манифеста или новые неподдерживаемые
зависимости потребуют нового установщика. Понижение версии запрещено.

## Что происходит с соединениями и профилями при обычной установке

До запуска закройте формы LuCI, сохранив или отменив изменения. Не запускайте
одновременно другой установщик или применение настроек. Зависимости
`libc`, `uci`, `jshn`, `rpcd`, `firewall4`, `ip-full`, `ca-bundle`,
`uclient-fetch`, `luci-base` должны быть установлены из источников вашей прошивки.
Если чего-то не хватает, скрипт назовёт пакет и остановится до изменений.

Все необходимые файлы скачиваются и проверяются **до остановки Taran**.
При обновлении работающего Taran его туннель будет отключён на время установки
и останется выключенным после неё. Подключайтесь к роутеру из LAN.

Перед изменениями сохраняются профили Taran, конфигурация Passwall2 (если есть),
версии пакетов и журналы в закрытом каталоге `/root/taran-github.XXXXXX`.
Точный путь печатается в терминале. Профили, ключи и правила восстанавливаются;
меняются три глобальные настройки: `enabled=0`, `autostart=0`,
`failure_policy=direct`. Passwall2 установщик не включает и не выключает.

При ошибке до установки текущая конфигурация не меняется. При ошибке после
начала установки скрипт пытается восстановить профили, выключить Taran и
снять его сетевые правила. **Это не откат двоичных пакетов и не проверка
доступности Интернета через VPN.** Переход на Passwall2 автоматически не выполняется.
При отключении питания восстановление из резервной копии может потребоваться вручную.

Во время установки игнорируется SIGHUP от закрытия SSH. После повторного входа
можно посмотреть `result` и `install.log` в напечатанном каталоге резервной копии.
Значения `result`: `installing`, `installed-disabled`, `failed`.
Если осталась блокировка `/var/lock/taran-github-install`, сначала проверьте PID
из файла `pid` и журнал; не запускайте второй установщик поверх работающего.

Когда все выбранные версии уже установлены, выводится `UP TO DATE`:
службы, профили и флаги включения остаются как есть. Для явной переустановки
тех же версий: `sh /root/taran-install.sh install --reinstall`.

После успешной установки заново войдите в LuCI, обновите страницу и проверьте
профили. Для подключения отключите другой VPN, включите Taran и нажмите
«Сохранить и применить». Перезагрузка роутера не требуется.

## Проверки реализации

`tests/install-github.py` проверяет выбор пакетов, чистую установку, обновление,
сохранение профилей и порядка правил, отказ от понижения версии, ошибки
загрузки и проверку локального архива. Используются имитации роутеров и GitHub.
Проверку готовых комплектов с настоящими IPK проводят отдельно.
Этим установщиком физические R6S и GL-MT6000 пока не обновляли.
