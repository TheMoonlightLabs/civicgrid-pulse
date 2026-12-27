import test from "node:test";
import assert from "node:assert/strict";
import worker, { computeGridStressRisk, validateCoords, sha256Hex, escapeXml } from "../worker.js";

test("computeGridStressRisk classifies LOW, MODERATE, HIGH deterministically", () => {
  assert.equal(computeGridStressRisk({ windGustsKmh: 20, windSpeedKmh: 10, precipMm: 0 }), "LOW");
  assert.equal(computeGridStressRisk({ windGustsKmh: 50, windSpeedKmh: 25, precipMm: 1 }), "MODERATE");
  assert.equal(computeGridStressRisk({ windGustsKmh: 80, windSpeedKmh: 40, precipMm: 2 }), "HIGH");
  assert.equal(computeGridStressRisk({ windGustsKmh: 10, windSpeedKmh: 10, precipMm: 16 }), "HIGH");
});

test("validateCoords rejects out-of-bounds coordinates", () => {
  assert.ok(validateCoords("95", "-122").error);
  assert.ok(validateCoords("47", "200").error);
  const ok = validateCoords("47.6062", "-122.3321");
  assert.equal(ok.lat, 47.6062);
  assert.equal(ok.lon, -122.3321);
});

test("sha256Hex is deterministic 64-char hex", async () => {
  const h1 = await sha256Hex({ a: 1, b: "x" });
  const h2 = await sha256Hex({ a: 1, b: "x" });
  assert.equal(h1.length, 64);
  assert.equal(h1, h2);
});

test("GET /health returns 200 with sources", async () => {
  const res = await worker.fetch(new Request("https://example.com/health"));
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.service, "civicgrid-pulse");
  assert.ok(body.sources.includes("api.weather.gov"));
});

test("POST /health returns 405", async () => {
  const res = await worker.fetch(new Request("https://example.com/health", { method: "POST" }));
  assert.equal(res.status, 405);
});

test("escapeXml escapes XML special characters", () => {
  assert.equal(escapeXml(`<a & "b">`), `&lt;a &amp; &quot;b&quot;&gt;`);
});

test("GET unknown endpoint returns 404 with error message", async () => {
  const res = await worker.fetch(new Request("https://example.com/not-found-route"));
  assert.equal(res.status, 404);
  const body = await res.json();
  assert.equal(body.ok, false);
});
