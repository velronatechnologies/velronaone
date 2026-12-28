-- Extend the existing tenant-scoped supplier and purchase records in place.
-- All additions are nullable/defaulted so existing rows remain valid.
ALTER TABLE core.parties
  ADD COLUMN IF NOT EXISTS contact_person text,
  ADD COLUMN IF NOT EXISTS notes text;

ALTER TABLE finance.purchases
  ADD COLUMN IF NOT EXISTS supplier_invoice_number text,
  ADD COLUMN IF NOT EXISTS due_date date,
  ADD COLUMN IF NOT EXISTS confirmed_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz;

UPDATE finance.purchases SET due_date=purchase_date WHERE due_date IS NULL;
UPDATE finance.purchases SET confirmed_at=created_at WHERE status='posted' AND confirmed_at IS NULL;
ALTER TABLE finance.purchases ALTER COLUMN due_date SET DEFAULT current_date;
ALTER TABLE finance.purchases ALTER COLUMN due_date SET NOT NULL;
ALTER TABLE finance.purchases DROP CONSTRAINT IF EXISTS purchases_status_check;
ALTER TABLE finance.purchases ADD CONSTRAINT purchases_status_check
  CHECK (status IN ('draft','confirmed','cancelled','posted','void'));

ALTER TABLE finance.purchase_lines
  ADD COLUMN IF NOT EXISTS discount_minor bigint NOT NULL DEFAULT 0 CHECK (discount_minor >= 0);

ALTER TABLE finance.supplier_payments
  ADD COLUMN IF NOT EXISTS notes text;
ALTER TABLE finance.supplier_payments DROP CONSTRAINT IF EXISTS supplier_payments_payment_mode_check;
ALTER TABLE finance.supplier_payments ADD CONSTRAINT supplier_payments_payment_mode_check
  CHECK (payment_mode IN ('cash','upi','bank_transfer','cheque'));

CREATE TABLE IF NOT EXISTS finance.supplier_payment_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  supplier_id uuid NOT NULL,
  payment_id uuid NOT NULL,
  purchase_id uuid NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id,id),
  UNIQUE (organization_id,payment_id,purchase_id),
  FOREIGN KEY (organization_id,supplier_id) REFERENCES core.parties(organization_id,id),
  FOREIGN KEY (organization_id,payment_id) REFERENCES finance.supplier_payments(organization_id,id),
  FOREIGN KEY (organization_id,purchase_id) REFERENCES finance.purchases(organization_id,id)
);
CREATE INDEX IF NOT EXISTS supplier_payment_allocations_purchase_idx
  ON finance.supplier_payment_allocations(organization_id,purchase_id);

CREATE TABLE IF NOT EXISTS finance.purchase_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  purchase_id uuid NOT NULL,
  revision_number integer NOT NULL CHECK (revision_number > 0),
  snapshot jsonb NOT NULL,
  changed_by uuid REFERENCES core.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id,purchase_id,revision_number),
  FOREIGN KEY (organization_id,purchase_id) REFERENCES finance.purchases(organization_id,id)
);
CREATE INDEX IF NOT EXISTS purchase_revisions_purchase_idx
  ON finance.purchase_revisions(organization_id,purchase_id,revision_number DESC);

CREATE TABLE IF NOT EXISTS inventory.product_cost_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  product_id uuid NOT NULL,
  purchase_id uuid,
  previous_cost_minor bigint NOT NULL CHECK (previous_cost_minor >= 0),
  new_cost_minor bigint NOT NULL CHECK (new_cost_minor >= 0),
  quantity_delta integer NOT NULL,
  reason text NOT NULL,
  created_by uuid REFERENCES core.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id,product_id) REFERENCES inventory.products(organization_id,id),
  FOREIGN KEY (organization_id,purchase_id) REFERENCES finance.purchases(organization_id,id)
);
CREATE INDEX IF NOT EXISTS product_cost_history_product_idx
  ON inventory.product_cost_history(organization_id,product_id,created_at DESC);

ALTER TABLE inventory.stock_movements DROP CONSTRAINT IF EXISTS stock_movements_movement_type_check;
ALTER TABLE inventory.stock_movements ADD CONSTRAINT stock_movements_movement_type_check
  CHECK (movement_type IN ('opening','purchase','purchase_edit_adjustment','purchase_cancel_reversal',
    'stock_in','sale','invoice_cancel_reversal','invoice_edit_adjustment','damage','correction',
    'manual_adjustment','return','received','removed','purchase_reversal',
    'transfer_dispatch','transfer_receive','transfer_cancel'));

CREATE INDEX IF NOT EXISTS purchases_org_date_status_idx
  ON finance.purchases(organization_id,purchase_date DESC,status);
CREATE INDEX IF NOT EXISTS parties_vendor_search_idx
  ON core.parties(organization_id,lower(name)) WHERE kind='vendor';
