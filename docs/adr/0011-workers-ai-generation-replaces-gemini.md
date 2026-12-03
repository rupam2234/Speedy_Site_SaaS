# ADR-0011: Workers AI Generation Replaces Gemini

> **Status:** Accepted
> **Date:** 2026-11-26
> **Decision-Makers:** Core Engineering Team
> **Supersedes:** None
> **Refines:** ADR-0009
> **Refined by:** ADR-0012 (streaming delivery, the concise prompt, the grounding guard, and the daily ceiling)

---

## 1. Context

ADR-0009 built the site-wide RAG performance assistant. Its retrieval path was already Cloudflare only: `cloudflare-workers/issue-knowledge` embedded the question with `@cf/baai/bge-small-en-v1.5`, queried the `speedy-issue-knowledge` Vectorize index for the tenant namespace and the curated remediation namespace, and returned the matched chunks.

The final synthesis step was not. `src/app/api/rum/assistant/route.ts` assembled the authoritative site facts and the retrieved chunks and sent them to the Gemini API with `gemini-3-flash-preview`, using a response schema to force a JSON answer. That call was the only remaining third party inference path in the product, and it was the only path that produced a customer visible failure: a depleted Gemini prepayment balance returns HTTP 402, which surfaced as a 500 "Unable to answer this question right now." while the retrieval tier continued to work.

Two other AI routes existed. `src/app/api/wordpress/plugin-analysis/route.ts` used the same Gemini SDK to rank an installed plugin list by performance impact. `src/app/api/analysis/server/route.ts` called OpenRouter with a free model to turn third party asset timings into WP Rocket fixes, and had no caller anywhere in the application, so it was a live external dependency that served nothing.

The Google Generative AI SDK `@google/genai` was therefore a paid, single point of failure for a product whose entire value proposition is that a customer can talk to their own site's RUM data.

## 2. Decision Drivers

- The assistant must keep working without a paid third party inference account, so no vendor can return a payment error to a customer.
- The retrieval tier is already Workers AI, so the generation tier should not need a separate provider boundary.
- The evidence-first contract of ADR-0007 and ADR-0009 must be preserved exactly: authoritative site facts remain server derived, retrieved material remains untrusted background, and citations remain restricted to the sources that were actually supplied.
- The assistant must not leak the presence of a missing third party credential, a missing model quota, or a schema failure to the customer as a hard error.
- Inference spend must stay bounded and predictable, so the cost per answer has to be known before a customer asks the first question.

## 3. Considered Alternatives

### Alternative A: Keep Gemini and add more credit

- **Pros:** No code change at all.
- **Cons:** Leaves a per token third party cost layer, keeps the 402 failure mode, keeps a vendor SDK and a `GEMINI_API_KEY` secret in the deployment, and leaves the product unable to answer questions when a single prepaid balance runs out.
- **Rejected because:** the goal was to remove the extra cost layer and the extra failure mode, and paying more preserves both.

### Alternative B: Call the OpenAI compatible Workers AI REST endpoint from the Next.js route

- **Pros:** The application would call the model directly and the Worker would stay retrieval only.
- **Cons:** The application would need a Cloudflare API token in a server environment that is not a Worker, which moves a credential into the Next.js runtime. It also splits the inference tier across two runtimes, so the embedding, the retrieval, and the generation would no longer share one binding, one cache, and one failure boundary.
- **Rejected because:** the Worker already holds the AI binding, so an extra network hop and a new credential buy nothing.

### Alternative C: Run a separate, dedicated generation Worker

- **Pros:** A clean separation between retrieval and generation, and a separately scalable worker.
- **Cons:** A second deployment, a second secret, a second AI binding, and a second cache to reason about. The plugin analysis and the assistant would then have two Workers to call instead of one.
- **Rejected because:** the existing Worker already owns the retrieval, the embedding cache, the Vectorize binding, and the tenant scoping. Generation sits directly beside them.

### Alternative D: Move generation into the existing issue knowledge Worker on the Workers AI binding (Chosen)

- **Pros:** One inference provider for the whole product, one binding, one cache, one failure boundary. The Worker already has the retrieved chunks in hand, so the retrieval result does not have to be serialized across a network hop only to be immediately re-used by the generator. The model becomes a configuration value rather than a code change.
- **Cons:** The Worker gains a second responsibility and a text generation workload that is heavier than an embedding call.

## 4. Decision Outcome

**Chosen Option: the issue knowledge Worker performs retrieval and generation on its Workers AI binding, the Next.js route becomes a thin proxy that owns authorization, entitlement, rate limiting and caching, and the Google Generative AI SDK is deleted.**

### 4.1 Topology

```
Browser
  -> Next.js POST /api/rum/assistant
       authorization + entitlement + rate limit + Upstash answer cache
       Supabase authoritative facts (rum_issue_documents + device issue reader)
       -> Cloudflare Worker POST /answer
            Workers AI embedding (cached)
            Vectorize query: tenant namespace + curated namespace
            Workers AI text generation (cached)
            citation allowlist
       -> answer, citations, limitations, sources
```

The authoritative facts still originate in the application, because the application owns the tenant boundary and the server-resolved site authority of ADR-0007. The Worker receives them as an explicit, validated input and is not allowed to read the database on its own.

### 4.2 The Worker endpoints

`POST /answer` takes the tenant, the site, the question, the bounded conversation history, and the authoritative facts. It runs the cached embedding, the Vectorize query, and the generation, and returns the answer, the citations, the limitations, and the retrieved matches. `POST /analyze-plugins` takes a plugin list and returns the ranked impact analysis, preserving the existing `PluginAnalysis` contract for the dashboard.


### 4.3 The model

The generation model is a Worker variable, `GENERATION_MODEL`, defaulting to `@cf/meta/llama-3.1-8b-instruct-fp8-fast`. Cloudflare publishes the Workers AI free allocation as 10,000 neurons per day, with $0.011 per 1,000 neurons above it on the paid plan.

| Model | Input | Output | Measured cost of a typical answer |
| :--- | :--- | :--- | :--- |
| `@cf/meta/llama-3.1-8b-instruct-fp8-fast` | 4,119 neurons / M tokens | 34,868 neurons / M tokens | ~10.5 neurons, ~$0.00012 |
| `@cf/meta/llama-3.3-70b-instruct-fp8-fast` | 26,668 neurons / M tokens | 204,805 neurons / M tokens | ~63 neurons, ~$0.0007 |

A measured typical answer is about 812 input tokens and 210 output tokens, which is 10.5 neurons and $0.00012. The 8B model therefore fits roughly 950 uncached answers inside the daily free allocation, and the 70B model roughly 160. A full facts payload, at the 25 published issues and 60 device rows the prompt budget allows, measures about 3,759 input tokens and 237 output tokens, which is 23.7 neurons and $0.00026. The 8B model is the default because the assistant task is a bounded synthesis over structured facts rather than open ended reasoning, and the 70B model remains one variable change away for a quality review.

The figures above are measured against the deployed Worker, not estimated. `scripts/cf-ai-usage.mjs` reads the account's own Workers AI usage from the Cloudflare GraphQL API and can reproduce them.

### 4.4 Structured output

Gemini offered a strict response schema. Workers AI offers JSON mode, which is documented as unable to guarantee that the model honours the requested schema and which can return an error payload instead. The obvious port was to request JSON mode and repair the response independently:

- A response that is already an object is used as it is.
- A response that is a string is stripped of a code fence, or cut down to the first object or array, and then parsed.
- A response that still cannot be parsed, or that carries the JSON mode error payload, is treated as plain text.

That repair path was implemented, deployed, and then found to be insufficient, because the failure was not a malformed response. The JSON mode decoder terminates a long string value at the first newline. An answer that begins "To confirm a render delay fix, follow these steps:" and then lists numbered steps was returned as the single line before the newline, so the customer saw an answer that stopped at its first colon, and the citations array was empty because the model never reached it. This reproduced on every variant of the mode, on the `json_schema` and the `json_object` form, at temperature 0 and 0.2, and at a token budget of 1,200 and 4,000, so it was a property of the decoder and not of the prompt, the temperature, or the token limit.

The assistant path therefore asks for a delimited plain text reply, with an `ANSWER:`, a `CITATIONS:` and a `LIMITATIONS:` section, and the Worker parses those labels. The plain text path has no decoder between the model and the answer, so the full reply arrives. The plugin analysis path keeps JSON mode, because every field in that schema is short and single line, and the JSON mode decoder preserves those fields correctly.

The repair path is retained for the plugin analysis, and the delimited parser falls back to it, so a reply that carries no label at all is still parsed as JSON when it can be, and as plain text when it cannot.

When the structured form is unavailable, the raw model text becomes the answer, the citation list is emptied rather than guessed, and a limitation records that the answer was produced without structured citations. The customer still receives an answer, and the citation allowlist still holds, because an unparsed response cannot introduce a citation that was not supplied.

### 4.5 Citation integrity

The allowlist is enforced in two places. The Worker keeps the set of supplied ids, which is the published issue ids of the authoritative facts plus the ids of the retrieved matches, and drops any citation outside it. The Next.js route repeats the same filter against its own copy of the focused context and the returned matches. The duplicate is deliberate, because the route is the component that decides what the customer is shown.

### 4.6 Cost guardrails

- The Upstash answer cache in the Next.js route answers an identical question and conversation for ten minutes without reaching the Worker.
- The Worker caches the generated answer for one hour, keyed on the tenant, the site, the normalized question, the facts, and the history, so a repeated conversation never pays for a second generation.
- The embedding cache and the retrieval cache are unchanged, at thirty minutes and fifteen minutes.
- The existing hourly rate limits of thirty questions per site and one hundred and twenty per user are unchanged.
- The prompt is bounded. The Worker reduces the authoritative block to at most 25 published issues and 60 device rows, and halves the device rows until the block fits the character budget, so the facts are always valid JSON.
- The model output is bounded by `max_tokens`.

### 4.7 The retired route

`src/app/api/analysis/server/route.ts` called OpenRouter with a free model to turn third party asset timings into WP Rocket fixes. It had no caller anywhere in the application, so it was retired with `410 Gone` rather than deleted, which keeps the response honest for any client that still calls it. The `OPEN_ROUTER_KEY` secret was removed with it.

## 5. Consequences and Trade-offs

### Positive

- The assistant can no longer fail with a vendor payment error, and neither can the plugin analysis.
- The product has one inference provider, one credential model, and one place to look when a model misbehaves.
- The per answer cost is known, and the default model fits the daily free allocation for a meaningful number of uncached answers.
- The Google Generative AI SDK, the `GEMINI_API_KEY` secret, and the `OPEN_ROUTER_KEY` secret are gone from the dependency tree and from the environment.
- The retrieval and the generation share one cache boundary, so a repeated question saves both.

### Negative and Mitigations

- **The Worker now carries a heavier workload.** Text generation takes longer than an embedding call. Mitigated by the answer cache in both tiers, so the common repeat path never generates.
- **The 8B model is less capable than the 70B model.** The task is a bounded synthesis over supplied facts, so the gap is small, and the model is one variable change away. Mitigated by keeping `GENERATION_MODEL` configurable.
- **JSON mode is not guaranteed, and its decoder truncates a long string value.** The assistant path avoids it with a delimited plain text reply, the plugin path keeps it because that schema is short and single line, and the Worker drops any plugin entry the model left incomplete. The independent repair path and the plain text fallback remain for a reply that carries no label at all, and they empty the citations rather than inventing them.
- **The Worker no longer returns only matches.** A caller that expects `POST /retrieve` to be the assistant entry point must move to `POST /answer`. Mitigated by keeping `/retrieve` available and by the route tests that assert the new path.
- **The free allocation is a daily budget, not an unlimited allowance.** Past 10,000 neurons per day the account must be on the Workers Paid plan. Mitigated by the two cache tiers and by the existing hourly rate limits.

## 6. Implementation and Verification Boundaries

The implementation sequence and verification gate belong in:

`docs/plans/2026-11-26_164706_workers_ai_generation_replaces_gemini.md`

## 7. References

- Site-wide RAG performance assistant: `docs/adr/0009-site-wide-rag-performance-assistant.md`
- Evidence-first issue diagnosis: `docs/adr/0007-evidence-first-issue-diagnosis-and-grounded-remediation.md`
- Compact RUM telemetry and RAG knowledge model: `docs/adr/0004-compact-rum-telemetry-and-rag-knowledge-model.md`
- Issue knowledge documents system: `docs/systems/issue-knowledge-documents.md`
- RUM issue API contract: `docs/protocols/rum-issue-api.md`

- **Chosen because:** it removes the only paid third party inference path, and the only customer visible payment failure, without moving a single provider boundary.
