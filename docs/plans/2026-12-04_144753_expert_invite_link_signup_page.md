> **Status:** 🟢 **COMPLETED**  
> **Last Updated:** 2026-12-09  
# Plan: Implement Expert Invite Link Signup Page

- **Status**: 🟢 COMPLETED
- **Created**: 2026-12-04 14:47:53 UTC
- **Updated**: 2026-12-09 21:14:00 UTC
- **Target Source Files**:
  - `src/app/(auth)/expert-invite/page.tsx` (or `src/app/expert-invite/page.tsx`, matching existing auth route group)
  - `src/app/api/admin/experts/invite/route.ts` (verify `redirectTo` option on `inviteUserByEmail`)

---

## Context

`POST /api/admin/experts/invite` calls `supabase.auth.admin.inviteUserByEmail(email, { data: { role: "expert" } })`, upserts `profiles` (`role: "expert"`), and upserts `experts_pool`. However, there is no dedicated expert invite signup page for the invited expert to land on, set their password/profile, and enter the expert dashboard.

## Objective Checklist

- [x] Check `src/app/api/admin/experts/invite/route.ts` and configure `redirectTo` to point to the new expert invite signup page URL.
- [x] Create the expert invite signup page (e.g., `src/app/(auth)/expert-invite/page.tsx`) that:
  - Exchanges/verifies the Supabase invite token/hash from the URL (`type=invite` / `token_hash` or session).
  - Prompts the expert to set their password (and optional display name).
  - Calls `supabase.auth.updateUser({ password })` and verifies `profiles.role === "expert"`.
  - Redirects the authenticated expert to `/dashboard` (or the expert workspace).
- [x] Handle invalid, expired, or already-used invite links with a clear error state and recovery link.

## Verification Gate

- Run `pnpm run lint` and `pnpm run build`.
- Test the invite flow end-to-end (admin sends invite -> expert opens link -> sets password -> lands on dashboard with `expert` role).
