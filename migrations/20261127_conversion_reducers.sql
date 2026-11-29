SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- Conversions (program.cue meta.ads.buy.conversions) on the order and the
-- deck: the order's margin, its machine restated to fill it, and each
-- entity's reducer that proposes a conversion row, as the emitter writes them
-- now. 20261127_conversion creates the table they write.
ALTER TABLE "print_order" ADD COLUMN IF NOT EXISTS "margin" integer;

-- deck_created asks whether the deck's owner has another deck.
CREATE INDEX IF NOT EXISTS idx_card_set_owner ON card_set USING btree (owner);

-- An order quoted before the column never repeats converting, which fills it,
-- so one still on its way to placed takes it here, as converting computes it,
-- before the reducer that reads it exists. One already placed keeps none.
UPDATE "print_order"
SET "margin" = "fx_brl" - round("cost" * ("fx_rates"->'usd'->'rate_details'->>'reference_rate')::numeric)::int
WHERE "margin" IS NULL AND "fx_brl" IS NOT NULL AND "cost" IS NOT NULL
  AND ("fx_rates"->'usd'->'rate_details'->>'reference_rate') IS NOT NULL
  AND "status" IN ('quoted', 'opening', 'awaiting_payment', 'checking', 'confirming', 'placing', 'placing_br', 'recording');

ALTER TABLE "print_order" DROP CONSTRAINT IF EXISTS "print_order_status_check";
ALTER TABLE "print_order" ADD CONSTRAINT "print_order_status_check" CHECK ("status" IN ('draft', 'quoting', 'quoting_br', 'converting', 'quote_failed', 'quoted', 'opening', 'open_failed', 'awaiting_payment', 'checking', 'confirming', 'unpaid', 'placing', 'placing_br', 'recording', 'placed', 'placed_br', 'vendor_checking', 'vendor_checking_br', 'notifying_shipped', 'alerting', 'attention')) NOT VALID;

CREATE OR REPLACE FUNCTION "trg_print_order_status_machine"() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
SET TimeZone = 'UTC'
SET DateStyle = 'ISO, YMD' AS $$
DECLARE
  outcome jsonb;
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

DROP TRIGGER IF EXISTS "trg_print_order_status_machine" ON "print_order";
CREATE TRIGGER "trg_print_order_status_machine"
  BEFORE INSERT OR UPDATE OR DELETE ON "print_order"
  FOR EACH ROW
  EXECUTE FUNCTION "trg_print_order_status_machine"();

DO $$ BEGIN
  PERFORM set_config('TimeZone', 'UTC', true);
  PERFORM set_config('DateStyle', 'ISO, YMD', true);
  IF to_regprocedure('"trg_print_order_status_timer_arm"()') IS NULL THEN
  IF EXISTS (SELECT FROM "print_order" r WHERE r."status" = 'awaiting_payment'
    AND NOT EXISTS (SELECT FROM public.schedule s WHERE s.emits_entity = 'machine_timer_tick'
      AND s.due_at IS NOT NULL AND NOT s.suspended AND s.last_tick_at IS NULL
      AND s.emits_values = jsonb_build_object('machine', 'PrintOrderMachine', 'row', jsonb_build_object('id', r."id"::text), 'state', 'awaiting_payment', 'delay', '600000'))) THEN
    RAISE EXCEPTION 'machine PrintOrderMachine requires explicit state-entry deadlines for existing rows before timer adoption';
  END IF;
  IF EXISTS (SELECT FROM "print_order" r WHERE r."status" = 'placed'
    AND NOT EXISTS (SELECT FROM public.schedule s WHERE s.emits_entity = 'machine_timer_tick'
      AND s.due_at IS NOT NULL AND NOT s.suspended AND s.last_tick_at IS NULL
      AND s.emits_values = jsonb_build_object('machine', 'PrintOrderMachine', 'row', jsonb_build_object('id', r."id"::text), 'state', 'placed', 'delay', '7200000'))) THEN
    RAISE EXCEPTION 'machine PrintOrderMachine requires explicit state-entry deadlines for existing rows before timer adoption';
  END IF;
  IF EXISTS (SELECT FROM "print_order" r WHERE r."status" = 'placed_br'
    AND NOT EXISTS (SELECT FROM public.schedule s WHERE s.emits_entity = 'machine_timer_tick'
      AND s.due_at IS NOT NULL AND NOT s.suspended AND s.last_tick_at IS NULL
      AND s.emits_values = jsonb_build_object('machine', 'PrintOrderMachine', 'row', jsonb_build_object('id', r."id"::text), 'state', 'placed_br', 'delay', '7200000'))) THEN
    RAISE EXCEPTION 'machine PrintOrderMachine requires explicit state-entry deadlines for existing rows before timer adoption';
  END IF;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION "trg_print_order_status_timer_guard"(OLD "print_order", NEW "print_order", delay text, branch integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog AS $$
DECLARE
  TG_OP constant text := 'UPDATE';
  TG_TABLE_NAME constant text := 'print_order';
BEGIN
IF OLD."status" = 'awaiting_payment' AND delay = '600000' AND branch = 0 THEN RETURN (COALESCE(OLD.opened_at, OLD.created_at) > machine_clock() - interval '27 hours') IS TRUE; END IF;
IF OLD."status" = 'placed' AND delay = '7200000' AND branch = 0 THEN RETURN (COALESCE(OLD.vendor_state, '') NOT IN ('completed', 'cancelled') AND COALESCE(OLD.paid_at, OLD.created_at) > machine_clock() - interval '30 days') IS TRUE; END IF;
IF OLD."status" = 'placed_br' AND delay = '7200000' AND branch = 0 THEN RETURN (COALESCE(OLD.vendor_state, '') NOT IN ('completed', 'cancelled') AND COALESCE(OLD.paid_at, OLD.created_at) > machine_clock() - interval '30 days') IS TRUE; END IF;
  RETURN FALSE;
END $$;
REVOKE ALL ON FUNCTION "trg_print_order_status_timer_guard"("print_order", "print_order", text, integer) FROM PUBLIC;

CREATE OR REPLACE FUNCTION "trg_print_order_status_timer_arm"() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog
SET TimeZone = 'UTC' SET DateStyle = 'ISO, YMD' AS $$
DECLARE
  timer_delay text;
  timer_branch integer;
  entered_at timestamptz := date_trunc('milliseconds', machine_clock());
BEGIN
  -- A nested AFTER write cannot silently replace the visit being armed.
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT FROM "print_order" r WHERE r."id" = OLD."id") THEN
      RAISE EXCEPTION 'timer owner print_order was recreated by an earlier AFTER trigger';
    END IF;
  ELSE
    IF NOT EXISTS (SELECT FROM "print_order" r WHERE r."id" = NEW."id" AND r.ctid = NEW.ctid) THEN
      RAISE EXCEPTION 'timer owner print_order changed again in an earlier AFTER trigger';
    END IF;
  END IF;
  IF TG_OP = 'INSERT' THEN
    DELETE FROM public.schedule WHERE emits_entity = 'machine_timer_tick' AND emits_values @> jsonb_build_object('machine', 'PrintOrderMachine', 'row', jsonb_build_object('id', NEW."id"::text));
  END IF;
  IF TG_OP = 'UPDATE' THEN
  SELECT t.delay, t.branch INTO timer_delay, timer_branch
    FROM public.machine_timer_tick t JOIN public.schedule s ON s.name = t.schedule
    WHERE t.transaction_id = pg_current_xact_id() AND t.branch IS NOT NULL
      AND t.machine = 'PrintOrderMachine'
      AND t."row" = jsonb_build_object('id', OLD."id"::text)
      AND t.state = OLD."status";
    IF OLD."status" IS NOT DISTINCT FROM NEW."status" AND (OLD."id" IS NOT DISTINCT FROM NEW."id") AND timer_delay IS NULL THEN RETURN NEW; END IF;
  END IF;
  IF TG_OP <> 'INSERT' THEN
    DELETE FROM public.schedule WHERE emits_entity = 'machine_timer_tick' AND emits_values @> jsonb_build_object('machine', 'PrintOrderMachine', 'row', jsonb_build_object('id', OLD."id"::text));
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF NEW."status" = 'awaiting_payment' THEN

    INSERT INTO public.schedule (name, due_at, max_lateness_seconds, emits_entity, emits_values)
      VALUES ('machine:' || gen_random_uuid()::text, entered_at + interval '600000 milliseconds',
        2147483647, 'machine_timer_tick', jsonb_build_object('machine', 'PrintOrderMachine', 'row', jsonb_build_object('id', NEW."id"::text), 'state', 'awaiting_payment', 'delay', '600000'));
  END IF;
  IF NEW."status" = 'placed' THEN

    INSERT INTO public.schedule (name, due_at, max_lateness_seconds, emits_entity, emits_values)
      VALUES ('machine:' || gen_random_uuid()::text, entered_at + interval '7200000 milliseconds',
        2147483647, 'machine_timer_tick', jsonb_build_object('machine', 'PrintOrderMachine', 'row', jsonb_build_object('id', NEW."id"::text), 'state', 'placed', 'delay', '7200000'));
  END IF;
  IF NEW."status" = 'placed_br' THEN

    INSERT INTO public.schedule (name, due_at, max_lateness_seconds, emits_entity, emits_values)
      VALUES ('machine:' || gen_random_uuid()::text, entered_at + interval '7200000 milliseconds',
        2147483647, 'machine_timer_tick', jsonb_build_object('machine', 'PrintOrderMachine', 'row', jsonb_build_object('id', NEW."id"::text), 'state', 'placed_br', 'delay', '7200000'));
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION "trg_print_order_status_timer_arm"() FROM PUBLIC;
DROP TRIGGER IF EXISTS "trg_print_order_status_timer_arm" ON "print_order";
CREATE TRIGGER "trg_print_order_status_timer_arm" AFTER INSERT OR UPDATE OR DELETE ON "print_order"
  FOR EACH ROW EXECUTE FUNCTION "trg_print_order_status_timer_arm"();

CREATE OR REPLACE FUNCTION "trg_print_order_status_timer_fire"() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog
SET TimeZone = 'UTC' SET DateStyle = 'ISO, YMD' AS $$
DECLARE held "print_order"; proposed "print_order";
BEGIN
  IF NEW.machine <> 'PrintOrderMachine' OR NEW.late THEN RETURN NEW; END IF;
  SELECT r.* INTO held FROM "print_order" r WHERE r."id" = (jsonb_populate_record(NULL::"print_order", NEW."row"))."id" FOR UPDATE;
  IF NOT FOUND OR held."status" IS DISTINCT FROM NEW.state THEN RETURN NEW; END IF;
  -- Lock the owner before rechecking cancellation, as transitions do.
  -- The tick's instant is the only time a fire reads: the ticker found
  -- it due.
  PERFORM 1 FROM public.schedule s WHERE s.name = NEW.schedule AND s.emits_entity = 'machine_timer_tick'
    AND s.due_at = NEW.tick_at
    AND s.emits_values = jsonb_build_object('machine', NEW.machine, 'row', NEW."row", 'state', NEW.state, 'delay', NEW.delay);
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF NEW.state = 'awaiting_payment' AND NEW.delay = '600000' THEN
    proposed := held;
    proposed."status" := 'checking';
    IF "trg_print_order_status_timer_guard"(held, proposed, NEW.delay, 0) THEN
      UPDATE public.machine_timer_tick SET branch = 0 WHERE id = NEW.id;
      UPDATE "print_order" r SET "status" = proposed."status" WHERE r."id" = held."id";
      DELETE FROM public.schedule WHERE name = NEW.schedule;
      RETURN NEW;
    END IF;
  END IF;
  IF NEW.state = 'placed' AND NEW.delay = '7200000' THEN
    proposed := held;
    proposed."status" := 'vendor_checking';
    IF "trg_print_order_status_timer_guard"(held, proposed, NEW.delay, 0) THEN
      UPDATE public.machine_timer_tick SET branch = 0 WHERE id = NEW.id;
      UPDATE "print_order" r SET "status" = proposed."status" WHERE r."id" = held."id";
      DELETE FROM public.schedule WHERE name = NEW.schedule;
      RETURN NEW;
    END IF;
  END IF;
  IF NEW.state = 'placed_br' AND NEW.delay = '7200000' THEN
    proposed := held;
    proposed."status" := 'vendor_checking_br';
    IF "trg_print_order_status_timer_guard"(held, proposed, NEW.delay, 0) THEN
      UPDATE public.machine_timer_tick SET branch = 0 WHERE id = NEW.id;
      UPDATE "print_order" r SET "status" = proposed."status" WHERE r."id" = held."id";
      DELETE FROM public.schedule WHERE name = NEW.schedule;
      RETURN NEW;
    END IF;
  END IF;
  DELETE FROM public.schedule WHERE name = NEW.schedule;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION "trg_print_order_status_timer_fire"() FROM PUBLIC;
DROP TRIGGER IF EXISTS "trg_print_order_status_timer_fire" ON public.machine_timer_tick;
CREATE TRIGGER "trg_print_order_status_timer_fire" AFTER INSERT ON public.machine_timer_tick
  FOR EACH ROW EXECUTE FUNCTION "trg_print_order_status_timer_fire"();
COMMENT ON FUNCTION "trg_print_order_status_timer_arm"() IS 'b0f380d7971a47092074c83ccc93a413fc3497bb94c7a7a426af95cbf83da7a7';

CREATE OR REPLACE FUNCTION "trg_print_order_ConversionOf_print_paid_reducer"() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog AS $$
DECLARE
  items jsonb;
  event jsonb;
  v text;
  sender uuid;
BEGIN
  items := CASE WHEN TG_OP IN ('UPDATE', 'DELETE') THEN jsonb_build_array(to_jsonb(OLD)) ELSE '[]'::jsonb END;
  -- The origin is who sent the write, as a mecha rule's event names its
  -- sender; a write the service makes has none, nor one another trigger
  -- makes, as a handover's grant. Asked of the token's role, since the
  -- function runs as its owner, and before its subject is read: a
  -- service token's need not be a person's id. A setting a request set
  -- LOCAL reads back as '' once its transaction ends, not NULL.
  IF pg_trigger_depth() = 1 AND nullif(current_setting('request.jwt.claims', true), '')::json->>'role' = 'app_user' THEN
    sender := auth_uid();
  END IF;
  event := jsonb_build_object('type', lower(TG_OP), 'row', CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END)
    || CASE WHEN sender IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('_origin', 'user:' || sender) END;
  IF TG_OP = 'INSERT' THEN

        PERFORM pg_advisory_xact_lock(hashtextextended('print_paid:' || (NEW.id)::text, 0)) WHERE (NEW.status IN ('placed','placed_br')) AND (NEW.id) IS NOT NULL AND (NEW.margin) IS NOT NULL AND ('BRL') IS NOT NULL AND (NEW.owner_id) IS NOT NULL;
        INSERT INTO "conversion" ("id", "name", "key", "person", "email_google", "email_meta", "amount", "currency", "minor", "at") SELECT md5('print_paid:' || (NEW.id)::text)::uuid, 'print_paid', (NEW.id)::text, (NEW.owner_id)::text, (SELECT encode(sha256(convert_to(CASE WHEN split_part(n, '@', 2) IN ('gmail.com', 'googlemail.com') THEN nullif(replace(split_part(split_part(n, '@', 1), '+', 1), '.', ''), '') || '@' || split_part(n, '@', 2) ELSE n END, 'UTF8')), 'hex') FROM (SELECT (SELECT CASE WHEN n ~ '^[^@]+@[^@]+$' THEN n END FROM (SELECT lower(regexp_replace((NEW.customer_email)::text, '^\s+|\s+$', '', 'g')) AS n) e) AS n) g WHERE n IS NOT NULL), (SELECT encode(sha256(convert_to(n, 'UTF8')), 'hex') FROM (SELECT (SELECT CASE WHEN n ~ '^[^@]+@[^@]+$' THEN n END FROM (SELECT lower(regexp_replace((NEW.customer_email)::text, '^\s+|\s+$', '', 'g')) AS n) e) AS n) m WHERE n IS NOT NULL), NEW.margin, 'BRL', true, machine_clock() WHERE (NEW.status IN ('placed','placed_br')) AND (NEW.id) IS NOT NULL AND (NEW.margin) IS NOT NULL AND ('BRL') IS NOT NULL AND (NEW.owner_id) IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "conversion" WHERE "name" = 'print_paid' AND "key" = (NEW.id)::text) ON CONFLICT ("name", "key") DO NOTHING;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN

        PERFORM pg_advisory_xact_lock(hashtextextended('print_paid:' || (NEW.id)::text, 0)) WHERE (NEW.status IN ('placed','placed_br')) AND (NEW.id) IS NOT NULL AND (NEW.margin) IS NOT NULL AND ('BRL') IS NOT NULL AND (NEW.owner_id) IS NOT NULL;
        INSERT INTO "conversion" ("id", "name", "key", "person", "email_google", "email_meta", "amount", "currency", "minor", "at") SELECT md5('print_paid:' || (NEW.id)::text)::uuid, 'print_paid', (NEW.id)::text, (NEW.owner_id)::text, (SELECT encode(sha256(convert_to(CASE WHEN split_part(n, '@', 2) IN ('gmail.com', 'googlemail.com') THEN nullif(replace(split_part(split_part(n, '@', 1), '+', 1), '.', ''), '') || '@' || split_part(n, '@', 2) ELSE n END, 'UTF8')), 'hex') FROM (SELECT (SELECT CASE WHEN n ~ '^[^@]+@[^@]+$' THEN n END FROM (SELECT lower(regexp_replace((NEW.customer_email)::text, '^\s+|\s+$', '', 'g')) AS n) e) AS n) g WHERE n IS NOT NULL), (SELECT encode(sha256(convert_to(n, 'UTF8')), 'hex') FROM (SELECT (SELECT CASE WHEN n ~ '^[^@]+@[^@]+$' THEN n END FROM (SELECT lower(regexp_replace((NEW.customer_email)::text, '^\s+|\s+$', '', 'g')) AS n) e) AS n) m WHERE n IS NOT NULL), NEW.margin, 'BRL', true, machine_clock() WHERE (NEW.status IN ('placed','placed_br')) AND (NEW.id) IS NOT NULL AND (NEW.margin) IS NOT NULL AND ('BRL') IS NOT NULL AND (NEW.owner_id) IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "conversion" WHERE "name" = 'print_paid' AND "key" = (NEW.id)::text) ON CONFLICT ("name", "key") DO NOTHING;
    RETURN NEW;
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;

REVOKE EXECUTE ON FUNCTION "trg_print_order_ConversionOf_print_paid_reducer"() FROM PUBLIC;
DROP TRIGGER IF EXISTS "trg_print_order_ConversionOf_print_paid_reducer" ON "print_order";
CREATE TRIGGER "trg_print_order_ConversionOf_print_paid_reducer"
  AFTER INSERT OR UPDATE OR DELETE ON "print_order"
  FOR EACH ROW EXECUTE FUNCTION "trg_print_order_ConversionOf_print_paid_reducer"();

CREATE OR REPLACE FUNCTION "trg_card_set_ConversionOf_deck_created_reducer"() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_catalog AS $$
DECLARE
  items jsonb;
  event jsonb;
  v text;
  sender uuid;
BEGIN
  items := CASE WHEN TG_OP IN ('UPDATE', 'DELETE') THEN jsonb_build_array(to_jsonb(OLD)) ELSE '[]'::jsonb END;
  -- The origin is who sent the write, as a mecha rule's event names its
  -- sender; a write the service makes has none, nor one another trigger
  -- makes, as a handover's grant. Asked of the token's role, since the
  -- function runs as its owner, and before its subject is read: a
  -- service token's need not be a person's id. A setting a request set
  -- LOCAL reads back as '' once its transaction ends, not NULL.
  IF pg_trigger_depth() = 1 AND nullif(current_setting('request.jwt.claims', true), '')::json->>'role' = 'app_user' THEN
    sender := auth_uid();
  END IF;
  event := jsonb_build_object('type', lower(TG_OP), 'row', CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END)
    || CASE WHEN sender IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('_origin', 'user:' || sender) END;
  IF TG_OP = 'INSERT' THEN

        PERFORM pg_advisory_xact_lock(hashtextextended('deck_created:' || (NEW.owner)::text, 0)) WHERE (TG_OP = 'INSERT' AND NOT EXISTS (SELECT 1 FROM card_set d WHERE d.owner = NEW.owner AND d.id <> NEW.id)) AND (NEW.owner) IS NOT NULL AND (500) IS NOT NULL AND ('BRL') IS NOT NULL AND (NEW.owner) IS NOT NULL;
        INSERT INTO "conversion" ("id", "name", "key", "person", "amount", "currency", "minor", "at") SELECT md5('deck_created:' || (NEW.owner)::text)::uuid, 'deck_created', (NEW.owner)::text, (NEW.owner)::text, 500, 'BRL', true, machine_clock() WHERE (TG_OP = 'INSERT' AND NOT EXISTS (SELECT 1 FROM card_set d WHERE d.owner = NEW.owner AND d.id <> NEW.id)) AND (NEW.owner) IS NOT NULL AND (500) IS NOT NULL AND ('BRL') IS NOT NULL AND (NEW.owner) IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "conversion" WHERE "name" = 'deck_created' AND "key" = (NEW.owner)::text) ON CONFLICT ("name", "key") DO NOTHING;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN

        PERFORM pg_advisory_xact_lock(hashtextextended('deck_created:' || (NEW.owner)::text, 0)) WHERE (TG_OP = 'INSERT' AND NOT EXISTS (SELECT 1 FROM card_set d WHERE d.owner = NEW.owner AND d.id <> NEW.id)) AND (NEW.owner) IS NOT NULL AND (500) IS NOT NULL AND ('BRL') IS NOT NULL AND (NEW.owner) IS NOT NULL;
        INSERT INTO "conversion" ("id", "name", "key", "person", "amount", "currency", "minor", "at") SELECT md5('deck_created:' || (NEW.owner)::text)::uuid, 'deck_created', (NEW.owner)::text, (NEW.owner)::text, 500, 'BRL', true, machine_clock() WHERE (TG_OP = 'INSERT' AND NOT EXISTS (SELECT 1 FROM card_set d WHERE d.owner = NEW.owner AND d.id <> NEW.id)) AND (NEW.owner) IS NOT NULL AND (500) IS NOT NULL AND ('BRL') IS NOT NULL AND (NEW.owner) IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "conversion" WHERE "name" = 'deck_created' AND "key" = (NEW.owner)::text) ON CONFLICT ("name", "key") DO NOTHING;
    RETURN NEW;
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;

REVOKE EXECUTE ON FUNCTION "trg_card_set_ConversionOf_deck_created_reducer"() FROM PUBLIC;
DROP TRIGGER IF EXISTS "trg_card_set_ConversionOf_deck_created_reducer" ON "card_set";
CREATE TRIGGER "trg_card_set_ConversionOf_deck_created_reducer"
  AFTER INSERT OR UPDATE OR DELETE ON "card_set"
  FOR EACH ROW EXECUTE FUNCTION "trg_card_set_ConversionOf_deck_created_reducer"();
