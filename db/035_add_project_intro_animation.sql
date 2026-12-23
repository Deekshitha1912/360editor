-- db/035_add_project_intro_animation.sql
--
-- Per-project switch for the tour's opening animation: the tour starts as a
-- "little planet" and flies down into the scene's saved opening view.
-- On by default, existing projects included.
--
-- Idempotent -- apply by hand against dev, then production Supabase, same as
-- every prior migration in this file (no migration runner exists).

alter table public.projects
    add column if not exists intro_animation boolean not null default true;
