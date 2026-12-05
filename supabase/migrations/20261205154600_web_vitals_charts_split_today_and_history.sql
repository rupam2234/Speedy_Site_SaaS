-- Split get_rum_history: today (UTC) live from rum_metrics via rum_metric_readings,
-- previous days (< current UTC date) from rum_history_new.

CREATE OR REPLACE FUNCTION public.get_rum_history(
    p_domain text,
    p_from date,
    p_to date
)
RETURNS TABLE (
    day date,
    cls jsonb,
    fcp jsonb,
    inp jsonb,
    lcp jsonb,
    ttfb jsonb,
    distributions jsonb
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    WITH bounds AS (
        SELECT (now() AT TIME ZONE 'UTC')::date AS today_utc
    ),
    today_readings AS (
        SELECT
            metric.report_date,
            metric.device_type,
            lower(metric.metric_name) AS metric_name,
            metric.metric_value
        FROM bounds
        CROSS JOIN LATERAL public.rum_metric_readings(
            p_domain,
            GREATEST(p_from, bounds.today_utc)::timestamptz,
            (bounds.today_utc + 1)::timestamptz
        ) metric
        WHERE p_to >= bounds.today_utc
          AND p_from <= bounds.today_utc
          AND metric.current_page IS NOT NULL
    ),
    today_device_stats AS (
        SELECT
            report_date,
            device_type,
            metric_name,
            count(*) AS samples,
            round(percentile_cont(0.50) WITHIN GROUP (ORDER BY metric_value)::numeric, 2) AS p50,
            round(percentile_cont(0.75) WITHIN GROUP (ORDER BY metric_value)::numeric, 2) AS p75,
            round(percentile_cont(0.90) WITHIN GROUP (ORDER BY metric_value)::numeric, 2) AS p90,
            round(percentile_cont(0.95) WITHIN GROUP (ORDER BY metric_value)::numeric, 2) AS p95,
            round(percentile_cont(0.99) WITHIN GROUP (ORDER BY metric_value)::numeric, 2) AS p99
        FROM today_readings
        GROUP BY report_date, device_type, metric_name
    ),
    today_metric_stats AS (
        SELECT
            report_date,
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
        FROM today_device_stats
        GROUP BY report_date, metric_name
    ),
    today_daily AS (
        SELECT
            report_date AS day,
            COALESCE((jsonb_object_agg(metric_name, devices))->'cls', '{}'::jsonb) AS cls,
            COALESCE((jsonb_object_agg(metric_name, devices))->'fcp', '{}'::jsonb) AS fcp,
            COALESCE((jsonb_object_agg(metric_name, devices))->'inp', '{}'::jsonb) AS inp,
            COALESCE((jsonb_object_agg(metric_name, devices))->'lcp', '{}'::jsonb) AS lcp,
            COALESCE((jsonb_object_agg(metric_name, devices))->'ttfb', '{}'::jsonb) AS ttfb
        FROM today_metric_stats
        GROUP BY report_date
    ),
    history_daily AS (
        SELECT
            h.day,
            COALESCE(h.cls, '{}'::jsonb) AS cls,
            COALESCE(h.fcp, '{}'::jsonb) AS fcp,
            COALESCE(h.inp, '{}'::jsonb) AS inp,
            COALESCE(h.lcp, '{}'::jsonb) AS lcp,
            COALESCE(h.ttfb, '{}'::jsonb) AS ttfb
        FROM public.rum_history_new h
        CROSS JOIN bounds
        WHERE h.domain_name = p_domain
          AND h.day >= p_from
          AND h.day <= LEAST(p_to, bounds.today_utc - 1)
    ),
    combined_daily AS (
        SELECT day, cls, fcp, inp, lcp, ttfb FROM history_daily
        UNION ALL
        SELECT day, cls, fcp, inp, lcp, ttfb FROM today_daily
    ),
    distributions_agg AS (
        SELECT
            metric.device_type,
            upper(metric.metric_name) AS metric,
            count(*) FILTER (WHERE lower(replace(metric.rating, '-', ' ')) = 'good') AS good_count,
            count(*) FILTER (WHERE lower(replace(metric.rating, '-', ' ')) = 'needs improvement') AS needs_improvement_count,
            count(*) FILTER (WHERE lower(replace(metric.rating, '-', ' ')) = 'poor') AS poor_count
        FROM public.rum_metric_readings(
            p_domain,
            p_from::timestamptz,
            (p_to + 1)::timestamptz
        ) metric
        WHERE metric.current_page IS NOT NULL
          AND upper(metric.metric_name) IN ('LCP', 'INP', 'CLS', 'TTFB', 'FCP')
        GROUP BY metric.device_type, upper(metric.metric_name)
        ORDER BY metric.device_type, upper(metric.metric_name)
    ),
    distributions_json AS (
        SELECT COALESCE(
            jsonb_agg(
                jsonb_build_object(
                    'device_type', device_type,
                    'metric', metric,
                    'good_count', good_count,
                    'needs_improvement_count', needs_improvement_count,
                    'poor_count', poor_count
                )
            ),
            '[]'::jsonb
        ) AS distributions
        FROM distributions_agg
    )
    SELECT
        combined_daily.day,
        combined_daily.cls,
        combined_daily.fcp,
        combined_daily.inp,
        combined_daily.lcp,
        combined_daily.ttfb,
        distributions_json.distributions
    FROM combined_daily
    CROSS JOIN distributions_json
    ORDER BY combined_daily.day;
$$;

REVOKE ALL ON FUNCTION public.get_rum_history(text, date, date) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_rum_history(text, date, date) FROM anon;
REVOKE ALL ON FUNCTION public.get_rum_history(text, date, date) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.get_rum_history(text, date, date) TO service_role;
