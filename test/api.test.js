import test from "node:test";
import assert from "node:assert/strict";
import { createApp, resetState } from "../src/server.js";

let server;
let baseUrl;

test.beforeEach(async () => {
  resetState();
  server = createApp();
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  baseUrl = `http://127.0.0.1:${port}`;
});

test.afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
});

test("GET /healthz returns ok with correlation id header", async () => {
  const res = await fetch(`${baseUrl}/healthz`, {
    headers: { "x-correlation-id": "req-health-12345" },
  });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-correlation-id"), "req-health-12345");
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  const body = await res.json();
  assert.equal(body.status, "ok");
});

test("POST /api/v2/tickets creates ticket and GET v1 includes deprecation headers", async () => {
  const createRes = await fetch(`${baseUrl}/api/v2/tickets`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "API timeout on checkout", severity: "high" }),
  });
  assert.equal(createRes.status, 201);
  const created = await createRes.json();
  assert.equal(created.id, "TKT-0001");
  assert.equal(created.severity, "high");

  const v1Res = await fetch(`${baseUrl}/api/v1/tickets`);
  assert.equal(v1Res.status, 200);
  assert.equal(v1Res.headers.get("deprecation"), "true");
  assert.ok(v1Res.headers.get("sunset"));

  const v2Res = await fetch(`${baseUrl}/api/v2/tickets`);
  const v2Body = await v2Res.json();
  assert.equal(v2Body.version, "2.0");
  assert.equal(v2Body.count, 1);
});

test("POST /api/v2/tickets rejects invalid severity with structured error", async () => {
  const res = await fetch(`${baseUrl}/api/v2/tickets`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title: "Bad ticket", severity: "critical" }),
  });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.error.code, "VALIDATION_ERROR");
  assert.ok(body.error.correlationId);
});

test("POST /api/v2/tickets rejects malformed JSON cleanly", async () => {
  const res = await fetch(`${baseUrl}/api/v2/tickets`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{not-json",
  });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.error.code, "INVALID_JSON");
});

test("GET /metrics tracks requests and errors", async () => {
  await fetch(`${baseUrl}/missing-route`);
  const res = await fetch(`${baseUrl}/metrics`);
  const m = await res.json();
  assert.equal(m.errorCount, 1);
  assert.ok(m.totalRequests >= 2);
});

test("GET /readyz returns readiness metadata and strict security headers", async () => {
  const res = await fetch(`${baseUrl}/readyz`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("x-frame-options"), "DENY");
  assert.equal(res.headers.get("referrer-policy"), "no-referrer");
  assert.equal(res.headers.get("cache-control"), "no-store");
  const body = await res.json();
  assert.equal(body.status, "ready");
});

test("API routes enforce per-IP rate limiting with 429 and Retry-After", async () => {
  const prev = process.env.RATE_LIMIT_MAX;
  process.env.RATE_LIMIT_MAX = "2";
  try {
    assert.equal((await fetch(`${baseUrl}/api/v2/tickets`)).status, 200);
    assert.equal((await fetch(`${baseUrl}/api/v2/tickets`)).status, 200);
    const limited = await fetch(`${baseUrl}/api/v2/tickets`);
    assert.equal(limited.status, 429);
    assert.ok(limited.headers.get("retry-after"));
    const body = await limited.json();
    assert.equal(body.error.code, "RATE_LIMITED");
  } finally {
    if (prev === undefined) delete process.env.RATE_LIMIT_MAX;
    else process.env.RATE_LIMIT_MAX = prev;
  }
});
