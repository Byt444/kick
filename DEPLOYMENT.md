# MANSOURKO CONTROL — Production Deployment Guide

MANSOURKO CONTROL is designed to run as a single self-contained Node.js process serving the REST API, authenticated Socket.IO WebSockets, Kick Webhook receiver, and the compiled React frontend (`dist/`). No separate development server is required in production.

## Prerequisites

- Node.js **20.x or 22.x** (LTS)
- Persistent disk path for SQLite (`DATA_DIR`)
- Public HTTPS domain (required by Kick OAuth 2.1 redirect URI and Kick Webhooks)

## Build & Start Steps (Node.js Hosting Panel / VPS / Docker)

```bash
# 1. Install dependencies
npm ci

# 2. Build the production frontend bundle (outputs to dist/)
npm run build

# 3. Verify database migrations against your DATA_DIR
NODE_ENV=production npm run migrate

# 4. Start the production server
NODE_ENV=production npm run start:prod
```

> **Enzonic / Pterodactyl Hosting:** See [ENZONIC_DEPLOY.md](./ENZONIC_DEPLOY.md) for the exact step-by-step guide. Set your panel's **Main File** to `index.js` (`node index.js`) — it automatically uses Enzonic's `SERVER_PORT`, builds `dist/` if missing, and launches `dist/server.mjs`.

> **Note on `npm start`:** `package.json` includes `"start": "node server.ts"`, `"start:enzonic": "node index.js"`, and `"start:prod": "NODE_ENV=production tsx server.ts"`.

## Hosting Panel Checklist

1. **Port Binding**: The server binds to `0.0.0.0:${PORT || SERVER_PORT || 3000}`. Do not hardcode another port if your panel injects `PORT` or `SERVER_PORT`.
2. **Persistent Storage**: Mount a persistent directory (for example `/var/data/mansourko`) and set `DATA_DIR=/var/data/mansourko`. Back up `mansourko-control.db` regularly.
3. **Reverse Proxy & WebSockets**: Ensure your reverse proxy (Nginx / Caddy / Cloudflare) forwards:
   - `X-Forwarded-Proto: https`
   - `X-Forwarded-Host`
   - WebSocket upgrade headers (`Upgrade`, `Connection`) for `/socket.io/`
4. **Raw Body Preservation for Kick Webhooks**: Do not alter or re-serialize JSON bodies in reverse proxies on `POST /webhooks/kick` — Kick's `RSA-SHA256` signature is computed over the exact raw request bytes.
5. **Health Check**: Configure your hosting panel health probe to `GET /api/health` (returns HTTP `200` with `{ "status": "ok" }`).
