export const ru = {
  title: 'Taran — VPN и маршрутизация для OpenWrt и FriendlyWrt',
  summary: 'Выбирайте, какие сайты открывать через VPN, какие — напрямую, а какие блокировать. Настройте правила для всей домашней сети в LuCI.',
  skip: 'К содержанию', top: 'Наверх', menu: 'Меню', language: 'Язык',
  nav: ['Интерфейс', 'Установка', 'Настройка', 'Вопросы'],
  headline: 'VPN и маршруты', preposition: 'для',
  install: 'Установить Taran', explore: 'Смотреть интерфейс',
  intro: 'Taran для OpenWrt и FriendlyWrt', release: 'Открыть релиз',
  gallery: 'Управление в LuCI', zoom: 'Увеличить', close: 'Закрыть',
  demo: 'Скриншоты LuCI с демонстрационными данными',
  screens: [
    ['Правила маршрутизации', 'Расположите правила по приоритету. Сработает первое включённое правило, которое подходит запросу.', 'В таблице OpenAI направлен через США, сайты РФ открываются напрямую, реклама заблокирована.'],
    ['Список узлов', 'Добавьте профиль по ссылке или из файла AmneziaWG. Сохраняйте незавершённые профили как черновики.', 'Четыре примера профилей AmneziaWG, VLESS и Hysteria2.'],
    ['Редактор правила', 'Объедините домены, GeoSite, IP, подсети и GeoIP. Для совпадений выберите профиль, прямой выход или блокировку.', 'Редактор с отдельными полями для доменов и IP-сетей.'],
    ['Основные настройки', 'Выберите профиль по умолчанию и решите, как поступать при сбое VPN. Автозапуск настраивается отдельно.', 'Режим работы, профиль по умолчанию, автозапуск и действие при сбое.']
  ],
  requirements: 'Совместимость', installTitle: 'Установка через Termius',
  system: 'Taran определит модель и выберет IPK для OpenWrt 24.10.x или APK для 25.12.x. Подойдут и совместимые сборки FriendlyWrt. В таблице указаны версии SDK.',
  ssh: 'Войдите в Termius как <code>root</code> из локальной сети. Нужны LuCI, firewall4, wget с HTTPS, ca-bundle и доступ к GitHub. Токен не нужен.',
  needs: 'Установщик проверит SHA-256 и при необходимости добавит curl, ip-full и совместимый kmod-tun из репозиториев прошивки.',
  actions: 'Команды для Termius', copy: 'Копировать', copied: 'Скопировано', manual: 'Выделено. Скопируйте вручную.',
  commands: [
    ['Установить или обновить', 'Завершите правки в LuCI и сделайте резервную копию. Скопируйте одну команду для обеих моделей в Termius.',
      'После <code>INSTALLED</code> войдите в LuCI заново. При первой установке Taran выключен. При обновлении сохраняются профили, ключи, правила, автозапуск и политика сбоя. Включённый Taran подключается снова. Проверьте DNS и интернет из LAN.'],
    ['Проверить', 'Проверка не устанавливает пакеты и не переключает VPN. Нужны уже работающие curl, ip-full и TUN.',
      '<code>CHECK PASSED</code> означает, что можно перейти к установке. При <code>UP TO DATE</code> пакеты Taran уже актуальны. При ошибке откройте инструкцию по диагностике.']
  ],
  warning: '<strong>При замене пакетов туннель отключится.</strong> Даже при Block возможен прямой выход через провайдера. Переход на Passwall2 не выполняется.',
  guide: 'Инструкция и диагностика', setup: 'Первое подключение',
  steps: [
    ['Добавьте профиль', 'В LuCI откройте <b>Службы → Taran → Настройки → Список узлов → Добавить профиль</b>. Вставьте ссылку и нажмите «Заполнить по ключу» или выберите клиентский файл AWG. Проверьте поля, отметьте «Готов к выбору» и сохраните.'],
    ['Назначьте маршруты', 'В «Основных настройках» выберите профиль по умолчанию. Для исключений включите режим «По правилам». Например, создайте правило <code>geosite:openai</code> и назначьте ему отдельный профиль.'],
    ['Включите Taran', 'Сначала отключите ускорение потоков (flow offloading) и конфликтующие механизмы маршрутизации, включая другой VPN, PBR и mwan3. Включите Taran и нажмите «Сохранить и применить».'],
    ['Проверьте доступ из LAN', 'На устройстве за роутером проверьте DNS, доступ в интернет и адрес выхода для разных правил. Статус «Туннель запущен» сам по себе не подтверждает доступность сайтов.']
  ],
  questions: 'Частые вопросы', more: 'Документация', issues: 'Сообщить о проблеме',
  faq: [
    ['Нужна ли подписка или свой сервер?', 'В Taran нет готовых VPN-серверов. Нужен клиентский профиль от своего сервера или провайдера. Поддерживаются файл AmneziaWG <code>.conf</code>, ссылки <code>vpn://</code>, <code>vless://</code>, <code>hysteria2://</code> и <code>hy2://</code>.'],
    ['Какой sing-box нужен?', 'Версия 1.13.x или 1.14.x с gVisor, QUIC и uTLS. Совместимая сборка останется на месте. Если sing-box отсутствует, установится 1.14.1 для вашей модели. Модуль ядра AmneziaWG не нужен.'],
    ['Можно ли установить на NanoPi R5S?', 'Пока поддерживаются NanoPi R6S и GL-MT6000. При другой модели установщик остановится. Версия 0.6.1 проверена на изолированном стенде, испытания на физических роутерах ещё не проводились.'],
    ['Как перейти с Passwall2?', 'Обычная установка не переключает VPN. Для пробного перехода с проверкой и откатом нужны работающий Passwall2 и уже настроенный, выключенный Taran. Используйте <a href="@guarded">инструкцию по переходу</a>.'],
    ['Что произойдёт при сбое VPN?', 'При аварийной остановке процесса по умолчанию возвращается прямой доступ. Блокировку LAN можно включить отдельно. При ручном отключении Taran его правила снимаются. Постоянной проверки доступа в интернет нет.'],
    ['Какие устройства затрагивают правила?', 'Правила действуют на выбранную LAN. Другие VLAN и трафик самого роутера автоматически не включаются. GeoIP определяет адрес назначения, а страну выхода задаёт выбранный профиль.']
  ]
}

export const en = {
  title: 'Taran — VPN and policy routing for OpenWrt and FriendlyWrt',
  summary: 'Choose which sites use a VPN, connect directly or stay blocked. Manage routing for your home network in LuCI.',
  skip: 'Skip to content', top: 'Back to top', menu: 'Menu', language: 'Language',
  nav: ['Interface', 'Install', 'Setup', 'FAQ'],
  headline: 'VPN and routing', preposition: 'for',
  install: 'Install Taran', explore: 'Explore the interface',
  intro: 'Taran for OpenWrt and FriendlyWrt', release: 'View release',
  gallery: 'Inside LuCI', zoom: 'Enlarge', close: 'Close',
  demo: 'Screenshots of the Russian LuCI interface with sample data',
  screens: [
    ['Routing rules', 'Drag rules into priority order. The first enabled rule that matches a request determines its route.', 'Routing table with a US profile for OpenAI, direct access to Russian sites and blocking for ads.'],
    ['Profiles', 'Import a link or an AmneziaWG configuration file. Keep unfinished profiles as drafts.', 'Four sample profiles using AmneziaWG, VLESS and Hysteria2.'],
    ['Rule editor', 'Combine domains, GeoSite, IPs, subnets and GeoIP. Choose a VPN profile, direct access or blocking for matches.', 'Rule editor with separate fields for domains and IP networks.'],
    ['General settings', 'Set a default profile and choose what happens if the VPN fails. You can also set Taran to start on boot.', 'Routing mode, default profile, start on boot and failure policy.']
  ],
  requirements: 'Compatibility', installTitle: 'Install with Termius',
  system: 'Taran detects your router and selects IPK for OpenWrt 24.10.x or APK for 25.12.x. Compatible FriendlyWrt builds work too. The table lists SDK versions.',
  ssh: 'Connect as <code>root</code> in Termius from your LAN. You need LuCI, firewall4, wget with HTTPS, ca-bundle and access to GitHub. No token required.',
  needs: 'The installer verifies SHA-256 and can add missing curl, ip-full and a compatible kmod-tun from your firmware feeds.',
  actions: 'Termius commands', copy: 'Copy', copied: 'Copied', manual: 'Text selected. Copy it manually.',
  commands: [
    ['Install or update', 'Finish pending edits in LuCI and back up your configuration. Paste the same command into Termius on either router.',
      'After <code>INSTALLED</code>, sign back into LuCI. New installations stay off. Updates preserve profiles, keys, rules, start on boot and failure policy. Taran reconnects if previously enabled. Check DNS and internet access from your LAN.'],
    ['Check only', 'Check compatibility without installing packages or switching VPNs. This requires curl, ip-full and a working TUN device.',
      '<code>CHECK PASSED</code> means you can proceed to installation. <code>UP TO DATE</code> means Taran packages are current. See the installation guide if a check fails.']
  ],
  warning: '<strong>Package replacement stops the tunnel.</strong> Traffic may go directly through your ISP even in Block mode. This command does not switch to Passwall2.',
  guide: 'Installation guide', setup: 'First connection',
  steps: [
    ['Add a profile', 'In LuCI, open <b>Services → Taran → Настройки</b> (Settings), then <b>Список узлов → Добавить профиль</b> (Profiles → Add profile). Paste a link and select “Заполнить по ключу” or choose an AWG client file. Check the fields, tick “Готов к выбору” (Ready) and save.'],
    ['Set your routes', 'In “Основные настройки” (General settings), choose the default profile. For exceptions, select “По правилам” (Rule mode). For example, assign <code>geosite:openai</code> to a separate profile.'],
    ['Enable Taran', 'First disable flow offloading and competing routing services, including other VPNs, PBR and mwan3. Enable Taran and select “Save &amp; Apply”.'],
    ['Verify access from your LAN', 'Check DNS, internet access and the exit IP for different routes from a device behind the router. A ready tunnel alone does not confirm that sites are reachable.']
  ],
  questions: 'Frequently asked questions', more: 'Documentation', issues: 'Report an issue',
  faq: [
    ['Do I need a subscription or my own server?', 'Taran does not include a VPN service. Bring a client profile from your own server or provider. You can import an AmneziaWG <code>.conf</code> file or a <code>vpn://</code>, <code>vless://</code>, <code>hysteria2://</code> or <code>hy2://</code> link.'],
    ['Which sing-box build do I need?', 'Use 1.13.x or 1.14.x with gVisor, QUIC and uTLS. The installer keeps compatible builds and adds 1.14.1 for your router if missing. No AmneziaWG kernel module is required.'],
    ['Can I use a NanoPi R5S?', 'The installer supports the NanoPi R6S and GL-MT6000 and stops on other models. Version 0.6.1 has been tested in isolated environments. Physical router tests are still pending.'],
    ['How do I switch from Passwall2?', 'The ordinary installer does not switch VPNs. For a trial with checks and rollback, you need a running Passwall2 and a configured but disabled Taran. See the <a href="@guarded">handover guide in Russian</a>.'],
    ['What happens if the VPN fails?', 'If the VPN process crashes, direct access resumes by default. You can opt to block LAN traffic instead. Manually disabling Taran removes its rules. Taran does not continuously test internet access.'],
    ['Which devices do the rules cover?', 'Rules apply to the selected LAN. Other VLANs and the router’s own traffic are excluded by default. GeoIP matches the destination address. The selected profile determines the exit country.']
  ]
}
