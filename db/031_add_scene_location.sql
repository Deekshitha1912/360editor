-- db/031_add_scene_location.sql
--
-- Real-world GPS coordinates for a scene's panorama, distinct from
-- initial_yaw/initial_pitch/initial_hfov (which are relative camera framing,
-- not position). First step toward publishing a tour to Google's Street View
-- Publish API, which requires each photo's lat/lng -- nothing reads or
-- writes these yet beyond the editor's own scene-location field; the publish
-- flow itself is a later migration.
--
-- Nullable -- most scenes won't have this set (it's opt-in per scene, only
-- useful for a tour that intends to publish to Street View), and null reads
-- honestly as "no location set" rather than overloading 0,0 (a real place,
-- off the coast of West Africa) as "unset". Same nullable-column precedent
-- as db/015 (reference_plan) and db/013/014.
--
-- double precision, not numeric -- these are read/written as plain JS
-- numbers throughout (like initial_yaw/pitch), never used in exact/currency
-- math, so the extra precision and row size of `numeric` buys nothing here.
--
-- Range-checked rather than trusting the editor's UI to keep values sane --
-- same reasoning as polygons_label_len etc. in db/001: a constraint here is
-- the one place that's true no matter what ever writes to this column.
--
-- Idempotent -- apply by hand against dev, then production Supabase, same as
-- every prior migration in this file (no migration runner exists).

alter table public.scenes
    add column if not exists lat double precision,
    add column if not exists lng double precision;

alter table public.scenes
    drop constraint if exists scenes_lat_range,
    drop constraint if exists scenes_lng_range;

alter table public.scenes
    add constraint scenes_lat_range check (lat is null or (lat >= -90  and lat <= 90)),
    add constraint scenes_lng_range check (lng is null or (lng >= -180 and lng <= 180));
