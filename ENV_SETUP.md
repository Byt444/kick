# MANSOURKO CONTROL — Environment Setup Guide

Copy `.env.example` to `.env` in the project root and populate the values manually. **Never commit `.env` to version control or hardcode secrets in source files.**

## Required & Optional Variables

| Variable | Required | Description |
| :--- | :--- | :--- |
| `PORT` | Yes (default `3000`) | Port the Express + Socket.IO server listens on. Most Node.js hosting panels inject this automatically. |
| `NODE_ENV` | Recommended | Set to `production` when deployed, `development` locally. |
| `DATA_DIR` | Yes (default `./data`) | Persistent writable directory where the SQLite database (`mansourko-control.db`) is stored. Point this to a persistent volume on your hosting panel. |
| `APP_URL` | Recommended | Public HTTPS base URL of your deployment without trailing slash (e.g., `https://control.yourdomain.com`). Used to derive default OAuth redirect and webhook URLs. |
| `OWNER_USERNAME` | Optional* | Initial `OWNER` account username bootstrapped automatically on first startup if no Owner exists. |
| `OWNER_PASSWORD` | Optional* | Initial `OWNER` password (minimum 8 characters, stored hashed with bcrypt). *If left blank when starting with an empty database, the dashboard displays a secure one-time Owner Setup screen on first visit.* |
| `KICK_CLIENT_ID` | For Kick OAuth | OAuth 2.1 Client ID from your Kick Developer App (`https://kick.com/settings/developer`). |
| `KICK_CLIENT_SECRET` | For Kick OAuth | OAuth 2.1 Client Secret from your Kick Developer App. |
| `KICK_REDIRECT_URI` | For Kick OAuth | Exact callback URL registered in your Kick Developer App: `<YOUR_DOMAIN>/auth/kick/callback`. |
| `ENCRYPTION_KEY` | Strongly recommended | 64-character hex key (or 16+ char passphrase) used for AES-256-GCM encryption of Kick OAuth access & refresh tokens in SQLite. |
| `SESSION_TTL_HOURS` | Optional (default `24`) | Duration before dashboard login sessions expire automatically. |
| `COOKIE_SECURE` | Optional (default `auto`) | `auto` enables `Secure` + `SameSite=None` on HTTPS and `SameSite=Lax` on local HTTP. Set `true` behind HTTPS reverse proxies. |

## Generating a Strong `ENCRYPTION_KEY`

Run this command locally and paste the 64-character hex output into `.env`:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

## Configuring Your Kick Developer App

1. Sign in to Kick with the moderator's Kick account and open the Kick Developer Portal (`https://kick.com/settings/developer` — see `https://docs.kick.com/`).
2. Create a new OAuth 2.1 application.
3. Add your exact Redirect URI:
   ```text
   https://<your-domain>/auth/kick/callback
   ```
4. Configure your Webhook URL (for real-time chat, bans/timeouts, and livestream metadata):
   ```text
   https://<your-domain>/webhooks/kick
   ```
5. Enable the official scopes used by MANSOURKO CONTROL:
   - `user:read`
   - `channel:read`
   - `channel:write`
   - `chat:write`
   - `moderation:ban`
   - `events:subscribe`
6. Copy the generated Client ID and Client Secret into `KICK_CLIENT_ID` and `KICK_CLIENT_SECRET` in `.env` and restart the server.
