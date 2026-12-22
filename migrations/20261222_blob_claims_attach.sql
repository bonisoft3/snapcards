SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- Add blob attachment tracking to blob_plane.claim; migrations/baseline/803_blob_claims.sql
-- keeps the applied 2026-12-06 bytes while this forward migration carries the attach lifecycle.
ALTER TABLE blob_plane.claim ADD COLUMN IF NOT EXISTS attached_at timestamptz;

CREATE OR REPLACE FUNCTION blob_plane.claim_key(who uuid, wanted text) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog AS $$
DECLARE
  holder uuid;
  attached timestamptz;
BEGIN
  IF who IS NULL THEN RAISE EXCEPTION 'a claim needs a session' USING ERRCODE = 'PT401'; END IF;
  IF wanted IS NULL OR wanted !~ '^[A-Za-z0-9-]{1,128}\.[a-z0-9]{1,12}$' THEN
    RAISE EXCEPTION 'not a blob key' USING ERRCODE = 'PT400';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('blob_plane.claim'));
  SELECT owner, attached_at INTO holder, attached FROM blob_plane.claim WHERE key = wanted;
  IF holder = who AND attached IS NOT NULL THEN
    RAISE EXCEPTION 'claim % is already attached', wanted USING ERRCODE = 'PT409';
  END IF;
  IF holder = who THEN RETURN; END IF;
  IF FOUND THEN RAISE EXCEPTION 'another claim holds %', wanted USING ERRCODE = 'PT409'; END IF;
  IF (SELECT count(*) FROM blob_plane.claim WHERE claimed_at > now() - interval '1 day') >= 100000
    OR (SELECT count(*) FROM blob_plane.claim WHERE owner = who AND claimed_at > now() - interval '1 day') >= 1000 THEN
    RAISE EXCEPTION 'too many recent claims' USING ERRCODE = 'PT429';
  END IF;
  INSERT INTO blob_plane.claim (key, owner) VALUES (wanted, who);
END $$;

CREATE OR REPLACE FUNCTION blob_plane.may_write(who uuid, wanted text) RETURNS boolean
LANGUAGE sql STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog AS $$
  SELECT who IS NOT NULL AND EXISTS (SELECT 1 FROM blob_plane.claim WHERE key = wanted AND owner = who AND attached_at IS NULL)
$$;

CREATE OR REPLACE FUNCTION blob_plane.is_my_pending(who uuid, wanted text) RETURNS boolean
LANGUAGE sql STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog AS $$
  SELECT who IS NOT NULL AND EXISTS (SELECT 1 FROM blob_plane.claim WHERE key = wanted AND owner = who AND attached_at IS NULL)
$$;

-- rclone serve s3 ignores If-None-Match; overlapping in-flight PUTs wait on Rule 6 (immutable versioned attach).
CREATE OR REPLACE FUNCTION blob_plane.attach_key(who uuid, wanted text) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog AS $$
BEGIN
  IF who IS NULL THEN RAISE EXCEPTION 'an attach needs a session' USING ERRCODE = 'PT401'; END IF;
  UPDATE blob_plane.claim
     SET attached_at = now()
   WHERE key = wanted AND owner = who AND attached_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'blob % is not your pending upload', wanted USING ERRCODE = 'PT403';
  END IF;
END $$;

REVOKE ALL ON FUNCTION blob_plane.claim_key(uuid, text), blob_plane.may_write(uuid, text), blob_plane.is_my_pending(uuid, text), blob_plane.attach_key(uuid, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.is_my_pending_blob(key text) RETURNS boolean
LANGUAGE sql STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog AS $$
  SELECT blob_plane.is_my_pending(auth_uid(), key)
$$;

CREATE OR REPLACE FUNCTION public.attach_blob(key text) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog AS $$
BEGIN
  PERFORM blob_plane.attach_key(auth_uid(), key);
END $$;

REVOKE ALL ON FUNCTION public.claim_upload(), public.upload_allowed(text), public.is_my_pending_blob(text), public.attach_blob(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.claim_upload(), public.upload_allowed(text), public.is_my_pending_blob(text), public.attach_blob(text) TO anon, app_user;
NOTIFY pgrst, 'reload schema';
