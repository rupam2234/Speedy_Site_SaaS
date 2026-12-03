#!/usr/bin/env node
/**
 * Reads the real Workers AI invoice drivers for the account from the Cloudflare
 * GraphQL API: requests, neurons, and tokens per model.
 *
 * Usage: node scripts/cf-ai-usage.mjs [days]
 */
import { readFileSync } from "node:fs";

const ACCOUNT_ID = "88799a4de427e27216ffe4056caf1fa4";
const DAYS = Number(process.argv[2] || 30);

// Price in USD per million tokens, from the Workers AI price list.
const PRICE_PER_M_TOKENS = {
  "@cf/meta/llama-3.1-8b-instruct-fp8-fast": { input: 0.045, output: 0.384 },
  "@cf/baai/bge-small-en-v1.5": { input: 0.0202, output: 0 },
  "@cf/meta/llama-3.3-70b-instruct-fp8-fast": { input: 0.293, output: 2.253 },
};

function loadToken() {
  const path = `${process.env.APPDATA}\\xdg.config\\.wrangler\\config\\default.toml`;
  const raw = readFileSync(path, "utf8");
  const match = raw.match(/oauth_token\s*=\s*"([^"]+)"/);
  if (!match) throw new Error("No wrangler oauth_token found.");
  return match[1];
}

const TOKEN = loadToken();

async function graphql(query, variables) {
  const response = await fetch("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ query, variables }),
  });
  const body = await response.json();
  if (body.errors) {
    throw new Error(JSON.stringify(body.errors, null, 2));
  }
  return body.data;
}

const since = new Date(Date.now() - DAYS * 86400000).toISOString();
const until = new Date().toISOString();

// 2. Query the real AI inference usage for the account.
const aiQuery = `query($accountTag: String!, $filter: AccountAiInferenceAdaptiveGroupsFilter_InputObject!) {
  viewer { accounts(filter: { accountTag: $accountTag }) {
    aiInferenceAdaptiveGroups(filter: $filter, limit: 1000, orderBy: [date_DESC]) {
      sum {
        totalNeurons
        totalInputTokens
        totalOutputTokens
        totalInferenceTimeMs
      }
      count
      dimensions { modelId date neurons }
    }
  } }
}`;

const aiData = await graphql(aiQuery, {
  accountTag: ACCOUNT_ID,
  filter: { datetime_geq: since, datetime_leq: until },
});

const groups = aiData?.viewer?.accounts?.[0]?.aiInferenceAdaptiveGroups || [];

const byModel = new Map();
for (const group of groups) {
  const model = group.dimensions?.modelId || "unknown";
  if (!byModel.has(model)) {
    byModel.set(model, {
      requests: 0,
      inputTokens: 0,
      outputTokens: 0,
      neurons: 0,
      inferenceMs: 0,
    });
  }
  const entry = byModel.get(model);
  entry.requests += group.count || 0;
  entry.inputTokens += group.sum?.totalInputTokens || 0;
  entry.outputTokens += group.sum?.totalOutputTokens || 0;
  entry.neurons += group.sum?.totalNeurons || 0;
  entry.inferenceMs += group.sum?.totalInferenceTimeMs || 0;
}

console.log(`=== Workers AI usage, last ${DAYS} days ===`);
console.log(`${since.slice(0, 10)} to ${until.slice(0, 10)}\n`);

let totalNeurons = 0;
let totalCost = 0;
for (const [model, entry] of byModel) {
  const price = PRICE_PER_M_TOKENS[model];
  const cost = price
    ? (entry.inputTokens / 1e6) * price.input + (entry.outputTokens / 1e6) * price.output
    : null;
  totalNeurons += entry.neurons;
  if (cost) totalCost += cost;

  console.log(model);
  console.log(`  requests        ${entry.requests}`);
  console.log(`  input tokens    ${entry.inputTokens.toLocaleString()}`);
  console.log(`  output tokens   ${entry.outputTokens.toLocaleString()}`);
  console.log(`  neurons         ${entry.neurons.toFixed(4)}`);
  console.log(`  inference time  ${(entry.inferenceMs / 1000).toFixed(1)}s`);
  console.log(`  cost            ${cost === null ? "unknown model" : `$${cost.toFixed(6)}`}`);
  if (entry.requests > 0) {
    console.log(
      `  per request     ${entry.neurons.toFixed(4)} neurons, ${(entry.inputTokens / entry.requests).toFixed(0)} in / ${(entry.outputTokens / entry.requests).toFixed(0)} out tokens`,
    );
  }
  console.log("");
}

console.log(`TOTAL neurons   ${totalNeurons.toFixed(4)}`);
console.log(`TOTAL cost      $${totalCost.toFixed(6)}`);

// Daily peak, against the 10,000 neuron free allocation per day.
const dailyQuery = `query($accountTag: String!, $filter: AccountAiInferenceAdaptiveGroupsFilter_InputObject!) {
  viewer { accounts(filter: { accountTag: $accountTag }) {
    aiInferenceAdaptiveGroups(filter: $filter, limit: 1000, orderBy: [date_DESC]) {
      sum { totalNeurons totalInputTokens totalOutputTokens }
      count
      dimensions { date modelId }
    }
  } }
}`;

const dailyData = await graphql(dailyQuery, {
  accountTag: ACCOUNT_ID,
  filter: { datetime_geq: since, datetime_leq: until },
});

const daily = new Map();
for (const group of dailyData?.viewer?.accounts?.[0]?.aiInferenceAdaptiveGroups || []) {
  const date = group.dimensions?.date || "unknown";
  daily.set(date, (daily.get(date) || 0) + (group.sum?.totalNeurons || 0));
}

console.log(`\n=== Daily neurons (free allocation is 10,000 per day) ===`);
for (const [date, neurons] of [...daily].sort((a, b) => b[0].localeCompare(a[0]))) {
  const percent = ((neurons / 10000) * 100).toFixed(1);
  console.log(`${date}  ${neurons.toFixed(2).padStart(10)} neurons  ${percent.padStart(6)}% of free allocation`);
}
const peak = Math.max(0, ...daily.values());
console.log(`peak day ${peak.toFixed(2)} neurons, ${((peak / 10000) * 100).toFixed(1)}% of the free allocation`);
console.log(
  `headroom on the peak day: ${(10000 - peak).toFixed(2)} neurons, roughly ${Math.floor((10000 - peak) / 11.12)} typical uncached answers`,
);

// Per-request breakdown at minute granularity for the generation model.
const perRequestQuery = `query($accountTag: String!, $filter: AccountAiInferenceAdaptiveGroupsFilter_InputObject!) {
  viewer { accounts(filter: { accountTag: $accountTag }) {
    aiInferenceAdaptiveGroups(filter: $filter, limit: 500, orderBy: [datetimeMinute_DESC]) {
      sum { totalNeurons totalInputTokens totalOutputTokens totalInferenceTimeMs }
      count
      dimensions { modelId datetimeMinute neurons }
    }
  } }
}`;

const perRequestData = await graphql(perRequestQuery, {
  accountTag: ACCOUNT_ID,
  filter: {
    datetime_geq: new Date(Date.now() - 3 * 86400000).toISOString(),
    datetime_leq: until,
  },
});

const perRequest =
  perRequestData?.viewer?.accounts?.[0]?.aiInferenceAdaptiveGroups || [];
console.log(`\n=== Last 3 days, per minute bucket ===`);
for (const group of perRequest) {
  const model = group.dimensions?.modelId || "unknown";
  if (model !== "@cf/meta/llama-3.1-8b-instruct-fp8-fast") continue;
  const input = group.sum?.totalInputTokens || 0;
  const output = group.sum?.totalOutputTokens || 0;
  const cost =
    (input / 1e6) * PRICE_PER_M_TOKENS[model].input +
    (output / 1e6) * PRICE_PER_M_TOKENS[model].output;
  console.log(
    `${group.dimensions?.datetimeMinute}  req=${group.count}  in=${input}  out=${output}  neurons=${(group.sum?.totalNeurons || 0).toFixed(3)}  cost=$${cost.toFixed(6)}`,
  );
}

// 3. Measured cost of one uncached assistant query, from the live Worker.
if (process.env.MEASURE_ASSISTANT === "1") {
  const { readFileSync: read } = await import("node:fs");
  const envs = { ...process.env };
  try {
    const local = read(new URL("../.env.local", import.meta.url), "utf8");
    for (const line of local.split(/\r?\n/)) {
      const match = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
      if (match && !envs[match[1]]) {
        envs[match[1]] = match[2].trim().replace(/^["']|["']$/g, "");
      }
    }
  } catch {
    // The process environment is enough.
  }

  const BASE = envs.ISSUE_KNOWLEDGE_WORKER_URL;
  const SECRET = envs.ISSUE_KNOWLEDGE_SECRET;
  const SUPABASE_URL = envs.NEXT_PUBLIC_SUPABASE_URL;
  const SERVICE_KEY = envs.SUPABASE_SERVICE_ROLE_KEY;

  const snapshot = async () => {
    const data = await graphql(aiQuery, {
      accountTag: ACCOUNT_ID,
      filter: { datetime_geq: since, datetime_leq: new Date().toISOString() },
    });
    const groupsNow =
      data?.viewer?.accounts?.[0]?.aiInferenceAdaptiveGroups || [];
    const totals = {};
    for (const group of groupsNow) {
      const model = group.dimensions?.modelId || "unknown";
      totals[model] = totals[model] || {
        requests: 0,
        input: 0,
        output: 0,
        neurons: 0,
      };
      totals[model].requests += group.count || 0;
      totals[model].input += group.sum?.totalInputTokens || 0;
      totals[model].output += group.sum?.totalOutputTokens || 0;
      totals[model].neurons += group.sum?.totalNeurons || 0;
    }
    return totals;
  };

  const vectorizeSnapshot = async () => {
    const schema = await graphql(
      `query {
        v2Sum: __type(name: "AccountVectorizeV2QueriesAdaptiveGroupsSum") {
          fields { name }
        }
        v1Sum: __type(name: "AccountVectorizeQueriesAdaptiveGroupsSum") {
          fields { name }
        }
      }`,
      {},
    );
    const v2Fields = (schema?.v2Sum?.fields || []).map((field) => field.name);
    const v1Fields = (schema?.v1Sum?.fields || []).map((field) => field.name);
    const pick = (fields) =>
      fields.find((name) => /Queried.*Dimension/i.test(name)) || null;

    const v2Field = pick(v2Fields);
    const v1Field = pick(v1Fields);
    const totals = { queries: 0, dimensions: 0, available: false };

    if (v1Field) {
      const query = `query($accountTag: String!, $filter: AccountVectorizeQueriesAdaptiveGroupsFilter_InputObject!) {
        viewer { accounts(filter: { accountTag: $accountTag }) {
          vectorizeQueriesAdaptiveGroups(filter: $filter, limit: 1000) {
            sum { ${v1Field} }
          }
        } }
      }`;
      const data = await graphql(query, {
        accountTag: ACCOUNT_ID,
        filter: { datetime_geq: since, datetime_leq: new Date().toISOString() },
      });
      const groupsNow =
        data?.viewer?.accounts?.[0]?.vectorizeQueriesAdaptiveGroups || [];
      totals.dimensions += groupsNow.reduce(
        (t, g) => t + (g.sum?.[v1Field] || 0),
        0,
      );
      totals.available = true;
    }

    if (v2Field) {
      const query = `query($accountTag: String!, $filter: AccountVectorizeV2QueriesAdaptiveGroupsFilter_InputObject!) {
        viewer { accounts(filter: { accountTag: $accountTag }) {
          vectorizeV2QueriesAdaptiveGroups(filter: $filter, limit: 1000) {
            sum { ${v2Field} }
            count
          }
        } }
      }`;
      const data = await graphql(query, {
        accountTag: ACCOUNT_ID,
        filter: { datetime_geq: since, datetime_leq: new Date().toISOString() },
      });
      const groupsNow =
        data?.viewer?.accounts?.[0]?.vectorizeV2QueriesAdaptiveGroups || [];
      totals.queries += groupsNow.reduce((t, g) => t + (g.count || 0), 0);
      totals.dimensions += groupsNow.reduce(
        (t, g) => t + (g.sum?.[v2Field] || 0),
        0,
      );
      totals.available = true;
    }

    return totals;
  };

  const orderResponse = await fetch(
    `${SUPABASE_URL}/rest/v1/orders?select=order_id,user_id&order_status=eq.true&limit=1`,
    { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` } },
  );
  const [order] = await orderResponse.json();
  const facts = {
    siteId: order.order_id,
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

  const before = await snapshot();
  const vectorizeBefore = await vectorizeSnapshot();
  const question = `How do I confirm a render delay fix worked? ${Date.now()}`;
  const started = Date.now();
  const response = await fetch(`${BASE.replace(/\/$/, "")}/answer`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${SECRET}`,
    },
    body: JSON.stringify({
      tenantId: order.user_id,
      siteId: order.order_id,
      question,
      history: [],
      facts,
    }),
  });
  const body = await response.json();
  const elapsed = Date.now() - started;

  // The analytics pipeline lags the request, so poll for the generation delta.
  const GENERATION_MODEL = "@cf/meta/llama-3.1-8b-instruct-fp8-fast";
  let after = await snapshot();
  let observed = false;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10000));
    after = await snapshot();
    const a = after[GENERATION_MODEL];
    const b = before[GENERATION_MODEL];
    if (a && (!b || a.requests > b.requests)) {
      observed = true;
      break;
    }
  }
  console.log(`generation delta observed: ${observed}`);

  const vectorizeAfter = await vectorizeSnapshot();
  console.log(
    `vectorize delta: ${vectorizeAfter.queries - vectorizeBefore.queries} queries, ${vectorizeAfter.dimensions - vectorizeBefore.dimensions} queried dimensions`,
  );

  console.log(`\n=== Measured single uncached assistant query ===`);
  console.log(`status ${response.status}, ${elapsed}ms, cached ${body.cached}`);
  console.log(`answer ${body.answer?.length ?? 0} chars, citations ${JSON.stringify(body.citations)}`);
  let measuredCost = 0;
  for (const model of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const b = before[model] || { requests: 0, input: 0, output: 0, neurons: 0 };
    const a = after[model] || { requests: 0, input: 0, output: 0, neurons: 0 };
    const delta = {
      requests: a.requests - b.requests,
      input: a.input - b.input,
      output: a.output - b.output,
      neurons: a.neurons - b.neurons,
    };
    if (delta.requests === 0) continue;
    const price = PRICE_PER_M_TOKENS[model];
    const cost = price
      ? (delta.input / 1e6) * price.input + (delta.output / 1e6) * price.output
      : null;
    if (cost) measuredCost += cost;
    console.log(
      `${model}: ${delta.requests} request(s), ${delta.input} in, ${delta.output} out, ${delta.neurons.toFixed(4)} neurons${cost === null ? "" : `, $${cost.toFixed(6)}`}`,
    );
  }
  console.log(`measured cost per uncached query: $${measuredCost.toFixed(6)}`);

  // 4. Measured cost of one uncached plugin analysis.
  const pluginBefore = await snapshot();
  const pluginStarted = Date.now();
  const pluginResponse = await fetch(`${BASE.replace(/\/$/, "")}/analyze-plugins`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${SECRET}`,
    },
    body: JSON.stringify({
      plugins: [
        { name: "WP Rocket", description: "WordPress caching and file optimisation plugin" },
        { name: "Elementor", description: "Visual page builder for WordPress" },
        { name: "WP Super Cache", description: "WordPress page caching plugin" },
      ],
    }),
  });
  const pluginBody = await pluginResponse.json();
  const pluginElapsed = Date.now() - pluginStarted;

  let pluginAfter = await snapshot();
  for (let attempt = 0; attempt < 30; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10000));
    pluginAfter = await snapshot();
    const a = pluginAfter[GENERATION_MODEL];
    const b = pluginBefore[GENERATION_MODEL];
    if (a && (!b || a.requests > b.requests)) break;
  }

  console.log(`\n=== Measured single uncached plugin analysis ===`);
  console.log(`status ${pluginResponse.status}, ${pluginElapsed}ms, results ${pluginBody.results?.length ?? 0}`);
  let pluginCost = 0;
  for (const model of new Set([...Object.keys(pluginBefore), ...Object.keys(pluginAfter)])) {
    const b = pluginBefore[model] || { requests: 0, input: 0, output: 0, neurons: 0 };
    const a = pluginAfter[model] || { requests: 0, input: 0, output: 0, neurons: 0 };
    const delta = {
      requests: a.requests - b.requests,
      input: a.input - b.input,
      output: a.output - b.output,
      neurons: a.neurons - b.neurons,
    };
    if (delta.requests === 0) continue;
    const price = PRICE_PER_M_TOKENS[model];
    const cost = price
      ? (delta.input / 1e6) * price.input + (delta.output / 1e6) * price.output
      : null;
    if (cost) pluginCost += cost;
    console.log(
      `${model}: ${delta.requests} request(s), ${delta.input} in, ${delta.output} out, ${delta.neurons.toFixed(4)} neurons${cost === null ? "" : `, $${cost.toFixed(6)}`}`,
    );
  }
  console.log(`measured cost per uncached plugin analysis: $${pluginCost.toFixed(6)}`);

  // 5. Worst case: a facts payload at the prompt character budget.
  const heavyFacts = {
    siteId: order.order_id,
    domain: "example.com",
    publishedIssueCount: 25,
    deviceIssueCount: 60,
    publishedIssues: Array.from({ length: 25 }, (_, index) => ({
      id: `issue-${index}`,
      title: `Recurring LCP issue on template ${index}`,
      issue_type: "slow_lcp_image",
      symptom: "The largest contentful paint element stays the hero image on every template.",
      root_cause: "The hero image is served at full resolution and is not reserved in the layout.",
      affected_scope: { templates: 8, pages: 42 },
      recommended_fix: ["Resize the hero image", "Reserve the image dimensions"],
      expected_impact: "p75 LCP down by roughly 1200 ms",
      last_seen_at: "2026-11-20",
    })),
    deviceIssues: Array.from({ length: 60 }, (_, index) => ({
      device: index % 2 === 0 ? "mobile" : "desktop",
      metric: index % 3 === 0 ? "LCP" : index % 3 === 1 ? "CLS" : "INP",
      scope: "device",
      title: `Poor ${index % 3 === 0 ? "LCP" : index % 3 === 1 ? "CLS" : "INP"} across template ${index}`,
      page: `/template-${index}`,
      measurement: `p75 ${2000 + index * 37} ms`,
      rating: "poor",
      evidence: `${40 + (index % 50)} percent poor over seven days`,
      suggestedFix: "Reduce the hero image weight and defer third party scripts.",
    })),
  };

  const heavyBefore = await snapshot();
  const heavyStarted = Date.now();
  const heavyResponse = await fetch(`${BASE.replace(/\/$/, "")}/answer`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${SECRET}`,
    },
    body: JSON.stringify({
      tenantId: order.user_id,
      siteId: order.order_id,
      question: `What is the worst performing template on this site? ${Date.now()}`,
      history: [],
      facts: heavyFacts,
    }),
  });
  const heavyBody = await heavyResponse.json();
  const heavyElapsed = Date.now() - heavyStarted;

  let heavyAfter = await snapshot();
  for (let attempt = 0; attempt < 30; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10000));
    heavyAfter = await snapshot();
    const a = heavyAfter[GENERATION_MODEL];
    const b = heavyBefore[GENERATION_MODEL];
    if (a && (!b || a.requests > b.requests)) break;
  }

  console.log(`\n=== Measured single uncached assistant query, full facts payload ===`);
  console.log(`facts JSON ${JSON.stringify(heavyFacts).length} chars`);
  console.log(`status ${heavyResponse.status}, ${heavyElapsed}ms, answer ${heavyBody.answer?.length ?? 0} chars`);
  let heavyCost = 0;
  for (const model of new Set([...Object.keys(heavyBefore), ...Object.keys(heavyAfter)])) {
    const b = heavyBefore[model] || { requests: 0, input: 0, output: 0, neurons: 0 };
    const a = heavyAfter[model] || { requests: 0, input: 0, output: 0, neurons: 0 };
    const delta = {
      requests: a.requests - b.requests,
      input: a.input - b.input,
      output: a.output - b.output,
      neurons: a.neurons - b.neurons,
    };
    if (delta.requests === 0) continue;
    const price = PRICE_PER_M_TOKENS[model];
    const cost = price
      ? (delta.input / 1e6) * price.input + (delta.output / 1e6) * price.output
      : null;
    if (cost) heavyCost += cost;
    console.log(
      `${model}: ${delta.requests} request(s), ${delta.input} in, ${delta.output} out, ${delta.neurons.toFixed(4)} neurons${cost === null ? "" : `, $${cost.toFixed(6)}`}`,
    );
  }
  console.log(`measured worst case cost per uncached query: $${heavyCost.toFixed(6)}`);
}
