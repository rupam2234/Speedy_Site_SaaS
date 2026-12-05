import { setupDB } from "@/lib/db";
import { authorizeRumDomain } from "@/lib/rum/siteAccess";
import type {
  RumDistributionEntry,
  RumHistoryDay,
  RumHistoryResponse,
  RumMetricByDevice,
} from "@/app/api/helpers/dataTypes";

const worker = setupDB();

interface RumHistoryRequest {
  domain: string;
  date_from: string;
  date_to: string;
}

export async function POST(req: Request) {
  try {
    const { domain, date_from, date_to }: RumHistoryRequest = await req.json();

    if (!domain || !date_from || !date_to) {
      return Response.json(
        { message: "Missing required fields" },
        { status: 400 },
      );
    }

    const access = await authorizeRumDomain(domain);
    if (!access.ok) {
      return Response.json(
        { error: access.error, message: access.message },
        { status: access.status },
      );
    }

    const { data: raw_history_data, error: rum_history_error } =
      await worker.rpc("get_rum_history", {
        p_domain: access.site.domainName,
        p_from: date_from,
        p_to: date_to,
      });

    if (rum_history_error) {
      throw new Error(rum_history_error.message ?? "Error fetching rum history data")
    }

    const rows = Array.isArray(raw_history_data) ? raw_history_data : [];
    const distributions = (rows[0]?.distributions ??
      []) as unknown as RumDistributionEntry[];
    const rum_history_data: RumHistoryDay[] = rows.map((row) => ({
      day: row.day,
      cls: (row.cls ?? {}) as unknown as RumMetricByDevice,
      fcp: (row.fcp ?? {}) as unknown as RumMetricByDevice,
      inp: (row.inp ?? {}) as unknown as RumMetricByDevice,
      lcp: (row.lcp ?? {}) as unknown as RumMetricByDevice,
      ttfb: (row.ttfb ?? {}) as unknown as RumMetricByDevice,
    }));

    const payload: RumHistoryResponse = { rum_history_data, distributions };
    return Response.json(payload, { status: 200 });
  } catch (err: any) {
    return Response.json(
      { message: err.message || "Unexpected error" },
      { status: 500 },
    );
  }
}
