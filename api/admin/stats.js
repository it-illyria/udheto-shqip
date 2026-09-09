const { Redis } = require("@upstash/redis");

const redis = new Redis({
  url: process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL,
  token: process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN,
});

function unauthorized(res) {
  res.writeHead(401, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ error: "unauthorized" }));
}

module.exports = async (req, res) => {
  const url = new URL(req.url, "http://placeholder");
  const key = url.searchParams.get("key");

  if (!process.env.ADMIN_KEY || key !== process.env.ADMIN_KEY) {
    return unauthorized(res);
  }

  try {
    const [total, campaigns, countries, android, ios, other] = await Promise.all([
      redis.get("scans:total"),
      redis.smembers("scans:campaigns"),
      redis.smembers("scans:countries"),
      redis.get("scans:device:android"),
      redis.get("scans:device:ios"),
      redis.get("scans:device:other"),
    ]);

    const campaignCounts = await Promise.all(
      campaigns.map(async (c) => [c, (await redis.get(`scans:campaign:${c}`)) || 0])
    );
    const countryCounts = await Promise.all(
      countries.map(async (c) => [c, (await redis.get(`scans:country:${c}`)) || 0])
    );

    const recentRaw = await redis.lrange("scans:recent", 0, 49);
    const recent = recentRaw.map((r) => (typeof r === "string" ? JSON.parse(r) : r));

    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(
      JSON.stringify({
        total: total || 0,
        devices: { android: android || 0, ios: ios || 0, other: other || 0 },
        campaigns: campaignCounts.sort((a, b) => b[1] - a[1]),
        countries: countryCounts.sort((a, b) => b[1] - a[1]),
        recent,
      })
    );
  } catch (err) {
    console.error("stats fetch failed", err);
    res.writeHead(500, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "internal_error" }));
  }
};
