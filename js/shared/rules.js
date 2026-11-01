// みんなで鍵解除のきまり（サーバーと画面の両方が読む）
//   ここは ほかのファイルを import しない（画面では ?v=版 を付けて読むので、同じファイルを2回読まないように）

export const VERSION = '0.1.1';

export const MAX_DIGITS = 8; // 8桁まで（その先は保存が大きくなるので「全段クリア」）
export const BLOCK = 10000; // 試し済みの番号を保存する塊（1万番号）
export const BLOCK_BYTES = BLOCK / 8; // 1,250バイト
export const FULL_BITS_MAX_DIGITS = 6; // 6桁（125KB）までは、最初にビット列を全部まとめて送る。7〜8桁は塊ごとの数だけ先に送る
export const OPEN_SEC = 10; // 開いてから次の段までの秒数
export const FLUSH_MS = 250; // 試された番号を まとめて送る間隔

// 回数制限のはじめの値（wrangler.toml の vars で変えられる）
//   端末: 1秒に1回・連打は4回まで ／ 回線: 1秒に2回・8回まで（家族や学校で回線を分け合うので端末の2倍）
//   回線ごとに1秒2回だと、1人で6桁（100万通り）を全部試すのに約6日かかる
export const LIMITS = { dev: { rate: 1, burst: 4 }, line: { rate: 2, burst: 8 } };

// 自動の名前（自由入力はなし）。端末の印から決まる
export const TITLES = [
  '名無しのカギ師', 'さすらいのカギ師', '見習いのカギ師', '夜ふかしのカギ師',
  '通りすがりのカギ師', 'うわさのカギ師', '早起きのカギ師', '気まぐれなカギ師',
  'ひらめきのカギ師', '指先のカギ師', 'のんびりカギ師', '腕ききのカギ師',
];

export const sizeOf = (k) => 10 ** k;
export const pad = (n, k) => String(n).padStart(k, '0');

// 地図の段: 上の桁から2桁ずつ（10×10）。奇数桁は最初の段を1桁（10マス）に
//   1桁 [1] ／ 2桁 [2] ／ 3桁 [1,2] ／ 6桁 [2,2,2] ／ 7桁 [1,2,2,2]
export function groups(k) {
  const g = [];
  let left = k;
  if (k % 2) { g.push(1); left -= 1; }
  while (left > 0) { g.push(2); left -= 2; }
  return g;
}

// 版をくらべる（'0.2.0' < '0.10.0'）
export function older(a, b) {
  const pa = String(a || '0').split('.').map(Number), pb = String(b || '0').split('.').map(Number);
  for (let k = 0; k < 3; k++) {
    const x = pa[k] || 0, y = pb[k] || 0;
    if (x !== y) return x < y;
  }
  return false;
}

const POP = new Uint8Array(256).map((_, i) => { let c = 0; for (let x = i; x; x >>= 1) c += x & 1; return c; });
export function popcount(u) {
  let c = 0;
  for (let i = 0; i < u.length; i++) c += POP[u[i]];
  return c;
}

// 試し済みの番号のビット列（1万番号ごとの塊に分けて持つ）
//   known = true: 読んでいない塊は「まだ誰も試していない」とみなす（新しい段・全部のビット列を受け取ったあと）
//   loader: 塊を読む関数（サーバーは SQLite から。画面は使わない）
export class Bits {
  constructor(k, { known = true, loader = null } = {}) {
    this.k = k;
    this.N = 10 ** k;
    this.nb = Math.ceil(this.N / BLOCK);
    this.blocks = new Array(this.nb).fill(null);
    this.counts = new Uint32Array(this.nb); // 塊ごとの試し済みの数
    this.total = 0;
    this.known = known;
    this.loader = loader;
  }

  blockSize(b) { return Math.min(BLOCK, this.N - b * BLOCK); }
  byteLen(b) { return Math.ceil(this.blockSize(b) / 8); }
  isLoaded(b) { return !!this.blocks[b]; }

  // 塊を入れて数えなおす
  putBlock(b, bytes) {
    const u = new Uint8Array(this.byteLen(b));
    if (bytes) u.set(bytes.subarray(0, u.length));
    this.blocks[b] = u;
    const c = popcount(u);
    this.total += c - this.counts[b];
    this.counts[b] = c;
    return u;
  }

  // 塊ごとの数をまとめて入れる（7〜8桁の最初の読み込み）
  setCounts(arr) {
    this.total = 0;
    for (let b = 0; b < this.nb; b++) { this.counts[b] = arr[b] || 0; this.total += this.counts[b]; }
  }

  // 塊（分からなければ null）
  block(b) {
    const u = this.blocks[b];
    if (u) return u;
    if (this.loader) return this.putBlock(b, this.loader(b));
    if (this.known) {
      const z = new Uint8Array(this.byteLen(b));
      this.blocks[b] = z;
      return z;
    }
    return null;
  }

  // 試し済みか（分からなければ null）
  has(n) {
    const b = Math.floor(n / BLOCK);
    const u = this.block(b);
    if (!u) return null;
    const i = n - b * BLOCK;
    return ((u[i >> 3] >> (i & 7)) & 1) === 1;
  }

  // 試し済みにする。新しく試し済みになったら true（塊が分からないときは数だけ増やす）
  set(n) {
    const b = Math.floor(n / BLOCK);
    const u = this.block(b);
    if (u) {
      const i = n - b * BLOCK;
      const m = 1 << (i & 7);
      if (u[i >> 3] & m) return false;
      u[i >> 3] |= m;
    }
    this.counts[b]++;
    this.total++;
    return true;
  }

  // [a, a+size) のうち試し済みの数（size は 10 のべき。分からなければ null）
  count(a, size) {
    if (size >= BLOCK) {
      let c = 0;
      for (let b = a / BLOCK, e = (a + size) / BLOCK; b < e; b++) c += this.counts[b];
      return c;
    }
    const b = Math.floor(a / BLOCK);
    const u = this.block(b);
    if (!u) return null;
    let c = 0;
    for (let i = a - b * BLOCK, e = i + size; i < e; i++) c += (u[i >> 3] >> (i & 7)) & 1;
    return c;
  }

  get untried() { return this.N - this.total; }

  // まだ試されていない番号のうち r 番目（0 ≦ r < untried）。塊が分からなければ null
  pick(r) {
    for (let b = 0; b < this.nb; b++) {
      const free = this.blockSize(b) - this.counts[b];
      if (r >= free) { r -= free; continue; }
      const u = this.block(b);
      if (!u) return null;
      const size = this.blockSize(b);
      for (let i = 0; i < size; i++) {
        if ((u[i >> 3] >> (i & 7)) & 1) continue;
        if (r === 0) return b * BLOCK + i;
        r--;
      }
      return null;
    }
    return null;
  }

  // 全部のビット列（6桁まで）
  bytes() {
    const out = new Uint8Array(Math.ceil(this.N / 8));
    for (let b = 0; b < this.nb; b++) {
      const u = this.block(b);
      if (u) out.set(u, b * BLOCK_BYTES);
    }
    return out;
  }

  // 全部のビット列を入れる
  putAll(bytes) {
    this.total = 0;
    this.counts.fill(0);
    for (let b = 0; b < this.nb; b++) this.putBlock(b, bytes.subarray(b * BLOCK_BYTES, b * BLOCK_BYTES + this.byteLen(b)));
  }
}
