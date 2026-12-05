# Plan: Fix `rum_history_new` Population Cron (Once Daily 00:00 UTC)

- **Status**: 🟡 IN PROGRESS (migration authored; local DB apply & `cron.job` verification pending)
- **Created**: 2026-12-04 14:47:49 UTC
- **Updated**: 2026-12-05 15:12:00 UTC
- **Related ADR**: [ADR-0015](../adr/0015-keep-rum-history-new-jsonb-schema.md)
- **Target Source Files**:
  - `supabase/migrations/20261205151034_fix_rum_history_daily_cron.sql` (new migration)
  - `supabase/migrations/20240101000003_base_cron_jobs.sql` (reference)
  - `src/app/(dashboard)/dashboard/rum/web-vitals/helpers/main.tsx`

---

## Context

Currently, `rum_history_daily_0003` in `supabase/migrations/20240101000003_base_cron_jobs.sql` is scheduled at `'0 * * * *'` (every hour), filters `WHERE created_at::date = current_date`, and only parses legacy `events` JSONB. When it runs at `00:00 UTC` on a new day, `current_date` has already rolled over, so the completed previous UTC day's final hours are never finalized unless caught earlier, and it misses `schema_version >= 2` typed columns.

## Objective Checklist

- [x] Create a new Supabase migration (`20261205151034_fix_rum_history_daily_cron.sql`) that unschedules `rum_history_daily_0003` and schedules `rum_history_daily` at `'0 0 * * *'` (once daily at 00:00 UTC) calling `public.refresh_rum_history_daily()`.
- [x] Update the aggregation query window to target the completed UTC day (`p_day` defaulting to `(now() AT TIME ZONE 'UTC')::date - 1`), reading both `schema_version >= 2` typed columns and `< 2` legacy `events`, normalizing `domain_name` against `orders(website_name)`, and omitting zero-sample `(device_type, metric)` keys.
- [x] Ensure `ON CONFLICT ... DO UPDATE` remains idempotent so manual re-runs (`SELECT public.refresh_rum_history_daily('YYYY-MM-DD');`) safely overwrite partial snapshots.
- [x] Harden `src/app/(dashboard)/dashboard/rum/web-vitals/helpers/main.tsx` to skip `null` and `undefined` metric values in the sidebar/UX score loop.
- [ ] Apply migration locally and verify `cron.job` shows schedule `'0 0 * * *'` for `rum_history_daily`.

## Verification Gate

- Run `supabase db reset` or apply migration locally and inspect `SELECT jobname, schedule FROM cron.job WHERE jobname = 'rum_history_daily_0003';` to confirm `'0 0 * * *'`.
- Run `pnpm run lint`.
