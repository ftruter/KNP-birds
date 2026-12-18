import { NO_STORE } from './cache.js'
import { indexRows } from './guide.js'
import { jsonBody } from './respond.js'
import { readDocument } from './store.js'

export const SIGHTINGS_PATH = '/api/sightings'
export const SIGHTINGS_DATABASE = 'knp-birds-sightings'
export const LOCATION_SOURCES = ['exif', 'gps', 'manual', 'declined']
export const SIGHTING_CHANNELS = ['sound', 'photo']
export const SIGHTING_BATCH = 20
export const SIGHTING_BODY_MAX = 32 * 1024
export const SIGHTING_LIMIT_DEFAULT = 200
export const SIGHTING_LIMIT_MAX = 500
export const SIGHTING_RADIUS_MAX_KM = 2000
const PAST_MS = 400 * 24 * 60 * 60 * 1000
const FUTURE_MS = 10 * 60 * 1000
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const OBSERVED_AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/

const COLUMNS = `id, species_slug AS speciesSlug, species_name AS speciesName,
  confidence, latitude, longitude, location_source AS locationSource,
  observed_at AS observedAt, channel`

const HAVERSINE = `(6371.0 * acos(min(1.0, max(-1.0,
  cos(radians(?)) * cos(radians(latitude)) * cos(radians(longitude) - radians(?))
  + sin(radians(?)) * sin(radians(latitude))))))`

const SECURITY = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'content-language': 'en',
}

/**
 * The place panel on both identify pages. The script in
 * src/client/sightings.js shows it when a sighting has no EXIF position
 * and the browser did not share one.
 */
export const sightingPlaceHtml =
  () => `<div id="identify-place" class="identify-place" hidden>
<p id="identify-place-note"></p>
<div class="identify-actions">
<button type="button" id="identify-place-gps" class="identify-button">Use this device's location</button>
<button type="button" id="identify-place-skip" class="identify-button identify-quiet">Save without a place</button>
</div>
<form id="identify-place-form">
<p>Or type decimal degrees. South and west are negative.</p>
<label for="identify-place-lat">Latitude <input id="identify-place-lat" name="latitude" inputmode="decimal" autocomplete="off"></label>
<label for="identify-place-lon">Longitude <input id="identify-place-lon" name="longitude" inputmode="decimal" autocomplete="off"></label>
<button type="submit" class="identify-button">Use these coordinates</button>
</form>
</div>
<p id="identify-sighting" class="identify-note" hidden></p>`

const jsonResponse = (body, status, allow) => {
  const headers = new Headers(SECURITY)
  headers.set('content-type', 'application/json; charset=utf-8')
  headers.set('cache-control', NO_STORE)
  headers.set('content-security-policy', "default-src 'none'")
  headers.set('x-robots-tag', 'noindex')
  if (allow) headers.set('allow', allow)
  return new Response(jsonBody(body), { status, headers })
}

const jsonError = (status, error, message, allow) =>
  jsonResponse({ error, status, message }, status, allow)

export const speciesBySlug = (index) => {
  const map = new Map()
  for (const row of indexRows(index)) map.set(row.slug, row.names.en)
  return map
}

const roundCoordinate = (value, min, max) => {
  if (value == null || value === '') return null
  const number = Number(value)
  if (!Number.isFinite(number)) return null
  const clamped = Math.min(max, Math.max(min, number))
  return Math.round(clamped * 1e5) / 1e5
}

/** A confidence percentage in 0–100, one decimal place. Missing values stay null. */
export const clampConfidence = (value) => {
  const number = Number(value)
  if (!Number.isFinite(number)) return null
  const clamped = Math.min(100, Math.max(0, number))
  return Math.round(clamped * 10) / 10
}

const numberInRange = (raw, min, max) => {
  if (raw == null || raw === '') return { missing: true }
  const value = Number(raw)
  if (!Number.isFinite(value) || value < min || value > max)
    return { error: true }
  return { value }
}

const boxFrom = (south, west, north, east) => {
  if (south.error || west.error || north.error || east.error)
    return { error: 'invalid_box' }
  if (south.missing || west.missing || north.missing || east.missing)
    return { missing: true }
  if (south.value >= north.value || west.value >= east.value)
    return { error: 'invalid_box' }
  return {
    box: {
      south: south.value,
      west: west.value,
      north: north.value,
      east: east.value,
    },
  }
}

/**
 * A bounding box around a point, in degrees, wide enough that the haversine
 * test cannot drop a point that is inside the radius. The exact test still
 * runs in SQL.
 */
export const radiusBox = (latitude, longitude, radiusKm) => {
  const latPad = radiusKm / 111
  const cos = Math.cos((latitude * Math.PI) / 180)
  const lonPad = radiusKm / (111 * Math.max(0.2, Math.abs(cos)))
  return {
    south: Math.max(-90, latitude - latPad),
    north: Math.min(90, latitude + latPad),
    west: Math.max(-180, longitude - lonPad),
    east: Math.min(180, longitude + lonPad),
  }
}

const limitOf = (raw) => {
  if (raw == null || raw === '') return { limit: SIGHTING_LIMIT_DEFAULT }
  const limit = Number(raw)
  if (!Number.isInteger(limit) || limit < 1 || limit > SIGHTING_LIMIT_MAX)
    return {
      error: 'invalid_limit',
      status: 400,
      message: 'limit must be an integer from 1 to 500.',
    }
  return { limit }
}

/**
 * Reads a sightings search. A species, a box, a radius, or a combination.
 * A box that crosses the antimeridian is rejected: Kruger does not.
 */
export const parseSightingSearch = (params) => {
  const limited = limitOf(params.get('limit'))
  if (limited.error) return limited
  const speciesRaw = params.get('species')
  const species = speciesRaw ? speciesRaw.trim() : ''
  if (species && !SLUG.test(species))
    return {
      error: 'invalid_species',
      status: 400,
      message: 'species must be a species slug.',
    }
  const bounds = boxFrom(
    numberInRange(params.get('south'), -90, 90),
    numberInRange(params.get('west'), -180, 180),
    numberInRange(params.get('north'), -90, 90),
    numberInRange(params.get('east'), -180, 180),
  )
  if (bounds.error)
    return {
      error: 'invalid_box',
      status: 400,
      message:
        'south, west, north and east must be a box in decimal degrees, with south below north and west left of east.',
    }
  const latitude = numberInRange(params.get('latitude'), -90, 90)
  const longitude = numberInRange(params.get('longitude'), -180, 180)
  const radiusRaw = params.get('radiusKm')
  const radiusMissing = radiusRaw == null || radiusRaw === ''
  const radiusKm = radiusMissing ? null : Number(radiusRaw)
  const radiusTouched =
    !latitude.missing || !longitude.missing || !radiusMissing
  if (radiusTouched) {
    if (
      latitude.error ||
      longitude.error ||
      latitude.missing ||
      longitude.missing ||
      radiusMissing ||
      !Number.isFinite(radiusKm) ||
      radiusKm <= 0 ||
      radiusKm > SIGHTING_RADIUS_MAX_KM
    )
      return {
        error: 'invalid_radius',
        status: 400,
        message: `latitude, longitude and radiusKm must be given together. radiusKm is above 0 and at most ${SIGHTING_RADIUS_MAX_KM}.`,
      }
  }
  if (!species && bounds.missing && !radiusTouched)
    return {
      error: 'query_required',
      status: 400,
      message:
        'Name a species, a bounding box (south, west, north, east), or a radius (latitude, longitude, radiusKm).',
    }
  return {
    species,
    box: bounds.box ?? null,
    radius: radiusTouched
      ? { latitude: latitude.value, longitude: longitude.value, radiusKm }
      : null,
    limit: limited.limit,
  }
}

/** SQL and bound parameters for a parsed search. Place filters drop rows with no coordinates. */
export const sightingQuery = (search) => {
  const where = []
  const params = []
  if (search.species) {
    where.push('species_slug = ?')
    params.push(search.species)
  }
  if (search.box) {
    where.push('latitude BETWEEN ? AND ? AND longitude BETWEEN ? AND ?')
    params.push(
      search.box.south,
      search.box.north,
      search.box.west,
      search.box.east,
    )
  }
  if (search.radius) {
    const box = radiusBox(
      search.radius.latitude,
      search.radius.longitude,
      search.radius.radiusKm,
    )
    where.push('latitude BETWEEN ? AND ? AND longitude BETWEEN ? AND ?')
    params.push(box.south, box.north, box.west, box.east)
    where.push(`${HAVERSINE} <= ?`)
    params.push(
      search.radius.latitude,
      search.radius.longitude,
      search.radius.latitude,
      search.radius.radiusKm,
    )
  }
  return {
    sql: `SELECT ${COLUMNS}
FROM sightings
WHERE ${where.join(' AND ')}
ORDER BY observed_at DESC, id DESC
LIMIT ?`,
    params: [...params, search.limit],
  }
}

const observedAtOf = (value, now) => {
  if (typeof value !== 'string' || !OBSERVED_AT.test(value)) return null
  const time = Date.parse(value)
  if (!Number.isFinite(time)) return null
  const current = now.getTime()
  if (time < current - PAST_MS || time > current + FUTURE_MS) return null
  return new Date(time).toISOString()
}

/**
 * One sighting from the device, or an error code. The English name is the
 * guide's name for the slug. Anything else on the object, including a
 * recording or a photo, is ignored.
 */
export const validateSighting = (item, species, now) => {
  if (!item || typeof item !== 'object' || Array.isArray(item))
    return { error: 'invalid_sighting' }
  const id = typeof item.id === 'string' ? item.id.toLowerCase() : ''
  if (!UUID.test(id)) return { id: id || null, error: 'invalid_id' }
  const slug = typeof item.speciesSlug === 'string' ? item.speciesSlug : ''
  const name = species.get(slug)
  if (!SLUG.test(slug) || !name) return { id, error: 'unknown_species' }
  const confidence = clampConfidence(item.confidence)
  if (confidence == null) return { id, error: 'invalid_confidence' }
  const channel = item.channel
  if (!SIGHTING_CHANNELS.includes(channel))
    return { id, error: 'invalid_channel' }
  const source = item.locationSource
  if (!LOCATION_SOURCES.includes(source))
    return { id, error: 'invalid_location' }
  const observedAt = observedAtOf(item.observedAt, now)
  if (!observedAt) return { id, error: 'invalid_time' }
  let latitude = null
  let longitude = null
  if (source === 'declined') {
    if (item.latitude != null || item.longitude != null)
      return { id, error: 'unexpected_coordinates' }
  } else {
    latitude = roundCoordinate(item.latitude, -90, 90)
    longitude = roundCoordinate(item.longitude, -180, 180)
    if (latitude == null || longitude == null)
      return { id, error: 'invalid_coordinates' }
  }
  return {
    id,
    speciesSlug: slug,
    speciesName: name,
    confidence,
    latitude,
    longitude,
    locationSource: source,
    observedAt,
    channel,
  }
}

const INSERT_SQL = `INSERT INTO sightings (
  id, species_slug, species_name, confidence, latitude, longitude,
  location_source, observed_at, received_at, channel
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO NOTHING`

const insertSightings = async (db, rows, receivedAt) => {
  const statements = rows.map((row) =>
    db
      .prepare(INSERT_SQL)
      .bind(
        row.id,
        row.speciesSlug,
        row.speciesName,
        row.confidence,
        row.latitude,
        row.longitude,
        row.locationSource,
        row.observedAt,
        receivedAt,
        row.channel,
      ),
  )
  const written = await db.batch(statements)
  const statuses = new Map()
  written.forEach((result, index) => {
    const changes = result?.meta?.changes ?? 0
    statuses.set(rows[index].id, changes > 0 ? 'stored' : 'duplicate')
  })
  return statuses
}

const rateLimited = async (request, env) => {
  const limiter = env.SIGHTINGS_LIMIT
  if (!limiter || typeof limiter.limit !== 'function') return false
  const key = request.headers.get('cf-connecting-ip') || 'local'
  try {
    const { success } = await limiter.limit({ key })
    return success === false
  } catch {
    return false
  }
}

const loadSpecies = async (env) => {
  const doc = await readDocument(env.BIRDS_KV, 'index/species')
  return speciesBySlug(doc?.data)
}

const readSightings = async (request, env) => {
  if (!env.SIGHTINGS_DB)
    return jsonError(503, 'unavailable', 'The sightings log is not configured.')
  const url = new URL(request.url)
  const search = parseSightingSearch(url.searchParams)
  if (search.error)
    return jsonError(search.status, search.error, search.message)
  const species = await loadSpecies(env)
  if (search.species && !species.has(search.species))
    return jsonError(
      404,
      'unknown_species',
      'That species is not in the guide.',
    )
  const query = sightingQuery(search)
  const { results } = await env.SIGHTINGS_DB.prepare(query.sql)
    .bind(...query.params)
    .all()
  return jsonResponse({ sightings: results ?? [] }, 200)
}

const writeSightings = async (request, env, now) => {
  if (!env.SIGHTINGS_DB)
    return jsonError(503, 'unavailable', 'The sightings log is not configured.')
  if (await rateLimited(request, env))
    return jsonError(
      429,
      'rate_limited',
      'Too many sightings at once. Try again in a minute.',
    )
  const claimed = Number(request.headers.get('content-length') || 0)
  if (Number.isFinite(claimed) && claimed > SIGHTING_BODY_MAX)
    return jsonError(413, 'too_large', 'The sightings body is too large.')
  const type = request.headers.get('content-type') || ''
  if (!type.toLowerCase().startsWith('application/json'))
    return jsonError(415, 'unsupported_type', 'Send application/json.')
  const text = await request.text()
  if (text.length > SIGHTING_BODY_MAX)
    return jsonError(413, 'too_large', 'The sightings body is too large.')
  let body
  try {
    body = JSON.parse(text)
  } catch {
    return jsonError(400, 'invalid_json', 'The body is not JSON.')
  }
  const items = Array.isArray(body?.sightings)
    ? body.sightings
    : body && typeof body === 'object' && !Array.isArray(body)
      ? [body]
      : null
  if (!items || items.length === 0 || items.length > SIGHTING_BATCH)
    return jsonError(
      400,
      'invalid_batch',
      `Send one sighting or { "sightings": [ ... ] } with 1 to ${SIGHTING_BATCH} rows.`,
    )
  const species = await loadSpecies(env)
  const receivedAt = now.toISOString()
  const prepared = []
  const results = items.map((item) => {
    const parsed = validateSighting(item, species, now)
    if (parsed.error)
      return { id: parsed.id ?? null, status: 'rejected', error: parsed.error }
    prepared.push(parsed)
    return { id: parsed.id, status: 'pending' }
  })
  if (prepared.length) {
    const statuses = await insertSightings(
      env.SIGHTINGS_DB,
      prepared,
      receivedAt,
    )
    for (const result of results)
      if (result.status === 'pending')
        result.status = statuses.get(result.id) ?? 'duplicate'
  }
  return jsonResponse({ results }, 200)
}

export const handleSightings = async (request, env, now = new Date()) => {
  try {
    if (request.method === 'GET') return await readSightings(request, env)
    if (request.method === 'POST')
      return await writeSightings(request, env, now)
    return jsonError(405, 'method_not_allowed', 'Use GET or POST.', 'GET, POST')
  } catch (error) {
    console.error(
      JSON.stringify({
        message: 'sightings failed',
        error: error instanceof Error ? error.message : String(error),
      }),
    )
    return jsonError(
      500,
      'server_error',
      'The sightings log could not be reached.',
    )
  }
}
