# PageTracker

Internal compliance and reel performance dashboard for tracking **15+ Instagram city launch pages** (default minimum **15 stories and 2 reels per day** per page, 12:00 AM–10:00 PM IST cutoff with real Calendar Month alignment) through ONE Meta developer app using Meta's official **Unified Login / Instagram Login API**.

PageTracker tracks stories published, reels published, daily minimum compliance, reel views, monthly reel views (both cycle-posted headline views and snapshot-delta views gained including older reels), and permanent day-by-day history. It intentionally does **not** track DMs, comments moderation, or share workflows.

---

## Tech Stack

- **Framework:** Next.js 16 (App Router) + TypeScript + Tailwind CSS v4
- **Database & Auth:** Neon Lakebase Postgres + Managed Neon Auth (`@neon/auth`) with Row-Level Security (RLS)
- **Charts & UI:** Recharts, `lucide-react`, Inter font, `jsPDF` + `jspdf-autotable` for Page Report PDF export
- **Security:** AES-256-GCM encryption at rest (`src/lib/crypto`) for all Instagram access tokens and the Meta App Secret; tokens are never sent to the browser
- **Scheduled Jobs:** Secured route handlers (`/api/cron/sync-hourly`, `/api/cron/close-day`, `/api/cron/refresh-tokens`) protected by `CRON_SECRET`

---

## Quick Start (Instant Demo Mode Review)

Review the complete UI immediately with **15 realistic city pages and 45 days of history** (mix of complete, partial, missed, and incomplete days) before connecting Neon or real Instagram tokens:

```bash
npm install
cp .env.example .env.local
# .env.local defaults to USE_DEMO_DATA=true
npm run dev
```

Open `http://localhost:3000/login` and sign in with either demo account (quick-fill buttons are shown on the login screen when `USE_DEMO_DATA=true`):

- **Admin (full Settings, OAuth, backfill):** `admin@pagetracker.local` / `admin123`
- **Viewer (read-only, no secrets/tokens):** `viewer@pagetracker.local` / `viewer123`

To regenerate demo data (either in Neon Postgres when `DATABASE_URL` is set, or locally in `.demo-store.json` when unset):

```bash
npm run seed:demo
```

---

## Production Setup

### 1. Environment Variables

Copy `.env.example` to `.env.local` (or set in Vercel Project Settings):

| Variable | Required | Description |
| --- | --- | --- |
| `NEXT_PUBLIC_APP_URL` | Yes | Public URL of PageTracker (e.g. `https://pagetracker.yourcompany.com`) |
| `USE_DEMO_DATA` | No | Set `false` in production; `true` enables demo mode/seed helpers |
| `DATABASE_URL` | Yes (prod) | Neon **pooled** Postgres connection string (`-pooler`) |
| `DATABASE_URL_UNPOOLED` | Yes (migrations) | Neon **direct** Postgres connection string (no `-pooler`) |
| `NEON_AUTH_BASE_URL` | Yes (prod) | Managed Neon Auth URL (from `neon deploy` / Neon Console) |
| `NEON_AUTH_COOKIE_SECRET` | Yes (prod) | 32+ char random secret (`openssl rand -base64 32`) |
| `ENCRYPTION_KEY` | Yes | 64-char hex key for AES-256-GCM (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`) |
| `CRON_SECRET` | Yes | Shared secret sent in `Authorization: Bearer <CRON_SECRET>` or `x-cron-secret` header |
| `INSTAGRAM_API_VERSION` | No | Defaults to `v25.0` (configured centrally in `src/lib/instagram/config.ts`) |
| `ADMIN_BOOTSTRAP_EMAIL` | No | First Neon Auth user with this email is auto-assigned `admin` role |

### 2. Provision Neon (Lakebase Postgres + Managed Neon Auth)

```bash
# Link or create a Neon project in an AWS region, then enable Managed Auth from neon.ts
neon deploy
neon env pull

# Run SQL schema + Row-Level Security migrations (uses DATABASE_URL_UNPOOLED)
npm run db:migrate

# Optional: load 15 demo city pages & 45-day history into Neon before connecting real accounts
npm run seed:demo
```

> **Row-Level Security:** Every query runs inside a transaction setting `app.user_role` (`admin` | `viewer` | `system`). Viewers read tracking data via `get_pages_safe()` and `get_app_config_safe()` and are blocked at both the database policy layer and API layer from reading `encrypted_token`, `encrypted_meta_app_secret`, or mutating settings. Locked `daily_records` are additionally guarded by a Postgres trigger (`trg_guard_locked_daily_record`) that rejects overwrites unless `app.allow_backfill = 'true'` is set by an admin backfill.

### 3. Create One Meta Developer App (Instagram API with Instagram Login)

PageTracker uses **ONLY** the Instagram API with Instagram Login (`graph.instagram.com`). Do **not** configure Facebook Login and do **not** link Facebook Pages.

1. Go to [Meta for Developers](https://developers.facebook.com/) → **My Apps** → **Create App**.
2. Choose **Other** → **Business** (or select the **Instagram** use case directly).
3. In the left sidebar, open **Instagram → API setup with Instagram login**.
4. Expand **Set up Instagram business login** and copy:
   - **Instagram App ID**
   - **Instagram App Secret**
5. Under **OAuth Redirect URIs**, paste your exact callback URL (also shown with a copy button in **Settings → Meta App**):
   - Local: `http://localhost:3000/api/instagram/oauth/callback`
   - Production: `https://pagetracker.yourcompany.com/api/instagram/oauth/callback`
6. Ensure ONLY these two scopes are requested/enabled:
   - `instagram_business_basic`
   - `instagram_business_manage_insights`
7. Open PageTracker → **Settings → Meta App**, enter the Instagram App ID & App Secret, and click **Save Meta App Settings**.

### 4. Add All 15 City Accounts as Instagram Testers

While your Meta app is in **Development Mode** (recommended for internal company dashboards so you don't need public App Review):

1. Ensure each of the 15 Instagram city accounts is switched to a **Professional account** (**Business** or **Creator**). Personal accounts are automatically rejected on `/me` validation.
2. In Meta App Dashboard, go to **App Roles → Roles → Add People → Instagram Tester**.
3. Enter the Instagram username of each of the 15 city accounts.
4. Log in to each city account on `instagram.com` (or the Instagram mobile app) → **Settings → Website permissions → Apps and websites → Tester Invites** → click **Accept**.
5. In PageTracker → **Settings → Accounts**:
   - Either import all 15 city names via **Import Cities CSV**, then click **Connect** on each row, or click **Add Account**.
   - Connect via **Connect with Instagram** (OAuth) OR **Paste token manually** (paste a token generated from Meta's *Generate Access Tokens* panel; PageTracker validates it against `/me`, exchanges if short-lived, and encrypts it at rest).

### 5. Verify a Single Account via CLI First

Before connecting all 15 accounts, verify one token directly from the terminal:

```bash
npm run test-account -- <YOUR_INSTAGRAM_ACCESS_TOKEN>
```

This calls `GET /me`, `GET /me/stories`, `GET /me/media` (filtering `media_product_type = REELS`), and `GET /{media-id}/insights` on the latest reel, printing raw verified responses and confirming `null` vs `0` handling.

### 6. Deploying to Render + Neon Postgres (Zero Per-Page Env Vars)

PageTracker ships with a ready-to-deploy Render Blueprint ([`render.yaml`](./render.yaml)). **You never put individual city page tokens or Instagram Account IDs into Render environment variables** — every page (handler name, city, IG Account ID, and Meta access token) is entered in **Settings → Accounts**, live-verified against Meta, encrypted server-side with **AES-256-GCM**, and stored permanently in **Neon Postgres**.

#### Step A: Create Your Neon Postgres Database
1. Create a free/Launch project in [Neon Console](https://console.neon.tech) (choose `ap-southeast-1` Singapore for lowest latency to India + Render Singapore).
2. Enable **Neon Auth** in your Neon project dashboard and copy:
   - `DATABASE_URL` (pooled `-pooler` connection string for app queries)
   - `DATABASE_URL_UNPOOLED` (direct connection string without `-pooler` for migrations)
   - `NEON_AUTH_BASE_URL` and `NEON_AUTH_COOKIE_SECRET` (32+ char secret)

#### Step B: Deploy via Render Blueprint (`render.yaml`)
1. Push this repo to GitHub/GitLab, open **Render → New → Blueprint**, and select the repo.
2. Render automatically provisions:
   - **`pagetracker-web`**: runs `npm ci --include=dev && npm run db:migrate && npm run build` on every deploy, exposes `/api/health`, and auto-generates strong `ENCRYPTION_KEY` + `CRON_SECRET`.
   - **4 Render Cron Jobs**:
     - `pagetracker-sync-safety` (`31 6,16 * * *` = 12:01 PM & 10:01 PM IST hybrid 2x/day safety sync; HR triggers instant updates anytime via **Sync Live Updates**)
     - `pagetracker-close-day` (`40 * * * *` = `:10` IST every hour -> locks at 10:10 PM IST before 10:30 PM manager check)
     - `pagetracker-close-month` (`0 5 * * *` = freezes month-end archives for YoY)
     - `pagetracker-refresh-tokens` (`0 4 * * *` = refreshes classic `IGAA…` tokens; skips never-expiring `EAA…` SUATs)
3. Enter **only** these 6 global platform variables in Render (never any page tokens!):
   - `NEXT_PUBLIC_APP_URL` (your Render service URL, e.g. `https://pagetracker-web.onrender.com`)
   - `DATABASE_URL`
   - `DATABASE_URL_UNPOOLED`
   - `NEON_AUTH_BASE_URL`
   - `NEON_AUTH_COOKIE_SECRET`
   - `ADMIN_BOOTSTRAP_EMAIL` (your primary Super Admin email; add 2–3 more Super Admin emails later in **Settings → Super Admins**)
   - Plus set `APP_URL` on the 4 Render cron jobs to your Render service URL.
4. Optional CLI preflight check anytime: `npm run db:status`.

#### Security Guarantees Built In
- **AES-256-GCM Encryption at Rest:** Every Meta access token & App Secret is encrypted with a random 96-bit IV + GCM auth tag before hitting Neon Postgres; production startup refuses placeholder example keys.
- **Zero Token Leakage:** Tokens are sent to `graph.facebook.com` via `Authorization: Bearer` headers (not URL query strings), never returned to browsers, and scrubbed by `redactSecrets()` across every error, sync log, alert, and audit entry.
- **Postgres Row-Level Security (RLS) + Append-Only Audit Logs:** Every table has RLS enabled, and `audit_logs` has an immutability trigger preventing `UPDATE`/`DELETE`.
- **Private Super Admin Access + Rate Limiting:** Only pre-authorized Super Admin emails can sign in; login, token verification, and secret-reveal endpoints are rate-limited and protected with strict HTTP security headers (`HSTS`, `X-Frame-Options: DENY`, `nosniff`).

### 7. Scheduled Jobs (Render Cron / Vercel Cron / `pg_cron`)

All cron endpoints require `Authorization: Bearer <CRON_SECRET>` or `x-cron-secret: <CRON_SECRET>`:

| Endpoint | Schedule | Purpose |
| --- | --- | --- |
| `GET /api/cron/sync-hourly` | `5 * * * *` (hourly) | Saves unseen live stories, ingests recent media, and runs tiered + stalest-first round-robin reel insights sync (0–7d every ~2h, 8–30d every ~12h, 31+d max 12/page/run) with daily/monthly snapshot upsert |
| `GET /api/cron/close-day` | `15 * * * *` (hourly) | Locks completed previous days once past the grace window (default 3h past midnight), raises `missed_day` alerts, and triggers month close when a cycle ends |
| `GET /api/cron/close-month` | `0 5 * * *` (daily) | Permanently locks Month-End Snapshots (`monthly_snapshots`) for fair multi-year Year-over-Year comparisons |
| `GET /api/cron/refresh-tokens` | `0 4 * * *` (daily) | Refreshes tokens >=30 days old; alerts if refresh fails or <7 days remain |

`vercel.json` is pre-configured for Vercel Cron (Vercel automatically sends `Authorization: Bearer $CRON_SECRET` when `CRON_SECRET` is configured in Vercel Environment Variables).

Alternatively, if triggering via Postgres `pg_cron` + `pg_net`:

```sql
SELECT cron.schedule(
  'pagetracker-sync-hourly',
  '5 * * * *',
  $$SELECT net.http_post(
    url := 'https://pagetracker.yourcompany.com/api/cron/sync-hourly',
    headers := '{"x-cron-secret": "YOUR_CRON_SECRET"}'::jsonb
  );$$
);
```

---

## Project Structure

```text
src/
├── lib/
│   ├── crypto/          # AES-256-GCM encryption, masking, HMAC OAuth state, timing-safe cron auth
│   ├── instagram/       # Single API config (v25.0, graph.instagram.com), OAuth + Graph client w/ backoff
│   ├── db/              # pg Pool + RLS transaction wrapper + unified Postgres / Demo repository
│   ├── auth/            # Managed Neon Auth + profile role sync + demo login fallback
│   ├── metrics/         # Timezone day/grace/cycle windows, status engine, headline & snapshot-delta views
│   ├── jobs/            # sync-hourly, close-day, refresh-tokens, admin backfill
│   └── demo/            # Deterministic 15-city x 45-day realistic dataset generator
├── components/          # AppShell (260px sidebar), StatusChip, ProgressBar, MetricCard, ModalDrawer
└── app/
    ├── login/           # Email + password login
    ├── (dashboard)/     # Overview, City Pages + Detail, Daily Tracker, History + Page Report, Reels, Alerts, Settings
    └── api/             # Auth, Instagram OAuth/manual token, Cron jobs, Backfill, Dashboard & Settings endpoints
db/migrations/0001_init.sql
scripts/                 # migrate.ts, seed-demo.ts, test-account.ts
```

---

## Documented Assumptions & Sensible Defaults

1. **Instagram Graph API Version (`v25.0`):** Verified against current Meta Instagram Platform docs; `views` is used (replacing deprecated `plays`/`impressions`). Centralized in `src/lib/instagram/config.ts` and overridable via `INSTAGRAM_API_VERSION`.
2. **Account Types Accepted:** Meta's Instagram Login `/me` returns `BUSINESS` or `MEDIA_CREATOR` (some docs also list `CREATOR`). PageTracker accepts all three and rejects `PERSONAL` or unknown types.
3. **Empty Metric Datasets (`NULL` vs `0`):** If `/{media-id}/insights` returns an empty `data` array or omits a metric, PageTracker stores `NULL` in `media_snapshots` and displays `—` in the UI—never `0`. If Meta rejects one metric in a batch request (error code `100`), PageTracker retries metrics individually so remaining supported metrics are still recorded.
4. **Incomplete Days Never Penalize Teams:** Days flagged `incomplete` (due to token expiration, zero successful syncs, or >=40% sync failures during the day + grace window) are excluded from the `completionPct` denominator and never trigger `missed_day` alerts. However, if a page already met both daily minimums despite intermittent sync errors, it still earns `complete`.
5. **Two Monthly Views Figures:**
   - **Cycle Reel Views (Headline):** Latest `views` sum across reels whose `posted_at` falls within the active cycle.
   - **Views Gained in Cycle (Snapshot Delta):** Sum of view gains during the cycle across *all* reels (including older reels posted prior to the cycle) computed from `latest_in_cycle - baseline_before_cycle`.
6. **Optional Monthly Views Target:** Defaults to `NULL` (empty) on pages so no target UI is shown unless explicitly configured in **Settings → Sync Rules**. In the demo dataset, 4 of the 15 cities have targets pre-filled so reviewers can verify both the target pacing/projection UI and the hidden-target state side by side.
7. **Demo Mode Persistence:** When `USE_DEMO_DATA=true` and `DATABASE_URL` is not yet configured, PageTracker runs against a local JSON store (`.demo-store.json`) seeded by the exact same 15-city × 45-day generator, so edits, alert resolutions, syncs, and backfills persist across refreshes. When `DATABASE_URL` is provided, all queries run directly against Neon Postgres with RLS.
8. **Team Invitations:** Inviting a user in **Settings → Team** pre-creates their `profiles` record with the selected `admin` or `viewer` role; when they sign in through Neon Auth with that email, their account automatically binds to that pre-assigned role.
