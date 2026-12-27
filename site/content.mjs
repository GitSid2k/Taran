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
  system: 'Поддерживаются две модели на OpenWrt или FriendlyWrt 24.10.x с <code>opkg</code> и рабочим TUN. Ниже указаны версии прошивок для сборок.',
  ssh: 'Подключитесь к роутеру по SSH из локальной сети как <code>root</code>. Для обеих моделей команды одинаковые. Установщик определит устройство и проверит SHA-256 пакетов. Токен GitHub не нужен.',
  needs: 'Для проверки и обновления нужны <code>curl</code> и <code>ca-bundle</code>. Если их нет, выполните <code>opkg update &amp;&amp; opkg install curl ca-bundle</code>.',
  actions: 'Команды для Termius', copy: 'Копировать', copied: 'Скопировано', manual: 'Выделено. Скопируйте вручную.',
  commands: [
    ['Проверка', 'Скопируйте блок целиком в Termius. Он сохранит проверенный скрипт в <code>/root/taran-install.sh</code> и проверит пакеты без установки Taran и переключения VPN.',
      '<code>CHECK PASSED</code> — выберите «Установка» для нового роутера или «Обновление» для существующей конфигурации. При <code>UP TO DATE</code> ничего менять не нужно. При ошибке или запросе токена остановитесь.'],
    ['Установка', 'Только для первой установки. Этот блок заново проверит скрипт и установит Taran. Если <code>curl</code> отсутствует, сначала установятся <code>curl</code> и <code>ca-bundle</code>.',
      'После <code>INSTALLED</code> войдите в LuCI заново. Taran и автозапуск выключены. Добавьте свой профиль и настройте маршруты.'],
    ['Обновление', 'Завершите правки в LuCI и сделайте отдельную резервную копию. Установщик проверит наличие Taran и восстановит профили, ключи, порядок правил и их назначения. Путь к закрытой копии указан в <code>Backup/logs</code>.',
      'После <code>INSTALLED</code> войдите в LuCI заново, проверьте правила, верните нужные настройки защиты и автозапуска и включите Taran. При <code>UP TO DATE</code> подключение не меняется.']
  ],
  warning: '<strong>При замене пакетов туннель отключится.</strong> Трафик может пойти через провайдера напрямую. Установщик 0.6.0 выключает Taran и автозапуск, а при сбое выбирает Direct. Автоматического возврата к Passwall2 в этом режиме нет.',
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
    ['Какой sing-box нужен?', 'Версия 1.13.x или 1.14.x с gVisor, QUIC и uTLS. Установщик сохраняет совместимую сборку. Если её нет, он может добавить 1.14.1, когда opkg принимает <code>aarch64_cortex-a53</code>. Модуль ядра AmneziaWG не требуется.'],
    ['Можно ли использовать NanoPi R5S или OpenWrt 25.12?', 'Нет. В версии 0.6.0 установщик рассчитан только на NanoPi R6S и GL-MT6000 с opkg. Установка через APK не поддерживается.'],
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
  system: 'The installer supports two routers running OpenWrt or FriendlyWrt 24.10.x with <code>opkg</code> and a working TUN device. The firmware versions below are the build targets.',
  ssh: 'Connect to your router over SSH as <code>root</code> from your LAN. Both models use the same commands. The installer detects the board and verifies package SHA-256 hashes. No GitHub token required.',
  needs: 'Checking and updating require <code>curl</code> and <code>ca-bundle</code>. If either is missing, run <code>opkg update &amp;&amp; opkg install curl ca-bundle</code> first.',
  actions: 'Termius commands', copy: 'Copy', copied: 'Copied', manual: 'Text selected. Copy it manually.',
  commands: [
    ['Check', 'Paste this entire block into Termius. It saves the verified script to <code>/root/taran-install.sh</code> and checks packages without installing Taran or switching VPNs.',
      'After <code>CHECK PASSED</code>, choose Install for a new router or Update for an existing configuration. No action is needed for <code>UP TO DATE</code>. Stop on any error or token prompt.'],
    ['Install', 'For a fresh installation only. This block verifies the script again and installs Taran. If <code>curl</code> is missing, it installs <code>curl</code> and <code>ca-bundle</code> first.',
      'After <code>INSTALLED</code>, sign back into LuCI. Taran and start on boot are off. Add your profile and set up routing.'],
    ['Update', 'Finish pending edits in LuCI and make a separate backup. The installer checks for Taran and restores profiles, keys, rule order and assignments. Keep the backup listed under <code>Backup/logs</code> private.',
      'After <code>INSTALLED</code>, sign back into LuCI and review the rules. Restore your failure policy and boot settings, then enable Taran. <code>UP TO DATE</code> leaves the connection unchanged.']
  ],
  warning: '<strong>Replacing packages stops the tunnel.</strong> Traffic may go directly through your ISP. The 0.6.0 installer disables Taran and start on boot and sets the failure policy to Direct. This mode does not roll back to Passwall2 automatically.',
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
    ['Which sing-box build do I need?', 'Use 1.13.x or 1.14.x with gVisor, QUIC and uTLS. The installer keeps compatible builds. If missing, it can add 1.14.1 when opkg accepts <code>aarch64_cortex-a53</code>. No AmneziaWG kernel module is required.'],
    ['Can I use a NanoPi R5S or OpenWrt 25.12?', 'No. The 0.6.0 installer only supports the NanoPi R6S and GL-MT6000 with opkg. It does not support APK.'],
    ['How do I switch from Passwall2?', 'The ordinary installer does not switch VPNs. For a trial with checks and rollback, you need a running Passwall2 and a configured but disabled Taran. See the <a href="@guarded">handover guide in Russian</a>.'],
    ['What happens if the VPN fails?', 'If the VPN process crashes, direct access resumes by default. You can opt to block LAN traffic instead. Manually disabling Taran removes its rules. Taran does not continuously test internet access.'],
    ['Which devices do the rules cover?', 'Rules apply to the selected LAN. Other VLANs and the router’s own traffic are excluded by default. GeoIP matches the destination address. The selected profile determines the exit country.']
  ]
}
