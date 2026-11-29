SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- Deck creation timestamp on card_set; 005_create_tables.sql keeps the
-- applied baseline without it, so existing rows take now() at migration
-- time, new decks default to now(), and the seeded curated decks keep
-- deterministic creation dates.
ALTER TABLE card_set ADD COLUMN IF NOT EXISTS "created_at" portable_timestamp NOT NULL DEFAULT now();

UPDATE card_set SET created_at = v.created_at
FROM (VALUES
  ('01715ec4-c0ad-a1ac-c012-9529de214c09', timestamptz '2026-10-01 12:00:00+00'),
  ('09440a66-ff6f-494a-39c9-60e67740a0a3', timestamptz '2026-10-02 12:00:00+00'),
  ('0c1baad8-3f5b-d497-a8af-2f31a5076a0a', timestamptz '2026-10-03 12:00:00+00'),
  ('353dbec9-1fda-ef60-5e48-aae070ab4c28', timestamptz '2026-10-04 12:00:00+00'),
  ('40e83dce-ffdc-548b-7079-1d9f0a51ce88', timestamptz '2026-10-05 12:00:00+00'),
  ('4b1e3f27-d84c-0335-59bd-65fbf67c1185', timestamptz '2026-10-06 12:00:00+00'),
  ('69618be6-9206-f9c7-59eb-b5e4b072cf3d', timestamptz '2026-10-07 12:00:00+00'),
  ('8c406e8f-abb7-181c-7904-3551846fe884', timestamptz '2026-10-08 12:00:00+00')
) AS v(id, created_at)
WHERE card_set.id = v.id
  AND card_set.created_at IS DISTINCT FROM v.created_at;
