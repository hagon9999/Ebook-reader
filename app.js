(function () {
  'use strict';
  var $ = function (s) { return document.querySelector(s); };
  var synth = window.speechSynthesis || null;

  /* ---------- trạng thái ---------- */
  var book = null, ch = 0, sentences = [], spans = [], cum = [0], si = 0, prevMark = -1;
  var spanPage = [], pageStart = [0], totalPages = 1, cp = 0, stride = 0, cols = 1;
  var playing = false, token = 0, startTimer = null, errCount = 0;
  var voices = [];
  var settings = {
    rate: 1, voice: '', size: 19, autoRead: true,
    engine: 'web', piperVoice: 'vi_VN-vais1000-medium', customVoices: [],
    apiBase: '', apiKey: '', apiModel: 'tts-1', apiVoice: 'alloy',
    trEnabled: false, trProvider: 'google', trSource: 'auto', trMode: 'bilingual',
    trSpeak: true, trApiBase: '', trApiKey: '', trApiModel: 'gpt-4o-mini'
  };
  var trMap = {}, trPending = {}, trGen = 0, trBusy = false, trRelayoutTimer = null;
  var audio = new Audio(), gen = 0, clips = {}, busy = false;
  audio.preload = 'auto';
  var sleepMode = '0', sleepTimer = null, noteTimer = null, wakeLock = null;

  var reader = $('#reader'), view = $('#view'), stage = $('#stage'), player = $('#player');

  /* ---------- lưu trữ cục bộ ---------- */
  function lsGet(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function hash(s) { var h = 5381; for (var i = 0; i < s.length; i++) { h = ((h << 5) + h + s.charCodeAt(i)) | 0; } return (h >>> 0).toString(36); }
  function fmt1(n) { return n.toFixed(1).replace('.', ','); }
  function note(msg, ms) {
    var el = $('#note');
    clearTimeout(noteTimer);
    if (!msg) { el.hidden = true; fit(); return; }
    el.textContent = msg; el.hidden = false; fit();
    if (ms !== 0) noteTimer = setTimeout(function () { el.hidden = true; fit(); }, ms || 7000);
  }

  /* ---------- tách văn bản ---------- */
  var HEAD_RE = /^(chương|chuong|chapter|phần|hồi|tập|part)\s+([0-9]{1,4}|[ivxlc]{1,7})(?=[\s.:\-–—)]|$)/i;

  function toParas(text) {
    var ps = text.split(/\n\s*\n/);
    if (ps.length < 4) ps = text.split(/\n/);
    return ps.map(function (p) { return p.replace(/\s*\n\s*/g, ' ').replace(/[ \t]+/g, ' ').trim(); }).filter(Boolean);
  }

  function textToChapters(text, title, isMd) {
    text = text.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '');
    if (isMd) text = text.replace(/[*_`]+/g, '').replace(/^>\s?/gm, '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1');
    var lines = text.split('\n'), chapters = [], cur = { title: null, lines: [] };
    function flush() {
      var paras = toParas(cur.lines.join('\n'));
      if (paras.length) chapters.push({ title: cur.title, paras: paras });
    }
    lines.forEach(function (ln) {
      var t = ln.trim();
      if (t.length && t.length <= 100 && (HEAD_RE.test(t) || (isMd && /^#{1,2}\s+\S/.test(t)))) {
        flush();
        cur = { title: t.replace(/^#+\s*/, ''), lines: [] };
      } else cur.lines.push(ln);
    });
    flush();
    if (!chapters.length) throw new Error('Tệp không có nội dung văn bản.');
    chapters.forEach(function (c) { if (!c.title) c.title = chapters.length > 1 ? 'Mở đầu' : (title || 'Nội dung'); });
    return chapters;
  }

  function splitLong(chs, max) {
    max = max || 16000;
    var out = [];
    chs.forEach(function (c) {
      var total = c.paras.reduce(function (a, p) { return a + p.length; }, 0);
      if (total <= max) { out.push(c); return; }
      var part = [], len = 0, n = 1;
      c.paras.forEach(function (p) {
        part.push(p); len += p.length;
        if (len >= max) { out.push({ title: c.title + ' (phần ' + n + ')', paras: part }); part = []; len = 0; n++; }
      });
      if (part.length) out.push({ title: n === 1 ? c.title : c.title + ' (phần ' + n + ')', paras: part });
    });
    return out;
  }

  function chunk(s, max) {
    if (s.length <= max) return [s];
    var words = s.split(/\s+/), out = [], cur = [], len = 0;
    words.forEach(function (w) {
      cur.push(w); len += w.length + 1;
      if ((len > max * 0.6 && /[,;:]$/.test(w)) || len > max) { out.push(cur.join(' ')); cur = []; len = 0; }
    });
    if (cur.length) out.push(cur.join(' '));
    return out;
  }

  function splitSentences(p) {
    var m = p.match(/[^.!?…]+[.!?…]*["”’)\]]*\s*/g) || [p];
    var out = [];
    m.forEach(function (x) {
      x = x.trim();
      if (x) chunk(x, 240).forEach(function (y) { out.push(y); });
    });
    return out.length ? out : [p];
  }

  /* ---------- đọc tệp ---------- */
  function decodeText(buf) {
    var u8 = new Uint8Array(buf), s;
    if (u8[0] === 0xFF && u8[1] === 0xFE) s = new TextDecoder('utf-16le').decode(buf);
    else if (u8[0] === 0xFE && u8[1] === 0xFF) s = new TextDecoder('utf-16be').decode(buf);
    else {
      s = new TextDecoder('utf-8').decode(buf);
      var bad = (s.match(/\uFFFD/g) || []).length;
      if (bad > 5) { try { s = new TextDecoder('windows-1258').decode(buf); } catch (e) {} }
    }
    return s.normalize('NFC');
  }

  var BLOCK = 'h1,h2,h3,h4,h5,h6,p,li,blockquote,pre,dd,dt,figcaption';
  function extractBlocks(doc) {
    var body = doc.body || doc.documentElement, out = [];
    body.querySelectorAll('script,style,nav,svg').forEach(function (n) { n.remove(); });
    body.querySelectorAll(BLOCK).forEach(function (el) {
      if (el.querySelector(BLOCK)) return;
      var t = el.textContent.replace(/\s+/g, ' ').trim();
      if (t) out.push({ tag: el.tagName.toLowerCase(), text: t.normalize('NFC') });
    });
    if (!out.length) {
      (body.textContent || '').split(/\n+/).forEach(function (l) {
        var t = l.replace(/\s+/g, ' ').trim();
        if (t) out.push({ tag: 'p', text: t.normalize('NFC') });
      });
    }
    return out;
  }

  function chapterFromBlocks(blocks, fallback) {
    var title = fallback, hi = -1;
    for (var i = 0; i < Math.min(blocks.length, 4); i++) {
      if (/^h[1-3]$/.test(blocks[i].tag) && blocks[i].text.length <= 120) { hi = i; break; }
    }
    if (hi >= 0) title = blocks[hi].text;
    var paras = blocks.filter(function (b, i) { return i !== hi; }).map(function (b) { return b.text; });
    return { title: title, paras: paras };
  }

  function normPath(p) {
    var out = [];
    p.split('/').forEach(function (s) { if (s === '..') out.pop(); else if (s && s !== '.') out.push(s); });
    return out.join('/');
  }

  function parseEpub(file) {
    if (typeof JSZip === 'undefined') return Promise.reject(new Error('Không tải được bộ giải nén EPUB. Kiểm tra kết nối mạng rồi tải lại trang.'));
    var zip, base = '', manifest = {};
    function readText(path) {
      var f = zip.file(path);
      if (!f) { try { f = zip.file(decodeURIComponent(path)); } catch (e) {} }
      return f ? f.async('string') : Promise.resolve(null);
    }
    var parser = new DOMParser();
    return file.arrayBuffer().then(function (buf) { return JSZip.loadAsync(buf); }).then(function (z) {
      zip = z;
      return readText('META-INF/container.xml');
    }).then(function (xml) {
      if (!xml) throw new Error('Đây không phải tệp EPUB hợp lệ.');
      var root = parser.parseFromString(xml, 'application/xml').getElementsByTagName('rootfile')[0];
      if (!root) throw new Error('Không tìm thấy mô tả sách trong EPUB.');
      var opfPath = root.getAttribute('full-path');
      base = opfPath.indexOf('/') >= 0 ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
      return readText(opfPath);
    }).then(function (opfXml) {
      var opf = parser.parseFromString(opfXml, 'application/xml');
      var tEl = opf.getElementsByTagName('dc:title')[0] || opf.getElementsByTagNameNS('*', 'title')[0];
      var bookTitle = tEl ? tEl.textContent.trim() : file.name.replace(/\.epub$/i, '');
      Array.prototype.forEach.call(opf.getElementsByTagName('item'), function (it) {
        manifest[it.getAttribute('id')] = { href: it.getAttribute('href') || '', props: it.getAttribute('properties') || '' };
      });
      var items = [];
      Array.prototype.forEach.call(opf.getElementsByTagName('itemref'), function (r) {
        var m = manifest[r.getAttribute('idref')];
        if (m && r.getAttribute('linear') !== 'no' && !/\bnav\b/.test(m.props) && /\.(x?html?|xml)$/i.test(m.href.split('#')[0])) items.push(m);
      });
      var chain = Promise.resolve(), chapters = [];
      items.forEach(function (m) {
        chain = chain.then(function () {
          var href = m.href.split('#')[0], path;
          try { path = normPath(base + decodeURIComponent(href)); } catch (e) { path = normPath(base + href); }
          return readText(path);
        }).then(function (html) {
          if (!html) return;
          var doc = parser.parseFromString(html, 'text/html');
          var blocks = extractBlocks(doc);
          var total = blocks.reduce(function (a, b) { return a + b.text.length; }, 0);
          if (total < 40) return;
          chapters.push(chapterFromBlocks(blocks, 'Phần ' + (chapters.length + 1)));
        });
      });
      return chain.then(function () {
        if (!chapters.length) throw new Error('EPUB này không có nội dung văn bản để đọc.');
        return { title: bookTitle, chapters: chapters };
      });
    });
  }

  function handleFile(file) {
    if (!file) return;
    var name = file.name || 'Ebook', ext = (name.split('.').pop() || '').toLowerCase();
    var base = name.replace(/\.[^.]+$/, '');
    note('Đang đọc tệp…', 0);
    var job;
    if (ext === 'epub') job = parseEpub(file);
    else if (ext === 'html' || ext === 'htm') {
      job = file.arrayBuffer().then(function (buf) {
        var doc = new DOMParser().parseFromString(decodeText(buf), 'text/html');
        var blocks = extractBlocks(doc);
        if (!blocks.length) throw new Error('Tệp không có nội dung văn bản.');
        var t = (doc.title || '').trim() || base;
        return { title: t, chapters: [chapterFromBlocks(blocks, t)] };
      });
    } else if (ext === 'pdf' || ext === 'mobi' || ext === 'azw3' || ext === 'azw' || ext === 'djvu') {
      note('Trang này chưa đọc được định dạng .' + ext + '. Hãy đổi sang EPUB hoặc TXT, hoặc dán văn bản vào.', 10000);
      return;
    } else {
      job = file.arrayBuffer().then(function (buf) {
        return { title: base, chapters: textToChapters(decodeText(buf), base, ext === 'md' || ext === 'markdown') };
      });
    }
    job.then(function (res) { openBook(res.title, res.chapters); note(''); })
      .catch(function (err) { note('Không mở được tệp này. ' + (err && err.message ? err.message : ''), 10000); });
  }

  /* ---------- sách ---------- */
  function openBook(title, chapters) {
    halt();
    chapters = splitLong(chapters.filter(function (c) { return c.paras.length; }));
    var total = 0;
    chapters.forEach(function (c) { c.paras.forEach(function (p) { total += p.length; }); });
    book = { title: title || 'Ebook', chapters: chapters, key: 'ebook-reader:pos:' + hash((title || '') + '|' + total) };
    $('#bookTitle').textContent = book.title;
    renderToc();
    var pos = lsGet(book.key), startCh = 0, startSi = 0;
    if (pos && book.chapters[pos.ch]) { startCh = pos.ch; startSi = pos.si || 0; }
    loadChapter(startCh, startSi, false, false);
    if (startCh > 0 || startSi > 0) note('Tiếp tục từ chỗ bạn đã đọc lần trước.');
  }

  function renderToc() {
    var list = $('#tocList');
    list.textContent = '';
    book.chapters.forEach(function (c, i) {
      var li = document.createElement('li'), b = document.createElement('button');
      b.type = 'button'; b.textContent = c.title; b.dataset.i = i;
      li.appendChild(b); list.appendChild(li);
    });
    $('#tocCount').textContent = '· ' + book.chapters.length + ' chương';
  }

  function addSentences(parent, list) {
    list.forEach(function (t, k) {
      var sp = document.createElement('span');
      sp.className = 's'; sp.dataset.i = sentences.length;
      var orig = document.createElement('span');
      orig.className = 's-orig'; orig.textContent = t;
      sp.appendChild(orig);
      parent.appendChild(sp);
      if (k < list.length - 1) parent.appendChild(document.createTextNode(' '));
      sentences.push(t); spans.push(sp);
    });
  }

  /* ---------- chia trang ---------- */
  function fit() {
    var top = stage.getBoundingClientRect().top + window.scrollY;
    var h = window.innerHeight - top - player.offsetHeight - 14;
    stage.style.height = Math.max(260, h) + 'px';
  }

  function paginate() {
    var W = view.clientWidth;
    if (!W) return;
    cols = W >= 700 ? 2 : 1;
    $('#book').classList.toggle('spread', cols === 2);
    reader.style.columnCount = cols;
    var gap = parseFloat(getComputedStyle(reader).columnGap) || 48;
    stride = W + gap;
    var fl = reader.getBoundingClientRect().left;
    totalPages = Math.max(1, Math.ceil((reader.scrollWidth - 2) / stride));
    spanPage = spans.map(function (sp) {
      var r = sp.getClientRects()[0];
      if (!r) return 0;
      return Math.max(0, Math.min(totalPages - 1, Math.floor((r.left - fl + 2) / stride)));
    });
    pageStart = [];
    for (var p = 0; p < totalPages; p++) {
      var idx = -1;
      for (var i = 0; i < spanPage.length; i++) { if (spanPage[i] === p) { idx = i; break; } }
      if (idx < 0) idx = p > 0 ? pageStart[p - 1] : 0;
      pageStart.push(idx);
    }
    var seek = $('#seek');
    seek.min = 1; seek.max = totalPages;
  }

  function showPage(p, animate) {
    p = Math.max(0, Math.min(totalPages - 1, p));
    cp = p;
    if (!animate) reader.classList.add('noanim');
    reader.style.transform = 'translateX(' + (-p * stride) + 'px)';
    if (!animate) { void reader.offsetWidth; reader.classList.remove('noanim'); }
    updateUI();
    if (settings.trEnabled) translateVisiblePage();
  }

  function relayout() {
    if (!book) return;
    paginate();
    showPage(spanPage[si] || 0, false);
  }

  function loadChapter(i, startSi, keepPlaying, lastPage) {
    token++;
    cancelSpeech(); resetClips();
    trGen++; trMap = {}; trPending = {}; trBusy = false;
    clearTimeout(startTimer);
    ch = Math.max(0, Math.min(book.chapters.length - 1, i));
    var c = book.chapters[ch];
    reader.textContent = '';
    sentences = []; spans = []; prevMark = -1;
    var h = document.createElement('h2');
    addSentences(h, [c.title]);
    reader.appendChild(h);
    c.paras.forEach(function (p) {
      var el = document.createElement('p');
      addSentences(el, splitSentences(p));
      reader.appendChild(el);
    });
    if (ch === book.chapters.length - 1) {
      var foot = document.createElement('div');
      foot.className = 'end-note'; foot.textContent = 'Hết sách.';
      reader.appendChild(foot);
    }
    cum = [0];
    sentences.forEach(function (s, k) { cum.push(cum[k] + s.length); });
    paginate();
    si = Math.max(0, Math.min(sentences.length - 1, startSi || 0));
    if (lastPage) si = pageStart[totalPages - 1] || 0;
    Array.prototype.forEach.call($('#tocList').children, function (li, k) {
      var b = li.firstChild;
      if (k === ch) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current');
    });
    showPage(spanPage[si] || 0, false);
    mark(si);
    save();
    if (keepPlaying && playing) startTimer = setTimeout(speak, 80);
  }

  function save() { if (book) lsSet(book.key, { ch: ch, si: si }); }

  function mark(i) {
    if (spans[prevMark]) spans[prevMark].classList.remove('now');
    prevMark = i;
    if (spans[i]) spans[i].classList.add('now');
    var pg = spanPage[i];
    if (pg !== undefined && pg !== cp) showPage(pg, true);
    updateUI();
  }

  function updateUI() {
    var n = sentences.length;
    var seek = $('#seek');
    seek.value = cp + 1;
    $('#seekLabel').textContent = 'Trang ' + (cp + 1) + '/' + totalPages;
    $('#folio').textContent = cols === 2 && cp * 1 + 1 <= totalPages ? 'Chương ' + (ch + 1) + ' · trang ' + (cp + 1) + '/' + totalPages : 'Trang ' + (cp + 1) + '/' + totalPages;
    var rem = (cum[n] - cum[Math.min(si, n)]) / (13 * settings.rate) / 60;
    var left = rem < 1 ? 'còn dưới 1 phút' : 'còn khoảng ' + Math.round(rem) + ' phút trong chương';
    $('#status').textContent = book ? 'Chương ' + (ch + 1) + '/' + book.chapters.length + ' · ' + left + (trBusy ? ' · đang dịch…' : '') + (busy ? ' · đang tạo giọng đọc…' : '') : '';
    var first = ch === 0 && cp === 0, last = book && ch === book.chapters.length - 1 && cp >= totalPages - 1;
    $('#edgePrev').disabled = $('#prevP').disabled = !!first;
    $('#edgeNext').disabled = $('#nextP').disabled = !!last;
    $('#prevCh').disabled = ch === 0;
    $('#nextCh').disabled = !book || ch >= book.chapters.length - 1;
  }

  /* ---------- đọc thành tiếng ---------- */
  function currentVoice() {
    for (var i = 0; i < voices.length; i++) if (voices[i].voiceURI === settings.voice) return voices[i];
    return null;
  }

  function setPlayingUI() {
    var b = $('#play');
    b.setAttribute('aria-label', playing ? 'Tạm dừng' : 'Phát');
    $('#playIcon').innerHTML = playing ? '<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>' : '<path d="M8 5v14l11-7z"/>';
  }

  /* ----- âm thanh tạo bởi Piper / API: mỗi câu là một đoạn audio, tạo trước 2 câu ----- */
  var SILENT = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQAAAAA=';
  function setBusy(b) { busy = b; updateUI(); }
  function cancelSpeech() {
    if (synth) { try { synth.cancel(); } catch (e) {} }
    try { audio.pause(); } catch (e) {}
  }
  function unlockAudio() { /* gọi ngay trong cú bấm chuột để trình duyệt cho phép phát tiếng sau đó */
    if (settings.engine === 'web') return;
    try {
      audio.onended = null; audio.onerror = null;
      audio.src = SILENT;
      var pr = audio.play();
      if (pr && pr.catch) pr.catch(function () {});
    } catch (e) {}
  }
  function allVoices() { return TTS.builtinVoices.concat(settings.customVoices || []); }
  function piperVoice() {
    var l = allVoices();
    for (var i = 0; i < l.length; i++) if (l[i].id === settings.piperVoice) return l[i];
    return l[0];
  }
  function resetClips() {
    gen++;
    Object.keys(clips).forEach(function (k) { clips[k].then(function (u) { URL.revokeObjectURL(u); }, function () {}); });
    clips = {};
  }
  function synthesize(text) {
    if (settings.engine === 'piper') return TTS.piper.synth(piperVoice(), text, settings.rate);
    return TTS.api.synth(settings, text, settings.rate);
  }
  function speakable(t) { return /[\p{L}\p{N}]/u.test(t); }
  function getSentenceForSpeech(i) {
    var orig = sentences[i] || '';
    if (!settings.trEnabled || !settings.trSpeak || typeof Translator === 'undefined') return Promise.resolve(orig);
    return ensureTranslated(i).then(function (vi) { return vi || orig; }, function () { return orig; });
  }
  function getClip(i) {
    var key = gen + ':' + i;
    if (!clips[key]) {
      var p = getSentenceForSpeech(i).then(function (txt) { return synthesize(txt); }).then(function (b) { return URL.createObjectURL(b); });
      clips[key] = p;
      p.catch(function () { if (clips[key] === p) delete clips[key]; });
    }
    return clips[key];
  }
  function prefetch(i) {
    for (var k = 1; k <= 2; k++) {
      var j = i + k;
      if (j < sentences.length && speakable(sentences[j])) getClip(j).catch(function () {});
    }
  }
  function dropOld(i) {
    Object.keys(clips).forEach(function (key) {
      var q = key.split(':');
      if (+q[0] === gen && +q[1] < i - 1) {
        var c = clips[key]; delete clips[key];
        c.then(function (u) { URL.revokeObjectURL(u); }, function () {});
      }
    });
  }

  function speak() {
    if (!playing) return;
    if (settings.engine === 'web' && !synth) return;
    if (si >= sentences.length) {
      if (sleepMode === 'chapter') {
        pause(); setSleep('0'); $('#sleep').value = '0';
        if (ch < book.chapters.length - 1) loadChapter(ch + 1, 0, false, false);
        note('Đã dừng ở cuối chương theo hẹn giờ.');
        return;
      }
      if (ch < book.chapters.length - 1) { loadChapter(ch + 1, 0, true, false); return; }
      pause(); si = 0; save(); showPage(0, true); mark(0); note('Đã đọc hết sách.');
      return;
    }
    var text = sentences[si];
    if (!speakable(text)) { si++; speak(); return; }
    mark(si);
    var my = ++token;
    if (settings.engine === 'web') {
      if (settings.trEnabled && settings.trSpeak && typeof Translator !== 'undefined') {
        getSentenceForSpeech(si).then(function (viText) {
          if (my !== token || !playing) return;
          speakWeb(viText, my);
        });
      } else {
        speakWeb(text, my);
      }
    } else speakClip(si, my);
  }

  function advance(my) {
    if (my !== token || !playing) return;
    errCount = 0; si++; save(); speak();
  }

  function speakWeb(text, my) {
    var u = new SpeechSynthesisUtterance(text);
    var v = currentVoice();
    if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'vi-VN';
    u.rate = settings.rate;
    u.onend = function () { advance(my); };
    u.onerror = function (e) {
      if (my !== token) return;
      if (e && (e.error === 'interrupted' || e.error === 'canceled')) return;
      errCount++;
      if (errCount > 3 || (e && e.error === 'not-allowed')) {
        pause();
        note('Trình duyệt không phát được giọng đọc. Thử chọn giọng khác trong phần Tùy chỉnh.', 10000);
        return;
      }
      si++; speak();
    };
    synth.speak(u);
  }

  function clipError(my, msg) {
    if (my !== token) return;
    setBusy(false);
    if (/^SKIP/.test(msg)) { si++; speak(); return; }  /* câu không đọc được (ký hiệu lạ): bỏ qua */
    pause();
    note(msg, 14000);
  }

  function speakClip(i, my) {
    prefetch(i); dropOld(i);
    setBusy(true);
    getClip(i).then(function (url) {
      if (my !== token || !playing) return;
      setBusy(false);
      audio.onended = function () { advance(my); };
      audio.onerror = function () { clipError(my, 'Không phát được đoạn âm thanh này.'); };
      audio.src = url;
      audio.playbackRate = 1;
      var pr = audio.play();
      if (pr && pr.catch) pr.catch(function () { clipError(my, 'Trình duyệt chặn phát âm thanh. Hãy bấm nút phát lại.'); });
    }, function (err) {
      clipError(my, err && err.message ? err.message : 'Không tạo được giọng đọc.');
    });
  }

  /* kiểm tra nguồn giọng đã sẵn sàng (Piper phải tải model trước) rồi chạy cb */
  function ensureReady(cb) {
    if (settings.engine === 'web') {
      if (!synth) { note('Trình duyệt này không hỗ trợ đọc thành tiếng.', 10000); return; }
      cb(); return;
    }
    if (settings.engine === 'piper') {
      if (!TTS.piper.supported) { note('Trình duyệt này không chạy được Piper. Hãy dùng Chrome, Edge hoặc Safari bản mới.', 10000); return; }
      var v = piperVoice();
      TTS.piper.stored(v.id).then(function (ok) {
        if (!ok) { note('Giọng Piper này chưa được tải về. Mở Tùy chỉnh, bấm Tải giọng rồi thử lại.', 12000); openSettings(); return; }
        cb();
      });
      return;
    }
    cb();
  }

  function startPlaying() {
    playing = true; errCount = 0;
    setPlayingUI(); lockScreen();
    speak();
  }

  function play() {
    if (!book) return;
    unlockAudio();
    ensureReady(startPlaying);
  }

  function pause() {
    playing = false; token++;
    clearTimeout(startTimer);
    cancelSpeech(); setBusy(false);
    setPlayingUI(); unlockScreen(); save();
  }
  function halt() { if (playing) pause(); }

  /* đọc lại từ câu đầu của trang đang hiện (dùng sau khi lật trang) */
  function readFromHere() {
    if (!book) return;
    if (!playing && !settings.autoRead) return;
    token++;
    clearTimeout(startTimer);
    cancelSpeech();
    unlockAudio();
    ensureReady(function () {
      if (!playing) { playing = true; errCount = 0; setPlayingUI(); lockScreen(); }
      startTimer = setTimeout(speak, 120);
    });
  }

  function jump(i, andPlay) {
    if (!book) return;
    si = Math.max(0, Math.min(sentences.length - 1, i));
    token++;
    clearTimeout(startTimer);
    cancelSpeech();
    mark(si); save();
    if (andPlay && !playing) { play(); return; }
    if (playing) startTimer = setTimeout(speak, 80);
  }

  /* lật trang: đi tới trang p của chương hiện tại, hoặc sang chương khác */
  function goPage(p, read) {
    if (!book) return;
    if (p < 0) {
      if (ch === 0) return;
      loadChapter(ch - 1, 0, false, true);
    } else if (p >= totalPages) {
      if (ch >= book.chapters.length - 1) return;
      loadChapter(ch + 1, 0, false, false);
    } else {
      si = pageStart[p];
      showPage(p, true);
      mark(si);
      save();
    }
    if (read !== false) readFromHere();
  }

  function goChapter(i) {
    if (!book || i < 0 || i >= book.chapters.length) return;
    loadChapter(i, 0, false, false);
    readFromHere();
  }

  function lockScreen() {
    try {
      if (navigator.wakeLock && !wakeLock) {
        navigator.wakeLock.request('screen').then(function (l) { wakeLock = l; l.addEventListener('release', function () { wakeLock = null; }); }).catch(function () {});
      }
    } catch (e) {}
  }
  function unlockScreen() { try { if (wakeLock) { wakeLock.release(); wakeLock = null; } } catch (e) {} }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && playing) lockScreen(); });
  window.addEventListener('pagehide', function () { if (synth) synth.cancel(); });

  /* ---------- giọng đọc ---------- */
  function loadVoices() {
    if (!synth) return;
    voices = synth.getVoices() || [];
    var sel = $('#voice'), vi = [], other = [];
    voices.forEach(function (v) { (/^vi/i.test(v.lang) ? vi : other).push(v); });
    sel.textContent = '';
    function group(label, arr) {
      if (!arr.length) return;
      var g = document.createElement('optgroup'); g.label = label;
      arr.forEach(function (v) {
        var o = document.createElement('option');
        o.value = v.voiceURI; o.textContent = v.name + ' (' + v.lang + ')';
        g.appendChild(o);
      });
      sel.appendChild(g);
    }
    group('Tiếng Việt', vi);
    group('Ngôn ngữ khác', other);
    if (!voices.length) {
      var o = document.createElement('option'); o.value = ''; o.textContent = 'Giọng mặc định của thiết bị';
      sel.appendChild(o);
    }
    var found = voices.some(function (v) { return v.voiceURI === settings.voice; });
    if (!found) settings.voice = vi.length ? vi[0].voiceURI : (voices[0] ? voices[0].voiceURI : '');
    sel.value = settings.voice;
    var vn = $('#voiceNote');
    if (voices.length && !vi.length) {
      vn.textContent = 'Thiết bị chưa có giọng tiếng Việt, nên chữ Việt có thể bị đọc sai. Hãy cài gói giọng nói tiếng Việt trong phần cài đặt trợ năng hoặc văn bản thành giọng nói của thiết bị, rồi tải lại trang.';
      vn.hidden = false;
    } else vn.hidden = true;
  }

  function saveSettings() { lsSet('ebook-reader:settings', settings); }
  function applySize() {
    document.documentElement.style.setProperty('--fs', settings.size + 'px');
    $('#fsOut').textContent = settings.size + ' px';
  }

  /* ---------- nguồn giọng: thiết bị / Piper / API ---------- */
  function openSettings() {
    $('#settings').hidden = false;
    $('#setBtn').setAttribute('aria-expanded', 'true');
  }

  function refreshPiperUI() {
    var sel = $('#piperVoice'), cur = settings.piperVoice, list = allVoices();
    Promise.all(list.map(function (v) { return TTS.piper.stored(v.id); })).then(function (st) {
      sel.textContent = '';
      list.forEach(function (v, k) {
        var o = document.createElement('option');
        o.value = v.id; o.textContent = (st[k] ? '✓ ' : '') + v.name;
        sel.appendChild(o);
      });
      if (!list.some(function (v) { return v.id === cur; })) cur = list[0].id;
      sel.value = cur; settings.piperVoice = cur;
      var idx = list.map(function (v) { return v.id; }).indexOf(cur), ok = !!st[idx];
      $('#piperGet').disabled = ok; $('#piperDel').disabled = !ok;
      $('#piperState').textContent = ok ? 'Đã tải về máy, dùng được khi không có mạng.' : 'Chưa tải. Bấm “Tải giọng” (cần mạng, chỉ một lần).';
    });
  }

  function renderEngineUI() {
    var e = settings.engine;
    $('#engine').value = e;
    $('#webBox').hidden = e !== 'web';
    $('#piperBox').hidden = e !== 'piper';
    $('#apiBox').hidden = e !== 'api';
    if (e === 'piper') refreshPiperUI();
  }

  function engineChanged() {
    saveSettings(); resetClips();
    if (playing) { token++; cancelSpeech(); clearTimeout(startTimer); ensureReady(function () { startTimer = setTimeout(speak, 80); }); }
  }

  function testVoice() {
    var sample = 'Xin chào, đây là giọng đọc thử. Chúc bạn đọc sách vui vẻ.';
    if (playing) pause();
    cancelSpeech();
    if (settings.engine === 'web') {
      if (!synth) return;
      var u = new SpeechSynthesisUtterance(sample), v = currentVoice();
      if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'vi-VN';
      u.rate = settings.rate; synth.speak(u);
      return;
    }
    unlockAudio();
    ensureReady(function () {
      note('Đang tạo giọng đọc thử…', 0);
      synthesize(sample).then(function (b) {
        note('');
        audio.onended = null; audio.onerror = null;
        audio.src = URL.createObjectURL(b); audio.playbackRate = 1;
        return audio.play();
      }).catch(function (e) { note(e && e.message ? e.message : 'Không phát được giọng đọc thử.', 12000); });
    });
  }

  $('#engine').addEventListener('change', function () { settings.engine = this.value; renderEngineUI(); engineChanged(); });
  $('#piperVoice').addEventListener('change', function () { settings.piperVoice = this.value; refreshPiperUI(); engineChanged(); });
  $('#piperGet').addEventListener('click', function () {
    var v = piperVoice(), prog = $('#piperProg'), st = $('#piperState');
    $('#piperGet').disabled = true; $('#piperDel').disabled = true;
    prog.hidden = false; prog.value = 0; prog.max = 1;
    TTS.piper.download(v, function (l, t) {
      prog.max = t || l * 2; prog.value = l;
      st.textContent = 'Đang tải ' + (l / 1048576).toFixed(1) + (t ? ' / ' + (t / 1048576).toFixed(1) : '') + ' MB…';
    }).then(function () {
      prog.hidden = true; refreshPiperUI(); note('Đã tải xong giọng. Bấm “Thử giọng” để nghe.');
    }).catch(function (err) {
      prog.hidden = true; refreshPiperUI();
      note('Tải giọng không thành công. ' + (err && err.message ? err.message : ''), 12000);
    });
  });
  $('#piperDel').addEventListener('click', function () {
    var v = piperVoice();
    TTS.piper.remove(v.id).then(function () { resetClips(); refreshPiperUI(); });
  });
  $('#customAdd').addEventListener('click', function () {
    var url = $('#customUrl').value.trim(), name = $('#customName').value.trim();
    if (!/^https?:\/\/.+\.onnx$/i.test(url)) { note('Địa chỉ phải bắt đầu bằng https:// và kết thúc bằng .onnx. Tệp .onnx.json phải nằm cùng thư mục.', 10000); return; }
    var id = 'custom-' + hash(url);
    settings.customVoices = (settings.customVoices || []).filter(function (v) { return v.id !== id; });
    settings.customVoices.push({ id: id, name: (name || url.split('/').pop().replace(/\.onnx$/i, '')) + ' (tự thêm)', onnx: url });
    settings.piperVoice = id;
    $('#customUrl').value = ''; $('#customName').value = '';
    saveSettings(); refreshPiperUI(); resetClips();
    note('Đã thêm giọng. Bấm “Tải giọng” để tải về.');
  });
  ['apiBase', 'apiKey', 'apiModel', 'apiVoice'].forEach(function (k) {
    $('#' + k).addEventListener('change', function () { settings[k] = this.value.trim(); engineChanged(); });
  });
  $('#testVoice').addEventListener('click', testVoice);

  TTS.piper.onStatus(function (s) {
    if (s === 'loading') note('Đang nạp giọng Piper vào bộ nhớ, lần đầu có thể mất vài giây…', 0);
    else if ($('#note').textContent.indexOf('Đang nạp giọng Piper') === 0) note('');
  });

  function setSleep(v) {
    sleepMode = v;
    clearTimeout(sleepTimer); sleepTimer = null;
    var out = $('#sleepOut');
    if (v === '0') { out.textContent = ''; return; }
    if (v === 'chapter') { out.textContent = 'cuối chương'; return; }
    var m = parseInt(v, 10), d = new Date(Date.now() + m * 60000);
    out.textContent = 'lúc ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    sleepTimer = setTimeout(function () {
      pause(); setSleep('0'); $('#sleep').value = '0';
      note('Đã dừng đọc theo hẹn giờ.');
    }, m * 60000);
  }

  /* ---------- sách mẫu ---------- */
  function sampleBook() {
    return {
      title: 'Làm quen với máy đọc ebook (sách mẫu)',
      chapters: [
        { title: 'Chương 1. Lật trang để nghe', paras: [
          'Đây là sách mẫu để bạn thử giọng đọc. Mỗi lần bạn lật sang một trang, trang đó sẽ được đọc to từ câu đầu tiên, và câu đang đọc được tô sáng.',
          'Để lật trang, bấm hai mũi tên ở hai bên cuốn sách, dùng phím mũi tên trái và phải, hoặc vuốt ngang trên màn hình cảm ứng. Khi đọc đến cuối trang, sách tự lật sang trang kế tiếp và đọc tiếp.',
          'Bạn cũng có thể chạm vào bất kỳ câu nào để nghe từ đó. Nút phát ở thanh dưới cùng dùng để tạm dừng hoặc đọc tiếp.',
          'Muốn nghe sách của riêng mình, hãy bấm Mở ebook rồi chọn tệp EPUB, TXT, HTML hoặc Markdown. Bạn cũng có thể dán văn bản trực tiếp, hoặc kéo tệp thả vào trang. Trên màn hình rộng, sách mở ra hai trang như một cuốn sách thật; trên điện thoại, mỗi lần hiện một trang.',
          'Khi bạn đổi cỡ chữ hoặc xoay màn hình, các trang được chia lại, nhưng vị trí đang đọc vẫn được giữ nguyên.'
        ] },
        { title: 'Chương 2. Chọn giọng đọc', paras: [
          'Trang dùng giọng đọc có sẵn trong trình duyệt và hệ điều hành, nên chất lượng phụ thuộc vào thiết bị của bạn. Mở phần Tùy chỉnh để đổi giọng, tốc độ và hẹn giờ tắt.',
          'Nếu không thấy giọng tiếng Việt trong danh sách, hãy cài thêm gói giọng nói tiếng Việt trong phần cài đặt trợ năng của điện thoại hoặc máy tính, rồi tải lại trang.',
          'Tốc độ có thể chỉnh từ 0,6 đến 2 lần. Khi nghe lúc đi bộ, nhiều người chọn khoảng 1,2 lần.',
          'Nếu bạn chỉ muốn đọc bằng mắt, hãy tắt tùy chọn tự đọc khi lật trang trong phần Tùy chỉnh. Lúc đó sách chỉ đọc khi bạn bấm nút phát.'
        ] },
        { title: 'Chương 3. Nghe trước khi ngủ', paras: [
          'Hẹn giờ cho phép trang tự dừng sau 15, 30, 45 hoặc 60 phút, hoặc khi hết chương đang nghe. Bạn không cần lo máy đọc suốt đêm.',
          'Vị trí đang đọc được lưu ngay trên thiết bị này. Lần sau mở lại đúng cuốn sách đó, trang sẽ đưa bạn về đúng câu bạn dừng lại.',
          'Chúc bạn đọc sách vui.'
        ] }
      ]
    };
  }

  /* ---------- sự kiện ---------- */
  $('#play').addEventListener('click', function () { if (playing) pause(); else play(); });
  $('#prevP').addEventListener('click', function () { goPage(cp - 1); });
  $('#nextP').addEventListener('click', function () { goPage(cp + 1); });
  $('#edgePrev').addEventListener('click', function () { goPage(cp - 1); });
  $('#edgeNext').addEventListener('click', function () { goPage(cp + 1); });
  $('#prevCh').addEventListener('click', function () { goChapter(ch - 1); });
  $('#nextCh').addEventListener('click', function () { goChapter(ch + 1); });
  $('#seek').addEventListener('input', function () { goPage(parseInt(this.value, 10) - 1); });

  reader.addEventListener('click', function (e) {
    var s = e.target.closest && e.target.closest('.s');
    if (s) jump(parseInt(s.dataset.i, 10), true);
  });

  /* vuốt để lật trang */
  var tx = 0, ty = 0, tt = 0;
  view.addEventListener('touchstart', function (e) { var t = e.changedTouches[0]; tx = t.clientX; ty = t.clientY; tt = Date.now(); }, { passive: true });
  view.addEventListener('touchend', function (e) {
    var t = e.changedTouches[0], dx = t.clientX - tx, dy = t.clientY - ty;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && Date.now() - tt < 800) goPage(cp + (dx < 0 ? 1 : -1));
  }, { passive: true });

  function openToc() { $('#toc').hidden = false; $('#scrim').hidden = false; }
  function closeToc() { $('#toc').hidden = true; $('#scrim').hidden = true; }
  $('#tocBtn').addEventListener('click', openToc);
  $('#tocClose').addEventListener('click', closeToc);
  $('#scrim').addEventListener('click', closeToc);
  $('#tocList').addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    closeToc();
    goChapter(parseInt(b.dataset.i, 10));
  });

  $('#setBtn').addEventListener('click', function () {
    var p = $('#settings');
    p.hidden = !p.hidden;
    this.setAttribute('aria-expanded', String(!p.hidden));
  });
  $('#voice').addEventListener('change', function () {
    settings.voice = this.value; saveSettings();
    if (playing) jump(si, false);
  });
  $('#rate').addEventListener('input', function () {
    settings.rate = parseFloat(this.value);
    $('#rateOut').textContent = fmt1(settings.rate) + '×';
    updateUI();
  });
  $('#rate').addEventListener('change', function () { saveSettings(); resetClips(); if (playing) jump(si, false); });
  $('#sleep').addEventListener('change', function () { setSleep(this.value); });
  $('#autoRead').addEventListener('change', function () { settings.autoRead = this.checked; saveSettings(); });
  function changeSize(d) {
    settings.size = Math.max(14, Math.min(32, settings.size + d));
    applySize(); saveSettings(); relayout();
  }
  $('#fsDown').addEventListener('click', function () { changeSize(-1); });
  $('#fsUp').addEventListener('click', function () { changeSize(1); });

  $('#file').addEventListener('change', function () { var f = this.files && this.files[0]; handleFile(f); this.value = ''; });

  function closePaste() { $('#pasteModal').hidden = true; }
  $('#pasteBtn').addEventListener('click', function () { $('#pasteModal').hidden = false; $('#pasteText').focus(); });
  $('#pasteCancel').addEventListener('click', closePaste);
  $('#pasteModal').addEventListener('click', function (e) { if (e.target === this) closePaste(); });
  $('#pasteGo').addEventListener('click', function () {
    var text = $('#pasteText').value.normalize('NFC'), name = $('#pasteName').value.trim() || 'Văn bản đã dán';
    try {
      var chs = textToChapters(text, name, false);
      closePaste();
      openBook(name, chs);
      $('#pasteText').value = '';
    } catch (err) { closePaste(); note('Chưa có nội dung để đọc. Hãy dán văn bản vào ô trống.'); }
  });

  var dragDepth = 0;
  window.addEventListener('dragenter', function (e) { e.preventDefault(); dragDepth++; $('#drop').hidden = false; });
  window.addEventListener('dragleave', function (e) { e.preventDefault(); dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $('#drop').hidden = true; });
  window.addEventListener('dragover', function (e) { e.preventDefault(); });
  window.addEventListener('drop', function (e) {
    e.preventDefault(); dragDepth = 0; $('#drop').hidden = true;
    var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) handleFile(f);
  });

  document.addEventListener('keydown', function (e) {
    var tag = (e.target && e.target.tagName) || '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (!$('#pasteModal').hidden) { if (e.key === 'Escape') closePaste(); return; }
    if (e.key === 'Escape') { closeToc(); return; }
    if (e.code === 'Space' && tag !== 'BUTTON') { e.preventDefault(); if (playing) pause(); else play(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); if (e.shiftKey) goChapter(ch + 1); else goPage(cp + 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); if (e.shiftKey) goChapter(ch - 1); else goPage(cp - 1); }
  });

  var rt = null;
  window.addEventListener('resize', function () {
    clearTimeout(rt);
    rt = setTimeout(function () { fit(); relayout(); }, 150);
  });

  /* ---------- dịch sang tiếng Việt ---------- */
  function scheduleTrRelayout() {
    clearTimeout(trRelayoutTimer);
    trRelayoutTimer = setTimeout(function () { relayout(); }, 180);
  }
  function applyTranslationDOM(i) {
    var sp = spans[i];
    if (!sp) return;
    var old = sp.querySelector('.tr-vi');
    if (!settings.trEnabled || !trMap[i]) {
      sp.classList.remove('vi-only');
      if (old) old.remove();
      return;
    }
    if (!old) {
      old = document.createElement('span');
      old.className = 'tr-vi';
      sp.appendChild(old);
    }
    old.textContent = trMap[i];
    if (settings.trMode === 'vi') {
      old.classList.remove('bilingual');
      sp.classList.add('vi-only');
    } else {
      old.classList.add('bilingual');
      sp.classList.remove('vi-only');
    }
  }
  function ensureTranslated(i) {
    if (typeof Translator === 'undefined') return Promise.reject(new Error('Chưa tải module dịch.'));
    if (trMap[i]) return Promise.resolve(trMap[i]);
    var g = trGen, key = g + ':' + i;
    if (trPending[key]) return trPending[key];
    var p = Translator.translate(sentences[i], settings).then(function (vi) {
      delete trPending[key];
      if (g !== trGen) return vi;
      trMap[i] = vi;
      applyTranslationDOM(i);
      scheduleTrRelayout();
      return vi;
    }, function (err) {
      delete trPending[key];
      throw err;
    });
    trPending[key] = p;
    return p;
  }
  function translateVisiblePage() {
    if (!settings.trEnabled || !book || typeof Translator === 'undefined') return;
    var idxs = [];
    for (var i = 0; i < spanPage.length; i++) {
      if (spanPage[i] === cp && speakable(sentences[i]) && !trMap[i]) idxs.push(i);
    }
    if (!idxs.length) return;
    var g = trGen;
    trBusy = true; updateUI();
    var chain = Promise.resolve(), firstErr = null;
    idxs.forEach(function (idx) {
      chain = chain.then(function () {
        if (g !== trGen || !settings.trEnabled) return;
        return ensureTranslated(idx).catch(function (e) { if (!firstErr) firstErr = e; });
      });
    });
    chain.then(function () {
      if (g !== trGen) return;
      trBusy = false; updateUI();
      if (firstErr) note('Không dịch được một số câu: ' + (firstErr.message || firstErr), 10000);
    });
  }
  function renderTrUI() {
    var b = $('#trBtn');
    b.classList.toggle('active', !!settings.trEnabled);
    b.setAttribute('aria-pressed', String(!!settings.trEnabled));
    var label = settings.trEnabled ? 'Đang dịch VI' : 'Dịch VI';
    var last = b.lastChild;
    if (last && last.nodeType === 3) last.nodeValue = label;
    else b.appendChild(document.createTextNode(label));
    $('#trProvider').value = settings.trProvider;
    $('#trSource').value = settings.trSource;
    $('#trMode').value = settings.trMode;
    $('#trSpeak').checked = settings.trSpeak;
    $('#trAiBox').hidden = settings.trProvider !== 'ai';
  }
  function refreshAllTrDOM() {
    for (var i = 0; i < spans.length; i++) applyTranslationDOM(i);
    relayout();
  }
  function resetTrState() {
    trGen++; trMap = {}; trPending = {}; trBusy = false;
    resetClips();
    refreshAllTrDOM();
    if (settings.trEnabled) translateVisiblePage();
  }

  /* ---------- khởi động ---------- */
  if (typeof Translator !== 'undefined') {
    var trSel = $('#trSource');
    Translator.languages.forEach(function (l) {
      var o = document.createElement('option');
      o.value = l.code; o.textContent = l.name;
      trSel.appendChild(o);
    });
  }
  var saved = lsGet('ebook-reader:settings');
  if (saved) {
    if (typeof saved.rate === 'number') settings.rate = Math.max(0.6, Math.min(2, saved.rate));
    if (typeof saved.voice === 'string') settings.voice = saved.voice;
    if (typeof saved.size === 'number') settings.size = Math.max(14, Math.min(32, saved.size));
    if (typeof saved.autoRead === 'boolean') settings.autoRead = saved.autoRead;
    if (/^(web|piper|api)$/.test(saved.engine)) settings.engine = saved.engine;
    ['piperVoice', 'apiBase', 'apiKey', 'apiModel', 'apiVoice', 'trProvider', 'trSource', 'trMode', 'trApiBase', 'trApiKey', 'trApiModel'].forEach(function (k) { if (typeof saved[k] === 'string') settings[k] = saved[k]; });
    if (typeof saved.trEnabled === 'boolean') settings.trEnabled = saved.trEnabled;
    if (typeof saved.trSpeak === 'boolean') settings.trSpeak = saved.trSpeak;
    if (Array.isArray(saved.customVoices)) settings.customVoices = saved.customVoices.filter(function (v) { return v && v.id && /^https?:\/\//.test(v.onnx || ''); });
  }
  ['apiBase', 'apiKey', 'apiModel', 'apiVoice', 'trApiBase', 'trApiKey', 'trApiModel'].forEach(function (k) { if ($('#' + k)) $('#' + k).value = settings[k]; });
  $('#trBtn').addEventListener('click', function () {
    settings.trEnabled = !settings.trEnabled;
    saveSettings(); renderTrUI(); resetClips(); refreshAllTrDOM();
    if (settings.trEnabled) translateVisiblePage();
  });
  $('#trProvider').addEventListener('change', function () { settings.trProvider = this.value; saveSettings(); renderTrUI(); resetTrState(); });
  $('#trSource').addEventListener('change', function () { settings.trSource = this.value; saveSettings(); resetTrState(); });
  $('#trMode').addEventListener('change', function () { settings.trMode = this.value; saveSettings(); refreshAllTrDOM(); });
  $('#trSpeak').addEventListener('change', function () { settings.trSpeak = this.checked; saveSettings(); resetClips(); });
  ['trApiBase', 'trApiKey', 'trApiModel'].forEach(function (k) {
    $('#' + k).addEventListener('change', function () { settings[k] = this.value.trim(); saveSettings(); resetTrState(); });
  });
  $('#trClear').addEventListener('click', function () {
    if (typeof Translator !== 'undefined') Translator.clearCache();
    resetTrState(); note('Đã xóa bộ nhớ đệm dịch.');
  });
  /* ---------- giao diện Sáng / Sepia / Tối ---------- */
  var THEMES = ['light', 'sepia', 'dark'];
  var THEME_ICONS = {
    light: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32l1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32l1.41-1.41"/></svg>',
    sepia: '<svg viewBox="0 0 24 24"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>',
    dark: '<svg viewBox="0 0 24 24"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>'
  };
  var THEME_NAMES = { light: 'Sáng', sepia: 'Sepia (giấy ấm)', dark: 'Tối' };
  var curTheme = lsGet('ebook-reader:theme');
  if (THEMES.indexOf(curTheme) < 0) {
    curTheme = (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : 'light';
  }
  function applyTheme(t) {
    curTheme = THEMES.indexOf(t) >= 0 ? t : 'light';
    document.documentElement.setAttribute('data-theme', curTheme);
    var tb = $('#themeBtn');
    if (tb) {
      tb.innerHTML = THEME_ICONS[curTheme];
      tb.title = 'Giao diện: ' + THEME_NAMES[curTheme] + ' (bấm để đổi)';
      tb.setAttribute('aria-label', tb.title);
    }
  }
  applyTheme(curTheme);
  if ($('#themeBtn')) {
    $('#themeBtn').addEventListener('click', function () {
      var next = THEMES[(THEMES.indexOf(curTheme) + 1) % THEMES.length];
      lsSet('ebook-reader:theme', next);
      applyTheme(next);
    });
  }

  $('#rate').value = settings.rate;
  $('#rateOut').textContent = fmt1(settings.rate) + '×';
  $('#autoRead').checked = settings.autoRead;
  applySize();
  setPlayingUI();
  fit();
  if (synth) {
    loadVoices();
    synth.onvoiceschanged = loadVoices;
    setTimeout(loadVoices, 600);
  } else {
    $('#webBox').hidden = true;
    note('Trình duyệt này không có giọng đọc tích hợp. Hãy chọn Piper hoặc API trong phần Tùy chỉnh.', 0);
  }
  renderEngineUI();
  renderTrUI();
  var s0 = sampleBook();
  openBook(s0.title, s0.chapters);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(function () { fit(); relayout(); });
})();
