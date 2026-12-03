# Plan: Question-Scoped Deterministic Assistant Findings

> **Status:** COMPLETED
> **Created:** 2026-11-28 14:10:33
> **Updated:** 2026-11-28 14:10:33
> **Related ADR:** [ADR-0013: Question-Scoped Deterministic Assistant Findings](../adr/0013-question-scoped-deterministic-assistant-findings.md)
> **Related ADRs:** ADR-0012, ADR-0009, ADR-0007, ADR-0008

---

## 1. Objective

Stop the assistant from answering with generic WordPress advice. An answer
about a page must name the page, the device, the metric, the measured value
and the element, and the fix must follow from the measurement.

## 2. Diagnosis

- [x] Reproduce the generic answer against the deployed Worker with
      `scripts/cf-genericity-probe.mjs`.
- [x] Confirm the row for the page named in the question is deleted by the
      facts bound: 98 rows in, 15 kept, the asked-about page not among them.
- [x] Confirm the generic reply passes the ADR-0012 grounding guard, because
      it contains no measurement.
- [x] Confirm the TTFB fix text is a fixed string per metric, shared by every
      row, and that the measured server, DNS, TCP and cache hit values were
      available but unused.

## 3. Implementation

- [x] Add `src/lib/rum/assistantFocus.ts` with the question scoped ranking,
      the compact finding line, the deterministic answer block, and the
      specificity check.
- [x] Match a named page exactly, by slug, by slug stem, and by the
      significant words of the slug for a loose reference.
- [x] Derive the TTFB fix from the server share of the response, the origin
      cache hit rate and the connection time.
- [x] Derive the LCP fix from the load delay, load duration and render delay
      split, and keep the element selector.
- [x] Derive the CLS and INP fixes from the score and the dominant phase.
- [x] Add the network RTT, the top network and the pageview count to the
      TTFB evidence.
- [x] Stream the deterministic finding first in
      `src/app/api/rum/assistant/route.ts`, hold the model reply until it can
      be checked, and drop a reply that names no measured value or element.
- [x] Send only the focused rows to the Worker, as `SITE FINDINGS` lines, and
      stop sending the device fix strings that the server has already applied.
- [x] Update the Worker system prompt so the model comments on the findings
      instead of repeating them.
- [x] Keep the findings out of the facts bound so a size limit cannot remove
      the row the customer asked about.

## 4. Verification

- [x] `pnpm test` passes, 163 of 163.
- [x] `npx tsc --noEmit` is clean.
- [x] `npx next lint` reports no errors.
- [x] `pnpm smoke:assistant` passes 60 of 60 checks against production.
- [x] `scripts/cf-genericity-probe.mjs` shows the answer naming the page,
      the 6.94 s p75, the 6.21 s of server time and the 0% cache hit rate.
- [x] The Worker is deployed with the new prompt and the new facts shape.

## 5. Open

- [ ] The app deployment still needs `ISSUE_KNOWLEDGE_WORKER_URL` and
      `ISSUE_KNOWLEDGE_SECRET` in Vercel, so the browser path is unverified
      end to end.
- [ ] Plugin level and file level attribution is not available. The
      `wp_backend_tests` table exists but nothing writes to it, and
      `POST /api/analysis/server` returns 410. The assistant can name an
      element selector, but not a theme file or a plugin, until the backend
      probe ingestion exists.
- [ ] The citation attribution rate on reference dependent questions was 75
      percent before this change and has not been remeasured.
