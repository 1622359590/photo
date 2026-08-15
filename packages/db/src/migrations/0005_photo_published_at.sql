ALTER TABLE photos ADD COLUMN published_at timestamptz;

UPDATE photos
SET published_at = updated_at
WHERE status IN ('published', 'hidden')
  AND thumbnail_key IS NOT NULL
  AND display_key IS NOT NULL;

CREATE INDEX photos_event_published_at_idx
  ON photos(event_id, published_at DESC, id DESC)
  WHERE published_at IS NOT NULL;
