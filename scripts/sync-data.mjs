// Refreshes the data the site is generated from:
//   1. the official Tirana GTFS feed  -> data/gtfs/*.txt
//   2. app constants (intercity, international, tourist spots, airport lines) -> data/*.json
//
// Usage:  node scripts/sync-data.mjs            (APP_DIR defaults to ../transit/tirana-transit)
//         node scripts/sync-data.mjs --gtfs-only  (only the GTFS feed; used by the weekly CI job)
//         APP_DIR=/path/to/app node scripts/sync-data.mjs
// Then:   node scripts/build.mjs
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');
const APP_DIR = process.env.APP_DIR || path.resolve(ROOT, '../transit/tirana-transit');
const GTFS_URL = process.env.GTFS_URL || 'https://pt.tirana.al/gtfs/gtfs.zip';

fs.mkdirSync(path.join(DATA, 'gtfs'), { recursive: true });

// ---- 1. GTFS ---------------------------------------------------------------
const zipPath = path.join(DATA, 'gtfs.zip');
const res = await fetch(GTFS_URL);
if (!res.ok) throw new Error(`GTFS download failed: HTTP ${res.status}`);
fs.writeFileSync(zipPath, Buffer.from(await res.arrayBuffer()));
// bsdtar (Windows 10+, macOS) and GNU tar both read zip via -xf on modern systems; fall back to unzip.
try {
  execFileSync('tar', ['-xf', zipPath, '-C', path.join(DATA, 'gtfs')]);
} catch {
  execFileSync('unzip', ['-oq', zipPath, '-d', path.join(DATA, 'gtfs')]);
}
fs.rmSync(zipPath);
console.log('GTFS extracted ->', path.join(DATA, 'gtfs'));
if (process.argv.includes('--gtfs-only')) {
  console.log('--gtfs-only: skipping the app constants.');
  process.exit(0);
}

// ---- 2. App constants ------------------------------------------------------
async function loadTs(file, { stubColors = false } = {}) {
  let src = fs.readFileSync(path.join(APP_DIR, 'constants', file), 'utf8');
  if (stubColors) {
    src = src.replace(/^import .*Colors.*$/m, '');
    src = "const LineColors: Record<string, string> = new Proxy({}, { get: () => '#e63946' }) as any;\n" + src;
  }
  const tmp = path.join(DATA, `_tmp_${file.replace(/\.ts$/, '')}.mts`);
  fs.writeFileSync(tmp, src);
  try {
    return await import(pathToFileURL(tmp).href);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

const ic = await loadTs('intercityRoutes.ts');
const intl = await loadTs('internationalRoutes.ts');
const tour = await loadTs('touristSpots.ts');
const lines = await loadTs('lines.ts', { stubColors: true });

const write = (name, value) =>
  fs.writeFileSync(path.join(DATA, name), JSON.stringify(value, null, 1) + '\n');

write('intercity.json', { routes: ic.INTERCITY_ROUTES, terminals: ic.INTERCITY_TERMINALS });
write('international.json', { routes: intl.INTERNATIONAL_ROUTES, terminals: intl.INTERNATIONAL_TERMINALS });
write('tourist.json', tour.TOURIST_SPOTS.map(({ id, nameAl, nameEn, category, busLines, stopAl, desc }) => ({
  id, nameAl, nameEn, category, busLines, stopAl, desc: { sq: desc.sq, en: desc.en },
})));
write('airport.json', lines.LINES.filter((l) => l.operator === 'LUNA Travel').map(({ color, ...rest }) => rest));
console.log('App data written ->', DATA);
