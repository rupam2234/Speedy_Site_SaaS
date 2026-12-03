-- Track existing pg_cron jobs that were previously created directly in the database.

CREATE EXTENSION IF NOT EXISTS pg_cron;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
        -- 1. delete-old-rum-metrics
        PERFORM cron.unschedule('delete-old-rum-metrics')
        WHERE EXISTS (
            SELECT 1 FROM cron.job WHERE jobname = 'delete-old-rum-metrics'
        );
        PERFORM cron.schedule(
            'delete-old-rum-metrics',
            '0 0 * * *',
            $cron$SELECT public.delete_old_rum_metrics()$cron$
        );

        -- 2. rum_history_daily_0003
        PERFORM cron.unschedule('rum_history_daily_0003')
        WHERE EXISTS (
            SELECT 1 FROM cron.job WHERE jobname = 'rum_history_daily_0003'
        );
        PERFORM cron.schedule(
            'rum_history_daily_0003',
            '0 * * * *',
            $cron$
WITH base AS (
  SELECT
    created_at::date AS day,
    COALESCE(
      (jsonb_path_query_first(events, '$[*] ? (@.type == "client-info")')->>'deviceType')::text,
      'unknown'
    ) AS device_type,
    domain_name,
    jsonb_path_query(events, '$[*] ? (@.type == "web-vital")') AS vital
  FROM public.rum_metrics
  WHERE created_at::date = current_date
), typed AS (
  SELECT
    day,
    device_type,
    domain_name,
    (vital->>'name') AS name,
    NULLIF(vital->>'value','')::numeric AS value
  FROM base
), filtered AS (
  SELECT *
  FROM typed
  WHERE name IN ('LCP','INP','FCP','CLS','TTFB') AND value IS NOT NULL
), agg AS (
  SELECT 
    day,
    domain_name,
    device_type,
    name AS metric,
    percentile_cont(0.50) WITHIN GROUP (ORDER BY value) AS p50,
    percentile_cont(0.75) WITHIN GROUP (ORDER BY value) AS p75,
    percentile_cont(0.90) WITHIN GROUP (ORDER BY value) AS p90,
    percentile_cont(0.95) WITHIN GROUP (ORDER BY value) AS p95,
    percentile_cont(0.99) WITHIN GROUP (ORDER BY value) AS p99,
    count(*) AS samples
  FROM filtered
  GROUP BY day, domain_name, device_type, name
), pivot AS (
  SELECT
    day,
    domain_name,
    device_type,
    jsonb_build_object(
      'p50', max(p50) FILTER (WHERE metric='CLS'),
      'p75', max(p75) FILTER (WHERE metric='CLS'),
      'p90', max(p90) FILTER (WHERE metric='CLS'),
      'p95', max(p95) FILTER (WHERE metric='CLS'),
      'p99', max(p99) FILTER (WHERE metric='CLS'),
      'samples', max(samples) FILTER (WHERE metric='CLS')
    ) AS cls,
    jsonb_build_object(
      'p50', max(p50) FILTER (WHERE metric='FCP'),
      'p75', max(p75) FILTER (WHERE metric='FCP'),
      'p90', max(p90) FILTER (WHERE metric='FCP'),
      'p95', max(p95) FILTER (WHERE metric='FCP'),
      'p99', max(p99) FILTER (WHERE metric='FCP'),
      'samples', max(samples) FILTER (WHERE metric='FCP')
    ) AS fcp,
    jsonb_build_object(
      'p50', max(p50) FILTER (WHERE metric='INP'),
      'p75', max(p75) FILTER (WHERE metric='INP'),
      'p90', max(p90) FILTER (WHERE metric='INP'),
      'p95', max(p95) FILTER (WHERE metric='INP'),
      'p99', max(p99) FILTER (WHERE metric='INP'),
      'samples', max(samples) FILTER (WHERE metric='INP')
    ) AS inp,
    jsonb_build_object(
      'p50', max(p50) FILTER (WHERE metric='LCP'),
      'p75', max(p75) FILTER (WHERE metric='LCP'),
      'p90', max(p90) FILTER (WHERE metric='LCP'),
      'p95', max(p95) FILTER (WHERE metric='LCP'),
      'p99', max(p99) FILTER (WHERE metric='LCP'),
      'samples', max(samples) FILTER (WHERE metric='LCP')
    ) AS lcp,
    jsonb_build_object(
      'p50', max(p50) FILTER (WHERE metric='TTFB'),
      'p75', max(p75) FILTER (WHERE metric='TTFB'),
      'p90', max(p90) FILTER (WHERE metric='TTFB'),
      'p95', max(p95) FILTER (WHERE metric='TTFB'),
      'p99', max(p99) FILTER (WHERE metric='TTFB'),
      'samples', max(samples) FILTER (WHERE metric='TTFB')
    ) AS ttfb
  FROM agg
  GROUP BY day, domain_name, device_type
), per_metric_device_json AS (
  SELECT
    day,
    domain_name,
    jsonb_object_agg(device_type, cls)  AS cls_by_device,
    jsonb_object_agg(device_type, fcp)  AS fcp_by_device,
    jsonb_object_agg(device_type, inp)  AS inp_by_device,
    jsonb_object_agg(device_type, lcp)  AS lcp_by_device,
    jsonb_object_agg(device_type, ttfb) AS ttfb_by_device
  FROM pivot
  GROUP BY day, domain_name
)
INSERT INTO public.rum_history_new AS t
  (day, domain_name, cls, fcp, inp, lcp, ttfb)
SELECT
  day,
  domain_name,
  COALESCE(cls_by_device,  '{}'::jsonb),
  COALESCE(fcp_by_device,  '{}'::jsonb),
  COALESCE(inp_by_device,  '{}'::jsonb),
  COALESCE(lcp_by_device,  '{}'::jsonb),
  COALESCE(ttfb_by_device, '{}'::jsonb)
FROM per_metric_device_json
ON CONFLICT (day, domain_name) DO UPDATE
SET
  cls  = EXCLUDED.cls,
  fcp  = EXCLUDED.fcp,
  inp  = EXCLUDED.inp,
  lcp  = EXCLUDED.lcp,
  ttfb = EXCLUDED.ttfb,
  created_at = now();
            $cron$
        );

        -- 3. rum-daily-distributions
        PERFORM cron.unschedule('rum-daily-distributions')
        WHERE EXISTS (
            SELECT 1 FROM cron.job WHERE jobname = 'rum-daily-distributions'
        );
        PERFORM cron.schedule(
            'rum-daily-distributions',
            '5 0 * * *',
            $cron$select public.refresh_rum_daily_distributions();$cron$
        );

        -- 4. origin-hit-per-site-aggregator
        PERFORM cron.unschedule('origin-hit-per-site-aggregator')
        WHERE EXISTS (
            SELECT 1 FROM cron.job WHERE jobname = 'origin-hit-per-site-aggregator'
        );
        PERFORM cron.schedule(
            'origin-hit-per-site-aggregator',
            '0 * * * *',
            $cron$
INSERT INTO public.rum_origin_hits_agg (
  domain_name, 
  agg_time, 
  total_origin_events, 
  origin_hit_count, 
  origin_hit_percentage
)
WITH raw_events AS (
  -- 1. Unnest the JSON array and filter for navigation-timings
  SELECT 
    domain_name,
    date_trunc('hour', created_at) as agg_hour,
    elem->>'cacheStatus' as cache_status
  FROM public.rum_metrics,
  LATERAL jsonb_array_elements(events) AS elem
  WHERE elem->>'type' = 'navigation-timings'
    -- 2. Only process the last hour
    AND created_at >= date_trunc('hour', now() - interval '1 hour')
    AND created_at < date_trunc('hour', now())
),
aggregated_stats AS (
  -- 3. Calculate counts and percentages
  SELECT 
    domain_name,
    agg_hour,
    COUNT(*) as total_events,
    -- Count as Origin Hit if status is DYNAMIC, MISS, unknown, EXPIRED, etc.
    COUNT(*) FILTER (
      WHERE UPPER(cache_status) NOT IN ('HIT', 'PUSHED') 
      OR cache_status IS NULL
    ) as origin_hits
  FROM raw_events
  GROUP BY 1, 2
)
SELECT 
  domain_name,
  agg_hour,
  total_events,
  origin_hits,
  -- Calculate percentage, handle division by zero just in case
  CASE 
    WHEN total_events = 0 THEN 0 
    ELSE ROUND((origin_hits::numeric / total_events::numeric) * 100, 2) 
  END
FROM aggregated_stats
-- 4. If data for this hour already exists, update it with the new numbers
ON CONFLICT (domain_name, agg_time) 
DO UPDATE SET 
  total_origin_events = EXCLUDED.total_origin_events,
  origin_hit_count = EXCLUDED.origin_hit_count,
  origin_hit_percentage = EXCLUDED.origin_hit_percentage;
            $cron$
        );

        -- 5. Delete Origin Hits Data Prior to 30 Days
        PERFORM cron.unschedule('Delete Origin Hits Data Prior to 30 Days')
        WHERE EXISTS (
            SELECT 1 FROM cron.job WHERE jobname = 'Delete Origin Hits Data Prior to 30 Days'
        );
        PERFORM cron.schedule(
            'Delete Origin Hits Data Prior to 30 Days',
            '0 0 * * *',
            $cron$SELECT delete_old_rum_hits();$cron$
        );
    END IF;
EXCEPTION
    WHEN OTHERS THEN
        RAISE NOTICE 'pg_cron registration skipped or deferred: %', SQLERRM;
END $$;
