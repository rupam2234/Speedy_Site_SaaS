#!/usr/bin/env python3
"""Fetch RUM distribution counts and summary breakdowns for feedingnature.com."""

import json
import os
import sys
import urllib.error
import urllib.request
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path


def load_env_files() -> None:
    root = Path(__file__).resolve().parent
    for filename in (".env.local", ".env"):
        env_path = root / filename
        if not env_path.is_file():
            continue
        for line in env_path.read_text(encoding="utf-8").splitlines():
            stripped = line.strip()
            if not stripped or stripped.startswith("#") or "=" not in stripped:
                continue
            key, _, value = stripped.partition("=")
            key = key.strip()
            value = value.strip().strip('"').strip("'")
            os.environ.setdefault(key, value)


def fmt_pct(part: int, total: int) -> str:
    if total <= 0:
        return "0.0%"
    return f"{(part / total) * 100:.1f}%"


def print_summary_table(title: str, groups: dict[str, dict[str, int]]) -> None:
    print(f"\n{title}")
    print(
        f"{'Group':<12} {'Events':>8} {'Good':>8} {'Good %':>8} "
        f"{'Needs Imp':>10} {'NI %':>8} {'Poor':>8} {'Poor %':>8}"
    )
    print("-" * 78)
    for key in sorted(groups):
        counts = groups[key]
        good = counts["good"]
        ni = counts["needs_improvement"]
        poor = counts["poor"]
        total = good + ni + poor
        print(
            f"{key:<12} {total:>8} {good:>8} {fmt_pct(good, total):>8} "
            f"{ni:>10} {fmt_pct(ni, total):>8} {poor:>8} {fmt_pct(poor, total):>8}"
        )


def main() -> int:
    load_env_files()
    supabase_url = (
        os.environ.get("SUPABASE_URL")
        or os.environ.get("NEXT_PUBLIC_SUPABASE_URL")
        or ""
    ).rstrip("/")
    service_role_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")

    if not supabase_url or not service_role_key:
        print(
            "Error: Set SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL) and "
            "SUPABASE_SERVICE_ROLE_KEY in your environment.",
            file=sys.stderr,
        )
        return 1

    today = datetime.now(timezone.utc).date()
    start_date = (today - timedelta(days=7)).isoformat()
    end_date = today.isoformat()

    url = f"{supabase_url}/rest/v1/rpc/get_rum_history"
    payload = json.dumps(
        {
            "p_domain": "feedingnature.com",
            "p_from": start_date,
            "p_to": end_date,
        }
    ).encode("utf-8")

    req = urllib.request.Request(
        url,
        data=payload,
        method="POST",
        headers={
            "apikey": service_role_key,
            "Authorization": f"Bearer {service_role_key}",
            "Content-Type": "application/json",
        },
    )

    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            history_rows = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8", errors="replace")
        print(f"HTTP {exc.code}: {body}", file=sys.stderr)
        return 1

    rows = history_rows[0].get("distributions", []) if history_rows else []

    total_good = 0
    total_ni = 0
    total_poor = 0
    by_device: dict[str, dict[str, int]] = defaultdict(
        lambda: {"good": 0, "needs_improvement": 0, "poor": 0}
    )
    by_metric: dict[str, dict[str, int]] = defaultdict(
        lambda: {"good": 0, "needs_improvement": 0, "poor": 0}
    )

    print(f"Domain: feedingnature.com ({start_date} to {end_date} UTC)")
    print(f"Rows returned: {len(rows)}\n")
    print(
        f"{'Device':<10} {'Metric':<8} {'Events':>8} {'Good':>8} {'Good %':>8} "
        f"{'Needs Imp':>10} {'NI %':>8} {'Poor':>8} {'Poor %':>8}"
    )
    print("-" * 86)

    for row in rows:
        device = row.get("device_type", "")
        metric = row.get("metric", "")
        good = int(row.get("good_count", 0) or 0)
        ni = int(row.get("needs_improvement_count", 0) or 0)
        poor = int(row.get("poor_count", 0) or 0)
        row_total = good + ni + poor

        total_good += good
        total_ni += ni
        total_poor += poor

        by_device[device]["good"] += good
        by_device[device]["needs_improvement"] += ni
        by_device[device]["poor"] += poor

        by_metric[metric]["good"] += good
        by_metric[metric]["needs_improvement"] += ni
        by_metric[metric]["poor"] += poor

        print(
            f"{device:<10} {metric:<8} {row_total:>8} "
            f"{good:>8} {fmt_pct(good, row_total):>8} "
            f"{ni:>10} {fmt_pct(ni, row_total):>8} "
            f"{poor:>8} {fmt_pct(poor, row_total):>8}"
        )

    grand_total = total_good + total_ni + total_poor
    print("-" * 86)
    print(
        f"{'TOTAL':<19} {grand_total:>8} "
        f"{total_good:>8} {fmt_pct(total_good, grand_total):>8} "
        f"{total_ni:>10} {fmt_pct(total_ni, grand_total):>8} "
        f"{total_poor:>8} {fmt_pct(total_poor, grand_total):>8}"
    )

    print_summary_table("Breakdown by Device", by_device)
    print_summary_table("Breakdown by Metric", by_metric)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
