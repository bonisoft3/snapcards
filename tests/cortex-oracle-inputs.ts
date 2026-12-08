// Revision tokens preserve equality within a captured state without leaking physical transaction IDs into replay.
export const oracleInputSql = `
CREATE FUNCTION machine_test.oracle_relations() RETURNS TABLE(name text, payload text)
LANGUAGE plpgsql AS $$
DECLARE binding record;
  revisions bigint[];
  captured bigint[];
  relation_name text;
BEGIN
  SELECT array_agg(DISTINCT txid) INTO revisions FROM (
    SELECT txid FROM generation_draft UNION ALL SELECT txid FROM deck_level
  ) source;
  FOREACH relation_name IN ARRAY ARRAY['machine_test.business_count_txid', 'public.cortex_lifecycle_revision_checkpoint'] LOOP
    IF to_regclass(relation_name) IS NOT NULL THEN
      EXECUTE format('SELECT array_agg(txid::bigint) FROM %s', to_regclass(relation_name)) INTO captured;
      revisions := coalesce(revisions, ARRAY[]::bigint[]) || coalesce(captured, ARRAY[]::bigint[]);
    END IF;
  END LOOP;
  SELECT array_agg(DISTINCT value ORDER BY value) INTO revisions FROM unnest(revisions) value;
  RETURN QUERY SELECT 'draft_revisions', coalesce(jsonb_agg(jsonb_build_object('id', id, 'revision', array_position(revisions, txid)::text) ORDER BY id), '[]'::jsonb)::text FROM generation_draft;
  RETURN QUERY SELECT 'level_revisions', coalesce(jsonb_agg(jsonb_build_object('id', id, 'revision', array_position(revisions, txid)::text) ORDER BY id), '[]'::jsonb)::text FROM deck_level;
  FOR binding IN SELECT * FROM (VALUES
    ('business_count_txid', 'machine_test.business_count_txid'),
    ('business_effect_keys', 'machine_test.business_effect_keys'),
    ('business_slot_writes', 'machine_test.business_slot_writes'),
    ('provider_redraw_blobs', 'machine_test.provider_redraw_blobs'),
    ('provider_refused_redraw', 'machine_test.provider_refused_redraw'),
    ('cortex_lifecycle_revision_checkpoint', 'public.cortex_lifecycle_revision_checkpoint'),
    ('cortex_lifecycle_stale_writes', 'public.cortex_lifecycle_stale_writes')
  ) AS inputs(alias, relation_name) LOOP
    IF to_regclass(binding.relation_name) IS NOT NULL THEN
      name := binding.alias;
      EXECUTE format(
        'SELECT coalesce(jsonb_agg(value ORDER BY value::text), ''[]''::jsonb)::text
           FROM (SELECT to_jsonb(t) || CASE WHEN to_jsonb(t) ? ''txid''
                 THEN jsonb_build_object(''txid'', array_position($1, (to_jsonb(t)->>''txid'')::bigint)::text) ELSE ''{}''::jsonb END AS value
                   FROM %s t) rows', to_regclass(binding.relation_name)
      ) INTO payload USING revisions;
      RETURN NEXT;
    END IF;
  END LOOP;
END $$;
`;

export const oracleInputProjections = [
  {
    name: "cortex_trace",
    sql:
      "SELECT state,key,index,target,row_key,relation::regclass='public.deck_progress'::regclass AS deck_progress FROM machine_test.cortex_trace ORDER BY id",
  },
  ...["deck_translation", "card_translation"].map((name) => ({
    name,
    sql:
      `SELECT (to_jsonb(t) - 'created_at' - 'updated_at' - 'ordinal' - 'txid' - 'transaction_id')::text AS row FROM public.${name} t ORDER BY id`,
  })),
  {
    name: "art_detail_codes",
    sql:
      "SELECT id, set_id, status, CASE WHEN pg_input_is_valid(detail, 'jsonb') THEN detail::jsonb->>'code' ELSE NULL END AS code FROM card_art ORDER BY id",
  },
  {
    name: "oracle_relations",
    sql:
      "SELECT name,payload FROM machine_test.oracle_relations() ORDER BY name",
  },
];
