// 名刺メーカー: 入力 → 名刺(canvas) → A4シート(canvas) → PDF(JPEGを貼ったPDFを自前で組み立てる)
// すべてブラウザ内で完結。座標はすべて mm、文字サイズは pt。

const $ = id => document.getElementById(id);
const PT = 25.4 / 72;            // 1pt = 0.3528mm
const CARD_W = 91, CARD_H = 55;  // 名刺サイズ(mm)
const A4_W = 210, A4_H = 297;
const PDF_DPI = 400;

// エーワン 51002 / 51481: A4・10面(2列×5段)・91×55mm・余白 上下11mm/左右14mm(すき間なし)
const PAPERS = {
  a51002: { cols: 2, rows: 5, mx: 14, my: 11, defCut: 'none' },
  a51481: { cols: 2, rows: 5, mx: 14, my: 11, defCut: 'none' },
  plain:  { cols: 2, rows: 5, mx: 14, my: 11, defCut: 'line' },
};

const FONTS = {
  gothic: '"Hiragino Kaku Gothic ProN","Hiragino Sans","Yu Gothic","YuGothic","Meiryo","Noto Sans JP",sans-serif',
  mincho: '"Yu Mincho","YuMincho","Hiragino Mincho ProN","MS PMincho","Noto Serif JP",serif',
};

const TEXT_IDS = ['name','kana','title','company','zip','address','tel','mail','url','snsLabel','sns',
  'q0label','q0text','q0place','q1label','q1text','q1place','backHead','intro','catch',
  'accent','colorMode','font','paper','cut','outMode','count','startPos','offX','offY'];
const CHECK_IDS = ['flip'];
const SLOTS = ['photo','logo','qr0','qr1'];

const images = { photo: null, logo: null, qr0: null, qr1: null };   // HTMLImageElement
const dataUrls = { photo: '', logo: '', qr0: '', qr1: '' };
let frontDesign = 'simple';
let backDesign = 'intro';

// ───────────────────────── 色ユーティリティ ─────────────────────────
function hex2rgb(h) { h = h.replace('#', ''); if (h.length === 3) h = h.split('').map(c => c + c).join(''); return [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16)); }
function mix(a, b, t) { const x = hex2rgb(a), y = hex2rgb(b); return '#' + x.map((v, i) => Math.round(v * (1 - t) + y[i] * t).toString(16).padStart(2, '0')).join(''); }
function lum(h) { const [r, g, b] = hex2rgb(h); return (0.299 * r + 0.587 * g + 0.114 * b) / 255; }

// ───────────────────────── 描画ラッパ(mm単位) ─────────────────────────
class G {
  constructor(w, h, dpi) {
    this.W = w; this.H = h; this.k = dpi / 25.4;
    this.cv = document.createElement('canvas');
    this.cv.width = Math.round(w * this.k); this.cv.height = Math.round(h * this.k);
    this.c = this.cv.getContext('2d');
    this.c.textBaseline = 'alphabetic';
  }
  rect(x, y, w, h, col) { this.c.fillStyle = col; this.c.fillRect(x * this.k, y * this.k, w * this.k, h * this.k); }
  strokeRect(x, y, w, h, wmm, col) {
    const c = this.c, k = this.k; c.strokeStyle = col; c.lineWidth = wmm * k; c.strokeRect(x * k, y * k, w * k, h * k);
  }
  hline(x, y, w, hmm, col) { this.rect(x, y - hmm / 2, w, hmm, col); }
  fontStr(o) { return `${o.weight || 400} ${Math.max(o.size * PT * this.k, 1)}px ${o.family}`; }
  setFont(o) {
    this.c.font = this.fontStr(o);
    if ('letterSpacing' in this.c) this.c.letterSpacing = o.ls ? `${o.ls * this.k}px` : '0px';
  }
  measure(s, o) { this.setFont(o); return this.c.measureText(s).width; }   // px
  // 1行描画。maxW(mm)を超える時は、まず小さく、それでも超えるなら横に詰める
  text(s, x, y, o) {
    if (s === '' || s == null) return;
    const c = this.c, k = this.k; let oo = o;
    let maxPx = o.maxW ? o.maxW * k : 0;
    if (maxPx) {
      let size = o.size;
      while (size > o.size * 0.7 && this.measure(s, { ...o, size }) > maxPx) size *= 0.96;
      oo = { ...o, size };
    }
    this.setFont(oo);
    c.fillStyle = o.color || '#000';
    c.textAlign = o.align || 'left';
    if (maxPx && c.measureText(s).width > maxPx) c.fillText(s, x * k, y * k, maxPx);
    else c.fillText(s, x * k, y * k);
  }
  // 日本語を文字単位で折り返す(禁則は最小限)
  wrap(s, maxW, o) {
    const NOHEAD = '、。，．,.)）」』】〕！？!?:：;；ー・…';
    const out = [], maxPx = maxW * this.k;
    for (const para of String(s).split(/\r?\n/)) {
      if (para === '') { out.push(''); continue; }
      let cur = '';
      for (const ch of para) {
        const t = cur + ch;
        if (cur && this.measure(t, o) > maxPx && !NOHEAD.includes(ch)) { out.push(cur); cur = ch; } else cur = t;
      }
      out.push(cur);
    }
    return out;
  }
  // 画像を枠に描く。mode: cover / contain、shape: rect / circle / round
  img(im, x, y, w, h, o = {}) {
    if (!im) return;
    const c = this.c, k = this.k, X = x * k, Y = y * k, Wp = w * k, Hp = h * k;
    c.save();
    c.beginPath();
    if (o.shape === 'circle') c.arc(X + Wp / 2, Y + Hp / 2, Math.min(Wp, Hp) / 2, 0, Math.PI * 2);
    else if (o.shape === 'round') { const r = (o.r || 1.2) * k; c.roundRect ? c.roundRect(X, Y, Wp, Hp, r) : c.rect(X, Y, Wp, Hp); }
    else c.rect(X, Y, Wp, Hp);
    c.clip();
    const iw = im.naturalWidth, ih = im.naturalHeight;
    const sc = (o.mode === 'contain') ? Math.min(Wp / iw, Hp / ih) : Math.max(Wp / iw, Hp / ih);
    const dw = iw * sc, dh = ih * sc;
    c.imageSmoothingQuality = 'high';
    c.drawImage(im, X + (Wp - dw) / 2, Y + (Hp - dh) / 2, dw, dh);
    c.restore();
  }
}

// ───────────────────────── QRコード ─────────────────────────
const qrCache = new Map();
function qrMatrix(text) {
  if (qrCache.has(text)) return qrCache.get(text);
  let m = null;
  try {
    const q = qrcode(0, 'M'); q.addData(text); q.make();
    const n = q.getModuleCount(); const rows = [];
    for (let r = 0; r < n; r++) { const row = []; for (let c = 0; c < n; c++) row.push(q.isDark(r, c)); rows.push(row); }
    m = { n, rows };
  } catch (e) { m = null; }
  qrCache.set(text, m);
  return m;
}
// 白いタイル(静寂域込み)の上にQRを描く。S = タイルの一辺(mm)
function drawQR(g, item, x, y, S) {
  g.rect(x, y, S, S, '#ffffff');
  if (item.img) { g.img(item.img, x + 0.4, y + 0.4, S - 0.8, S - 0.8, { mode: 'contain' }); return; }
  const m = qrMatrix(item.text);
  if (!m) return;
  const quiet = 2, cells = m.n + quiet * 2, k = g.k;
  const cell = S * k / cells, X = x * k, Y = y * k;
  g.c.fillStyle = '#000';
  for (let r = 0; r < m.n; r++) for (let c = 0; c < m.n; c++) {
    if (!m.rows[r][c]) continue;
    const x0 = Math.round(X + (c + quiet) * cell), x1 = Math.round(X + (c + quiet + 1) * cell);
    const y0 = Math.round(Y + (r + quiet) * cell), y1 = Math.round(Y + (r + quiet + 1) * cell);
    g.c.fillRect(x0, y0, x1 - x0, y1 - y0);
  }
}
function qrLabel(g, item, cx, y, size, p, maxW) {
  if (item.label) g.text(item.label, cx, y, { size, weight: 500, color: p.sub, family: p.family, align: 'center', maxW });
}

// ───────────────────────── 状態の読み取り ─────────────────────────
function getState() {
  const s = {};
  for (const id of TEXT_IDS) s[id] = $(id).value;
  for (const id of CHECK_IDS) s[id] = $(id).checked;
  for (const id of TEXT_IDS) if (!['intro'].includes(id)) s[id] = String(s[id]).trim();
  s.count = Math.max(1, Math.min(500, parseInt(s.count, 10) || 10));
  s.startPos = Math.max(1, Math.min(10, parseInt(s.startPos, 10) || 1));
  s.offX = parseFloat(s.offX) || 0; s.offY = parseFloat(s.offY) || 0;
  s.mono = s.colorMode === 'mono';
  if (s.mono) s.accent = '#2b2e34';
  s.front = frontDesign; s.back = backDesign;
  s.qrs = [0, 1].map(i => ({ label: s[`q${i}label`], text: s[`q${i}text`], img: images[`qr${i}`], place: s[`q${i}place`] }))
    .filter(q => q.img || q.text);
  s.frontQRs = s.qrs.filter(q => q.place !== 'back');
  s.backQRs = s.qrs.filter(q => q.place !== 'front');
  s.photo = images.photo; s.logo = images.logo;
  return s;
}

function palette(s) {
  const d = s.front;
  const dark = d === 'dark';
  const family = s.font === 'auto' ? (d === 'wafu' ? FONTS.mincho : FONTS.gothic) : FONTS[s.font];
  return {
    dark, family,
    bg: dark ? '#14161b' : d === 'wafu' ? '#fbf8f1' : '#ffffff',
    fg: dark ? '#ffffff' : '#1e2126',
    sub: dark ? '#b9bec8' : '#555a63',
    accent: dark ? mix(s.accent, '#ffffff', 0.4) : s.accent,
    rawAccent: s.accent,
  };
}

// ───────────────────────── 連絡先ブロック ─────────────────────────
function contactRows(s) {
  const r = [];
  const addr = [s.zip && ('〒' + s.zip), s.address].filter(Boolean).join(' ');
  if (addr) r.push(['住所', addr]);
  if (s.tel) r.push(['TEL', s.tel]);
  if (s.mail) r.push(['MAIL', s.mail]);
  if (s.url) r.push(['WEB', s.url.replace(/^https?:\/\//, '')]);
  if (s.sns) r.push([(s.snsLabel || 'SNS').toUpperCase(), s.sns]);
  return r;
}
function layoutContacts(g, rows, maxW, size, p) {
  const labO = { size: size * 0.86, weight: 700, family: p.family, ls: 0.12 };
  const valO = { size, weight: 400, family: p.family };
  let labelW = 0;
  for (const [l] of rows) if (l) labelW = Math.max(labelW, g.measure(l, labO) / g.k);
  labelW += 1.8;
  const lh = size * PT * 1.5, gap = 0.45;
  const items = rows.map(([l, v]) => ({ l, lines: g.wrap(v, maxW - labelW, valO) }));
  const n = items.reduce((a, it) => a + it.lines.length, 0);
  const height = (n - 1) * lh + (items.length - 1) * gap;
  return { items, labelW, lh, gap, height, labO, valO, size };
}
// 下端(最後の行の基準線)を yBottom に揃えて描く。limit より上に出るなら文字を小さくする
function drawContacts(g, s, p, x, maxW, yBottom, limit, sizes = [5.8, 5.4, 5.0, 4.7]) {
  const rows = contactRows(s);
  if (!rows.length) return;
  let L = null;
  for (const size of sizes) {
    L = layoutContacts(g, rows, maxW, size, p);
    if (yBottom - L.height - size * PT >= limit) break;
  }
  let y = yBottom - L.height;
  for (const it of L.items) {
    if (it.l) g.text(it.l, x, y, { ...L.labO, color: p.accent });
    for (const line of it.lines) { g.text(line, x + L.labelW, y, { ...L.valO, color: p.fg }); y += L.lh; }
    y += L.gap;
  }
}
// 中央そろえ(和風)。住所 / TEL+MAIL / WEB+SNS を1行にまとめる
function drawContactsCenter(g, s, p, cx, maxW, yBottom, size = 5.6) {
  const rows = contactRows(s);
  const by = Object.fromEntries(rows.map(([l, v]) => [l, v]));
  const addr = rows.find(r => r[0] === '住所');
  const snsRow = rows.find(r => !['住所', 'TEL', 'MAIL', 'WEB'].includes(r[0]));
  const groups = [[addr], [rows.find(r => r[0] === 'TEL'), rows.find(r => r[0] === 'MAIL')],
    [rows.find(r => r[0] === 'WEB'), snsRow]].map(gr => gr.filter(Boolean)).filter(gr => gr.length);
  const labO = { size: size * 0.86, weight: 700, family: p.family, ls: 0.12 };
  const valO = { size, weight: 400, family: p.family };
  const segW = ([l, v]) => (g.measure(l, labO) + g.measure(v, valO)) / g.k + 1.4;
  const lines = [];
  for (const gr of groups) {
    const w = gr.reduce((a, sg) => a + segW(sg), 0) + (gr.length - 1) * 3;
    if (gr.length > 1 && w > maxW) gr.forEach(sg => lines.push([sg])); else lines.push(gr);
  }
  const lh = size * PT * 1.55;
  let y = yBottom - (lines.length - 1) * lh;
  for (const gr of lines) {
    const w = gr.reduce((a, sg) => a + segW(sg), 0) + (gr.length - 1) * 3;
    let x = cx - Math.min(w, maxW) / 2;
    for (const sg of gr) {
      g.text(sg[0], x, y, { ...labO, color: p.accent });
      const lw = g.measure(sg[0], labO) / g.k + 1.4;
      g.text(sg[1], x + lw, y, { ...valO, color: p.fg, maxW: Math.max(maxW - lw, 10) });
      x += segW(sg) + 3;
    }
    y += lh;
  }
}

// 右下にQRを並べる。戻り値: 並べたQRの左端x(なければ右端)
function qrRowBottomRight(g, qrs, p, right, tileBottom, sizeOne, sizeMany, labelSize = 4.6) {
  if (!qrs.length) return right;
  const S = qrs.length === 1 ? sizeOne : sizeMany, gap = 1.6;
  const total = qrs.length * S + (qrs.length - 1) * gap;
  let x = right - total;
  const left = x;
  for (const q of qrs) {
    drawQR(g, q, x, tileBottom - S, S);
    qrLabel(g, q, x + S / 2, tileBottom + 2.7, labelSize, p, S + 3);
    x += S + gap;
  }
  return left;
}

// ───────────────────────── 表面 ─────────────────────────
function frontSimple(g, s, p, variant) {
  const W = CARD_W, H = CARD_H, X = 7, R = W - 7;
  const logo = s.logo;
  if (variant === 'bar') {
    g.rect(0, 0, W, 11, p.accent);
    const onAcc = lum(p.accent) > 0.78 ? '#1e2126' : '#ffffff';
    if (logo) {
      g.rect(R - 9, 1, 9, 9, '#ffffff'); g.img(logo, R - 8.6, 1.4, 8.2, 8.2, { mode: 'contain' });
    }
    g.text(s.company, X, 7.2, { size: 7.6, weight: 700, color: onAcc, family: p.family, maxW: logo ? 60 : 77 });
    g.text(s.title, X, 19, { size: 6.8, weight: 500, color: p.sub, family: p.family, maxW: 77 });
    g.text(s.name, X, 27.2, { size: 15.5, weight: 700, color: p.fg, family: p.family, maxW: 77, ls: 0.3 });
    g.text(s.kana, X, 31.6, { size: 5.6, color: p.sub, family: p.family, maxW: 60, ls: 0.25 });
  } else {
    if (p.dark) g.rect(0, 0, 1.4, H, p.accent);
    g.text(s.company, X, 9.6, { size: 7.5, weight: 600, color: p.sub, family: p.family, maxW: logo ? 60 : 77 });
    if (logo) g.img(logo, R - 13, 5, 13, 13, { mode: 'contain' });
    g.text(s.title, X, 18.2, { size: 6.8, weight: 500, color: p.sub, family: p.family, maxW: 77 });
    g.text(s.name, X, 26.2, { size: 16, weight: 700, color: p.fg, family: p.family, maxW: 77, ls: 0.3 });
    g.text(s.kana, X, 30.6, { size: 5.6, color: p.sub, family: p.family, maxW: 60, ls: 0.25 });
    g.rect(X, 33.4, 10, 0.45, p.accent);
  }
  const qrLeft = qrRowBottomRight(g, s.frontQRs, p, R, H - 5.8, 17, 14);
  const hasQR = s.frontQRs.length > 0;
  drawContacts(g, s, p, X, hasQR ? qrLeft - X - 3 : R - X, H - 5, variant === 'bar' ? 34 : 36);
}

function frontQrBig(g, s, p, guide) {
  const W = CARD_W, H = CARD_H, X = 7, PX = 53, PW = W - PX, tw = PX - X - 4.5;
  g.rect(PX, 0, PW, H, mix(p.accent, '#ffffff', 0.9));
  g.rect(PX, 0, 0.35, H, mix(p.accent, '#ffffff', 0.55));
  g.text(s.company, X, 9.4, { size: 6.4, weight: 600, color: p.sub, family: p.family, maxW: tw });
  g.text(s.title, X, 16.8, { size: 6.3, weight: 500, color: p.sub, family: p.family, maxW: tw });
  g.text(s.name, X, 24.8, { size: 13.5, weight: 700, color: p.fg, family: p.family, maxW: tw, ls: 0.2 });
  g.text(s.kana, X, 29, { size: 5.2, color: p.sub, family: p.family, maxW: tw, ls: 0.2 });
  g.rect(X, 31.8, 9, 0.45, p.accent);
  drawContacts(g, s, p, X, tw, H - 5, 34, [5.4, 5.0, 4.6, 4.3]);

  const qrs = s.frontQRs.slice(0, 2), cx = PX + PW / 2;
  if (qrs.length === 1) {
    const S = 28, y0 = (H - (S + 4)) / 2;
    drawQR(g, qrs[0], cx - S / 2, y0, S); qrLabel(g, qrs[0], cx, y0 + S + 3.3, 5.2, p, PW - 4);
  } else if (qrs.length === 2) {
    const S = 20, gap = 1.2, total = 2 * (S + 4) + gap, y0 = (H - total) / 2;
    qrs.forEach((q, i) => { const y = y0 + i * (S + 4 + gap); drawQR(g, q, cx - S / 2, y, S); qrLabel(g, q, cx, y + S + 3.1, 4.8, p, PW - 4); });
  } else if (s.logo) {
    g.img(s.logo, PX + 6, 12, PW - 12, H - 24, { mode: 'contain' });
  } else if (guide) {
    const c = g.c, k = g.k; c.save(); c.setLineDash([2 * k, 1.5 * k]); c.strokeStyle = mix(p.accent, '#ffffff', 0.4); c.lineWidth = 0.3 * k;
    c.strokeRect((PX + 6) * k, 11 * k, (PW - 12) * k, (H - 22) * k); c.restore();
    g.text('QRコードを設定', cx, H / 2 + 1, { size: 6, color: mix(p.accent, '#ffffff', 0.3), family: p.family, align: 'center' });
  }
}

function frontWafu(g, s, p) {
  const W = CARD_W, H = CARD_H, cx = W / 2;
  g.strokeRect(2.6, 2.6, W - 5.2, H - 5.2, 0.2, p.accent);
  g.strokeRect(3.3, 3.3, W - 6.6, H - 6.6, 0.08, mix(p.accent, '#ffffff', 0.5));
  const hasQR = s.frontQRs.length > 0;
  if (s.logo) g.img(s.logo, cx - 4, 4.6, 8, 8, { mode: 'contain' });
  const topY = s.logo ? 16 : 11.6;
  g.text(s.company, cx, topY, { size: 6.6, weight: 500, color: p.sub, family: p.family, align: 'center', maxW: 70, ls: 0.4 });
  g.text(s.title, cx, topY + 5, { size: 6.4, color: p.sub, family: p.family, align: 'center', maxW: 70, ls: 0.4 });
  const ny = topY + 13.6;
  g.text(s.name, cx, ny, { size: 16, weight: 600, color: p.fg, family: p.family, align: 'center', maxW: 70, ls: 1.2 });
  g.text(s.kana, cx, ny + 4.4, { size: 5.4, color: p.sub, family: p.family, align: 'center', maxW: 60, ls: 0.4 });
  g.rect(cx - 8, ny + 7.2, 16, 0.25, p.accent);
  const limit = ny + 9;
  if (hasQR) {
    const qrLeft = qrRowBottomRight(g, s.frontQRs, p, W - 8, H - 8.4, 14, 12, 4.2);
    drawContacts(g, s, p, 8, qrLeft - 8 - 3, H - 6.5, limit - 1.5, [5.2, 4.9, 4.6, 4.3]);
  } else {
    drawContactsCenter(g, s, p, cx, W - 16, H - 6.4, 5.4);
  }
}

function frontPhoto(g, s, p) {
  const W = CARD_W, H = CARD_H, X = 7, R = W - 7, D = 20, TX = X + D + 5;
  if (s.photo) g.img(s.photo, X, 6.5, D, D, { mode: 'cover', shape: 'circle' });
  else {
    const c = g.c, k = g.k; c.fillStyle = p.accent; c.beginPath(); c.arc((X + D / 2) * k, (6.5 + D / 2) * k, D / 2 * k, 0, Math.PI * 2); c.fill();
    const ch = Array.from(s.name || s.company || '名')[0];
    g.text(ch, X + D / 2, 6.5 + D / 2 + 3.6, { size: 17, weight: 700, color: lum(p.accent) > 0.78 ? '#1e2126' : '#fff', family: p.family, align: 'center' });
  }
  const tw = R - TX;
  g.text(s.company, TX, 10.4, { size: 6.3, weight: 600, color: p.sub, family: p.family, maxW: tw });
  g.text(s.title, TX, 15.6, { size: 6.2, color: p.sub, family: p.family, maxW: tw });
  g.text(s.name, TX, 23.6, { size: 14.5, weight: 700, color: p.fg, family: p.family, maxW: tw, ls: 0.25 });
  g.text(s.kana, TX, 27.6, { size: 5.3, color: p.sub, family: p.family, maxW: tw, ls: 0.2 });
  g.hline(X, 32.4, R - X, 0.25, mix(p.accent, '#ffffff', 0.55));
  const qrLeft = qrRowBottomRight(g, s.frontQRs, p, R, H - 5.8, 14.5, 12.5, 4.4);
  drawContacts(g, s, p, X, (s.frontQRs.length ? qrLeft - X - 3 : R - X), H - 5, 34.6);
}

// ───────────────────────── 裏面 ─────────────────────────
function backIntro(g, s, p) {
  const W = CARD_W, H = CARD_H, X = 7, R = W - 7;
  if (p.dark) g.rect(0, 0, 1.4, H, p.accent);
  const pic = s.photo || s.logo;
  if (pic) g.img(pic, R - 13, 5.2, 13, 13, s.photo ? { mode: 'cover', shape: 'circle' } : { mode: 'contain' });
  g.text(s.backHead || 'PROFILE', X, 9, { size: 5.6, weight: 700, color: p.accent, family: p.family, ls: 0.7 });
  g.text(s.name, X, 15.6, { size: 9.5, weight: 700, color: p.fg, family: p.family, maxW: pic ? 58 : 77, ls: 0.2 });
  const sub = [s.company, s.title].filter(Boolean).join(' / ');
  g.text(sub, X, 20, { size: 5.6, color: p.sub, family: p.family, maxW: pic ? 58 : 77 });
  g.rect(X, 22.4, 8, 0.4, p.accent);

  const qrs = s.backQRs.slice(0, 2);
  const S = qrs.length === 1 ? 17 : 12, gap = 1.2;
  const bodyW = R - X - (qrs.length ? S + 4 : 0);
  const y0 = 28, yMax = 51.5, text = s.intro || '';
  let size = 7.4, lines = [], lh = 0, fits = false;
  for (const sz of [7.4, 7, 6.6, 6.2, 5.8, 5.4, 5.0]) {
    size = sz; lh = sz * PT * 1.62;
    lines = g.wrap(text, bodyW, { size: sz, family: p.family });
    if (y0 + (lines.length - 1) * lh <= yMax) { fits = true; break; }
  }
  s._introOverflow = !fits;
  const maxLines = Math.max(1, Math.floor((yMax - y0) / lh) + 1);
  if (!fits) { lines = lines.slice(0, maxLines); lines[lines.length - 1] = lines[lines.length - 1].replace(/.?$/, '…'); }
  lines.forEach((ln, i) => g.text(ln, X, y0 + i * lh, { size, color: p.fg, family: p.family }));

  if (qrs.length) {
    const x = R - S; let y = qrs.length === 1 ? 27 : 24.4;
    qrs.forEach(q => { drawQR(g, q, x, y, S); qrLabel(g, q, x + S / 2, y + S + 2.6, 4.2, p, S + 3); y += S + 4.4 + gap; });
  }
}

function backQr(g, s, p) {
  const W = CARD_W, H = CARD_H;
  let qrs = s.backQRs.slice(0, 2);
  if (!qrs.length) qrs = s.qrs.slice(0, 2);
  if (p.dark) g.rect(0, 0, 1.4, H, p.accent);
  const hasCatch = !!s.catch;
  if (hasCatch) g.text(s.catch, W / 2, 10.2, { size: 8, weight: 700, color: p.fg, family: p.family, align: 'center', maxW: 78, ls: 0.3 });
  if (!qrs.length) {
    g.text('QRコードを設定してください', W / 2, H / 2 + 2, { size: 7, color: p.sub, family: p.family, align: 'center' });
    return;
  }
  const S = qrs.length === 1 ? 28 : 25, gap = 10;
  const total = qrs.length * S + (qrs.length - 1) * gap;
  const top = hasCatch ? 15 : (H - (S + 4)) / 2;
  let x = (W - total) / 2;
  qrs.forEach(q => { drawQR(g, q, x, top, S); qrLabel(g, q, x + S / 2, top + S + 3.6, 5.4, p, S + 6); x += S + gap; });
}

function backBrand(g, s, p) {
  const W = CARD_W, H = CARD_H, cx = W / 2;
  g.rect(0, 0, W, H, p.rawAccent);
  const on = lum(p.rawAccent) > 0.78 ? '#1e2126' : '#ffffff';
  const onSoft = lum(p.rawAccent) > 0.78 ? '#4d4d4d' : 'rgba(255,255,255,.85)';
  if (s.logo) {
    g.rect(cx - 11, 7, 22, 22, '#ffffff');
    g.img(s.logo, cx - 10, 8, 20, 20, { mode: 'contain' });
    g.text(s.company, cx, 40, { size: 9, weight: 700, color: on, family: p.family, align: 'center', maxW: 76, ls: 0.6 });
    g.text(s.catch, cx, 46.4, { size: 5.8, color: onSoft, family: p.family, align: 'center', maxW: 76, ls: 0.3 });
  } else {
    g.text(s.company || s.name, cx, s.catch ? 28 : 31, { size: 13, weight: 700, color: on, family: p.family, align: 'center', maxW: 76, ls: 0.8 });
    g.text(s.catch, cx, 36, { size: 6.2, color: onSoft, family: p.family, align: 'center', maxW: 76, ls: 0.3 });
  }
}

// 名刺1枚を描いたcanvasを返す
function renderCard(s, side, dpi, guide = false) {
  const g = new G(CARD_W, CARD_H, dpi);
  const p = palette(s);
  const brand = side === 'back' && s.back === 'brand';
  if (!brand) g.rect(0, 0, CARD_W, CARD_H, p.bg);
  if (side === 'front') {
    if (s.front === 'simple') frontSimple(g, s, p, 'plain');
    else if (s.front === 'bar') frontSimple(g, s, p, 'bar');
    else if (s.front === 'dark') frontSimple(g, s, p, 'dark');
    else if (s.front === 'qrbig') frontQrBig(g, s, p, guide);
    else if (s.front === 'wafu') frontWafu(g, s, p);
    else if (s.front === 'photo') frontPhoto(g, s, p);
  } else {
    if (s.back === 'intro') backIntro(g, s, p);
    else if (s.back === 'qr') backQr(g, s, p);
    else if (s.back === 'brand') backBrand(g, s, p);
  }
  if (s.mono) toGray(g.cv);
  return g.cv;
}
// 白黒: 仕上がったカードを丸ごとグレーにする(色・写真・ロゴ・QR画像すべて)
function toGray(cv) {
  const c = cv.getContext('2d'), d = c.getImageData(0, 0, cv.width, cv.height), a = d.data;
  for (let i = 0; i < a.length; i += 4) { const y = 0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2]; a[i] = a[i + 1] = a[i + 2] = y; }
  c.putImageData(d, 0, 0);
}

// ───────────────────────── シート(A4) ─────────────────────────
function planPages(s) {
  const P = PAPERS[s.paper], per = P.cols * P.rows;
  const start = s.startPos - 1;
  const sheets = Math.ceil((start + s.count) / per);
  let mode = s.outMode;
  if (s.back === 'none') mode = 'front';
  const pages = [];
  for (let sh = 0; sh < sheets; sh++) {
    const cells = [];
    for (let i = sh * per; i < (sh + 1) * per; i++) if (i >= start && i < start + s.count) cells.push(i - sh * per);
    if (mode === 'front' || mode === 'both') pages.push({ side: 'front', cells, sheet: sh + 1 });
    if (mode === 'back' || mode === 'both') pages.push({ side: 'back', cells, sheet: sh + 1 });
  }
  return { pages, sheets, mode };
}

function drawSheet(s, page, cards, dpi, minLinePx = 0) {
  const P = PAPERS[s.paper], k = dpi / 25.4;
  const cv = document.createElement('canvas');
  cv.width = Math.round(A4_W * k); cv.height = Math.round(A4_H * k);
  const c = cv.getContext('2d');
  c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height);
  const card = cards[page.side];
  const ox = P.mx + s.offX, oy = P.my + s.offY;
  for (const idx of page.cells) {
    const r = Math.floor(idx / P.cols); let col = idx % P.cols;
    if (page.side === 'back' && s.flip) col = P.cols - 1 - col;
    const x0 = Math.round((ox + col * CARD_W) * k), x1 = Math.round((ox + (col + 1) * CARD_W) * k);
    const y0 = Math.round((oy + r * CARD_H) * k), y1 = Math.round((oy + (r + 1) * CARD_H) * k);
    c.drawImage(card, x0, y0, x1 - x0, y1 - y0);
  }
  // 区切り線(細くて薄い灰色)
  if (s.cut !== 'none') {
    const lw = Math.max(0.12 * k, minLinePx);
    c.strokeStyle = '#b4b4b4'; c.lineWidth = lw; c.lineCap = 'butt';
    const gx = i => (ox + i * CARD_W) * k, gy = j => (oy + j * CARD_H) * k;
    const gridW = P.cols * CARD_W, gridH = P.rows * CARD_H;
    const seg = (x1, y1, x2, y2) => { c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke(); };
    if (s.cut === 'line') {
      const ext = 3 * k;
      for (let i = 0; i <= P.cols; i++) seg(gx(i), gy(0) - ext, gx(i), gy(0) + gridH * k + ext);
      for (let j = 0; j <= P.rows; j++) seg(gx(0) - ext, gy(j), gx(0) + gridW * k + ext, gy(j));
    } else {
      const a = 1.2 * k, b = 4.2 * k;   // 紙の端側に、カードの外へ3mmのトンボ
      for (let i = 0; i <= P.cols; i++) {
        seg(gx(i), gy(0) - b, gx(i), gy(0) - a);
        seg(gx(i), gy(0) + gridH * k + a, gx(i), gy(0) + gridH * k + b);
      }
      for (let j = 0; j <= P.rows; j++) {
        seg(gx(0) - b, gy(j), gx(0) - a, gy(j));
        seg(gx(0) + gridW * k + a, gy(j), gx(0) + gridW * k + b, gy(j));
      }
    }
  }
  return cv;
}

// ───────────────────────── PDF(JPEGを貼るだけの最小PDF) ─────────────────────────
const enc = new TextEncoder();
function canvasToJpeg(cv, q = 0.93) {
  return new Promise((res, rej) => cv.toBlob(b => b ? b.arrayBuffer().then(a => res(new Uint8Array(a))) : rej(new Error('JPEG変換に失敗')), 'image/jpeg', q));
}
function buildPdf(jpegPages, title) {
  const PW = 595.276, PH = 841.89;
  const parts = []; let offset = 0; const offsets = [];
  const push = d => { const u = typeof d === 'string' ? enc.encode(d) : d; parts.push(u); offset += u.length; };
  const obj = (n, body) => { offsets[n] = offset; push(`${n} 0 obj\n`); push(body); push('\nendobj\n'); };
  push(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  const n = jpegPages.length;
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Kids [${jpegPages.map((_, i) => `${4 + i * 3} 0 R`).join(' ')}] /Count ${n} >>`);
  obj(3, `<< /Title <${[...('﻿' + title)].map(ch => ch.charCodeAt(0).toString(16).padStart(4, '0')).join('')}> /Producer (meishi) >>`);
  jpegPages.forEach((pg, i) => {
    const po = 4 + i * 3, co = po + 1, io = po + 2;
    obj(po, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /XObject << /Im0 ${io} 0 R >> >> /Contents ${co} 0 R >>`);
    const content = `q ${PW} 0 0 ${PH} 0 0 cm /Im0 Do Q`;
    obj(co, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    offsets[io] = offset;
    push(`${io} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${pg.w} /Height ${pg.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${pg.data.length} >>\nstream\n`);
    push(pg.data); push('\nendstream\nendobj\n');
  });
  const total = 4 + n * 3;
  const xref = offset;
  let x = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let i = 1; i < total; i++) x += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  x += `trailer\n<< /Size ${total} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  push(x);
  return new Blob(parts, { type: 'application/pdf' });
}

// ───────────────────────── 画面の更新 ─────────────────────────
let pending = 0;
function schedule() { cancelAnimationFrame(pending); pending = requestAnimationFrame(() => setTimeout(refresh, 0)); }

function blit(cv, id, hide = false) {
  const t = $(id); t.width = cv.width; t.height = cv.height; t.getContext('2d').drawImage(cv, 0, 0);
}

function refresh() {
  const s = getState();
  const hasBack = s.back !== 'none';
  // 名刺プレビュー
  const front = renderCard(s, 'front', 200, true);
  blit(front, 'cvFront'); blit(front, 'heroFront');
  let backCv = null;
  if (hasBack) { backCv = renderCard(s, 'back', 200, true); blit(backCv, 'cvBack'); blit(backCv, 'heroBack'); }
  $('cvBackWrap').hidden = !hasBack; $('heroBackWrap').hidden = !hasBack;
  // 警告
  const warns = [];
  if (hasBack && s.back === 'intro' && s._introOverflow) warns.push('自己紹介が長すぎて入りきりません。文章を短くしてください(末尾を省略して表示しています)。');
  if (s.front === 'qrbig' && !s.frontQRs.length) warns.push('「QR大きめ」には、表面に載せるQRコードが必要です。②で設定してください。');
  if (s.qrs.some(q => !q.img && !qrMatrix(q.text))) warns.push('QRコードに変換できないURLがあります(長すぎる可能性)。');
  $('warn').textContent = warns.join(' '); $('warn').className = 'status' + (warns.length ? ' warn-text' : '');
  // 裏面の入力欄の出し分け
  $('colorField').style.opacity = s.mono ? '.4' : ''; $('monoNote').hidden = !s.mono;
  document.querySelectorAll('[data-for]').forEach(el => { el.hidden = !el.dataset.for.split(' ').includes(s.back); });
  $('backNote').textContent = ({
    none: '裏面は印刷しません(表面だけのPDFになります)。',
    intro: '写真(なければロゴ)があれば右上に出ます。②で「裏面」または「表面と裏面」にしたQRが、右側に小さく載ります。',
    qr: '②で「裏面」にしたQRを大きく載せます(未設定なら、すべてのQRを使います)。',
    brand: 'テーマ色のベタ塗り面です。ロゴがあれば中央に載せます。淡い色だと用紙の端に白い縁が出ることがあります。',
  })[s.back];
  // シートのプレビュー
  const { pages, sheets, mode } = planPages(s);
  const cards = { front, back: backCv };
  const box = $('sheets'); box.innerHTML = '';
  const show = [];
  const firstFront = pages.find(p => p.side === 'front'), firstBack = pages.find(p => p.side === 'back');
  if (firstFront) show.push([firstFront, '表面']); if (firstBack) show.push([firstBack, '裏面']);
  for (const [pg, cap] of show) {
    const fig = document.createElement('figure'); fig.className = 'sheet-fig';
    const cv = drawSheet(s, pg, cards, 90, 1);
    const fc = document.createElement('figcaption'); fc.textContent = `${cap}(1枚目のシート)`;
    fig.append(cv, fc); box.append(fig);
  }
  $('sheetInfo').textContent = `${s.count}枚 → A4 ${sheets}シート / PDF ${pages.length}ページ` +
    (mode === 'both' ? '(表・裏が交互に並びます。両面印刷、または表を刷った紙を裏返して裏を刷ります)' : '');
  $('make').disabled = !pages.length;
}

// ───────────────────────── 保存・復元 ─────────────────────────
const LS = 'meishi.v1';
function save() {
  try {
    const v = {};
    for (const id of TEXT_IDS) v[id] = $(id).value;
    for (const id of CHECK_IDS) v[id] = $(id).checked;
    v.front = frontDesign; v.back = backDesign; v.images = dataUrls;
    localStorage.setItem(LS, JSON.stringify(v));
  } catch (e) { /* 容量超過などは無視 */ }
}
function load() {
  let v = null;
  try { v = JSON.parse(localStorage.getItem(LS) || 'null'); } catch (e) { /* ignore */ }
  if (!v) return;
  for (const id of TEXT_IDS) if (id in v && $(id)) $(id).value = v[id];
  for (const id of CHECK_IDS) if (id in v && $(id)) $(id).checked = v[id];
  if (v.front) frontDesign = v.front;
  if (v.back) backDesign = v.back;
  if (v.images) for (const k of SLOTS) if (v.images[k]) setImage(k, v.images[k], false);
}

// ───────────────────────── 画像スロット ─────────────────────────
function setImage(slot, url, doSave = true) {
  const im = new Image();
  im.onload = () => { images[slot] = im; dataUrls[slot] = url; updateSlotUI(slot); if (doSave) save(); schedule(); };
  im.src = url;
}
function clearImage(slot) { images[slot] = null; dataUrls[slot] = ''; updateSlotUI(slot); save(); schedule(); }
function updateSlotUI(slot) {
  const el = document.querySelector(`.imgslot[data-slot="${slot}"]`); if (!el) return;
  const th = el.querySelector('.slot-thumb'), clr = el.querySelector('.slot-clear');
  th.hidden = clr.hidden = !images[slot];
  if (images[slot]) th.src = dataUrls[slot];
}
function readImageFile(file, slot) {
  const fr = new FileReader();
  fr.onload = () => {
    const im = new Image();
    im.onload = () => {
      const max = slot.startsWith('qr') ? 1000 : 900, sc = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
      const cv = document.createElement('canvas'); cv.width = Math.round(im.naturalWidth * sc); cv.height = Math.round(im.naturalHeight * sc);
      const c = cv.getContext('2d');
      const png = /png|webp|gif|svg/.test(file.type) || slot.startsWith('qr');
      if (!png) { c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height); }
      c.imageSmoothingQuality = 'high'; c.drawImage(im, 0, 0, cv.width, cv.height);
      setImage(slot, cv.toDataURL(png ? 'image/png' : 'image/jpeg', 0.9));
    };
    im.onerror = () => alert('画像を読み込めませんでした。');
    im.src = fr.result;
  };
  fr.readAsDataURL(file);
}

// ───────────────────────── 起動 ─────────────────────────
function syncGrid(gridId, value) {
  document.querySelectorAll(`#${gridId} .theme-swatch`).forEach(b => b.classList.toggle('selected', b.dataset.v === value));
}
function syncColorDots() {
  const cur = $('accent').value.toLowerCase();
  document.querySelectorAll('#colorSwatches .color-dot').forEach(b => b.classList.toggle('selected', b.dataset.c === cur));
}

function init() {
  load();
  syncGrid('frontGrid', frontDesign); syncGrid('backGrid', backDesign); syncColorDots();
  SLOTS.forEach(updateSlotUI);

  for (const id of [...TEXT_IDS, ...CHECK_IDS]) {
    const el = $(id);
    el.addEventListener('input', () => { if (id === 'accent') syncColorDots(); save(); schedule(); });
    el.addEventListener('change', () => { save(); schedule(); });
  }
  // 用紙を変えたら、区切り線の既定も切り替える
  $('paper').addEventListener('change', () => { $('cut').value = PAPERS[$('paper').value].defCut; save(); schedule(); });

  document.querySelectorAll('#frontGrid .theme-swatch').forEach(b => b.addEventListener('click', () => { frontDesign = b.dataset.v; syncGrid('frontGrid', frontDesign); save(); schedule(); }));
  document.querySelectorAll('#backGrid .theme-swatch').forEach(b => b.addEventListener('click', () => { backDesign = b.dataset.v; syncGrid('backGrid', backDesign); save(); schedule(); }));
  document.querySelectorAll('#colorSwatches .color-dot').forEach(b => b.addEventListener('click', () => { $('accent').value = b.dataset.c; syncColorDots(); save(); schedule(); }));

  document.querySelectorAll('.imgslot').forEach(el => {
    const slot = el.dataset.slot;
    el.querySelector('input[type=file]').addEventListener('change', e => { const f = e.target.files[0]; if (f) readImageFile(f, slot); e.target.value = ''; });
    el.querySelector('.slot-clear').addEventListener('click', () => clearImage(slot));
  });

  $('make').addEventListener('click', makePdf);
  document.fonts && document.fonts.ready.then(schedule);
  schedule();
}

let lastUrl = '';
async function makePdf() {
  const s = getState();
  const btn = $('make'), prog = $('prog'), msg = $('msg'), out = $('out');
  btn.disabled = true; out.innerHTML = ''; prog.hidden = false; prog.value = 0; msg.className = 'status';
  try {
    const { pages } = planPages(s);
    msg.textContent = 'PDFを作っています…';
    const cards = { front: renderCard(s, 'front', PDF_DPI), back: s.back !== 'none' ? renderCard(s, 'back', PDF_DPI) : null };
    const jpegs = [];
    for (let i = 0; i < pages.length; i++) {
      const cv = drawSheet(s, pages[i], cards, PDF_DPI);
      jpegs.push({ data: await canvasToJpeg(cv), w: cv.width, h: cv.height });
      cv.width = cv.height = 1;   // メモリを早めに手放す
      prog.value = (i + 1) / pages.length;
      await new Promise(r => setTimeout(r, 0));
    }
    const blob = buildPdf(jpegs, '名刺');
    if (lastUrl) URL.revokeObjectURL(lastUrl);
    lastUrl = URL.createObjectURL(blob);
    const mb = (blob.size / 1048576).toFixed(1);
    msg.textContent = `できました(${pages.length}ページ・${mb}MB)。印刷は「実際のサイズ(100%)」で。`;
    out.innerHTML = `<div class="out-links"><a class="btn-primary" href="${lastUrl}" download="meishi.pdf">PDFをダウンロード</a><a class="btn-outline" href="${lastUrl}" target="_blank" rel="noopener">開いて印刷する</a></div>`;
  } catch (e) {
    msg.textContent = 'PDFを作れませんでした: ' + (e && e.message ? e.message : e); msg.className = 'status is-error';
  } finally {
    prog.hidden = true; btn.disabled = false;
  }
}

init();
