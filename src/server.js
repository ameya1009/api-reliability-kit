import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { createCorrelationId, log } from "./logger.js";

const tickets = new Map();
let nextTicketId = 1;
const startedAt = Date.now();
const metrics = { totalRequests: 0, errorCount: 0, rateLimitedCount: 0, byRoute: {} };
const rateWindows = new Map();
const RATE_WINDOW_MS = 60_000;

function persistPath() {
  return process.env.PERSIST_PATH || "";
}

function loadPersistedState() {
  const file = persistPath();
  if (!file || !fs.existsSync(file)) return;
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    tickets.clear();
    for (const item of raw.tickets || []) {
      tickets.set(item.id, item);
    }
    nextTicketId = Number(raw.nextTicketId || tickets.size + 1);
  } catch (err) {
    log("warn", "persist_load_failed", { error: String(err.message || err) });
  }
}

function savePersistedState() {
  const file = persistPath();
  if (!file) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(
    tmp,
    JSON.stringify({ nextTicketId, tickets: Array.from(tickets.values()) }, null, 2),
    "utf8"
  );
  fs.renameSync(tmp, file);
}

function checkRateLimit(clientKey) {
  const limit = Number(process.env.RATE_LIMIT_MAX || 120);
  const now = Date.now();
  const entry = rateWindows.get(clientKey);
  if (!entry || now >= entry.resetAt) {
    rateWindows.set(clientKey, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return { allowed: true, retryAfterSec: 0 };
  }
  entry.count += 1;
  if (entry.count > limit) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }
  return { allowed: true, retryAfterSec: 0 };
}

function recordMetric(routeKey, statusCode) {
  metrics.totalRequests += 1;
  if (statusCode >= 400) metrics.errorCount += 1;
  if (statusCode === 429) metrics.rateLimitedCount += 1;
  metrics.byRoute[routeKey] = (metrics.byRoute[routeKey] || 0) + 1;
}

function sendJson(res, statusCode, payload, correlationId, extraHeaders = {}) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json",
    "X-Correlation-Id": correlationId,
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 64 * 1024) {
        reject(Object.assign(new Error("Payload too large"), { statusCode: 413, code: "PAYLOAD_TOO_LARGE" }));
      }
    });
    req.on("end", () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error("Invalid JSON payload"), { statusCode: 400, code: "INVALID_JSON" }));
      }
    });
    req.on("error", reject);
  });
}

function validateTicketInput(body) {
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const severity = body.severity || "low";
  const allowed = ["low", "medium", "high"];
  if (title.length < 3 || title.length > 120) {
    return { ok: false, message: "title must be a string between 3 and 120 characters" };
  }
  if (!allowed.includes(severity)) {
    return { ok: false, message: "severity must be one of: low, medium, high" };
  }
  return { ok: true, value: { title, severity } };
}

export function createApp() {
  loadPersistedState();
  return http.createServer(async (req, res) => {
    const start = Date.now();
    const correlationId = createCorrelationId(req.headers["x-correlation-id"]);
    const url = new URL(req.url || "/", "http://localhost");
    const routeKey = `${req.method} ${url.pathname}`;

    try {
      // Liveness & Readiness Probes
      if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/healthz")) {
        recordMetric(routeKey, 200);
        return sendJson(res, 200, { status: "ok", uptimeMs: Date.now() - startedAt }, correlationId);
      }

      if (req.method === "GET" && url.pathname === "/readyz") {
        recordMetric(routeKey, 200);
        return sendJson(
          res,
          200,
          {
            status: "ready",
            service: "oracle-api-reliability-demo",
            uptimeMs: Date.now() - startedAt,
            openTickets: tickets.size,
            rateLimitMaxPerMin: Number(process.env.RATE_LIMIT_MAX || 120),
          },
          correlationId
        );
      }

      // Sliding-window rate limit for API routes
      const clientIp = String(req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "unknown").split(",")[0].trim();
      if (url.pathname.startsWith("/api/")) {
        const rl = checkRateLimit(clientIp);
        if (!rl.allowed) {
          recordMetric(routeKey, 429);
          log("warn", "rate_limited", { correlationId, route: routeKey, retryAfterSec: rl.retryAfterSec });
          return sendJson(
            res,
            429,
            { error: { code: "RATE_LIMITED", message: "Too many requests; retry later.", correlationId } },
            correlationId,
            { "Retry-After": String(rl.retryAfterSec) }
          );
        }
      }

      if (req.method === "GET" && url.pathname === "/metrics") {
        recordMetric(routeKey, 200);
        return sendJson(res, 200, { ...metrics, openTickets: tickets.size }, correlationId);
      }

      // API v1: Deprecated list response (returns Sunset header per lifecycle policy)
      if (req.method === "GET" && url.pathname === "/api/v1/tickets") {
        res.setHeader("Deprecation", "true");
        res.setHeader("Sunset", "Wed, 30 Jun 2027 00:00:00 GMT");
        recordMetric(routeKey, 200);
        return sendJson(res, 200, Array.from(tickets.values()), correlationId);
      }

      // API v2: Structured envelope with metadata & version
      if (req.method === "GET" && url.pathname === "/api/v2/tickets") {
        recordMetric(routeKey, 200);
        return sendJson(
          res,
          200,
          { version: "2.0", count: tickets.size, data: Array.from(tickets.values()) },
          correlationId
        );
      }

      // Create Ticket (shared across v1/v2 with strict validation)
      if (req.method === "POST" && (url.pathname === "/api/v1/tickets" || url.pathname === "/api/v2/tickets")) {
        const body = await readJsonBody(req);
        const check = validateTicketInput(body);
        if (!check.ok) {
          recordMetric(routeKey, 400);
          log("warn", "validation_failed", { correlationId, route: routeKey, reason: check.message });
          return sendJson(
            res,
            400,
            { error: { code: "VALIDATION_ERROR", message: check.message, correlationId } },
            correlationId
          );
        }
        const id = `TKT-${String(nextTicketId++).padStart(4, "0")}`;
        const record = { id, ...check.value, status: "open", createdAt: new Date().toISOString() };
        tickets.set(id, record);
        savePersistedState();
        recordMetric(routeKey, 201);
        log("info", "ticket_created", { correlationId, ticketId: id, severity: record.severity });
        return sendJson(res, 201, record, correlationId);
      }

      // Unknown route
      recordMetric(routeKey, 404);
      return sendJson(
        res,
        404,
        { error: { code: "NOT_FOUND", message: `Route not found: ${routeKey}`, correlationId } },
        correlationId
      );
    } catch (err) {
      const status = err.statusCode || 500;
      const code = err.code || "INTERNAL_ERROR";
      recordMetric(routeKey, status);
      log("error", "request_failed", {
        correlationId,
        route: routeKey,
        status,
        code,
        durationMs: Date.now() - start,
      });
      return sendJson(
        res,
        status,
        { error: { code, message: status === 500 ? "Unexpected server error" : err.message, correlationId } },
        correlationId
      );
    }
  });
}

export function resetState() {
  tickets.clear();
  rateWindows.clear();
  nextTicketId = 1;
  metrics.totalRequests = 0;
  metrics.errorCount = 0;
  metrics.rateLimitedCount = 0;
  metrics.byRoute = {};
}

export default createApp();

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/")}`) {
  const port = Number(process.env.PORT || 3000);
  createApp().listen(port, () => {
    log("info", "server_started", { port });
  });
}
