# Plan: Weekly Performance Report Email Cron Service

> **Status:** 🔴 **INCOMPLETE / PLANNED**
> **Created:** 2026-12-11 17:17:18 +05:30
> **Last Updated:** 2026-12-11
> **Target Source Files:** `supabase/migrations/`, `src/lib/db/database.types.ts`, `src/lib/cronAuth.ts`, `src/lib/reports/`, `src/app/api/cron/chat-notifications/route.ts`, `src/app/api/cron/weekly-reports/route.ts`, `src/app/api/emails/weeklyReport.ts`, `src/app/api/mailing/weekly-reports/route.ts`, `src/app/api/mailing/unsubscribe/route.ts`, `src/app/api/reports/get/route.ts`, `src/app/api/reports/send/route.ts`, `src/app/unsubscribe/page.tsx`, `.env.example`, `tests/weekly-report-cron.test.mjs`, `docs/systems/`
> **Prerequisites:** [2026-11-23_120259_delayed_chat_email_notifications.md](./2026-11-23_120259_delayed_chat_email_notifications.md), [2026-12-04_104045_consolidate_rum_distributions_into_history.md](./2026-12-04_104045_consolidate_rum_distributions_into_history.md)
> **Related ADR:** [ADR-0014: Weekly Performance Report Email Cron Service](../adr/0014-weekly-report-email-cron-service.md), [ADR-0003](../adr/0003-delayed-chat-email-notifications.md), [ADR-0006](../adr/0006-hot-cold-rum-history-retention.md), [ADR-0011](../adr/0011-workers-ai-generation-replaces-gemini.md)
> **Related System Dossier:** [analytics-pipeline.md](../systems/analytics-pipeline.md)

---

## Phase Objectives & Progress Checklist

- [ ] **Phase 1: Database Migration (`report_jobs` Queue, Mailing Fixes, `pg_cron` Dispatcher & Types)**
  - [ ] Generate a strictly monotonic migration via `pnpm run db:new weekly_report_cron_service` (14-digit UTC timestamp).
  - [ ] Update `public.set_email_reporting(uuid, jsonb)` to trim `optional_email`, coerce blank strings (`''` and `'null'`) to `NULL`, and mask/validate `report_verbosity` (`0..7`).
  - [ ] Update `public.get_mailing_list()` (`service_role` only) to filter `o.order_status = true` and `(er.report_verbosity & 7) > 0`, fix blank `optional_email` fallback (`COALESCE(NULLIF(NULLIF(btrim(er.optional_email), ''), 'null'), u.email::text)`), and deduplicate `(o.website_name, lower(email))` via `bit_or`.
  - [ ] Add `public.unsubscribe_weekly_report(p_domain text, p_email text)` (`SECURITY DEFINER`, `service_role` only) to delete matching `email_reporting` rows whether matched by `optional_email` or fallback primary `auth.users.email`.
  - [ ] Create `public.report_jobs` table (`UNIQUE (run_id, domain)`, partial indexes `report_jobs_due_idx` and `report_jobs_stalled_idx`, RLS enabled, `service_role` grants only).
  - [ ] Implement queue and checkpoint RPCs (`service_role` only): `enqueue_weekly_report_jobs`, `claim_due_report_jobs`, `dispatch_due_report_jobs`, `complete_report_job`, `reschedule_report_job`, and `fail_report_job`.
  - [ ] Register `pg_cron` jobs `weekly-report-enqueue` (`0 5 * * 1`) and `weekly-report-dispatch` (`* * * * *`) with `pg_net` using Supabase Vault (`weekly_report_service_url` / `cron_secret`) and `current_setting('app.settings.*')` fallback.
  - [ ] Regenerate `src/lib/db/database.types.ts` via `./node_modules/.bin/supabase gen types typescript --local > src/lib/db/database.types.ts`.

- [ ] **Phase 2: Shared Cron Auth & Core Report Pipeline (`src/lib/reports/`)**
  - [ ] Extract shared bearer/webhook authorization helper into `src/lib/cronAuth.ts` and reuse it in both [chat-notifications](../../src/app/api/cron/chat-notifications/route.ts) and the new weekly reports cron route.
  - [ ] Create `src/lib/reports/types.ts` mirroring `ReportVerbosity`, `PercentileStats`, `MetricByDevice`, `AggregatedDailyRecord`, `DomainHistory`, `AnalyticsSummary`, `ReportStage`, `ReportRecipient`, `ReportJobRecord`, and `ReportJobResult`.
  - [ ] Create `src/lib/reports/history.ts` querying `public.get_rum_history(p_domain, p_from, p_to)` for `[today_utc - days, today_utc - 1]`, normalizing `{}` device maps to `null` device entries and ignoring `distributions`.
  - [ ] Create `src/lib/reports/analytics.ts` porting `process_web_metrics_history_data` (trends, linear regression slope and R2, median-halves % change, confidence flags, day-over-day anomalies, latest-day mobile-vs-desktop `segment_gaps`, top-5 `worst_days`) and `proceduralReport`.
  - [ ] Create `src/lib/reports/prompt.ts` and `src/lib/reports/summary.ts` porting the CWV system prompt and OpenRouter chat completion client (`OPENROUTER_API_KEY`, `LLM_MODEL_NAME`, default `openrouter/free`, `temperature: 0`, `seed: 0`, `reasoning: { effort: "none" }`, 30s timeout).
  - [ ] Create `src/lib/reports/charts.ts` calling `https://quickchart.io/chart` (width `720`, height `300`, PNG, 10s timeout) for `LCP`, `INP`, and `CLS` mobile/desktop p75 trends and emitting camelCase Resend v6 `Attachment` objects (`contentId`, `contentType`, `filename`, `content`).
  - [ ] Create `src/lib/reports/unsubscribe.ts` implementing HMAC-SHA256 signed token generation/verification (`REPORT_UNSUBSCRIBE_SECRET` with `timingSafeEqual`).
  - [ ] Create `src/lib/reports/pipeline.ts` implementing the 4-stage resumable state machine (`collect_data` -> `process_data` -> `generate_summary` -> `send_emails` -> `completed`) with per-recipient email pruning so retries never double-send.

- [ ] **Phase 3: Resend Email Rendering & Cron Execution Route**
  - [ ] Create `src/app/api/emails/weeklyReport.ts` porting the responsive 720px HTML email shell (`base.html`, `summary.html`, `metric_graphs.html`), `Speedy-site-logo-dark.png`, HTML escaping, CID inline trend graphs, JSON attachments (`analytics.json` for bit `2`, `history.json` for bit `4`), personalized signed `unsubscribe_url` + RFC 8058 `List-Unsubscribe` headers, and `sendReportFailureReviewEmail`.
  - [ ] Create `src/app/api/cron/weekly-reports/route.ts` (`POST` handler gated by `isAuthorizedCronRequest`) supporting both `pg_net` per-job `{ job_id }` execution and manual/local `{ action: "enqueue" | "dispatch" }` or batch claim fallback, plus retry backoff (`reschedule_report_job`), terminal failure marking (`fail_report_job`), and failure review email alerts.

- [ ] **Phase 4: Mailing Settings Security Hardening & Signed Unsubscribe Flow**
  - [ ] Enforce `authorizeRumSite(order_id)` in [weekly-reports](../../src/app/api/mailing/weekly-reports/route.ts), [reports/get](../../src/app/api/reports/get/route.ts), and [reports/send](../../src/app/api/reports/send/route.ts); validate email format and sanitize/mask `report_verbosity` in `POST /api/mailing/weekly-reports`.
  - [ ] Create `src/app/api/mailing/unsubscribe/route.ts` (`GET` token inspection and `POST` one-click unsubscribe executing `unsubscribe_weekly_report`).
  - [ ] Create `src/app/unsubscribe/page.tsx` providing a clean unsubscribe confirmation and error UI for `?token=...` links.
  - [ ] Update [.env.example](../../.env.example) with `OPENROUTER_API_KEY`, `LLM_MODEL_NAME`, `EMAIL_REPORT`, `EMAIL_REPLY`, `EMAIL_DEVELOPER`, and `REPORT_UNSUBSCRIBE_SECRET`.

- [ ] **Phase 5: Automated Tests, Quality Gates & Documentation Sync**
  - [ ] Add `tests/weekly-report-cron.test.mjs` covering auth rejection, `get_rum_history` normalization, analytics calculation parity, OpenRouter/QuickChart gating by verbosity bits (`1`, `2`, `4`, `7`), per-recipient pruning and retry checkpointing, empty-history failure review dispatch, `authorizeRumSite` enforcement on `/api/mailing/weekly-reports`, and signed `/api/mailing/unsubscribe` validation.
  - [ ] Update `docs/systems/weekly-report-notifications.md`, [docs/systems/README.md](../systems/README.md), [docs/runbooks/RB-01-deployment-and-rollback.md](../runbooks/RB-01-deployment-and-rollback.md) (Vault/GUC + secret setup), and [docs/IMPACT-LOG.md](../IMPACT-LOG.md).
  - [ ] Run `pnpm test`, `pnpm run lint`, `pnpm run typecheck`, `pnpm run build`, and verify zero em-dashes across all touched files.

---

## 1. Architecture & Component Mapping

This implementation brings the pipeline documented in `/home/victor/Projects/metrics-analysis/docs/systems/supabase-migration.md` into `Speedy_Site_SaaS` in alignment with [ADR-0014](../adr/0014-weekly-report-email-cron-service.md):

| Migration Spec Component | `Speedy_Site_SaaS` Implementation Target | Key Adaptation |
| :--- | :--- | :--- |
| Weekly schedule (`0 5 * * 1`) | `pg_cron` (`weekly-report-enqueue`) -> `public.enqueue_weekly_report_jobs(7)` | Groups active paid sites (`order_status = true`) with sanitized email fallback |
| Queue & deduplication | `public.report_jobs` (`UNIQUE (run_id, domain)`) + `dispatch_due_report_jobs(4)` | `FOR UPDATE SKIP LOCKED` + 5-min visibility timeout (`locked_at`) |
| `get_daily_history` (`rum_history_new`) | `src/lib/reports/history.ts` -> `public.get_rum_history(p_domain, p_from, p_to)` | Reads live canonical facts ([ADR-0005](../adr/0005-focused-rum-dashboard-and-data-retirement.md), [ADR-0006](../adr/0006-hot-cold-rum-history-retention.md)); avoids stale `rum_history_new` |
| Edge Function `process-report-job` | `POST /api/cron/weekly-reports` + `src/lib/reports/pipeline.ts` | Matches [ADR-0003](../adr/0003-delayed-chat-email-notifications.md) `pg_cron` + `pg_net` -> Next.js `/api/cron/*` topology |
| LLM summary (`llm_call`) | `src/lib/reports/summary.ts` (OpenRouter API) | Scoped exception to [ADR-0011](../adr/0011-workers-ai-generation-replaces-gemini.md) documented in [ADR-0014](../adr/0014-weekly-report-email-cron-service.md) |
| Charts & email (`rendering.py`, `client.py`) | `src/lib/reports/charts.ts` + `src/app/api/emails/weeklyReport.ts` | Per-recipient Resend v6 `Attachment` (`contentId`/`contentType`), personalized signed unsubscribe |
| Unsubscribe (`# TODO`) | `src/lib/reports/unsubscribe.ts` + `src/app/api/mailing/unsubscribe/route.ts` + `src/app/unsubscribe/page.tsx` | HMAC-SHA256 signed token + RFC 8058 one-click unsubscribe |

```mermaid
flowchart LR
    CronEnqueue["pg_cron (0 5 * * 1)"] -->|"SELECT enqueue_weekly_report_jobs(7)"| Mailing["public.get_mailing_list()"]
    Mailing -->|"INSERT ON CONFLICT DO NOTHING"| Jobs[("public.report_jobs")]
    CronDispatch["pg_cron (* * * * *)"] -->|"SELECT dispatch_due_report_jobs(4)"| Jobs
    Jobs -->|"net.http_post {job_id} + Bearer"| CronAPI["POST /api/cron/weekly-reports"]
    CronAPI -->|"get_rum_history RPC"| History[("Canonical RUM Facts")]
    CronAPI -->|"Verbosity & 1 or 2"| Analytics["src/lib/reports/analytics.ts"]
    CronAPI -->|"Verbosity & 1"| OpenRouter["OpenRouter API"]
    CronAPI -->|"LCP/INP/CLS PNGs"| QuickChart["QuickChart API"]
    CronAPI -->|"Per-recipient HTML + CID + JSON"| Resend["Resend API"]
    CronAPI -->|"complete / reschedule / fail RPC"| Jobs
```

---

## 2. Database Schema & RPC Specifications (Phase 1)

### 2.1 Mailing List Hygiene & Unsubscribe RPC

1. **`public.set_email_reporting(p_order_id uuid, p_entries jsonb)`**:
   - Trim `x.optional_email`, convert empty string or `'null'` to `NULL`, and mask `(x.report_verbosity & 7)`.
   - Skip inserting any entry where `(x.report_verbosity & 7) <= 0`.

2. **`public.get_mailing_list()`**:
   - Returns `TABLE(website_name text, email text, report_verbosity integer)` (`SECURITY DEFINER`, `SET search_path = public`, `service_role` execute only).
   - Joins `public.email_reporting er` -> `public.orders o` -> `auth.users u`:
     - Filter `o.order_status = true` and `(er.report_verbosity & 7) > 0`.
     - Compute `email = lower(btrim(COALESCE(NULLIF(NULLIF(btrim(er.optional_email), ''), 'null'), u.email::text)))`.
     - Filter `email IS NOT NULL AND email <> ''`.
     - Group by `(o.website_name, email)` and aggregate `bit_or(er.report_verbosity & 7)::integer AS report_verbosity` so duplicate rules for one site/email send a single merged report.

3. **`public.unsubscribe_weekly_report(p_domain text, p_email text)`**:
   - Deletes rows in `public.email_reporting er` joined with `public.orders o` and `auth.users u` where `lower(o.website_name) = lower(btrim(p_domain))` and resolved recipient email equals `lower(btrim(p_email))`.
   - Returns deleted row count (`integer`). Restricted to `service_role`.

### 2.2 Queue Table (`public.report_jobs`)

```sql
CREATE TABLE IF NOT EXISTS public.report_jobs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id text NOT NULL,
    domain text NOT NULL,
    days integer NOT NULL DEFAULT 7 CHECK (days >= 1 AND days <= 90),
    stage text NOT NULL DEFAULT 'collect_data'
        CHECK (stage IN ('collect_data', 'process_data', 'generate_summary', 'send_emails', 'completed')),
    status text NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'processing', 'completed', 'failed')),
    recipients jsonb NOT NULL DEFAULT '[]'::jsonb,
    history jsonb,
    analytics jsonb,
    summary text,
    retries integer NOT NULL DEFAULT 0 CHECK (retries >= 0),
    max_retries integer NOT NULL DEFAULT 3 CHECK (max_retries >= 0),
    next_run_at timestamptz NOT NULL DEFAULT now(),
    locked_at timestamptz,
    error_message text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT report_jobs_run_domain_unique UNIQUE (run_id, domain)
);

CREATE INDEX IF NOT EXISTS report_jobs_due_idx
    ON public.report_jobs (next_run_at)
    WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS report_jobs_stalled_idx
    ON public.report_jobs (locked_at)
    WHERE status = 'processing';
```

- Enable RLS (`ALTER TABLE public.report_jobs ENABLE ROW LEVEL SECURITY;`).
- Revoke all privileges from `PUBLIC`, `anon`, and `authenticated`; grant `SELECT, INSERT, UPDATE, DELETE` to `service_role`.

### 2.3 Queue Management & `pg_cron` Dispatcher

- **`enqueue_weekly_report_jobs(p_days integer DEFAULT 7)`**:
  - Uses `v_run_id := to_char(now() AT TIME ZONE 'UTC', 'IYYY-"W"IW')`.
  - Aggregates `public.get_mailing_list()` by `website_name` into `recipients` JSONB `[ { "email": ..., "report_verbosity": ... } ]`.
  - Inserts into `public.report_jobs` with `ON CONFLICT (run_id, domain) DO NOTHING`.
- **`claim_due_report_jobs(p_batch_size integer DEFAULT 4)`**:
  - First reclaims rows where `status = 'processing' AND locked_at < now() - interval '5 minutes'`:
    - If `retries < max_retries`: increments `retries`, sets `status = 'pending'`, `locked_at = null`, `next_run_at = now() + make_interval(secs => least(300, 10 * power(2, retries)::integer))`, `error_message = 'Stalled processing lock reclaimed'`.
    - Else: marks `status = 'failed'`, `locked_at = null`, `error_message = 'Exceeded max retries after processing stall'`.
  - Claims up to `p_batch_size` due rows (`status = 'pending' AND next_run_at <= now()`) ordered by `next_run_at ASC` using `FOR UPDATE SKIP LOCKED`, updates them to `status = 'processing', locked_at = now(), updated_at = now()`, and returns `SETOF public.report_jobs`.
- **`dispatch_due_report_jobs(p_batch_size integer DEFAULT 4)`**:
  - Calls `claim_due_report_jobs(p_batch_size)`.
  - Resolves base URL and bearer token from `vault.decrypted_secrets` (`weekly_report_service_url` / `service_url` and `cron_secret`), falling back to `current_setting('app.settings.service_url', true)` and `current_setting('app.settings.cron_secret', true)` (matching [20261123000002_delayed_chat_notifications.sql](../../supabase/migrations/20261123000002_delayed_chat_notifications.sql)).
  - If URL or bearer token is empty, raises an explicit warning/exception rather than firing unauthenticated `http_post` calls (or rolls back claimed jobs cleanly).
  - For each claimed row, calls `net.http_post` to `<service_url>/api/cron/weekly-reports` with `body := jsonb_build_object('job_id', claimed.id)` and `Authorization: Bearer <secret>`.
- **Transition RPCs (`complete_report_job`, `reschedule_report_job`, `fail_report_job`)**:
  - `complete_report_job(p_job_id, p_history, p_analytics, p_summary)`: sets `stage = 'completed'`, `status = 'completed'`, `recipients = '[]'::jsonb`, `locked_at = null`, `error_message = null`, `updated_at = now()`.
  - `reschedule_report_job(p_job_id, p_stage, p_recipients, p_history, p_analytics, p_summary, p_error)`: increments `retries`, sets `status = 'pending'`, `locked_at = null`, `next_run_at = now() + make_interval(secs => least(300, 10 * power(2, retries)::integer))`, persists `stage`, `recipients`, `history`, `analytics`, `summary`, and `error_message`.
  - `fail_report_job(p_job_id, p_stage, p_recipients, p_error)`: sets `status = 'failed'`, `locked_at = null`, persists `stage`, `recipients`, `error_message`, `updated_at = now()`.
- **`pg_cron` Schedules**:
  - Wrap with `IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron')` + `EXCEPTION WHEN OTHERS` guard matching existing migrations.
  - `'weekly-report-enqueue'` -> `'0 5 * * 1'` -> `SELECT public.enqueue_weekly_report_jobs(7);`
  - `'weekly-report-dispatch'` -> `'* * * * *'` -> `SELECT public.dispatch_due_report_jobs(4);`

---

## 3. Application Modules & Route Contracts (Phases 2, 3, and 4)

### 3.1 History Adapter (`src/lib/reports/history.ts`)

- Compute UTC date bounds: `todayUtc = new Date()` truncated to UTC `YYYY-MM-DD`; `p_to = todayUtc - 1 day`, `p_from = todayUtc - days`.
- Invoke `worker.rpc("get_rum_history", { p_domain: domain, p_from, p_to })`.
- Transform each returned row `{ day, cls, fcp, inp, lcp, ttfb, distributions }`:
  - Drop `distributions`.
  - Normalize each metric object (`cls`, `fcp`, `inp`, `lcp`, `ttfb`) into `MetricByDevice`: extract `mobile`, `tablet`, `desktop`, `unknown` if present with `samples > 0` and numeric `p50..p99`, else `null`.
  - If all 4 device buckets for a metric are `null`, set the metric field to `null` (preserving `DomainHistory` contract parity).
- Note on hot/cold tiering: [ADR-0006](../adr/0006-hot-cold-rum-history-retention.md) covers 7-day raw retention plus future cold snapshots (`rum_daily_snapshots`). While `p_days = 7` reads inside the hot window, future cold snapshot integration inside `get_rum_history` automatically covers `days > 7` without changing `history.ts`.

### 3.2 Analytics Engine (`src/lib/reports/analytics.ts`)

Port exact deterministic computations from `metrics-analysis/src/lib/analytics.py`:
- Default dimensions: `devices = ["mobile", "desktop"]`, `percentiles = ["p75"]`, metrics = `["lcp", "cls", "fcp", "inp", "ttfb"]`.
- Threshold constants:
  - `METRIC_SLOPE_THRESHOLDS`: `{ lcp: 25.0, cls: 0.001, fcp: 20.0, inp: 3.0, ttfb: 5.0 }`
  - `METRIC_POOR_THRESHOLDS`: `{ lcp: 4000.0, cls: 0.25, fcp: 3000.0, inp: 500.0, ttfb: 1800.0 }`
  - `MIN_TREND_DATA_POINTS = 2`, `MIN_CONFIDENCE_DATA_POINTS = 3`, `MIN_CONFIDENCE_SAMPLES = 30`, `MIN_CONFIDENCE_R2 = 0.5`, `ANOMALY_DELTA_THRESHOLD_PCT = 20.0`.
- Outputs `AnalyticsSummary`:
  - `trends`: OLS slope & `r2` (clamped `[0, 1]`), `median_halves_change_pct`, `confidence` (`"sufficient" | "low"`), `low_confidence_reasons`, `direction`.
  - `segment_gaps`: latest-day mobile-vs-desktop `(mobile - desktop) / desktop * 100`.
  - `worst_days`: top 5 worst points ranked descending by `value / METRIC_POOR_THRESHOLDS[metric]`.
  - `anomalies`: consecutive-day changes with `abs(delta_pct) >= 20.0`.
- Also export `proceduralReport(analyticsData)` for deterministic plain-text summaries (used in testing and optional fallback).

### 3.3 OpenRouter Summary Generator (`src/lib/reports/prompt.ts` & `src/lib/reports/summary.ts`)

- Port `metrics-analysis/src/lib/llm/prompt.template` verbatim (replacing any en-dash `4–8` with ASCII `4-8`) and embed the compact `AnalyticsSummary` schema reference.
- Call `https://openrouter.ai/api/v1/chat/completions` with:
  - `Authorization: Bearer ${process.env.OPENROUTER_API_KEY}`
  - `models`: parsed from `process.env.LLM_MODEL_NAME` (comma-separated) or `["openrouter/free"]`
  - `temperature: 0`, `seed: 0`, `reasoning: { effort: "none" }`
  - `signal: AbortSignal.timeout(30_000)`
- Validate non-empty `choices[0]?.message?.content`; throw structured errors on non-2xx responses or empty content so `pipeline.ts` triggers `reschedule_report_job`.

### 3.4 QuickChart PNGs & Resend Email Delivery (`src/lib/reports/charts.ts` & `src/app/api/emails/weeklyReport.ts`)

- **Charts (`charts.ts`)**:
  - Render `LCP`, `INP`, and `CLS` line charts via parallel `fetch("https://quickchart.io/chart", { method: "POST", signal: AbortSignal.timeout(10_000), ... })` (`width: 720`, `height: 300`, `format: "png"`).
  - Return Resend v6 `Attachment` objects using camelCase fields (`filename`, `content` base64, `contentType: "image/png"`, `contentId: "web-vitals-{metric}-chart"`).
- **Email Builder & Sender (`weeklyReport.ts`)**:
  - Escape all interpolated text (`domain`, `ai_summary`, URLs) before HTML injection.
  - Use logo `${baseAddress}/images/logos/Speedy-site-logo-dark.png`, dashboard link `${baseAddress}/dashboard/rum/web-vitals?site=${encodeURIComponent(domain)}`, and signed unsubscribe URL `${baseAddress}/unsubscribe?token=${token}`.
  - Attach `analytics.json` when `(verbosity & ReportVerbosity.analytics) !== 0` and `history.json` when `(verbosity & ReportVerbosity.raw_data) !== 0` (matching `metrics-analysis`, where `summary` is rendered inline in HTML rather than as a `.json` attachment).
  - **Send per recipient** (with `headers: { "List-Unsubscribe": "<...>", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" }`) so each email gets its own signed unsubscribe link and recipient addresses are never exposed in shared `To:` headers.
  - Export `sendReportFailureReviewEmail(job, errorDetail)` sending to `[EMAIL_REPLY, EMAIL_DEVELOPER]` with a JSON failure diagnostic attachment.

### 3.5 Resumable Pipeline & Cron Endpoint (`src/lib/reports/pipeline.ts` & `src/app/api/cron/weekly-reports/route.ts`)

- **`pipeline.ts`**:
  - Implements `processReportJob(job)`:
    1. Exit early if `job.recipients.length === 0`.
    2. `collect_data`: fetch history if `job.stage === 'collect_data' || job.history === null`. Empty history returns `{ status: "failed", ... }`.
    3. `process_data`: compute `analytics` if any remaining recipient has bit `1` (`summary`) or bit `2` (`analytics`) and `job.analytics === null`.
    4. `generate_summary`: call OpenRouter if any remaining recipient has bit `1` (`summary`) and `job.summary === null`.
    5. `send_emails`: build domain attachments (`analytics.json`, `history.json`, QuickChart PNGs) once per verbosity group, then send per recipient and remove each successfully delivered recipient from `job.recipients` immediately so partial failures checkpoint cleanly.
- **`POST /api/cron/weekly-reports`**:
  - Authorized via shared `isAuthorizedCronRequest(req)` (`CRON_SECRET_TOKEN` or `ADMIN_WEBHOOK_SECRET`) from `src/lib/cronAuth.ts`.
  - If `{ job_id }` is supplied: load job row, verify `status` is not `'completed'` or `'failed'`, run `processReportJob`, and apply `complete_report_job`, `reschedule_report_job` (or `fail_report_job` + `sendReportFailureReviewEmail` when `retries >= max_retries`), or `fail_report_job` + `sendReportFailureReviewEmail`.
  - If `{ action: "enqueue", days }` or `{}` is supplied (admin/smoke trigger): support calling `enqueue_weekly_report_jobs` or `claim_due_report_jobs(4)` and processing claimed jobs.

### 3.6 Mailing Settings Security & Signed Unsubscribe (`src/app/api/mailing/`, `src/app/api/reports/`, `src/app/unsubscribe/`)

- **Auth-gate existing routes**:
  - Update [src/app/api/mailing/weekly-reports/route.ts](../../src/app/api/mailing/weekly-reports/route.ts) (`GET` and `POST`), [src/app/api/reports/get/route.ts](../../src/app/api/reports/get/route.ts), and [src/app/api/reports/send/route.ts](../../src/app/api/reports/send/route.ts) to call `authorizeRumSite(order_id)` before accessing `email_reporting` or calling `set_email_reporting`.
  - Validate recipient email syntax (when non-empty) and clamp/validate `report_verbosity` bits (`0..7`) in `POST /api/mailing/weekly-reports`.
- **Signed Unsubscribe (`src/lib/reports/unsubscribe.ts`, `/api/mailing/unsubscribe`, `/unsubscribe`)**:
  - Token format: base64url JSON `{ domain, email, exp }` + `.` + HMAC-SHA256 signature using `REPORT_UNSUBSCRIBE_SECRET` (fallback `CRON_SECRET_TOKEN` only if unset in dev, fail closed in production if neither is configured). Verified with `crypto.timingSafeEqual`.
  - `GET /api/mailing/unsubscribe?token=...` validates token and returns `{ valid, domain, maskedEmail }` without mutating state (protects against email link scanners pre-fetching GET URLs!).
  - `POST /api/mailing/unsubscribe` (accepts `?token=...` for RFC 8058 one-click email clients OR JSON `{ token }` from `/unsubscribe` page) verifies token, calls `unsubscribe_weekly_report(domain, email)`, and returns 200.
  - `src/app/unsubscribe/page.tsx` renders the site domain and a "Confirm Unsubscribe" button that submits `POST /api/mailing/unsubscribe` (avoiding accidental scanner unsubscribes on `GET`), plus clean expired/invalid token feedback and link to `/dashboard/settings`.

---

## 4. Environment & Secrets Checklist

Add to [.env.example](../../.env.example) (and configure in Vercel/Next.js + Supabase Vault before enabling `pg_cron` dispatch):

- `OPENROUTER_API_KEY` (OpenRouter secret for `generate_summary`)
- `LLM_MODEL_NAME` (optional override; defaults to `openrouter/free`)
- `EMAIL_REPORT` (sender address, e.g. `weekly-report@speedy.site`)
- `EMAIL_REPLY` (reply-to and failure alert recipient)
- `EMAIL_DEVELOPER` (developer failure alert recipient)
- `REPORT_UNSUBSCRIBE_SECRET` (HMAC secret for signed unsubscribe tokens)
- Supabase Vault secrets (or `app.settings.*` in local dev): `weekly_report_service_url`, `cron_secret`

---

## 5. Verification Gate

1. **Automated Tests (`pnpm test`)**:
   - Execute `node --import ./tests/register.mjs --test tests/weekly-report-cron.test.mjs tests/delayed-chat-notifications.test.mjs` and full `pnpm test`.
   - Confirm:
     - Unauthorized cron and mailing configuration calls return `401`/`403`.
     - `get_rum_history` empty device objects normalize cleanly and compute identical trends, gaps, worst days, and anomalies as `metrics-analysis`.
     - Verbosity flags `1`, `2`, `4`, `7` control OpenRouter calls, HTML sections, `analytics.json`, and `history.json` accurately.
     - Mid-batch email send failure removes delivered recipients and retries only remaining recipients without duplicate sends.
     - Empty history marks job `failed` and dispatches failure review email.
     - Tampered or expired unsubscribe tokens are rejected (`400`/`403`), while valid `POST /api/mailing/unsubscribe` removes both primary-fallback and explicit `optional_email` rows.
2. **Type, Lint & Build Gates**:
   - `./node_modules/.bin/supabase gen types typescript --local > src/lib/db/database.types.ts` (when local Supabase is running).
   - `pnpm run typecheck` passes with zero errors.
   - `pnpm run lint` passes with zero errors.
   - `pnpm run build` compiles cleanly including `/unsubscribe` and `/api/cron/weekly-reports`.
3. **Repository Hygienes**:
   - Confirm zero em-dashes in all modified/created files (`rg -n $'\u2014' ...`).
   - Confirm `docs/systems/weekly-report-notifications.md`, [docs/systems/README.md](../systems/README.md), [docs/plans/README.md](./README.md), and [docs/IMPACT-LOG.md](../IMPACT-LOG.md) are updated when implementation completes.
