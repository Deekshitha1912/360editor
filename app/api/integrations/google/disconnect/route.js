// app/api/integrations/google/disconnect/route.js
//
// DELETE → revokes the stored token with Google (best-effort — same
// "never block the row delete on it" posture as scenes DELETE's storage
// removal) and deletes the google_connections row.

import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase-server'
import { createAdminClient } from '@/lib/supabase-admin'

export async function DELETE() {
    const supabase = await createClient()
    const { data: { user }, error: authErr } = await supabase.auth.getUser()
    if (authErr || !user) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 })

    const admin = createAdminClient()
    const { data: conn } = await admin
        .from('google_connections')
        .select('access_token')
        .eq('user_id', user.id)
        .maybeSingle()

    if (conn?.access_token) {
        try {
            await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(conn.access_token)}`, { method: 'POST' })
        } catch (e) {
            console.error('[google disconnect] revoke failed (continuing):', e?.message)
        }
    }

    const { error } = await admin.from('google_connections').delete().eq('user_id', user.id)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    return NextResponse.json({ success: true })
}
