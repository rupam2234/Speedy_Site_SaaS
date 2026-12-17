-- Phase 8 (ADR-0005): Physical removal of the legacy rum_metrics.events projection.
-- Do NOT apply without explicit production approval and verifying upsert_rum_metrics_batch
-- no longer writes to rum_metrics.events.

BEGIN;

ALTER TABLE public.rum_metrics
  DROP COLUMN IF EXISTS events;

COMMIT;
