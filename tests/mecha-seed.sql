INSERT INTO app_user (id, handle, created_at)
VALUES ('eeeeeeee-eeee-eeee-eeee-000000000001', 'machine-coverage', '2026-01-01T00:00:00Z');

INSERT INTO print_order (id, owner_id, created_at, title, stock, cards, country)
VALUES
  ('ffffffff-ffff-ffff-ffff-000000000001', 'eeeeeeee-eeee-eeee-eeee-000000000001', '2026-01-01T00:00:00Z', 'Coverage US', 'gloss', 3, 'US'),
  ('ffffffff-ffff-ffff-ffff-000000000002', 'eeeeeeee-eeee-eeee-eeee-000000000001', '2026-01-01T00:00:00Z', 'Coverage BR', 'gloss', 3, 'BR');
