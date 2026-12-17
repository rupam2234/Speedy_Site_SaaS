# ADR-0015: Keep `rum_history_new` `jsonb` Schema with Typed App Interfaces

- **Status**: 🟢 Accepted
- **Date**: 2026-12-04
- **Supersedes**: [ADR-0014](./0014-flatten-rum-history-new-schema.md)

---

## Context

[ADR-0014](./0014-flatten-rum-history-new-schema.md) proposed flattening `public.rum_history_new` from five `jsonb` columns (`cls`, `fcp`, `inp`, `lcp`, `ttfb`) into an 86-column table with per-device, per-metric, and per-percentile columns (`<device>_<metric>_<percentile>`), plus `<device>_samples` and `<metric>_samples`.

Re-evaluating the trade-offs against actual usage:
1. **Access pattern**: `get_rum_history` and `/api/rum/history` query by `(domain_name, day)` range and return daily series to the dashboard (`src/app/(dashboard)/dashboard/rum/web-vitals/helpers/main.tsx`). Queries do not filter or index in SQL by individual percentiles.
2. **SQL maintenance overhead**: Enumerating 83+ columns in `rum_history_daily_0003`, `get_rum_history`, and migrations adds high boilerplate and makes adding new metrics or device types rigid (`ALTER TABLE` required).
3. **TypeScript safety**: Typing `Json` columns from `src/lib/db/database.types.ts` can be solved in `src/app/api/helpers/dataTypes.ts` and `src/app/api/rum/history/route.ts` without a schema migration.
4. **Storage**: At one row per domain per day (~365 rows/year per site), `jsonb` key overhead is negligible compared to raw `rum_metrics`.

## Decision

Keep the existing `public.rum_history_new` `jsonb` schema (`cls`, `fcp`, `inp`, `lcp`, `ttfb` keyed by `device_type` with `p50`, `p75`, `p90`, `p95`, `p99`, `samples`) and cancel the flattening migration:
1. Leave `public.rum_history_new` table columns unchanged.
2. Add explicit TypeScript interfaces for the `jsonb` payload in `src/app/api/helpers/dataTypes.ts` instead of relying on `Json`.
3. Unblock `2026-12-04_144749_fix_rum_history_new_daily_cron.md` and `2026-12-04_144751_web_vitals_charts_split_today_and_history.md` to build directly on the existing `jsonb` schema.

## Consequences

### Positive
- **Zero migration churn**: Avoids backfilling `rum_history_new`, rewriting `rum_history_daily_0003` for 83+ columns, and changing the `get_rum_history` / `/api/rum/history` / dashboard contract.
- **Schema flexibility**: New metrics or device types (such as `unknown`) continue to work without `ALTER TABLE` migrations.

### Negative
- **No SQL column indexing on percentiles**: Filtering or sorting across domains by a specific percentile in Postgres remains a `jsonb` extraction query unless revisited later.
