-- db/034_add_project_start_scene.sql
--
-- Which scene a tour opens on. Until now the first scene was always the
-- oldest upload (scenes ordered by created_at), with no way to change it
-- short of deleting and re-uploading. Set from the editor's scene list
-- ("Set as start scene") via PATCH /api/projects/[id].
--
-- Nullable -- null keeps the old behaviour (oldest scene first), so existing
-- projects and already-published snapshots are unaffected.
--
-- on delete set null -- deleting the start scene falls back to the oldest
-- remaining scene instead of leaving a dangling id.
--
-- Idempotent -- apply by hand against dev, then production Supabase, same as
-- every prior migration (no migration runner exists).

alter table public.projects
    add column if not exists start_scene_id uuid
        references public.scenes(id) on delete set null;
