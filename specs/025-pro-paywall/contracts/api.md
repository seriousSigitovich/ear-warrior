# API Contract: spec 025

Learner routes need `Authorization: Bearer <session token>` (an account session or an anonymous one), as in [spec 024](../../024-server-authoritative-xp/contracts/api.md). Errors: `{ ok:false, error }` with 401 `invalid_session`, 400 `bad_request`, 502 `store_failed`, and the new 403 `locked` below.

## Gate (changes to existing routes)

While `paywall_enforced` is true and the learner is not Pro, a request for a tune whose `level` > `free_max_level` is refused:

`403 { ok:false, error:"locked", level:<tune level>, free_max_level:2 }`

Routes: `POST /api/progress/phrase`, `POST /api/phrase/hint`, `POST /api/phrase/answer`. Nothing is recorded and no XP is paid on a refused request. Pro learners and requests while `paywall_enforced` is false are unaffected.

### `GET /api/melodies` (changed)
Optional `Authorization`. Same response as in spec 024 plus per tune `locked: boolean`.
For a non-Pro learner (or no token) while enforced, tunes above the free level carry `locked:true`, `audio_url:null`, `audio_sha256:null`, `audio_bytes:0` and never an `answer`. The `ETag` includes the entitlement state (`pro` or `free`), so a free cache never answers a Pro request with `304`.
Response also carries `free_max_level` and `enforced`.

## Entitlement

### `GET /api/entitlement`
`200 { ok:true, user_id, pro:boolean, status:"none"|"trial"|"active"|"grace"|"expired", plan:"yearly"|"monthly"|"owner"|null, expires_at:ISO|null, will_renew:boolean, free_max_level:number, enforced:boolean }`

`user_id` is the id the app passes to the payment SDK as the customer id. While `enforced` is false the answer still reports the real entitlement, and the app treats everyone as Pro.

### `POST /api/entitlement/refresh`
No body. Asks RevenueCat (`GET /v1/subscribers/{user_id}`, secret key, 4 s timeout) for the account's state and folds it into the entitlement exactly like a webhook event. Called by the app right after a purchase or a restore.
`200` same body as `GET /api/entitlement`. `502 store_failed` if RevenueCat cannot be reached (the app keeps its pending state; the webhook or the next start completes it). Limited to 10 per minute per account, counted per server instance (best effort: the instances are stateless). `503 not_configured` when the server has no RevenueCat secret key; `429 rate_limited` over the limit.

## Store webhook

### `POST /api/billing/revenuecat`
Called by RevenueCat only. Header `Authorization: <REVENUECAT_WEBHOOK_AUTH>` compared in constant time; wrong or missing → `401`.
Body: RevenueCat's event envelope `{ api_version, event:{ id, type, app_user_id, original_app_user_id, product_id, period_type, price, price_in_purchased_currency, currency, event_timestamp_ms, expiration_at_ms, ... } }` (**verify** field names against the live docs when implementing).
Handling: unique on `event.id` (a repeat → `200 { ok:true, duplicate:true }`, nothing changes); an unknown `app_user_id` is stored with `user_id:null` and acknowledged; otherwise the event is stored in `store_events` and folded into `entitlements`. Always `200` for a well-formed event, so RevenueCat does not retry a handled one.

Event types mapped (checked against RevenueCat's docs on 2026-11-19): `INITIAL_PURCHASE` (`period_type: TRIAL` → `trial_started`, else `purchase`), `RENEWAL`, `CANCELLATION` (a negative `price` or `cancel_reason: CUSTOMER_SUPPORT` → `refund`, otherwise `cancellation`), `UNCANCELLATION`, `BILLING_ISSUE`, `EXPIRATION`, `REFUND_REVERSED`, `SUBSCRIPTION_EXTENDED` (→ `extension`), `TRANSFER` (recorded, no change: the server moves its own rows at sign-in); `TEST`, `SUBSCRIPTION_PAUSED` (the pause ends in an `EXPIRATION`), `PRODUCT_CHANGE` (the next renewal names the new plan) and anything unknown are stored as `other`. The plan comes from the Play product id (`<subscription>:<base plan>`, containing `yearly`/`monthly`). The entitlement is updated before the event is recorded, so a failure answers `502` and RevenueCat's retry completes it. `environment: SANDBOX` events unlock Pro and are flagged.

## Owner

### `POST /admin/billing/grant`
Same admin auth as the other admin routes. Body `{ user_id | email, reason }` → creates or updates an `owner` entitlement. `POST /admin/billing/revoke` with `{ user_id | email, reason }` ends it. Also `POST /admin/billing/grant-beta` (grants every account created before a given date, once).

### `GET /admin/analytics`
New "Payments" section, same page: for the chosen period — devices that saw the paywall by reason, closed it, chose a plan, started a purchase, failed; store events by type and plan (trials started, purchases, renewals, cancellations, refunds); the rates between steps; trial→paid conversion over trials older than 7 days; revenue (USD as RevenueCat reports) by plan.

## Events (client → `POST /api/events`)

New names (the server accepts them before the app sends them): `paywall_shown`, `paywall_dismissed`, `plan_selected`, `purchase_started`, `purchase_failed`. Props are small scalars as in [data-model.md](../data-model.md).

## Settings

`app_settings` keys `free_max_level` (default 2) and `paywall_enforced` (default false) are changed by the owner from the admin page or a script; the server reads them with a 60 s cache.
