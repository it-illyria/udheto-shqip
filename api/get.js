const { Redis } = require("@upstash/redis");

const redis = new Redis({
  url: process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL,
  token: process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN,
});

const PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=com.lika_inc.udheto_shqip";
const APP_STORE_URL = "https://apps.apple.com/us/app/udh%C3%ABto-shqip/id6802132313";

function detectDevice(userAgent) {
  if (/android/i.test(userAgent)) return "android";
  if (/iphone|ipad|ipod/i.test(userAgent)) return "ios";
  return "other";
}

function sanitizeCampaign(raw) {
  if (!raw) return "sticker";
  return raw.toString().slice(0, 64).replace(/[^a-zA-Z0-9_-]/g, "") || "sticker";
}

async function logScan(campaign, device, country) {
  // Scan logging is best-effort: KV may not be configured yet (no env
  // vars until a KV store is connected in the Vercel dashboard), and a
  // logging failure must never block the redirect itself.
  try {
    const day = new Date().toISOString().slice(0, 10);
    await Promise.all([
      redis.incr("scans:total"),
      redis.incr(`scans:campaign:${campaign}`),
      redis.sadd("scans:campaigns", campaign),
      redis.incr(`scans:device:${device}`),
      redis.incr(`scans:country:${country}`),
      redis.sadd("scans:countries", country),
      redis.incr(`scans:day:${day}`),
      redis.lpush("scans:recent", JSON.stringify({ campaign, device, country, ts: Date.now() })),
    ]);
    await redis.ltrim("scans:recent", 0, 499);
  } catch (err) {
    console.error("scan logging failed", err);
  }
}

function fallbackPage() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Get Udhëto Shqip</title>
  <meta name="robots" content="noindex" />
  <style>
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      background: #0f172a;
      color: #f1f5f9;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      text-align: center;
      padding: 24px;
      box-sizing: border-box;
    }
    .card { max-width: 360px; }
    h1 { font-size: 1.4rem; margin-bottom: 0.5rem; }
    p { color: #94a3b8; margin-bottom: 1.5rem; }
    .btn {
      display: block;
      width: 100%;
      padding: 14px;
      margin: 10px 0;
      border-radius: 10px;
      background: #2563eb;
      color: #fff;
      text-decoration: none;
      font-weight: 600;
      box-sizing: border-box;
    }
    .btn.secondary { background: #1e293b; }
  </style>
</head>
<body>
  <div class="card">
    <h1>Udhëto Shqip</h1>
    <p>Choose your store to download the app.</p>
    <a class="btn" href="${PLAY_STORE_URL}">Get it on Google Play</a>
    <a class="btn secondary" href="${APP_STORE_URL}">Download on the App Store</a>
  </div>
</body>
</html>`;
}

module.exports = async (req, res) => {
  const url = new URL(req.url, "http://placeholder");
  const campaign = sanitizeCampaign(url.searchParams.get("campaign"));
  const userAgent = req.headers["user-agent"] || "";
  const country = req.headers["x-vercel-ip-country"] || "unknown";
  const device = detectDevice(userAgent);

  await logScan(campaign, device, country);

  if (device === "android") {
    res.writeHead(302, { Location: PLAY_STORE_URL });
    return res.end();
  }
  if (device === "ios") {
    res.writeHead(302, { Location: APP_STORE_URL });
    return res.end();
  }

  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(fallbackPage());
};
