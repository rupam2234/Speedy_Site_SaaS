# Move RUM Quality Distribution to Top-Bar Popover

> **Status:** 🟢 COMPLETED
> **Created:** 2026-12-04 11:05:08 +05:30

## Goal
Improve end-user clarity of the RUM quality distribution copy and move the Good / Needs Improvement / Poor breakdown from below the chart into a compact popover triggered from the top bar alongside `Active Percentile`.

## Target Files
- [src/app/(dashboard)/dashboard/rum/web-vitals/helpers/chart.tsx](../../src/app/(dashboard)/dashboard/rum/web-vitals/helpers/chart.tsx)

## Implementation Checklist

### 1. Top-Bar Popover Trigger
- [x] Add a compact trigger button in the chart's top-right bar next to `Active Percentile` (e.g., `Experience: <good>% Good` or `User Experience` when `shares` is null).
- [x] Wrap the trigger and distribution breakdown in a popover component (using the existing UI popover/dialog primitives in `src/components/ui`).

### 2. End-User Copy & Breakdown Content
- [x] Replace `"Understand the user experience distributions:"` with clearer end-user copy (e.g., `"How real users experience <METRIC> on <device>"`).
- [x] Replace `"of total events"` with `"of visits"` (or `"of <total_events> visits"`).
- [x] Preserve the existing `TooltipIcon` explanations (`getMetricMessage`) for Good, Needs Improvement, and Poor inside the popover.

### 3. Layout Cleanup & Verification
- [x] Remove the inline 3-column distribution block below the chart.
- [x] Verify the popover opens/closes cleanly on desktop and mobile, and displays `N/A` gracefully when `shares` is `null`.
