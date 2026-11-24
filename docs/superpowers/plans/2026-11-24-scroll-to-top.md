# Route Scroll-to-Top Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ensure every client-side route change opens at the top of the page and never restores the previous scroll position.

**Architecture:** A focused client hook will observe `usePathname()` from the existing root `ConditionalLayout`. It disables native history scroll restoration, resets `window.scrollTo(0, 0)` after each pathname change, and preserves explicit hash-target navigation. The existing hook that persisted and restored old positions will be deleted.

**Tech Stack:** Next.js 14 App Router, React 18, TypeScript, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-24-scroll-to-top-design.md`

## Global Constraints

- Every route change must start at the top of the document.
- Previous scroll positions must never be saved or restored.
- The solution must cover public, partner, and administrative routes.
- Do not modify `app/api/chat/route.ts`.
- Do not introduce `useSearchParams()` into the root client layout.

## Review Focus

- Browser back/forward must not restore an old position.
- A normal client-side link navigation must end with `scrollY === 0`.
- A route containing a valid hash must still reach its hash target.
- A malformed or missing hash target must safely fall back to the top.
- A direct reload must not restore a previously cached position.

---

### Task 1: Global route scroll reset

**Files:**
- Create: `src/hooks/useScrollToTop.ts`
- Modify: `src/components/ConditionalLayout.tsx`
- Delete: `src/hooks/useScrollRestoration.ts`
- Create: `tests/scroll-to-top.spec.ts`

**Interfaces:**
- Consumes: `usePathname(): string` from `next/navigation` and browser `window.history.scrollRestoration`.
- Produces: `useScrollToTop(): void`, called once by `ConditionalLayout`.

- [ ] **Step 1: Add a Playwright regression test**

Create a Chromium-compatible test that opens a public page, scrolls down, performs a client-side navigation through an in-app link, waits for the new URL, and asserts `window.scrollY === 0`. Also assert that a route with a hash can still locate its target when the target exists.

- [ ] **Step 2: Run the focused test and verify the old behavior fails**

Run: `npx playwright test tests/scroll-to-top.spec.ts --project=chromium`

Expected: the route-navigation assertion fails while the old restoration hook retains the previous position.

- [ ] **Step 3: Implement `useScrollToTop()`**

The hook must:

1. call `usePathname()`;
2. set `window.history.scrollRestoration = "manual"` once on mount;
3. on every pathname change, immediately and on the next animation frame call `window.scrollTo(0, 0)` when there is no valid hash target;
4. when a valid hash target exists, call `target.scrollIntoView()` instead;
5. decode hash IDs defensively and fall back to the top for malformed hashes.

- [ ] **Step 4: Replace the restoration hook in `ConditionalLayout`**

Import `useScrollToTop` instead of `useScrollRestoration`, call it unconditionally before the public/private branch, and remove the old explanatory comment. The hook must remain active for `/private` and `/parceiro` routes as well as public routes.

- [ ] **Step 5: Delete the obsolete restoration hook**

Delete `src/hooks/useScrollRestoration.ts` and confirm no source file references `useScrollRestoration` or `useSearchParams` from the root scroll handling.

- [ ] **Step 6: Run the focused test and verify it passes**

Run: `npx playwright test tests/scroll-to-top.spec.ts --project=chromium`

Expected: PASS for route reset and hash navigation.

- [ ] **Step 7: Run static and production checks**

Run: `npx tsc --noEmit`

Expected: no TypeScript errors.

Run: `npx next build`

Expected: build completes successfully and the `/historico` prerender error is absent.

- [ ] **Step 8: Commit the implementation**

```bash
git add src/hooks/useScrollToTop.ts src/components/ConditionalLayout.tsx tests/scroll-to-top.spec.ts
git rm src/hooks/useScrollRestoration.ts
git commit -m "fix: reset scroll on route changes"
```
