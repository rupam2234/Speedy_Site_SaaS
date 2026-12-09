-- Re-enable raw RUM cleanup in bounded batches now that rum_history_new daily snapshots are active.
CREATE OR REPLACE FUNCTION public.delete_old_rum_metrics()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    rows_deleted integer;
BEGIN
    LOOP
        DELETE FROM public.rum_metrics
        WHERE id IN (
            SELECT id
            FROM public.rum_metrics
            WHERE created_at < NOW() - INTERVAL '7 days'
            ORDER BY created_at
            LIMIT 10000
        );

        GET DIAGNOSTICS rows_deleted = ROW_COUNT;
        EXIT WHEN rows_deleted = 0;
    END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_old_rum_metrics() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.delete_old_rum_metrics() FROM anon;
REVOKE ALL ON FUNCTION public.delete_old_rum_metrics() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.delete_old_rum_metrics() TO service_role;

-- Schedule daily at 01:00 UTC, after rum_history_daily (00:00 UTC).
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
        PERFORM cron.unschedule('delete-old-rum-metrics')
        WHERE EXISTS (
            SELECT 1 FROM cron.job WHERE jobname = 'delete-old-rum-metrics'
        );

        PERFORM cron.schedule(
            'delete-old-rum-metrics',
            '0 1 * * *',
            $cron$SELECT public.delete_old_rum_metrics()$cron$
        );
    END IF;
END;
$$;
