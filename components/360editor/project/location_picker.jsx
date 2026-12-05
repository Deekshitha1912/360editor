'use client'
// components/360editor/project/location_picker.jsx
//
// Map-based lat/lng picker for a scene's real-world GPS position (replaces
// the old plain-text-coordinates overlay in scene_panel.jsx). This is the
// position Google's Street View Publish API needs for each panorama — see
// db/031_add_scene_location.sql and app/api/integrations/google/*.
//
// Only ever rendered via next/dynamic({ssr:false}) from scene_panel.jsx —
// Leaflet touches `window` at import time and has no SSR support.

import { useState } from 'react'
import { MapContainer, TileLayer, Marker, useMapEvents } from 'react-leaflet'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import { Spinner } from './editor_modals'

// A plain divIcon with inline SVG instead of Leaflet's default marker images —
// avoids the well-known "broken marker icon" bundler issue (Leaflet's default
// icon URLs resolve relative to its own CSS, not the app's static assets) and
// matches the pin glyph already used for this feature in scene_panel.jsx.
const pinIcon = L.divIcon({
    className: '',
    html: `<svg width="30" height="30" viewBox="0 0 24 24" fill="#4f46e5" stroke="white" stroke-width="1.5" style="filter:drop-shadow(0 1px 2px rgba(0,0,0,.4))">
        <path d="M12 21s-7-6.1-7-11.5a7 7 0 0 1 14 0C19 14.9 12 21 12 21z"/>
        <circle cx="12" cy="9.5" r="2.6" fill="white" stroke="none"/>
    </svg>`,
    iconSize: [30, 30],
    iconAnchor: [15, 29],
})

// India's rough centroid — just a reasonable default pan/zoom when a scene
// has no location yet, not a claim about where any given project actually is.
const DEFAULT_CENTER = [20.5937, 78.9629]

function ClickToPlace({ onPick }) {
    useMapEvents({ click(e) { onPick(e.latlng.lat, e.latlng.lng) } })
    return null
}

export default function LocationModal({ scene, onSave, onClose, saving, error }) {
    const hasLocation = scene.lat != null && scene.lng != null
    const [lat, setLat] = useState(hasLocation ? scene.lat : DEFAULT_CENTER[0])
    const [lng, setLng] = useState(hasLocation ? scene.lng : DEFAULT_CENTER[1])
    const [search, setSearch] = useState('')
    const [searching, setSearching] = useState(false)
    const [searchError, setSearchError] = useState('')
    const [mapKey, setMapKey] = useState(0) // bump to force MapContainer to re-center after a search jump

    function pick(la, ln) { setLat(la); setLng(ln) }

    // Nominatim (OpenStreetMap's free geocoder) — no API key, but its usage
    // policy expects a low, human-triggered request rate, so this only runs
    // on explicit Search clicks/Enter, never as the user types.
    async function runSearch() {
        const q = search.trim()
        if (!q) return
        setSearching(true)
        setSearchError('')
        try {
            const res = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`)
            const results = await res.json()
            if (!results?.length) { setSearchError('No match for that address.'); return }
            pick(parseFloat(results[0].lat), parseFloat(results[0].lon))
            setMapKey(k => k + 1)
        } catch {
            setSearchError('Search failed — check your connection.')
        } finally {
            setSearching(false)
        }
    }

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4">
            <div className="bg-white rounded-2xl border border-editor-border shadow-2xl p-6 w-full max-w-[560px] max-h-[90vh] overflow-y-auto space-y-3">
                <div className="flex items-center justify-between">
                    <p className="text-editor-lg font-semibold text-editor-ink">Set "{scene.name}"'s location</p>
                    <button onClick={onClose} className="text-editor-ink-dim hover:text-editor-ink transition-colors">
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M18 6L6 18M6 6l12 12"/></svg>
                    </button>
                </div>
                <p className="text-editor-sm text-editor-ink-muted -mt-1">
                    Click the map, or drag the pin, to mark where this panorama was really taken. Needed for publishing to Google Street View.
                </p>

                <div className="flex gap-2">
                    <input
                        type="text" value={search} placeholder="Search an address to jump there…"
                        onChange={e => setSearch(e.target.value)}
                        onKeyDown={e => { if (e.key === 'Enter') runSearch() }}
                        className="flex-1 h-8 border border-editor-border rounded-lg px-2.5 text-editor-base focus:outline-none focus:border-editor-primary"
                    />
                    <button onClick={runSearch} disabled={searching}
                            className="h-8 px-3 rounded-lg border border-editor-border text-editor-sm font-semibold text-editor-ink-muted hover:bg-editor-subtle transition-colors disabled:opacity-50 flex items-center gap-1.5">
                        {searching ? <Spinner size={11}/> : 'Search'}
                    </button>
                </div>
                {searchError && <p className="text-editor-xs text-red-500 -mt-1.5">{searchError}</p>}

                <div className="rounded-xl overflow-hidden border border-editor-border h-[320px]">
                    <MapContainer key={mapKey} center={[lat, lng]} zoom={hasLocation ? 17 : 5} style={{ height: '100%', width: '100%' }}>
                        <TileLayer
                            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                        />
                        <Marker position={[lat, lng]} icon={pinIcon} draggable
                                eventHandlers={{ dragend: e => { const p = e.target.getLatLng(); pick(p.lat, p.lng) } }}/>
                        <ClickToPlace onPick={pick}/>
                    </MapContainer>
                </div>

                <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                        <label className="text-editor-xs text-editor-ink-muted uppercase tracking-wider">Latitude</label>
                        <input type="number" step="any" value={lat}
                               onChange={e => setLat(e.target.value === '' ? '' : Number(e.target.value))}
                               className="w-full h-8 border border-editor-border rounded-lg px-2.5 text-editor-base font-mono focus:outline-none focus:border-editor-primary"/>
                    </div>
                    <div className="space-y-1">
                        <label className="text-editor-xs text-editor-ink-muted uppercase tracking-wider">Longitude</label>
                        <input type="number" step="any" value={lng}
                               onChange={e => setLng(e.target.value === '' ? '' : Number(e.target.value))}
                               className="w-full h-8 border border-editor-border rounded-lg px-2.5 text-editor-base font-mono focus:outline-none focus:border-editor-primary"/>
                    </div>
                </div>

                {error && <p className="text-editor-xs text-red-500">{error}</p>}

                <div className="flex gap-2 pt-1">
                    <button onClick={onClose} disabled={saving}
                            className="flex-1 h-9 text-editor-base rounded-xl border border-editor-border text-editor-ink-muted hover:bg-editor-subtle transition-colors disabled:opacity-40">
                        Cancel
                    </button>
                    {hasLocation && (
                        <button onClick={() => onSave(null, null)} disabled={saving}
                                className="h-9 px-3 text-editor-base rounded-xl border border-red-200 text-red-500 hover:bg-red-50 transition-colors disabled:opacity-40">
                            Clear
                        </button>
                    )}
                    <button onClick={() => onSave(lat, lng)} disabled={saving || lat === '' || lng === ''}
                            className="flex-1 h-9 text-editor-base rounded-xl bg-editor-primary text-white font-semibold hover:bg-editor-primary-hover disabled:opacity-50 flex items-center justify-center gap-1.5 transition-colors">
                        {saving ? <><Spinner/>Saving…</> : 'Save location'}
                    </button>
                </div>
            </div>
        </div>
    )
}
