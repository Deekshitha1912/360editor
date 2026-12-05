// lib/google-oauth.js
//
// The OAuth 2.0 authorization-code flow against Google, scoped for one
// purpose: letting a 360editor user grant this app permission to publish
// panoramas to THEIR Google account via the Street View Publish API. Used by
// app/api/integrations/google/connect/route.js (buildAuthUrl),
// app/api/integrations/google/callback/route.js (exchangeCodeForTokens,
// fetchGoogleEmail), and lib/street-view-publish.js (refreshAccessToken, for
// turning a stored refresh_token back into a live access_token once the
// original one expires).

const AUTH_URL  = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const USERINFO_URL = 'https://www.googleapis.com/oauth2/v3/userinfo'

// The ONE scope this integration asks for. Google shows this to the user on
// the consent screen verbatim, so keep it exactly this and nothing broader
// ("profile"/"email" below are separate, non-sensitive scopes Google always
// includes implicitly for openid-less userinfo access — see fetchGoogleEmail).
export const STREET_VIEW_SCOPE = 'https://www.googleapis.com/auth/streetviewpublish'

function requireEnv(name) {
    const value = process.env[name]
    if (!value) throw new Error(`${name} is not set — Google Street View publishing isn't configured yet.`)
    return value
}

export function redirectUri(origin) {
    return `${origin}/api/integrations/google/callback`
}

// state is a random nonce the caller generates and verifies itself (CSRF
// protection) — this function doesn't generate or check it, just carries it
// through to Google and back.
export function buildAuthUrl({ origin, state }) {
    const clientId = requireEnv('GOOGLE_OAUTH_CLIENT_ID')
    const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri(origin),
        response_type: 'code',
        // email: so fetchGoogleEmail can label the connection with WHICH
        // Google account got connected, for the disconnect/status UI.
        scope: `${STREET_VIEW_SCOPE} email`,
        access_type: 'offline', // request a refresh_token, not just a short-lived access_token
        prompt: 'consent',      // force the consent screen every time, so a refresh_token is
                                 // always returned — Google only sends one on the FIRST consent
                                 // otherwise, and this app needs one every time someone (re)connects
        state,
    })
    return `${AUTH_URL}?${params.toString()}`
}

// Returns { access_token, refresh_token, expires_in, scope } or throws with
// Google's own error description.
export async function exchangeCodeForTokens({ code, origin }) {
    const clientId = requireEnv('GOOGLE_OAUTH_CLIENT_ID')
    const clientSecret = requireEnv('GOOGLE_OAUTH_CLIENT_SECRET')

    const res = await fetch(TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
            code,
            client_id: clientId,
            client_secret: clientSecret,
            redirect_uri: redirectUri(origin),
            grant_type: 'authorization_code',
        }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data?.error_description || data?.error || 'Google rejected the authorization code.')
    if (!data.refresh_token)
        throw new Error('Google did not return a refresh token. Disconnect and reconnect to force a fresh consent.')
    return data
}

// Returns { access_token, expires_in } (no new refresh_token -- Google
// doesn't reissue one on a refresh grant, the original stays valid until the
// user revokes access or disconnects).
export async function refreshAccessToken(refreshToken) {
    const clientId = requireEnv('GOOGLE_OAUTH_CLIENT_ID')
    const clientSecret = requireEnv('GOOGLE_OAUTH_CLIENT_SECRET')

    const res = await fetch(TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
            refresh_token: refreshToken,
            client_id: clientId,
            client_secret: clientSecret,
            grant_type: 'refresh_token',
        }),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data?.error_description || data?.error || 'Google rejected the refresh token.')
    return data
}

export async function fetchGoogleEmail(accessToken) {
    const res = await fetch(USERINFO_URL, { headers: { Authorization: `Bearer ${accessToken}` } })
    const data = await res.json().catch(() => ({}))
    if (!res.ok || !data.email) throw new Error('Could not read the connected Google account\'s email.')
    return data.email
}
