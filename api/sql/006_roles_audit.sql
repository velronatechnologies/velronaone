-- Expand workspace membership roles without dropping any existing membership.
ALTER TABLE core.memberships DROP CONSTRAINT IF EXISTS memberships_role_check;
ALTER TABLE core.memberships ADD CONSTRAINT memberships_role_check
  -- Migrations are replayed on deploy. Keep this earlier migration compatible
  -- with roles introduced by later migrations and already present in live data.
  CHECK (role IN ('owner','admin','manager','cashier','member','inventory_staff','accountant','viewer'));
UPDATE core.memberships SET role='cashier' WHERE role='member';
ALTER TABLE core.memberships ADD COLUMN IF NOT EXISTS can_view_cost boolean;
ALTER TABLE core.memberships ADD COLUMN IF NOT EXISTS can_delete_invoices boolean;
UPDATE core.memberships SET
  can_view_cost=COALESCE(can_view_cost,role IN ('owner','admin','manager')),
  can_delete_invoices=COALESCE(can_delete_invoices,role IN ('owner','admin','manager'));
ALTER TABLE core.memberships ALTER COLUMN can_view_cost SET DEFAULT false;
ALTER TABLE core.memberships ALTER COLUMN can_delete_invoices SET DEFAULT false;
ALTER TABLE core.memberships ALTER COLUMN can_view_cost SET NOT NULL;
ALTER TABLE core.memberships ALTER COLUMN can_delete_invoices SET NOT NULL;

CREATE TABLE IF NOT EXISTS core.audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  actor_user_id uuid REFERENCES core.users(id) ON DELETE SET NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_log_org_created_idx ON core.audit_log(organization_id,created_at DESC);
