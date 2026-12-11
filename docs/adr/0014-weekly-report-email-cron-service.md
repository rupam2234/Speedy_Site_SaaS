# ADR-0014: Weekly Performance Report Email Cron Service

> **Status:** Accepted
> **Date:** 2026-12-11
> **Decision-Makers:** Core Engineering Team
> **Supersedes:** None
> **Refines:** [ADR-0011](./0011-workers-ai-generation-replaces-gemini.md) (scopes Workers AI exclusivity to interactive assistant and plugin analysis; authorizes OpenRouter for scheduled weekly report summaries)

---

## 1. Context

The weekly Web Performance Analytics email pipeline previously lived in a separate Python FastAPI service (`metrics-analysis`) orchestrated by Vercel Cron, Upstash QStash, and Python rendering/analytics modules. A migration design (`/home/victor/Projects/metrics-analysis/docs/systems/supabase-migration.md`) proposed moving queue state and scheduling to Supabase (`pg_cron`, `pg_net`, `public.report_jobs`) and report execution into a standalone Supabase Deno Edge Function.

Integrating this notification email cron service directly into the main `Speedy_Site_SaaS` Next.js repository surfaces four architectural boundaries that must align with existing platform decisions:

1. **Scheduler and Worker Runtime:** `Speedy_Site_SaaS` currently has no `supabase/functions/` Edge Function runtime and already operates delayed email cron workflows (`process-unread-chat-notifications` in [ADR-0003](./0003-delayed-chat-email-notifications.md)) via Supabase `pg_cron` + `pg_net` calling authenticated Next.js API routes (`src/app/api/cron/...`).
2. **Authoritative History Source:** The migration specification references `public.rum_history_new`, which [ADR-0005](./0005-focused-rum-dashboard-and-data-retirement.md), [ADR-0006](./0006-hot-cold-rum-history-retention.md), and [analytics-pipeline.md](../systems/analytics-pipeline.md) explicitly identify as stale and retired as a source of truth in favor of `public.get_rum_history`.
3. **LLM Summary Provider:** [ADR-0011](./0011-workers-ai-generation-replaces-gemini.md) standardized user-facing assistant and plugin analysis inference on Cloudflare Workers AI and removed `OPEN_ROUTER_KEY`, whereas the weekly report pipeline uses OpenRouter (`OPENROUTER_API_KEY`, `LLM_MODEL_NAME`) for low-frequency batch executive summaries.
4. **Recipient Hygiene, Security, and Unsubscribe Integrity:** `public.get_mailing_list()` currently does not filter inactive orders (`order_status = false`) or zero verbosity, and fails to fall back to `auth.users.email` when `email_reporting.optional_email` is stored as an empty string (`""`). Additionally, `/api/mailing/weekly-reports`, `/api/reports/get`, and `/api/reports/send` lack site authorization checks, and `/unsubscribe` does not exist in `src/app/`.

---

## 2. Decision Drivers

- **Codebase Cohesion:** Keep all report analytics, rendering, email dispatch, and tests inside the Next.js TypeScript codebase (`src/lib/`, `src/app/api/`, `tests/`) without introducing a parallel Deno runtime or separate deployment unit.
- **Resilience and Idempotency:** Replace QStash with durable Postgres queue/checkpoint state (`public.report_jobs`) so retries resume at the failed stage without re-sending already-delivered recipients.
- **Data Accuracy:** Compute weekly report trends, segment gaps, worst days, and anomalies exclusively from canonical RUM data via `public.get_rum_history`.
- **Parity with Report Pipeline Spec:** Preserve the OpenRouter summary synthesis contract, QuickChart trend PNG rendering, and bitwise verbosity email/JSON attachment behavior specified in the migration design.
- **Privacy and Access Control:** Prevent cross-recipient email exposure, support one-click signed unsubscribe for both primary and optional recipients, and enforce `authorizeRumSite` on mailing configuration endpoints.

---

## 3. Considered Alternatives

### Alternative A: Standalone Supabase Deno Edge Function + Cloudflare Workers AI

- **Pros:** Follows the original `metrics-analysis` migration specification verbatim for compute placement and avoids introducing `OPENROUTER_API_KEY` into the Next.js server environment.
- **Cons:** Introduces a second TypeScript runtime (Deno) and separate Supabase Edge Function deployment pipeline alongside Next.js and Cloudflare Workers, splits Resend/email templates across runtimes, and diverges from the OpenRouter report prompt/model configuration already tuned for weekly analytics summaries.
- **Rejected because:** Maintaining a separate Deno deployment for one weekly cron pipeline adds operational surface when Next.js API routes already host `pg_cron` + `pg_net` email cron processors (`ADR-0003`).

### Alternative B: Postgres `pg_cron` Queue + Next.js `/api/cron/weekly-reports` Processor + OpenRouter + Canonical Reader & Security Hardening (Chosen)

- **Pros:** Mirrors the established `ADR-0003` (`pg_cron` + `pg_net` -> Next.js `/api/cron/*`) pattern while retaining durable `public.report_jobs` stage checkpointing, `FOR UPDATE SKIP LOCKED` bounded dispatch, OpenRouter batch summary generation, canonical `get_rum_history` queries, and full security/unsubscribe hardening.
- **Cons:** Requires deploying Next.js route timeout awareness (mitigated by 1-domain-per-HTTP-dispatch fan-out from Postgres) and re-introducing `OPENROUTER_API_KEY` scoped strictly to scheduled weekly report generation.
- **Chosen because:** It unifies cron execution inside `Speedy_Site_SaaS`, respects existing canonical RUM data contracts, delivers verbatim report summary behavior, and closes live mailing security and unsubscribe gaps.

---

## 4. Decision Outcome

**Chosen Option:** Implement the weekly performance report cron service using Postgres (`public.report_jobs`, `pg_cron`, `pg_net`) as the durable scheduler/dispatcher and Next.js (`POST /api/cron/weekly-reports` + `src/lib/reports/*` + `src/app/api/emails/weeklyReport.ts`) as the TypeScript job processor, powered by canonical `public.get_rum_history` data and OpenRouter (`OPENROUTER_API_KEY`) summaries.

### Specifications

1. **Queue, Scheduler, and Dispatcher in Supabase Postgres:**
   - Add `public.report_jobs` with `UNIQUE (run_id, domain)`, partial indexes for due pending rows and stalled processing locks, RLS enabled, and `service_role`-only grants.
   - Weekly `pg_cron` job (`0 5 * * 1`) invokes `public.enqueue_weekly_report_jobs(7)` to snapshot recipient groups from `public.get_mailing_list()`.
   - Minute `pg_cron` dispatcher (`* * * * *`) invokes `public.dispatch_due_report_jobs(4)` to reclaim stalled locks older than 5 minutes, claim up to 4 due jobs with `FOR UPDATE SKIP LOCKED`, and issue one `net.http_post` per claimed `job_id` to `POST /api/cron/weekly-reports` using Vault secrets (`weekly_report_service_url` / `cron_secret`) with `current_setting('app.settings.*')` fallback for local compatibility.
   - Dedicated `service_role` RPCs (`complete_report_job`, `reschedule_report_job`, `fail_report_job`) handle exponential backoff (`least(300, 10 * power(2, retries))` seconds) and terminal transitions.

2. **Canonical History Source (Replacing `rum_history_new`):**
   - `collect_data` calls `public.get_rum_history(p_domain, p_from, p_to)` covering `[today_utc - days, today_utc - 1]` rather than querying the retired `public.rum_history_new` table.
   - Missing device buckets in `{}` JSONB objects normalize to `null` in TypeScript `MetricByDevice` records, and the `distributions` column returned by `get_rum_history` is ignored during report assembly.

3. **OpenRouter Scope Refinement (ADR-0011 Boundary):**
   - [ADR-0011](./0011-workers-ai-generation-replaces-gemini.md) remains binding for all interactive customer-facing RAG assistant (`/api/rum/assistant`) and plugin analysis (`/api/wordpress/plugin-analysis`) endpoints.
   - Scheduled background weekly report executive summaries (`generate_summary` stage, triggered only when at least one recipient includes verbosity bit `1`) call OpenRouter (`OPENROUTER_API_KEY`, `LLM_MODEL_NAME`, default `openrouter/free`) with deterministic `proceduralReport` available for local/offline verification and resilience.

4. **Per-Recipient Delivery, Signed Unsubscribe, and Endpoint Hardening:**
   - `public.get_mailing_list()` filters `o.order_status = true` and `(er.report_verbosity & 7) > 0`, treats blank/whitespace/`'null'` `optional_email` values as `NULL` so fallback to `auth.users.email` succeeds, and merges duplicate `(website_name, email)` rows using `bit_or`.
   - Emails in `send_emails` are dispatched individually per recipient (preventing cross-recipient email leaks and enabling personalized signed unsubscribe URLs) while pruning each delivered recipient from `report_jobs.recipients` on retry checkpoints.
   - HMAC-SHA256 signed tokens power `GET`/`POST /api/mailing/unsubscribe` (including RFC 8058 `List-Unsubscribe-Post`) and `/unsubscribe` confirmation UI.
   - `src/app/api/mailing/weekly-reports`, `src/app/api/reports/get`, and `src/app/api/reports/send` enforce `authorizeRumSite(order_id)`.

---

## 5. Consequences and Trade-offs

### Positive

- Eliminates the external `metrics-analysis` Python/FastAPI/QStash service and consolidates weekly reporting inside `Speedy_Site_SaaS`.
- Preserves per-stage resumability and per-recipient delivery idempotency across Next.js serverless retries.
- Fixes live data staleness by reading canonical RUM aggregations (`get_rum_history`) rather than `rum_history_new`.
- Closes unauthenticated IDOR exposure on mailing configuration routes and resolves broken `/unsubscribe` links.

### Negative and Mitigations

- **Next.js serverless wall-clock ceiling:** One domain per `pg_net` request bounds each invocation to a single site's history query, QuickChart fetches, optional OpenRouter call, and Resend calls; stalled locks reclaim automatically after 5 minutes.
- **Dual LLM vendor surface (Workers AI for interactive UI, OpenRouter for weekly cron):** Mitigated by isolating OpenRouter configuration strictly inside `src/lib/reports/summary.ts` and keeping `generate_summary` checkpointed and retryable.
- **External QuickChart rendering dependency:** Mitigated with bounded timeouts (`10s`), parallel per-metric fetches (`LCP`, `INP`, `CLS`), and retry checkpointing.

---

## 6. Implementation and Verification Boundaries

The phased implementation checklist, target files, and verification gates belong in:

[../plans/2026-12-11_171718_weekly_report_email_cron_service.md](../plans/2026-12-11_171718_weekly_report_email_cron_service.md)

---

## 7. References

- Source migration specification: `/home/victor/Projects/metrics-analysis/docs/systems/supabase-migration.md`
- Delayed chat notification cron architecture: [ADR-0003](./0003-delayed-chat-email-notifications.md)
- Focused RUM retirement and canonical history reader: [ADR-0005](./0005-focused-rum-dashboard-and-data-retirement.md), [ADR-0006](./0006-hot-cold-rum-history-retention.md), [analytics-pipeline.md](../systems/analytics-pipeline.md)
- Interactive AI inference decision: [ADR-0011](./0011-workers-ai-generation-replaces-gemini.md)
