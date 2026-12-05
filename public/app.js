// 傍聴名刺: 入力 → 名刺(canvas) → A4・10面PDF。すべてブラウザ内で完結。
// 座標はmm、文字サイズはpt。

const $ = id => document.getElementById(id);
const PT = 25.4 / 72;
const CARD_W = 91, CARD_H = 55;
const A4_W = 210, A4_H = 297;
const COLS = 2, ROWS = 5, MX = 14, MY = 11;   // エーワン51002系: 91×55mm・10面
const STORE = 'bocho-meishi-v1';

const SANS = '"Hiragino Kaku Gothic ProN","Hiragino Sans","Yu Gothic","YuGothic","Meiryo","Noto Sans JP",sans-serif';

const IDS = ['name', 'romaji', 'tagline', 'contact', 'qr', 'qrLabel', 'intro'];
const DEFAULTS = {
  name: '傍聴 花子',
  romaji: 'Hanako Bocho',
  tagline: '傍聴歴3年 / 刑事裁判が中心です',
  contact: 'X  @example\nmail  you@example.com',
  qr: '',
  qrLabel: 'LINE友だち追加',
  intro: '',
};

// ───────────────────────── 描画ラッパ(mm単位) ─────────────────────────
class G {
  constructor(dpi) {
    this.k = dpi / 25.4;
    this.cv = document.createElement('canvas');
    this.cv.width = Math.round(CARD_W * this.k);
    this.cv.height = Math.round(CARD_H * this.k);
    this.c = this.cv.getContext('2d');
  }
  rect(x, y, w, h, col) { this.c.fillStyle = col; this.c.fillRect(x * this.k, y * this.k, w * this.k, h * this.k); }
  font(o) {
    this.c.font = `${o.weight || 400} ${Math.max(o.size * PT * this.k, 1)}px ${o.family}`;
    if ('letterSpacing' in this.c) this.c.letterSpacing = o.ls ? `${o.ls * this.k}px` : '0px';
  }
  measure(s, o) { this.font(o); return this.c.measureText(s).width / this.k; }   // mm
  // 1行。maxW(mm)に収まるよう、まず文字を小さく(最小70%)、それでも超えたら横に詰める
  text(s, x, y, o) {
    if (!s) return;
    let size = o.size;
    if (o.maxW) while (size > o.size * 0.7 && this.measure(s, { ...o, size }) > o.maxW) size *= 0.96;
    const oo = { ...o, size };
    this.font(oo);
    this.c.fillStyle = o.color;
    this.c.textAlign = o.center ? 'center' : 'left';
    this.c.textBaseline = 'alphabetic';
    if (o.maxW && this.measure(s, oo) > o.maxW) this.c.fillText(s, x * this.k, y * this.k, o.maxW * this.k);
    else this.c.fillText(s, x * this.k, y * this.k);
  }
  // 文字単位の折り返し(日本語向け)
  wrap(s, maxW, o) {
    const NOHEAD = '、。，．,.)）」』】〕！？!?:：;；ー・…';
    const out = [];
    for (const para of String(s).split(/\r?\n/)) {
      let cur = '';
      for (const ch of para) {
        const t = cur + ch;
        if (cur && this.measure(t, o) > maxW && !NOHEAD.includes(ch)) { out.push(cur); cur = ch; } else cur = t;
      }
      out.push(cur);
    }
    return out;
  }
}

// ───────────────────────── QR(余白なし・背景なしで描く) ─────────────────────────
const qrCache = new Map();
function qrMatrix(text) {
  if (qrCache.has(text)) return qrCache.get(text);
  let m = null;
  try {
    const q = qrcode(0, 'L'); q.addData(text); q.make();
    const n = q.getModuleCount(), rows = [];
    for (let r = 0; r < n; r++) { const row = []; for (let c = 0; c < n; c++) row.push(q.isDark(r, c)); rows.push(row); }
    m = { n, rows };
  } catch (e) { m = null; }
  qrCache.set(text, m);
  return m;
}
function drawQR(g, text, x, y, S, color) {
  const m = qrMatrix(text);
  if (!m) return false;
  const cell = S * g.k / m.n, X = x * g.k, Y = y * g.k;
  g.c.fillStyle = color;
  for (let r = 0; r < m.n; r++) for (let c = 0; c < m.n; c++) {
    if (!m.rows[r][c]) continue;
    const x0 = Math.round(X + c * cell), x1 = Math.round(X + (c + 1) * cell);
    const y0 = Math.round(Y + r * cell), y1 = Math.round(Y + (r + 1) * cell);
    g.c.fillRect(x0, y0, x1 - x0, y1 - y0);
  }
  return true;
}

// ───────────────────────── 状態 ─────────────────────────
function getState() {
  const s = {};
  for (const id of IDS) s[id] = $(id).value;
  s.name = s.name.trim(); s.romaji = s.romaji.trim(); s.tagline = s.tagline.trim(); s.qr = s.qr.trim(); s.qrLabel = s.qrLabel.trim(); s.intro = s.intro.trim();
  s.lines = s.contact.split(/\r?\n/).map(t => t.trim()).filter(Boolean).slice(0, 5);
  s.cut = $('cut').checked;
  return s;
}

// ───────────────────────── デザイン ─────────────────────────
// 名前と連絡先を左に、QRを右下に
function drawCard(g, s) {
  g.rect(0, 0, CARD_W, CARD_H, '#ffffff');
  const ink = '#4b4a48', soft = '#85827d';
  const hasQr = !!s.qr && qrMatrix(s.qr);
  const textW = hasQr ? 45 : 71;
  g.text(s.name, 10, 18, { size: 11, family: SANS, color: ink, ls: 1.6, maxW: textW });
  if (s.romaji) g.text(s.romaji, 10, 23.5, { size: 6.5, family: SANS, color: soft, ls: 0.4, maxW: textW });

  const rows = [];
  if (s.tagline) g.wrap(s.tagline, textW, { size: 6.6, family: SANS, ls: 0.3 }).slice(0, 2).forEach(t => rows.push(t));
  s.lines.forEach(t => rows.push(t));
  const lh = rows.length > 6 ? 3.7 : 4.3;
  const top = 31.5;
  rows.forEach((t, i) => g.text(t, 10, top + i * lh, { size: 6.6, family: SANS, color: soft, ls: 0.3, maxW: textW }));
  if (hasQr) {
    const qx = CARD_W - 9 - 22;
    drawQR(g, s.qr, qx, s.qrLabel ? 22 : 26, 22, '#000');
    if (s.qrLabel) {
      g.c.textAlign = 'center';
      g.text(s.qrLabel, qx + 11, 49.5, { size: 5.6, family: SANS, color: soft, ls: 0.2, maxW: 24, center: true });
    }
  }
}

// 裏面: 自己紹介の文章だけ。長いときは文字を小さくして収める
function drawBack(g, s) {
  g.rect(0, 0, CARD_W, CARD_H, '#ffffff');
  const maxW = CARD_W - 20, maxH = CARD_H - 20;
  let size = 7.6, lines, lh;
  for (;;) {
    lines = g.wrap(s.intro, maxW, { size, family: SANS, ls: 0.2 });
    lh = size * PT * 1.75;
    if (lines.length * lh <= maxH || size <= 4.4) break;
    size -= 0.2;
  }
  lines.forEach((t, i) => g.text(t, 10, 10 + size * PT + i * lh, { size, family: SANS, color: '#4b4a48', ls: 0.2 }));
}

function renderCard(s, dpi, side = 'front') {
  const g = new G(dpi);
  (side === 'back' ? drawBack : drawCard)(g, s);
  return g.cv;
}

// ───────────────────────── 画面更新・保存 ─────────────────────────
function refresh() {
  const s = getState();
  const card = renderCard(s, 300);
  const cv = $('cv');
  cv.width = card.width; cv.height = card.height;
  cv.getContext('2d').drawImage(card, 0, 0);
  const bk = $('cvBack');
  bk.hidden = !s.intro;
  if (s.intro) {
    const b = renderCard(s, 300, 'back');
    bk.width = b.width; bk.height = b.height;
    bk.getContext('2d').drawImage(b, 0, 0);
  }
  const hasQr = !!s.qr;
  $('msg').textContent = hasQr && !qrMatrix(s.qr) ? 'URLが長すぎてQRコードにできません。短くしてください。' : '';
}
let pending = 0;
function schedule() { cancelAnimationFrame(pending); pending = requestAnimationFrame(() => { save(); refresh(); }); }

function save() {
  try { localStorage.setItem(STORE, JSON.stringify({ ...Object.fromEntries(IDS.map(id => [id, $(id).value])), cut: $('cut').checked })); } catch (e) { /* 保存できなくても動く */ }
}
function load() {
  let d = {};
  try { d = JSON.parse(localStorage.getItem(STORE) || '{}'); } catch (e) { d = {}; }
  for (const id of IDS) $(id).value = typeof d[id] === 'string' ? d[id] : DEFAULTS[id];
  $('cut').checked = !!d.cut;
}
// ───────────────────────── 出力 ─────────────────────────
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const toBlob = (cv, type, q) => new Promise((res, rej) => cv.toBlob(b => b ? res(b) : rej(new Error('変換に失敗しました')), type, q));

function drawSheet(card, s, dpi) {
  const k = dpi / 25.4;
  const cv = document.createElement('canvas');
  cv.width = Math.round(A4_W * k); cv.height = Math.round(A4_H * k);
  const c = cv.getContext('2d');
  c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height);
  for (let r = 0; r < ROWS; r++) for (let col = 0; col < COLS; col++) {
    const x0 = Math.round((MX + col * CARD_W) * k), x1 = Math.round((MX + (col + 1) * CARD_W) * k);
    const y0 = Math.round((MY + r * CARD_H) * k), y1 = Math.round((MY + (r + 1) * CARD_H) * k);
    c.drawImage(card, x0, y0, x1 - x0, y1 - y0);
  }
  if (s.cut) {   // 細くて薄い切り取り線
    c.strokeStyle = '#b8b8b8'; c.lineWidth = Math.max(0.12 * k, 1);
    const seg = (a, b, d, e) => { c.beginPath(); c.moveTo(a, b); c.lineTo(d, e); c.stroke(); };
    const ext = 3 * k, gw = COLS * CARD_W * k, gh = ROWS * CARD_H * k, ox = MX * k, oy = MY * k;
    for (let i = 0; i <= COLS; i++) seg(ox + i * CARD_W * k, oy - ext, ox + i * CARD_W * k, oy + gh + ext);
    for (let j = 0; j <= ROWS; j++) seg(ox - ext, oy + j * CARD_H * k, ox + gw + ext, oy + j * CARD_H * k);
  }
  return cv;
}

// JPEGを貼っただけの最小PDF(A4・複数ページ)
function buildPdf(pages) {
  const enc = new TextEncoder(), PW = 595.276, PH = 841.89;
  const parts = []; let offset = 0; const offs = [];
  const push = d => { const u = typeof d === 'string' ? enc.encode(d) : d; parts.push(u); offset += u.length; };
  const obj = (n, body) => { offs[n] = offset; push(`${n} 0 obj\n${body}\nendobj\n`); };
  push(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, `<< /Type /Pages /Kids [${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}] /Count ${pages.length} >>`);
  pages.forEach((pg, i) => {
    const p = 3 + i * 3;
    obj(p, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PW} ${PH}] /Resources << /XObject << /Im0 ${p + 2} 0 R >> >> /Contents ${p + 1} 0 R >>`);
    const content = `q ${PW} 0 0 ${PH} 0 0 cm /Im0 Do Q`;
    obj(p + 1, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    offs[p + 2] = offset;
    push(`${p + 2} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${pg.w} /Height ${pg.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${pg.data.length} >>\nstream\n`);
    push(pg.data); push('\nendstream\nendobj\n');
  });
  const total = 3 + pages.length * 3, xref = offset;
  let x = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let i = 1; i < total; i++) x += `${String(offs[i]).padStart(10, '0')} 00000 n \n`;
  push(x + `trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}

// 表面のページ、裏面があればその次のページ(全部同じ名刺なので、両面印刷でそのまま重なる)
async function savePdf() {
  const s = getState();
  const sides = s.intro ? ['front', 'back'] : ['front'];
  const pages = [];
  for (const side of sides) {
    const sheet = drawSheet(renderCard(s, 400, side), s, 300);
    pages.push({ data: new Uint8Array(await (await toBlob(sheet, 'image/jpeg', 0.93)).arrayBuffer()), w: sheet.width, h: sheet.height });
  }
  download(buildPdf(pages), '傍聴名刺_A4.pdf');
}

async function run(btn, fn) {
  btn.disabled = true;
  try { await fn(); } catch (e) { $('msg').textContent = '作成に失敗しました: ' + e.message; } finally { btn.disabled = false; }
}

// ───────────────────────── 起動 ─────────────────────────
function init() {
  load();
  for (const id of IDS) $(id).addEventListener('input', schedule);
  $('cut').addEventListener('change', save);
  $('savePdf').addEventListener('click', e => run(e.currentTarget, savePdf));
  refresh();
}
init();
