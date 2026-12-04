// lib/site-origin.js
//
// Extracted from app/api/projects/[id]/publish/route.js, which had this
// inline — now the Google OAuth routes need the exact same thing (building
// a redirect_uri that must byte-for-byte match what's registered in Google
// Cloud Console), so it's worth the one shared copy over a third inline
// duplicate.

export function siteOrigin(req) {
    const configured = process.env.NEXT_PUBLIC_SITE_URL
    if (configured) return configured.replace(/\/+$/, '')
    return new URL(req.url).origin
}
