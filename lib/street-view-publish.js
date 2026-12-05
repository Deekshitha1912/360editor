// lib/street-view-publish.js
//
// The actual publish job: takes a scene's panorama + its lat/lng and uploads
// it to Google's Street View Publish API under the connected user's own
// Google account, then links scenes that are connected to each other in this
// app (hotspots) as "connections" on Google's side too -- mirrors the
// nav-arrow graph the user already built, so Google's own Street View viewer
// lets people walk between these panoramas the same way the tour does.
//
// Used only by app/api/projects/[id]/publish-streetview/route.js, which has
// already verified the requesting user owns the project before calling in
// here. google_connections has no RLS policies (see db/032) -- getValidAccessToken
// uses the ADMIN client for that reason, same as the OAuth routes do.

import { createAdminClient } from '@/lib/supabase-admin'
import { refreshAccessToken, STREET_VIEW_SCOPE } from '@/lib/google-oauth'

const API_BASE = 'https://streetviewpublish.googleapis.com/v1'

// A typed error so the route can tell "not connected" apart from "Google
// rejected the upload" apart from "network blip" and respond accordingly,
// instead of every failure collapsing into one generic 500.
export class StreetViewError extends Error {
    constructor(message, code) {
        super(message)
        this.code = code // 'not_connected' | 'scope_missing' | 'refresh_failed' | 'upload_failed'
    }
}

// Returns a live access token for this user's connected Google account,
// refreshing it first if it's expired (or about to, within 60s) -- never
// hands back a token that's likely to die mid-request. Persists a refreshed
// token back onto the row so the next call doesn't refresh again for no
// reason.
export async function getValidAccessToken(userId) {
    const admin = createAdminClient()
    const { data: conn } = await admin
        .from('google_connections')
        .select('access_token, refresh_token, token_expiry, scope')
        .eq('user_id', userId)
        .maybeSingle()

    if (!conn) throw new StreetViewError('Connect your Google account first (see the avatar menu).', 'not_connected')
    if (!conn.scope?.split(' ').includes(STREET_VIEW_SCOPE))
        throw new StreetViewError('Your Google connection doesn\'t have Street View permission. Disconnect and reconnect, checking that box this time.', 'scope_missing')

    const expiresSoon = new Date(conn.token_expiry).getTime() - Date.now() < 60_000
    if (!expiresSoon) return conn.access_token

    try {
        const refreshed = await refreshAccessToken(conn.refresh_token)
        await admin.from('google_connections').update({
            access_token: refreshed.access_token,
            token_expiry: new Date(Date.now() + refreshed.expires_in * 1000).toISOString(),
            updated_at: new Date().toISOString(),
        }).eq('user_id', userId)
        return refreshed.access_token
    } catch (e) {
        throw new StreetViewError(`Could not refresh your Google connection (${e.message}). Disconnect and reconnect.`, 'refresh_failed')
    }
}

// Uploads one panorama's bytes and creates its Street View photo. Returns
// the new photoId (a plain string) Google assigned.
export async function uploadAndCreatePhoto(accessToken, { imageUrl, lat, lng }) {
    const startRes = await fetch(`${API_BASE}/photo:startUpload`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}` },
    })
    const startData = await startRes.json().catch(() => ({}))
    if (!startRes.ok || !startData.uploadUrl)
        throw new StreetViewError(startData?.error?.message || 'Could not start the upload with Google.', 'upload_failed')

    // Stream the panorama straight from its own storage URL to Google's
    // upload URL -- no need to buffer the whole (often tens-of-MB)
    // equirectangular image in this function's own memory.
    const imageRes = await fetch(imageUrl)
    if (!imageRes.ok || !imageRes.body)
        throw new StreetViewError(`Could not fetch the panorama image (${imageRes.status}).`, 'upload_failed')

    const putRes = await fetch(startData.uploadUrl, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'image/jpeg' },
        body: imageRes.body,
        duplex: 'half', // required by undici/fetch when body is a ReadableStream
    })
    if (!putRes.ok) {
        const detail = await putRes.text().catch(() => '')
        throw new StreetViewError(`Google rejected the image upload (${putRes.status}): ${detail.slice(0, 200)}`, 'upload_failed')
    }

    const createRes = await fetch(`${API_BASE}/photo`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
            uploadReference: { uploadUrl: startData.uploadUrl },
            pose: { latLngPair: { latitude: lat, longitude: lng } },
        }),
    })
    const photo = await createRes.json().catch(() => ({}))
    if (!createRes.ok || !photo?.photoId?.id)
        throw new StreetViewError(photo?.error?.message || 'Google rejected the photo.', 'upload_failed')

    return photo.photoId.id
}

// Sets the full connection list for one photo (Google replaces whatever was
// there, it doesn't merge) -- called once per photo after every photo in the
// batch has a Google photoId, so a connection can point at a photo created
// later in the same run.
export async function setPhotoConnections(accessToken, photoId, connectedPhotoIds) {
    if (!connectedPhotoIds.length) return
    const res = await fetch(`${API_BASE}/photo/${photoId}?updateMask=connections`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
            photoId: { id: photoId },
            connections: connectedPhotoIds.map(id => ({ target: { id } })),
        }),
    })
    if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new StreetViewError(data?.error?.message || 'Google rejected the photo connections.', 'upload_failed')
    }
}
