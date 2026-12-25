/*
 * ambient.js - Nhạc nền & âm thanh dịu nhẹ khi đọc sách (100% offline, Web Audio API)
 * Không cần tải tệp MP3 ngoài, không cần CDN, chạy mượt cùng TTS (hỗ trợ tự giảm âm lượng khi đọc to).
 *
 * Các chế độ:
 * - off   : Tắt
 * - lofi  : Piano Lo-Fi êm (hợp âm maj7 / min7 nhẹ nhàng kèm vang mềm)
 * - rain  : Mưa rơi dịu (nhiễu hồng/nâu lọc thông thấp)
 * - waves : Sóng biển nhẹ (nhiễu ấm lên xuống theo nhịp chậm)
 * - pad   : Không gian thiền (warm ambient pad)
 * - night : Đêm yên tĩnh (gió nhẹ + chuông xa rất êm)
 */
(function () {
  'use strict';

  var STORAGE_KEY = 'ebook-reader:ambient';

  var PRESETS = [
    { id: 'off', name: 'Tắt' },
    { id: 'lofi', name: 'Piano Lo-Fi êm' },
    { id: 'rain', name: 'Mưa rơi dịu' },
    { id: 'waves', name: 'Sóng biển nhẹ' },
    { id: 'pad', name: 'Không gian thiền' },
    { id: 'night', name: 'Đêm yên tĩnh' }
  ];

  var ctx = null;
  var masterGain = null;
  var modeGain = null;
  var activeNodes = [];
  var timers = [];
  var state = loadState();
  var ducked = false;

  function loadState() {
    var def = { mode: 'off', volume: 0.35, duck: true };
    try {
      var raw = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      if (raw && typeof raw.mode === 'string') def.mode = raw.mode;
      if (raw && typeof raw.volume === 'number') def.volume = Math.max(0, Math.min(1, raw.volume));
      if (raw && typeof raw.duck === 'boolean') def.duck = raw.duck;
    } catch (e) {}
    return def;
  }

  function saveState() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {}
  }

  function ensureContext() {
    if (!ctx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) throw new Error('Trình duyệt không hỗ trợ Web Audio API.');
      ctx = new AC();
      masterGain = ctx.createGain();
      masterGain.gain.value = 0;
      masterGain.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(function () {});
    }
    return ctx;
  }

  function targetGain() {
    var base = state.volume * 0.48;
    return (ducked && state.duck) ? base * 0.42 : base;
  }

  function applyGain(rampSec) {
    if (!ctx || !masterGain) return;
    var now = ctx.currentTime;
    var g = state.mode === 'off' ? 0 : targetGain();
    try {
      masterGain.gain.cancelScheduledValues(now);
      masterGain.gain.setTargetAtTime(g, now, rampSec || 0.25);
    } catch (e) {
      masterGain.gain.value = g;
    }
  }

  function stopNodes() {
    timers.forEach(function (t) { clearInterval(t); clearTimeout(t); });
    timers = [];
    activeNodes.forEach(function (n) {
      try { if (typeof n.stop === 'function') n.stop(); } catch (e) {}
      try { if (typeof n.disconnect === 'function') n.disconnect(); } catch (e) {}
    });
    activeNodes = [];
    if (modeGain) {
      try { modeGain.disconnect(); } catch (e) {}
      modeGain = null;
    }
  }

  function createNoiseBuffer(c, type) {
    var len = c.sampleRate * 4;
    var buf = c.createBuffer(2, len, c.sampleRate);
    for (var ch = 0; ch < 2; ch++) {
      var data = buf.getChannelData(ch);
      if (type === 'brown') {
        var last = 0;
        for (var i = 0; i < len; i++) {
          var w = Math.random() * 2 - 1;
          last = (last + 0.02 * w) / 1.02;
          data[i] = last * 3.0;
        }
      } else {
        // Pink noise (Paul Kellet approximation)
        var b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
        for (var j = 0; j < len; j++) {
          var white = Math.random() * 2 - 1;
          b0 = 0.99886 * b0 + white * 0.0555179;
          b1 = 0.99332 * b1 + white * 0.0750759;
          b2 = 0.96900 * b2 + white * 0.1538520;
          b3 = 0.86650 * b3 + white * 0.3104856;
          b4 = 0.55000 * b4 + white * 0.5329522;
          b5 = -0.7616 * b5 - white * 0.0168980;
          data[j] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
          b6 = white * 0.115926;
        }
      }
    }
    return buf;
  }

  function startRain(c, out) {
    var src = c.createBufferSource();
    src.buffer = createNoiseBuffer(c, 'pink');
    src.loop = true;

    var lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1150;
    lp.Q.value = 0.5;

    var hp = c.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 180;

    // Gentle modulation so rain feels alive, not static
    var lfo = c.createOscillator();
    var lfoGain = c.createGain();
    lfo.frequency.value = 0.09;
    lfoGain.gain.value = 260;
    lfo.connect(lfoGain);
    lfoGain.connect(lp.frequency);

    src.connect(hp);
    hp.connect(lp);
    lp.connect(out);

    src.start();
    lfo.start();
    activeNodes.push(src, hp, lp, lfo, lfoGain);
  }

  function startWaves(c, out) {
    var src = c.createBufferSource();
    src.buffer = createNoiseBuffer(c, 'brown');
    src.loop = true;

    var lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 420;

    var swell = c.createGain();
    swell.gain.value = 0.55;

    var lfo = c.createOscillator();
    var lfoAmp = c.createGain();
    var lfoFreq = c.createGain();
    lfo.type = 'sine';
    lfo.frequency.value = 0.11; // ~9 giây một nhịp sóng
    lfoAmp.gain.value = 0.38;
    lfoFreq.gain.value = 290;

    lfo.connect(lfoAmp);
    lfoAmp.connect(swell.gain);
    lfo.connect(lfoFreq);
    lfoFreq.connect(lp.frequency);

    src.connect(lp);
    lp.connect(swell);
    swell.connect(out);

    src.start();
    lfo.start();
    activeNodes.push(src, lp, swell, lfo, lfoAmp, lfoFreq);
  }

  function startLofiPiano(c, out) {
    // Mềm mại: Cmaj7 -> Am7 -> Fmaj7 -> G6
    var chords = [
      [261.63, 329.63, 392.00, 493.88],
      [220.00, 261.63, 329.63, 392.00],
      [174.61, 220.00, 261.63, 329.63],
      [196.00, 246.94, 293.66, 329.63]
    ];
    var lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1200;
    lp.Q.value = 0.6;

    // Subtle echo/reverb feel via feedback delay
    var delay = c.createDelay();
    delay.delayTime.value = 0.42;
    var fb = c.createGain();
    fb.gain.value = 0.28;
    var wet = c.createGain();
    wet.gain.value = 0.32;

    lp.connect(out);
    lp.connect(delay);
    delay.connect(fb);
    fb.connect(delay);
    delay.connect(wet);
    wet.connect(out);

    activeNodes.push(lp, delay, fb, wet);

    var idx = 0;
    function playChord() {
      var notes = chords[idx % chords.length];
      idx++;
      var now = c.currentTime;
      notes.forEach(function (freq, ni) {
        var osc = c.createOscillator();
        var osc2 = c.createOscillator();
        var g = c.createGain();
        osc.type = 'triangle';
        osc2.type = 'sine';
        osc.frequency.value = freq;
        osc2.frequency.value = freq * 2;

        var g2 = c.createGain();
        g2.gain.value = 0.14;

        var t0 = now + ni * 0.12;
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.linearRampToValueAtTime(0.11, t0 + 0.18);
        g.gain.exponentialRampToValueAtTime(0.0008, t0 + 4.4);

        osc.connect(g);
        osc2.connect(g2);
        g2.connect(g);
        g.connect(lp);

        osc.start(t0);
        osc2.start(t0);
        osc.stop(t0 + 4.6);
        osc2.stop(t0 + 4.6);
      });
    }

    // Tiny soft vinyl/room air underneath
    var room = c.createBufferSource();
    room.buffer = createNoiseBuffer(c, 'pink');
    room.loop = true;
    var roomLp = c.createBiquadFilter();
    roomLp.type = 'lowpass';
    roomLp.frequency.value = 500;
    var roomGain = c.createGain();
    roomGain.gain.value = 0.08;
    room.connect(roomLp);
    roomLp.connect(roomGain);
    roomGain.connect(out);
    room.start();
    activeNodes.push(room, roomLp, roomGain);

    playChord();
    timers.push(setInterval(playChord, 4600));
  }

  function startPad(c, out) {
    // Warm ambient drone (F2, C3, E3, A3) with slow detune breathing
    var freqs = [87.31, 130.81, 164.81, 220.00];
    var lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 520;
    lp.Q.value = 0.7;

    var lfo = c.createOscillator();
    var lfoGain = c.createGain();
    lfo.frequency.value = 0.07;
    lfoGain.gain.value = 180;
    lfo.connect(lfoGain);
    lfoGain.connect(lp.frequency);
    lp.connect(out);
    lfo.start();
    activeNodes.push(lp, lfo, lfoGain);

    freqs.forEach(function (f, i) {
      var o = c.createOscillator();
      var g = c.createGain();
      o.type = i % 2 === 0 ? 'sine' : 'triangle';
      o.frequency.value = f;
      o.detune.value = (i - 1.5) * 4;
      g.gain.value = 0.14 / (1 + i * 0.15);
      o.connect(g);
      g.connect(lp);
      o.start();
      activeNodes.push(o, g);
    });
  }

  function startNight(c, out) {
    // Soft night breeze + occasional gentle bell harmonic
    var src = c.createBufferSource();
    src.buffer = createNoiseBuffer(c, 'brown');
    src.loop = true;
    var lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 360;
    var bg = c.createGain();
    bg.gain.value = 0.45;
    src.connect(lp);
    lp.connect(bg);
    bg.connect(out);
    src.start();
    activeNodes.push(src, lp, bg);

    var scale = [523.25, 587.33, 659.25, 783.99, 880.00];
    function chime() {
      var f = scale[Math.floor(Math.random() * scale.length)];
      var now = c.currentTime;
      var o = c.createOscillator();
      var g = c.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(0.055, now + 0.06);
      g.gain.exponentialRampToValueAtTime(0.0005, now + 3.2);
      o.connect(g);
      g.connect(out);
      o.start(now);
      o.stop(now + 3.3);
    }
    chime();
    timers.push(setInterval(chime, 4800));
  }

  function startMode(mode) {
    stopNodes();
    if (!mode || mode === 'off') {
      state.mode = 'off';
      saveState();
      applyGain(0.35);
      return;
    }
    var c = ensureContext();
    state.mode = mode;
    saveState();

    modeGain = c.createGain();
    modeGain.gain.value = 1;
    modeGain.connect(masterGain);

    if (mode === 'rain') startRain(c, modeGain);
    else if (mode === 'waves') startWaves(c, modeGain);
    else if (mode === 'lofi') startLofiPiano(c, modeGain);
    else if (mode === 'pad') startPad(c, modeGain);
    else if (mode === 'night') startNight(c, modeGain);

    applyGain(0.5);
  }

  var Ambient = {
    presets: PRESETS,
    getState: function () { return { mode: state.mode, volume: state.volume, duck: state.duck }; },
    setMode: function (mode) {
      startMode(mode);
      return Ambient.getState();
    },
    setVolume: function (vol) {
      state.volume = Math.max(0, Math.min(1, Number(vol) || 0));
      saveState();
      applyGain(0.15);
    },
    setDuck: function (enabled) {
      state.duck = !!enabled;
      saveState();
      applyGain(0.2);
    },
    setSpeaking: function (speaking) {
      ducked = !!speaking;
      applyGain(0.3);
    },
    stop: function () {
      startMode('off');
    }
  };

  window.Ambient = Ambient;
})();
