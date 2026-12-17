import { Database } from "@/lib/db";

export type OrderData = Database["public"]["Tables"]["orders"]["Insert"];

export type RumDeviceType = "desktop" | "mobile" | "tablet" | "unknown";

export type RumMetricName = "LCP" | "INP" | "CLS" | "TTFB" | "FCP";

export interface RumDevicePercentileStats {
    p50: number;
    p75: number;
    p90: number;
    p95: number;
    p99: number;
    samples: number;
}

export type RumMetricByDevice = Partial<
    Record<RumDeviceType, RumDevicePercentileStats>
> &
    Record<string, RumDevicePercentileStats | undefined>;

export interface RumDistributionEntry {
    device_type: RumDeviceType | string;
    metric: RumMetricName | string;
    good_count: number;
    needs_improvement_count: number;
    poor_count: number;
}

export interface RumHistoryDay {
    day: string;
    cls: RumMetricByDevice;
    fcp: RumMetricByDevice;
    inp: RumMetricByDevice;
    lcp: RumMetricByDevice;
    ttfb: RumMetricByDevice;
}

export interface RumHistoryResponse {
    rum_history_data: RumHistoryDay[];
    distributions: RumDistributionEntry[];
}

export type Rum_history = Omit<
    Database["public"]["Tables"]["rum_history_new"]["Insert"],
    "cls" | "fcp" | "inp" | "lcp" | "ttfb"
> & {
    cls?: RumMetricByDevice;
    fcp?: RumMetricByDevice;
    inp?: RumMetricByDevice;
    lcp?: RumMetricByDevice;
    ttfb?: RumMetricByDevice;
};

export type CloudflareConfig =
    Database["public"]["Tables"]["cloudflare_auth"]["Insert"];

export type SpeedySiteTickets =
    Database["public"]["Tables"]["tickets"]["Insert"];

export type TicketMessages =
    Database["public"]["Tables"]["ticket_messages"]["Insert"];

export type CacheEfficiency =
    Database["public"]["Tables"]["rum_origin_hits_agg"]["Insert"];

export type WordPress_key = Database["public"]["Tables"]["wp_key"]["Insert"];

export type Notifications =
    Database["public"]["Tables"]["notifications"]["Insert"];

export type EmailReporting =
    Database["public"]["Tables"]["email_reporting"]["Insert"];

export type EmailReportingEntry = Required<
    Pick<EmailReporting, "optional_email" | "report_verbosity">
>;
export type EmailReportingUpdate = {
    order_id: string;
    entries: EmailReportingEntry[];
};

export type FontMetrics =
    Database["public"]["Functions"]["font_analysis"]["Returns"];

export type WordPress_cred =
    Database["public"]["Tables"]["wordpress_cred"]["Insert"];
