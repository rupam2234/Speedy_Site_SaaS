# Consolidate RUM Distributions into History Endpoint

> **Status:** 🟡 IN PROGRESS
> **Created:** 2026-12-04 10:40:45 +05:30

## Goal
Eliminate the separate `/api/rum/distributions` round-trip by folding `rum_distributions_all_metrics` aggregation into the RUM history RPC and `/api/rum/history` response, while keeping `public.rum_metric_readings` as the shared base reader.

## Target Files
- `supabase/migrations/<timestamp>_consolidate_rum_distributions_into_history.sql` (new migration)
- [src/app/api/rum/history/route.ts](../../src/app/api/rum/history/route.ts)
- [src/app/api/rum/distributions/route.ts](../../src/app/api/rum/distributions/route.ts) (remove or deprecate)
- [src/app/(dashboard)/dashboard/rum/web-vitals/helpers/main.tsx](../../src/app/(dashboard)/dashboard/rum/web-vitals/helpers/main.tsx)
- [src/lib/db/database.types.ts](../../src/lib/db/database.types.ts) (regenerated via `supabase gen types typescript --local`)

## Prerequisites
- Confirm `/api/rum/history` is the only other consumer needed on the Web Vitals dashboard.
- Verify no external scripts or cron jobs depend on `POST /api/rum/distributions` or `public.rum_distributions_all_metrics`.

## Implementation Checklist

### 1. Database Migration
- [x] Generate a new migration via `pnpm run db:new consolidate_rum_distributions_into_history`.
- [x] Update the RUM history RPC to also return the `distributions` array (grouped by `device_type` and `metric`, with `good_count`, `needs_improvement_count`, `poor_count`) by reading from `public.rum_metric_readings`.
- [x] Drop `public.rum_distributions_all_metrics(text, date, date)` once no callers remain.
- [x] Run `./node_modules/.bin/supabase gen types typescript --local > src/lib/db/database.types.ts` to regenerate `src/lib/db/database.types.ts` (verified `get_rum_history` includes `distributions` and `rum_distributions_all_metrics` is removed).

### 2. API Layer
- [x] Update `POST /api/rum/history` to include `distributions` in its JSON response alongside `rum_history_data`.
- [x] Remove `src/app/api/rum/distributions/route.ts`.

### 3. Dashboard Client (`main.tsx`)
- [x] Remove `getDistribution` and the separate `rum_dist:*` `sessionStorage` fetch.
- [x] Populate `distData` directly from the `/api/rum/history` response.
- [ ] Verify `selectedDist`, `totalEvents`, and `chart.tsx` percentages render identically.

### 4. Verification
- [x] Run `pnpm run lint` (frontend linter) and ensure zero errors (also verified `pnpm exec tsc --noEmit` with zero errors).
- [ ] Verify the Web Vitals dashboard loads in one RUM request instead of two.
