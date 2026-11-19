---

description: "Task list for spec 025 — Pro tier and paywall"
---

# Tasks: Pro Tier and Paywall

**Input**: `specs/025-pro-paywall/` — plan.md, spec.md, research.md, data-model.md, contracts/api.md, quickstart.md

**Tests**: REQUIRED (constitution Principle II): every group starts with failing tests, then the implementation. Server tests: `cd server && npm test`; app logic tests: `npm test` at the root (pure `.ts` only, no component tests — memory `jest-pure-logic-runner`). Use the nvm Node v24.15.0 on the PATH (memory `node-version-for-tests`). Screens are verified by hand with a Play licence tester (quickstart.md §5).

**Organization**: by user story. US1–US4 are all P1 and **together** are the first release (nothing can be charged until all four exist); US5 (owner analytics) is P2 but its server half is wired in US3; US6 (weak spots report) is P2 and may ship in a later build. Terms: *difficulty level* (1–9, the adaptive ladder) is not the XP *rank* title.

**Rollout (plan D3)**: the server half ships first with `paywall_enforced = false`; the native build follows; the switch is turned on last (Phase 9).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: parallelizable (different files, no unfinished dependency)
- **[OWNER]**: a step only the owner can do (accounts, consoles); the build cannot be fully tested without it

---

## Phase 1: Setup

- [x] T001 Add `src/billing/*.test.ts` to the `test` script glob in `server/package.json` and create the `server/src/billing/` directory (its files are added by the tasks below)
- [ ] T002 [P] Add `react-native-purchases` to `package.json` (the version Expo 57 / RN 0.86 supports — check its changelog first), run `npm install`, and confirm `android/app/src/main/AndroidManifest.xml` (or the prebuild output) gains `com.android.vending.BILLING`; if prebuild is needed, document the exact command in `docs/play-console.md`
- [ ] T003 [P] Add env names to the docs and config: `REVENUECAT_WEBHOOK_AUTH`, `REVENUECAT_SECRET_KEY` (server `.env.example` / Vercel) and `EXPO_PUBLIC_REVENUECAT_ANDROID_KEY` in the `preview` and `production` `env` blocks of `eas.json` (value from RevenueCat's Android public SDK key; placeholder text until the owner supplies it)
- [ ] T004 [OWNER] Play Console: ensure the merchant profile is set up; create one subscription with two base plans — `yearly` (P1Y, €39.99, with a 7-day free-trial offer for new subscribers) and `monthly` (P1M, €4.99, no offer); base currency EUR. Play needs a build with the BILLING permission uploaded first (research R7), so do this after T002's build is in a track
- [ ] T005 [OWNER] RevenueCat: create the project and the Android app (package name from `app.config.ts`), add the Google Play service credentials, import the products, create entitlement `pro` and offering `default` (`$rc_annual`, `$rc_monthly`), configure the webhook to `https://<api>/api/billing/revenuecat` with an `Authorization` header equal to `REVENUECAT_WEBHOOK_AUTH`; add Play licence testers

---

## Phase 2: Foundational (server tables, pure rules, gate, event names; block every story)

- [x] T006 [P] Add the DDL for `entitlements`, `store_events`, `app_settings` in `server/src/db/ddl.ts` and mirror them in `server/src/db/schema.ts` exactly as in data-model.md (idempotent `create table if not exists`)
- [x] T007 [P] Write failing tests for the pure entitlement rules in `server/src/billing/entitlement.test.ts`: trial → active on first payment; renewal extends `expires_at`; cancellation keeps Pro until `expires_at` with `will_renew = false`; billing issue → `grace`; expiration and refund → `expired`; an older event never overwrites a newer state; an owner grant applies only when no active store row; `isPro` is true for trial/active/grace until `expires_at` and for an owner grant with no end
- [x] T008 Implement `server/src/billing/entitlement.ts` (`Entitlement`, `StoreEvent` types, `foldStoreEvent`, `entitlementFromSubscriber`, `isPro`) to pass T007; types are shared by stores, routes and tests
- [x] T009 [P] Write failing store-contract tests in `server/src/billing/store.contract.ts` (get/put entitlement by user, list store events by period, insert-event-once by `event_id` returns false on a repeat, move entitlement and events between users, `app_settings` get/set) and wire them to a memory store test `server/src/billing/memoryStore.test.ts` and a Postgres test `server/src/billing/pgStore.test.ts` (runs when the database is reachable, like the other pg store tests)
- [x] T010 Implement `server/src/billing/store.ts` (interfaces), `server/src/billing/memoryStore.ts` and `server/src/billing/pgStore.ts` to pass T009
- [x] T011 [P] Write failing tests in `server/src/billing/settings.test.ts`: defaults (`free_max_level = 2`, `paywall_enforced = false`), values read from the store, a 60-second cache that refreshes after expiry, `free_max_level` below `LOCAL_ANSWER_MAX_LEVEL` is rejected on write (research R13); implement `server/src/billing/settings.ts`
- [x] T012 [P] Write failing tests in `server/src/billing/access.test.ts`: not enforced → everything allowed; enforced + free + level ≤ free max → allowed; enforced + free + higher level → refused with `{ level, free_max_level }`; Pro → allowed; entitlement lookup throws → allowed (fail-open) and the error is reported; implement `server/src/billing/access.ts` (`canPlay`, `learnerAccess(userId, deps)`)
- [x] T013 Add the five names (`paywall_shown`, `paywall_dismissed`, `plan_selected`, `purchase_started`, `purchase_failed`) to `EVENT_NAMES` in `server/src/routes/events.ts` with a test in `server/src/routes/events.test.ts` that each is accepted and that props `reason`, `plan`, `why` pass the small-scalar rule (FR-015: **deploy the server before any app sends them**)
- [ ] T014 [P] Add the same five names to `AppEventName` in `src/services/logging/eventLog.ts` with a type-level/unit test in `tests/unit/logging/` that keeps the client list a subset of the server list

**Checkpoint**: `cd server && npm test` green for `src/billing` and events; nothing behaves differently yet (`paywall_enforced = false`).

---

## Phase 3: User Story 1 — Levels 1–2 free, Pro unlocks the rest (P1) 🎯 first half of the MVP

**Goal**: the server tells free from Pro and refuses locked content; the app shows locked content and keeps free learners in adaptive mode within the free levels.

**Independent Test**: on a fresh free account (enforced on in a test) play levels 1–2 freely; level 3 requests are refused and shown locked; mark the same account Pro and they open.

### Tests first

- [x] T015 [P] [US1] Write failing route tests in `server/src/routes/phrase.test.ts` (extend): with enforcement on, a free account's phrase check, hint and answer for a level-3 tune each return `403 { error: "locked", level, free_max_level }` and write nothing to the ledger or `phrase_events`; the same for level 1–2 pass; Pro passes; enforcement off passes everything (SC-003 forged-request test)
- [x] T016 [P] [US1] Write failing tests in `server/src/routes/melodies.test.ts` (extend) and `server/src/tunes/catalog.test.ts`: for a free learner (or no token) while enforced, tunes above the free level have `locked: true`, `audio_url: null`, `audio_sha256: null`, `audio_bytes: 0`, no `answer`; the ETag differs between free and Pro and a free `If-None-Match` never gets `304` for a Pro response; with enforcement off the response is as before plus `free_max_level` and `enforced`
- [x] T017 [P] [US1] Write failing tests in `server/src/routes/entitlement.test.ts` for `GET /api/entitlement` (shape from contracts/api.md for none / trial / active / owner grant; 401 without a session)
- [ ] T018 [P] [US1] Write failing pure tests in `tests/unit/difficulty/freeCap.test.ts`: `effectiveMode(settings, isPro)` is `adaptive` for a free learner whatever is saved; the free ladder never goes above the free max level; `ladderBlocked(settings, outcome, freeMax)` is true exactly when a free learner's 3rd flawless first attempt in a row at the free max level would raise the level (D1), false for Pro and below the cap; saved fixed/adaptive levels are never changed by the cap
- [ ] T019 [P] [US1] Write failing tests in `tests/unit/melody/catalogLocks.test.ts` for `tunesForInterval(kind, attempts, maxLevel)` (picks respect `maxLevel`, any level when `maxLevel` is undefined) and for parsing `locked` / null `audio_url` in `src/services/tunes/catalog.ts` (a locked tune is kept in the list but flagged, never queued for download); plus `tests/unit/tunes/cachePlan.test.ts` extension: locked tunes are skipped by `prefetchOrder`

### Server

- [x] T020 [US1] Wire `learnerAccess` into `POST /api/progress/phrase`, `POST /api/phrase/hint` and `POST /api/phrase/answer` in `server/src/routes/phrase.ts` (each already loads the tune; refuse with `403 locked` before any write)
- [x] T021 [US1] Make `GET /api/melodies` entitlement-aware in `server/src/routes/melodies.ts` and `server/src/tunes/catalog.ts` (`buildCatalog(all, view)` with `view = { pro, freeMax, enforced }`; the ETag hashes the view; optional bearer parsing reuses `parseBearer` / `hashToken`)
- [x] T022 [US1] Implement `GET /api/entitlement` in `server/src/routes/entitlement.ts` and register it in `server/src/app.ts` (`BuildOptions` gains `billing` for tests: memory stores, fixed settings)

### App

- [ ] T023 [P] [US1] Implement `src/services/billing/entitlementCache.ts` (key-value copy `pro:cache` of `GET /api/entitlement`: read, write, treat as stale after 24 h, never authority) with tests in `tests/unit/billing/entitlementCache.test.ts`
- [ ] T024 [US1] Implement `src/features/pro/usePro.ts`: loads the cache, refreshes from `GET /api/entitlement` on launch and on foreground, exposes `{ isPro, enforced, freeMaxLevel, status, expiresAt, refresh }`; while `enforced` is false everything reads as Pro (D3)
- [ ] T025 [P] [US1] Implement the pure rules from T018 in `src/features/difficulty/adapt.ts` (`effectiveMode`, `ladderBlocked`, cap in `applyAttempt` callers) and use them in `app/practice.tsx` so a free learner is never served a tune above the free level
- [ ] T026 [P] [US1] Parse `locked`, null audio fields, `free_max_level` and `enforced` in `src/services/tunes/catalog.ts` and `src/services/tunes/types.ts`; skip locked tunes in `src/services/tunes/cachePlan.ts` / `library.ts` prefetch
- [ ] T027 [P] [US1] Make `tunesForInterval` in `src/services/melody/catalog.ts` accept `maxLevel` and pass it from `app/progress.tsx` (free learners: the free max level; FR-021)
- [ ] T028 [US1] Show locked tunes and levels in `app/melodies.tsx` (lock icon, accessible label "locked, needs Pro", not playable; tapping does nothing yet — the paywall opens in US2)
- [ ] T029 [US1] In `app/settings.tsx` show the Fixed switch and the manual level picker locked for free learners (FR-019), keep the effective mode Adaptive, never overwrite the saved fixed level; tapping does nothing yet (US2 wires the paywall)
- [ ] T030 [US1] Handle `403 locked` in the phrase/hint/answer client calls (`src/services/rewards/client.ts`): no retry, no queueing, a plain "this melody needs Pro" state instead of an error toast

**Checkpoint**: tests green; with `paywall_enforced = true` on a test server a free account gets exactly levels 1–2 and adaptive mode; Pro (set in the store) gets everything.

---

## Phase 4: User Story 2 — The paywall appears after level 2, never before (P1)

**Goal**: the "level 2 finished" screen and the paywall modal, shown at the right moments only.

**Independent Test**: fresh install, play levels 1–2 with no prompt; finish level 2 → finish screen + paywall once; tap a locked level/melody/Fixed → paywall again; close in one tap.

### Tests first

- [ ] T031 [P] [US2] Write failing tests in `tests/unit/lib/paywallPolicy.test.ts`: never at entry or onboarding; `level_finished` allowed exactly once (memory in `paywall:seen`); locked taps (`locked_level`, `locked_melody`, `fixed_mode`, later `weak_spots`) always allowed; nothing for Pro or while not enforced; a closed paywall does not return by itself
- [ ] T032 [P] [US2] Write failing tests in `tests/unit/billing/offering.test.ts`: the view model from a store offering — yearly first and default, monthly equivalent of the yearly price, saving percentage against 12 × monthly, trial text only when the yearly product has a 7-day intro offer and it is available, the price that applies after the trial, prices formatted in the store's currency string as given

### Implementation

- [ ] T033 [US2] Implement `src/lib/paywallPolicy.ts` (T031) and the `paywall:seen` memory helpers in the key-value store
- [ ] T034 [US2] Implement `src/services/billing/offering.ts` (T032): a pure mapper from the SDK's offering object (typed locally, not importing the SDK) to the paywall view model
- [ ] T035 [US2] Create `src/components/paywall/PaywallSheet.tsx` and the modal route `app/paywall.tsx` (Nocturne tokens from `src/theme/nocturne.ts`; what Pro gives — levels 3–9, Fixed mode, and the weak-spots report only once it exists; yearly selected by default with the 7-day trial line and price after it; monthly second; "Restore purchases"; one-tap close; reason line such as "Level 3 is part of Pro"; accessibility labels and large-text layout per spec 004; Play subscription disclosure text per FR-018). Plans do nothing yet — US3 connects purchase
- [ ] T036 [US2] Create `src/components/paywall/LevelFinished.tsx` and route `app/level-finished.tsx` (what the learner achieved: melodies passed, XP rank; one primary action "See Pro", one secondary "Keep practising levels 1–2"); show it from `app/practice.tsx` when `ladderBlocked` fires (D1) and mark it seen
- [ ] T037 [US2] Wire the paywall to the locked taps: locked rows in `app/melodies.tsx` (reason `locked_melody` or `locked_level`), the locked Fixed switch/picker in `app/settings.tsx` (`fixed_mode`), the "this melody needs Pro" state from T030
- [ ] T038 [US2] Send `paywall_shown` (prop `reason`) when the paywall mounts and `paywall_dismissed` (prop `reason`) on close, once per occurrence, through `track` in `src/features/analytics/tracker.ts`; test the once-only logic as a pure helper in `tests/unit/logging/paywallEvents.test.ts`
- [ ] T039 [US2] Hand-check on a device: first run → no paywall anywhere in levels 1–2 (SC-001); finish screen shows once; locked taps show the paywall; close returns to the same place (quickstart §5 steps 1–2)

**Checkpoint**: the paywall can be seen and closed in every case of FR-005, with events recorded; no purchase yet.

---

## Phase 5: User Story 3 — Buy a trial, yearly or monthly plan (P1) — completes the MVP with US4

**Goal**: purchase through Google Play via RevenueCat; Pro unlocks within seconds, confirmed by the server.

**Independent Test**: licence tester buys each plan; Pro is active at once and locked content opens; a failed/cancelled payment leaves the learner free.

### Tests first

- [x] T040 [P] [US3] Write failing tests in `server/src/billing/revenuecat.test.ts`: parse the webhook envelope into a `StoreEvent` for each mapped type (initial purchase with `period_type` TRIAL → `trial_started`, initial purchase → `purchase`, renewal, cancellation, billing issue, expiration, product change, transfer, refund via cancellation reason, unknown → `other`); reject malformed bodies; `entitlementFromSubscriber` maps a REST subscriber answer to an entitlement; `fetchSubscriber` uses an injected `fetch`, sends the secret key, times out at 4 s. **Verify every field name against RevenueCat's live docs first** and record the sources in the test file header
- [x] T041 [P] [US3] Write failing route tests in `server/src/routes/revenuecatWebhook.test.ts`: wrong or missing `Authorization` → 401 (constant-time compare); a valid event stores one `store_events` row and updates the entitlement; the same `event.id` again → `200 { duplicate: true }` and nothing changes; an unknown `app_user_id` is stored with `user_id: null` and grants nothing; an out-of-order older event does not overwrite a newer entitlement
- [x] T042 [P] [US3] Write failing route tests in `server/src/routes/entitlement.test.ts` (extend) for `POST /api/entitlement/refresh`: fake RevenueCat answers set the entitlement and return the same body as GET; a RevenueCat failure → `502 store_failed` and the old state is kept; rate limit 10 per minute per account
- [ ] T043 [P] [US3] Write failing tests in `tests/unit/billing/purchaseFlow.test.ts` over a fake `BillingClient`: purchase success → refresh → Pro; user-cancelled → `purchase_failed` with `why: cancelled` and no refresh; offline → `why: offline`, nothing charged; store unavailable → `why: store_unavailable`; purchase done but refresh fails → state `pending` and a retry on the next foreground/launch (spec scenario 3.6); restore → refresh

### Server

- [x] T044 [US3] Implement `server/src/billing/revenuecat.ts` (T040): webhook parser, `fetchSubscriber`, mapping tables
- [x] T045 [US3] Implement `server/src/routes/revenuecatWebhook.ts` (T041) and register it in `server/src/app.ts`; its auth uses `crypto.timingSafeEqual`; an event is inserted once, then folded with `foldStoreEvent`
- [x] T046 [US3] Implement `POST /api/entitlement/refresh` in `server/src/routes/entitlement.ts` (T042) using `fetchSubscriber` + `entitlementFromSubscriber`, writing the same store as the webhook; add the rate limit with the existing limiter pattern in `server/src/auth/limits.ts`

### App

- [ ] T047 [P] [US3] Implement `src/services/billing/client.ts`: the `BillingClient` interface (`configure`, `logIn`, `getOffering`, `purchase(packageId)`, `restore`) and `src/services/billing/purchases.ts`, the thin `react-native-purchases` implementation (reads `EXPO_PUBLIC_REVENUECAT_ANDROID_KEY`; maps SDK errors to `cancelled | failed | offline | store_unavailable`); the SDK is only imported in `purchases.ts`
- [ ] T048 [US3] Implement the flow from T043 in `src/services/billing/purchaseFlow.ts` and expose `purchase(plan)`, `restore()`, `pending` through `src/features/pro/usePro.ts`; retry a pending purchase on launch and foreground
- [ ] T049 [US3] Connect `PaywallSheet.tsx`: selecting a plan sends `plan_selected` (prop `plan`), the buy button sends `purchase_started` (prop `plan`), failures send `purchase_failed` (props `plan`, `why`) and show an actionable message in the existing error style ("Payment was cancelled — nothing was charged. Try again." / "No connection — try again online."); success closes the sheet and Pro opens without a restart (FR-008)
- [ ] T050 [US3] Hand-check with a licence tester on an internal-track build: yearly with trial (entitlement `trial`), yearly again on a second tester that already had a trial (no trial text), monthly, a cancelled payment, airplane mode (quickstart §5 steps 3–4, 8; SC-002)

**Checkpoint**: a purchase unlocks Pro in seconds; the server and the webhook agree; nothing is charged on failure.

---

## Phase 6: User Story 4 — Pro survives reinstall, sign-in and a new phone (P1)

**Goal**: Pro belongs to the account; a guest purchase moves to the account at sign-in; restore works; refunds end Pro; the owner can grant and revoke Pro.

**Independent Test**: buy as a guest, sign in, reinstall, restore on a second phone; edit local data and confirm nothing unlocks.

### Tests first

- [ ] T051 [P] [US4] Write failing tests in `server/src/progress/mergeAnonymous.test.ts` (extend): the guest's entitlement moves to the account when the account has none; when both exist the later `expires_at` wins; the guest's `store_events` are re-pointed to the account; nothing moves when there is no guest entitlement
- [ ] T052 [P] [US4] Write failing tests in `server/src/routes/adminBilling.test.ts`: grant by `user_id` or `email` with a reason creates an `owner` entitlement (optional `until`); revoke ends it and keeps the reason; `grant-beta` grants every account created before a given date that has an email or at least one phrase check, once (a repeat changes nothing); settings update for `free_max_level` / `paywall_enforced` (rejects a level below `LOCAL_ANSWER_MAX_LEVEL`); all need the admin basic auth and the same-origin check as `adminRecompute`
- [ ] T053 [P] [US4] Write failing tests in `tests/unit/billing/identity.test.ts`: the billing client is logged in with the server user id after a session exists and again after sign-in or sign-out; no purchase is offered while there is no user id; a restore after a new login refreshes the entitlement

### Implementation

- [ ] T054 [US4] Move the entitlement and store events in `server/src/progress/mergeAnonymous.ts` (T051) through new store methods from T010
- [ ] T055 [US4] Implement `server/src/routes/adminBilling.ts` (T052) and register it in `server/src/app.ts`; add a short owner-facing form to `server/src/admin/indexPage.ts` linking to it (grant, revoke, settings)
- [ ] T056 [US4] Implement `src/features/pro/billingIdentity.ts` (T053): call `logIn(userId)` after the anonymous session and after every sign-in/out, wired where the session is established in `src/features/auth/useAuth.ts` / `src/services/auth/session.ts`
- [ ] T057 [US4] Add the "Restore purchases" row, the Pro status line (plan, renewal or end date) and "Manage subscription" (opens Google Play's subscriptions page) to `app/settings.tsx` (FR-010)
- [ ] T058 [US4] On a lapse (entitlement went from Pro to free): return to Adaptive mode via `effectiveMode`, keep the saved levels, show locked rows again, leave cached audio; add a pure test for the transition to `tests/unit/difficulty/freeCap.test.ts`
- [ ] T059 [US4] Add a refund/expiry webhook test case to `server/src/routes/revenuecatWebhook.test.ts` (refund → `expired`, XP/rank/history untouched, levels 1–2 still allowed)
- [ ] T060 [US4] Hand-check (quickstart §5 steps 5–6): buy as a guest, sign in, reinstall, restore on a second phone, edit local data to say Pro and confirm the server still answers `403 locked` (SC-003, SC-004)

**Checkpoint**: US1–US4 are the sellable product; the first release is ready for the rollout in Phase 9.

---

## Phase 7: User Story 5 — The owner sees the paywall and revenue funnel (P2)

**Goal**: a Payments section on `/admin/analytics`.

**Independent Test**: go through the paywall on a test account; each step shows once within 5 minutes and re-sending a webhook event adds nothing.

- [ ] T061 [P] [US5] Write failing tests in `server/src/analytics/payments.test.ts` for a pure `paymentsReport(events, storeEvents, period)`: devices per paywall reason (shown / dismissed), plan chosen, purchase started, failed; store events by type and plan; rates between steps; trial→paid conversion counted only over trials older than 7 days; revenue (USD, purchases and renewals minus refunds) by plan; owner grants excluded from every rate
- [ ] T062 [US5] Implement `server/src/analytics/payments.ts` (T061) and the Postgres reads in `server/src/analytics/report.ts` (distinct devices per paywall event from `app_events`; rows from `store_events`)
- [ ] T063 [US5] Render the Payments section in `server/src/analytics/page.ts` (same period control as the page; counts, rates, revenue; empty state "no paywall events yet"), with a rendering test in `server/src/analytics/page.test.ts`
- [ ] T064 [US5] Hand-check (quickstart §6, SC-006): each step appears once within 5 minutes and a repeated webhook event leaves the numbers unchanged

---

## Phase 8: User Story 6 — Weak spots: the full ear report (P2, may ship after the paywall)

**Goal**: the free one-card insight stays; Pro adds the full report (spec US6, FR-020–022).

**Independent Test**: free sees one card and a locked report that opens the paywall (`weak_spots`); Pro sees every kind of move with enough tries, a weekly trend and picks from all levels.

- [ ] T065 [P] [US6] Write failing tests in `tests/unit/lib/insights.test.ts` (extend): `intervalReport(attempts, melodies, now)` returns every kind with at least `MIN_TRIES` and "not enough yet" for the rest, marks kinds below `STRONG_PCT` as weak, and returns the hit rate for this week against each of the previous weeks per kind
- [ ] T066 [US6] Implement `intervalReport` in `src/lib/insights.ts` (T065), reusing `noteEvents` and `intervalStats`
- [ ] T067 [US6] In `app/progress.tsx` show the full report for Pro (all kinds, weak ones marked, weekly trend, practice list per weak kind from all levels using `tunesForInterval` without `maxLevel`) and a locked block with one line about what it shows for free learners that opens the paywall with reason `weak_spots`; keep the existing one-card block for everyone
- [ ] T068 [US6] Add the report line to the paywall's "what Pro gives" list in `src/components/paywall/PaywallSheet.tsx` only in the build that ships the report (FR-022)
- [ ] T069 [US6] Hand-check (quickstart §5 step 7, SC-008)

---

## Phase 9: Polish, rollout and documentation

- [ ] T070 Deploy the server with `paywall_enforced = false` (Phase 2–7 server parts) and confirm current app builds are unaffected (existing app talks to `/api/melodies` and phrase routes as before); record the deploy in `docs/` notes
- [ ] T071 Run the beta grant (D2): `POST /admin/billing/grant-beta` with the release date and an end date agreed with the owner (the owner chooses it; default end of January 2027), after a dry run that lists how many accounts it would grant
- [ ] T072 [OWNER] Upload the new AAB (version code above vc2) with the SDK to the closed track and an internal track for licence testers; do T004 and T005 if not done
- [ ] T073 Update `docs/play-console.md`: Data Safety gains "Purchase history" collected/not shared (Google Play and RevenueCat process it for us), the new SDK in "what is collected", and a Play Console subscription checklist; update the privacy policy and `landing/` text to mention subscriptions and RevenueCat
- [ ] T074 [P] Accessibility pass for the paywall, the finish screen and locked states against spec 004 (screen reader labels, large text, contrast, one-tap close reachable) and fix findings
- [ ] T075 [P] Run `npm run lint`, `npm run format`, `npm run typecheck` and `npm test` at the root and `cd server && npm test` and `npm run typecheck`; fix regressions and make sure coverage did not fall on touched code
- [ ] T076 Walk through every step of `quickstart.md` on a real device with licence testers and record the results in `specs/025-pro-paywall/rollout.md` (what passed, what is open)
- [ ] T077 Switch on (D3): when at least about 90% of active devices (by `app_version` in events) run the new build and T076 passed, set `paywall_enforced = true` through the admin settings form; watch the Payments section for the first day; keep the way back (set it to false) written in `rollout.md`
- [ ] T078 Update memory `pro-paywall-spec-025` with the state after release and the first funnel numbers

---

## Dependencies & Execution Order

- **Phase 1** (T001–T003) first; T004 and T005 are owner steps needed before the device tests in Phases 5–6 (T004 needs a build from T002 uploaded).
- **Phase 2** blocks every story. T013 (server event names) must be deployed before any app build sends the events.
- **US1** (Phase 3) after Phase 2. Its server tasks (T020–T022) and app tasks (T023–T030) can run in parallel after their tests.
- **US2** (Phase 4) after US1 (needs `usePro`, locked UI and `ladderBlocked`).
- **US3** (Phase 5): the server half (T040–T046) needs only Phase 2 and can run in parallel with US1/US2; the app half needs US2's `PaywallSheet`.
- **US4** (Phase 6) after US3 (needs the entitlement writes and the SDK client).
- **US5** (Phase 7) needs T013 and the webhook (T045); its code can start after US3's server half.
- **US6** (Phase 8) needs US1 (`usePro`, `maxLevel`) and US2 (paywall route); independent of US3–US5.
- **Phase 9** last; T070 can happen as soon as the server parts of Phases 2–7 are done, before the native build exists.

## Parallel examples

- Phase 2: T006, T007, T009, T011, T012, T014 write different files.
- US1: T015, T016, T017, T018, T019 (all tests) at once; then T020–T022 (server) alongside T023, T025, T026, T027 (app).
- US3: T040, T041, T042, T043 at once; server T044–T046 alongside app T047.

## Implementation strategy

1. **First release = US1 + US2 + US3 + US4** (P1): content gate, paywall, purchase, durable identity. Do the server half first and deploy it dark (T070).
2. **US5** (owner analytics) right after, before the switch-on (T077), so the first day of data is visible.
3. **US6** is a separate, later build; the paywall copy lists it only when it exists.
4. Switch on enforcement last, with the kill switch ready.

## Notes

- Every task that touches RevenueCat or Play field names starts by checking the live docs (T040, T044) — the plan marks them "verify".
- No daily attempt limit, no lifetime purchase, no course (spec out of scope).
- Do not touch the Alpha tester configuration or Play tracks beyond uploading the build (memory `beta-invites-sent`).
