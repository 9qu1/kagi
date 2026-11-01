// 共有の画像（結果のカード 1200×630 の PNG）を canvas で描く
//   makeCard(model) → Promise<Blob>
//   model.kind: 'invite'（みんなを呼ぶ）／ 'open'（鍵が開いた）／ 'done'（全段クリア）
//   数字は app.js で整えた文字で受け取る（「12,345,678」「1億」「3分20秒」）。中身は app.js の cardModel()
//   答え（まだ開いていない番号）は受け取らない。invite のダイヤルは「?」だけ
//   見た目は OG 画像（tools/make-images.mjs）と画面に合わせる: 暗い金庫の中に真ちゅうの錠
//   書体も画面と同じ（日本語は Zen Kaku Gothic New・数字は Barlow Condensed）

export const CARD_W = 1200;
export const CARD_H = 630;

const JP = "'Zen Kaku Gothic New', 'Hiragino Sans', 'Yu Gothic UI', Meiryo, sans-serif";
const NUM = "'Barlow Condensed', 'Arial Narrow', sans-serif";
// 使う太さと書体（読み込みを待つ組み合わせ）
const FACES = ["900 40px 'Zen Kaku Gothic New'", "700 40px 'Zen Kaku Gothic New'", "700 40px 'Barlow Condensed'"];

const C = {
  bg: '#111418', text: '#eef1f4', sub: '#a3aebb', dim: '#8b96a2', line: '#2e363f',
  hi: '#ffe08a', ink: '#2b1d05', ok: '#43d39a', steel: '#c9d0d7',
};

// 描く決まり文句（読み込む文字にも入れる）
const T = {
  app: 'みんなで鍵解除',
  tagline: '何桁の鍵まで開けられる？',
  invite: 'いま挑戦中の鍵',
  unit: '桁の鍵',
  tried: '試した ',
  click: 'カチッ！',
  opened: '桁の鍵が開いた！',
  answer: '答え',
  by: '開けた人',
  me: 'わたしが開けた！',
  doneKick: 'みんなで 8桁の鍵まで',
  done: '全段クリア！',
  doneTiles: '開けた鍵',
  doneAns: '8桁の答え ',
  marks: '（）/ ?#0123456789',
};

// 右の列（文字を置くところ）
const X0 = 486, X1 = 1144, CW = X1 - X0;

export async function makeCard(m) {
  await loadFonts(Object.values(T).join('') + JSON.stringify(m));
  const cv = document.createElement('canvas');
  cv.width = CARD_W;
  cv.height = CARD_H;
  // CPU で描く（GPU だと、1枚目と2枚目で角の1画素がちがうことがあった）
  const ctx = cv.getContext('2d', { willReadFrequently: true });
  drawBg(ctx, m.kind !== 'invite');
  if (m.kind === 'open') drawOpen(ctx, m);
  else if (m.kind === 'done') drawDone(ctx, m);
  else drawInvite(ctx, m);
  drawHeader(ctx, m);
  drawFooter(ctx, m);
  return new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('画像を作れませんでした'))), 'image/png'));
}

// 描く文字を渡して、書体の読み込みを待つ（太さ・書体ごと）
//   Google Fonts の日本語は文字ごとに分かれていて、文字を渡さないと1枚目だけ一部の字が代わりの書体になる
//   読み込めないとき（通信なし）は4秒であきらめて、代わりの書体で描く
async function loadFonts(text) {
  if (!document.fonts?.load) return;
  const all = Promise.all(FACES.map((f) => document.fonts.load(f, text).catch(() => null)));
  await Promise.race([all, new Promise((r) => setTimeout(r, 4000))]);
}

// ---------- 小さな道具 ----------

function rr(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// 1つの書体で1行（はみ出すなら縮める）
function plain(ctx, s, x, y, o) {
  let size = o.size;
  ctx.font = `${o.w || 700} ${size}px ${o.font || JP}`;
  let w = ctx.measureText(s).width;
  if (o.max && w > o.max) {
    size = Math.floor(size * (o.max / w));
    ctx.font = `${o.w || 700} ${size}px ${o.font || JP}`;
    w = ctx.measureText(s).width;
  }
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = o.color;
  const sx = o.align === 'right' ? x - w : o.align === 'center' ? x - w / 2 : x;
  ctx.fillText(s, sx, y);
  return w;
}

// 数字は Barlow Condensed、ほかは Zen Kaku Gothic New で、続けて1行に描く（画面の <b> の数字と同じ）
//   o: { num: 数字の大きさ, jp: 日本語の大きさ, w: 日本語の太さ, color, numColor, max: はみ出すなら縮める, align }
const runs = (s) => String(s).split(/([0-9][0-9,.]*%?)/).filter(Boolean).map((t) => ({ t, n: /^[0-9]/.test(t) }));
function rich(ctx, s, x, y, o) {
  const rs = runs(s);
  let sc = 1;
  const fontOf = (r) => (r.n ? `700 ${o.num * sc}px ${NUM}` : `${o.w || 700} ${o.jp * sc}px ${JP}`);
  const measure = () => rs.reduce((a, r) => { ctx.font = fontOf(r); return a + ctx.measureText(r.t).width; }, 0);
  let w = measure();
  for (let i = 0; i < 3 && o.max && w > o.max; i++) { sc *= o.max / w; w = measure(); }
  let cx = o.align === 'right' ? x - w : o.align === 'center' ? x - w / 2 : x;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  for (const r of rs) {
    ctx.font = fontOf(r);
    ctx.fillStyle = r.n ? o.numColor || o.color : o.color;
    ctx.fillText(r.t, cx, y);
    cx += ctx.measureText(r.t).width;
  }
  return w;
}

// ---------- 背景・上・下 ----------

function drawBg(ctx, bright) {
  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  // 錠の後ろの光
  const g = ctx.createRadialGradient(250, 330, 0, 250, 330, 470);
  g.addColorStop(0, bright ? 'rgba(255, 214, 110, 0.36)' : 'rgba(230, 181, 74, 0.26)');
  g.addColorStop(1, 'rgba(230, 181, 74, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  // 細い斜めの線（画面の背景と同じ）
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.022)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (let x = -CARD_H; x < CARD_W; x += 7) { ctx.moveTo(x, CARD_H); ctx.lineTo(x + CARD_H, 0); }
  ctx.stroke();
  ctx.restore();
  drawMap(ctx);
  if (bright) drawRays(ctx, 250, 330);
}

// 右下にうすく番号の地図（10×10 のマス・試し済みは ×）。並びは決まった乱数（毎回同じ絵）
function drawMap(ctx) {
  let s = 7;
  const rnd = () => { s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  const c = 56;
  ctx.save();
  ctx.globalAlpha = 0.1;
  ctx.translate(1030, 480);
  ctx.rotate((-8 * Math.PI) / 180);
  for (let y = 0; y < 10; y++) {
    for (let x = 0; x < 10; x++) {
      const r = rnd();
      const px = (x - 5) * c + 2, py = (y - 5) * c + 2, w = c - 4;
      rr(ctx, px, py, w, w, 6);
      if (r < 0.42) {
        ctx.fillStyle = '#3a4047';
        ctx.fill();
        ctx.strokeStyle = '#23282d';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(px + 9, py + 9); ctx.lineTo(px + w - 9, py + w - 9);
        ctx.moveTo(px + w - 9, py + 9); ctx.lineTo(px + 9, py + w - 9);
        ctx.stroke();
      } else {
        ctx.fillStyle = r < 0.6 ? '#a8742c' : '#e9edf1';
        ctx.fill();
      }
    }
  }
  ctx.restore();
}

// 開いたときの光の筋（お祝いの画面と同じ）
function drawRays(ctx, cx, cy) {
  const R = 560;
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, R);
  g.addColorStop(0, 'rgba(255, 224, 138, 0.3)');
  g.addColorStop(1, 'rgba(255, 224, 138, 0)');
  ctx.save();
  ctx.fillStyle = g;
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, R, a, a + Math.PI / 30);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function drawHeader(ctx, m) {
  // アイコン（favicon と同じ形）
  ctx.save();
  ctx.translate(50, 24);
  ctx.scale(1.5, 1.5);
  ctx.beginPath();
  ctx.moveTo(10, 14); ctx.lineTo(10, 10); ctx.arc(16, 10, 6, Math.PI, 0); ctx.lineTo(22, 14);
  ctx.strokeStyle = '#d6dde4';
  ctx.lineWidth = 3.2;
  ctx.lineCap = 'round';
  ctx.stroke();
  rr(ctx, 5, 13, 22, 16, 4); ctx.fillStyle = '#e6b54a'; ctx.fill();
  rr(ctx, 9, 18, 14, 6, 2); ctx.fillStyle = '#1b1f24'; ctx.fill();
  ctx.restore();
  plain(ctx, T.app, 108, 64, { size: 34, w: 900, color: C.text });
  if (m.kind === 'open' && m.me) {
    // 自分が開けたときは「わたしが開けた！」の札
    ctx.font = `900 26px ${JP}`;
    const w = ctx.measureText(T.me).width + 36;
    rr(ctx, X1 - w, 28, w, 46, 23);
    ctx.fillStyle = C.ok;
    ctx.fill();
    plain(ctx, T.me, X1 - w / 2, 61, { size: 26, w: 900, color: '#05301e', align: 'center' });
  } else {
    plain(ctx, T.tagline, X1, 62, { size: 24, w: 700, color: C.sub, align: 'right' });
  }
}

function drawFooter(ctx, m) {
  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.fillRect(56, 552, CARD_W - 112, 2);
  plain(ctx, m.tag || '', 56, 600, { size: 28, w: 700, color: C.hi, max: 560 });
  plain(ctx, m.site || '', X1, 602, { size: 38, font: NUM, color: C.steel, align: 'right' });
}

// ---------- 錠 ----------

// 真ちゅうの南京錠（OG 画像と同じ形）。幅300×高さ320 の座標で描いて s 倍
//   digits: ダイヤルの字（invite は「?」）・open: つるが外れて傾く
function drawLock(ctx, x, y, s, digits, open) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  // つる（開いたら右の足を軸に、持ち上がって傾く）
  ctx.save();
  if (open) {
    ctx.translate(0, -24);
    ctx.translate(222, 150);
    ctx.rotate((14 * Math.PI) / 180);
    ctx.translate(-222, -150);
  }
  const shackle = () => { ctx.beginPath(); ctx.moveTo(78, 150); ctx.lineTo(78, 96); ctx.arc(150, 96, 72, Math.PI, 0); ctx.lineTo(222, 150); };
  ctx.lineCap = 'butt';
  shackle();
  ctx.strokeStyle = '#3b4249';
  ctx.lineWidth = 40;
  ctx.stroke();
  const steel = ctx.createLinearGradient(58, 0, 242, 0);
  [[0, '#6f7983'], [0.18, '#eef2f5'], [0.32, '#9ba5af'], [0.68, '#9ba5af'], [0.82, '#eef2f5'], [1, '#6f7983']].forEach(([o, c]) => steel.addColorStop(o, c));
  shackle();
  ctx.strokeStyle = steel;
  ctx.lineWidth = 32;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(67, 140); ctx.lineTo(67, 96); ctx.arc(150, 96, 83, Math.PI, Math.PI * 1.3);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)';
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.stroke();
  ctx.restore();

  // 本体
  const body = ctx.createLinearGradient(0, 120, 0, 310);
  [[0, '#fbe39a'], [0.25, '#e5b54c'], [0.55, '#c8932f'], [0.8, '#a87520'], [1, '#d8a845']].forEach(([o, c]) => body.addColorStop(o, c));
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
  ctx.shadowBlur = 36;
  ctx.shadowOffsetY = 18;
  rr(ctx, 14, 120, 272, 190, 30);
  ctx.fillStyle = body;
  ctx.fill();
  ctx.restore();
  ctx.save();
  rr(ctx, 14, 120, 272, 190, 30);
  ctx.clip();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
  for (let sx = 14; sx < 286; sx += 3) ctx.fillRect(sx, 120, 1, 190);
  ctx.fillStyle = 'rgba(80, 50, 0, 0.35)';
  ctx.fillRect(14, 304, 272, 6);
  ctx.restore();
  rr(ctx, 14, 120, 272, 190, 30);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.lineWidth = 3;
  ctx.stroke();
  for (const [cx, cy] of [[34, 140], [266, 140], [34, 290], [266, 290]]) {
    const g = ctx.createRadialGradient(cx - 2, cy - 2, 0, cx, cy, 7);
    g.addColorStop(0, '#fff6d6'); g.addColorStop(0.55, '#c99a3a'); g.addColorStop(1, '#6e4c10');
    ctx.beginPath(); ctx.arc(cx, cy, 6, 0, Math.PI * 2); ctx.fillStyle = g; ctx.fill();
  }

  // ダイヤル（桁が少ないうちは大きく）
  const n = digits.length;
  const gap = n >= 6 ? 5 : 8;
  const dw = Math.min(n <= 2 ? 70 : n <= 4 ? 54 : 46, (232 - (n - 1) * gap) / n);
  const total = n * dw + (n - 1) * gap;
  const x0 = 150 - total / 2;
  rr(ctx, x0 - 12, 158, total + 24, 116, 14);
  ctx.fillStyle = '#0d1013';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  const size = Math.min(62, dw * 1.2);
  for (let i = 0; i < n; i++) {
    const dx = x0 + i * (dw + gap);
    const wg = ctx.createLinearGradient(0, 170, 0, 262);
    [[0, '#050607'], [0.25, '#2a3036'], [0.5, '#4a535c'], [0.75, '#2a3036'], [1, '#050607']].forEach(([o, c]) => wg.addColorStop(o, c));
    ctx.save();
    rr(ctx, dx, 170, dw, 92, 7);
    ctx.fillStyle = wg;
    ctx.fill();
    ctx.clip();
    // 両はしのギザギザ
    ctx.fillStyle = 'rgba(138, 147, 156, 0.6)';
    for (let yy = 170; yy < 262; yy += 4) { ctx.fillRect(dx, yy, 3, 2); ctx.fillRect(dx + dw - 3, yy, 3, 2); }
    ctx.restore();
    const d = digits[i];
    ctx.save();
    ctx.font = `700 ${size}px ${NUM}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.shadowColor = '#000';
    ctx.shadowOffsetY = 2;
    ctx.fillStyle = d === '?' ? C.hi : '#f3f5f7';
    ctx.fillText(d, dx + dw / 2, 216 + size * 0.35);
    ctx.restore();
  }
  ctx.restore();
}

// ---------- 中身 ----------

// みんなを呼ぶ: いま何桁か・試した数・進み具合
function drawInvite(ctx, m) {
  drawLock(ctx, 78, 150, 1.15, '?'.repeat(m.k), false);
  // いま挑戦中（緑の点は画面の「いま○人が挑戦中」と同じ）
  ctx.beginPath(); ctx.arc(X0 + 9, 141, 8, 0, Math.PI * 2); ctx.fillStyle = C.ok; ctx.fill();
  plain(ctx, T.invite, X0 + 28, 152, { size: 30, w: 700, color: C.hi });
  ctx.save();
  ctx.shadowColor = '#000';
  ctx.shadowOffsetY = 4;
  rich(ctx, `${m.k}${T.unit}`, X0 - 4, 322, { num: 210, jp: 84, w: 900, color: C.text, max: CW });
  ctx.restore();
  // 進み具合のバー（少しでも試されていれば見えるように）
  const by = 350, bh = 22;
  rr(ctx, X0, by, CW, bh, bh / 2);
  ctx.fillStyle = '#0b0d10';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1;
  ctx.stroke();
  const r = Math.max(0, Math.min(1, Number(m.ratio) || 0));
  if (r > 0) {
    const fw = Math.max(bh, CW * r);
    const g = ctx.createLinearGradient(X0, 0, X0 + fw, 0);
    g.addColorStop(0, '#b8862b'); g.addColorStop(0.6, '#e6b54a'); g.addColorStop(1, '#ffe08a');
    rr(ctx, X0, by, fw, bh, bh / 2);
    ctx.fillStyle = g;
    ctx.fill();
  }
  rich(ctx, `${T.tried}${m.tried} / ${m.total}（${m.pct}）`, X0, 426, { num: 48, jp: 30, w: 700, color: C.sub, numColor: C.text, max: CW });
  drawStats(ctx, m.stats || [], 452);
}

// 鍵が開いた: 何桁か・開けた番号・開けた人・かかった時間・試した数
function drawOpen(ctx, m) {
  drawLock(ctx, 78, 150, 1.15, String(m.answer || ''), true);
  ctx.save();
  ctx.shadowColor = 'rgba(255, 224, 138, 0.7)';
  ctx.shadowBlur = 18;
  plain(ctx, T.click, X0, 150, { size: 40, w: 900, color: C.hi });
  ctx.restore();
  ctx.save();
  ctx.shadowColor = '#000';
  ctx.shadowOffsetY = 4;
  rich(ctx, `${m.k}${T.opened}`, X0 - 2, 262, { num: 128, jp: 62, w: 900, color: C.text, max: CW });
  ctx.restore();
  const lw = plain(ctx, T.answer, X0, 344, { size: 28, w: 700, color: C.sub });
  drawTiles(ctx, String(m.answer || '').split(''), X0 + lw + 18, 292, CW - lw - 18, 78);
  const bw = plain(ctx, T.by, X0, 428, { size: 24, w: 700, color: C.sub });
  rich(ctx, m.by || '', X0 + bw + 14, 428, { num: 38, jp: 32, w: 900, color: C.text, numColor: C.hi, max: CW - bw - 14 });
  drawStats(ctx, m.stats || [], 452);
}

// 全段クリア: 8桁まで全部・合計の時間と回数
function drawDone(ctx, m) {
  drawLock(ctx, 78, 150, 1.15, String(m.answer || '????????'), true);
  plain(ctx, T.doneKick, X0, 150, { size: 32, w: 900, color: C.hi });
  ctx.save();
  ctx.shadowColor = '#000';
  ctx.shadowOffsetY = 4;
  plain(ctx, T.done, X0 - 4, 262, { size: 104, w: 900, color: C.text, max: CW });
  ctx.restore();
  const lw = plain(ctx, T.doneTiles, X0, 340, { size: 26, w: 700, color: C.sub });
  drawTiles(ctx, '12345678'.split(''), X0 + lw + 18, 292, CW - lw - 18, 70);
  if (m.answer) rich(ctx, `${T.doneAns}${m.answer}`, X0, 428, { num: 40, jp: 26, w: 700, color: C.sub, numColor: C.hi, max: CW });
  drawStats(ctx, m.stats || [], 452);
}

// 真ちゅうの札（開けた番号）
function drawTiles(ctx, chars, x, y, maxW, h) {
  const n = chars.length;
  if (!n) return;
  const gap = n > 6 ? 6 : 8;
  const w = Math.min(h * 0.78, (maxW - gap * (n - 1)) / n);
  const size = Math.min(h * 0.8, w * 1.3);
  chars.forEach((c, i) => {
    const tx = x + i * (w + gap);
    rr(ctx, tx, y + 4, w, h, 10);
    ctx.fillStyle = '#6e4c10';
    ctx.fill();
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, '#fff3c4'); g.addColorStop(0.5, '#f0c35a'); g.addColorStop(1, '#c99331');
    rr(ctx, tx, y, w, h, 10);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.7)';
    ctx.fillRect(tx + 8, y + 2, w - 16, 2);
    ctx.font = `700 ${size}px ${NUM}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = C.ink;
    ctx.fillText(c, tx + w / 2, y + h / 2 + size * 0.35);
  });
}

// 下の3つの数（ラベルと値）
function drawStats(ctx, stats, y) {
  const n = stats.length;
  if (!n) return;
  const gap = 12, h = 84;
  const w = (CW - gap * (n - 1)) / n;
  stats.forEach((s, i) => {
    const x = X0 + i * (w + gap);
    rr(ctx, x, y, w, h, 14);
    ctx.fillStyle = 'rgba(26, 31, 36, 0.92)';
    ctx.fill();
    ctx.strokeStyle = C.line;
    ctx.lineWidth = 2;
    ctx.stroke();
    plain(ctx, s.label, x + w / 2, y + 30, { size: 20, w: 700, color: C.dim, align: 'center', max: w - 20 });
    rich(ctx, s.value, x + w / 2, y + 71, { num: 42, jp: 24, w: 900, color: C.text, align: 'center', max: w - 20 });
  });
}
