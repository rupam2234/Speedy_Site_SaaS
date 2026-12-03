-- Unschedule origin hit pg_cron jobs removed in the Supabase dashboard.

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
        PERFORM cron.unschedule('origin-hit-per-site-aggregator')
        WHERE EXISTS (
            SELECT 1 FROM cron.job WHERE jobname = 'origin-hit-per-site-aggregator'
        );

        PERFORM cron.unschedule('Delete Origin Hits Data Prior to 30 Days')
        WHERE EXISTS (
            SELECT 1 FROM cron.job WHERE jobname = 'Delete Origin Hits Data Prior to 30 Days'
        );

        UPDATE cron.job
        SET active = false
        WHERE jobname = 'rum-daily-distributions';
    END IF;
EXCEPTION
    WHEN OTHERS THEN
        RAISE NOTICE 'pg_cron unschedule skipped or deferred: %', SQLERRM;
END $$;
