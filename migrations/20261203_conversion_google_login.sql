-- The Google upload logs in as Snapcards' own Ads account, where the Data
-- Manager service account is a user; the Bonisoft manager it named refused it.
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE OR REPLACE FUNCTION "trg_conversion_google_status_machine"() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
SET TimeZone = 'UTC'
SET DateStyle = 'ISO, YMD' AS $$
DECLARE
  outcome jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."google_status" IN ('sending') THEN
      RAISE EXCEPTION '% in % awaits an outcome and is not deleted', 'conversion', OLD."google_status" USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."google_status" = 'sending' AND (OLD."id" IS DISTINCT FROM NEW."id") THEN
    RAISE EXCEPTION '% in sending keeps its key until the outcome of %', 'conversion', 'conversion-google-ads:' || OLD."id"::text USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."google_status" = NEW."google_status" THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."google_status" <> 'sending' THEN
      -- A seed restores its row in the state it names, entering
      -- nothing (900_seed.sql marks its session as seeding). Any
      -- session may set the mark, so it counts only where the session
      -- logged in as the table's owner, as the seed's runner does; a
      -- client logs in as authenticator.
      IF coalesce(current_setting('pronto.seed', true), '') = 'on'
        AND pg_has_role(session_user, (SELECT c.relowner FROM pg_class c WHERE c.oid = TG_RELID), 'MEMBER') THEN
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'new % must start in initial state % (got %)', 'conversion', 'sending', NEW."google_status" USING ERRCODE = 'check_violation';
    END IF;
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('conversion-google-ads:' || NEW."id"::text, 'conversion-google-ads', jsonb_build_object('id', NEW."id"), jsonb_build_object('email', NEW."email_google", 'click', (SELECT jsonb_build_object('kind', a.kind, 'click_id', a.click_id) FROM public.pronto_attribution a WHERE a.owner = NEW.person AND a.network = 'google' ORDER BY a.clicked_at DESC, a.id DESC LIMIT 1), 'customer', '9399163358', 'action', CASE NEW."name" WHEN 'print_paid' THEN '7922433994' WHEN 'deck_created' THEN '7922433997' END, 'id', NEW."id", 'key', NEW."key", 'name', NEW."name", 'person', NEW."person", 'amount', NEW."amount", 'currency', NEW."currency", 'minor', NEW."minor", 'at', to_char(NEW."at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering sending again needs a new key', 'conversion-google-ads:' || NEW."id"::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'conversion-google-ads:' || NEW."id"::text), job_key => airlock.job_key('conversion-google-ads:' || NEW."id"::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD."google_status" = 'sending' THEN
      SELECT l."outcome" INTO outcome FROM "airlock"."external_effect_ledger" l WHERE l."key" = 'conversion-google-ads:' || OLD."id"::text;
      IF outcome IS NULL OR outcome->>'target' IS DISTINCT FROM NEW."google_status" THEN
        RAISE EXCEPTION '% leaves sending only by the recorded outcome of %', 'conversion', 'conversion-google-ads:' || OLD."id"::text USING ERRCODE = 'check_violation';
      END IF;

      IF NEW."google_status" = 'sent' AND outcome->>'kind' = 'done' THEN

        NEW."google_status" := 'sent';

        RETURN NEW;
      END IF;
      IF NEW."google_status" = 'failed' AND outcome->>'kind' <> 'done' THEN

        NEW."google_status" := 'failed';

        RETURN NEW;
      END IF;

      RAISE EXCEPTION 'invalid transition on % from % to %', 'conversion', OLD."google_status", NEW."google_status" USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."google_status" = 'sent' THEN
      RAISE EXCEPTION 'cannot transition from final state % on %', OLD."google_status", 'conversion' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."google_status" = 'failed' THEN
      RAISE EXCEPTION 'cannot transition from final state % on %', OLD."google_status", 'conversion' USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NEW;
END $$;
