# Security Policy

## Reporting a Vulnerability

Please report security issues (authentication bypasses, XSS/CSP escapes, SSRF/origin rewrites, or secret leaks) privately via **GitHub Private Vulnerability Reporting** (*Security → Advisories → Report a vulnerability*) rather than opening a public issue.

## Deployment Secret Hygiene (Self-Hosters)

When deploying your own copy of **Diwan** on Cloudflare Pages or LAN:

1. **Never commit secrets to Git:** Keep `ACCESS_PASSPHRASE`, `SESSION_SIGNING_SECRET`, `TV_SYNC_TOKEN`, `ERROR_WEBHOOK_URL`, and Samsung Tizen `.p12` signing certificates outside the repository.
2. **Scope Cloudflare Pages secrets to Production only:** Do not copy production passphrases or signing keys into Preview environments, and disable automatic Preview deployments for untrusted fork pull requests.
3. **Use high-entropy signing keys:** Generate `SESSION_SIGNING_SECRET` with `openssl rand -hex 32` and `TV_SYNC_TOKEN` with `openssl rand -hex 16`.
4. **DMCA / Stream Removal:** For copyright or broadcaster takedown requests (not security vulnerabilities), open an issue using the **Stream Removal / Takedown Request** template.
