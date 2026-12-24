/*
 * tts.js - Hai nguồn giọng đọc ngoài giọng có sẵn của trình duyệt.
 *
 * 1) Piper (chạy offline trong trình duyệt): tải model giọng tiếng Việt về một lần,
 *    lưu trong IndexedDB, sau đó tạo giọng bằng ONNX Runtime Web (WebAssembly)
 *    trong một Web Worker để không làm đơ trang.
 *    Hỗ trợ model nhiều người nói (multi-speaker): các giọng dùng chung `cacheKey`
 *    chỉ cần tải 1 lần nhưng dùng được tất cả người nói (sid).
 * 2) API TTS tương thích OpenAI (POST {base}/audio/speech).
 *
 * Model giọng tiếng Việt miễn phí (MIT) lấy từ Hugging Face:
 * - rhasspy/piper-voices (3 giọng: Vais1000, 25hours, Vivos)
 * - CakeByVPBank/piper-pgl-v4-vi_VN-version39_epoch39 (5 giọng: Ngọc Lan, Minh Anh, Quang Huy, Thu Hà, Yến Nhi)
 */
(function () {
  'use strict';

  var CDN = {
    ortJs: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.18.0/dist/ort.min.js',
    ortBase: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.18.0/dist/',
    phonJs: 'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize.js',
    phonBase: 'https://cdn.jsdelivr.net/npm/@diffusionstudio/piper-wasm@1.0.0/build/piper_phonemize'
  };
  var HF = 'https://huggingface.co/rhasspy/piper-voices/resolve/main/vi/vi_VN/';
  var CAKE_ONNX = 'https://huggingface.co/CakeByVPBank/piper-pgl-v4-vi_VN-version39_epoch39/resolve/main/vi_VN-csa-voice-piper-v3-medium.onnx';
  var CAKE_CACHE = 'vi_VN-csa-voice-piper-v3-medium';

  var BUILTIN = [
    /* --- 3 giọng từ rhasspy/piper-voices (MIT) --- */
    {
      id: 'vi_VN-vais1000-medium',
      name: 'Vais1000 · Miền Bắc (chất lượng vừa, ~63 MB)',
      onnx: HF + 'vais1000/medium/vi_VN-vais1000-medium.onnx'
    },
    {
      id: 'vi_VN-25hours_single-low',
      name: '25hours (nhẹ, ~63 MB)',
      onnx: HF + '25hours_single/low/vi_VN-25hours_single-low.onnx'
    },
    {
      id: 'vi_VN-vivos-x_low',
      name: 'Vivos (rất nhẹ, chất lượng thấp)',
      onnx: HF + 'vivos/x_low/vi_VN-vivos-x_low.onnx'
    },
    /* --- 5 giọng từ CakeByVPBank Piper v3 Multi-Speaker (MIT, tải 1 lần dùng chung) --- */
    {
      id: 'vi_VN-cake-v3-ngoclan',
      cacheKey: CAKE_CACHE,
      sid: 0,
      lengthScale: 1.0,
      name: 'Ngọc Lan · Nữ miền Bắc (tải chung gói 5 giọng)',
      onnx: CAKE_ONNX
    },
    {
      id: 'vi_VN-cake-v3-minhanh',
      cacheKey: CAKE_CACHE,
      sid: 1,
      lengthScale: 1.2,
      name: 'Minh Anh · Nữ miền Bắc, rõ ràng (gói 5 giọng)',
      onnx: CAKE_ONNX
    },
    {
      id: 'vi_VN-cake-v3-quanghuy',
      cacheKey: CAKE_CACHE,
      sid: 2,
      lengthScale: 1.2,
      name: 'Quang Huy · Nam miền Bắc (gói 5 giọng)',
      onnx: CAKE_ONNX
    },
    {
      id: 'vi_VN-cake-v3-thuha',
      cacheKey: CAKE_CACHE,
      sid: 3,
      lengthScale: 1.2,
      name: 'Thu Hà · Nữ miền Bắc, dịu nhẹ (gói 5 giọng)',
      onnx: CAKE_ONNX
    },
    {
      id: 'vi_VN-cake-v3-yennhi',
      cacheKey: CAKE_CACHE,
      sid: 4,
      lengthScale: 1.0,
      name: 'Yến Nhi · Nữ miền Nam (gói 5 giọng)',
      onnx: CAKE_ONNX
    }
  ];

  function resolveCacheKey(idOrVoice) {
    if (idOrVoice && typeof idOrVoice === 'object') return idOrVoice.cacheKey || idOrVoice.id;
    for (var i = 0; i < BUILTIN.length; i++) {
      if (BUILTIN[i].id === idOrVoice) return BUILTIN[i].cacheKey || BUILTIN[i].id;
    }
    return idOrVoice;
  }

  /* ---------- IndexedDB: lưu model đã tải ---------- */
  function openDb() {
    return new Promise(function (res, rej) {
      var r = indexedDB.open('ebook-reader-tts', 1);
      r.onupgradeneeded = function () { r.result.createObjectStore('kv'); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
  }
  function kv(mode, fn) {
    return openDb().then(function (d) {
      return new Promise(function (res, rej) {
        var tx = d.transaction('kv', mode), req = fn(tx.objectStore('kv'));
        tx.oncomplete = function () { d.close(); res(req ? req.result : undefined); };
        tx.onerror = tx.onabort = function () { d.close(); rej(tx.error || new Error('Không ghi được vào bộ nhớ trình duyệt.')); };
      });
    });
  }
  function kvGet(k) { return kv('readonly', function (s) { return s.get(k); }); }
  function kvSet(k, v) { return kv('readwrite', function (s) { return s.put(v, k); }); }
  function kvDel(k) { return kv('readwrite', function (s) { return s.delete(k); }); }

  /* ---------- tải model có tiến trình ---------- */
  function fetchBlob(url, onProgress) {
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('Không tải được ' + url.split('/').pop() + ' (mã ' + r.status + ').');
      var total = +(r.headers.get('Content-Length') || 0), loaded = 0, chunks = [];
      if (!r.body || !r.body.getReader) return r.blob();
      var rd = r.body.getReader();
      function pump() {
        return rd.read().then(function (x) {
          if (x.done) return new Blob(chunks, { type: 'application/octet-stream' });
          chunks.push(x.value); loaded += x.value.length;
          if (onProgress) onProgress(loaded, total);
          return pump();
        });
      }
      return pump();
    });
  }

  /* ---------- Worker: phiên âm + suy luận ONNX ---------- */
  function workerMain() {
    var C, sessions = {}, cfgs = {}, chain = Promise.resolve(), phonMod = null, curLines = null;

    function reply(id, msg, tr) { msg.id = id; self.postMessage(msg, tr || []); }
    self.onmessage = function (e) {
      var m = e.data;
      chain = chain.then(function () { return handle(m); }).then(
        function (r) { reply(m.id, r.msg, r.tr); },
        function (err) { reply(m.id, { error: String(err && err.message ? err.message : err) }); }
      );
    };

    function newPhonemizer() {
      return createPiperPhonemize({
        print: function (l) { if (curLines) curLines.push(l); },
        printErr: function () {},
        locateFile: function (p) {
          if (p.slice(-5) === '.wasm') return C.phonBase + '.wasm';
          if (p.slice(-5) === '.data') return C.phonBase + '.data';
          return p;
        }
      });
    }
    function runPhonemizer(mod, text, voice) {
      curLines = [];
      try { mod.callMain(['-l', voice, '--input', JSON.stringify([{ text: text }]), '--espeak_data', '/espeak-ng-data']); } catch (e) {}
      var out = curLines.map(function (l) { try { return JSON.parse(l).phoneme_ids; } catch (e) { return null; } }).filter(function (x) { return x && x.length; });
      curLines = null;
      return out;
    }
    function phonemize(text, voice) {
      var p = phonMod ? Promise.resolve(phonMod) : newPhonemizer().then(function (m) { phonMod = m; return m; });
      return p.then(function (mod) {
        var ids = runPhonemizer(mod, text, voice);
        if (ids.length || !phonMod) return ids;
        phonMod = null; /* module đã đóng sau lần chạy trước: tạo lại */
        return newPhonemizer().then(function (m2) { phonMod = m2; return runPhonemizer(m2, text, voice); });
      });
    }

    function i64(arr) { return BigInt64Array.from(arr, function (x) { return BigInt(x); }); }

    function handle(m) {
      if (m.cmd === 'init') {
        C = m.cdn;
        importScripts(C.ortJs, C.phonJs);
        ort.env.wasm.wasmPaths = C.ortBase;
        ort.env.wasm.numThreads = 1;
        return Promise.resolve({ msg: { ok: true } });
      }
      if (m.cmd === 'load') {
        cfgs[m.voice] = JSON.parse(m.cfg);
        return ort.InferenceSession.create(new Uint8Array(m.model), { executionProviders: ['wasm'] }).then(function (s) {
          sessions[m.voice] = s;
          return { msg: { ok: true } };
        });
      }
      if (m.cmd === 'drop') {
        delete sessions[m.voice]; delete cfgs[m.voice];
        return Promise.resolve({ msg: { ok: true } });
      }
      if (m.cmd === 'synth') {
        var cfg = cfgs[m.voice], sess = sessions[m.voice];
        if (!sess) return Promise.reject(new Error('Giọng đọc chưa được nạp.'));
        var espeak = (cfg.espeak && cfg.espeak.voice) || 'vi';
        return phonemize(m.text, espeak).then(function (lines) {
          if (!lines.length) throw new Error('SKIP: không phiên âm được câu này.');
          var inf = cfg.inference || {};
          var ns = inf.noise_scale != null ? inf.noise_scale : 0.667;
          var baseLs = m.lengthScale != null ? m.lengthScale : (inf.length_scale != null ? inf.length_scale : 1);
          var ls = baseLs / (m.rate || 1);
          var nw = inf.noise_w != null ? inf.noise_w : 0.8;
          var maxSpeakers = cfg.num_speakers || 1;
          var multi = maxSpeakers > 1 || (cfg.speaker_id_map && Object.keys(cfg.speaker_id_map).length > 0);
          var sid = Math.max(0, Math.min(Math.max(0, maxSpeakers - 1), m.sid | 0));
          var sr = (cfg.audio && cfg.audio.sample_rate) || 22050;
          var parts = [], seq = Promise.resolve();
          lines.forEach(function (ids) {
            seq = seq.then(function () {
              var feeds = {
                input: new ort.Tensor('int64', i64(ids), [1, ids.length]),
                input_lengths: new ort.Tensor('int64', i64([ids.length]), [1]),
                scales: new ort.Tensor('float32', Float32Array.from([ns, ls, nw]), [3])
              };
              if (multi) feeds.sid = new ort.Tensor('int64', i64([sid]), [1]);
              return sess.run(feeds).then(function (out) { parts.push(Float32Array.from(out.output.data)); });
            });
          });
          return seq.then(function () {
            var gap = Math.round(sr * 0.12), total = 0;
            parts.forEach(function (p, i) { total += p.length + (i ? gap : 0); });
            var pcm = new Float32Array(total), pos = 0;
            parts.forEach(function (p, i) { if (i) pos += gap; pcm.set(p, pos); pos += p.length; });
            return { msg: { pcm: pcm, sr: sr }, tr: [pcm.buffer] };
          });
        });
      }
      return Promise.reject(new Error('Lệnh không hợp lệ'));
    }
  }

  var worker = null, pending = {}, seq = 0, readyP = null, loadP = {};
  var statusCb = null;
  function say(s) { if (statusCb) statusCb(s); }

  function failAll(err) {
    Object.keys(pending).forEach(function (id) { var p = pending[id]; delete pending[id]; p.rej(err); });
    worker = null; readyP = null; loadP = {};
  }
  function getWorker() {
    if (worker) return worker;
    var w = new Worker('piper-worker.js');
    w.onmessage = function (e) {
      var m = e.data, p = pending[m.id];
      if (!p) return;
      delete pending[m.id];
      if (m.error) p.rej(new Error(m.error)); else p.res(m);
    };
    w.onerror = function (e) {
      if (e && e.preventDefault) e.preventDefault();
      failAll(new Error('Không khởi động được piper-worker.js hoặc thiếu thư viện cục bộ trong thư mục lib/.'));
    };
    worker = w;
    return w;
  }
  function call(msg, transfer) {
    return new Promise(function (res, rej) {
      var id = ++seq;
      pending[id] = { res: res, rej: rej };
      msg.id = id;
      getWorker().postMessage(msg, transfer || []);
    });
  }
  function ensureReady() {
    if (!readyP) readyP = call({ cmd: 'init', cdn: CDN }).catch(function (e) { readyP = null; throw e; });
    return readyP;
  }
  function ensureVoice(v) {
    var key = resolveCacheKey(v);
    if (loadP[key]) return loadP[key];
    var p = Promise.all([kvGet('cfg:' + key), kvGet('onnx:' + key)]).then(function (r) {
      if (!r[0] || !r[1]) throw new Error('Giọng này chưa được tải. Mở Tùy chỉnh để tải giọng trước.');
      say('loading');
      return r[1].arrayBuffer().then(function (buf) {
        return ensureReady().then(function () { return call({ cmd: 'load', voice: key, cfg: r[0], model: buf }, [buf]); });
      });
    }).then(function () { say('ready'); }, function (e) { delete loadP[key]; say('ready'); throw e; });
    loadP[key] = p;
    return p;
  }

  function wavBlob(pcm, sr) {
    var n = pcm.length, buf = new ArrayBuffer(44 + n * 2), d = new DataView(buf);
    function str(o, s) { for (var i = 0; i < s.length; i++) d.setUint8(o + i, s.charCodeAt(i)); }
    str(0, 'RIFF'); d.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
    d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true);
    d.setUint32(24, sr, true); d.setUint32(28, sr * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true);
    str(36, 'data'); d.setUint32(40, n * 2, true);
    for (var i = 0; i < n; i++) {
      var s = Math.max(-1, Math.min(1, pcm[i]));
      d.setInt16(44 + i * 2, s < 0 ? s * 32768 : s * 32767, true);
    }
    return new Blob([buf], { type: 'audio/wav' });
  }

  var piper = {
    supported: typeof Worker !== 'undefined' && typeof indexedDB !== 'undefined',
    onStatus: function (cb) { statusCb = cb; },
    stored: function (id) {
      var key = resolveCacheKey(id);
      return kvGet('onnx:' + key).then(function (x) { return !!x; }, function () { return false; });
    },
    download: function (voice, onProgress) {
      var key = resolveCacheKey(voice);
      return fetch(voice.onnx + '.json').then(function (r) {
        if (!r.ok) throw new Error('Không tải được tệp cấu hình giọng (mã ' + r.status + ').');
        return r.text();
      }).then(function (txt) {
        var cfg = JSON.parse(txt);
        if (!cfg.audio || !cfg.audio.sample_rate) throw new Error('Tệp cấu hình không đúng định dạng Piper.');
        return fetchBlob(voice.onnx, onProgress).then(function (blob) {
          return kvSet('cfg:' + key, txt).then(function () { return kvSet('onnx:' + key, blob); });
        });
      });
    },
    remove: function (id) {
      var key = resolveCacheKey(id);
      delete loadP[key];
      var w = worker ? call({ cmd: 'drop', voice: key }).catch(function () {}) : Promise.resolve();
      return w.then(function () { return kvDel('onnx:' + key); }).then(function () { return kvDel('cfg:' + key); });
    },
    synth: function (voice, text, rate) {
      var key = resolveCacheKey(voice);
      return ensureVoice(voice).then(function () {
        return call({
          cmd: 'synth',
          voice: key,
          text: text,
          rate: rate || 1,
          sid: voice.sid || 0,
          lengthScale: voice.lengthScale != null ? voice.lengthScale : null
        });
      }).then(function (r) { return wavBlob(r.pcm, r.sr); });
    }
  };

  /* ---------- API TTS tương thích OpenAI ---------- */
  var api = {
    synth: function (c, text, rate) {
      var base = (c.apiBase || 'https://api.openai.com/v1').replace(/\/+$/, '');
      var headers = { 'Content-Type': 'application/json' };
      if (c.apiKey) headers.Authorization = 'Bearer ' + c.apiKey;
      return fetch(base + '/audio/speech', {
        method: 'POST', headers: headers,
        body: JSON.stringify({
          model: c.apiModel || 'tts-1', input: text, voice: c.apiVoice || 'alloy',
          response_format: 'mp3', speed: Math.max(0.25, Math.min(4, rate || 1))
        })
      }).then(function (r) {
        if (!r.ok) return r.text().then(function (t) { throw new Error('API trả về lỗi ' + r.status + ': ' + t.slice(0, 160)); });
        return r.blob();
      }).then(function (b) { return b.type && b.type.indexOf('audio') === 0 ? b : new Blob([b], { type: 'audio/mpeg' }); });
    }
  };

  window.TTS = { builtinVoices: BUILTIN, piper: piper, api: api };
})();
