# Runbook RB-01: Zero-Downtime Deployment & Automated Rollback

> **Severity / Scope:** P1 / Release  
> **Last Tested:** 2026-11-21  
> **Target Services:** Core Application Stack  

---

## 1. Trigger Conditions & Symptoms

Execute this procedure when:
- Production release deployment execution.
- Elevated 5xx error rate post-deployment (> 1%).

---

## 2. Immediate Diagnostic Checks

Run the following commands to assess system health:
```bash
curl -sS https://localhost/healthz || tail -n 50 logs/app.jsonl
```

---

## 3. Step-by-Step Remediation Procedure

1. **Step 1: Isolate Traffic / Enable Maintenance Mode**:
   ```bash
   systemctl pause-traffic || docker-compose stop edge-router
   ```
2. **Step 2: Execute Recovery Operation**:
   ```bash
   git checkout <stable-tag> && make deploy
   ```
3. **Step 3: Verification & Sanity Check**:
   ```bash
   pnpm run lint && curl -sS https://localhost/healthz
   ```

---

## 4. Rollback / Abort Plan

If remediation fails or metrics deteriorate:
```bash
make rollback-previous-release
```

---

## 5. Cloudflare Worker Deployments

The `issue-knowledge` Worker is deployed separately from the application. It owns
the RUM retrieval and the Workers AI generation.

### Deploy

```bash
cd cloudflare-workers/issue-knowledge
npx wrangler deploy --dry-run   # confirm the bundle and the four bindings
npx wrangler deploy              # record the printed Current Version ID
```

`wrangler deploy` does not accept `--message` or `--tag` in the pinned version.

### Verify

```bash
node scripts/issue-knowledge-smoke.mjs
```

The smoke test resolves a real paid site from Supabase, so no identifier is
hardcoded. It checks the 401, 405 and 400 responses, a live generation, the
answer cache, and the plugin analysis ordering. It exits non-zero on failure.

### Rollback

```bash
npx wrangler versions view <previous-version-id>
npx wrangler rollback <previous-version-id>
```

### Deployment history

| Version ID | Change |
| :--- | :--- |
| `d844b0f1` | Workers AI generation on the Worker, with the JSON mode answer path. Superseded: the JSON mode decoder truncated a multi step answer at its first newline and dropped the citations. |
| `a3a1d3fd-01fb-4e6d-9829-546f91168b39` | Delimited plain text answer path, with the citation allowlist ids listed in the prompt. |
| `64a31d1f-e296-4642-8a3c-9f59fbe393ca` | The permitted citation ids moved to the end of the prompt, next to the question, so the model cites the source it used. |
