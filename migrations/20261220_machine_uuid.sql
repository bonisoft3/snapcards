SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- The order's timers keyed by machine_uuid(), where a row machine mints its
-- ids, so a test database's replay reproduces the jobs a step schedules.
-- 20261125_print_country_in keeps the bytes a database ran.
CREATE OR REPLACE FUNCTION machine_uuid() RETURNS uuid
LANGUAGE sql VOLATILE SET search_path = pg_catalog AS $uuid$
SELECT gen_random_uuid();
$uuid$;
REVOKE ALL ON FUNCTION machine_uuid() FROM PUBLIC;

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
      VALUES ('machine:' || machine_uuid()::text, entered_at + interval '600000 milliseconds',
        2147483647, 'machine_timer_tick', jsonb_build_object('machine', 'PrintOrderMachine', 'row', jsonb_build_object('id', NEW."id"::text), 'state', 'awaiting_payment', 'delay', '600000'));
  END IF;
  IF NEW."status" = 'placed' THEN

    INSERT INTO public.schedule (name, due_at, max_lateness_seconds, emits_entity, emits_values)
      VALUES ('machine:' || machine_uuid()::text, entered_at + interval '7200000 milliseconds',
        2147483647, 'machine_timer_tick', jsonb_build_object('machine', 'PrintOrderMachine', 'row', jsonb_build_object('id', NEW."id"::text), 'state', 'placed', 'delay', '7200000'));
  END IF;
  IF NEW."status" = 'placed_br' THEN

    INSERT INTO public.schedule (name, due_at, max_lateness_seconds, emits_entity, emits_values)
      VALUES ('machine:' || machine_uuid()::text, entered_at + interval '7200000 milliseconds',
        2147483647, 'machine_timer_tick', jsonb_build_object('machine', 'PrintOrderMachine', 'row', jsonb_build_object('id', NEW."id"::text), 'state', 'placed_br', 'delay', '7200000'));
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION "trg_print_order_status_timer_arm"() FROM PUBLIC;
COMMENT ON FUNCTION "trg_print_order_status_timer_arm"() IS '72ed16455947b01d077f7a397531532dcb20cb2596efae68e1eb2d25c28ffe55';
