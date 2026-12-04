// app/api/integrations/google/status/route.js
//
// GET → { connected: false } or { connected: true, email }. Never returns
// the stored access/refresh tokens themselves — this is purely for the
// dashboard to render "Connect Google account" vs "Connected as x@gmail.com".

import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase-server'
import { createAdminClient } from '@/lib/supabase-admin'

export async function GET() {
    const supabase = await createClient()
    const { data: { user }, error: authErr } = await supabase.auth.getUser()
    if (authErr || !user) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 })

    const admin = createAdminClient()
    const { data, error } = await admin
        .from('google_connections')
        .select('google_email')
        .eq('user_id', user.id)
        .maybeSingle()

    if (error) {
        console.error('[google status] lookup failed:', error.code, error.message)
        // A missing table (migration not yet applied) reads as "not connected"
        // rather than a 500 — this endpoint is polled by the dashboard on
        // every load, and the feature being unconfigured shouldn't be loud.
        return NextResponse.json({ connected: false })
    }

    return NextResponse.json(data ? { connected: true, email: data.google_email } : { connected: false })
}
