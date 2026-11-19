# Quickstart: validating spec 025

Prerequisites: Node via nvm v24.15.0 on the PATH (memory `node-version-for-tests`); the server's `.env` for Postgres tests; for the device parts a Play licence tester account and a build with the payment SDK.

## 1. Server rules (no store, no device)

```bash
cd server && npm test
```

Expected: green, including — gate refuses locked requests when enforced and allows all when not; catalog hides locked audio and never leaks a Pro ETag to a free learner; webhook rejects a wrong header, ignores a repeated event id, folds each event type; guest → account merge moves the entitlement; owner grant and revoke; `free_max_level` ≥ `LOCAL_ANSWER_MAX_LEVEL`.

## 2. Forged requests (SC-003)

With the server running locally and `paywall_enforced = true`: take a free account's token and call `POST /api/progress/phrase`, `/api/phrase/hint` and `/api/phrase/answer` for a level-3 tune; expect `403 locked` each time and no row in the ledger. Call `GET /api/melodies` and expect level-3+ tunes with `locked:true` and no `audio_url`.

## 3. Webhook by hand

Send a sample RevenueCat event (`INITIAL_PURCHASE`, `period_type: TRIAL`) with the right header for a known `app_user_id`:

```bash
curl -s -X POST "$API/api/billing/revenuecat" -H "authorization: $REVENUECAT_WEBHOOK_AUTH" -H 'content-type: application/json' -d @sample-trial.json
```

Expected: `200`; `GET /api/entitlement` for that user shows `trial`; the same call again answers `duplicate:true`; a wrong header answers `401`.

## 4. App logic

```bash
npm test
```

Expected: green for the paywall policy (never at entry; once after the finish screen; every locked tap), the offering view model (yearly default, saving, trial text only when offered), the entitlement cache, the ladder cap for free learners.

## 5. Device (licence tester, internal track)

1. Fresh install: play levels 1–2 — no paywall anywhere (SC-001).
2. Reach difficulty level 3 (three flawless first attempts in a row at level 2): the finish screen opens, then the paywall once; close it; tap a level-3 row — the paywall opens again.
   In Settings the Fixed switch and level picker are locked; tapping them opens the paywall (reason `fixed_mode`), the mode stays Adaptive.
3. Start the yearly plan with the trial: Pro within seconds, level 3 opens (SC-002). Check the entitlement shows `trial`.
4. Monthly plan on a second account: Pro, no trial.
5. Reinstall, sign in: still Pro (SC-004). Second phone, same Google account: Restore purchases → Pro.
6. As Pro switch to Fixed and pick level 5. Cancel in Play, let the test period end (Play shortens test periods): Pro ends, mode is back to Adaptive, XP and rank stay, levels 1–2 stay open; after a new purchase the fixed level 5 is remembered.
7. Progress as a free learner: the weakest-move card as before, picks only from levels 1–2, the full report locked; tap it → paywall (reason `weak_spots`). As Pro: every kind of move with enough tries, trend by week, practice list from all levels.
8. Airplane mode on the paywall: "try again online", nothing charged.

## 6. Analytics (SC-006)

After step 5, open `/admin/analytics`: each step shows once — shown, dismissed, plan selected, purchase started, trial started, purchase — within 5 minutes, no duplicates after re-sending the same webhook event.

## 7. Switch on

Set `paywall_enforced = true` only after the new build is adopted by the testers and the beta grant (D2) is done; watch the Payments section for the first day.
