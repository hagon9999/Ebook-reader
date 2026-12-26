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
    summarizeOffline: summarizeOffline,
    podcastScript: podcastScript,
    clearCache: clearCache
  };
})();
