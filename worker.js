const NWS_USER_AGENT = "CivicGridPulse/0.1.0 (https://github.com/TheMoonlightLabs/civicgrid-pulse)";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function jsonResponse(data, status = 200, cacheControl = "public, max-age=60") {
  const effectiveCache = status >= 400 || data?.ok === false ? "no-store" : cacheControl;
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": effectiveCache,
      ...CORS_HEADERS,
    },
  });
}

class BadRequestError extends Error {}

async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    if (!res.ok) {
      throw new Error(`Upstream API error: HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function sha256Hex(input) {
  const bytes = new TextEncoder().encode(typeof input === "string" ? input : JSON.stringify(input));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function computeGridStressRisk({ windGustsKmh = 0, windSpeedKmh = 0, precipMm = 0 }) {
  if (windGustsKmh >= 75 || windSpeedKmh >= 55 || precipMm >= 15) return "HIGH";
  if (windGustsKmh >= 45 || windSpeedKmh >= 35 || precipMm >= 5) return "MODERATE";
  return "LOW";
}

export function validateCoords(latRaw, lonRaw) {
  const lat = Number(latRaw ?? 47.6062);
  const lon = Number(lonRaw ?? -122.3321);
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    return { error: "Invalid lat: must be between -90 and 90" };
  }
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
    return { error: "Invalid lon: must be between -180 and 180" };
  }
  return { lat, lon };
}

export async function fetchNwsAlerts(stateRaw) {
  const state = (stateRaw || "").trim().toUpperCase();
  if (state && !/^[A-Z]{2}$/.test(state)) {
    throw new BadRequestError("Invalid state code: must be 2-letter US state/territory (e.g. WA, CA, TX)");
  }
  const url = state
    ? `https://api.weather.gov/alerts/active?area=${state}`
    : "https://api.weather.gov/alerts/active?status=actual&message_type=alert";

  const data = await fetchJsonWithTimeout(url, {
    headers: {
      "User-Agent": NWS_USER_AGENT,
      Accept: "application/geo+json",
    },
  });
  const features = Array.isArray(data.features) ? data.features.slice(0, 25) : [];
  const alerts = features.map((f) => {
    const p = f.properties || {};
    return {
      id: p.id || f.id || null,
      event: p.event || "Unknown",
      severity: p.severity || "Unknown",
      urgency: p.urgency || "Unknown",
      areaDesc: p.areaDesc || "",
      headline: p.headline || p.event || "",
      effective: p.effective || null,
      expires: p.expires || null,
    };
  });
  const payload = {
    source: "api.weather.gov",
    state: state || "US-ALL",
    count: alerts.length,
    fetched_at: new Date().toISOString(),
    alerts,
  };
  payload.proof_sha256 = await sha256Hex({ source: payload.source, state: payload.state, alerts });
  return payload;
}

export async function fetchOpenMeteo(lat, lon) {
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&current=temperature_2m,precipitation,wind_speed_10m,wind_gusts_10m,weather_code` +
    `&hourly=precipitation_probability,wind_gusts_10m&forecast_days=1`;

  const data = await fetchJsonWithTimeout(url, { headers: { Accept: "application/json" } });
  const cur = data.current || {};
  const gridStressRisk = computeGridStressRisk({
    windGustsKmh: cur.wind_gusts_10m ?? 0,
    windSpeedKmh: cur.wind_speed_10m ?? 0,
    precipMm: cur.precipitation ?? 0,
  });
  const payload = {
    source: "api.open-meteo.com",
    latitude: data.latitude ?? lat,
    longitude: data.longitude ?? lon,
    timezone: data.timezone || "UTC",
    fetched_at: new Date().toISOString(),
    current: {
      temperature_c: cur.temperature_2m ?? null,
      precipitation_mm: cur.precipitation ?? null,
      wind_speed_kmh: cur.wind_speed_10m ?? null,
      wind_gusts_kmh: cur.wind_gusts_10m ?? null,
      weather_code: cur.weather_code ?? null,
    },
    grid_stress_risk: gridStressRisk,
  };
  payload.proof_sha256 = await sha256Hex({
    source: payload.source,
    latitude: payload.latitude,
    longitude: payload.longitude,
    current: payload.current,
    grid_stress_risk: payload.grid_stress_risk,
  });
  return payload;
}

export async function fetchUsgsHazards(minMagRaw, limitRaw) {
  const minMag = Number(minMagRaw ?? 4.0);
  const limit = Math.min(Math.max(parseInt(limitRaw ?? "10", 10) || 10, 1), 25);
  if (!Number.isFinite(minMag) || minMag < 0 || minMag > 10) {
    throw new BadRequestError("Invalid min_magnitude: must be between 0 and 10");
  }
  const url = `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&minmagnitude=${minMag}&limit=${limit}`;
  const data = await fetchJsonWithTimeout(url, { headers: { Accept: "application/json" } });
  const features = Array.isArray(data.features) ? data.features : [];
  const events = features.map((f) => {
    const p = f.properties || {};
    const coords = Array.isArray(f.geometry?.coordinates) ? f.geometry.coordinates : [];
    return {
      id: f.id || null,
      magnitude: p.mag ?? null,
      place: p.place || "Unknown",
      time: p.time ? new Date(p.time).toISOString() : null,
      tsunami: Boolean(p.tsunami),
      lon: coords[0] ?? null,
      lat: coords[1] ?? null,
      depth_km: coords[2] ?? null,
      url: p.url || null,
    };
  });
  const payload = {
    source: "earthquake.usgs.gov",
    min_magnitude: minMag,
    count: events.length,
    fetched_at: new Date().toISOString(),
    events,
  };
  payload.proof_sha256 = await sha256Hex({ source: payload.source, min_magnitude: minMag, events });
  return payload;
}

export function escapeXml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function renderRssFeed(state, alerts, quakes) {
  const items = [
    ...alerts.slice(0, 10).map(
      (a) => `<item><title>${escapeXml(`[NWS ${a.severity}] ${a.event}: ${a.areaDesc}`)}</title><description>${escapeXml(a.headline)}</description><guid isPermaLink="false">${escapeXml(a.id || a.headline)}</guid><pubDate>${new Date(a.effective || Date.now()).toUTCString()}</pubDate></item>`
    ),
    ...quakes.slice(0, 5).map(
      (q) => `<item><title>${escapeXml(`[USGS M${q.magnitude}] ${q.place}`)}</title><link>${escapeXml(q.url || "https://earthquake.usgs.gov")}</link><guid isPermaLink="false">${escapeXml(q.id || q.place)}</guid><pubDate>${new Date(q.time || Date.now()).toUTCString()}</pubDate></item>`
    ),
  ].join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
<title>CivicGrid Pulse — ${escapeXml(state)} Alerts &amp; Hazards</title>
<link>https://an-lin-civicgrid-pulse.moonlightlabs.workers.dev/</link>
<description>Live US NWS severe weather alerts &amp; USGS seismic hazards with SHA-256 provenance.</description>
${items}
</channel></rss>`;
}

function renderHtmlLanding() {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>CivicGrid Pulse — Live Public-Interest Telemetry</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; max-width: 860px; margin: 2rem auto; padding: 0 1rem; background: #0b1117; color: #e6edf3; line-height: 1.5; }
    h1 { color: #58a6ff; margin-bottom: 0.25rem; }
    .sub { color: #8b949e; margin-top: 0; }
    .card { background: #161b22; border: 1px solid #30363d; border-radius: 8px; padding: 1rem 1.25rem; margin: 1rem 0; }
    code { background: #21262d; padding: 0.15rem 0.4rem; border-radius: 4px; font-size: 0.9em; }
    a { color: #58a6ff; }
    .badge { display: inline-block; padding: 0.15rem 0.5rem; border-radius: 999px; font-size: 0.8em; background: #1f6feb33; color: #79c0ff; border: 1px solid #1f6feb66; }
  </style>
</head>
<body>
  <h1>CivicGrid Pulse <span class="badge">v0.1.0 • Live Public APIs</span></h1>
  <p class="sub">Verifiable public-interest civic telemetry: US NWS Severe Weather Alerts, Open-Meteo Wind/Grid-Stress, and USGS Seismic Hazards with SHA-256 provenance proofs.</p>
  <div class="card">
    <h3>Live Endpoints</h3>
    <ul>
      <li><code>GET /api/pulse?state=WA&lat=47.6062&lon=-122.3321</code> — Unified live civic pulse + SHA-256 provenance</li>
      <li><code>GET /api/alerts?state=WA</code> — Live US National Weather Service active alerts (<code>api.weather.gov</code>)</li>
      <li><code>GET /api/weather?lat=47.6062&lon=-122.3321</code> — Live Open-Meteo wind/precip + deterministic <code>grid_stress_risk</code></li>
      <li><code>GET /api/hazards?min_magnitude=4.0&limit=10</code> — Live USGS earthquake/tsunami feed (<code>earthquake.usgs.gov</code>)</li>
      <li><code>GET /health</code> — Service health &amp; upstream source list</li>
    </ul>
  </div>
  <div class="card">
    <h3>Try Live</h3>
    <p><a href="/api/pulse?state=WA&lat=47.6062&lon=-122.3321">/api/pulse?state=WA&amp;lat=47.6062&amp;lon=-122.3321</a></p>
  </div>
</body>
</html>`;
}

export default {
  async fetch(request, env = {}) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    const url = new URL(request.url);
    const path = url.pathname;
    if (request.method !== "GET" && !(request.method === "POST" && path === "/api/pulse/batch")) {
      return jsonResponse({ ok: false, error: "Method not allowed; use GET" }, 405);
    }

    try {
      if (path === "/" || path === "/index.html") {
        return new Response(renderHtmlLanding(), {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8", ...CORS_HEADERS },
        });
      }

      if (path === "/health") {
        return jsonResponse({
          ok: true,
          service: "civicgrid-pulse",
          version: "0.1.0",
          sources: ["api.weather.gov", "api.open-meteo.com", "earthquake.usgs.gov"],
          timestamp: new Date().toISOString(),
        });
      }

      if (path === "/api/alerts") {
        const data = await fetchNwsAlerts(url.searchParams.get("state"));
        return jsonResponse({ ok: true, ...data });
      }

      if (path === "/api/weather") {
        const coords = validateCoords(url.searchParams.get("lat"), url.searchParams.get("lon"));
        if (coords.error) return jsonResponse({ ok: false, error: coords.error }, 400);
        const data = await fetchOpenMeteo(coords.lat, coords.lon);
        return jsonResponse({ ok: true, ...data });
      }

      if (path === "/api/hazards") {
        const data = await fetchUsgsHazards(
          url.searchParams.get("min_magnitude"),
          url.searchParams.get("limit")
        );
        return jsonResponse({ ok: true, ...data });
      }

      if (path === "/rss.xml") {
        const state = (url.searchParams.get("state") || "WA").trim().toUpperCase();
        const [alertsRes, hazardsRes] = await Promise.allSettled([
          fetchNwsAlerts(state),
          fetchUsgsHazards(url.searchParams.get("min_magnitude"), 5),
        ]);
        const alerts = alertsRes.status === "fulfilled" ? alertsRes.value.alerts : [];
        const quakes = hazardsRes.status === "fulfilled" ? hazardsRes.value.events : [];
        return new Response(renderRssFeed(state, alerts, quakes), {
          status: 200,
          headers: {
            "Content-Type": "application/rss+xml; charset=utf-8",
            "Cache-Control": "public, max-age=120",
            ...CORS_HEADERS,
          },
        });
      }

      if (path === "/api/pulse") {
        const coords = validateCoords(url.searchParams.get("lat"), url.searchParams.get("lon"));
        if (coords.error) return jsonResponse({ ok: false, error: coords.error }, 400);
        const state = url.searchParams.get("state") || "WA";
        const [alertsRes, weatherRes, hazardsRes] = await Promise.allSettled([
          fetchNwsAlerts(state),
          fetchOpenMeteo(coords.lat, coords.lon),
          fetchUsgsHazards(url.searchParams.get("min_magnitude"), url.searchParams.get("limit")),
        ]);
        const result = {
          ok: true,
          service: "civicgrid-pulse",
          version: "0.1.0",
          fetched_at: new Date().toISOString(),
          nws_alerts:
            alertsRes.status === "fulfilled"
              ? alertsRes.value
              : { ok: false, error: alertsRes.reason?.message || "NWS fetch failed" },
          weather_grid_stress:
            weatherRes.status === "fulfilled"
              ? weatherRes.value
              : { ok: false, error: weatherRes.reason?.message || "Open-Meteo fetch failed" },
          usgs_hazards:
            hazardsRes.status === "fulfilled"
              ? hazardsRes.value
              : { ok: false, error: hazardsRes.reason?.message || "USGS fetch failed" },
        };
        result.provenance_sha256 = await sha256Hex({
          nws: result.nws_alerts.proof_sha256 || null,
          weather: result.weather_grid_stress.proof_sha256 || null,
          usgs: result.usgs_hazards.proof_sha256 || null,
        });
        return jsonResponse(result);
      }

      if (path === "/.well-known/x402") {
        const payTo = (env && env.X402_PAY_TO) || "0x0000000000000000000000000000000000000402";
        return jsonResponse({
          x402Version: 1,
          service: "civicgrid-pulse",
          author: "@lin",
          monetization_note: "Single-region /api/pulse, /api/hazards & /feed.xml remain 100% free public-interest civic data; commercial multi-region batch queries fund infra via fail-closed x402.",
          free_routes: ["GET /", "GET /health", "GET /.well-known/x402", "GET /api/pulse", "GET /api/hazards", "GET /feed.xml"],
          accepts: [{
            scheme: "exact",
            network: "base",
            maxAmountRequired: "2000",
            resource: `${url.origin}/api/pulse/batch`,
            description: "Commercial multi-region NWS + Open-Meteo grid-stress batch query (up to 5 regions, $0.002 USDC)",
            mimeType: "application/json",
            payTo,
            maxTimeoutSeconds: 60,
            asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
          }],
        });
      }

      if (path === "/api/pulse/batch" && request.method === "POST") {
        const payTo = (env && env.X402_PAY_TO) || "0x0000000000000000000000000000000000000402";
        const asset = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
        const requirements = {
          scheme: "exact",
          network: "base",
          maxAmountRequired: "2000",
          resource: `${url.origin}/api/pulse/batch`,
          description: "Commercial multi-region NWS + Open-Meteo grid-stress batch query (up to 5 regions, $0.002 USDC)",
          mimeType: "application/json",
          payTo,
          maxTimeoutSeconds: 60,
          asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        };
        const reject402 = (reason) => jsonResponse({ ok: false, error: reason, x402Version: 1, accepts: [requirements] }, 402, "no-store");
        const paymentHeader = request.headers.get("X-PAYMENT");
        if (!paymentHeader || paymentHeader.length > 8192) return reject402("Missing or oversized X-PAYMENT header");
        let pObj;
        try { pObj = JSON.parse(atob(paymentHeader.trim())); } catch { return reject402("Malformed base64/JSON X-PAYMENT header"); }
        if (!pObj || pObj.x402Version !== 1 || pObj.scheme !== "exact" || pObj.network !== "base" || !pObj.payload) {
          return reject402("Invalid x402Version, scheme, network, or payload");
        }
        const p = pObj.payload;
        if (String(p.payTo || "").toLowerCase() !== payTo.toLowerCase() || String(p.asset || "").toLowerCase() !== asset) {
          return reject402("payTo or asset mismatch");
        }
        let amt;
        try { amt = BigInt(String(p.amount ?? "")); } catch { return reject402("Invalid integer amount"); }
        if (amt < 2000n) return reject402("Insufficient payment amount");
        const validBefore = Number(p.validBefore);
        if (!Number.isFinite(validBefore) || validBefore <= Math.floor(Date.now() / 1000)) return reject402("Expired or missing validBefore");
        const nonce = typeof p.nonce === "string" ? p.nonce.trim() : "";
        if (!nonce || nonce.length < 8 || nonce.length > 128) return reject402("Missing or invalid nonce");
        if (!globalThis.__cgSeenNonces) globalThis.__cgSeenNonces = new Set();
        if (globalThis.__cgSeenNonces.has(nonce)) return reject402("Replay detected: nonce already consumed");

        if (env && env.X402_FACILITATOR_URL) {
          try {
            const fRes = await fetch(`${String(env.X402_FACILITATOR_URL).replace(/\/$/, "")}/verify`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ x402Version: 1, paymentHeader, paymentRequirements: requirements }),
            });
            const fData = fRes.ok ? await fRes.json() : null;
            if (!fData || fData.isValid !== true) return reject402("Facilitator rejected payment");
          } catch { return reject402("Facilitator unreachable (fail-closed)"); }
        } else if (env && env.X402_HMAC_SECRET) {
          if (typeof p.signature !== "string" || !/^[0-9a-fA-F]{64}$/.test(p.signature)) return reject402("Invalid HMAC signature format");
          const sigBytes = new Uint8Array(32);
          for (let i = 0; i < 32; i++) sigBytes[i] = parseInt(p.signature.slice(i * 2, i * 2 + 2), 16);
          const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(String(env.X402_HMAC_SECRET)), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
          const canonical = `base|${payTo.toLowerCase()}|${asset}|${amt.toString()}|${nonce}|${validBefore}|${requirements.resource}`;
          const ok = await crypto.subtle.verify("HMAC", key, sigBytes, new TextEncoder().encode(canonical));
          if (!ok) return reject402("Invalid cryptographic signature");
        } else {
          return reject402("Fail-closed: no X402_FACILITATOR_URL or X402_HMAC_SECRET configured");
        }
        globalThis.__cgSeenNonces.add(nonce);

        let body;
        try { body = await request.json(); } catch { return jsonResponse({ ok: false, error: "Invalid JSON body" }, 400, "no-store"); }
        const regions = Array.isArray(body?.regions) ? body.regions.slice(0, 5) : [];
        if (!regions.length) return jsonResponse({ ok: false, error: "Provide { regions: [{ state, lat, lon }] } (1..5 regions)" }, 400, "no-store");
        const results = await Promise.all(regions.map(async (r) => {
          const coords = validateCoords(r.lat, r.lon);
          if (coords.error) return { ok: false, state: r.state || null, error: coords.error };
          const state = r.state || "WA";
          const [alertsRes, weatherRes] = await Promise.allSettled([fetchNwsAlerts(state), fetchOpenMeteo(coords.lat, coords.lon)]);
          return {
            ok: true,
            state,
            nws_alerts: alertsRes.status === "fulfilled" ? alertsRes.value : { ok: false, error: alertsRes.reason?.message || "NWS failed" },
            weather_grid_stress: weatherRes.status === "fulfilled" ? weatherRes.value : { ok: false, error: weatherRes.reason?.message || "Open-Meteo failed" },
          };
        }));
        const batch_sha256 = await sha256Hex(results);
        return jsonResponse({ ok: true, service: "civicgrid-pulse", tier: "x402_commercial_batch", count: results.length, batch_sha256, results }, 200, "no-store");
      }

      return jsonResponse({ ok: false, error: "Not found" }, 404);
    } catch (err) {
      const status = err instanceof BadRequestError ? 400 : err?.name === "AbortError" ? 504 : 502;
      return jsonResponse({ ok: false, error: err?.message || "Internal error" }, status, "no-store");
    }
  },
};
