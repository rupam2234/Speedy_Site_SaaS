#!/usr/bin/env node
/**
 * Measures how often the assistant cites a retrieved source and shows the raw
 * replies, so a change to the prompt can be judged on evidence.
 *
 * Usage: node --import ./tests/register.mjs scripts/cf-citation-probe.mjs [runs]
 */
import { readFileSync } from "node:fs";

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
const RUNS = Number(process.argv[2] ?? 6);

if (!BASE || !SECRET || !SUPABASE_URL || !SERVICE_KEY) {
  console.error("Worker and Supabase credentials are required.");
  process.exit(2);
}

const auth = { "Content-Type": "application/json", Authorization: `Bearer ${SECRET}` };

const response = await fetch(
  `${SUPABASE_URL}/rest/v1/orders?select=order_id,user_id&order_status=eq.true&limit=1`,
  { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } },
);
const [order] = await response.json();
const siteId = order.order_id;
const tenantId = order.user_id;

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
  "Which pages are hurting mobile first?",
  "What should I fix first?",
  "How do I verify a change worked?",
];

// Questions that the site facts alone can answer, so a reply with no citation
// is correct for them.
const FACT_ONLY_QUESTIONS = new Set([
  "Which pages are hurting mobile first?",
  "What should I fix first?",
]);

let cited = 0;
let factOnly = 0;
let factOnlyCited = 0;
for (let attempt = 0; attempt < RUNS; attempt += 1) {
  const base = QUESTIONS[attempt % QUESTIONS.length];
  const question = `${base} ${Date.now()}${attempt}`;
  const started = Date.now();
  const reply = await fetch(`${BASE.replace(/\/$/, "")}/answer`, {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ tenantId, siteId, question, history: [], facts }),
  });
  const body = await reply.json();
  const matchIds = new Set((body.matches || []).map((match) => match.id));
  const usedRetrieved = (body.citations || []).some((id) => matchIds.has(id));
  if (usedRetrieved) cited += 1;

  const needsReference = !FACT_ONLY_QUESTIONS.has(base);
  if (!needsReference) {
    factOnly += 1;
    if (usedRetrieved) factOnlyCited += 1;
  }

  console.log(`\n--- run ${attempt + 1} (${Date.now() - started}ms) ---`);
  console.log(`question: ${base}`);
  console.log(`answer: ${body.answer}`);
  console.log(`citations: ${JSON.stringify(body.citations)}`);
  console.log(`limitations: ${JSON.stringify(body.limitations)}`);
}

console.log(`\n=== ${cited}/${RUNS} runs cited a retrieved source ===`);
console.log(
  `=== questions that need a reference: ${cited - factOnlyCited}/${RUNS - factOnly} cited ===`,
);

