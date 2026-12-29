/*
 * i18n.js - Hỗ trợ đa ngôn ngữ (Tiếng Việt / English) cho Máy đọc ebook.
 */
(function () {
  'use strict';

  var STORAGE_KEY = 'ebook_reader_ui_lang';

  var DICT = {
    vi: {
      appName: 'Máy đọc ebook',
      readingNow: 'Đang đọc',
      verTitle: 'Phiên bản hiện tại',
      ambBtnTitle: 'Bật/tắt nhạc nền dịu nhẹ',
      ambBtnAria: 'Nhạc nền đọc sách',
      themeBtnTitle: 'Đổi giao diện (Sáng / Sepia / Tối)',
      themeBtnAria: 'Đổi giao diện Sáng / Sepia / Tối',
      focusBtnTitle: 'Chế độ tập trung (phím F)',
      focusBtnAria: 'Chế độ tập trung',
      searchBtnTitle: 'Tìm kiếm toàn sách (Ctrl+F)',
      searchBtnAria: 'Tìm trong sách',
      bmBtnTitle: 'Đánh dấu câu hiện tại (Bookmark)',
      bmBtnAria: 'Đánh dấu câu đang đọc',
      libBtn: 'Tủ sách',
      libBtnTitle: 'Tủ sách cá nhân & Từ vựng đã lưu',
      trBtn: 'Dịch VI',
      trBtnTitle: 'Bật/tắt dịch trang sang tiếng Việt',
      trSbsBtnTitle: 'Chế độ song ngữ side-by-side (trái EN · phải VI)',
      tocBtn: 'Mục lục',
      openEbook: 'Mở ebook',
      pasteBtn: 'Dán văn bản',
      donateBtn: 'Ủng hộ',
      donateBtnTitle: 'Ủng hộ tác giả (MoMo / PayPal)',

      prevPage: 'Trang trước (←)',
      nextPage: 'Trang sau (→)',
      prevPageAria: 'Lật về trang trước',
      nextPageAria: 'Lật sang trang sau',
      sbsOrig: 'Bản gốc (EN)',
      sbsVi: 'Tiếng Việt (VI)',

      spCloseAria: 'Đóng side panel',
      spCloseTitle: 'Đóng (Esc)',
      tabToc: 'Mục lục',
      tabLib: 'Tủ sách',
      tabSearch: 'Tìm',
      tabAi: 'AI',
      tabPaste: 'Dán',
      tabLook: 'Hiển thị',
      tabAmb: 'Nhạc nền',
      tabTr: 'Dịch',
      tabSettings: 'Cài đặt',
      tabDonate: 'Ủng hộ',

      panel_toc: 'Mục lục & Đánh dấu',
      panel_lib: 'Tủ sách & Từ vựng',
      panel_search: 'Tìm kiếm trong sách',
      panel_sum: 'Trung tâm AI',
      panel_paste: 'Dán văn bản',
      panel_look: 'Hiển thị & Hình nền',
      panel_amb: 'Nhạc nền đọc sách',
      panel_tr: 'Dịch sang tiếng Việt',
      panel_settings: 'Cài đặt',
      panel_donate: 'Ủng hộ tác giả',

      tocChapters: 'Chương',
      tocBookmarks: 'Đánh dấu',
      tocOpenAi: 'Tách chương (AI / Thuật toán)…',
      libRecent: 'Sách gần đây',
      libVocab: 'Từ vựng',
      searchPlaceholder: 'Nhập từ khóa, tên nhân vật...',
      searchGo: 'Tìm',

      aiConfigTitle: 'Cấu hình AI & Model nhỏ',
      aiModeAuto: 'Tự động',
      aiPresetCloud: 'API đám mây',
      aiPresetCloudSub: 'OpenAI / Gemini / DeepSeek',
      aiPresetOllama: 'Ollama trên máy',
      aiPresetOllamaSub: 'Offline · Không tốn phí',
      aiApiBase: 'Địa chỉ API',
      aiApiKey: 'Khóa API (bỏ trống nếu dùng Ollama)',
      aiApiModel: 'Model đang dùng',
      aiPullLabel: 'Tải thêm model nhỏ (qua Ollama)',
      aiCheckBtn: 'Kiểm tra máy',
      aiPullBtn: 'Tải model',
      aiPullHint: 'Dùng chung cho Tóm tắt AI, Podcast AI, Tách chương AI và Dịch AI.',
      sumTitle: 'Tóm tắt nhanh chương',
      sumRefresh: 'Tạo lại',
      sumPlaceholder: 'Nhấn nút “Tạo lại” để tóm tắt nhanh chương đang đọc (tự chạy offline nếu chưa có AI, hoặc dùng model bạn đã cấu hình ở trên).',
      podTitle: 'Podcast chương này (2 giọng)',
      podOffline: 'Offline',
      podOfflineSub: 'Hỏi–đáp nhanh',
      podAiSub: 'Đối thoại tự nhiên',
      podLangLabel: 'Ngôn ngữ kịch bản',
      podLangVi: 'Tiếng Việt (100% — tự dịch nếu sách ngoại ngữ)',
      podLangEn: 'English (100% tiếng Anh)',
      podLangAuto: 'Tự theo ngôn ngữ sách (đồng nhất 1 thứ tiếng)',
      podScriptBtn: 'Tạo kịch bản',
      podRenderBtn: 'Tạo & Nghe',
      podScriptPlaceholder: 'Kịch bản dạng A: ... / B: ... sẽ hiện ở đây (bạn có thể chỉnh sửa trước khi tạo âm thanh).',
      podDl: 'Tải tệp .wav',
      rechapterTitle: 'Tách chương thông minh',
      rechapterAlgo: 'Tách tự động',
      rechapterAi: 'Tách AI',

      uiLangLabel: 'Ngôn ngữ giao diện',
      uiLangAuto: 'Tự động (theo trình duyệt)',
      engineLabel: 'Nguồn giọng đọc',
      engineWeb: 'Giọng của thiết bị',
      enginePiper: 'Piper offline (tải model tiếng Việt)',
      engineApi: 'API TTS (tương thích OpenAI)',
      voiceLabel: 'Giọng đọc',
      piperVoiceLabel: 'Giọng Piper',
      piperGet: 'Tải giọng',
      piperDel: 'Xóa khỏi máy',
      piperMore: 'Thêm giọng Piper khác',
      customAdd: 'Thêm giọng',
      testVoiceLabel: 'Nghe thử',
      testVoiceBtn: 'Thử giọng',
      rateLabel: 'Tốc độ',
      sleepLabel: 'Hẹn giờ tắt',
      sleep0: 'Không hẹn giờ',
      sleep15: 'Sau 15 phút',
      sleep30: 'Sau 30 phút',
      sleep45: 'Sau 45 phút',
      sleep60: 'Sau 60 phút',
      sleepChapter: 'Khi hết chương',
      autoReadLabel: 'Tự đọc to khi lật sang trang mới',
      settingsVerTpl: 'Máy đọc ebook · Phiên bản v{ver}',

      fsLabel: 'Cỡ chữ',
      readFontLabel: 'Phông chữ đọc',
      fontLiterata: 'Literata (có chân, cổ điển)',
      fontBeVietnam: 'Be Vietnam Pro (không chân)',
      fontLexend: 'Lexend (dễ đọc, giảm mỏi mắt)',
      pageModeLabel: 'Bố cục trang',
      pageAuto: 'Tự động (1 hoặc 2 trang)',
      pageSingle: '1 trang rộng (nhiều chữ)',
      pageSpread: '2 trang (sách mở)',
      lhLabel: 'Giãn dòng',
      bgTitle: 'Hình nền đọc sách',
      bgChoose: 'Chọn ảnh…',
      bgReset: 'Đặt lại',
      bgNone: 'Mặc định',
      bgPaper: 'Giấy cổ',
      bgMist: 'Sương sớm',
      bgForest: 'Rừng chiều',
      bgSunset: 'Hoàng hôn',
      bgNight: 'Đêm sao',
      bgDimLabel: 'Lớp phủ làm dịu nền',

      ambTitle: 'Nhạc nền đọc sách (offline)',
      ambToggleOn: 'Bật nhạc',
      ambModeLabel: 'Giai điệu',
      ambOff: 'Tắt',
      ambLofi: 'Piano Lo-Fi êm',
      ambRain: 'Mưa rơi dịu',
      ambWaves: 'Sóng biển nhẹ',
      ambPad: 'Không gian thiền',
      ambNight: 'Đêm yên tĩnh',
      ambVolLabel: 'Âm lượng nền',
      ambDuckLabel: 'Tự giảm nhạc nền khi máy đang đọc to',

      trTitle: 'Dịch văn bản',
      openAiFromTr: 'Trung tâm AI…',
      exportBtn: 'Xuất chương',
      trClear: 'Xóa cache dịch',
      trProviderLabel: 'Nguồn dịch',
      trProvGoogle: 'Google Dịch (miễn phí)',
      trProvMyMemory: 'MyMemory (miễn phí)',
      trProvAi: 'API AI / Ollama (cấu hình ở tab AI)',
      trSourceLabel: 'Ngôn ngữ gốc',
      trTargetLabel: 'Ngôn ngữ đích',
      trModeLabel: 'Kiểu hiển thị',
      trModeBilingual: 'Song ngữ xếp dòng (gốc trên · bản dịch dưới)',
      trModeSbs: 'Song ngữ side-by-side (trái gốc · phải dịch)',
      trModeVi: 'Chỉ hiện bản dịch',
      trSpeakLabel: 'Đọc to bản dịch khi bật dịch',
      trHintHtml: 'Mẹo: <b>bấm đúp vào bất kỳ từ nào</b> trong sách để tra nghĩa nhanh, nghe phát âm và lưu vào kho từ vựng.',

      pasteNamePlaceholder: 'Tên văn bản (không bắt buộc)',
      pasteTextPlaceholder: 'Dán nội dung sách hoặc bài viết vào đây. Dòng bắt đầu bằng “Chương 1”, “Phần 2”… sẽ được tách thành chương.',
      pasteClear: 'Xóa trắng',
      pasteGo: 'Đọc văn bản này',

      donateLeadHtml: 'Cảm ơn bạn đã dùng <b>Máy đọc ebook</b>! Một ly cà phê nhỏ giúp mình duy trì và phát triển thêm nhiều tính năng mới.',
      donateMomoSub: 'Quét mã QR · VietQR',
      donateFast: 'Nhanh',
      donateMomoNote: 'Mở ứng dụng MoMo hoặc app ngân hàng hỗ trợ VietQR để quét mã.',
      donatePaypalSub: 'Chuyển nhanh qua email',
      donateIntl: 'Quốc tế',
      donateCopy: 'Chép',
      donatePaypalNoteHtml: 'Mở PayPal → <b>Send &amp; Request</b> → dán địa chỉ email ở trên.',
      donateFooter: 'Xin chân thành cảm ơn sự đồng hành của bạn!',

      focusExit: 'Thoát tập trung (F)',
      wtTranslating: 'Đang dịch…',
      wtSpeak: 'Nghe',
      wtSave: 'Lưu từ',
      prevChTitle: 'Chương trước (Shift + ←)',
      nextChTitle: 'Chương sau (Shift + →)',
      playTitle: 'Phát / tạm dừng (Cách)',
      setBtn: 'Tùy chỉnh',
      dropHint: 'Thả tệp ebook vào đây để mở',
      langChangedToast: 'Đã chuyển giao diện sang Tiếng Việt.'
    },

    en: {
      appName: 'Ebook Reader',
      readingNow: 'Reading',
      verTitle: 'Current version',
      ambBtnTitle: 'Toggle ambient reading music',
      ambBtnAria: 'Ambient reading music',
      themeBtnTitle: 'Switch theme (Light / Sepia / Dark)',
      themeBtnAria: 'Switch theme Light / Sepia / Dark',
      focusBtnTitle: 'Focus mode (key F)',
      focusBtnAria: 'Focus mode',
      searchBtnTitle: 'Search book (Ctrl+F)',
      searchBtnAria: 'Search in book',
      bmBtnTitle: 'Bookmark current sentence',
      bmBtnAria: 'Bookmark current sentence',
      libBtn: 'Library',
      libBtnTitle: 'Personal library & saved vocabulary',
      trBtn: 'Translate',
      trBtnTitle: 'Toggle translation to Vietnamese',
      trSbsBtnTitle: 'Side-by-side bilingual mode (EN left · VI right)',
      tocBtn: 'Contents',
      openEbook: 'Open ebook',
      pasteBtn: 'Paste text',
      donateBtn: 'Support',
      donateBtnTitle: 'Support the author (MoMo / PayPal)',

      prevPage: 'Previous page (←)',
      nextPage: 'Next page (→)',
      prevPageAria: 'Previous page',
      nextPageAria: 'Next page',
      sbsOrig: 'Original (EN)',
      sbsVi: 'Vietnamese (VI)',

      spCloseAria: 'Close side panel',
      spCloseTitle: 'Close (Esc)',
      tabToc: 'TOC',
      tabLib: 'Library',
      tabSearch: 'Search',
      tabAi: 'AI',
      tabPaste: 'Paste',
      tabLook: 'Display',
      tabAmb: 'Music',
      tabTr: 'Translate',
      tabSettings: 'Settings',
      tabDonate: 'Support',

      panel_toc: 'Contents & Bookmarks',
      panel_lib: 'Library & Vocabulary',
      panel_search: 'Search in Book',
      panel_sum: 'AI Hub',
      panel_paste: 'Paste Text',
      panel_look: 'Display & Backgrounds',
      panel_amb: 'Ambient Reading Music',
      panel_tr: 'Translation (EN → VI)',
      panel_settings: 'Settings',
      panel_donate: 'Support the Author',

      tocChapters: 'Chapters',
      tocBookmarks: 'Bookmarks',
      tocOpenAi: 'Split chapters (AI / Algorithm)…',
      libRecent: 'Recent books',
      libVocab: 'Vocabulary',
      searchPlaceholder: 'Search keywords, names...',
      searchGo: 'Search',

      aiConfigTitle: 'AI & Small Model Setup',
      aiModeAuto: 'Auto',
      aiPresetCloud: 'Cloud API',
      aiPresetCloudSub: 'OpenAI / Gemini / DeepSeek',
      aiPresetOllama: 'Local Ollama',
      aiPresetOllamaSub: 'Offline · Free',
      aiApiBase: 'API Endpoint',
      aiApiKey: 'API Key (blank for Ollama)',
      aiApiModel: 'Active Model',
      aiPullLabel: 'Download small model (via Ollama)',
      aiCheckBtn: 'Check local',
      aiPullBtn: 'Pull model',
      aiPullHint: 'Shared across AI Summary, AI Podcast, AI Chapter Split, and AI Translation.',
      sumTitle: 'Quick Chapter Summary',
      sumRefresh: 'Generate',
      sumPlaceholder: 'Click “Generate” to summarize the current chapter (runs offline if no AI is configured, or uses your selected model above).',
      podTitle: 'Chapter Podcast (2 voices)',
      podOffline: 'Offline',
      podOfflineSub: 'Quick Q&A',
      podAiSub: 'Natural dialogue',
      podLangLabel: 'Script language',
      podLangVi: 'Vietnamese (100% — auto-translates foreign books)',
      podLangEn: 'English (100%)',
      podLangAuto: 'Match book language (single consistent language)',
      podScriptBtn: 'Generate script',
      podRenderBtn: 'Create & Play',
      podScriptPlaceholder: 'Script formatted as A: ... / B: ... appears here (editable before audio synthesis).',
      podDl: 'Download .wav',
      rechapterTitle: 'Smart Chapter Splitting',
      rechapterAlgo: 'Auto Split',
      rechapterAi: 'AI Split',

      uiLangLabel: 'Interface language',
      uiLangAuto: 'Auto (browser language)',
      engineLabel: 'TTS Voice Engine',
      engineWeb: 'Device voices',
      enginePiper: 'Piper offline (download Vietnamese models)',
      engineApi: 'TTS API (OpenAI-compatible)',
      voiceLabel: 'Voice',
      piperVoiceLabel: 'Piper voice',
      piperGet: 'Download voice',
      piperDel: 'Remove',
      piperMore: 'Add custom Piper voice',
      customAdd: 'Add voice',
      testVoiceLabel: 'Preview',
      testVoiceBtn: 'Test voice',
      rateLabel: 'Speed',
      sleepLabel: 'Sleep timer',
      sleep0: 'Off',
      sleep15: 'In 15 minutes',
      sleep30: 'In 30 minutes',
      sleep45: 'In 45 minutes',
      sleep60: 'In 60 minutes',
      sleepChapter: 'End of chapter',
      autoReadLabel: 'Auto-read aloud when flipping pages',
      settingsVerTpl: 'Ebook Reader · Version v{ver}',

      fsLabel: 'Font size',
      readFontLabel: 'Reading font',
      fontLiterata: 'Literata (serif, classic)',
      fontBeVietnam: 'Be Vietnam Pro (sans-serif)',
      fontLexend: 'Lexend (easy reading)',
      pageModeLabel: 'Page layout',
      pageAuto: 'Auto (1 or 2 pages)',
      pageSingle: 'Single wide page',
      pageSpread: '2-page book spread',
      lhLabel: 'Line height',
      bgTitle: 'Reading background',
      bgChoose: 'Choose image…',
      bgReset: 'Reset',
      bgNone: 'Default',
      bgPaper: 'Warm paper',
      bgMist: 'Morning mist',
      bgForest: 'Forest',
      bgSunset: 'Sunset',
      bgNight: 'Starry night',
      bgDimLabel: 'Background dim overlay',

      ambTitle: 'Ambient reading music (offline)',
      ambToggleOn: 'Play music',
      ambModeLabel: 'Track',
      ambOff: 'Off',
      ambLofi: 'Soft Lo-Fi Piano',
      ambRain: 'Gentle Rain',
      ambWaves: 'Ocean Waves',
      ambPad: 'Ambient Pad',
      ambNight: 'Quiet Night',
      ambVolLabel: 'Background volume',
      ambDuckLabel: 'Lower music volume while reading aloud',

      trTitle: 'Translate',
      openAiFromTr: 'AI Hub…',
      exportBtn: 'Export',
      trClear: 'Clear cache',
      trProviderLabel: 'Provider',
      trProvGoogle: 'Google Translate (free)',
      trProvMyMemory: 'MyMemory (free)',
      trProvAi: 'AI API / Ollama (configure in AI tab)',
      trSourceLabel: 'Source language',
      trTargetLabel: 'Target language',
      trModeLabel: 'Display mode',
      trModeBilingual: 'Stacked bilingual (orig top · translation bottom)',
      trModeSbs: 'Side-by-side (Original · Translation)',
      trModeVi: 'Translation only',
      trSpeakLabel: 'Read translation aloud when enabled',
      trHintHtml: 'Tip: <b>double-click any word</b> in the book for quick Vietnamese lookup, pronunciation, and saving to vocabulary.',

      pasteNamePlaceholder: 'Title (optional)',
      pasteTextPlaceholder: 'Paste book or article text here. Lines starting with “Chapter 1”, “Part 2”, etc. are split into chapters.',
      pasteClear: 'Clear',
      pasteGo: 'Read this text',

      donateLeadHtml: 'Thanks for using <b>Ebook Reader</b>! A small coffee helps keep development going with new features.',
      donateMomoSub: 'Scan QR · VietQR',
      donateFast: 'Fast',
      donateMomoNote: 'Open MoMo or any banking app supporting VietQR to scan.',
      donatePaypalSub: 'Send via email',
      donateIntl: 'Global',
      donateCopy: 'Copy',
      donatePaypalNoteHtml: 'Open PayPal → <b>Send &amp; Request</b> → paste the email address above.',
      donateFooter: 'Thank you so much for your support!',

      focusExit: 'Exit focus (F)',
      wtTranslating: 'Translating…',
      wtSpeak: 'Listen',
      wtSave: 'Save word',
      prevChTitle: 'Previous chapter (Shift + ←)',
      nextChTitle: 'Next chapter (Shift + →)',
      playTitle: 'Play / Pause (Space)',
      setBtn: 'Settings',
      dropHint: 'Drop an ebook file here to open',
      langChangedToast: 'Interface language switched to English.'
    }
  };

  var activeLang = 'en';

  function resolve(choice) {
    if (choice === 'vi' || choice === 'en') return choice;
    var nav = (navigator.language || navigator.userLanguage || 'en').toLowerCase();
    return nav.indexOf('vi') === 0 ? 'vi' : 'en';
  }

  function t(key, vars) {
    var langDict = DICT[activeLang] || DICT.en;
    var str = langDict[key];
    if (str == null) str = DICT.en[key];
    if (str == null) return key;
    if (vars) {
      Object.keys(vars).forEach(function (k) {
        str = str.replace(new RegExp('\\{' + k + '\\}', 'g'), String(vars[k]));
      });
    }
    return str;
  }

  function applyDom() {
    document.documentElement.lang = activeLang;
    document.title = t('appName');

    document.querySelectorAll('[data-i18n]').forEach(function (el) {
      el.textContent = t(el.getAttribute('data-i18n'));
    });
    document.querySelectorAll('[data-i18n-html]').forEach(function (el) {
      el.innerHTML = t(el.getAttribute('data-i18n-html'));
    });
    document.querySelectorAll('[data-i18n-title]').forEach(function (el) {
      el.setAttribute('title', t(el.getAttribute('data-i18n-title')));
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach(function (el) {
      el.setAttribute('placeholder', t(el.getAttribute('data-i18n-placeholder')));
    });
    document.querySelectorAll('[data-i18n-aria]').forEach(function (el) {
      el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria')));
    });
  }

  function setLang(choice) {
    activeLang = resolve(choice);
    try { localStorage.setItem(STORAGE_KEY, choice || 'auto'); } catch (e) {}
    applyDom();
    return activeLang;
  }

  function getLang() {
    return activeLang;
  }

  try {
    activeLang = resolve(localStorage.getItem(STORAGE_KEY) || 'auto');
  } catch (e) {
    activeLang = resolve('auto');
  }

  window.I18N = {
    resolve: resolve,
    setLang: setLang,
    getLang: getLang,
    t: t,
    applyDom: applyDom
  };
})();
