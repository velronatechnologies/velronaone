-- POS and barcode support extend the existing products and invoice records.
-- No existing invoices, movements, or products are removed.
ALTER TABLE inventory.products ADD COLUMN IF NOT EXISTS barcode text;
UPDATE inventory.products
SET barcode='V1'||upper(replace(id::text,'-',''))
WHERE barcode IS NULL OR btrim(barcode)='';
CREATE OR REPLACE FUNCTION inventory.assign_product_barcode()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.barcode IS NULL OR btrim(NEW.barcode)='' THEN
    NEW.barcode := 'V1'||upper(replace(COALESCE(NEW.id,gen_random_uuid())::text,'-',''));
  ELSE
    NEW.barcode := btrim(NEW.barcode);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS products_assign_barcode ON inventory.products;
CREATE TRIGGER products_assign_barcode
BEFORE INSERT ON inventory.products FOR EACH ROW EXECUTE FUNCTION inventory.assign_product_barcode();
ALTER TABLE inventory.products ALTER COLUMN barcode SET NOT NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory.products'::regclass AND conname='products_barcode_not_blank') THEN
    ALTER TABLE inventory.products ADD CONSTRAINT products_barcode_not_blank CHECK (barcode IS NULL OR (length(barcode) BETWEEN 1 AND 80 AND barcode=btrim(barcode)));
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS inventory_products_org_barcode_idx
  ON inventory.products(organization_id,upper(barcode)) WHERE barcode IS NOT NULL;

ALTER TABLE core.parties ADD COLUMN IF NOT EXISTS is_pos_walkin boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX IF NOT EXISTS parties_one_pos_walkin_per_org_idx
  ON core.parties(organization_id) WHERE is_pos_walkin;

ALTER TABLE core.organizations ADD COLUMN IF NOT EXISTS pos_discount_limit_bps integer NOT NULL DEFAULT 500;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='core.organizations'::regclass AND conname='organizations_pos_discount_limit_check') THEN
    ALTER TABLE core.organizations ADD CONSTRAINT organizations_pos_discount_limit_check CHECK (pos_discount_limit_bps BETWEEN 0 AND 10000);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS finance.pos_bills (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  idempotency_key text NOT NULL,
  cashier_user_id uuid NOT NULL REFERENCES core.users(id),
  counter_id text NOT NULL DEFAULT 'main',
  customer_id uuid,
  walk_in_name text,
  cart jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','held','completed','cancelled')),
  invoice_id uuid,
  cash_tendered_minor bigint NOT NULL DEFAULT 0 CHECK (cash_tendered_minor>=0),
  change_minor bigint NOT NULL DEFAULT 0 CHECK (change_minor>=0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  UNIQUE (organization_id,id),
  UNIQUE (organization_id,idempotency_key),
  FOREIGN KEY (organization_id,customer_id) REFERENCES core.parties(organization_id,id),
  FOREIGN KEY (organization_id,invoice_id) REFERENCES finance.invoices(organization_id,id)
);
CREATE INDEX IF NOT EXISTS pos_bills_org_status_date_idx ON finance.pos_bills(organization_id,status,created_at DESC);
CREATE INDEX IF NOT EXISTS pos_bills_org_cashier_date_idx ON finance.pos_bills(organization_id,cashier_user_id,created_at DESC);

CREATE TABLE IF NOT EXISTS finance.pos_invoice_number_sequences (
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  sequence_year integer NOT NULL,
  next_number bigint NOT NULL CHECK(next_number>0),
  PRIMARY KEY (organization_id,sequence_year)
);
