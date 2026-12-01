SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- PostgREST v16.4 wraps domain-represented columns (portable_decimal_*, portable_int64)
-- in their IMPLICIT (domain AS json) cast before calling aggregates such as SUM(col::json).
-- Define JSON aggregates that validate canonical numeric JSON strings and return
-- canonical decimal text so precision survives the JSON boundary.
CREATE OR REPLACE FUNCTION public.portable_json_numeric(value json)
RETURNS numeric
LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE
AS $$
DECLARE raw text;
BEGIN
  IF json_typeof(value) <> 'string' THEN
    RAISE EXCEPTION 'expected canonical numeric JSON string, got %', json_typeof(value) USING ERRCODE = '22023';
  END IF;
  raw := value #>> '{}';
  IF raw !~ '^-?(0|[1-9][0-9]*)(\.[0-9]+)?$' THEN
    RAISE EXCEPTION 'expected canonical numeric JSON string' USING ERRCODE = '22023';
  END IF;
  RETURN raw::numeric;
END;
$$;

CREATE OR REPLACE FUNCTION public.portable_json_numeric_final(state numeric)
RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
RETURN trim_scale(state)::text;

CREATE OR REPLACE FUNCTION public.portable_json_sum_sfunc(state numeric, value json)
RETURNS numeric
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE
AS $$
BEGIN
  IF value IS NULL THEN RETURN state; END IF;
  RETURN COALESCE(state, 0::numeric) + public.portable_json_numeric(value);
END;
$$;

CREATE OR REPLACE FUNCTION public.portable_json_sum_combine(a numeric, b numeric)
RETURNS numeric
LANGUAGE sql IMMUTABLE PARALLEL SAFE
RETURN CASE WHEN a IS NULL THEN b WHEN b IS NULL THEN a ELSE a + b END;

CREATE OR REPLACE FUNCTION public.portable_json_avg_sfunc(state numeric[], value json)
RETURNS numeric[]
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE
AS $$
DECLARE n numeric;
BEGIN
  IF value IS NULL THEN RETURN state; END IF;
  n := public.portable_json_numeric(value);
  IF state IS NULL THEN RETURN ARRAY[n, 1::numeric]; END IF;
  RETURN ARRAY[state[1] + n, state[2] + 1];
END;
$$;

CREATE OR REPLACE FUNCTION public.portable_json_avg_combine(a numeric[], b numeric[])
RETURNS numeric[]
LANGUAGE sql IMMUTABLE PARALLEL SAFE
RETURN CASE WHEN a IS NULL THEN b WHEN b IS NULL THEN a ELSE ARRAY[a[1] + b[1], a[2] + b[2]] END;

CREATE OR REPLACE FUNCTION public.portable_json_avg_final(state numeric[])
RETURNS text
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
RETURN trim_scale(state[1] / state[2])::text;

CREATE OR REPLACE FUNCTION public.portable_json_min_sfunc(state numeric, value json)
RETURNS numeric
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE
AS $$
DECLARE n numeric;
BEGIN
  IF value IS NULL THEN RETURN state; END IF;
  n := public.portable_json_numeric(value);
  RETURN CASE WHEN state IS NULL OR n < state THEN n ELSE state END;
END;
$$;

CREATE OR REPLACE FUNCTION public.portable_json_min_combine(a numeric, b numeric)
RETURNS numeric
LANGUAGE sql IMMUTABLE PARALLEL SAFE
RETURN CASE WHEN a IS NULL THEN b WHEN b IS NULL THEN a WHEN a < b THEN a ELSE b END;

CREATE OR REPLACE FUNCTION public.portable_json_max_sfunc(state numeric, value json)
RETURNS numeric
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE
AS $$
DECLARE n numeric;
BEGIN
  IF value IS NULL THEN RETURN state; END IF;
  n := public.portable_json_numeric(value);
  RETURN CASE WHEN state IS NULL OR n > state THEN n ELSE state END;
END;
$$;

CREATE OR REPLACE FUNCTION public.portable_json_max_combine(a numeric, b numeric)
RETURNS numeric
LANGUAGE sql IMMUTABLE PARALLEL SAFE
RETURN CASE WHEN a IS NULL THEN b WHEN b IS NULL THEN a WHEN a > b THEN a ELSE b END;

CREATE OR REPLACE AGGREGATE public.sum(json) (
  SFUNC = public.portable_json_sum_sfunc,
  STYPE = numeric,
  FINALFUNC = public.portable_json_numeric_final,
  COMBINEFUNC = public.portable_json_sum_combine,
  PARALLEL = SAFE
);

CREATE OR REPLACE AGGREGATE public.avg(json) (
  SFUNC = public.portable_json_avg_sfunc,
  STYPE = numeric[],
  FINALFUNC = public.portable_json_avg_final,
  COMBINEFUNC = public.portable_json_avg_combine,
  PARALLEL = SAFE
);

CREATE OR REPLACE AGGREGATE public.min(json) (
  SFUNC = public.portable_json_min_sfunc,
  STYPE = numeric,
  FINALFUNC = public.portable_json_numeric_final,
  COMBINEFUNC = public.portable_json_min_combine,
  PARALLEL = SAFE
);

CREATE OR REPLACE AGGREGATE public.max(json) (
  SFUNC = public.portable_json_max_sfunc,
  STYPE = numeric,
  FINALFUNC = public.portable_json_numeric_final,
  COMBINEFUNC = public.portable_json_max_combine,
  PARALLEL = SAFE
);
