// SEO / GEO validation for the generated static site (no dependencies).
//   node scripts/seo-validate.mjs            (checks the HTML committed in the repo)
//   SITE_URL=https://udheto-shqip.com node scripts/seo-validate.mjs
// Exits with code 1 when there are errors; warnings never fail the run.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = (process.env.SITE_URL || 'https://udheto-shqip.vercel.app').replace(/\/$/, '');
const SKIP_DIRS = new Set(['node_modules', '.git', '.github', 'scripts', 'admin', 'api', 'data', 'content', 'docs', 'assets']);
const LANGS = ['sq', 'en'];
// Contact addresses that are meant to be public on the site.
const PUBLIC_EMAILS = new Set(['similika25@gmail.com']);

const errors = [];
const warnings = [];
const err = (file, msg) => errors.push(`${file}: ${msg}`);
const warn = (file, msg) => warnings.push(`${file}: ${msg}`);

// ---- collect pages ---------------------------------------------------------------------
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(path.join(dir, e.name), out); }
    else if (e.name.endsWith('.html')) out.push(path.join(dir, e.name));
  }
  return out;
}
const rel = (f) => path.relative(ROOT, f).split(path.sep).join('/');
const urlOf = (file) => {
  const r = rel(file);
  if (r === 'index.html') return '/';
  if (r.endsWith('/index.html')) return '/' + r.slice(0, -'/index.html'.length);
  return '/' + r.slice(0, -'.html'.length);
};
const files = walk(ROOT).filter((f) => rel(f) !== '404.html' || true);
const pages = new Map(); // url -> {file, html}
for (const f of files) {
  const url = urlOf(f);
  if (pages.has(url)) err(rel(f), `two files map to the same URL ${url}`);
  pages.set(url, { file: rel(f), html: fs.readFileSync(f, 'utf8') });
}
if (!pages.size) { console.error('No HTML pages found.'); process.exit(1); }

// resolve an internal path (clean URLs) to a page or a static file
function exists(p) {
  const clean = p.split('#')[0].split('?')[0].replace(/\/$/, '') || '/';
  if (pages.has(clean)) return true;
  const fp = path.join(ROOT, clean);
  return fs.existsSync(fp) && fs.statSync(fp).isFile();
}

const textOf = (html) => html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim();
const attr = (tag, name) => (tag.match(new RegExp(`${name}="([^"]*)"`)) || [])[1];
const metas = (html) => [...html.matchAll(/<meta\b[^>]*>/g)].map((m) => m[0]);
const metaContent = (html, key, by = 'name') => { const m = metas(html).find((t) => attr(t, by) === key); return m ? attr(m, 'content') : undefined; };
const links = (html) => [...html.matchAll(/<link\b[^>]*>/g)].map((m) => m[0]);

// ---- per-page checks --------------------------------------------------------------------------
const titles = new Map();
const canonicals = new Map();
const hreflangs = new Map(); // url -> {lang: href}
for (const [url, { file, html }] of pages) {
  const is404 = file === '404.html';
  const lang = (html.match(/<html[^>]*\blang="([^"]*)"/) || [])[1];
  const expectedLang = url === '/en' || url.startsWith('/en/') ? 'en' : 'sq';
  if (!LANGS.includes(lang)) err(file, `<html lang> is "${lang}", expected one of ${LANGS.join('/')}`);
  else if (!is404 && lang !== expectedLang) err(file, `<html lang="${lang}"> but the URL ${url} is ${expectedLang}`);

  const title = (html.match(/<title>([\s\S]*?)<\/title>/) || [])[1]?.trim();
  if (!title) err(file, 'missing <title>');
  else {
    if (title.length > 75) warn(file, `title is ${title.length} chars (>75): "${title.slice(0, 60)}…"`);
    const key = `${expectedLang}|${title}`;
    if (titles.has(key) && !is404) err(file, `duplicate <title> also used by ${titles.get(key)}: "${title}"`);
    else titles.set(key, file);
  }

  const desc = metaContent(html, 'description');
  if (!desc) err(file, 'missing meta description');
  else if (desc.length < 40) warn(file, `meta description is short (${desc.length} chars)`);
  else if (desc.length > 200) warn(file, `meta description is long (${desc.length} chars)`);

  const robots = metaContent(html, 'robots') || '';
  if (/noindex/i.test(robots) && !is404) err(file, `unexpected noindex ("${robots}")`);
  if (is404 && !/noindex/i.test(robots)) warn(file, '404 page should be noindex');

  const canon = links(html).filter((t) => attr(t, 'rel') === 'canonical').map((t) => attr(t, 'href'));
  if (!is404) {
    if (canon.length !== 1) err(file, `expected exactly 1 canonical, found ${canon.length}`);
    else {
      const expected = SITE + (url === '/' ? '/' : url);
      if (canon[0] !== expected) err(file, `canonical is ${canon[0]}, expected ${expected}`);
      if (canonicals.has(canon[0])) err(file, `canonical ${canon[0]} also used by ${canonicals.get(canon[0])}`);
      canonicals.set(canon[0], file);
    }
  }

  // hreflang
  const alts = {};
  for (const t of links(html)) if (attr(t, 'rel') === 'alternate' && attr(t, 'hreflang')) alts[attr(t, 'hreflang')] = attr(t, 'href');
  hreflangs.set(url, alts);
  if (!is404) {
    for (const l of [...LANGS, 'x-default']) if (!alts[l]) err(file, `missing hreflang="${l}"`);
    if (alts[expectedLang] && alts[expectedLang] !== SITE + (url === '/' ? '/' : url)) err(file, `hreflang="${expectedLang}" should point to the page itself`);
  }

  // Open Graph / Twitter
  if (!is404) {
    for (const k of ['og:title', 'og:description', 'og:url', 'og:image', 'og:type']) if (!metaContent(html, k, 'property')) err(file, `missing ${k}`);
    if (metaContent(html, 'og:url', 'property') !== canon[0]) err(file, 'og:url differs from the canonical');
    if (!metaContent(html, 'twitter:card')) warn(file, 'missing twitter:card');
  }

  // JSON-LD
  for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    try {
      const j = JSON.parse(m[1]);
      if (!j['@context'] || !j['@type']) err(file, 'JSON-LD block without @context/@type');
    } catch (e) { err(file, `invalid JSON-LD: ${e.message}`); }
  }

  // headings and real content before any JavaScript
  const h1 = (html.match(/<h1[\s>]/g) || []).length;
  if (h1 !== 1) err(file, `expected exactly 1 <h1>, found ${h1}`);
  const main = (html.match(/<main[\s\S]*<\/main>/) || [html])[0];
  if (!is404 && textOf(main).length < 200) err(file, `very little text in <main> (${textOf(main).length} chars) — thin content`);
  if (/\{\{[^}]*\}\}/.test(html)) err(file, 'unresolved {{placeholder}}');
  if (!/<main\b/.test(html)) warn(file, 'no <main> landmark');
  for (const img of html.matchAll(/<img\b[^>]*>/g)) if (!/\balt=/.test(img[0])) err(file, `<img> without alt: ${img[0].slice(0, 60)}`);

  // internal links
  const seen = new Set();
  for (const m of html.matchAll(/\bhref="([^"]+)"/g)) {
    const href = m[1];
    if (!href.startsWith('/') || href.startsWith('//') || seen.has(href)) continue;
    seen.add(href);
    if (href === '/get') continue; // served by api/get.js (rewrite in vercel.json)
    if (!exists(href)) err(file, `broken internal link ${href}`);
  }
  for (const m of html.matchAll(/\b(?:src)="(\/[^"]+)"/g)) if (!exists(m[1])) err(file, `missing asset ${m[1]}`);

  // sensitive information
  const raw = html;
  if (/(api[_-]?keys*[:=]|BEGIN [A-Z ]*PRIVATE KEY|sk_live_|service_role|AIza[0-9A-Za-z_-]{20,}|eyJ[A-Za-z0-9_-]{20,}.[A-Za-z0-9_-]{10,})/i.test(raw)) err(file, 'looks like a credential or key');
  if (/localhost|127\.0\.0\.1|\.env\b/.test(raw)) err(file, 'references localhost/.env');
  for (const e of raw.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)) {
    if (!PUBLIC_EMAILS.has(e[0].toLowerCase()) && !/^[a-z0-9]+@(?:2x|3x)/.test(e[0])) warn(file, `e-mail address in page: ${e[0]}`);
  }
}

// hreflang reciprocity: every alternate must exist and point back
for (const [url, alts] of hreflangs) {
  if (!Object.keys(alts).length) continue;
  for (const l of LANGS) {
    if (!alts[l]) continue;
    const target = alts[l].replace(SITE, '') || '/';
    const tp = pages.get(target);
    if (!tp) { err(pages.get(url).file, `hreflang="${l}" points to ${alts[l]} which is not a page`); continue; }
    const back = hreflangs.get(target) || {};
    const me = SITE + (url === '/' ? '/' : url);
    const reciprocal = Object.entries(back).some(([k, v]) => k !== 'x-default' && v === me);
    if (!reciprocal && target !== url) err(pages.get(url).file, `hreflang ${l} → ${target} is not reciprocal`);
  }
}

// ---- sitemap -----------------------------------------------------------------------------------------
const sitemapPath = path.join(ROOT, 'sitemap.xml');
if (!fs.existsSync(sitemapPath)) err('sitemap.xml', 'missing');
else {
  const sm = fs.readFileSync(sitemapPath, 'utf8');
  const entries = [...sm.matchAll(/<url>([\s\S]*?)<\/url>/g)].map((m) => m[1]);
  const locs = entries.map((e) => (e.match(/<loc>([^<]+)<\/loc>/) || [])[1]);
  if (new Set(locs).size !== locs.length) err('sitemap.xml', 'duplicate <loc> entries');
  for (const e of entries) {
    const loc = (e.match(/<loc>([^<]+)<\/loc>/) || [])[1];
    const lastmod = (e.match(/<lastmod>([^<]+)<\/lastmod>/) || [])[1];
    if (!loc || !loc.startsWith(SITE)) { err('sitemap.xml', `URL outside ${SITE}: ${loc}`); continue; }
    const p = loc.slice(SITE.length) || '/';
    if (!pages.has(p)) err('sitemap.xml', `${loc} is not a generated page`);
    if (!lastmod || !/^\d{4}-\d{2}-\d{2}$/.test(lastmod)) err('sitemap.xml', `bad lastmod for ${loc}: ${lastmod}`);
    else if (lastmod > new Date().toISOString().slice(0, 10)) err('sitemap.xml', `lastmod in the future for ${loc}: ${lastmod}`);
  }
  const inMap = new Set(locs.map((l) => (l || '').slice(SITE.length) || '/'));
  for (const [url, { file }] of pages) if (file !== '404.html' && !inMap.has(url)) err(file, 'page is missing from sitemap.xml');
}

// ---- robots.txt / llms.txt / search index ---------------------------------------------------------
const robotsPath = path.join(ROOT, 'robots.txt');
if (!fs.existsSync(robotsPath)) err('robots.txt', 'missing');
else {
  const rb = fs.readFileSync(robotsPath, 'utf8');
  if (!rb.includes(`Sitemap: ${SITE}/sitemap.xml`)) err('robots.txt', `missing "Sitemap: ${SITE}/sitemap.xml"`);
  if (!/OAI-SearchBot/i.test(rb)) err('robots.txt', 'OAI-SearchBot is not listed explicitly');
  // crude check that no group disallows everything for a search crawler
  for (const group of rb.split(/\n\s*\n/)) {
    if (/User-agent:\s*(\*|OAI-SearchBot|Googlebot|Bingbot)/i.test(group) && /^\s*Disallow:\s*\/\s*$/m.test(group.replace(/^#.*$/gm, ''))) {
      err('robots.txt', `a group for a search crawler disallows "/": ${group.split('\n')[0]}`);
    }
  }
}
if (!fs.existsSync(path.join(ROOT, 'llms.txt'))) warn('llms.txt', 'missing');
for (const l of LANGS) if (!fs.existsSync(path.join(ROOT, 'assets', `search-index.${l}.json`))) err(`assets/search-index.${l}.json`, 'missing');

// ---- report ---------------------------------------------------------------------------------------------------
console.log(`Checked ${pages.size} HTML pages against ${SITE}`);
if (warnings.length) { console.log(`\n${warnings.length} warning(s):`); warnings.slice(0, 40).forEach((w) => console.log('  ! ' + w)); if (warnings.length > 40) console.log(`  … and ${warnings.length - 40} more`); }
if (errors.length) { console.log(`\n${errors.length} error(s):`); errors.slice(0, 80).forEach((e) => console.log('  ✗ ' + e)); if (errors.length > 80) console.log(`  … and ${errors.length - 80} more`); process.exit(1); }
console.log('\nOK — no errors.');
