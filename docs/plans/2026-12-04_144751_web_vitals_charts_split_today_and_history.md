# Plan: Web Vitals Charts Split (Today from `rum_metrics`, 2 to N Days from `rum_history_new`)

- **Status**: 🔴 INCOMPLETE / PLANNED
- **Created**: 2026-12-04 14:47:51 UTC
- **Updated**: 2026-12-04 20:41:00 UTC
- **Prerequisites**: [Fix `rum_history_new` Daily Cron](./2026-12-04_144749_fix_rum_history_new_daily_cron.md)
- **Related ADR**: [ADR-0015](../adr/0015-keep-rum-history-new-jsonb-schema.md)
- **Target Source Files**:
  - `src/app/api/rum/rum-web-vitals/route.ts`
  - `src/app/api/rum/history/route.ts`
  - `src/app/(dashboard)/dashboard/rum/web-vitals/page.tsx` and `helpers/`

---

## Objective Checklist

- [ ] Update the Web Vitals chart data fetching contract so:
  - **Today (current UTC day)** is queried live from `rum_metrics`.
  - **Previous 2 to N days** (driven by the date range selector, e.g. 7d, 30d, 90d) are queried from `rum_history_new`.
- [ ] Merge today's live `rum_metrics` rollup with the historical `rum_history_new` series in the API or dashboard helper without double-counting today.
- [ ] Ensure the date range selector in `src/app/(dashboard)/dashboard/rum/web-vitals/` passes the selected range cleanly and handles empty history days gracefully.
- [ ] Verify chart rendering for `24hours` (today only from `rum_metrics`) and multi-day ranges (`7days`, `30days`, `90days` combining `rum_history_new` + today from `rum_metrics`).

## Verification Gate

- Run `pnpm run lint` and `pnpm run build`.
- Manually or via API test, verify `/api/rum/rum-web-vitals` (and/or `/api/rum/history`) returns today's data from `rum_metrics` and historical days from `rum_history_new`.
