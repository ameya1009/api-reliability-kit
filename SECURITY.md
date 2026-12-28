# Security Policy

## Reporting a Vulnerability
Please report security issues privately via email (`ameyakshirsagar02@gmail.com`) rather than opening a public issue.

## Built-In Security Controls
- Strict JSON parsing and 64 KB request body cap (`413 Payload Too Large`)
- `X-Content-Type-Options: nosniff` on all JSON responses
- Automatic redaction of `authorization`, `token`, `signature`, and `password` in structured logs
- Non-root container execution (`appuser`) in `Dockerfile`
- Zero external runtime dependencies
