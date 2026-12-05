# Plan: Fix `delete_old_rum_metrics` Cron (Delete > 7 Days from `rum_metrics`)

- **Status**: 🔴 INCOMPLETE / PLANNED
- **Created**: 2026-12-04 14:47:52 UTC
- **Updated**: 2026-12-04 14:47:52 UTC
- **Prerequisites**: [Fix `rum_history_new` Daily Cron](./2026-12-04_144749_fix_rum_history_new_daily_cron.md)
- **Target Source Files**:
  - `supabase/migrations/<timestamp>_fix_delete_old_rum_metrics_cron.sql` (new migration)
  - `supabase/migrations/20261125023115_disable_raw_cleanup_until_cold_snapshots.sql` (reference)

---

## Context

`public.delete_old_rum_metrics()` was intentionally disabled in `20261125023115_disable_raw_cleanup_until_cold_snapshots.sql` (raising an exception) until `rum_history_new` daily snapshots were reliable. Once `rum_history_daily_0003` runs daily at 00:00 UTC, raw `rum_metrics` rows older than 7 days should be deleted in bounded batches.

## Objective Checklist

- [ ] Create a new Supabase migration (`pnpm run db:new fix_delete_old_rum_metrics_cron`) that replaces `public.delete_old_rum_metrics()` to delete rows from `public.rum_metrics` where `created_at < now() - interval '7 days'` in bounded batches (e.g., `LIMIT 10000` per loop iteration) to avoid long locks.
- [ ] Keep `REVOKE ALL` from `PUBLIC`/`anon`/`authenticated` and `GRANT EXECUTE` to `service_role`.
- [ ] Verify `delete-old-rum-metrics` cron job in `cron.job` is scheduled daily (e.g., `0 1 * * *` UTC, after `rum_history_daily_0003` at `0 0 * * *`).

## Verification Gate

- Run `supabase db reset` (or apply migration locally) and execute `SELECT public.delete_old_rum_metrics();` as `service_role` to confirm it completes without raising an exception and only deletes rows older than 7 days.
- Run `pnpm run lint`.
