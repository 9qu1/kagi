// 通信: 変化は WebSocket で受け取り、試す・おまかせも WebSocket で送って返事を待つ（ack）
//   大きいデータ（試し済みのビット列・塊）は HTTP の GET で受け取る
//   切れにくくする仕組み（クニトリの net.js と同じ流儀）
//   ・切れたら 0.5秒から倍にしてつなぎ直し、hello で「最後に受け取った番号」を伝えて抜けたぶんだけもらう
//   ・控えにない（stale）なら HTTP で取りなおす。取りなおしているあいだに届いた変化はためておき、あとで続きだけ当てる
//   ・番号が飛んだら（抜けがあったら）すぐ hello で取りなおす
//   ・画面に戻った / focus / online で hello。5秒なにも届かなければ張りなおす（凍った接続）
//   ・12秒ごとに ping。30秒なにも届かなければ張りなおす
//   ・切断が1.5秒続いたら帯を出す（すぐ戻る切断ではちらつかせない）
//   ・送るときは ask()（未接続なら送らずに「つながってから、もう一度押してね」・6秒で返事がなければ失敗）
//     ※ 送る関数の名前を send にしない（ボタンの変数とぶつかって押しても動かなくなった事故があるため）
import { VERSION } from './shared/rules.js?v=0.1.1';
import { API_ORIGIN, WS_URL } from './config.js?v=0.1.1';

const SEQ_TYPES = new Set(['d', 'open', 'stage']);
export const MSG_OFFLINE = '📡 つながってから、もう一度押してね';
export const MSG_NET = '📡 通信できませんでした。もう一度押してね';

export class Net {
  constructor(h) {
    this.h = h; // { dev, onSeq, onOk, onStale, onOn, onStatus, onReload }
    this.seq = 0;
    this.ep = null;
    this.ws = null;
    this.lastRx = 0;
    this.retry = 0;
    this.downSince = 0;
    this.resyncing = false;
    this.holding = false;
    this.held = [];
    this.reqs = new Map();
    this.nextId = 1;
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.wake(); });
    window.addEventListener('focus', () => this.wake());
    window.addEventListener('online', () => this.wake());
    setInterval(() => this.heartbeat(), 12000);
  }

  connect() {
    clearTimeout(this.rt);
    if (this.ws && this.ws.readyState <= 1) return;
    let ws;
    try {
      ws = new WebSocket(WS_URL + (this.h.wsQuery ? `?${this.h.wsQuery}` : ''));
    } catch {
      this.lost(null);
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.retry = 0;
      this.lastRx = Date.now();
      this.hello();
    };
    ws.onmessage = (e) => {
      if (this.ws !== ws) return;
      this.lastRx = Date.now();
      this.onMessage(e.data);
    };
    ws.onclose = ws.onerror = () => this.lost(ws);
  }

  lost(ws) {
    if (ws && this.ws !== ws) return;
    this.ws = null;
    this.failAll();
    this.down();
    clearTimeout(this.rt);
    // 画面が うしろの あいだは つなぎなおさない（まえに もどった ときの wake で つなぐ）
    if (document.hidden) return;
    // 待ち時間は 0.5秒から倍にして最大 60秒（みんなが いっせいに つなぎなおさない ように ±20% ずらす）
    const wait = Math.min(60000, 500 * 2 ** Math.min(this.retry++, 7)) * (0.8 + Math.random() * 0.4);
    this.rt = setTimeout(() => this.connect(), wait);
  }

  // 凍った接続を捨てて張りなおす
  reopen() {
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      ws.onclose = ws.onerror = ws.onmessage = null;
      try { ws.close(); } catch {}
    }
    this.failAll();
    this.down();
    this.connect();
  }

  // 返事を待っている送信は、切れたら失敗にする（ボタンを戻して押しなおせるように）
  failAll() {
    for (const [, q] of this.reqs) { clearTimeout(q.timer); q.resolve({ error: 'net', msg: MSG_NET }); }
    this.reqs.clear();
  }

  down() {
    if (this.downSince) return;
    this.downSince = Date.now();
    clearTimeout(this.bandT);
    this.bandT = setTimeout(() => this.h.onStatus('down'), 1500);
  }

  up() {
    if (!this.downSince) return;
    clearTimeout(this.bandT);
    const shown = Date.now() - this.downSince >= 1500;
    this.downSince = 0;
    this.h.onStatus(shown ? 'back' : 'up');
  }

  get connected() {
    return this.ws?.readyState === 1;
  }

  wsWrite(o) {
    if (this.ws?.readyState !== 1) return false;
    try { this.ws.send(JSON.stringify(o)); return true; } catch { return false; }
  }

  hello() {
    this.resyncing = true;
    this.wsWrite({ t: 'hello', v: VERSION, dev: this.h.dev, seq: this.seq, ep: this.ep });
  }

  // 画面に戻ったとき
  wake() {
    if (!this.ws || this.ws.readyState > 1) { this.connect(); return; }
    if (this.ws.readyState !== 1) return;
    const t0 = Date.now();
    this.hello();
    clearTimeout(this.wd);
    this.wd = setTimeout(() => { if (this.lastRx < t0) this.reopen(); }, 5000);
  }

  heartbeat() {
    if (document.hidden) return;
    if (!this.ws || this.ws.readyState > 1) { this.connect(); return; }
    if (this.ws.readyState !== 1) return;
    if (Date.now() - this.lastRx > 30000) { this.reopen(); return; }
    this.wsWrite({ t: 'ping' });
  }

  // HTTP で取りなおしているあいだは、番号つきの変化をためておく
  hold() {
    this.holding = true;
    this.held = [];
  }

  // 取りなおした時点の番号（seq）より後の変化だけを順番に当てる
  release(seq, ep) {
    this.seq = seq;
    this.ep = ep;
    this.holding = false;
    const list = this.held.sort((a, b) => a.seq - b.seq);
    this.held = [];
    for (const m of list) if (!this.take(m)) break;
  }

  take(m) {
    if (m.seq <= this.seq) return true;
    if (m.seq !== this.seq + 1) {
      if (!this.resyncing) this.hello(); // 抜けがある → 取りなおす
      return false;
    }
    this.seq = m.seq;
    this.h.onSeq(m);
    return true;
  }

  onMessage(data) {
    let m;
    try { m = JSON.parse(data); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (SEQ_TYPES.has(m.t)) {
      if (!Number.isInteger(m.seq)) return;
      if (this.holding) { this.held.push(m); return; }
      this.take(m);
      return;
    }
    switch (m.t) {
      case 'pong':
        return;
      case 'reload':
        this.h.onReload(m.v);
        return;
      case 'ok':
        this.resyncing = false;
        this.up();
        this.h.onOk(m);
        return;
      case 'stale':
        this.resyncing = false;
        this.up();
        this.h.onStale(m);
        return;
      case 'on':
        this.h.onOn(m.on);
        return;
      case 'r': {
        const q = this.reqs.get(m.id);
        if (!q) return;
        this.reqs.delete(m.id);
        clearTimeout(q.timer);
        q.resolve(m);
        return;
      }
      default:
    }
  }

  // 送って返事を待つ（未接続なら送らない・6秒で返事がなければ失敗）
  ask(o, ms = 6000) {
    if (!this.connected) return Promise.resolve({ error: 'offline', msg: MSG_OFFLINE });
    const id = this.nextId++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.reqs.delete(id);
        resolve({ error: 'net', msg: MSG_NET });
      }, ms);
      this.reqs.set(id, { resolve, timer });
      if (!this.wsWrite({ ...o, id })) {
        clearTimeout(timer);
        this.reqs.delete(id);
        resolve({ error: 'offline', msg: MSG_OFFLINE });
      }
    });
  }
}

// 大きいデータを HTTP で受け取る（8秒で返事がなければ失敗）
export async function getBin(path) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const res = await fetch(API_ORIGIN + path, { cache: 'no-store', signal: ctl.signal });
    if (!res.ok) {
      let j = {};
      try { j = await res.json(); } catch {}
      return { error: j.error || `うまくいきませんでした（${res.status}）`, status: res.status, sid: j.sid };
    }
    return { buf: new Uint8Array(await res.arrayBuffer()) };
  } catch {
    return { error: MSG_NET, net: true };
  } finally {
    clearTimeout(timer);
  }
}

export async function getJson(path) {
  try {
    const res = await fetch(API_ORIGIN + path, { cache: 'no-store' });
    return await res.json();
  } catch {
    return { error: MSG_NET };
  }
}

export async function postJson(path, body) {
  try {
    const res = await fetch(API_ORIGIN + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
    return await res.json();
  } catch {
    return { error: MSG_NET };
  }
}
