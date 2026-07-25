# Udhëto Shqip — website

Static marketing site: landing page, privacy policy, support/FAQ. Plain HTML/CSS/JS, no build step.

This repo also doubles as the privacy-policy hub for every app I ship to Google Play — see [Privacy policies for all apps](#privacy-policies-for-all-apps) below.

## Pages

- `index.html` — landing page (hero, features, stats)
- `privacy.html` — privacy policy for Udhëto Shqip (sq/en). Kept in sync by hand with `docs/privacy.html` in the `tirana-transit` app repo — there's no shared source, so re-copy on edits
- `privacy/index.html` — index page listing the privacy policy for every app
- `support.html` — support contact + FAQ
- `404.html` — custom not-found page (Vercel/Netlify both serve this automatically for unmatched routes on a static site)
- `robots.txt`, `sitemap.xml` — basic SEO/crawling config
- `assets/site.webmanifest` — lets the site be "added to home screen"

## Privacy policies for all apps

Each Play Store listing needs its own public privacy-policy URL, so this repo holds one page per app instead of scattering them across app repos.

- Udhëto Shqip's policy stays at the top-level `privacy.html` (that URL is already registered in Play Console — don't move it).
- Every **new** app gets its own file at `privacy/<app-slug>.html` (copy `privacy.html`'s structure: sq/en sections, `<meta>` tags, effective date, package ID).
- Add a row for it in `privacy/index.html`'s table.
- If the policy also lives in the app's own repo (as `docs/privacy.html` does for `tirana-transit`), there's no shared source — re-copy by hand on every edit.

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

## Before going live

- [x] Canonical/OG/sitemap URLs point at `udheto-shqip.vercel.app`. If you later move to a custom domain, find-and-replace it across `index.html`, `privacy.html`, `support.html`, `robots.txt`, `sitemap.xml`, and this file
- [ ] Put the final domain into Play Console → Store listing → "App website"
- [ ] The Google Play badge on the landing page links to `https://play.google.com/store/apps/details?id=com.jlika.albtransit`, which 404s until the app is actually published — fine to ship pre-launch, just don't forget to verify once live
- [ ] Once the `tirana-transit` app's `docs/privacy.html` is edited, mirror the change into `privacy.html` here (there's no shared source — both copies must be kept in sync by hand)
- [ ] No real favicon `.ico`/multi-size icon set — currently reusing the 512×512 PNG directly via `<link rel="icon">`, which modern browsers support fine, but run it through a favicon generator (e.g. realfavicongenerator.net) later for older-browser/OS polish
- [ ] No analytics wired up — add a privacy-respecting option (Plausible, Umami) if you want visit numbers
- [ ] Landing page has no actual in-app screenshots yet — swap the feature graphic section for a screenshot strip once `docs/SCREENSHOTS.md` captures exist
- [ ] No CI yet beyond the HTML/link check in `.github/workflows/check.yml` — consider adding a Lighthouse budget check once the real domain is live
