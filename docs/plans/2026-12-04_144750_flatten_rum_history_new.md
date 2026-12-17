# Plan: Flatten `rum_history_new` Schema

- **Status**: ⚪ SUPERSEDED / CANCELLED (see [ADR-0015](../adr/0015-keep-rum-history-new-jsonb-schema.md))
- **Created**: 2026-12-04 14:47:50 UTC
- **Updated**: 2026-12-04 20:41:00 UTC
- **Related ADR**: [ADR-0014](../adr/0014-flatten-rum-history-new-schema.md), [ADR-0015](../adr/0015-keep-rum-history-new-jsonb-schema.md)
- **Target Source Files**:
  - `supabase/migrations/<timestamp>_flatten_rum_history_new.sql` (new migration)
  - `src/lib/db/database.types.ts` (regenerated)
  - `src/app/api/rum/history/route.ts`

---

## Objective Checklist

- [ ] Create a new Supabase migration (`pnpm run db:new flatten_rum_history_new`) keeping `PRIMARY KEY (day, domain_name)` and adding flat typed columns:
  - `<device>_<metric>_<percentile>` (`double precision`) for `device` in `('desktop', 'mobile', 'tablet')`, `metric` in `('cls', 'fcp', 'inp', 'lcp', 'ttfb')`, and `percentile` in `('p50', 'p75', 'p90', 'p95', 'p99')`.
  - `<device>_samples` (`integer NOT NULL DEFAULT 0`) for `desktop_samples`, `mobile_samples`, `tablet_samples`.
  - `<metric>_samples` (`integer NOT NULL DEFAULT 0`) for `cls_samples`, `fcp_samples`, `inp_samples`, `lcp_samples`, `ttfb_samples`.
- [ ] Backfill existing `rum_history_new` rows by extracting values from the legacy `jsonb` columns into the new flat columns, then drop the legacy `jsonb` columns (`cls`, `fcp`, `inp`, `lcp`, `ttfb`).
- [ ] Update `rum_history_daily_0003` cron query to aggregate and insert the flat columns directly (handling `unknown` device_type cleanly without failing).
- [ ] Update `get_rum_history` RPC function and `src/app/api/rum/history/route.ts` to query and return the flattened columns.
- [ ] Regenerate TypeScript types via `./node_modules/.bin/supabase gen types typescript --local > src/lib/db/database.types.ts`.

## Verification Gate

- Run `supabase db reset` (or apply migration locally) and verify `rum_history_new` schema and backfilled rows.
- Run `./node_modules/.bin/supabase gen types typescript --local > src/lib/db/database.types.ts`.
- Run `pnpm run lint` and `pnpm run build` to verify TypeScript compilation.
