// Sightings recorded from /identify/sound and /identify/photo.
//
// The pure half builds an event, reads a GPS position out of a photo, and
// queues events so a lost connection does not lose or duplicate them. The
// browser half stores that queue in IndexedDB and sends it to /api/sightings.
// The recording and the photo are never fields on an event.

const DB_NAME = 'knp-sightings'
const STORE = 'outbox'
const BATCH = 20
const PLACE_KEY = 'knp-sighting-place'
const PLACE_NOTE =
  'No location was shared. Try again, type decimal degrees (south and west are negative), or save the sighting with no place. A sighting with no place is kept and can be searched by species. It has no point to put on a map.'

export const confidencePercent = (score) => {
  const number = Number(score)
  if (!Number.isFinite(number)) return null
  const unit = Math.min(1, Math.max(0, number))
  return Math.round(unit * 1000) / 10
}

/** Five decimal places, or null when the number is missing or outside the range. */
export const roundCoordinate = (value, min, max) => {
  if (value == null) return null
  const text = typeof value === 'string' ? value.trim() : value
  if (text === '') return null
  const number = Number(text)
  if (!Number.isFinite(number) || number < min || number > max) return null
  return Math.round(number * 1e5) / 1e5
}

export const parseCoordinates = (latText, lonText) => {
  const latitude = roundCoordinate(String(latText ?? '').trim(), -90, 90)
  const longitude = roundCoordinate(String(lonText ?? '').trim(), -180, 180)
  return latitude == null || longitude == null
    ? null
    : { source: 'manual', latitude, longitude }
}

const coordinatePair = (latitude, longitude) => {
  const lat = roundCoordinate(latitude, -90, 90)
  const lon = roundCoordinate(longitude, -180, 180)
  return lat == null || lon == null ? null : { latitude: lat, longitude: lon }
}

/** The JSON sent to the server. No other field is copied. */
export const sightingPayload = (row) => ({
  id: row.id,
  channel: row.channel,
  speciesSlug: row.speciesSlug,
  speciesName: row.speciesName,
  confidence: row.confidence,
  latitude: row.latitude,
  longitude: row.longitude,
  locationSource: row.locationSource,
  observedAt: row.observedAt,
})

export const memorySightingStore = () => {
  const rows = new Map()
  return {
    async put(row) {
      rows.set(row.id, { ...row })
    },
    async pending() {
      return [...rows.values()].map((row) => ({ ...row }))
    },
    async remove(id) {
      rows.delete(id)
    },
  }
}

const applyLocation = async (store, location) => {
  const rows = await store.pending()
  for (const row of rows) {
    if (row.state !== 'needs-location') continue
    await store.put({
      ...row,
      latitude: location.latitude,
      longitude: location.longitude,
      locationSource: location.source,
      state: 'pending',
    })
  }
}

/**
 * Sends pending rows. A stored, duplicate or rejected id is removed.
 * A failure, or a retry status, leaves the row for the next try.
 * The returned map is this attempt's outcome per id.
 */
export const createSightingQueue = ({ store, send, online = () => true }) => {
  let flushing = null
  const known = new Map()
  const sendBatch = async (outcomes) => {
    const pending = (await store.pending()).filter(
      (row) => row.state === 'pending',
    )
    if (!pending.length || !online()) return false
    const chunk = pending.slice(0, BATCH)
    let result
    try {
      result = await send(chunk.map(sightingPayload))
    } catch {
      for (const row of chunk) outcomes.set(row.id, 'kept')
      return false
    }
    let kept = false
    for (const row of chunk) {
      const status = result.get(row.id)
      if (
        status === 'stored' ||
        status === 'duplicate' ||
        status === 'rejected'
      ) {
        await store.remove(row.id)
        outcomes.set(row.id, status)
      } else {
        kept = true
        outcomes.set(row.id, 'kept')
      }
    }
    const more = (await store.pending()).some((row) => row.state === 'pending')
    return !kept && more
  }
  const flush = () => {
    if (flushing) return flushing.then(() => flush())
    flushing = (async () => {
      try {
        let again = true
        while (again) again = await sendBatch(known)
        return known
      } finally {
        flushing = null
      }
    })()
    return flushing
  }
  return { flush }
}

/**
 * One identification. An EXIF position is stored immediately. Anything else
 * waits in the queue as needs-location until resolveLocation answers, so
 * closing the page does not drop it. resolveLocation is shared by the caller.
 */
export const createSightingRecorder = ({
  store,
  send,
  resolveLocation,
  online = () => true,
  now = () => new Date(),
  newId = () => crypto.randomUUID(),
  onSaved = () => {},
}) => {
  const queue = createSightingQueue({ store, send, online })
  const note = async ({ channel, speciesSlug, speciesName, score, exif }) => {
    const confidence = confidencePercent(score)
    if (!speciesSlug || !speciesName || confidence == null) return null
    const row = {
      id: newId(),
      channel,
      speciesSlug,
      speciesName,
      confidence,
      latitude: null,
      longitude: null,
      locationSource: null,
      observedAt: now().toISOString(),
      state: 'needs-location',
    }
    const fix = exif ? coordinatePair(exif.latitude, exif.longitude) : null
    if (fix) {
      row.latitude = fix.latitude
      row.longitude = fix.longitude
      row.locationSource = 'exif'
      row.state = 'pending'
    }
    await store.put(row)
    if (row.state === 'needs-location') {
      const location = await resolveLocation()
      await applyLocation(store, location)
      row.latitude = location.latitude
      row.longitude = location.longitude
      row.locationSource = location.source
      row.state = 'pending'
    }
    const outcomes = online() ? await queue.flush() : new Map()
    const status = outcomes.get(row.id) ?? 'kept'
    onSaved(row, { status })
    return { ...sightingPayload(row), status }
  }
  const resume = async ({ ask = true } = {}) => {
    const waiting = (await store.pending()).some(
      (row) => row.state === 'needs-location',
    )
    if (waiting && ask) {
      const location = await resolveLocation()
      await applyLocation(store, location)
    }
    if (online()) await queue.flush()
  }
  return { note, resume }
}

/**
 * The first call asks the browser, then the fallback. Later calls in this
 * page reuse the answer. geolocate resolves to { latitude, longitude } or null.
 * askFallback resolves to { source, latitude, longitude }.
 */
export const createLocationResolver = ({
  initial = null,
  geolocate,
  askFallback,
  remember = () => {},
}) => {
  let memory = initial
  let pending = null
  const resolve = () => {
    if (memory) return Promise.resolve(memory)
    if (pending) return pending
    pending = (async () => {
      let fix = null
      try {
        fix = await geolocate()
      } catch {
        fix = null
      }
      const pair = fix ? coordinatePair(fix.latitude, fix.longitude) : null
      const location = pair ? { source: 'gps', ...pair } : await askFallback()
      memory = location
      try {
        remember(location)
      } catch {
        // The answer still stands for this page if the tab cannot store it.
      }
      return location
    })().finally(() => {
      pending = null
    })
    return pending
  }
  return { resolve }
}

/** A manual place or a decline kept for this tab. A GPS fix is not written here. */
export const rememberedLocation = (storage) => {
  try {
    const data = JSON.parse(storage.getItem(PLACE_KEY) || 'null')
    if (data?.source === 'declined')
      return { source: 'declined', latitude: null, longitude: null }
    if (data?.source === 'manual') {
      const pair = coordinatePair(data.latitude, data.longitude)
      if (pair) return { source: 'manual', ...pair }
    }
  } catch {
    return null
  }
  return null
}

export const rememberLocation = (storage, location) => {
  if (location.source === 'gps' || location.source === 'exif') return
  const value =
    location.source === 'manual'
      ? {
          source: 'manual',
          latitude: location.latitude,
          longitude: location.longitude,
        }
      : { source: 'declined' }
  storage.setItem(PLACE_KEY, JSON.stringify(value))
}

const readUint16 = (view, offset, little) =>
  offset + 2 <= view.byteLength ? view.getUint16(offset, little) : null

const readUint32 = (view, offset, little) =>
  offset + 4 <= view.byteLength ? view.getUint32(offset, little) : null

const textAt = (bytes, offset, length) => {
  if (offset < 0 || length < 0 || offset + length > bytes.length) return ''
  let out = ''
  for (let index = 0; index < length; index += 1)
    out += String.fromCharCode(bytes[offset + index])
  return out
}

const tiffFromJpeg = (bytes) => {
  let offset = 2
  while (offset + 4 < bytes.length) {
    if (bytes[offset] !== 0xff) return null
    while (offset < bytes.length && bytes[offset] === 0xff) offset += 1
    if (offset >= bytes.length) return null
    const marker = bytes[offset]
    offset += 1
    if (marker === 0xd9 || marker === 0xda) return null
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) continue
    if (offset + 2 > bytes.length) return null
    const size = (bytes[offset] << 8) | bytes[offset + 1]
    if (size < 2 || offset + size > bytes.length) return null
    if (marker === 0xe1 && textAt(bytes, offset + 2, 6) === 'Exif\0\0')
      return bytes.subarray(offset + 8, offset + size)
    offset += size
  }
  return null
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

const tiffFromPng = (bytes) => {
  if (bytes.length < 8 || PNG.some((byte, index) => bytes[index] !== byte))
    return null
  let offset = 8
  while (offset + 12 <= bytes.length) {
    const length =
      ((bytes[offset] << 24) |
        (bytes[offset + 1] << 16) |
        (bytes[offset + 2] << 8) |
        bytes[offset + 3]) >>>
      0
    const type = textAt(bytes, offset + 4, 4)
    const data = offset + 8
    if (data + length + 4 > bytes.length) return null
    if (type === 'eXIf') return bytes.subarray(data, data + length)
    if (type === 'IEND') return null
    offset = data + length + 4
  }
  return null
}

const exifTiff = (bytes) =>
  bytes[0] === 0xff && bytes[1] === 0xd8
    ? tiffFromJpeg(bytes)
    : bytes[0] === 0x89
      ? tiffFromPng(bytes)
      : null

const ifdEntry = (view, little, offset) => {
  const tag = readUint16(view, offset, little)
  const type = readUint16(view, offset + 2, little)
  const count = readUint32(view, offset + 4, little)
  const value = readUint32(view, offset + 8, little)
  return tag == null || type == null || count == null || value == null
    ? null
    : { tag, type, count, value }
}

const findTag = (view, little, ifdOffset, tag) => {
  const count = readUint16(view, ifdOffset, little)
  if (count == null || count > 200) return null
  for (let index = 0; index < count; index += 1) {
    const entry = ifdEntry(view, little, ifdOffset + 2 + index * 12)
    if (!entry) return null
    if (entry.tag === tag)
      return { ...entry, offset: ifdOffset + 2 + index * 12 }
  }
  return null
}

const rational = (view, little, offset, signed) => {
  if (offset + 8 > view.byteLength) return null
  const numerator = signed
    ? view.getInt32(offset, little)
    : view.getUint32(offset, little)
  const denominator = signed
    ? view.getInt32(offset + 4, little)
    : view.getUint32(offset + 4, little)
  return denominator === 0 ? null : numerator / denominator
}

const dms = (view, little, entry) => {
  if ((entry.type !== 5 && entry.type !== 10) || entry.count < 1) return null
  const parts = []
  const count = Math.min(entry.count, 3)
  for (let index = 0; index < count; index += 1) {
    const part = rational(
      view,
      little,
      entry.value + index * 8,
      entry.type === 10,
    )
    if (part == null) return null
    parts.push(part)
  }
  while (parts.length < 3) parts.push(0)
  return parts[0] + parts[1] / 60 + parts[2] / 3600
}

const refLetter = (bytes, entry) => {
  const start = entry.count <= 4 ? entry.offset + 8 : entry.value
  const letter = textAt(bytes, start, 1)
  return letter === 'N' || letter === 'S' || letter === 'E' || letter === 'W'
    ? letter
    : ''
}

const signedAngle = (value, ref) => {
  const magnitude = Math.abs(value)
  return ref === 'S' || ref === 'W' ? -magnitude : magnitude
}

const gpsFromTiff = (tiff) => {
  if (tiff.length < 8) return null
  const little = tiff[0] === 0x49 && tiff[1] === 0x49
  const big = tiff[0] === 0x4d && tiff[1] === 0x4d
  if (!little && !big) return null
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength)
  if (readUint16(view, 2, little) !== 42) return null
  const ifd0 = readUint32(view, 4, little)
  if (ifd0 == null) return null
  const pointer = findTag(view, little, ifd0, 0x8825)
  if (!pointer || pointer.type !== 4) return null
  const latEntry = findTag(view, little, pointer.value, 0x0002)
  const lonEntry = findTag(view, little, pointer.value, 0x0004)
  const latRef = findTag(view, little, pointer.value, 0x0001)
  const lonRef = findTag(view, little, pointer.value, 0x0003)
  if (!latEntry || !lonEntry) return null
  const latitude = dms(view, little, latEntry)
  const longitude = dms(view, little, lonEntry)
  if (latitude == null || longitude == null) return null
  const pair = coordinatePair(
    signedAngle(latitude, latRef ? refLetter(tiff, latRef) : ''),
    signedAngle(longitude, lonRef ? refLetter(tiff, lonRef) : ''),
  )
  return pair
}

/**
 * GPS latitude and longitude from a JPEG APP1 Exif block or a PNG eXIf
 * chunk, read on the device. Returns null when there is none. No other
 * EXIF field is returned.
 */
export const readExifGps = (bytes) => {
  if (!(bytes instanceof Uint8Array) || bytes.length < 8) return null
  try {
    const tiff = exifTiff(bytes)
    return tiff ? gpsFromTiff(tiff) : null
  } catch {
    return null
  }
}

const txDone = (tx) =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error ?? new Error('aborted'))
  })

const openSightingStore = () =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(STORE))
        db.createObjectStore(STORE, { keyPath: 'id' })
    }
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      resolve({
        async put(row) {
          const tx = db.transaction(STORE, 'readwrite')
          tx.objectStore(STORE).put(row)
          await txDone(tx)
        },
        async pending() {
          const tx = db.transaction(STORE, 'readonly')
          const requestAll = tx.objectStore(STORE).getAll()
          const rows = await new Promise((resolveRows, rejectRows) => {
            requestAll.onsuccess = () => resolveRows(requestAll.result)
            requestAll.onerror = () => rejectRows(requestAll.error)
          })
          await txDone(tx)
          return rows
        },
        async remove(id) {
          const tx = db.transaction(STORE, 'readwrite')
          tx.objectStore(STORE).delete(id)
          await txDone(tx)
        },
      })
    }
  })

const geolocate = () =>
  new Promise((resolve) => {
    if (!navigator.geolocation) {
      resolve(null)
      return
    }
    navigator.geolocation.getCurrentPosition(
      (position) =>
        resolve({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 120000 },
    )
  })

const askFallback = () =>
  new Promise((resolve) => {
    const panel = document.getElementById('identify-place')
    const note = document.getElementById('identify-place-note')
    const form = document.getElementById('identify-place-form')
    const skip = document.getElementById('identify-place-skip')
    const again = document.getElementById('identify-place-gps')
    if (!panel || !form || !skip) {
      resolve({ source: 'declined', latitude: null, longitude: null })
      return
    }
    if (note) note.textContent = PLACE_NOTE
    panel.hidden = false
    const finish = (location) => {
      panel.hidden = true
      form.removeEventListener('submit', onSubmit)
      skip.removeEventListener('click', onSkip)
      again?.removeEventListener('click', onAgain)
      resolve(location)
    }
    const onSkip = () =>
      finish({ source: 'declined', latitude: null, longitude: null })
    const onSubmit = (event) => {
      event.preventDefault()
      const location = parseCoordinates(
        document.getElementById('identify-place-lat')?.value,
        document.getElementById('identify-place-lon')?.value,
      )
      if (!location) {
        if (note)
          note.textContent =
            'Enter a latitude from -90 to 90 and a longitude from -180 to 180.'
        return
      }
      finish(location)
    }
    const onAgain = () => {
      again.disabled = true
      geolocate().then((fix) => {
        again.disabled = false
        const pair = fix ? coordinatePair(fix.latitude, fix.longitude) : null
        if (pair) finish({ source: 'gps', ...pair })
        else if (note)
          note.textContent =
            'This browser still has no location. Type coordinates, or save the sighting with no place.'
      })
    }
    form.addEventListener('submit', onSubmit)
    skip.addEventListener('click', onSkip)
    again?.addEventListener('click', onAgain)
  })

const savedLine = (row, status) => {
  if (status === 'rejected')
    return `Sighting of ${row.speciesName} was not saved.`
  if (status === 'kept')
    return `Sighting of ${row.speciesName} is saved on this device and will be sent when the connection allows.`
  if (row.locationSource === 'declined')
    return `Sighting of ${row.speciesName} saved, with no place.`
  return `Sighting of ${row.speciesName} saved.`
}

const showSaved = (row, { status }) => {
  const note = document.getElementById('identify-sighting')
  if (!note) return
  note.hidden = false
  note.textContent = savedLine(row, status)
}

const sendSightings = async (payloads) => {
  const response = await fetch('/api/sightings', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sightings: payloads }),
  })
  if (!response.ok) throw new Error(`sightings ${response.status}`)
  const body = await response.json()
  const outcomes = new Map()
  for (const item of body.results ?? [])
    if (item?.id && item.status) outcomes.set(item.id, item.status)
  return outcomes
}

let ready = null

const install = () => {
  const online = () => navigator.onLine !== false
  ready = openSightingStore()
    .catch(() => memorySightingStore())
    .then((store) => {
      const recorder = createSightingRecorder({
        store,
        send: sendSightings,
        resolveLocation: createLocationResolver({
          initial: rememberedLocation(sessionStorage),
          geolocate,
          askFallback,
          remember: (location) => rememberLocation(sessionStorage, location),
        }).resolve,
        online,
        onSaved: showSaved,
      })
      // Other pages only send rows that already have a place. Asking for a
      // place is limited to the identify pages, which are allowed to.
      const kick = () =>
        recorder
          .resume({ ask: Boolean(document.getElementById('identify-place')) })
          .catch(() => {})
      window.addEventListener('online', kick)
      kick()
      return recorder
    })
}

export const recordIdentification = (detail) =>
  (ready ?? Promise.resolve(null)).then((recorder) =>
    recorder ? recorder.note(detail) : null,
  )

if (typeof document !== 'undefined') install()
