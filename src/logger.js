import crypto from "node:crypto";

/**
 * Structured JSON logger with correlation ID propagation and secret redaction.
 */
export function log(level, event, fields = {}) {
  const safeFields = { ...fields };
  for (const key of ["authorization", "token", "signature", "password"]) {
    if (key in safeFields) safeFields[key] = "[REDACTED]";
  }
  const entry = {
    ts: new Date().toISOString(),
    level,
    event,
    ...safeFields,
  };
  process.stdout.write(JSON.stringify(entry) + "\n");
}

export function createCorrelationId(headerValue) {
  if (typeof headerValue === "string" && /^[a-zA-Z0-9_-]{8,64}$/.test(headerValue)) {
    return headerValue;
  }
  return crypto.randomUUID();
}
