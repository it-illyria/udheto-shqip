# Udhëto Shqip — website

Static marketing site: landing page, privacy policy, support/FAQ. Plain HTML/CSS/JS, no build step. Plus two small Vercel serverless functions for the QR download redirect and its analytics.

## Pages

- `index.html` — landing page (hero, features, stats)
- `privacy.html` — privacy policy for Udhëto Shqip (sq/en). Kept in sync by hand with `docs/privacy.html` in the `tirana-transit` app repo — there's no shared source, so re-copy on edits
- `support.html` — support contact + FAQ
- `404.html` — custom not-found page (Vercel/Netlify both serve this automatically for unmatched routes on a static site)
- `robots.txt`, `sitemap.xml` — basic SEO/crawling config
- `assets/site.webmanifest` — lets the site be "added to home screen"

## QR download redirect + analytics (Vercel only)

The printed QR sticker (`scripts/generate_qr.py`) points at `/get`, which is rewritten (see `vercel.json`) to the serverless function `api/get.js`. It detects Android vs iPhone from the user-agent and 302-redirects straight to the right store; anything else gets a manual-pick fallback page. Every hit is logged (best-effort, never blocks the redirect) to Redis via `@upstash/redis`: total count, campaign, device, country, day, and a rolling list of the last 500 scans.

Different QR codes for different placements (bus stops, stations, the airport, a specific bus) can all point at the same `/get` URL with a `?campaign=` query param, e.g. `/get?campaign=tirana_bus_001`. No param defaults to `campaign=sticker` (the printed sticker's URL is unchanged).

View the numbers at `/admin/analytics` (not indexed, gated by an admin key you set yourself — see setup below).

### One-time setup (in the Vercel dashboard)

1. **Storage → Marketplace Database Providers → Redis** (Upstash) and connect it to this project. Vercel's old built-in "KV" product is deprecated — this Marketplace Redis integration is the replacement, and wires up the env vars automatically (either `KV_REST_API_URL`/`KV_REST_API_TOKEN` or `UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN` depending on how the integration names them — `api/get.js` and `api/admin/stats.js` check both).
2. **Settings → Environment Variables** → add `ADMIN_KEY` with a long random value. This is the passcode `/admin/analytics` asks for.
3. Redeploy so the functions pick up the new env vars.

Local preview via `npm run dev` (`serve`) is static-only and won't run `/get` or `/admin/analytics` — use `npx vercel dev` instead if you need to test those locally, with the same env vars pulled via `vercel env pull`.

**Note:** this is scan-level analytics (device type, country, campaign, timestamp) with no cookies, accounts, or IP storage — but it's still data collection that isn't currently mentioned in `privacy.html`. Worth a line in the privacy policy if you want the site's "no trackers" claim to stay accurate; this endpoint doesn't touch the main site or app, only the physical QR sticker's redirect.

Udhëto Shqip's policy stays at the top-level `privacy.html` (that URL is already registered in Play Console — don't move it).

Language is toggled client-side (`assets/lang.js`) via an `SQ`/`EN` switch in the header; choice persists in `localStorage`. No routing framework, no server.

Security headers are set via `vercel.json` (Vercel) and `_headers` (Netlify) — both define the same policy, pick whichever matches your host.

## Local preview

```bash
npm run dev
# or
python -m http.server 8080
```

## Deploy (Vercel)

```bash
npx vercel
```

Or connect this repo in the Vercel dashboard — no build command needed (static output), root directory is `.`.

## Deploy (Netlify)

Set **Base directory** to `.`, **Publish directory** to `.`, build command empty.

**Note:** `/get` and `/admin/analytics` only work on Vercel (they're Vercel serverless functions backed by Vercel KV — see below). On Netlify, `/get` currently 404s; the printed QR sticker needs the Vercel deployment to work.

## Before going live

- [x] Canonical/OG/sitemap URLs point at `udheto-shqip.vercel.app`. If you later move to a custom domain, find-and-replace it across `index.html`, `privacy.html`, `support.html`, `robots.txt`, `sitemap.xml`, and this file
- [ ] Put the final domain into Play Console → Store listing → "App website"
- [x] The Google Play badge on the landing page links to `https://play.google.com/store/apps/details?id=com.lika_inc.udheto_shqip` — app is published, link verified live
- [ ] Once the `tirana-transit` app's `docs/privacy.html` is edited, mirror the change into `privacy.html` here (there's no shared source — both copies must be kept in sync by hand)
- [ ] No real favicon `.ico`/multi-size icon set — currently reusing the 512×512 PNG directly via `<link rel="icon">`, which modern browsers support fine, but run it through a favicon generator (e.g. realfavicongenerator.net) later for older-browser/OS polish
- [ ] No analytics wired up — add a privacy-respecting option (Plausible, Umami) if you want visit numbers
- [ ] Landing page has no actual in-app screenshots yet — swap the feature graphic section for a screenshot strip once `docs/SCREENSHOTS.md` captures exist
- [ ] No CI yet beyond the HTML/link check in `.github/workflows/check.yml` — consider adding a Lighthouse budget check once the real domain is live
