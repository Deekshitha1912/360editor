// app/api/projects/[id]/publish-streetview/route.js
//
// POST → publish every scene that has a location set (scenes.lat/lng, see
// db/031) to the signed-in user's own Google Street View, via the Publish
// API, then wires up "connections" between published scenes that are linked
// by a hotspot in this app -- so Google's own Street View viewer lets people
// walk between them the same way the tour does.
//
// Idempotent per scene: a scene that already has a google_photo_id (db/033)
// is skipped on upload (Google has no "upsert photo" call -- re-uploading
// would just create a duplicate), but its connections are still recomputed
// every run, since hotspots can change after a scene was first published.
//
// This can take a while for a project with several large panoramas -- each
// one is a real upload to Google, not a cheap metadata write. maxDuration
// raises the Vercel function timeout past the Next.js default; projects with
// many scenes may still need more than one run if a single invocation's
// limit is hit (already-published scenes are skipped cheaply on a retry).
export const maxDuration = 60

import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase-server'
import { getValidAccessToken, uploadAndCreatePhoto, setPhotoConnections, StreetViewError } from '@/lib/street-view-publish'

export async function POST(_req, { params }) {
    const supabase = await createClient()
    const { data: { user }, error: authErr } = await supabase.auth.getUser()
    if (authErr || !user) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 })

    const { id } = await params

    // RLS also scopes this to the user -- the explicit .eq is belt-and-braces,
    // same as every other project-scoped route in this app.
    const { data: project } = await supabase.from('projects').select('id').eq('id', id).eq('user_id', user.id).single()
    if (!project) return NextResponse.json({ error: 'Project not found.' }, { status: 404 })

    const [{ data: scenes }, { data: hotspots }] = await Promise.all([
        supabase.from('scenes').select('id, name, url, lat, lng, google_photo_id').eq('project_id', id),
        supabase.from('hotspots').select('scene_id, target_scene_id').eq('project_id', id),
    ])

    const located = (scenes ?? []).filter(s => s.lat != null && s.lng != null)
    if (!located.length)
        return NextResponse.json({ error: 'No scenes have a location set. Open a scene\'s pin button to set one.' }, { status: 400 })

    let accessToken
    try {
        accessToken = await getValidAccessToken(user.id)
    } catch (e) {
        if (e instanceof StreetViewError) return NextResponse.json({ error: e.message, code: e.code }, { status: 400 })
        throw e
    }

    const published = []
    const failed = []

    for (const scene of located) {
        if (scene.google_photo_id) { published.push({ id: scene.id, name: scene.name, photoId: scene.google_photo_id, reused: true }); continue }
        try {
            const photoId = await uploadAndCreatePhoto(accessToken, { imageUrl: scene.url, lat: scene.lat, lng: scene.lng })
            await supabase.from('scenes').update({ google_photo_id: photoId }).eq('id', scene.id)
            published.push({ id: scene.id, name: scene.name, photoId, reused: false })
        } catch (e) {
            failed.push({ id: scene.id, name: scene.name, error: e instanceof StreetViewError ? e.message : 'Upload failed.' })
        }
    }

    // Connections: only between scenes that actually made it to Google (this
    // run or a previous one) -- a hotspot pointing at a scene with no
    // location, or one whose upload just failed, has no photoId to link to.
    const photoIdByScene = new Map(published.map(p => [p.id, p.photoId]))
    const connectionsBySceneId = new Map()
    for (const h of hotspots ?? []) {
        if (!photoIdByScene.has(h.scene_id) || !photoIdByScene.has(h.target_scene_id)) continue
        if (!connectionsBySceneId.has(h.scene_id)) connectionsBySceneId.set(h.scene_id, new Set())
        connectionsBySceneId.get(h.scene_id).add(photoIdByScene.get(h.target_scene_id))
    }

    for (const [sceneId, targets] of connectionsBySceneId) {
        try {
            await setPhotoConnections(accessToken, photoIdByScene.get(sceneId), [...targets])
        } catch (e) {
            // A connection failure doesn't undo the upload -- the photo is
            // still live on Street View, just not linked to its neighbors
            // yet. Surface it as a separate warning rather than failing the
            // whole scene.
            failed.push({ id: sceneId, name: scenes.find(s => s.id === sceneId)?.name, error: `Published, but connecting it to neighbors failed: ${e.message}` })
        }
    }

    return NextResponse.json({ published, failed, skipped: (scenes ?? []).length - located.length })
}
