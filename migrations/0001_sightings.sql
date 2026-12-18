-- Append-only log of AI identifications. The id is chosen on the device
-- so a retry after a lost response does not insert a second row.
-- No audio, no photo, and no account: a row is a species, a confidence,
-- a time, and an optional place.
CREATE TABLE sightings (
  id TEXT PRIMARY KEY,
  species_slug TEXT NOT NULL,
  species_name TEXT NOT NULL,
  confidence REAL NOT NULL CHECK (confidence >= 0 AND confidence <= 100),
  latitude REAL,
  longitude REAL,
  location_source TEXT NOT NULL CHECK (
    location_source IN ('exif', 'gps', 'manual', 'declined')
  ),
  observed_at TEXT NOT NULL,
  received_at TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('sound', 'photo')),
  CHECK (
    (
      location_source = 'declined'
      AND latitude IS NULL
      AND longitude IS NULL
    )
    OR (
      location_source != 'declined'
      AND latitude BETWEEN -90 AND 90
      AND longitude BETWEEN -180 AND 180
    )
  )
);

CREATE INDEX sightings_species ON sightings (species_slug, observed_at);

CREATE INDEX sightings_place ON sightings (latitude, longitude);
