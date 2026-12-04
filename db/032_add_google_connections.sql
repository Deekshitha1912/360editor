-- db/032_add_google_connections.sql
--
-- One Google account connection per 360editor user, for publishing panoramas
-- to the Street View Publish API on their behalf (see db/031's comment --
-- this is the next piece: scenes now have somewhere to hold a location,
-- this gives a user somewhere to hold the OAuth grant that will actually
-- upload them).
--
-- Deliberately account-level (keyed by user_id), not per-project: you
-- connect your Google account once, then any project's scenes can be
-- published through it. A user can only have one row -- connecting again
-- overwrites it (see the callback route's upsert).
--
-- access_token/refresh_token are plaintext columns, which is a real
-- trade-off, not an oversight: this repo has no column-level encryption
-- helper yet, and adding one is a separate piece of work. What keeps this
-- acceptable for now is that the table has NO row-level-security policies
-- at all (RLS is enabled, but zero policies means every role is denied by
-- default, same deny-by-default posture as leaving a table RLS-enabled with
-- no grants) -- every read and write goes through supabase-admin.js from a
-- route handler that has ALREADY verified the session user, mirroring the
-- existing "privileged ops that can't run as the user" pattern the README
-- documents for supabase-admin.js. No anon/publishable-key path, and no
-- browser code, can ever reach this table. If this table's exposure ever
-- grows (e.g. an admin UI listing connections across users), revisit
-- encrypting these at rest before that ships.
--
-- Idempotent -- apply by hand against dev, then production Supabase, same as
-- every prior migration in this file (no migration runner exists).

create table if not exists public.google_connections (
    user_id        uuid primary key references auth.users(id) on delete cascade,
    google_email   text not null,
    access_token   text not null,
    refresh_token  text not null,
    token_expiry   timestamptz not null,
    scope          text not null default 'https://www.googleapis.com/auth/streetviewpublish',
    created_at     timestamptz not null default now(),
    updated_at     timestamptz not null default now()
);

alter table public.google_connections enable row level security;
-- No policies on purpose -- see the comment above. Every access path is
-- supabase-admin.js from an already-session-checked route handler.
