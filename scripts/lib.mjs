// Shared helpers for the static site generator (no dependencies).
import fs from 'node:fs';

export function parseCsv(text) {
  const rows = [];
  let row = [], field = '', inQ = false;
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false; }
      else field += c;
    } else if (c === '"') inQ = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return rows;
}

export function readCsv(file) {
  const rows = parseCsv(fs.readFileSync(file, 'utf8'));
  const head = rows.shift();
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export const fold = (s) =>
  String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ë/g, 'e').replace(/ç/g, 'c');

export const slug = (s) => fold(s).replace(/&/g, ' dhe ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'x';

/** Bilingual pair: both languages rendered, toggled by html[data-lang]. Arguments are trusted HTML. */
export const T = (sq, en, tag = 'span', attrs = '') =>
  `<${tag}${attrs} lang="sq">${sq}</${tag}><${tag}${attrs} lang="en">${en}</${tag}>`;

/** Plain-text pair for use inside attributes that cannot be bilingual: picks Albanian. */
export const hhmm = (t) => {
  const [h, m] = t.split(':').map(Number);
  return `${String(h % 24).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};
export const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };

export function median(nums) {
  if (!nums.length) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Equirectangular projector fitted into a width x height box with padding. */
export function fitProjector(points, w, h, pad = 16) {
  let minLat = 90, maxLat = -90, minLon = 180, maxLon = -180;
  for (const [lat, lon] of points) {
    if (lat < minLat) minLat = lat; if (lat > maxLat) maxLat = lat;
    if (lon < minLon) minLon = lon; if (lon > maxLon) maxLon = lon;
  }
  const k = Math.cos(((minLat + maxLat) / 2) * Math.PI / 180);
  const spanX = Math.max((maxLon - minLon) * k, 1e-6);
  const spanY = Math.max(maxLat - minLat, 1e-6);
  const scale = Math.min((w - 2 * pad) / spanX, (h - 2 * pad) / spanY);
  const offX = (w - spanX * scale) / 2;
  const offY = (h - spanY * scale) / 2;
  return ([lat, lon]) => [
    +(offX + (lon - minLon) * k * scale).toFixed(1),
    +(offY + (maxLat - lat) * scale).toFixed(1),
  ];
}

/** Fixed-center projector (metres-per-pixel scale) for local stop maps. */
export function centerProjector(lat0, lon0, w, h, halfLatSpan) {
  const k = Math.cos(lat0 * Math.PI / 180);
  const scale = h / 2 / halfLatSpan;
  return ([lat, lon]) => [
    +(w / 2 + (lon - lon0) * k * scale).toFixed(1),
    +(h / 2 - (lat - lat0) * scale).toFixed(1),
  ];
}

export const pathOf = (pts) => pts.map((p, i) => `${i ? 'L' : 'M'}${p[0]} ${p[1]}`).join('');

export function thin(points, step) {
  if (points.length <= 2) return points;
  const out = points.filter((_, i) => i % step === 0);
  if (out[out.length - 1] !== points[points.length - 1]) out.push(points[points.length - 1]);
  return out;
}

export function fmtDuration(min, lang) {
  const h = Math.floor(min / 60), m = min % 60;
  if (lang === 'sq') return h ? (m ? `${h} orë ${m} min` : `${h} orë`) : `${m} min`;
  return h ? (m ? `${h} h ${m} min` : `${h} h`) : `${m} min`;
}

/** Pick black or white text for a hex background. */
export function textOn(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  const r = n >> 16, g = (n >> 8) & 255, b = n & 255;
  return (0.299 * r + 0.587 * g + 0.114 * b) > 165 ? '#0b1a18' : '#ffffff';
}
