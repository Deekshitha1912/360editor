// app/api/integrations/google/callback/route.js
//
// GET → Google redirects here after the user approves (or denies) consent
// on the screen ./connect/route.js sent them to. Exchanges the one-time
// `code` for tokens, looks up which Google account those tokens belong to,
// and upserts one row per user into google_connections (db/032) via the
// ADMIN client — this table has no RLS policies at all (see that
// migration's comment), so this route, already having verified the
// session, is the only legitimate way to write it.
//
// Always redirects back into the app (never renders JSON here) — this is
// the tail end of a full-page browser redirect, not a fetch() the editor's
// JS is waiting on, so there's no caller to hand a JSON error to. Success
// and failure are both communicated via a query param on that redirect.

import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase-server'
import { createAdminClient } from '@/lib/supabase-admin'
import { siteOrigin } from '@/lib/site-origin'
import { exchangeCodeForTokens, fetchGoogleEmail, STREET_VIEW_SCOPE } from '@/lib/google-oauth'

const STATE_COOKIE = 'gconn_state'
// Where the dashboard reads ?google=connected|error|denied from. Adjust if
// the "Connect Google account" entry point ever moves off the dashboard.
const RETURN_PATH = '/360editor'

export async function GET(req) {
    const origin = siteOrigin(req)
    const url = new URL(req.url)
    const code = url.searchParams.get('code')
    const state = url.searchParams.get('state')
    const err = url.searchParams.get('error') // e.g. "access_denied" if the user clicked Cancel

    const expectedState = req.cookies.get(STATE_COOKIE)?.value
    const clearStateCookie = (res) => { res.cookies.delete(STATE_COOKIE); return res }

    const fail = (reason) => clearStateCookie(
        NextResponse.redirect(`${origin}${RETURN_PATH}?google=error&reason=${encodeURIComponent(reason)}`)
    )

    if (err) return fail(err === 'access_denied' ? 'denied' : err)
    if (!code || !state) return fail('missing_params')
    if (!expectedState || state !== expectedState) return fail('bad_state')

    const supabase = await createClient()
    const { data: { user }, error: authErr } = await supabase.auth.getUser()
    if (authErr || !user) return fail('not_signed_in')

    try {
        const tokens = await exchangeCodeForTokens({ code, origin })
        // Google lets the user uncheck the sensitive-scope box on the consent
        // screen and still approve — the token exchange succeeds either way,
        // it just comes back without streetviewpublish in tokens.scope. Catch
        // that here instead of silently storing a connection that can't
        // actually publish anything.
        if (!tokens.scope?.split(' ').includes(STREET_VIEW_SCOPE)) return fail('scope_denied')
        const email = await fetchGoogleEmail(tokens.access_token)

        const admin = createAdminClient()
        const { error: dbErr } = await admin.from('google_connections').upsert({
            user_id: user.id,
            google_email: email,
            access_token: tokens.access_token,
            refresh_token: tokens.refresh_token,
            token_expiry: new Date(Date.now() + tokens.expires_in * 1000).toISOString(),
            scope: tokens.scope,
            updated_at: new Date().toISOString(),
        })
        if (dbErr) {
            console.error('[google callback] upsert failed:', dbErr.code, dbErr.message)
            return fail('save_failed')
        }

        return clearStateCookie(NextResponse.redirect(`${origin}${RETURN_PATH}?google=connected`))
    } catch (e) {
        console.error('[google callback] token exchange failed:', e.message)
        return fail('token_exchange_failed')
    }
}
