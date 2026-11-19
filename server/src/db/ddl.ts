// Idempotent schema bootstrap. Runs on server start so a fresh Postgres (e.g. the docker-compose
// container) is ready without a separate migration step. Drizzle is still used for typed queries;
// this DDL simply guarantees the tables exist. For versioned migrations use `npm run db:generate`.

import type { Sql } from 'postgres';

export async function applyDdl(sql: Sql): Promise<void> {
  await sql.unsafe(`
    create extension if not exists "pgcrypto";

    -- Landing waitlist signups (was Supabase 0002).
    create table if not exists signups (
      id          uuid primary key default gen_random_uuid(),
      email       text not null check (position('@' in email) > 1 and char_length(email) <= 320),
      created_at  timestamptz not null default now(),
      source      text,
      user_agent  text
    );
    -- One signup per email, case-insensitive.
    create unique index if not exists signups_email_lower_idx on signups (lower(email));

    -- Anonymous aggregate practice telemetry (was Supabase 0001). No audio, no PII.
    create table if not exists attempt_log (
      id                uuid primary key default gen_random_uuid(),
      device_id         text not null,
      app_version       text not null,
      created_at        timestamptz not null default now(),
      difficulty_id     text not null,
      difficulty_rank   int  not null,
      note_count        int  not null,
      verdict           text not null check (verdict in ('correct','incorrect')),
      matched_count     int  not null,
      wrong_count       int  not null,
      missed_count      int  not null,
      extra_count       int  not null,
      confidence        real not null,
      octave_mismatch   boolean not null default false
    );
    -- Added with fretboard input; existing rows were all microphone attempts.
    alter table attempt_log add column if not exists input_mode text not null default 'mic';
    create index if not exists attempt_log_device_idx on attempt_log (device_id, created_at);

    -- Closed-beta product events (names: EVENT_NAMES in routes/events.ts). Anonymous like
    -- attempt_log: random per-install device id, no PII. occurred_at is the client clock (events can be
    -- flushed late); created_at is when the server got it.
    create table if not exists app_events (
      id           uuid primary key default gen_random_uuid(),
      device_id    text not null,
      app_version  text not null,
      name         text not null,
      occurred_at  timestamptz not null,
      created_at   timestamptz not null default now(),
      props        jsonb not null default '{}'
    );
    -- The name list is validated by the route only: a check here made every new event a migration.
    alter table app_events drop constraint if exists app_events_name_check;
    create index if not exists app_events_device_idx on app_events (device_id, occurred_at);

    -- Durable mirror of the on-device document store (sessions/attempts/melodies/difficulty/kv).
    create table if not exists sync_documents (
      device_id          text             not null,
      collection         text             not null,
      doc_id             text             not null,
      data               jsonb            not null,
      updated_at         double precision not null,
      server_received_at timestamptz      not null default now(),
      primary key (device_id, collection, doc_id)
    );
    create index if not exists sync_documents_device_idx on sync_documents (device_id, collection);

    -- Social analytics (YouTube / Instagram): one row per published post, one snapshot per post
    -- per UTC day. Cumulative counters are stored as-is; "growth" is a difference of snapshots.
    -- NULL means "the platform does not report this", which is different from 0.
    create table if not exists social_posts (
      platform      text        not null,
      external_id   text        not null,
      title         text        not null default '',
      url           text        not null default '',
      kind          text        not null default 'video',
      duration_s    int,
      published_at  timestamptz not null,
      video_no      int,
      first_seen_at timestamptz not null default now(),
      primary key (platform, external_id)
    );
    create table if not exists social_snapshots (
      platform        text not null,
      external_id     text not null,
      day             date not null,
      views           int,
      likes           int,
      comments        int,
      shares          int,
      saves           int,
      reach           int,
      avg_watch_s     real,
      avg_watch_pct   real,
      follows         int,
      profile_visits  int,
      collected_at    timestamptz not null default now(),
      primary key (platform, external_id, day),
      foreign key (platform, external_id) references social_posts (platform, external_id)
        on delete cascade
    );
    create table if not exists social_account_snapshots (
      platform     text not null,
      day          date not null,
      followers    int,
      extra        jsonb not null default '{}',
      collected_at timestamptz not null default now(),
      primary key (platform, day)
    );
    -- Credentials that rotate (Instagram long-lived tokens expire after 60 days and are refreshed).
    create table if not exists social_tokens (
      platform   text primary key,
      value      text not null,
      expires_at timestamptz,
      updated_at timestamptz not null default now()
    );
    -- One row per collector run, so the page can say "stale / failed" instead of showing old numbers.
    create table if not exists social_runs (
      id          bigserial primary key,
      platform    text not null,
      started_at  timestamptz not null default now(),
      finished_at timestamptz,
      ok          boolean,
      posts       int,
      error       text
    );
    create index if not exists social_runs_platform_idx on social_runs (platform, started_at desc);

    -- Optional email sign-in (spec 005). Attribution of events to an account is a read-time join through
    -- device_links, so attempt_log / sync_documents stay anonymous and are never rewritten.
    create table if not exists users (
      id          uuid primary key default gen_random_uuid(),
      email       text not null check (position('@' in email) > 1 and char_length(email) <= 320),
      created_at  timestamptz not null default now()
    );
    create unique index if not exists users_email_lower_idx on users (lower(email));

    -- Not a foreign key: the account may not exist yet. Doubles as the request log for the rate limits.
    create table if not exists login_codes (
      id             uuid primary key default gen_random_uuid(),
      email          text not null,
      code_hash      text not null,
      created_at     timestamptz not null default now(),
      expires_at     timestamptz not null,
      attempts       int not null default 0,
      used_at        timestamptz,
      superseded_at  timestamptz,
      source_hash    text not null
    );
    create index if not exists login_codes_email_idx on login_codes (email, created_at desc);
    create index if not exists login_codes_source_idx on login_codes (source_hash, created_at desc);

    -- Spec 022: Google-verified email handed from the callback to the app once; only the ticket's hash is kept.
    create table if not exists google_tickets (
      ticket_hash text primary key,
      email       text not null,
      challenge   text not null,
      created_at  timestamptz not null default now(),
      expires_at  timestamptz not null,
      used_at     timestamptz
    );

    create table if not exists auth_sessions (
      token_hash  text primary key,
      user_id     uuid not null references users (id) on delete cascade,
      device_id   text not null,
      created_at  timestamptz not null default now(),
      revoked_at  timestamptz
    );
    create index if not exists auth_sessions_user_idx on auth_sessions (user_id);

    create table if not exists device_links (
      id          bigserial primary key,
      device_id   text not null,
      user_id     uuid not null references users (id) on delete cascade,
      linked_at   timestamptz not null default now(),
      unlinked_at timestamptz
    );
    create index if not exists device_links_user_idx on device_links (user_id);
    -- At most one open link per install.
    create unique index if not exists device_links_open_idx on device_links (device_id) where unlinked_at is null;

    -- A signed-in learner's progress, one table per kind of fact; deleting the account deletes it.
    create table if not exists progress_attempts (
      user_id         uuid        not null references users (id) on delete cascade,
      id              text        not null,
      session_id      text        not null,
      melody_id       text        not null,
      tune_id         text        not null,
      verdict         text        not null check (verdict in ('correct','incorrect')),
      confidence      real        not null,
      low_confidence  boolean     not null,
      timed_out       boolean     not null,
      input_mode      text        not null,
      note_results    jsonb       not null,
      created_at      timestamptz not null,
      primary key (user_id, id)
    );
    create index if not exists progress_attempts_user_idx on progress_attempts (user_id, created_at desc);
    -- Order of arrival, for pulling attempts after a cursor (spec 019); existing rows are numbered when it is added.
    alter table progress_attempts add column if not exists seq bigserial;
    create index if not exists progress_attempts_seq_idx on progress_attempts (user_id, seq);

    -- The reward system's rows (spec 019): awards, completions, mastery; one row per kind and id, pulled by seq.
    create table if not exists progress_game_rows (
      user_id  uuid   not null references users (id) on delete cascade,
      kind     text   not null check (kind in ('award','completion','mastery')),
      id       text   not null,
      data     jsonb  not null,
      seq      bigserial,
      primary key (user_id, kind, id)
    );
    create index if not exists progress_game_rows_seq_idx on progress_game_rows (user_id, seq);

    create table if not exists progress_difficulty (
      user_id        uuid        primary key references users (id) on delete cascade,
      mode           text        not null check (mode in ('adaptive','fixed')),
      adaptive_rank  int         not null,
      fixed_rank     int         not null,
      streak_kind    text        not null,
      streak_count   int         not null,
      updated_at     timestamptz not null
    );

    -- Where a learner stopped in a melody (spec 017): last write wins by updated_at; a delete is kept as a mark.
    create table if not exists progress_melodies (
      user_id     uuid        not null references users (id) on delete cascade,
      tune_id     text        not null,
      phrase      int         not null,
      phrases     int         not null,
      grades      jsonb       not null,
      deleted     boolean     not null default false,
      updated_at  timestamptz not null,
      primary key (user_id, tune_id)
    );

    -- The owner's manual daily challenges (spec 020); a day without a row uses the generator.
    create table if not exists daily_challenge_overrides (
      date         date        primary key,
      challenges   jsonb       not null,
      all_bonus_xp int         not null,
      updated_at   timestamptz not null default now()
    );

    -- Spec 024: the melody library lives here (answers stay on the server), audio in Blob by url + sha256.
    create table if not exists tunes (
      id            text        primary key check (id ~ '^[a-z0-9]{1,60}$'),
      title         text        not null,
      level         smallint    not null check (level between 1 and 9),
      tempo_bpm     real        not null check (tempo_bpm > 0),
      phrases       int[]       not null,
      notes         text        not null,
      scale         text        not null default '',
      source        text        not null default '',
      audio_url     text,
      audio_sha256  text,
      audio_bytes   int,
      hidden        boolean     not null default true,
      updated_at    timestamptz not null default now()
    );

    -- Spec 024: an account may be anonymous (a device identity, no email) until it signs in and is merged.
    alter table users alter column email drop not null;
    alter table users add column if not exists anonymous boolean not null default false;

    -- Spec 024: every phrase check, idempotent by the client's check_id.
    create table if not exists phrase_checks (
      user_id      uuid        not null references users (id) on delete cascade,
      check_id     text        not null,
      tune_id      text        not null,
      phrase       smallint    not null,
      attempt_no   int         not null,
      played       smallint[]  not null,
      note_results jsonb       not null,
      accuracy     smallint    not null,
      passed       boolean     not null,
      xp           int         not null default 0,
      payout       jsonb       not null default '{}',
      local_day    date        not null,
      checked_at   timestamptz not null,
      received_at  timestamptz not null default now(),
      primary key (user_id, check_id)
    );
    create index if not exists phrase_checks_phrase_idx on phrase_checks (user_id, tune_id, phrase);
    create index if not exists phrase_checks_day_idx on phrase_checks (user_id, local_day);

    -- Spec 024: hints and revealed answers are recorded by the server that revealed them.
    create table if not exists phrase_events (
      user_id  uuid        not null references users (id) on delete cascade,
      tune_id  text        not null,
      phrase   smallint    not null,
      kind     text        not null check (kind in ('hint','answer')),
      at       timestamptz not null default now(),
      primary key (user_id, tune_id, phrase, kind)
    );

    -- Spec 024: the XP ledger. Total XP is its sum; a key is paid once per account.
    create table if not exists xp_ledger (
      user_id    uuid        not null references users (id) on delete cascade,
      key        text        not null,
      kind       text        not null check (kind in ('phrase','challenge','daily-all','legacy')),
      xp         int         not null check (xp >= 0),
      breakdown  jsonb       not null default '{}',
      local_day  date        not null,
      at         timestamptz not null,
      seq        bigserial,
      primary key (user_id, key)
    );
    create index if not exists xp_ledger_day_idx on xp_ledger (user_id, local_day);

    -- Spec 024: base XP used toward the daily cap, per account and local day.
    create table if not exists daily_xp (
      user_id    uuid not null references users (id) on delete cascade,
      local_day  date not null,
      base_xp    real not null default 0,
      primary key (user_id, local_day)
    );

    -- Spec 025: who is Pro. One row per account and source (store = Google Play via RevenueCat, owner = a grant).
    create table if not exists entitlements (
      user_id     uuid not null references users (id) on delete cascade,
      source      text not null check (source in ('store','owner')),
      plan        text not null check (plan in ('yearly','monthly','owner')),
      status      text not null check (status in ('trial','active','grace','expired')),
      since       timestamptz not null,
      expires_at  timestamptz,
      will_renew  boolean not null default false,
      reason      text,
      updated_at  timestamptz not null,
      primary key (user_id, source)
    );

    -- Spec 025: what the store told us, one row per RevenueCat event (event_id makes the webhook idempotent).
    create table if not exists store_events (
      event_id          text primary key,
      user_id           uuid references users (id) on delete set null,
      type              text not null,
      plan              text,
      price_micros      bigint,
      currency          text,
      price_usd_micros  bigint,
      is_trial          boolean not null default false,
      occurred_at       timestamptz not null,
      expires_at        timestamptz,
      sandbox           boolean not null default false,
      received_at       timestamptz not null default now()
    );
    alter table store_events add column if not exists sandbox boolean not null default false;
    create index if not exists store_events_user_idx on store_events (user_id);
    create index if not exists store_events_time_idx on store_events (occurred_at);

    -- Spec 025: owner-editable switches (free_max_level, paywall_enforced).
    create table if not exists app_settings (
      key         text primary key,
      value       jsonb not null,
      updated_at  timestamptz not null default now()
    );

    -- Owner's view: attempt_log with the account each row belongs to (data-model.md "Attribution rule").
    -- A row before a device's first link belongs to whoever linked first; otherwise to the link that was
    -- open at its time; a gap after sign-out is anonymous (user_id / email are null).
    create or replace view attempt_log_attributed as
    select a.id, a.device_id, a.created_at, a.difficulty_id, a.verdict, a.input_mode, u.id as user_id, u.email
    from attempt_log a
    left join lateral (
      select l.user_id
      from device_links l
      where l.device_id = a.device_id
        and (
          (l.linked_at <= a.created_at and (l.unlinked_at is null or a.created_at < l.unlinked_at))
          or (a.created_at < l.linked_at
              and not exists (select 1 from device_links p where p.device_id = l.device_id and p.linked_at < l.linked_at))
        )
      order by l.linked_at desc
      limit 1
    ) hit on true
    left join users u on u.id = hit.user_id;
  `);
}
