# Runbook: Drop `rum_metrics.events` (ADR-0005 Phase 8)

## Preconditions
1. Phase 7 traffic-cycle parity gate passed ([rum-traffic-cycle-2026-12-09.json](../reports/rum-traffic-cycle-2026-12-09.json)).
2. No application route, Worker, or retained SQL reader reads `rum_metrics.events` for v2 rows.
3. `upsert_rum_metrics_batch` and `cloudflare-workers/event-buffer/src/index.js` are updated to stop writing `events` before or alongside this migration.

## Production Deployment Steps
1. Take a pre-migration snapshot/backup of `public.rum_metrics` in Supabase.
2. Deploy the updated `event-buffer` Worker without the `events` payload field.
3. Apply `supabase/migrations/20261209143253_drop_rum_metrics_events.sql` via `supabase db push`.
4. Regenerate TypeScript types: `./node_modules/.bin/supabase gen types typescript --local > src/lib/db/database.types.ts`.
5. Run `pnpm run typecheck && pnpm test && pnpm run build`.

## Rollback
Dropping `rum_metrics.events` is destructive. To restore:
1. Restore `public.rum_metrics` from the pre-migration Supabase snapshot, OR
2. Re-add the column (`ALTER TABLE public.rum_metrics ADD COLUMN events jsonb NOT NULL DEFAULT '[]'::jsonb;`) and redeploy the previous `event-buffer` Worker version.
