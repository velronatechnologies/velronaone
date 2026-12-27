-- Pilot essentials: auth recovery/verification, demo request inbox and
-- reversible sample-data ownership. Existing users remain verified and active.
ALTER TABLE core.users
  ADD COLUMN IF NOT EXISTS email_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS session_version integer NOT NULL DEFAULT 0;
UPDATE core.users SET email_verified_at=created_at WHERE email_verified_at IS NULL;

CREATE TABLE IF NOT EXISTS core.password_reset_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES core.users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS password_reset_tokens_user_created_idx
  ON core.password_reset_tokens(user_id,created_at DESC);

CREATE TABLE IF NOT EXISTS core.email_verification_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES core.users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS email_verification_tokens_user_created_idx
  ON core.email_verification_tokens(user_id,created_at DESC);

CREATE TABLE IF NOT EXISTS core.sample_data_records (
  organization_id uuid NOT NULL REFERENCES core.organizations(id) ON DELETE CASCADE,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id,entity_type,entity_id)
);
CREATE INDEX IF NOT EXISTS sample_data_records_org_type_idx
  ON core.sample_data_records(organization_id,entity_type);

CREATE OR REPLACE FUNCTION core.unmark_edited_sample_record()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE row_data jsonb;
BEGIN
  row_data := CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  DELETE FROM core.sample_data_records
  WHERE organization_id=(row_data->>'organization_id')::uuid
    AND entity_id=(row_data->>'id')::uuid
    AND entity_type=TG_ARGV[0];
  IF TG_OP='DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS sample_products_mark_real ON inventory.products;
CREATE TRIGGER sample_products_mark_real AFTER UPDATE OR DELETE ON inventory.products
  FOR EACH ROW EXECUTE FUNCTION core.unmark_edited_sample_record('product');
DROP TRIGGER IF EXISTS sample_parties_mark_real ON core.parties;
CREATE TRIGGER sample_parties_mark_real AFTER UPDATE OR DELETE ON core.parties
  FOR EACH ROW EXECUTE FUNCTION core.unmark_edited_sample_record('party');
DROP TRIGGER IF EXISTS sample_invoices_mark_real ON finance.invoices;
CREATE TRIGGER sample_invoices_mark_real AFTER UPDATE OR DELETE ON finance.invoices
  FOR EACH ROW EXECUTE FUNCTION core.unmark_edited_sample_record('invoice');
DROP TRIGGER IF EXISTS sample_purchases_mark_real ON finance.purchases;
CREATE TRIGGER sample_purchases_mark_real AFTER UPDATE OR DELETE ON finance.purchases
  FOR EACH ROW EXECUTE FUNCTION core.unmark_edited_sample_record('purchase');
DROP TRIGGER IF EXISTS sample_payments_mark_real ON finance.payments;
CREATE TRIGGER sample_payments_mark_real AFTER UPDATE OR DELETE ON finance.payments
  FOR EACH ROW EXECUTE FUNCTION core.unmark_edited_sample_record('payment');
DROP TRIGGER IF EXISTS sample_expenses_mark_real ON finance.expenses;
CREATE TRIGGER sample_expenses_mark_real AFTER UPDATE OR DELETE ON finance.expenses
  FOR EACH ROW EXECUTE FUNCTION core.unmark_edited_sample_record('expense');

CREATE TABLE IF NOT EXISTS core.demo_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  email text NOT NULL,
  company text NOT NULL,
  phone text,
  message text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS demo_requests_created_idx ON core.demo_requests(created_at DESC);
