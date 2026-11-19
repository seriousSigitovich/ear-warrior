# Feature Specification: Pro Tier and Paywall

> **Terms**: *difficulty level* (1–9) is the ladder of melodies the adaptive mode moves along; *rank* is the XP title (Beginner … Mozart) from spec 024. They are unrelated.

**Feature Branch**: `025-pro-paywall`

**Created**: 2026-11-18 · **Revised**: 2026-11-19 (trial 7 days; fixed mode Pro-only)

**Status**: Draft

**Input**: Owner (2026-11-18): "Suggest improvements so that right after the public release we can earn a lot." Owner (2026-11-19): connect payments; €4.99 per month and €39.99 per year; the first two levels are free; analytics for payments; a 7-day trial of Pro on the yearly plan; free learners keep only the adaptive difficulty mode, fixed mode (manual level choice) is for Pro; the paywall appears after the first two levels and nothing intrusive before that. Confirmed answers: a learner who finishes level 2 without paying can replay levels 1–2 for free without limit; the trial applies to the yearly plan only; the full "weak spots" ear report on the Progress screen is added to Pro as a later part (the one-card version stays free); the paywall is shown once on a "you finished level 2" screen and then on every tap on a locked level, a locked melody or the Fixed mode switch; prices are set in euros in Google Play as the base currency, other countries are converted by Play.

Out of scope: paid ads, iOS billing, microphone input, the course, a one-time (lifetime) purchase, a daily attempt limit.

Builds on [spec 024](../024-server-authoritative-xp/spec.md) (the server owns the library, grades phrases and pays XP) and the existing analytics page.

## Context

Today the app has no way to take money. All 100 melodies and all nine levels are free. Public release is the moment attention peaks, so the app must be able to charge from day one, without hurting the learner's first experience: levels 1 and 2 (22 melodies) stay free and unlimited, and the ask comes only when the learner has finished them and wants to go on. Levels 1–2 already ship inside the app with their answers (`LOCAL_ANSWER_MAX_LEVEL = 2`), so the free part works offline; the answers of levels 3–9 come only from the server and only for Pro learners.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Levels 1–2 are free, Pro unlocks the rest (Priority: P1)

A learner can play every melody of levels 1 and 2 without paying and without any limit. Levels 3–9 are visible but locked. A Pro learner has no locks.

**Why this priority**: nothing can be sold until the product has a free part and a paid part that the server tells apart.

**Independent Test**: on a fresh free account play levels 1–2 freely and confirm level 3 is locked; mark the same account Pro on the server and confirm level 3 opens.

**Acceptance Scenarios**:

1. **Given** a free learner, **When** the catalog is shown, **Then** levels 1–2 are open and melodies of levels 3–9 are visible but marked locked and cannot be played.
2. **Given** a free learner, **When** they replay melodies of levels 1–2 any number of times, **Then** nothing blocks or counts them.
3. **Given** a Pro learner, **When** they play any melody of any level, **Then** nothing is locked.
4. **Given** a request for a locked melody (its answer, its phrase check, its XP), **When** it reaches the server, **Then** the server refuses it, whatever the app showed.
5. **Given** a Pro subscription that ended, **When** the learner opens the app, **Then** they are free again, keep all XP, rank and history, and can replay everything in levels 1–2; if they were in Fixed mode they are back in Adaptive mode (the fixed level they chose is remembered for when they return to Pro).
6. **Given** a free learner, **When** they open Settings, **Then** the difficulty mode is Adaptive; the Fixed switch and the manual level picker are shown locked, and tapping either opens the paywall instead of changing anything.
7. **Given** a free learner in Adaptive mode who reaches difficulty level 2 and keeps passing melodies, **When** the adaptive ladder would move them to difficulty level 3 (after 3 flawless first attempts in a row), **Then** it stays at level 2 and the "level 2 finished" screen is shown (once).
8. **Given** a Pro learner, **When** they switch to Fixed mode and choose any level 1–9, **Then** it works as today and the adaptive difficulty level is remembered separately.

---

### User Story 2 - The paywall appears after level 2, never before (Priority: P1)

The learner is never asked to pay at app entry, in onboarding or inside levels 1–2. When they finish level 2 they see a "you finished level 2" screen with what they achieved and, once, the paywall. After that the paywall appears only when they tap a locked level, a locked melody or the Fixed mode switch. It says what Pro gives, shows the yearly plan (with the 3-day trial) as the default and the monthly plan as the second choice, and can be closed with one tap.

**Why this priority**: the timing is what makes a paywall convert; a wall at entry would kill the first-run experience that all the video traffic depends on.

**Independent Test**: on a fresh install play through levels 1–2 and see no payment prompt; finish level 2, see the finish screen and the paywall once; tap level 3 again and see the paywall again.

**Acceptance Scenarios**:

1. **Given** a new learner, **When** the app opens for the first time and during levels 1–2, **Then** no paywall is shown, in onboarding, on the home screen or after results.
2. **Given** a learner who finishes level 2, **When** the result is shown, **Then** a finish screen shows their progress (melodies passed, rank) and the paywall is offered once from it.
3. **Given** the paywall was closed, **When** the learner continues in levels 1–2, **Then** it does not reappear until a locked level or melody is tapped.
4. **Given** a locked level or melody is tapped, **When** it is tapped, **Then** the paywall is shown with the reason (a locked level).
5. **Given** the paywall, **When** it is shown, **Then** it lists what Pro gives, the yearly price with the monthly equivalent and the saving against the monthly plan, the monthly price, the 7-day trial (only on the yearly plan and only if still available to the learner), how the price applies after the trial, and what stays free.
6. **Given** the paywall, **When** the learner taps close, **Then** it closes at once and they return to where they were.

---

### User Story 3 - Buy a trial, a yearly or a monthly plan (Priority: P1)

The learner chooses a plan on the paywall: the yearly plan, which starts with a 7-day trial, or the monthly plan, which has no trial. After paying or starting the trial, Pro unlocks immediately.

**Why this priority**: this is the revenue itself.

**Independent Test**: complete a test purchase of each option and confirm Pro is active at once and the locked content opens.

**Acceptance Scenarios**:

1. **Given** the paywall, **When** the learner starts the yearly plan, **Then** Pro is active at once for 7 days free and the yearly price applies after that unless they cancel.
2. **Given** a learner who already had a trial, **When** they open the paywall, **Then** the yearly plan is offered without a trial.
3. **Given** the learner chooses the monthly plan, **When** payment succeeds, **Then** Pro is active at once, with no trial.
4. **Given** a payment that fails or is cancelled, **When** the learner returns, **Then** they are free as before, see a short message and can try again.
5. **Given** the learner has no connection, **When** they try to buy, **Then** they are told to try again online and nothing is charged.
6. **Given** a purchase succeeded but the server could not be told right away, **When** connectivity returns, **Then** Pro is applied without the learner doing anything.

---

### User Story 4 - Pro survives reinstall, sign-in and a new phone (Priority: P1)

A learner who paid keeps Pro after reinstalling the app, signing in on another device or switching phones, and can restore it with one tap if needed. Pro belongs to the account; nobody can fake it from the device.

**Why this priority**: losing a purchase is the fastest way to get refund requests and one-star reviews.

**Independent Test**: buy Pro, reinstall, sign in to the same account and confirm Pro is there; edit the local data and confirm nothing unlocks.

**Acceptance Scenarios**:

1. **Given** a Pro learner who reinstalls the app and signs in, **When** the app opens, **Then** Pro is active without a new payment.
2. **Given** a guest (device-only) learner who bought Pro and later signs in or creates an account, **When** the accounts are joined, **Then** Pro moves to the account.
3. **Given** a learner on a new phone who has paid with the same store account, **When** they tap "Restore purchases", **Then** Pro is active again.
4. **Given** a refunded or charged-back purchase, **When** the store reports it, **Then** Pro ends and the learner is free again.
5. **Given** a device whose stored data was edited to say "Pro", **When** the app asks for locked content, **Then** the server still refuses it.

---

### User Story 5 - The owner sees the paywall and revenue funnel (Priority: P2)

The owner opens the analytics page and sees how many learners saw the paywall, closed it, chose a plan, started a trial, paid, renewed, cancelled or got a refund, by plan and by reason shown, so the price and the timing can be tuned.

**Why this priority**: without it the owner cannot learn what to change after release.

**Independent Test**: go through the paywall in each way on a test account and confirm each step appears once on the analytics page.

**Acceptance Scenarios**:

1. **Given** the paywall is shown, **When** the event is recorded, **Then** it carries the reason (level 2 finished, locked level tapped, locked melody tapped, Fixed mode tapped, weak spots tapped).
2. **Given** a learner closes the paywall, **Then** one `paywall_dismissed` is recorded.
3. **Given** a learner taps a plan or starts a purchase, **Then** `plan_selected` and `purchase_started` are recorded, and a cancelled or failed payment records `purchase_failed` with the reason.
4. **Given** the store reports a trial start, a first payment, a renewal, a cancellation, a billing problem, an expiry or a refund, **Then** the server records each once, with the plan, price and currency, independent of what the app reported.
5. **Given** the analytics page, **When** the owner opens it, **Then** it shows the counts and the rates between steps (shown → plan chosen → trial or paid → still paying after the trial) and revenue for a chosen period.
6. **Given** the app and server versions differ, **When** the app is updated first, **Then** unknown events are not lost or break the page (the server is deployed before the app starts sending them).

---

### User Story 6 - Weak spots: the full ear report (Priority: P2)

Today the Progress screen shows one card: the learner's weakest kind of melodic move and a few melodies to practise it ([spec 010](../010-useful-insights/spec.md)). That card stays free. Pro adds the full report: every kind of move (steps, thirds, fourths/fifths, wide leaps, repeats, up and down) with how many the learner has landed, a trend per kind over the weeks, and a short practice list for each weak kind, drawn from every level.

**Why this priority**: it is the clearest proof of growth for a paying learner, and it uses data the app already records; it is not needed for the first release to charge, so it comes after the P1 stories.

**Independent Test**: on an account with finished tunes covering several kinds of move, open Progress as a free learner (one card, the report locked) and as a Pro learner (the full report); tap a locked report as free and see the paywall.

**Acceptance Scenarios**:

1. **Given** a free learner, **When** Progress opens, **Then** the existing weakest-move card and its practice picks are shown as today, and the full report is shown as a locked block that opens the paywall when tapped (reason `weak_spots`).
2. **Given** a free learner, **When** the practice picks are chosen, **Then** they come only from the free levels, so a pick never leads to a locked melody.
3. **Given** a Pro learner with enough tries, **When** Progress opens, **Then** the full report lists every kind of move that has the minimum number of tries with its hit rate, marks the weak ones, and shows the trend per kind (this week against the weeks before).
4. **Given** a Pro learner, **When** they open a weak kind, **Then** a practice list of melodies rich in that kind is offered from all levels, and tapping one starts it.
5. **Given** fewer tries than the minimum for a kind, **When** the report is shown, **Then** that kind says "not enough yet" instead of a percentage (as the existing card does).
6. **Given** a Pro subscription that ended, **When** the learner opens Progress, **Then** the report is locked again, their history is untouched and returns when they are Pro again.

---

### Edge Cases

- A learner finishes level 2 offline: the finish screen shows; the paywall explains that buying needs a connection and can be tried again.
- A learner who closed the paywall after finishing level 2 never sees the finish-screen paywall again, only the locked-tap one.
- A beta tester or past Pro learner has Fixed mode saved (it is synced with the account): for a free learner the effective mode is Adaptive at the capped difficulty level; the saved fixed settings are not deleted.
- A learner has Pro and is already beyond level 2 when it lapses: they keep rank and history, locked levels become locked again, levels 1–2 stay open.
- The store reports a subscription as in grace period or paused: Pro stays on during the grace period and ends when the store says it ended.
- A learner changes plan (monthly to yearly or back): Pro stays active, Play handles proration.
- A learner buys while signed out of the app: the purchase is attached to the device account and moves to the real account at sign-in (see Story 4).
- The paywall is shown when the store is unavailable (no Play services): it explains the problem and the learner can try again later.
- A tester or the owner needs free Pro: it can be granted from the server (or a Play promo code) without a payment and revoked later.
- Prices differ by country: the learner sees the price in their own currency as the store reports it.
- Two devices on one account: Pro is per account, both see it.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: The system MUST split content into a free set (levels 1–2, 22 melodies) and a Pro set (levels 3–9), and the highest free level MUST be a server setting the owner can change without an app release.
- **FR-002**: The system MUST NOT limit how often a free learner plays the free set.
- **FR-003**: The server MUST decide whether a request is allowed (a melody of a locked level: answer, phrase check, XP) and MUST refuse requests that break the rules, regardless of what the app shows.
- **FR-004**: The app MUST show locked melodies and levels as locked and MUST explain what unlocks them.
- **FR-005**: The paywall MUST NOT appear at app entry, in onboarding or inside levels 1–2. It MUST appear (a) once from the "level 2 finished" screen, (b) whenever the learner taps a locked level or melody, or the Fixed mode switch or level picker, or the locked weak-spots report.
- **FR-006**: The paywall MUST show what Pro gives, the yearly price with its monthly equivalent and saving, the monthly price, the 7-day trial on the yearly plan (only if still available to the learner), the price that applies after the trial, "Restore purchases", and a one-tap close. The yearly plan MUST be the default choice.
- **FR-007**: The system MUST sell two plans in Google Play: yearly at €39.99 with a 7-day free trial (once per learner) and monthly at €4.99 with no trial. There is no one-time purchase.
- **FR-008**: A successful purchase or trial start MUST unlock Pro in the app within seconds, without a restart.
- **FR-009**: Pro status MUST be stored and decided on the server per account and MUST survive reinstall, sign-in on another device and phone changes.
- **FR-010**: Learners MUST be able to restore purchases from the paywall and from settings.
- **FR-011**: When a subscription ends, is refunded or is charged back, the server MUST end Pro and the learner MUST keep all XP, rank, history and access to levels 1–2.
- **FR-012**: A purchase made by a guest (device-only) learner MUST move to their account when they sign in or sign up.
- **FR-013**: The owner MUST be able to grant and revoke Pro for an account from the server side, with a reason noted.
- **FR-014**: The app MUST record `paywall_shown` (with reason), `paywall_dismissed`, `plan_selected` (with plan), `purchase_started` (with plan) and `purchase_failed` (with reason) once per occurrence. The server MUST record the store-reported trial start, purchase, renewal, cancellation, billing issue, expiry and refund once each, with plan, price and currency. The analytics page MUST show counts, step-to-step rates and revenue for a chosen period.
- **FR-015**: The server MUST accept the new event names before the app sends them (server deployed first, then the app update).
- **FR-016**: A learner who closes the paywall MUST be able to keep using everything that is still free without further interruption beyond the cases in FR-005.
- **FR-017**: The paywall, the finish screen and the locked states MUST be readable with screen readers and usable at large text sizes, in line with [spec 004](../004-accessibility/spec.md).
- **FR-018**: The paywall MUST meet Google Play's subscription rules: the trial length and the price after it are visible before the learner confirms, cancellation is explained, and nothing is pre-selected to hide the cost.
- **FR-019**: Free learners MUST be in Adaptive difficulty mode only, with the ladder capped at the free level; the Fixed mode switch and the manual level picker MUST be Pro-only, shown locked to free learners and opening the paywall when tapped. When Pro ends, the learner MUST return to Adaptive mode without losing the remembered adaptive level or fixed level. Fixed mode is a client-side feature gate: the content gate (FR-003) remains the server's.
- **FR-020**: The Progress screen MUST keep the existing weakest-move card and its practice picks for every learner. For Pro learners it MUST add the full report: hit rate for every kind of move with enough tries, the weak ones marked, and a per-kind trend by week. The report is computed on the device from the learner's own history (no new server call) and is a client-side gate, like Fixed mode.
- **FR-021**: Practice picks MUST NOT lead a free learner to a locked melody; for Pro they may come from any level. Locking the report MUST NOT hide or delete any of the learner's history.
- **FR-022**: Tapping the locked report MUST open the paywall with reason `weak_spots` and a one-line description of what the report shows. The report MAY ship in a later build than the paywall itself; until it exists the paywall lists only what Pro already gives.

### Key Entities *(include if feature involves data)*

- **Entitlement**: whether an account is Pro, why (trial, yearly, monthly, owner grant), since when and until when, and whether it came from a store purchase or from the owner.
- **Free set**: the highest free level (server setting, 2 at release).
- **Store event**: one report from the subscription service (trial started, purchase, renewal, cancellation, billing issue, expiry, refund) with plan, price, currency, account and time; idempotent by the service's event id.
- **Paywall event**: one of shown / dismissed / plan selected / purchase started / purchase failed, with reason or plan, account or device, and time.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: 100% of new learners can play all of levels 1–2 with no payment prompt before it.
- **SC-002**: A learner can go from the paywall to an active Pro in under 60 seconds on a test purchase of each plan.
- **SC-003**: 0 locked melodies are accepted by the server in a test of forged requests.
- **SC-004**: 100% of test purchases are still Pro after reinstall plus sign-in, and after "Restore purchases" on a second device.
- **SC-005**: At least 2% of learners who see the paywall during the first month start a trial or buy (target, reviewed with the first real data).
- **SC-006**: Every step of the paywall funnel is visible on the analytics page within 5 minutes of happening, with no duplicate counts.
- **SC-007**: Day-1 retention of new learners does not fall by more than 10% relative to the build without a paywall (it should not fall at all, as levels 1–2 are unchanged).
- **SC-008**: A Pro learner with at least the minimum tries in three kinds of move sees all three in the report with a trend; a free learner sees the one-card version unchanged.

## Assumptions

- "Finished level 2" means the moment the existing progression would open level 3 for the learner; the plan confirms the exact rule from the progression code before building the finish screen.
- Prices are €4.99 per month and €39.99 per year as base prices in Google Play; other currencies are converted by Play. The 7-day trial is configured in Play as an offer on the yearly plan and can be changed without a release; a 3-day trial may be compared later with RevenueCat Experiments.
- Android only. Purchases go through Google Play, managed by a subscription service (RevenueCat, chosen by the owner); iOS billing, paid ads and microphone input are out of scope. The service's customer id is the server account id, including device-only accounts.
- The payment library is a native module, so the paywall ships with a new Play build, not an over-the-air update. The server part and the analytics events go first.
- The Google Play Console subscription products, the test track and licence testers are set up by the owner and are a dependency of the release (see `docs/play-console.md`).
- "Progress" for Pro means all levels count towards rank and history; free learners keep full history of what they played, and nothing they earned is removed on lapse. Rank thresholds from spec 024 are unchanged.
- The course, a "Course + lifetime Pro" bundle and a one-time purchase are out of scope; a lifetime price (about €59.99) may be tested later as a separate experiment.
- Refund, tax and receipt handling are done by Google Play; the app only reflects the result.
