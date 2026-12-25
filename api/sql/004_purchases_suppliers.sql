-- Vendors already live in the tenant-scoped core.parties master. Add opening
-- balances there instead of creating a competing supplier directory.
ALTER TABLE core.parties
  ADD COLUMN IF NOT EXISTS opening_balance_minor bigint NOT NULL DEFAULT 0;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='core.parties'::regclass AND conname='parties_opening_balance_check') THEN
    ALTER TABLE core.parties ADD CONSTRAINT parties_opening_balance_check CHECK (opening_balance_minor >= 0);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS finance.purchases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  supplier_id uuid NOT NULL,
  number text NOT NULL,
  status text NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','void')),
  currency char(3) NOT NULL DEFAULT 'INR',
  purchase_date date NOT NULL DEFAULT current_date,
  subtotal_minor bigint NOT NULL CHECK (subtotal_minor >= 0),
  discount_minor bigint NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  taxable_minor bigint NOT NULL CHECK (taxable_minor >= 0),
  cgst_minor bigint NOT NULL DEFAULT 0 CHECK (cgst_minor >= 0),
  sgst_minor bigint NOT NULL DEFAULT 0 CHECK (sgst_minor >= 0),
  igst_minor bigint NOT NULL DEFAULT 0 CHECK (igst_minor >= 0),
  round_off_minor integer NOT NULL DEFAULT 0,
  total_minor bigint NOT NULL CHECK (total_minor >= 0),
  supply_type text NOT NULL CHECK (supply_type IN ('intra_state','inter_state')),
  created_by uuid REFERENCES core.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id,number),
  UNIQUE (organization_id,id),
  FOREIGN KEY (organization_id,supplier_id) REFERENCES core.parties(organization_id,id)
);
CREATE INDEX IF NOT EXISTS purchases_supplier_date_idx ON finance.purchases(organization_id,supplier_id,purchase_date DESC);

CREATE TABLE IF NOT EXISTS finance.purchase_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  purchase_id uuid NOT NULL,
  product_id uuid NOT NULL,
  description text NOT NULL,
  hsn_code text,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price_minor bigint NOT NULL CHECK (unit_price_minor >= 0),
  gst_rate_bps integer NOT NULL DEFAULT 0 CHECK (gst_rate_bps BETWEEN 0 AND 10000),
  taxable_minor bigint NOT NULL CHECK (taxable_minor >= 0),
  cgst_minor bigint NOT NULL DEFAULT 0 CHECK (cgst_minor >= 0),
  sgst_minor bigint NOT NULL DEFAULT 0 CHECK (sgst_minor >= 0),
  igst_minor bigint NOT NULL DEFAULT 0 CHECK (igst_minor >= 0),
  line_total_minor bigint NOT NULL CHECK (line_total_minor >= 0),
  FOREIGN KEY (organization_id,purchase_id) REFERENCES finance.purchases(organization_id,id),
  FOREIGN KEY (organization_id,product_id) REFERENCES inventory.products(organization_id,id)
);
CREATE INDEX IF NOT EXISTS purchase_lines_product_idx ON finance.purchase_lines(organization_id,product_id,purchase_id);

CREATE TABLE IF NOT EXISTS finance.supplier_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  supplier_id uuid NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  payment_mode text NOT NULL CHECK (payment_mode IN ('cash','upi','bank_transfer')),
  reference text NOT NULL,
  paid_at date NOT NULL DEFAULT current_date,
  created_by uuid REFERENCES core.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id,id),
  FOREIGN KEY (organization_id,supplier_id) REFERENCES core.parties(organization_id,id)
);
CREATE INDEX IF NOT EXISTS supplier_payments_party_date_idx ON finance.supplier_payments(organization_id,supplier_id,paid_at DESC);
