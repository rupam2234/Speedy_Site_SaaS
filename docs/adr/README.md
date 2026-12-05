# Architecture Decision Records (ADRs) (`docs/adr/`)

This directory maintains immutable records of architectural and technical decisions made for **Speedy Site Saas**.

---

## 🗺️ Master Decision Log

| ADR # | Date | Title | Status | Chosen Option |
| :--- | :--- | :--- | :--- | :--- |
| **0001** | 2026-11-21 | [Initial System Architecture](0001-initial-architecture.md) | 🟢 Accepted | Standardized Modular Tiering |
| **0002** | 2026-11-21 | [Order-Scoped Communication Channels](0002-order-communication-channels.md) | 🟢 Accepted | Order-Scoped Dual-Channel Native Architecture |
| **0003** | 2026-11-23 | [Delayed Chat Email Notifications](0003-delayed-chat-email-notifications.md) | 🟢 Accepted | 15-Minute Grace Window with Supabase pg_cron Digest |
| **0004** | 2026-11-23 | [Compact RUM Telemetry and RAG Knowledge Model](0004-compact-rum-telemetry-and-rag-knowledge-model.md) | 🟢 Accepted | Canonical Pageview Facts, Bounded Evidence, and Derived RAG Documents |
| **0005** | 2026-11-24 | [Focused RUM Dashboard and Data Retirement](0005-focused-rum-dashboard-and-data-retirement.md) | 🟢 Accepted | Migrate Retained Readers, Then Retire Generic Surfaces and Legacy Projection |
| **0006** | 2026-11-25 | [Hot and Cold RUM History Retention](0006-hot-cold-rum-history-retention.md) | 🟢 Accepted | 7-Day Raw Hot Tier with Verified Daily Cold Snapshots |
| **0007** | 2026-11-25 | [Evidence-First Issue Diagnosis and Grounded Remediation](0007-evidence-first-issue-diagnosis-and-grounded-remediation.md) | 🟢 Accepted | Deterministic Issue Detection with Supabase Grounding and Auxiliary Cloudflare RAG |
| **0008** | 2026-11-26 | [Universal Device Issue Panels](0008-universal-device-issue-panels.md) | 🟢 Accepted | Per-Device Panels from One Authorized Reader with Deterministic Thresholds and Asset Marking |
| **0009** | 2026-11-26 | [Site-Wide RAG Performance Assistant](0009-site-wide-rag-performance-assistant.md) | 🟢 Accepted | Site-Scoped Assistant with Server-Derived Context and Multi-Layer Caching |
| **0010** | 2026-11-26 | [Device-Level LCP Verdict Reader](0010-device-level-lcp-verdict-reader.md) | 🟢 Accepted | Dedicated Device Rollup Reader Beside the Element Reader, Fail-Open |
| **0011** | 2026-11-26 | [Workers AI Generation Replaces Gemini](0011-workers-ai-generation-replaces-gemini.md) | 🟢 Accepted | Generation Inside the Issue Knowledge Worker on the Workers AI Binding, Google SDK Removed |
| **0012** | 2026-11-27 | [Streaming, Grounded, and Budgeted Assistant Answers](0012-streaming-grounded-and-budgeted-assistant.md) | 🟢 Accepted | Streamed Answer Delivery, a Short Deterministically Grounded Reply, and a Daily Generation Ceiling |
| **0013** | 2026-11-28 | [Question-Scoped Deterministic Assistant Findings](0013-question-scoped-deterministic-assistant-findings.md) | 🟢 Accepted | Server-Composed Measured Findings First, with the Model as a Checked Commentary |
| **0014** | 2026-12-04 | [Flatten `rum_history_new` Schema](0014-flatten-rum-history-new-schema.md) | ⚪ Superseded | Wide `PK (day, domain_name)` with `<device>_<metric>_<percentile>`, `<device>_samples`, and `<metric>_samples` (superseded by ADR-0015) |
| **0015** | 2026-12-04 | [Keep `rum_history_new` `jsonb` Schema with Typed App Interfaces](0015-keep-rum-history-new-jsonb-schema.md) | 🟢 Accepted | Keep existing `jsonb` columns on `rum_history_new` and type payloads in `dataTypes.ts` |

---

## 📖 ADR Operating Guidelines

1. **Why Over How**: ADRs preserve *why* a technology, framework, or architectural pattern was chosen over alternatives to prevent circular debates. Step-by-step implementation tasks belong in `docs/plans/`.
2. **Immutability**: Once an ADR is marked `Accepted`, its historical text is never edited. If the decision changes, author a new ADR that explicitly marks the earlier one as `Superseded`.
3. **Numbering**: Files are strictly four-digit sequential: `NNNN-short-slug.md`.
