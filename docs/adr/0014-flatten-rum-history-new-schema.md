# ADR-0014: Flatten `rum_history_new` Schema

- **Status**: ⚪ Superseded by [ADR-0015](./0015-keep-rum-history-new-jsonb-schema.md)
- **Date**: 2026-12-04
- **Related Plans**: [Flatten `rum_history_new`](../plans/2026-12-04_144750_flatten_rum_history_new.md)

---

## Context

`public.rum_history_new` currently stores daily Core Web Vitals rollups with primary key `(day, domain_name)` and five `jsonb` columns (`cls`, `fcp`, `inp`, `lcp`, `ttfb`). Each `jsonb` column holds a nested map keyed by `device_type` (`desktop`, `mobile`, `tablet`, `unknown`), and each device object contains `p50`, `p75`, `p90`, `p95`, `p99`, and `samples`.

This nested `jsonb` layout has several drawbacks:
1. **Query complexity**: Readers (`get_rum_history` and chart endpoints) must unpack two levels of `jsonb` (`metric -> device_type -> percentile`) and cast values at read time.
2. **Type safety**: Supabase generated TypeScript types (`src/lib/db/database.types.ts`) type `jsonb` columns as `Json`, requiring manual casting and runtime guards in API routes.
3. **Indexing and storage**: Postgres cannot index or constrain individual percentiles or sample counts inside `jsonb`, and `jsonb` key repetition adds storage overhead per row.

## Decision

Flatten `public.rum_history_new` into a wide single-row-per-day table while keeping `PRIMARY KEY (day, domain_name)`:
1. Replace the five nested `jsonb` columns (`cls`, `fcp`, `inp`, `lcp`, `ttfb`) with flat, typed columns:
   - **Per-device metric percentiles** (`double precision`, nullable): `<device>_<metric>_<percentile>` for `device` in `('desktop', 'mobile', 'tablet')`, `metric` in `('cls', 'fcp', 'inp', 'lcp', 'ttfb')`, and `percentile` in `('p50', 'p75', 'p90', 'p95', 'p99')` (75 columns).
   - **Per-device sample counts** (`integer`, default `0`): `desktop_samples`, `mobile_samples`, `tablet_samples` (3 columns).
   - **Per-metric sample counts** (`integer`, default `0`): `cls_samples`, `fcp_samples`, `inp_samples`, `lcp_samples`, `ttfb_samples` (5 columns).
2. Keep `day`, `domain_name`, and `created_at` with `PRIMARY KEY (day, domain_name)`.

## Consequences

### Positive
- **Single-row-per-day grain preserved**: `PRIMARY KEY (day, domain_name)` remains unchanged, so daily chart queries return one row per day without pivoting or grouping across device rows.
- **Direct SQL and TypeScript types**: `supabase gen types typescript` produces exact `number | null` and `number` fields for every percentile and sample count without `jsonb` unpacking.
- **Per-device and per-metric sample visibility**: Both device traffic volume (`<device>_samples`) and metric-specific sample counts (`<metric>_samples`, e.g., lower `inp_samples` vs `lcp_samples`) are directly readable.

### Negative / Migration Impact
- **Wide table (~86 columns)**: SQL `INSERT`/`SELECT` statements and migrations must enumerate all device/metric/percentile columns. Adding a new device category or metric in the future requires an `ALTER TABLE ADD COLUMN` migration.
- **Breaking schema change**: Existing rows in `rum_history_new` must be backfilled from the nested `jsonb` columns into the flat columns before dropping the legacy `jsonb` columns.
- **Cron and reader updates required**: `rum_history_daily_0003`, `get_rum_history`, and `/api/rum/history` consumers must be updated to write and read the flat columns.
