import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  answerUsesEvidence,
  composeGroundedAnswer,
  focusDeviceIssues,
  pickAnswerFindings,
} from "../src/lib/rum/assistantFocus.ts";
import {
  buildDeviceIssues,
  limitIssuesByMetric,
} from "../src/lib/rum/deviceIssues.ts";

const root = path.resolve(import.meta.dirname, "..");
const assistantRoute = fs.readFileSync(
  path.join(root, "src", "app", "api", "rum", "assistant", "route.ts"),
  "utf8",
);
const knowledgeWorker = fs.readFileSync(
  path.join(root, "cloudflare-workers", "issue-knowledge", "src", "index.js"),
  "utf8",
);

const AXOLOTL_PAGE = "/what-do-axolotls-eat-in-the-wild/";
const BIRD_FEEDER_PAGE =
  "/the-5-best-window-bird-feeder-reviews-for-2018.htm";

const ttfbRow = (overrides = {}) => ({
  device_type: "mobile",
  page_path: AXOLOTL_PAGE,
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

const lcpRow = (overrides = {}) => ({
  device_type: "desktop",
  element_target: "#block-9>p.has-text-align-center.wp-block-paragraph",
  page_url: BIRD_FEEDER_PAGE,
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

function groups() {
  const built = buildDeviceIssues({
    lcp: [lcpRow()],
    cls: [],
    inp: [],
    ttfb: [ttfbRow()],
  });
  return {
    desktop: limitIssuesByMetric(built.desktop),
    mobile: limitIssuesByMetric(built.mobile),
    tablet: limitIssuesByMetric(built.tablet),
  };
}


describe("assistant grounding", () => {
  it("keeps the row for the page the question names", () => {
    const focus = focusDeviceIssues(
      `What should I fix first on ${AXOLOTL_PAGE} for mobile?`,
      groups(),
    );
    assert.ok(focus.length > 0);
    assert.equal(focus[0].issue.page, AXOLOTL_PAGE);
    assert.equal(focus[0].issue.metric, "TTFB");
  });

  it("keeps the row for a page named without its extension", () => {
    const focus = focusDeviceIssues(
      "Why is the bird feeder review page slow?",
      groups(),
    );
    assert.equal(focus[0].issue.page, BIRD_FEEDER_PAGE);
  });

  it("builds an answer that names the page, the measurement and the fix", () => {
    const focus = focusDeviceIssues(
      `What should I fix first on ${AXOLOTL_PAGE} for mobile?`,
      groups(),
    );
    const answer = composeGroundedAnswer(focus);

    assert.match(answer, /\/what-do-axolotls-eat-in-the-wild\//);
    assert.match(answer, /6\.94 s/);
    assert.match(answer, /Mobile TTFB/);
    assert.match(answer, /Fix:/);
    assert.match(answer, /origin spends 6\.21 s/);
  });

  it("derives the TTFB fix from the measured breakdown", () => {
    const focus = focusDeviceIssues(
      `What should I fix first on ${AXOLOTL_PAGE} for mobile?`,
      groups(),
    );
    const fixes = focus[0].issue.fixes.join(" ");

    assert.match(fixes, /origin spends 6\.21 s of the 6\.94 s/);
    assert.match(fixes, /only 0% of requests hit the origin cache/);
    assert.doesNotMatch(fixes, /Remove redirect chains and keep a CDN/);
  });

  it("falls back to the network explanation when the server is fast", () => {
    const built = buildDeviceIssues({
      lcp: [],
      cls: [],
      inp: [],
      ttfb: [
        ttfbRow({
          p75_ttfb: 1200,
          p75_server: 200,
          p75_dns: 300,
          p75_tcp: 400,
          origin_hit_rate: 95,
        }),
      ],
    });
    const fixes = built.mobile[0].fixes.join(" ");

    assert.match(fixes, /connection setup costs 700 ms/);
    assert.doesNotMatch(fixes, /origin spends/);
  });

  it("keeps the LCP element and the phase split in the answer", () => {
    const focus = focusDeviceIssues("What is hurting desktop LCP?", groups());
    const answer = composeGroundedAnswer(focus);

    assert.match(answer, /#block-9>p\.has-text-align-center/);
    assert.match(answer, /6\.28 s/);
    assert.match(answer, /Load delay 3100 ms/);
    assert.match(answer, /the LCP element is text/);
  });

  it("rejects a reply that names no measured page or value", () => {
    const focus = focusDeviceIssues(
      `What should I fix first on ${AXOLOTL_PAGE} for mobile?`,
      groups(),
    );
    const generic =
      "Enable page caching for the route and serve it from the edge. Reduce server processing time, plugin overhead and database queries.";

    assert.equal(answerUsesEvidence(generic, focus), false);
    assert.equal(
      answerUsesEvidence(
        `Cache ${AXOLOTL_PAGE} at the edge, it is 6.94 s p75 on mobile.`,
        focus,
      ),
      true,
    );
    assert.equal(
      answerUsesEvidence("Remeasure the LCP element on that page.", focus),
      false,
    );
  });

  it("keeps the metrics apart in the answer", () => {
    const focus = focusDeviceIssues("What should I fix first?", groups());
    const picked = pickAnswerFindings(focus);

    assert.equal(picked.length, 2);
    assert.notEqual(picked[0].issue.metric, picked[1].issue.metric);
  });

  it("sends the measured finding first and drops a generic reply", () => {
    assert.match(assistantRoute, /composeGroundedAnswer/);
    assert.match(assistantRoute, /answerUsesEvidence/);
    assert.match(assistantRoute, /did not name a measured page or value/);
    assert.match(assistantRoute, /focusDeviceIssues/);
  });

  it("keeps the findings in the prompt and never truncates them away", () => {
    assert.match(knowledgeWorker, /SITE FINDINGS/);
    assert.match(knowledgeWorker, /findings: Array\.isArray\(facts\.findings\)/);
    assert.match(knowledgeWorker, /name the exact page path/);
  });
});
