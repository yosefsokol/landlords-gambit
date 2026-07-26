/* Tiny WebAudio sound effects — no audio files needed. */
'use strict';
(function () {
  let ctx = null;
  let muted = false;
  function ac() {
    if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }
  function tone(freq, dur, type = 'sine', gain = 0.08, when = 0) {
    if (muted) return;
    try {
      const a = ac();
      const o = a.createOscillator(), g = a.createGain();
      o.type = type; o.frequency.value = freq;
      g.gain.setValueAtTime(gain, a.currentTime + when);
      g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + when + dur);
      o.connect(g); g.connect(a.destination);
      o.start(a.currentTime + when); o.stop(a.currentTime + when + dur + 0.02);
    } catch (e) { /* audio unavailable */ }
  }
  function noise(dur, gain = 0.05, when = 0) {
    if (muted) return;
    try {
      const a = ac();
      const buf = a.createBuffer(1, a.sampleRate * dur, a.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
      const s = a.createBufferSource(), g = a.createGain();
      s.buffer = buf; g.gain.value = gain;
      s.connect(g); g.connect(a.destination);
      s.start(a.currentTime + when);
    } catch (e) { /* audio unavailable */ }
  }
  const SFX = {
    setMuted(m) { muted = m; },
    isMuted() { return muted; },
    dice() { noise(0.08, 0.09); noise(0.07, 0.07, 0.09); noise(0.06, 0.05, 0.17); },
    step() { tone(520, 0.05, 'triangle', 0.04); },
    cash() { tone(880, 0.08, 'sine', 0.06); tone(1320, 0.1, 'sine', 0.05, 0.07); },
    pay() { tone(392, 0.1, 'sine', 0.06); tone(294, 0.14, 'sine', 0.05, 0.09); },
    buy() { tone(660, 0.07, 'triangle', 0.06); tone(880, 0.07, 'triangle', 0.06, 0.07); tone(1100, 0.12, 'triangle', 0.06, 0.14); },
    card() { noise(0.12, 0.04); tone(740, 0.08, 'sine', 0.04, 0.05); },
    jail() { tone(220, 0.25, 'sawtooth', 0.05); tone(196, 0.3, 'sawtooth', 0.05, 0.2); },
    build() { tone(500, 0.05, 'square', 0.04); tone(640, 0.05, 'square', 0.04, 0.06); },
    win() { [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.25, 'triangle', 0.08, i * 0.15)); },
    bankrupt() { [392, 330, 262, 196].forEach((f, i) => tone(f, 0.22, 'sawtooth', 0.05, i * 0.14)); },
    click() { tone(700, 0.03, 'triangle', 0.03); },
  };
  window.SFX = SFX;
})();
