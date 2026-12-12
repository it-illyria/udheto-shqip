// Static site generator for udheto-shqip.vercel.app
//   node scripts/sync-data.mjs   (refresh GTFS + app data into data/)
//   node scripts/build.mjs       (regenerate every page, sitemap and search index)
// Output is plain HTML committed to the repo — Vercel serves it as-is (no build step).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import {
  readCsv, esc, fold, slug, hhmm, toMin, median, fitProjector, centerProjector, pathOf, thin, fmtDuration, textOn,
} from './lib.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');
const G = path.join(DATA, 'gtfs');
const SITE = (process.env.SITE_URL || 'https://udheto-shqip.vercel.app').replace(/\/$/, '');
const TODAY = new Date().toISOString().slice(0, 10);

const PLAY = 'https://play.google.com/store/apps/details?id=com.lika_inc.udheto_shqip';
const APPSTORE = 'https://apps.apple.com/us/app/udh%C3%ABto-shqip/id6802132313';
const NAME = 'Udhëto Shqip';
const OSM = (lat, lon, z = 17) => `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=${z}/${lat}/${lon}`;
const GMAPS = (lat, lon) => `https://www.google.com/maps/search/?api=1&query=${lat},${lon}`;
const jsonFile = (n) => JSON.parse(fs.readFileSync(path.join(DATA, n), 'utf8'));

// ---------------------------------------------------------------------------
// 0. Languages and routes — Albanian lives at the root, English under /en/
// ---------------------------------------------------------------------------
const LANGS = ['sq', 'en'];
let LANG = 'sq';
/** Pick the sentence for the language being generated. */
const tx = (sq, en) => (LANG === 'en' ? en : sq);
/** Same, optionally wrapped in a tag (trusted HTML). */
const T = (sq, en, tag, attrs = '') => (tag ? `<${tag}${attrs}>${tx(sq, en)}</${tag}>` : tx(sq, en));

// key -> [sq path, en path]. Child pages (below) append /<slug> to their parent.
const ROUTES = {
  home: ['/', '/en'],
  urban: ['/urbanet-tirane', '/en/tirana-public-transport'],
  lines: ['/urbanet-tirane/linjat', '/en/tirana-bus-routes'],
  stops: ['/urbanet-tirane/stacionet', '/en/tirana-bus-stops'],
  ic: ['/transport-nderqytetes', '/en/albania-intercity-buses'],
  intl: ['/transport-nderkombetar', '/en/albania-international-buses'],
  terminals: ['/terminalet', '/en/bus-terminals-tirana'],
  airport: ['/transport-aeroporti', '/en/tirana-airport-transport'],
  visitors: ['/turistet', '/en/albania-public-transport'],
  cities: ['/qytetet', '/en/albanian-cities-bus-lines'],
  data: ['/burimet-e-te-dhenat', '/en/data-sources'],
  faq: ['/faq', '/en/faq'],
  privacy: ['/privacy', '/en/privacy'],
  support: ['/support', '/en/support'],
};
const CHILD = { line: 'lines', stop: 'stops', icRoute: 'ic', intlRoute: 'intl', terminal: 'terminals' };
const routeIn = (lang, key, slugPart) => {
  const i = lang === 'en' ? 1 : 0;
  return CHILD[key] ? `${ROUTES[CHILD[key]][i]}/${slugPart}` : ROUTES[key][i];
};
const R = (key, slugPart) => routeIn(LANG, key, slugPart);
/** Static hrefs are written as {{key}} / {{key:slug}} in templates and resolved per language in layout(). */
const resolveLinks = (html) => html.replace(/\{\{(\w+)(?::([^}]+))?\}\}/g, (_, k, sl) => routeIn(LANG, k, sl));
/** Old (Albanian, pre-restructure) paths used in crumbs/active -> route key. */
const OLD = { '/': 'home', '/linjat': 'lines', '/stacionet': 'stops', '/ndercytetese': 'ic', '/nderkombetare': 'intl', '/terminalet': 'terminals', '/turistet': 'visitors', '/qytetet': 'cities', '/urbanet-tirane': 'urban', '/aeroporti': 'airport', '/te-dhenat': 'data' };
const CRUMB_EN = { Kryefaqja: 'Home', 'Urbanët në Tiranë': 'Tirana buses', Linjat: 'Lines', Stacionet: 'Stops', Ndërqytetëse: 'Intercity', Ndërkombëtare: 'International', Terminalet: 'Terminals', Turistët: 'Visitors', Aeroporti: 'Airport', 'Të dhënat': 'Data', 'Qytete të tjera': 'Other cities', FAQ: 'FAQ' };
const crumbText = (label) => (LANG === 'en' ? CRUMB_EN[label] || label.replace(/^Linja /, 'Line ') : label);

// ---------------------------------------------------------------------------
// 1. GTFS model
// ---------------------------------------------------------------------------
const feedInfo = readCsv(path.join(G, 'feed_info.txt'))[0];
const routesRaw = readCsv(path.join(G, 'routes.txt'));
const stopsRaw = readCsv(path.join(G, 'stops.txt'));
const tripsRaw = readCsv(path.join(G, 'trips.txt'));
const stopTimesRaw = readCsv(path.join(G, 'stop_times.txt'));
const shapesRaw = readCsv(path.join(G, 'shapes.txt'));
const calendarRaw = readCsv(path.join(G, 'calendar.txt'));

const DAY = { wk: 'tuesday', sat: 'saturday', sun: 'sunday' };
const svcFlags = new Map(calendarRaw.map((c) => [c.service_id, Object.fromEntries(Object.entries(DAY).map(([k, col]) => [k, c[col] === '1']))]));

const shapes = new Map(); // shape_id -> [[lat,lon]]
for (const r of shapesRaw) {
  if (!shapes.has(r.shape_id)) shapes.set(r.shape_id, []);
  shapes.get(r.shape_id).push([+r.shape_pt_sequence, +r.shape_pt_lat, +r.shape_pt_lon]);
}
for (const [id, pts] of shapes) shapes.set(id, pts.sort((a, b) => a[0] - b[0]).map((p) => [p[1], p[2]]));

const stopsById = new Map(stopsRaw.map((s) => [s.stop_id, { id: s.stop_id, name: s.stop_name.trim(), lat: +s.stop_lat, lon: +s.stop_lon, desc: cleanDesc(s.stop_desc) }]));
function cleanDesc(d) { return (d || '').replace(/\?([^?]+)\?/g, '“$1”').replace(/\s+/g, ' ').trim(); }

const tripInfo = new Map(tripsRaw.map((t) => [t.trip_id, { route: t.route_id, svc: t.service_id, dir: +t.direction_id || 0, shape: t.shape_id, headsign: t.trip_headsign }]));
const tripRows = new Map();
for (const r of stopTimesRaw) {
  if (!tripRows.has(r.trip_id)) tripRows.set(r.trip_id, []);
  tripRows.get(r.trip_id).push({ stop: r.stop_id, seq: +r.stop_sequence, arr: r.arrival_time, dep: r.departure_time });
}
for (const rows of tripRows.values()) rows.sort((a, b) => a.seq - b.seq);

// stop groups (same name, both directions) -> one page per group
const groups = new Map();
for (const s of stopsById.values()) {
  const key = fold(s.name).replace(/\s+/g, ' ');
  if (!groups.has(key)) groups.set(key, { name: s.name, ids: [], lat: 0, lon: 0, desc: '' });
  const g = groups.get(key);
  g.ids.push(s.id); g.lat += s.lat; g.lon += s.lon;
  if (!g.desc && s.desc) g.desc = s.desc;
}
const usedSlugs = new Set();
const groupOfStop = new Map();
for (const g of groups.values()) {
  g.lat /= g.ids.length; g.lon /= g.ids.length;
  let s = slug(g.name), n = 2;
  while (usedSlugs.has(s)) s = `${slug(g.name)}-${n++}`;
  usedSlugs.add(s); g.slug = s;
  for (const id of g.ids) groupOfStop.set(id, g);
}

// routes
const routes = routesRaw.map((r) => {
  const color = '#' + (r.route_color || '0d7a7a');
  return { id: r.route_id, short: r.route_short_name, long: r.route_long_name, color, tc: textOn(color), slug: slug(r.route_short_name), dirs: {} };
}).sort((a, b) => a.short.localeCompare(b.short, 'en', { numeric: true }));
const routeById = new Map(routes.map((r) => [r.id, r]));

// per route+direction: representative trip, schedule summary
const stopStats = new Map(); // `${group.slug}|${routeId}|${dir}` -> {wk:{n,first,last}, ...}
for (const [tripId, info] of tripInfo) {
  const rows = tripRows.get(tripId);
  if (!rows) continue;
  const route = routeById.get(info.route);
  const d = (route.dirs[info.dir] ||= { dir: info.dir, trips: [], rep: null, headsign: info.headsign });
  d.trips.push({ id: tripId, svc: info.svc, start: rows[0].dep, n: rows.length });
  if (!d.rep || rows.length > d.rep.rows.length) d.rep = { id: tripId, rows, shape: info.shape };
  const flags = svcFlags.get(info.svc);
  if (!flags) continue;
  for (const row of rows) {
    const g = groupOfStop.get(row.stop);
    if (!g) continue;
    const key = `${g.slug}|${route.id}|${info.dir}`;
    if (!stopStats.has(key)) stopStats.set(key, { wk: null, sat: null, sun: null });
    const st = stopStats.get(key);
    for (const dt of Object.keys(DAY)) {
      if (!flags[dt]) continue;
      const s = (st[dt] ||= { n: 0, first: row.arr, last: row.arr });
      s.n++;
      if (row.arr < s.first) s.first = row.arr;
      if (row.arr > s.last) s.last = row.arr;
    }
  }
}
for (const route of routes) {
  for (const d of Object.values(route.dirs)) {
    d.stops = d.rep.rows.map((r) => stopsById.get(r.stop)).filter(Boolean);
    d.shapePts = shapes.get(d.rep.shape) || d.stops.map((s) => [s.lat, s.lon]);
    d.sched = {};
    for (const dt of Object.keys(DAY)) {
      const starts = d.trips.filter((t) => svcFlags.get(t.svc)?.[dt]).map((t) => toMin(t.start)).sort((a, b) => a - b);
      if (!starts.length) continue;
      const gaps = starts.slice(1).map((v, i) => v - starts[i]).filter((g) => g > 0 && g <= 120);
      d.sched[dt] = { n: starts.length, first: hhmm(d.trips.find((t) => toMin(t.start) === starts[0]).start), last: hhmm(d.trips.find((t) => toMin(t.start) === starts[starts.length - 1]).start), every: Math.round(median(gaps)) };
    }
  }
  route.dirList = Object.values(route.dirs).sort((a, b) => a.dir - b.dir);
}

// serving routes per stop group
for (const g of groups.values()) g.serving = [];
for (const [key, st] of stopStats) {
  const [gs, rid, dir] = key.split('|');
  const g = [...groups.values()].find((x) => x.slug === gs);
  g.serving.push({ route: routeById.get(rid), dir: +dir, st });
}
for (const g of groups.values()) g.serving.sort((a, b) => a.route.short.localeCompare(b.route.short, 'en', { numeric: true }) || a.dir - b.dir);
const groupList = [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, 'sq'));
const stopHref = (g) => R('stop', g.slug);

// ---------------------------------------------------------------------------
// 2. App data (intercity / international / tourist / airport)
// ---------------------------------------------------------------------------
const ic = jsonFile('intercity.json');
const intl = jsonFile('international.json');
const tourist = jsonFile('tourist.json');
const airport = jsonFile('airport.json').filter((l) => l.id !== 'LU-NA');
const termIc = new Map(ic.terminals.map((t) => [t.id, t]));
const termIntl = new Map(intl.terminals.map((t) => [t.id, t]));
const icRoutes = ic.routes.map((r) => ({ ...r, slug: slug(r.id) }));
const intlRoutes = intl.routes.map((r) => ({ ...r, slug: slug(r.id) }));
const lineBySlug = new Map(routes.map((r) => [fold(r.short), r]));

// ---------------------------------------------------------------------------
// 3. Layout
// ---------------------------------------------------------------------------
const ICON = {
  bus: '<rect x="4" y="3" width="16" height="14" rx="3"/><path d="M4 11h16M8 21v-4M16 21v-4M8 14h.01M16 14h.01"/>',
  pin: '<path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
  route: '<circle cx="6" cy="19" r="2.5"/><circle cx="18" cy="5" r="2.5"/><path d="M8.5 19H15a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h6.5"/>',
  plane: '<path d="M10.5 13.5 3 11l1-2 8 .5 5-5.5a1.6 1.6 0 0 1 2.4 2.2L14.5 12l.5 8-2 1-2.5-7.5z"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.7 2.8 2.7 15.2 0 18M12 3c-2.7 2.8-2.7 15.2 0 18"/>',
  offline: '<path d="M2 8.8a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M12 20h.01M3 3l18 18"/>',
  shield: '<path d="M12 3 4 6v6c0 4.5 3.2 8 8 9 4.8-1 8-4.5 8-9V6z"/><path d="m9 12 2 2 4-4"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 8 3 8H3s3-1 3-8M10 20a2 2 0 0 0 4 0"/>',
  lang: '<path d="M4 5h10M9 3v2M6 9c1.5 3 4 5 7 6M12 9c-1 3-3.5 5.5-7 7M13 21l4-10 4 10M14.5 18h5"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  map: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14"/>',
  data: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
};
const icon = (n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[n]}</svg>`;

const chip = (r, cls = '', href = true) => {
  const style = `--c:${r.color};--tc:${r.tc}`;
  return href
    ? `<a class="chip ${cls}" style="${style}" href="${R('line', r.slug)}">${esc(r.short)}</a>`
    : `<span class="chip ${cls}" style="${style}">${esc(r.short)}</span>`;
};

const NAV = [
  ['lines', 'Linjat', 'Lines'],
  ['stops', 'Stacionet', 'Stops'],
  ['ic', 'Ndërqytetëse', 'Intercity'],
  ['intl', 'Ndërkombëtare', 'International'],
  ['visitors', 'Turistët', 'Visitors'],
  ['cities', 'Qytete të tjera', 'Other cities'],
];

function header(active, route) {
  const links = NAV.map(([key, sq, en]) =>
    `<a class="nl" href="${R(key)}"${active === key ? ' aria-current="page"' : ''}>${T(sq, en)}</a>`).join('');
  const [rk, rsl] = route || ['home'];
  const switcher = LANGS.map((l) =>
    `<a href="${routeIn(l, rk, rsl)}" hreflang="${l}" lang="${l}"${l === LANG ? ' class="active" aria-current="true"' : ''}>${l.toUpperCase()}</a>`).join('');
  return `<a class="skip" href="#main">${T('Kalo te përmbajtja', 'Skip to content')}</a>
<header class="site">
  <div class="wrap nav">
    <a class="brand" href="{{home}}"><img src="/assets/icon.png" alt="" width="34" height="34"><span>${NAME}</span></a>
    <button type="button" class="nav-toggle" aria-label="Menu" aria-expanded="false" aria-controls="nav-links"><span></span><span></span><span></span></button>
    <nav class="nav-links" id="nav-links" aria-label="Main">${links}</nav>
    <div class="nav-end">
      <div class="lang-toggle" role="group" aria-label="${T('Gjuha', 'Language')}">${switcher}</div>
      <a class="btn btn-primary btn-sm" href="/get">${T('Shkarko', 'Get the app')}</a>
    </div>
  </div>
</header>`;
}

function footer() {
  return `<footer class="site">
  <div class="wrap">
    <div class="foot-grid">
      <div>
        <div class="foot-brand"><img src="/assets/icon.png" alt="" width="34" height="34">${NAME}</div>
        <p style="margin:0;max-width:26em;font-size:15px">${T('Transporti publik i Shqipërisë, në një aplikacion. Falas, pa reklama, pa llogari.', "Albania's public transport, in one app. Free, no ads, no account.")}</p>
      </div>
      <div>
        <h4>${T('Eksploro', 'Explore')}</h4>
        <ul>
          <li><a href="{{urban}}">${T('Urbanët në Tiranë', 'Tirana buses')}</a></li>
          <li><a href="{{lines}}">${T('Linjat urbane', 'Urban lines')}</a></li>
          <li><a href="{{stops}}">${T('Stacionet', 'Stops')}</a></li>
          <li><a href="{{ic}}">${T('Ndërqytetëse', 'Intercity')}</a></li>
          <li><a href="{{intl}}">${T('Ndërkombëtare', 'International')}</a></li>
          <li><a href="{{cities}}">${T('Linjat e qyteteve të tjera', "Other cities' lines")}</a></li>
          <li><a href="{{terminals}}">${T('Terminalet', 'Terminals')}</a></li>
        </ul>
      </div>
      <div>
        <h4>${T('Udhëzues', 'Guides')}</h4>
        <ul>
          <li><a href="{{visitors}}">${T('Për turistët', 'For visitors')}</a></li>
          <li><a href="{{airport}}">${T('Aeroporti Rinas', 'Rinas Airport')}</a></li>
          <li><a href="{{faq}}">${T('Pyetje të shpeshta', 'FAQ')}</a></li>
          <li><a href="{{data}}">${T('Të dhënat & burimet', 'Data & sources')}</a></li>
        </ul>
      </div>
      <div>
        <h4>${T('Aplikacioni', 'The app')}</h4>
        <ul>
          <li><a href="${PLAY}" target="_blank" rel="noopener">Google Play</a></li>
          <li><a href="${APPSTORE}" target="_blank" rel="noopener">App Store</a></li>
          <li><a href="{{support}}">${T('Mbështetje', 'Support')}</a></li>
          <li><a href="{{privacy}}">${T('Privatësia', 'Privacy')}</a></li>
        </ul>
      </div>
    </div>
    <div class="foot-bottom">
      <span>© ${new Date().getFullYear()} ${NAME}</span>
      <span>${T(
        `Të dhënat urbane: Bashkia Tiranë, <a href="https://creativecommons.org/licenses/by-sa/4.0/deed.sq" rel="noopener">CC BY-SA 4.0</a>. Projekt i pavarur, jo zyrtar i Bashkisë.`,
        `Urban data: Municipality of Tirana, <a href="https://creativecommons.org/licenses/by-sa/4.0/" rel="noopener">CC BY-SA 4.0</a>. Independent project, not an official Municipality service.`)}</span>
    </div>
  </div>
</footer>`;
}

const written = [];
/** route = [key, slug?]. Index pages live at <dir>/index.html so /x resolves without a trailing slash. */
function emit(route, html, { index = false } = {}) {
  const urlPath = R(route[0], route[1]);
  const file = urlPath === '/' ? 'index.html' : index ? `${urlPath.slice(1)}/index.html` : `${urlPath.slice(1)}.html`;
  const full = path.join(ROOT, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, html);
  written.push({ key: route[0], slug: route[1], lang: LANG, path: urlPath });
}

function layout({ route = ['home'], title, desc, body, active = '', jsonld = [], crumbs = null, home = false, noindex = false, geo = null }) {
  const [rk, rs] = route;
  const fullTitle = home ? title : `${title} — ${NAME}`;
  const alts = Object.fromEntries(LANGS.map((l) => [l, SITE + (routeIn(l, rk, rs) === '/' ? '/' : routeIn(l, rk, rs))]));
  const url = alts[LANG];
  const otherLang = LANG === 'en' ? 'sq' : 'en';
  const ld = [...jsonld];
  if (crumbs) {
    ld.push({
      '@context': 'https://schema.org', '@type': 'BreadcrumbList',
      itemListElement: crumbs.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: crumbText(c[0]), ...(c[1] ? { item: SITE + R(OLD[c[1]]) } : {}) })),
    });
  }
  const hreflangs = noindex ? '' : `<link rel="alternate" hreflang="sq" href="${alts.sq}">
<link rel="alternate" hreflang="en" href="${alts.en}">
<link rel="alternate" hreflang="x-default" href="${alts.sq}">
`;
  const html = `<!DOCTYPE html>
<html lang="${LANG}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(fullTitle)}</title>
<meta name="description" content="${esc(desc)}">
<meta name="robots" content="${noindex ? 'noindex, follow' : 'index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1'}">
<meta name="author" content="${NAME}">
<meta name="application-name" content="${NAME}">
<meta name="apple-itunes-app" content="app-id=6802132313, app-argument=${url}">
<meta name="google-play-app" content="app-id=com.lika_inc.udheto_shqip">
<meta name="geo.region" content="AL">
<meta name="geo.country" content="AL">
${geo ? `<meta name="geo.placename" content="${esc(geo.name)}">
<meta name="geo.position" content="${geo.lat};${geo.lon}">
<meta name="ICBM" content="${geo.lat}, ${geo.lon}">
` : `<meta name="geo.placename" content="${tx('Tiranë, Shqipëri', 'Tirana, Albania')}">
`}${hreflangs}<link rel="icon" href="/assets/icon.png">
<link rel="apple-touch-icon" href="/assets/icon.png">
<link rel="manifest" href="/assets/site.webmanifest">
<link rel="canonical" href="${url}">
<meta property="og:title" content="${esc(fullTitle)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:image" content="${SITE}/assets/feature-graphic.png">
<meta property="og:url" content="${url}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${NAME}">
<meta property="og:locale" content="${LANG === 'en' ? 'en_US' : 'sq_AL'}">
<meta property="og:locale:alternate" content="${otherLang === 'en' ? 'en_US' : 'sq_AL'}">
<meta property="og:image:width" content="1024">
<meta property="og:image:height" content="500">
<meta property="og:image:alt" content="${NAME} — ${tx('transporti publik i Shqipërisë', 'public transport in Albania')}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(fullTitle)}">
<meta name="twitter:description" content="${esc(desc)}">
<meta name="twitter:image" content="${SITE}/assets/feature-graphic.png">
<meta name="twitter:image:alt" content="${NAME} — ${tx('transporti publik i Shqipërisë', 'public transport in Albania')}">
<meta name="theme-color" content="#0d7a7a">
<link rel="stylesheet" href="/assets/style.css">
${ld.map((j) => `<script type="application/ld+json">${JSON.stringify(j)}</script>`).join('\n')}
</head>
<body>
${header(active, route)}
<main id="main">
${crumbs ? crumbsHtml(crumbs) : ''}${body}
</main>
${footer()}
<script src="/assets/nav.js"></script>
<script src="/assets/reveal.js"></script>
<script src="/assets/search.js"></script>
<script src="/assets/filter.js"></script>
</body>
</html>
`;
  return resolveLinks(html);
}

function crumbsHtml(crumbs) {
  // crumbs: [[label, oldPath], ..., [last]] — labels are Albanian (translated by crumbText); the last item has no link
  return `<div class="wrap"><nav class="crumbs" aria-label="Breadcrumb">${crumbs.map((c, i) =>
    (i ? '<span class="sep">/</span>' : '') + (c[1] ? `<a href="${R(OLD[c[1]])}">${esc(crumbText(c[0]))}</a>` : esc(crumbText(c[0])))).join('')}</nav></div>`;
}

const searchBox = (cls = '') => `<div class="search ${cls}" data-search>
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">${ICON.search}</svg>
  <input type="search" autocomplete="off" aria-label="${tx('Kërko', 'Search')}" placeholder="${tx('Kërko linjë, stacion ose destinacion…', 'Search a line, stop or destination…')}">
  <div class="search-results" hidden></div>
</div>`;

const storeButtons = (dark = false) => `<div class="cta-row">
  <a class="btn ${dark ? 'btn-light' : 'btn-primary'}" href="${PLAY}" target="_blank" rel="noopener">${T('Shkarko nga Google Play', 'Get it on Google Play')}</a>
  <a class="btn ${dark ? 'btn-light' : 'btn-primary'}" href="${APPSTORE}" target="_blank" rel="noopener">${T('Shkarko nga App Store', 'Get it on App Store')}</a>
</div>`;

const ctaBand = (sq = 'Hape këtë linjë në aplikacion', en = 'Open this in the app') => `<section class="block band"><div class="wrap">
  <h2 class="section-title">${T(sq, en)}</h2>
  <p class="section-sub">${T('Zbuloni ku është autobusi, ruani linjat e preferuara dhe merrni njoftim kur po afrohet — edhe pa internet.', 'See where the bus is, save favorite lines and get notified when it is near — even offline.')}</p>
  <div style="margin-top:24px">${storeButtons(true)}</div>
</div></section>`;

// ---------------------------------------------------------------------------
// 4. SVG maps
// ---------------------------------------------------------------------------
const allShapePts = [...shapes.values()].flat();
const NET_W = 900, NET_H = 600;
const netProj = fitProjector(allShapePts, NET_W, NET_H, 24);
const shapeOfRouteDir = (route) => route.dirList.map((d) => ({ route, pts: d.shapePts }));

function networkSvg({ mono = false, label = '' } = {}) {
  const seen = new Set();
  const paths = [];
  for (const route of routes) {
    for (const d of route.dirList) {
      const id = d.rep.shape;
      if (seen.has(id)) continue; seen.add(id);
      const pts = thin(d.shapePts, 3).map(netProj);
      paths.push(`<path d="${pathOf(pts)}" fill="none" stroke="${mono ? '#fff' : route.color}" stroke-width="${mono ? 1.6 : 2.2}" stroke-linecap="round" stroke-linejoin="round" opacity="${mono ? 1 : 0.9}"/>`);
    }
  }
  return `<svg viewBox="0 0 ${NET_W} ${NET_H}" ${mono ? 'class="hero-net" preserveAspectRatio="xMidYMid slice" aria-hidden="true"' : `role="img" aria-label="${esc(label)}"`}>${paths.join('')}</svg>`;
}

function lineMapSvg(route) {
  const W = 640, H = 420;
  const pts = route.dirList.flatMap((d) => d.shapePts);
  const proj = fitProjector(pts, W, H, 34);
  const parts = [];
  // faint network for context
  const seen = new Set();
  for (const other of routes) for (const d of other.dirList) {
    if (other === route || seen.has(d.rep.shape)) continue; seen.add(d.rep.shape);
    const p = thin(d.shapePts, 4).map(proj);
    if (p.every(([x, y]) => x < -40 || x > W + 40 || y < -40 || y > H + 40)) continue;
    parts.push(`<path d="${pathOf(p)}" fill="none" stroke="#9fb2af" stroke-opacity=".35" stroke-width="1.4"/>`);
  }
  const drawn = new Set();
  for (const d of route.dirList) {
    if (drawn.has(d.rep.shape)) continue; drawn.add(d.rep.shape);
    const p = thin(d.shapePts, 2).map(proj);
    parts.push(`<path d="${pathOf(p)}" fill="none" stroke="#fff" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"/>`);
    parts.push(`<path d="${pathOf(p)}" fill="none" stroke="${route.color}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`);
  }
  const first = route.dirList[0];
  for (const s of first.stops) {
    const [x, y] = proj([s.lat, s.lon]);
    parts.push(`<circle cx="${x}" cy="${y}" r="3.4" fill="#fff" stroke="${route.color}" stroke-width="2"/>`);
  }
  const ends = [first.stops[0], first.stops[first.stops.length - 1]];
  ends.forEach((s, i) => {
    const [x, y] = proj([s.lat, s.lon]);
    const right = x < W / 2;
    parts.push(`<circle cx="${x}" cy="${y}" r="7" fill="${route.color}" stroke="#fff" stroke-width="3"/>`);
    parts.push(`<text x="${x + (right ? 12 : -12)}" y="${y + 4}" text-anchor="${right ? 'start' : 'end'}" font-size="13" font-weight="700" fill="#11201e" stroke="#fff" stroke-width="4" paint-order="stroke" font-family="system-ui,sans-serif">${esc(s.name)}</text>`);
  });
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(tx(`Harta e linjës ${route.short}`, `Map of line ${route.short}`))}">${parts.join('')}</svg>`;
}

function stopMapSvg(g) {
  const W = 640, H = 360;
  const half = 0.0085; // ~950 m vertical half-span
  const proj = centerProjector(g.lat, g.lon, W, H, half);
  const near = (lat, lon) => Math.abs(lat - g.lat) < half * 2.6 && Math.abs(lon - g.lon) < half * 3.4;
  const parts = [];
  const seen = new Set();
  for (const sv of g.serving) {
    const d = sv.route.dirs[sv.dir];
    if (seen.has(d.rep.shape)) continue; seen.add(d.rep.shape);
    const p = d.shapePts.filter(([a, b]) => near(a, b)).map(proj);
    if (p.length < 2) continue;
    parts.push(`<path d="${pathOf(p)}" fill="none" stroke="#fff" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>`);
    parts.push(`<path d="${pathOf(p)}" fill="none" stroke="${sv.route.color}" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>`);
  }
  for (const s of stopsById.values()) {
    if (groupOfStop.get(s.id) === g || !near(s.lat, s.lon)) continue;
    const [x, y] = proj([s.lat, s.lon]);
    parts.push(`<circle cx="${x}" cy="${y}" r="2.6" fill="#fff" stroke="#51615e" stroke-width="1.3" opacity=".8"/>`);
  }
  parts.push(`<circle class="pulse" cx="${W / 2}" cy="${H / 2}" r="14" fill="#e63946" opacity=".5"/>`);
  parts.push(`<circle cx="${W / 2}" cy="${H / 2}" r="9" fill="#e63946" stroke="#fff" stroke-width="3"/>`);
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(tx(`Harta rreth stacionit ${g.name}`, `Map around the ${g.name} stop`))}">${parts.join('')}</svg>`;
}

// ---------------------------------------------------------------------------
// 5. Pages
// ---------------------------------------------------------------------------
const hub = [...groups.values()].sort((a, b) => new Set(b.serving.map((s) => s.route.id)).size - new Set(a.serving.map((s) => s.route.id)).size)[0];
const heroRoute = routes.find((r) => r.short === '1A') || routes[0];

function heroPhone() {
  const W = 300, H = 380;
  const d = heroRoute.dirList[0];
  const proj = fitProjector(d.shapePts, W, H, 34);
  const line = thin(d.shapePts, 2).map(proj);
  const dpath = pathOf(line);
  const net = [];
  const seen = new Set();
  for (const o of routes) for (const od of o.dirList) {
    if (o === heroRoute || seen.has(od.rep.shape)) continue; seen.add(od.rep.shape);
    net.push(`<path d="${pathOf(thin(od.shapePts, 4).map(proj))}" fill="none" stroke="#b9cbc8" stroke-width="1.5" opacity=".7"/>`);
  }
  const mid = proj([d.stops[Math.floor(d.stops.length / 2)].lat, d.stops[Math.floor(d.stops.length / 2)].lon]);
  const bus = (cls) => `<g class="bus ${cls}" style="offset-path:path('${dpath}')"><circle r="9" fill="${heroRoute.color}" stroke="#fff" stroke-width="3"/><circle r="3" fill="#fff"/></g>`;
  const rows = [...new Map(hub.serving.map((s) => [s.route.id, s.route])).values()].slice(0, 3);
  const etas = [['për 4 min', 'in 4 min'], ['për 9 min', 'in 9 min'], ['për 14 min', 'in 14 min']];
  return `<div class="phone-wrap" aria-hidden="true"><div class="phone"><div class="phone-screen"><div class="phone-notch"></div>
    <div class="phone-map"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice">${net.join('')}
      <path d="${dpath}" fill="none" stroke="#fff" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="${dpath}" fill="none" stroke="${heroRoute.color}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
      <circle class="pulse" cx="${mid[0]}" cy="${mid[1]}" r="12" fill="#e63946" opacity=".5"/>
      <circle cx="${mid[0]}" cy="${mid[1]}" r="7" fill="#e63946" stroke="#fff" stroke-width="3"/>
      ${bus('b1')}${bus('b2')}</svg></div>
    <div class="phone-sheet">
      <div class="sheet-head"><span>${esc(hub.name)}</span><span class="sheet-tag">${T('Shembull', 'Example')}</span></div>
      ${rows.map((r, i) => `<div class="sheet-row">${chip(r, '', false)}<span class="eta">${T(etas[i][0], etas[i][1])}</span></div>`).join('')}
      <div class="sheet-foot">${T('Pamje ilustruese e aplikacionit', 'Illustrative view of the app')}</div>
    </div></div></div></div>`;
}

function homePage() {
  const nStops = groups.size, nLines = routes.length;
  const body = `
<section class="hero on-dark">
  ${networkSvg({ mono: true })}
  <div class="wrap hero-grid">
    <div>
      ${T('Transporti publik i&nbsp;Shqipërisë,<br>në <span class="hl">një aplikacion</span>', "Albania's public transport,<br>in <span class=\"hl\">one app</span>", 'h1')}
      <p class="tagline">${T('Gjeni autobusin, shihni kur vjen dhe planifikoni udhëtimin tuaj — në Tiranë dhe në gjithë Shqipërinë.', 'Find your bus, see when it arrives, and plan your trip — in Tirana and across Albania.')}</p>
      ${searchBox()}
      <div class="store-row">
        <a class="btn btn-primary" href="${PLAY}" target="_blank" rel="noopener">${T('Shkarko nga Google Play', 'Get it on Google Play')}</a>
        <a class="btn btn-light" href="${APPSTORE}" target="_blank" rel="noopener">${T('Shkarko nga App Store', 'Get it on App Store')}</a>
      </div>
      <p class="hero-note">${T('Orare zyrtare nga Bashkia Tiranë · pozicionet përllogariten nga oraret', 'Official Municipality of Tirana timetables · positions are estimated from schedules')}</p>
    </div>
    ${heroPhone()}
  </div>
</section>

<div class="wrap"><div class="stats" data-reveal>
  <div class="stat"><div class="num">${nLines}</div><div class="label">${T('Linja urbane në Tiranë', 'Urban lines in Tirana')}</div></div>
  <div class="stat"><div class="num">${nStops}</div><div class="label">${T('Stacione urbane', 'Urban stops')}</div></div>
  <div class="stat"><div class="num">${icRoutes.length}</div><div class="label">${T('Linja ndërqytetëse', 'Intercity routes')}</div></div>
  <div class="stat"><div class="num">${intlRoutes.length}</div><div class="label">${T(`Linja ndërkombëtare, ${new Set(intlRoutes.map((r) => r.country)).size} vende`, `International routes, ${new Set(intlRoutes.map((r) => r.country)).size} countries`)}</div></div>
  <div class="stat"><div class="num">6</div><div class="label">${T('Gjuhë në aplikacion', 'App languages')}</div></div>
</div></div>

<section class="block" id="linjat">
  <div class="wrap">
    <div class="section-head"><span class="eyebrow">${T('Rrjeti urban', 'Urban network')}</span>
      <h2 class="section-title">${T('Të gjitha linjat e Tiranës', "Every line in Tirana")}</h2>
      <p class="section-sub">${T('Zgjidhni një linjë për të parë itinerarin, stacionet dhe oraret zyrtare.', 'Pick a line to see its route, stops and official timetable.')}</p></div>
    <div class="line-grid" data-reveal>${routes.map((r) => chip(r)).join('')}</div>
    <div style="margin-top:28px" class="cta-row"><a class="btn btn-primary" href="{{lines}}">${T('Shiko hartën e rrjetit', 'See the network map')}</a><a class="btn btn-ghost" href="{{stops}}">${T('Shfleto stacionet', 'Browse stops')}</a></div>
  </div>
</section>

<section class="block alt" id="features">
  <div class="wrap">
    <div class="section-head center"><span class="eyebrow">${T('Për çdo udhëtim', 'For every trip')}</span>
      <h2 class="section-title">${T('Çfarëdo qoftë udhëtimi juaj', 'Whatever your trip is')}</h2>
      <p class="section-sub">${T('E gjithë informacioni i transportit publik të Shqipërisë, në një vend të vetëm, i punueshëm edhe offline.', "All of Albania's public transport information, in one place, and it works offline too.")}</p></div>
    <div class="bento">
      <a class="card b-big" data-reveal href="{{lines}}"><div class="icon" style="--ic:#2b7fff">${icon('pin')}</div>
        <h3>${T('"Dua ta kap autobusin tani"', '"I need to catch the bus now"')}</h3>
        <p>${T('Shihni autobusët e linjës në hartë, orarin e radhës dhe merrni njoftim kur autobusi po i afrohet stacionit tuaj. Pozicionet përllogariten nga oraret zyrtare; kur Bashkia të publikojë GPS-in live, aplikacioni është gati ta përdorë.', 'See a line\'s buses on the map, the next scheduled departures, and get notified when the bus nears your stop. Positions are estimated from the official timetable; when the Municipality publishes live GPS, the app is ready to use it.')}</p></a>
      <a class="card b-third" data-reveal href="{{stops}}"><div class="icon" style="--ic:#e6a417">${icon('route')}</div>
        <h3>${T('"Dua të shkoj diku në qytet"', '"I need to get somewhere in town"')}</h3>
        <p>${T('Vendosni nisjen dhe destinacionin dhe merrni rrugën më të shpejtë me linjat dhe ecjen.', 'Enter start and destination and get the fastest route with lines and walking.')}</p></a>
      <a class="card b-third" data-reveal href="{{ic}}"><div class="icon" style="--ic:#14a3a3">${icon('bus')}</div>
        <h3>${T('"Dua të shkoj në një qytet tjetër"', '"I need to get to another city"')}</h3>
        <p>${T(`${icRoutes.length} linja ndërqytetëse me orare, çmime dhe operatorë.`, `${icRoutes.length} intercity routes with times, prices and operators.`)}</p></a>
      <a class="card b-third" data-reveal href="{{intl}}"><div class="icon" style="--ic:#8b5cf6">${icon('globe')}</div>
        <h3>${T('"Dua të dal jashtë vendit"', '"I\'m heading abroad"')}</h3>
        <p>${T(`${intlRoutes.length} linja drejt ${new Set(intlRoutes.map((r) => r.country)).size} vendeve, nga terminali përkatës.`, `${intlRoutes.length} routes to ${new Set(intlRoutes.map((r) => r.country)).size} countries, from the right terminal.`)}</p></a>
      <a class="card b-third" data-reveal href="{{visitors}}"><div class="icon" style="--ic:#e63946">${icon('plane')}</div>
        <h3>${T('"Jam turist në Shqipëri"', '"I\'m visiting Albania"')}</h3>
        <p>${T('Itinerare turistike me autobus urban, linjat për në aeroport dhe terminalet — pa pasur nevojë për makinë.', 'Tourist itineraries by city bus, airport shuttles and terminals — no car needed.')}</p></a>
    </div>
  </div>
</section>

<section class="block">
  <div class="wrap split">
    <div data-reveal><span class="eyebrow">${T('Harta e rrjetit', 'Network map')}</span>
      <h2 class="section-title">${T(`${nLines} linja, një qytet`, `${nLines} lines, one city`)}</h2>
      <p class="section-sub">${T('Itineraret vijnë drejt nga të dhënat zyrtare GTFS të Bashkisë Tiranë — të njëjtat që përdor edhe aplikacioni.', 'Routes are drawn straight from the Municipality of Tirana\'s official GTFS data — the same data the app uses.')}</p>
      <div style="margin-top:22px"><a class="btn btn-primary" href="{{lines}}">${T('Hap hartën', 'Open the map')}</a></div></div>
    <div class="map-card" data-reveal>${networkSvg({ label: tx('Harta e rrjetit urban të Tiranës', 'Map of the Tirana urban bus network') })}<div class="map-cap">${T('Të dhëna: Bashkia Tiranë · CC BY-SA 4.0', 'Data: Municipality of Tirana · CC BY-SA 4.0')}</div></div>
  </div>
</section>

<section class="block alt">
  <div class="wrap">
    <div class="section-head"><span class="eyebrow">${T('Brenda aplikacionit', 'Inside the app')}</span>
      <h2 class="section-title">${T('Gjithçka që ju duhet në rrugë', 'Everything you need on the road')}</h2></div>
    <div class="grid c4">
      <div class="card" data-reveal><div class="icon">${icon('offline')}</div><h3>${T('Punon offline', 'Works offline')}</h3><p>${T('Oraret, stacionet dhe linjat ruhen në telefon pas hapjes së parë.', 'Timetables, stops and lines are cached on your phone after the first launch.')}</p></div>
      <div class="card" data-reveal><div class="icon" style="--ic:#e6a417">${icon('bell')}</div><h3>${T('Alarme stacioni', 'Stop alarms')}</h3><p>${T('Njoftim kur autobusi po afrohet te stacioni që zgjidhni.', 'Get notified when the bus is approaching the stop you choose.')}</p></div>
      <div class="card" data-reveal><div class="icon" style="--ic:#8b5cf6">${icon('lang')}</div><h3>${T('6 gjuhë', '6 languages')}</h3><p>${T('Shqip, anglisht, italisht, gjermanisht, frëngjisht dhe spanjisht.', 'Albanian, English, Italian, German, French and Spanish.')}</p></div>
      <div class="card" data-reveal><div class="icon" style="--ic:#2b7fff">${icon('shield')}</div><h3>${T('Privat nga dizajni', 'Private by design')}</h3><p>${T('Pa llogari, pa reklama, pa gjurmues. Vendndodhja qëndron në telefon.', 'No account, no ads, no trackers. Your location stays on your phone.')}</p></div>
    </div>
  </div>
</section>

<section class="block band">
  <div class="wrap split">
    <div><span class="eyebrow">${T('Të dhëna të hapura', 'Open data')}</span>
      <h2 class="section-title">${T('Ndërtuar mbi të dhënat zyrtare të Bashkisë', 'Built on the Municipality\'s official data')}</h2>
      <p class="section-sub">${T('Linjat, stacionet dhe oraret urbane vijnë nga feed-i publik GTFS i Bashkisë Tiranë, me licencë CC BY-SA 4.0. Ju tregojmë saktësisht çfarë është zyrtare, çfarë është e përllogaritur dhe çfarë duhet verifikuar.', 'Urban lines, stops and timetables come from the Municipality of Tirana\'s public GTFS feed, licensed CC BY-SA 4.0. We tell you exactly what is official, what is estimated and what needs verifying.')}</p>
      <div style="margin-top:22px"><a class="btn btn-primary" href="{{data}}">${T('Shiko burimet', 'See the sources')}</a></div></div>
    <div class="card" style="background:rgba(255,255,255,.06);border-color:rgba(255,255,255,.15);color:#fff">
      <h3>${T('Statusi i të dhënave', 'Data status')}</h3>
      <p style="color:rgba(255,255,255,.8)">${T(`Orare urbane: feed GTFS versioni ${esc(feedInfo.feed_version)}, i vlefshëm deri më ${fmtDate(feedInfo.feed_end_date)}.`, `Urban timetables: GTFS feed version ${esc(feedInfo.feed_version)}, valid until ${fmtDate(feedInfo.feed_end_date)}.`)}</p>
      <p style="color:rgba(255,255,255,.8);margin-top:10px">${T('GPS live zyrtar: ende i papublikuar nga Bashkia. Pozicionet në aplikacion janë të përllogaritura.', 'Official live GPS: not yet published by the Municipality. Positions in the app are estimated.')}</p>
    </div>
  </div>
</section>

<section class="block alt" id="qytetet">
  <div class="wrap">
    <div class="section-head"><span class="eyebrow">${T('Integrohen së shpejti në aplikacion', 'Coming soon to the app')}</span>
      <h2 class="section-title">${T('Linjat e qyteteve të tjera', "Other cities' lines")}</h2>
      <p class="section-sub">${T('Vlorë, Korçë, Shkodër, Divjakë, Elbasan dhe Sarandë: shihni cilat linja janë aktive dhe cilat kanë orar.', 'Vlorë, Korçë, Shkodër, Divjakë, Elbasan and Sarandë: see which lines are active and which have a timetable.')}</p></div>
    <div class="grid auto" data-reveal>${otherCities.map((c) => `<a class="card" href="{{cities}}"><h3>${esc(c.name)}</h3><p class="map-cap">${cityLines(c)}</p></a>`).join('')}</div>
    <div style="margin-top:28px" class="cta-row"><a class="btn btn-primary" href="{{cities}}">${T('Shiko të gjitha qytetet', 'See all cities')}</a></div>
  </div>
</section>

<section class="block">
  <div class="wrap">
    <div class="section-head center"><h2 class="section-title">${T('Gati për t\'u nisur?', 'Ready to go?')}</h2>
      <p class="section-sub">${T('Shkarkoni Udhëto Shqip falas dhe merrni transportin publik nën kontroll që sot.', 'Download Udhëto Shqip for free and take control of public transport today.')}</p></div>
    <div style="display:flex;justify-content:center">${storeButtons()}</div>
  </div>
</section>`;
  const app = {
    '@context': 'https://schema.org', '@type': 'MobileApplication', name: NAME,
    operatingSystem: 'Android, iOS', applicationCategory: 'TravelApplication', url: SITE + R('home'),
    description: 'Public transport app for Albania: Tirana urban bus lines, intercity and international routes.',
    inLanguage: ['sq', 'en', 'it', 'de', 'fr', 'es'],
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR' },
    downloadUrl: [PLAY, APPSTORE],
  };
  return layout({
    route: ['home'], home: true, title: tx('Udhëto Shqip — Transporti publik i Shqipërisë në një aplikacion', 'Udhëto Shqip — Tirana bus app: lines, stops and timetables'),
    desc: tx('Linjat urbane të Tiranës, autobusët ndërqytetës dhe ndërkombëtarë: orare, stacione dhe harta. Falas, pa reklama.', 'Tirana bus lines plus intercity and international routes across Albania: timetables, stops and maps. Free, no ads.'),
    body, jsonld: [app, { '@context': 'https://schema.org', '@type': 'WebSite', name: NAME, url: SITE + R('home'), inLanguage: LANG },
      { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: FAQS.slice(0, 5).map(([qs, qe, as, ae]) => ({ '@type': 'Question', name: tx(qs, qe), acceptedAnswer: { '@type': 'Answer', text: tx(as, ae).replace(/<[^>]+>/g, '') } })) },
      { '@context': 'https://schema.org', '@type': 'Organization', name: NAME, url: SITE + '/', logo: SITE + '/assets/icon.png' }],
  });
}
function fmtDate(yyyymmdd) { const s = String(yyyymmdd); return `${s.slice(6, 8)}.${s.slice(4, 6)}.${s.slice(0, 4)}`; }

// ---- Tirana urban hub ---------------------------------------------------------------
function urbanPage() {
  const wk = routes.flatMap((r) => r.dirList.map((d) => d.sched.wk).filter(Boolean));
  const firstBus = wk.map((x) => x.first).sort()[0];
  const lastBus = wk.map((x) => x.last).sort().slice(-1)[0];
  const body = `
<section class="page-hero"><div class="wrap">
  <h1>${T('Urbanët në Tiranë: linja, stacione dhe orare', 'Tirana city buses: lines, stops and timetables')}</h1>
  <p class="lead">${T(
    `Tirana ka ${routes.length} linja autobusi urbanë (${groups.size} stacione). Autobusët e para niset rreth orës ${firstBus} dhe të fundit rreth ${lastBus} në ditët e punës, sipas oraret zyrtare GTFS të Bashkisë Tiranë.`,
    `Tirana has ${routes.length} urban bus lines serving ${groups.size} stops. On weekdays the first buses leave around ${firstBus} and the last around ${lastBus}, according to the Municipality of Tirana's official GTFS timetable.`)}</p>
  <div style="margin-top:20px">${searchBox('light')}</div>
</div></section>
<div class="wrap page">
  <h2>${T('Si funksionon', 'How it works')}</h2>
  <ul>
    <li>${T('Autobusët urbanë i operon Bashkia Tiranë dhe linjat identifikohen me numër e shkronjë (p.sh. 1A, 10B, 16A).', 'Urban buses in Tirana are run under the Municipality of Tirana and lines are identified by number and letter (e.g. 1A, 10B, 16A).')}</li>
    <li>${T('Çdo linjë ka dy drejtime me stacione dhe orare të ndryshme; faqet e linjave i tregojnë të dyja.', 'Each line has two directions with different stops and times; each line page shows both.')}</li>
    <li>${T('Oraret janë ato të planifikuara (jo pozicione live). Pozicionet e autobusëve në aplikacion janë të përllogaritura, sepse Bashkia nuk ka publikuar ende GPS live.', 'Times are the planned timetable, not live positions. Bus positions in the app are estimated because the Municipality has not yet published live GPS.')}</li>
  </ul>
  <div class="grid c2" style="margin-top:28px">
    <a class="card" href="{{lines}}"><h3>${T('Të gjitha linjat', 'All lines')}</h3><p>${T('Itinerari, stacionet dhe oraret e çdo linje.', 'Route, stops and timetable for every line.')}</p></a>
    <a class="card" href="{{stops}}"><h3>${T('Stacionet', 'Stops')}</h3><p>${T('Cilat linja ndalojnë në secilin stacion.', 'Which lines stop at each stop.')}</p></a>
    <a class="card" href="{{airport}}"><h3>${T('Aeroporti Rinas', 'Rinas Airport')}</h3><p>${T('Autobus nga qendra për në aeroport.', 'Bus from the centre to the airport.')}</p></a>
    <a class="card" href="{{data}}"><h3>${T('Të dhënat & burimet', 'Data & sources')}</h3><p>${T('Burimi zyrtar, licenca CC BY-SA 4.0 dhe kufizimet.', 'The official source, the CC BY-SA 4.0 license and the limits.')}</p></a>
  </div>
  <h2>${T('Linjat', 'Lines')}</h2>
  <div class="line-grid">${routes.map((r) => chip(r)).join('')}</div>
  <div class="note" style="margin-top:28px">${T(`Të dhënat: GTFS i Bashkisë Tiranë, versioni ${esc(feedInfo.feed_version)}, i vlefshëm deri më ${fmtDate(feedInfo.feed_end_date)}. Udhëto Shqip është projekt i pavarur.`, `Data: Municipality of Tirana GTFS, version ${esc(feedInfo.feed_version)}, valid until ${fmtDate(feedInfo.feed_end_date)}. Udhëto Shqip is an independent project.`)}</div>
</div>${ctaBand('Linjat e Tiranës në aplikacion', 'Tirana bus lines in the app')}`;
  return layout({
    route: ['urban'], title: tx('Urbanët në Tiranë — linjat, stacionet dhe oraret', 'Tirana city buses — lines, stops and timetables'),
    desc: tx(`${routes.length} linja urbane, ${groups.size} stacione dhe orare zyrtare të autobusëve të Tiranës, me harta dhe aplikacion falas.`, `${routes.length} Tirana city bus lines, ${groups.size} stops and official timetables, with maps and a free app.`),
    body, crumbs: [['Kryefaqja', '/'], ['Urbanët në Tiranë']],
    jsonld: [{ '@context': 'https://schema.org', '@type': 'ItemList', name: tx('Linjat urbane të Tiranës', 'Tirana urban bus lines'),
      itemListElement: routes.map((r, i) => ({ '@type': 'ListItem', position: i + 1, name: `${r.short} ${r.long}`, url: SITE + R('line', r.slug) })) }],
  });
}

// ---- Lines ------------------------------------------------------------------
function linesIndex() {
  const body = `
<section class="page-hero"><div class="wrap">  <h1>${T('Linjat urbane të Tiranës', 'Tirana urban bus lines')}</h1>
  <p class="lead">${T(`${routes.length} linja me itinerare, stacione dhe orare zyrtare nga Bashkia Tiranë.`, `${routes.length} lines with routes, stops and official timetables from the Municipality of Tirana.`)}</p>
  <div style="margin-top:20px">${searchBox('light')}</div></div></section>
<div class="wrap page">
  <div class="map-card">${networkSvg({ label: tx('Harta e rrjetit urban të Tiranës', 'Map of the Tirana urban bus network') })}<div class="map-cap">${T('Çdo ngjyrë është një linjë. Të dhëna: Bashkia Tiranë, CC BY-SA 4.0.', 'Each color is a line. Data: Municipality of Tirana, CC BY-SA 4.0.')}</div></div>
  <h2 style="margin-top:40px">${T('Të gjitha linjat', 'All lines')}</h2>
  <div class="grid auto">${routes.map((r) => {
    const d0 = r.dirList[0];
    const s = d0.sched.wk;
    return `<a class="card route-card" href="${R('line', r.slug)}" style="border-top:4px solid ${r.color}">
      <div class="rc-top">${chip(r, '', false)}<span class="rc-name">${esc(r.long)}</span></div>
      <div class="rc-meta"><span class="pill">${d0.stops.length} ${T('stacione', 'stops')}</span>${s ? `<span class="pill">${s.first}–${s.last}</span>` : ''}${s && s.every ? `<span class="pill brand">${T('çdo', 'every')} ~${s.every} min</span>` : ''}</div></a>`;
  }).join('')}</div>
</div>${ctaBand('Të gjitha linjat, në xhepin tuaj', 'All lines, in your pocket')}`;
  return layout({ route: ['lines'], title: tx('Linjat urbane të Tiranës — itinerare, stacione, orare', 'Tirana bus lines — routes, stops and timetables'), desc: tx(`${routes.length} linjat e autobusëve urbanë të Tiranës me harta, stacione dhe orare zyrtare.`, `All ${routes.length} Tirana urban bus lines with maps, stops and official timetables.`), body, active: 'lines', crumbs: [['Kryefaqja', '/'], ['Urbanët në Tiranë', '/urbanet-tirane'], ['Linjat']] });
}

const DT = { wk: ['Ditë pune', 'Weekdays'], sat: ['E shtunë', 'Saturday'], sun: ['E diel', 'Sunday'] };

function schedTable(d) {
  const rows = Object.entries(DT).filter(([k]) => d.sched[k]).map(([k, [sq, en]]) => {
    const s = d.sched[k];
    return `<tr><td>${T(sq, en)}</td><td>${s.first}</td><td>${s.last}</td><td>${s.n}</td><td>${s.every ? `~${s.every} min` : '—'}</td></tr>`;
  }).join('');
  return `<div class="table-wrap"><table><thead><tr><th>${T('Dita', 'Day')}</th><th>${T('Nisja e parë', 'First')}</th><th>${T('Nisja e fundit', 'Last')}</th><th>${T('Nisje', 'Trips')}</th><th>${T('Frekuenca', 'Every')}</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

function linePage(route) {
  const d0 = route.dirList[0];
  const dirsHtml = route.dirList.map((d) => {
    const a = d.stops[0], b = d.stops[d.stops.length - 1];
    const head = d.headsign || b.name;
    return `<div class="dir-title">${chip(route, '', false)}<span>${esc(a.name)}</span><span class="arrow">→</span><span>${esc(b.name)}</span></div>
    <div class="two-col" style="margin-top:0"><div>${schedTable(d)}</div>
    <ol class="stoplist" style="--c:${route.color}">${d.stops.map((s) => { const g = groupOfStop.get(s.id); return `<li><a href="${stopHref(g)}">${esc(s.name)}</a></li>`; }).join('')}</ol></div>`;
  }).join('');
  const body = `
<section class="page-hero line" style="--c:${route.color}"><div class="wrap">
  <div class="hero-line">${chip(route, 'chip-lg', false)}<h1 style="margin:0">${esc(route.long)}</h1></div>
  <p class="lead">${T(`Linja ${esc(route.short)} e autobusëve urbanë të Tiranës: itinerari, ${d0.stops.length} stacione dhe oraret zyrtare.`, `Tirana urban bus line ${esc(route.short)}: route, ${d0.stops.length} stops and official timetable.`)}</p>
</div></section>
<div class="wrap page">
  <div class="map-card">${lineMapSvg(route)}<div class="map-cap">${T('Itinerari sipas të dhënave zyrtare GTFS. Vizatim skematik pa hartë bazë.', 'Route from official GTFS data. Schematic drawing without a base map.')}</div></div>
  <h2>${T('Drejtimet, oraret dhe stacionet', 'Directions, timetable and stops')}</h2>
  ${dirsHtml}
  <div class="note">${T('Oraret janë ato të planifikuara nga Bashkia (GTFS), jo pozicione live. Ditët e festave mund të ndryshojnë.', 'Times are the Municipality\'s planned timetable (GTFS), not live positions. Holidays may differ.')}</div>
</div>${ctaBand()}`;
  return layout({
    route: ['line', route.slug], title: tx(`Linja ${route.short} ${route.long} — orari dhe stacionet`, `Tirana bus line ${route.short} (${route.long}) — timetable and stops`),
    desc: tx(`Linja ${route.short} (${route.long}) në Tiranë: ${d0.stops.length} stacione, orari zyrtar, nisja e parë dhe e fundit, frekuenca.`, `Tirana bus line ${route.short} (${route.long}): ${d0.stops.length} stops, official timetable, first and last departure, frequency.`),
    body, active: 'lines', crumbs: [['Kryefaqja', '/'], ['Urbanët në Tiranë', '/urbanet-tirane'], ['Linjat', '/linjat'], [`Linja ${route.short}`]],
  });
}

// ---- Stops ------------------------------------------------------------------
function stopsIndex() {
  const byLetter = new Map();
  for (const g of groupList) {
    const L = fold(g.name)[0].toUpperCase();
    if (!byLetter.has(L)) byLetter.set(L, []);
    byLetter.get(L).push(g);
  }
  const letters = [...byLetter.keys()].sort();
  const body = `
<section class="page-hero"><div class="wrap">  <h1>${T('Stacionet e autobusëve në Tiranë', 'Bus stops in Tirana')}</h1>
  <p class="lead">${T(`${groupList.length} stacione me linjat që i shërbejnë dhe nisjen e parë e të fundit.`, `${groupList.length} stops with the lines serving them and first/last departures.`)}</p>
  <div style="margin-top:20px">${searchBox('light')}</div></div></section>
<div class="wrap page">
  <div class="filterbar"><input type="search" data-filter="#stoplist" placeholder="${tx('Filtro stacionet…', 'Filter stops…')}" aria-label="${tx('Filtro stacionet', 'Filter stops')}"></div>
  <nav class="az" aria-label="A–Z">${letters.map((l) => `<a href="#l-${l}">${l}</a>`).join('')}</nav>
  <div id="stoplist">${letters.map((l) => `<div data-filter-group><div class="letter" id="l-${l}">${l}</div><ul class="stop-links">${byLetter.get(l).map((g) => `<li data-filter-item="${esc(g.name)}"><a href="${stopHref(g)}">${esc(g.name)}</a></li>`).join('')}</ul></div>`).join('')}</div>
</div>`;
  return layout({ route: ['stops'], title: tx('Stacionet e autobusëve të Tiranës', 'Tirana bus stops'), desc: tx(`${groupList.length} stacionet e autobusëve urbanë të Tiranës: linjat që i shërbejnë, nisja e parë dhe e fundit.`, `${groupList.length} Tirana bus stops: the lines serving each one and their first and last departures.`), body, active: 'stops', crumbs: [['Kryefaqja', '/'], ['Urbanët në Tiranë', '/urbanet-tirane'], ['Stacionet']] });
}

function stopPage(g) {
  const lines = [...new Map(g.serving.map((s) => [s.route.id, s.route])).values()];
  const rows = g.serving.map((sv) => {
    const d = sv.route.dirs[sv.dir];
    const wk = sv.st.wk || sv.st.sat || sv.st.sun;
    const dest = d.stops[d.stops.length - 1].name;
    const isLast = groupOfStop.get(d.stops[d.stops.length - 1].id) === g;
    return `<tr><td>${chip(sv.route)}</td><td>${isLast ? T('Mbarim', 'Terminus') : '→ ' + esc(dest)}</td><td>${wk ? hhmm(wk.first) : '—'}</td><td>${wk ? hhmm(wk.last) : '—'}</td><td>${wk ? wk.n : '—'}</td></tr>`;
  }).join('');
  const desc = g.desc ? `<p class="lead">${esc(g.desc)}</p>` : '';
  const body = `
<section class="page-hero"><div class="wrap">
  <h1>${esc(g.name)}</h1>${desc}
  <div class="hero-line">${lines.map((r) => chip(r)).join('')}</div>
</div></section>
<div class="wrap page">
  <div class="two-col">
    <div>
      <h2>${T('Linjat në këtë stacion', 'Lines at this stop')}</h2>
      <div class="table-wrap"><table><thead><tr><th>${T('Linja', 'Line')}</th><th>${T('Drejtimi', 'Direction')}</th><th>${T('Nisja e parë', 'First')}</th><th>${T('Nisja e fundit', 'Last')}</th><th>${T('Nisje/ditë', 'Trips/day')}</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="map-cap">${T('Orare të planifikuara për ditët e punës (GTFS).', 'Planned weekday times (GTFS).')}</p>
      <div class="cta-row" style="margin-top:18px"><a class="btn btn-ghost btn-sm" href="${OSM(g.lat.toFixed(5), g.lon.toFixed(5))}" target="_blank" rel="noopener">OpenStreetMap</a><a class="btn btn-ghost btn-sm" href="${GMAPS(g.lat.toFixed(5), g.lon.toFixed(5))}" target="_blank" rel="noopener">Google Maps</a></div>
    </div>
    <div class="map-card">${stopMapSvg(g)}<div class="map-cap">${T('Stacioni (e kuqe) dhe linjat përreth. Vizatim skematik.', 'This stop (red) and nearby lines. Schematic drawing.')}</div></div>
  </div>
</div>${ctaBand('Alarm kur autobusi po afrohet', 'Get an alarm when the bus is near')}`;
  return layout({
    route: ['stop', g.slug], title: tx(`Stacioni ${g.name} — linjat dhe oraret`, `${g.name} bus stop, Tirana — lines and times`),
    desc: tx(`Stacioni ${g.name} në Tiranë: linjat ${lines.map((r) => r.short).join(', ')}, nisja e parë dhe e fundit.`, `${g.name} bus stop in Tirana: lines ${lines.map((r) => r.short).join(', ')}, first and last departures.`),
    body, active: 'stops', crumbs: [['Kryefaqja', '/'], ['Urbanët në Tiranë', '/urbanet-tirane'], ['Stacionet', '/stacionet'], [g.name]],
    geo: { name: `${g.name}, ${tx('Tiranë', 'Tirana')}`, lat: g.lat.toFixed(5), lon: g.lon.toFixed(5) },
    jsonld: [{ '@context': 'https://schema.org', '@type': 'BusStop', name: g.name, url: SITE + stopHref(g),
      geo: { '@type': 'GeoCoordinates', latitude: +g.lat.toFixed(5), longitude: +g.lon.toFixed(5) },
      address: { '@type': 'PostalAddress', addressLocality: tx('Tiranë', 'Tirana'), addressCountry: 'AL' } }],
  });
}

// ---- Intercity / international ---------------------------------------------
const PAY = {
  ic: ['Pagesa bëhet drejtpërdrejt te shoferi ose te sportelët e terminalit.', 'Pay directly to the driver or at terminal counters.'],
  intl: ['Rezervo dhe paguaj te sportelët e terminalit.', 'Book and pay at terminal counters.'],
};
const VERIFY = T('Oraret dhe çmimet në Shqipëri janë të përafërta: autobusët (dhe furgonët) mund të niset herët ose vonë dhe shpesh presin të mbushen. Verifikojini në terminal.', 'Schedules and prices in Albania are approximate: buses (and minivans) may leave early or late and often wait until full. Verify at the terminal.');

const timesRow = (arr) => arr && arr.length ? `<div class="times">${[...new Set(arr)].sort().map((t) => `<span>${esc(t)}</span>`).join('')}</div>` : `<p class="map-cap">${T('Orari nuk është konfirmuar.', 'Schedule not confirmed.')}</p>`;

function routeCard(r, kind) {
  const href = R(kind === 'ic' ? 'icRoute' : 'intlRoute', r.slug);
  const flag = r.countryFlag ? `${r.countryFlag} ` : '';
  const price = kind === 'ic' ? `${r.priceLek} L · €${r.priceEur}` : `€${r.priceEur}`;
  return `<a class="card route-card" href="${href}" data-filter-item="${esc(r.nameAl + ' ' + r.name + ' ' + (r.country || ''))}">
    <div class="rc-top"><span class="rc-name">${flag}${esc(r.origin)} → ${esc(r.destination)}</span></div>
    <div class="rc-meta"><span class="pill">${fmtDuration(r.durationMinutes, LANG).replace(/ /g, '&nbsp;')}</span><span class="pill">${r.distanceKm} km</span><span class="pill brand">${price}</span></div></a>`;
}

function icIndex() {
  const byTerm = new Map();
  for (const r of icRoutes) { if (!byTerm.has(r.terminalId)) byTerm.set(r.terminalId, []); byTerm.get(r.terminalId).push(r); }
  const body = `
<section class="page-hero"><div class="wrap">  <h1>${T('Autobusë ndërqytetës nga Tirana', 'Intercity buses from Tirana')}</h1>
  <p class="lead">${T(`${icRoutes.length} linja drejt ${new Set(icRoutes.map((r) => r.destination)).size} destinacioneve: orare, çmime, kohëzgjatje dhe operatorë.`, `${icRoutes.length} routes to ${new Set(icRoutes.map((r) => r.destination)).size} destinations: times, prices, durations and operators.`)}</p></div></section>
<div class="wrap page">
  <div class="note warn">${VERIFY}</div>
  <div class="filterbar"><input type="search" data-filter="#ic" placeholder="${tx('Kërko destinacion…', 'Search a destination…')}" aria-label="${tx('Filtro linjat', 'Filter routes')}"></div>
  <div id="ic">${[...byTerm].map(([tid, list]) => { const t = termIc.get(tid); return `<div data-filter-group><h2><a href="${R('terminal', 'ic-' + slug(tid))}" style="color:inherit;text-decoration:none">${esc(tx(t?.nameAl, t?.name) || tid)}</a></h2><div class="grid auto">${list.sort((a, b) => a.distanceKm - b.distanceKm).map((r) => routeCard(r, 'ic')).join('')}</div></div>`; }).join('')}</div>
</div>`;
  return layout({ route: ['ic'], title: tx('Autobusë ndërqytetës nga Tirana — orare dhe çmime', 'Intercity buses from Tirana — schedules and prices'), desc: tx(`${icRoutes.length} linja autobusi nga Tirana drejt qyteteve shqiptare: orare, çmime, kohëzgjatje dhe operatorë.`, `${icRoutes.length} bus routes from Tirana to Albanian cities: schedules, prices, journey times and operators.`), body, active: 'ic', crumbs: [['Kryefaqja', '/'], ['Ndërqytetëse']] });
}

function routePage(r, kind) {
  const isIc = kind === 'ic';
  const term = (isIc ? termIc : termIntl).get(r.terminalId);
  const base = isIc ? 'ic' : 'intl';
  const flag = r.countryFlag ? `${r.countryFlag} ` : '';
  const price = isIc ? `${r.priceLek} L` : `€${r.priceEur}`;
  const priceSub = isIc ? `≈ €${r.priceEur}` : '';
  const related = (isIc ? icRoutes : intlRoutes).filter((x) => x.terminalId === r.terminalId && x.id !== r.id).slice(0, 3);
  const body = `
<section class="page-hero"><div class="wrap">
  <h1>${flag}${esc(r.origin)} → ${esc(r.destination)}</h1>
  <p class="lead">${T(esc(r.frequencyAl || ''), esc(r.frequency || ''))}${r.country ? ' · ' + esc(r.country) : ''}</p>
  <div class="facts">
    <div class="fact"><div class="k">${T('Kohëzgjatja', 'Duration')}</div><div class="v">${fmtDuration(r.durationMinutes, LANG)}</div></div>
    <div class="fact"><div class="k">${T('Distanca', 'Distance')}</div><div class="v">${r.distanceKm} km</div></div>
    <div class="fact"><div class="k">${T('Çmimi', 'Price')}</div><div class="v">${price} <small style="font-size:.7em;color:var(--text-muted)">${priceSub}</small></div></div>
  </div>
</div></section>
<div class="wrap page">
  <div class="note warn">${VERIFY}</div>
  <h2>${T(`Nisjet nga ${esc(r.origin)}`, `Departures from ${esc(r.origin)}`)}</h2>${timesRow(r.departureTimes)}
  <h2>${T(`Nisjet nga ${esc(r.destination)}`, `Departures from ${esc(r.destination)}`)}</h2>${timesRow(r.returnTimes)}
  ${r.operators?.length ? `<h2>${T('Operatorët', 'Operators')}</h2><div class="rc-meta" style="display:flex;flex-wrap:wrap;gap:6px">${r.operators.map((o) => `<span class="pill">${esc(o)}</span>`).join('')}</div>` : ''}
  ${(r.notes || r.notesAl) ? `<h2>${T('Shënime', 'Notes')}</h2><p>${T(esc(r.notesAl || r.notes), esc(r.notes || r.notesAl))}</p>` : ''}
  <h2>${T('Pagesa', 'Payment')}</h2><p>${T(...PAY[kind])}</p>
  ${term ? `<h2>${T('Terminali', 'Terminal')}</h2><a class="card" href="${R('terminal', kind + '-' + slug(term.id))}"><h3>${T(esc(term.nameAl), esc(term.name))}</h3><p>${esc(term.address)}</p></a>` : ''}
  ${related.length ? `<h2>${T('Linja të tjera nga i njëjti terminal', 'More routes from the same terminal')}</h2><div class="grid c3">${related.map((x) => routeCard(x, kind)).join('')}</div>` : ''}
</div>${ctaBand('Ruani linjën në aplikacion', 'Save this route in the app')}`;
  return layout({
    route: [isIc ? 'icRoute' : 'intlRoute', r.slug], title: tx(`Autobus ${r.origin} – ${r.destination}: orari, çmimi, nisjet`, `Bus ${r.origin} to ${r.destination}: schedule, price, departures`),
    desc: tx(`Autobus ${r.origin} – ${r.destination}: ${fmtDuration(r.durationMinutes, 'sq')}, ${r.distanceKm} km, ${isIc ? r.priceLek + ' lekë' : '€' + r.priceEur}. Orare nisjesh dhe operatorë.`, `Bus from ${r.origin} to ${r.destination}: ${fmtDuration(r.durationMinutes, 'en')}, ${r.distanceKm} km, ${isIc ? r.priceLek + ' lek (≈ €' + r.priceEur + ')' : '€' + r.priceEur}. Departure times and operators.`),
    body, active: base, crumbs: [['Kryefaqja', '/'], [isIc ? 'Ndërqytetëse' : 'Ndërkombëtare', isIc ? '/ndercytetese' : '/nderkombetare'], [`${r.origin} – ${r.destination}`]],
  });
}

function intlIndex() {
  const byCountry = new Map();
  for (const r of intlRoutes) { if (!byCountry.has(r.country)) byCountry.set(r.country, []); byCountry.get(r.country).push(r); }
  const body = `
<section class="page-hero"><div class="wrap">  <h1>${T('Autobusë ndërkombëtarë nga Tirana', 'International buses from Tirana')}</h1>
  <p class="lead">${T(`${intlRoutes.length} linja drejt ${byCountry.size} vendeve: Kosovë, Maqedoni e Veriut, Greqi, Turqi, Itali, Gjermani dhe më shumë.`, `${intlRoutes.length} routes to ${byCountry.size} countries: Kosovo, North Macedonia, Greece, Türkiye, Italy, Germany and more.`)}</p></div></section>
<div class="wrap page">
  <div class="note warn">${VERIFY}</div>
  <div class="filterbar"><input type="search" data-filter="#intl" placeholder="${tx('Kërko qytet ose shtet…', 'Search a city or country…')}" aria-label="${tx('Filtro linjat', 'Filter routes')}"></div>
  <div id="intl">${[...byCountry].sort((a, b) => a[0].localeCompare(b[0])).map(([c, list]) => `<div data-filter-group><h2>${list[0].countryFlag || ''} ${esc(c)}</h2><div class="grid auto">${list.map((r) => routeCard(r, 'intl')).join('')}</div></div>`).join('')}</div>
</div>`;
  return layout({ route: ['intl'], title: tx('Autobusë ndërkombëtarë nga Tirana — orare dhe çmime', 'International buses from Tirana — schedules and prices'), desc: tx(`${intlRoutes.length} linja autobusi nga Tirana drejt ${byCountry.size} vendeve: orare, çmime dhe operatorë.`, `${intlRoutes.length} bus routes from Tirana to ${byCountry.size} countries: schedules, prices and operators.`), body, active: 'intl', crumbs: [['Kryefaqja', '/'], ['Ndërkombëtare']] });
}

// ---- Terminals ---------------------------------------------------------------
const terminals = [
  ...ic.terminals.map((t) => ({ ...t, kind: 'ic', slug: `ic-${slug(t.id)}`, routes: icRoutes.filter((r) => r.terminalId === t.id) })),
  ...intl.terminals.map((t) => ({ ...t, kind: 'intl', slug: `intl-${slug(t.id)}`, routes: intlRoutes.filter((r) => r.terminalId === t.id) })),
];
function terminalsIndex() {
  const body = `
<section class="page-hero"><div class="wrap">  <h1>${T('Terminalet e autobusëve në Tiranë', 'Bus terminals in Tirana')}</h1>
  <p class="lead">${T('Nga cili terminal niset autobusi juaj? Adresa, vendndodhja dhe linjat për çdo terminal.', 'Which terminal does your bus leave from? Address, location and routes for each terminal.')}</p></div></section>
<div class="wrap page"><div class="grid c2">${terminals.map((t) => `<a class="card" href="${R('terminal', t.slug)}"><span class="pill ${t.kind === 'ic' ? 'brand' : ''}">${t.kind === 'ic' ? T('Ndërqytetës', 'Intercity') : T('Ndërkombëtar', 'International')}</span><h3 style="margin-top:12px">${T(esc(t.nameAl), esc(t.name))}</h3><p>${esc(t.address)}</p><p style="margin-top:8px">${t.routes.length} ${T('linja', 'routes')}</p></a>`).join('')}</div></div>`;
  return layout({ route: ['terminals'], title: tx('Terminalet e autobusëve në Tiranë', 'Bus terminals in Tirana'), desc: tx('Terminalet ndërqytetëse dhe ndërkombëtare të Tiranës: adresa, vendndodhja dhe linjat që nisin nga secili.', 'Tirana intercity and international bus terminals: address, location and the routes leaving from each.'), body, crumbs: [['Kryefaqja', '/'], ['Terminalet']] });
}
function terminalPage(t) {
  const lat = t.latitude, lon = t.longitude;
  const base = t.kind === 'ic' ? 'ic' : 'intl';
  const body = `
<section class="page-hero"><div class="wrap"><h1>${T(esc(t.nameAl), esc(t.name))}</h1><p class="lead">${esc(t.address)}</p></div></section>
<div class="wrap page">
  <p>${T(esc(t.descriptionAl), esc(t.description))}</p>
  <div class="cta-row" style="margin:18px 0"><a class="btn btn-primary btn-sm" href="${OSM(lat, lon)}" target="_blank" rel="noopener">OpenStreetMap</a><a class="btn btn-ghost btn-sm" href="${GMAPS(lat, lon)}" target="_blank" rel="noopener">Google Maps</a></div>
  <h2>${T(`Linjat nga ky terminal (${t.routes.length})`, `Routes from this terminal (${t.routes.length})`)}</h2>
  <div class="grid auto">${t.routes.map((r) => routeCard(r, base)).join('')}</div>
</div>`;
  return layout({ route: ['terminal', t.slug], title: tx(`${t.nameAl} (${t.kind === 'ic' ? 'ndërqytetës' : 'ndërkombëtar'}) — adresa dhe linjat`, `${t.name} (${t.kind === 'ic' ? 'intercity' : 'international'}) — address and routes`), desc: tx(`${t.nameAl}, ${t.address}. Linjat dhe vendndodhja.`, `${t.name}, ${t.address}. Routes and location.`), body, crumbs: [['Kryefaqja', '/'], ['Terminalet', '/terminalet'], [tx(t.nameAl, t.name)]],
    geo: { name: tx(t.nameAl, t.name), lat, lon },
    jsonld: [{ '@context': 'https://schema.org', '@type': 'BusStation', name: tx(t.nameAl, t.name), alternateName: tx(t.name, t.nameAl), url: SITE + R('terminal', t.slug),
      geo: { '@type': 'GeoCoordinates', latitude: lat, longitude: lon },
      address: { '@type': 'PostalAddress', streetAddress: t.address, addressCountry: 'AL' } }] });
}

// ---- Airport / tourists --------------------------------------------------------
// Other Albanian cities' urban bus services (hand-curated, data/other-cities.json)
const otherCities = jsonFile('other-cities.json');
const CITY_GROUPS = [
  ['scheduled', 'Aktive me orar', 'Active with a timetable', '#16a34a'],
  ['active', 'Aktive, pa orar publik', 'Active, no public timetable', '#d97706'],
  ['planned', 'Jo aktive / në plan', 'Inactive / planned', '#6b7280'],
];
const cityLines = (c) => (c.lines ? `${esc(c.lines)} ${T('linja', 'lines')}` : T('Numri i panjohur', 'Count unknown'));
function citiesPage() {
  const groups = CITY_GROUPS.map(([st, sq, en, col]) => {
    const list = otherCities.filter((c) => c.status === st);
    if (!list.length) return '';
    return `<h2 style="margin-top:36px"><span style="color:${col}">●</span> ${T(sq, en)}</h2>
  <div class="grid c2">${list.map((c) => `<div class="card"><div style="display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap"><h3 style="margin:0">${esc(c.name)}</h3><span class="pill">${cityLines(c)}</span></div>
    <p class="map-cap" style="margin-top:12px">${T('Burimi', 'Source')}: ${T(esc(c.source.sq), esc(c.source.en))}</p>
    <p class="map-cap">${T('Orari', 'Timetable')}: ${T(esc(c.schedule.sq), esc(c.schedule.en))}</p>
    <p class="map-cap">${T('Besueshmëria', 'Confidence')}: ${T(esc(c.confidence.sq), esc(c.confidence.en))}</p></div>`).join('')}</div>`;
  }).join('');
  const body = `
<section class="page-hero"><div class="wrap"><h1>${T('Linjat e qyteteve të tjera', "Other cities' bus lines")}</h1>
<p class="lead">${T('Cilat qytete shqiptare kanë transport urban, cilat linja kanë orar dhe cilat jo ende.', 'Which Albanian cities run urban buses, which lines have a timetable and which do not yet.')}</p>
<p style="margin-top:14px"><span class="pill brand">${T('Integrohen së shpejti në aplikacion', 'Coming soon to the app')}</span></p></div></section>
<div class="wrap page">${groups}
<div class="note warn" style="margin-top:32px">${T('Numrat vijnë nga burime publike të bashkive dhe kanë nivele të ndryshme besueshmërie; verifikojini para udhëtimit. Linjat urbane të Tiranës me orar zyrtar janë te <a href="{{lines}}">Linjat</a>.', 'Figures come from public municipal sources with varying confidence; verify before you travel. Tirana urban lines with official timetables are under <a href="{{lines}}">Lines</a>.')}</div></div>${ctaBand('Linjat e reja së shpejti në aplikacion', 'New lines coming soon to the app')}`;
  return layout({ route: ['cities'], title: tx('Linjat e qyteteve të tjera — Vlorë, Korçë, Shkodër dhe më shumë', 'Bus lines in other Albanian cities — Vlorë, Korçë, Shkodër and more'), desc: tx('Transporti urban në Vlorë, Korçë, Shkodër, Divjakë, Elbasan dhe Sarandë: cilat linja janë aktive, cilat kanë orar dhe cilat nuk janë ende aktive.', 'Urban bus service in Vlorë, Korçë, Shkodër, Divjakë, Elbasan and Sarandë: which lines are active, which have a timetable and which are not yet running.'), body, active: 'cities', crumbs: [['Kryefaqja', '/'], ['Qytete të tjera']],
    jsonld: [{ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: [
      { '@type': 'Question', name: tx('Cilat qytete shqiptare kanë transport urban me autobus?', 'Which Albanian cities have urban bus service?'), acceptedAnswer: { '@type': 'Answer', text: tx('Përveç Tiranës, transport urban me autobus ka në Vlorë, Korçë, Shkodër, Divjakë dhe Elbasan; në Sarandë ka vetëm pak linja dhe janë kërkuar 2 të reja.', 'Besides Tirana, urban bus service exists in Vlorë, Korçë, Shkodër, Divjakë and Elbasan; Sarandë has only a few lines and 2 new ones were requested.') } },
      { '@type': 'Question', name: tx('Cilat qytete kanë orar publik për autobusët urbanë?', 'Which cities publish a timetable for urban buses?'), acceptedAnswer: { '@type': 'Answer', text: tx('Vetëm Vlora ka një feed orari jo-zyrtar, për 1 nga 6 linjat. Në qytetet e tjera nuk ka orar publik; vetëm Tirana publikon feed zyrtar GTFS.', 'Only Vlorë has an unofficial timetable feed, for 1 of its 6 lines. Other cities have no public timetable; only Tirana publishes an official GTFS feed.') } },
      { '@type': 'Question', name: tx('Kur do të shtohen këto linja në aplikacion?', 'When will these lines be added to the app?'), acceptedAnswer: { '@type': 'Answer', text: tx('Integrohen së shpejti në aplikacionin Udhëto Shqip, sapo të ketë të dhëna orari të besueshme.', 'They are coming soon to the Udhëto Shqip app, as soon as reliable timetable data is available.') } },
    ] }, { '@context': 'https://schema.org', '@type': 'ItemList', name: tx('Linjat e qyteteve të tjera', 'Bus lines in other Albanian cities'), itemListElement: otherCities.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name })) }] });
}

function airportPage() {
  const cards = airport.map((l) => `<div class="card">
    <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap"><span class="chip" style="--c:#e63946;--tc:#fff">${esc(l.shortName)}</span><h3 style="margin:0">${esc(l.longName)}</h3></div>
    <div class="facts"><div class="fact"><div class="k">${T('Çmimi', 'Price')}</div><div class="v">${l.priceLek} L · €${l.priceEur}</div></div><div class="fact"><div class="k">${T('Frekuenca', 'Frequency')}</div><div class="v" style="font-size:1rem">${T(esc(l.frequencyAl), esc(l.frequency))}</div></div></div>
    <p style="margin-top:14px">${T(esc(l.notesAl), esc(l.notes))}</p>
    <p class="map-cap">${T('Operatori', 'Operator')}: ${esc(l.operator)}${l.contactPhone ? ` · ${esc(l.contactPhone)}` : ''}</p></div>`).join('');
  const body = `
<section class="page-hero"><div class="wrap"><h1>${T('Aeroporti Rinas: si të shkosh me autobus', 'Rinas Airport: how to get there by bus')}</h1>
<p class="lead">${T('Autobusët nga/për në Aeroportin Nënë Tereza (Rinas) nga qendra e Tiranës dhe nga Terminali i Jugut dhe Veriut.', 'Buses to and from Tirana Nënë Tereza (Rinas) Airport from the city centre and the South & North terminal.')}</p></div></section>
<div class="wrap page"><div class="grid c2">${cards}</div>
<div class="note warn">${T('Çmimet dhe oraret janë ato të njohura nga operatori në kohën e publikimit; verifikojini para udhëtimit.', 'Prices and times are as known from the operator at publication time; verify before you travel.')}</div>
<p><a class="btn btn-ghost btn-sm" href="${OSM(41.417253, 19.713892)}" target="_blank" rel="noopener">${T('Aeroporti në hartë', 'Airport on the map')}</a></p></div>${ctaBand('Linjat e aeroportit në aplikacion', 'Airport lines in the app')}`;
  return layout({ route: ['airport'], title: tx('Aeroporti Rinas — autobus nga Tirana', 'Tirana Airport (Rinas) bus — how to get there'), desc: tx('Si të shkoni me autobus në Aeroportin Nënë Tereza (Rinas): linjat GT 8260 dhe GT 8262, çmimet dhe orari.', 'How to get to Tirana Nënë Tereza (Rinas) Airport by bus: lines GT 8260 and GT 8262, prices and timetable.'), body, crumbs: [['Kryefaqja', '/'], ['Aeroporti']] });
}

const CAT = { history: ['Histori', 'History'], culture: ['Kulturë', 'Culture'], nature: ['Natyrë', 'Nature'], market: ['Treg', 'Market'] };
function touristPage() {
  const body = `
<section class="page-hero"><div class="wrap"><h1>${T('Tirana me autobus urban: udhëzues për turistët', 'Tirana by city bus: a visitor guide')}</h1>
<p class="lead">${T('Vendet kryesore të qytetit dhe linjat që të çojnë atje — pa pasur nevojë për makinë.', 'The city\'s main sights and the bus lines that get you there — no car needed.')}</p></div></section>
<div class="wrap page">
  <h2>${T('Itinerare turistike', 'Tourist itineraries')}</h2>
  <div class="grid auto">${tourist.map((s) => `<div class="card"><span class="pill brand">${T(...CAT[s.category])}</span><h3 style="margin-top:12px">${esc(tx(s.nameAl, s.nameEn))}${s.nameEn !== s.nameAl ? `<br><small style="font-weight:600;color:var(--text-muted)">${esc(tx(s.nameEn, s.nameAl))}</small>` : ''}</h3>
    <p>${T(esc(s.desc.sq), esc(s.desc.en))}</p>
    <p class="map-cap" style="margin-top:12px">${T('Linjat', 'Lines')}: ${s.busLines.map((b) => { const r = lineBySlug.get(fold(b)); return r ? chip(r) : `<span class="pill">${esc(b)}</span>`; }).join(' ')}<br>${T('Stacioni', 'Stop')}: ${esc(s.stopAl)}</p></div>`).join('')}</div>
  <h2>${T('Më tej se qyteti', 'Beyond the city')}</h2>
  <div class="grid c3">
    <a class="card" href="{{airport}}"><div class="icon" style="--ic:#e63946">${icon('plane')}</div><h3>${T('Aeroporti', 'Airport')}</h3><p>${T('Autobus nga qendra për në Rinas.', 'Bus from the centre to Rinas.')}</p></a>
    <a class="card" href="{{ic}}"><div class="icon" style="--ic:#14a3a3">${icon('bus')}</div><h3>${T('Qytete të tjera', 'Other cities')}</h3><p>${T('Durrës, Vlorë, Shkodër, Sarandë dhe më shumë.', 'Durrës, Vlorë, Shkodër, Sarandë and more.')}</p></a>
    <a class="card" href="{{terminals}}"><div class="icon" style="--ic:#8b5cf6">${icon('pin')}</div><h3>${T('Terminalet', 'Terminals')}</h3><p>${T('Nga cili terminal niset çdo linjë.', 'Which terminal each route leaves from.')}</p></a>
  </div>
</div>${ctaBand('Udhëtoni pa u humbur', 'Travel without getting lost')}`;
  return layout({ route: ['visitors'], title: tx('Tirana me autobus — udhëzues për turistët', 'Public transport in Albania — a visitor guide to Tirana by bus'), desc: tx('Vendet kryesore të Tiranës dhe linjat e autobusëve urbanë që të çojnë atje, plus aeroporti dhe terminalet.', 'Tirana\'s main sights and the city bus lines that get you there, plus the airport and terminals.'), body, active: 'visitors', crumbs: [['Kryefaqja', '/'], ['Turistët']] });
}

// ---- Data / FAQ / legacy -------------------------------------------------------
function dataPage() {
  const body = `
<section class="page-hero"><div class="wrap"><h1>${T('Të dhënat & burimet', 'Data & sources')}</h1>
<p class="lead">${T('Çfarë është zyrtare, çfarë është e përllogaritur dhe çfarë duhet verifikuar.', 'What is official, what is estimated and what needs verifying.')}</p></div></section>
<div class="wrap page">
  <h2>${T('Linjat, stacionet dhe oraret urbane (Tiranë)', 'Urban lines, stops and timetables (Tirana)')}</h2>
  <p>${T(`Burimi: feed-i publik GTFS i Bashkisë Tiranë (<a href="https://pt.tirana.al/gtfs/gtfs.zip">pt.tirana.al/gtfs/gtfs.zip</a>), publikuar nga ${esc(feedInfo.feed_publisher_name)}. Versioni ${esc(feedInfo.feed_version)}, i vlefshëm ${fmtDate(feedInfo.feed_start_date)} – ${fmtDate(feedInfo.feed_end_date)}. Faqja zyrtare: <a href="${esc(feedInfo.feed_publisher_url)}" rel="noopener">${esc(feedInfo.feed_publisher_url.replace('https://', ''))}</a>.`, `Source: the Municipality of Tirana's public GTFS feed (<a href="https://pt.tirana.al/gtfs/gtfs.zip">pt.tirana.al/gtfs/gtfs.zip</a>), published by ${esc(feedInfo.feed_publisher_name)}. Version ${esc(feedInfo.feed_version)}, valid ${fmtDate(feedInfo.feed_start_date)} – ${fmtDate(feedInfo.feed_end_date)}. Official portal: <a href="${esc(feedInfo.feed_publisher_url)}" rel="noopener">${esc(feedInfo.feed_publisher_url.replace('https://', ''))}</a>.`)}</p>
  <div class="note">${T(`<strong>Licenca:</strong> ${esc(feedInfo.license)} (<a href="https://creativecommons.org/licenses/by-sa/4.0/deed.sq" rel="noopener">tekst</a>). Atribuimi: “${esc(feedInfo.license_attribution_text)}”. Faqet e këtij sajti që nxjerrin linja, stacione dhe orare janë të derivuara nga këto të dhëna dhe ndahen me të njëjtën licencë.`, `<strong>License:</strong> ${esc(feedInfo.license)} (<a href="https://creativecommons.org/licenses/by-sa/4.0/" rel="noopener">text</a>). Attribution: “${esc(feedInfo.license_attribution_text)}”. Pages on this site that present lines, stops and timetables are derived from this data and shared under the same license.`)}</div>
  <h2>${T('Pozicionet e autobusëve', 'Bus positions')}</h2>
  <p>${T('Bashkia Tiranë e shënon GTFS-Realtime si “publike së shpejti” dhe nuk ka publikuar ende një endpoint publik. Deri atëherë, pozicionet e autobusëve në aplikacion janë <strong>të përllogaritura</strong> nga oraret dhe itineraret zyrtare — jo GPS real. Aplikacioni është i përgatitur t\'i përdorë të dhënat zyrtare live sapo të publikohen.', 'The Municipality lists GTFS-Realtime as “coming soon” and has not yet published a public endpoint. Until then, bus positions in the app are <strong>estimated</strong> from the official timetable and routes — not real GPS. The app is prepared to use the official live data as soon as it is published.')}</p>
  <h2>${T('Linjat ndërqytetëse dhe ndërkombëtare', 'Intercity and international routes')}</h2>
  <p>${T('Të dhënat janë mbledhur nga burime publike, përfshirë <a href="https://etransport.al" rel="noopener">etransport.al</a>, Gjirafa Travel, TLA Tirana, Adventure Albania dhe të tjera. Oraret janë të përafërta dhe mund të ndryshojnë; verifikojini në terminal. Nuk jemi operator transporti dhe nuk shesim bileta.', 'Data is compiled from public sources, including <a href="https://etransport.al" rel="noopener">etransport.al</a>, Gjirafa Travel, TLA Tirana, Adventure Albania and others. Times are approximate and may change; verify at the terminal. We are not a transport operator and do not sell tickets.')}</p>
  <h2>${T('Hartat', 'Maps')}</h2>
  <p>${T('Hartat në këtë sajt janë vizatime skematike të gjeneruara nga itineraret GTFS. Lidhjet “OpenStreetMap” dërgojnë te © kontribuesit e OpenStreetMap.', 'Maps on this site are schematic drawings generated from GTFS routes. “OpenStreetMap” links go to © OpenStreetMap contributors.')}</p>
  <h2>${T('Pavarësia', 'Independence')}</h2>
  <p>${T('Udhëto Shqip është projekt i pavarur dhe nuk është shërbim zyrtar i Bashkisë Tiranë. Gabime? Na shkruani te <a href="{{support}}">Mbështetja</a>.', 'Udhëto Shqip is an independent project and not an official Municipality of Tirana service. Found a mistake? Tell us via <a href="{{support}}">Support</a>.')}</p>
</div>`;
  return layout({ route: ['data'], title: tx('Të dhënat & burimet — GTFS, licenca, atribuimi', 'Data & sources — GTFS, license, attribution'), desc: tx('Nga vijnë të dhënat e Udhëto Shqip: feed-i GTFS i Bashkisë Tiranë (CC BY-SA 4.0), pozicionet e përllogaritura dhe linjat ndërqytetëse.', 'Where Udhëto Shqip data comes from: the Municipality of Tirana GTFS feed (CC BY-SA 4.0), estimated bus positions and intercity routes.'), body, crumbs: [['Kryefaqja', '/'], ['Të dhënat']] });
}

const FAQS = JSON.parse(fs.readFileSync(path.join(ROOT, 'content', 'faq.json'), 'utf8'));
function faqPage() {
  const plain = (s) => s.replace(/<[^>]+>/g, '');
  const body = `
<section class="page-hero"><div class="wrap"><h1>${T('Pyetje të shpeshta', 'Frequently asked questions')}</h1></div></section>
<div class="wrap page" style="max-width:860px">${FAQS.map(([qs, qe, as, ae]) => `<details class="faq"><summary>${T(qs, qe)}</summary><div class="ans">${T(as, ae, 'div')}</div></details>`).join('')}
<p style="margin-top:28px">${T('Nuk gjetët përgjigjen? <a href="{{support}}">Na shkruani</a>.', 'Did not find the answer? <a href="{{support}}">Get in touch</a>.')}</p></div>`;
  return layout({
    route: ['faq'], title: tx('Pyetje të shpeshta', 'Frequently asked questions'), desc: tx('Pyetje të shpeshta për Udhëto Shqip: offline, pozicionet e autobusëve, burimet e të dhënave, bileta.', 'Frequently asked questions about Udhëto Shqip: offline use, bus positions, data sources and tickets.'), body, crumbs: [['Kryefaqja', '/'], ['FAQ']],
    jsonld: [{ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: FAQS.map(([qs, qe, as, ae]) => ({ '@type': 'Question', name: tx(qs, qe), acceptedAnswer: { '@type': 'Answer', text: plain(tx(as, ae)) } })) }],
  });
}

/** The privacy/support fragments contain both languages (lang="sq"/lang="en" blocks); keep only the current one. */
function pickLang(html) {
  const drop = LANG === 'en' ? 'sq' : 'en';
  return html
    .replace(new RegExp(`<section lang="${drop}">[\\s\\S]*?</section>`, 'g'), '')
    .replace(new RegExp(`<(h1|h2|p|div) lang="${drop}"[^>]*>[\\s\\S]*?</\\1>`, 'g'), '')
    .replace(new RegExp(` lang="${LANG}"`, 'g'), '');
}
function legacyPage(name, key, titles, descs) {
  const frag = pickLang(fs.readFileSync(path.join(ROOT, 'content', `${name}.frag.html`), 'utf8'));
  return layout({ route: [key], title: tx(titles[0], titles[1]), desc: tx(descs[0], descs[1]), body: frag.replace(/<main class="doc">/, '<div class="doc">').replace(/<\/main>\s*$/, '</div>'), crumbs: null });
}

function notFound() {
  const body = `<section class="block"><div class="wrap" style="text-align:center"><h1 class="section-title">404</h1>
<p class="section-sub" style="margin:14px auto">${T('Kjo faqe nuk u gjet. Provoni të kërkoni një linjë ose stacion.', 'This page was not found. Try searching for a line or a stop.')}</p>
<div style="display:flex;justify-content:center;margin-top:24px">${searchBox('light')}</div>
<p style="margin-top:28px"><a class="btn btn-primary" href="{{home}}">${T('Kryefaqja', 'Home')}</a></p></div></section>`;
  return layout({ route: ['home'], title: tx('Faqja nuk u gjet', 'Page not found'), desc: tx('Faqja nuk u gjet.', 'Page not found.'), body, noindex: true });
}

// ---------------------------------------------------------------------------
// 6. Emit everything (once per language)
// ---------------------------------------------------------------------------
// Remove previously generated output so removed stops/routes (and the old flat URLs) do not linger.
for (const dir of ['linjat', 'stacionet', 'ndercytetese', 'nderkombetare', 'urbanet-tirane', 'transport-nderqytetes', 'transport-nderkombetar', 'terminalet', 'en']) {
  fs.rmSync(path.join(ROOT, dir), { recursive: true, force: true });
}
for (const f of ['aeroporti.html', 'te-dhenat.html', 'qytetet.html', 'turistet.html', 'transport-aeroporti.html', 'burimet-e-te-dhenat.html', 'faq.html', 'privacy.html', 'support.html']) {
  fs.rmSync(path.join(ROOT, f), { force: true });
}
fs.rmSync(path.join(ROOT, 'assets', 'search-index.json'), { force: true });

const PRIVACY = { titles: ['Politika e Privatësisë', 'Privacy Policy'], descs: ['Udhëto Shqip mbledh sa më pak të dhëna të jetë e mundur. Ja saktësisht çfarë, dhe pse.', 'Udhëto Shqip collects as little data as possible. Here is exactly what, and why.'] };
const SUPPORT = { titles: ['Mbështetje', 'Support'], descs: ['Pyetje, gabime ose sugjerime për Udhëto Shqip — na shkruani.', 'Questions, bugs or suggestions for Udhëto Shqip — get in touch.'] };

for (const lang of LANGS) {
  LANG = lang;
  emit(['home'], homePage());
  emit(['urban'], urbanPage(), { index: true });
  emit(['lines'], linesIndex(), { index: true });
  for (const r of routes) emit(['line', r.slug], linePage(r));
  emit(['stops'], stopsIndex(), { index: true });
  for (const g of groupList) emit(['stop', g.slug], stopPage(g));
  emit(['ic'], icIndex(), { index: true });
  for (const r of icRoutes) emit(['icRoute', r.slug], routePage(r, 'ic'));
  emit(['intl'], intlIndex(), { index: true });
  for (const r of intlRoutes) emit(['intlRoute', r.slug], routePage(r, 'intl'));
  emit(['terminals'], terminalsIndex(), { index: true });
  for (const t of terminals) emit(['terminal', t.slug], terminalPage(t));
  emit(['airport'], airportPage());
  emit(['visitors'], touristPage());
  emit(['cities'], citiesPage());
  emit(['data'], dataPage());
  emit(['faq'], faqPage());
  emit(['privacy'], legacyPage('privacy', 'privacy', PRIVACY.titles, PRIVACY.descs));
  emit(['support'], legacyPage('support', 'support', SUPPORT.titles, SUPPORT.descs));

  // search index for this language: [type, name, sub, url, color, textColor]
  const index = [
    ...routes.map((r) => ['line', r.short, r.long, R('line', r.slug), r.color, r.tc]),
    ...groupList.map((g) => ['stop', g.name, [...new Set(g.serving.map((x) => x.route.short))].join(', '), R('stop', g.slug)]),
    ...icRoutes.map((r) => ['ic', `${r.origin} – ${r.destination}`, `${r.distanceKm} km`, R('icRoute', r.slug)]),
    ...intlRoutes.map((r) => ['intl', `${r.origin} – ${r.destination}`, r.country, R('intlRoute', r.slug)]),
    ...terminals.map((t) => ['term', tx(t.nameAl, t.name), t.address, R('terminal', t.slug)]),
  ];
  fs.writeFileSync(path.join(ROOT, 'assets', `search-index.${lang}.json`), JSON.stringify(index));
}
// 404 (single, Albanian, noindex — Vercel serves /404.html for every language)
LANG = 'sq';
fs.writeFileSync(path.join(ROOT, '404.html'), notFound());

// ---------------------------------------------------------------------------
// 7. Sitemap (hreflang alternates, real lastmod), llms.txt, robots.txt
// ---------------------------------------------------------------------------
function gitDate(rel) {
  try {
    if (execFileSync('git', ['status', '--porcelain', '--', rel], { cwd: ROOT, encoding: 'utf8' }).trim()) return TODAY; // edited, not yet committed
    const d = execFileSync('git', ['log', '-1', '--format=%cs', '--', rel], { cwd: ROOT, encoding: 'utf8' }).trim();
    return d || null;
  } catch { return null; }
}
const maxDate = (...ds) => ds.filter(Boolean).sort().slice(-1)[0] || TODAY;
const feedDate = /^\d{4}-\d{2}-\d{2}$/.test(feedInfo.feed_version) ? feedInfo.feed_version : maxDate(gitDate('data/gtfs'));
const D = {
  ic: gitDate('data/intercity.json'), intl: gitDate('data/international.json'), airport: gitDate('data/airport.json'),
  tourist: gitDate('data/tourist.json'), cities: gitDate('data/other-cities.json'), faq: gitDate('content/faq.json'),
  privacy: gitDate('content/privacy.frag.html'), support: gitDate('content/support.frag.html'),
};
const lastmodOf = (key) => {
  switch (key) {
    case 'line': case 'lines': case 'stop': case 'stops': case 'urban': return feedDate;
    case 'ic': case 'icRoute': return maxDate(D.ic);
    case 'intl': case 'intlRoute': return maxDate(D.intl);
    case 'terminal': case 'terminals': return maxDate(D.ic, D.intl);
    case 'airport': return maxDate(D.airport);
    case 'visitors': return maxDate(D.tourist, feedDate);
    case 'cities': return maxDate(D.cities);
    case 'faq': return maxDate(D.faq);
    case 'privacy': return maxDate(D.privacy);
    case 'support': return maxDate(D.support);
    case 'data': return maxDate(feedDate, D.ic, D.intl);
    default: return maxDate(feedDate, D.ic, D.intl, D.airport, D.tourist, D.cities); // home
  }
};
const prio = (e) => (e.key === 'home' ? '1.0' : ['urban', 'lines', 'stops', 'ic', 'intl'].includes(e.key) ? '0.9' : e.slug ? '0.6' : '0.7');
const absUrl = (p) => SITE + (p === '/' ? '/' : p);
const unique = new Map();
for (const e of written) unique.set(`${e.key}|${e.slug || ''}|${e.lang}`, e);
const sitemapEntries = [...unique.values()].map((e) => {
  const alts = LANGS.map((l) => `<xhtml:link rel="alternate" hreflang="${l}" href="${absUrl(routeIn(l, e.key, e.slug))}"/>`);
  alts.push(`<xhtml:link rel="alternate" hreflang="x-default" href="${absUrl(routeIn('sq', e.key, e.slug))}"/>`);
  return `  <url><loc>${absUrl(e.path)}</loc><lastmod>${lastmodOf(e.key)}</lastmod>${alts.join('')}<priority>${prio(e)}</priority></url>`;
});
fs.writeFileSync(path.join(ROOT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${sitemapEntries.join('\n')}
</urlset>
`);

const L = (lang, key, slugPart) => SITE + routeIn(lang, key, slugPart);
fs.writeFileSync(path.join(ROOT, 'llms.txt'), `# ${NAME}

> Aplikacion falas për transportin publik në Shqipëri: linjat urbane të Tiranës (orare zyrtare GTFS të Bashkisë Tiranë, CC BY-SA 4.0), autobusë ndërqytetës dhe ndërkombëtarë, stacione, terminale dhe aeroporti Rinas. Projekt i pavarur, jo zyrtar i Bashkisë. / Free app for public transport in Albania: Tirana urban bus lines, intercity and international routes, stops, terminals and Rinas airport. Independent project, not an official Municipality service.

## Fakte kryesore / Key facts
- ${routes.length} linja urbane, ${groups.size} stacione, ${icRoutes.length} linja ndërqytetëse, ${intlRoutes.length} linja ndërkombëtare. / ${routes.length} urban lines, ${groups.size} stops, ${icRoutes.length} intercity routes, ${intlRoutes.length} international routes.
- Oraret urbane: feed GTFS i Bashkisë Tiranë, versioni ${feedInfo.feed_version}, i vlefshëm deri më ${fmtDate(feedInfo.feed_end_date)}. / Urban timetables: Municipality of Tirana GTFS feed, version ${feedInfo.feed_version}, valid until ${fmtDate(feedInfo.feed_end_date)}.
- Pozicionet e autobusëve janë të përllogaritura nga oraret (GTFS-Realtime ende i papublikuar nga Bashkia). / Bus positions are estimated from timetables (GTFS-Realtime not yet published by the Municipality).
- Oraret ndërqytetëse/ndërkombëtare janë të përafërta; verifikohen në terminal. / Intercity and international times are approximate; verify at the terminal.
- Android: ${PLAY} · iOS: ${APPSTORE}

## Shqip
- [Urbanët në Tiranë](${L('sq', 'urban')}): përmbledhje e rrjetit urban
- [Linjat urbane](${L('sq', 'lines')}): të gjitha linjat e Tiranës me itinerar dhe orar
- [Stacionet](${L('sq', 'stops')}): stacionet urbane dhe linjat që i shërbejnë
- [Ndërqytetëse](${L('sq', 'ic')}): linjat ndërqytetëse me çmime dhe operatorë
- [Ndërkombëtare](${L('sq', 'intl')}): linjat drejt ${new Set(intlRoutes.map((r) => r.country)).size} vendeve
- [Terminalet](${L('sq', 'terminals')}): adresat dhe linjat për çdo terminal
- [Aeroporti Rinas](${L('sq', 'airport')}): autobus GT 8260 dhe GT 8262
- [Qytete të tjera](${L('sq', 'cities')}): Vlorë, Korçë, Shkodër, Divjakë, Elbasan, Sarandë
- [Pyetje të shpeshta](${L('sq', 'faq')})
- [Të dhënat & burimet](${L('sq', 'data')}): burimet, licenca dhe saktësia

## English
- [Tirana city buses](${L('en', 'urban')}): overview of the urban network
- [Tirana bus routes](${L('en', 'lines')}): every Tirana line with route and timetable
- [Tirana bus stops](${L('en', 'stops')}): urban stops and the lines serving them
- [Intercity buses](${L('en', 'ic')}): intercity routes with prices and operators
- [International buses](${L('en', 'intl')}): routes to ${new Set(intlRoutes.map((r) => r.country)).size} countries
- [Bus terminals](${L('en', 'terminals')}): addresses and routes for each terminal
- [Airport transport](${L('en', 'airport')}): buses GT 8260 and GT 8262
- [Other cities](${L('en', 'cities')}): Vlorë, Korçë, Shkodër, Divjakë, Elbasan, Sarandë
- [FAQ](${L('en', 'faq')})
- [Data & sources](${L('en', 'data')}): sources, license and accuracy
`);

fs.writeFileSync(path.join(ROOT, 'robots.txt'), `# Public pages are open to all crawlers, including search and answer engines.
User-agent: *
Allow: /
Disallow: /admin/
Disallow: /api/

# Named search/answer crawlers are listed explicitly. A named group replaces the * group,
# so the private-route rules are repeated here.
User-agent: OAI-SearchBot
User-agent: Googlebot
User-agent: Bingbot
Allow: /
Disallow: /admin/
Disallow: /api/

# GPTBot (AI training) is independent of ChatGPT Search (OAI-SearchBot) and follows the * rules above.
# To opt out of training without affecting search visibility, add:
#   User-agent: GPTBot
#   Disallow: /

Sitemap: ${SITE}/sitemap.xml
`);

console.log(`Built ${written.length} pages (${LANGS.length} languages; ${routes.length} lines, ${groupList.length} stops, ${icRoutes.length} intercity, ${intlRoutes.length} international, ${terminals.length} terminals).`);
