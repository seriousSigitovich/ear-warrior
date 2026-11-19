# Research: Pro Tier and Paywall

Findings come from the current code (2026-11-19) and from the owner's decisions. Facts about RevenueCat and Google Play are marked **verify** where the task that uses them must check the live docs first.

## R1 — How are levels unlocked today?

**Decision**: add a server-side gate by level; do not invent a level-unlock system.

**Findings**: levels are only a grouping of tunes (`library.abc` gives each tune a level, 11 tunes per level for 1–8, 12 for level 9). Any tune can be played at any time ("one further up without waiting for the level", `app/melodies.tsx`). Practice follows an adaptive difficulty level (`src/features/difficulty/adapt.ts`, ladder 1–9). Tunes of level ≤ `LOCAL_ANSWER_MAX_LEVEL` (2) ship inside the app with their answers; the others are graded by the server only (spec 024).

**Rationale**: the free boundary (level 2) equals the existing local-answer boundary, so the free part works offline and the paid part is protected by the server. "Finished level 2" needs a definition (plan D1): the moment the adaptive ladder would go from difficulty level 2 to 3.

**Alternatives**: all 11 level-2 tunes passed (stricter, slower to the paywall); a new unlock system (large, not asked for).

## R2 — Where does the server enforce the gate?

**Decision**: one function `canPlay(tuneLevel, entitlement, settings)` used by `POST /api/progress/phrase`, `POST /api/phrase/hint`, `POST /api/phrase/answer` (all look the tune up already) and by `GET /api/melodies`.

**Findings**: `/api/melodies` is public and returns `audio_url` for every visible tune; the blob URLs are public. Refusing phrase checks alone would still let a free learner listen to locked tunes and play them by ear.

**Rationale**: the catalog becomes entitlement-aware: with an optional `Authorization`, a non-Pro learner gets locked tunes with `locked: true`, `audio_url: null` and no hash; the ETag includes the entitlement state so a cached 304 cannot leak. Without a token the response is the free view. The audio URLs of Pro tunes are not guessable but are public once known; accepted risk, noted (rotate by re-upload if abused).

**Alternatives**: signed short-lived audio URLs (more infrastructure, not justified at this scale).

## R3 — RevenueCat versus Play Billing directly

**Decision**: RevenueCat (owner's choice, already in spec 025).

**Rationale**: it verifies Google receipts, handles Play's server notifications, grace period, pause, restore and account transfer, and sends one webhook shape. Free below about $2.5k of monthly revenue (**verify** current terms).

**Alternatives**: direct Play Billing — we would write receipt verification, Pub/Sub notifications and all lifecycle states ourselves; rejected as large and risky for a one-person project.

## R4 — Customer identity

**Decision**: RevenueCat `app_user_id` = our server account id (`users.id`, including anonymous accounts). The app calls `Purchases.logIn(userId)` after it has a session and again after sign-in.

**Findings**: spec 024 gives every device an anonymous server account that merges into the real account at sign-in (`mergeAnonymous`). RevenueCat can transfer purchases to the new id on `logIn`. The server also moves its own entitlement row during the merge, so the two stay consistent even if the webhook arrives late.

**Rationale**: the entitlement is keyed by our id, so the server never trusts a device claim. Restore on a new phone works through the Google account (`restorePurchases`) and the refresh endpoint.

**Verify**: RevenueCat's default transfer behaviour and the `TRANSFER` webhook event.

## R5 — How fast does a purchase unlock?

**Decision**: two paths. (1) After the SDK reports a purchase the app calls `POST /api/entitlement/refresh`; the server asks RevenueCat's REST API (`GET /v1/subscribers/{app_user_id}`, secret key, 4 s timeout) and writes the entitlement. (2) The webhook `POST /api/billing/revenuecat` writes the same thing and is the source for renewals, cancellations, expiries and refunds.

**Rationale**: FR-008 asks for seconds; webhooks can lag. Both paths fold events through the same pure function and are idempotent. If the refresh call fails the app shows "finishing your purchase" and the webhook (or the next app start) completes it (spec scenario 3.6).

## R6 — Webhook authenticity

**Decision**: RevenueCat sends a fixed `Authorization` header that we configure; the server compares it in constant time to `REVENUECAT_WEBHOOK_AUTH` and answers 401 otherwise. The event's `id` is a unique key in `store_events`; a repeat is acknowledged and ignored. The event's `app_user_id` must exist in `users`; unknown ids are stored and acknowledged but grant nothing.

**Verify**: header option and retry policy in the dashboard.

## R7 — Products in Google Play

**Decision**: one subscription, two base plans: `yearly` (P1Y, €39.99, with a free-trial offer of 7 days, new subscribers only) and `monthly` (P1M, €4.99, no offer). Base currency EUR; Play converts other countries. RevenueCat offering `default` with packages `$rc_annual` and `$rc_monthly`; one entitlement `pro`.

**Dependency**: Play Console needs an uploaded build with the billing permission before subscriptions can be created or tested (**verify**), and licence testers for test purchases. Merchant profile and tax info are the owner's.

## R8 — Trial rule

**Decision**: the trial belongs to the yearly plan only and is once per Google account; Play decides eligibility. The paywall asks RevenueCat for the product's intro offer; no offer in the answer = no trial text, so a learner who had the trial sees the plain yearly price (spec 3.2). The server never decides trial eligibility.

## R9 — Events and revenue numbers

**Decision**: the app sends five events (`paywall_shown`, `paywall_dismissed`, `plan_selected`, `purchase_started`, `purchase_failed`) through the existing `/api/events` (names added to `EVENT_NAMES` first). Money events come only from the server's `store_events` (webhook), because a client event can be lost or forged and Play is the truth: trial started, initial purchase, renewal, cancellation, billing issue, expiration, refund.

**Findings**: `app_events.props` is a small scalar bag (≤ 10 keys) — enough for reason and plan.

**Revenue**: store the amount in the purchased currency and the USD figure RevenueCat sends (**verify** field names); the page shows the USD sum and counts per plan. No currency conversion of our own.

## R10 — Old app builds

**Decision**: a setting `paywall_enforced` (default false). While off, `access.canPlay` allows everything and the catalog is unchanged, so current builds, which have no paywall UI, keep working. Turn on after the new build is adopted. Enforced old builds would get `403 locked` on levels 3+ with no way to pay.

## R11 — Beta testers

**Decision (D2)**: grant owner-Pro (reason `beta`) to accounts created before the switch, with an owner script; revoke later. Prevents locking out people who have been testing.

## R12 — Pro lapse and cached audio

**Decision**: on lapse the server refuses locked checks; the app, learning the state on next launch or refresh, shows locked rows again. Audio of Pro tunes already cached on the device is left in place (small, and it avoids redownload when the learner returns) but locked tunes cannot be started.

## R13 — Interaction with spec 024's local grading

**Decision**: `FREE_MAX_LEVEL` (setting, default 2) must stay ≥ `LOCAL_ANSWER_MAX_LEVEL` (2) or levels with on-device answers would be locked yet readable; a unit test pins this. Raising the free level to 3 later is harmless: level 3 is simply graded by the server for everyone.

## R14 — Weak spots already exist

**Decision**: keep the one-card version (spec 010: the weakest kind of move plus practice picks) free; Pro adds the full report (all kinds, weekly trend, per-kind practice list from every level).

**Findings**: `src/lib/insights.ts` already counts each note's result per kind of move (`intervalStats`, `weakestInterval`, `MIN_TRIES = 5`) and `app/progress.tsx` draws the card; `tunesForInterval` picks tunes from the catalog by their `moves` counts. Today picks can include any level.

**Rationale**: the data is the learner's own history on the device, so no server work is needed and the gate is a client-side feature gate (like Fixed mode). Removing a card that testers already see would be a loss for no gain; the depth is what is worth paying for. The one required fix is that free picks must not lead to a locked melody (FR-021), otherwise a tap ends in `403 locked`.

**Alternatives**: lock the existing card too (rejected: takes away a shipped free feature); compute the report on the server (rejected: more work, same result).

**Order**: P2; may ship in a later build than the paywall (FR-022).
