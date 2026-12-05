-- db/033_add_scene_google_photo_id.sql
--
-- Tracks which Street View Publish API photo (if any) a scene has already
-- been uploaded as. Set once a scene is successfully published via
-- POST /api/projects/[id]/publish-streetview, and used by that same route to
-- skip re-uploading a scene on a later publish run (Google doesn't offer an
-- "upsert" for photos -- a second publish should update connections/pose for
-- photos that already exist, not create duplicates).
--
-- Nullable -- most scenes won't have this set (same reasoning as db/031's
-- lat/lng: opt-in, only meaningful for a tour that has actually published to
-- Street View).
--
-- Idempotent -- apply by hand against dev, then production Supabase, same as
-- every prior migration in this file (no migration runner exists).

alter table public.scenes
    add column if not exists google_photo_id text;
