# Sightings log

When `/identify/sound` or `/identify/photo` names a species, the page records one sighting. The log is there so a map can plot it later. This page does not draw that map.

A sighting is the species, a confidence percentage, a time, and a place when there is one. The recording and the photo are not part of it.

## What is recorded

| Field | Meaning |
| --- | --- |
| `id` | Chosen on the device (a UUID). Sending the same id again does not insert a second row. |
| `speciesSlug` | The guide's slug, for example `coracias-caudatus`. |
| `speciesName` | The English name stored for that slug. The name sent by the device is not kept. |
| `confidence` | The model's score as a percentage from 0 to 100, to one decimal place. |
| `latitude`, `longitude` | Decimal degrees, or both null. |
| `locationSource` | `exif`, `gps`, `manual`, or `declined`. See below. |
| `observedAt` | When the identification happened, in UTC (`2026-12-18T10:00:00.000Z`). |
| `channel` | `sound` or `photo`. |

The server also stores `received_at`, the time the row arrived. The read API does not return it.

The page records a species, not a family:

- A finished sound clip, when a species stands out: the top species.
- Listen mode: each species the first time it joins the list in that listening session.
- A finished photo, when the result is a species or an unsure species: the top species.
- Live mode: each time the named species changes. A family name is not a sighting. A camera frame has no EXIF position.

Naming the same bird again (another clip, another crop, Hold after Live) is another sighting.

## Privacy

The recording stays on the device. People may speak during it. It is not uploaded and it is not stored.

The photo stays on the device. A person, including a famous person or someone undressed, may be in it. It is not uploaded and it is not stored.

From a photo, the page reads only a GPS latitude and longitude in the EXIF block, on the device. That is a JPEG `APP1` Exif segment or a PNG `eXIf` chunk. Nothing else in the file is kept: no camera make, no thumbnail, no timestamp from the file. A HEIC photo has no position read from it. A camera frame in Live mode has none either.

The log has no account, no IP address, and no device id. The connecting IP is used only as the key for the rate limiter, and it is not written to the database, the logs, or the response.

Rows are public. Anyone who can open the site can read them.

## Place, and declining it

`locationSource` says where the coordinates came from. A self-reported place and a declined place are not stored as if they were EXIF or GPS.

| Source | Meaning |
| --- | --- |
| `exif` | GPS read from the photo on the device. Audio never has this. |
| `gps` | The browser Geolocation API, after the visitor allowed it. Only latitude and longitude are read. |
| `manual` | The visitor typed a latitude and longitude. |
| `declined` | No coordinates. The row is still stored. |

When a photo has an EXIF position, that position is used and the page does not ask.

Otherwise the page asks the browser for a location. That is the permission prompt. If the visitor allows it, later sightings on the same page reuse that answer, and the browser is not asked to show the prompt again while the permission stands. The GPS fix itself is not written to `sessionStorage`.

If they refuse, or the browser has no location, the page offers two choices:

- **Save without a place.** The row is stored with `locationSource: "declined"` and null coordinates. It can be found by species. A place search leaves it out, so a map has no point to plot.
- **Type decimal degrees.** South and west are negative. That is `manual`. Kruger is about 25° south and 31.5° east.

A decline or a typed place is remembered for the rest of the tab (`sessionStorage`), so Listen mode and Live mode do not ask on every species. Closing the tab forgets it. The next visit asks again.

A sighting is written to the on-device queue as soon as the species is named, before the visitor answers. Closing the page does not drop it. The next time an identify page is open, it asks again and then sends the row. Other pages of the site will send rows that already have a place, and they do not ask for one: only the identify pages are allowed to.

## Storage

The log is a [Cloudflare D1](https://developers.cloudflare.com/d1/) database, `knp-birds-sightings`, binding `SIGHTINGS_DB`.

D1 is SQLite. A sighting is an append-only row, and the two searches are SQL: an indexed lookup by species slug, and a bounding box (with a haversine test for a radius). KV is the guide's documents and cannot answer "inside this box". R2 is the photographs, audio, and models, and it is not queried. The recording and the photo never go into either.

The migration is `migrations/0001_sightings.sql`. `pnpm run deploy` applies remote migrations before it uploads KV and deploys the Worker. The command sets `CI=true` for that step so a build does not stop on a prompt.

Until `database_id` in `wrangler.toml` is a real id, deploy stops before it uploads anything and tells you to create the database. The Worker returns 503 from `/api/sightings` when the binding is missing, and the rest of the site still serves.

### Before it works in production

1. Create the database (this does not happen on deploy):

   ```sh
   pnpm exec wrangler d1 create knp-birds-sightings
   ```

2. Put the printed UUID on the `SIGHTINGS_DB` binding in `wrangler.toml`, in place of `00000000-0000-0000-0000-000000000000`.

3. Deploy as usual (`pnpm run deploy`, or Workers Builds). That applies the migration and then deploys the Worker.

The rate limiter is the `SIGHTINGS_LIMIT` binding in `wrangler.toml` (30 requests a minute). It is created with the Worker. It does not need a separate database.

For a local Worker, apply the migration to the local database first:

```sh
pnpm exec wrangler d1 migrations apply knp-birds-sightings --local
```

## API

JSON only. Responses are `no-store`. There is no HTML page.

### `POST /api/sightings`

One object, or `{ "sightings": [ ... ] }` with 1 to 20 rows. `Content-Type: application/json`. Body at most 32 KiB.

```json
{
  "id": "11111111-1111-4111-8111-111111111111",
  "speciesSlug": "coracias-caudatus",
  "confidence": 87.4,
  "latitude": -25.01,
  "longitude": 31.48,
  "locationSource": "gps",
  "observedAt": "2026-12-18T08:12:00.000Z",
  "channel": "sound"
}
```

`speciesName` may be sent and is ignored. Any other field, including a recording or a photo, is ignored.

The response lists each row as `stored`, `duplicate`, or `rejected` (with an `error`). A duplicate is the same `id` sent again. Rejected rows are not retried by the page: the species is unknown, the id is not a UUID, the time is implausible, or the place contradicts itself (a `declined` row that also has coordinates).

Confidence is clamped to 0–100. A coordinate outside the legal range is clamped onto the edge (−90 to 90, −180 to 180) and rounded to five decimal places, so a bad value cannot be stored off the map. The page itself refuses a typed coordinate outside the range and asks again, rather than clamping what the visitor typed.

The time must be within the last 400 days and not more than 10 minutes ahead of the server. That leaves room for a phone that was offline, and refuses a clock that is years off.

More than 30 POSTs a minute from one address get `429`. The address is not stored.

### `GET /api/sightings`

At least one of these. They combine with AND.

| Query | Meaning |
| --- | --- |
| `species` | A species slug. Includes rows with no place. |
| `south`, `west`, `north`, `east` | A bounding box, decimal degrees. `south` below `north`, `west` left of `east`. Rows with no place are left out. |
| `latitude`, `longitude`, `radiusKm` | A circle, in kilometres, up to 2000. Rows with no place are left out. |
| `limit` | 1 to 500. The default is 200. |

```json
{
  "sightings": [
    {
      "id": "11111111-1111-4111-8111-111111111111",
      "speciesSlug": "coracias-caudatus",
      "speciesName": "Lilac-breasted Roller",
      "confidence": 87.4,
      "latitude": -25.01,
      "longitude": 31.48,
      "locationSource": "exif",
      "observedAt": "2026-12-18T08:12:00.000Z",
      "channel": "photo"
    }
  ]
}
```

Newest first. A map plots the rows whose `latitude` is not null: `longitude` is x, `latitude` is y.

An unknown slug is 404. A missing search, a box that is upside down, or a radius without its centre is 400.

## Offline

The queue lives in IndexedDB (`knp-sightings`, object store `outbox`) on the device. If that store cannot be opened, the page keeps the queue in memory until it is closed.

Each row is sent when the device is online. The page tries on load and when the browser fires `online`. A failed send, including a 429 or a 503, leaves the row. A `stored` or `duplicate` response deletes it. The id makes the insert idempotent, so a response that was lost does not create a second sighting.

`/sightings.js` is loaded on every page, so a phone that comes back online on a species page still sends rows that already have a place. Rows that are still waiting for a place are finished on the next visit to an identify page.

The script is part of the installed app's shell, with the other identify scripts, so the queue still runs from a saved copy.
