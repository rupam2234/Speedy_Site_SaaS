-- Phase 2: Define Cold Snapshot Schema for RUM Hot and Cold History Retention.

CREATE TABLE IF NOT EXISTS public.rum_daily_snapshots (
    domain text NOT NULL,
    day date NOT NULL,
    device_type text NOT NULL,
    metric_name text NOT NULL,
    samples bigint NOT NULL DEFAULT 0,
    good_count bigint NOT NULL DEFAULT 0,
    needs_improvement_count bigint NOT NULL DEFAULT 0,
    poor_count bigint NOT NULL DEFAULT 0,
    p50 numeric NOT NULL,
    p75 numeric NOT NULL,
    p90 numeric NOT NULL,
    p95 numeric NOT NULL,
    p99 numeric NOT NULL,
    is_finalized boolean NOT NULL DEFAULT false,
    finalized_at timestamptz,
    snapshot_version integer NOT NULL DEFAULT 1,
    source_max_created_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (domain, day, device_type, metric_name),
    CONSTRAINT rum_daily_snapshots_metric_name_check
        CHECK (metric_name IN ('cls', 'fcp', 'inp', 'lcp', 'ttfb')),
    CONSTRAINT rum_daily_snapshots_counts_check
        CHECK (
            samples >= 0
            AND good_count >= 0
            AND needs_improvement_count >= 0
            AND poor_count >= 0
        )
);

CREATE INDEX IF NOT EXISTS idx_rum_daily_snapshots_domain_day
    ON public.rum_daily_snapshots (domain, day DESC);

CREATE INDEX IF NOT EXISTS idx_rum_daily_snapshots_finalized_day
    ON public.rum_daily_snapshots (day, is_finalized);

ALTER TABLE public.rum_daily_snapshots ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.rum_daily_snapshots FROM PUBLIC;
REVOKE ALL ON TABLE public.rum_daily_snapshots FROM anon;
REVOKE ALL ON TABLE public.rum_daily_snapshots FROM authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.rum_daily_snapshots TO service_role;
