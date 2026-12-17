-- Use UUID primary keys on the two tables that still had serial ids.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['request_logs', '_migrations'] LOOP
    IF (SELECT atttypid <> 'uuid'::regtype FROM pg_attribute
        WHERE attrelid = t::regclass AND attname = 'id') THEN
      EXECUTE format('ALTER TABLE %I ALTER COLUMN id DROP DEFAULT', t);
      EXECUTE format('ALTER TABLE %I ALTER COLUMN id TYPE uuid USING gen_random_uuid()', t);
      EXECUTE format('ALTER TABLE %I ALTER COLUMN id SET DEFAULT gen_random_uuid()', t);
      EXECUTE format('DROP SEQUENCE IF EXISTS %I', t || '_id_seq');
    END IF;
  END LOOP;
END $$;
