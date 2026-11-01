// どこにつなぐか
//   本番: 画面は GitHub Pages（https://9qu1.com/kagi/）、通信は Cloudflare（https://kagi-kaijo.nakamido.workers.dev）
//   手元: 画面も通信も wrangler dev（同じ場所）
const PROD_PAGE_HOSTS = ['9qu1.com', '9qu1.github.io'];
const IS_PROD_PAGE = PROD_PAGE_HOSTS.includes(location.hostname);
const WORKER = 'kagi-kaijo.nakamido.workers.dev';

export const API_ORIGIN = IS_PROD_PAGE ? `https://${WORKER}` : '';
export const WS_URL = IS_PROD_PAGE
  ? `wss://${WORKER}/ws`
  : `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
// 共有するときの住所（本番は 9qu1.com/kagi/、手元はいま開いている住所）
export const PAGE_URL = IS_PROD_PAGE ? 'https://9qu1.com/kagi/' : location.origin + location.pathname.replace(/[^/]*$/, '');
export const IS_LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
// 共有の文と画像に入れるもの（画像の住所は手元で作っても本番の住所）
export const HASHTAG = '#みんなで鍵解除';
export const SITE_LABEL = '9qu1.com/kagi/';
