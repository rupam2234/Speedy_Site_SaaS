-- Forward fix after dropping public.rum_metrics.events:
-- 1. Stop inserting/updating events in upsert_rum_metrics_batch_single.
-- 2. Remove legacy rm.events UNION ALL fallback branches from retained RUM readers and daily cron.

CREATE OR REPLACE FUNCTION public.upsert_rum_metrics_batch_single(payloads jsonb)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
    INSERT INTO public.rum_metrics (
        pageview_id, session_id, domain_name, current_page, previous_page,
        referrer_domain, schema_version, created_at,
        country, region, city, provider,
        device_type, browser_family, os_family, device_memory_gb, language,
        network_effective_type, network_rtt_ms, network_downlink_mbps,
        poor_connection, backend_response_ms, dns_ms, connect_ms,
        tls_handshake_ms, redirect_ms, queue_ms, cache_status, origin_hit,
        transfer_bytes, decoded_bytes,
        fcp_ms, fcp_rating, lcp_ms, lcp_rating, cls_value, cls_rating,
        inp_ms, inp_rating, ttfb_ms, ttfb_rating,
        resource_request_count, resource_transfer_bytes, resource_duration_ms,
        resource_script_count, resource_script_bytes, resource_script_duration_ms,
        resource_image_count, resource_image_bytes, resource_image_duration_ms,
        resource_css_count, resource_css_bytes, resource_css_duration_ms,
        resource_other_count, resource_other_bytes, resource_other_duration_ms,
        long_task_count, failed_resource_count, error_count, diagnostic_evidence
    )
    SELECT
        NULLIF(p->>'pageview_id', ''),
        p->>'session_id',
        p->>'domain_name',
        p->>'current_page',
        p->>'previous_page',
        p->>'referrer_domain',
        NULLIF(p->>'schema_version', '')::smallint,
        COALESCE(p->>'created_at', now()::text)::timestamptz,
        p->>'country',
        p->>'region',
        p->>'city',
        p->>'provider',
        p->>'device_type',
        p->>'browser_family',
        p->>'os_family',
        NULLIF(p->>'device_memory_gb', '')::numeric,
        p->>'language',
        p->>'network_effective_type',
        NULLIF(p->>'network_rtt_ms', '')::integer,
        NULLIF(p->>'network_downlink_mbps', '')::numeric,
        NULLIF(p->>'poor_connection', '')::boolean,
        NULLIF(p->>'backend_response_ms', '')::integer,
        NULLIF(p->>'dns_ms', '')::integer,
        NULLIF(p->>'connect_ms', '')::integer,
        NULLIF(p->>'tls_handshake_ms', '')::integer,
        NULLIF(p->>'redirect_ms', '')::integer,
        NULLIF(p->>'queue_ms', '')::integer,
        p->>'cache_status',
        NULLIF(p->>'origin_hit', '')::boolean,
        NULLIF(p->>'transfer_bytes', '')::bigint,
        NULLIF(p->>'decoded_bytes', '')::bigint,
        NULLIF(p->>'fcp_ms', '')::integer,
        p->>'fcp_rating',
        NULLIF(p->>'lcp_ms', '')::integer,
        p->>'lcp_rating',
        NULLIF(p->>'cls_value', '')::numeric,
        p->>'cls_rating',
        NULLIF(p->>'inp_ms', '')::integer,
        p->>'inp_rating',
        NULLIF(p->>'ttfb_ms', '')::integer,
        p->>'ttfb_rating',
        NULLIF(p->>'resource_request_count', '')::integer,
        NULLIF(p->>'resource_transfer_bytes', '')::bigint,
        NULLIF(p->>'resource_duration_ms', '')::integer,
        NULLIF(p->>'resource_script_count', '')::integer,
        NULLIF(p->>'resource_script_bytes', '')::bigint,
        NULLIF(p->>'resource_script_duration_ms', '')::integer,
        NULLIF(p->>'resource_image_count', '')::integer,
        NULLIF(p->>'resource_image_bytes', '')::bigint,
        NULLIF(p->>'resource_image_duration_ms', '')::integer,
        NULLIF(p->>'resource_css_count', '')::integer,
        NULLIF(p->>'resource_css_bytes', '')::bigint,
        NULLIF(p->>'resource_css_duration_ms', '')::integer,
        NULLIF(p->>'resource_other_count', '')::integer,
        NULLIF(p->>'resource_other_bytes', '')::bigint,
        NULLIF(p->>'resource_other_duration_ms', '')::integer,
        NULLIF(p->>'long_task_count', '')::integer,
        NULLIF(p->>'failed_resource_count', '')::integer,
        NULLIF(p->>'error_count', '')::integer,
        CASE
            WHEN jsonb_typeof(p->'diagnostic_evidence') = 'object'
                THEN p->'diagnostic_evidence'
            ELSE NULL
        END
    FROM jsonb_array_elements(payloads) AS p

    ON CONFLICT (pageview_id) WHERE pageview_id IS NOT NULL DO UPDATE
    SET schema_version = COALESCE(rum_metrics.schema_version, EXCLUDED.schema_version),
        previous_page = COALESCE(rum_metrics.previous_page, EXCLUDED.previous_page),
        referrer_domain = COALESCE(rum_metrics.referrer_domain, EXCLUDED.referrer_domain),
        country = COALESCE(rum_metrics.country, EXCLUDED.country),
        region = COALESCE(rum_metrics.region, EXCLUDED.region),
        city = COALESCE(rum_metrics.city, EXCLUDED.city),
        provider = COALESCE(rum_metrics.provider, EXCLUDED.provider),
        device_type = COALESCE(rum_metrics.device_type, EXCLUDED.device_type),
        browser_family = COALESCE(rum_metrics.browser_family, EXCLUDED.browser_family),
        os_family = COALESCE(rum_metrics.os_family, EXCLUDED.os_family),
        device_memory_gb = COALESCE(rum_metrics.device_memory_gb, EXCLUDED.device_memory_gb),
        language = COALESCE(rum_metrics.language, EXCLUDED.language),
        network_effective_type = COALESCE(rum_metrics.network_effective_type, EXCLUDED.network_effective_type),
        network_rtt_ms = COALESCE(rum_metrics.network_rtt_ms, EXCLUDED.network_rtt_ms),
        network_downlink_mbps = COALESCE(rum_metrics.network_downlink_mbps, EXCLUDED.network_downlink_mbps),
        poor_connection = COALESCE(rum_metrics.poor_connection, EXCLUDED.poor_connection),
        backend_response_ms = COALESCE(rum_metrics.backend_response_ms, EXCLUDED.backend_response_ms),
        dns_ms = COALESCE(rum_metrics.dns_ms, EXCLUDED.dns_ms),
        connect_ms = COALESCE(rum_metrics.connect_ms, EXCLUDED.connect_ms),
        tls_handshake_ms = COALESCE(rum_metrics.tls_handshake_ms, EXCLUDED.tls_handshake_ms),
        redirect_ms = COALESCE(rum_metrics.redirect_ms, EXCLUDED.redirect_ms),
        queue_ms = COALESCE(rum_metrics.queue_ms, EXCLUDED.queue_ms),
        cache_status = COALESCE(rum_metrics.cache_status, EXCLUDED.cache_status),
        origin_hit = COALESCE(rum_metrics.origin_hit, EXCLUDED.origin_hit),
        transfer_bytes = COALESCE(rum_metrics.transfer_bytes, EXCLUDED.transfer_bytes),
        decoded_bytes = COALESCE(rum_metrics.decoded_bytes, EXCLUDED.decoded_bytes),
        fcp_ms = COALESCE(EXCLUDED.fcp_ms, rum_metrics.fcp_ms),
        fcp_rating = COALESCE(EXCLUDED.fcp_rating, rum_metrics.fcp_rating),
        lcp_ms = COALESCE(EXCLUDED.lcp_ms, rum_metrics.lcp_ms),
        lcp_rating = COALESCE(EXCLUDED.lcp_rating, rum_metrics.lcp_rating),
        cls_value = COALESCE(EXCLUDED.cls_value, rum_metrics.cls_value),
        cls_rating = COALESCE(EXCLUDED.cls_rating, rum_metrics.cls_rating),
        inp_ms = COALESCE(EXCLUDED.inp_ms, rum_metrics.inp_ms),
        inp_rating = COALESCE(EXCLUDED.inp_rating, rum_metrics.inp_rating),
        ttfb_ms = COALESCE(EXCLUDED.ttfb_ms, rum_metrics.ttfb_ms),
        ttfb_rating = COALESCE(EXCLUDED.ttfb_rating, rum_metrics.ttfb_rating),
        resource_request_count = COALESCE(EXCLUDED.resource_request_count, rum_metrics.resource_request_count),
        resource_transfer_bytes = COALESCE(EXCLUDED.resource_transfer_bytes, rum_metrics.resource_transfer_bytes),
        resource_duration_ms = COALESCE(EXCLUDED.resource_duration_ms, rum_metrics.resource_duration_ms),
        resource_script_count = COALESCE(EXCLUDED.resource_script_count, rum_metrics.resource_script_count),
        resource_script_bytes = COALESCE(EXCLUDED.resource_script_bytes, rum_metrics.resource_script_bytes),
        resource_script_duration_ms = COALESCE(EXCLUDED.resource_script_duration_ms, rum_metrics.resource_script_duration_ms),
        resource_image_count = COALESCE(EXCLUDED.resource_image_count, rum_metrics.resource_image_count),
        resource_image_bytes = COALESCE(EXCLUDED.resource_image_bytes, rum_metrics.resource_image_bytes),
        resource_image_duration_ms = COALESCE(EXCLUDED.resource_image_duration_ms, rum_metrics.resource_image_duration_ms),
        resource_css_count = COALESCE(EXCLUDED.resource_css_count, rum_metrics.resource_css_count),
        resource_css_bytes = COALESCE(EXCLUDED.resource_css_bytes, rum_metrics.resource_css_bytes),
        resource_css_duration_ms = COALESCE(EXCLUDED.resource_css_duration_ms, rum_metrics.resource_css_duration_ms),
        resource_other_count = COALESCE(EXCLUDED.resource_other_count, rum_metrics.resource_other_count),
        resource_other_bytes = COALESCE(EXCLUDED.resource_other_bytes, rum_metrics.resource_other_bytes),
        resource_other_duration_ms = COALESCE(EXCLUDED.resource_other_duration_ms, rum_metrics.resource_other_duration_ms),
        long_task_count = COALESCE(EXCLUDED.long_task_count, rum_metrics.long_task_count),
        failed_resource_count = COALESCE(EXCLUDED.failed_resource_count, rum_metrics.failed_resource_count),
        error_count = COALESCE(EXCLUDED.error_count, rum_metrics.error_count),
        diagnostic_evidence = COALESCE(rum_metrics.diagnostic_evidence, '{}'::jsonb)
            || COALESCE(EXCLUDED.diagnostic_evidence, '{}'::jsonb);
$$;

REVOKE ALL ON FUNCTION public.upsert_rum_metrics_batch_single(jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.upsert_rum_metrics_batch_single(jsonb) FROM anon;
REVOKE ALL ON FUNCTION public.upsert_rum_metrics_batch_single(jsonb) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.upsert_rum_metrics_batch_single(jsonb) TO service_role;


CREATE OR REPLACE FUNCTION public.rum_metric_readings(
    p_domain text,
    p_start timestamptz,
    p_end timestamptz DEFAULT NULL
)
RETURNS TABLE (
    row_id bigint,
    report_date date,
    current_page text,
    device_type text,
    network_effective_type text,
    metric_name text,
    metric_value numeric,
    rating text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT
        rm.id,
        rm.created_at::date,
        rm.current_page,
        COALESCE(rm.device_type, 'unknown') AS device_type,
        rm.network_effective_type,
        metric.metric_name,
        metric.metric_value::numeric,
        REPLACE(COALESCE(metric.rating, ''), '-', ' ') AS rating
    FROM public.rum_metrics rm
    CROSS JOIN LATERAL (
        VALUES
            ('FCP', rm.fcp_ms, rm.fcp_rating),
            ('LCP', rm.lcp_ms, rm.lcp_rating),
            ('CLS', rm.cls_value, rm.cls_rating),
            ('INP', rm.inp_ms, rm.inp_rating),
            ('TTFB', rm.ttfb_ms, rm.ttfb_rating)
    ) AS metric(metric_name, metric_value, rating)
    WHERE (
        p_domain IS NULL
        OR lower(CASE WHEN rm.domain_name LIKE 'www.%' THEN substring(rm.domain_name from 5) ELSE rm.domain_name END)
            = lower(CASE WHEN p_domain LIKE 'www.%' THEN substring(p_domain from 5) ELSE p_domain END)
    )
      AND rm.schema_version >= 2
      AND rm.created_at >= p_start
      AND (p_end IS NULL OR rm.created_at < p_end)
      AND metric.metric_value IS NOT NULL;
$$;

REVOKE ALL ON FUNCTION public.rum_metric_readings(text, timestamptz, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rum_metric_readings(text, timestamptz, timestamptz) FROM anon;
REVOKE ALL ON FUNCTION public.rum_metric_readings(text, timestamptz, timestamptz) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.rum_metric_readings(text, timestamptz, timestamptz) TO service_role;


CREATE OR REPLACE FUNCTION public.rum_lcp_candidates(
    p_domain text,
    p_start timestamptz DEFAULT '-infinity'::timestamptz,
    p_end timestamptz DEFAULT 'infinity'::timestamptz
)
RETURNS TABLE (
    row_id bigint,
    domain_name text,
    current_page text,
    device_type text,
    device_memory_gb text,
    lcp_value numeric,
    lcp_rating text,
    target text,
    asset_url text,
    transfer_bytes numeric,
    decoded_bytes numeric,
    candidate_ttfb_ms numeric,
    image_width numeric,
    image_height numeric,
    is_lazy boolean,
    fetch_priority text,
    font_family text,
    font_weight text,
    font_size text,
    font_url text,
    font_transfer_bytes numeric,
    resource_load_delay_ms numeric,
    resource_load_duration_ms numeric,
    element_render_delay_ms numeric,
    render_blockers text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT
        rm.id,
        rm.domain_name,
        rm.current_page,
        COALESCE(rm.device_type, 'unknown') AS device_type,
        rm.device_memory_gb::text AS device_memory_gb,
        rm.lcp_ms::numeric AS lcp_value,
        REPLACE(COALESCE(rm.lcp_rating, ''), '-', ' ') AS lcp_rating,
        lcp.target AS target,
        lcp.url AS asset_url,
        lcp.transfer_bytes AS transfer_bytes,
        lcp.decoded_bytes AS decoded_bytes,
        lcp.candidate_ttfb_ms AS candidate_ttfb_ms,
        lcp.image_width AS image_width,
        lcp.image_height AS image_height,
        lcp.is_lazy AS is_lazy,
        lcp.fetch_priority AS fetch_priority,
        lcp.font->>'family' AS font_family,
        lcp.font->>'weight' AS font_weight,
        lcp.font->>'size' AS font_size,
        lcp.font->>'url' AS font_url,
        (lcp.font->>'transfer_bytes')::numeric AS font_transfer_bytes,
        lcp.resource_load_delay_ms AS resource_load_delay_ms,
        lcp.resource_load_duration_ms AS resource_load_duration_ms,
        lcp.element_render_delay_ms AS element_render_delay_ms,
        (
            SELECT string_agg(blocker.url || ' (' || blocker.finish_time_ms || 'ms)', E'\n' ORDER BY blocker.finish_time_ms DESC)
            FROM jsonb_array_elements(
                CASE WHEN jsonb_typeof(rm.diagnostic_evidence->'render_blockers') = 'array'
                    THEN rm.diagnostic_evidence->'render_blockers' ELSE '[]'::jsonb END
            ) blocker_doc
            CROSS JOIN LATERAL jsonb_to_recordset(
                CASE WHEN jsonb_typeof(blocker_doc) = 'object'
                    THEN jsonb_build_array(blocker_doc) ELSE '[]'::jsonb END
            ) blocker(url text, finish_time_ms numeric)
        ) AS render_blockers
    FROM public.rum_metrics rm
    CROSS JOIN LATERAL (
        SELECT candidate.*
        FROM jsonb_array_elements(
            CASE WHEN jsonb_typeof(rm.diagnostic_evidence->'lcp') = 'array'
                THEN rm.diagnostic_evidence->'lcp' ELSE '[]'::jsonb END
        ) candidate_doc
        CROSS JOIN LATERAL jsonb_to_recordset(
            CASE WHEN jsonb_typeof(candidate_doc) = 'object'
                THEN jsonb_build_array(candidate_doc) ELSE '[]'::jsonb END
        ) candidate(
            target text,
            url text,
            transfer_bytes numeric,
            decoded_bytes numeric,
            candidate_ttfb_ms numeric,
            image_width numeric,
            image_height numeric,
            is_lazy boolean,
            fetch_priority text,
            font jsonb,
            resource_load_delay_ms numeric,
            resource_load_duration_ms numeric,
            element_render_delay_ms numeric
        )
        WHERE candidate.target IS NOT NULL
        LIMIT 1
    ) lcp
    WHERE (p_domain IS NULL OR rm.domain_name = p_domain)
      AND rm.schema_version >= 2
      AND rm.created_at >= p_start
      AND rm.created_at < p_end;
$$;

REVOKE ALL ON FUNCTION public.rum_lcp_candidates(text, timestamptz, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rum_lcp_candidates(text, timestamptz, timestamptz) FROM anon;
REVOKE ALL ON FUNCTION public.rum_lcp_candidates(text, timestamptz, timestamptz) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.rum_lcp_candidates(text, timestamptz, timestamptz) TO service_role;


CREATE OR REPLACE FUNCTION public.rum_cls_shifts(p_domain text)
RETURNS TABLE (
    row_id bigint,
    current_page text,
    device_type text,
    total_cls_value numeric,
    target text,
    involved_elements jsonb,
    value numeric,
    viewport_ratio numeric,
    time_ms numeric,
    load_state text,
    area_delta numeric,
    distance_moved numeric,
    dx numeric,
    dy numeric,
    previous_rect jsonb,
    current_rect jsonb
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT
        rm.id,
        rm.current_page,
        COALESCE(rm.device_type, 'unknown') AS device_type,
        rm.cls_value::numeric AS total_cls_value,
        shift.shift_doc->>'target' AS target,
        shift.shift_doc->'involved_elements' AS involved_elements,
        (shift.shift_doc->>'value')::numeric AS value,
        (shift.shift_doc->>'viewport_ratio')::numeric AS viewport_ratio,
        (shift.shift_doc->>'time_ms')::numeric AS time_ms,
        shift.shift_doc->>'load_state' AS load_state,
        (shift.shift_doc->>'area_delta')::numeric AS area_delta,
        (shift.shift_doc->>'distance_moved')::numeric AS distance_moved,
        (shift.shift_doc->>'dx')::numeric AS dx,
        (shift.shift_doc->>'dy')::numeric AS dy,
        shift.shift_doc->'previous_rect' AS previous_rect,
        shift.shift_doc->'current_rect' AS current_rect
    FROM public.rum_metrics rm
    CROSS JOIN LATERAL (
        SELECT jsonb_array_elements(COALESCE(rm.diagnostic_evidence->'cls_shifts', '[]'::jsonb)) AS shift_doc
    ) shift
    WHERE (p_domain IS NULL OR rm.domain_name = p_domain)
      AND rm.schema_version >= 2
      AND rm.created_at >= now() - interval '7 days'
      AND rm.cls_value > 0.001;
$$;

REVOKE ALL ON FUNCTION public.rum_cls_shifts(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rum_cls_shifts(text) FROM anon;
REVOKE ALL ON FUNCTION public.rum_cls_shifts(text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.rum_cls_shifts(text) TO service_role;


CREATE OR REPLACE FUNCTION public.rum_inp_interactions(p_domain text)
RETURNS TABLE (
    row_id bigint,
    current_page text,
    device_type text,
    created_at timestamptz,
    inp_value numeric,
    rating text,
    interaction_type text,
    target_element text,
    input_delay numeric,
    processing_duration numeric,
    presentation_delay numeric,
    responsible_scripts text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT
        rm.id,
        rm.current_page,
        COALESCE(rm.device_type, 'unknown') AS device_type,
        rm.created_at,
        rm.inp_ms::numeric AS inp_value,
        REPLACE(COALESCE(rm.inp_rating, ''), '-', ' ') AS rating,
        rm.diagnostic_evidence->'inp'->>'event_type' AS interaction_type,
        rm.diagnostic_evidence->'inp'->>'target' AS target_element,
        (rm.diagnostic_evidence->'inp'->>'input_delay_ms')::numeric AS input_delay,
        (rm.diagnostic_evidence->'inp'->>'processing_ms')::numeric AS processing_duration,
        (rm.diagnostic_evidence->'inp'->>'presentation_ms')::numeric AS presentation_delay,
        (
            SELECT string_agg(script->>'url', ', ')
            FROM jsonb_array_elements(COALESCE(rm.diagnostic_evidence->'inp'->'scripts', '[]'::jsonb)) script
        ) AS responsible_scripts
    FROM public.rum_metrics rm
    WHERE (p_domain IS NULL OR rm.domain_name = p_domain)
      AND rm.schema_version >= 2
      AND rm.diagnostic_evidence->'inp' IS NOT NULL;
$$;

REVOKE ALL ON FUNCTION public.rum_inp_interactions(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rum_inp_interactions(text) FROM anon;
REVOKE ALL ON FUNCTION public.rum_inp_interactions(text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.rum_inp_interactions(text) TO service_role;


CREATE OR REPLACE FUNCTION public.page_performance_analysis(p_domain text DEFAULT NULL)
RETURNS TABLE (
    device_type text,
    current_page text,
    visit_count bigint,
    performance_group text,
    avg_lcp_ms numeric,
    avg_cls numeric,
    avg_inp_ms numeric,
    lcp_elements jsonb,
    cls_elements jsonb,
    inp_elements jsonb
)
LANGUAGE plpgsql
STABLE
AS $$
#variable_conflict use_column
BEGIN
    RETURN QUERY
    WITH metric_rows AS (
        SELECT
            rm.id AS row_id,
            rm.current_page,
            COALESCE(rm.device_type, 'unknown') AS device_type,
            rm.lcp_ms::numeric AS lcp_value,
            rm.cls_value::numeric AS cls_value,
            rm.inp_ms::numeric AS inp_value,
            rm.diagnostic_evidence->'lcp'->0->>'target' AS lcp_target,
            rm.diagnostic_evidence->'cls_shifts'->0->>'target' AS cls_target,
            rm.diagnostic_evidence->'inp'->>'target' AS inp_target
        FROM public.rum_metrics rm
        WHERE rm.schema_version >= 2
          AND rm.created_at >= current_date - interval '7 days'
          AND (p_domain IS NULL OR rm.domain_name = p_domain)
    ),
    page_stats AS (
        SELECT
            current_page,
            device_type,
            count(DISTINCT row_id) AS visits,
            avg(lcp_value) AS avg_lcp,
            avg(cls_value) AS avg_cls,
            avg(inp_value) AS avg_inp
        FROM metric_rows
        GROUP BY current_page, device_type
    ),
    top_pages AS (
        SELECT *
        FROM (
            SELECT page_stats.*, row_number() OVER (
                PARTITION BY device_type ORDER BY visits DESC
            ) AS page_rank
            FROM page_stats
        ) ranked
        WHERE page_rank <= 20
    ),
    targets AS (
        SELECT
            metric_rows.current_page,
            metric_rows.device_type,
            metric_name,
            target,
            count(*) AS count
        FROM metric_rows
        CROSS JOIN LATERAL (
            VALUES
                ('LCP', metric_rows.lcp_target),
                ('CLS', metric_rows.cls_target),
                ('INP', metric_rows.inp_target)
        ) target(metric_name, target)
        WHERE target IS NOT NULL
        GROUP BY metric_rows.current_page, metric_rows.device_type, metric_name, target
    ),
    top_elements AS (
        SELECT
            current_page,
            device_type,
            metric_name,
            jsonb_agg(jsonb_build_object('el', target, 'count', count) ORDER BY count DESC) AS elements
        FROM (
            SELECT targets.*, row_number() OVER (
                PARTITION BY current_page, device_type, metric_name ORDER BY count DESC
            ) AS element_rank
            FROM targets
        ) ranked
        WHERE element_rank <= 3
        GROUP BY current_page, device_type, metric_name
    )
    SELECT
        top_pages.device_type,
        top_pages.current_page,
        top_pages.visits::bigint,
        CASE
            WHEN top_pages.avg_lcp <= 2500 AND top_pages.avg_cls <= 0.1
                AND (top_pages.avg_inp <= 200 OR top_pages.avg_inp IS NULL) THEN 'Good'
            WHEN top_pages.avg_lcp > 4000 OR top_pages.avg_cls > 0.25 OR top_pages.avg_inp > 500 THEN 'Poor'
            ELSE 'Average'
        END AS performance_group,
        round(top_pages.avg_lcp, 0) AS avg_lcp_ms,
        round(top_pages.avg_cls, 3) AS avg_cls,
        round(top_pages.avg_inp, 0) AS avg_inp_ms,
        coalesce(lcp_top.elements, '[]'::jsonb) AS lcp_elements,
        coalesce(cls_top.elements, '[]'::jsonb) AS cls_elements,
        coalesce(inp_top.elements, '[]'::jsonb) AS inp_elements
    FROM top_pages
    LEFT JOIN top_elements lcp_top
      ON top_pages.current_page = lcp_top.current_page
     AND top_pages.device_type = lcp_top.device_type
     AND lcp_top.metric_name = 'LCP'
    LEFT JOIN top_elements cls_top
      ON top_pages.current_page = cls_top.current_page
     AND top_pages.device_type = cls_top.device_type
     AND cls_top.metric_name = 'CLS'
    LEFT JOIN top_elements inp_top
      ON top_pages.current_page = inp_top.current_page
     AND top_pages.device_type = inp_top.device_type
     AND inp_top.metric_name = 'INP'
    ORDER BY
        top_pages.device_type,
        CASE
            WHEN top_pages.avg_lcp > 4000 OR top_pages.avg_cls > 0.25 OR top_pages.avg_inp > 500 THEN 1
            WHEN top_pages.avg_lcp <= 2500 AND top_pages.avg_cls <= 0.1
                AND (top_pages.avg_inp <= 200 OR top_pages.avg_inp IS NULL) THEN 3
            ELSE 2
        END,
        top_pages.visits DESC;
END;
$$;


CREATE OR REPLACE FUNCTION public.ttfb_contributors(p_domain text)
RETURNS TABLE (
    page_path text,
    device_type text,
    occurrence_count bigint,
    p75_ttfb numeric,
    p75_dns numeric,
    p75_tcp numeric,
    p75_server numeric,
    origin_hit_rate numeric,
    avg_rtt numeric,
    avg_downlink numeric,
    top_country text,
    top_isp text
)
LANGUAGE sql
STABLE
AS $$
    WITH base AS (
        SELECT
            rm.current_page AS page_path,
            rm.device_type,
            rm.ttfb_ms::numeric AS ttfb_ms,
            rm.dns_ms::numeric AS ttfb_dns,
            rm.connect_ms::numeric AS ttfb_tcp,
            rm.backend_response_ms::numeric AS ttfb_server,
            rm.origin_hit,
            rm.network_rtt_ms::numeric AS rtt,
            rm.network_downlink_mbps::numeric AS downlink,
            rm.country,
            rm.provider AS isp
        FROM public.rum_metrics rm
        WHERE rm.domain_name = p_domain
          AND rm.schema_version >= 2
          AND rm.created_at >= current_date - interval '7 days'
    )
    SELECT
        page_path,
        device_type,
        count(*) AS occurrence_count,
        percentile_cont(0.75) WITHIN GROUP (ORDER BY ttfb_ms)::numeric(10,2) AS p75_ttfb,
        percentile_cont(0.75) WITHIN GROUP (ORDER BY ttfb_dns)::numeric(10,2) AS p75_dns,
        percentile_cont(0.75) WITHIN GROUP (ORDER BY ttfb_tcp)::numeric(10,2) AS p75_tcp,
        percentile_cont(0.75) WITHIN GROUP (ORDER BY ttfb_server)::numeric(10,2) AS p75_server,
        round(100.0 * count(*) FILTER (WHERE origin_hit = true) / nullif(count(*), 0), 1) AS origin_hit_rate,
        round(avg(rtt), 0) AS avg_rtt,
        round(avg(downlink), 1) AS avg_downlink,
        mode() WITHIN GROUP (ORDER BY country) AS top_country,
        mode() WITHIN GROUP (ORDER BY isp) AS top_isp
    FROM base
    WHERE ttfb_ms IS NOT NULL
    GROUP BY page_path, device_type
    HAVING count(*) >= 2
       AND percentile_cont(0.75) WITHIN GROUP (ORDER BY ttfb_ms) > 800
    ORDER BY p75_ttfb DESC;
$$;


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
