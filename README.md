# API Lifecycle, Observability & Runbook Demo

A compact, zero-dependency Node.js service built to demonstrate production **Application Software Engineering** fundamentals:

- **API Versioning & Lifecycle:** `/api/v1/tickets` (with `Deprecation` + `Sunset` headers) and `/api/v2/tickets` (versioned response envelope)
- **Observability & Error Logging:** Structured JSON logs, `X-Correlation-Id` tracing, secret redaction, `/healthz`, and `/metrics`
- **Secure Coding & Validation:** Strict input schema checks, malformed JSON handling, 64 KB body cap, `X-Content-Type-Options: nosniff`
- **Automated Testing & CI:** Built-in `node:test` suite + GitHub Actions CI gate

## Run Locally & Test
```bash
npm test
npm start
```

## Incident Triage Runbook
See [RUNBOOK.md](./RUNBOOK.md) for step-by-step diagnosis of `VALIDATION_ERROR`, `INVALID_JSON`, `PAYLOAD_TOO_LARGE`, and `INTERNAL_ERROR` using correlation IDs.

> **Live Deployment:** [https://oracle-api-reliability-demo.vercel.app](https://oracle-api-reliability-demo.vercel.app)

