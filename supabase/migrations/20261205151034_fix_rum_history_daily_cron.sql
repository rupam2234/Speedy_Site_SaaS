-- Replace legacy hourly rum_history_daily_0003 cron job with daily rum_history_daily
-- running at 00:00 UTC for the completed previous UTC day, reading both v2 typed
-- columns and v1 legacy events.

CREATE OR REPLACE FUNCTION public.refresh_rum_history_daily(
    p_day date DEFAULT ((now() AT TIME ZONE 'UTC')::date - 1)
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_start timestamptz := (p_day::timestamp AT TIME ZONE 'UTC');
    v_end timestamptz := ((p_day + 1)::timestamp AT TIME ZONE 'UTC');
BEGIN
    WITH readings AS (
        SELECT
            o.website_name AS domain_name,
            COALESCE(rm.device_type, 'unknown') AS device_type,
            lower(metric.metric_name) AS metric_name,
            metric.metric_value::numeric AS metric_value
        FROM public.rum_metrics rm
        JOIN public.orders o
            ON lower(CASE WHEN rm.domain_name LIKE 'www.%' THEN substring(rm.domain_name from 5) ELSE rm.domain_name END)
             = lower(CASE WHEN o.website_name LIKE 'www.%' THEN substring(o.website_name from 5) ELSE o.website_name END)
        CROSS JOIN LATERAL (
            VALUES
                ('FCP', rm.fcp_ms),
                ('LCP', rm.lcp_ms),
                ('CLS', rm.cls_value),
                ('INP', rm.inp_ms),
                ('TTFB', rm.ttfb_ms)
        ) AS metric(metric_name, metric_value)
        WHERE rm.schema_version >= 2
          AND rm.created_at >= v_start
          AND rm.created_at < v_end
          AND metric.metric_value IS NOT NULL

        UNION ALL

        SELECT
            o.website_name AS domain_name,
            COALESCE((
                SELECT client->>'deviceType'
                FROM jsonb_array_elements(COALESCE(rm.events, '[]'::jsonb)) client
                WHERE client->>'type' = 'client-info'
                ORDER BY client->>'deviceType' NULLS LAST
                LIMIT 1
            ), 'unknown') AS device_type,
            lower(event.metric_name) AS metric_name,
            event.metric_value::numeric AS metric_value
        FROM public.rum_metrics rm
        JOIN public.orders o
            ON lower(CASE WHEN rm.domain_name LIKE 'www.%' THEN substring(rm.domain_name from 5) ELSE rm.domain_name END)
             = lower(CASE WHEN o.website_name LIKE 'www.%' THEN substring(o.website_name from 5) ELSE o.website_name END)
        CROSS JOIN LATERAL (
            SELECT DISTINCT ON (web_vital->>'name')
                web_vital->>'name' AS metric_name,
                NULLIF(web_vital->>'value', '') AS metric_value
            FROM jsonb_array_elements(COALESCE(rm.events, '[]'::jsonb)) web_vital
            WHERE web_vital->>'type' = 'web-vital'
              AND web_vital->>'name' IN ('FCP', 'LCP', 'CLS', 'INP', 'TTFB')
              AND NULLIF(web_vital->>'value', '') IS NOT NULL
            ORDER BY
                web_vital->>'name',
                COALESCE(web_vital->>'timestamp', '0')::numeric DESC,
                COALESCE(NULLIF(web_vital->>'value', ''), '0')::numeric DESC
        ) event
        WHERE (rm.schema_version IS NULL OR rm.schema_version < 2)
          AND rm.created_at >= v_start
          AND rm.created_at < v_end
    ),
    device_stats AS (
        SELECT
            domain_name,
            device_type,
            metric_name,
            count(*) AS samples,
            round(percentile_cont(0.50) WITHIN GROUP (ORDER BY metric_value)::numeric, 2) AS p50,
            round(percentile_cont(0.75) WITHIN GROUP (ORDER BY metric_value)::numeric, 2) AS p75,
            round(percentile_cont(0.90) WITHIN GROUP (ORDER BY metric_value)::numeric, 2) AS p90,
            round(percentile_cont(0.95) WITHIN GROUP (ORDER BY metric_value)::numeric, 2) AS p95,
            round(percentile_cont(0.99) WITHIN GROUP (ORDER BY metric_value)::numeric, 2) AS p99
        FROM readings
        GROUP BY domain_name, device_type, metric_name
    ),
    metric_stats AS (
        SELECT
            domain_name,
            metric_name,
            jsonb_object_agg(
                device_type,
                jsonb_build_object(
                    'p50', p50,
                    'p75', p75,
                    'p90', p90,
                    'p95', p95,
                    'p99', p99,
                    'samples', samples
                )
            ) AS devices
        FROM device_stats
        GROUP BY domain_name, metric_name
    ),
    daily_stats AS (
        SELECT
            domain_name,
            jsonb_object_agg(metric_name, devices) AS metrics
        FROM metric_stats
        GROUP BY domain_name
    )
    INSERT INTO public.rum_history_new AS t (
        day,
        domain_name,
        cls,
        fcp,
        inp,
        lcp,
        ttfb
    )
    SELECT
        p_day,
        daily_stats.domain_name,
        COALESCE(daily_stats.metrics->'cls', '{}'::jsonb),
        COALESCE(daily_stats.metrics->'fcp', '{}'::jsonb),
        COALESCE(daily_stats.metrics->'inp', '{}'::jsonb),
        COALESCE(daily_stats.metrics->'lcp', '{}'::jsonb),
        COALESCE(daily_stats.metrics->'ttfb', '{}'::jsonb)
    FROM daily_stats
    ON CONFLICT (day, domain_name) DO UPDATE
    SET
        cls = EXCLUDED.cls,
        fcp = EXCLUDED.fcp,
        inp = EXCLUDED.inp,
        lcp = EXCLUDED.lcp,
        ttfb = EXCLUDED.ttfb,
        created_at = now();
END;
$$;

REVOKE ALL ON FUNCTION public.refresh_rum_history_daily(date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.refresh_rum_history_daily(date) FROM anon;
REVOKE ALL ON FUNCTION public.refresh_rum_history_daily(date) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.refresh_rum_history_daily(date) TO service_role;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
        PERFORM cron.unschedule('rum_history_daily_0003')
        WHERE EXISTS (
            SELECT 1 FROM cron.job WHERE jobname = 'rum_history_daily_0003'
        );

        PERFORM cron.unschedule('rum_history_daily')
        WHERE EXISTS (
            SELECT 1 FROM cron.job WHERE jobname = 'rum_history_daily'
        );

        PERFORM cron.schedule(
            'rum_history_daily',
            '0 0 * * *',
            $cron$SELECT public.refresh_rum_history_daily();$cron$
        );
    END IF;
END $$;
