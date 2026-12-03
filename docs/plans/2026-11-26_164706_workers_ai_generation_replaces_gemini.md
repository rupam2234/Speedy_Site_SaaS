# Workers AI Generation Replaces Gemini

> **Status:** 🟢 COMPLETED
> **Created:** 2026-11-26 16:47:06 UTC
> **Owner:** Speedy Site
> **Related ADR:** [ADR-0011: Workers AI Generation Replaces Gemini](../adr/0011-workers-ai-generation-replaces-gemini.md)
> **Prerequisites:** ADR-0009
> **Goal:** Remove the last paid third party inference path so the assistant and the plugin analysis run entirely on Cloudflare Workers AI, and delete the Google Generative AI SDK.

---

## 1. Objective

Implement the product correction defined by ADR-0011:

```text
Next.js route
  authoritative facts from Supabase
              |
              v
  Cloudflare Worker POST /answer
    Workers AI embedding, cached
              |
              v
    Vectorize query, tenant namespace + curated namespace
              |
              v
    Workers AI text generation, cached
              |
              v
    citation allowlist
              |
              v
  answer, citations, limitations, sources
```

The application keeps the authority, the entitlement, the rate limit and the customer facing cache. The Worker keeps the retrieval and gains the generation. No third party inference provider remains.

## 2. Scope

### Included

- A generation step in the issue knowledge Worker, on the Workers AI binding it already has.
- A `POST /answer` endpoint that runs retrieval and generation together.
- A `POST /analyze-plugins` endpoint that replaces the Gemini plugin analysis.
- A JSON repair and plain text fallback, because Workers AI JSON mode does not guarantee a schema.
- A citation allowlist in the Worker, in addition to the existing one in the route.
- A model variable, `GENERATION_MODEL`, so the model is configuration rather than code.
- An answer cache in the Worker, so a repeated conversation never pays for a second generation.
- Removal of `@google/genai`, of `GEMINI_API_KEY`, and of `OPEN_ROUTER_KEY`.
- Retirement of the uncalled OpenRouter route with `410 Gone`.
- Automated coverage for the JSON repair, the citation filter, the fallback, the model selection, and the absence of every Google SDK reference.

### Excluded

- Changing the authoritative fact block, the evidence-first rules, or the retrieved chunk shape.
- Changing the embedding model or the Vectorize index.
- Changing the assistant UI or the assistant request contract.
- Streaming answers. Workers AI JSON mode does not support streaming, and the assistant UI is not streaming today.
- Persisting chat turns in Supabase. The conversation history stays a per request input.

## 3. Target Structure

| Area | File | Responsibility |
| :--- | :--- | :--- |
| Worker | `cloudflare-workers/issue-knowledge/src/index.js` | Generation helpers, `/answer`, `/analyze-plugins`, citation allowlist. |
| Worker config | `cloudflare-workers/issue-knowledge/wrangler.jsonc` | `GENERATION_MODEL` variable. |
| Assistant | `src/app/api/rum/assistant/route.ts` | Thin proxy: authorize, gate, rate limit, cache, filter citations. |
| Plugin analysis | `src/app/api/wordpress/plugin-analysis/route.ts` | Calls `/analyze-plugins`, preserves the `PluginAnalysis` contract. |
| Retired route | `src/app/api/analysis/server/route.ts` | `410 Gone`, no third party call. |
| Dependency | `package.json`, `pnpm-workspace.yaml` | `@google/genai` removed. |
| Environment | `.env.example` | `GEMINI_API_KEY` and `OPEN_ROUTER_KEY` removed. |

## 4. Implementation Phases

### Phase 1: Diagnosis

- [x] Map the assistant topology and confirm that retrieval and embedding already run on Cloudflare while only the synthesis runs on Gemini.
- [x] Confirm the second Gemini consumer, the WordPress plugin analysis route.
- [x] Confirm the OpenRouter route has no caller in the application.
- [x] Read the published Workers AI pricing and the JSON mode guarantees.

### Phase 2: Generation in the Worker

- [x] Add the `PLUGIN_SCHEMA` response schema for the plugin analysis.
- [x] Add `extractJsonText` and `parseModelJson`, which repair an object response, a fenced JSON string, a JSON string with surrounding prose, a JSON array, and the JSON mode error payload.
- [x] Add `generateJson`, which calls `env.AI.run` with the model, the messages, `max_tokens`, `temperature`, and the JSON mode schema.
- [x] Add `parseDelimitedAnswer` and `generateAnswer`, which ask for a delimited plain text reply, because the Workers AI JSON mode decoder terminates a long string value at the first newline and drops the citations with it.
- [x] Add `boundFacts`, which caps the authoritative block at 25 published issues and 60 device rows and halves the device rows until the block fits the character budget, so the facts stay valid JSON.
- [x] Add the `/answer` endpoint, which runs the cached retrieval, the generation, the citation allowlist, and the one hour answer cache.
- [x] Add the `/analyze-plugins` endpoint, which ranks the plugins by impact score, and drop any plugin entry the model left incomplete.
- [x] Add the `GENERATION_MODEL` variable, defaulting to `@cf/meta/llama-3.1-8b-instruct-fp8-fast`.
- [x] List the permitted citation ids in the prompt, so the model cites the source it actually used.

### Phase 3: The Application

- [x] Replace the Gemini call in the assistant route with a call to the Worker `/answer` endpoint.
- [x] Keep authorization, the live entitlement gate, both hourly rate limits, and the Upstash answer cache in the route.
- [x] Include the conversation history in the answer cache key, so two different conversations with the same question do not share an answer.
- [x] Replace the Gemini call in the plugin analysis route with a call to the Worker `/analyze-plugins`, preserving the `PluginAnalysis` contract and the impact score ordering.
- [x] Retire the OpenRouter route with `410 Gone`.

### Phase 4: Dependency and Secret Removal

- [x] Remove `@google/genai` with `pnpm remove @google/genai`.
- [x] Remove the `@google/genai` entry from `pnpm-workspace.yaml`.
- [x] Remove `GEMINI_API_KEY` and `OPEN_ROUTER_KEY` from `.env.example`.
- [x] Remove `GEMINI_API_KEY` and `OPEN_ROUTER_KEY` from the local environment files.
- [x] Confirm zero remaining Google Generative AI references in the application, the Worker, the tests, and the environment.

### Phase 5: Verification

- [x] Add `tests/workers-ai-generation.test.mjs`, which drives the Worker with a scripted Workers AI binding.
- [x] Update `tests/rum-site-assistant.test.mjs` for the new endpoint, the model, and the absence of the Google SDK.
- [x] Update `tests/evidence-first-issue-workflow.test.mjs` so the prompt assertions point at the Worker, where the prompt now lives.

## 5. Verification Gate

| Check | Command | Result |
| :--- | :--- | :--- |
| Types | `npx tsc --noEmit --skipLibCheck` | Clean |
| Lint | `npx next lint` | No errors, only the pre-existing `exhaustive-deps` warnings |
| Tests | `pnpm test` | 126 pass, 0 fail |
| Worker bundle | `npx wrangler deploy --dry-run` | Bundles, with the `AI` binding and `GENERATION_MODEL` present |
| Production build | `npx next build` | Fails with a webpack `WasmHash` error on Node 24.11.1, reproduced on a clean tree, so it is a pre-existing environment issue and not a regression from this plan |

## 6. Notes and Limits

- The `gemini.google.com` entry in `supabase/migrations/20240101000001_base_functions.sql` is an LLM referrer keyword in the RUM traffic classifier. It is unrelated to the Gemini API and is deliberately kept.
- The `AGENTS.md` reference to `~/.gemini/config` is the documentation tooling path, not an inference dependency, and is deliberately kept.
- The Gemini API key and the OpenRouter key that were removed from the local environment files were exposed while the file was inspected. Both should be revoked at their provider, because they are no longer used by the application.
- The Worker was marked as an ES module with `"type": "module"` so its pure helpers can be imported by the test suite. Wrangler bundles it as ESM either way.
