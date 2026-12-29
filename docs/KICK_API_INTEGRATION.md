# Kick Public API Integration Reference

MANSOURKO CONTROL integrates strictly with the documented **Kick Public API** (`https://docs.kick.com/`).

## 1. OAuth 2.1 + PKCE & App Access Token (`https://id.kick.com`)

- **Authorization**: `GET https://id.kick.com/oauth/authorize` (`response_type=code`, `code_challenge_method=S256`, random 32-byte server-stored single-use `state`)
- **Token Exchange & Refresh**: `POST https://id.kick.com/oauth/token` (`authorization_code` and `refresh_token` grants)
- **App Access Token (Client Credentials)**: `POST https://id.kick.com/oauth/token` (`grant_type=client_credentials`) — automatically used for public read endpoints (such as **Kick Categories API v2** and channel search) whenever `KICK_CLIENT_ID` and `KICK_CLIENT_SECRET` are configured, even before a moderator signs in via OAuth.
- **Revocation on Disconnect**: `POST https://id.kick.com/oauth/revoke`
- **Requested Official Scopes**:
  - `user:read` — Identify the connected moderator Kick account (`GET /public/v1/users`)
  - `channel:read` — Search and inspect target broadcaster channels (`GET /public/v1/channels`)
  - `channel:write` — Update target channel category during Stream Modes (`PATCH /public/v1/channels`)
  - `chat:write` — Send and delete chat messages on the target broadcaster (`POST /public/v1/chat`, `DELETE /public/v1/chat/{message_id}`)
  - `moderation:ban` — Issue bans, timeouts, and unbans on the target broadcaster (`POST /public/v1/moderation/bans`, `DELETE /public/v1/moderation/bans`)
  - `events:subscribe` — List, create, and remove Kick webhook subscriptions (`GET`/`POST`/`DELETE /public/v1/events/subscriptions`)

## 2. Official Kick Categories API (v2 + v1 Fallback)

- **Search & Cursor Pagination**: `GET https://api.kick.com/public/v2/categories` (`name`, `limit`, `cursor`) returning category ID, name, thumbnail, tags, live `viewer_count`, and `pagination.next_cursor`. Falls back cleanly to `GET /public/v1/categories?q=...` if needed.
- **Direct Lookup by ID**: `GET https://api.kick.com/public/v1/categories/{id}`
- **Local SQLite Cache**: Results are persisted in `category_cache` (with `viewer_count`, `tags_json`, `thumbnail_url`, and configurable TTL via `category_cache_ttl_minutes`) and exposed to both the Categories page and the inline Stream Modes category picker.

## 3. Target Broadcaster Model

The connected Kick OAuth account belongs to the **moderator**. Every channel-scoped REST request explicitly passes the selected target channel's `broadcaster_user_id` saved in `target_channels` rather than assuming the connected user's own channel.

## 4. Webhook Signature Verification & Idempotency (`POST /webhooks/kick`)

Every incoming Kick webhook request is verified before processing:

1. **Raw Body Capture**: Express reads the exact raw request buffer via `express.raw({ type: 'application/json' })`.
2. **Replay Window Check**: Validates `Kick-Event-Message-Timestamp` is within the configured window (default `300` seconds).
3. **Dynamic RSA Public Key**: Fetches and caches Kick's RSA public key from `GET https://api.kick.com/public/v1/public-key` (automatically re-fetching once on verification mismatch to support seamless key rotation).
4. **RSA-SHA256 Verification**: Verifies `Kick-Event-Signature` (Base64) against `${Kick-Event-Message-Id}.${Kick-Event-Message-Timestamp}.${rawBody}`.
5. **Atomic Deduplication**: Inserts `Kick-Event-Message-Id` into `webhook_events` (`UNIQUE(event_id)`). Duplicate deliveries return `200 OK` with `{ duplicate: true }` without mutating chat history, moderation logs, or moderator counters.

### Supported Webhook Events

- `chat.message.sent` — Stores chat messages, identifies moderators via sender badges, updates moderator activity, and broadcasts via Socket.IO.
- `moderation.banned` — Distinguishes permanent bans vs. timeouts (`metadata.expires_at`), stores in `moderation_events`, updates moderator action counts, and broadcasts via Socket.IO.
- `livestream.status.updated` & `livestream.metadata.updated` — Updates live status, stream title, and category on the stored target channel and broadcasts updates.

## 4. Verified Unsupported Official API Features

As of the current Kick Public API specification (`https://docs.kick.com/`):

- **Pin / Unpin Chat Messages**: No official REST endpoint exists.
- **Channel Polls**: No official REST endpoints or webhook events exist.
- **Channel Predictions**: No official REST endpoints or webhook events exist.

MANSOURKO CONTROL explicitly displays these limitations in the UI and records Stream Mode pin attempts as `UNSUPPORTED` without inventing undocumented endpoints or faking success.
