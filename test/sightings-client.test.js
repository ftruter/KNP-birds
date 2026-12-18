import assert from 'node:assert/strict'
import { test } from 'node:test'
import source from '../src/client/sightings.js'

const client = await import(
  `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`
)

const concat = (parts) => {
  const total = parts.reduce((sum, part) => sum + part.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

const u16 = (n) => Uint8Array.of(n & 255, (n >> 8) & 255)
const u32 = (n) =>
  Uint8Array.of(n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >> 24) & 255)
const u32be = (n) =>
  Uint8Array.of((n >> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255)
const entry = (tag, type, count, value) =>
  concat([u16(tag), u16(type), u32(count), u32(value)])

const exifTiff = ({
  latRef = 'S',
  lonRef = 'E',
  lat = [25, 30, 0],
  lon = [31, 30, 0],
  make = 'Famous Person',
  gps = true,
} = {}) => {
  const makeBytes = new TextEncoder().encode(`${make}\0`)
  const rationals = concat([
    ...lat.map((part) => concat([u32(part), u32(1)])),
    ...lon.map((part) => concat([u32(part), u32(1)])),
  ])
  const ifd0At = 8
  const gpsAt = ifd0At + 2 + 2 * 12 + 4
  const makeAt = gps ? gpsAt + 2 + 4 * 12 + 4 : gpsAt
  const ratAt = makeAt + makeBytes.length
  const ifd0 = [u16(gps ? 2 : 1), entry(0x010f, 2, makeBytes.length, makeAt)]
  if (gps) ifd0.push(entry(0x8825, 4, 1, gpsAt))
  ifd0.push(u32(0))
  const parts = [Uint8Array.of(0x49, 0x49), u16(42), u32(ifd0At), ...ifd0]
  if (gps) {
    parts.push(
      u16(4),
      entry(0x0001, 2, 2, latRef.charCodeAt(0)),
      entry(0x0002, 5, 3, ratAt),
      entry(0x0003, 2, 2, lonRef.charCodeAt(0)),
      entry(0x0004, 5, 3, ratAt + 24),
      u32(0),
    )
  }
  parts.push(makeBytes)
  if (gps) parts.push(rationals)
  return concat(parts)
}

const jpeg = (tiff) => {
  const payload = concat([new TextEncoder().encode('Exif\0\0'), tiff])
  const size = payload.length + 2
  return concat([
    Uint8Array.of(0xff, 0xd8, 0xff, 0xe1, (size >> 8) & 255, size & 255),
    payload,
    Uint8Array.of(0xff, 0xd9),
  ])
}

const png = (tiff) =>
  concat([
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    u32be(tiff.length),
    new TextEncoder().encode('eXIf'),
    tiff,
    u32be(0),
    u32be(0),
    new TextEncoder().encode('IEND'),
    u32be(0),
  ])

test('EXIF GPS is only latitude and longitude, with south and west negative', () => {
  const bytes = jpeg(exifTiff())
  assert.match(new TextDecoder().decode(bytes), /Famous Person/)
  assert.deepEqual(client.readExifGps(bytes), {
    latitude: -25.5,
    longitude: 31.5,
  })
  assert.deepEqual(Object.keys(client.readExifGps(bytes)).sort(), [
    'latitude',
    'longitude',
  ])
  assert.equal(
    JSON.stringify(client.readExifGps(bytes)).includes('Famous'),
    false,
  )

  const west = jpeg(
    exifTiff({ latRef: 'N', lonRef: 'W', lat: [24, 0, 0], lon: [31, 0, 0] }),
  )
  assert.deepEqual(client.readExifGps(west), { latitude: 24, longitude: -31 })
  assert.deepEqual(client.readExifGps(png(exifTiff())), {
    latitude: -25.5,
    longitude: 31.5,
  })
})

test('a photo with no GPS, or a broken file, yields no position', () => {
  const made = jpeg(exifTiff({ gps: false }))
  assert.match(new TextDecoder().decode(made), /Famous Person/)
  assert.equal(client.readExifGps(made), null)
  assert.equal(client.readExifGps(Uint8Array.of(0xff, 0xd8, 0xff, 0xd9)), null)
  assert.equal(
    client.readExifGps(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])),
    null,
  )
  assert.equal(
    client.readExifGps(jpeg(Uint8Array.of(0, 1, 2, 3, 4, 5, 6, 7))),
    null,
  )
})

test('typed coordinates stay in range and a blank is not zero', () => {
  assert.deepEqual(client.parseCoordinates(' -25.123456 ', '31.5'), {
    source: 'manual',
    latitude: -25.12346,
    longitude: 31.5,
  })
  assert.equal(client.parseCoordinates('', '31'), null)
  assert.equal(client.parseCoordinates('95', '31'), null)
  assert.equal(client.roundCoordinate(null, -90, 90), null)
})

const memory = () => {
  const data = new Map()
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, String(value)),
  }
}

test('a remembered place is manual or declined, never a GPS fix', () => {
  const storage = memory()
  client.rememberLocation(storage, {
    source: 'gps',
    latitude: -25,
    longitude: 31.5,
  })
  assert.equal(client.rememberedLocation(storage), null)
  client.rememberLocation(storage, {
    source: 'manual',
    latitude: -24.5,
    longitude: 31.25,
  })
  assert.deepEqual(client.rememberedLocation(storage), {
    source: 'manual',
    latitude: -24.5,
    longitude: 31.25,
  })
  client.rememberLocation(storage, {
    source: 'declined',
    latitude: null,
    longitude: null,
  })
  assert.deepEqual(client.rememberedLocation(storage), {
    source: 'declined',
    latitude: null,
    longitude: null,
  })
})

test('location is asked once, and a decline is not a GPS fix', async () => {
  let asks = 0
  let fallbacks = 0
  const resolver = client.createLocationResolver({
    geolocate: async () => {
      asks += 1
      return null
    },
    askFallback: async () => {
      fallbacks += 1
      return { source: 'declined', latitude: null, longitude: null }
    },
  })
  const [first, second] = await Promise.all([
    resolver.resolve(),
    resolver.resolve(),
  ])
  assert.equal(asks, 1)
  assert.equal(fallbacks, 1)
  assert.deepEqual(first, second)
  assert.equal(first.source, 'declined')
  assert.equal(first.latitude, null)
  const again = await resolver.resolve()
  assert.equal(asks, 1)
  assert.deepEqual(again, first)
})

test('a browser fix is gps and does not open the fallback', async () => {
  let fallbacks = 0
  const resolver = client.createLocationResolver({
    geolocate: async () => ({ latitude: -25.000009, longitude: 31.5 }),
    askFallback: async () => {
      fallbacks += 1
      return { source: 'declined', latitude: null, longitude: null }
    },
  })
  assert.deepEqual(await resolver.resolve(), {
    source: 'gps',
    latitude: -25.00001,
    longitude: 31.5,
  })
  assert.equal(fallbacks, 0)
})

test('the queue keeps an offline event and sends it once', async () => {
  const store = client.memorySightingStore()
  const sent = []
  let online = false
  const queue = client.createSightingQueue({
    store,
    online: () => online,
    send: async (rows) => {
      sent.push(rows)
      const outcomes = new Map()
      for (const row of rows) outcomes.set(row.id, 'stored')
      return outcomes
    },
  })
  const row = {
    id: '11111111-1111-4111-8111-111111111111',
    channel: 'sound',
    speciesSlug: 'coracias-caudatus',
    speciesName: 'Lilac-breasted Roller',
    confidence: 87.4,
    latitude: -25,
    longitude: 31.5,
    locationSource: 'gps',
    observedAt: '2026-12-18T10:00:00.000Z',
    state: 'pending',
  }
  await store.put(row)
  await queue.flush()
  assert.equal(sent.length, 0)
  assert.equal((await store.pending()).length, 1)
  online = true
  await queue.flush()
  await queue.flush()
  assert.equal(sent.length, 1)
  assert.deepEqual(Object.keys(sent[0][0]).sort(), [
    'channel',
    'confidence',
    'id',
    'latitude',
    'locationSource',
    'longitude',
    'observedAt',
    'speciesName',
    'speciesSlug',
  ])
  assert.equal(sent[0][0].state, undefined)
  assert.equal((await store.pending()).length, 0)
})

test('a failed send is retried, and a duplicate is not sent again', async () => {
  const store = client.memorySightingStore()
  let mode = 'fail'
  const sent = []
  const queue = client.createSightingQueue({
    store,
    send: async (rows) => {
      sent.push(rows.map((row) => row.id))
      if (mode === 'fail') throw new Error('offline')
      const outcomes = new Map()
      for (const row of rows) outcomes.set(row.id, mode)
      return outcomes
    },
  })
  await store.put({
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    channel: 'photo',
    speciesSlug: 'coracias-caudatus',
    speciesName: 'Lilac-breasted Roller',
    confidence: 50,
    latitude: null,
    longitude: null,
    locationSource: 'declined',
    observedAt: '2026-12-18T10:00:00.000Z',
    state: 'pending',
  })
  await queue.flush()
  assert.equal((await store.pending()).length, 1)
  mode = 'duplicate'
  await queue.flush()
  assert.equal(sent.length, 2)
  assert.equal((await store.pending()).length, 0)
  await queue.flush()
  assert.equal(sent.length, 2)
})

test('an identification is queued before the place is chosen, and EXIF skips the prompt', async () => {
  const store = client.memorySightingStore()
  const sent = []
  let release
  const recorder = client.createSightingRecorder({
    store,
    send: async (rows) => {
      sent.push(rows)
      return new Map(rows.map((row) => [row.id, 'stored']))
    },
    resolveLocation: () =>
      new Promise((resolve) => {
        release = resolve
      }),
    now: () => new Date('2026-12-18T12:00:00.000Z'),
    newId: () => 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  })
  const pending = recorder.note({
    channel: 'sound',
    speciesSlug: 'coracias-caudatus',
    speciesName: 'Lilac-breasted Roller',
    score: 0.874,
  })
  await new Promise((resolve) => setTimeout(resolve, 0))
  const [waiting] = await store.pending()
  assert.equal(waiting.state, 'needs-location')
  assert.equal(waiting.confidence, 87.4)
  assert.equal(sent.length, 0)
  release({ source: 'declined', latitude: null, longitude: null })
  const saved = await pending
  assert.equal(saved.locationSource, 'declined')
  assert.equal(saved.latitude, null)
  assert.equal(saved.status, 'stored')
  assert.equal(sent[0][0].locationSource, 'declined')
  assert.equal((await store.pending()).length, 0)

  const exif = await recorder.note({
    channel: 'photo',
    speciesSlug: 'coracias-caudatus',
    speciesName: 'Lilac-breasted Roller',
    score: 0.5,
    exif: { latitude: -25.5, longitude: 31.5 },
  })
  assert.equal(exif.locationSource, 'exif')
  assert.equal(exif.latitude, -25.5)
  assert.equal(sent.length, 2)
  assert.equal(sent[1][0].channel, 'photo')
})
