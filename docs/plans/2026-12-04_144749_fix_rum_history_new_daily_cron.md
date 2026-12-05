# Plan: Fix `rum_history_new` Population Cron (Once Daily 00:00 UTC)

- **Status**: 🔴 INCOMPLETE / PLANNED
- **Created**: 2026-12-04 14:47:49 UTC
- **Updated**: 2026-12-04 20:41:00 UTC
- **Related ADR**: [ADR-0015](../adr/0015-keep-rum-history-new-jsonb-schema.md)
- **Target Source Files**:
  - `supabase/migrations/<timestamp>_fix_rum_history_daily_cron.sql` (new migration)
  - `supabase/migrations/20240101000003_base_cron_jobs.sql` (reference)

---

## Context

Currently, `rum_history_daily_0003` in `supabase/migrations/20240101000003_base_cron_jobs.sql` is scheduled at `'0 * * * *'` (every hour) and filters `WHERE created_at::date = current_date`. When it runs at `00:00 UTC` on a new day, `current_date` has already rolled over, so the completed previous UTC day's final hours are never finalized unless caught earlier, and it wastes compute running 24 times a day.

## Objective Checklist

- [ ] Create a new Supabase migration (`pnpm run db:new fix_rum_history_daily_cron`) that unschedules `rum_history_daily_0003` and reschedules it at `'0 0 * * *'` (once daily at 00:00 UTC).
- [ ] Update the aggregation query window to target the completed UTC day: `WHERE created_at >= (current_date - interval '1 day') AND created_at < current_date` (or `(created_at AT TIME ZONE 'UTC')::date = (now() AT TIME ZONE 'UTC')::date - 1`).
- [ ] Ensure `ON CONFLICT ... DO UPDATE` remains idempotent so manual re-runs for a given day safely overwrite partial snapshots.
- [ ] Apply migration locally and verify `cron.job` shows schedule `'0 0 * * *'` for `rum_history_daily_0003`.

## Verification Gate

- Run `supabase db reset` or apply migration locally and inspect `SELECT jobname, schedule FROM cron.job WHERE jobname = 'rum_history_daily_0003';` to confirm `'0 0 * * *'`.
- Run `pnpm run lint`.
