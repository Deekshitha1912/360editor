// app/api/projects/[id]/duplicate/route.js
//
// POST → make a full, independent copy of one of the user's own tours:
// the project, its scenes, hotspots and zones, AND every image file they use
// (panoramas, logos, overlay/icon images). The files are copied, not shared,
// so deleting a scene or logo in either project never breaks the other.
//
// Every internal reference is re-pointed at the copies: hotspot/zone
// targets, toggle targets, the start scene, scene-scoped logos and
// cover-ups. The copy starts unpublished, named "<name> (copy)".
//
// Costs one credit, same as creating a tour (POST /api/projects), refunded
// if the copy fails. All-or-nothing: a failure part-way deletes whatever was
// already created, rows and files.

import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase-server'
import { createAdminClient } from '@/lib/supabase-admin'
import { consumeCredit, refundCredit } from '@/lib/credits'

const BUCKET = 'scenes'
const MARKER = `/object/public/${BUCKET}/`
const COPY_BATCH = 6

export async function POST(_req, { params }) {
    const supabase = await createClient()
    const { data: { user }, error: authErr } = await supabase.auth.getUser()
    if (authErr || !user) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 })

    const { id: src } = await params

    // Ownership: the session client only ever sees the user's own rows (RLS),
    // and the user_id filter makes that explicit.
    const { data: project, error: projErr } = await supabase
        .from('projects').select('*').eq('id', src).eq('user_id', user.id).maybeSingle()
    if (projErr) return NextResponse.json({ error: 'Could not load the tour.' }, { status: 500 })
    if (!project) return NextResponse.json({ error: 'Tour not found.' }, { status: 404 })

    const [scenesRes, hotspotsRes, polygonsRes] = await Promise.all([
        supabase.from('scenes').select('*').eq('project_id', src).order('created_at'),
        supabase.from('hotspots').select('*').eq('project_id', src),
        supabase.from('polygons').select('*').eq('project_id', src),
    ])
    const loadErr = scenesRes.error || hotspotsRes.error || polygonsRes.error
    if (loadErr) {
        console.error('[duplicate] load failed:', loadErr.message)
        return NextResponse.json({ error: 'Could not load the tour.' }, { status: 500 })
    }
    const scenes = scenesRes.data ?? []
    const hotspots = hotspotsRes.data ?? []
    const polygons = polygonsRes.data ?? []

    if (!await consumeCredit(user.id, 'project_duplicate', src)) {
        return NextResponse.json(
            { error: 'You have no credits left. Buy a plan to duplicate a tour.' },
            { status: 402 }
        )
    }

    const dst = crypto.randomUUID()
    const admin = createAdminClient()
    const copiedFiles = []
    let projectCreated = false

    try {
        // ── 1. Copy the files ────────────────────────────────────────────
        // A tour's own files all live under one of three prefixes, each
        // carrying the project id (see scenes/upload-url, projects/[id]/logo,
        // projects/[id]/overlay-image). Any of them referenced anywhere in
        // the tour's data is copied to the same name with the new id.
        const prefixes = [`${src}/`, `logos/${src}-`, `overlays/${src}-`]
        const isOwn = p => prefixes.some(pre => p.startsWith(pre))
        const paths = new Set()
        for (const s of scenes) if (s.storage_path && isOwn(s.storage_path)) paths.add(s.storage_path)
        const everything = JSON.stringify({ project, scenes, hotspots, polygons })
        const urlRe = new RegExp(MARKER.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&') + '([^"\\s?#]+)', 'g')
        for (const m of everything.matchAll(urlRe)) {
            let p
            try { p = decodeURIComponent(m[1]) } catch { p = m[1] }
            if (isOwn(p)) paths.add(p)
        }

        const list = [...paths]
        for (let i = 0; i < list.length; i += COPY_BATCH) {
            await Promise.all(list.slice(i, i + COPY_BATCH).map(async from => {
                const to = from.replace(src, dst)
                const { error } = await admin.storage.from(BUCKET).copy(from, to)
                if (error) {
                    // A file already missing from storage is already broken
                    // in the original too: carry on rather than fail the copy.
                    if (String(error.statusCode) === '404' || /not.?found/i.test(error.message || '')) return
                    throw new Error(`Could not copy an image (${from}): ${error.message}`)
                }
                copiedFiles.push(to)
            }))
        }

        // ── 2. Build the new rows ────────────────────────────────────────
        // Fresh ids for every scene/hotspot/zone, swapped in by text across
        // each whole row, so references buried in JSON columns (overlays'
        // and cover-ups' scene_id, toggle targets) follow along with the
        // plain FK columns. The file prefixes are swapped the same way, so
        // both storage_path and every public URL point at the copied files.
        // The project's own id is deliberately NOT swapped globally — the
        // rows get project_id set explicitly instead.
        const swaps = []
        for (const row of [...scenes, ...hotspots, ...polygons]) swaps.push([row.id, crypto.randomUUID()])
        const newId = new Map(swaps)
        for (const pre of prefixes) swaps.push([pre, pre.replace(src, dst)])
        const remap = row => {
            let t = JSON.stringify(row)
            for (const [a, b] of swaps) t = t.split(a).join(b)
            return JSON.parse(t)
        }

        const newProject = remap(project)
        delete newProject.created_at
        Object.assign(newProject, {
            id: dst,
            user_id: user.id,
            name: `${project.name} (copy)`.slice(0, 120),
            slug: null,
            published_at: null,
            published_payload: null,
            publish_cycle_started_at: null,
            start_scene_id: null,           // set once the scenes exist
        })
        // created_at kept on scenes: the tour orders scenes by it.
        const newScenes = scenes.map(s => ({ ...remap(s), project_id: dst, google_photo_id: null }))
        const newHotspots = hotspots.map(h => ({ ...remap(h), project_id: dst }))
        const newPolygons = polygons.map(z => ({ ...remap(z), project_id: dst }))

        // ── 3. Insert (as the user, under RLS) ───────────────────────────
        const { error: pErr } = await supabase.from('projects').insert(newProject)
        if (pErr) throw new Error(pErr.message)
        projectCreated = true

        if (newScenes.length) {
            const { error } = await supabase.from('scenes').insert(newScenes)
            if (error) throw new Error(error.message)
        }
        if (newHotspots.length) {
            const { error } = await supabase.from('hotspots').insert(newHotspots)
            if (error) throw new Error(error.message)
        }
        if (newPolygons.length) {
            const { error } = await supabase.from('polygons').insert(newPolygons)
            if (error) throw new Error(error.message)
        }
        const startId = project.start_scene_id && newId.get(project.start_scene_id)
        if (startId) {
            const { error } = await supabase.from('projects').update({ start_scene_id: startId }).eq('id', dst)
            if (error) throw new Error(error.message)
        }

        return NextResponse.json({
            project: { id: dst, name: newProject.name, created_at: new Date().toISOString(), published_at: null, publish_cycle_started_at: null },
            copied: { scenes: newScenes.length, hotspots: newHotspots.length, zones: newPolygons.length, files: copiedFiles.length },
        }, { status: 201 })
    } catch (err) {
        console.error('[duplicate] failed, rolling back:', err.message)
        if (projectCreated) {
            for (const t of ['polygons', 'hotspots', 'scenes']) {
                try { await supabase.from(t).delete().eq('project_id', dst) } catch {}
            }
            try { await supabase.from('projects').delete().eq('id', dst).eq('user_id', user.id) } catch {}
        }
        if (copiedFiles.length) {
            try { await admin.storage.from(BUCKET).remove(copiedFiles) } catch {}
        }
        await refundCredit(user.id, 'project_duplicate_refund', src)
        return NextResponse.json({ error: `Could not duplicate the tour: ${err.message}` }, { status: 500 })
    }
}
