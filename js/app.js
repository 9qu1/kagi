// みんなで鍵解除の画面
import { VERSION, Bits, BLOCK, groups, pad } from './shared/rules.js?v=0.1.1';
import { Net, getBin, getJson, postJson } from './net.js?v=0.1.1';
import { PAGE_URL, IS_LOCAL, HASHTAG, SITE_LABEL } from './config.js?v=0.1.1';
import { makeCard } from './share-card.js?v=0.1.1';
import * as fx from './fx.js?v=0.1.1';

// ---------- 小さな道具 ----------

const $ = (s) => document.querySelector(s);
function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'style') e.style.cssText = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'disabled' || k === 'hidden') e[k] = !!v;
    else e.setAttribute(k, v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : String(c));
  return e;
}
const LS = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};
const fmt = (n) => Math.floor(n || 0).toLocaleString('ja-JP');
// 大きい数（1億・1,000万）
function fmtBig(n) {
  if (n >= 1e8 && n % 1e8 === 0) return `${n / 1e8}億`;
  if (n >= 1e4 && n % 1e4 === 0) return `${fmt(n / 1e4)}万`;
  return fmt(n);
}
function fmtPct(a, N) {
  if (!a) return '0%';
  const p = (a / N) * 100;
  if (a >= N) return '100%';
  if (p < 0.01) return '0.01%未満';
  if (p < 1) return `${p.toFixed(2)}%`;
  return `${Math.min(99.9, p).toFixed(1)}%`;
}
function fmtDur(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}秒`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m}分${s % 60}秒` : `${m}分`;
  const h = Math.floor(m / 60);
  if (h < 24) return m % 60 ? `${h}時間${m % 60}分` : `${h}時間`;
  const d = Math.floor(h / 24);
  return h % 24 ? `${d}日${h % 24}時間` : `${d}日`;
}
function randInt(n) {
  const a = new Uint32Array(1);
  const lim = 0x100000000 - (0x100000000 % n);
  for (;;) { crypto.getRandomValues(a); if (a[0] < lim) return a[0] % n; }
}
const tag = (w) => `#${pad(w || 0, 4)}`;
// スマホ・タブレット（X のリンクは同じタブで開く）。iPad は Mac の名乗りで指が使える
const MOBILE = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));

// 端末の印（名前はサーバーがここから決める。自由入力はなし）
function devToken() {
  let t = LS.get('kagi-dev');
  if (!t || !/^[A-Za-z0-9_-]{16,64}$/.test(t)) {
    const chars = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    t = Array.from({ length: 24 }, () => chars[randInt(chars.length)]).join('');
    LS.set('kagi-dev', t);
  }
  return t;
}

// ---------- 状態 ----------

const Q = new URLSearchParams(location.search);
const S = {
  ready: false,
  ep: null,
  stage: null, // { sid, k, N, phase, tried, players, nextAt, opened }
  bits: null,
  records: [],
  best: 0,
  on: 0,
  lim: null,
  skew: 0,
  me: null,
  digits: [0],
  cur: 0,
  path: [],
  sel: null,
  busy: false,
  picking: false,
  coolUntil: 0,
  bucket: null,
  mine: new Set(),
  pend: new Set(),
  feed: [],
  ring: [], // 直近の変化（塊を読んだあとに当てなおす）
  loading: false,
  again: false,
  fails: 0,
  blockReq: new Set(),
  celSid: 0,
  sound: LS.get('kagi-sound') !== '0',
};
fx.setSound(S.sound);
const now = () => Date.now() + S.skew;
const K = () => S.stage?.k || 1;
const dialNum = () => parseInt(S.digits.join(''), 10) || 0;

// ---------- 通信 ----------

const net = new Net({
  dev: devToken(),
  wsQuery: IS_LOCAL && Q.get('devip') ? `devip=${encodeURIComponent(Q.get('devip'))}` : '',
  onSeq, onOk, onStale, onOn, onStatus, onReload,
});

function onOk(m) {
  if (m.me) S.me = m.me;
  if (typeof m.on === 'number') S.on = m.on;
  if ('lim' in m) S.lim = m.lim;
  if (m.now) S.skew = m.now - Date.now();
  scheduleRender();
}

function onStale(m) {
  onOk(m);
  loadSnap();
}

function onOn(on) {
  if (typeof on === 'number') S.on = on;
  renderStatus();
}

function onReload(v) {
  const last = Number(sessionStorage.getItem('kagi-reload') || 0);
  if (Date.now() - last < 20000) { toast(`新しい版（${v}）があります。読みなおしてください`); return; }
  try { sessionStorage.setItem('kagi-reload', String(Date.now())); } catch {}
  location.reload();
}

function onStatus(s) {
  const b = $('#netband');
  clearTimeout(onStatus.t);
  if (s === 'down') {
    b.className = '';
    b.textContent = '📡 通信が切れました。つなぎ直し中…';
    b.hidden = false;
  } else if (s === 'back') {
    b.className = 'ok';
    b.textContent = 'つながりました！';
    b.hidden = false;
    onStatus.t = setTimeout(() => { b.hidden = true; }, 1600);
  } else {
    b.hidden = true;
  }
}

// 番号つきの変化（試された番号・解錠・次の段）
function onSeq(m) {
  if (m.t === 'd') {
    if (!S.stage || m.s !== S.stage.sid || !S.bits) { loadSnap(); return; }
    const n = Array.isArray(m.n) ? m.n : [];
    const w = Array.isArray(m.w) ? m.w : [];
    let took = false;
    const dn = dialNum();
    for (const x of n) {
      if (!Number.isInteger(x)) continue;
      S.bits.set(x);
      if (x === dn && !S.pend.has(x) && !S.mine.has(x)) took = true;
    }
    S.stage.tried = S.bits.total;
    if (Number.isInteger(m.p)) S.stage.players = m.p;
    S.ring.push({ seq: m.seq, n });
    if (S.ring.length > 300) S.ring.shift();
    addTriesToFeed(n, w);
    pingCells(n);
    if (took && S.stage.phase === 'play') {
      toast(`先をこされた！ ${pad(dn, K())} はいま試されました`);
      fx.sDeny();
    }
    scheduleRender();
    return;
  }
  if (m.t === 'open') {
    if (!S.stage || m.s !== S.stage.sid) { loadSnap(); return; }
    const rec = m.rec;
    S.stage.phase = 'open';
    S.stage.opened = rec;
    S.stage.nextAt = m.nextAt;
    if (!S.records.some((r) => r.sid === rec.sid)) S.records.push(rec);
    S.best = m.best || Math.max(S.best, rec.k);
    pushFeed({ sys: true, text: `🔓 ${rec.by} が ${rec.k}桁の鍵を開けた！（答え ${rec.answer}）` });
    celebrate(rec, true);
    scheduleRender();
    return;
  }
  if (m.t === 'stage') {
    newStage(m.stage, m.records, m.best);
  }
}

// 次の段（または全段クリア）
function newStage(st, records, best) {
  const prevK = S.stage?.k;
  S.stage = st;
  if (Array.isArray(records)) S.records = records;
  if (typeof best === 'number') S.best = best;
  S.bits = new Bits(st.k);
  S.ring = [];
  S.blockReq.clear();
  S.mine = new Set();
  S.pend.clear();
  S.sel = null;
  S.path = [];
  S.cur = 0;
  saveMine();
  if (st.phase === 'done') {
    showDone();
  } else {
    S.digits = Array(st.k).fill(0);
    hideCelebrate();
    $('#lock').classList.remove('opened');
    if (prevK !== st.k) buildDials();
    else paintDials();
    $('#lock').classList.add('fresh');
    setTimeout(() => $('#lock').classList.remove('fresh'), 900);
    pushFeed({ sys: true, text: `🔐 ${st.k}桁の鍵がはじまった（${fmtBig(st.N)}通り）` });
    toast(`${st.k}桁の鍵がはじまりました！`);
    fx.sStage();
  }
  buildGrid();
  render();
}

// HTTP で全部を取りなおす（6桁まではビット列ごと、7〜8桁は塊ごとの数）
async function loadSnap() {
  if (S.loading) { S.again = true; return; }
  S.loading = true;
  net.hold();
  const r = await getBin('/api/bits');
  S.loading = false;
  if (r.error) {
    net.holding = false;
    net.held = [];
    S.fails++;
    setTimeout(loadSnap, Math.min(15000, 1000 * 2 ** Math.min(S.fails, 4)));
    if (!S.ready) $('#st-odds').textContent = '📡 読み込めませんでした。つなぎ直し中…';
    return;
  }
  S.fails = 0;
  try {
    const buf = r.buf;
    const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    const len = dv.getUint32(0, true);
    const st = JSON.parse(new TextDecoder().decode(buf.subarray(4, 4 + len)));
    applySnap(st, buf.subarray(4 + len));
    net.release(st.seq, st.ep);
  } catch (e) {
    console.error(e);
    net.holding = false;
    net.held = [];
  }
  if (S.again) { S.again = false; loadSnap(); }
}

function applySnap(st, payload) {
  const same = S.stage && S.stage.sid === st.stage.sid && S.ep === st.ep && S.stage.k === st.stage.k;
  const prevK = S.stage?.k;
  S.ep = st.ep;
  S.stage = st.stage;
  S.records = st.records || [];
  S.best = st.best || 0;
  if (typeof st.on === 'number') S.on = st.on;
  S.lim = st.lim ?? null;
  S.skew = st.now - Date.now();
  const k = st.stage.k;
  const bits = new Bits(k, { known: st.kind === 'bits' });
  if (st.kind === 'bits') {
    bits.putAll(payload);
  } else {
    const dv = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
    const c = new Uint32Array(bits.nb);
    for (let i = 0; i < bits.nb && i * 2 + 1 < payload.length; i++) c[i] = dv.getUint16(i * 2, true);
    bits.setCounts(c);
  }
  S.bits = bits;
  S.stage.tried = bits.total;
  S.ring = [];
  S.blockReq.clear();
  if (!same) {
    S.digits = Array(k).fill(0);
    S.path = [];
    S.cur = 0;
    S.sel = null;
    loadMine();
  }
  // 自分が試した番号（全部のビット列があるときだけ。塊ごとの数しかないときは、塊を読んだときに当てる＝二重に数えない）
  if (bits.known) for (const n of S.mine) if (n < bits.N) bits.set(n);
  S.stage.tried = bits.total;
  S.ready = true;
  if (prevK !== k || !$('#dials').children.length) buildDials();
  buildGrid();
  if (st.stage.phase === 'open' && st.stage.opened) celebrate(st.stage.opened, false);
  else if (st.stage.phase === 'done') showDone();
  else hideCelebrate();
  render();
}

// 7〜8桁: 地図でたどった先・ダイヤルの番号の塊を読む
function needBlock(b) {
  if (!S.bits || S.bits.known || S.bits.isLoaded(b) || S.blockReq.has(b)) return;
  S.blockReq.add(b);
  const sid = S.stage.sid;
  getBin(`/api/block?s=${sid}&b=${b}`).then((r) => {
    if (!S.stage || S.stage.sid !== sid) return;
    if (r.error) {
      S.blockReq.delete(b);
      if (r.status === 409) loadSnap();
      else setTimeout(scheduleRender, 2000);
      return;
    }
    const dv = new DataView(r.buf.buffer, r.buf.byteOffset, r.buf.byteLength);
    const seq = dv.getUint32(0, true);
    if (dv.getUint32(4, true) !== sid) return;
    S.bits.putBlock(b, r.buf.subarray(8));
    // 読んだ時点より後の変化を当てなおす（同じ番号は二重に数えない）
    for (const d of S.ring) if (d.seq > seq) for (const n of d.n) if (Math.floor(n / BLOCK) === b) S.bits.set(n);
    for (const n of S.mine) if (Math.floor(n / BLOCK) === b) S.bits.set(n);
    S.stage.tried = S.bits.total;
    scheduleRender();
  });
}

// 自分が試した番号（読みなおしても「あなたが試した」と出せるように）
function saveMine() {
  if (!S.stage) return;
  LS.set('kagi-mine', JSON.stringify({ ep: S.ep, sid: S.stage.sid, n: [...S.mine].slice(-500) }));
}
function loadMine() {
  S.mine = new Set();
  try {
    const j = JSON.parse(LS.get('kagi-mine') || 'null');
    if (j && j.ep === S.ep && j.sid === S.stage.sid && Array.isArray(j.n)) for (const n of j.n) if (Number.isInteger(n)) S.mine.add(n);
  } catch {}
}

// ---------- 回数制限（画面の側の目安。決めるのはサーバー） ----------

function localWait(t) {
  const L = S.lim?.dev;
  if (!L) return 0;
  const b = S.bucket || { t: L.burst, at: t };
  const lv = Math.min(L.burst, b.t + ((t - b.at) / 1000) * L.rate);
  return lv >= 1 ? 0 : Math.ceil(((1 - lv) / L.rate) * 1000);
}
function localUse(t) {
  const L = S.lim?.dev;
  if (!L) return;
  const b = S.bucket || { t: L.burst, at: t };
  const lv = Math.min(L.burst, b.t + ((t - b.at) / 1000) * L.rate);
  S.bucket = { t: Math.max(0, lv - 1), at: t };
}
function coolTicker() {
  clearInterval(coolTicker.t);
  coolTicker.t = setInterval(() => {
    renderOpenBtn();
    if (Date.now() >= S.coolUntil) { clearInterval(coolTicker.t); renderOpenBtn(); }
  }, 100);
}

// ---------- 試す・おまかせ ----------

async function doOpen() {
  fx.primeAudio();
  if (!S.ready || S.busy || !S.stage || S.stage.phase !== 'play') return;
  const n = dialNum();
  const k = K();
  if (S.bits.has(n) === true) {
    toast(`${pad(n, k)} はもう試されています`, true);
    fx.sDeny();
    shake();
    return;
  }
  const t = Date.now();
  if (t < S.coolUntil) return;
  const w = localWait(t);
  if (w) {
    S.coolUntil = t + w;
    coolTicker();
    renderOpenBtn();
    return;
  }
  S.busy = true;
  S.pend.add(n);
  renderOpenBtn();
  const sid = S.stage.sid;
  window.kazoe?.('play', 'visit'); // 遊ばれた回数（何回試しても1回）
  const r = await net.ask({ t: 'try', s: sid, n });
  S.busy = false;
  S.pend.delete(n);
  if (r.error !== 'offline' && r.error !== 'net') localUse(Date.now());
  const same = S.stage && S.stage.sid === sid;
  if (r.ok) {
    if (same) {
      S.mine.add(n);
      saveMine();
      S.bits.set(n);
      S.stage.tried = S.bits.total;
    }
    if (!r.hit) {
      fx.sMiss();
      fx.vibrate(18);
      shake();
      toast(`はずれ… ${pad(n, k)} ではありませんでした`);
    }
  } else if (r.error === 'tried') {
    if (same) { S.bits.set(n); S.stage.tried = S.bits.total; }
    toast('もう誰かが試しました。ほかの番号をどうぞ', true);
    fx.sDeny();
  } else if (r.error === 'rate') {
    S.coolUntil = Date.now() + (r.wait || 1000);
    coolTicker();
    toast('少し待ってね（1秒に1回くらいまで）');
  } else if (r.error === 'stage' || r.error === 'hello') {
    toast(r.msg || '鍵が変わりました');
    if (r.error === 'stage') loadSnap();
    else net.hello();
  } else {
    toast(r.msg || 'うまくいきませんでした', true);
  }
  render();
}

async function doPick() {
  fx.primeAudio();
  if (!S.ready || !S.stage || S.stage.phase !== 'play' || S.picking) return;
  const b = S.bits;
  if (b.known) {
    const u = b.untried;
    if (u <= 0) { toast('まだ試していない番号がありません'); return; }
    let n = null;
    for (let i = 0; i < 5 && (n == null || S.pend.has(n)); i++) n = b.pick(randInt(u));
    if (n == null) return;
    setNumber(n, true);
    return;
  }
  // 7〜8桁で塊を全部は持っていない → サーバーに選んでもらう
  S.picking = true;
  renderOpenBtn();
  const r = await net.ask({ t: 'pick' });
  S.picking = false;
  if (r.ok && S.stage && r.s === S.stage.sid) setNumber(r.n, true);
  else if (!r.ok) toast(r.msg || 'うまくいきませんでした', r.error !== 'rate');
  renderOpenBtn();
}

// ---------- ダイヤル ----------

function buildDials() {
  const box = $('#dials');
  const k = K();
  box.replaceChildren();
  box.style.setProperty('--n', k);
  box.dataset.n = k;
  S.dialEls = [];
  for (let i = 0; i < k; i++) {
    const strip = el('div', { class: 'dial-strip' });
    const win = el('div', { class: 'dial-win', role: 'spinbutton', tabindex: '0', 'aria-label': `${i + 1}桁目（タップで数字キー）`, 'aria-valuemin': '0', 'aria-valuemax': '9' }, strip);
    const up = el('button', { class: 'dial-btn up', type: 'button', 'aria-label': `${i + 1}桁目を上げる`, onclick: () => turn(i, 1) }, el('i'));
    const dn = el('button', { class: 'dial-btn down', type: 'button', 'aria-label': `${i + 1}桁目を下げる`, onclick: () => turn(i, -1) }, el('i'));
    const d = el('div', { class: 'dial', 'data-i': i }, up, win, dn);
    attachDrag(win, i);
    box.append(d);
    S.dialEls.push({ d, win, strip });
  }
  paintDials();
}

function paintDial(i) {
  const e = S.dialEls?.[i];
  if (!e) return;
  const v = S.digits[i];
  const kids = [];
  for (let o = -2; o <= 2; o++) kids.push(el('span', { class: o === 0 ? 'cur' : '' }, String((v + o + 10) % 10)));
  e.strip.replaceChildren(...kids);
  e.win.setAttribute('aria-valuenow', String(v));
  e.d.classList.toggle('on', i === S.cur && !$('#keypad').hidden);
}

function paintDials() {
  for (let i = 0; i < (S.dialEls?.length || 0); i++) paintDial(i);
}

// 回す（上へ: 数字がふえる。下の数字が上がってくる）
function roll(i, dir, spin = false) {
  const e = S.dialEls?.[i];
  if (!e) return;
  const h = e.strip.firstChild?.getBoundingClientRect().height || 40;
  try {
    if (spin) {
      e.strip.animate([{ transform: `translateY(${-h * 4}px)`, filter: 'blur(2px)' }, { transform: 'translateY(0)', filter: 'blur(0)' }], { duration: 380 + i * 70, easing: 'cubic-bezier(.15,.85,.3,1)' });
    } else {
      e.strip.animate([{ transform: `translateY(${dir * h}px)` }, { transform: 'translateY(0)' }], { duration: 130, easing: 'cubic-bezier(.2,.8,.3,1)' });
    }
  } catch {}
}

function turn(i, dir) {
  fx.primeAudio();
  S.digits[i] = (S.digits[i] + dir + 10) % 10;
  S.cur = i;
  paintDial(i);
  roll(i, dir);
  fx.sTick();
  dialChanged();
}

function setDigit(i, v) {
  const old = S.digits[i];
  S.digits[i] = v;
  paintDial(i);
  if (old !== v) roll(i, v > old ? 1 : -1);
  fx.sTick();
  dialChanged();
}

// 番号をまるごとセット（おまかせ・地図から）
function setNumber(n, spin) {
  const k = K();
  S.digits = pad(n, k).split('').map(Number);
  S.sel = n;
  paintDials();
  if (spin) for (let i = 0; i < k; i++) roll(i, 1, true);
  fx.sTick();
  dialChanged(true);
}

function dialChanged(keepSel) {
  if (!keepSel) S.sel = null;
  const n = dialNum();
  clearTimeout(dialChanged.t);
  if (S.bits && !S.bits.known) dialChanged.t = setTimeout(() => needBlock(Math.floor(dialNum() / BLOCK)), 250);
  void n;
  renderOpenBtn();
  renderHint();
  renderHere();
  renderMapSel();
}

function attachDrag(win, i) {
  let y0 = null;
  let moved = 0;
  let acc = 0;
  win.addEventListener('pointerdown', (e) => {
    fx.primeAudio();
    y0 = e.clientY;
    moved = 0;
    acc = 0;
    try { win.setPointerCapture(e.pointerId); } catch {}
  });
  win.addEventListener('pointermove', (e) => {
    if (y0 == null) return;
    const dy = e.clientY - y0;
    y0 = e.clientY;
    moved += Math.abs(dy);
    acc += dy;
    const step = Math.max(16, win.clientHeight * 0.32);
    while (acc <= -step) { acc += step; turn(i, 1); }
    while (acc >= step) { acc -= step; turn(i, -1); }
  });
  win.addEventListener('pointerup', () => {
    if (y0 == null) return;
    y0 = null;
    if (moved < 6) openKeypad(i);
  });
  win.addEventListener('pointercancel', () => { y0 = null; });
  win.addEventListener('wheel', (e) => { e.preventDefault(); turn(i, e.deltaY < 0 ? 1 : -1); }, { passive: false });
}

// ---------- 数字キー ----------

function buildKeypad() {
  const keys = $('#kp-keys');
  const mk = (label, fn, cls = '') => el('button', { class: `kp-key ${cls}`, type: 'button', onclick: fn }, label);
  const list = [];
  for (const v of [1, 2, 3, 4, 5, 6, 7, 8, 9]) list.push(mk(String(v), () => keyDigit(v)));
  list.push(mk('◀', () => moveCur(-1), 'sub'), mk('0', () => keyDigit(0)), mk('▶', () => moveCur(1), 'sub'));
  list.push(mk('あける', () => { closeKeypad(); doOpen(); }, 'go'));
  keys.replaceChildren(...list);
  $('#kp-close').onclick = closeKeypad;
}

function openKeypad(i) {
  S.cur = i;
  $('#keypad').hidden = false;
  document.body.classList.add('kp-open');
  updateKeypad();
}

function closeKeypad() {
  $('#keypad').hidden = true;
  document.body.classList.remove('kp-open');
  paintDials();
}

function updateKeypad() {
  $('#kp-pos').textContent = `${S.cur + 1}桁目を入れる（${K()}桁中）`;
  paintDials();
}

function keyDigit(v) {
  fx.primeAudio();
  setDigit(S.cur, v);
  if (S.cur < K() - 1) S.cur++;
  updateKeypad();
}

function moveCur(d) {
  S.cur = Math.max(0, Math.min(K() - 1, S.cur + d));
  updateKeypad();
}

// ---------- 番号の地図 ----------

// いま見ている段: 上の桁から2桁ずつ（奇数桁の最初は1桁）
function view() {
  const k = K();
  const g = groups(k);
  const lvl = Math.min(S.path.length, g.length - 1);
  const prefix = S.path.slice(0, lvl).join('');
  const gs = g[lvl];
  const r = k - prefix.length - gs;
  const cell = 10 ** r;
  const cells = 10 ** gs;
  const base = (prefix ? parseInt(prefix, 10) : 0) * cells * cell;
  return { k, g, lvl, prefix, gs, r, cell, cells, base, final: r === 0 };
}

let gridKey = '';
function buildGrid() {
  if (!S.stage) return;
  const v = view();
  const key = `${S.stage.sid}:${v.prefix}:${v.k}`;
  const grid = $('#grid');
  if (key !== gridKey) {
    gridKey = key;
    const list = [];
    for (let i = 0; i < v.cells; i++) list.push(el('button', { class: 'cell', type: 'button', 'data-i': i }, pad(i, v.gs)));
    grid.replaceChildren(...list);
    grid.className = `grid ${v.cells === 10 ? 'g10' : 'g100'} ${v.final ? 'final' : 'agg'}`;
  }
  renderMap();
}

function renderMap() {
  if (!S.stage || !S.bits) return;
  const v = view();
  const grid = $('#grid');
  const dn = dialNum();
  let need = -1;
  for (let i = 0; i < v.cells; i++) {
    const c = grid.children[i];
    if (!c) break;
    const a = v.base + i * v.cell;
    const tried = S.bits.count(a, v.cell);
    let cls = 'cell';
    let p = 0;
    if (tried == null) {
      cls += ' unk';
      need = Math.floor(a / BLOCK);
    } else if (v.final) {
      if (tried) cls += S.mine.has(a) ? ' x mine' : ' x';
      else cls += ' free';
    } else {
      p = tried / v.cell;
      if (tried >= v.cell) cls += ' full';
      else if (tried) cls += ' some';
    }
    if (dn >= a && dn < a + v.cell) cls += ' here';
    if (v.final && S.sel === a) cls += ' sel';
    if (c.dataset.cls !== cls) { c.className = cls; c.dataset.cls = cls; }
    // 濃さ: 少しでも試されていれば見えるように（平方根で）
    const shade = p > 0 ? (0.16 + 0.84 * Math.sqrt(p)).toFixed(3) : '0';
    if (c.dataset.p !== shade) { c.style.setProperty('--p', shade); c.dataset.p = shade; }
    const full = pad(a, v.k).slice(0, v.prefix.length + v.gs) + '□'.repeat(v.r);
    const label = v.final
      ? `${pad(a, v.k)}（${tried ? '試し済み' : 'まだ'}）`
      : `${full}（試した ${fmt(tried || 0)} / ${fmtBig(v.cell)}）`;
    if (c.getAttribute('aria-label') !== label) { c.setAttribute('aria-label', label); c.title = label; }
  }
  if (need >= 0) needBlock(need);
  renderCrumbs(v);
}

function renderCrumbs(v) {
  const k = v.k;
  const box = $('#crumbs');
  const items = [el('button', { class: `crumb ${v.lvl === 0 ? 'on' : ''}`, type: 'button', onclick: () => goPath([]) }, 'ぜんぶ')];
  let acc = '';
  for (let j = 0; j < v.lvl; j++) {
    acc += S.path[j];
    const p = S.path.slice(0, j + 1);
    items.push(el('span', { class: 'sep', 'aria-hidden': 'true' }, '›'));
    items.push(el('button', { class: `crumb ${j === v.lvl - 1 ? 'on' : ''}`, type: 'button', onclick: () => goPath(p) }, acc + '□'.repeat(k - acc.length)));
  }
  const sig = items.map((x) => x.textContent + x.className).join('|');
  if (box.dataset.sig !== sig) { box.replaceChildren(...items); box.dataset.sig = sig; }
  const span = v.cells * v.cell;
  const tried = S.bits.count(v.base, span);
  const head = v.lvl ? `${v.prefix}${'□'.repeat(k - v.prefix.length)}` : 'ぜんぶ';
  $('#map-sum').textContent = tried == null ? `${head}: 読み込み中…` : `${head}: 試した ${fmt(tried)} / ${fmtBig(span)}（${fmtPct(tried, span)}）`;
  $('#map-dial').hidden = k <= 2;
}

function goPath(p) {
  S.path = p;
  buildGrid();
}

function onGridClick(e) {
  const c = e.target.closest('.cell');
  if (!c || !S.stage || !S.bits) return;
  fx.primeAudio();
  const i = Number(c.dataset.i);
  const v = view();
  const a = v.base + i * v.cell;
  if (v.final) {
    const t = S.bits.has(a);
    if (t === true) {
      toast(`${pad(a, v.k)} はもう試されています`, true);
      fx.sDeny();
      return;
    }
    if (t == null) return;
    setNumber(a, false);
    S.sel = a;
    renderMap();
    renderMapSel();
    return;
  }
  S.path = [...S.path.slice(0, v.lvl), pad(i, v.gs)];
  fx.sTick();
  buildGrid();
}

// ダイヤルの番号がある場所へ
function mapToDial() {
  const k = K();
  const g = groups(k);
  const s = pad(dialNum(), k);
  const p = [];
  let o = 0;
  for (let j = 0; j < g.length - 1; j++) { p.push(s.slice(o, o + g[j])); o += g[j]; }
  goPath(p);
}

function renderHere() {
  if (!S.stage) return;
  const v = view();
  const dn = dialNum();
  const grid = $('#grid');
  for (const c of grid.querySelectorAll('.here')) c.classList.remove('here');
  const off = dn - v.base;
  if (off >= 0 && off < v.cells * v.cell) grid.children[Math.floor(off / v.cell)]?.classList.add('here');
}

function renderMapSel() {
  const box = $('#map-sel');
  const show = S.sel != null && S.sel === dialNum() && S.stage?.phase === 'play';
  box.hidden = !show;
  if (show) {
    $('#map-sel-n').textContent = pad(S.sel, K());
    const b = $('#map-open');
    b.disabled = $('#btn-open').disabled;
    b.textContent = $('#btn-open').disabled ? $('#bo-label').textContent : 'この番号であける';
  }
}

// 試された番号のマスを光らせる
function pingCells(list) {
  if (!S.stage) return;
  const v = view();
  const grid = $('#grid');
  let c = 0;
  for (const n of list) {
    const off = n - v.base;
    if (off < 0 || off >= v.cells * v.cell) continue;
    const e = grid.children[Math.floor(off / v.cell)];
    if (!e) continue;
    e.classList.remove('ping');
    void e.offsetWidth;
    e.classList.add('ping');
    if (++c > 40) break;
  }
}

// ---------- みんなの動き ----------

function pushFeed(item) {
  S.feed.unshift({ ...item, at: Date.now() });
  if (S.feed.length > 30) S.feed.length = 30;
  renderFeed();
}

function addTriesToFeed(list, who) {
  const k = K();
  const show = Math.min(list.length, 3);
  const items = [];
  for (let j = list.length - show; j < list.length; j++) {
    const n = list[j];
    const mine = S.mine.has(n) || S.pend.has(n);
    items.push({ mine, who: mine ? 'あなた' : tag(who[j]), num: pad(n, k) });
  }
  if (list.length > show) S.feed.unshift({ more: list.length - show, at: Date.now() });
  for (const it of items) S.feed.unshift({ ...it, at: Date.now() });
  if (S.feed.length > 30) S.feed.length = 30;
  renderFeed();
}

function renderFeed() {
  const box = $('#feed');
  if (!S.feed.length) return;
  const rows = S.feed.slice(0, 7).map((f, i) => {
    if (f.sys) return el('li', { class: 'sys' }, f.text);
    if (f.more) return el('li', { class: 'more' }, `…ほか ${fmt(f.more)}件`);
    return el('li', { class: f.mine ? 'mine' : '', style: `--i:${i}` }, el('span', { class: 'fw' }, f.who), ' が ', el('b', { class: 'fn' }, f.num), ' を試した');
  });
  box.replaceChildren(...rows);
}

// ---------- 表示 ----------

let rq = 0;
function scheduleRender() {
  if (rq) return;
  const run = () => { if (!rq) return; rq = 0; render(); };
  rq = requestAnimationFrame(run) || 1;
  setTimeout(run, 150);
}

function render() {
  renderStatus();
  renderOpenBtn();
  renderHint();
  renderMap();
  renderMapSel();
  renderRecords();
  renderShare();
  renderMe();
}

function renderStatus() {
  if (!S.stage) return;
  const st = S.stage;
  $('#st-k').textContent = st.k;
  $('#st-on').textContent = fmt(Math.max(1, S.on));
  $('#st-tried').textContent = fmt(st.tried);
  $('#st-N').textContent = fmtBig(st.N);
  $('#st-pct').textContent = fmtPct(st.tried, st.N);
  $('#st-bar').style.width = `${Math.min(100, (st.tried / st.N) * 100)}%`;
  $('#best-k').textContent = S.best;
  const left = st.N - st.tried;
  const odds = $('#st-odds');
  const sig = `${st.phase}:${left}`;
  if (odds.dataset.sig !== sig) {
    odds.dataset.sig = sig;
    if (st.phase === 'done') odds.replaceChildren('🏆 全段クリア！ 8桁まで開きました');
    else if (st.phase === 'open') odds.replaceChildren(`🔓 開きました！ 答えは ${st.opened?.answer ?? ''}`);
    else odds.replaceChildren(el('span', { class: 'nw' }, `のこり ${fmt(left)}通り`), '・', el('span', { class: 'nw' }, `次の1回で当たる確率 1/${fmt(left)}`));
  }
  document.body.dataset.phase = st.phase;
}

function renderOpenBtn() {
  const b = $('#btn-open');
  const lab = $('#bo-label');
  let text = 'あける';
  let dis = false;
  let cls = 'btn-open';
  const t = Date.now();
  if (!S.ready || !S.stage) { text = 'よみこみ中…'; dis = true; }
  else if (S.stage.phase === 'open') { text = '開きました！'; dis = true; cls += ' opened'; }
  else if (S.stage.phase === 'done') { text = '全段クリア'; dis = true; cls += ' opened'; }
  else if (S.busy) { text = 'たしかめ中…'; dis = true; cls += ' busy'; }
  else {
    const h = S.bits.has(dialNum());
    if (h === true) { text = '試し済み'; dis = true; cls += ' tried'; }
    else if (t < S.coolUntil) { text = `あと ${((S.coolUntil - t) / 1000).toFixed(1)}秒`; dis = true; cls += ' cool'; }
  }
  if (lab.textContent !== text) lab.textContent = text;
  b.disabled = dis;
  if (b.className !== cls) b.className = cls;
  const pk = $('#btn-pick');
  pk.disabled = !S.ready || !S.stage || S.stage.phase !== 'play' || S.picking;
  $('#plate').classList.toggle('tried', !!(S.ready && S.stage?.phase === 'play' && S.bits?.has(dialNum()) === true));
  renderMapSel();
}

function renderHint() {
  const h = $('#hint');
  let text = 'よみこみ中…';
  let cls = 'lock-hint';
  if (S.ready && S.stage) {
    const k = K();
    const n = dialNum();
    const s = pad(n, k);
    if (S.stage.phase === 'open') { text = 'カチッ！ 開きました'; cls += ' good'; }
    else if (S.stage.phase === 'done') { text = '全段クリア！'; cls += ' good'; }
    else {
      const t = S.bits.has(n);
      if (t === null) {
        text = `${s} をたしかめ中…`;
        needBlock(Math.floor(n / BLOCK)); // 7〜8桁: ダイヤルの番号の塊を読む（読み込み直後もここで頼む）
      }
      else if (t) { text = S.mine.has(n) ? `${s} は あなたが試した番号` : `${s} は もう誰かが試した番号`; cls += ' bad'; }
      else { text = `${s} は まだ誰も試していない`; cls += ' free'; }
    }
  }
  if (h.textContent !== text) h.textContent = text;
  if (h.className !== cls) h.className = cls;
}

function renderRecords() {
  const box = $('#rec-list');
  $('#rec-best').textContent = S.best ? `いまの記録: ${S.best}桁` : '';
  const rows = [];
  if (S.stage && S.stage.phase === 'play') {
    rows.push(el('li', { class: 'rec now' },
      el('div', { class: 'rk' }, el('b', {}, String(S.stage.k)), '桁'),
      el('div', { class: 'rb' }, el('div', { class: 'ra' }, '挑戦中…'), el('div', { class: 'rs' }, `試した ${fmt(S.stage.tried)} / ${fmtBig(S.stage.N)}・参加 ${fmt(S.stage.players || 0)}人`))));
  }
  for (const r of [...S.records].reverse()) {
    rows.push(el('li', { class: 'rec' },
      el('div', { class: 'rk' }, el('b', {}, String(r.k)), '桁'),
      el('div', { class: 'rb' },
        el('div', { class: 'ra' }, '答え ', el('code', {}, r.answer), '・', el('b', {}, r.by), ' が開けた'),
        el('div', { class: 'rs' }, `⏱ ${fmtDur(r.ms)}・試した ${fmt(r.tries)}・参加 ${fmt(r.players)}人`))));
  }
  if (!rows.length) rows.push(el('li', { class: 'empty' }, 'まだ記録はありません'));
  const sig = rows.map((x) => x.textContent).join('|');
  if (box.dataset.sig !== sig) { box.replaceChildren(...rows); box.dataset.sig = sig; }
}

// 共有の文（開いているあいだは開いた鍵のこと。答えは開いたあとなので出してよい）
function shareText() {
  if (!S.stage) return `みんなで鍵を開けよう！ 🔐 ${HASHTAG}`;
  const st = S.stage;
  if (st.phase === 'done') return `みんなで8桁の鍵まで全部開けた！🏆 ${HASHTAG}`;
  if (st.phase === 'open' && st.opened) {
    const r = st.opened;
    const next = r.k < 8 ? `・次は${r.k + 1}桁に挑戦` : '';
    return openedByMe(r)
      ? `${r.k}桁の鍵を開けた！🔓 答えは ${r.answer}（みんなで${fmt(r.tries)}回目）${next} ${HASHTAG}`
      : `みんなで${r.k}桁の鍵を開けた！🔓 答えは ${r.answer}${next} ${HASHTAG}`;
  }
  if (S.best) return `みんなで${S.best}桁の鍵を開けた！🔓 いまは${st.k}桁に挑戦中（試した ${fmtPct(st.tried, st.N)}） ${HASHTAG}`;
  return `みんなで鍵を開けよう！🔐 いまは${st.k}桁の鍵に挑戦中。だれかが試した番号は全員の画面で選べなくなる ${HASHTAG}`;
}

const xHref = (text) => `https://x.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(PAGE_URL)}`;
// X の投稿画面へのふつうのリンク（スクリプトでは開かない。iPhone で X のアプリに切りかわらず空のタブが残るため）
//   スマホは同じタブ、PC は新しいタブ
function setXLink(a, text) {
  a.href = xHref(text);
  if (MOBILE) a.removeAttribute('target');
  else { a.target = '_blank'; a.rel = 'noopener'; }
}

function renderShare() {
  const text = shareText();
  $('#share-text').textContent = text;
  $('#share-x').href = xHref(text);
  $('#cel-x').href = xHref(text);
}

// 自分が開けたか（その段で自分が試した番号が答え）
function openedByMe(rec) {
  const n = parseInt(rec.answer, 10);
  return !!S.stage && S.stage.sid === rec.sid && (S.pend.has(n) || S.mine.has(n));
}

// ---------- 共有（結果の画像つき） ----------

// 画像に描く中身。数字はここで画面と同じ形に整える
//   いま挑戦中の鍵の答えは、サーバーが開くまで送ってこない（画面にもない）ので、画像にも入らない
function cardModel() {
  const st = S.stage;
  if (st?.phase === 'done') return modelDone();
  if (st?.phase === 'open' && st.opened) return modelOpen(st.opened);
  return modelInvite();
}
function modelInvite() {
  const st = S.stage || { k: 1, N: 10, tried: 0, players: 0 };
  return {
    kind: 'invite', k: st.k, tag: HASHTAG, site: SITE_LABEL,
    tried: fmt(st.tried), total: fmtBig(st.N), pct: fmtPct(st.tried, st.N), ratio: Math.min(1, st.tried / st.N),
    stats: [
      { label: 'いま挑戦中', value: `${fmt(Math.max(1, S.on))}人` },
      { label: 'この鍵に参加', value: `${fmt(st.players || 0)}人` },
      { label: 'これまでの記録', value: S.best ? `${S.best}桁` : 'これから' },
    ],
  };
}
function modelOpen(rec) {
  return {
    kind: 'open', k: rec.k, tag: HASHTAG, site: SITE_LABEL, answer: String(rec.answer), by: rec.by, me: openedByMe(rec),
    stats: [
      { label: 'かかった時間', value: fmtDur(rec.ms) },
      { label: '試した数', value: `${fmt(rec.tries)}回` },
      { label: '参加', value: `${fmt(rec.players)}人` },
    ],
  };
}
function modelDone(recs = S.records) {
  const last = recs[recs.length - 1];
  return {
    kind: 'done', k: 8, tag: HASHTAG, site: SITE_LABEL, answer: last ? String(last.answer) : '',
    stats: [
      { label: 'かかった時間（計）', value: fmtDur(recs.reduce((a, r) => a + (r.ms || 0), 0)) },
      { label: '試した数（計）', value: `${fmt(recs.reduce((a, r) => a + (r.tries || 0), 0))}回` },
      { label: '参加（最多）', value: `${fmt(Math.max(0, ...recs.map((r) => r.players || 0)))}人` },
    ],
  };
}

// 共有の窓。画像は窓を開いたときに作り、「画像を保存」（<a download>）の href に blob URL を先に入れておく
//   （押してから画像を作らない。押せばそのままダウンロードになる）。blob URL は窓を閉じたとき・作りなおしたときに片づける
const Share = { seq: 0, kind: '', model: null, text: '', file: null, url: '', opener: null };
const SHEET_TITLE = { invite: 'みんなを呼ぶ', open: '開いた鍵を共有', done: '全段クリアを共有' };

function dropShareUrl() {
  if (Share.url) { URL.revokeObjectURL(Share.url); Share.url = ''; }
  const save = $('#sh-save');
  save.removeAttribute('href');
  save.setAttribute('aria-disabled', 'true');
  $('#sh-img').removeAttribute('src');
}

function openShare() {
  const my = ++Share.seq;
  const model = cardModel();
  const text = shareText();
  Object.assign(Share, { kind: model.kind, model, text, file: null });
  if (!Share.opener) Share.opener = document.activeElement;
  dropShareUrl();
  $('#sh-title').textContent = SHEET_TITLE[model.kind] || '結果を共有';
  $('#sh-text').replaceChildren(text, el('span', { class: 'sh-url' }, PAGE_URL));
  const img = $('#sh-img');
  img.hidden = true;
  $('#sh-wait').textContent = '画像を作っています…';
  $('#sh-wait').hidden = false;
  const save = $('#sh-save');
  save.hidden = false;
  setXLink($('#sh-x'), text);
  $('#share-sheet').hidden = false;
  $('#sh-card').focus({ preventScroll: true });
  makeCard(model).then((blob) => {
    if (my !== Share.seq) return;
    Share.file = new File([blob], `kagi-${model.kind}-${model.k}.png`, { type: 'image/png' }); // 名前は英数字（保存するときのファイル名）
    Share.url = URL.createObjectURL(blob);
    img.src = Share.url;
    img.hidden = false;
    $('#sh-wait').hidden = true;
    save.href = Share.url;
    save.download = Share.file.name;
    save.removeAttribute('aria-disabled');
  }).catch((e) => {
    if (my !== Share.seq) return;
    console.warn(e);
    $('#sh-wait').textContent = '画像を作れませんでした';
    save.hidden = true;
  });
}

function closeShare() {
  const s = $('#share-sheet');
  if (s.hidden) return;
  s.hidden = true;
  Share.seq++;
  dropShareUrl();
  const o = Share.opener;
  Share.opener = null;
  try { if (o && o.isConnected && !o.closest('[hidden]')) o.focus({ preventScroll: true }); } catch {}
}

async function copyShare() {
  const full = `${Share.text || shareText()}\n${PAGE_URL}`;
  try {
    await navigator.clipboard.writeText(full);
    toast('コピーしました。貼りつけて送ってね');
    return;
  } catch {}
  // clipboard が使えないとき（古いブラウザ・http）
  const ta = el('textarea', { style: 'position:fixed;top:0;left:0;opacity:0', readonly: 'readonly' });
  ta.value = full;
  document.body.append(ta);
  ta.select();
  let done = false;
  try { done = document.execCommand('copy'); } catch {}
  ta.remove();
  toast(done ? 'コピーしました。貼りつけて送ってね' : 'コピーできませんでした', !done);
}

function renderMe() {
  $('#me-name').textContent = S.me?.name || '…';
  $('#me-n').textContent = fmt(S.mine.size);
}

// ---------- 解錠の演出 ----------

function celebrate(rec, fresh) {
  const o = $('#celebrate');
  const isMe = openedByMe(rec);
  $('#cel-title').textContent = isMe ? `あなたが ${rec.k}桁の鍵を開けた！` : `${rec.k}桁の鍵が開いた！`;
  $('#cel-answer').replaceChildren(...rec.answer.split('').map((c) => el('span', { class: 'tile' }, c)));
  $('#cel-by').replaceChildren('開けた人: ', el('b', {}, rec.by), isMe ? el('span', { class: 'you' }, 'あなた！') : '');
  $('#cel-ms').textContent = fmtDur(rec.ms);
  $('#cel-tries').textContent = `${fmt(rec.tries)}回`;
  $('#cel-players').textContent = `${fmt(rec.players)}人`;
  $('#cel-recs').hidden = true;
  $('#toast').hidden = true;
  o.classList.remove('done');
  o.classList.toggle('me', isMe);
  o.hidden = false;
  S.celSid = rec.sid;
  $('#lock').classList.add('opened');
  tickNext();
  clearInterval(celebrate.t);
  celebrate.t = setInterval(tickNext, 250);
  if (fresh) {
    fx.sOpen();
    fx.vibrate([40, 60, 40, 60, 160]);
    const r = $('#lock').getBoundingClientRect();
    fx.confetti(r.left + r.width / 2, Math.max(60, r.top + r.height / 3), 180);
    setTimeout(() => fx.confetti(innerWidth * 0.2, innerHeight * 0.4, 70), 350);
    setTimeout(() => fx.confetti(innerWidth * 0.8, innerHeight * 0.4, 70), 550);
  }
  renderShare();
}

function tickNext() {
  const st = S.stage;
  if (!st) return;
  const p = $('#cel-next');
  if (st.phase === 'open') {
    const s = Math.max(0, Math.ceil(((st.nextAt || 0) - now()) / 1000));
    p.textContent = st.k >= 8 ? `これで全段クリア！（あと ${s}秒）` : `次は ${st.k + 1}桁の鍵（あと ${s}秒）`;
  } else if (st.phase === 'done') {
    p.textContent = 'これ以上の鍵はありません。みんなお疲れさま！';
  } else {
    p.textContent = '';
  }
}

function hideCelebrate() {
  $('#celebrate').hidden = true;
  clearInterval(celebrate.t);
}

function showDone() {
  const o = $('#celebrate');
  o.classList.add('done');
  o.classList.remove('me');
  $('#cel-title').textContent = '全段クリア！';
  const last = S.records[S.records.length - 1];
  $('#cel-answer').replaceChildren(...'8桁'.split('').map((c) => el('span', { class: 'tile' }, c)));
  $('#cel-by').replaceChildren('みんなで ', el('b', {}, '8桁の鍵'), ' まで、全部開けました');
  $('#cel-ms').textContent = last ? fmtDur(S.records.reduce((a, r) => a + (r.ms || 0), 0)) : '-';
  $('#cel-tries').textContent = `${fmt(S.records.reduce((a, r) => a + (r.tries || 0), 0))}回`;
  $('#cel-players').textContent = last ? `${fmt(Math.max(...S.records.map((r) => r.players || 0)))}人` : '-';
  $('#lock').classList.add('opened');
  o.hidden = false;
  tickNext();
  renderShare();
}

// ---------- 知らせ ----------

function toast(text, err) {
  const t = $('#toast');
  t.textContent = text;
  t.className = err ? 'err' : '';
  t.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { t.hidden = true; }, 2600);
}

function shake() {
  const l = $('#lock');
  l.classList.remove('shake');
  void l.offsetWidth;
  l.classList.add('shake');
}

// ---------- 開発用（手元で ?dev=1 のときだけ） ----------

async function devPanel() {
  if (!IS_LOCAL || Q.get('dev') !== '1') return;
  const h = await getJson('/api/health');
  if (!h.dev) return;
  const box = $('#devpanel');
  const out = el('span', { class: 'dv-out' }, '答え: ？');
  const sel = el('select', {}, ...[1, 2, 3, 4, 5, 6, 7, 8].map((k) => el('option', { value: String(k) }, `${k}桁`)));
  box.replaceChildren(
    el('b', {}, '開発用'),
    el('button', { type: 'button', onclick: async () => { const j = await getJson('/api/dev/answer'); out.textContent = `答え: ${j.text ?? '?'}`; } }, '答えを見る'),
    out,
    sel,
    el('button', { type: 'button', onclick: () => postJson('/api/dev/stage', { k: Number(sel.value) }) }, 'この段へ'),
    el('button', { type: 'button', onclick: () => postJson('/api/dev/fill', { count: Math.min(5000, Math.floor((S.stage?.N || 10) / 10)) }) }, '1割うめる'),
  );
  box.hidden = false;
}

// ---------- はじめ ----------

function bind() {
  $('#btn-open').addEventListener('click', doOpen);
  $('#btn-pick').addEventListener('click', doPick);
  $('#map-open').addEventListener('click', doOpen);
  $('#map-dial').addEventListener('click', mapToDial);
  $('#grid').addEventListener('click', onGridClick);
  $('#share-dev').addEventListener('click', openShare);
  $('#cel-share').addEventListener('click', openShare);
  // 共有の窓
  $('#sh-copy').addEventListener('click', copyShare);
  $('#sh-close').addEventListener('click', closeShare);
  $('#sh-bg').addEventListener('click', closeShare);
  $('#share-sheet').addEventListener('click', (e) => { if (e.target === e.currentTarget) closeShare(); });
  // X は押した瞬間に文と URL を入れなおす（窓を開いたあとに変わっていても、窓の画像と同じ文で）
  for (const t of ['pointerdown', 'click']) $('#sh-x').addEventListener(t, () => setXLink($('#sh-x'), Share.text || shareText()));
  // 画面にもともとある X のボタン: スマホは同じタブで開く
  if (MOBILE) for (const a of [$('#share-x'), $('#cel-x')]) a.removeAttribute('target');
  $('#cel-close').addEventListener('click', hideCelebrate);
  $('#btn-sound').addEventListener('click', () => {
    S.sound = !S.sound;
    fx.setSound(S.sound);
    LS.set('kagi-sound', S.sound ? '1' : '0');
    paintSound();
    fx.primeAudio();
    if (S.sound) fx.sTick();
  });
  // キーボード: 数字で入れる・←→で場所・↑↓で回す・Enter であける
  document.addEventListener('keydown', (e) => {
    // 共有の窓が開いているときは Esc で窓だけ閉じる（ダイヤルは動かさない）
    if (!$('#share-sheet').hidden) { if (e.key === 'Escape') { e.preventDefault(); closeShare(); } return; }
    if (e.target.closest?.('input, textarea, select') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!S.ready || !S.stage) return;
    const k = K();
    if (/^[0-9]$/.test(e.key)) { e.preventDefault(); setDigit(S.cur, Number(e.key)); if (S.cur < k - 1) S.cur++; paintDials(); return; }
    if (e.key === 'ArrowLeft') { e.preventDefault(); S.cur = Math.max(0, S.cur - 1); paintDials(); return; }
    if (e.key === 'ArrowRight') { e.preventDefault(); S.cur = Math.min(k - 1, S.cur + 1); paintDials(); return; }
    // ↑↓はダイヤルにフォーカスがあるときだけ（ほかではページのスクロールに使う）
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && document.activeElement?.classList.contains('dial-win')) {
      e.preventDefault();
      turn(S.cur, e.key === 'ArrowUp' ? 1 : -1);
      return;
    }
    if (e.key === 'Backspace') { S.cur = Math.max(0, S.cur - 1); paintDials(); return; }
    if (e.key === 'Enter' && !e.target.closest?.('button, a')) { e.preventDefault(); doOpen(); return; }
    if (e.key === 'Escape') { closeKeypad(); hideCelebrate(); }
  });
  document.addEventListener('focusin', (e) => {
    const d = e.target.closest?.('.dial');
    if (d) { S.cur = Number(d.dataset.i); paintDials(); }
  });
  // 数字キーの外をさわったら閉じる
  document.addEventListener('pointerdown', (e) => {
    if ($('#keypad').hidden) return;
    if (e.target.closest('#keypad, .dial')) return;
    closeKeypad();
  });
  window.addEventListener('pointerdown', () => fx.primeAudio(), { once: true });
}

function paintSound() {
  const b = $('#btn-sound');
  b.textContent = S.sound ? '🔊' : '🔇';
  b.setAttribute('aria-pressed', String(S.sound));
  b.setAttribute('aria-label', S.sound ? '音を切る' : '音を出す');
}

bind();
buildKeypad();
paintSound();
renderShare();
net.connect();
// WebSocket がつながらないときも、見るだけはできるように
setTimeout(() => { if (!S.ready && !S.loading) loadSnap(); }, 4000);
devPanel();

// テストとコンソールから見る
window.kagi = { S, net, setNumber, dialNum, render, view, toast, VERSION, Share, cardModel, modelOpen, modelDone, makeCard, openShare, closeShare };
