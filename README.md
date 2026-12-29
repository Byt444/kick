# MANSOURKO CONTROL

Professional Kick Stream Moderation, Monitoring, and Channel Operations Dashboard built with Node.js, TypeScript, Express, SQLite, Socket.IO, React, Vite, and Tailwind CSS.

Designed specifically for **moderators managing another streamer's Kick channel**, featuring Arabic (RTL) default localization with instant English (LTR) switching, Obsidian dark UI with Kick emerald green accents, official Kick OAuth 2.1 + PKCE, RSA-SHA256 verified webhooks, and zero simulated/fake API data.

---

## Implemented Features

- **Authentication & RBAC**: Owner initialization (via `.env` or secure one-time first-run setup), `bcryptjs` password hashing, HTTP-only session cookies, CSRF header protection (`X-CSRF-Token`), login rate limiting, Owner-only password resets (revoking active sessions), multi-user management (`OWNER`, `ADMIN`, `MODERATOR`, `VIEWER`), per-user permission overrides, and privilege-escalation guards.
- **Official Kick OAuth 2.1 + PKCE**: Authorization Code + PKCE (`S256`), single-use server-verified `state`, token exchange, refresh token flow, AES-256-GCM encrypted token storage in SQLite, disconnect with remote token revocation, and scope validation.
- **Target Channel Management**: Search official Kick channels by slug or broadcaster ID, select and persist the external `broadcaster_user_id`, sync live stream metadata/category, and verify OAuth scope readiness before operations.
- **Moderator Monitoring**: Track observed chat and moderation activity per moderator with configurable thresholds (default: **5 min Active**, **30 min Inactive alert**), 4 honest statuses (`Active`, `Inactive`, `No recent activity`, `Presence unknown` — never confusing lack of activity with offline status), activity history drawer, and live Socket.IO alerts.
- **Moderation Logs**: Record official webhook and dashboard actions (ban, timeout, unban, message deletion) with search, action/date filters, pagination, JSON payload inspector, deduplication, and UTF-8 BOM CSV export.
- **Live Chat Management**: Real-time Socket.IO chat feed, message deduplication, moderator/broadcaster badges, send/delete chat messages, and direct timeout/ban/unban actions targeting the selected broadcaster.
- **Stream Modes & Official Categories**: Unlimited customizable modes with category switching (`PATCH /public/v1/channels`), automatic chat announcements (`POST /public/v1/chat`), honest per-step execution results, countdown timer, manual end, and server-side auto-expiration; powered by the official Kick Categories API with SQLite caching.
- **Real-Time Socket.IO**: Authenticated WebSocket sessions broadcasting live chat, moderation events, moderator activity/alerts, stream mode changes, and channel/connection updates.
- **Audit Logs & Settings**: Immutable administrative audit trail, configurable operational thresholds, and secret-safe environment diagnostics.

## Official Kick Public API Limitations (Unsupported Features)

MANSOURKO CONTROL strictly uses documented official endpoints from [docs.kick.com](https://docs.kick.com/) and never invents private endpoints or simulates fake success:

- **Pin / Unpin Messages**: Kick Public API (`v1/v2`) currently exposes sending and deleting chat messages, but does not provide REST endpoints for pinning or unpinning chat messages. Displayed honestly as unavailable in Chat Management and Stream Modes.
- **Polls**: Kick Public API does not currently expose REST endpoints or webhooks for creating, voting on, or ending native channel polls. Displayed clearly on the dedicated Polls page.
- **Predictions**: Kick Public API does not currently expose REST endpoints or webhooks for creating, locking, or resolving channel predictions. Displayed clearly on the dedicated Predictions page.

---

## Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Configure environment variables
cp .env.example .env
# Edit .env manually with your credentials (see ENV_SETUP.md)

# 3. Run database migrations (also runs automatically on server start)
npm run migrate

# 4. Run development server (Express + Socket.IO + Vite on PORT=3000)
npm run dev

# 5. Run automated tests and type checks
npm test
npm run lint
```

## Documentation

- [ENV_SETUP.md](./ENV_SETUP.md) — Complete guide for every environment variable and Kick Developer App configuration.
- [DEPLOYMENT.md](./DEPLOYMENT.md) — Production build and Node.js hosting panel deployment instructions.
- [docs/KICK_API_INTEGRATION.md](./docs/KICK_API_INTEGRATION.md) — Exact official Kick OAuth, REST API, and RSA-SHA256 webhook verification reference.
