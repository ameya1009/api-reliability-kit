# Architecture

```mermaid
flowchart LR
    Client["Client / Caller"] -->|"X-Correlation-Id"| Server["Node.js HTTP Server (src/server.js)"]
    Server --> Health["/healthz & /metrics"]
    Server --> V1["/api/v1/tickets (Deprecation + Sunset headers)"]
    Server --> V2["/api/v2/tickets (Versioned Envelope)"]
    V1 --> Validator["Input Validation + 64 KB Body Cap"]
    V2 --> Validator
    Validator --> Store["In-Memory Ticket Map (replaceable with PostgreSQL)"]
    Server --> Logger["Structured JSON Logger (src/logger.js)"]
    Logger -->|"Redacts secrets"| Stdout["stdout logs"]
```

## Key Design Decisions
- **Zero runtime dependencies:** Uses Node.js 20+ built-in `http`, `crypto`, and `node:test` to keep the supply-chain attack surface minimal.
- **Explicit API Lifecycle:** `/api/v1/tickets` remains backwards-compatible while returning standard `Deprecation: true` and `Sunset` headers so clients can migrate cleanly to `/api/v2/tickets`.
- **Safe Observability:** Every response echoes `X-Correlation-Id`, and `src/logger.js` automatically redacts sensitive fields (`authorization`, `token`, `signature`, `password`).
- **Fail-Closed Validation:** Rejects malformed JSON, invalid severity values, out-of-bounds titles, and bodies exceeding 64 KB with deterministic error envelopes.
