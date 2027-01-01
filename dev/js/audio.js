// Loano FPS - synthesized sound effects (Web Audio, no files)
let ctx = null, master = null, noiseBuf = null;

export function audioInit() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain(); master.gain.value = 0.45; master.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  } catch { ctx = null; }
}
export function setVolume(v) { if (master) master.gain.value = v; }

const vol = (d) => 1 / (1 + (d || 0) / 12);

function noise(dur, filterType, freq, q, gain, attack = 0.002, when = 0) {
  if (!ctx) return;
  const t = ctx.currentTime + when;
  const src = ctx.createBufferSource(); src.buffer = noiseBuf;
  const f = ctx.createBiquadFilter(); f.type = filterType; f.frequency.value = freq; f.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(f); f.connect(g); g.connect(master);
  src.start(t, Math.random() * 1.5); src.stop(t + dur + 0.05);
}
function tone(type, f0, f1, dur, gain, when = 0) {
  if (!ctx) return;
  const t = ctx.currentTime + when;
  const o = ctx.createOscillator(); o.type = type;
  o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(gain, t + 0.005);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.05);
}

let rainG = null, windG = null, windF = null;
function loops() {
  if (!ctx || rainG) return;
  const mk = (type, freq, q) => {
    const src = ctx.createBufferSource(); src.buffer = noiseBuf; src.loop = true;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain(); g.gain.value = 0;
    src.connect(f); f.connect(g); g.connect(master); src.start();
    return [g, f];
  };
  [rainG] = mk('highpass', 1400, 0.5);
  [windG, windF] = mk('bandpass', 380, 0.8);
}

export const SFX = {
  // continuous rain hiss and wind, following the weather
  rainLevel(rain, wind) {
    if (!ctx) return; loops();
    const t = ctx.currentTime;
    rainG.gain.setTargetAtTime(0.32 * rain, t, 0.5);
    windG.gain.setTargetAtTime(Math.min(0.35, Math.max(0, wind - 3) * 0.025), t, 0.8);
    windF.frequency.setTargetAtTime(260 + wind * 22 + Math.sin(t * 0.7) * 60, t, 0.5);
  },
  thunder(d) {
    const v = Math.min(1, 900 / (d + 300));
    noise(0.15, 'lowpass', 2500, 0.7, 0.5 * v);
    noise(2.8 + Math.random() * 2, 'lowpass', 160 + 200 * v, 0.9, 0.9 * v, 0.08);
    noise(2.0, 'lowpass', 90, 1.2, 0.7 * v, 0.3, 0.4);
  },
  pistol() { noise(0.16, 'bandpass', 1900, 0.9, 0.9); tone('sine', 160, 60, 0.12, 0.6); },
  rifle() { noise(0.35, 'lowpass', 2600, 0.7, 1.0); tone('sine', 110, 40, 0.25, 0.9); noise(0.6, 'bandpass', 500, 0.5, 0.15, 0.02, 0.05); },
  mg() { noise(0.09, 'bandpass', 1500, 1.1, 0.7); tone('square', 120, 60, 0.05, 0.12); },
  minigun() { noise(0.06, 'bandpass', 2200, 1.4, 0.45); },
  spin(level) { tone('sawtooth', 60 + 220 * level, 80 + 260 * level, 0.08, 0.04 + 0.05 * level); },
  rpg() { noise(0.5, 'lowpass', 900, 0.6, 0.8); noise(0.9, 'bandpass', 3000, 0.4, 0.2, 0.05); },
  explosion(d) { const v = vol(d); noise(1.6, 'lowpass', 500, 0.4, 1.2 * v, 0.004); tone('sine', 70, 25, 1.0, 1.0 * v); noise(0.4, 'bandpass', 2400, 0.5, 0.4 * v); },
  empty() { tone('square', 900, 700, 0.03, 0.15); },
  hit() { tone('triangle', 520, 380, 0.05, 0.12); },
  hurt() { tone('square', 180, 80, 0.22, 0.35); noise(0.2, 'lowpass', 800, 0.8, 0.4); },
  pickup() { tone('sine', 660, 660, 0.08, 0.3); tone('sine', 990, 990, 0.12, 0.3, 0.08); },
  growl(kind, d) {
    const v = vol(d) * 0.6;
    if (kind === 'gull') { tone('square', 1400, 900, 0.18, 0.12 * v); tone('square', 1500, 1000, 0.15, 0.1 * v, 0.2); return; }
    if (kind === 'crab') { noise(0.25, 'highpass', 3000, 2, 0.25 * v); return; }
    if (kind === 'wraith') { const w = vol(d) * 1.2; tone('sawtooth', 900, 1500, 0.9, 0.22 * w); tone('sawtooth', 620, 1100, 0.9, 0.18 * w, 0.05); noise(1.0, 'bandpass', 2500, 3, 0.25 * w); return; }
    const f = kind === 'brute' ? 55 : kind === 'spitter' ? 140 : 90;
    tone('sawtooth', f * 1.4, f, 0.5, 0.35 * v); noise(0.45, 'lowpass', 400, 1.5, 0.3 * v);
  },
  death(kind, d) {
    const v = vol(d);
    if (kind === 'gull') { tone('square', 1200, 300, 0.3, 0.15 * v); return; }
    if (kind === 'wraith') { tone('sawtooth', 1400, 120, 1.6, 0.4); noise(1.4, 'lowpass', 1200, 1, 0.5); return; }
    tone('sawtooth', kind === 'brute' ? 90 : 160, 30, 0.7, 0.35 * v); noise(0.5, 'lowpass', 600, 1, 0.35 * v);
  },
  fireball(d) { const v = vol(d); noise(0.5, 'lowpass', 1400, 0.8, 0.5 * v); tone('sine', 300, 80, 0.4, 0.3 * v); },
  windup(d) { const v = vol(d) * 0.5; tone('sawtooth', 70, 140, 0.35, 0.3 * v); },
  spit(d) { noise(0.25, 'bandpass', 700, 2, 0.4 * vol(d)); },
  splat(d) { noise(0.2, 'lowpass', 900, 1, 0.5 * vol(d)); },
};
