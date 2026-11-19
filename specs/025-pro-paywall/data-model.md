# Data Model: Pro Tier and Paywall

All tables are created by idempotent DDL at server boot (`server/src/db/ddl.ts`) and described in `server/src/db/schema.ts`.

## `entitlements` — who is Pro

One row per account **and source** (`store` = Google Play via RevenueCat, `owner` = a grant by the owner): primary key `(user_id, source)`, so a store subscription and an owner grant can sit side by side.

| Column | Type | Notes |
|---|---|---|
| `user_id` | uuid, → `users.id` ON DELETE CASCADE (PK with `source`) | an anonymous account counts |
| `source` | text (PK with `user_id`) | `store` (Google Play via RevenueCat) or `owner` (grant) |
| `plan` | text | `yearly` \| `monthly` \| `owner` |
| `status` | text | `trial` \| `active` \| `grace` \| `expired` |
| `since` | timestamptz | first became Pro (this period) |
| `expires_at` | timestamptz null | end of the paid/trial period; null for an owner grant without end |
| `will_renew` | boolean | false after cancellation until the period ends |
| `reason` | text null | owner grant note (`beta`, `tester`, ...) |
| `updated_at` | timestamptz | |

**Rule (pure, `entitlement.ts`)**: an account is Pro when `status` ∈ {`trial`,`active`,`grace`} and (`expires_at` is null or in the future). A store row is never overwritten by an older event (compare the event time with the row's `updated_at`). The account is Pro when any of its rows is live; for reporting, the store row is shown before the owner grant. Revoke sets `status = expired` and keeps the grant's reason.

**Transitions**: trial → active (first payment) → active (renewal) → grace (billing problem) → active | expired; active → active with `will_renew = false` (cancelled) → expired at `expires_at`; any → expired on refund/chargeback.

## `store_events` — what the store told us

Append-only; one row per RevenueCat event.

| Column | Type | Notes |
|---|---|---|
| `event_id` | text PK | RevenueCat's event id; makes the webhook idempotent |
| `user_id` | uuid null | resolved `app_user_id`; null when unknown |
| `type` | text | `trial_started` \| `purchase` \| `renewal` \| `cancellation` \| `uncancellation` \| `billing_issue` \| `expiration` \| `refund` \| `refund_reversed` \| `extension` \| `transfer` \| `other` |
| `plan` | text null | `yearly` \| `monthly` |
| `price_micros` | bigint null | in `currency` |
| `currency` | text null | ISO code |
| `price_usd_micros` | bigint null | as RevenueCat reports |
| `is_trial` | boolean | |
| `expires_at` | timestamptz null | end of the period the event reports |
| `sandbox` | boolean | a licence tester's purchase (RevenueCat `environment` = SANDBOX): unlocks Pro, left out of revenue |
| `occurred_at` | timestamptz | from the event |
| `received_at` | timestamptz | default now |

The analytics payments section reads this table; counts are per `type`, revenue is the sum of `price_usd_micros` for `purchase` and `renewal` minus `refund`.

## `app_settings` — owner-editable switches

| Column | Type | Notes |
|---|---|---|
| `key` | text PK | `free_max_level` (int, default 2), `paywall_enforced` (bool, default false) |
| `value` | jsonb | |
| `updated_at` | timestamptz | |

Read with a 60-second in-process cache. Invariant: `free_max_level` ≥ `LOCAL_ANSWER_MAX_LEVEL`.

## `app_events` (existing) — client paywall events

New `name` values: `paywall_shown` (props `reason`: `level_finished` \| `locked_level` \| `locked_melody` \| `fixed_mode` \| `weak_spots`), `paywall_dismissed` (props `reason`), `plan_selected` (props `plan`), `purchase_started` (props `plan`), `purchase_failed` (props `plan`, `why`: `cancelled` \| `failed` \| `offline` \| `store_unavailable`).

## Device-side (not authority)

- `pro:cache` in the key-value store: `{ pro, status, expiresAt, checkedAt }`, used to draw the UI before the network answers.
- `paywall:seen` in the key-value store: `{ levelFinishedShown: boolean }` — the once-only memory of FR-005 (a). Reinstall resets it; acceptable.

## Merge rule

`mergeAnonymous` (guest → account at sign-in) also moves the `entitlements` row: if the account has none it takes the guest's; if both exist the later `expires_at` wins; `store_events.user_id` of the guest is re-pointed to the account.
