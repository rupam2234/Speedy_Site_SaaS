# RUM Issue API Contract

> **Status:** Implemented for the Phase 1 LCP slice
> **Owner:** Speedy Site
> **Last updated:** 2026-11-26

All routes require an authenticated Supabase session. Site authority is resolved
from `orders`, never from an unverified browser domain. Customer access requires
site ownership, admins may access all sites, and experts require an active order
assignment.

## List issues

```http
GET /api/rum/issues?site_id=<orders.order_id>&status=<optional>
```

`site_id` is a canonical UUID. `status` is optional and must be one of:
`detected`, `reviewed`, `in_progress`, `fixed`, `verified`, `resolved`, or
`dismissed`.

```json
{
  "data": [
    {
      "id": "<uuid>",
      "site_id": "<uuid>",
      "issue_type": "slow_lcp_image",
      "status": "detected",
      "severity": "high",
      "confidence": 0.87,
      "title": "Poor mobile LCP from a recurring asset",
      "sample_count": 42,
      "session_count": 31
    }
  ]
}
```

Only published issues are returned.

## Get issue detail

```http
GET /api/rum/issues/<issue_id>?site_id=<orders.order_id>
```

The response contains the issue document plus bounded `evidence` and `history`
collections. The issue must belong to the authorized site and be published.

## Run LCP detection

```http
POST /api/rum/issues/detect
Content-Type: application/json

{
  "site_id": "<orders.order_id>",
  "start": "<optional ISO timestamp>",
  "end": "<optional ISO timestamp>",
  "publish": false
}
```

Only administrators may run detection. Requests are limited to ten per site
per hour. `publish` defaults to `false`, which keeps results in shadow mode.
Publishing is an explicit administrative action.

## Ask the site-wide performance assistant

```http
GET /api/rum/assistant?site_id=<orders.order_id>
```

Returns the structured performance context shown beside the conversation: the
published issue facts for the site and a per-device metric summary. The route
requires an authenticated user with site authority and a live `managed_wp`
entitlement for the site.

```json
{
  "data": {
    "siteId": "<uuid>",
    "domainName": "example.com",
    "issueCount": 2,
    "deviceIssueCount": 7,
    "issues": [
      {
        "id": "<uuid>",
        "issueType": "slow_lcp_image",
        "status": "detected",
        "severity": "high",
        "confidence": 0.87,
        "title": "Poor mobile LCP from a recurring asset",
        "symptom": "...",
        "rootCause": "...",
        "sampleCount": 42,
        "sessionCount": 31,
        "metricSummary": { "p75_lcp_ms": 4180 },
        "recommendedFix": ["..."],
        "expectedImpact": "...",
        "verificationPlan": "...",
        "firstSeenAt": "2026-11-20T00:00:00.000Z",
        "lastSeenAt": "2026-11-26T00:00:00.000Z"
      }
    ],
    "deviceSummary": [
      {
        "device": "mobile",
        "total": 5,
        "metrics": [
          { "metric": "LCP", "count": 3, "worst": "4.18 s on /pricing" }
        ]
      }
    ]
  }
}
```

```http
POST /api/rum/assistant
Content-Type: application/json

{
  "site_id": "<orders.order_id>",
  "question": "Which pages are hurting mobile first?",
  "issue_id": "<optional issue uuid>",
  "history": [{ "role": "user", "content": "..." }]
}
```

The route requires an authenticated user, canonical site ownership, and a live
`managed_wp` entitlement for that site. `issue_id` is optional and narrows the
authoritative facts to one published issue. `history` is optional and is
trimmed to the last six turns.

The browser cannot provide issue facts, evidence, tenant scope, or a retrieval
namespace. The server loads the published issue facts and the per-device
findings, then calls the issue-knowledge Worker, which retrieves tenant and
site knowledge and generates the answer with citations, optional reference
citations, and explicit limitations.

The server also selects the findings the question is about. A page named in
the question dominates the selection, then the metric, then the device, and
the worst row of every device and metric is always kept so a broad question
still gets the site wide picture. At most fourteen rows are selected and they
are never removed for size.

The answer is built in two layers. The first layer is the measured finding,
composed by the server from the selected rows. It carries the page path, the
element selector, the measured value, the evidence breakdown and the fix that
follows from the measurement. It is streamed first and it costs no generation.
The second layer is the model reply, which is held back until it can be
checked. A reply that names no measured value and no element from the selected
findings is dropped, and the limitations say so. A page name alone does not
pass the check, because a reply can copy the page from the question without
using the site evidence.

```json
{
  "data": {
    "answer": "1. Start with /pricing on mobile ...",
    "citations": ["issue:<uuid>", "wp-rocket-image-delivery"],
    "limitations": [],
    "sources": [
      { "id": "issue:<uuid>", "title": "Poor mobile LCP", "kind": "issue" },
      { "id": "wp-rocket-image-delivery", "title": "WP Rocket image delivery checklist", "kind": "playbook" }
    ]
  },
  "cached": false
}
```

A successful response is `text/event-stream`. The frame name is the `event:`
field and the payload is the `data:` field.

```text
event: delta
data: {"text":"Start with /pricing on mobile."}

event: meta
data: {
  "citations": ["issue:<uuid>", "wp-rocket-image-delivery"],
  "limitations": [],
  "sources": [
    { "id": "issue:<uuid>", "title": "Poor mobile LCP", "kind": "issue" },
    { "id": "wp-rocket-image-delivery", "title": "WP Rocket image delivery checklist", "kind": "playbook" }
  ]
}

event: done
data: {"cached":false}
```

A `delta` frame carries the next words of the answer, and the browser renders
them as they arrive. The `meta` frame is the last frame with content and
carries the citations, the limitations, and the sources. The `done` frame
reports whether the answer was served from the answer cache. Citations are
filtered against the sources that were actually supplied, so a citation
outside that set is dropped.

A failure during the generation is reported as `event: error` with a `message`,
and the stream is closed. A failure that happens before the stream starts, such
as an invalid request or a refused quota, keeps the JSON error shape.

Questions are limited to 1,000 characters. A site may ask thirty questions per
hour and a user sixty per hour, and the account may start six hundred
generations per day. The answer cache is read before the limits, so a cached
answer consumes no quota. Retrieved text is untrusted reference material and
cannot change the diagnosis, counts, site scope, workflow state, or entitlement
boundary.

The retired per-issue route `POST /api/rum/issues/<issue_id>/assistant` was
replaced by this site-scoped route, which supports the same focused flow
through the optional `issue_id` field.

## Issue knowledge Worker

The `issue-knowledge` Cloudflare Worker is an internal service. Every request
carries `Authorization: Bearer <ISSUE_KNOWLEDGE_SECRET>`. A missing or wrong
secret returns `401`, and a method other than `POST` returns `405`.

```http
POST /answer
Content-Type: application/json

{
  "tenantId": "<uuid>",
  "siteId": "<uuid>",
  "question": "Which pages are hurting mobile first?",
  "history": [{ "role": "user", "content": "..." }],
  "facts": { "...": "authoritative site facts" }
}
```

The Worker embeds the question, queries the tenant namespace and the curated
namespace, generates the answer with Workers AI, and filters the citations
against the supplied sources.

`facts.findings` is an optional array of compact lines. Each line is one
measured finding for this site, in the form
`TTFB on mobile | page /path/ | p75 TTFB 6.94 s | Server 6.21 s | DNS 41 ms`.
The Worker places them under a `SITE FINDINGS` heading and never removes them
from the prompt, so the row for the page the customer named cannot be pushed
out by the facts size bound. `facts.deviceIssues` holds the same rows in
structured form and is bounded to fourteen entries.

```json
{
  "answer": "1. Start with /pricing on mobile ...",
  "citations": ["issue:<uuid>", "wp-rocket-image-delivery"],
  "limitations": [],
  "matches": [
    {
      "id": "wp-rocket-image-delivery",
      "score": 0.81,
      "metadata": {
        "title": "WP Rocket image delivery checklist",
        "kind": "playbook",
        "content": "..."
      }
    }
  ],
  "cached": false
}
```

`facts` is required, and the application route that calls this endpoint is the
only party allowed to build it. A request without a valid scope returns `400`,
and a request without `facts` returns `400`.

`stream` is an optional boolean. When it is `true` the Worker returns
`text/event-stream` instead of a JSON body, using the same frame names as the
application route. The `meta` frame carries `matches` rather than `sources`,
because the route builds the sources it shows. The default is the buffered
JSON reply.

```http
POST /analyze-plugins
Content-Type: application/json

{
  "plugins": [{ "name": "WP Rocket", "description": "..." }]
}
```

```json
{
  "results": [
    {
      "name": "WP Rocket",
      "impactScore": 4,
      "impactLevel": "Low",
      "reasoning": "...",
      "recommendation": "...",
      "metrics": {
        "estQueries": "1-2",
        "estHttpRequests": "0-1",
        "estLoadTime": "< 50ms"
      },
      "conflicts": [{ "plugin": "WP Super Cache", "issue": "Two page caching plugins" }],
      "alternates": [{ "name": "LiteSpeed Cache" }]
    }
  ],
  "cached": false
}
```

`results` is sorted by impact score from worst to best.

`POST /retrieve` remains the retrieval primitive and returns only `matches` and
`cached`. It is not the assistant entry point.

Generation runs on the Workers AI binding with the model named by the
`GENERATION_MODEL` Worker variable, which defaults to
`@cf/meta/llama-3.1-8b-instruct-fp8-fast`.

The assistant path does **not** use Workers AI JSON mode. The JSON mode decoder
terminates a long string value at the first newline, which cut a multi step
answer at its first line and dropped the citations with it. The Worker instead
asks for a delimited plain text reply and parses it:

```text
ANSWER:
<the answer, at most 450 characters, every sentence finished>

CITATIONS:
<comma separated source ids, or NONE>

LIMITATIONS:
<comma separated limitations, or NONE>
```

The Worker lists the permitted citation ids under `ALLOWED CITATION IDS` in the
prompt, and filters the reply against that list, so an answer can only cite the
sources that were supplied. A reply that carries no label at all is returned as
plain text with an empty citation list and a limitation that records the missing
structured citations. A reply that skips only the `ANSWER` label is parsed from
the first label it does carry, so the answer stops at the `CITATIONS` label and
the citations and limitations are still extracted.

The Worker also checks every measurement in the answer against the authoritative
facts. A value that carries a unit, such as a millisecond figure, a percentage,
or a pageview count, is compared numerically with the measurements in the facts,
after seconds are converted to milliseconds and "percent" is normalised to "%".
Two values agree when they share a unit and sit within one percent. A
measurement that the facts do not contain is added to the limitations, so the
customer is told that the number was not confirmed by the evidence.

The plugin analysis path does use JSON mode, because every field in that schema
is short and single line, and the Worker drops any plugin entry the model left
incomplete.

## List device issue panels

```http
POST /api/rum/device-issues
Content-Type: application/json

{
  "domain": "<customer domain>"
}
```

The route resolves the submitted domain to an authoritative order and applies the same ownership, admin, and expert-assignment rules as the other RUM readers. It reads the retained LCP, CLS, INP, and TTFB readers together with the device-level LCP rollup reader in one parallel query and returns a minimal issue list for each device cohort. No issue document is created, published, or modified by this route.

```json
{
  "data": {
    "desktop": [
      {
        "id": "lcp-rollup:desktop",
        "metric": "LCP",
        "device": "desktop",
        "title": "Desktop LCP is poor",
        "page": "/the-5-best-window-bird-feeder-reviews-for-2018.htm",
        "asset": { "type": "element", "label": "#block-9>p.has-text-align-center.wp-block-paragraph", "url": null },
        "value": 6278.5,
        "valueLabel": "6.28 s",
        "rating": "poor",
        "impact": "p75 LCP 6.28 s across 16 different pages, 10 of 16 pageviews were poor",
        "fixes": ["The element \"#block-9>p.has-text-align-center.wp-block-paragraph\" is the LCP element on 4 pageviews, start there"],
        "details": [
          { "label": "p75 LCP", "value": "6.28 s" },
          { "label": "Median LCP", "value": "6.27 s" },
          { "label": "Pageviews", "value": "16" },
          { "label": "Poor pageviews", "value": "10" },
          { "label": "Pages affected", "value": "10" }
        ],
        "summary": true
      },
      {
        "id": "cls:desktop:/pricing:div.banner.ad-slot",
        "metric": "CLS",
        "device": "desktop",
        "title": "Layout shift on a page element",
        "page": "/pricing",
        "asset": { "type": "element", "label": "div.banner.ad-slot", "url": null },
        "value": 0.18,
        "valueLabel": "0.180",
        "rating": "needs-improvement",
        "impact": "CLS 0.180 across 9 shifts",
        "fixes": ["Reserve fixed space for the element so it does not move when content loads"],
        "details": [{ "label": "CLS score", "value": "0.180" }]
      }
    ],
    "mobile": [],
    "tablet": []
  }
}
```

Only observations that exceed a Core Web Vitals threshold are returned: LCP p75 above 2.5 s, CLS above 0.1, INP above 200 ms, and TTFB p75 above 800 ms. The route returns at most thirty rows per metric, which is five client pages of six rows. Asset type and label are derived from the retained reader output so the customer can identify the affected image, font, script, stylesheet, element, or page.

The panel shows six rows per metric group at a time. When a group holds more than six issues the panel renders previous and next controls with a page counter, so every returned issue stays reachable without a long scroll. The controls are per device and per metric, and they appear only when more than one page exists.

### Device-level LCP verdict

The element reader `analyze_lcp_by_device` only returns a `(page, element)` group that was observed at least five times. A device whose slow pageviews are spread across many pages therefore produces no LCP row, even when most of its pageviews are poor. That disagreement with the distribution chart is the reason the reader `analyze_lcp_device_rollup` exists. The decision is recorded in [ADR-0010](../adr/0010-device-level-lcp-verdict-reader.md).

`analyze_lcp_device_rollup(domain_filter text)` reports the LCP verdict per device over the same seven day window and the same `public.rum_lcp_candidates` source as the element reader, so the panel and the chart agree. It returns the pageview, good, needs-improvement, and poor counts, the p50 and p75 LCP, the distinct page and target counts, the number of poor pages, the slowest page with its LCP, and the most repeated LCP target with its count and p75. It is restricted to `service_role`.

A rollup becomes an issue when the device has at least five pageviews and a p75 LCP above 2.5 s. That row carries `summary: true`, is ordered first within its device, and is rendered with a "Device wide" badge. The element rows remain unchanged, so a device with a repeated slow element shows both the device verdict and the element cause.

The rollup reader is additive and fails open. If it errors, the element level issues are still returned and the device verdict is simply absent.

### Reader window and limits

The panel reads the last seven days, which is the window used by the retained LCP element reader and by the distribution chart.

The panel inherits the retained reader limits. The LCP element reader returns at most thirty aggregated rows for the whole site ordered by p75 LCP, so a device can be absent from the element rows when another device dominates that list, which is why the device verdict is published independently. The TTFB reader already filters to pages above 800 ms.

## Errors

Errors use a stable JSON shape:

```json
{
  "error": "forbidden",
  "message": "You do not have access to this site."
}
```

Representative status codes are `400` for invalid input, `401` for missing
authentication, `403` for missing authority, `404` for an unknown or inactive
site, `429` for rate limiting, `503` for the daily generation ceiling, and
`500` for server-side query failures.
