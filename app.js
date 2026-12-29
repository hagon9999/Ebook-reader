/*
 * app.js - Máy đọc ebook v1.3.0
 * - Đọc EPUB / TXT / HTML / MD dạng sách mở 2 trang (hoặc 1 trang màn hẹp)
 * - Đọc to tiếng Việt: Web Speech API, Piper offline, API TTS tương thích OpenAI
 * - Tủ sách cá nhân & Kho từ vựng (IndexedDB qua library.js)
 * - Context menu Chrome: đọc đoạn văn bản bôi đen từ trang web
 * - Dịch sang tiếng Việt (song ngữ / chỉ tiếng Việt / đọc to bản dịch)
 * - Tra từ nhanh (bấm đúp), Tóm tắt nhanh AI, Xuất chương HTML song ngữ
 * - Phông chữ đọc, giãn dòng, Bookmark theo câu, Tìm kiếm toàn sách (Ctrl+F), Chế độ tập trung (F)
 */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };

  var SETTINGS_KEY = 'ebook-reader:settings';
  var THEME_KEY = 'ebook-reader:theme';
  var CUSTOM_PIPER_KEY = 'ebook-reader:custom-piper';

  var FONTS = {
    literata: '"Literata", Georgia, "Times New Roman", serif',
    bevietnam: '"Be Vietnam Pro", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    lexend: '"Lexend", "Be Vietnam Pro", system-ui, sans-serif'
  };

  var DEFAULT_SETTINGS = {
    uiLang: 'en',
    engine: 'web',
    voiceURI: '',
    piperVoiceId: (window.TTS && TTS.builtinVoices && TTS.builtinVoices[0] ? TTS.builtinVoices[0].id : ''),
    apiBase: 'https://api.openai.com/v1',
    apiKey: '',
    apiModel: 'tts-1',
    apiVoice: 'alloy',
    rate: 1.0,
    fontSize: 16.5,
    readFont: 'literata',
    lineHeight: 1.58,
    pageMode: 'auto',
    autoRead: true,
    trProvider: 'google',
    trSource: 'auto',
    trTarget: (/^vi/i.test(navigator.language || '') ? 'vi' : 'en'),
    trMode: 'bilingual',
    trApiBase: 'https://api.openai.com/v1',
    trApiKey: '',
    trApiModel: 'gpt-4o-mini',
    trSpeak: true
  };

  var WELCOME_BOOK = {
    key: 'welcome-v1',
    title: 'Hướng dẫn nhanh',
    chapters: [
      {
        title: 'Chào mừng đến với Máy đọc ebook v1.3',
        paras: [
          'Nhấn “Mở ebook” để chọn tệp EPUB, TXT, HTML hoặc Markdown từ máy tính, hoặc kéo thả tệp trực tiếp vào trang này.',
          'Bạn cũng có thể bôi đen một đoạn văn bản trên bất kỳ trang web nào, nhấp chuột phải và chọn “Đọc đoạn này trong Máy đọc ebook”.',
          'Mọi cuốn sách bạn mở sẽ tự động được lưu trong “Tủ sách” kèm tiến độ đọc để mở lại và đọc tiếp bất cứ lúc nào.'
        ]
      },
      {
        title: 'Hiểu sâu hơn khi đọc sách ngoại ngữ',
        paras: [
          'Nhấn nút “Dịch VI” ở thanh trên cùng để bật chế độ dịch song ngữ hoặc chỉ hiện tiếng Việt.',
          'Bấm đúp vào bất kỳ từ nào trong trang sách để xem nghĩa tiếng Việt, nghe phát âm và lưu vào kho từ vựng.',
          'Trong bảng Tùy chỉnh > Dịch sang tiếng Việt, bạn có thể nhấn “Tóm tắt AI” để nắm nhanh ý chính của chương hoặc “Xuất chương” để tải về tệp HTML song ngữ.'
        ]
      },
      {
        title: 'Đọc thoải mái & dễ tập trung',
        paras: [
          'Nhấn phím F (hoặc biểu tượng mở rộng trên thanh công cụ) để bật chế độ tập trung, ẩn bớt thanh tiêu đề và trình phát.',
          'Nhấn Ctrl+F để tìm kiếm nhanh trong toàn bộ cuốn sách và nhảy thẳng tới câu chứa từ khóa.',
          'Nhấn biểu tượng Đánh dấu (Bookmark) để lưu câu đang đọc. Danh sách đánh dấu nằm ngay cạnh tab Chương trong Mục lục.'
        ]
      }
    ]
  };

  /* ---------- State ---------- */
  var settings = loadSettings();
  var theme = loadTheme();
  var book = null;
  var chIdx = 0;
  var sentences = []; // [{ text, paraIdx, isHeading }]
  var curSi = 0;
  var pageIdx = 0;
  var pageCount = 1;
  var spread = false;
  var stepPx = 1;
  var isPlaying = false;
  var playToken = 0;
  var curAudio = null;
  var trEnabled = false;
  var trMap = new Map(); // key: `${chIdx}|${si}` -> vi text
  var trInflight = new Map();
  var trEpoch = 0;
  var sleepMode = '0'; // '0' | '15' | '30' | '45' | '60' | 'chapter'
  var sleepTimer = null;
  var sleepEndAt = 0;
  var sleepTick = null;
  var bookmarks = []; // [{ ch, si, chTitle, snippet, at }]
  var focusMode = false;
  var lastProgressSave = 0;
  var wordTipState = { word: '', meaning: '', context: '' };

  /* ---------- Helpers ---------- */
  function loadSettings() {
    var out = Object.assign({}, DEFAULT_SETTINGS);
    try {
      var raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
      Object.keys(raw).forEach(function (k) {
        if (k in out) out[k] = raw[k];
      });
    } catch (e) {}
    return out;
  }

  function saveSettings() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) {}
  }

  function loadTheme() {
    try {
      var t = localStorage.getItem(THEME_KEY);
      if (t === 'light' || t === 'sepia' || t === 'dark') return t;
    } catch (e) {}
    return '';
  }

  function applyTheme(t) {
    theme = t || '';
    if (theme) document.documentElement.setAttribute('data-theme', theme);
    else document.documentElement.removeAttribute('data-theme');
    try {
      if (theme) localStorage.setItem(THEME_KEY, theme);
      else localStorage.removeItem(THEME_KEY);
    } catch (e) {}
    updateThemeBtnLabel();
  }

  function updateThemeBtnLabel() {
    var label = theme === 'sepia' ? 'Sepia' : (theme === 'dark' ? 'Tối' : (theme === 'light' ? 'Sáng' : 'Tự động'));
    $('themeBtn').title = 'Giao diện hiện tại: ' + label + ' (nhấn để đổi)';
  }

  function cycleTheme() {
    var order = ['light', 'sepia', 'dark'];
    var cur = theme || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    var next = order[(order.indexOf(cur) + 1) % order.length];
    applyTheme(next);
    toast('Đã chuyển sang giao diện ' + (next === 'sepia' ? 'Sepia' : next === 'dark' ? 'Tối' : 'Sáng') + '.');
  }

  function applyReadAppearance() {
    var fs = Math.max(13.5, Math.min(32, Number(settings.fontSize) || 16.5));
    var lh = Math.max(1.35, Math.min(2.2, Number(settings.lineHeight) || 1.58));
    var fk = FONTS[settings.readFont] ? settings.readFont : 'literata';
    settings.fontSize = fs;
    settings.lineHeight = lh;
    settings.readFont = fk;
    document.documentElement.style.setProperty('--fs', fs + 'px');
    document.documentElement.style.setProperty('--lh', String(lh));
    document.documentElement.style.setProperty('--font-read', FONTS[fk]);
    $('fsOut').textContent = fs + ' px';
    $('lhOut').textContent = lh.toFixed(1).replace('.', ',');
    $('lhRange').value = String(lh);
    $('readFont').value = fk;
  }

  var noteTimer = null;
  function toast(msg, isWarn, ms) {
    var el = $('note');
    el.textContent = msg;
    el.className = 'notice' + (isWarn ? ' warn' : '');
    el.hidden = false;
    clearTimeout(noteTimer);
    if (ms !== 0) {
      noteTimer = setTimeout(function () { el.hidden = true; }, ms || 3800);
    }
    fit();
  }

  function setStatus(msg) {
    $('status').textContent = msg || '';
  }

  function hashStr(str) {
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }

  function escHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmtDate(ts) {
    if (!ts) return '';
    try {
      return new Date(ts).toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    } catch (e) {
      return '';
    }
  }

  function calcProgressPct(b, ci, si) {
    if (!b || !b.chapters || !b.chapters.length) return 0;
    var total = 0, done = 0;
    b.chapters.forEach(function (c, i) {
      var len = (c.title || '').length;
      (c.paras || []).forEach(function (p) { len += (p || '').length; });
      if (i < ci) done += len;
      total += len;
    });
    if (total <= 0) return 0;
    if (ci === chIdx && sentences.length > 0) {
      var curLen = (b.chapters[ci].title || '').length;
      (b.chapters[ci].paras || []).forEach(function (p) { curLen += (p || '').length; });
      done += curLen * Math.min(1, (si + 1) / sentences.length);
    }
    return Math.max(0, Math.min(100, Math.round((done / total) * 100)));
  }

  function posKey(key) { return 'ebook-reader:pos:' + key; }
  function bmKey(key) { return 'ebook-reader:bookmarks:' + key; }

  function savePos(forceLib) {
    if (!book || !book.key) return;
    try {
      localStorage.setItem(posKey(book.key), JSON.stringify({ ch: chIdx, si: curSi, updatedAt: Date.now() }));
    } catch (e) {}
    if (window.Library && book.key !== WELCOME_BOOK.key) {
      var now = Date.now();
      if (forceLib || now - lastProgressSave > 1500) {
        lastProgressSave = now;
        var pct = calcProgressPct(book, chIdx, curSi);
        Library.updateProgress(book.key, chIdx, curSi, pct).catch(function () {});
      }
    }
  }

  function loadPos(key) {
    try {
      var raw = JSON.parse(localStorage.getItem(posKey(key)) || 'null');
      if (raw && typeof raw.ch === 'number') return raw;
    } catch (e) {}
    return null;
  }

  function loadBookmarks(key) {
    try {
      var arr = JSON.parse(localStorage.getItem(bmKey(key)) || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch (e) {
      return [];
    }
  }

  function saveBookmarks() {
    if (!book || !book.key) return;
    try { localStorage.setItem(bmKey(book.key), JSON.stringify(bookmarks)); } catch (e) {}
  }

  /* ---------- Parsing (EPUB / TXT / HTML / MD) ---------- */
  function splitSentences(text) {
    var clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return [];
    // Chỉ tách theo dấu kết thúc câu thực sự (. ! ? …), KHÔNG cắt vụn ở : hay ;
    var parts = clean.match(/[^.!?…\n]+[.!?…]+(?:\s+|$)|[^.!?…\n]+$/g) || [clean];
    var out = [];
    parts.forEach(function (part) {
      var t = part.trim();
      if (!t) return;
      if (t.length > 320) {
        // Chỉ tách nhẹ khi câu quá dài để TTS đọc mượt hơn (ưu tiên ngắt sau ; hoặc :)
        var sub = t.match(/[^;:\n]+[;:]+(?:\s+|$)|[^;:\n]+$/g) || [t];
        sub.forEach(function (s) {
          var st = s.trim();
          if (!st) return;
          if (st.length > 280) {
            var chunks = st.match(/.{1,240}(?:\s+|$)|.{1,240}/g) || [st];
            chunks.forEach(function (c) { if (c.trim()) out.push(c.trim()); });
          } else {
            out.push(st);
          }
        });
      } else {
        out.push(t);
      }
    });
    return out;
  }

  function isLikelyChapterHeading(line) {
    var t = String(line || '').trim();
    if (!t || t.length > 96) return false;
    if (/^#{1,3}\s+\S/.test(t)) return true;
    var viEnRe = /^(chương|ch\.|phần|hồi|quyển|tập|tiết|bài|mục|chapter|part|book|section|act|scene)\s+([0-9ivxlcdm]+|một|hai|ba|bốn|năm|sáu|bảy|tám|chín|mười|thứ\s+\S+|\w{1,4})([\s.:–—-].*)?$/i;
    if (viEnRe.test(t)) return true;
    var specialRe = /^(lời\s+(mở\s+đầu|nói\s+đầu|tựa|bạt|kết|cảm\s+ơn)|mở\s+đầu|kết\s+luận|tổng\s+kết|phụ\s+lục|ngoại\s+truyện|prologue|epilogue|preface|foreword|introduction|conclusion|appendix|afterword|acknowledgements?)([\s.:–—-].*)?$/i;
    if (specialRe.test(t)) return true;
    // Số thứ tự ngắn đầu dòng dạng "I. Khởi đầu" hoặc "01 - Tên chương"
    if (/^(?:[IVXLC]{1,5}|\d{1,3})\s*[.:–—-]\s+[A-ZÀ-Ỹ\w].{1,70}$/.test(t) && !/[.?!…]$/.test(t)) {
      return true;
    }
    // Dòng IN HOA ngắn đứng độc lập (không kết thúc bằng dấu chấm câu)
    if (t.length >= 4 && t.length <= 52 && !/[.,;!?…]$/.test(t)) {
      var letters = t.replace(/[^A-Za-zÀ-ỹ]/g, '');
      if (letters.length >= 4 && letters === letters.toUpperCase()) return true;
    }
    return false;
  }

  function textToChapters(rawText, fallbackTitle) {
    var lines = String(rawText || '').replace(/\r\n?/g, '\n').split('\n');
    var chapters = [];
    var cur = { title: fallbackTitle || 'Nội dung', paras: [] };

    lines.forEach(function (line) {
      var t = line.trim();
      if (!t) return;
      if (isLikelyChapterHeading(t)) {
        var hTitle = t.replace(/^#{1,3}\s+/, '').trim();
        if (cur.paras.length > 0) {
          chapters.push(cur);
          cur = { title: hTitle, paras: [] };
        } else {
          cur.title = hTitle;
        }
      } else {
        cur.paras.push(t.replace(/\s+/g, ' '));
      }
    });
    if (cur.paras.length > 0 || chapters.length === 0) {
      if (cur.paras.length === 0) cur.paras.push('(Không có nội dung)');
      chapters.push(cur);
    }
    return chapters;
  }

  function htmlDocToParas(doc) {
    var paras = [];
    var blocks = [];
    var heading = '';
    var hEl = doc.querySelector('h1, h2, h3');
    if (hEl) heading = (hEl.textContent || '').replace(/\s+/g, ' ').trim();
    var nodes = doc.body ? doc.body.querySelectorAll('table, p, li, blockquote, h1, h2, h3, h4, div') : [];
    var lastText = '';
    nodes.forEach(function (el) {
      var tag = el.tagName;
      if (el.closest && el.closest('table') && tag !== 'TABLE') return;
      if (tag === 'TABLE') {
        var rows = [];
        el.querySelectorAll('tr').forEach(function (tr) {
          if (rows.length >= 60) return;
          var cells = [];
          tr.querySelectorAll('th, td').forEach(function (td) {
            cells.push((td.textContent || '').replace(/\s+/g, ' ').trim());
          });
          if (cells.some(Boolean)) rows.push(cells);
        });
        if (rows.length) {
          blocks.push({ type: 'table', rows: rows });
          rows.forEach(function (r) { paras.push(r.filter(Boolean).join(' | ')); });
          lastText = '';
        }
        return;
      }
      if (tag === 'DIV' && el.querySelector('p, div, li, blockquote, table, h1, h2, h3, h4')) return;
      if (tag === 'BLOCKQUOTE' && el.querySelector('p, li, table')) return;
      if (el.closest && el.closest('blockquote') && tag === 'P') {
        var qt = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (!qt || qt === lastText) return;
        lastText = qt;
        paras.push(qt);
        blocks.push({ type: 'quote', text: qt });
        return;
      }
      var txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (!txt) return;
      if ((tag === 'H1' || tag === 'H2' || tag === 'H3') && txt === heading) return;
      if (txt === lastText) return;
      lastText = txt;
      paras.push(txt);

      if (tag === 'H1' || tag === 'H2' || tag === 'H3') {
        blocks.push({ type: 'h', level: 3, text: txt });
      } else if (tag === 'H4') {
        blocks.push({ type: 'h', level: 4, text: txt });
      } else if (tag === 'LI') {
        var ordered = !!(el.parentElement && el.parentElement.tagName === 'OL');
        blocks.push({ type: 'li', ordered: ordered, text: txt });
      } else if (tag === 'BLOCKQUOTE') {
        blocks.push({ type: 'quote', text: txt });
      } else {
        var blk = { type: 'p', text: txt };
        var kids = el.children;
        if (kids && kids.length === 1) {
          var kTag = kids[0].tagName;
          var kTxt = (kids[0].textContent || '').replace(/\s+/g, ' ').trim();
          if (kTxt === txt) {
            if (kTag === 'STRONG' || kTag === 'B') blk.bold = true;
            else if (kTag === 'EM' || kTag === 'I') blk.italic = true;
          }
        }
        blocks.push(blk);
      }
    });
    if (paras.length === 0 && doc.body) {
      var raw = (doc.body.textContent || '').split(/\n+/);
      raw.forEach(function (r) {
        var t = r.trim();
        if (t) {
          paras.push(t);
          blocks.push({ type: 'p', text: t });
        }
      });
    }
    return { heading: heading, paras: paras, blocks: blocks };
  }

  function resolveZipPath(baseFile, rel) {
    if (!rel) return '';
    var cleanRel = rel.split('#')[0];
    if (/^\//.test(cleanRel)) return cleanRel.replace(/^\/+/, '');
    var parts = baseFile.split('/').slice(0, -1).concat(cleanRel.split('/'));
    var out = [];
    parts.forEach(function (p) {
      if (!p || p === '.') return;
      if (p === '..') out.pop();
      else out.push(p);
    });
    return out.join('/');
  }

  async function parseEpub(file) {
    if (!window.JSZip) throw new Error('Thiếu thư viện JSZip để mở tệp EPUB.');
    var zip = await JSZip.loadAsync(file);
    var containerFile = zip.file('META-INF/container.xml');
    if (!containerFile) throw new Error('Tệp EPUB không hợp lệ (thiếu container.xml).');
    var containerXml = await containerFile.async('string');
    var parser = new DOMParser();
    var cDoc = parser.parseFromString(containerXml, 'application/xml');
    var rootNode = cDoc.querySelector('rootfile');
    var opfPath = rootNode ? rootNode.getAttribute('full-path') : '';
    if (!opfPath || !zip.file(opfPath)) throw new Error('Không tìm thấy tệp mục lục OPF trong EPUB.');

    var opfXml = await zip.file(opfPath).async('string');
    var opfDoc = parser.parseFromString(opfXml, 'application/xml');
    var titleEl = opfDoc.querySelector('metadata > title, dc\\:title');
    var bookTitle = (titleEl && titleEl.textContent.trim()) || file.name.replace(/\.epub$/i, '');

    var manifest = {};
    opfDoc.querySelectorAll('manifest > item').forEach(function (it) {
      var id = it.getAttribute('id');
      var href = it.getAttribute('href');
      var mt = it.getAttribute('media-type') || '';
      if (id && href) manifest[id] = { href: href, type: mt };
    });

    var spineIds = [];
    opfDoc.querySelectorAll('spine > itemref').forEach(function (ir) {
      var ref = ir.getAttribute('idref');
      if (ref && manifest[ref]) spineIds.push(ref);
    });

    var chapters = [];
    for (var i = 0; i < spineIds.length; i++) {
      var item = manifest[spineIds[i]];
      var path = resolveZipPath(opfPath, item.href);
      var zf = zip.file(path) || zip.file(decodeURIComponent(path));
      if (!zf) continue;
      var html = await zf.async('string');
      var hDoc = parser.parseFromString(html, 'text/html');
      hDoc.querySelectorAll('script, style, nav').forEach(function (n) { n.remove(); });
      var parsed = htmlDocToParas(hDoc);
      if (!parsed.paras.length) continue;
      var chTitle = parsed.heading || ('Chương ' + (chapters.length + 1));
      chapters.push({ title: chTitle, paras: parsed.paras, blocks: parsed.blocks });
    }

    if (!chapters.length) throw new Error('Không đọc được nội dung văn bản nào trong tệp EPUB.');
    return {
      key: 'epub-' + hashStr(bookTitle + '|' + file.size + '|' + chapters.length),
      title: bookTitle,
      chapters: chapters
    };
  }

  async function parseFile(file) {
    var name = file.name || 'Ebook';
    var baseTitle = name.replace(/\.(pdf|epub|docx|odt|fb2|rtf|txt|text|md|markdown|html?|xhtml|log|srt|vtt|csv|tsv|json|zip)$/i, '').trim() || 'Ebook';

    if (/\.pdf$/i.test(name) || file.type === 'application/pdf') {
      if (window.Formats && Formats.parsePdf) return Formats.parsePdf(file, baseTitle, hashStr);
      throw new Error('Thiếu bộ đọc PDF (formats.js / lib/pdf.min.js).');
    }
    if (/\.epub$/i.test(name) || file.type === 'application/epub+zip') {
      return parseEpub(file);
    }
    if (window.Formats) {
      if (/\.zip$/i.test(name) || file.type === 'application/zip') return Formats.parseZip(file, parseFile);
      if (/\.docx$/i.test(name)) return Formats.parseDocx(file, baseTitle, hashStr);
      if (/\.odt$/i.test(name)) return Formats.parseOdt(file, baseTitle, hashStr);
      if (/\.fb2$/i.test(name)) return Formats.parseFb2(file, baseTitle, hashStr);
      if (/\.rtf$/i.test(name) || file.type === 'application/rtf') return Formats.parseRtf(file, baseTitle, textToChapters, hashStr);
      if (/\.(srt|vtt)$/i.test(name)) return Formats.parseSubtitle(file, baseTitle, hashStr);
      if (/\.(csv|tsv)$/i.test(name)) return Formats.parseCsv(file, baseTitle, hashStr);
      if (/\.json$/i.test(name) || file.type === 'application/json') return Formats.parseJson(file, baseTitle, hashStr);
    }

    var txt = await file.text();
    if (/\.(html?|xhtml)$/i.test(name) || file.type === 'text/html') {
      var doc = new DOMParser().parseFromString(txt, 'text/html');
      doc.querySelectorAll('script, style').forEach(function (n) { n.remove(); });
      var parsed = htmlDocToParas(doc);
      var title = (doc.title || parsed.heading || baseTitle).trim();
      return {
        key: 'html-' + hashStr(title + '|' + txt.slice(0, 300) + '|' + txt.length),
        title: title,
        chapters: [{ title: parsed.heading || title, paras: parsed.paras.length ? parsed.paras : ['(Trống)'], blocks: parsed.blocks && parsed.blocks.length ? parsed.blocks : undefined }]
      };
    }
    var chs = textToChapters(txt, baseTitle);
    return {
      key: 'txt-' + hashStr(baseTitle + '|' + txt.slice(0, 300) + '|' + txt.length),
      title: baseTitle,
      chapters: chs
    };
  }

  /* ---------- Rendering & Pagination ---------- */
  function openBook(newBook, startCh, startSi, skipLibSave) {
    stopSpeaking();
    closeWordTip();
    book = newBook;
    $('bookTitle').textContent = book.title || 'Máy đọc ebook';
    document.title = (book.title ? book.title + ' — ' : '') + 'Máy đọc ebook';

    var saved = loadPos(book.key);
    if (typeof startCh === 'number') {
      chIdx = Math.max(0, Math.min(book.chapters.length - 1, startCh));
      curSi = Math.max(0, startSi || 0);
    } else if (saved) {
      chIdx = Math.max(0, Math.min(book.chapters.length - 1, saved.ch || 0));
      curSi = Math.max(0, saved.si || 0);
    } else {
      chIdx = 0;
      curSi = 0;
    }

    bookmarks = loadBookmarks(book.key);
    renderToc();
    renderBookmarks();
    renderChapter(chIdx, curSi, false);

    if (!skipLibSave && window.Library && book.key !== WELCOME_BOOK.key) {
      var pct = calcProgressPct(book, chIdx, curSi);
      Library.saveBook(book, chIdx, curSi, pct).catch(function () {});
    }
    savePos(false);
  }

  function isBookmarked(ci, si) {
    return bookmarks.some(function (b) { return b.ch === ci && b.si === si; });
  }

  function renderChapter(ci, targetSi, autoPlay) {
    if (!book || !book.chapters[ci]) return;
    trEpoch++;
    chIdx = ci;
    var ch = book.chapters[ci];
    var flow = $('reader');
    flow.innerHTML = '';
    sentences = [];

    var h2 = document.createElement('h2');
    var hParts = splitSentences(ch.title || ('Chương ' + (ci + 1)));
    if (!hParts.length) hParts = ['Chương ' + (ci + 1)];
    hParts.forEach(function (t) {
      var si = sentences.length;
      sentences.push({ text: t, paraIdx: -1, isHeading: true });
      h2.appendChild(makeSentenceSpan(si, t));
      h2.appendChild(document.createTextNode(' '));
    });
    flow.appendChild(h2);

    function appendSentenceNodes(container, text, pIdx, isHeading) {
      var parts = splitSentences(text);
      parts.forEach(function (t) {
        var si = sentences.length;
        sentences.push({ text: t, paraIdx: pIdx, isHeading: !!isHeading });
        container.appendChild(makeSentenceSpan(si, t));
        container.appendChild(document.createTextNode(' '));
      });
    }

    if (ch.blocks && ch.blocks.length) {
      var curList = null;
      var curListTag = '';
      ch.blocks.forEach(function (blk, bIdx) {
        if (!blk) return;
        if (blk.type === 'li') {
          var listTag = blk.ordered ? 'ol' : 'ul';
          if (!curList || curListTag !== listTag) {
            curList = document.createElement(listTag);
            curList.className = 'blk-list';
            curListTag = listTag;
            flow.appendChild(curList);
          }
          var li = document.createElement('li');
          appendSentenceNodes(li, blk.text || '', bIdx, false);
          curList.appendChild(li);
          return;
        }
        curList = null;
        curListTag = '';

        if (blk.type === 'h') {
          var hTag = blk.level === 4 ? 'h4' : 'h3';
          var hx = document.createElement(hTag);
          hx.className = 'blk-h';
          appendSentenceNodes(hx, blk.text || '', bIdx, true);
          flow.appendChild(hx);
        } else if (blk.type === 'quote') {
          var bq = document.createElement('blockquote');
          bq.className = 'blk-quote';
          appendSentenceNodes(bq, blk.text || '', bIdx, false);
          flow.appendChild(bq);
        } else if (blk.type === 'table' && Array.isArray(blk.rows) && blk.rows.length) {
          var wrap = document.createElement('div');
          wrap.className = 'blk-table-wrap';
          var tbl = document.createElement('table');
          tbl.className = 'blk-table';
          blk.rows.forEach(function (row, rIdx) {
            var tr = document.createElement('tr');
            row.forEach(function (cell) {
              var td = document.createElement(rIdx === 0 ? 'th' : 'td');
              td.textContent = cell || '';
              tr.appendChild(td);
            });
            tbl.appendChild(tr);
          });
          wrap.appendChild(tbl);
          flow.appendChild(wrap);
        } else {
          var p = document.createElement('p');
          if (blk.bold) p.classList.add('blk-bold');
          if (blk.italic) p.classList.add('blk-italic');
          appendSentenceNodes(p, blk.text || '', bIdx, false);
          flow.appendChild(p);
        }
      });
    } else {
      (ch.paras || []).forEach(function (pText, pIdx) {
        var p = document.createElement('p');
        appendSentenceNodes(p, pText, pIdx, false);
        flow.appendChild(p);
      });
    }

    if (ci === book.chapters.length - 1) {
      var end = document.createElement('p');
      end.className = 'end-note';
      end.textContent = '— Hết sách —';
      flow.appendChild(end);
    }

    curSi = Math.max(0, Math.min(Math.max(0, sentences.length - 1), targetSi || 0));
    highlightTocActive();
    fit();
    relayout(true);
    setHighlight(curSi, true);
    updateBmBtn();
    savePos(false);

    if (trEnabled) applyTranslationToChapter(trEpoch);
    if (autoPlay) playFrom(curSi);
  }

  function makeSentenceSpan(si, text) {
    var span = document.createElement('span');
    span.className = 's' + (isBookmarked(chIdx, si) ? ' bookmarked' : '');
    span.dataset.i = String(si);

    var orig = document.createElement('span');
    orig.className = 's-orig';
    orig.textContent = text;
    span.appendChild(orig);

    if (trEnabled) {
      var vi = trMap.get(chIdx + '|' + si);
      if (vi) {
        appendTrSpan(span, vi);
        span.classList.toggle('vi-only', settings.trMode === 'vi');
        span.classList.toggle('side-by-side', settings.trMode === 'side-by-side');
      }
    }
    return span;
  }

  function appendTrSpan(span, viText) {
    var old = span.querySelector('.tr-vi');
    if (old) old.remove();
    var tr = document.createElement('span');
    tr.className = 'tr-vi' + (settings.trMode === 'bilingual' ? ' bilingual' : '');
    tr.textContent = viText;
    span.appendChild(tr);
  }

  function fit() {
    var topH = focusMode ? 0 : ($('topBar').getBoundingClientRect().height || 38);
    var noteH = $('note').hidden ? 0 : ($('note').getBoundingClientRect().height + 6);
    var playerH = focusMode ? 0 : ($('player').getBoundingClientRect().height || 62);
    var pad = focusMode ? 12 : 16;
    var h = Math.max(320, window.innerHeight - topH - noteH - playerH - pad);
    $('workspace').style.height = h + 'px';
  }

  function relayout(noAnim) {
    var view = $('view');
    var flow = $('reader');
    var bookEl = $('book');
    var w = view.clientWidth;
    if (!w) return;

    var sbs = trEnabled && settings.trMode === 'side-by-side';
    var pm = settings.pageMode || 'auto';
    if (sbs || pm === 'single') {
      spread = false;
    } else if (pm === 'spread') {
      spread = w >= 620;
    } else {
      spread = (w >= 900 && !focusMode) ? true : (w >= 1020);
    }
    bookEl.classList.toggle('spread', spread);
    bookEl.classList.toggle('is-sbs', sbs);
    var gap = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--gap')) || 44;
    flow.style.columnCount = spread ? '2' : '1';
    flow.style.columnGap = gap + 'px';
    stepPx = w + gap;

    if (noAnim) flow.classList.add('noanim');
    // Force layout to measure scrollWidth accurately
    var totalW = flow.scrollWidth;
    var cols = Math.max(1, Math.round((totalW + gap) / stepPx));
    pageCount = cols;
    pageIdx = Math.max(0, Math.min(pageCount - 1, pageIdx));
    flow.style.transform = 'translateX(' + (-pageIdx * stepPx) + 'px)';
    if (noAnim) {
      void flow.offsetWidth;
      flow.classList.remove('noanim');
    }
    updateFolio();
  }

  function pageOfSentence(si) {
    var el = $('reader').querySelector('.s[data-i="' + si + '"]');
    if (!el) return 0;
    var viewRect = $('view').getBoundingClientRect();
    var rects = el.getClientRects();
    var r = rects.length ? rects[0] : el.getBoundingClientRect();
    var relX = (r.left - viewRect.left) + pageIdx * stepPx;
    return Math.max(0, Math.min(pageCount - 1, Math.floor(relX / stepPx)));
  }

  function goPage(p, allowAutoRead) {
    var clamped = Math.max(0, Math.min(pageCount - 1, p));
    if (clamped !== pageIdx) {
      pageIdx = clamped;
      $('reader').style.transform = 'translateX(' + (-pageIdx * stepPx) + 'px)';
      updateFolio();
      if (allowAutoRead && isPlaying && settings.autoRead) {
        var first = firstSentenceOnPage(pageIdx);
        if (first != null) playFrom(first);
      }
      return true;
    }
    return false;
  }

  function firstSentenceOnPage(p) {
    var spans = $('reader').querySelectorAll('.s');
    for (var i = 0; i < spans.length; i++) {
      var si = Number(spans[i].dataset.i);
      if (pageOfSentence(si) >= p) return si;
    }
    return null;
  }

  function updateFolio() {
    var totalCh = book ? book.chapters.length : 1;
    var pct = book ? calcProgressPct(book, chIdx, curSi) : 0;
    $('seek').max = String(pageCount);
    $('seek').value = String(pageIdx + 1);
    $('seekLabel').textContent = 'Trang ' + (pageIdx + 1) + '/' + pageCount;
    var pdfInfo = (book && book.totalPdfPages) ? ('  ·  PDF ' + book.totalPdfPages + ' trang') : '';
    $('folio').textContent = 'Chương ' + (chIdx + 1) + '/' + totalCh + '  ·  Trang ' + (pageIdx + 1) + '/' + pageCount + '  ·  ' + pct + '%' + pdfInfo;

    var atStart = chIdx === 0 && pageIdx === 0;
    var atEnd = (!book || chIdx >= book.chapters.length - 1) && pageIdx >= pageCount - 1;
    $('prevP').disabled = atStart;
    $('edgePrev').disabled = atStart;
    $('nextP').disabled = atEnd;
    $('edgeNext').disabled = atEnd;
    $('prevCh').disabled = chIdx <= 0;
    $('nextCh').disabled = !book || chIdx >= book.chapters.length - 1;
  }

  function setHighlight(si, jumpPage) {
    curSi = Math.max(0, Math.min(Math.max(0, sentences.length - 1), si));
    var prev = $('reader').querySelector('.s.now');
    if (prev) prev.classList.remove('now');
    var el = $('reader').querySelector('.s[data-i="' + curSi + '"]');
    if (el) {
      el.classList.add('now');
      if (jumpPage) {
        var targetP = pageOfSentence(curSi);
        if (targetP !== pageIdx) goPage(targetP, false);
      }
    }
    updateFolio();
    updateBmBtn();
  }

  function prevPageOrChapter() {
    if (pageIdx > 0) {
      goPage(pageIdx - 1, true);
    } else if (book && chIdx > 0) {
      renderChapter(chIdx - 1, 999999, false);
      pageIdx = pageCount - 1;
      $('reader').classList.add('noanim');
      $('reader').style.transform = 'translateX(' + (-pageIdx * stepPx) + 'px)';
      void $('reader').offsetWidth;
      $('reader').classList.remove('noanim');
      updateFolio();
    }
  }

  function nextPageOrChapter() {
    if (pageIdx < pageCount - 1) {
      goPage(pageIdx + 1, true);
    } else if (book && chIdx < book.chapters.length - 1) {
      renderChapter(chIdx + 1, 0, isPlaying && settings.autoRead);
    }
  }

  /* ---------- Translation ---------- */
  function fillTrLanguages() {
    var uiLang = (window.I18N && I18N.getLang) ? I18N.getLang() : 'en';
    var sel = $('trSource');
    if (sel) {
      sel.innerHTML = '';
      var srcLangs = (window.Translator && Translator.getSourceLanguages)
        ? Translator.getSourceLanguages(uiLang)
        : ((window.Translator && Translator.languages) || [{ code: 'auto', name: 'Auto-detect' }]);
      srcLangs.forEach(function (l) {
        var opt = document.createElement('option');
        opt.value = l.code;
        opt.textContent = l.name;
        sel.appendChild(opt);
      });
      sel.value = settings.trSource || 'auto';
      if (!sel.value) sel.value = 'auto';
    }

    var tgtSel = $('trTarget');
    if (tgtSel) {
      tgtSel.innerHTML = '';
      var tgtLangs = (window.Translator && Translator.getTargetLanguages)
        ? Translator.getTargetLanguages(uiLang)
        : [{ code: 'en', name: 'English (EN)' }, { code: 'vi', name: 'Tiếng Việt (VI)' }];
      tgtLangs.forEach(function (l) {
        var opt = document.createElement('option');
        opt.value = l.code;
        opt.textContent = l.name;
        tgtSel.appendChild(opt);
      });
      var want = settings.trTarget || (/^vi/i.test(navigator.language || '') ? 'vi' : 'en');
      tgtSel.value = want;
      if (!tgtSel.value && tgtLangs.length) {
        tgtSel.value = tgtLangs[0].code;
        settings.trTarget = tgtLangs[0].code;
      }
    }
    syncTrButtons();
  }

  function getTrKey(ci, si) {
    return ci + '|' + si;
  }

  function translateSentence(ci, si, text) {
    var key = getTrKey(ci, si);
    if (trMap.has(key)) return Promise.resolve(trMap.get(key));
    if (trInflight.has(key)) return trInflight.get(key);
    if (!window.Translator) return Promise.reject(new Error('Không tìm thấy bộ dịch.'));
    var p = Translator.translate(text, settings).then(function (vi) {
      trMap.set(key, vi);
      trInflight.delete(key);
      return vi;
    }).catch(function (err) {
      trInflight.delete(key);
      throw err;
    });
    trInflight.set(key, p);
    return p;
  }

  function applyTranslationToChapter(epoch) {
    if (!trEnabled || !window.Translator) return;
    var queue = [];
    for (var i = 0; i < sentences.length; i++) {
      var k = getTrKey(chIdx, i);
      var span = $('reader').querySelector('.s[data-i="' + i + '"]');
      if (!span) continue;
      if (trMap.has(k)) {
        appendTrSpan(span, trMap.get(k));
        span.classList.toggle('vi-only', settings.trMode === 'vi');
        span.classList.toggle('side-by-side', settings.trMode === 'side-by-side');
      } else {
        queue.push({ si: i, text: sentences[i].text, span: span });
      }
    }
    if (!queue.length) {
      relayout(true);
      return;
    }

    var done = 0;
    var idx = 0;
    var active = 0;
    var maxConc = settings.trProvider === 'ai' ? 2 : 4;
    var ci = chIdx;
    var relayoutTimer = null;

    function scheduleRelayout() {
      clearTimeout(relayoutTimer);
      relayoutTimer = setTimeout(function () {
        if (epoch === trEpoch) relayout(true);
      }, 240);
    }

    function next() {
      if (epoch !== trEpoch || !trEnabled) return;
      if (done >= queue.length) {
        setStatus('Đã dịch xong chương này.');
        scheduleRelayout();
        return;
      }
      while (active < maxConc && idx < queue.length) {
        var job = queue[idx++];
        active++;
        (function (j) {
          translateSentence(ci, j.si, j.text).then(function (vi) {
            if (epoch !== trEpoch || !trEnabled) return;
            appendTrSpan(j.span, vi);
            j.span.classList.toggle('vi-only', settings.trMode === 'vi');
            j.span.classList.toggle('side-by-side', settings.trMode === 'side-by-side');
            scheduleRelayout();
          }).catch(function (e) {
            if (epoch === trEpoch && done === 0) toast('Lỗi dịch: ' + e.message, true);
          }).finally(function () {
            active--;
            done++;
            if (epoch === trEpoch && trEnabled) {
              setStatus('Đang dịch ' + done + '/' + queue.length + ' câu…');
              next();
            }
          });
        })(job);
      }
    }
    next();
  }

  function refreshTranslationMode() {
    var spans = $('reader').querySelectorAll('.s');
    spans.forEach(function (span) {
      var si = Number(span.dataset.i);
      var vi = trMap.get(getTrKey(chIdx, si));
      if (!trEnabled || !vi) {
        var old = span.querySelector('.tr-vi');
        if (old) old.remove();
        span.classList.remove('vi-only');
        span.classList.remove('side-by-side');
      } else {
        appendTrSpan(span, vi);
        span.classList.toggle('vi-only', settings.trMode === 'vi');
        span.classList.toggle('side-by-side', settings.trMode === 'side-by-side');
      }
    });
    relayout(true);
  }

  function syncTrButtons() {
    var srcCode = (window.Translator && Translator.langShortCode) ? Translator.langShortCode(settings.trSource || 'auto') : 'SRC';
    var tgtCode = (window.Translator && Translator.langShortCode) ? Translator.langShortCode(settings.trTarget || 'en') : 'EN';
    var uiLang = (window.I18N && I18N.getLang) ? I18N.getLang() : 'en';
    var trBtn = $('trBtn');
    if (trBtn) {
      trBtn.classList.toggle('active', trEnabled);
      trBtn.setAttribute('aria-pressed', trEnabled ? 'true' : 'false');
      var lbl = trBtn.querySelector('[data-i18n="trBtn"]') || trBtn.querySelector('span');
      if (lbl) lbl.textContent = (uiLang === 'vi' ? 'Dịch ' : 'Translate ') + tgtCode;
    }
    var sbsBtn = $('trSbsBtn');
    if (sbsBtn) {
      var isSbs = trEnabled && settings.trMode === 'side-by-side';
      sbsBtn.classList.toggle('active', isSbs);
      sbsBtn.setAttribute('aria-pressed', isSbs ? 'true' : 'false');
      sbsBtn.textContent = (srcCode === 'ORIG' ? 'SRC' : srcCode) + ' | ' + tgtCode;
    }
    var hSrc = $('sbsHeadSrc');
    var hDst = $('sbsHeadDst');
    if (hSrc) {
      var srcLabel = (settings.trSource && settings.trSource !== 'auto') ? srcCode : (uiLang === 'vi' ? 'Gốc' : 'Orig');
      hSrc.textContent = (uiLang === 'vi' ? 'Bản gốc (' : 'Original (') + srcLabel + ')';
    }
    if (hDst) {
      var dstName = (window.Translator && Translator.displayLangName)
        ? Translator.displayLangName(settings.trTarget || 'en', uiLang)
        : tgtCode;
      hDst.textContent = dstName;
    }
  }

  function toggleTranslate() {
    trEnabled = !trEnabled;
    syncTrButtons();
    if (trEnabled) {
      toast('Đã bật dịch sang tiếng Việt.');
      trEpoch++;
      applyTranslationToChapter(trEpoch);
    } else {
      trEpoch++;
      refreshTranslationMode();
      setStatus('');
      toast('Đã tắt dịch.');
    }
  }

  /* ---------- TTS ---------- */
  function setPlayIcon(playing) {
    var ic = $('playIcon');
    if (playing) {
      ic.innerHTML = '<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>';
      $('play').setAttribute('aria-label', 'Tạm dừng');
    } else {
      ic.innerHTML = '<path d="M8 5v14l11-7z"/>';
      $('play').setAttribute('aria-label', 'Phát');
    }
  }

  function stopSpeaking() {
    playToken++;
    isPlaying = false;
    setPlayIcon(false);
    if (window.Ambient) Ambient.setSpeaking(false);
    try { if (window.speechSynthesis) speechSynthesis.cancel(); } catch (e) {}
    if (curAudio) {
      try { curAudio.pause(); curAudio.src = ''; } catch (e) {}
      curAudio = null;
    }
  }

  function populateWebVoices() {
    var sel = $('voice');
    if (!window.speechSynthesis) {
      sel.innerHTML = '<option value="">Trình duyệt không hỗ trợ</option>';
      return;
    }
    var list = speechSynthesis.getVoices() || [];
    var vi = list.filter(function (v) { return /^vi/i.test(v.lang); });
    var rest = list.filter(function (v) { return !/^vi/i.test(v.lang); });
    var ordered = vi.concat(rest);
    sel.innerHTML = '';
    if (!ordered.length) {
      sel.innerHTML = '<option value="">(Chưa có giọng đọc)</option>';
      return;
    }
    ordered.forEach(function (v) {
      var opt = document.createElement('option');
      opt.value = v.voiceURI;
      opt.textContent = v.name + ' (' + v.lang + ')';
      sel.appendChild(opt);
    });
    if (settings.voiceURI && ordered.some(function (v) { return v.voiceURI === settings.voiceURI; })) {
      sel.value = settings.voiceURI;
    } else if (vi.length) {
      sel.value = vi[0].voiceURI;
      settings.voiceURI = vi[0].voiceURI;
    } else {
      sel.value = ordered[0].voiceURI;
    }
    var vn = $('voiceNote');
    if (settings.engine === 'web' && vi.length === 0) {
      vn.textContent = 'Thiết bị này chưa có giọng tiếng Việt sẵn. Bạn có thể chuyển sang “Piper offline” để tải giọng tiếng Việt miễn phí.';
      vn.hidden = false;
    } else {
      vn.hidden = true;
    }
  }

  function getCustomPiperVoices() {
    try {
      var arr = JSON.parse(localStorage.getItem(CUSTOM_PIPER_KEY) || '[]');
      return Array.isArray(arr) ? arr : [];
    } catch (e) {
      return [];
    }
  }

  function allPiperVoices() {
    var base = (window.TTS && TTS.builtinVoices) || [];
    return base.concat(getCustomPiperVoices());
  }

  function currentPiperVoice() {
    var list = allPiperVoices();
    return list.find(function (v) { return v.id === settings.piperVoiceId; }) || list[0] || null;
  }

  function populatePiperVoices() {
    var sel = $('piperVoice');
    var list = allPiperVoices();
    sel.innerHTML = '';
    list.forEach(function (v) {
      var opt = document.createElement('option');
      opt.value = v.id;
      opt.textContent = v.name || v.id;
      sel.appendChild(opt);
    });
    if (settings.piperVoiceId && list.some(function (v) { return v.id === settings.piperVoiceId; })) {
      sel.value = settings.piperVoiceId;
    } else if (list.length) {
      settings.piperVoiceId = list[0].id;
      sel.value = list[0].id;
    }
    refreshPiperState();
  }

  function refreshPiperState() {
    var v = currentPiperVoice();
    if (!v || !window.TTS || !TTS.piper) {
      $('piperState').textContent = 'Không hỗ trợ Piper trên trình duyệt này.';
      $('piperGet').disabled = true;
      $('piperDel').disabled = true;
      return;
    }
    $('piperState').textContent = 'Đang kiểm tra…';
    TTS.piper.stored(v.cacheKey || v.id).then(function (ok) {
      $('piperState').textContent = ok ? 'Đã tải sẵn trên máy' : 'Chưa tải';
      $('piperGet').textContent = ok ? 'Tải lại' : 'Tải giọng';
      $('piperDel').disabled = !ok;
    }).catch(function () {
      $('piperState').textContent = 'Chưa tải';
      $('piperDel').disabled = true;
    });
  }

  function speakOnce(text, token, forcedLang) {
    return new Promise(function (resolve, reject) {
      if (token !== playToken) return resolve('cancelled');
      var engine = settings.engine || 'web';
      var rate = Number(settings.rate) || 1;

      if (engine === 'piper' && window.TTS && TTS.piper && !forcedLang) {
        var pv = currentPiperVoice();
        if (!pv) return reject(new Error('Chưa chọn giọng Piper.'));
        setStatus('Đang tạo giọng Piper…');
        TTS.piper.synth(pv, text, rate).then(function (blob) {
          if (token !== playToken) return resolve('cancelled');
          playBlob(blob, token).then(resolve, reject);
        }, reject);
        return;
      }

      if (engine === 'api' && window.TTS && TTS.api && !forcedLang) {
        setStatus('Đang gọi API TTS…');
        TTS.api.synth(settings, text, rate).then(function (blob) {
          if (token !== playToken) return resolve('cancelled');
          playBlob(blob, token).then(resolve, reject);
        }, reject);
        return;
      }

      if (!window.speechSynthesis) {
        return reject(new Error('Trình duyệt không hỗ trợ đọc to.'));
      }
      var u = new SpeechSynthesisUtterance(text);
      u.rate = Math.max(0.5, Math.min(2.2, rate));
      if (forcedLang) {
        u.lang = forcedLang;
      } else {
        var voices = speechSynthesis.getVoices() || [];
        var pick = voices.find(function (v) { return v.voiceURI === settings.voiceURI; });
        if (pick) { u.voice = pick; u.lang = pick.lang; }
        else u.lang = 'vi-VN';
      }
      u.onend = function () { resolve('done'); };
      u.onerror = function () { resolve('done'); };
      speechSynthesis.cancel();
      speechSynthesis.speak(u);
    });
  }

  function playBlob(blob, token) {
    return new Promise(function (resolve, reject) {
      if (token !== playToken) return resolve('cancelled');
      var url = URL.createObjectURL(blob);
      var audio = new Audio(url);
      curAudio = audio;
      var cleanup = function () {
        URL.revokeObjectURL(url);
        if (curAudio === audio) curAudio = null;
      };
      audio.onended = function () { cleanup(); resolve('done'); };
      audio.onerror = function () { cleanup(); reject(new Error('Không phát được âm thanh.')); };
      audio.play().catch(function (e) { cleanup(); reject(e); });
    });
  }

  async function playFrom(startSi) {
    if (!sentences.length) return;
    stopSpeaking();
    var token = ++playToken;
    isPlaying = true;
    setPlayIcon(true);
    if (window.Ambient) Ambient.setSpeaking(true);

    var i = Math.max(0, Math.min(sentences.length - 1, startSi));
    while (token === playToken && isPlaying) {
      setHighlight(i, true);
      savePos(false);
      var text = sentences[i].text;
      if (trEnabled && settings.trSpeak && window.Translator) {
        try {
          text = await translateSentence(chIdx, i, text);
        } catch (e) {}
      }
      if (token !== playToken || !isPlaying) break;
      try {
        setStatus('Đang đọc câu ' + (i + 1) + '/' + sentences.length);
        var res = await speakOnce(text, token);
        if (res === 'cancelled' || token !== playToken || !isPlaying) break;
      } catch (e) {
        toast('Không đọc được: ' + e.message, true);
        stopSpeaking();
        break;
      }
      i++;
      if (i >= sentences.length) {
        if (sleepMode === 'chapter') {
          stopSpeaking();
          setSleep('0');
          toast('Đã dừng đọc khi hết chương theo hẹn giờ.');
          break;
        }
        if (book && chIdx < book.chapters.length - 1) {
          renderChapter(chIdx + 1, 0, false);
          i = 0;
        } else {
          stopSpeaking();
          setStatus('Đã đọc hết sách.');
          break;
        }
      }
    }
  }

  function togglePlay() {
    if (isPlaying) {
      stopSpeaking();
      setStatus('Đã tạm dừng.');
    } else {
      playFrom(curSi);
    }
  }

  /* ---------- Sleep Timer ---------- */
  function setSleep(val) {
    sleepMode = String(val || '0');
    $('sleep').value = sleepMode;
    clearTimeout(sleepTimer);
    clearInterval(sleepTick);
    sleepEndAt = 0;
    if (sleepMode === '0') {
      $('sleepOut').textContent = '';
    } else if (sleepMode === 'chapter') {
      $('sleepOut').textContent = 'Hết chương';
    } else {
      var mins = Number(sleepMode);
      sleepEndAt = Date.now() + mins * 60000;
      var tick = function () {
        var left = Math.max(0, Math.ceil((sleepEndAt - Date.now()) / 60000));
        $('sleepOut').textContent = left > 0 ? ('Còn ' + left + 'p') : '';
      };
      tick();
      sleepTick = setInterval(tick, 15000);
      sleepTimer = setTimeout(function () {
        stopSpeaking();
        setSleep('0');
        toast('Đã tạm dừng theo hẹn giờ ngủ.');
      }, mins * 60000);
    }
  }

  /* ---------- Side Panel hợp nhất (thay thế popup/modal) ---------- */
  var PANEL_TITLES = {
    toc: 'Mục lục & Đánh dấu',
    lib: 'Tủ sách & Từ vựng',
    search: 'Tìm kiếm trong sách',
    sum: 'Trung tâm AI',
    paste: 'Dán văn bản',
    look: 'Hiển thị & Hình nền',
    amb: 'Nhạc nền đọc sách',
    tr: 'Dịch sang tiếng Việt',
    settings: 'Cài đặt giọng đọc',
    donate: 'Ủng hộ tác giả'
  };
  var activePanel = null;

  function syncPanelButtons() {
    var setOpen = activePanel === 'settings';
    $('setBtn').setAttribute('aria-expanded', setOpen ? 'true' : 'false');
    $('setBtn').classList.toggle('active', setOpen);
    $('tocBtn').classList.toggle('active', activePanel === 'toc');
    $('libBtn').classList.toggle('active', activePanel === 'lib');
    $('searchBtn').classList.toggle('active', activePanel === 'search');
    $('pasteBtn').classList.toggle('active', activePanel === 'paste');
    if ($('donateBtn')) $('donateBtn').classList.toggle('active', activePanel === 'donate');
    var tabs = document.querySelectorAll('.sp-tab');
    tabs.forEach(function (t) {
      var on = t.dataset.panel === activePanel;
      t.classList.toggle('active', on);
      t.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }

  function openPanel(name, subTab) {
    var sp = $('sidePanel');
    activePanel = name;
    sp.hidden = false;
    $('spTitle').textContent = window.I18N ? I18N.t('panel_' + name) : (PANEL_TITLES[name] || 'Công cụ');
    var panes = {
      toc: 'paneToc',
      lib: 'paneLib',
      search: 'paneSearch',
      sum: 'paneSum',
      paste: 'panePaste',
      look: 'paneLook',
      amb: 'paneAmb',
      tr: 'paneTr',
      settings: 'paneSettings',
      donate: 'paneDonate'
    };
    Object.keys(panes).forEach(function (k) {
      $(panes[k]).hidden = k !== name;
    });
    $('scrim').hidden = window.innerWidth >= 960;
    syncPanelButtons();
    if (name === 'toc') switchDrawerTab(subTab || 'ch');
    else if (name === 'lib') switchLibTab(subTab || 'books');
    else if (name === 'search') {
      setTimeout(function () { $('searchInput').focus(); $('searchInput').select(); }, 30);
    } else if (name === 'paste') {
      setTimeout(function () { $('pasteText').focus(); }, 30);
    }
    fit();
    relayout(true);
  }

  function closePanel() {
    if (!activePanel && $('sidePanel').hidden) return;
    activePanel = null;
    $('sidePanel').hidden = true;
    $('scrim').hidden = true;
    syncPanelButtons();
    fit();
    relayout(true);
  }

  function togglePanel(name, subTab) {
    if (activePanel === name) closePanel();
    else openPanel(name, subTab);
  }

  function maybeCloseOnMobile() {
    if (window.innerWidth < 960) closePanel();
  }

  function openToc(tab) {
    openPanel('toc', tab || 'ch');
  }

  function closeToc() {
    maybeCloseOnMobile();
  }

  function switchDrawerTab(tab) {
    var isCh = tab === 'ch';
    $('tabCh').classList.toggle('active', isCh);
    $('tabCh').setAttribute('aria-selected', isCh ? 'true' : 'false');
    $('tabBm').classList.toggle('active', !isCh);
    $('tabBm').setAttribute('aria-selected', !isCh ? 'true' : 'false');
    $('tocList').hidden = !isCh;
    $('bmList').hidden = isCh;
    if (!isCh) renderBookmarks();
  }

  function renderToc() {
    var ol = $('tocList');
    ol.innerHTML = '';
    if (!book) return;
    $('tocCount').textContent = '(' + book.chapters.length + ')';
    book.chapters.forEach(function (c, i) {
      var li = document.createElement('li');
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toc-item';
      btn.textContent = (i + 1) + '. ' + (c.title || ('Chương ' + (i + 1)));
      if (i === chIdx) btn.setAttribute('aria-current', 'true');
      btn.addEventListener('click', function () {
        renderChapter(i, 0, isPlaying);
        closeToc();
      });
      li.appendChild(btn);
      ol.appendChild(li);
    });
  }

  function highlightTocActive() {
    var btns = $('tocList').querySelectorAll('button');
    btns.forEach(function (b, i) {
      if (i === chIdx) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
    });
  }

  function updateBmBtn() {
    var marked = isBookmarked(chIdx, curSi);
    $('bmBtn').classList.toggle('active', marked);
    $('bmBtn').title = marked ? 'Bỏ đánh dấu câu này' : 'Đánh dấu câu hiện tại (Bookmark)';
    $('bmCount').textContent = String(bookmarks.length);
  }

  function toggleBookmark() {
    if (!book || !sentences[curSi]) return;
    var existing = bookmarks.findIndex(function (b) { return b.ch === chIdx && b.si === curSi; });
    var span = $('reader').querySelector('.s[data-i="' + curSi + '"]');
    if (existing >= 0) {
      bookmarks.splice(existing, 1);
      if (span) span.classList.remove('bookmarked');
      toast('Đã bỏ đánh dấu câu này.');
    } else {
      bookmarks.unshift({
        ch: chIdx,
        si: curSi,
        chTitle: (book.chapters[chIdx] && book.chapters[chIdx].title) || ('Chương ' + (chIdx + 1)),
        snippet: sentences[curSi].text.slice(0, 120),
        at: Date.now()
      });
      if (span) span.classList.add('bookmarked');
      toast('Đã đánh dấu câu đang đọc.');
    }
    saveBookmarks();
    updateBmBtn();
    renderBookmarks();
  }

  function renderBookmarks() {
    var ol = $('bmList');
    ol.innerHTML = '';
    $('bmCount').textContent = String(bookmarks.length);
    if (!bookmarks.length) {
      var empty = document.createElement('li');
      empty.className = 'lib-empty';
      empty.textContent = 'Chưa có đánh dấu nào trong cuốn sách này.';
      ol.appendChild(empty);
      return;
    }
    bookmarks.forEach(function (b, idx) {
      var li = document.createElement('li');
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toc-item';
      btn.innerHTML = '<strong>' + escHtml(b.chTitle) + '</strong><br><small style="color:var(--muted)">' + escHtml(b.snippet) + '</small>';
      btn.addEventListener('click', function () {
        if (b.ch !== chIdx) renderChapter(b.ch, b.si, false);
        else setHighlight(b.si, true);
        closeToc();
      });
      var del = document.createElement('button');
      del.type = 'button';
      del.className = 'bm-del';
      del.title = 'Xóa đánh dấu';
      del.textContent = '×';
      del.addEventListener('click', function () {
        bookmarks.splice(idx, 1);
        saveBookmarks();
        if (b.ch === chIdx) {
          var sp = $('reader').querySelector('.s[data-i="' + b.si + '"]');
          if (sp) sp.classList.remove('bookmarked');
        }
        updateBmBtn();
        renderBookmarks();
      });
      li.appendChild(btn);
      li.appendChild(del);
      ol.appendChild(li);
    });
  }

  /* ---------- Library & Saved Vocabulary ---------- */
  function openLibraryModal(tab) {
    openPanel('lib', tab || 'books');
  }

  function switchLibTab(tab) {
    var isBooks = tab === 'books';
    $('ltBooks').classList.toggle('active', isBooks);
    $('ltBooks').setAttribute('aria-selected', isBooks ? 'true' : 'false');
    $('ltVocab').classList.toggle('active', !isBooks);
    $('ltVocab').setAttribute('aria-selected', !isBooks ? 'true' : 'false');
    $('libBooksPane').hidden = !isBooks;
    $('libVocabPane').hidden = isBooks;
    if (isBooks) renderLibBooks();
    else renderLibVocab();
  }

  function renderLibBooks() {
    var pane = $('libBooksPane');
    pane.innerHTML = '<div class="lib-empty">Đang tải tủ sách…</div>';
    if (!window.Library) {
      pane.innerHTML = '<div class="lib-empty">Không hỗ trợ tủ sách cục bộ.</div>';
      return;
    }
    Library.listBooks().then(function (list) {
      pane.innerHTML = '';
      if (!list.length) {
        pane.innerHTML = '<div class="lib-empty">Chưa có sách nào được lưu. Mở một tệp EPUB, TXT, HTML hoặc Markdown để bắt đầu.</div>';
        return;
      }
      list.forEach(function (item) {
        var card = document.createElement('div');
        card.className = 'lib-card';
        var info = document.createElement('div');
        info.className = 'lib-info';
        info.innerHTML = '<strong>' + escHtml(item.title) + '</strong>'
          + '<small>' + item.chapterCount + ' chương · Đã đọc ' + item.pct + '% · ' + escHtml(fmtDate(item.updatedAt)) + '</small>'
          + '<div class="prog-track"><div class="prog-fill" style="width:' + item.pct + '%"></div></div>';

        var actions = document.createElement('div');
        actions.className = 'seg';
        var openBtn = document.createElement('button');
        openBtn.type = 'button';
        openBtn.className = 'btn small primary';
        openBtn.textContent = item.pct > 0 ? 'Đọc tiếp' : 'Mở';
        openBtn.addEventListener('click', function () {
          Library.getBook(item.key).then(function (full) {
            if (!full) return toast('Không tìm thấy dữ liệu sách.', true);
            maybeCloseOnMobile();
            openBook(full, full.ch, full.si, true);
            toast('Đã mở lại “' + full.title + '”.');
          });
        });

        var delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn small';
        delBtn.textContent = 'Xóa';
        delBtn.addEventListener('click', function () {
          Library.removeBook(item.key).then(renderLibBooks);
        });

        actions.appendChild(openBtn);
        actions.appendChild(delBtn);
        card.appendChild(info);
        card.appendChild(actions);
        pane.appendChild(card);
      });
    }).catch(function (e) {
      pane.innerHTML = '<div class="lib-empty">Lỗi: ' + escHtml(e.message) + '</div>';
    });
  }

  function refreshVocabCount() {
    if (!window.Library) return;
    Library.listWords().then(function (list) {
      $('vocabCount').textContent = String(list.length);
    }).catch(function () {});
  }

  function renderLibVocab() {
    var pane = $('libVocabPane');
    pane.innerHTML = '<div class="lib-empty">Đang tải kho từ vựng…</div>';
    if (!window.Library) return;
    Library.listWords().then(function (list) {
      $('vocabCount').textContent = String(list.length);
      pane.innerHTML = '';
      if (!list.length) {
        pane.innerHTML = '<div class="lib-empty">Chưa lưu từ nào. Bấm đúp vào từ trong sách để tra nghĩa và bấm “Lưu từ”.</div>';
        return;
      }
      list.forEach(function (w) {
        var card = document.createElement('div');
        card.className = 'lib-card';
        var info = document.createElement('div');
        info.className = 'lib-info';
        info.innerHTML = '<strong>' + escHtml(w.word) + ' <span style="color:var(--accent);font-weight:500">— ' + escHtml(w.meaning) + '</span></strong>'
          + (w.context ? '<small>' + escHtml(w.context) + '</small>' : '')
          + (w.bookTitle ? '<small style="display:block">Sách: ' + escHtml(w.bookTitle) + '</small>' : '');

        var actions = document.createElement('div');
        actions.className = 'seg';
        var spk = document.createElement('button');
        spk.type = 'button';
        spk.className = 'btn small';
        spk.textContent = 'Nghe';
        spk.addEventListener('click', function () {
          var lang = settings.trSource && settings.trSource !== 'auto' ? settings.trSource : 'en';
          speakOnce(w.word, playToken, lang).catch(function () {});
        });
        var del = document.createElement('button');
        del.type = 'button';
        del.className = 'btn small';
        del.textContent = 'Xóa';
        del.addEventListener('click', function () {
          Library.removeWord(w.id).then(renderLibVocab);
        });
        actions.appendChild(spk);
        actions.appendChild(del);
        card.appendChild(info);
        card.appendChild(actions);
        pane.appendChild(card);
      });
    });
  }

  /* ---------- Full-book Search (Ctrl+F) ---------- */
  function openSearchModal() {
    openPanel('search');
  }

  function runSearch() {
    var q = ($('searchInput').value || '').trim();
    var out = $('searchResults');
    var meta = $('searchMeta');
    out.innerHTML = '';
    if (!q || !book) {
      meta.textContent = 'Nhập từ khóa để tìm trong sách.';
      return;
    }
    var ql = q.toLowerCase();
    var hits = [];
    var MAX_HITS = 60;

    for (var ci = 0; ci < book.chapters.length && hits.length < MAX_HITS; ci++) {
      var ch = book.chapters[ci];
      var paras = ch.paras || [];
      for (var pi = 0; pi < paras.length && hits.length < MAX_HITS; pi++) {
        var p = paras[pi];
        var idx = p.toLowerCase().indexOf(ql);
        if (idx >= 0) {
          var start = Math.max(0, idx - 36);
          var end = Math.min(p.length, idx + q.length + 72);
          hits.push({
            ch: ci,
            chTitle: ch.title || ('Chương ' + (ci + 1)),
            paraIdx: pi,
            before: (start > 0 ? '…' : '') + p.slice(start, idx),
            match: p.slice(idx, idx + q.length),
            after: p.slice(idx + q.length, end) + (end < p.length ? '…' : '')
          });
        }
      }
    }

    meta.textContent = hits.length
      ? ('Tìm thấy ' + hits.length + (hits.length >= MAX_HITS ? '+' : '') + ' kết quả.')
      : 'Không tìm thấy kết quả nào.';

    hits.forEach(function (h) {
      var li = document.createElement('li');
      var btn = document.createElement('button');
      btn.type = 'button';
      var small = document.createElement('small');
      small.textContent = (h.ch + 1) + '. ' + h.chTitle;
      btn.appendChild(small);
      btn.appendChild(document.createTextNode(h.before));
      var mk = document.createElement('mark');
      mk.textContent = h.match;
      btn.appendChild(mk);
      btn.appendChild(document.createTextNode(h.after));
      btn.addEventListener('click', function () {
        maybeCloseOnMobile();
        if (h.ch !== chIdx) {
          renderChapter(h.ch, 0, false);
        }
        var target = sentences.findIndex(function (s) { return s.paraIdx === h.paraIdx; });
        if (target >= 0) setHighlight(target, true);
      });
      li.appendChild(btn);
      out.appendChild(li);
    });
  }

  /* ---------- Double-click Word Lookup ---------- */
  function closeWordTip() {
    $('wordTip').hidden = true;
  }

  function handleWordDblClick(e) {
    var sel = window.getSelection();
    var word = (sel ? sel.toString() : '').trim().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
    if (!word || word.length > 48 || /\s{3,}/.test(word)) return;

    var span = e.target.closest ? e.target.closest('.s') : null;
    var ctx = span ? (sentences[Number(span.dataset.i)] || {}).text || '' : '';
    wordTipState = { word: word, meaning: '', context: ctx };

    $('wtWord').textContent = word;
    $('wtMean').textContent = 'Đang tra nghĩa…';
    var tip = $('wordTip');
    tip.hidden = false;

    var left = Math.min(window.innerWidth - 316, Math.max(12, e.clientX - 40));
    var top = Math.min(window.innerHeight - 170, Math.max(12, e.clientY + 18));
    tip.style.left = left + 'px';
    tip.style.top = top + 'px';

    if (window.Translator) {
      Translator.translate(word, settings).then(function (vi) {
        if (wordTipState.word === word) {
          wordTipState.meaning = vi;
          $('wtMean').textContent = vi;
        }
      }).catch(function (err) {
        if (wordTipState.word === word) {
          $('wtMean').textContent = 'Không dịch được: ' + err.message;
        }
      });
    }
  }

  /* ---------- AI Summary & Bilingual Export ---------- */
  function openSummaryModal() {
    if (!book || !book.chapters[chIdx]) return;
    var ch = book.chapters[chIdx];
    var title = ch.title || ('Chương ' + (chIdx + 1));
    $('sumTitle').textContent = 'Tóm tắt: ' + title;
    openPanel('sum');
    var fullText = (ch.paras || []).join('\n\n');
    if (!window.Translator) {
      $('sumBody').textContent = 'Chức năng tóm tắt chưa sẵn sàng.';
      return;
    }
    var hasAi = !!(settings.trApiKey && settings.trApiKey.trim()) ||
      (settings.trApiBase && !/api\.openai\.com/i.test(settings.trApiBase));
    if (!hasAi && Translator.summarizeOffline) {
      $('sumBody').textContent = Translator.summarizeOffline(fullText, title, 5);
      return;
    }
    $('sumBody').textContent = 'Đang tạo tóm tắt bằng AI…';
    Translator.summarize(fullText, title, settings).then(function (res) {
      $('sumBody').textContent = res;
    }).catch(function (e) {
      if (Translator.summarizeOffline) {
        $('sumBody').textContent = Translator.summarizeOffline(fullText, title, 5)
          + '\n\n(Không gọi được AI: ' + e.message + ')';
      } else {
        $('sumBody').textContent = 'Lỗi: ' + e.message;
      }
    });
  }

  async function exportCurrentChapterHtml() {
    if (!book || !book.chapters[chIdx]) return;
    var ch = book.chapters[chIdx];
    toast('Đang chuẩn bị bản xuất HTML song ngữ…', false, 0);
    var rows = [];
    for (var i = 0; i < sentences.length; i++) {
      var orig = sentences[i].text;
      var vi = trMap.get(getTrKey(chIdx, i)) || '';
      if (!vi && window.Translator) {
        try {
          vi = await translateSentence(chIdx, i, orig);
        } catch (e) {
          vi = '';
        }
      }
      rows.push({ orig: orig, vi: vi, isHeading: sentences[i].isHeading });
    }
    var html = '<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
      + '<title>' + escHtml(book.title + ' - ' + (ch.title || ('Chương ' + (chIdx + 1)))) + '</title>'
      + '<style>body{font-family:system-ui,-apple-system,sans-serif;max-width:780px;margin:32px auto;padding:0 18px;line-height:1.65;color:#1c242b;background:#fff}'
      + 'h1{font-size:22px;margin-bottom:6px}.meta{color:#62707c;font-size:13px;margin-bottom:24px}'
      + '.pair{padding:10px 0;border-bottom:1px solid #e6ebf0}.orig{margin:0}.vi{margin:4px 0 0;color:#0e6f73;font-weight:500}'
      + '.head .orig{font-weight:700;font-size:17px}</style></head><body>'
      + '<h1>' + escHtml(ch.title || ('Chương ' + (chIdx + 1))) + '</h1>'
      + '<div class="meta">Sách: ' + escHtml(book.title) + ' · Xuất từ Máy đọc ebook v1.3</div>'
      + rows.map(function (r) {
          return '<div class="pair' + (r.isHeading ? ' head' : '') + '">'
            + '<p class="orig">' + escHtml(r.orig) + '</p>'
            + (r.vi ? '<p class="vi">' + escHtml(r.vi) + '</p>' : '')
            + '</div>';
        }).join('')
      + '</body></html>';

    var blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    var slug = (book.title || 'ebook').replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 40);
    a.href = url;
    a.download = slug + '-chuong-' + (chIdx + 1) + '.html';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    toast('Đã xuất tệp HTML song ngữ cho chương ' + (chIdx + 1) + '.');
  }

  /* ---------- Focus Mode ---------- */
  function toggleFocusMode(force) {
    focusMode = typeof force === 'boolean' ? force : !focusMode;
    document.body.classList.toggle('focus-mode', focusMode);
    $('focusBtn').classList.toggle('active', focusMode);
    $('focusBtn').setAttribute('aria-pressed', focusMode ? 'true' : 'false');
    $('focusExit').hidden = !focusMode;
    if (focusMode) closePanel();
    else { fit(); relayout(true); }
  }

  /* ---------- Chrome Context Menu Integration ---------- */
  function checkPendingSelection() {
    if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) return;
    chrome.storage.local.get('pendingSelection', function (res) {
      var p = res && res.pendingSelection;
      if (!p || !p.text) return;
      chrome.storage.local.remove('pendingSelection');
      var title = p.title || 'Văn bản từ web';
      var b = {
        key: 'sel-' + hashStr(title + '|' + p.text.slice(0, 200) + '|' + p.at),
        title: title,
        chapters: textToChapters(p.text, title)
      };
      openBook(b, 0, 0, false);
      toast('Đã mở đoạn văn bản bạn chọn từ trang web.');
    });
  }

  /* ---------- Bind UI Events ---------- */
  function bindEvents() {
    $('themeBtn').addEventListener('click', cycleTheme);
    $('focusBtn').addEventListener('click', function () { toggleFocusMode(); });
    $('focusExit').addEventListener('click', function () { toggleFocusMode(false); });
    $('searchBtn').addEventListener('click', function () { togglePanel('search'); });
    $('bmBtn').addEventListener('click', toggleBookmark);
    $('libBtn').addEventListener('click', function () { togglePanel('lib', 'books'); });
    $('trBtn').addEventListener('click', toggleTranslate);
    if ($('trSbsBtn')) {
      $('trSbsBtn').addEventListener('click', function () {
        if (trEnabled && settings.trMode === 'side-by-side') {
          settings.trMode = 'bilingual';
          if ($('trMode')) $('trMode').value = 'bilingual';
          saveSettings();
          refreshTranslationMode();
          syncTrButtons();
          toast('Đã chuyển sang song ngữ xếp dòng.');
        } else {
          settings.trMode = 'side-by-side';
          if ($('trMode')) $('trMode').value = 'side-by-side';
          saveSettings();
          if (!trEnabled) {
            toggleTranslate();
          } else {
            refreshTranslationMode();
            syncTrButtons();
          }
          toast('Đã bật chế độ EN | VI (side-by-side).');
        }
      });
    }
    $('tocBtn').addEventListener('click', function () { togglePanel('toc', 'ch'); });
    $('spClose').addEventListener('click', closePanel);
    $('scrim').addEventListener('click', closePanel);
    document.querySelectorAll('.sp-tab').forEach(function (t) {
      t.addEventListener('click', function () { openPanel(t.dataset.panel); });
    });
    $('tabCh').addEventListener('click', function () { switchDrawerTab('ch'); });
    $('tabBm').addEventListener('click', function () { switchDrawerTab('bm'); });

    $('ltBooks').addEventListener('click', function () { switchLibTab('books'); });
    $('ltVocab').addEventListener('click', function () { switchLibTab('vocab'); });

    $('searchGo').addEventListener('click', runSearch);
    $('searchInput').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') runSearch();
    });

    if ($('openAiFromTr')) $('openAiFromTr').addEventListener('click', function () { openPanel('sum'); });
    if ($('tocOpenAi')) $('tocOpenAi').addEventListener('click', function () { openPanel('sum'); });
    $('sumRefresh').addEventListener('click', openSummaryModal);
    $('exportBtn').addEventListener('click', exportCurrentChapterHtml);

    $('wtClose').addEventListener('click', closeWordTip);
    $('wtSpeak').addEventListener('click', function () {
      if (!wordTipState.word) return;
      var lang = settings.trSource && settings.trSource !== 'auto' ? settings.trSource : 'en';
      speakOnce(wordTipState.word, playToken, lang).catch(function () {});
    });
    $('wtSave').addEventListener('click', function () {
      if (!wordTipState.word || !window.Library) return;
      Library.saveWord({
        word: wordTipState.word,
        meaning: wordTipState.meaning || '(chưa có nghĩa)',
        context: wordTipState.context,
        bookTitle: book ? book.title : ''
      }).then(function () {
        refreshVocabCount();
        toast('Đã lưu từ “' + wordTipState.word + '” vào kho từ vựng.');
      });
    });

    $('reader').addEventListener('click', function (e) {
      var sp = e.target.closest ? e.target.closest('.s') : null;
      if (!sp) return;
      var si = Number(sp.dataset.i);
      if (isNaN(si)) return;
      if (isPlaying) playFrom(si);
      else setHighlight(si, false);
    });
    $('reader').addEventListener('dblclick', handleWordDblClick);

    $('prevP').addEventListener('click', prevPageOrChapter);
    $('edgePrev').addEventListener('click', prevPageOrChapter);
    $('nextP').addEventListener('click', nextPageOrChapter);
    $('edgeNext').addEventListener('click', nextPageOrChapter);
    $('prevCh').addEventListener('click', function () {
      if (book && chIdx > 0) renderChapter(chIdx - 1, 0, isPlaying);
    });
    $('nextCh').addEventListener('click', function () {
      if (book && chIdx < book.chapters.length - 1) renderChapter(chIdx + 1, 0, isPlaying);
    });
    $('play').addEventListener('click', togglePlay);
    $('seek').addEventListener('input', function () {
      goPage(Number(this.value) - 1, false);
    });

    $('setBtn').addEventListener('click', function () {
      togglePanel('settings');
    });

    // File open
    $('file').addEventListener('change', async function () {
      var f = this.files && this.files[0];
      this.value = '';
      if (!f) return;
      try {
        toast('Đang mở “' + f.name + '”…', false, 0);
        var b = await parseFile(f);
        openBook(b);
        toast('Đã mở “' + b.title + '” (' + b.chapters.length + ' chương).');
      } catch (e) {
        toast('Không mở được tệp: ' + e.message, true, 6000);
      }
    });

    // Paste pane inside side panel
    $('pasteBtn').addEventListener('click', function () {
      togglePanel('paste');
    });
    $('pasteClear').addEventListener('click', function () {
      $('pasteName').value = '';
      $('pasteText').value = '';
      $('pasteText').focus();
    });
    $('pasteGo').addEventListener('click', function () {
      var txt = ($('pasteText').value || '').trim();
      if (!txt) return toast('Bạn chưa dán nội dung nào.', true);
      var title = ($('pasteName').value || '').trim() || 'Văn bản dán';
      var b = {
        key: 'paste-' + hashStr(title + '|' + txt.slice(0, 200) + '|' + txt.length),
        title: title,
        chapters: textToChapters(txt, title)
      };
      maybeCloseOnMobile();
      openBook(b, 0, 0, false);
      toast('Đã mở “' + b.title + '”.');
    });

    // Drag & drop
    var dragDepth = 0;
    document.addEventListener('dragenter', function (e) {
      e.preventDefault();
      dragDepth++;
      $('drop').hidden = false;
    });
    document.addEventListener('dragover', function (e) { e.preventDefault(); });
    document.addEventListener('dragleave', function (e) {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) $('drop').hidden = true;
    });
    document.addEventListener('drop', async function (e) {
      e.preventDefault();
      dragDepth = 0;
      $('drop').hidden = true;
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (!f) return;
      try {
        var b = await parseFile(f);
        openBook(b);
        toast('Đã mở “' + b.title + '”.');
      } catch (err) {
        toast('Không mở được tệp: ' + err.message, true, 6000);
      }
    });

    // Settings controls
    $('engine').value = settings.engine;
    $('rate').value = String(settings.rate);
    $('rateOut').textContent = Number(settings.rate).toFixed(1).replace('.', ',') + '×';
    $('autoRead').checked = !!settings.autoRead;
    $('apiBase').value = settings.apiBase;
    $('apiKey').value = settings.apiKey;
    $('apiModel').value = settings.apiModel;
    $('apiVoice').value = settings.apiVoice;
    $('trProvider').value = settings.trProvider;
    if ($('uiLang')) {
      $('uiLang').value = settings.uiLang || 'auto';
      if (window.I18N) I18N.setLang(settings.uiLang || 'auto');
    }
    $('trMode').value = settings.trMode;
    $('trApiBase').value = settings.trApiBase;
    $('trApiKey').value = settings.trApiKey;
    $('trApiModel').value = settings.trApiModel;
    $('trSpeak').checked = !!settings.trSpeak;

    function syncEngineBoxes() {
      var eng = $('engine').value;
      $('webBox').hidden = eng !== 'web';
      $('piperBox').hidden = eng !== 'piper';
      $('apiBox').hidden = eng !== 'api';
    }
    syncEngineBoxes();

    $('engine').addEventListener('change', function () {
      settings.engine = this.value;
      saveSettings();
      syncEngineBoxes();
      if (settings.engine === 'web') populateWebVoices();
      if (settings.engine === 'piper') refreshPiperState();
    });
    $('voice').addEventListener('change', function () {
      settings.voiceURI = this.value;
      saveSettings();
    });
    $('piperVoice').addEventListener('change', function () {
      settings.piperVoiceId = this.value;
      saveSettings();
      refreshPiperState();
    });
    $('piperGet').addEventListener('click', function () {
      var v = currentPiperVoice();
      if (!v || !window.TTS || !TTS.piper) return;
      var prog = $('piperProg');
      prog.hidden = false;
      prog.value = 0;
      prog.max = 100;
      $('piperState').textContent = 'Đang tải mô hình giọng…';
      TTS.piper.download(v, function (loaded, total) {
        if (total) prog.value = Math.round((loaded / total) * 100);
      }).then(function () {
        prog.hidden = true;
        refreshPiperState();
        toast('Đã tải xong giọng ' + v.name + '.');
      }).catch(function (e) {
        prog.hidden = true;
        refreshPiperState();
        toast('Lỗi tải giọng Piper: ' + e.message, true, 6000);
      });
    });
    $('piperDel').addEventListener('click', function () {
      var v = currentPiperVoice();
      if (!v || !window.TTS || !TTS.piper) return;
      TTS.piper.remove(v.cacheKey || v.id).then(function () {
        refreshPiperState();
        toast('Đã xóa giọng khỏi máy.');
      });
    });
    $('customAdd').addEventListener('click', function () {
      var url = ($('customUrl').value || '').trim();
      var name = ($('customName').value || '').trim();
      if (!/^https?:\/\/.+\.onnx$/i.test(url)) return toast('Vui lòng nhập URL hợp lệ trỏ tới tệp .onnx.', true);
      var id = 'custom-' + hashStr(url);
      var list = getCustomPiperVoices();
      list.push({ id: id, name: name || ('Giọng tùy chỉnh (' + id.slice(-4) + ')'), onnx: url });
      try { localStorage.setItem(CUSTOM_PIPER_KEY, JSON.stringify(list)); } catch (e) {}
      settings.piperVoiceId = id;
      saveSettings();
      $('customUrl').value = '';
      $('customName').value = '';
      populatePiperVoices();
      toast('Đã thêm giọng Piper tùy chỉnh.');
    });

    ['apiBase', 'apiKey', 'apiModel', 'apiVoice', 'trApiBase', 'trApiKey', 'trApiModel'].forEach(function (id) {
      $(id).addEventListener('change', function () {
        settings[id] = this.value.trim();
        saveSettings();
      });
    });

    $('testVoice').addEventListener('click', function () {
      var t = ++playToken;
      speakOnce('Xin chào, đây là giọng đọc thử của Máy đọc ebook.', t).catch(function (e) {
        toast('Lỗi thử giọng: ' + e.message, true);
      });
    });
    $('rate').addEventListener('input', function () {
      settings.rate = Number(this.value);
      $('rateOut').textContent = settings.rate.toFixed(1).replace('.', ',') + '×';
      saveSettings();
    });
    $('sleep').addEventListener('change', function () { setSleep(this.value); });
    $('fsDown').addEventListener('click', function () {
      settings.fontSize = Math.max(14, settings.fontSize - 1);
      applyReadAppearance();
      saveSettings();
      relayout(true);
    });
    $('fsUp').addEventListener('click', function () {
      settings.fontSize = Math.min(32, settings.fontSize + 1);
      applyReadAppearance();
      saveSettings();
      relayout(true);
    });
    $('readFont').addEventListener('change', function () {
      settings.readFont = this.value;
      applyReadAppearance();
      saveSettings();
      relayout(true);
    });
    $('lhRange').addEventListener('input', function () {
      settings.lineHeight = Number(this.value);
      applyReadAppearance();
      saveSettings();
      relayout(true);
    });
    $('autoRead').addEventListener('change', function () {
      settings.autoRead = this.checked;
      saveSettings();
    });
    $('trProvider').addEventListener('change', function () {
      settings.trProvider = this.value;
      saveSettings();
      syncEngineBoxes();
    });
    $('trSource').addEventListener('change', function () {
      settings.trSource = this.value;
      saveSettings();
      trMap.clear();
      syncTrButtons();
      refreshTranslationMode();
      if (trEnabled) applyTranslationToChapter(++trEpoch);
    });
    if ($('trTarget')) {
      $('trTarget').addEventListener('change', function () {
        settings.trTarget = this.value;
        saveSettings();
        trMap.clear();
        syncTrButtons();
        refreshTranslationMode();
        if (trEnabled) applyTranslationToChapter(++trEpoch);
      });
    }
    if ($('uiLang')) {
      $('uiLang').addEventListener('change', function () {
        settings.uiLang = this.value;
        saveSettings();
        if (window.I18N) {
          I18N.setLang(settings.uiLang);
          if (activePanel && $('spTitle')) $('spTitle').textContent = I18N.t('panel_' + activePanel);
          fillTrLanguages();
          showAppVersion();
          toast(I18N.t('langChangedToast'));
        }
      });
    }
    $('trMode').addEventListener('change', function () {
      settings.trMode = this.value;
      saveSettings();
      refreshTranslationMode();
      syncTrButtons();
    });
    $('trSpeak').addEventListener('change', function () {
      settings.trSpeak = this.checked;
      saveSettings();
    });
    $('trClear').addEventListener('click', function () {
      trMap.clear();
      if (window.Translator) Translator.clearCache();
      refreshTranslationMode();
      if (trEnabled) applyTranslationToChapter(++trEpoch);
      toast('Đã xóa cache dịch.');
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', function (e) {
      var tag = (e.target && e.target.tagName) || '';
      var inField = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        openSearchModal();
        return;
      }
      if (e.key === 'Escape') {
        closeWordTip();
        if (activePanel) closePanel();
        else if (focusMode) toggleFocusMode(false);
        return;
      }
      if (inField) return;
      if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        toggleFocusMode();
      } else if (e.key === ' ') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (e.shiftKey) { if (book && chIdx < book.chapters.length - 1) renderChapter(chIdx + 1, 0, isPlaying); }
        else nextPageOrChapter();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (e.shiftKey) { if (book && chIdx > 0) renderChapter(chIdx - 1, 0, isPlaying); }
        else prevPageOrChapter();
      }
    });

    window.addEventListener('resize', function () {
      if (activePanel) $('scrim').hidden = window.innerWidth >= 960;
      fit();
      relayout(true);
    });

    // Chrome runtime message listener for context menu selection
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.addListener(function (msg) {
        if (msg && msg.type === 'OPEN_PENDING_SELECTION') checkPendingSelection();
      });
    }

    if (window.speechSynthesis && 'onvoiceschanged' in speechSynthesis) {
      speechSynthesis.onvoiceschanged = populateWebVoices;
    }
  }

  function showAppVersion() {
    var ver = '1.11.0';
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getManifest) {
        var m = chrome.runtime.getManifest();
        if (m && m.version) ver = m.version;
      }
    } catch (e) {}
    var b = $('appVer');
    if (b) { b.textContent = 'v' + ver; b.title = (window.I18N ? I18N.t('verTitle') : 'Phiên bản hiện tại') + ' v' + ver; }
    var sv = $('settingsVer');
    if (sv) sv.textContent = window.I18N ? I18N.t('settingsVerTpl', { ver: ver }) : ('Máy đọc ebook · Phiên bản v' + ver);
  }

  /* ---------- Nhạc nền đọc sách (Ambient) ---------- */
  function bindAmbient() {
    if (!window.Ambient) return;
    var lastActive = 'lofi';
    function syncAmbUI() {
      var st = Ambient.getState();
      var on = st.mode !== 'off';
      if (on) lastActive = st.mode;
      var btn = $('ambBtn');
      if (btn) {
        btn.classList.toggle('active', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        var cur = Ambient.presets.find(function (p) { return p.id === st.mode; });
        btn.title = on && cur ? ('Đang phát: ' + cur.name + ' (nhấn để tắt)') : 'Bật nhạc nền dịu nhẹ';
      }
      if ($('ambMode')) $('ambMode').value = st.mode;
      if ($('ambVol')) $('ambVol').value = String(st.volume);
      if ($('ambVolOut')) $('ambVolOut').textContent = Math.round(st.volume * 100) + '%';
      if ($('ambDuck')) $('ambDuck').checked = !!st.duck;
      if ($('ambToggle')) {
        $('ambToggle').textContent = on ? 'Tắt nhạc' : 'Bật nhạc';
        $('ambToggle').classList.toggle('active', on);
      }
    }

    $('ambBtn').addEventListener('click', function () {
      var st = Ambient.getState();
      if (st.mode !== 'off') {
        Ambient.stop();
        toast('Đã tắt nhạc nền.');
      } else {
        Ambient.setMode(lastActive || 'lofi');
        var cur = Ambient.presets.find(function (p) { return p.id === Ambient.getState().mode; });
        toast('Đang phát nhạc nền: ' + (cur ? cur.name : 'Piano Lo-Fi êm') + '.');
      }
      syncAmbUI();
    });

    $('ambToggle').addEventListener('click', function () {
      $('ambBtn').click();
    });

    $('ambMode').addEventListener('change', function () {
      Ambient.setMode(this.value);
      syncAmbUI();
      if (this.value !== 'off') {
        var cur = Ambient.presets.find(function (p) { return p.id === this.value; }, this);
        toast('Đã chuyển nhạc nền: ' + (cur ? cur.name : this.value) + '.');
      }
    });

    $('ambVol').addEventListener('input', function () {
      var v = Number(this.value);
      Ambient.setVolume(v);
      $('ambVolOut').textContent = Math.round(v * 100) + '%';
    });

    $('ambDuck').addEventListener('change', function () {
      Ambient.setDuck(this.checked);
    });

    syncAmbUI();
  }

  /* ---------- Podcast 2 giọng (Offline & AI [ALPHA]) ---------- */
  function bindPodcast() {
    if (!window.Podcast || !window.TTS) return;
    var podMode = 'offline';
    var lastUrl = null;

    function shortVoiceName(v) {
      return (v.name || v.id).split('·')[0].trim();
    }

    function fillPodVoices() {
      var list = TTS.builtinVoices || [];
      var selA = $('podVoiceA');
      var selB = $('podVoiceB');
      if (!selA || !selB) return;
      selA.innerHTML = '';
      selB.innerHTML = '';
      list.forEach(function (v) {
        var o1 = document.createElement('option');
        o1.value = v.id; o1.textContent = shortVoiceName(v);
        selA.appendChild(o1);
        var o2 = document.createElement('option');
        o2.value = v.id; o2.textContent = shortVoiceName(v);
        selB.appendChild(o2);
      });
      if (list.some(function (v) { return v.id === Podcast.defaultHostA.id; })) selA.value = Podcast.defaultHostA.id;
      if (list.some(function (v) { return v.id === Podcast.defaultHostB.id; })) selB.value = Podcast.defaultHostB.id;
    }

    function setPodMode(m) {
      podMode = m === 'ai' ? 'ai' : 'offline';
      $('podModeOffline').classList.toggle('active', podMode === 'offline');
      $('podModeAi').classList.toggle('active', podMode === 'ai');
      $('podStatus').textContent = podMode === 'ai'
        ? 'Chế độ AI [ALPHA]: cần cấu hình API AI hoặc Ollama trong Cài đặt.'
        : 'Chế độ Offline: tạo kịch bản hỏi–đáp tức thì không cần mạng.';
    }

    async function makeScript() {
      if (!book || !book.chapters[chIdx]) {
        $('podStatus').textContent = 'Chưa mở chương sách nào.';
        return '';
      }
      var ch = book.chapters[chIdx];
      var title = ch.title || ('Chương ' + (chIdx + 1));
      var fullText = (ch.paras || []).join('\n\n');
      var list = TTS.builtinVoices || [];
      var vA = list.find(function (v) { return v.id === $('podVoiceA').value; });
      var vB = list.find(function (v) { return v.id === $('podVoiceB').value; });
      var nA = vA ? shortVoiceName(vA) : 'Minh Anh';
      var nB = vB ? shortVoiceName(vB) : 'Quang Huy';

      var langPref = ($('podLang') && $('podLang').value) || 'vi';
      var detectedLang = Podcast.detectLanguage ? Podcast.detectLanguage(fullText + ' ' + title) : 'vi';
      var targetLang = (langPref === 'vi' || langPref === 'en') ? langPref : detectedLang;
      var langLabel = targetLang === 'en' ? 'tiếng Anh' : 'tiếng Việt';
      var scriptBtn = $('podScriptBtn');
      if (scriptBtn) scriptBtn.disabled = true;

      try {
        if (podMode === 'ai') {
          $('podStatus').textContent = 'AI [ALPHA] đang viết kịch bản 100% ' + langLabel + '…';
          try {
            var rawAi = await Translator.podcastScript(fullText, title, nA, nB, settings, targetLang);
            var cleanAi = Podcast.cleanAiScript ? Podcast.cleanAiScript(rawAi) : rawAi;
            if (!cleanAi || !cleanAi.trim()) throw new Error('AI trả về kịch bản không đúng định dạng.');
            $('podScript').value = cleanAi;
            $('podStatus').textContent = 'Đã tạo kịch bản AI [ALPHA] (100% ' + langLabel + '). Bấm “Tạo & Nghe” để xuất âm thanh.';
            return cleanAi;
          } catch (e) {
            $('podStatus').textContent = 'Lỗi AI (' + e.message + ') — đang chuyển sang Offline (' + langLabel + ')…';
            var fbObj = await Podcast.buildOfflineScriptAsync(fullText, title, nA, nB, langPref, settings, function (msg) {
              $('podStatus').textContent = msg;
            });
            $('podScript').value = fbObj.script;
            $('podStatus').textContent = 'Không gọi được AI (' + e.message + '). Đã chuyển sang kịch bản Offline 100% ' + (fbObj.lang === 'en' ? 'tiếng Anh' : 'tiếng Việt') + (fbObj.translated ? ' (đã tự dịch).' : '.');
            return fbObj.script;
          }
        } else {
          $('podStatus').textContent = 'Đang chuẩn bị kịch bản Offline (' + langLabel + ')…';
          var offObj = await Podcast.buildOfflineScriptAsync(fullText, title, nA, nB, langPref, settings, function (msg) {
            $('podStatus').textContent = msg;
          });
          $('podScript').value = offObj.script;
          $('podStatus').textContent = 'Đã tạo kịch bản Offline 100% ' + (offObj.lang === 'en' ? 'tiếng Anh' : 'tiếng Việt')
            + (offObj.translated ? ' (đã tự dịch từ sách gốc).' : '.');
          return offObj.script;
        }
      } finally {
        if (scriptBtn) scriptBtn.disabled = false;
      }
    }

    $('podModeOffline').addEventListener('click', function () { setPodMode('offline'); });
    $('podModeAi').addEventListener('click', function () { setPodMode('ai'); });
    $('podScriptBtn').addEventListener('click', function () { makeScript(); });

    $('podRenderBtn').addEventListener('click', async function () {
      var btn = $('podRenderBtn');
      var prog = $('podProg');
      var script = ($('podScript').value || '').trim();
      if (!script) {
        script = await makeScript();
        if (!script) return;
      }
      btn.disabled = true;
      prog.hidden = false;
      prog.value = 0;
      $('podStatus').textContent = 'Đang chuẩn bị giọng đọc Piper…';
      try {
        var wavBlob = await Podcast.renderPodcastWav(script, {
          voiceAId: $('podVoiceA').value,
          voiceBId: $('podVoiceB').value,
          rate: Number(settings.rate) || 1.0
        }, function (done, total, spk) {
          prog.value = Math.round((done / total) * 100);
          $('podStatus').textContent = 'Đang tạo lượt ' + done + '/' + total + ' (Host ' + spk + ')…';
        });
        if (lastUrl) URL.revokeObjectURL(lastUrl);
        lastUrl = URL.createObjectURL(wavBlob);
        var audio = $('podAudio');
        audio.src = lastUrl;
        audio.hidden = false;
        audio.play().catch(function () {});

        var dl = $('podDl');
        var slug = ((book && book.title) || 'ebook').replace(/[^\p{L}\p{N}_-]+/gu, '-').slice(0, 36);
        dl.href = lastUrl;
        dl.download = slug + '-podcast-chuong-' + (chIdx + 1) + '.wav';
        dl.hidden = false;
        $('podStatus').textContent = 'Đã tạo xong Podcast WAV (' + (wavBlob.size / 1048576).toFixed(2) + ' MB).';
      } catch (e) {
        $('podStatus').textContent = 'Lỗi: ' + e.message;
        toast('Không tạo được Podcast: ' + e.message, true, 6000);
      } finally {
        btn.disabled = false;
        prog.hidden = true;
      }
    });

    fillPodVoices();
    setPodMode('offline');
  }

  /* ---------- Hình nền đọc sách (mẫu & ảnh tự chọn) ---------- */
  function bindBackground() {
    var BG_KEY = 'ebook-reader:bg';
    var CUSTOM_BG_KEY = 'ebook-reader:bg-custom';
    var st = { mode: 'none', dim: 25 };
    try {
      var raw = JSON.parse(localStorage.getItem(BG_KEY) || '{}');
      if (raw && typeof raw.mode === 'string') st.mode = raw.mode;
      if (raw && typeof raw.dim === 'number') st.dim = Math.max(0, Math.min(85, raw.dim));
    } catch (e) {}

    function saveBg() {
      try { localStorage.setItem(BG_KEY, JSON.stringify(st)); } catch (e) {}
    }

    function applyBg() {
      var body = document.body;
      body.style.setProperty('--bg-dim', st.dim + '%');
      var customUrl = '';
      if (st.mode === 'custom') {
        try { customUrl = localStorage.getItem(CUSTOM_BG_KEY) || ''; } catch (e) {}
        if (!customUrl) st.mode = 'none';
      }

      if (st.mode === 'custom' && customUrl) {
        body.removeAttribute('data-bg');
        body.setAttribute('data-bg-active', '1');
        body.style.backgroundImage = 'url("' + customUrl.replace(/"/g, '') + '")';
      } else if (st.mode && st.mode !== 'none') {
        body.style.backgroundImage = '';
        body.setAttribute('data-bg', st.mode);
        body.setAttribute('data-bg-active', '1');
      } else {
        body.style.backgroundImage = '';
        body.removeAttribute('data-bg');
        body.removeAttribute('data-bg-active');
      }

      var swatches = document.querySelectorAll('.bg-swatch');
      swatches.forEach(function (btn) {
        btn.classList.toggle('active', btn.dataset.bg === st.mode);
      });
      if ($('bgDim')) $('bgDim').value = String(st.dim);
      if ($('bgDimOut')) $('bgDimOut').textContent = st.dim + '%';
    }

    function resizeImageToDataUrl(file) {
      return new Promise(function (resolve, reject) {
        var reader = new FileReader();
        reader.onerror = function () { reject(new Error('Không đọc được tệp ảnh.')); };
        reader.onload = function () {
          var img = new Image();
          img.onerror = function () { reject(new Error('Tệp ảnh không hợp lệ.')); };
          img.onload = function () {
            var maxDim = 1600;
            var w = img.naturalWidth || img.width;
            var h = img.naturalHeight || img.height;
            if (w > maxDim || h > maxDim) {
              var s = maxDim / Math.max(w, h);
              w = Math.round(w * s);
              h = Math.round(h * s);
            }
            var cv = document.createElement('canvas');
            cv.width = w; cv.height = h;
            var c = cv.getContext('2d');
            c.drawImage(img, 0, 0, w, h);
            resolve(cv.toDataURL('image/jpeg', 0.82));
          };
          img.src = reader.result;
        };
        reader.readAsDataURL(file);
      });
    }

    document.querySelectorAll('.bg-swatch').forEach(function (btn) {
      btn.addEventListener('click', function () {
        st.mode = this.dataset.bg || 'none';
        saveBg();
        applyBg();
      });
    });

    if ($('bgDim')) {
      $('bgDim').addEventListener('input', function () {
        st.dim = Number(this.value) || 0;
        $('bgDimOut').textContent = st.dim + '%';
        document.body.style.setProperty('--bg-dim', st.dim + '%');
        saveBg();
      });
    }

    if ($('bgFile')) {
      $('bgFile').addEventListener('change', async function () {
        var f = this.files && this.files[0];
        this.value = '';
        if (!f) return;
        try {
          var dataUrl = await resizeImageToDataUrl(f);
          localStorage.setItem(CUSTOM_BG_KEY, dataUrl);
          st.mode = 'custom';
          saveBg();
          applyBg();
          toast('Đã đổi hình nền từ ảnh bạn chọn.');
        } catch (e) {
          toast('Không lưu được hình nền: ' + e.message, true, 5000);
        }
      });
    }

    if ($('bgClear')) {
      $('bgClear').addEventListener('click', function () {
        st.mode = 'none';
        try { localStorage.removeItem(CUSTOM_BG_KEY); } catch (e) {}
        saveBg();
        applyBg();
        toast('Đã đặt lại hình nền mặc định.');
      });
    }

    applyBg();
  }

  /* ---------- Ủng hộ / Donate (PayPal) ---------- */
  function bindDonate() {
    if ($('donateBtn')) {
      $('donateBtn').addEventListener('click', function () { togglePanel('donate'); });
    }

    if ($('donateCopyPaypal')) {
      $('donateCopyPaypal').addEventListener('click', function () {
        var emailEl = $('donatePaypalEmail');
        var email = (emailEl && emailEl.textContent || '').trim();
        if (!email) return;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(email).then(function () {
            toast('Đã sao chép email PayPal.');
          }).catch(function () {
            toast('Không sao chép được, hãy chọn thủ công.', true);
          });
        }
      });
    }
  }

  /* ---------- Bố cục trang & Tách chương (Thuật toán / AI) ---------- */
  function flattenBookParas(b) {
    var out = [];
    if (!b || !b.chapters) return out;
    b.chapters.forEach(function (ch) {
      if (ch.title && !/^Trang\s+\d+$/i.test(ch.title.trim()) && ch.title.trim() !== (b.title || '').trim()) {
        out.push(ch.title.trim());
      }
      (ch.paras || []).forEach(function (p) {
        var t = String(p || '').trim();
        if (t) out.push(t);
      });
    });
    return out;
  }

  function splitByWordCount(paras, targetWords) {
    var chapters = [];
    var cur = [];
    var words = 0;
    var cap = targetWords || 2500;
    paras.forEach(function (p) {
      var wc = p.split(/\s+/).filter(Boolean).length;
      if (cur.length > 0 && words + wc > cap) {
        var idx = chapters.length + 1;
        chapters.push({ title: 'Phần ' + idx, paras: cur });
        cur = [];
        words = 0;
      }
      cur.push(p);
      words += wc;
    });
    if (cur.length) {
      chapters.push({ title: 'Phần ' + (chapters.length + 1), paras: cur });
    }
    return chapters;
  }

  function applyNewChapters(newChs, label) {
    if (!book || !newChs || !newChs.length) return;
    stopSpeaking();
    book.chapters = newChs;
    chIdx = 0;
    curSi = 0;
    pageIdx = 0;
    renderToc();
    renderChapter(0, 0, false);
    if (window.Library && Library.saveBook) {
      Library.saveBook(book, 0, 0).catch(function () {});
    }
    toast(label + ' (' + newChs.length + ' chương).');
  }

  function setChToolStatus(msg) {
    var el = $('chToolStatus');
    if (!el) return;
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  function runAlgoRechapter() {
    if (!book) { toast('Hãy mở một cuốn sách trước.', true); return; }
    var paras = flattenBookParas(book);
    if (!paras.length) { toast('Không có nội dung để tách chương.', true); return; }
    var found = textToChapters(paras.join('\n'), book.title || 'Nội dung');
    if (found.length <= 1 && paras.join(' ').split(/\s+/).length > 3000) {
      found = splitByWordCount(paras, 2500);
      setChToolStatus('Không thấy tiêu đề rõ ràng — đã chia đều thành ' + found.length + ' phần (~2.500 từ/phần).');
      applyNewChapters(found, 'Đã chia đều theo độ dài');
    } else {
      setChToolStatus('Đã tách tự động thành ' + found.length + ' chương.');
      applyNewChapters(found, 'Đã tách chương tự động');
    }
  }

  async function runAiRechapter() {
    if (!book) { toast('Hãy mở một cuốn sách trước.', true); return; }
    var apiKey = (settings.trApiKey || '').trim();
    var apiBase = (settings.trApiBase || 'https://api.openai.com/v1').replace(/\/+$/, '');
    var apiModel = (settings.trApiModel || 'gpt-4o-mini').trim();
    if (!apiKey) {
      setChToolStatus('Chưa cấu hình API Key AI (trong Cài đặt → Dịch → API AI) — tự chuyển sang tách thuật toán.');
      runAlgoRechapter();
      return;
    }

    var paras = flattenBookParas(book);
    if (!paras.length) { toast('Không có nội dung để phân tích.', true); return; }

    var btn = $('rechapterAi');
    if (btn) btn.disabled = true;
    setChToolStatus('Đang nhờ AI phân tích ranh giới chương…');

    try {
      // Lấy các dòng ngắn / ứng viên tiêu đề + mẫu rải đều tối đa 220 đoạn để tiết kiệm token
      var lines = [];
      for (var i = 0; i < paras.length; i++) {
        var t = paras[i];
        var isShort = t.length <= 110;
        var isSample = (i % Math.max(1, Math.floor(paras.length / 80)) === 0);
        if (isShort || isSample || isLikelyChapterHeading(t)) {
          lines.push('[' + i + '] ' + t.slice(0, 100));
        }
        if (lines.length >= 220) break;
      }

      var prompt = 'Bạn là biên tập viên sách. Dưới đây là danh sách các đoạn văn (kèm chỉ số [i]) trích từ cuốn "' + (book.title || 'Sách') + '".\n' +
        'Hãy xác định các mốc bắt đầu chương/phần thực sự (không lấy nhầm hội thoại hay câu văn thường). Nếu sách không có tiêu đề rõ ràng, hãy chia hợp lý thành các chương logic.\n' +
        'CHỈ trả về JSON hợp lệ dạng mảng: [{"start": 0, "title": "Tên chương 1"}, ...]. Không giải thích thêm.\n\n' +
        lines.join('\n');

      var res = await fetch(apiBase + '/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + apiKey
        },
        body: JSON.stringify({
          model: apiModel,
          temperature: 0.2,
          messages: [{ role: 'user', content: prompt }]
        })
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      var data = await res.json();
      var txt = (data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content) || '';
      var m = txt.match(/\[[\s\S]*\]/);
      if (!m) throw new Error('AI không trả về JSON danh sách chương hợp lệ.');
      var arr = JSON.parse(m[0]);
      if (!Array.isArray(arr) || !arr.length) throw new Error('Danh sách chương trống.');

      var marks = arr
        .map(function (it) {
          return {
            start: Math.max(0, Math.min(paras.length - 1, Number(it.start) || 0)),
            title: String(it.title || '').trim()
          };
        })
        .sort(function (a, b) { return a.start - b.start; });

      // Loại bỏ mốc trùng lặp
      var dedup = [];
      marks.forEach(function (mk) {
        if (!dedup.length || dedup[dedup.length - 1].start < mk.start) dedup.push(mk);
      });
      if (dedup[0].start > 0) dedup.unshift({ start: 0, title: book.title || 'Mở đầu' });

      var newChs = [];
      for (var k = 0; k < dedup.length; k++) {
        var s = dedup[k].start;
        var e = (k + 1 < dedup.length) ? dedup[k + 1].start : paras.length;
        var slice = paras.slice(s, e);
        if (slice.length > 0) {
          newChs.push({
            title: dedup[k].title || ('Chương ' + (newChs.length + 1)),
            paras: slice
          });
        }
      }
      if (!newChs.length) throw new Error('Không dựng được chương nào.');
      setChToolStatus('AI đã phân tích & tạo ' + newChs.length + ' chương.');
      applyNewChapters(newChs, 'AI đã tách chương');
    } catch (e) {
      setChToolStatus('Lỗi AI (' + e.message + ') — đã chuyển sang tách tự động offline.');
      runAlgoRechapter();
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function bindPageModeAndChapters() {
    var pmEl = $('pageMode');
    if (pmEl) {
      pmEl.value = settings.pageMode || 'auto';
      pmEl.addEventListener('change', function () {
        settings.pageMode = this.value || 'auto';
        saveSettings();
        relayout(true);
      });
    }
    if ($('rechapterAlgo')) $('rechapterAlgo').addEventListener('click', runAlgoRechapter);
    if ($('rechapterAi')) $('rechapterAi').addEventListener('click', runAiRechapter);
  }

  /* ---------- Trung tâm AI & Tải model nhỏ (Ollama local) ---------- */
  function bindAiHub() {
    var OLLAMA_ORIGIN = 'http:' + '//localhost:11434';
    var OLLAMA_V1 = OLLAMA_ORIGIN + '/v1';
    var CLOUD_DEFAULT = 'https:' + '//api.openai.com/v1';

    function syncAiBadge() {
      var base = (settings.trApiBase || '').trim();
      var hasKey = !!(settings.trApiKey && settings.trApiKey.trim());
      var isLocal = /localhost|127\.0\.0\.1/i.test(base);
      var badge = $('aiModeBadge');
      var bCloud = $('aiPresetCloud');
      var bLocal = $('aiPresetOllama');
      if (bCloud) bCloud.classList.toggle('active', !isLocal && hasKey);
      if (bLocal) bLocal.classList.toggle('active', isLocal);
      if (badge) {
        if (isLocal) badge.textContent = 'Ollama · ' + (settings.trApiModel || 'local');
        else if (hasKey) badge.textContent = 'Cloud AI · ' + (settings.trApiModel || 'API');
        else badge.textContent = 'Offline fallback';
      }
    }

    function applyApiFields(base, model, clearKey) {
      settings.trApiBase = base;
      if (model) settings.trApiModel = model;
      if (clearKey) settings.trApiKey = '';
      if ($('trApiBase')) $('trApiBase').value = settings.trApiBase;
      if ($('trApiModel')) $('trApiModel').value = settings.trApiModel;
      if (clearKey && $('trApiKey')) $('trApiKey').value = '';
      saveSettings();
      syncAiBadge();
    }

    if ($('aiPresetCloud')) {
      $('aiPresetCloud').addEventListener('click', function () {
        var nextModel = (!settings.trApiModel || /:/.test(settings.trApiModel)) ? 'gpt-4o-mini' : settings.trApiModel;
        applyApiFields(CLOUD_DEFAULT, nextModel, false);
        toast('Đã chuyển sang chế độ API đám mây. Nhập API Key để dùng.');
      });
    }

    if ($('aiPresetOllama')) {
      $('aiPresetOllama').addEventListener('click', function () {
        var pick = ($('aiPullModel') && $('aiPullModel').value) || 'qwen2.5:3b';
        var nextModel = /:/.test(settings.trApiModel || '') ? settings.trApiModel : pick;
        applyApiFields(OLLAMA_V1, nextModel, true);
        toast('Đã chuyển sang Ollama local (' + nextModel + ').');
      });
    }

    ['trApiBase', 'trApiKey', 'trApiModel'].forEach(function (id) {
      if ($(id)) $(id).addEventListener('input', syncAiBadge);
    });

    function renderInstalledModels(names) {
      var box = $('aiInstalledList');
      if (!box) return;
      box.innerHTML = '';
      if (!names || !names.length) {
        box.hidden = true;
        return;
      }
      box.hidden = false;
      names.forEach(function (name) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ai-chip' + (settings.trApiModel === name ? ' active' : '');
        btn.textContent = name;
        btn.title = 'Chọn model ' + name;
        btn.addEventListener('click', function () {
          applyApiFields(OLLAMA_V1, name, true);
          renderInstalledModels(names);
          toast('Đang dùng model local: ' + name);
        });
        box.appendChild(btn);
      });
    }

    async function checkOllama() {
      var status = $('aiPullStatus');
      var btn = $('aiCheckBtn');
      if (btn) btn.disabled = true;
      if (status) status.textContent = 'Đang kiểm tra Ollama trên máy…';
      try {
        var res = await fetch(OLLAMA_ORIGIN + '/api/tags');
        if (!res.ok) throw new Error('HTTP ' + res.status);
        var data = await res.json();
        var list = (data && data.models || []).map(function (m) { return m.name; }).filter(Boolean);
        renderInstalledModels(list);
        if (list.length) {
          if (status) status.textContent = 'Tìm thấy ' + list.length + ' model trên máy. Bấm tên model bên dưới để dùng ngay.';
        } else {
          if (status) status.textContent = 'Ollama đã chạy nhưng chưa có model nào. Chọn model bên trên và bấm “Tải model”.';
        }
      } catch (e) {
        renderInstalledModels([]);
        if (status) status.textContent = 'Chưa kết nối được Ollama trên máy (port 11434). Hãy cài/mở Ollama rồi thử lại, hoặc dùng API đám mây.';
      } finally {
        if (btn) btn.disabled = false;
      }
    }

    async function pullOllamaModel() {
      var model = ($('aiPullModel') && $('aiPullModel').value) || 'qwen2.5:3b';
      var status = $('aiPullStatus');
      var prog = $('aiPullProg');
      var btn = $('aiPullBtn');
      if (btn) btn.disabled = true;
      if (prog) { prog.hidden = false; prog.value = 0; }
      if (status) status.textContent = 'Đang tải ' + model + ' qua Ollama…';
      try {
        var res = await fetch(OLLAMA_ORIGIN + '/api/pull', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: model, stream: true })
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        if (!res.body || !res.body.getReader) {
          throw new Error('Trình duyệt không hỗ trợ đọc tiến độ stream.');
        }
        var reader = res.body.getReader();
        var dec = new TextDecoder();
        var buf = '';
        while (true) {
          var step = await reader.read();
          if (step.done) break;
          buf += dec.decode(step.value, { stream: true });
          var lines = buf.split('\n');
          buf = lines.pop() || '';
          for (var i = 0; i < lines.length; i++) {
            var line = lines[i].trim();
            if (!line) continue;
            try {
              var obj = JSON.parse(line);
              if (obj.error) throw new Error(obj.error);
              if (obj.total && obj.completed != null) {
                var pct = Math.round((obj.completed / obj.total) * 100);
                if (prog) prog.value = pct;
                if (status) status.textContent = 'Đang tải ' + model + ': ' + pct + '% (' + (obj.status || '') + ')';
              } else if (obj.status && status) {
                status.textContent = model + ': ' + obj.status;
              }
            } catch (pe) {
              if (pe && pe.message && pe.message !== 'Unexpected end of JSON input') throw pe;
            }
          }
        }
        applyApiFields(OLLAMA_V1, model, true);
        if (status) status.textContent = 'Đã tải xong & kích hoạt model ' + model + '!';
        toast('Đã tải xong model ' + model + '.');
        await checkOllama();
      } catch (e) {
        if (status) status.textContent = 'Không tải được ' + model + ' (' + e.message + '). Kiểm tra Ollama đang chạy trên máy nhé.';
      } finally {
        if (btn) btn.disabled = false;
        if (prog) prog.hidden = true;
      }
    }

    if ($('aiCheckBtn')) $('aiCheckBtn').addEventListener('click', checkOllama);
    if ($('aiPullBtn')) $('aiPullBtn').addEventListener('click', pullOllamaModel);
    syncAiBadge();
  }

  /* ---------- Init ---------- */
  showAppVersion();
  bindAiHub();
  bindBackground();
  bindDonate();
  bindPageModeAndChapters();
  bindAmbient();
  bindPodcast();
  applyTheme(theme);
  applyReadAppearance();
  fillTrLanguages();
  populateWebVoices();
  populatePiperVoices();
  bindEvents();
  refreshVocabCount();

  // Load most recent book from Library, otherwise Welcome book
  if (window.Library) {
    Library.listBooks().then(function (list) {
      if (list && list.length > 0) {
        return Library.getBook(list[0].key).then(function (full) {
          if (full && full.chapters && full.chapters.length) {
            openBook(full, full.ch, full.si, true);
          } else {
            openBook(WELCOME_BOOK, 0, 0, true);
          }
        });
      }
      openBook(WELCOME_BOOK, 0, 0, true);
    }).catch(function () {
      openBook(WELCOME_BOOK, 0, 0, true);
    }).finally(function () {
      checkPendingSelection();
    });
  } else {
    openBook(WELCOME_BOOK, 0, 0, true);
    checkPendingSelection();
  }
})();
