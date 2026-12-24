/*
 * piper-worker.js - Web Worker cục bộ cho Chrome Extension (Manifest V3).
 *
 * Nạp thư viện ONNX Runtime Web và Piper Phonemizer từ thư mục `lib/`
 * ngay trong extension thay vì từ CDN ngoài (vốn bị MV3 CSP chặn).
 */
'use strict';

var sessions = {}, cfgs = {}, chain = Promise.resolve(), phonMod = null, curLines = null;
var LIB_BASE = new URL('lib/', self.location.href).href;

function reply(id, msg, tr) {
  msg.id = id;
  self.postMessage(msg, tr || []);
}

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
      if (p.slice(-5) === '.wasm') return LIB_BASE + 'piper_phonemize.wasm';
      if (p.slice(-5) === '.data') return LIB_BASE + 'piper_phonemize.data';
      return p;
    }
  });
}

function runPhonemizer(mod, text, voice) {
  curLines = [];
  try {
    mod.callMain(['-l', voice, '--input', JSON.stringify([{ text: text }]), '--espeak_data', '/espeak-ng-data']);
  } catch (e) {}
  var out = curLines.map(function (l) {
    try { return JSON.parse(l).phoneme_ids; } catch (e) { return null; }
  }).filter(function (x) { return x && x.length; });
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

function i64(arr) {
  return BigInt64Array.from(arr, function (x) { return BigInt(x); });
}

function handle(m) {
  if (m.cmd === 'init') {
    try {
      importScripts(LIB_BASE + 'ort.min.js', LIB_BASE + 'piper_phonemize.js');
    } catch (e) {
      return Promise.reject(new Error('Chưa có thư viện cục bộ trong thư mục lib/ (ort.min.js, piper_phonemize.js). Hãy tải đủ 6 tệp vào thư mục lib/ rồi Reload extension.'));
    }
    ort.env.wasm.wasmPaths = LIB_BASE;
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
    delete sessions[m.voice];
    delete cfgs[m.voice];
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
