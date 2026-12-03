# ADR-0013: Question-Scoped Deterministic Assistant Findings

> **Status:** Accepted
> **Date:** 2026-11-28
> **Decision-Makers:** Core Engineering Team
> **Supersedes:** None
> **Refines:** ADR-0012, ADR-0009, ADR-0007

---

## 1. Context

ADR-0012 made the assistant fast, short and budgeted. It did not make the
answers useful, and the customer reported that the answers were "pretty much
useless" and asked for a proper fix guide that points at the element and quotes
the real performance numbers.

The failure was reproduced against the deployed Worker before any change was
made, with `scripts/cf-genericity-probe.mjs`. The site had 26 device findings
and 98 rows in the facts payload, which serialised to 44,009 characters. The
Worker bounds the facts at 12,000 characters and, when the bound is exceeded,
halves the device issue list from the front. 83 of the 98 rows were dropped, and
the row for the page the customer had named in the question was one of them.
The model received a prompt with no measurement for that page and produced:

> Enable page caching for the route and serve it from the edge. Reduce server
> processing time, plugin overhead, and database queries. Start with the page
> "/what-do-axolotls-eat-in-the-wild/" on mobile.

Four separate causes produced that reply, and each one had to be fixed.

**The row for the asked-about page was deleted from the prompt.** The route
sent every device finding for the site, the Worker bounded the payload by size,
and the bound was applied to the front of the list. The customer asked about
one page, and the page was usually the part that was removed.

**The fix guidance was a fixed string per metric.** Every TTFB row carried the
same three sentences, regardless of what had been measured: enable page
caching, reduce server processing time, remove redirect chains. The measured
breakdown was available in the same row, with the server time, the DNS time,
the TCP time and the origin cache hit rate, and none of it was used.

**The grounding guard checked numbers but not specificity.** ADR-0012 rejects a
measurement the facts do not contain. A reply that contains no measurement at
all passes that check trivially, so the generic reply above was returned with
an empty limitations list and a citation to a generic playbook.

**The model was asked to do the work the server could do exactly.** The model
was given a JSON blob of up to 60 heterogeneous rows and a 450 character
budget, and was expected to find the right row, quote the right numbers and
derive the right fix.

## 2. Decision Drivers

- An answer about a page must name that page, that metric, that device and the
  measured value, or it is not an answer.
- The fix must follow from the measurement. "Enable page caching" is only
  correct when the measurement shows the origin is slow or uncached.
- The part of the answer that carries the evidence must not depend on a model
  behaving well, because the model cannot be verified from the outside.
- The number of generated tokens must stay bounded, because output length
  dominates both the neuron cost and the wait.
- The prompt must stay small, because a larger facts block costs input tokens
  on every question and dilutes the row the customer asked about.

## 3. Considered Alternatives

### Alternative A: Raise the prompt size limit and let the model select

- **Pros:** One line of change. The model sees everything.
- **Cons:** The facts grow, the input cost grows with every question, and the
  model still has to find the right row in a large heterogeneous list. A larger
  context is not a sharper answer.
- **Rejected because:** the row the customer named was already being deleted
  by the bound, so the model was never given the choice.

### Alternative B: Deterministic answers only, with no model

- **Pros:** Zero generation cost, zero latency, and no possibility of a
  generic or ungrounded reply.
- **Cons:** The assistant could not answer a follow-up question, could not
  explain a trade-off, and would repeat the same block on every turn.
- **Rejected because:** the goal is a discussion with the data, not a report.

### Alternative C: Deterministic findings as the answer, with the model as an
additive commentary that is checked before it is shown

- **Pros:** The customer always receives the measured finding, because it is
  composed by the server from the measurement. The model contributes the next
  steps and the verification plan, and its contribution is checked before it
  reaches the customer.
- **Cons:** The answer is built in two layers, and the routing between them has
  to be decided.
- **Chosen because:** it is the only option where the evidence-bound part of
  the answer cannot fail.

### Alternative D: Rely on a stronger prompt

- **Pros:** No new code.
- **Cons:** A prompt cannot restore a row that was deleted from the facts, and
  the generic reply passed every deterministic check that existed.
- **Rejected because:** the failure was in the data that reached the model,
  not only in the instruction.


## 4. Decision

**The server composes the finding, and the model only comments on it.**

1. `src/lib/rum/assistantFocus.ts` selects the findings a question is about.
   A page named in the question dominates the ranking, then the metric, then
   the device, then the severity. A loose reference such as "the bird feeder
   review page" is matched by the significant words of the page slug. The
   worst row of every device and metric is always kept, so a broad question
   still gets the site wide picture. At most fourteen rows are kept and they
   are never dropped for size.
2. `src/lib/rum/deviceIssues.ts` derives the fix from the measurement. The
   TTFB guidance branches on the server share of the response, the origin cache
   hit rate and the connection time. The LCP guidance branches on the load
   delay, load duration and render delay split. The CLS and INP guidance carry
   their score and their dominant phase. Every finding ends with the
   remeasurement that verifies it.
3. The route composes the answer block from those rows, with the page, the
   element, the measurement and the fix, and streams it before the model has
   produced anything. It is free, it is deterministic, and it cannot be
   generic.
4. The model reply is held back until it can be checked. A reply that names no
   measured value and no element from the focused findings is dropped, and the
   customer is told that in the limitations. A page name alone is not enough,
   because the model can copy the page from the question without using the
   site evidence.
5. The Worker receives the focused rows as compact `SITE FINDINGS` lines, and
   the device fix strings are no longer sent to it, because the server has
   already applied them.

The evidence in the answer is therefore deterministic by construction, and the
grounding guard from ADR-0012 still applies to whatever the model adds.

## 5. Consequences

### Positive

- An answer about a page names that page, that device and that measurement.
  The reproduced generic reply became a finding that names the page, the
  6.94 s p75, the 6.21 s of server time inside it, the 0% origin cache hit
  rate, and the fix that follows from those numbers.
- The fix follows from the measurement rather than from a per-metric template.
- A generic reply can no longer reach the customer on its own, and the
  limitation says so when one is dropped.
- The facts payload is smaller, so the input tokens per answer fall.
- The answer that carries the evidence costs no generation tokens at all.

### Negative

- The answer is longer than the 450 character reply of ADR-0012, because it
  carries the measurement and the fix. The generated part stays short, but the
  visible answer is longer.
- The model commentary is no longer visible while it is being written, because
  it must be checked before it is shown. The measured finding is streamed
  first and immediately, so the customer still reads real content at once.
- The focus ranking is a heuristic. A page referred to in a way that shares no
  significant word with its slug falls back to the worst rows for each device
  and metric.
- The assistant can still name a plugin or a theme file only when the
  retained evidence names it. The `wp_backend_tests` table exists but nothing
  writes to it, and the server analysis route returns 410, so a plugin level
  or file level attribution is not available to the assistant today.

## 6. Verification

- `pnpm test` passes, including `tests/assistant-grounding.test.mjs`.
- `pnpm smoke:assistant` passes 60 of 60 checks against the deployed Worker.
- `scripts/cf-genericity-probe.mjs` reproduces the finding, the model reply
  and the answer the customer receives, against the deployed Worker.
- `npx tsc --noEmit` is clean and `npx next lint` reports no errors.
