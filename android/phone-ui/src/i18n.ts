// Tiny dictionary for the phone UI. The Android side sends `lang` (what its resources resolved to:
// 'en', 'zh', 'zh-Hant', 'ja', 'ko', 'de', 'fr', 'es') in every state update.
// English is the fallback; before the first state arrives we guess from the WebView's own language.
export type Lang = 'zh' | 'en' | 'zh-Hant' | 'ja' | 'ko' | 'de' | 'fr' | 'es';
export const LANGS: Lang[] = ['zh', 'en', 'zh-Hant', 'ja', 'ko', 'de', 'fr', 'es'];

/** The choices in Settings, each written in its own language. Values match Lang.CHOICES on the Android side. */
export const LANG_CHOICES: [string, string][] = [
  ['en', 'English'], ['zh-Hans', '简体中文'], ['zh-Hant', '繁體中文'], ['ja', '日本語'],
  ['ko', '한국어'], ['de', 'Deutsch'], ['fr', 'Français'], ['es', 'Español'],
];

const dict = {
  // header / status
  syncing: { zh: '同步中', en: 'Syncing', "zh-Hant": "同步中", "ja": "同期中", "ko": "동기화 중", "de": "Synchronisiere", "fr": "Synchro…", "es": "Sincronizando" },
  offline: { zh: '连不上', en: 'Offline', "zh-Hant": "無法連線", "ja": "オフライン", "ko": "오프라인", "de": "Offline", "fr": "Hors ligne", "es": "Sin conexión" },
  connected: { zh: '已连接', en: 'Connected', "zh-Hant": "已連線", "ja": "接続済み", "ko": "연결됨", "de": "Verbunden", "fr": "Connecté", "es": "Conectado" },
  tabWidgets: { zh: '小组件', en: 'Widgets', "zh-Hant": "小工具", "ja": "ウィジェット", "ko": "위젯", "de": "Widgets", "fr": "Widgets", "es": "Widgets" },
  tabStorageTitle: { zh: '卡片和存储', en: 'Cards & storage', "zh-Hant": "卡片與儲存空間", "ja": "カードとストレージ", "ko": "카드 및 저장 공간", "de": "Karten & Speicher", "fr": "Cartes et stockage", "es": "Tarjetas y almacenamiento" },
  tabStorageNav: { zh: '卡片存储', en: 'Cards', "zh-Hant": "卡片儲存", "ja": "カード", "ko": "카드", "de": "Karten", "fr": "Cartes", "es": "Tarjetas" },
  tabSettings: { zh: '设置', en: 'Settings', "zh-Hant": "設定", "ja": "設定", "ko": "설정", "de": "Einstellungen", "fr": "Réglages", "es": "Ajustes" },
  mainNav: { zh: '主导航', en: 'Main navigation', "zh-Hant": "主要導覽", "ja": "メインナビゲーション", "ko": "기본 탐색", "de": "Hauptnavigation", "fr": "Navigation principale", "es": "Navegación principal" },
  // pairing screen
  wordmarkSub: { zh: '光隙核心', en: 'Glint Core', "zh-Hant": "光隙核心", "ja": "Glint Core", "ko": "Glint Core", "de": "Glint Core", "fr": "Glint Core", "es": "Glint Core" },
  wordmarkMeta: { zh: '自托管 · 桌面卡片中枢', en: 'Self-hosted · home-screen card hub', "zh-Hant": "自架 · 桌面卡片中樞", "ja": "セルフホスト · ホーム画面のカードハブ", "ko": "셀프 호스팅 · 홈 화면 카드 허브", "de": "Selbst gehostet · Kartenzentrale für den Startbildschirm", "fr": "Auto-hébergé · hub de cartes pour l'écran d'accueil", "es": "Autoalojado · centro de tarjetas para tu pantalla de inicio" },
  pairIntro: {
    zh: '连接你自己的服务器后，{agent} 放置的卡片会直接呈现在手机桌面小组件上。无需注册账号。',
    en: 'Once you connect your own server, the cards {agent} places show up right on your home-screen widgets. No account needed.',
    "zh-Hant": "連接你自己的伺服器後，{agent} 放置的卡片會直接顯示在手機主畫面的小工具上。無需註冊帳號。", "ja": "自分のサーバーに接続すると、{agent} が置いたカードがホーム画面のウィジェットにそのまま表示されます。アカウント登録は不要です。", "ko": "내 서버를 연결하면 {agent}이(가) 놓은 카드가 홈 화면 위젯에 바로 나타나요. 계정은 필요 없어요.", "de": "Sobald du deinen eigenen Server verbunden hast, erscheinen die Karten von {agent} direkt auf deinen Startbildschirm-Widgets. Kein Konto nötig.", "fr": "Une fois ton propre serveur connecté, les cartes que {agent} dépose s'affichent directement sur tes widgets. Aucun compte requis.", "es": "Cuando conectes tu propio servidor, las tarjetas que {agent} deje aparecerán directamente en tus widgets. No necesitas cuenta.",
  },
  serverUrlLabel: { zh: '服务器地址 · SERVER URL', en: 'SERVER URL', "zh-Hant": "伺服器位址 · SERVER URL", "ja": "サーバー URL", "ko": "서버 URL", "de": "SERVER-URL", "fr": "URL DU SERVEUR", "es": "URL DEL SERVIDOR" },
  serverUrlAria: { zh: '服务器地址', en: 'Server address', "zh-Hant": "伺服器位址", "ja": "サーバーのアドレス", "ko": "서버 주소", "de": "Serveradresse", "fr": "Adresse du serveur", "es": "Dirección del servidor" },
  pairCodeLabel: { zh: '配对码 · PAIRING CODE', en: 'PAIRING CODE', "zh-Hant": "配對碼 · PAIRING CODE", "ja": "ペアリングコード", "ko": "페어링 코드", "de": "KOPPLUNGSCODE", "fr": "CODE D'APPAIRAGE", "es": "CÓDIGO DE EMPAREJAMIENTO" },
  pairCodeAria: { zh: '配对码', en: 'Pairing code', "zh-Hant": "配對碼", "ja": "ペアリングコード", "ko": "페어링 코드", "de": "Kopplungscode", "fr": "Code d'appairage", "es": "Código de emparejamiento" },
  pairCodePlaceholder: { zh: '输入服务器生成的 6 位配对码', en: '6-digit code from your server', "zh-Hant": "輸入伺服器產生的 6 位數配對碼", "ja": "サーバーで発行した 6 桁のコード", "ko": "서버에서 받은 6자리 코드", "de": "6-stelliger Code von deinem Server", "fr": "Code à 6 chiffres de ton serveur", "es": "Código de 6 dígitos de tu servidor" },
  pairing: { zh: '正在配对', en: 'Pairing…', "zh-Hant": "配對中", "ja": "ペアリング中…", "ko": "페어링 중…", "de": "Koppeln…", "fr": "Appairage…", "es": "Emparejando…" },
  pairSubmit: { zh: '配对并连接服务器', en: 'Pair and connect', "zh-Hant": "配對並連接伺服器", "ja": "ペアリングして接続", "ko": "페어링하고 연결", "de": "Koppeln und verbinden", "fr": "Appairer et connecter", "es": "Emparejar y conectar" },
  cancel: { zh: '取消', en: 'Cancel', "zh-Hant": "取消", "ja": "キャンセル", "ko": "취소", "de": "Abbrechen", "fr": "Annuler", "es": "Cancelar" },
  selfHostedOnly: { zh: '仅连接自托管实例', en: 'Works with self-hosted servers only', "zh-Hant": "僅支援自架伺服器", "ja": "セルフホストのサーバーのみ対応", "ko": "셀프 호스팅 서버에서만 사용할 수 있어요", "de": "Funktioniert nur mit selbst gehosteten Servern", "fr": "Fonctionne uniquement avec des serveurs auto-hébergés", "es": "Solo funciona con servidores autoalojados" },
  enterCode6: { zh: '输入 6 位配对码', en: 'Enter the 6-digit pairing code', "zh-Hant": "請輸入 6 位數配對碼", "ja": "6 桁のペアリングコードを入力してください", "ko": "6자리 페어링 코드를 입력하세요", "de": "Gib den 6-stelligen Kopplungscode ein", "fr": "Saisis le code d'appairage à 6 chiffres", "es": "Introduce el código de emparejamiento de 6 dígitos" },
  cacheEmpty: { zh: '渲染缓存已是空的', en: 'Render cache is already empty', "zh-Hant": "繪製快取已經是空的", "ja": "描画キャッシュはすでに空です", "ko": "렌더 캐시가 이미 비어 있어요", "de": "Der Render-Cache ist bereits leer", "fr": "Le cache de rendu est déjà vide", "es": "La caché de imágenes ya está vacía" },
  // banners
  syncingBanner: { zh: '正在同步卡片与桌面组件', en: 'Syncing cards and widgets', "zh-Hant": "正在同步卡片與桌面小工具", "ja": "カードとウィジェットを同期中", "ko": "카드와 위젯을 동기화하는 중", "de": "Karten und Widgets werden synchronisiert", "fr": "Synchronisation des cartes et des widgets", "es": "Sincronizando tarjetas y widgets" },
  cantReach: { zh: '连不上服务器', en: "Can't reach the server", "zh-Hant": "無法連線到伺服器", "ja": "サーバーに接続できません", "ko": "서버에 연결할 수 없어요", "de": "Server nicht erreichbar", "fr": "Serveur injoignable", "es": "No se puede acceder al servidor" },
  connectFailed: { zh: '连接失败', en: 'Connection failed', "zh-Hant": "連線失敗", "ja": "接続に失敗しました", "ko": "연결하지 못했어요", "de": "Verbindung fehlgeschlagen", "fr": "Échec de la connexion", "es": "Error de conexión" },
  keepsCache: { zh: '。桌面继续显示本地缓存。', en: '. Your home screen keeps showing the local cache.', "zh-Hant": "。主畫面會繼續顯示本機快取。", "ja": "。ホーム画面にはローカルのキャッシュが表示され続けます。", "ko": ". 홈 화면에는 로컬 캐시가 계속 표시돼요.", "de": ". Dein Startbildschirm zeigt weiter den lokalen Cache.", "fr": ". Ton écran d'accueil continue d'afficher le cache local.", "es": ". Tu pantalla de inicio sigue mostrando la caché local." },
  retry: { zh: '重试连接', en: 'Retry', "zh-Hant": "重試連線", "ja": "再接続", "ko": "다시 연결", "de": "Erneut versuchen", "fr": "Réessayer", "es": "Reintentar" },
  checkAddress: { zh: '检查地址', en: 'Check address', "zh-Hant": "檢查位址", "ja": "アドレスを確認", "ko": "주소 확인", "de": "Adresse prüfen", "fr": "Vérifier l'adresse", "es": "Revisar dirección" },
  // widgets tab
  noWidgets: { zh: '桌面上还没有小组件', en: 'No widgets on your home screen yet', "zh-Hant": "主畫面上還沒有小工具", "ja": "ホーム画面にウィジェットがありません", "ko": "홈 화면에 위젯이 아직 없어요", "de": "Noch keine Widgets auf dem Startbildschirm", "fr": "Aucun widget sur ton écran d'accueil", "es": "Aún no hay widgets en tu pantalla de inicio" },
  addWidgetIntro: { zh: '卡片只显示在手机桌面上，请先添加一个小组件：', en: 'Cards only appear on your home screen, so add a widget first:', "zh-Hant": "卡片只會顯示在手機主畫面上，請先新增一個小工具：", "ja": "カードはホーム画面にだけ表示されます。まずウィジェットを追加してください：", "ko": "카드는 홈 화면에만 표시돼요. 먼저 위젯을 추가하세요:", "de": "Karten erscheinen nur auf dem Startbildschirm. Füge zuerst ein Widget hinzu:", "fr": "Les cartes n'apparaissent que sur l'écran d'accueil. Ajoute d'abord un widget :", "es": "Las tarjetas solo aparecen en la pantalla de inicio, así que primero añade un widget:" },
  step1: { zh: '回到手机桌面，长按任意空白处', en: 'Go to your home screen and long-press an empty spot', "zh-Hant": "回到手機主畫面，長按任一空白處", "ja": "ホーム画面に戻り、空いている場所を長押しします", "ko": "홈 화면으로 가서 빈 곳을 길게 누르세요", "de": "Geh zum Startbildschirm und halte eine freie Stelle gedrückt", "fr": "Va sur ton écran d'accueil et appuie longuement sur un emplacement vide", "es": "Ve a la pantalla de inicio y mantén pulsado un espacio vacío" },
  step2: { zh: '点开「小组件」，找到 GlintCore', en: 'Open "Widgets" and find GlintCore', "zh-Hant": "開啟「小工具」，找到 GlintCore", "ja": "「ウィジェット」を開き、GlintCore を探します", "ko": "「위젯」을 열고 GlintCore를 찾으세요", "de": "Öffne „Widgets“ und such GlintCore", "fr": "Ouvre « Widgets » et trouve GlintCore", "es": "Abre «Widgets» y busca GlintCore" },
  step3: { zh: '拖放到桌面后，回到这里即可选择谁来管', en: 'Drop it on the home screen, then come back here to choose who manages it', "zh-Hant": "拖放到主畫面後，回到這裡即可選擇由誰管理", "ja": "ホーム画面に置いたら、ここに戻って管理する人を選びます", "ko": "홈 화면에 놓은 다음 여기로 돌아와 관리 주체를 고르세요", "de": "Zieh es auf den Startbildschirm und komm dann hierher zurück, um die Verwaltung festzulegen", "fr": "Dépose-le sur l'écran d'accueil, puis reviens ici pour choisir qui le gère", "es": "Suéltalo en la pantalla de inicio y vuelve aquí para elegir quién lo gestiona" },
  refreshWidgets: { zh: '刷新检测桌面小组件', en: 'Refresh widget detection', "zh-Hant": "重新偵測桌面小工具", "ja": "ウィジェットを再検出", "ko": "위젯 다시 찾기", "de": "Widget-Erkennung aktualisieren", "fr": "Actualiser la détection des widgets", "es": "Actualizar detección de widgets" },
  tapToEdit: { zh: '点按条目修改「谁管」或切换卡片', en: 'Tap an item to change who manages it or switch the card', "zh-Hant": "點按項目可變更「誰管」或切換卡片", "ja": "項目をタップすると、管理者の変更やカードの切り替えができます", "ko": "항목을 탭하면 관리 주체를 바꾸거나 카드를 전환할 수 있어요", "de": "Tippe auf einen Eintrag, um die Verwaltung oder die Karte zu ändern", "fr": "Touche un élément pour changer son gestionnaire ou sa carte", "es": "Toca un elemento para cambiar quién lo gestiona o la tarjeta" },
  filterAria: { zh: '按管理方式过滤', en: 'Filter by manager', "zh-Hant": "依管理方式篩選", "ja": "管理者で絞り込む", "ko": "관리 주체별로 필터링", "de": "Nach Verwaltung filtern", "fr": "Filtrer par gestionnaire", "es": "Filtrar por gestor" },
  all: { zh: '全部', en: 'All', "zh-Hant": "全部", "ja": "すべて", "ko": "전체", "de": "Alle", "fr": "Tous", "es": "Todos" },
  emptyFilter: { zh: '这一栏没有小组件', en: 'No widgets here', "zh-Hant": "這個分類沒有小工具", "ja": "ここにはウィジェットがありません", "ko": "여기에는 위젯이 없어요", "de": "Hier gibt es keine Widgets", "fr": "Aucun widget ici", "es": "No hay widgets aquí" },
  widgetNumber: { zh: '{n} 号', en: '#{n}', "zh-Hant": "#{n}", "ja": "#{n}", "ko": "#{n}", "de": "Nr. {n}", "fr": "n° {n}", "es": "n.º {n}" },
  currentCard: { zh: '当前显示卡片', en: 'Showing card', "zh-Hant": "目前顯示的卡片", "ja": "表示中のカード", "ko": "표시 중인 카드", "de": "Angezeigte Karte", "fr": "Carte affichée", "es": "Tarjeta mostrada" },
  noCardPicked: { zh: '未指定卡片', en: 'No card picked', "zh-Hant": "未指定卡片", "ja": "カード未選択", "ko": "선택된 카드 없음", "de": "Keine Karte gewählt", "fr": "Aucune carte choisie", "es": "Sin tarjeta elegida" },
  longPressHint: { zh: '长按手机桌面可增删小组件', en: 'Long-press your home screen to add or remove widgets', "zh-Hant": "長按主畫面即可新增或移除小工具", "ja": "ホーム画面を長押しすると、ウィジェットを追加・削除できます", "ko": "홈 화면을 길게 누르면 위젯을 추가하거나 삭제할 수 있어요", "de": "Halte den Startbildschirm gedrückt, um Widgets hinzuzufügen oder zu entfernen", "fr": "Appuie longuement sur l'écran d'accueil pour ajouter ou retirer des widgets", "es": "Mantén pulsada la pantalla de inicio para añadir o quitar widgets" },
  managerAgent: { zh: '{agent} 管', en: '{agent}', "zh-Hant": "{agent}", "ja": "{agent}", "ko": "{agent}", "de": "{agent}", "fr": "{agent}", "es": "{agent}" },
  managerUser: { zh: '我管', en: 'Me', "zh-Hant": "我", "ja": "自分", "ko": "나", "de": "Ich", "fr": "Moi", "es": "Yo" },
  managerShared: { zh: '一起管', en: 'Both of us', "zh-Hant": "一起", "ja": "ふたり", "ko": "함께", "de": "Wir beide", "fr": "Nous deux", "es": "Los dos" },
  // storage tab
  totalUsed: { zh: '本机共占用空间', en: 'Space used on this phone', "zh-Hant": "本機已用空間", "ja": "この端末の使用容量", "ko": "이 휴대폰에서 사용 중인 공간", "de": "Belegter Speicher auf diesem Handy", "fr": "Espace utilisé sur ce téléphone", "es": "Espacio usado en este teléfono" },
  cardsSize: { zh: '卡片 {size}', en: 'Cards {size}', "zh-Hant": "卡片 {size}", "ja": "カード {size}", "ko": "카드 {size}", "de": "Karten {size}", "fr": "Cartes {size}", "es": "Tarjetas {size}" },
  renderedSize: { zh: '画好的图 {size}', en: 'Rendered images {size}', "zh-Hant": "繪製好的圖片 {size}", "ja": "描画済み画像 {size}", "ko": "그려 둔 이미지 {size}", "de": "Gerenderte Bilder {size}", "fr": "Images générées {size}", "es": "Imágenes generadas {size}" },
  clearRendered: { zh: '清理画好的图', en: 'Clear rendered images', "zh-Hant": "清除繪製好的圖片", "ja": "描画済み画像を消去", "ko": "그려 둔 이미지 지우기", "de": "Gerenderte Bilder löschen", "fr": "Supprimer les images générées", "es": "Borrar imágenes generadas" },
  tabStored: { zh: '手机上存的卡 ({n})', en: 'On this phone ({n})', "zh-Hant": "手機上的卡片 ({n})", "ja": "端末内のカード ({n})", "ko": "휴대폰에 저장된 카드 ({n})", "de": "Auf diesem Handy ({n})", "fr": "Sur ce téléphone ({n})", "es": "En este teléfono ({n})" },
  tabDiscarded: { zh: '不要的 ({n})', en: 'Discarded ({n})', "zh-Hant": "不要的 ({n})", "ja": "不要 ({n})", "ko": "필요 없는 카드 ({n})", "de": "Verworfen ({n})", "fr": "Écartées ({n})", "es": "Descartadas ({n})" },
  noStored: { zh: '手机上暂无已存卡片', en: 'No cards stored on this phone', "zh-Hant": "手機上沒有已儲存的卡片", "ja": "端末に保存されたカードはありません", "ko": "휴대폰에 저장된 카드가 없어요", "de": "Keine Karten auf diesem Handy gespeichert", "fr": "Aucune carte enregistrée sur ce téléphone", "es": "No hay tarjetas guardadas en este teléfono" },
  noDiscarded: { zh: '暂无不要的卡片', en: 'No discarded cards', "zh-Hant": "沒有不要的卡片", "ja": "不要なカードはありません", "ko": "필요 없는 카드가 없어요", "de": "Keine verworfenen Karten", "fr": "Aucune carte écartée", "es": "No hay tarjetas descartadas" },
  discard: { zh: '不要这张', en: 'Discard', "zh-Hant": "不要這張", "ja": "不要にする", "ko": "필요 없어요", "de": "Verwerfen", "fr": "Écarter", "es": "Descartar" },
  restore: { zh: '恢复', en: 'Restore', "zh-Hant": "復原", "ja": "戻す", "ko": "복원", "de": "Wiederherstellen", "fr": "Restaurer", "es": "Restaurar" },
  // settings tab
  serverAndPairing: { zh: '服务器地址与配对', en: 'Server & pairing', "zh-Hant": "伺服器與配對", "ja": "サーバーとペアリング", "ko": "서버 및 페어링", "de": "Server & Kopplung", "fr": "Serveur et appairage", "es": "Servidor y emparejamiento" },
  disconnected: { zh: '已断开', en: 'Disconnected', "zh-Hant": "已中斷連線", "ja": "切断済み", "ko": "연결 끊김", "de": "Getrennt", "fr": "Déconnecté", "es": "Desconectado" },
  paired: { zh: '已配对', en: 'Paired', "zh-Hant": "已配對", "ja": "ペアリング済み", "ko": "페어링됨", "de": "Gekoppelt", "fr": "Appairé", "es": "Emparejado" },
  assistantName: { zh: '助手称呼', en: 'Assistant name', "zh-Hant": "助手稱呼", "ja": "アシスタント名", "ko": "어시스턴트 이름", "de": "Name des Assistenten", "fr": "Nom de l'assistant", "es": "Nombre del asistente" },
  assistantNameHint: { zh: '用于「{agent} 管」与推送提示', en: 'Shown as the manager name and in notifications', "zh-Hant": "用於顯示管理者名稱與通知", "ja": "管理者名や通知に表示されます", "ko": "관리 주체 이름과 알림에 표시돼요", "de": "Wird als Verwaltername und in Benachrichtigungen angezeigt", "fr": "Affiché comme nom du gestionnaire et dans les notifications", "es": "Se muestra como nombre del gestor y en las notificaciones" },
  chimeRow: { zh: '{agent} 放了东西时叮一声', en: 'Ding when {agent} puts something up', "zh-Hant": "{agent} 放了東西時響一聲", "ja": "{agent} が何か置いたら音で知らせる", "ko": "{agent}이(가) 무언가를 놓으면 소리 내기", "de": "Ton, wenn {agent} etwas ablegt", "fr": "Son quand {agent} dépose quelque chose", "es": "Sonar cuando {agent} deje algo" },
  notifyRow: { zh: '通知栏也提醒一下', en: 'Also show a notification', "zh-Hant": "同時顯示通知", "ja": "通知も表示する", "ko": "알림도 표시", "de": "Auch eine Benachrichtigung zeigen", "fr": "Afficher aussi une notification", "es": "Mostrar también una notificación" },
  quietRow: { zh: '夜里 0 点到 8 点不响', en: 'Silent from 0:00 to 8:00', "zh-Hant": "0:00 到 8:00 靜音", "ja": "0:00〜8:00 は鳴らさない", "ko": "0:00~8:00에는 소리 끄기", "de": "Stumm von 0:00 bis 8:00 Uhr", "fr": "Silence de 0 h à 8 h", "es": "Silencio de 0:00 a 8:00" },
  exactAlarms: { zh: '定时卡按时出现', en: 'Timed cards appear on time', "zh-Hant": "定時卡片準時出現", "ja": "時刻指定のカードを時間どおりに表示", "ko": "예약 카드를 제시간에 표시", "de": "Zeitkarten erscheinen pünktlich", "fr": "Les cartes programmées apparaissent à l'heure", "es": "Las tarjetas programadas aparecen a su hora" },
  allowed: { zh: '已允许', en: 'Allowed', "zh-Hant": "已允許", "ja": "許可済み", "ko": "허용됨", "de": "Erlaubt", "fr": "Autorisé", "es": "Permitido" },
  goSettings: { zh: '去设置', en: 'Open settings', "zh-Hant": "前往設定", "ja": "設定を開く", "ko": "설정 열기", "de": "Einstellungen öffnen", "fr": "Ouvrir les réglages", "es": "Abrir ajustes" },
  language: { zh: '语言', en: 'Language', "zh-Hant": "語言", "ja": "言語", "ko": "언어", "de": "Sprache", "fr": "Langue", "es": "Idioma" },
  langSystem: { zh: '跟随系统', en: 'Follow system', "zh-Hant": "跟隨系統", "ja": "システムに合わせる", "ko": "시스템 설정 따르기", "de": "Systemsprache", "fr": "Suivre le système", "es": "Seguir el sistema" },
  langZh: { zh: '中文', en: '中文', "zh-Hant": "中文", "ja": "中文", "ko": "中文", "de": "中文", "fr": "中文", "es": "中文" },
  langEn: { zh: 'English', en: 'English', "zh-Hant": "English", "ja": "English", "ko": "English", "de": "English", "fr": "English", "es": "English" },
  debug: { zh: '调试', en: 'Debug', "zh-Hant": "偵錯", "ja": "デバッグ", "ko": "디버그", "de": "Debug", "fr": "Débogage", "es": "Depuración" },
  scaleX: { zh: '宽度系数', en: 'Width factor', "zh-Hant": "寬度係數", "ja": "幅の係数", "ko": "너비 배율", "de": "Breitenfaktor", "fr": "Facteur de largeur", "es": "Factor de ancho" },
  scaleY: { zh: '高度系数', en: 'Height factor', "zh-Hant": "高度係數", "ja": "高さの係数", "ko": "높이 배율", "de": "Höhenfaktor", "fr": "Facteur de hauteur", "es": "Factor de alto" },
  saveRedraw: { zh: '保存并重画', en: 'Save and redraw', "zh-Hant": "儲存並重繪", "ja": "保存して再描画", "ko": "저장하고 다시 그리기", "de": "Speichern und neu zeichnen", "fr": "Enregistrer et redessiner", "es": "Guardar y redibujar" },
  copyDiag: { zh: '复制诊断', en: 'Copy diagnostics', "zh-Hant": "複製診斷資訊", "ja": "診断情報をコピー", "ko": "진단 정보 복사", "de": "Diagnose kopieren", "fr": "Copier le diagnostic", "es": "Copiar diagnóstico" },
  syncNow: { zh: '马上同步', en: 'Sync now', "zh-Hant": "立即同步", "ja": "今すぐ同期", "ko": "지금 동기화", "de": "Jetzt synchronisieren", "fr": "Synchroniser", "es": "Sincronizar ahora" },
  redrawAll: { zh: '全部重画', en: 'Redraw all', "zh-Hant": "全部重繪", "ja": "すべて再描画", "ko": "모두 다시 그리기", "de": "Alle neu zeichnen", "fr": "Tout redessiner", "es": "Redibujar todo" },
  // widget sheet
  widgetTitle: { zh: '{n} 号小组件', en: 'Widget #{n}', "zh-Hant": "小工具 #{n}", "ja": "ウィジェット #{n}", "ko": "위젯 #{n}", "de": "Widget Nr. {n}", "fr": "Widget n° {n}", "es": "Widget n.º {n}" },
  closeSheet: { zh: '关闭小组件设置', en: 'Close widget settings', "zh-Hant": "關閉小工具設定", "ja": "ウィジェット設定を閉じる", "ko": "위젯 설정 닫기", "de": "Widget-Einstellungen schließen", "fr": "Fermer les réglages du widget", "es": "Cerrar ajustes del widget" },
  whoManages: { zh: '谁来管这块小组件', en: 'Who manages this widget', "zh-Hant": "誰來管理這個小工具", "ja": "このウィジェットの管理者", "ko": "이 위젯을 관리할 주체", "de": "Wer dieses Widget verwaltet", "fr": "Qui gère ce widget", "es": "Quién gestiona este widget" },
  descAgent: { zh: '由助手自动换卡', en: 'The assistant swaps cards', "zh-Hant": "由助手自動換卡", "ja": "アシスタントがカードを切り替えます", "ko": "어시스턴트가 카드를 바꿔요", "de": "Der Assistent wechselt die Karten", "fr": "L'assistant change les cartes", "es": "El asistente cambia las tarjetas" },
  descUser: { zh: '固定显示所选卡', en: 'Always shows the card you pick', "zh-Hant": "固定顯示你選的卡片", "ja": "選んだカードを表示し続けます", "ko": "고른 카드를 계속 표시해요", "de": "Zeigt immer die gewählte Karte", "fr": "Affiche toujours la carte choisie", "es": "Muestra siempre la tarjeta que elijas" },
  descShared: { zh: '双方均可切换', en: 'Either of you can switch', "zh-Hant": "雙方都能切換", "ja": "どちらでも切り替えられます", "ko": "둘 다 바꿀 수 있어요", "de": "Ihr könnt beide wechseln", "fr": "Vous pouvez tous deux changer", "es": "Cualquiera de los dos puede cambiar" },
  pickCard: { zh: '选择显示的卡片（仅名称与大小）', en: 'Choose a card to show (name and size only)', "zh-Hant": "選擇要顯示的卡片（僅顯示名稱與大小）", "ja": "表示するカードを選択（名前とサイズのみ）", "ko": "표시할 카드 선택 (이름과 크기만 표시)", "de": "Karte zur Anzeige wählen (nur Name und Größe)", "fr": "Choisis une carte à afficher (nom et taille seulement)", "es": "Elige una tarjeta para mostrar (solo nombre y tamaño)" },
  widgetReminders: { zh: '这个小组件的提醒', en: "This widget's reminders", "zh-Hant": "這個小工具的提醒", "ja": "このウィジェットのリマインダー", "ko": "이 위젯의 알림", "de": "Erinnerungen dieses Widgets", "fr": "Rappels de ce widget", "es": "Recordatorios de este widget" },
  cardReminders: { zh: '跟着这张卡片走的提醒', en: "This card's reminders", "zh-Hant": "跟著這張卡片的提醒", "ja": "このカードのリマインダー", "ko": "이 카드의 알림", "de": "Erinnerungen dieser Karte", "fr": "Rappels de cette carte", "es": "Recordatorios de esta tarjeta" },
  ok: { zh: '确定', en: 'OK', "zh-Hant": "確定", "ja": "OK", "ko": "확인", "de": "OK", "fr": "OK", "es": "OK" },
  // server sheet
  newServerAria: { zh: '新的服务器地址', en: 'New server address', "zh-Hant": "新的伺服器位址", "ja": "新しいサーバーのアドレス", "ko": "새 서버 주소", "de": "Neue Serveradresse", "fr": "Nouvelle adresse de serveur", "es": "Nueva dirección de servidor" },
  unpair: { zh: '解除配对', en: 'Unpair', "zh-Hant": "解除配對", "ja": "ペアリング解除", "ko": "페어링 해제", "de": "Kopplung aufheben", "fr": "Dissocier", "es": "Desemparejar" },
  rePair: { zh: '重新配对', en: 'Pair again', "zh-Hant": "重新配對", "ja": "再ペアリング", "ko": "다시 페어링", "de": "Neu koppeln", "fr": "Réappairer", "es": "Emparejar de nuevo" },
  // agent name sheet
  agentHint: { zh: '默认「AI」，修改后会同步替换应用内所有提示文案', en: 'Default is "AI". Changing it updates every message in the app', "zh-Hant": "預設為「AI」，修改後會同步更新應用程式內的所有提示文字", "ja": "初期値は「AI」です。変更すると、アプリ内のすべてのメッセージに反映されます", "ko": "기본값은 「AI」예요. 바꾸면 앱 안의 모든 문구에 반영돼요", "de": "Standard ist „AI“. Eine Änderung gilt für alle Texte in der App", "fr": "« AI » par défaut. Le modifier change tous les messages de l'app", "es": "Por defecto es «AI». Al cambiarlo se actualizan todos los mensajes de la app" },
  agentPlaceholder: { zh: '例如：AI / 小星 / 助手', en: 'e.g. AI / Star / Helper', "zh-Hant": "例如：AI / 小星 / 助手", "ja": "例：AI / ほし / アシスタント", "ko": "예: AI / 별이 / 도우미", "de": "z. B. AI / Stern / Helfer", "fr": "p. ex. AI / Étoile / Aide", "es": "p. ej. AI / Estrella / Ayuda" },
  saveName: { zh: '保存称呼', en: 'Save name', "zh-Hant": "儲存稱呼", "ja": "名前を保存", "ko": "이름 저장", "de": "Namen speichern", "fr": "Enregistrer le nom", "es": "Guardar nombre" },
  // music tab
  musicSettings: { zh: "音乐设置", en: "Music settings", "zh-Hant": "音樂設定", ja: "ミュージック設定", ko: "음악 설정", de: "Musik-Einstellungen", fr: "Réglages musique", es: "Ajustes de música" },
  musicPrefsHint: { zh: "这些开关由服务器执行：关掉以后，{agent} 就是想做也做不了。", en: "These switches are enforced by your server: when one is off, {agent} cannot do it even if it tries.", "zh-Hant": "這些開關由伺服器執行：關掉之後，{agent} 就算想做也做不了。", ja: "これらのスイッチはサーバーが守ります。オフにすると、{agent} は試みてもできません。", ko: "이 스위치는 서버가 직접 지킵니다. 끄면 {agent}이(가) 시도해도 할 수 없어요.", de: "Diese Schalter setzt dein Server durch: Ist einer aus, kann {agent} es nicht tun, auch nicht versuchsweise.", fr: "Ton serveur fait respecter ces réglages : une fois désactivé, {agent} ne peut pas le faire, même en essayant.", es: "Tu servidor hace cumplir estos ajustes: si uno está apagado, {agent} no puede hacerlo aunque lo intente." },
  musicPrefRecord: { zh: "记录播放历史", en: "Keep play history", "zh-Hant": "記錄播放歷史", ja: "再生履歴を残す", ko: "재생 기록 남기기", de: "Wiedergabeverlauf speichern", fr: "Garder l'historique d'écoute", es: "Guardar el historial de reproducción" },
  musicPrefSees: { zh: "{agent} 能看播放历史", en: "{agent} can see play history", "zh-Hant": "{agent} 能看播放歷史", ja: "{agent} が再生履歴を見られる", ko: "{agent}이(가) 재생 기록을 볼 수 있음", de: "{agent} darf den Verlauf sehen", fr: "{agent} peut voir l'historique", es: "{agent} puede ver el historial" },
  musicPrefTell: { zh: "放完告诉 {agent}", en: "Tell {agent} after each song", "zh-Hant": "放完告訴 {agent}", ja: "1 曲ごとに {agent} に知らせる", ko: "한 곡이 끝날 때마다 {agent}에게 알리기", de: "{agent} nach jedem Song Bescheid geben", fr: "Prévenir {agent} après chaque morceau", es: "Avisar a {agent} tras cada canción" },
  musicPrefQueue: { zh: "{agent} 能塞下一首", en: "{agent} can queue the next song", "zh-Hant": "{agent} 能塞下一首", ja: "{agent} が次の曲を差し込める", ko: "{agent}이(가) 다음 곡을 끼워 넣을 수 있음", de: "{agent} darf den nächsten Song einreihen", fr: "{agent} peut ajouter le morceau suivant", es: "{agent} puede poner la siguiente canción" },
  musicPrefLists: { zh: "{agent} 能改歌单", en: "{agent} can edit playlists", "zh-Hant": "{agent} 能改歌單", ja: "{agent} がプレイリストを編集できる", ko: "{agent}이(가) 플레이리스트를 고칠 수 있음", de: "{agent} darf Playlists ändern", fr: "{agent} peut modifier les playlists", es: "{agent} puede editar las listas" },
  musicClearPlays: { zh: "清空播放历史", en: "Clear play history", "zh-Hant": "清空播放歷史", ja: "再生履歴を消去", ko: "재생 기록 지우기", de: "Verlauf löschen", fr: "Effacer l'historique", es: "Borrar el historial" },
  musicClearConfirm: { zh: "确定清空？已记的播放历史会从服务器删掉。", en: "Clear it? The play history on your server will be deleted.", "zh-Hant": "確定清空？已記的播放歷史會從伺服器刪除。", ja: "消去しますか？サーバー上の再生履歴が削除されます。", ko: "지울까요? 서버의 재생 기록이 삭제돼요.", de: "Wirklich löschen? Der Verlauf auf deinem Server wird entfernt.", fr: "Effacer ? L'historique sur ton serveur sera supprimé.", es: "¿Borrar? Se eliminará el historial de tu servidor." },
  musicClearYes: { zh: "确定清空", en: "Yes, clear", "zh-Hant": "確定清空", ja: "消去する", ko: "지우기", de: "Ja, löschen", fr: "Oui, effacer", es: "Sí, borrar" },
  musicCancel: { zh: "取消", en: "Cancel", "zh-Hant": "取消", ja: "キャンセル", ko: "취소", de: "Abbrechen", fr: "Annuler", es: "Cancelar" },
  musicCleared: { zh: "已清空", en: "Cleared", "zh-Hant": "已清空", ja: "消去しました", ko: "지웠어요", de: "Gelöscht", fr: "Effacé", es: "Borrado" },
  musicPrefsError: { zh: "没改成：连不上服务器", en: "Not saved: can't reach your server", "zh-Hant": "沒改成：連不上伺服器", ja: "変更できませんでした：サーバーに接続できません", ko: "저장되지 않았어요: 서버에 연결할 수 없어요", de: "Nicht gespeichert: Server nicht erreichbar", fr: "Non enregistré : serveur injoignable", es: "No se guardó: no hay conexión con el servidor" },
  musicPicked: { zh: "{agent} 点的", en: "Picked by {agent}", "zh-Hant": "{agent} 點的", ja: "{agent} が選んだ曲", ko: "{agent}이(가) 고른 곡", de: "Von {agent} ausgesucht", fr: "Choisi par {agent}", es: "Elegida por {agent}" },
  musicTab: { zh: "音乐", en: "Music", "zh-Hant": "音樂", ja: "ミュージック", ko: "음악", de: "Musik", fr: "Musique", es: "Música" },
  musicLoading: { zh: "正在加载…", en: "Loading…", "zh-Hant": "載入中…", ja: "読み込み中…", ko: "불러오는 중…", de: "Wird geladen…", fr: "Chargement…", es: "Cargando…" },
  musicEmpty: { zh: "还没有歌单。{agent} 建了歌单以后会出现在这里。", en: "No playlists yet. Playlists {agent} makes will show up here.", "zh-Hant": "還沒有歌單。{agent} 建立歌單後會出現在這裡。", ja: "まだプレイリストがありません。{agent} が作ったプレイリストがここに表示されます。", ko: "아직 플레이리스트가 없어요. {agent}이(가) 만든 플레이리스트가 여기에 나타나요.", de: "Noch keine Playlists. Playlists von {agent} erscheinen hier.", fr: "Pas encore de playlist. Celles que {agent} crée apparaîtront ici.", es: "Aún no hay listas. Las que cree {agent} aparecerán aquí." },
  musicBack: { zh: "返回", en: "Back", "zh-Hant": "返回", ja: "戻る", ko: "뒤로", de: "Zurück", fr: "Retour", es: "Atrás" },
  musicPlayAll: { zh: "播放全部", en: "Play all", "zh-Hant": "全部播放", ja: "すべて再生", ko: "전체 재생", de: "Alle abspielen", fr: "Tout lire", es: "Reproducir todo" },
  musicShuffle: { zh: "随机播放", en: "Shuffle", "zh-Hant": "隨機播放", ja: "シャッフル", ko: "셔플", de: "Zufällig", fr: "Aléatoire", es: "Aleatorio" },
  musicSongs: { zh: "{n} 首", en: "{n} SONGS", "zh-Hant": "{n} 首", ja: "{n} 曲", ko: "{n}곡", de: "{n} SONGS", fr: "{n} TITRES", es: "{n} CANCIONES" },
  musicPlayPause: { zh: "播放或暂停", en: "Play or pause", "zh-Hant": "播放或暫停", ja: "再生／一時停止", ko: "재생/일시정지", de: "Abspielen oder Pause", fr: "Lecture ou pause", es: "Reproducir o pausar" },
  musicProgress: { zh: "播放进度", en: "Playback position", "zh-Hant": "播放進度", ja: "再生位置", ko: "재생 위치", de: "Wiedergabeposition", fr: "Position de lecture", es: "Posición" },
  musicBuffering: { zh: "加载中", en: "Loading", "zh-Hant": "載入中", ja: "読み込み中", ko: "불러오는 중", de: "Lädt", fr: "Chargement", es: "Cargando" },
  musicPrev: { zh: "上一首", en: "Previous", "zh-Hant": "上一首", ja: "前の曲", ko: "이전 곡", de: "Zurück", fr: "Précédent", es: "Anterior" },
  musicNext: { zh: "下一首", en: "Next", "zh-Hant": "下一首", ja: "次の曲", ko: "다음 곡", de: "Weiter", fr: "Suivant", es: "Siguiente" },
  musicRepeat: { zh: "循环", en: "Repeat", "zh-Hant": "循環", ja: "リピート", ko: "반복", de: "Wiederholen", fr: "Répéter", es: "Repetir" },
  musicNoLyric: { zh: "这首没有歌词", en: "No lyrics for this song", "zh-Hant": "這首沒有歌詞", ja: "この曲には歌詞がありません", ko: "이 곡은 가사가 없어요", de: "Keine Liedtexte", fr: "Pas de paroles", es: "Sin letra" },
} as const;

export type Key = keyof typeof dict;
export type T = (key: Key, vars?: Record<string, string | number>) => string;

function guess(): Lang {
  const n = (typeof navigator !== 'undefined' && navigator.language) || 'en';
  if (/^zh/i.test(n)) return /hant|tw|hk|mo/i.test(n) ? 'zh-Hant' : 'zh';
  const l = n.slice(0, 2).toLowerCase() as Lang;
  return LANGS.includes(l) ? l : 'en';
}

export function makeT(lang: Lang | undefined): T {
  const l: Lang = lang && LANGS.includes(lang) ? lang : guess();
  return (key, vars) => {
    const row = dict[key] as Partial<Record<Lang, string>>;
    let s: string = row[l] ?? row.en ?? '';
    if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
    return s;
  };
}

/** Keep <html lang> and the font stack in step with the language. */
export function applyDocumentLang(lang: Lang | undefined) {
  const l: Lang = lang && LANGS.includes(lang) ? lang : guess();
  document.documentElement.lang = l === 'zh' ? 'zh-CN' : l === 'zh-Hant' ? 'zh-TW' : l;
}
