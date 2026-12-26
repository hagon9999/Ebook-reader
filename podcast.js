/*
 * podcast.js - Tạo bản Podcast đối thoại 2 giọng cho từng chương
 *
 * Cải tiến v1.8.3:
 * - Tự nhận diện ngôn ngữ chương (detectLanguage: 'vi' | 'en')
 * - Bắt buộc kịch bản chỉ dùng DUY NHẤT 1 ngôn ngữ ('vi' / 'en' / 'auto')
 * - Chế độ Offline tự dịch tiêu đề + các ý trích xuất nếu khác ngôn ngữ đích
 * - Lời thoại 2 host tự nhiên, ngắn gọn, dễ nghe qua TTS (chống đọc lan man)
 * - Làm sạch markdown/chú thích thừa trong kịch bản AI
 * - Ghép 2 giọng Piper offline, chèn khoảng lặng tự nhiên (~340ms), xuất 1 tệp WAV.
 */
(function () {
  'use strict';

  var DEFAULT_HOST_A = { id: 'vi_VN-cake-v3-minhanh', label: 'Minh Anh' };
  var DEFAULT_HOST_B = { id: 'vi_VN-cake-v3-quanghuy', label: 'Quang Huy' };

  function stripBullet(line) {
    return String(line || '')
      .replace(/^[•\-\*]\s*/, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function cleanDialogueText(s) {
    return String(s || '')
      .replace(/\*\*|__|`/g, '')
      .replace(/\[[^\]]*\]/g, '')
      .replace(/\((?:cười|laughs?|music|nhạc|pause|dừng|thở dài|gật đầu)[^)]*\)/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /* ---------- Nhận diện nhanh ngôn ngữ chương ('vi' hay 'en') ---------- */
  function detectLanguage(text) {
    var s = String(text || '').slice(0, 4000);
    if (!s.trim()) return 'vi';
    var viDiacritics = (s.match(/[ăâđêôơưáàảãạấầẩẫậắằẳẵặéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵ]/gi) || []).length;
    var letters = (s.match(/[A-Za-zÀ-ỹ]/g) || []).length || 1;
    var viRatio = viDiacritics / letters;
    if (viRatio >= 0.04) return 'vi';
    var enHits = (s.toLowerCase().match(/\b(the|and|that|with|from|this|have|for|not|but|you|are|was|were|they|their|which|about)\b/g) || []).length;
    if (enHits >= 4) return 'en';
    return viDiacritics >= 3 ? 'vi' : 'en';
  }

  /* ---------- Tách ý quá dài để host đọc tự nhiên hơn ---------- */
  function trimForTts(s, maxLen) {
    var clean = cleanDialogueText(s);
    if (clean.length <= maxLen) return clean;
    var cut = clean.slice(0, maxLen);
    var lastPunct = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('; '), cut.lastIndexOf(', '));
    if (lastPunct > maxLen * 0.55) {
      cut = cut.slice(0, lastPunct + (cut[lastPunct] === '.' ? 1 : 0));
    }
    return cut.replace(/[;,:\s]+$/, '').trim() + (/[.!?…]$/.test(cut) ? '' : '.');
  }

  /* ---------- Làm sạch kịch bản AI trả về (giữ đúng dòng A:/B:) ---------- */
  function cleanAiScript(raw) {
    var lines = String(raw || '').split(/\r?\n/);
    var out = [];
    lines.forEach(function (r) {
      var line = r.trim().replace(/^#{1,4}\s*/, '');
      if (!line) return;
      var m = line.match(/^\*{0,2}(A|B|Host\s*1|Host\s*2)\*{0,2}\s*[:：\-]\s*(.+)$/i);
      if (m) {
        var spk = /^(b|host\s*2)$/i.test(m[1].trim()) ? 'B' : 'A';
        var body = cleanDialogueText(m[2]);
        if (body) out.push(spk + ': ' + body);
      } else if (out.length > 0 && !/^(lưu ý|note|ghi chú|tiêu đề|title)/i.test(line)) {
        var extra = cleanDialogueText(line);
        if (extra) out[out.length - 1] += ' ' + extra;
      }
    });
    return out.join('\n');
  }

  /* ---------- Hướng 1: Kịch bản hỏi–đáp Offline (đồng nhất 1 ngôn ngữ) ---------- */
  async function buildOfflineScriptAsync(text, title, nameA, nameB, langPref, trOpts, onStatus) {
    var a = nameA || DEFAULT_HOST_A.label;
    var b = nameB || DEFAULT_HOST_B.label;
    var srcLang = detectLanguage(text + ' ' + (title || ''));
    var targetLang = (langPref === 'vi' || langPref === 'en') ? langPref : srcLang;
    var chTitle = String(title || (targetLang === 'en' ? 'this chapter' : 'chương này')).trim();

    var rawSum = (window.Translator && Translator.summarizeOffline)
      ? Translator.summarizeOffline(text, chTitle, 6)
      : String(text || '').slice(0, 1400);

    var points = rawSum.split(/\n+/)
      .map(function (l) { return l.trim(); })
      .filter(function (l) { return /^•/.test(l); })
      .map(stripBullet)
      .filter(function (p) { return p.length >= 18; });

    if (!points.length) {
      var fallback = String(text || '').replace(/\s+/g, ' ').trim();
      if (fallback) points = [fallback.slice(0, 280)];
    }

    // Dịch toàn bộ sang DUY NHẤT 1 ngôn ngữ đích nếu khác ngôn ngữ gốc
    var needTranslate = (srcLang !== targetLang) && window.Translator && Translator.translate;
    if (needTranslate) {
      if (typeof onStatus === 'function') {
        onStatus(targetLang === 'vi'
          ? 'Đang dịch toàn bộ nội dung podcast sang tiếng Việt…'
          : 'Translating podcast points to English…');
      }
      var effOpts = Object.assign({}, trOpts || {}, {
        trProvider: (trOpts && trOpts.trProvider) ? trOpts.trProvider : 'google',
        trSource: srcLang
      });
      if (targetLang === 'vi') {
        try {
          var tTitle = await Translator.translate(chTitle, effOpts);
          if (tTitle) chTitle = tTitle;
        } catch (e) {}
        var translated = [];
        for (var i = 0; i < points.length; i++) {
          try {
            var tv = await Translator.translate(points[i], effOpts);
            translated.push(tv || points[i]);
          } catch (e) {
            translated.push(points[i]);
          }
        }
        points = translated;
      }
    }

    points = points.map(function (p) { return trimForTts(p, 260); }).filter(Boolean);
    var lines = [];

    if (targetLang === 'en') {
      var enBridges = [
        'What is the first idea that really stands out here?',
        'Right, and what builds on that point next?',
        'That makes sense. Is there another key detail worth keeping in mind?',
        'Good catch. How does that tie into the rest of the chapter?',
        'What else should a listener remember before moving on?',
        'And how does this chapter wrap everything up?'
      ];
      var enReactions = [
        'Exactly. ',
        'To put it simply, ',
        'What matters most is this: ',
        'Another key takeaway is that ',
        'Building on that, ',
        'To finish off, '
      ];
      lines.push('A: Welcome back! Today ' + a + ' and ' + b + ' are unpacking ' + chTitle + ' in a quick two-minute recap.');
      lines.push('B: Hey ' + a + '! There are ' + points.length + ' core ideas worth remembering from this chapter. Let us jump right in.');
      points.forEach(function (pt, idx) {
        lines.push('A: ' + enBridges[idx % enBridges.length]);
        lines.push('B: ' + enReactions[idx % enReactions.length] + pt);
      });
      lines.push('A: Nice and clear. Thanks for walking through that, ' + b + '!');
      lines.push('B: Anytime! See you all in the next chapter.');
    } else {
      var viBridges = [
        'Điểm đầu tiên đáng chú ý nhất trong phần này là gì nhỉ?',
        'Rõ hơn rồi đó. Vậy ý tiếp theo tác giả muốn nhấn mạnh là gì?',
        'Nghe hợp lý đấy. Còn chi tiết nào khác mình dễ bỏ lỡ không?',
        'Đúng là đáng suy ngẫm. Ý đó liên kết với phần tiếp theo ra sao?',
        'Nếu chỉ nhớ thêm một ý nữa trước khi đọc tiếp, bạn chọn điều gì?',
        'Vậy phần chốt lại quan trọng nhất của chương này là gì?'
      ];
      var viReactions = [
        'Ý cốt lõi đầu tiên là: ',
        'Tiếp theo, điểm thú vị nằm ở chỗ: ',
        'Nói một cách gần gũi hơn thì: ',
        'Ngoài ra, tác giả cũng nhấn mạnh: ',
        'Một góc nhìn đáng nhớ khác là: ',
        'Chốt lại, điều quan trọng nhất là: '
      ];
      lines.push('A: Chào mọi người, mình là ' + a + ' ngồi cùng ' + b + '. Hôm nay tụi mình cùng trò chuyện nhanh về ' + chTitle + ' nhé.');
      lines.push('B: Chào ' + a + ' và các bạn! Phần này có khoảng ' + points.length + ' ý chính rất đáng nhớ, mình đi từng ý ngắn gọn thôi nha.');
      points.forEach(function (pt, idx) {
        lines.push('A: ' + viBridges[idx % viBridges.length]);
        lines.push('B: ' + viReactions[idx % viReactions.length] + pt);
      });
      lines.push('A: Cảm ơn ' + b + ' đã tóm gọn dễ hiểu. Hy vọng mọi người thấy hữu ích trước khi lật sang trang mới!');
      lines.push('B: Hẹn gặp lại các bạn ở chương kế tiếp nha!');
    }

    return {
      script: lines.join('\n'),
      lang: targetLang,
      srcLang: srcLang,
      translated: !!needTranslate && targetLang === 'vi'
    };
  }

  // Wrapper đồng bộ cũ để giữ tương thích nếu nơi khác gọi
  function buildOfflineScript(text, title, nameA, nameB) {
    var srcLang = detectLanguage(text + ' ' + (title || ''));
    var a = nameA || DEFAULT_HOST_A.label;
    var b = nameB || DEFAULT_HOST_B.label;
    var chTitle = title || (srcLang === 'en' ? 'this chapter' : 'chương này');
    var rawSum = (window.Translator && Translator.summarizeOffline)
      ? Translator.summarizeOffline(text, chTitle, 6)
      : String(text || '').slice(0, 1200);
    var points = rawSum.split(/\n+/)
      .map(function (l) { return l.trim(); })
      .filter(function (l) { return /^•/.test(l); })
      .map(stripBullet)
      .filter(Boolean)
      .map(function (p) { return trimForTts(p, 260); });
    if (!points.length) points = [trimForTts(text, 260)];
    var lines = [];
    if (srcLang === 'en') {
      lines.push('A: Welcome! ' + a + ' and ' + b + ' are covering ' + chTitle + '.');
      points.forEach(function (pt) {
        lines.push('A: What stands out next?');
        lines.push('B: ' + pt);
      });
      lines.push('B: See you in the next chapter!');
    } else {
      lines.push('A: Chào mọi người, mình là ' + a + ' và ' + b + '. Hôm nay tụi mình nói nhanh về ' + chTitle + '.');
      points.forEach(function (pt) {
        lines.push('A: Ý tiếp theo đáng chú ý là gì?');
        lines.push('B: ' + pt);
      });
      lines.push('B: Hẹn gặp lại các bạn ở chương kế tiếp!');
    }
    return lines.join('\n');
  }

  /* ---------- Phân tích kịch bản A: / B: ---------- */
  function parseScript(scriptText) {
    var rows = String(scriptText || '').split(/\r?\n/);
    var turns = [];
    rows.forEach(function (r) {
      var line = r.trim();
      if (!line) return;
      var m = line.match(/^(A|B|Host\s*1|Host\s*2|Minh\s*Anh|Quang\s*Huy|Ngọc\s*Lan|Thu\s*Hà|Yến\s*Nhi)\s*[:：\-]\s*(.+)$/i);
      if (m) {
        var tag = m[1].trim().toLowerCase();
        var speaker = (tag === 'b' || tag === 'host 2' || tag === 'host2' || tag.indexOf('quang') === 0) ? 'B' : 'A';
        var content = cleanDialogueText(m[2]);
        if (content) turns.push({ speaker: speaker, text: content });
      } else if (turns.length > 0) {
        var more = cleanDialogueText(line);
        if (more) turns[turns.length - 1].text += ' ' + more;
      } else {
        var first = cleanDialogueText(line);
        if (first) turns.push({ speaker: 'A', text: first });
      }
    });
    return turns;
  }

  /* ---------- Giải mã WAV PCM 16-bit & nối thành 1 tệp WAV ---------- */
  function decodeWavPcm(arrayBuf) {
    var d = new DataView(arrayBuf);
    if (arrayBuf.byteLength < 44) throw new Error('Dữ liệu WAV không hợp lệ.');
    var sr = d.getUint32(24, true);
    var offset = 12;
    var dataOffset = 44;
    var dataSize = arrayBuf.byteLength - 44;

    while (offset + 8 <= arrayBuf.byteLength) {
      var id = String.fromCharCode(
        d.getUint8(offset), d.getUint8(offset + 1),
        d.getUint8(offset + 2), d.getUint8(offset + 3)
      );
      var size = d.getUint32(offset + 4, true);
      if (id === 'data') {
        dataOffset = offset + 8;
        dataSize = Math.min(size, arrayBuf.byteLength - dataOffset);
        break;
      }
      offset += 8 + size;
    }

    var samples = Math.floor(dataSize / 2);
    var pcm = new Int16Array(samples);
    for (var i = 0; i < samples; i++) {
      pcm[i] = d.getInt16(dataOffset + i * 2, true);
    }
    return { pcm: pcm, sampleRate: sr };
  }

  function encodeWavFromInt16(chunks, sampleRate, gapMs) {
    var gapSamples = Math.round(sampleRate * ((gapMs || 340) / 1000));
    var total = 0;
    chunks.forEach(function (c, idx) {
      total += c.length;
      if (idx < chunks.length - 1) total += gapSamples;
    });

    var buf = new ArrayBuffer(44 + total * 2);
    var d = new DataView(buf);
    function str(o, s) { for (var i = 0; i < s.length; i++) d.setUint8(o + i, s.charCodeAt(i)); }
    str(0, 'RIFF');
    d.setUint32(4, 36 + total * 2, true);
    str(8, 'WAVE');
    str(12, 'fmt ');
    d.setUint32(16, 16, true);
    d.setUint16(20, 1, true);
    d.setUint16(22, 1, true);
    d.setUint32(24, sampleRate, true);
    d.setUint32(28, sampleRate * 2, true);
    d.setUint16(32, 2, true);
    d.setUint16(34, 16, true);
    str(36, 'data');
    d.setUint32(40, total * 2, true);

    var pos = 44;
    chunks.forEach(function (c, idx) {
      for (var i = 0; i < c.length; i++) {
        d.setInt16(pos, c[i], true);
        pos += 2;
      }
      if (idx < chunks.length - 1) pos += gapSamples * 2;
    });

    return new Blob([buf], { type: 'audio/wav' });
  }

  function findVoice(id) {
    var list = (window.TTS && TTS.builtinVoices) || [];
    return list.find(function (v) { return v.id === id; }) || list[0] || null;
  }

  async function renderPodcastWav(scriptText, opts, onProgress) {
    if (!window.TTS || !TTS.piper) {
      throw new Error('Không tìm thấy bộ giọng Piper offline.');
    }
    var turns = parseScript(scriptText);
    if (!turns.length) throw new Error('Kịch bản trống. Hãy nhấn “Tạo kịch bản” trước.');

    var vA = findVoice((opts && opts.voiceAId) || DEFAULT_HOST_A.id);
    var vB = findVoice((opts && opts.voiceBId) || DEFAULT_HOST_B.id);
    if (!vA || !vB) throw new Error('Không tìm thấy giọng đọc Piper.');

    var hasA = await TTS.piper.stored(vA.cacheKey || vA.id);
    var hasB = await TTS.piper.stored(vB.cacheKey || vB.id);
    if (!hasA || !hasB) {
      throw new Error('Chưa tải giọng Piper. Mở tab Cài đặt > Nguồn giọng đọc: Piper offline, chọn gói 5 giọng (Minh Anh / Quang Huy / Ngọc Lan…) và bấm “Tải giọng” trước nhé.');
    }

    var rate = (opts && opts.rate) ? Number(opts.rate) : 1.0;
    var chunks = [];
    var sampleRate = 22050;

    for (var i = 0; i < turns.length; i++) {
      var turn = turns[i];
      if (typeof onProgress === 'function') onProgress(i + 1, turns.length, turn.speaker);
      var voice = turn.speaker === 'B' ? vB : vA;
      var wavBlob = await TTS.piper.synth(voice, turn.text, rate);
      var ab = await wavBlob.arrayBuffer();
      var dec = decodeWavPcm(ab);
      sampleRate = dec.sampleRate;
      chunks.push(dec.pcm);
    }

    return encodeWavFromInt16(chunks, sampleRate, 340);
  }

  window.Podcast = {
    defaultHostA: DEFAULT_HOST_A,
    defaultHostB: DEFAULT_HOST_B,
    detectLanguage: detectLanguage,
    cleanAiScript: cleanAiScript,
    buildOfflineScript: buildOfflineScript,
    buildOfflineScriptAsync: buildOfflineScriptAsync,
    parseScript: parseScript,
    renderPodcastWav: renderPodcastWav
  };
})();
