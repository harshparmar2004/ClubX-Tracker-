# ClubX Tracker

A private, full-stack Instagram operations and analytics dashboard built to track daily posting compliance, weekly consistency, reel performance, and monthly view growth across multiple Instagram pages from a single workspace.

---

## Highlights

- **Multi-Page Tracking:** Manage and monitor 15–50+ Instagram Professional accounts from one unified dashboard.
- **Daily & Weekly Compliance:** Track daily Story and Reel deliverables, progress percentages, live Reel links, and rolling 7-day fleet performance.
- **Monthly Views & Reel Analytics:** Monitor cumulative monthly Reel views, per-reel insights, month-by-month archives, and year-over-year comparisons.
- **Permanent History & Reports:** Interactive monthly calendar views, daily breakdowns, and exportable CSV / PDF reports per page.
- **Hybrid Sync Engine:** Trigger instant fleet-wide updates on demand directly from the dashboard, backed by lightweight automated background syncs.
- **In-App Account Vault:** Add, test, update, or remove Instagram pages and access tokens directly in **Settings → Accounts** — no redeploy or per-page environment variables required.
- **Adaptive Dark & Light UI:** Full theme switcher with persistent dark mode and light mode support.

---

## Tech Stack

- **Framework:** Next.js (App Router), React, TypeScript, Tailwind CSS
- **Database & Auth:** Neon Postgres + Managed Neon Auth
- **Charts & Exports:** Recharts, Lucide Icons, Framer Motion, jsPDF
- **Integration:** Official Meta / Instagram Graph API
- **Deployment:** Render (Web Service + Background Cron Jobs via `render.yaml`)

---

## Prerequisites

Before running or deploying, make sure you have:

1. **Node.js 20+** and `npm`
2. A **Neon** project with **Postgres** and **Neon Auth** enabled
3. A **Meta Developer App** configured with Instagram Business permissions (`instagram_basic` and `instagram_manage_insights`)
4. **Instagram Professional (Business)** accounts added to your Meta Business Portfolio
5. A **Render** account connected to this GitHub repository (for production hosting)

---

## Local Development Setup

### 1. Clone & Install

```bash
git clone https://github.com/harshparmar2004/ClubX-Tracker-.git
cd ClubX-Tracker-
npm install
```

### 2. Configure Environment Variables

Copy the template and populate your local values:

```bash
cp .env.example .env.local
```

Required variables (see `.env.example` for format):

| Variable | Purpose |
| --- | --- |
| `NEXT_PUBLIC_APP_URL` | Public URL of the app (`http://localhost:3000` locally) |
| `USE_DEMO_DATA` | Set `false` for live mode (`true` for local demo data preview) |
| `DATABASE_URL` | Neon pooled Postgres connection string |
| `DATABASE_URL_UNPOOLED` | Neon direct Postgres connection string (used for migrations) |
| `NEON_AUTH_BASE_URL` | Managed Neon Auth endpoint URL |
| `NEON_AUTH_COOKIE_SECRET` | Random 32+ character secret for session cookies |
| `ENCRYPTION_KEY` | 64-character hex master key for encrypting stored credentials |
| `CRON_SECRET` | Shared secret for securing scheduled background jobs |
| `ADMIN_BOOTSTRAP_EMAIL` | Primary admin email address |
| `INSTAGRAM_API_VERSION` | Meta Graph API version (default `v25.0`) |

Generate fresh cryptographic secrets locally when needed:

```bash
node -e "const c=require('crypto'); console.log('ENCRYPTION_KEY=' + c.randomBytes(32).toString('hex')); console.log('NEON_AUTH_COOKIE_SECRET=' + c.randomBytes(32).toString('base64')); console.log('CRON_SECRET=' + c.randomBytes(32).toString('hex'));"
```

### 3. Run Database Migrations & Start

```bash
npm run db:migrate
npm run dev
```

Open `http://localhost:3000` in your browser.

---

## Production Deployment (Render + Neon)

All per-page credentials are managed inside the app and persisted in Neon Postgres, so you only configure the global platform variables once during deployment.

### 1. Prepare Neon

1. Create a Neon project (recommended region: **Singapore / `ap-southeast-1`**).
2. Copy both the **pooled** (`DATABASE_URL`) and **direct** (`DATABASE_URL_UNPOOLED`) connection strings.
3. Enable **Neon Auth**, copy the Auth URL (`NEON_AUTH_BASE_URL`), and create your initial admin user matching `ADMIN_BOOTSTRAP_EMAIL`.

### 2. Deploy on Render

- **Blueprint (Recommended):** In Render, select **New + → Blueprint** and connect this repository. `render.yaml` provisions the web service and scheduled background jobs automatically, running migrations on every deploy (`npm ci --include=dev && npm run db:migrate && npm run build`).
- **Manual Web Service:** Configure the build command `npm ci --include=dev && npm run db:migrate && npm run build`, start command `npm run start`, health check `/api/health`, and add the global environment variables listed above.

### 3. Post-Deploy Verification

1. Add your live Render domain (without a trailing slash) to **Neon Console → Auth → Settings → Trusted Domains**.
2. Open `https://<your-render-domain>/api/health` to confirm database connectivity and vault readiness.
3. Sign in at `/login` with your admin credentials.

---

## Onboarding Instagram Pages

1. Switch each Instagram account to **Professional → Business** and ensure the profile is **Public**.
2. Add the accounts to your **Meta Business Portfolio** and grant **`instagram_basic`** and **`instagram_manage_insights`** access in your Meta App.
3. In ClubX Tracker, open **Settings → Accounts**:
   - Enter the handler name, page/city label, Instagram Account ID, and access token.
   - Click **Test Token Only** to verify live API & Insights connectivity.
   - Click **Verify, Encrypt & Save Page** to store the account and trigger an immediate sync.
4. Use **Sync Live Updates** in the Daily Tracker whenever you want an instant refresh across all connected pages.

---

## Useful Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start local development server |
| `npm run build` | Build production bundle |
| `npm run start` | Run production server |
| `npm run typecheck` | Run TypeScript type checks |
| `npm run db:migrate` | Apply pending database migrations |
| `npm run db:status` | Check database and environment readiness |

---

## License

Private internal project. All rights reserved.
