/*
 * translate.js - Dịch nội dung sách từ ngôn ngữ khác sang tiếng Việt & tóm tắt AI.
 *
 * Hỗ trợ 3 nguồn dịch:
 * 1) Google Dịch miễn phí (không cần API key): translate.googleapis.com
 * 2) MyMemory API (miễn phí, không cần API key): api.mymemory.translated.net
 * 3) API tương thích OpenAI (chat/completions): OpenAI, Gemini, DeepSeek, Ollama local...
 */
(function () {
  'use strict';

  var CORE_LANGS = ['en', 'vi', 'zh-CN', 'zh-TW', 'ja', 'ko', 'fr', 'de', 'es', 'pt', 'it', 'ru', 'th', 'id'];

  var LANG_FALLBACK_NAMES = {
    auto: 'Auto-detect',
    en: 'English',
    vi: 'Tiếng Việt (Vietnamese)',
    'zh-CN': '中文 (Chinese Simplified)',
    'zh-TW': '繁體中文 (Chinese Traditional)',
    ja: '日本語 (Japanese)',
    ko: '한국어 (Korean)',
    fr: 'Français (French)',
    de: 'Deutsch (German)',
    es: 'Español (Spanish)',
    pt: 'Português (Portuguese)',
    it: 'Italiano (Italian)',
    ru: 'Русский (Russian)',
    th: 'ไทย (Thai)',
    id: 'Bahasa Indonesia'
  };

  function normalizeLangCode(raw) {
    if (!raw) return '';
    var c = String(raw).trim().replace(/_/g, '-');
    var lower = c.toLowerCase();
    if (lower === 'auto') return 'auto';
    if (lower === 'zh-cn' || lower === 'zh-hans' || lower === 'zh-sg' || lower === 'zh') return 'zh-CN';
    if (lower === 'zh-tw' || lower === 'zh-hant' || lower === 'zh-hk') return 'zh-TW';
    if (lower.indexOf('-') > 0) return lower.split('-')[0];
    return lower;
  }

  function displayLangName(code, uiLang) {
    if (code === 'auto') return uiLang === 'vi' ? 'Tự nhận diện' : 'Auto-detect';
    try {
      if (typeof Intl !== 'undefined' && Intl.DisplayNames) {
        var dn = new Intl.DisplayNames([uiLang === 'vi' ? 'vi' : 'en'], { type: 'language' });
        var name = dn.of(code);
        if (name && name.toLowerCase() !== code.toLowerCase()) {
          return name + ' (' + code.toUpperCase() + ')';
        }
      }
    } catch (e) {}
    return LANG_FALLBACK_NAMES[code] || code.toUpperCase();
  }

  function langShortCode(code) {
    var norm = normalizeLangCode(code);
    if (!norm || norm === 'auto') return 'ORIG';
    if (norm === 'zh-CN') return 'ZH';
    if (norm === 'zh-TW') return 'ZHT';
    return norm.toUpperCase().slice(0, 3);
  }

  function collectDeviceLanguages() {
    var seen = new Set();
    var out = [];
    function add(raw) {
      var code = normalizeLangCode(raw);
      if (!code || code === 'auto' || seen.has(code)) return;
      if (!/^[a-z]{2,3}(-[A-Za-z]{2})?$/.test(code)) return;
      seen.add(code);
      out.push(code);
    }

    // 1. Ngôn ngữ hệ thống / trình duyệt
    if (Array.isArray(navigator.languages)) {
      navigator.languages.forEach(add);
    }
    if (navigator.language) add(navigator.language);

    // 2. Ngôn ngữ từ giọng đọc có sẵn trên máy (Web Speech API)
    try {
      if (window.speechSynthesis && typeof window.speechSynthesis.getVoices === 'function') {
        var voices = window.speechSynthesis.getVoices() || [];
        voices.forEach(function (v) { if (v && v.lang) add(v.lang); });
      }
    } catch (e) {}

    // 3. Nhóm ngôn ngữ phổ biến tối thiểu làm dự phòng
    CORE_LANGS.forEach(add);
    return out;
  }

  function getTargetLanguages(uiLang) {
    var codes = collectDeviceLanguages();
    return codes.map(function (c) {
      return { code: c, name: displayLangName(c, uiLang) };
    });
  }

  function getSourceLanguages(uiLang) {
    var list = [{ code: 'auto', name: displayLangName('auto', uiLang) }];
    collectDeviceLanguages().forEach(function (c) {
      list.push({ code: c, name: displayLangName(c, uiLang) });
    });
    return list;
  }

  var LANGUAGES = getSourceLanguages('en');

  var memCache = new Map();
  var CACHE_LIMIT = 2000;

  function cacheKey(provider, src, target, text) {
    return provider + '|' + (src || 'auto') + '>' + (target || 'vi') + '|' + text;
  }

  function cacheGet(key) {
    return memCache.has(key) ? memCache.get(key) : null;
  }

  function cacheSet(key, val) {
    if (memCache.size >= CACHE_LIMIT) {
      var firstKey = memCache.keys().next().value;
      memCache.delete(firstKey);
    }
    memCache.set(key, val);
  }

  /* ---------- Google Dịch miễn phí ---------- */
  function googleTranslate(text, src, target) {
    var sl = src || 'auto';
    var tl = target || 'en';
    var url = 'https://translate.googleapis.com/translate_a/single?client=gtx'
      + '&sl=' + encodeURIComponent(sl)
      + '&tl=' + encodeURIComponent(tl)
      + '&dt=t&q=' + encodeURIComponent(text);
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('Google Translate HTTP ' + r.status);
      return r.json();
    }).then(function (data) {
      if (!data || !Array.isArray(data[0])) {
        throw new Error('Invalid Google Translate response.');
      }
      var out = data[0].map(function (part) { return part && part[0] ? part[0] : ''; }).join('').trim();
      if (!out) throw new Error('Empty translation result.');
      return out;
    });
  }

  /* ---------- MyMemory API miễn phí ---------- */
  function myMemoryTranslate(text, src, target) {
    var tl = target || 'en';
    var sl = (!src || src === 'auto') ? (tl === 'en' ? 'vi' : 'en') : src;
    if (sl === tl) return Promise.resolve(text);
    var pair = sl + '|' + tl;
    var url = 'https://api.mymemory.translated.net/get?q=' + encodeURIComponent(text)
      + '&langpair=' + encodeURIComponent(pair);
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('MyMemory HTTP ' + r.status);
      return r.json();
    }).then(function (data) {
      var out = data && data.responseData && data.responseData.translatedText;
      if (!out) throw new Error('Empty MyMemory response.');
      return out.trim();
    });
  }

  /* ---------- API AI tương thích OpenAI ---------- */
  function aiChat(messages, opts, temp) {
    var base = ((opts && opts.trApiBase) || 'https://api.openai.com/v1').replace(/\/+$/, '');
    var headers = { 'Content-Type': 'application/json' };
    if (opts && opts.trApiKey) headers.Authorization = 'Bearer ' + opts.trApiKey;
    var model = (opts && opts.trApiModel) || 'gpt-4o-mini';

    return fetch(base + '/chat/completions', {
      method: 'POST',
      headers: headers,
      body: JSON.stringify({
        model: model,
        temperature: temp != null ? temp : 0.2,
        messages: messages
      })
    }).then(function (r) {
      if (!r.ok) {
        return r.text().then(function (t) {
          throw new Error('API error ' + r.status + ': ' + t.slice(0, 140));
        });
      }
      return r.json();
    }).then(function (data) {
      var out = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
      if (!out) throw new Error('AI API returned empty content.');
      return out.trim();
    });
  }

  function aiTranslate(text, src, target, opts) {
    var srcLabel = src && src !== 'auto' ? src : 'the source language';
    var tgtName = displayLangName(target || 'en', 'en');
    var sysPrompt = 'You are a professional literary translator. Translate accurately and naturally from '
      + srcLabel + ' into ' + tgtName + '. Return ONLY the translated text without explanations.';
    return aiChat([
      { role: 'system', content: sysPrompt },
      { role: 'user', content: text }
    ], opts, 0.2);
  }

  function summarize(text, title, opts) {
    if (!opts || (!opts.trApiKey && !opts.trApiBase)) {
      return Promise.reject(new Error('AI API is not configured. Open AI Hub and enter your API Base URL / Key (OpenAI, Gemini, DeepSeek, or local Ollama).'));
    }
    var snippet = String(text || '').trim().slice(0, 12000);
    if (!snippet) return Promise.reject(new Error('No content to summarize.'));
    var outLang = (opts && (opts.uiLang === 'vi' ? 'vi' : 'en')) || 'en';
    var sysPrompt = outLang === 'vi'
      ? 'Bạn là trợ lý đọc sách. Hãy tóm tắt ngắn gọn bằng tiếng Việt (3–5 ý chính, dưới 180 từ) để người đọc nhớ lại bối cảnh câu chuyện hoặc ý chính vừa đọc. Không thêm lời mở đầu rườm rà.'
      : 'You are a reading assistant. Summarize concisely in English (3–5 key points, under 180 words) so the reader can recall the core context. No filler intro.';
    var userMsg = (title ? (outLang === 'vi' ? 'Tiêu đề: ' : 'Title: ') + title + '\n\n' : '') + snippet;
    return aiChat([
      { role: 'system', content: sysPrompt },
      { role: 'user', content: userMsg }
    ], opts, 0.3);
  }

  /* ---------- Tóm tắt trích xuất offline (không cần AI, không tốn mạng) ---------- */
  var STOPWORDS = new Set([
    // Vietnamese
    'va','cua','la','co','nhung','cac','mot','trong','duoc','cho','voi','khong','nay','kia','do','day',
    'thi','ma','lai','nhu','tu','den','ve','ra','vao','len','xuong','di','khi','nen','vi','neu','hay',
    'hoac','nhung','song','rat','hon','nhat','cung','se','da','dang','tung','chua','con','nua','nhieu',
    'it','tat','ca','moi','nguoi','minh','toi','ban','anh','chi','em','ong','ba','han','no','ho','chung',
    'và','của','là','có','những','các','một','trong','được','cho','với','không','này','kia','đó','đây',
    'thì','mà','lại','như','từ','đến','về','vào','lên','xuống','đi','khi','nên','vì','nếu','hay',
    'hoặc','nhưng','rất','hơn','nhất','cũng','sẽ','đã','đang','từng','chưa','còn','nữa','nhiều','ít',
    'tất','cả','mọi','người','mình','tôi','bạn','chị','ông','bà','hắn','nó','họ','chúng','như','bằng',
    'bị','ở','tại','theo','sau','trước','trên','dưới','giữa','ngoài','như','thế','nào','sao','để','đều',
    // English
    'the','and','for','that','this','with','from','are','was','were','have','has','had','not','but',
    'you','your','they','them','their','there','what','when','where','which','who','will','would',
    'could','should','can','may','might','been','being','into','onto','over','under','about','after',
    'before','between','through','during','without','again','further','then','once','here','only','very',
    'also','just','more','most','some','such','than','too','out','off','down','her','his','she','him'
  ]);

  function tokenizeWords(text) {
    var m = String(text || '').toLowerCase().match(/[\p{L}\p{N}]{2,}/gu);
    if (!m) return [];
    return m.filter(function (w) { return !STOPWORDS.has(w); });
  }

  function splitParaSentences(para) {
    var clean = String(para || '').replace(/\s+/g, ' ').trim();
    if (!clean) return [];
    var parts = clean.match(/[^.!?…]+[.!?…]+(?:\s+|$)|[^.!?…]+$/g) || [clean];
    return parts.map(function (s) { return s.trim(); }).filter(function (s) { return s.length >= 16; });
  }

  function jaccard(setA, setB) {
    if (!setA.size || !setB.size) return 0;
    var inter = 0;
    setA.forEach(function (v) { if (setB.has(v)) inter++; });
    return inter / (setA.size + setB.size - inter);
  }

  function summarizeOffline(text, title, maxSentences) {
    var limit = Math.max(3, Math.min(8, maxSentences || 5));
    var paras = String(text || '').split(/\n{2,}|\n/).map(function (p) { return p.trim(); }).filter(Boolean);
    var items = [];
    paras.forEach(function (p, pi) {
      var sents = splitParaSentences(p);
      sents.forEach(function (s, si) {
        items.push({ text: s, paraIdx: pi, sentInPara: si, order: items.length, words: tokenizeWords(s) });
      });
    });

    if (!items.length) return 'Chưa có đủ nội dung để tóm tắt.';
    if (items.length <= limit) {
      return items.map(function (it) { return '• ' + it.text; }).join('\n\n')
        + '\n\n— Tóm tắt nhanh offline (giữ toàn bộ ' + items.length + ' câu chính, không cần AI).';
    }

    var freq = Object.create(null);
    var maxFreq = 1;
    items.forEach(function (it) {
      it.words.forEach(function (w) {
        freq[w] = (freq[w] || 0) + 1;
        if (freq[w] > maxFreq) maxFreq = freq[w];
      });
    });

    var titleWords = new Set(tokenizeWords(title || ''));
    items.forEach(function (it) {
      var wSet = new Set(it.words);
      it.wSet = wSet;
      if (!wSet.size) { it.score = 0; return; }

      var sum = 0;
      it.words.forEach(function (w) {
        sum += freq[w] / maxFreq;
        if (titleWords.has(w)) sum += 0.45;
      });
      var score = sum / Math.sqrt(it.words.length + 2);

      // Ưu tiên nhẹ câu mở đầu chương và câu chủ đề đầu đoạn
      if (it.order === 0) score *= 1.25;
      else if (it.order === 1) score *= 1.12;
      if (it.sentInPara === 0) score *= 1.12;

      // Giảm điểm câu quá ngắn hoặc quá dài lê thê
      var len = it.text.length;
      if (len < 36) score *= 0.65;
      else if (len > 320) score *= 0.78;

      it.score = score;
    });

    var ranked = items.slice().sort(function (a, b) { return b.score - a.score; });
    var picked = [];
    for (var i = 0; i < ranked.length && picked.length < limit; i++) {
      var cand = ranked[i];
      if (cand.score <= 0) break;
      var dup = picked.some(function (p) { return jaccard(cand.wSet, p.wSet) > 0.55; });
      if (!dup) picked.push(cand);
    }
    if (!picked.length) picked = items.slice(0, limit);
    picked.sort(function (a, b) { return a.order - b.order; });

    return picked.map(function (it) { return '• ' + it.text; }).join('\n\n')
      + '\n\n— Tóm tắt nhanh offline (trích ' + picked.length + ' câu cốt lõi từ ' + items.length + ' câu, không cần AI).';
  }

  function podcastScript(text, title, nameA, nameB, opts, targetLang) {
    var hasKey = !!(opts && opts.trApiKey && String(opts.trApiKey).trim());
    var hasCustomBase = !!(opts && opts.trApiBase && !/api\.openai\.com/i.test(opts.trApiBase));
    if (!hasKey && !hasCustomBase) {
      return Promise.reject(new Error('Chưa cấu hình API AI (OpenAI, Gemini, DeepSeek hoặc Ollama local) trong Cài đặt > Dịch sang tiếng Việt.'));
    }
    var snippet = String(text || '').trim().slice(0, 12000);
    if (!snippet) return Promise.reject(new Error('Chưa có nội dung chương để tạo kịch bản.'));
    var a = nameA || 'Minh Anh';
    var b = nameB || 'Quang Huy';
    var lang = targetLang === 'en' ? 'en' : 'vi';

    var sysPrompt = lang === 'en'
      ? 'You are a top-tier podcast scriptwriter. Turn the chapter below into a lively, natural, engaging 2-minute conversation (10-14 turns) between two hosts: '
        + 'A (' + a + ') asks smart, curious questions and reacts naturally; B (' + b + ') explains the core ideas clearly with concrete takeaways. '
        + 'STRICT RULES:\n'
        + '1. Write 100% in natural English ONLY. NEVER mix in Vietnamese or any other language; translate any foreign title/quotes into natural English.\n'
        + '2. Open with a crisp 1-sentence hook (avoid robotic "Welcome to the summary of...").\n'
        + '3. Keep each turn short and conversational (1-2 sentences, easy to listen to when read aloud by TTS).\n'
        + '4. Make it a real dialogue with reactions and follow-ups, NOT repetitive Q&A.\n'
        + '5. Output ONLY lines starting strictly with "A: " or "B: ". No markdown, no bold, no stage directions or sound notes in brackets.'
      : 'Bạn là biên kịch podcast sách chuyên nghiệp. Hãy chuyển nội dung chương dưới đây thành một cuộc trò chuyện tự nhiên, cuốn hút (~2 phút, 10–14 lượt) giữa 2 người dẫn: '
        + 'A (' + a + ') dẫn dắt duyên dáng, đặt câu hỏi "tại sao/như thế nào" và phản hồi tự nhiên; B (' + b + ') phân tích ý chính rõ ràng, rút ra bài học thực tế dễ nhớ. '
        + 'QUY TẮC BẮT BUỘC:\n'
        + '1. TOÀN BỘ kịch bản (tiêu đề, lời chào, nội dung, ví dụ, lời kết) BẮT BUỘC viết 100% bằng TIẾNG VIỆT tự nhiên. TUYỆT ĐỐI KHÔNG xen kẽ tiếng Anh hay giữ nguyên câu trích dẫn ngoại ngữ — hãy dịch thoát ý hết sang tiếng Việt.\n'
        + '2. Mở đầu bằng một câu dẫn/hook ngắn cuốn hút (tránh mở máy móc kiểu "Chào mừng đến với bản tóm tắt podcast ngắn cho...").\n'
        + '3. Mỗi lượt chỉ 1–2 câu ngắn gọn, có nhịp nói đời thường để đọc bằng giọng TTS nghe mượt.\n'
        + '4. Phải có tương tác qua lại, đồng tình hoặc bổ sung góc nhìn — KHÔNG hỏi–đáp rập khuôn.\n'
        + '5. CHỈ xuất các dòng bắt đầu chính xác bằng "A: " hoặc "B: ". Không markdown, không in đậm, không ghi chú âm thanh hay hành động trong ngoặc.';

    var userMsg = (title ? (lang === 'en' ? 'Chapter title: ' : 'Tiêu đề chương: ') + title + '\n\n' : '') + snippet;
    return aiChat([
      { role: 'system', content: sysPrompt },
      { role: 'user', content: userMsg }
    ], opts, 0.7);
  }

  function translateText(text, opts) {
    var clean = String(text || '').trim();
    if (!clean) return Promise.resolve('');
    var provider = (opts && opts.trProvider) || 'google';
    var src = (opts && opts.trSource) || 'auto';
    var target = (opts && opts.trTarget) || 'en';
    if (src !== 'auto' && normalizeLangCode(src) === normalizeLangCode(target)) {
      return Promise.resolve(clean);
    }
    var key = cacheKey(provider, src, target, clean);
    var cached = cacheGet(key);
    if (cached !== null) return Promise.resolve(cached);

    var job;
    if (provider === 'mymemory') job = myMemoryTranslate(clean, src, target);
    else if (provider === 'ai') job = aiTranslate(clean, src, target, opts);
    else job = googleTranslate(clean, src, target);

    return job.then(function (res) {
      cacheSet(key, res);
      return res;
    });
  }

  function clearCache() {
    memCache.clear();
  }

  window.Translator = {
    languages: LANGUAGES,
    getSourceLanguages: getSourceLanguages,
    getTargetLanguages: getTargetLanguages,
    displayLangName: displayLangName,
    langShortCode: langShortCode,
    translate: translateText,
    summarize: summarize,
    summarizeOffline: summarizeOffline,
    podcastScript: podcastScript,
    clearCache: clearCache
  };
})();
