# Implementation Plan: Pro Tier and Paywall

**Branch**: `025-pro-paywall` | **Date**: 2026-11-19 | **Spec**: [spec.md](spec.md)

**Input**: Feature specification from `/specs/025-pro-paywall/spec.md`

## Summary

Levels 1–2 stay free; levels 3–9 need Pro. Pro is a server-side **entitlement** per account, fed by RevenueCat (Google Play yearly plan with a 7-day trial, monthly plan). The server refuses locked content (phrase check, hint, answer, audio and answer notes in the catalog), confirms a purchase right after it happens and again from RevenueCat's webhook, and records every store event once. The app gains a paywall, a "level 2 finished" screen, locked rows, a restore button, Pro-only Fixed mode (free learners are Adaptive only, ladder capped at the free level) a locked full "weak spots" report (the one-card version stays free) and five client events. The analytics page gains a payments section (funnel plus revenue). The payment library is a native module, so the app part ships with a new Play build; the server part ships first and is switched on by a setting only after that build is adopted. Details: [research.md](research.md), [data-model.md](data-model.md), [contracts/api.md](contracts/api.md), [quickstart.md](quickstart.md).

## Technical Context

**Language/Version**: TypeScript 5.x. Server: Node ≥ 20 ESM (Fastify 5, Drizzle 0.36, zod 3, `node:test` via tsx). App: Expo 57 / React Native 0.86 (Jest ts-jest, pure-logic only — memory `jest-pure-logic-runner`).

**Primary Dependencies**: new on the app: `react-native-purchases` (RevenueCat SDK, native; needs a dev-client/production rebuild, not OTA). New on the server: none — RevenueCat's REST API and webhook are called with the built-in `fetch`. Existing: Fastify, Drizzle/postgres.js, zod, expo-secure-store/key-value store.

**Storage**: Postgres (Neon) — new tables `entitlements`, `store_events`, `app_settings`; DDL applied at boot via `server/src/db/ddl.ts` like the other tables. On the device: a cached copy of the entitlement in the existing key-value store (display hint only, never authority).

**Testing**: server — `node:test` against the memory store and, when reachable, Postgres (store-contract pattern); pure rules (entitlement from a store event, gate decision, paywall policy) unit-tested; routes tested with Fastify `inject` and a fake RevenueCat client; webhook replay/forgery tests. App — pure `.ts` only (paywall policy, entitlement cache, billing wrapper over an injected SDK, price formatting); screens are verified by hand on a device with a licence tester.

**Target Platform**: Vercel serverless (server); Android app via a new Play build (AAB), then OTA for later JS-only fixes. iOS: out of scope.

**Project Type**: mobile app + API (existing `src/`, `app/`, `server/`).

**Performance Goals**: entitlement lookup < 50 ms p95 (one indexed read, per request); `POST /api/entitlement/refresh` < 2 s p95 including one RevenueCat call (timeout 4 s, then fall back to the webhook); paywall opens < 300 ms from a cached offering; the catalog stays ≤ 30 KB and < 200 ms; no change to the phrase-check budget (p95 < 400 ms) — the gate adds one cached lookup.

**Constraints**: the server decides; a forged or edited device never unlocks anything (SC-003); webhook and refresh are idempotent; old app builds must keep working until the new one is adopted (enforcement is a setting, see Rollout); free levels work offline; no card or payment detail ever touches our server (Play and RevenueCat hold it).

**Scale/Scope**: beta to early-public scale (hundreds to low thousands of learners); store events ≈ a few per paying learner per year.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Status | How the plan satisfies it |
|---|---|---|
| I. Code Quality | Pass | One module decides access on the server (`server/src/billing/access.ts`) and is used by every route; one pure paywall policy on the app. New code follows the existing store-contract and route patterns. Lint/format gates unchanged. |
| II. Test-First | Pass | Every task group starts with failing tests: entitlement rules, gate (forged request tests for SC-003), webhook idempotency and auth, merge of guest to account, catalog per entitlement, paywall policy, event names. |
| III. UX Consistency | Pass with one declared risk | Paywall and finish screen reuse Nocturne tokens/components; errors say what happened and what to do (no connection, payment failed, store unavailable); accessibility per spec 004 (FR-017). Risk: the "level 2 finished" trigger is a new concept (see Decisions D1) — flagged for owner review. |
| IV. Performance | Pass | Targets declared above; the lookup is cached per request; the RevenueCat call is bounded by a timeout and never blocks content already allowed. |

**Complexity Tracking**: one justified addition — RevenueCat (a third-party service plus a native SDK). Alternative rejected: Play Billing directly, which would need our own receipt verification, Play real-time developer notifications over Pub/Sub, acknowledgement, grace/pause handling and restore across accounts. RevenueCat is free below $2.5k monthly revenue and was chosen by the owner.

Post-design re-check: still pass; no new violations.

## Decisions for the owner (defaults used in this plan)

- **D1 — what "finished level 2" means.** The app has no level unlock: every tune can be played at any time, and practice follows an adaptive difficulty level. Default: a free learner is "finished" when the adaptive ladder would move them from difficulty level 2 to 3 (three flawless first attempts in a row; that is how the app already says "you are ready for the next level"); the ladder is capped at the free level for free learners and the finish screen opens instead of the level-up. **Confirmed by the owner 2026-11-19.** Alternative: every melody of level 2 passed (11 tunes) — stricter, slower to reach the paywall.
- **D2 — current beta testers.** (Confirmed 2026-11-19.) They have all 9 levels today. Default: grant owner-Pro to every account that exists at release (reason `beta`), revoked by the owner later. Alternative: let them hit the paywall like everyone.
- **D3 — enforcement switch.** (Confirmed 2026-11-19.) The server ships with `paywall_enforced = false` and is switched on after the new Play build reaches the testers. Until then everyone behaves as Pro.

## Project Structure

### Documentation (this feature)

```text
specs/025-pro-paywall/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   └── api.md
├── checklists/requirements.md
└── tasks.md             # /speckit-tasks
```

### Source Code (repository root)

```text
server/src/
├── billing/
│   ├── access.ts            # canPlay(tune level, entitlement, settings) — the one gate
│   ├── entitlement.ts       # pure: fold a store event / owner grant into an entitlement
│   ├── store.ts             # EntitlementStore + StoreEventStore interfaces
│   ├── memoryStore.ts       # tests
│   ├── pgStore.ts
│   ├── revenuecat.ts        # REST client: GET subscriber (injected fetch), webhook event parser
│   └── settings.ts          # app_settings reader (free_max_level, paywall_enforced), 60 s cache
├── routes/
│   ├── entitlement.ts       # GET /api/entitlement, POST /api/entitlement/refresh
│   ├── revenuecatWebhook.ts # POST /api/billing/revenuecat
│   ├── adminBilling.ts      # grant / revoke Pro with a reason
│   ├── phrase.ts            # + gate on check / hint / answer
│   ├── melodies.ts          # + entitlement-aware catalog
│   └── events.ts            # + new event names
├── progress/mergeAnonymous.ts   # + move the entitlement to the account
├── analytics/               # + payments section (funnel + revenue)
└── db/{schema,ddl}.ts       # + 3 tables

src/
├── services/billing/
│   ├── client.ts            # wraps react-native-purchases behind an interface (injectable)
│   ├── offering.ts          # pure: offering → paywall view model (prices, saving, trial text)
│   └── entitlementCache.ts  # key-value copy for display
├── lib/paywallPolicy.ts     # pure: when to show the paywall, once-only memory
├── lib/insights.ts          # + per-kind weekly trend, full list of kinds (pure, tested)
├── services/melody/catalog.ts   # tunesForInterval(kind, attempts, maxLevel): free learners get free-level picks only
├── features/pro/usePro.ts   # entitlement + purchase/restore actions for screens
├── services/logging/eventLog.ts   # + 5 event names
├── services/tunes/{catalog,library}.ts  # locked tunes: no audio, no prefetch
├── features/difficulty/adapt.ts   # + cap at free level; effective mode = adaptive unless Pro
└── components/paywall/{PaywallSheet,LevelFinished}.tsx
app/
├── progress.tsx             # full report for Pro, locked block for free
├── paywall.tsx              # modal route
├── level-finished.tsx
├── melodies.tsx             # locked rows
└── settings.tsx             # Fixed switch + level picker locked for free; Pro status, Restore purchases, Manage subscription

tests/ and server/src/**/*.test.ts  # next to the code, per the existing layout
```

**Structure Decision**: extend the existing `server/` and `src/` as above; no new package. Pure rules live in `.ts` files so both sides can be tested without a device.

## Rollout (see also quickstart.md)

1. **Server first**: deploy tables, routes, webhook, new event names, analytics section with `paywall_enforced = false`. Nothing changes for current app builds.
2. **Accounts**: configure RevenueCat and the Play products (owner); run the beta grant (D2).
3. **App**: native build with the SDK and the UI; internal/closed test with licence testers: each plan, restore, reinstall.
4. **Switch on**: set `paywall_enforced = true` once the new build is adopted; watch the payments section.
5. **After**: compare a 3-day trial against the 7-day one, and a lifetime price through RevenueCat Experiments (separate work).
