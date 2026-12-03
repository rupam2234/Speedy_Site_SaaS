import { describe, it } from "node:test";
import assert from "node:assert/strict";
import worker, {
  createSectionStream,
  extractJsonText,
  findUngroundedMeasurements,
  parseDelimitedAnswer,
  parseModelJson,
} from "../cloudflare-workers/issue-knowledge/src/index.js";

const TENANT_ID = "11111111-1111-4111-8111-111111111111";
const SITE_ID = "22222222-2222-4222-8222-222222222222";
const SECRET = "test-secret";

const FACTS = {
  siteId: SITE_ID,
  domain: "example.com",
  publishedIssueCount: 1,
  deviceIssueCount: 1,
  publishedIssues: [
    {
      id: "33333333-3333-4333-8333-333333333333",
      title: "Slow LCP image",
      severity: "high",
      status: "published",
    },
  ],
  deviceIssues: [],
};

const TENANT_MATCH = {
  id: "resolved-issue-1",
  score: 0.72,
  metadata: {
    title: "Resolved slow LCP issue",
    kind: "issue",
    content: "The confirmed LCP image was oversized.",
  },
};

const PLAYBOOK_MATCH = {
  id: "wp-rocket-image-delivery",
  score: 0.81,
  metadata: {
    title: "WP Rocket image delivery checklist",
    kind: "playbook",
    content: "Compress the source image and reserve its dimensions.",
  },
};

/** Builds a Workers AI style streaming body from a list of tokens. */
function makeTextStream(tokens) {
  const encoder = new TextEncoder();
  const frames = tokens
    .map(
      (token) =>
        `data: ${JSON.stringify({
          choices: [
            { index: 0, delta: { content: token }, finish_reason: null },
          ],
        })}\n\n`,
    )
    .join("");

  return new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(frames));
      controller.close();
    },
  });
}

/** Builds a Worker environment whose Workers AI binding is fully scripted. */
function makeEnv({ generationResponse, streamTokens }) {
  const calls = { embeddings: [], generations: [] };
  return {
    calls,
    env: {
      ASSISTANT_SECRET: SECRET,
      AI: {
        run: async (model, request) => {
          if (request.text) {
            calls.embeddings.push({ model, text: request.text });
            return { data: [new Array(384).fill(0.1)] };
          }
          calls.generations.push({ model, request });
          if (request.stream && streamTokens) {
            return makeTextStream(streamTokens);
          }
          return generationResponse;
        },
      },
      VECTORIZE: {
        query: async (vector, options) => ({
          matches:
            options.namespace === "curated-remediation"
              ? [PLAYBOOK_MATCH]
              : [TENANT_MATCH],
        }),
      },
    },
  };
}

function post(path, body, { secret = SECRET } = {}) {
  return worker.fetch(
    new Request(`https://issue-knowledge.internal${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${secret}`,
      },
      body: JSON.stringify(body),
    }),
    makeEnv({ generationResponse: { response: "{}" } }).env,
  );
}

describe("issue knowledge Worker answer endpoint", () => {
  it("answers from Workers AI and keeps only the supplied citations", async () => {
    const { env, calls } = makeEnv({
      generationResponse: {
        response: `ANSWER:
Compress the confirmed LCP image.

CITATIONS:
issue:33333333-3333-4333-8333-333333333333, resolved-issue-1, wp-rocket-image-delivery, issue:not-a-real-issue

LIMITATIONS:
Only one image was confirmed.`,
      },
    });

    const response = await worker.fetch(
      new Request("https://issue-knowledge.internal/answer", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${SECRET}`,
        },
        body: JSON.stringify({
          tenantId: TENANT_ID,
          siteId: SITE_ID,
          question: "What should I fix first?",
          history: [],
          facts: FACTS,
        }),
      }),
      env,
    );

    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.answer, "Compress the confirmed LCP image.");
    assert.deepEqual(body.citations, [
      "issue:33333333-3333-4333-8333-333333333333",
      "resolved-issue-1",
      "wp-rocket-image-delivery",
    ]);
    assert.deepEqual(body.limitations, ["Only one image was confirmed."]);
    assert.equal(body.matches.length, 2);

    assert.equal(calls.generations.length, 1);
    assert.equal(
      calls.generations[0].model,
      "@cf/meta/llama-3.1-8b-instruct-fp8-fast",
    );
    assert.equal(
      calls.generations[0].request.response_format,
      undefined,
      "the answer path must not use JSON mode, which truncates long answers",
    );
    assert.match(
      calls.generations[0].request.messages[0].content,
      /untrusted background/,
    );
    assert.match(
      calls.generations[0].request.messages[0].content,
      /ANSWER:/,
    );
    assert.match(
      calls.generations[0].request.messages[1].content,
      /AUTHORITATIVE SITE FACTS/,
    );
    assert.match(
      calls.generations[0].request.messages[1].content,
      /ALLOWED CITATION IDS/,
    );
  });

  it("keeps a multi step answer intact and deduplicates the citations", async () => {
    const { env } = makeEnv({
      generationResponse: {
        response: `ANSWER:
To confirm a render delay fix, follow these steps:

1. Verify that the hero image weight has been reduced.
2. Remeasure the Mobile LCP metric on the site.

CITATIONS:
resolved-issue-1, resolved-issue-1, wp-rocket-image-delivery

LIMITATIONS:
NONE`,
      },
    });

    const response = await worker.fetch(
      new Request("https://issue-knowledge.internal/answer", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${SECRET}`,
        },
        body: JSON.stringify({
          tenantId: TENANT_ID,
          siteId: SITE_ID,
          question: "What steps confirm a render delay fix?",
          history: [],
          facts: FACTS,
        }),
      }),
      env,
    );

    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(
      body.answer,
      "To confirm a render delay fix, follow these steps:\n\n1. Verify that the hero image weight has been reduced.\n2. Remeasure the Mobile LCP metric on the site.",
    );
    assert.deepEqual(body.citations, ["resolved-issue-1", "wp-rocket-image-delivery"]);
    assert.deepEqual(body.limitations, []);
  });

  it("falls back to plain text when the model ignores the protocol", async () => {
    const { env } = makeEnv({
      generationResponse: { response: "The LCP image is too large." },
    });

    const response = await worker.fetch(
      new Request("https://issue-knowledge.internal/answer", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${SECRET}`,
        },
        body: JSON.stringify({
          tenantId: TENANT_ID,
          siteId: SITE_ID,
          question: "What is wrong with the LCP?",
          history: [],
          facts: FACTS,
        }),
      }),
      env,
    );

    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.answer, "The LCP image is too large.");
    assert.deepEqual(body.citations, []);
    assert.ok(
      body.limitations.includes(
        "The answer was produced without structured citations.",
      ),
    );
  });

  it("rejects a request without authoritative facts", async () => {
    const response = await post("/answer", {
      tenantId: TENANT_ID,
      siteId: SITE_ID,
      question: "What should I fix first?",
    });
    assert.equal(response.status, 400);
  });

  it("rejects an unauthorized request", async () => {
    const response = await post(
      "/answer",
      {
        tenantId: TENANT_ID,
        siteId: SITE_ID,
        question: "What should I fix first?",
        facts: FACTS,
      },
      { secret: "wrong-secret" },
    );
    assert.equal(response.status, 401);
  });

  it("streams the answer as the model produces it", async () => {
    const { env, calls } = makeEnv({
      streamTokens: [
        "ANSWER:\nCompress the confirmed LCP image.",
        "\n\nCITATIONS:\nresolved-issue-1, issue:not-a-real-issue",
        "\n\nLIMITATIONS:\nOnly one image was confirmed.",
      ],
    });

    const response = await worker.fetch(
      new Request("https://issue-knowledge.internal/answer", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${SECRET}`,
        },
        body: JSON.stringify({
          tenantId: TENANT_ID,
          siteId: SITE_ID,
          question: "What should I fix first?",
          history: [],
          facts: FACTS,
          stream: true,
        }),
      }),
      env,
    );

    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Content-Type"), "text/event-stream");

    const text = await response.text();
    const deltas = [...text.matchAll(/event: delta\ndata: (.+)\n\n/g)].map(
      (match) => JSON.parse(match[1]).text,
    );
    assert.equal(deltas.join("").trim(), "Compress the confirmed LCP image.");

    const meta = JSON.parse(text.match(/event: meta\ndata: (.+)\n\n/)[1]);
    assert.deepEqual(meta.citations, ["resolved-issue-1"]);
    assert.deepEqual(meta.limitations, ["Only one image was confirmed."]);
    assert.ok(text.includes("event: done"));

    assert.equal(calls.generations.length, 1);
    assert.equal(calls.generations[0].request.stream, true);
    assert.equal(calls.generations[0].request.max_tokens, 320);
  });
});

describe("Workers AI generation helpers", () => {
  it("keeps every line of a multi step answer", () => {
    const parsed = parseDelimitedAnswer(
      "ANSWER:\nFirst do this.\n\n1. Then this.\n2. And this.\n\nCITATIONS:\nplaybook-1\n\nLIMITATIONS:\nNONE",
    );
    assert.equal(
      parsed.answer,
      "First do this.\n\n1. Then this.\n2. And this.",
    );
    assert.deepEqual(parsed.citations, ["playbook-1"]);
    assert.deepEqual(parsed.limitations, []);
  });

  it("reads a comma separated citation list", () => {
    const parsed = parseDelimitedAnswer(
      "ANSWER:\nShort answer.\n\nCITATIONS:\na, b, c\n\nLIMITATIONS:\nFirst limit, Second limit",
    );
    assert.deepEqual(parsed.citations, ["a", "b", "c"]);
    assert.deepEqual(parsed.limitations, ["First limit", "Second limit"]);
  });

  it("treats NONE as an empty list", () => {
    const parsed = parseDelimitedAnswer(
      "ANSWER:\nShort answer.\n\nCITATIONS:\nNONE\n\nLIMITATIONS:\nNONE",
    );
    assert.deepEqual(parsed.citations, []);
    assert.deepEqual(parsed.limitations, []);
  });

  it("returns null when the reply has no answer label", () => {
    assert.equal(parseDelimitedAnswer("just prose"), null);
    assert.equal(parseDelimitedAnswer(""), null);
  });

  it("keeps the citations when the reply skipped the answer label", () => {
    const parsed = parseDelimitedAnswer(
      "Compress the confirmed LCP image.\n\nCITATIONS:\nresolved-issue-1\n\nLIMITATIONS:\nNONE",
    );
    assert.equal(parsed.answer, "Compress the confirmed LCP image.");
    assert.deepEqual(parsed.citations, ["resolved-issue-1"]);
    assert.deepEqual(parsed.limitations, []);
  });

  it("keeps the limitations when the reply skipped the answer label", () => {
    const parsed = parseDelimitedAnswer(
      "Compress the confirmed LCP image.\n\nLIMITATIONS:\nOnly one image was confirmed.",
    );
    assert.equal(parsed.answer, "Compress the confirmed LCP image.");
    assert.deepEqual(parsed.citations, []);
    assert.deepEqual(parsed.limitations, ["Only one image was confirmed."]);
  });

  it("extracts JSON from a fenced block", () => {
    assert.equal(
      extractJsonText('```json\n{"answer":"ok"}\n```'),
      '{"answer":"ok"}',
    );
  });

  it("extracts JSON that is wrapped in prose", () => {
    assert.equal(
      extractJsonText('Sure! {"answer":"ok","citations":[]} hope that helps'),
      '{"answer":"ok","citations":[]}',
    );
  });

  it("extracts a JSON array", () => {
    assert.equal(extractJsonText("prefix [1,2,3] suffix"), "[1,2,3]");
  });

  it("returns an empty string when there is no JSON", () => {
    assert.equal(extractJsonText("no json here"), "");
    assert.equal(extractJsonText(""), "");
  });

  it("returns the object when Workers AI JSON mode already parsed it", () => {
    assert.deepEqual(
      parseModelJson({ response: { answer: "ok", citations: [] } }),
      { answer: "ok", citations: [] },
    );
  });

  it("parses a JSON string response", () => {
    assert.deepEqual(
      parseModelJson({ response: '{"answer":"ok"}' }),
      { answer: "ok" },
    );
  });

  it("returns null for the JSON mode error payload", () => {
    assert.equal(parseModelJson({ response: { error: "could not be met" } }), null);
  });

  it("returns null for plain prose so the caller can fall back", () => {
    assert.equal(parseModelJson({ response: "just prose" }), null);
  });
});

describe("issue knowledge Worker plugin analysis endpoint", () => {
  it("ranks the plugins by impact score", async () => {
    const { env } = makeEnv({
      generationResponse: {
        response: {
          results: [
            {
              name: "Lite Plugin",
              impactScore: 3,
              impactLevel: "Low",
              reasoning: "Small.",
              recommendation: "Keep it.",
              metrics: {
                estQueries: "1-2",
                estHttpRequests: "0-1",
                estLoadTime: "< 50ms",
              },
            },
            {
              name: "Heavy Plugin",
              impactScore: 9,
              impactLevel: "Critical",
              reasoning: "Heavy.",
              recommendation: "Replace it.",
              metrics: {
                estQueries: "10-20",
                estHttpRequests: "5-8",
                estLoadTime: "200-400ms",
              },
            },
          ],
        },
      },
    });

    const response = await worker.fetch(
      new Request("https://issue-knowledge.internal/analyze-plugins", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${SECRET}`,
        },
        body: JSON.stringify({
          plugins: [
            { name: "Lite Plugin", description: "Small plugin." },
            { name: "Heavy Plugin", description: "Heavy plugin." },
          ],
        }),
      }),
      env,
    );

    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(
      body.results.map((entry) => entry.name),
      ["Heavy Plugin", "Lite Plugin"],
    );
  });

  it("rejects a request without a plugin list", async () => {
    const response = await post("/analyze-plugins", {});
    assert.equal(response.status, 400);
  });
});

describe("streamed answer sections", () => {
  it("emits the answer text while the model is still writing", () => {
    const sections = createSectionStream();
    const emitted = [
      sections.push("ANSWER:\nCompress the confirmed LCP image."),
      sections.push("\n\nCITATIONS:\nresolved-issue-1"),
      sections.push("\n\nLIMITATIONS:\nNONE"),
    ];
    const parsed = sections.finish();

    assert.equal(emitted.join("").trim(), "Compress the confirmed LCP image.");
    assert.equal(parsed.answer, "Compress the confirmed LCP image.");
    assert.deepEqual(parsed.citations, ["resolved-issue-1"]);
    assert.deepEqual(parsed.limitations, []);
    assert.equal(parsed.structured, true);
  });

  it("keeps a multi step answer intact when one chunk carries every label", () => {
    const sections = createSectionStream();
    sections.push("ANSWER:\n1. Resize the hero image.\n2. Reserve the dimensions.\n");
    sections.push(
      "\n\nCITATIONS:\nwp-rocket-image-delivery\n\nLIMITATIONS:\nNONE",
    );
    const parsed = sections.finish();

    assert.equal(
      parsed.answer,
      "1. Resize the hero image.\n2. Reserve the dimensions.",
    );
    assert.deepEqual(parsed.citations, ["wp-rocket-image-delivery"]);
    assert.deepEqual(parsed.limitations, []);
  });

  it("treats a reply without a label as plain text", () => {
    const sections = createSectionStream();
    sections.push("The LCP image is too large.");
    const parsed = sections.finish();

    assert.equal(parsed.answer, "The LCP image is too large.");
    assert.equal(parsed.structured, false);
    assert.deepEqual(parsed.citations, []);
    assert.deepEqual(parsed.limitations, []);
  });

  it("keeps the citations when the reply skipped the answer label", () => {
    const sections = createSectionStream();
    sections.push("Compress the confirmed LCP image.");
    sections.push("\n\nCITATIONS:\nresolved-issue-1\n\nLIMITATIONS:\nNONE");
    const parsed = sections.finish();

    assert.equal(parsed.answer, "Compress the confirmed LCP image.");
    assert.deepEqual(parsed.citations, ["resolved-issue-1"]);
    assert.deepEqual(parsed.limitations, []);
    assert.equal(parsed.structured, true);
  });
});

describe("grounding guard", () => {
  const facts = JSON.stringify({
    publishedIssues: [
      {
        title: "Slow LCP image",
        expectedImpact: "p75 LCP down by roughly 1200 ms",
        sampleCount: 42,
      },
    ],
    deviceIssues: [{ measurement: "p75 6278 ms", evidence: "63 percent poor" }],
  });

  it("accepts a measurement that the facts contain", () => {
    assert.deepEqual(
      findUngroundedMeasurements("The hero image costs 1200 ms today.", facts),
      [],
    );
  });

  it("treats seconds and milliseconds as the same measurement", () => {
    assert.deepEqual(
      findUngroundedMeasurements("Mobile LCP is 6.28 s on the home page.", facts),
      [],
    );
  });

  it("treats percent and the word percent as the same measurement", () => {
    assert.deepEqual(
      findUngroundedMeasurements("63% of pageviews were poor.", facts),
      [],
    );
  });

  it("flags a measurement that the facts do not contain", () => {
    assert.deepEqual(
      findUngroundedMeasurements("The hero image costs 4800 ms today.", facts),
      ["4800 ms"],
    );
  });

  it("ignores a step number that carries no unit", () => {
    assert.deepEqual(
      findUngroundedMeasurements("1. Resize the image.\n2. Reserve it.", facts),
      [],
    );
  });
});
