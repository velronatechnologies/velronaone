CREATE TABLE IF NOT EXISTS core.import_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  import_type text NOT NULL CHECK (import_type IN ('products','customers','suppliers')),
  file_name text NOT NULL,
  duplicate_mode text NOT NULL DEFAULT 'skip' CHECK (duplicate_mode IN ('skip','update','fail')),
  total_rows integer NOT NULL CHECK (total_rows >= 0),
  success_count integer NOT NULL DEFAULT 0 CHECK (success_count >= 0),
  skipped_count integer NOT NULL DEFAULT 0 CHECK (skipped_count >= 0),
  error_count integer NOT NULL DEFAULT 0 CHECK (error_count >= 0),
  errors jsonb NOT NULL DEFAULT '[]'::jsonb,
  imported_by uuid REFERENCES core.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id,id)
);
CREATE INDEX IF NOT EXISTS import_batches_org_created_idx ON core.import_batches(organization_id,created_at DESC);
