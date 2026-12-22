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
  ending_ok boolean;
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
      IF coalesce(current_setting('airlock.ending', true), '') <> ''
        AND pg_has_role(session_user, (SELECT nspowner FROM pg_namespace WHERE nspname = 'airlock'), 'MEMBER') THEN
        IF current_setting('airlock.ending', true) IS DISTINCT FROM jsonb_build_object('key', 'conversion-google-ads:' || OLD."id"::text, 'target', NEW."google_status")::text THEN
          RAISE EXCEPTION '% leaves sending only by the recorded outcome of %', 'conversion', 'conversion-google-ads:' || OLD."id"::text USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."google_status" IS NULL OR NEW."google_status" NOT IN ('failed', 'sent') THEN
          RAISE EXCEPTION 'invalid transition on % from % to %', 'conversion', OLD."google_status", NEW."google_status" USING ERRCODE = 'check_violation';
        END IF;
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM "airlock"."external_effect_ledger" WHERE "key" = $1 AND "ended"->>''target'' = $2)'
          INTO ending_ok USING 'conversion-google-ads:' || OLD."id"::text, NEW."google_status";
        IF NOT ending_ok THEN
          RAISE EXCEPTION '% leaves sending only by the recorded outcome of %', 'conversion', 'conversion-google-ads:' || OLD."id"::text USING ERRCODE = 'check_violation';
        END IF;
        PERFORM set_config('airlock.ending', 'ended', true);
        RETURN NEW;
      END IF;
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

CREATE OR REPLACE FUNCTION "trg_conversion_meta_status_machine"() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
SET TimeZone = 'UTC'
SET DateStyle = 'ISO, YMD' AS $$
DECLARE
  outcome jsonb;
  ending_ok boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."meta_status" IN ('sending') THEN
      RAISE EXCEPTION '% in % awaits an outcome and is not deleted', 'conversion', OLD."meta_status" USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."meta_status" = 'sending' AND (OLD."id" IS DISTINCT FROM NEW."id") THEN
    RAISE EXCEPTION '% in sending keeps its key until the outcome of %', 'conversion', 'conversion-meta:' || OLD."id"::text USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."meta_status" = NEW."meta_status" THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."meta_status" <> 'sending' THEN
      -- A seed restores its row in the state it names, entering
      -- nothing (900_seed.sql marks its session as seeding). Any
      -- session may set the mark, so it counts only where the session
      -- logged in as the table's owner, as the seed's runner does; a
      -- client logs in as authenticator.
      IF coalesce(current_setting('pronto.seed', true), '') = 'on'
        AND pg_has_role(session_user, (SELECT c.relowner FROM pg_class c WHERE c.oid = TG_RELID), 'MEMBER') THEN
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'new % must start in initial state % (got %)', 'conversion', 'sending', NEW."meta_status" USING ERRCODE = 'check_violation';
    END IF;
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('conversion-meta:' || NEW."id"::text, 'conversion-meta', jsonb_build_object('id', NEW."id"), jsonb_build_object('email', NEW."email_meta", 'pixel', '1518972403470836', 'time', floor(extract(epoch FROM NEW."at"))::bigint, 'event', CASE NEW."name" WHEN 'print_paid' THEN 'Purchase' WHEN 'deck_created' THEN 'Lead' END, 'landing', (SELECT a.landing FROM public.pronto_attribution a WHERE a.owner = NEW.person AND a.network = 'meta' ORDER BY a.clicked_at DESC, a.id DESC LIMIT 1), 'fbclick', (SELECT jsonb_build_object('click_id', a.click_id, 'clicked_ms', (extract(epoch FROM a.clicked_at) * 1000)::bigint) FROM public.pronto_attribution a WHERE a.owner = NEW.person AND a.network = 'meta' ORDER BY a.clicked_at DESC, a.id DESC LIMIT 1), 'user_agent', (SELECT c.user_agent FROM public.pronto_consent c WHERE c.owner = NEW.person AND c.version = '2026-11-22' ORDER BY c.at DESC, c.id DESC LIMIT 1), 'page', (SELECT c.page FROM public.pronto_consent c WHERE c.owner = NEW.person AND c.version = '2026-11-22' ORDER BY c.at DESC, c.id DESC LIMIT 1), 'id', NEW."id", 'key', NEW."key", 'name', NEW."name", 'person', NEW."person", 'amount', NEW."amount", 'currency', NEW."currency", 'minor', NEW."minor", 'at', to_char(NEW."at" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering sending again needs a new key', 'conversion-meta:' || NEW."id"::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'conversion-meta:' || NEW."id"::text), job_key => airlock.job_key('conversion-meta:' || NEW."id"::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD."meta_status" = 'sending' THEN
      IF coalesce(current_setting('airlock.ending', true), '') <> ''
        AND pg_has_role(session_user, (SELECT nspowner FROM pg_namespace WHERE nspname = 'airlock'), 'MEMBER') THEN
        IF current_setting('airlock.ending', true) IS DISTINCT FROM jsonb_build_object('key', 'conversion-meta:' || OLD."id"::text, 'target', NEW."meta_status")::text THEN
          RAISE EXCEPTION '% leaves sending only by the recorded outcome of %', 'conversion', 'conversion-meta:' || OLD."id"::text USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."meta_status" IS NULL OR NEW."meta_status" NOT IN ('failed', 'sent') THEN
          RAISE EXCEPTION 'invalid transition on % from % to %', 'conversion', OLD."meta_status", NEW."meta_status" USING ERRCODE = 'check_violation';
        END IF;
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM "airlock"."external_effect_ledger" WHERE "key" = $1 AND "ended"->>''target'' = $2)'
          INTO ending_ok USING 'conversion-meta:' || OLD."id"::text, NEW."meta_status";
        IF NOT ending_ok THEN
          RAISE EXCEPTION '% leaves sending only by the recorded outcome of %', 'conversion', 'conversion-meta:' || OLD."id"::text USING ERRCODE = 'check_violation';
        END IF;
        PERFORM set_config('airlock.ending', 'ended', true);
        RETURN NEW;
      END IF;
      SELECT l."outcome" INTO outcome FROM "airlock"."external_effect_ledger" l WHERE l."key" = 'conversion-meta:' || OLD."id"::text;
      IF outcome IS NULL OR outcome->>'target' IS DISTINCT FROM NEW."meta_status" THEN
        RAISE EXCEPTION '% leaves sending only by the recorded outcome of %', 'conversion', 'conversion-meta:' || OLD."id"::text USING ERRCODE = 'check_violation';
      END IF;

      IF NEW."meta_status" = 'sent' AND outcome->>'kind' = 'done' THEN

        NEW."meta_status" := 'sent';

        RETURN NEW;
      END IF;
      IF NEW."meta_status" = 'failed' AND outcome->>'kind' <> 'done' THEN

        NEW."meta_status" := 'failed';

        RETURN NEW;
      END IF;

      RAISE EXCEPTION 'invalid transition on % from % to %', 'conversion', OLD."meta_status", NEW."meta_status" USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."meta_status" = 'sent' THEN
      RAISE EXCEPTION 'cannot transition from final state % on %', OLD."meta_status", 'conversion' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."meta_status" = 'failed' THEN
      RAISE EXCEPTION 'cannot transition from final state % on %', OLD."meta_status", 'conversion' USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION "trg_print_order_status_machine"() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
SET TimeZone = 'UTC'
SET DateStyle = 'ISO, YMD' AS $$
DECLARE
  outcome jsonb;
  ending_ok boolean;
  timer_delay text;
  timer_branch integer;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" IN ('quoting', 'quoting_br', 'converting', 'opening', 'checking', 'confirming', 'placing', 'placing_br', 'recording', 'vendor_checking', 'vendor_checking_br', 'notifying_shipped', 'alerting') THEN
      RAISE EXCEPTION '% in % awaits an outcome and is not deleted', 'print_order', OLD."status" USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' THEN
  SELECT t.delay, t.branch INTO timer_delay, timer_branch
    FROM public.machine_timer_tick t JOIN public.schedule s ON s.name = t.schedule
    WHERE t.transaction_id = pg_current_xact_id() AND t.branch IS NOT NULL
      AND t.machine = 'PrintOrderMachine'
      AND t."row" = jsonb_build_object('id', OLD."id"::text)
      AND t.state = OLD."status";
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."status" = 'quoting' AND (OLD."id" IS DISTINCT FROM NEW."id") THEN
    RAISE EXCEPTION '% in quoting keeps its key until the outcome of %', 'print_order', 'print-quote:' || OLD."id"::text USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."status" = 'quoting_br' AND (OLD."id" IS DISTINCT FROM NEW."id") THEN
    RAISE EXCEPTION '% in quoting_br keeps its key until the outcome of %', 'print_order', 'print-quote-br:' || OLD."id"::text USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."status" = 'converting' AND (OLD."id" IS DISTINCT FROM NEW."id") THEN
    RAISE EXCEPTION '% in converting keeps its key until the outcome of %', 'print_order', 'print-fx:' || OLD."id"::text USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."status" = 'opening' AND (OLD."id" IS DISTINCT FROM NEW."id") THEN
    RAISE EXCEPTION '% in opening keeps its key until the outcome of %', 'print_order', 'print-session:' || OLD."id"::text USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."status" = 'checking' AND (OLD."checks" IS DISTINCT FROM NEW."checks" OR OLD."id" IS DISTINCT FROM NEW."id") THEN
    RAISE EXCEPTION '% in checking keeps its key until the outcome of %', 'print_order', 'print-check:' || jsonb_build_array(OLD."id"::text, OLD."checks"::text)::text USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."status" = 'confirming' AND (OLD."id" IS DISTINCT FROM NEW."id") THEN
    RAISE EXCEPTION '% in confirming keeps its key until the outcome of %', 'print_order', 'print-confirm:' || OLD."id"::text USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."status" = 'placing' AND (OLD."id" IS DISTINCT FROM NEW."id") THEN
    RAISE EXCEPTION '% in placing keeps its key until the outcome of %', 'print_order', 'print-place:' || OLD."id"::text USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."status" = 'placing_br' AND (OLD."id" IS DISTINCT FROM NEW."id") THEN
    RAISE EXCEPTION '% in placing_br keeps its key until the outcome of %', 'print_order', 'print-place-br:' || OLD."id"::text USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."status" = 'recording' AND (OLD."id" IS DISTINCT FROM NEW."id") THEN
    RAISE EXCEPTION '% in recording keeps its key until the outcome of %', 'print_order', 'print-record:' || OLD."id"::text USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."status" = 'vendor_checking' AND (OLD."id" IS DISTINCT FROM NEW."id" OR OLD."vendor_checks" IS DISTINCT FROM NEW."vendor_checks") THEN
    RAISE EXCEPTION '% in vendor_checking keeps its key until the outcome of %', 'print_order', 'print-status:' || jsonb_build_array(OLD."id"::text, OLD."vendor_checks"::text)::text USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."status" = 'vendor_checking_br' AND (OLD."id" IS DISTINCT FROM NEW."id" OR OLD."vendor_checks" IS DISTINCT FROM NEW."vendor_checks") THEN
    RAISE EXCEPTION '% in vendor_checking_br keeps its key until the outcome of %', 'print_order', 'print-status-br:' || jsonb_build_array(OLD."id"::text, OLD."vendor_checks"::text)::text USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."status" = 'notifying_shipped' AND (OLD."id" IS DISTINCT FROM NEW."id") THEN
    RAISE EXCEPTION '% in notifying_shipped keeps its key until the outcome of %', 'print_order', 'print-shipped:' || OLD."id"::text USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."status" = 'alerting' AND (OLD."id" IS DISTINCT FROM NEW."id") THEN
    RAISE EXCEPTION '% in alerting keeps its key until the outcome of %', 'print_order', 'print-alert:' || OLD."id"::text USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."status" = NEW."status" AND timer_delay IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'draft' THEN
      -- A seed restores its row in the state it names, entering
      -- nothing (900_seed.sql marks its session as seeding). Any
      -- session may set the mark, so it counts only where the session
      -- logged in as the table's owner, as the seed's runner does; a
      -- client logs in as authenticator.
      IF coalesce(current_setting('pronto.seed', true), '') = 'on'
        AND pg_has_role(session_user, (SELECT c.relowner FROM pg_class c WHERE c.oid = TG_RELID), 'MEMBER') THEN
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'new % must start in initial state % (got %)', 'print_order', 'draft', NEW."status" USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD."status" = 'draft' THEN



      IF NEW."status" = 'quoting' AND timer_delay IS NULL THEN
        IF (NEW.country <> 'BR') IS NOT TRUE THEN
          RAISE EXCEPTION 'guard failed on % transition from % to %', 'print_order', 'draft', 'quoting' USING ERRCODE = 'check_violation';
        END IF;        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('print-quote:' || NEW."id"::text, 'print-quote', jsonb_build_object('id', NEW."id"), jsonb_build_object('stock', NEW."stock", 'cards', NEW."cards", 'country', NEW."country", 'currency', 'usd'))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering quoting again needs a new key', 'print-quote:' || NEW."id"::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'print-quote:' || NEW."id"::text), job_key => airlock.job_key('print-quote:' || NEW."id"::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
        RETURN NEW;
      END IF;
      IF NEW."status" = 'quoting_br' AND timer_delay IS NULL THEN
        IF (NEW.country = 'BR') IS NOT TRUE THEN
          RAISE EXCEPTION 'guard failed on % transition from % to %', 'print_order', 'draft', 'quoting_br' USING ERRCODE = 'check_violation';
        END IF;        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('print-quote-br:' || NEW."id"::text, 'print-quote-br', jsonb_build_object('id', NEW."id"), jsonb_build_object('stock', NEW."stock", 'cards', NEW."cards", 'postal_code', NEW."postal_code", 'currency', 'USD'))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering quoting_br again needs a new key', 'print-quote-br:' || NEW."id"::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'print-quote-br:' || NEW."id"::text), job_key => airlock.job_key('print-quote-br:' || NEW."id"::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'invalid transition on % from % to %', 'print_order', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'quoting' THEN
      IF coalesce(current_setting('airlock.ending', true), '') <> ''
        AND pg_has_role(session_user, (SELECT nspowner FROM pg_namespace WHERE nspname = 'airlock'), 'MEMBER') THEN
        IF current_setting('airlock.ending', true) IS DISTINCT FROM jsonb_build_object('key', 'print-quote:' || OLD."id"::text, 'target', NEW."status")::text THEN
          RAISE EXCEPTION '% leaves quoting only by the recorded outcome of %', 'print_order', 'print-quote:' || OLD."id"::text USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."status" IS NULL OR NEW."status" NOT IN ('attention', 'awaiting_payment', 'draft', 'open_failed', 'placed', 'placed_br', 'quote_failed', 'quoted', 'unpaid') THEN
          RAISE EXCEPTION 'invalid transition on % from % to %', 'print_order', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
        END IF;
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM "airlock"."external_effect_ledger" WHERE "key" = $1 AND "ended"->>''target'' = $2)'
          INTO ending_ok USING 'print-quote:' || OLD."id"::text, NEW."status";
        IF NOT ending_ok THEN
          RAISE EXCEPTION '% leaves quoting only by the recorded outcome of %', 'print_order', 'print-quote:' || OLD."id"::text USING ERRCODE = 'check_violation';
        END IF;
        PERFORM set_config('airlock.ending', 'ended', true);
        RETURN NEW;
      END IF;
      SELECT l."outcome" INTO outcome FROM "airlock"."external_effect_ledger" l WHERE l."key" = 'print-quote:' || OLD."id"::text;
      IF outcome IS NULL OR outcome->>'target' IS DISTINCT FROM NEW."status" THEN
        RAISE EXCEPTION '% leaves quoting only by the recorded outcome of %', 'print_order', 'print-quote:' || OLD."id"::text USING ERRCODE = 'check_violation';
      END IF;

      IF NEW."status" = 'converting' AND outcome->>'kind' = 'done' THEN

        NEW."status" := 'converting';
        NEW."cost" := (outcome->'data'->>'cost')::int;
        NEW."cost_shipping" := (outcome->'data'->>'shipping')::int;
        NEW."currency" := CASE NEW.country WHEN 'BR' THEN 'brl' WHEN 'AR' THEN 'ars' WHEN 'IL' THEN 'ils' WHEN 'US' THEN 'usd' WHEN 'GB' THEN 'gbp' WHEN 'CN' THEN 'cny' WHEN 'IN' THEN 'inr' END;
        NEW."sku" := outcome->'data'->>'sku';
        NEW."shipping_method" := outcome->'data'->>'shipping_method';
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('print-fx:' || NEW."id"::text, 'print-fx', jsonb_build_object('id', NEW."id"), jsonb_build_object('cost', NEW."cost", 'shipping', NEW."cost_shipping", 'currency', NEW."currency", 'markup_percent', 80))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering converting again needs a new key', 'print-fx:' || NEW."id"::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'print-fx:' || NEW."id"::text), job_key => airlock.job_key('print-fx:' || NEW."id"::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
        RETURN NEW;
      END IF;
      IF NEW."status" = 'quote_failed' AND outcome->>'kind' <> 'done' THEN

        NEW."status" := 'quote_failed';
        NEW."failure" := (outcome->>'kind') || ': ' || COALESCE(outcome->>'data', '');
        RETURN NEW;
      END IF;

      RAISE EXCEPTION 'invalid transition on % from % to %', 'print_order', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'quoting_br' THEN
      IF coalesce(current_setting('airlock.ending', true), '') <> ''
        AND pg_has_role(session_user, (SELECT nspowner FROM pg_namespace WHERE nspname = 'airlock'), 'MEMBER') THEN
        IF current_setting('airlock.ending', true) IS DISTINCT FROM jsonb_build_object('key', 'print-quote-br:' || OLD."id"::text, 'target', NEW."status")::text THEN
          RAISE EXCEPTION '% leaves quoting_br only by the recorded outcome of %', 'print_order', 'print-quote-br:' || OLD."id"::text USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."status" IS NULL OR NEW."status" NOT IN ('attention', 'awaiting_payment', 'draft', 'open_failed', 'placed', 'placed_br', 'quote_failed', 'quoted', 'unpaid') THEN
          RAISE EXCEPTION 'invalid transition on % from % to %', 'print_order', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
        END IF;
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM "airlock"."external_effect_ledger" WHERE "key" = $1 AND "ended"->>''target'' = $2)'
          INTO ending_ok USING 'print-quote-br:' || OLD."id"::text, NEW."status";
        IF NOT ending_ok THEN
          RAISE EXCEPTION '% leaves quoting_br only by the recorded outcome of %', 'print_order', 'print-quote-br:' || OLD."id"::text USING ERRCODE = 'check_violation';
        END IF;
        PERFORM set_config('airlock.ending', 'ended', true);
        RETURN NEW;
      END IF;
      SELECT l."outcome" INTO outcome FROM "airlock"."external_effect_ledger" l WHERE l."key" = 'print-quote-br:' || OLD."id"::text;
      IF outcome IS NULL OR outcome->>'target' IS DISTINCT FROM NEW."status" THEN
        RAISE EXCEPTION '% leaves quoting_br only by the recorded outcome of %', 'print_order', 'print-quote-br:' || OLD."id"::text USING ERRCODE = 'check_violation';
      END IF;

      IF NEW."status" = 'converting' AND outcome->>'kind' = 'done' THEN

        NEW."status" := 'converting';
        NEW."cost" := (outcome->'data'->>'cost')::int;
        NEW."cost_shipping" := (outcome->'data'->>'shipping')::int;
        NEW."currency" := 'brl';
        NEW."sku" := outcome->'data'->>'sku';
        NEW."shipping_method" := outcome->'data'->>'shipping_method';
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('print-fx:' || NEW."id"::text, 'print-fx', jsonb_build_object('id', NEW."id"), jsonb_build_object('cost', NEW."cost", 'shipping', NEW."cost_shipping", 'currency', NEW."currency", 'markup_percent', 80))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering converting again needs a new key', 'print-fx:' || NEW."id"::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'print-fx:' || NEW."id"::text), job_key => airlock.job_key('print-fx:' || NEW."id"::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
        RETURN NEW;
      END IF;
      IF NEW."status" = 'quote_failed' AND outcome->>'kind' <> 'done' THEN

        NEW."status" := 'quote_failed';
        NEW."failure" := (outcome->>'kind') || ': ' || COALESCE(outcome->>'data', '');
        RETURN NEW;
      END IF;

      RAISE EXCEPTION 'invalid transition on % from % to %', 'print_order', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'converting' THEN
      IF coalesce(current_setting('airlock.ending', true), '') <> ''
        AND pg_has_role(session_user, (SELECT nspowner FROM pg_namespace WHERE nspname = 'airlock'), 'MEMBER') THEN
        IF current_setting('airlock.ending', true) IS DISTINCT FROM jsonb_build_object('key', 'print-fx:' || OLD."id"::text, 'target', NEW."status")::text THEN
          RAISE EXCEPTION '% leaves converting only by the recorded outcome of %', 'print_order', 'print-fx:' || OLD."id"::text USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."status" IS NULL OR NEW."status" NOT IN ('attention', 'awaiting_payment', 'draft', 'open_failed', 'placed', 'placed_br', 'quote_failed', 'quoted', 'unpaid') THEN
          RAISE EXCEPTION 'invalid transition on % from % to %', 'print_order', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
        END IF;
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM "airlock"."external_effect_ledger" WHERE "key" = $1 AND "ended"->>''target'' = $2)'
          INTO ending_ok USING 'print-fx:' || OLD."id"::text, NEW."status";
        IF NOT ending_ok THEN
          RAISE EXCEPTION '% leaves converting only by the recorded outcome of %', 'print_order', 'print-fx:' || OLD."id"::text USING ERRCODE = 'check_violation';
        END IF;
        PERFORM set_config('airlock.ending', 'ended', true);
        RETURN NEW;
      END IF;
      SELECT l."outcome" INTO outcome FROM "airlock"."external_effect_ledger" l WHERE l."key" = 'print-fx:' || OLD."id"::text;
      IF outcome IS NULL OR outcome->>'target' IS DISTINCT FROM NEW."status" THEN
        RAISE EXCEPTION '% leaves converting only by the recorded outcome of %', 'print_order', 'print-fx:' || OLD."id"::text USING ERRCODE = 'check_violation';
      END IF;

      IF NEW."status" = 'quoted' AND outcome->>'kind' = 'done' THEN

        NEW."status" := 'quoted';
        NEW."item" := (outcome->'data'->>'item')::int;
        NEW."shipping" := (outcome->'data'->>'shipping')::int;
        NEW."total" := (outcome->'data'->>'total')::int;
        NEW."fx_quote" := outcome->'data'->>'quote';
        NEW."fx_rates" := (outcome->'data'->'rates')::json;
        NEW."fx_brl" := (outcome->'data'->>'brl')::int;
        NEW."margin" := (outcome->'data'->>'brl')::int - round(OLD.cost * (outcome->'data'->'rates'->'usd'->'rate_details'->>'reference_rate')::numeric)::int;
        RETURN NEW;
      END IF;
      IF NEW."status" = 'quote_failed' AND outcome->>'kind' <> 'done' THEN

        NEW."status" := 'quote_failed';
        NEW."failure" := (outcome->>'kind') || ': ' || COALESCE(outcome->>'data', '');
        RETURN NEW;
      END IF;

      RAISE EXCEPTION 'invalid transition on % from % to %', 'print_order', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'quote_failed' THEN
      RAISE EXCEPTION 'cannot transition from final state % on %', OLD."status", 'print_order' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'quoted' THEN



      IF NEW."status" = 'opening' AND timer_delay IS NULL THEN
        NEW."opened_at" := machine_clock();
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('print-session:' || NEW."id"::text, 'print-session', jsonb_build_object('id', NEW."id"), jsonb_build_object('id', NEW."id", 'total', NEW."total", 'currency', NEW."currency", 'country', NEW."country", 'title', NEW."title", 'artwork', NEW."artwork", 'email', NULLIF(NEW.delivery->'contact'->>'email', ''), 'opened_epoch', extract(epoch from COALESCE(NEW.opened_at, NEW.created_at))::bigint))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering opening again needs a new key', 'print-session:' || NEW."id"::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'print-session:' || NEW."id"::text), job_key => airlock.job_key('print-session:' || NEW."id"::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'invalid transition on % from % to %', 'print_order', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'opening' THEN
      IF coalesce(current_setting('airlock.ending', true), '') <> ''
        AND pg_has_role(session_user, (SELECT nspowner FROM pg_namespace WHERE nspname = 'airlock'), 'MEMBER') THEN
        IF current_setting('airlock.ending', true) IS DISTINCT FROM jsonb_build_object('key', 'print-session:' || OLD."id"::text, 'target', NEW."status")::text THEN
          RAISE EXCEPTION '% leaves opening only by the recorded outcome of %', 'print_order', 'print-session:' || OLD."id"::text USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."status" IS NULL OR NEW."status" NOT IN ('attention', 'awaiting_payment', 'draft', 'open_failed', 'placed', 'placed_br', 'quote_failed', 'quoted', 'unpaid') THEN
          RAISE EXCEPTION 'invalid transition on % from % to %', 'print_order', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
        END IF;
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM "airlock"."external_effect_ledger" WHERE "key" = $1 AND "ended"->>''target'' = $2)'
          INTO ending_ok USING 'print-session:' || OLD."id"::text, NEW."status";
        IF NOT ending_ok THEN
          RAISE EXCEPTION '% leaves opening only by the recorded outcome of %', 'print_order', 'print-session:' || OLD."id"::text USING ERRCODE = 'check_violation';
        END IF;
        PERFORM set_config('airlock.ending', 'ended', true);
        RETURN NEW;
      END IF;
      SELECT l."outcome" INTO outcome FROM "airlock"."external_effect_ledger" l WHERE l."key" = 'print-session:' || OLD."id"::text;
      IF outcome IS NULL OR outcome->>'target' IS DISTINCT FROM NEW."status" THEN
        RAISE EXCEPTION '% leaves opening only by the recorded outcome of %', 'print_order', 'print-session:' || OLD."id"::text USING ERRCODE = 'check_violation';
      END IF;

      IF NEW."status" = 'awaiting_payment' AND outcome->>'kind' = 'done' THEN

        NEW."status" := 'awaiting_payment';
        NEW."session_id" := outcome->'data'->>'id';
        NEW."checkout_url" := outcome->'data'->>'url';
        NEW."print_file" := substring(outcome->'data'->>'file' from 'mecha-objects/(.+)$');
        NEW."cover_file" := substring(outcome->'data'->>'cover' from 'mecha-objects/(.+)$');
        RETURN NEW;
      END IF;
      IF NEW."status" = 'open_failed' AND outcome->>'kind' <> 'done' THEN

        NEW."status" := 'open_failed';
        NEW."failure" := (outcome->>'kind') || ': ' || COALESCE(outcome->>'data', '');
        RETURN NEW;
      END IF;

      RAISE EXCEPTION 'invalid transition on % from % to %', 'print_order', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'open_failed' THEN
      RAISE EXCEPTION 'cannot transition from final state % on %', OLD."status", 'print_order' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'awaiting_payment' THEN



      IF NEW."status" = 'checking' AND timer_delay IS NULL THEN
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('print-check:' || jsonb_build_array(NEW."id"::text, NEW."checks"::text)::text, 'print-check', jsonb_build_object('id', NEW."id"), jsonb_build_object('id', NEW."id", 'session_id', NEW."session_id", 'total', NEW."total", 'currency', NEW."currency"))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering checking again needs a new key', 'print-check:' || jsonb_build_array(NEW."id"::text, NEW."checks"::text)::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'print-check:' || jsonb_build_array(NEW."id"::text, NEW."checks"::text)::text), job_key => airlock.job_key('print-check:' || jsonb_build_array(NEW."id"::text, NEW."checks"::text)::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
        RETURN NEW;
      END IF;
      IF NEW."status" = 'checking' AND timer_delay = '600000' AND timer_branch = 0 THEN
        NEW."checks" := OLD.checks + 1;
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('print-check:' || jsonb_build_array(NEW."id"::text, NEW."checks"::text)::text, 'print-check', jsonb_build_object('id', NEW."id"), jsonb_build_object('id', NEW."id", 'session_id', NEW."session_id", 'total', NEW."total", 'currency', NEW."currency"))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering checking again needs a new key', 'print-check:' || jsonb_build_array(NEW."id"::text, NEW."checks"::text)::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'print-check:' || jsonb_build_array(NEW."id"::text, NEW."checks"::text)::text), job_key => airlock.job_key('print-check:' || jsonb_build_array(NEW."id"::text, NEW."checks"::text)::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'invalid transition on % from % to %', 'print_order', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'checking' THEN
      IF coalesce(current_setting('airlock.ending', true), '') <> ''
        AND pg_has_role(session_user, (SELECT nspowner FROM pg_namespace WHERE nspname = 'airlock'), 'MEMBER') THEN
        IF current_setting('airlock.ending', true) IS DISTINCT FROM jsonb_build_object('key', 'print-check:' || jsonb_build_array(OLD."id"::text, OLD."checks"::text)::text, 'target', NEW."status")::text THEN
          RAISE EXCEPTION '% leaves checking only by the recorded outcome of %', 'print_order', 'print-check:' || jsonb_build_array(OLD."id"::text, OLD."checks"::text)::text USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."status" IS NULL OR NEW."status" NOT IN ('attention', 'awaiting_payment', 'draft', 'open_failed', 'placed', 'placed_br', 'quote_failed', 'quoted', 'unpaid') THEN
          RAISE EXCEPTION 'invalid transition on % from % to %', 'print_order', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
        END IF;
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM "airlock"."external_effect_ledger" WHERE "key" = $1 AND "ended"->>''target'' = $2)'
          INTO ending_ok USING 'print-check:' || jsonb_build_array(OLD."id"::text, OLD."checks"::text)::text, NEW."status";
        IF NOT ending_ok THEN
          RAISE EXCEPTION '% leaves checking only by the recorded outcome of %', 'print_order', 'print-check:' || jsonb_build_array(OLD."id"::text, OLD."checks"::text)::text USING ERRCODE = 'check_violation';
        END IF;
        PERFORM set_config('airlock.ending', 'ended', true);
        RETURN NEW;
      END IF;
      SELECT l."outcome" INTO outcome FROM "airlock"."external_effect_ledger" l WHERE l."key" = 'print-check:' || jsonb_build_array(OLD."id"::text, OLD."checks"::text)::text;
      IF outcome IS NULL OR outcome->>'target' IS DISTINCT FROM NEW."status" THEN
        RAISE EXCEPTION '% leaves checking only by the recorded outcome of %', 'print_order', 'print-check:' || jsonb_build_array(OLD."id"::text, OLD."checks"::text)::text USING ERRCODE = 'check_violation';
      END IF;

      IF NEW."status" = 'confirming' AND outcome->>'kind' = 'done' THEN

        NEW."status" := 'confirming';
        NEW."paid_at" := machine_clock();
        NEW."payment_state" := 'paid';
        NEW."payment_intent" := outcome->'data'->>'payment_intent';
        NEW."customer_email" := outcome->'data'->>'email';
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('print-confirm:' || NEW."id"::text, 'print-confirm', jsonb_build_object('id', NEW."id"), jsonb_build_object('sku', NEW."sku", 'to', 'davi@davi.eng.br', 'session_id', NEW."session_id", 'id', NEW."id", 'title', NEW."title", 'stock', NEW."stock", 'cards', NEW."cards", 'country', NEW."country", 'total', NEW."total", 'currency', NEW."currency", 'email', NEW."customer_email", 'delivery', NEW."delivery", 'print_file', NEW."print_file", 'cover_file', NEW."cover_file"))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering confirming again needs a new key', 'print-confirm:' || NEW."id"::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'print-confirm:' || NEW."id"::text), job_key => airlock.job_key('print-confirm:' || NEW."id"::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
        RETURN NEW;
      END IF;
      IF NEW."status" = 'awaiting_payment' AND outcome->>'kind' <> 'done' AND (outcome->'data'->>'state' IN ('expired', 'failed')) IS TRUE THEN

        NEW."status" := 'unpaid';
        NEW."payment_state" := outcome->'data'->>'state';
        RETURN NEW;
      END IF;
      IF NEW."status" = 'awaiting_payment' AND outcome->>'kind' <> 'done' THEN

        NEW."status" := 'awaiting_payment';
        NEW."payment_state" := COALESCE(outcome->'data'->>'state', outcome->>'kind');
        RETURN NEW;
      END IF;

      RAISE EXCEPTION 'invalid transition on % from % to %', 'print_order', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'confirming' THEN
      IF coalesce(current_setting('airlock.ending', true), '') <> ''
        AND pg_has_role(session_user, (SELECT nspowner FROM pg_namespace WHERE nspname = 'airlock'), 'MEMBER') THEN
        IF current_setting('airlock.ending', true) IS DISTINCT FROM jsonb_build_object('key', 'print-confirm:' || OLD."id"::text, 'target', NEW."status")::text THEN
          RAISE EXCEPTION '% leaves confirming only by the recorded outcome of %', 'print_order', 'print-confirm:' || OLD."id"::text USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."status" IS NULL OR NEW."status" NOT IN ('attention', 'awaiting_payment', 'draft', 'open_failed', 'placed', 'placed_br', 'quote_failed', 'quoted', 'unpaid') THEN
          RAISE EXCEPTION 'invalid transition on % from % to %', 'print_order', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
        END IF;
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM "airlock"."external_effect_ledger" WHERE "key" = $1 AND "ended"->>''target'' = $2)'
          INTO ending_ok USING 'print-confirm:' || OLD."id"::text, NEW."status";
        IF NOT ending_ok THEN
          RAISE EXCEPTION '% leaves confirming only by the recorded outcome of %', 'print_order', 'print-confirm:' || OLD."id"::text USING ERRCODE = 'check_violation';
        END IF;
        PERFORM set_config('airlock.ending', 'ended', true);
        RETURN NEW;
      END IF;
      SELECT l."outcome" INTO outcome FROM "airlock"."external_effect_ledger" l WHERE l."key" = 'print-confirm:' || OLD."id"::text;
      IF outcome IS NULL OR outcome->>'target' IS DISTINCT FROM NEW."status" THEN
        RAISE EXCEPTION '% leaves confirming only by the recorded outcome of %', 'print_order', 'print-confirm:' || OLD."id"::text USING ERRCODE = 'check_violation';
      END IF;

      IF NEW."status" = 'placing' AND outcome->>'kind' = 'done' AND (NEW.country = 'BR' AND NEW.cover_file IS NOT NULL) IS TRUE THEN

        NEW."status" := 'placing_br';
        NEW."mail_message_id" := outcome->'data'->>'message_id';
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('print-place-br:' || NEW."id"::text, 'print-place-br', jsonb_build_object('id', NEW."id"), jsonb_build_object('id', NEW."id", 'title', NEW."title", 'stock', NEW."stock", 'cards', NEW."cards", 'delivery', NEW."delivery", 'sku', NEW."sku", 'shipping_method', NEW."shipping_method", 'email', NEW."customer_email", 'print_file', NEW."print_file", 'cover_file', NEW."cover_file"))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering placing_br again needs a new key', 'print-place-br:' || NEW."id"::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'print-place-br:' || NEW."id"::text), job_key => airlock.job_key('print-place-br:' || NEW."id"::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
        RETURN NEW;
      END IF;
      IF NEW."status" = 'placing' AND outcome->>'kind' = 'done' THEN

        NEW."status" := 'placing';
        NEW."mail_message_id" := outcome->'data'->>'message_id';
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('print-place:' || NEW."id"::text, 'print-place', jsonb_build_object('id', NEW."id"), jsonb_build_object('id', NEW."id", 'artwork', NEW."artwork", 'delivery', NEW."delivery", 'sku', NEW."sku", 'shipping_method', NEW."shipping_method", 'email', NEW."customer_email"))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering placing again needs a new key', 'print-place:' || NEW."id"::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'print-place:' || NEW."id"::text), job_key => airlock.job_key('print-place:' || NEW."id"::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
        RETURN NEW;
      END IF;
      IF NEW."status" = 'placing' AND outcome->>'kind' <> 'done' AND (NEW.country = 'BR' AND NEW.cover_file IS NOT NULL) IS TRUE THEN

        NEW."status" := 'placing_br';
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('print-place-br:' || NEW."id"::text, 'print-place-br', jsonb_build_object('id', NEW."id"), jsonb_build_object('id', NEW."id", 'title', NEW."title", 'stock', NEW."stock", 'cards', NEW."cards", 'delivery', NEW."delivery", 'sku', NEW."sku", 'shipping_method', NEW."shipping_method", 'email', NEW."customer_email", 'print_file', NEW."print_file", 'cover_file', NEW."cover_file"))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering placing_br again needs a new key', 'print-place-br:' || NEW."id"::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'print-place-br:' || NEW."id"::text), job_key => airlock.job_key('print-place-br:' || NEW."id"::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
        RETURN NEW;
      END IF;
      IF NEW."status" = 'placing' AND outcome->>'kind' <> 'done' THEN

        NEW."status" := 'placing';
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('print-place:' || NEW."id"::text, 'print-place', jsonb_build_object('id', NEW."id"), jsonb_build_object('id', NEW."id", 'artwork', NEW."artwork", 'delivery', NEW."delivery", 'sku', NEW."sku", 'shipping_method', NEW."shipping_method", 'email', NEW."customer_email"))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering placing again needs a new key', 'print-place:' || NEW."id"::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'print-place:' || NEW."id"::text), job_key => airlock.job_key('print-place:' || NEW."id"::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
        RETURN NEW;
      END IF;

      RAISE EXCEPTION 'invalid transition on % from % to %', 'print_order', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'unpaid' THEN
      RAISE EXCEPTION 'cannot transition from final state % on %', OLD."status", 'print_order' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'placing' THEN
      IF coalesce(current_setting('airlock.ending', true), '') <> ''
        AND pg_has_role(session_user, (SELECT nspowner FROM pg_namespace WHERE nspname = 'airlock'), 'MEMBER') THEN
        IF current_setting('airlock.ending', true) IS DISTINCT FROM jsonb_build_object('key', 'print-place:' || OLD."id"::text, 'target', NEW."status")::text THEN
          RAISE EXCEPTION '% leaves placing only by the recorded outcome of %', 'print_order', 'print-place:' || OLD."id"::text USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."status" IS NULL OR NEW."status" NOT IN ('attention', 'awaiting_payment', 'draft', 'open_failed', 'placed', 'placed_br', 'quote_failed', 'quoted', 'unpaid') THEN
          RAISE EXCEPTION 'invalid transition on % from % to %', 'print_order', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
        END IF;
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM "airlock"."external_effect_ledger" WHERE "key" = $1 AND "ended"->>''target'' = $2)'
          INTO ending_ok USING 'print-place:' || OLD."id"::text, NEW."status";
        IF NOT ending_ok THEN
          RAISE EXCEPTION '% leaves placing only by the recorded outcome of %', 'print_order', 'print-place:' || OLD."id"::text USING ERRCODE = 'check_violation';
        END IF;
        PERFORM set_config('airlock.ending', 'ended', true);
        RETURN NEW;
      END IF;
      SELECT l."outcome" INTO outcome FROM "airlock"."external_effect_ledger" l WHERE l."key" = 'print-place:' || OLD."id"::text;
      IF outcome IS NULL OR outcome->>'target' IS DISTINCT FROM NEW."status" THEN
        RAISE EXCEPTION '% leaves placing only by the recorded outcome of %', 'print_order', 'print-place:' || OLD."id"::text USING ERRCODE = 'check_violation';
      END IF;

      IF NEW."status" = 'recording' AND outcome->>'kind' = 'done' THEN

        NEW."status" := 'recording';
        NEW."vendor_order_id" := outcome->'data'->>'id';
        NEW."vendor_state" := CASE outcome->'data'->>'stage' WHEN 'OnHold' THEN 'on_hold' ELSE 'in_progress' END;
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('print-record:' || NEW."id"::text, 'print-record', jsonb_build_object('id', NEW."id"), jsonb_build_object('sku', NEW."sku", 'cost', NEW."cost", 'fx_quote', NEW."fx_quote", 'fx_brl', NEW."fx_brl", 'vendor_order_id', NEW."vendor_order_id", 'mail_message_id', NEW."mail_message_id", 'to', 'davi@davi.eng.br', 'session_id', NEW."session_id", 'id', NEW."id", 'title', NEW."title", 'stock', NEW."stock", 'cards', NEW."cards", 'country', NEW."country", 'total', NEW."total", 'currency', NEW."currency", 'email', NEW."customer_email", 'delivery', NEW."delivery", 'print_file', NEW."print_file", 'cover_file', NEW."cover_file"))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering recording again needs a new key', 'print-record:' || NEW."id"::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'print-record:' || NEW."id"::text), job_key => airlock.job_key('print-record:' || NEW."id"::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
        RETURN NEW;
      END IF;
      IF NEW."status" = 'alerting' AND outcome->>'kind' <> 'done' THEN

        NEW."status" := 'alerting';
        NEW."failure" := (outcome->>'kind') || ': ' || COALESCE(outcome->>'data', '');
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('print-alert:' || NEW."id"::text, 'print-alert', jsonb_build_object('id', NEW."id"), jsonb_build_object('failure', NEW."failure", 'to', 'davi@davi.eng.br', 'session_id', NEW."session_id", 'id', NEW."id", 'title', NEW."title", 'stock', NEW."stock", 'cards', NEW."cards", 'country', NEW."country", 'total', NEW."total", 'currency', NEW."currency", 'email', NEW."customer_email", 'delivery', NEW."delivery", 'print_file', NEW."print_file", 'cover_file', NEW."cover_file"))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering alerting again needs a new key', 'print-alert:' || NEW."id"::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'print-alert:' || NEW."id"::text), job_key => airlock.job_key('print-alert:' || NEW."id"::text), max_attempts => 45);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
        RETURN NEW;
      END IF;

      RAISE EXCEPTION 'invalid transition on % from % to %', 'print_order', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'placing_br' THEN
      IF coalesce(current_setting('airlock.ending', true), '') <> ''
        AND pg_has_role(session_user, (SELECT nspowner FROM pg_namespace WHERE nspname = 'airlock'), 'MEMBER') THEN
        IF current_setting('airlock.ending', true) IS DISTINCT FROM jsonb_build_object('key', 'print-place-br:' || OLD."id"::text, 'target', NEW."status")::text THEN
          RAISE EXCEPTION '% leaves placing_br only by the recorded outcome of %', 'print_order', 'print-place-br:' || OLD."id"::text USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."status" IS NULL OR NEW."status" NOT IN ('attention', 'awaiting_payment', 'draft', 'open_failed', 'placed', 'placed_br', 'quote_failed', 'quoted', 'unpaid') THEN
          RAISE EXCEPTION 'invalid transition on % from % to %', 'print_order', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
        END IF;
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM "airlock"."external_effect_ledger" WHERE "key" = $1 AND "ended"->>''target'' = $2)'
          INTO ending_ok USING 'print-place-br:' || OLD."id"::text, NEW."status";
        IF NOT ending_ok THEN
          RAISE EXCEPTION '% leaves placing_br only by the recorded outcome of %', 'print_order', 'print-place-br:' || OLD."id"::text USING ERRCODE = 'check_violation';
        END IF;
        PERFORM set_config('airlock.ending', 'ended', true);
        RETURN NEW;
      END IF;
      SELECT l."outcome" INTO outcome FROM "airlock"."external_effect_ledger" l WHERE l."key" = 'print-place-br:' || OLD."id"::text;
      IF outcome IS NULL OR outcome->>'target' IS DISTINCT FROM NEW."status" THEN
        RAISE EXCEPTION '% leaves placing_br only by the recorded outcome of %', 'print_order', 'print-place-br:' || OLD."id"::text USING ERRCODE = 'check_violation';
      END IF;

      IF NEW."status" = 'recording' AND outcome->>'kind' = 'done' THEN

        NEW."status" := 'recording';
        NEW."vendor_order_id" := outcome->'data'->>'id';
        NEW."vendor_state" := COALESCE(outcome->'data'->>'stage', 'in_progress');
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('print-record:' || NEW."id"::text, 'print-record', jsonb_build_object('id', NEW."id"), jsonb_build_object('sku', NEW."sku", 'cost', NEW."cost", 'fx_quote', NEW."fx_quote", 'fx_brl', NEW."fx_brl", 'vendor_order_id', NEW."vendor_order_id", 'mail_message_id', NEW."mail_message_id", 'to', 'davi@davi.eng.br', 'session_id', NEW."session_id", 'id', NEW."id", 'title', NEW."title", 'stock', NEW."stock", 'cards', NEW."cards", 'country', NEW."country", 'total', NEW."total", 'currency', NEW."currency", 'email', NEW."customer_email", 'delivery', NEW."delivery", 'print_file', NEW."print_file", 'cover_file', NEW."cover_file"))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering recording again needs a new key', 'print-record:' || NEW."id"::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'print-record:' || NEW."id"::text), job_key => airlock.job_key('print-record:' || NEW."id"::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
        RETURN NEW;
      END IF;
      IF NEW."status" = 'alerting' AND outcome->>'kind' <> 'done' THEN

        NEW."status" := 'alerting';
        NEW."failure" := (outcome->>'kind') || ': ' || COALESCE(outcome->>'data', '');
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('print-alert:' || NEW."id"::text, 'print-alert', jsonb_build_object('id', NEW."id"), jsonb_build_object('failure', NEW."failure", 'to', 'davi@davi.eng.br', 'session_id', NEW."session_id", 'id', NEW."id", 'title', NEW."title", 'stock', NEW."stock", 'cards', NEW."cards", 'country', NEW."country", 'total', NEW."total", 'currency', NEW."currency", 'email', NEW."customer_email", 'delivery', NEW."delivery", 'print_file', NEW."print_file", 'cover_file', NEW."cover_file"))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering alerting again needs a new key', 'print-alert:' || NEW."id"::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'print-alert:' || NEW."id"::text), job_key => airlock.job_key('print-alert:' || NEW."id"::text), max_attempts => 45);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
        RETURN NEW;
      END IF;

      RAISE EXCEPTION 'invalid transition on % from % to %', 'print_order', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'recording' THEN
      IF coalesce(current_setting('airlock.ending', true), '') <> ''
        AND pg_has_role(session_user, (SELECT nspowner FROM pg_namespace WHERE nspname = 'airlock'), 'MEMBER') THEN
        IF current_setting('airlock.ending', true) IS DISTINCT FROM jsonb_build_object('key', 'print-record:' || OLD."id"::text, 'target', NEW."status")::text THEN
          RAISE EXCEPTION '% leaves recording only by the recorded outcome of %', 'print_order', 'print-record:' || OLD."id"::text USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."status" IS NULL OR NEW."status" NOT IN ('attention', 'awaiting_payment', 'draft', 'open_failed', 'placed', 'placed_br', 'quote_failed', 'quoted', 'unpaid') THEN
          RAISE EXCEPTION 'invalid transition on % from % to %', 'print_order', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
        END IF;
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM "airlock"."external_effect_ledger" WHERE "key" = $1 AND "ended"->>''target'' = $2)'
          INTO ending_ok USING 'print-record:' || OLD."id"::text, NEW."status";
        IF NOT ending_ok THEN
          RAISE EXCEPTION '% leaves recording only by the recorded outcome of %', 'print_order', 'print-record:' || OLD."id"::text USING ERRCODE = 'check_violation';
        END IF;
        PERFORM set_config('airlock.ending', 'ended', true);
        RETURN NEW;
      END IF;
      SELECT l."outcome" INTO outcome FROM "airlock"."external_effect_ledger" l WHERE l."key" = 'print-record:' || OLD."id"::text;
      IF outcome IS NULL OR outcome->>'target' IS DISTINCT FROM NEW."status" THEN
        RAISE EXCEPTION '% leaves recording only by the recorded outcome of %', 'print_order', 'print-record:' || OLD."id"::text USING ERRCODE = 'check_violation';
      END IF;

      IF NEW."status" = 'placed' AND outcome->>'kind' = 'done' AND (NEW.country = 'BR' AND NEW.cover_file IS NOT NULL) IS TRUE THEN

        NEW."status" := 'placed_br';

        RETURN NEW;
      END IF;
      IF NEW."status" = 'placed' AND outcome->>'kind' = 'done' THEN

        NEW."status" := 'placed';

        RETURN NEW;
      END IF;
      IF NEW."status" = 'placed' AND outcome->>'kind' <> 'done' AND (NEW.country = 'BR' AND NEW.cover_file IS NOT NULL) IS TRUE THEN

        NEW."status" := 'placed_br';

        RETURN NEW;
      END IF;
      IF NEW."status" = 'placed' AND outcome->>'kind' <> 'done' THEN

        NEW."status" := 'placed';

        RETURN NEW;
      END IF;

      RAISE EXCEPTION 'invalid transition on % from % to %', 'print_order', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'placed' THEN



      IF NEW."status" = 'vendor_checking' AND timer_delay IS NULL THEN
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('print-status:' || jsonb_build_array(NEW."id"::text, NEW."vendor_checks"::text)::text, 'print-status', jsonb_build_object('id', NEW."id"), jsonb_build_object('id', NEW."id", 'vendor_order_id', NEW."vendor_order_id"))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering vendor_checking again needs a new key', 'print-status:' || jsonb_build_array(NEW."id"::text, NEW."vendor_checks"::text)::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'print-status:' || jsonb_build_array(NEW."id"::text, NEW."vendor_checks"::text)::text), job_key => airlock.job_key('print-status:' || jsonb_build_array(NEW."id"::text, NEW."vendor_checks"::text)::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
        RETURN NEW;
      END IF;
      IF NEW."status" = 'vendor_checking' AND timer_delay = '7200000' AND timer_branch = 0 THEN
        NEW."vendor_checks" := OLD.vendor_checks + 1;
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('print-status:' || jsonb_build_array(NEW."id"::text, NEW."vendor_checks"::text)::text, 'print-status', jsonb_build_object('id', NEW."id"), jsonb_build_object('id', NEW."id", 'vendor_order_id', NEW."vendor_order_id"))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering vendor_checking again needs a new key', 'print-status:' || jsonb_build_array(NEW."id"::text, NEW."vendor_checks"::text)::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'print-status:' || jsonb_build_array(NEW."id"::text, NEW."vendor_checks"::text)::text), job_key => airlock.job_key('print-status:' || jsonb_build_array(NEW."id"::text, NEW."vendor_checks"::text)::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'invalid transition on % from % to %', 'print_order', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'placed_br' THEN



      IF NEW."status" = 'vendor_checking_br' AND timer_delay IS NULL THEN
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('print-status-br:' || jsonb_build_array(NEW."id"::text, NEW."vendor_checks"::text)::text, 'print-status-br', jsonb_build_object('id', NEW."id"), jsonb_build_object('id', NEW."id", 'vendor_order_id', NEW."vendor_order_id"))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering vendor_checking_br again needs a new key', 'print-status-br:' || jsonb_build_array(NEW."id"::text, NEW."vendor_checks"::text)::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'print-status-br:' || jsonb_build_array(NEW."id"::text, NEW."vendor_checks"::text)::text), job_key => airlock.job_key('print-status-br:' || jsonb_build_array(NEW."id"::text, NEW."vendor_checks"::text)::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
        RETURN NEW;
      END IF;
      IF NEW."status" = 'vendor_checking_br' AND timer_delay = '7200000' AND timer_branch = 0 THEN
        NEW."vendor_checks" := OLD.vendor_checks + 1;
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('print-status-br:' || jsonb_build_array(NEW."id"::text, NEW."vendor_checks"::text)::text, 'print-status-br', jsonb_build_object('id', NEW."id"), jsonb_build_object('id', NEW."id", 'vendor_order_id', NEW."vendor_order_id"))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering vendor_checking_br again needs a new key', 'print-status-br:' || jsonb_build_array(NEW."id"::text, NEW."vendor_checks"::text)::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'print-status-br:' || jsonb_build_array(NEW."id"::text, NEW."vendor_checks"::text)::text), job_key => airlock.job_key('print-status-br:' || jsonb_build_array(NEW."id"::text, NEW."vendor_checks"::text)::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'invalid transition on % from % to %', 'print_order', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'vendor_checking' THEN
      IF coalesce(current_setting('airlock.ending', true), '') <> ''
        AND pg_has_role(session_user, (SELECT nspowner FROM pg_namespace WHERE nspname = 'airlock'), 'MEMBER') THEN
        IF current_setting('airlock.ending', true) IS DISTINCT FROM jsonb_build_object('key', 'print-status:' || jsonb_build_array(OLD."id"::text, OLD."vendor_checks"::text)::text, 'target', NEW."status")::text THEN
          RAISE EXCEPTION '% leaves vendor_checking only by the recorded outcome of %', 'print_order', 'print-status:' || jsonb_build_array(OLD."id"::text, OLD."vendor_checks"::text)::text USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."status" IS NULL OR NEW."status" NOT IN ('attention', 'awaiting_payment', 'draft', 'open_failed', 'placed', 'placed_br', 'quote_failed', 'quoted', 'unpaid') THEN
          RAISE EXCEPTION 'invalid transition on % from % to %', 'print_order', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
        END IF;
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM "airlock"."external_effect_ledger" WHERE "key" = $1 AND "ended"->>''target'' = $2)'
          INTO ending_ok USING 'print-status:' || jsonb_build_array(OLD."id"::text, OLD."vendor_checks"::text)::text, NEW."status";
        IF NOT ending_ok THEN
          RAISE EXCEPTION '% leaves vendor_checking only by the recorded outcome of %', 'print_order', 'print-status:' || jsonb_build_array(OLD."id"::text, OLD."vendor_checks"::text)::text USING ERRCODE = 'check_violation';
        END IF;
        PERFORM set_config('airlock.ending', 'ended', true);
        RETURN NEW;
      END IF;
      SELECT l."outcome" INTO outcome FROM "airlock"."external_effect_ledger" l WHERE l."key" = 'print-status:' || jsonb_build_array(OLD."id"::text, OLD."vendor_checks"::text)::text;
      IF outcome IS NULL OR outcome->>'target' IS DISTINCT FROM NEW."status" THEN
        RAISE EXCEPTION '% leaves vendor_checking only by the recorded outcome of %', 'print_order', 'print-status:' || jsonb_build_array(OLD."id"::text, OLD."vendor_checks"::text)::text USING ERRCODE = 'check_violation';
      END IF;

      IF NEW."status" = 'placed' AND outcome->>'kind' = 'done' AND (OLD.shipped_at IS NULL AND outcome->'data'->>'state' IN ('shipped', 'partially_shipped', 'completed')) IS TRUE THEN

        NEW."status" := 'notifying_shipped';
        NEW."vendor_state" := outcome->'data'->>'state';
        NEW."tracking_carrier" := COALESCE(NULLIF(outcome->'data'->>'carrier', ''), OLD.tracking_carrier);
        NEW."tracking_number" := COALESCE(NULLIF(outcome->'data'->>'tracking_number', ''), OLD.tracking_number);
        NEW."tracking_url" := COALESCE(NULLIF(outcome->'data'->>'tracking_url', ''), OLD.tracking_url);
        NEW."shipped_at" := machine_clock();
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('print-shipped:' || NEW."id"::text, 'print-shipped', jsonb_build_object('id', NEW."id"), jsonb_build_object('sku', NEW."sku", 'vendor_order_id', NEW."vendor_order_id", 'mail_message_id', NEW."mail_message_id", 'tracking_carrier', NEW."tracking_carrier", 'tracking_number', NEW."tracking_number", 'tracking_url', NEW."tracking_url", 'to', 'davi@davi.eng.br', 'session_id', NEW."session_id", 'id', NEW."id", 'title', NEW."title", 'stock', NEW."stock", 'cards', NEW."cards", 'country', NEW."country", 'total', NEW."total", 'currency', NEW."currency", 'email', NEW."customer_email", 'delivery', NEW."delivery", 'print_file', NEW."print_file", 'cover_file', NEW."cover_file"))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering notifying_shipped again needs a new key', 'print-shipped:' || NEW."id"::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'print-shipped:' || NEW."id"::text), job_key => airlock.job_key('print-shipped:' || NEW."id"::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
        RETURN NEW;
      END IF;
      IF NEW."status" = 'placed' AND outcome->>'kind' = 'done' THEN

        NEW."status" := 'placed';
        NEW."vendor_state" := outcome->'data'->>'state';
        NEW."tracking_carrier" := COALESCE(NULLIF(outcome->'data'->>'carrier', ''), OLD.tracking_carrier);
        NEW."tracking_number" := COALESCE(NULLIF(outcome->'data'->>'tracking_number', ''), OLD.tracking_number);
        NEW."tracking_url" := COALESCE(NULLIF(outcome->'data'->>'tracking_url', ''), OLD.tracking_url);
        RETURN NEW;
      END IF;
      IF NEW."status" = 'alerting' AND outcome->>'kind' <> 'done' THEN

        NEW."status" := 'alerting';
        NEW."failure" := (outcome->>'kind') || ': ' || COALESCE(outcome->>'data', '');
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('print-alert:' || NEW."id"::text, 'print-alert', jsonb_build_object('id', NEW."id"), jsonb_build_object('failure', NEW."failure", 'to', 'davi@davi.eng.br', 'session_id', NEW."session_id", 'id', NEW."id", 'title', NEW."title", 'stock', NEW."stock", 'cards', NEW."cards", 'country', NEW."country", 'total', NEW."total", 'currency', NEW."currency", 'email', NEW."customer_email", 'delivery', NEW."delivery", 'print_file', NEW."print_file", 'cover_file', NEW."cover_file"))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering alerting again needs a new key', 'print-alert:' || NEW."id"::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'print-alert:' || NEW."id"::text), job_key => airlock.job_key('print-alert:' || NEW."id"::text), max_attempts => 45);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
        RETURN NEW;
      END IF;

      RAISE EXCEPTION 'invalid transition on % from % to %', 'print_order', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'vendor_checking_br' THEN
      IF coalesce(current_setting('airlock.ending', true), '') <> ''
        AND pg_has_role(session_user, (SELECT nspowner FROM pg_namespace WHERE nspname = 'airlock'), 'MEMBER') THEN
        IF current_setting('airlock.ending', true) IS DISTINCT FROM jsonb_build_object('key', 'print-status-br:' || jsonb_build_array(OLD."id"::text, OLD."vendor_checks"::text)::text, 'target', NEW."status")::text THEN
          RAISE EXCEPTION '% leaves vendor_checking_br only by the recorded outcome of %', 'print_order', 'print-status-br:' || jsonb_build_array(OLD."id"::text, OLD."vendor_checks"::text)::text USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."status" IS NULL OR NEW."status" NOT IN ('attention', 'awaiting_payment', 'draft', 'open_failed', 'placed', 'placed_br', 'quote_failed', 'quoted', 'unpaid') THEN
          RAISE EXCEPTION 'invalid transition on % from % to %', 'print_order', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
        END IF;
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM "airlock"."external_effect_ledger" WHERE "key" = $1 AND "ended"->>''target'' = $2)'
          INTO ending_ok USING 'print-status-br:' || jsonb_build_array(OLD."id"::text, OLD."vendor_checks"::text)::text, NEW."status";
        IF NOT ending_ok THEN
          RAISE EXCEPTION '% leaves vendor_checking_br only by the recorded outcome of %', 'print_order', 'print-status-br:' || jsonb_build_array(OLD."id"::text, OLD."vendor_checks"::text)::text USING ERRCODE = 'check_violation';
        END IF;
        PERFORM set_config('airlock.ending', 'ended', true);
        RETURN NEW;
      END IF;
      SELECT l."outcome" INTO outcome FROM "airlock"."external_effect_ledger" l WHERE l."key" = 'print-status-br:' || jsonb_build_array(OLD."id"::text, OLD."vendor_checks"::text)::text;
      IF outcome IS NULL OR outcome->>'target' IS DISTINCT FROM NEW."status" THEN
        RAISE EXCEPTION '% leaves vendor_checking_br only by the recorded outcome of %', 'print_order', 'print-status-br:' || jsonb_build_array(OLD."id"::text, OLD."vendor_checks"::text)::text USING ERRCODE = 'check_violation';
      END IF;

      IF NEW."status" = 'placed_br' AND outcome->>'kind' = 'done' AND (OLD.shipped_at IS NULL AND outcome->'data'->>'state' IN ('shipped', 'partially_shipped', 'completed')) IS TRUE THEN

        NEW."status" := 'notifying_shipped';
        NEW."vendor_state" := outcome->'data'->>'state';
        NEW."tracking_carrier" := COALESCE(NULLIF(outcome->'data'->>'carrier', ''), OLD.tracking_carrier);
        NEW."tracking_number" := COALESCE(NULLIF(outcome->'data'->>'tracking_number', ''), OLD.tracking_number);
        NEW."tracking_url" := COALESCE(NULLIF(outcome->'data'->>'tracking_url', ''), OLD.tracking_url);
        NEW."shipped_at" := machine_clock();
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('print-shipped:' || NEW."id"::text, 'print-shipped', jsonb_build_object('id', NEW."id"), jsonb_build_object('sku', NEW."sku", 'vendor_order_id', NEW."vendor_order_id", 'mail_message_id', NEW."mail_message_id", 'tracking_carrier', NEW."tracking_carrier", 'tracking_number', NEW."tracking_number", 'tracking_url', NEW."tracking_url", 'to', 'davi@davi.eng.br', 'session_id', NEW."session_id", 'id', NEW."id", 'title', NEW."title", 'stock', NEW."stock", 'cards', NEW."cards", 'country', NEW."country", 'total', NEW."total", 'currency', NEW."currency", 'email', NEW."customer_email", 'delivery', NEW."delivery", 'print_file', NEW."print_file", 'cover_file', NEW."cover_file"))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering notifying_shipped again needs a new key', 'print-shipped:' || NEW."id"::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'print-shipped:' || NEW."id"::text), job_key => airlock.job_key('print-shipped:' || NEW."id"::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
        RETURN NEW;
      END IF;
      IF NEW."status" = 'placed_br' AND outcome->>'kind' = 'done' THEN

        NEW."status" := 'placed_br';
        NEW."vendor_state" := outcome->'data'->>'state';
        NEW."tracking_carrier" := COALESCE(NULLIF(outcome->'data'->>'carrier', ''), OLD.tracking_carrier);
        NEW."tracking_number" := COALESCE(NULLIF(outcome->'data'->>'tracking_number', ''), OLD.tracking_number);
        NEW."tracking_url" := COALESCE(NULLIF(outcome->'data'->>'tracking_url', ''), OLD.tracking_url);
        RETURN NEW;
      END IF;
      IF NEW."status" = 'alerting' AND outcome->>'kind' <> 'done' THEN

        NEW."status" := 'alerting';
        NEW."failure" := (outcome->>'kind') || ': ' || COALESCE(outcome->>'data', '');
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('print-alert:' || NEW."id"::text, 'print-alert', jsonb_build_object('id', NEW."id"), jsonb_build_object('failure', NEW."failure", 'to', 'davi@davi.eng.br', 'session_id', NEW."session_id", 'id', NEW."id", 'title', NEW."title", 'stock', NEW."stock", 'cards', NEW."cards", 'country', NEW."country", 'total', NEW."total", 'currency', NEW."currency", 'email', NEW."customer_email", 'delivery', NEW."delivery", 'print_file', NEW."print_file", 'cover_file', NEW."cover_file"))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering alerting again needs a new key', 'print-alert:' || NEW."id"::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'print-alert:' || NEW."id"::text), job_key => airlock.job_key('print-alert:' || NEW."id"::text), max_attempts => 45);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
        RETURN NEW;
      END IF;

      RAISE EXCEPTION 'invalid transition on % from % to %', 'print_order', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'notifying_shipped' THEN
      IF coalesce(current_setting('airlock.ending', true), '') <> ''
        AND pg_has_role(session_user, (SELECT nspowner FROM pg_namespace WHERE nspname = 'airlock'), 'MEMBER') THEN
        IF current_setting('airlock.ending', true) IS DISTINCT FROM jsonb_build_object('key', 'print-shipped:' || OLD."id"::text, 'target', NEW."status")::text THEN
          RAISE EXCEPTION '% leaves notifying_shipped only by the recorded outcome of %', 'print_order', 'print-shipped:' || OLD."id"::text USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."status" IS NULL OR NEW."status" NOT IN ('attention', 'awaiting_payment', 'draft', 'open_failed', 'placed', 'placed_br', 'quote_failed', 'quoted', 'unpaid') THEN
          RAISE EXCEPTION 'invalid transition on % from % to %', 'print_order', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
        END IF;
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM "airlock"."external_effect_ledger" WHERE "key" = $1 AND "ended"->>''target'' = $2)'
          INTO ending_ok USING 'print-shipped:' || OLD."id"::text, NEW."status";
        IF NOT ending_ok THEN
          RAISE EXCEPTION '% leaves notifying_shipped only by the recorded outcome of %', 'print_order', 'print-shipped:' || OLD."id"::text USING ERRCODE = 'check_violation';
        END IF;
        PERFORM set_config('airlock.ending', 'ended', true);
        RETURN NEW;
      END IF;
      SELECT l."outcome" INTO outcome FROM "airlock"."external_effect_ledger" l WHERE l."key" = 'print-shipped:' || OLD."id"::text;
      IF outcome IS NULL OR outcome->>'target' IS DISTINCT FROM NEW."status" THEN
        RAISE EXCEPTION '% leaves notifying_shipped only by the recorded outcome of %', 'print_order', 'print-shipped:' || OLD."id"::text USING ERRCODE = 'check_violation';
      END IF;

      IF NEW."status" = 'placed' AND outcome->>'kind' = 'done' AND (NEW.country = 'BR' AND NEW.cover_file IS NOT NULL) IS TRUE THEN

        NEW."status" := 'placed_br';

        RETURN NEW;
      END IF;
      IF NEW."status" = 'placed' AND outcome->>'kind' = 'done' THEN

        NEW."status" := 'placed';

        RETURN NEW;
      END IF;
      IF NEW."status" = 'placed' AND outcome->>'kind' <> 'done' AND (NEW.country = 'BR' AND NEW.cover_file IS NOT NULL) IS TRUE THEN

        NEW."status" := 'placed_br';

        RETURN NEW;
      END IF;
      IF NEW."status" = 'placed' AND outcome->>'kind' <> 'done' THEN

        NEW."status" := 'placed';

        RETURN NEW;
      END IF;

      RAISE EXCEPTION 'invalid transition on % from % to %', 'print_order', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'alerting' THEN
      IF coalesce(current_setting('airlock.ending', true), '') <> ''
        AND pg_has_role(session_user, (SELECT nspowner FROM pg_namespace WHERE nspname = 'airlock'), 'MEMBER') THEN
        IF current_setting('airlock.ending', true) IS DISTINCT FROM jsonb_build_object('key', 'print-alert:' || OLD."id"::text, 'target', NEW."status")::text THEN
          RAISE EXCEPTION '% leaves alerting only by the recorded outcome of %', 'print_order', 'print-alert:' || OLD."id"::text USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."status" IS NULL OR NEW."status" NOT IN ('attention', 'awaiting_payment', 'draft', 'open_failed', 'placed', 'placed_br', 'quote_failed', 'quoted', 'unpaid') THEN
          RAISE EXCEPTION 'invalid transition on % from % to %', 'print_order', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
        END IF;
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM "airlock"."external_effect_ledger" WHERE "key" = $1 AND "ended"->>''target'' = $2)'
          INTO ending_ok USING 'print-alert:' || OLD."id"::text, NEW."status";
        IF NOT ending_ok THEN
          RAISE EXCEPTION '% leaves alerting only by the recorded outcome of %', 'print_order', 'print-alert:' || OLD."id"::text USING ERRCODE = 'check_violation';
        END IF;
        PERFORM set_config('airlock.ending', 'ended', true);
        RETURN NEW;
      END IF;
      SELECT l."outcome" INTO outcome FROM "airlock"."external_effect_ledger" l WHERE l."key" = 'print-alert:' || OLD."id"::text;
      IF outcome IS NULL OR outcome->>'target' IS DISTINCT FROM NEW."status" THEN
        RAISE EXCEPTION '% leaves alerting only by the recorded outcome of %', 'print_order', 'print-alert:' || OLD."id"::text USING ERRCODE = 'check_violation';
      END IF;

      IF NEW."status" = 'attention' AND outcome->>'kind' = 'done' THEN

        NEW."status" := 'attention';

        RETURN NEW;
      END IF;
      IF NEW."status" = 'attention' AND outcome->>'kind' <> 'done' THEN

        NEW."status" := 'attention';

        RETURN NEW;
      END IF;

      RAISE EXCEPTION 'invalid transition on % from % to %', 'print_order', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'attention' THEN
      RAISE EXCEPTION 'cannot transition from final state % on %', OLD."status", 'print_order' USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NEW;
END $$;

COMMENT ON FUNCTION "trg_print_order_status_timer_arm"() IS '5426346caa10147df0e8b2b341f8f5aa383e1593c1e642b8ed142a6b88985f1e';

ALTER TABLE "generation_draft" DROP CONSTRAINT IF EXISTS "generation_draft_status_check";
ALTER TABLE "generation_draft" ADD CONSTRAINT "generation_draft_status_check" CHECK ("status" IN ('drafting', 'illustrating', 'idle', 'done', 'failed')) NOT VALID;

CREATE OR REPLACE FUNCTION "trg_generation_draft_status_machine"() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
SET TimeZone = 'UTC'
SET DateStyle = 'ISO, YMD' AS $$
DECLARE
  outcome jsonb;
  ending_ok boolean;
  cortex_event text;
  cortex_payload jsonb;
  cortex_rows integer;
  cortex_changed integer := 0;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" IN ('drafting', 'illustrating') THEN
      RAISE EXCEPTION '% in % awaits an outcome and is not deleted', 'generation_draft', OLD."status" USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."status" = 'drafting' AND (OLD."id" IS DISTINCT FROM NEW."id" OR OLD."locale" IS DISTINCT FROM NEW."locale" OR OLD."region" IS DISTINCT FROM NEW."region" OR OLD."topic" IS DISTINCT FROM NEW."topic") THEN
    RAISE EXCEPTION '% in drafting keeps its key until the outcome of %', 'generation_draft', 'smollm3-draft:' || jsonb_build_array(OLD."id"::text, OLD."topic"::text, OLD."locale"::text, OLD."region"::text)::text USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."status" = 'illustrating' AND (OLD."id" IS DISTINCT FROM NEW."id" OR OLD."locale" IS DISTINCT FROM NEW."locale" OR OLD."region" IS DISTINCT FROM NEW."region" OR OLD."topic" IS DISTINCT FROM NEW."topic") THEN
    RAISE EXCEPTION '% in illustrating keeps its key until the outcome of %', 'generation_draft', 'heavy-draft:' || jsonb_build_array(OLD."id"::text, OLD."topic"::text, OLD."locale"::text, OLD."region"::text)::text USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    DELETE FROM cortex_runtime.dispatch_frame WHERE backend = pg_backend_pid() AND xid = txid_current() AND relation = TG_RELID AND depth = pg_trigger_depth() AND machine = 'generation' AND row_key = OLD."id"::text
      RETURNING event, payload INTO cortex_event, cortex_payload;
    IF FOUND THEN
    IF OLD."status" = 'drafting' THEN
RETURN NULL;
    END IF;
    IF OLD."status" = 'illustrating' THEN
RETURN NULL;
    END IF;
    IF OLD."status" = 'idle' THEN
IF cortex_event = 'facts.text' THEN

IF (cortex_payload->>'tier' = 'cheap' AND (SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE (candidate->>'cover' = '🎨' AND (candidate->>'cards')::integer > 0 AND candidate->>'cards' = candidate->>'expected') AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1) IS NOT NULL) IS TRUE THEN
NEW."status" := 'drafting';
        NEW."topic" := ((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE (candidate->>'cover' = '🎨' AND (candidate->>'cards')::integer > 0 AND candidate->>'cards' = candidate->>'expected') AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'name';
        NEW."details" := ((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE (candidate->>'cover' = '🎨' AND (candidate->>'cards')::integer > 0 AND candidate->>'cards' = candidate->>'expected') AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'details';
        NEW."locale" := ((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE (candidate->>'cover' = '🎨' AND (candidate->>'cards')::integer > 0 AND candidate->>'cards' = candidate->>'expected') AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'locale';
        NEW."region" := ((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE (candidate->>'cover' = '🎨' AND (candidate->>'cards')::integer > 0 AND candidate->>'cards' = candidate->>'expected') AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'region';
        NEW."card_count" := (((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE (candidate->>'cover' = '🎨' AND (candidate->>'cards')::integer > 0 AND candidate->>'cards' = candidate->>'expected') AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'cards')::integer;
        NEW."set_id" := ((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE (candidate->>'cover' = '🎨' AND (candidate->>'cards')::integer > 0 AND candidate->>'cards' = candidate->>'expected') AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'id';
        NEW."category" := '';
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text, 'smollm3-draft', jsonb_build_object('id', NEW."id"), jsonb_build_object('topic', NEW."topic", 'details', NEW."details", 'locale', NEW."locale", 'region', NEW."region", 'card_count', NEW."card_count", 'audience_key', COALESCE((SELECT s.audience_key FROM card_set s WHERE s.id = NEW.set_id), ''), 'audience', COALESCE((SELECT s.audience FROM card_set s WHERE s.id = NEW.set_id), '')))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering drafting again needs a new key', 'smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), job_key => airlock.job_key('smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
IF NEW."status" IS NOT DISTINCT FROM OLD."status" AND NEW."topic" IS NOT DISTINCT FROM OLD."topic" AND NEW."details" IS NOT DISTINCT FROM OLD."details" AND NEW."locale" IS NOT DISTINCT FROM OLD."locale" AND NEW."region" IS NOT DISTINCT FROM OLD."region" AND NEW."card_count" IS NOT DISTINCT FROM OLD."card_count" AND NEW."set_id" IS NOT DISTINCT FROM OLD."set_id" AND NEW."category" IS NOT DISTINCT FROM OLD."category" AND cortex_changed = 0 THEN RETURN NULL; END IF;
RETURN NEW;
ELSE

IF (cortex_payload->>'tier' = 'heavy' AND (SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE ((candidate->>'cards')::integer > 0) AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1) IS NOT NULL) IS TRUE THEN
NEW."status" := 'illustrating';
        NEW."topic" := ((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE ((candidate->>'cards')::integer > 0) AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'name';
        NEW."details" := ((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE ((candidate->>'cards')::integer > 0) AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'details';
        NEW."locale" := ((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE ((candidate->>'cards')::integer > 0) AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'locale';
        NEW."region" := ((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE ((candidate->>'cards')::integer > 0) AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'region';
        NEW."card_count" := (((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE ((candidate->>'cards')::integer > 0) AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'cards')::integer;
        NEW."set_id" := ((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE ((candidate->>'cards')::integer > 0) AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'id';
        NEW."category" := '';
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text, 'heavy-draft', jsonb_build_object('id', NEW."id"), jsonb_build_object('topic', NEW."topic", 'details', NEW."details", 'locale', NEW."locale", 'region', NEW."region", 'card_count', NEW."card_count", 'audience_key', COALESCE((SELECT s.audience_key FROM card_set s WHERE s.id = NEW.set_id), ''), 'audience', COALESCE((SELECT s.audience FROM card_set s WHERE s.id = NEW.set_id), '')))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering illustrating again needs a new key', 'heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), job_key => airlock.job_key('heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
IF NEW."status" IS NOT DISTINCT FROM OLD."status" AND NEW."topic" IS NOT DISTINCT FROM OLD."topic" AND NEW."details" IS NOT DISTINCT FROM OLD."details" AND NEW."locale" IS NOT DISTINCT FROM OLD."locale" AND NEW."region" IS NOT DISTINCT FROM OLD."region" AND NEW."card_count" IS NOT DISTINCT FROM OLD."card_count" AND NEW."set_id" IS NOT DISTINCT FROM OLD."set_id" AND NEW."category" IS NOT DISTINCT FROM OLD."category" AND cortex_changed = 0 THEN RETURN NULL; END IF;
RETURN NEW;
ELSE

RETURN NULL;
END IF;
END IF;
END IF;
IF cortex_event = 'start_draft' THEN
NEW."status" := 'drafting';
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text, 'smollm3-draft', jsonb_build_object('id', NEW."id"), jsonb_build_object('topic', NEW."topic", 'details', NEW."details", 'locale', NEW."locale", 'region', NEW."region", 'card_count', NEW."card_count", 'audience_key', COALESCE((SELECT s.audience_key FROM card_set s WHERE s.id = NEW.set_id), ''), 'audience', COALESCE((SELECT s.audience FROM card_set s WHERE s.id = NEW.set_id), '')))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering drafting again needs a new key', 'smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), job_key => airlock.job_key('smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
IF NEW."status" IS NOT DISTINCT FROM OLD."status" AND cortex_changed = 0 THEN RETURN NULL; END IF;
RETURN NEW;
END IF;
IF cortex_event = 'start_illustrate' THEN
NEW."status" := 'illustrating';
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text, 'heavy-draft', jsonb_build_object('id', NEW."id"), jsonb_build_object('topic', NEW."topic", 'details', NEW."details", 'locale', NEW."locale", 'region', NEW."region", 'card_count', NEW."card_count", 'audience_key', COALESCE((SELECT s.audience_key FROM card_set s WHERE s.id = NEW.set_id), ''), 'audience', COALESCE((SELECT s.audience FROM card_set s WHERE s.id = NEW.set_id), '')))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering illustrating again needs a new key', 'heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), job_key => airlock.job_key('heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
IF NEW."status" IS NOT DISTINCT FROM OLD."status" AND cortex_changed = 0 THEN RETURN NULL; END IF;
RETURN NEW;
END IF;
IF cortex_event = 'finish_fast' THEN
NEW."status" := 'done';
IF NEW."status" IS NOT DISTINCT FROM OLD."status" AND cortex_changed = 0 THEN RETURN NULL; END IF;
RETURN NEW;
END IF;
IF cortex_event = 'fail' THEN
NEW."status" := 'failed';
IF NEW."status" IS NOT DISTINCT FROM OLD."status" AND cortex_changed = 0 THEN RETURN NULL; END IF;
RETURN NEW;
END IF;
RETURN NULL;
    END IF;
    IF OLD."status" = 'done' THEN
IF cortex_event = 'facts.text' THEN

IF (cortex_payload->>'tier' = 'cheap' AND (SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE (candidate->>'cover' = '🎨' AND (candidate->>'cards')::integer > 0 AND candidate->>'cards' = candidate->>'expected') AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1) IS NOT NULL) IS TRUE THEN
NEW."status" := 'drafting';
        NEW."topic" := ((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE (candidate->>'cover' = '🎨' AND (candidate->>'cards')::integer > 0 AND candidate->>'cards' = candidate->>'expected') AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'name';
        NEW."details" := ((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE (candidate->>'cover' = '🎨' AND (candidate->>'cards')::integer > 0 AND candidate->>'cards' = candidate->>'expected') AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'details';
        NEW."locale" := ((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE (candidate->>'cover' = '🎨' AND (candidate->>'cards')::integer > 0 AND candidate->>'cards' = candidate->>'expected') AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'locale';
        NEW."region" := ((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE (candidate->>'cover' = '🎨' AND (candidate->>'cards')::integer > 0 AND candidate->>'cards' = candidate->>'expected') AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'region';
        NEW."card_count" := (((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE (candidate->>'cover' = '🎨' AND (candidate->>'cards')::integer > 0 AND candidate->>'cards' = candidate->>'expected') AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'cards')::integer;
        NEW."set_id" := ((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE (candidate->>'cover' = '🎨' AND (candidate->>'cards')::integer > 0 AND candidate->>'cards' = candidate->>'expected') AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'id';
        NEW."category" := '';
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text, 'smollm3-draft', jsonb_build_object('id', NEW."id"), jsonb_build_object('topic', NEW."topic", 'details', NEW."details", 'locale', NEW."locale", 'region', NEW."region", 'card_count', NEW."card_count", 'audience_key', COALESCE((SELECT s.audience_key FROM card_set s WHERE s.id = NEW.set_id), ''), 'audience', COALESCE((SELECT s.audience FROM card_set s WHERE s.id = NEW.set_id), '')))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering drafting again needs a new key', 'smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), job_key => airlock.job_key('smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
IF NEW."status" IS NOT DISTINCT FROM OLD."status" AND NEW."topic" IS NOT DISTINCT FROM OLD."topic" AND NEW."details" IS NOT DISTINCT FROM OLD."details" AND NEW."locale" IS NOT DISTINCT FROM OLD."locale" AND NEW."region" IS NOT DISTINCT FROM OLD."region" AND NEW."card_count" IS NOT DISTINCT FROM OLD."card_count" AND NEW."set_id" IS NOT DISTINCT FROM OLD."set_id" AND NEW."category" IS NOT DISTINCT FROM OLD."category" AND cortex_changed = 0 THEN RETURN NULL; END IF;
RETURN NEW;
ELSE

IF (cortex_payload->>'tier' = 'heavy' AND (SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE ((candidate->>'cards')::integer > 0) AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1) IS NOT NULL) IS TRUE THEN
NEW."status" := 'illustrating';
        NEW."topic" := ((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE ((candidate->>'cards')::integer > 0) AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'name';
        NEW."details" := ((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE ((candidate->>'cards')::integer > 0) AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'details';
        NEW."locale" := ((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE ((candidate->>'cards')::integer > 0) AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'locale';
        NEW."region" := ((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE ((candidate->>'cards')::integer > 0) AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'region';
        NEW."card_count" := (((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE ((candidate->>'cards')::integer > 0) AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'cards')::integer;
        NEW."set_id" := ((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE ((candidate->>'cards')::integer > 0) AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'id';
        NEW."category" := '';
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text, 'heavy-draft', jsonb_build_object('id', NEW."id"), jsonb_build_object('topic', NEW."topic", 'details', NEW."details", 'locale', NEW."locale", 'region', NEW."region", 'card_count', NEW."card_count", 'audience_key', COALESCE((SELECT s.audience_key FROM card_set s WHERE s.id = NEW.set_id), ''), 'audience', COALESCE((SELECT s.audience FROM card_set s WHERE s.id = NEW.set_id), '')))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering illustrating again needs a new key', 'heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), job_key => airlock.job_key('heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
IF NEW."status" IS NOT DISTINCT FROM OLD."status" AND NEW."topic" IS NOT DISTINCT FROM OLD."topic" AND NEW."details" IS NOT DISTINCT FROM OLD."details" AND NEW."locale" IS NOT DISTINCT FROM OLD."locale" AND NEW."region" IS NOT DISTINCT FROM OLD."region" AND NEW."card_count" IS NOT DISTINCT FROM OLD."card_count" AND NEW."set_id" IS NOT DISTINCT FROM OLD."set_id" AND NEW."category" IS NOT DISTINCT FROM OLD."category" AND cortex_changed = 0 THEN RETURN NULL; END IF;
RETURN NEW;
ELSE

RETURN NULL;
END IF;
END IF;
END IF;
IF cortex_event = 'start_draft' THEN
NEW."status" := 'drafting';
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text, 'smollm3-draft', jsonb_build_object('id', NEW."id"), jsonb_build_object('topic', NEW."topic", 'details', NEW."details", 'locale', NEW."locale", 'region', NEW."region", 'card_count', NEW."card_count", 'audience_key', COALESCE((SELECT s.audience_key FROM card_set s WHERE s.id = NEW.set_id), ''), 'audience', COALESCE((SELECT s.audience FROM card_set s WHERE s.id = NEW.set_id), '')))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering drafting again needs a new key', 'smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), job_key => airlock.job_key('smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
IF NEW."status" IS NOT DISTINCT FROM OLD."status" AND cortex_changed = 0 THEN RETURN NULL; END IF;
RETURN NEW;
END IF;
IF cortex_event = 'start_illustrate' THEN
NEW."status" := 'illustrating';
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text, 'heavy-draft', jsonb_build_object('id', NEW."id"), jsonb_build_object('topic', NEW."topic", 'details', NEW."details", 'locale', NEW."locale", 'region', NEW."region", 'card_count', NEW."card_count", 'audience_key', COALESCE((SELECT s.audience_key FROM card_set s WHERE s.id = NEW.set_id), ''), 'audience', COALESCE((SELECT s.audience FROM card_set s WHERE s.id = NEW.set_id), '')))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering illustrating again needs a new key', 'heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), job_key => airlock.job_key('heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
IF NEW."status" IS NOT DISTINCT FROM OLD."status" AND cortex_changed = 0 THEN RETURN NULL; END IF;
RETURN NEW;
END IF;
IF cortex_event = 'fail' THEN
NEW."status" := 'failed';
IF NEW."status" IS NOT DISTINCT FROM OLD."status" AND cortex_changed = 0 THEN RETURN NULL; END IF;
RETURN NEW;
END IF;
IF cortex_event = 'reset' THEN
NEW."status" := 'idle';
IF NEW."status" IS NOT DISTINCT FROM OLD."status" AND cortex_changed = 0 THEN RETURN NULL; END IF;
RETURN NEW;
END IF;
RETURN NULL;
    END IF;
    IF OLD."status" = 'failed' THEN
IF cortex_event = 'facts.text' THEN

IF (cortex_payload->>'tier' = 'cheap' AND (SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE (candidate->>'cover' = '🎨' AND (candidate->>'cards')::integer > 0 AND candidate->>'cards' = candidate->>'expected') AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1) IS NOT NULL) IS TRUE THEN
NEW."status" := 'drafting';
        NEW."topic" := ((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE (candidate->>'cover' = '🎨' AND (candidate->>'cards')::integer > 0 AND candidate->>'cards' = candidate->>'expected') AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'name';
        NEW."details" := ((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE (candidate->>'cover' = '🎨' AND (candidate->>'cards')::integer > 0 AND candidate->>'cards' = candidate->>'expected') AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'details';
        NEW."locale" := ((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE (candidate->>'cover' = '🎨' AND (candidate->>'cards')::integer > 0 AND candidate->>'cards' = candidate->>'expected') AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'locale';
        NEW."region" := ((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE (candidate->>'cover' = '🎨' AND (candidate->>'cards')::integer > 0 AND candidate->>'cards' = candidate->>'expected') AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'region';
        NEW."card_count" := (((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE (candidate->>'cover' = '🎨' AND (candidate->>'cards')::integer > 0 AND candidate->>'cards' = candidate->>'expected') AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'cards')::integer;
        NEW."set_id" := ((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE (candidate->>'cover' = '🎨' AND (candidate->>'cards')::integer > 0 AND candidate->>'cards' = candidate->>'expected') AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'id';
        NEW."category" := '';
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text, 'smollm3-draft', jsonb_build_object('id', NEW."id"), jsonb_build_object('topic', NEW."topic", 'details', NEW."details", 'locale', NEW."locale", 'region', NEW."region", 'card_count', NEW."card_count", 'audience_key', COALESCE((SELECT s.audience_key FROM card_set s WHERE s.id = NEW.set_id), ''), 'audience', COALESCE((SELECT s.audience FROM card_set s WHERE s.id = NEW.set_id), '')))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering drafting again needs a new key', 'smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), job_key => airlock.job_key('smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
IF NEW."status" IS NOT DISTINCT FROM OLD."status" AND NEW."topic" IS NOT DISTINCT FROM OLD."topic" AND NEW."details" IS NOT DISTINCT FROM OLD."details" AND NEW."locale" IS NOT DISTINCT FROM OLD."locale" AND NEW."region" IS NOT DISTINCT FROM OLD."region" AND NEW."card_count" IS NOT DISTINCT FROM OLD."card_count" AND NEW."set_id" IS NOT DISTINCT FROM OLD."set_id" AND NEW."category" IS NOT DISTINCT FROM OLD."category" AND cortex_changed = 0 THEN RETURN NULL; END IF;
RETURN NEW;
ELSE

IF (cortex_payload->>'tier' = 'heavy' AND (SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE ((candidate->>'cards')::integer > 0) AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1) IS NOT NULL) IS TRUE THEN
NEW."status" := 'illustrating';
        NEW."topic" := ((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE ((candidate->>'cards')::integer > 0) AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'name';
        NEW."details" := ((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE ((candidate->>'cards')::integer > 0) AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'details';
        NEW."locale" := ((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE ((candidate->>'cards')::integer > 0) AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'locale';
        NEW."region" := ((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE ((candidate->>'cards')::integer > 0) AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'region';
        NEW."card_count" := (((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE ((candidate->>'cards')::integer > 0) AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'cards')::integer;
        NEW."set_id" := ((SELECT candidate FROM jsonb_array_elements(cortex_payload->'candidates') WITH ORDINALITY AS c(candidate, ordinal)
 WHERE ((candidate->>'cards')::integer > 0) AND candidate->>'run' IS NOT NULL AND NOT (candidate->>'has_art')::boolean
   AND (OLD.set_id, OLD.region) IS DISTINCT FROM (candidate->>'id', candidate->>'region')
   AND NOT (OLD.status = 'done' AND OLD.topic LIKE '% :: [TRANSLATE:%')
 ORDER BY ordinal LIMIT 1))->>'id';
        NEW."category" := '';
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text, 'heavy-draft', jsonb_build_object('id', NEW."id"), jsonb_build_object('topic', NEW."topic", 'details', NEW."details", 'locale', NEW."locale", 'region', NEW."region", 'card_count', NEW."card_count", 'audience_key', COALESCE((SELECT s.audience_key FROM card_set s WHERE s.id = NEW.set_id), ''), 'audience', COALESCE((SELECT s.audience FROM card_set s WHERE s.id = NEW.set_id), '')))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering illustrating again needs a new key', 'heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), job_key => airlock.job_key('heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
IF NEW."status" IS NOT DISTINCT FROM OLD."status" AND NEW."topic" IS NOT DISTINCT FROM OLD."topic" AND NEW."details" IS NOT DISTINCT FROM OLD."details" AND NEW."locale" IS NOT DISTINCT FROM OLD."locale" AND NEW."region" IS NOT DISTINCT FROM OLD."region" AND NEW."card_count" IS NOT DISTINCT FROM OLD."card_count" AND NEW."set_id" IS NOT DISTINCT FROM OLD."set_id" AND NEW."category" IS NOT DISTINCT FROM OLD."category" AND cortex_changed = 0 THEN RETURN NULL; END IF;
RETURN NEW;
ELSE

RETURN NULL;
END IF;
END IF;
END IF;
IF cortex_event = 'start_draft' THEN
NEW."status" := 'drafting';
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text, 'smollm3-draft', jsonb_build_object('id', NEW."id"), jsonb_build_object('topic', NEW."topic", 'details', NEW."details", 'locale', NEW."locale", 'region', NEW."region", 'card_count', NEW."card_count", 'audience_key', COALESCE((SELECT s.audience_key FROM card_set s WHERE s.id = NEW.set_id), ''), 'audience', COALESCE((SELECT s.audience FROM card_set s WHERE s.id = NEW.set_id), '')))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering drafting again needs a new key', 'smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), job_key => airlock.job_key('smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
IF NEW."status" IS NOT DISTINCT FROM OLD."status" AND cortex_changed = 0 THEN RETURN NULL; END IF;
RETURN NEW;
END IF;
IF cortex_event = 'start_illustrate' THEN
NEW."status" := 'illustrating';
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text, 'heavy-draft', jsonb_build_object('id', NEW."id"), jsonb_build_object('topic', NEW."topic", 'details', NEW."details", 'locale', NEW."locale", 'region', NEW."region", 'card_count', NEW."card_count", 'audience_key', COALESCE((SELECT s.audience_key FROM card_set s WHERE s.id = NEW.set_id), ''), 'audience', COALESCE((SELECT s.audience FROM card_set s WHERE s.id = NEW.set_id), '')))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering illustrating again needs a new key', 'heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), job_key => airlock.job_key('heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
IF NEW."status" IS NOT DISTINCT FROM OLD."status" AND cortex_changed = 0 THEN RETURN NULL; END IF;
RETURN NEW;
END IF;
IF cortex_event = 'reset' THEN
NEW."status" := 'idle';
IF NEW."status" IS NOT DISTINCT FROM OLD."status" AND cortex_changed = 0 THEN RETURN NULL; END IF;
RETURN NEW;
END IF;
IF cortex_event = 'complete' THEN
NEW."status" := 'done';
IF NEW."status" IS NOT DISTINCT FROM OLD."status" AND cortex_changed = 0 THEN RETURN NULL; END IF;
RETURN NEW;
END IF;
RETURN NULL;
    END IF;
      RETURN NULL;
    END IF;
  END IF;  IF TG_OP = 'UPDATE' AND OLD."status" = NEW."status" THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'idle' THEN
      -- A seed restores its row in the state it names, entering
      -- nothing (900_seed.sql marks its session as seeding). Any
      -- session may set the mark, so it counts only where the session
      -- logged in as the table's owner, as the seed's runner does; a
      -- client logs in as authenticator.
      IF coalesce(current_setting('pronto.seed', true), '') = 'on'
        AND pg_has_role(session_user, (SELECT c.relowner FROM pg_class c WHERE c.oid = TG_RELID), 'MEMBER') THEN
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'new % must start in initial state % (got %)', 'generation_draft', 'idle', NEW."status" USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD."status" = 'drafting' THEN
      IF coalesce(current_setting('airlock.ending', true), '') <> ''
        AND pg_has_role(session_user, (SELECT nspowner FROM pg_namespace WHERE nspname = 'airlock'), 'MEMBER') THEN
        IF current_setting('airlock.ending', true) IS DISTINCT FROM jsonb_build_object('key', 'smollm3-draft:' || jsonb_build_array(OLD."id"::text, OLD."topic"::text, OLD."locale"::text, OLD."region"::text)::text, 'target', NEW."status")::text THEN
          RAISE EXCEPTION '% leaves drafting only by the recorded outcome of %', 'generation_draft', 'smollm3-draft:' || jsonb_build_array(OLD."id"::text, OLD."topic"::text, OLD."locale"::text, OLD."region"::text)::text USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."status" IS NULL OR NEW."status" NOT IN ('done', 'failed', 'idle') THEN
          RAISE EXCEPTION 'invalid transition on % from % to %', 'generation_draft', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
        END IF;
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM "airlock"."external_effect_ledger" WHERE "key" = $1 AND "ended"->>''target'' = $2)'
          INTO ending_ok USING 'smollm3-draft:' || jsonb_build_array(OLD."id"::text, OLD."topic"::text, OLD."locale"::text, OLD."region"::text)::text, NEW."status";
        IF NOT ending_ok THEN
          RAISE EXCEPTION '% leaves drafting only by the recorded outcome of %', 'generation_draft', 'smollm3-draft:' || jsonb_build_array(OLD."id"::text, OLD."topic"::text, OLD."locale"::text, OLD."region"::text)::text USING ERRCODE = 'check_violation';
        END IF;
        PERFORM set_config('airlock.ending', 'ended', true);
        RETURN NEW;
      END IF;
      SELECT l."outcome" INTO outcome FROM "airlock"."external_effect_ledger" l WHERE l."key" = 'smollm3-draft:' || jsonb_build_array(OLD."id"::text, OLD."topic"::text, OLD."locale"::text, OLD."region"::text)::text;
      IF outcome IS NULL OR outcome->>'target' IS DISTINCT FROM NEW."status" THEN
        RAISE EXCEPTION '% leaves drafting only by the recorded outcome of %', 'generation_draft', 'smollm3-draft:' || jsonb_build_array(OLD."id"::text, OLD."topic"::text, OLD."locale"::text, OLD."region"::text)::text USING ERRCODE = 'check_violation';
      END IF;
IF NEW."status" = 'done' AND outcome->>'kind' = 'done' THEN
NEW."status" := 'done';
        NEW."category" := COALESCE(outcome->'data'->>'cards_json', NEW.category);
        PERFORM snapcards_fan_out_art(NEW.set_id, NEW.region, 2, outcome);
        PERFORM snapcards_advance_decks();
RETURN NEW;
END IF;
IF NEW."status" = 'failed' AND outcome->>'kind' <> 'done' THEN
NEW."status" := 'failed';
        NEW."category" := COALESCE(outcome->>'data', outcome->>'kind');
        PERFORM snapcards_fan_out_art(NEW.set_id, NEW.region, 2, outcome);
        PERFORM snapcards_advance_decks();
RETURN NEW;
END IF;


      RAISE EXCEPTION 'invalid transition on % from % to %', 'generation_draft', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'illustrating' THEN
      IF coalesce(current_setting('airlock.ending', true), '') <> ''
        AND pg_has_role(session_user, (SELECT nspowner FROM pg_namespace WHERE nspname = 'airlock'), 'MEMBER') THEN
        IF current_setting('airlock.ending', true) IS DISTINCT FROM jsonb_build_object('key', 'heavy-draft:' || jsonb_build_array(OLD."id"::text, OLD."topic"::text, OLD."locale"::text, OLD."region"::text)::text, 'target', NEW."status")::text THEN
          RAISE EXCEPTION '% leaves illustrating only by the recorded outcome of %', 'generation_draft', 'heavy-draft:' || jsonb_build_array(OLD."id"::text, OLD."topic"::text, OLD."locale"::text, OLD."region"::text)::text USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."status" IS NULL OR NEW."status" NOT IN ('done', 'failed', 'idle') THEN
          RAISE EXCEPTION 'invalid transition on % from % to %', 'generation_draft', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
        END IF;
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM "airlock"."external_effect_ledger" WHERE "key" = $1 AND "ended"->>''target'' = $2)'
          INTO ending_ok USING 'heavy-draft:' || jsonb_build_array(OLD."id"::text, OLD."topic"::text, OLD."locale"::text, OLD."region"::text)::text, NEW."status";
        IF NOT ending_ok THEN
          RAISE EXCEPTION '% leaves illustrating only by the recorded outcome of %', 'generation_draft', 'heavy-draft:' || jsonb_build_array(OLD."id"::text, OLD."topic"::text, OLD."locale"::text, OLD."region"::text)::text USING ERRCODE = 'check_violation';
        END IF;
        PERFORM set_config('airlock.ending', 'ended', true);
        RETURN NEW;
      END IF;
      SELECT l."outcome" INTO outcome FROM "airlock"."external_effect_ledger" l WHERE l."key" = 'heavy-draft:' || jsonb_build_array(OLD."id"::text, OLD."topic"::text, OLD."locale"::text, OLD."region"::text)::text;
      IF outcome IS NULL OR outcome->>'target' IS DISTINCT FROM NEW."status" THEN
        RAISE EXCEPTION '% leaves illustrating only by the recorded outcome of %', 'generation_draft', 'heavy-draft:' || jsonb_build_array(OLD."id"::text, OLD."topic"::text, OLD."locale"::text, OLD."region"::text)::text USING ERRCODE = 'check_violation';
      END IF;
IF NEW."status" = 'done' AND outcome->>'kind' = 'done' THEN
NEW."status" := 'done';
        NEW."category" := COALESCE(outcome->'data'->>'cards_json', NEW.category);
        PERFORM snapcards_fan_out_art(NEW.set_id, NEW.region, 3, outcome);
        PERFORM snapcards_advance_decks();
RETURN NEW;
END IF;
IF NEW."status" = 'failed' AND outcome->>'kind' <> 'done' THEN
NEW."status" := 'failed';
        NEW."category" := COALESCE(outcome->>'data', outcome->>'kind');
        PERFORM snapcards_fan_out_art(NEW.set_id, NEW.region, 3, outcome);
        PERFORM snapcards_advance_decks();
RETURN NEW;
END IF;


      RAISE EXCEPTION 'invalid transition on % from % to %', 'generation_draft', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'idle' THEN

IF NEW."status" = 'drafting' THEN
NEW."status" := 'drafting';
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text, 'smollm3-draft', jsonb_build_object('id', NEW."id"), jsonb_build_object('topic', NEW."topic", 'details', NEW."details", 'locale', NEW."locale", 'region', NEW."region", 'card_count', NEW."card_count", 'audience_key', COALESCE((SELECT s.audience_key FROM card_set s WHERE s.id = NEW.set_id), ''), 'audience', COALESCE((SELECT s.audience FROM card_set s WHERE s.id = NEW.set_id), '')))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering drafting again needs a new key', 'smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), job_key => airlock.job_key('smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
RETURN NEW;
END IF;
IF NEW."status" = 'illustrating' THEN
NEW."status" := 'illustrating';
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text, 'heavy-draft', jsonb_build_object('id', NEW."id"), jsonb_build_object('topic', NEW."topic", 'details', NEW."details", 'locale', NEW."locale", 'region', NEW."region", 'card_count', NEW."card_count", 'audience_key', COALESCE((SELECT s.audience_key FROM card_set s WHERE s.id = NEW.set_id), ''), 'audience', COALESCE((SELECT s.audience FROM card_set s WHERE s.id = NEW.set_id), '')))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering illustrating again needs a new key', 'heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), job_key => airlock.job_key('heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
RETURN NEW;
END IF;
IF NEW."status" = 'done' THEN
NEW."status" := 'done';
RETURN NEW;
END IF;
IF NEW."status" = 'failed' THEN
NEW."status" := 'failed';
RETURN NEW;
END IF;


      RAISE EXCEPTION 'invalid transition on % from % to %', 'generation_draft', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'done' THEN

IF NEW."status" = 'drafting' THEN
NEW."status" := 'drafting';
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text, 'smollm3-draft', jsonb_build_object('id', NEW."id"), jsonb_build_object('topic', NEW."topic", 'details', NEW."details", 'locale', NEW."locale", 'region', NEW."region", 'card_count', NEW."card_count", 'audience_key', COALESCE((SELECT s.audience_key FROM card_set s WHERE s.id = NEW.set_id), ''), 'audience', COALESCE((SELECT s.audience FROM card_set s WHERE s.id = NEW.set_id), '')))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering drafting again needs a new key', 'smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), job_key => airlock.job_key('smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
RETURN NEW;
END IF;
IF NEW."status" = 'illustrating' THEN
NEW."status" := 'illustrating';
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text, 'heavy-draft', jsonb_build_object('id', NEW."id"), jsonb_build_object('topic', NEW."topic", 'details', NEW."details", 'locale', NEW."locale", 'region', NEW."region", 'card_count', NEW."card_count", 'audience_key', COALESCE((SELECT s.audience_key FROM card_set s WHERE s.id = NEW.set_id), ''), 'audience', COALESCE((SELECT s.audience FROM card_set s WHERE s.id = NEW.set_id), '')))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering illustrating again needs a new key', 'heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), job_key => airlock.job_key('heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
RETURN NEW;
END IF;
IF NEW."status" = 'failed' THEN
NEW."status" := 'failed';
RETURN NEW;
END IF;
IF NEW."status" = 'idle' THEN
NEW."status" := 'idle';
RETURN NEW;
END IF;


      RAISE EXCEPTION 'invalid transition on % from % to %', 'generation_draft', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'failed' THEN

IF NEW."status" = 'drafting' THEN
NEW."status" := 'drafting';
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text, 'smollm3-draft', jsonb_build_object('id', NEW."id"), jsonb_build_object('topic', NEW."topic", 'details', NEW."details", 'locale', NEW."locale", 'region', NEW."region", 'card_count', NEW."card_count", 'audience_key', COALESCE((SELECT s.audience_key FROM card_set s WHERE s.id = NEW.set_id), ''), 'audience', COALESCE((SELECT s.audience FROM card_set s WHERE s.id = NEW.set_id), '')))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering drafting again needs a new key', 'smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), job_key => airlock.job_key('smollm3-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
RETURN NEW;
END IF;
IF NEW."status" = 'illustrating' THEN
NEW."status" := 'illustrating';
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text, 'heavy-draft', jsonb_build_object('id', NEW."id"), jsonb_build_object('topic', NEW."topic", 'details', NEW."details", 'locale', NEW."locale", 'region', NEW."region", 'card_count', NEW."card_count", 'audience_key', COALESCE((SELECT s.audience_key FROM card_set s WHERE s.id = NEW.set_id), ''), 'audience', COALESCE((SELECT s.audience FROM card_set s WHERE s.id = NEW.set_id), '')))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering illustrating again needs a new key', 'heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), job_key => airlock.job_key('heavy-draft:' || jsonb_build_array(NEW."id"::text, NEW."topic"::text, NEW."locale"::text, NEW."region"::text)::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
RETURN NEW;
END IF;
IF NEW."status" = 'idle' THEN
NEW."status" := 'idle';
RETURN NEW;
END IF;
IF NEW."status" = 'done' THEN
NEW."status" := 'done';
RETURN NEW;
END IF;


      RAISE EXCEPTION 'invalid transition on % from % to %', 'generation_draft', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS "trg_generation_draft_status_machine" ON "generation_draft";
CREATE TRIGGER "trg_generation_draft_status_machine"
  BEFORE INSERT OR UPDATE OR DELETE ON "generation_draft"
  FOR EACH ROW
  EXECUTE FUNCTION "trg_generation_draft_status_machine"();

ALTER TABLE "card_art" DROP CONSTRAINT IF EXISTS "card_art_status_check";
ALTER TABLE "card_art" ADD CONSTRAINT "card_art_status_check" CHECK ("status" IN ('waiting', 'pending', 'drawn', 'failed', 'unknown')) NOT VALID;

CREATE OR REPLACE FUNCTION "trg_card_art_status_machine"() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
SET TimeZone = 'UTC'
SET DateStyle = 'ISO, YMD' AS $$
DECLARE
  outcome jsonb;
  ending_ok boolean;
  cortex_event text;
  cortex_payload jsonb;
  cortex_rows integer;
  cortex_changed integer := 0;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" IN ('pending') THEN
      RAISE EXCEPTION '% in % awaits an outcome and is not deleted', 'card_art', OLD."status" USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD."status" = 'pending' AND (OLD."id" IS DISTINCT FROM NEW."id" OR OLD."redraws" IS DISTINCT FROM NEW."redraws" OR OLD."run" IS DISTINCT FROM NEW."run") THEN
    RAISE EXCEPTION '% in pending keeps its key until the outcome of %', 'card_art', 'illustrate-card:' || jsonb_build_array(OLD."id"::text, OLD."run"::text, OLD."redraws"::text)::text USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    DELETE FROM cortex_runtime.dispatch_frame WHERE backend = pg_backend_pid() AND xid = txid_current() AND relation = TG_RELID AND depth = pg_trigger_depth() AND machine = 'card_art' AND row_key = OLD."id"::text
      RETURNING event, payload INTO cortex_event, cortex_payload;
    IF FOUND THEN
    IF OLD."status" = 'waiting' THEN
IF cortex_event = 'facts.art' THEN

IF (cortex_payload->>'detail' <> '') IS TRUE THEN
NEW."status" := 'failed';
        UPDATE "flashcard" SET "back" = 'data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%20256%20256%22%20width%3D%22256%22%20height%3D%22256%22%20data-tier%3D%22tier-none%22%3E%3Crect%20width%3D%22256%22%20height%3D%22256%22%20fill%3D%22%23FFFFFF%22%2F%3E%3Crect%20x%3D%2288%22%20y%3D%2280%22%20width%3D%2280%22%20height%3D%2264%22%20rx%3D%228%22%20fill%3D%22none%22%20stroke%3D%22%23A8A29E%22%20stroke-width%3D%223%22%2F%3E%3Ccircle%20cx%3D%22111%22%20cy%3D%22102%22%20r%3D%226%22%20fill%3D%22%23A8A29E%22%2F%3E%3Cpath%20d%3D%22M89%20135l24-22%2016%2014%2013-12%2025%2022%22%20fill%3D%22none%22%20stroke%3D%22%23A8A29E%22%20stroke-width%3D%223%22%2F%3E%3Cpath%20d%3D%22M80%20160L176%2064%22%20stroke%3D%22%23DC2626%22%20stroke-width%3D%224%22%20stroke-linecap%3D%22round%22%2F%3E%3C%2Fsvg%3E' WHERE id = NEW.card_id
  AND NOT EXISTS (SELECT 1 FROM card_art s WHERE s.card_id = NEW.card_id AND s.id <> NEW.id AND s.status IN ('waiting', 'pending', 'drawn'))
  AND (NEW.level = 3 OR EXISTS (SELECT 1 FROM card_art s WHERE s.card_id = NEW.card_id AND s.level = 3));
        GET DIAGNOSTICS cortex_rows = ROW_COUNT;
        cortex_changed := cortex_changed + cortex_rows;
IF NEW."status" IS NOT DISTINCT FROM OLD."status" AND cortex_changed = 0 THEN RETURN NULL; END IF;
RETURN NEW;
ELSE

IF (cortex_payload->>'detail' = '' AND NOT (cortex_payload->>'previous_pending')::boolean) IS TRUE THEN
NEW."status" := 'pending';
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('illustrate-card:' || jsonb_build_array(NEW."id"::text, NEW."run"::text, NEW."redraws"::text)::text, 'illustrate-card', jsonb_build_object('id', NEW."id"), jsonb_build_object('level', NEW."level", 'position', NEW."position", 'description', NEW."description", 'redraws', NEW."redraws", 'word', (SELECT f.front FROM flashcard f WHERE f.id = NEW.card_id), 'title', (SELECT s.name FROM card_set s WHERE s.id = NEW.set_id), 'details', (SELECT s.details FROM card_set s WHERE s.id = NEW.set_id), 'audience_key', (SELECT s.audience_key FROM card_set s WHERE s.id = NEW.set_id), 'audience', (SELECT s.audience FROM card_set s WHERE s.id = NEW.set_id)))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering pending again needs a new key', 'illustrate-card:' || jsonb_build_array(NEW."id"::text, NEW."run"::text, NEW."redraws"::text)::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'illustrate-card:' || jsonb_build_array(NEW."id"::text, NEW."run"::text, NEW."redraws"::text)::text), job_key => airlock.job_key('illustrate-card:' || jsonb_build_array(NEW."id"::text, NEW."run"::text, NEW."redraws"::text)::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
IF NEW."status" IS NOT DISTINCT FROM OLD."status" AND cortex_changed = 0 THEN RETURN NULL; END IF;
RETURN NEW;
ELSE

RETURN NULL;
END IF;
END IF;
END IF;
IF cortex_event = 'start' THEN
NEW."status" := 'pending';
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('illustrate-card:' || jsonb_build_array(NEW."id"::text, NEW."run"::text, NEW."redraws"::text)::text, 'illustrate-card', jsonb_build_object('id', NEW."id"), jsonb_build_object('level', NEW."level", 'position', NEW."position", 'description', NEW."description", 'redraws', NEW."redraws", 'word', (SELECT f.front FROM flashcard f WHERE f.id = NEW.card_id), 'title', (SELECT s.name FROM card_set s WHERE s.id = NEW.set_id), 'details', (SELECT s.details FROM card_set s WHERE s.id = NEW.set_id), 'audience_key', (SELECT s.audience_key FROM card_set s WHERE s.id = NEW.set_id), 'audience', (SELECT s.audience FROM card_set s WHERE s.id = NEW.set_id)))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering pending again needs a new key', 'illustrate-card:' || jsonb_build_array(NEW."id"::text, NEW."run"::text, NEW."redraws"::text)::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'illustrate-card:' || jsonb_build_array(NEW."id"::text, NEW."run"::text, NEW."redraws"::text)::text), job_key => airlock.job_key('illustrate-card:' || jsonb_build_array(NEW."id"::text, NEW."run"::text, NEW."redraws"::text)::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
IF NEW."status" IS NOT DISTINCT FROM OLD."status" AND cortex_changed = 0 THEN RETURN NULL; END IF;
RETURN NEW;
END IF;
IF cortex_event = 'refuse' THEN
NEW."status" := 'failed';
        UPDATE "flashcard" SET "back" = 'data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%20256%20256%22%20width%3D%22256%22%20height%3D%22256%22%20data-tier%3D%22tier-none%22%3E%3Crect%20width%3D%22256%22%20height%3D%22256%22%20fill%3D%22%23FFFFFF%22%2F%3E%3Crect%20x%3D%2288%22%20y%3D%2280%22%20width%3D%2280%22%20height%3D%2264%22%20rx%3D%228%22%20fill%3D%22none%22%20stroke%3D%22%23A8A29E%22%20stroke-width%3D%223%22%2F%3E%3Ccircle%20cx%3D%22111%22%20cy%3D%22102%22%20r%3D%226%22%20fill%3D%22%23A8A29E%22%2F%3E%3Cpath%20d%3D%22M89%20135l24-22%2016%2014%2013-12%2025%2022%22%20fill%3D%22none%22%20stroke%3D%22%23A8A29E%22%20stroke-width%3D%223%22%2F%3E%3Cpath%20d%3D%22M80%20160L176%2064%22%20stroke%3D%22%23DC2626%22%20stroke-width%3D%224%22%20stroke-linecap%3D%22round%22%2F%3E%3C%2Fsvg%3E' WHERE id = NEW.card_id
  AND NOT EXISTS (SELECT 1 FROM card_art s WHERE s.card_id = NEW.card_id AND s.id <> NEW.id AND s.status IN ('waiting', 'pending', 'drawn'))
  AND (NEW.level = 3 OR EXISTS (SELECT 1 FROM card_art s WHERE s.card_id = NEW.card_id AND s.level = 3));
        GET DIAGNOSTICS cortex_rows = ROW_COUNT;
        cortex_changed := cortex_changed + cortex_rows;
IF NEW."status" IS NOT DISTINCT FROM OLD."status" AND cortex_changed = 0 THEN RETURN NULL; END IF;
RETURN NEW;
END IF;
RETURN NULL;
    END IF;
    IF OLD."status" = 'pending' THEN
RETURN NULL;
    END IF;
    IF OLD."status" = 'drawn' THEN
IF cortex_event = 'restart' THEN
NEW."status" := 'waiting';
IF NEW."status" IS NOT DISTINCT FROM OLD."status" AND cortex_changed = 0 THEN RETURN NULL; END IF;
RETURN NEW;
END IF;
RETURN NULL;
    END IF;
    IF OLD."status" = 'failed' THEN
IF cortex_event = 'restart' THEN
NEW."status" := 'waiting';
IF NEW."status" IS NOT DISTINCT FROM OLD."status" AND cortex_changed = 0 THEN RETURN NULL; END IF;
RETURN NEW;
END IF;
RETURN NULL;
    END IF;
    IF OLD."status" = 'unknown' THEN
IF cortex_event = 'restart' THEN
NEW."status" := 'waiting';
IF NEW."status" IS NOT DISTINCT FROM OLD."status" AND cortex_changed = 0 THEN RETURN NULL; END IF;
RETURN NEW;
END IF;
RETURN NULL;
    END IF;
      RETURN NULL;
    END IF;
  END IF;  IF TG_OP = 'UPDATE' AND OLD."status" = NEW."status" THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW."status" <> 'waiting' THEN
      -- A seed restores its row in the state it names, entering
      -- nothing (900_seed.sql marks its session as seeding). Any
      -- session may set the mark, so it counts only where the session
      -- logged in as the table's owner, as the seed's runner does; a
      -- client logs in as authenticator.
      IF coalesce(current_setting('pronto.seed', true), '') = 'on'
        AND pg_has_role(session_user, (SELECT c.relowner FROM pg_class c WHERE c.oid = TG_RELID), 'MEMBER') THEN
        RETURN NEW;
      END IF;
      RAISE EXCEPTION 'new % must start in initial state % (got %)', 'card_art', 'waiting', NEW."status" USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD."status" = 'waiting' THEN

IF NEW."status" = 'pending' THEN
NEW."status" := 'pending';
        INSERT INTO "airlock"."external_effect_ledger" ("key", "effect", "row", "input")
        VALUES ('illustrate-card:' || jsonb_build_array(NEW."id"::text, NEW."run"::text, NEW."redraws"::text)::text, 'illustrate-card', jsonb_build_object('id', NEW."id"), jsonb_build_object('level', NEW."level", 'position', NEW."position", 'description', NEW."description", 'redraws', NEW."redraws", 'word', (SELECT f.front FROM flashcard f WHERE f.id = NEW.card_id), 'title', (SELECT s.name FROM card_set s WHERE s.id = NEW.set_id), 'details', (SELECT s.details FROM card_set s WHERE s.id = NEW.set_id), 'audience_key', (SELECT s.audience_key FROM card_set s WHERE s.id = NEW.set_id), 'audience', (SELECT s.audience FROM card_set s WHERE s.id = NEW.set_id)))
        ON CONFLICT ("key") DO NOTHING;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'external effect % was already performed: entering pending again needs a new key', 'illustrate-card:' || jsonb_build_array(NEW."id"::text, NEW."run"::text, NEW."redraws"::text)::text USING ERRCODE = 'unique_violation';
        END IF;
        PERFORM graphile_worker.add_job('external_effect', json_build_object('key', 'illustrate-card:' || jsonb_build_array(NEW."id"::text, NEW."run"::text, NEW."redraws"::text)::text), job_key => airlock.job_key('illustrate-card:' || jsonb_build_array(NEW."id"::text, NEW."run"::text, NEW."redraws"::text)::text), max_attempts => 30);
        UPDATE "public"."schedule" SET "due_at" = date_trunc('milliseconds', clock_timestamp()), "last_tick_at" = NULL
         WHERE "name" = 'airlock' AND "last_tick_at" IS NOT NULL
           AND "name" IN (SELECT "name" FROM "public"."schedule" WHERE "name" = 'airlock' FOR UPDATE SKIP LOCKED);
RETURN NEW;
END IF;
IF NEW."status" = 'failed' THEN
NEW."status" := 'failed';
        UPDATE "flashcard" SET "back" = 'data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%20256%20256%22%20width%3D%22256%22%20height%3D%22256%22%20data-tier%3D%22tier-none%22%3E%3Crect%20width%3D%22256%22%20height%3D%22256%22%20fill%3D%22%23FFFFFF%22%2F%3E%3Crect%20x%3D%2288%22%20y%3D%2280%22%20width%3D%2280%22%20height%3D%2264%22%20rx%3D%228%22%20fill%3D%22none%22%20stroke%3D%22%23A8A29E%22%20stroke-width%3D%223%22%2F%3E%3Ccircle%20cx%3D%22111%22%20cy%3D%22102%22%20r%3D%226%22%20fill%3D%22%23A8A29E%22%2F%3E%3Cpath%20d%3D%22M89%20135l24-22%2016%2014%2013-12%2025%2022%22%20fill%3D%22none%22%20stroke%3D%22%23A8A29E%22%20stroke-width%3D%223%22%2F%3E%3Cpath%20d%3D%22M80%20160L176%2064%22%20stroke%3D%22%23DC2626%22%20stroke-width%3D%224%22%20stroke-linecap%3D%22round%22%2F%3E%3C%2Fsvg%3E' WHERE id = NEW.card_id
  AND NOT EXISTS (SELECT 1 FROM card_art s WHERE s.card_id = NEW.card_id AND s.id <> NEW.id AND s.status IN ('waiting', 'pending', 'drawn'))
  AND (NEW.level = 3 OR EXISTS (SELECT 1 FROM card_art s WHERE s.card_id = NEW.card_id AND s.level = 3));
        GET DIAGNOSTICS cortex_rows = ROW_COUNT;
        cortex_changed := cortex_changed + cortex_rows;
RETURN NEW;
END IF;


      RAISE EXCEPTION 'invalid transition on % from % to %', 'card_art', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'pending' THEN
      IF coalesce(current_setting('airlock.ending', true), '') <> ''
        AND pg_has_role(session_user, (SELECT nspowner FROM pg_namespace WHERE nspname = 'airlock'), 'MEMBER') THEN
        IF current_setting('airlock.ending', true) IS DISTINCT FROM jsonb_build_object('key', 'illustrate-card:' || jsonb_build_array(OLD."id"::text, OLD."run"::text, OLD."redraws"::text)::text, 'target', NEW."status")::text THEN
          RAISE EXCEPTION '% leaves pending only by the recorded outcome of %', 'card_art', 'illustrate-card:' || jsonb_build_array(OLD."id"::text, OLD."run"::text, OLD."redraws"::text)::text USING ERRCODE = 'check_violation';
        END IF;
        IF NEW."status" IS NULL OR NEW."status" NOT IN ('drawn', 'failed', 'unknown', 'waiting') THEN
          RAISE EXCEPTION 'invalid transition on % from % to %', 'card_art', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
        END IF;
        EXECUTE 'SELECT EXISTS (SELECT 1 FROM "airlock"."external_effect_ledger" WHERE "key" = $1 AND "ended"->>''target'' = $2)'
          INTO ending_ok USING 'illustrate-card:' || jsonb_build_array(OLD."id"::text, OLD."run"::text, OLD."redraws"::text)::text, NEW."status";
        IF NOT ending_ok THEN
          RAISE EXCEPTION '% leaves pending only by the recorded outcome of %', 'card_art', 'illustrate-card:' || jsonb_build_array(OLD."id"::text, OLD."run"::text, OLD."redraws"::text)::text USING ERRCODE = 'check_violation';
        END IF;
        PERFORM set_config('airlock.ending', 'ended', true);
        RETURN NEW;
      END IF;
      SELECT l."outcome" INTO outcome FROM "airlock"."external_effect_ledger" l WHERE l."key" = 'illustrate-card:' || jsonb_build_array(OLD."id"::text, OLD."run"::text, OLD."redraws"::text)::text;
      IF outcome IS NULL OR outcome->>'target' IS DISTINCT FROM NEW."status" THEN
        RAISE EXCEPTION '% leaves pending only by the recorded outcome of %', 'card_art', 'illustrate-card:' || jsonb_build_array(OLD."id"::text, OLD."run"::text, OLD."redraws"::text)::text USING ERRCODE = 'check_violation';
      END IF;
IF NEW."status" = 'drawn' AND outcome->>'kind' = 'done' THEN
NEW."status" := 'drawn';
        NEW."detail" := '';
        UPDATE "flashcard" SET "back" = outcome->'data'->>'image' WHERE id = NEW.card_id;
        GET DIAGNOSTICS cortex_rows = ROW_COUNT;
        cortex_changed := cortex_changed + cortex_rows;
RETURN NEW;
END IF;
IF NEW."status" = 'failed' AND outcome->>'kind' <> 'done' THEN

IF (outcome->>'kind' = 'unknown') IS TRUE THEN
NEW."status" := 'unknown';
        NEW."detail" := COALESCE(outcome->>'data', outcome->>'kind');
        UPDATE "flashcard" SET "back" = 'data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%20256%20256%22%20width%3D%22256%22%20height%3D%22256%22%20data-tier%3D%22tier-none%22%3E%3Crect%20width%3D%22256%22%20height%3D%22256%22%20fill%3D%22%23FFFFFF%22%2F%3E%3Crect%20x%3D%2288%22%20y%3D%2280%22%20width%3D%2280%22%20height%3D%2264%22%20rx%3D%228%22%20fill%3D%22none%22%20stroke%3D%22%23A8A29E%22%20stroke-width%3D%223%22%2F%3E%3Ccircle%20cx%3D%22111%22%20cy%3D%22102%22%20r%3D%226%22%20fill%3D%22%23A8A29E%22%2F%3E%3Cpath%20d%3D%22M89%20135l24-22%2016%2014%2013-12%2025%2022%22%20fill%3D%22none%22%20stroke%3D%22%23A8A29E%22%20stroke-width%3D%223%22%2F%3E%3Cpath%20d%3D%22M80%20160L176%2064%22%20stroke%3D%22%23DC2626%22%20stroke-width%3D%224%22%20stroke-linecap%3D%22round%22%2F%3E%3C%2Fsvg%3E' WHERE id = NEW.card_id
  AND NOT EXISTS (SELECT 1 FROM card_art s WHERE s.card_id = NEW.card_id AND s.id <> NEW.id AND s.status IN ('waiting', 'pending', 'drawn'))
  AND (NEW.level = 3 OR EXISTS (SELECT 1 FROM card_art s WHERE s.card_id = NEW.card_id AND s.level = 3));
        GET DIAGNOSTICS cortex_rows = ROW_COUNT;
        cortex_changed := cortex_changed + cortex_rows;
RETURN NEW;
ELSE
NEW."status" := 'failed';
        NEW."detail" := COALESCE(outcome->>'data', outcome->>'kind');
        UPDATE "flashcard" SET "back" = 'data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%20256%20256%22%20width%3D%22256%22%20height%3D%22256%22%20data-tier%3D%22tier-none%22%3E%3Crect%20width%3D%22256%22%20height%3D%22256%22%20fill%3D%22%23FFFFFF%22%2F%3E%3Crect%20x%3D%2288%22%20y%3D%2280%22%20width%3D%2280%22%20height%3D%2264%22%20rx%3D%228%22%20fill%3D%22none%22%20stroke%3D%22%23A8A29E%22%20stroke-width%3D%223%22%2F%3E%3Ccircle%20cx%3D%22111%22%20cy%3D%22102%22%20r%3D%226%22%20fill%3D%22%23A8A29E%22%2F%3E%3Cpath%20d%3D%22M89%20135l24-22%2016%2014%2013-12%2025%2022%22%20fill%3D%22none%22%20stroke%3D%22%23A8A29E%22%20stroke-width%3D%223%22%2F%3E%3Cpath%20d%3D%22M80%20160L176%2064%22%20stroke%3D%22%23DC2626%22%20stroke-width%3D%224%22%20stroke-linecap%3D%22round%22%2F%3E%3C%2Fsvg%3E' WHERE id = NEW.card_id
  AND NOT EXISTS (SELECT 1 FROM card_art s WHERE s.card_id = NEW.card_id AND s.id <> NEW.id AND s.status IN ('waiting', 'pending', 'drawn'))
  AND (NEW.level = 3 OR EXISTS (SELECT 1 FROM card_art s WHERE s.card_id = NEW.card_id AND s.level = 3));
        GET DIAGNOSTICS cortex_rows = ROW_COUNT;
        cortex_changed := cortex_changed + cortex_rows;
RETURN NEW;
END IF;
END IF;


      RAISE EXCEPTION 'invalid transition on % from % to %', 'card_art', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'drawn' THEN

IF NEW."status" = 'waiting' THEN
NEW."status" := 'waiting';
RETURN NEW;
END IF;


      RAISE EXCEPTION 'invalid transition on % from % to %', 'card_art', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'failed' THEN

IF NEW."status" = 'waiting' THEN
NEW."status" := 'waiting';
RETURN NEW;
END IF;


      RAISE EXCEPTION 'invalid transition on % from % to %', 'card_art', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
    END IF;
    IF OLD."status" = 'unknown' THEN

IF NEW."status" = 'waiting' THEN
NEW."status" := 'waiting';
RETURN NEW;
END IF;


      RAISE EXCEPTION 'invalid transition on % from % to %', 'card_art', OLD."status", NEW."status" USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS "trg_card_art_status_machine" ON "card_art";
CREATE TRIGGER "trg_card_art_status_machine"
  BEFORE INSERT OR UPDATE OR DELETE ON "card_art"
  FOR EACH ROW
  EXECUTE FUNCTION "trg_card_art_status_machine"();
