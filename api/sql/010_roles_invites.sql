-- Expand workspace role and access controls without deleting existing memberships.
ALTER TABLE core.memberships DROP CONSTRAINT IF EXISTS memberships_role_check;
UPDATE core.memberships SET role='manager' WHERE role='member';
ALTER TABLE core.memberships ADD CONSTRAINT memberships_role_check
  CHECK (role IN ('owner','admin','manager','cashier','inventory_staff','accountant','viewer'));
ALTER TABLE core.memberships ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;
CREATE TABLE IF NOT EXISTS core.schema_migration_flags (migration_key text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now());
-- Apply the initial least-privilege normalization once; later deployments preserve explicit grants.
WITH first_run AS (
  INSERT INTO core.schema_migration_flags(migration_key) VALUES ('010_roles_invites')
  ON CONFLICT DO NOTHING RETURNING migration_key
)
UPDATE core.memberships SET
  can_view_cost=(role IN ('owner','admin')),
  can_delete_invoices=(role IN ('owner','admin'))
WHERE EXISTS (SELECT 1 FROM first_run);
ALTER TABLE core.users ADD COLUMN IF NOT EXISTS phone_e164 text;

CREATE TABLE IF NOT EXISTS core.workspace_invites (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  email text,
  phone_e164 text,
  role text NOT NULL CHECK (role IN ('admin','manager','cashier','inventory_staff','accountant','viewer')),
  token_hash text NOT NULL UNIQUE,
  invited_by uuid NOT NULL REFERENCES core.users(id),
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  accepted_by uuid REFERENCES core.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (email IS NOT NULL OR phone_e164 IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS workspace_invites_org_created_idx ON core.workspace_invites(organization_id,created_at DESC);

CREATE OR REPLACE FUNCTION core.reject_audit_log_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Audit log entries are append-only';
END;
$$;
DROP TRIGGER IF EXISTS audit_log_append_only ON core.audit_log;
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON core.audit_log
FOR EACH ROW EXECUTE FUNCTION core.reject_audit_log_mutation();
