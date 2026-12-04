// app/api/integrations/google/connect/route.js
//
// GET → redirects the signed-in user to Google's OAuth consent screen, to
// grant this app permission to publish Street View panoramas on their
// behalf. The other half of this round trip is ./callback/route.js.
//
// A random nonce goes out in both the `state` param AND a short-lived
// httpOnly cookie; the callback checks they match before trusting the
// `code` Google hands back — standard OAuth CSRF protection (without it, an
// attacker could trick a signed-in victim into completing an OAuth flow
// the attacker initiated, linking the VICTIM's 360editor account to the
// ATTACKER's Google account).

import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase-server'
import { siteOrigin } from '@/lib/site-origin'
import { buildAuthUrl } from '@/lib/google-oauth'

const STATE_COOKIE = 'gconn_state'

export async function GET(req) {
    const supabase = await createClient()
    const { data: { user }, error: authErr } = await supabase.auth.getUser()
    if (authErr || !user) return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 })

    try {
        const state = crypto.randomUUID()
        const authUrl = buildAuthUrl({ origin: siteOrigin(req), state })
        const res = NextResponse.redirect(authUrl)
        res.cookies.set(STATE_COOKIE, state, {
            httpOnly: true, secure: true, sameSite: 'lax', maxAge: 600, path: '/',
        })
        return res
    } catch (err) {
        // Most likely GOOGLE_OAUTH_CLIENT_ID isn't set yet — surface that
        // plainly instead of redirecting into a broken Google URL.
        return NextResponse.json({ error: err.message || 'Could not start Google sign-in.' }, { status: 500 })
    }
}
