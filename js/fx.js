// 演出: 音（その場で合成。音の素材は使わない）・紙吹雪・振動

let ac = null;
let enabled = true;

export function setSound(on) { enabled = !!on; }
export function soundOn() { return enabled; }

// 音はさわったあとでないと鳴らせないので、最初にさわったときに用意する
export function primeAudio() {
  if (ac) { if (ac.state === 'suspended') ac.resume().catch(() => {}); return; }
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) ac = new AC();
  } catch {}
}

function ready() {
  if (!enabled || !ac) return false;
  if (ac.state === 'suspended') ac.resume().catch(() => {});
  return ac.state !== 'closed';
}

function tone(freq, start, dur, { type = 'sine', vol = 0.15, to = null } = {}) {
  const t = ac.currentTime + start;
  const o = ac.createOscillator();
  const g = ac.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(vol, t + 0.004);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(ac.destination);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function noise(start, dur, { vol = 0.2, freq = 3000, q = 1 } = {}) {
  const t = ac.currentTime + start;
  const len = Math.max(1, Math.floor(ac.sampleRate * dur));
  const buf = ac.createBuffer(1, len, ac.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
  const src = ac.createBufferSource();
  src.buffer = buf;
  const f = ac.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.value = freq;
  f.Q.value = q;
  const g = ac.createGain();
  g.gain.value = vol;
  src.connect(f).connect(g).connect(ac.destination);
  src.start(t);
}

// ダイヤルを回す「コッ」
export function sTick() {
  if (!ready()) return;
  noise(0, 0.025, { vol: 0.35, freq: 4200, q: 3 });
  tone(1800, 0, 0.02, { type: 'square', vol: 0.03 });
}

// はずれ「ガチャッ」
export function sMiss() {
  if (!ready()) return;
  noise(0, 0.06, { vol: 0.5, freq: 1800, q: 2 });
  noise(0.07, 0.08, { vol: 0.4, freq: 900, q: 2 });
  tone(140, 0.02, 0.12, { type: 'triangle', vol: 0.12, to: 90 });
}

// 試し済み「ブッ」
export function sDeny() {
  if (!ready()) return;
  tone(180, 0, 0.12, { type: 'square', vol: 0.05 });
}

// 開いた「カチッ」＋きらきら
export function sOpen() {
  if (!ready()) return;
  noise(0, 0.03, { vol: 0.6, freq: 5000, q: 4 });
  noise(0.09, 0.04, { vol: 0.7, freq: 3200, q: 4 });
  tone(2600, 0.09, 0.4, { type: 'sine', vol: 0.05 });
  const notes = [784, 988, 1175, 1568, 1976];
  notes.forEach((f, i) => tone(f, 0.25 + i * 0.07, 0.6, { type: 'triangle', vol: 0.09 }));
  tone(392, 0.25, 1.1, { type: 'sine', vol: 0.08 });
}

// 次の段「ジャキン」
export function sStage() {
  if (!ready()) return;
  noise(0, 0.05, { vol: 0.4, freq: 2500, q: 2 });
  tone(523, 0.05, 0.25, { type: 'triangle', vol: 0.07 });
  tone(784, 0.15, 0.35, { type: 'triangle', vol: 0.07 });
}

export function vibrate(p) {
  try { if (navigator.vibrate) navigator.vibrate(p); } catch {}
}

// ---------- 紙吹雪 ----------

const COLORS = ['#f4c95d', '#e8a33c', '#fff3c4', '#d9dee4', '#9fb4c7', '#ff6b5b', '#4fd1b5', '#ffd166'];
let parts = [];
let raf = 0;
let cv = null;

export function confetti(x, y, n = 160) {
  cv = cv || document.querySelector('#fx');
  if (!cv) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) n = Math.min(n, 30);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  cv.width = innerWidth * dpr;
  cv.height = innerHeight * dpr;
  cv.getContext('2d').setTransform(dpr, 0, 0, dpr, 0, 0);
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.3;
    const v = 6 + Math.random() * 9;
    parts.push({
      x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 2,
      w: 5 + Math.random() * 6, h: 3 + Math.random() * 5,
      r: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.4,
      c: COLORS[(Math.random() * COLORS.length) | 0], life: 0, max: 120 + Math.random() * 80,
    });
  }
  if (!raf) raf = requestAnimationFrame(step);
}

function step() {
  const g = cv.getContext('2d');
  g.clearRect(0, 0, innerWidth, innerHeight);
  parts = parts.filter((p) => p.life < p.max && p.y < innerHeight + 40);
  for (const p of parts) {
    p.life++;
    p.vy += 0.28;
    p.vx *= 0.985;
    p.vy *= 0.985;
    p.x += p.vx;
    p.y += p.vy;
    p.r += p.vr;
    g.save();
    g.globalAlpha = Math.max(0, 1 - p.life / p.max);
    g.translate(p.x, p.y);
    g.rotate(p.r);
    g.fillStyle = p.c;
    g.fillRect(-p.w / 2, -p.h / 2, p.w, Math.abs(Math.cos(p.r * 2)) * p.h + 1);
    g.restore();
  }
  if (parts.length) raf = requestAnimationFrame(step);
  else { raf = 0; g.clearRect(0, 0, innerWidth, innerHeight); }
}
