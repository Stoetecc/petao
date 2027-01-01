# Security Policy

Petao handles personal training history, body composition, and optional biometric health telemetry. Security and privacy are first-class priorities.

## Supported Versions

Security fixes are provided for the latest release on the `main` branch:

| Version | Supported |
| --- | --- |
| `1.5.x` | Yes |
| `< 1.5.0` | No (please upgrade) |

---

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues.**

Instead, use **GitHub Private Vulnerability Reporting**:

1. Go to the **Security** tab of [`Stoetecc/petao`](https://github.com/Stoetecc/petao/security).
2. Click **Advisories** → **Report a vulnerability**.
3. Include as much detail as possible:
   - Affected endpoint, component, or file path.
   - Steps to reproduce or a minimal proof of concept.
   - Potential impact and any suggested mitigation.

You can expect an initial acknowledgment within **72 hours** and coordinated disclosure once a fix is ready.

---

## Self-Hosting Security Recommendations

- **Always expose over HTTPS:** Keep Petao bound to loopback (`127.0.0.1:4010`, the default in `docker-compose.yml`) and publish it behind **Tailscale Serve** (`tailscale serve --bg 4010`) or an HTTPS reverse proxy (Caddy, Nginx, Cloudflare Tunnel).
- **Protect secrets and data:** Restrict permissions on `.env` (`chmod 600 .env`) and back up `data/petao.db` encrypted at rest. Never commit `.env`, database files, or signing keys.
- **Least-privilege API tokens:** Rotate `/api/v1/*` tokens and webhook secrets from `/settings` if a client device is lost or compromised.
- **Keep optional integrations off when unused:** Health webhooks, Google Health OAuth, Hevy sync, and the local LLM Coach are disabled by default on fresh installs.
