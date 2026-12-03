#!/usr/bin/env node
/**
 * Smoke test for a deployed issue-knowledge Worker.
 *
 * Usage: node --import ./tests/register.mjs scripts/issue-knowledge-smoke.mjs
 *
 * Reads the Worker URL, the shared secret and the Supabase service role key
 * from the process environment, falling back to .env.local. The site under
 * test is the first paid order, so no identifier is hardcoded.
 *
 * The streamed answer is read with the shared parser the application route
 * uses, so this script proves the real Worker frames are understood by the
 * real application code.
 */
import { readFileSync } from "node:fs";
import { readSseFrames } from "../src/lib/rum/assistantStream.ts";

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
const SUPABASE_URL = envs.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = envs.SUPABASE_SERVICE_ROLE_KEY;

if (!BASE || !SECRET) {
  console.error("ISSUE_KNOWLEDGE_WORKER_URL and ISSUE_KNOWLEDGE_SECRET are required.");
  process.exit(2);
}

const auth = { "Content-Type": "application/json", Authorization: `Bearer ${SECRET}` };
const results = [];

function check(name, passed, detail) {
  results.push({ name, passed, detail });
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? ` -> ${detail}` : ""}`);
}

async function call(path, options = {}) {
  const response = await fetch(`${BASE.replace(/\/$/, "")}${path}`, options);
  const text = await response.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: response.status, body };
}

/** Reads a streamed answer with the shared parser the route uses. */
async function readStreamedAnswer(response, startedAt) {
  let firstMs = null;
  let answer = "";
  let meta = null;

  for await (const frame of readSseFrames(response.body)) {
    if (frame.event === "delta") {
      if (firstMs === null) firstMs = Date.now() - startedAt;
      answer += frame.data.text ?? "";
    }
    if (frame.event === "meta") meta = frame.data;
  }

  return { firstMs, totalMs: Date.now() - startedAt, answer, meta };
}

/** Picks the first paid order so the test uses a real site scope. */
async function resolveSite() {
  if (envs.SMOKE_SITE_ID && envs.SMOKE_TENANT_ID) {
    return { siteId: envs.SMOKE_SITE_ID, tenantId: envs.SMOKE_TENANT_ID };
  }
  if (!SUPABASE_URL || !SERVICE_KEY) {
    throw new Error("Supabase credentials are needed to resolve a test site.");
  }
  const response = await fetch(
    `${SUPABASE_URL}/rest/v1/orders?select=order_id,user_id&order_status=eq.true&limit=1`,
    { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } },
  );
  if (!response.ok) {
    throw new Error(`Could not resolve a test site, status ${response.status}.`);
  }
  const [order] = await response.json();
  if (!order) throw new Error("No paid order was found to test with.");
  return { siteId: order.order_id, tenantId: order.user_id };
}

const unauth = await call("/answer", { method: "POST", body: "{}" });
check("401 without an auth header", unauth.status === 401, `status ${unauth.status}`);

const wrongSecret = await call("/answer", {
  method: "POST",
  headers: { "Content-Type": "application/json", Authorization: "Bearer wrong-secret" },
  body: "{}",
});
check("401 with a wrong secret", wrongSecret.status === 401, `status ${wrongSecret.status}`);

const wrongMethod = await call("/answer", { method: "GET", headers: auth });
check("405 on GET", wrongMethod.status === 405, `status ${wrongMethod.status}`);

const { siteId, tenantId } = await resolveSite();
console.log(`\nTesting site ${siteId}\n`);

const facts = {
  siteId,
  domain: "example.com",
  publishedIssueCount: 0,
  deviceIssueCount: 1,
  publishedIssues: [],
  deviceIssues: [
    {
      device: "mobile",
      metric: "LCP",
      scope: "device",
      title: "Mobile LCP is poor across the site",
      page: "/",
      measurement: "p75 6278 ms",
      rating: "poor",
      evidence: "63 percent poor over seven days",
      suggestedFix: "Reduce the hero image weight and defer third party scripts.",
    },
  ],
};

const QUESTIONS = [
  "What steps confirm a render delay fix?",
  "How do I confirm that a render delay fix worked?",
  "What should I check after applying a render delay fix?",
  "How do I verify a change worked?",
  "What is the right cohort to remeasure after a fix?",
  "What evidence proves a recurring issue is resolved?",
];

// A unique suffix keeps every run a fresh generation, so the timings below
// measure the uncached path instead of the answer cache.
const RUN_ID = Date.now();

let citationRuns = 0;
for (let attempt = 0; attempt < QUESTIONS.length; attempt += 1) {
  // Distinct questions keep each run a fresh generation instead of a cache hit.
  const question = `${QUESTIONS[attempt]} ${RUN_ID}`;
  const started = Date.now();
  const answer = await call("/answer", {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ tenantId, siteId, question, history: [], facts }),
  });
  const elapsed = Date.now() - started;
  check(`/answer run ${attempt + 1} returns 200`, answer.status === 200, `status ${answer.status} in ${elapsed}ms`);

  if (answer.status !== 200) continue;

  const body = answer.body;
  const matchIds = new Set((body.matches || []).map((match) => match.id));
  const citations = body.citations || [];

  check(
    `/answer run ${attempt + 1} returns a substantial answer`,
    typeof body.answer === "string" && body.answer.length > 40,
    `${body.answer?.length ?? 0} chars`,
  );
  check(
    `/answer run ${attempt + 1} stays concise`,
    typeof body.answer === "string" && body.answer.length <= 600,
    `${body.answer?.length ?? 0} chars`,
  );
  check(
    `/answer run ${attempt + 1} does not end mid sentence`,
    !/[:,]$/.test((body.answer || "").trim()),
    JSON.stringify((body.answer || "").trim().slice(-50)),
  );
  check(
    `/answer run ${attempt + 1} keeps the citations inside the allowlist`,
    citations.every((citation) => matchIds.has(citation) || citation.startsWith("issue:")),
    JSON.stringify(citations),
  );
  check(`/answer run ${attempt + 1} returns the retrieved matches`, matchIds.size > 0, `${matchIds.size} matches`);

  if (citations.some((citation) => matchIds.has(citation))) citationRuns += 1;

  const cached = await call("/answer", {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ tenantId, siteId, question, history: [], facts }),
  });
  check(`/answer run ${attempt + 1} caches the repeat request`, cached.body?.cached === true, `cached ${cached.body?.cached}`);
  check(`/answer run ${attempt + 1} serves the cached text unchanged`, cached.body?.answer === body.answer, "same text");
}

check(
  "/answer cites a retrieved source on at least one run",
  citationRuns > 0,
  `${citationRuns}/${QUESTIONS.length} runs cited a retrieved source`,
);

const streamStartedAt = Date.now();
const streamResponse = await fetch(`${BASE.replace(/\/$/, "")}/answer`, {
  method: "POST",
  headers: auth,
  body: JSON.stringify({
    tenantId,
    siteId,
    // A unique question keeps this run a fresh generation instead of a cache hit.
    question: `Which page should I optimise first on mobile? ${Date.now()}`,
    history: [],
    facts,
    stream: true,
  }),
});
check(
  "/answer returns a stream",
  streamResponse.ok &&
    (streamResponse.headers.get("content-type") ?? "").includes("text/event-stream"),
  `status ${streamResponse.status} ${streamResponse.headers.get("content-type")}`,
);

if (streamResponse.ok && streamResponse.body) {
  const streamed = await readStreamedAnswer(streamResponse, streamStartedAt);
  check(
    "/answer streams the answer text",
    streamed.answer.trim().length > 40,
    `${streamed.answer.trim().length} chars`,
  );
  check(
    "/answer reaches the first words quickly",
    streamed.firstMs !== null && streamed.firstMs < 1500,
    `first words at ${streamed.firstMs}ms, whole reply at ${streamed.totalMs}ms`,
  );
  const streamedCitations = streamed.meta?.citations ?? [];
  const streamedMatchIds = new Set(
    (streamed.meta?.matches ?? []).map((match) => match.id),
  );
  check(
    "/answer keeps the streamed citations inside the allowlist",
    streamedCitations.every(
      (citation) =>
        streamedMatchIds.has(citation) || citation.startsWith("issue:"),
    ),
    JSON.stringify(streamedCitations),
  );
}

const plugins = await call("/analyze-plugins", {
  method: "POST",
  headers: auth,
  body: JSON.stringify({
    plugins: [
      { name: "WP Rocket", description: "WordPress caching and file optimisation plugin" },
      { name: "Elementor", description: "Visual page builder for WordPress" },
      { name: "WP Super Cache", description: "WordPress page caching plugin" },
    ],
  }),
});
check("/analyze-plugins returns 200", plugins.status === 200, `status ${plugins.status}`);

if (plugins.status === 200) {
  const entries = plugins.body?.results;
  check(
    "/analyze-plugins returns one entry per plugin",
    Array.isArray(entries) && entries.length === 3,
    `count ${entries?.length}`,
  );
  check(
    "/analyze-plugins sorts by impact score descending",
    Array.isArray(entries) && entries.every((entry, index) => index === 0 || entries[index - 1].impactScore >= entry.impactScore),
    JSON.stringify(entries?.map((entry) => `${entry.name}:${entry.impactScore}`)),
  );
  check(
    "/analyze-plugins fills in every field",
    Array.isArray(entries) &&
      entries.every(
        (entry) =>
          entry.reasoning &&
          entry.recommendation &&
          entry.metrics?.estQueries &&
          entry.metrics?.estHttpRequests &&
          entry.metrics?.estLoadTime,
      ),
    "ok",
  );
}

const failed = results.filter((result) => !result.passed);
console.log(`\n=== ${results.length - failed.length}/${results.length} checks passed ===`);
if (failed.length > 0) {
  console.log("FAILED:");
  for (const failure of failed) console.log(` - ${failure.name} (${failure.detail})`);
  process.exit(1);
}

