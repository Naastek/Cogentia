// Additive only: old inline sources remain readable and are never backfilled here.
export const outboundSourceStorageSchemaSql = [
    // Normalize numeric display scale before hashing JSONB comparison semantics.
    // This is not an encoded-source decoder; it handles arbitrary legacy JSONB.
    `CREATE OR REPLACE FUNCTION cogentia_source_semantic_json(input_value JSONB) RETURNS JSONB
      LANGUAGE plpgsql IMMUTABLE STRICT PARALLEL SAFE AS $$
      DECLARE result JSONB;
      BEGIN
        CASE jsonb_typeof(input_value)
          WHEN 'object' THEN
            SELECT COALESCE(jsonb_object_agg(entry.key, cogentia_source_semantic_json(entry.value)), '{}'::jsonb)
              INTO result FROM jsonb_each(input_value) entry;
          WHEN 'array' THEN
            SELECT COALESCE(jsonb_agg(cogentia_source_semantic_json(entry.value) ORDER BY entry.ordinality), '[]'::jsonb)
              INTO result FROM jsonb_array_elements(input_value) WITH ORDINALITY entry(value, ordinality);
          WHEN 'number' THEN result := to_jsonb(trim_scale((input_value #>> '{}')::numeric));
          ELSE result := input_value;
        END CASE;
        RETURN result;
      END $$`,
    `CREATE TABLE IF NOT EXISTS warehouse_outbound_source_artifacts (
      id TEXT PRIMARY KEY CHECK (id ~ '^[a-f0-9]{64}$'),
      warehouse_id TEXT NOT NULL REFERENCES warehouses(id) ON DELETE RESTRICT,
      version INTEGER NOT NULL CHECK (version = 1),
      context_json JSONB NOT NULL CHECK (jsonb_typeof(context_json) = 'object'),
      dictionary_json JSONB NOT NULL CHECK (jsonb_typeof(dictionary_json) = 'object'),
      dictionary_hash TEXT NOT NULL CHECK (dictionary_hash ~ '^[a-f0-9]{64}$'),
      manifest_hash TEXT NOT NULL CHECK (manifest_hash ~ '^[a-f0-9]{64}$'),
      row_count INTEGER NOT NULL CHECK (row_count > 0),
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`,
    `CREATE TABLE IF NOT EXISTS warehouse_outbound_source_rows (
      artifact_id TEXT NOT NULL REFERENCES warehouse_outbound_source_artifacts(id) ON DELETE RESTRICT,
      source_index INTEGER NOT NULL CHECK (source_index > 0),
      row_hash TEXT NOT NULL CHECK (row_hash ~ '^[a-f0-9]{64}$'),
      source_hash TEXT NOT NULL CHECK (source_hash ~ '^[a-f0-9]{64}$'),
      encoded_json JSONB NOT NULL CHECK (jsonb_typeof(encoded_json) = 'object'),
      semantic_comparison_hash TEXT NOT NULL CHECK (semantic_comparison_hash ~ '^[a-f0-9]{64}$'),
      PRIMARY KEY (artifact_id, source_index)
    )`,
    `CREATE OR REPLACE FUNCTION cogentia_outbound_source_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'OUTBOUND_SOURCE_IMMUTABLE' USING ERRCODE = '23514'; END $$`,
    // One integrity aggregate at commit, rather than one large JSONB lookup per inserted row.
    `CREATE OR REPLACE FUNCTION cogentia_outbound_source_complete() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE actual_count BIGINT; actual_hash TEXT;
      BEGIN
        SELECT COUNT(*), encode(sha256(convert_to(E'cogentia-source-manifest-v1\\n' ||
          ('{' || COALESCE(string_agg(to_json(source_index::text)::text || ':[' ||
            to_json(row_hash)::text || ',' || to_json(source_hash)::text || ']', ','
            ORDER BY source_index::text COLLATE "C"), '') || '}'), 'UTF8')), 'hex')
          INTO actual_count, actual_hash FROM warehouse_outbound_source_rows WHERE artifact_id = NEW.id;
        IF actual_count <> NEW.row_count
        THEN RAISE EXCEPTION 'OUTBOUND_SOURCE_INCOMPLETE' USING ERRCODE = '23514'; END IF;
        IF actual_hash IS DISTINCT FROM NEW.manifest_hash
        THEN RAISE EXCEPTION 'OUTBOUND_SOURCE_MANIFEST_INVALID' USING ERRCODE = '23514'; END IF;
        RETURN NEW;
      END $$`,
    // An already committed artifact has exactly row_count rows, all immutable.
    // Therefore any later extra row is rejected. Transition tables check once per
    // INSERT statement (including bulk writes), not once per row. New artifacts
    // additionally receive the complete deferred hash check above.
    `CREATE OR REPLACE FUNCTION cogentia_outbound_source_capacity() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF EXISTS (SELECT 1 FROM warehouse_outbound_source_rows source
          JOIN (SELECT DISTINCT artifact_id FROM inserted_sources) inserted ON inserted.artifact_id = source.artifact_id
          JOIN warehouse_outbound_source_artifacts artifact ON artifact.id = source.artifact_id
          GROUP BY artifact.id, artifact.row_count HAVING COUNT(*) > artifact.row_count)
        THEN RAISE EXCEPTION 'OUTBOUND_SOURCE_IMMUTABLE' USING ERRCODE = '23514'; END IF;
        RETURN NULL;
      END $$`,
    `ALTER TABLE warehouse_outbound_import_rows ADD COLUMN IF NOT EXISTS source_artifact_id TEXT`,
    `ALTER TABLE warehouse_outbound_import_rows ADD COLUMN IF NOT EXISTS source_artifact_index INTEGER`,
    `ALTER TABLE warehouse_outbound_lines ADD COLUMN IF NOT EXISTS source_artifact_id TEXT`,
    `ALTER TABLE warehouse_outbound_lines ADD COLUMN IF NOT EXISTS source_artifact_index INTEGER`,
    `CREATE OR REPLACE FUNCTION cogentia_outbound_source_reference_guard() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE doc JSONB; ref JSONB; warehouse TEXT; requested_artifact TEXT; requested_source_index INTEGER; key_count INTEGER;
      BEGIN
        IF TG_TABLE_NAME = 'warehouse_outbound_import_rows' THEN
          doc := NEW.source_json::jsonb;
          IF NOT (doc ? 'sourceStorage') THEN NEW.source_artifact_id := NULL; NEW.source_artifact_index := NULL; RETURN NEW; END IF;
          SELECT COUNT(*) INTO key_count FROM jsonb_object_keys(doc);
          IF key_count <> 1 THEN RAISE EXCEPTION 'OUTBOUND_SOURCE_REFERENCE_INVALID' USING ERRCODE = '23514'; END IF;
          ref := doc -> 'sourceStorage';
          SELECT warehouse_id INTO warehouse FROM warehouse_outbound_import_batches WHERE id = NEW.batch_id FOR SHARE;
        ELSE
          doc := NEW.data_json::jsonb;
          IF NOT (doc ? 'sourceReference') THEN NEW.source_artifact_id := NULL; NEW.source_artifact_index := NULL; RETURN NEW; END IF;
          ref := doc -> 'sourceReference'; warehouse := NEW.warehouse_id;
        END IF;
        IF jsonb_typeof(ref) IS DISTINCT FROM 'object'
          OR ref -> 'version' IS DISTINCT FROM '1'::jsonb
          OR jsonb_typeof(ref -> 'artifactId') IS DISTINCT FROM 'string'
          OR jsonb_typeof(ref -> 'sourceIndex') IS DISTINCT FROM 'number'
          OR jsonb_typeof(ref -> 'sourceHash') IS DISTINCT FROM 'string'
          OR jsonb_typeof(ref -> 'rowHash') IS DISTINCT FROM 'string'
          OR COALESCE(ref ->> 'artifactId', '') !~ '^[a-f0-9]{64}$'
          OR COALESCE(ref ->> 'sourceIndex', '') !~ '^[1-9][0-9]*$'
          OR COALESCE(ref ->> 'sourceHash', '') !~ '^[a-f0-9]{64}$'
          OR COALESCE(ref ->> 'rowHash', '') !~ '^[a-f0-9]{64}$'
        THEN RAISE EXCEPTION 'OUTBOUND_SOURCE_REFERENCE_INVALID' USING ERRCODE = '23514'; END IF;
        SELECT COUNT(*) INTO key_count FROM jsonb_object_keys(ref);
        IF key_count <> 5 OR (ref ->> 'sourceIndex')::numeric > 2147483647
        THEN RAISE EXCEPTION 'OUTBOUND_SOURCE_REFERENCE_INVALID' USING ERRCODE = '23514'; END IF;
        requested_artifact := ref ->> 'artifactId'; requested_source_index := (ref ->> 'sourceIndex')::integer;
        IF TG_TABLE_NAME = 'warehouse_outbound_import_rows' THEN
          IF requested_source_index <> NEW.row_no THEN RAISE EXCEPTION 'OUTBOUND_SOURCE_REFERENCE_INVALID' USING ERRCODE = '23514'; END IF;
        ELSE
          IF doc -> 'sourceHash' IS DISTINCT FROM ref -> 'sourceHash'
            OR doc ? 'sourceValues'
          THEN RAISE EXCEPTION 'OUTBOUND_SOURCE_REFERENCE_INVALID' USING ERRCODE = '23514'; END IF;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM warehouse_outbound_source_rows source
          JOIN warehouse_outbound_source_artifacts parent ON parent.id = source.artifact_id
          WHERE source.artifact_id = requested_artifact AND source.source_index = requested_source_index
            AND parent.warehouse_id = warehouse AND parent.version = 1
            AND source.row_hash = ref ->> 'rowHash' AND source.source_hash = ref ->> 'sourceHash')
        THEN RAISE EXCEPTION 'OUTBOUND_SOURCE_REFERENCE_INVALID' USING ERRCODE = '23514'; END IF;
        NEW.source_artifact_id := requested_artifact; NEW.source_artifact_index := requested_source_index;
        RETURN NEW;
      END $$`,
    // Batch warehouse is part of every import-row reference identity. Locking the batch
    // during reference insertion serializes this guard with concurrent reassignment.
    `CREATE OR REPLACE FUNCTION cogentia_outbound_source_batch_guard() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.warehouse_id IS DISTINCT FROM OLD.warehouse_id AND EXISTS (
          SELECT 1 FROM warehouse_outbound_import_rows WHERE batch_id = OLD.id AND source_artifact_id IS NOT NULL)
        THEN RAISE EXCEPTION 'OUTBOUND_SOURCE_WAREHOUSE_IMMUTABLE' USING ERRCODE = '23514'; END IF;
        RETURN NEW;
      END $$`,
    `DO $$ BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'warehouse_outbound_source_artifacts'::regclass AND tgname = 'outbound_source_artifacts_immutable') THEN
        CREATE TRIGGER outbound_source_artifacts_immutable BEFORE UPDATE OR DELETE ON warehouse_outbound_source_artifacts
          FOR EACH ROW EXECUTE FUNCTION cogentia_outbound_source_immutable();
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'warehouse_outbound_source_rows'::regclass AND tgname = 'outbound_source_rows_immutable') THEN
        CREATE TRIGGER outbound_source_rows_immutable BEFORE UPDATE OR DELETE ON warehouse_outbound_source_rows
          FOR EACH ROW EXECUTE FUNCTION cogentia_outbound_source_immutable();
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'warehouse_outbound_source_rows'::regclass AND tgname = 'outbound_source_rows_capacity') THEN
        CREATE TRIGGER outbound_source_rows_capacity AFTER INSERT ON warehouse_outbound_source_rows
          REFERENCING NEW TABLE AS inserted_sources FOR EACH STATEMENT EXECUTE FUNCTION cogentia_outbound_source_capacity();
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'warehouse_outbound_source_artifacts'::regclass AND tgname = 'outbound_source_artifacts_complete') THEN
        CREATE CONSTRAINT TRIGGER outbound_source_artifacts_complete AFTER INSERT ON warehouse_outbound_source_artifacts
          DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cogentia_outbound_source_complete();
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'warehouse_outbound_import_rows'::regclass AND tgname = 'outbound_import_source_reference') THEN
        CREATE TRIGGER outbound_import_source_reference BEFORE INSERT OR UPDATE ON warehouse_outbound_import_rows
          FOR EACH ROW EXECUTE FUNCTION cogentia_outbound_source_reference_guard();
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'warehouse_outbound_lines'::regclass AND tgname = 'outbound_line_source_reference') THEN
        CREATE TRIGGER outbound_line_source_reference BEFORE INSERT OR UPDATE ON warehouse_outbound_lines
          FOR EACH ROW EXECUTE FUNCTION cogentia_outbound_source_reference_guard();
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'warehouse_outbound_import_batches'::regclass AND tgname = 'outbound_batch_source_warehouse') THEN
        CREATE TRIGGER outbound_batch_source_warehouse BEFORE UPDATE OF warehouse_id ON warehouse_outbound_import_batches
          FOR EACH ROW EXECUTE FUNCTION cogentia_outbound_source_batch_guard();
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'warehouse_outbound_import_rows'::regclass AND conname = 'outbound_import_source_fk') THEN
        ALTER TABLE warehouse_outbound_import_rows ADD CONSTRAINT outbound_import_source_fk
          FOREIGN KEY (source_artifact_id, source_artifact_index) REFERENCES warehouse_outbound_source_rows(artifact_id, source_index) MATCH FULL ON DELETE RESTRICT;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'warehouse_outbound_lines'::regclass AND conname = 'outbound_line_source_fk') THEN
        ALTER TABLE warehouse_outbound_lines ADD CONSTRAINT outbound_line_source_fk
          FOREIGN KEY (source_artifact_id, source_artifact_index) REFERENCES warehouse_outbound_source_rows(artifact_id, source_index) MATCH FULL ON DELETE RESTRICT;
      END IF;
    END $$`,
    `CREATE INDEX IF NOT EXISTS idx_outbound_import_source_artifact ON warehouse_outbound_import_rows(source_artifact_id, source_artifact_index) WHERE source_artifact_id IS NOT NULL`,
    `CREATE INDEX IF NOT EXISTS idx_outbound_line_source_artifact ON warehouse_outbound_lines(source_artifact_id, source_artifact_index) WHERE source_artifact_id IS NOT NULL`
];
