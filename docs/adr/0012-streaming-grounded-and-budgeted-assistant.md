# ADR-0012: Streaming, Grounded, and Budgeted Assistant Answers

> **Status:** Accepted
> **Date:** 2026-11-27
> **Decision-Makers:** Core Engineering Team
> **Supersedes:** None
> **Refines:** ADR-0011, ADR-0009

---

## 1. Context

ADR-0011 moved the assistant generation onto the Workers AI binding and left the
product with a known, small unit cost. The measurement settled the cost
question: a typical uncached answer was about 812 input tokens and 197 output
tokens, which is 10.21 neurons and $0.000112, and the account's measured peak was
660 neurons in a day, which is 6.6 percent of the daily free allocation.

Three problems remained, and none of them was price.

**The customer waited for the whole answer.** The route called the Worker, the
Worker called the model, and the route returned one JSON body after the
generation had finished. A measured uncached answer took 2,209 ms before the
first byte reached the browser, and the model generation was the bulk of that
wait, so the customer was staring at a spinner while the model worked.

**The answers were long and padded.** The system prompt asked for "at least 80
words" and for practical steps that explained what to verify after each step.
The model obeyed and produced roughly 900 characters, most of it restatement.
"Based on the provided data, it appears that..." was the opening of nearly every
answer. The length cost output tokens, and output tokens dominate both the
neuron bill and the wait, because output is priced at 34,868 neurons per
million against 4,119 for input.

**The rate limits bounded a user, not the account.** Thirty questions per site
per hour and one hundred and twenty per user per hour are real limits, but a
hundred users each inside their own limit still add up. Nothing capped the
total number of generations the account could start in a day, and nothing
stopped a free cached answer from consuming a customer's quota.

The product also has a standing requirement that the assistant never states a
measurement it cannot evidence. That requirement was carried entirely by the
prompt, and a prompt is the one part of the pipeline that cannot be verified
from the outside.

## 2. Decision Drivers

- The customer must see the first words of an answer in a fraction of a second, because a two second wait reads as a broken product.
- The answer must be shorter, not just faster, because output length is the dominant term in both the cost and the wait.
- An answer must not be able to introduce a measurement the authoritative facts do not contain, and that check must be deterministic rather than a matter of prompt wording.
- Total spend must have a ceiling that does not depend on the customer count, so the daily free allocation cannot be overrun by a traffic spike or a scraper.
- The cost is $0.000112 per answer. A per query credit ledger would add billing complexity, ledger reconciliation, partial refund handling and revenue risk to save a fraction of a cent, and it would imply a metered billing product that does not exist.

## 3. Considered Alternatives

### Alternative A: Keep buffering the whole answer

- **Pros:** No change to the route, the Worker, or the browser.
- **Cons:** The customer keeps waiting two seconds for the first word, and the wait stays proportional to the answer length.
- **Rejected because:** the latency is the complaint, and it is fixable at the source rather than by making the model smaller.

### Alternative B: Move to a smaller and faster model

- **Pros:** `@cf/meta/llama-3.2-1b-instruct` is materially cheaper and faster per token, and the whole reply would arrive sooner.
- **Cons:** A smaller model follows the delimited protocol less reliably and is more likely to invent a measurement, which is the opposite of what this change is for. It would trade the no bluff requirement for latency.
- **Rejected because:** the task is a bounded synthesis over supplied facts, so the extra capability of the 8B model buys grounding reliability. Streaming buys the latency without touching the model.

### Alternative C: Add a credit balance to the customer account

- **Pros:** The customer sees their own consumption, and the account can be billed per query if the price ever changes.
- **Cons:** At $0.000112 a query, one thousand answers cost about eleven cents, so the ledger would be tracking fractions of a cent per customer. It needs a balance, a grant path, a reset policy, a refund path, and a customer facing view, and every one of those is a place to lose money or to confuse a customer. It also creates a second authorization gate on a route that already has site authority and a live entitlement.
- **Rejected because:** the per user rate limits and the daily ceiling already bound the spend, and they do it without a ledger.

### Alternative D: Stream the answer, shorten it, ground it deterministically, and cap the day (Chosen)

- **Pros:** The first words arrive in about 600 ms instead of after the whole answer. A shorter answer is cheaper and faster at the same time. The grounding check is deterministic and testable. The daily ceiling bounds the account total.
- **Cons:** The answer route changes its response shape from JSON to Server-Sent Events. The Worker needs an incremental parser for the delimited reply. The grounding guard needs a tolerance rule so a rounded value is not reported as invented.

## 4. Decision Outcome

**Chosen Option: the Worker streams the model reply as Server-Sent Events, the route relays it and filters the citations at the end, the prompt asks for a short answer, a deterministic guard checks every measurement against the authoritative facts, and the route adds a daily generation ceiling on top of the existing per site and per user limits.**

### 4.1 Topology

```
Browser
  -> Next.js POST /api/rum/assistant            (text/event-stream response)
       authorization + entitlement
       Upstash answer cache, read before the limits
       site limit + user limit + daily ceiling
       Supabase authoritative facts
       -> Cloudflare Worker POST /answer  (stream: true)
            Workers AI embedding (cached)
            Vectorize query: tenant namespace + curated namespace
            Workers AI text generation, streamed
            incremental section parser, answer text relayed as it arrives
            citation allowlist + grounding guard
       -> delta frames, then one meta frame, then done
```

### 4.2 The streaming contract

The Worker returns `text/event-stream`. Three frame types are used, and the
frame name is the `event:` field of the Server-Sent Events frame:

```text
event: delta
data: {"text":"the next words of the answer"}

event: meta
data: {"citations":["issue:<uuid>"],"limitations":[],"matches":[...]}

event: done
data: {"cached":false}
```

A failure is reported as `event: error` with a `message`, and the stream is
closed. The route reads the Worker frames and writes its own frames to the
browser. The route frames are the same three, except that the `meta` frame
carries `sources` instead of `matches`, because the route is the component that
decides which sources the customer is shown.

The route applies the citation allowlist to the `meta` frame, which is the last
frame of the stream, so the answer text is never withheld and the citations are
still filtered at the boundary that owns them.

The Worker keeps the buffered JSON reply as the default, so `POST /answer`
without `stream: true` behaves exactly as it did under ADR-0011.

### 4.3 The measurement

The streaming behaviour was measured on the deployed Worker, not estimated. The
times are measured from the start of the request to the arrival of the first
answer words and to the arrival of the last frame.

| Path | First words | Whole reply | Answer length |
| :--- | :--- | :--- | :--- |
| Before this decision, buffered JSON | not available until the end | 2,209 ms | about 900 characters |
| After this decision, buffered JSON | not available until the end | 842 ms to 3,090 ms over 18 runs, median about 1,100 ms | 220 to 324 characters |
| After this decision, streamed | 581 ms to 767 ms | 902 ms to 1,000 ms | 220 to 324 characters |

The before figure is a single sample from the account usage script, which is
the same tool that produced the cost figures in section 4.4. The after figures
are a distribution over eighteen smoke runs, because the model path has a long
tail and a single sample is not a measurement of a latency.

These are Worker boundary measurements. The application route adds its own
authorization, entitlement, cache read, and context load on top of them, so the
browser sees the first words a little later than the figures above.

A direct probe of the Workers AI binding confirmed the underlying numbers. The
first chunk of a model response arrives in 38 ms to 522 ms, most often about
200 ms, and the total time is driven by the output length: 60 output tokens
finished in 293 ms, while 235 output tokens finished in 880 ms.

The same probe showed that prefix caching is not available on this model. The
`cached_tokens` field of the usage object was zero on every repeated request,
including repeated requests that shared a session affinity header, so the
assistant does not send one.

### 4.4 The concise prompt

The system prompt now states a length budget and forbids the padding that the
previous prompt invited:

- At most 3 sentences, or at most 4 numbered steps, and at most 450 characters in total.
- No preamble, no restating the question, no summary of the facts, and no closing paragraph.
- The model is told never to open with "Based on the provided data" or similar.
- If the facts do not answer the question, the model must say what is missing and must not substitute generic WordPress advice.
- The model must begin with the ANSWER label and end with the CITATIONS and LIMITATIONS labels, and it must cite every retrieved reference it used.
- The retrieved references are rendered as labelled blocks with the id in square brackets directly above the text, instead of as a JSON array, so the id to cite sits next to the material the model is drawing from.
- `max_tokens` is reduced from 1,200 to 320, so a reply that ignores the budget is cut off rather than billed.

The measured effect on the cost of one uncached answer, taken from the account
usage script before and after the prompt change:

| Measurement | Input tokens | Output tokens | Neurons | Cost |
| :--- | :--- | :--- | :--- | :--- |
| ADR-0011 prompt | 812 | 197 | 10.21 | $0.000112 |
| ADR-0012 prompt | 874 | 80 to 98 | 6.39 to 7.02 | $0.000070 to $0.000077 |

The prompt grew slightly, because the length rules, the anti padding rule, and
the labelled reference blocks are part of it, and the output halved. The net
cost is 31 percent lower.

### 4.5 The grounding guard

The prompt cannot be verified, so the Worker now checks the answer itself. Every
measurement in the answer that carries a unit, such as a millisecond value, a
percentage, or a pageview count, is compared against the measurements in the
authoritative facts.

The comparison is numeric rather than textual, so a rounded value is not
reported as invented. Seconds are converted to milliseconds, "63 percent" and
"63%" are the same measurement, and two values agree when they share a unit
and sit within one percent of each other. A fact that reads `p75_lcp_ms: 6278.5`
therefore matches an answer that says "6.28 s", because 6,280 ms is within one
percent of 6,278.5 ms.

Any measurement the facts do not contain is added to the limitations, so the
customer sees that the number was not confirmed by the evidence. A number that
carries no unit, such as a step number in a numbered list, is not a
measurement and is not checked.

### 4.6 The budget policy

- The answer cache is read before the rate limits and before the context load, so a cached answer costs nothing, consumes no quota, and skips the Supabase read.
- The site limit stays at 30 questions per hour.
- The user limit is reduced from 120 questions per hour to 60. One hundred and twenty was generous for an interactive chat and doubled the exposure of any single account.
- A new daily ceiling of 600 generations per account bounds the total. This is the control that per user limits cannot provide. Six hundred generations at the measured cost is about 4,200 neurons, which is well inside the 10,000 neuron daily free allocation, and it is roughly nine times the measured peak day.
- A request that exceeds the daily ceiling returns `503` with the error code `capacity_exceeded`, so the customer is told the assistant is at capacity rather than being told they have asked too many questions.

### 4.7 The rejected alternatives, recorded

The credit ledger in Alternative C and the smaller model in Alternative B are
not deferred, they are rejected. The prompt caching in section 4.3 is not
deferred either, it is unavailable on this model.

### 4.8 A reply that skips a label

The model sometimes omits the ANSWER label and starts straight with the answer.
The parser in ADR-0011 treated a reply with no ANSWER label as plain prose, so
the CITATIONS and LIMITATIONS sections that followed it were swallowed into the
answer text and the customer saw the raw labels on screen.

Both parsers now read a reply that skipped the ANSWER label from the first
label it does carry, so the answer stops at the CITATIONS label and the
citations and limitations are still extracted. The streamed parser applies the
same rule, and a reply that produced any section counts as structured, so it is
no longer reported as an answer without citations.

### 4.9 The measured citation behaviour

A citation is always valid. The allowlist in section 4.1 of ADR-0011 holds in
every run, and the grounding guard in section 4.5 covers the risk that
matters, which is a measurement that the evidence does not support.

Whether the model chooses to attribute a reference is a separate question, and
it was measured rather than assumed. `scripts/cf-citation-probe.mjs` runs a
question set against the deployed Worker and reports how often a retrieved
reference was cited. Over twenty four runs, fourteen cited a retrieved
reference. Seven of the questions in that set can be answered from the
authoritative facts alone, and a reply with no citation is correct for those,
so the rate on the questions that actually need a reference was twelve out of
sixteen, which is 75 percent.

The remaining quarter paraphrases a reference without naming it. The customer
then sees an answer with no source list, which is a presentation weakness
rather than a correctness defect, and the text itself is still drawn from the
approved references and is still checked against the site facts. Making the
attribution deterministic was considered and rejected, because a phrase overlap
test either misses paraphrases or attributes references that were not used, and
a false attribution is worse than a missing one.

## 5. Consequences and Trade-offs

### Positive

- The customer sees the first words in 581 ms to 767 ms at the Worker boundary, against 2,209 ms before, when the first byte did not arrive until the whole answer was done.
- One uncached answer costs about $0.00007 instead of $0.000112.
- The answer is about a third of the length and no longer opens with a restatement of the question.
- A measurement that the facts do not support is reported to the customer as unconfirmed, and the check is deterministic and covered by tests.
- The account has a daily ceiling, so the free allocation cannot be overrun by a traffic spike, a scraper, or a fleet of accounts.

### Negative and Mitigations

- **The answer route no longer returns JSON.** Mitigated by keeping the Worker's buffered reply as the default, by documenting the frame contract in the protocol document, and by the browser and route tests.
- **The Worker needs an incremental parser for the delimited reply.** The parser holds back the last twelve characters of the answer, because that tail could still become the citations label. Mitigated by the tests that cover a chunk carrying every label.
- **The grounding guard can report a rounding as invented.** Mitigated by the one percent tolerance and the unit normalisation, both covered by tests. A false positive is shown to the customer as an unconfirmed measurement, which is a softer failure than a real invention going unnoticed.
- **A daily ceiling can refuse a legitimate customer.** Mitigated by setting it at ten times the measured peak, and by the fact that the cache absorbs the repeat traffic that would otherwise consume the budget.
- **The stream is longer lived than the buffered reply.** A client that disconnects early leaves the generation running to completion in the Worker. Mitigated by the Worker's one hour answer cache, which stores the finished answer for the next request.
- **A reference is sometimes paraphrased without being cited.** Measured at 75 percent attribution on the questions that need a reference. Mitigated by the fact that the citation is never invalid when it is present, and that the grounding guard still checks the numbers. Accepted rather than mitigated, because a deterministic attribution would introduce false attributions.

## 6. Implementation and Verification Boundaries

The implementation sequence and verification gate belong in:

`docs/plans/2026-11-27_102823_streaming_assistant_and_cost_controls.md`

## 7. References

- Workers AI generation on the Worker binding: `docs/adr/0011-workers-ai-generation-replaces-gemini.md`
- Site-wide RAG performance assistant: `docs/adr/0009-site-wide-rag-performance-assistant.md`
- RUM issue API contract: `docs/protocols/rum-issue-api.md`
- Issue knowledge documents system: `docs/systems/issue-knowledge-documents.md`

- **Chosen because:** it makes the answer feel immediate, makes it cheaper and shorter at the same time, makes the no bluff requirement checkable rather than aspirational, and bounds the account spend, without adding a billing model to a product that does not have one.


