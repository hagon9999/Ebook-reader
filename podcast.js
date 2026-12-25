/*
 * podcast.js - Tạo bản Podcast đối thoại 2 giọng cho từng chương
 *
 * Hỗ trợ 2 hướng:
 * 1) Offline (mẫu hỏi–đáp từ ý chính bằng Translator.summarizeOffline, không cần mạng/AI)
 * 2) AI viết kịch bản [ALPHA] (dùng API AI tương thích OpenAI qua Translator.podcastScript)
 *
 * Tổng hợp âm thanh:
 * - Ghép 2 giọng Piper offline (mặc định Minh Anh + Quang Huy trong gói CakeByVPBank)
 * - Đọc PCM từ từng WAV trả về bởi TTS.piper.synth(), chèn khoảng lặng tự nhiên (~340ms)
 * - Xuất thành 1 tệp WAV duy nhất để nghe ngay trong side panel hoặc tải về máy.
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

  /* ---------- Hướng 1: Kịch bản hỏi–đáp Offline từ ý cốt lõi ---------- */
  function buildOfflineScript(text, title, nameA, nameB) {
    var a = nameA || DEFAULT_HOST_A.label;
    var b = nameB || DEFAULT_HOST_B.label;
    var chTitle = title || 'chương này';
    var rawSum = (window.Translator && Translator.summarizeOffline)
      ? Translator.summarizeOffline(text, chTitle, 6)
      : String(text || '').slice(0, 1200);

    var points = rawSum.split(/\n+/)
      .map(function (l) { return l.trim(); })
      .filter(function (l) { return /^•/.test(l); })
      .map(stripBullet)
      .filter(Boolean);

    if (!points.length) {
      points = [String(text || '').replace(/\s+/g, ' ').trim().slice(0, 260)];
    }

    var prompts = [
      'Điểm đầu tiên đáng chú ý nhất trong ' + chTitle + ' là gì?',
      'Ý tiếp theo nổi bật ra sao?',
      'Vậy còn một chi tiết quan trọng khác nữa thì sao?',
      'Nghe thú vị đấy, có điểm nào nên nhớ thêm không?',
      'Còn phần chốt lại ý chính thì sao?',
      'Và điểm cuối cùng khép lại phần này là gì?'
    ];

    var lines = [];
    lines.push('A: Xin chào các bạn đang nghe bản tóm tắt podcast ngắn cho ' + chTitle + '. Hôm nay ' + a + ' và ' + b + ' sẽ điểm lại nhanh những ý cốt lõi nhất.');
    lines.push('B: Chào ' + a + ' và mọi người. Mình tóm gọn lại thành ' + points.length + ' ý chính để dễ nắm bắt nhé.');

    points.forEach(function (pt, idx) {
      lines.push('A: ' + prompts[idx % prompts.length]);
      lines.push('B: ' + pt);
    });

    lines.push('A: Cảm ơn ' + b + '. Hy vọng bản podcast ngắn này giúp bạn nhớ nhanh nội dung trước khi đọc tiếp.');
    lines.push('B: Hẹn gặp lại các bạn ở chương tiếp theo!');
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
        var content = m[2].replace(/\s+/g, ' ').trim();
        if (content) turns.push({ speaker: speaker, text: content });
      } else if (turns.length > 0) {
        turns[turns.length - 1].text += ' ' + line;
      } else {
        turns.push({ speaker: 'A', text: line });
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
    buildOfflineScript: buildOfflineScript,
    parseScript: parseScript,
    renderPodcastWav: renderPodcastWav
  };
})();
