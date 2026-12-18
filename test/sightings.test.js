import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { handleRequest } from '../src/worker.js'
import { mockKv, requestContext } from './helpers.js'

const INDEX = {
  'Coracias caudatus': {
    en: 'Lilac-breasted Roller',
    af: 'Gewone Troupant',
    population: 20480,
  },
  'Streptopelia capicola': {
    en: 'Ring-necked Dove',
    af: 'Gewone Tortelduif',
    population: 1,
  },
}

const sqliteD1 = (db) => ({
  prepare(sql) {
    const statement = db.prepare(sql)
    const bound = {
      params: [],
      bind(...params) {
        bound.params = params
        return bound
      },
      async run() {
        const info = statement.run(...bound.params)
        return { success: true, meta: { changes: info.changes } }
      },
      async all() {
        return { results: statement.all(...bound.params) }
      },
    }
    return bound
  },
  async batch(statements) {
    return Promise.all(statements.map((statement) => statement.run()))
  },
})

const openDb = async () => {
  const db = new DatabaseSync(':memory:')
  db.exec(
    await readFile(
      new URL('../migrations/0001_sightings.sql', import.meta.url),
      'utf8',
    ),
  )
  return db
}

const site = async (db, env = {}) => {
  const kv = mockKv({ 'index/species': JSON.stringify(INDEX) })
  return async (pathname, { method = 'GET', body, headers = {} } = {}) => {
    const ctx = requestContext()
    const response = await handleRequest(
      new Request(`https://birds.truter.world${pathname}`, {
        method,
        body,
        headers,
      }),
      {
        BIRDS_KV: kv.kv,
        SIGHTINGS_DB: db ? sqliteD1(db) : undefined,
        ...env,
      },
      ctx,
    )
    await ctx.drain()
    return response
  }
}

const sighting = (over = {}) => ({
  id: '11111111-1111-4111-8111-111111111111',
  speciesSlug: 'coracias-caudatus',
  speciesName: 'Wrong name',
  confidence: 87.44,
  latitude: -25,
  longitude: 31.5,
  locationSource: 'gps',
  observedAt: '2026-12-18T10:00:00.000Z',
  channel: 'sound',
  audio: 'someone speaking',
  photo: 'a person in frame',
  ...over,
})

const post = (fetch, body, headers = {}) =>
  fetch('/api/sightings', {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json', ...headers },
  })

test('a sighting is stored once, under the guide name, without the recording or the photo', async () => {
  const db = await openDb()
  const fetch = await site(db)
  const first = await post(fetch, {
    sightings: [sighting({ confidence: 150, latitude: 95 })],
  })
  assert.equal(first.status, 200)
  assert.equal(first.headers.get('cache-control'), 'no-store')
  const created = await first.json()
  assert.deepEqual(created.results, [
    { id: '11111111-1111-4111-8111-111111111111', status: 'stored' },
  ])
  const again = await post(fetch, sighting())
  assert.deepEqual((await again.json()).results, [
    { id: '11111111-1111-4111-8111-111111111111', status: 'duplicate' },
  ])
  assert.equal(db.prepare('select count(*) as n from sightings').get().n, 1)
  const row = db.prepare('select * from sightings').get()
  assert.equal(row.species_name, 'Lilac-breasted Roller')
  assert.equal(row.confidence, 100)
  assert.equal(row.latitude, 90)
  assert.equal(row.longitude, 31.5)
  assert.equal(JSON.stringify(row).includes('speaking'), false)
  assert.equal(JSON.stringify(row).includes('person'), false)
  const columns = db
    .prepare('pragma table_info(sightings)')
    .all()
    .map((column) => column.name)
  assert.deepEqual(columns, [
    'id',
    'species_slug',
    'species_name',
    'confidence',
    'latitude',
    'longitude',
    'location_source',
    'observed_at',
    'received_at',
    'channel',
  ])
})

test('a declined place is stored with no coordinates and is distinct from GPS', async () => {
  const db = await openDb()
  const fetch = await site(db)
  const declined = await post(
    fetch,
    sighting({
      id: '22222222-2222-4222-8222-222222222222',
      locationSource: 'declined',
      latitude: null,
      longitude: null,
    }),
  )
  assert.equal((await declined.json()).results[0].status, 'stored')
  const contradicted = await post(
    fetch,
    sighting({
      id: '33333333-3333-4333-8333-333333333333',
      locationSource: 'declined',
      latitude: -25,
      longitude: 31,
    }),
  )
  assert.equal(
    (await contradicted.json()).results[0].error,
    'unexpected_coordinates',
  )
  const row = db.prepare('select * from sightings').get()
  assert.equal(row.location_source, 'declined')
  assert.equal(row.latitude, null)
  assert.equal(row.longitude, null)
})

test('unknown species, a bad id, and a huge batch are refused', async () => {
  const db = await openDb()
  const fetch = await site(db)
  const unknown = await post(fetch, sighting({ speciesSlug: 'not-a-bird' }))
  assert.equal((await unknown.json()).results[0].error, 'unknown_species')
  const badId = await post(fetch, sighting({ id: 'nope' }))
  assert.equal((await badId.json()).results[0].error, 'invalid_id')
  const batch = await post(fetch, {
    sightings: Array.from({ length: 21 }, (_, index) =>
      sighting({
        id: `44444444-4444-4444-8444-${String(index).padStart(12, '0')}`,
      }),
    ),
  })
  assert.equal(batch.status, 400)
  assert.equal(db.prepare('select count(*) as n from sightings').get().n, 0)
})

test('writes are rate limited without the limiter key appearing in the log row', async () => {
  const db = await openDb()
  const keys = []
  const fetch = await site(db, {
    SIGHTINGS_LIMIT: {
      async limit({ key }) {
        keys.push(key)
        return { success: false }
      },
    },
  })
  const response = await post(fetch, sighting(), {
    'cf-connecting-ip': '203.0.113.5',
  })
  assert.equal(response.status, 429)
  assert.deepEqual(keys, ['203.0.113.5'])
  assert.equal(db.prepare('select count(*) as n from sightings').get().n, 0)
  const body = await response.text()
  assert.equal(body.includes('203.0.113.5'), false)
})

const seed = async (db) => {
  const fetch = await site(db)
  const rows = [
    sighting({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
      observedAt: '2026-06-01T08:00:00.000Z',
      latitude: -25,
      longitude: 31.5,
      locationSource: 'exif',
      channel: 'photo',
    }),
    sighting({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
      observedAt: '2026-06-01T09:00:00.000Z',
      latitude: -25,
      longitude: 31.6,
      locationSource: 'gps',
    }),
    sighting({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
      observedAt: '2026-06-01T10:00:00.000Z',
      latitude: -24,
      longitude: 31.5,
      locationSource: 'manual',
    }),
    sighting({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
      observedAt: '2026-06-01T11:00:00.000Z',
      latitude: null,
      longitude: null,
      locationSource: 'declined',
    }),
    sighting({
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5',
      speciesSlug: 'streptopelia-capicola',
      observedAt: '2026-06-01T12:00:00.000Z',
      latitude: -25,
      longitude: 31.5,
      locationSource: 'gps',
      channel: 'sound',
    }),
  ]
  const response = await post(fetch, { sightings: rows })
  assert.deepEqual(
    (await response.json()).results.map((item) => item.status),
    ['stored', 'stored', 'stored', 'stored', 'stored'],
  )
  return fetch
}

test('sightings can be searched by species and by place', async () => {
  const fetch = await seed(await openDb())
  const species = await (
    await fetch('/api/sightings?species=coracias-caudatus')
  ).json()
  assert.deepEqual(
    species.sightings.map((row) => row.id.slice(-1)),
    ['4', '3', '2', '1'],
  )
  assert.equal(species.sightings[0].locationSource, 'declined')
  assert.equal(species.sightings[0].latitude, null)
  assert.equal(species.sightings[0].speciesName, 'Lilac-breasted Roller')
  assert.equal(species.sightings[3].channel, 'photo')

  const box = await (
    await fetch('/api/sightings?south=-25.1&west=31.4&north=-24.9&east=31.55')
  ).json()
  assert.deepEqual(box.sightings.map((row) => row.id.slice(-1)).sort(), [
    '1',
    '5',
  ])

  const near = await (
    await fetch('/api/sightings?latitude=-25&longitude=31.5&radiusKm=15')
  ).json()
  assert.deepEqual(near.sightings.map((row) => row.id.slice(-1)).sort(), [
    '1',
    '2',
    '5',
  ])
  const tight = await (
    await fetch(
      '/api/sightings?species=coracias-caudatus&latitude=-25&longitude=31.5&radiusKm=5',
    )
  ).json()
  assert.deepEqual(
    tight.sightings.map((row) => row.id),
    ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'],
  )
  assert.equal(tight.sightings[0].latitude, -25)
  assert.equal(tight.sightings[0].longitude, 31.5)

  const missing = await fetch('/api/sightings')
  assert.equal(missing.status, 400)
  const unknown = await fetch('/api/sightings?species=not-a-bird')
  assert.equal(unknown.status, 404)
  const upsideDown = await fetch('/api/sightings?south=1&west=2&north=0&east=3')
  assert.equal(upsideDown.status, 400)
})

test('the log is unavailable until D1 is configured, and other methods are refused', async () => {
  const fetch = await site(null)
  const response = await fetch('/api/sightings?species=coracias-caudatus')
  assert.equal(response.status, 503)
  const posted = await post(fetch, sighting())
  assert.equal(posted.status, 503)
  const removed = await fetch('/api/sightings', { method: 'DELETE' })
  assert.equal(removed.status, 405)
  assert.equal(removed.headers.get('allow'), 'GET, POST')
})
