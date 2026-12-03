# Plan: Streaming, Grounded, and Budgeted Assistant Answers

> **Status:** COMPLETED
> **Created:** 2026-11-27 10:28:23
> **Updated:** 2026-11-27 10:28:23
> **Related ADR:** [ADR-0012](../adr/0012-streaming-grounded-and-budgeted-assistant.md)
> **Prerequisite phases:** ADR-0009 (site-wide RAG assistant), ADR-0011 (Workers AI generation)

## Objective

Make the RUM assistant feel immediate, make its answers short and evidence
bound, and bound the account spend, without adding a billing model to the
product.

| # | Deliverable | Owner | Status |
| :--- | :--- | :--- | :--- |
| 1 | Measure the Workers AI streaming behaviour on the real binding | Engineering | DONE |
| 2 | Stream the model reply out of the Worker as Server-Sent Events | Engineering | DONE |
| 3 | Relay the stream through the Next.js route and filter the citations at the end | Engineering | DONE |
| 4 | Render the answer progressively in the assistant panel | Engineering | DONE |
| 5 | Rewrite the system prompt for a short, direct, non padding answer | Engineering | DONE |
| 6 | Add a deterministic grounding guard for every measurement in the answer | Engineering | DONE |
| 7 | Move the answer cache ahead of the rate limits and the context load | Engineering | DONE |
| 8 | Tighten the per user limit and add a daily account ceiling | Engineering | DONE |
| 9 | Update the smoke script for the streamed and concise answer | Engineering | DONE |
| 10 | Update the ADR, the protocol contract, the system dossier, and the impact log | Engineering | DONE |
| 11 | Deploy the Worker and verify the streamed answer against production | Engineering | DONE |

## Checklist

- [x] Probe the Workers AI binding for streaming support and prefix caching.
- [x] Confirm the streamed frame shape is OpenAI compatible chunks in Server-Sent Events form.
- [x] Add the incremental section parser to the Worker.
- [x] Add the streaming generation path to the Worker.
- [x] Keep the buffered JSON reply as the default Worker behaviour.
- [x] Add the shared Server-Sent Events helpers to the application.
- [x] Change the answer route to return a stream.
- [x] Filter the citations on the final meta frame in the route.
- [x] Cache the finished answer in Upstash when the stream completes.
- [x] Render the answer text progressively in the dashboard panel.
- [x] Rewrite the assistant system prompt with a length budget and an anti padding rule.
- [x] Require the answer, citations, and limitations labels and cite every reference used.
- [x] Render the retrieved references as labelled blocks with the id next to the text.
- [x] Reduce `max_tokens` from 1,200 to 320.
- [x] Add the measurement grounding guard and its unit normalisation.
- [x] Parse a reply that skipped the ANSWER label from the first label it does carry.
- [x] Measure the citation attribution rate against the deployed Worker.
- [x] Move the answer cache ahead of the rate limits and the context load.
- [x] Reduce the per user limit from 120 to 60 per hour.
- [x] Add the daily account ceiling of 600 generations.
- [x] Cover the section parser, the grounding guard, and the streamed endpoint with tests.
- [x] Extend the smoke script with the streamed answer checks.
- [x] Deploy the Worker and run the smoke script against production.
- [x] Measure the cost of one uncached answer with the account usage script.

## Architecture and flows

### The stream path

```
Browser  --POST /api/rum/assistant-->  Next.js route
                                          |  authorize, entitlement
                                          |  Upstash answer cache, read first
                                          |  site limit, user limit, daily ceiling
                                          |  Supabase authoritative facts
                                          v
                                      Worker POST /answer { stream: true }
                                          |  cached embedding, Vectorize query
                                          |  Workers AI generation, streamed
                                          |  incremental section parser
                                          |  citation allowlist, grounding guard
                                          v
Browser  <--text/event-stream----------  Next.js route
            event: delta  (answer text)
            event: meta   (citations, limitations, sources)
            event: done   (cached)
```

### The grounding guard

```
answer text --> extract every "<number><unit>" --> normalise the unit
             --> compare with the measurements in the authoritative facts
             --> a measurement with no match becomes a limitation
```

Units are normalised before the comparison, so `6.28 s` and `p75_lcp_ms: 6278.5`
are the same measurement, and `63%` and `63 percent` are the same measurement.
Two values agree when they share a unit and sit within one percent.

## File map

| File | Change |
| :--- | :--- |
| `cloudflare-workers/issue-knowledge/src/index.js` | Section parser, streaming generation, grounding guard, concise prompt, streamed `/answer`. |
| `src/lib/rum/assistantStream.ts` | New. Server-Sent Events frame reader, frame writer, and the text flusher. |
| `src/app/api/rum/assistant/route.ts` | Streamed response, cache before the limits, tightened user limit, daily ceiling. |
| `src/app/(dashboard)/dashboard/rum/assistant/helpers/main.tsx` | Progressive rendering of the answer. |
| `tests/workers-ai-generation.test.mjs` | Section parser, grounding guard, and streamed endpoint tests. |
| `tests/rum-site-assistant.test.mjs` | Cache ordering, budget policy, streaming, and concision assertions. |
| `scripts/issue-knowledge-smoke.mjs` | Streamed answer checks and the concision bound. |
| `scripts/cf-citation-probe.mjs` | New. Measures how often the assistant cites a retrieved reference. |
| `docs/protocols/rum-issue-api.md` | The frame contract for the answer route and the Worker. |
| `docs/systems/analytics-pipeline.md` | The streamed assistant flow and the cost bound. |
| `docs/IMPACT-LOG.md` | The impact entry. |

## Verification gate

```bash
pnpm test
npx tsc --noEmit --skipLibCheck
npx next lint
pnpm smoke:assistant
node scripts/cf-citation-probe.mjs 24
node scripts/cf-ai-usage.mjs 1
```

The smoke script must report the first words of a streamed answer in under
1,500 ms, an answer between 40 and 600 characters, and every citation inside
the allowlist. The citation probe reports the attribution rate, which is a
model characteristic rather than a pass or fail gate.

## Measured outcome

| Metric | Before | After |
| :--- | :--- | :--- |
| Time to the first words | not available until the whole answer was done | 581 ms to 767 ms |
| Time to the whole answer | 2,209 ms | 902 ms to 1,000 ms streamed, median about 1,100 ms buffered |
| Answer length | about 900 characters | 220 to 324 characters |
| Input tokens | 812 | 874 |
| Output tokens | 197 | 80 to 98 |
| Neurons per uncached answer | 10.21 | 6.39 to 7.02 |
| Cost per uncached answer | $0.000112 | $0.000070 to $0.000077 |

The before figures come from the account usage script, and the after figures
come from eighteen smoke runs against the deployed Worker. The times are Worker
boundary measurements, taken from the start of the request to the arrival of the
first answer words and to the arrival of the last frame. The application route
adds its own authorization, entitlement, cache read, and context load on top of
them.

The prompt grew, because the length rules, the anti padding rule, and the
labelled reference blocks are part of it, and the output halved. The net cost is
31 percent lower, and the first words arrive about three times sooner than the
old whole answer did.

