"use client";

import { useEffect, useMemo, useRef } from "react";
import * as echarts from "echarts/core";
import {
  TitleComponent,
  TooltipComponent,
  GridComponent,
  DatasetComponent,
  GraphicComponent,
  MarkLineComponent,
  TransformComponent,
} from "echarts/components";
import { LineChart } from "echarts/charts";
import { CanvasRenderer } from "echarts/renderers";
import { UniversalTransition } from "echarts/features";
import { useTheme } from "@/components/theme/ThemeProvider";
import { useSiteContext } from "@/app/(dashboard)/dashboard/siteContext";
import TooltipIcon from "@/components/theme/customTooltip";
import { debounce } from "@/components/utils";
import { getP75Status, SimpleTrendInsight, Metric, getDistStatus } from ".";
import { CustomTooltip } from "@/components/theme";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";

echarts.use([
  TitleComponent,
  TooltipComponent,
  GridComponent,
  DatasetComponent,
  GraphicComponent,
  TransformComponent,
  MarkLineComponent,
  LineChart,
  CanvasRenderer,
  UniversalTransition,
]);

type DeviceDistribution = {
  device_type: "desktop" | "mobile" | "tablet";
  good_count: number;
  needs_improvement_count: number;
  poor_count: number;
};

interface ChartProps {
  data: any[];
  metric_key: string;
  shares: DeviceDistribution;
  total_events: number;
}

export function getRanges(metric_key: string) {
  const ranges: {
    [key: string]: { a: number; b: number; c: number; d: number };
  } = {
    lcp: { a: 0, b: 2500, c: 4000, d: 6000 },
    cls: { a: 0, b: 0.1, c: 0.25, d: 0.5 },
    fcp: { a: 0, b: 1800, c: 3000, d: 4500 },
    inp: { a: 0, b: 200, c: 500, d: 800 },
    ttfb: { a: 0, b: 800, c: 1800, d: 3000 },
  };

  return ranges[metric_key] || null;
}

const RumCwvChart = ({
  data,
  metric_key,
  shares,
  total_events,
}: ChartProps) => {
  const chartRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const chartInstanceRef = useRef<echarts.ECharts | null>(null);
  const { theme } = useTheme();
  const { selectedDevice, rumDistribution, startDate, endDate } =
    useSiteContext();

  const metricRange = getRanges(metric_key);

  const maxValue = useMemo(() => {
    return data && Math.max(...data?.map((x) => x[1] ?? []));
  }, [data]); // this give me the max value of the active matric

  const isMs = ["lcp", "fcp", "inp", "ttfb"].includes(metric_key.toLowerCase());

  useEffect(() => {
    if (!chartRef.current) return;

    if (!startDate || !endDate) return;

    if (!chartInstanceRef.current) {
      chartInstanceRef.current = echarts.init(chartRef.current);
    }

    const chart = chartInstanceRef.current;
    const gridLineColor = theme === "dark" ? "#393E46" : "#B3C8CF";

    const current = new Date(startDate);
    const endDateObj = new Date(endDate);

    // create a array of date and metric data for full selected date range
    const structuredData: [string, number | null | string][] = [];
    const validDataObject: Map<string, number | null | string> = new Map();

    data.forEach((x) => validDataObject.set(x[0], x[1]));

    // this will fill up empty dates with dummy dates and 0 value on metrics (create a full chart impression)
    while (current <= endDateObj) {
      const tempDate = current.toLocaleDateString("en-CA");

      const value = validDataObject.get(tempDate);
      structuredData.push([tempDate, value ?? 0]);

      current.setDate(current.getDate() + 1);
    }

    // if (structuredData.length === 0) {
    //   const option = {
    //     xAxis: {
    //       type: "category",
    //       data: [],
    //       axisLabel: {
    //         color: theme === "dark" ? "#ccc" : "#333",
    //       },
    //       boundaryGap: false,
    //     },
    //     yAxis: {
    //       type: "value",
    //       splitLine: {
    //         show: true,
    //         lineStyle: { color: gridLineColor, type: "dashed", width: 1 },
    //       },
    //       axisLabel: {
    //         color: theme === "dark" ? "#ccc" : "#333",
    //       },
    //     },
    //     grid: { top: 40, bottom: 30, left: 50, right: 40, height: 300 },
    //     series: [], // No line series
    //     // No graphic text
    //   };

    //   chart.setOption(option, { notMerge: true });
    //   return;
    // }

    // If there is data, proceed with full chart options
    const styledData = structuredData.map(([x, y]) => {
      const isHigh = (y as number) >= metricRange.c;
      const isMed =
        (y as number) < metricRange.c && (y as number) > metricRange.b;
      const isGood =
        (y as number) > metricRange.a && (y as number) <= metricRange.b;

      const pointColor = isHigh
        ? "#FF3B30"
        : isMed
          ? "#FF9500"
          : isGood
            ? "#00E676"
            : theme === "dark"
              ? "#555"
              : "#ccc";

      return {
        value: [x, y],
        itemStyle: { color: pointColor },
        emphasis: {
          itemStyle: {
            color: pointColor,
            borderColor: pointColor,
            borderWidth: 2,
          },
        },
      };
    });

    const option = {
      tooltip: {
        trigger: "axis",
        padding: 0,
        borderWidth: 0,
        axisPointer: {
          type: "cross",
          crossStyle: { color: "#999", width: 1, type: "dashed" },
        },
        formatter: (params: any) => {
          const param = params[0];
          const value = param?.value[1];
          const displayValue =
            metric_key !== "cls" && value === 0
              ? "n/a"
              : isMs
                ? value >= 1000
                  ? `${(value / 1000).toFixed(2)}s`
                  : `${Math.round(value)}ms`
                : value.toFixed(3);

          const colorClass =
            value >= metricRange?.c
              ? "text-[#FF3B30] dark:text-[#ff5c54]"
              : value > metricRange?.b
                ? "text-[#ffa11c] dark:text-[#ffb54d]"
                : "text-[#00E676] dark:text-[#2ae387]";

          return `
          <div class="p-3 bg-[#333446] dark:bg-accent-foreground w-auto rounded-sm text-primary-foreground">
            <p class="mb-2">${param.name}</p>
            <p>${displayValue !== "n/a" ? `${rumDistribution.toUpperCase()} of ${selectedDevice.toLowerCase()} page loads experienced ≤ <span class="${colorClass} font-semibold">${displayValue}</span>` : `Data not available`}</p>
          </div>
        `;
        },
      },
      xAxis: {
        type: "category",
        axisLabel: {
          rotate: 0,
          fontSize: 10,
          interval: Math.floor(structuredData.length / 5),
        },
        boundaryGap: false,
      },
      yAxis: {
        type: "value",
        max:
          rumDistribution === "p50" || rumDistribution === "p75"
            ? metric_key === "lcp" ||
              metric_key === "fcp" ||
              metric_key === "ttfb"
              ? Number(maxValue.toFixed(0)) + 1000 // this rises the chart height to ensure max value does not cross the top border
              : metric_key === "inp"
                ? Number(maxValue.toFixed(0)) + 1000
                : metric_key === "cls"
                  ? maxValue + 0.1
                  : maxValue + 0.1
            : {},
        splitLine: {
          show: false,
          lineStyle: { color: gridLineColor, type: "dashed", width: 1 },
        },
        splitNumber: 5,
      },
      grid: { top: 40, bottom: 30, left: 50, right: 40, height: 300 },
      series: [
        {
          type: "line",
          showSymbol: true,
          smooth: 0.6,
          symbolSize: 8,
          data: styledData,
          lineStyle: {
            color: theme === "dark" ? "#4ea6f4" : "",
            width: 1,
          },
          areaStyle: {
            color: {
              type: "linear",
              x: 0,
              y: 0,
              x2: 0,
              y2: 1,
              colorStops: [
                {
                  offset: 0,
                  color:
                    theme === "dark"
                      ? "rgba(78, 166, 244, 0.3)"
                      : "rgba(0, 123, 205, 0.4)",
                },
                {
                  offset: 1,
                  color: "rgba(0, 123, 255, 0)",
                },
              ],
            },
          },
          encode: { x: 0, y: 1, tooltip: [1] },
          animationDurationUpdate: 300,
          animationEasingUpdate: "cubicOut",
          markLine: {
            symbol: ["none", "none"],
            emphasis: {
              disabled: true,
            },
            silent: true,
            data: [
              {
                yAxis: metricRange.b,
                lineStyle: { color: "#00E676", type: "dashed" },
              },
              {
                yAxis: metricRange.c,
                lineStyle: { color: "#FFD93D", type: "dashed" },
              },
              {
                yAxis: metricRange.d,
                lineStyle: { color: "#FF9898", type: "dashed" },
              },
            ],
          },
        },
      ],
    };

    chart.setOption(option, { notMerge: true });

    const debouncedResize = debounce(() => {
      chart.resize();
    }, 0);

    const resizeObserver = new ResizeObserver(() => {
      debouncedResize();
    });

    if (containerRef.current) resizeObserver.observe(containerRef.current);

    return () => {
      resizeObserver.disconnect();
    };
  }, [metric_key, selectedDevice, data, theme, rumDistribution]);

  useEffect(() => {
    return () => {
      if (chartInstanceRef.current) {
        chartInstanceRef.current.dispose();
        chartInstanceRef.current = null;
      }
    };
  }, []);

  const p75Status = getP75Status({
    metric: metric_key.toUpperCase() as Metric,
    activePercentile: rumDistribution,
  });

  function getMetricMessage(
    metric: Metric,
    percentage: number,
    share: "Good" | "Average" | "Poor",
  ) {
    return getDistStatus({
      metric: metric,
      percentage: percentage,
      share: share,
    });
  }

  const goodPct =
    shares !== null && total_events > 0
      ? ((shares.good_count / total_events) * 100).toFixed(0)
      : null;

  const distributionItems = [
    {
      label: "Good",
      messageKey: "Good" as const,
      count: shares?.good_count ?? 0,
      barClass: "bg-green-500",
    },
    {
      label: "Needs Improvement",
      messageKey: "Average" as const,
      count: shares?.needs_improvement_count ?? 0,
      barClass: "bg-orange-300",
    },
    {
      label: "Poor",
      messageKey: "Poor" as const,
      count: shares?.poor_count ?? 0,
      barClass: "bg-red-400",
    },
  ];

  return (
    <div ref={containerRef} className="w-full">
      <div className="flex flex-wrap items-center justify-between gap-2 px-2 mb-2 text-xs">
        <div className="flex items-center gap-2">
          <SimpleTrendInsight data={data ?? []} metric={metric_key} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                className="font-medium px-2 py-1 rounded border border-primary/20 bg-background hover:bg-accent text-foreground cursor-pointer transition-colors"
              >
                {goodPct !== null ? `Experience: ${goodPct}% Good` : "User Experience"}
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-80 sm:w-96 p-4">
              <p className="text-primary/80 text-xs font-semibold mb-3">
                How real users experience {metric_key.toUpperCase()} on{" "}
                {selectedDevice || "all devices"}
              </p>
              <div className="space-y-3 text-sm text-primary/80 font-medium">
                {distributionItems.map((item) => {
                  const pct =
                    shares !== null && total_events > 0
                      ? (item.count / total_events) * 100
                      : 0;
                  return (
                    <div key={item.label} className="space-y-1">
                      <div className="flex items-center justify-between">
                        <TooltipIcon
                          content={
                            <>
                              {getMetricMessage(
                                metric_key.toUpperCase() as Metric,
                                pct,
                                item.messageKey,
                              )}
                            </>
                          }
                          side="top"
                          trigger={
                            <span className="cursor-pointer underline underline-offset-2 decoration-primary/20 decoration-dashed text-xs">
                              {item.label}
                            </span>
                          }
                        />
                        <span className="text-xs text-muted-foreground">
                          {shares !== null
                            ? `${total_events} visits`
                            : "N/A"}
                        </span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="text-base font-bold w-12 shrink-0">
                          {shares !== null ? `${pct.toFixed(0)}%` : "N/A"}
                        </span>
                        <div className="flex-1 h-3 bg-gray-300 rounded overflow-hidden">
                          <span
                            className={`block h-full ${item.barClass}`}
                            style={{
                              width: `${shares !== null ? pct.toFixed(0) : 0}%`,
                            }}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </PopoverContent>
          </Popover>
          <CustomTooltip
            content={<>{p75Status}</>}
            trigger={
              <span className="font-medium px-2 py-1 rounded bg-primary text-primary-foreground dark:bg-accent-foreground dark:text-accent">
                Active Percentile:
                <strong className="ml-1 uppercase">
                  {rumDistribution ? rumDistribution : ""}
                </strong>
              </span>
            }
          />
        </div>
      </div>
      <div ref={chartRef} style={{ width: "100%", height: "380px" }} />
    </div>
  );
};

export default RumCwvChart;
