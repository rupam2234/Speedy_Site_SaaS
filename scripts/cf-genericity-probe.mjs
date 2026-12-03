#!/usr/bin/env node
/**
 * Diagnostic probe for generic assistant answers.
 *
 * Usage: node --import ./tests/register.mjs scripts/cf-genericity-probe.mjs
 *
 * Builds the facts for a site with many device issues, asks the deployed
 * Worker about one specific page, and reports the deterministic finding, the
 * model reply, and the answer the customer actually receives.
 */
import { readFileSync } from "node:fs";
import {
  answerUsesEvidence,
  composeGroundedAnswer,
  focusDeviceIssues,
} from "../src/lib/rum/assistantFocus.ts";
import {
  buildDeviceIssues,
  limitIssuesByMetric,
} from "../src/lib/rum/deviceIssues.ts";

const envs = { ...process.env };
try {
  const local = readFileSync(new URL("../.env.local", import.meta.url), "utf8");
  for (const line of local.split(/\r?\n/)) {
    const match = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
    if (match && !envs[match[1]]) {
      envs[match[1]] = match[2].trim().replace(/^["']|["']$/g, "");
    }
  }
} catch {
  // No .env.local, the process environment is enough.
}

const BASE = envs.ISSUE_KNOWLEDGE_WORKER_URL;
const SECRET = envs.ISSUE_KNOWLEDGE_SECRET;

if (!BASE || !SECRET) {
  console.error("ISSUE_KNOWLEDGE_WORKER_URL and ISSUE_KNOWLEDGE_SECRET are required.");
  process.exit(2);
}

const TARGET_PAGE = "/what-do-axolotls-eat-in-the-wild/";

const ttfbRow = (page, device, overrides = {}) => ({
  device_type: device,
  page_path: page,
  occurrence_count: 3,
  p75_ttfb: 6940,
  p75_dns: 41,
  p75_tcp: 118,
  p75_server: 6210,
  origin_hit_rate: 0,
  avg_rtt: 180,
  avg_downlink: 4.2,
  top_country: "United States",
  top_isp: "Verizon",
  ...overrides,
});

const lcpRow = (page, device, overrides = {}) => ({
  device_type: device,
  element_target: "#block-9>p.has-text-align-center.wp-block-paragraph",
  page_url: page,
  lcp_asset_url: null,
  font_family: null,
  occurrence_count: 4,
  avg_lcp_value: 6270,
  p75_lcp_value: 6278,
  avg_resource_load_delay: 3100,
  avg_resource_load_duration: 800,
  avg_element_render_delay: 2378,
  ttfb_ms: 1200,
  network_transfer_bytes: 421888,
  memory_usage_bytes: null,
  ...overrides,
});

const fillerPages = [
  "/feed-a/",
  "/feed-b/",
  "/feed-c/",
  "/feed-d/",
  "/feed-e/",
  "/feed-f/",
  "/feed-g/",
  "/feed-h/",
  "/feed-i/",
  "/feed-j/",
  "/feed-k/",
  "/feed-l/",
];

const built = buildDeviceIssues({
  lcp: [
    lcpRow("/the-5-best-window-bird-feeder-reviews-for-2018.htm", "desktop"),
    ...fillerPages.map((page, index) =>
      lcpRow(page, "desktop", { p75_lcp_value: 2800 + index * 90 }),
    ),
  ],
  cls: [],
  inp: [],
  ttfb: [
    ttfbRow(TARGET_PAGE, "mobile"),
    ...fillerPages.map((page, index) =>
      ttfbRow(page, "mobile", {
        p75_ttfb: 900 + index * 70,
        p75_server: 500 + index * 40,
      }),
    ),
  ],
});

const groups = {
  desktop: limitIssuesByMetric(built.desktop),
  mobile: limitIssuesByMetric(built.mobile),
  tablet: limitIssuesByMetric(built.tablet),
};

const question = `${envs.PROBE_QUESTION || `What should I fix first on ${TARGET_PAGE} for mobile?`} ${Date.now()}`;
const findings = focusDeviceIssues(question, groups);
const groundedAnswer = composeGroundedAnswer(findings, question);

console.log(`device findings on the site: ${Object.values(groups).flat().length}`);
console.log(`findings sent to the model:  ${findings.length}`);
console.log(`target page kept first:      ${findings[0]?.issue.page === TARGET_PAGE}`);
console.log("");
console.log("--- deterministic finding the customer reads first ---");
console.log(groundedAnswer);
console.log("--- end finding ---");
console.log("");

const facts = {
  siteId: "00000000-0000-4000-8000-000000000000",
  domain: "example.com",
  publishedIssueCount: 0,
  deviceIssueCount: Object.values(groups).flat().length,
  publishedIssues: [],
  findings: findings.map((finding) => finding.line),
  deviceIssues: findings.map(({ issue }) => ({
    device: issue.device,
    metric: issue.metric,
    scope: issue.summary ? "device" : "element",
    title: issue.title,
    page: issue.page,
    asset: issue.asset,
    measurement: issue.valueLabel,
    rating: issue.rating,
    evidence: issue.details,
  })),
};

const response = await fetch(`${BASE.replace(/\/$/, "")}/answer`, {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    Authorization: `Bearer ${SECRET}`,
  },
  body: JSON.stringify({
    tenantId: "00000000-0000-4000-8000-000000000001",
    siteId: facts.siteId,
    question,
    history: [],
    facts,
  }),
});

const body = await response.json();
const prose = (body.answer || "").trim();
const keepsProse = answerUsesEvidence(prose, findings);

console.log("--- model reply ---");
console.log(prose);
console.log("--- end model reply ---");
console.log("");
console.log(`model reply kept:             ${keepsProse}`);
console.log(`names the target page:        ${prose.includes(TARGET_PAGE)}`);
console.log(`names the measurement:        ${prose.includes("6.94")}`);
console.log(`citations:                    ${JSON.stringify(body.citations || [])}`);
console.log(`limitations:                  ${JSON.stringify(body.limitations || [])}`);
console.log("");
console.log("--- answer the customer receives ---");
console.log(
  keepsProse ? `${groundedAnswer}\n\n${prose}` : groundedAnswer,
);
console.log("--- end answer ---");
