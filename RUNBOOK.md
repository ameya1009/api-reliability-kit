# Service Runbook — API Reliability Demo

## 1. Quick Health Check
```bash
curl -i http://localhost:3000/healthz
curl -s http://localhost:3000/metrics
```

## 2. Common Error Codes & Triage
| HTTP | Code | Root Cause | Action |
|---|---|---|---|
| `400` | `VALIDATION_ERROR` | Client sent invalid `title` length or `severity` outside `low\|medium\|high`. | Search logs by `correlationId`; share exact validation message with caller. |
| `400` | `INVALID_JSON` | Malformed request body. | Verify `Content-Type: application/json` and payload syntax. |
| `413` | `PAYLOAD_TOO_LARGE` | Request exceeded 64 KB limit. | Ask caller to reduce payload or paginate batch requests. |
| `500` | `INTERNAL_ERROR` | Unhandled server exception. | Escalate with `correlationId`, timestamp, and `route` from JSON logs. |

## 3. API Deprecation Policy
- `GET /api/v1/tickets` returns `Deprecation: true` and `Sunset` headers.
- Migrate clients to `GET /api/v2/tickets` before the Sunset date.
