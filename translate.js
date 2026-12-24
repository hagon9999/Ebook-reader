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

  var LANGUAGES = [
    { code: 'auto', name: 'Tự nhận diện' },
    { code: 'en', name: 'Tiếng Anh (English)' },
    { code: 'ja', name: 'Tiếng Nhật (日本語)' },
    { code: 'ko', name: 'Tiếng Hàn (한국어)' },
    { code: 'zh-CN', name: 'Tiếng Trung giản thể (中文)' },
    { code: 'zh-TW', name: 'Tiếng Trung phồn thể (繁體)' },
    { code: 'fr', name: 'Tiếng Pháp (Français)' },
    { code: 'de', name: 'Tiếng Đức (Deutsch)' },
    { code: 'es', name: 'Tiếng Tây Ban Nha (Español)' },
    { code: 'ru', name: 'Tiếng Nga (Русский)' }
  ];

  var memCache = new Map();
  var CACHE_LIMIT = 2000;

  function cacheKey(provider, src, text) {
    return provider + '|' + (src || 'auto') + '|' + text;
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
  function googleTranslate(text, src) {
    var sl = src || 'auto';
    var url = 'https://translate.googleapis.com/translate_a/single?client=gtx'
      + '&sl=' + encodeURIComponent(sl)
      + '&tl=vi&dt=t&q=' + encodeURIComponent(text);
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('Google Dịch trả về lỗi HTTP ' + r.status);
      return r.json();
    }).then(function (data) {
      if (!data || !Array.isArray(data[0])) {
        throw new Error('Phản hồi Google Dịch không hợp lệ.');
      }
      var out = data[0].map(function (part) { return part && part[0] ? part[0] : ''; }).join('').trim();
      if (!out) throw new Error('Không có nội dung bản dịch.');
      return out;
    });
  }

  /* ---------- MyMemory API miễn phí ---------- */
  function myMemoryTranslate(text, src) {
    var sl = !src || src === 'auto' ? 'en' : src;
    var pair = sl + '|vi';
    var url = 'https://api.mymemory.translated.net/get?q=' + encodeURIComponent(text)
      + '&langpair=' + encodeURIComponent(pair);
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('MyMemory trả về lỗi HTTP ' + r.status);
      return r.json();
    }).then(function (data) {
      var out = data && data.responseData && data.responseData.translatedText;
      if (!out) throw new Error('MyMemory không trả về bản dịch.');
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
          throw new Error('API trả về lỗi ' + r.status + ': ' + t.slice(0, 140));
        });
      }
      return r.json();
    }).then(function (data) {
      var out = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
      if (!out) throw new Error('API AI không trả về nội dung.');
      return out.trim();
    });
  }

  function aiTranslate(text, src, opts) {
    var srcLabel = src && src !== 'auto' ? src : 'ngôn ngữ gốc';
    var sysPrompt = 'Bạn là dịch giả sách văn học chuyên nghiệp. Hãy dịch chính xác, tự nhiên, đúng văn phong đọc sách từ '
      + srcLabel + ' sang tiếng Việt. Chỉ trả về bản dịch tiếng Việt, không giải thích thêm.';
    return aiChat([
      { role: 'system', content: sysPrompt },
      { role: 'user', content: text }
    ], opts, 0.2);
  }

  function summarize(text, title, opts) {
    if (!opts || (!opts.trApiKey && !opts.trApiBase)) {
      return Promise.reject(new Error('Chưa cấu hình API AI để tóm tắt. Mở Tùy chỉnh > Dịch sang tiếng Việt, nhập Địa chỉ/Khóa API AI (OpenAI, Gemini, DeepSeek hoặc Ollama local).'));
    }
    var snippet = String(text || '').trim().slice(0, 12000);
    if (!snippet) return Promise.reject(new Error('Chưa có nội dung để tóm tắt.'));
    var sysPrompt = 'Bạn là trợ lý đọc sách. Hãy tóm tắt ngắn gọn bằng tiếng Việt (3–5 ý chính, dưới 180 từ) để người đọc nhớ lại bối cảnh câu chuyện hoặc ý chính vừa đọc. Không thêm lời mở đầu rườm rà.';
    var userMsg = (title ? 'Tiêu đề: ' + title + '\n\n' : '') + snippet;
    return aiChat([
      { role: 'system', content: sysPrompt },
      { role: 'user', content: userMsg }
    ], opts, 0.3);
  }

  function translateText(text, opts) {
    var clean = String(text || '').trim();
    if (!clean) return Promise.resolve('');
    var provider = (opts && opts.trProvider) || 'google';
    var src = (opts && opts.trSource) || 'auto';
    var key = cacheKey(provider, src, clean);
    var cached = cacheGet(key);
    if (cached !== null) return Promise.resolve(cached);

    var job;
    if (provider === 'mymemory') job = myMemoryTranslate(clean, src);
    else if (provider === 'ai') job = aiTranslate(clean, src, opts);
    else job = googleTranslate(clean, src);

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
    translate: translateText,
    summarize: summarize,
    clearCache: clearCache
  };
})();
