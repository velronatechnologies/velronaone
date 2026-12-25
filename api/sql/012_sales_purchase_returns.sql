-- Return documents extend the existing credit-note records and add supplier
-- debit notes without rewriting invoice, purchase, payment or stock history.
ALTER TABLE core.organizations
  ADD COLUMN IF NOT EXISTS require_return_approval boolean NOT NULL DEFAULT false;

ALTER TABLE finance.credit_notes
  ADD COLUMN IF NOT EXISTS customer_id uuid,
  ADD COLUMN IF NOT EXISTS note_type text NOT NULL DEFAULT 'adjustment',
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'issued',
  ADD COLUMN IF NOT EXISTS refunded_minor bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS return_reason text,
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES core.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_by uuid REFERENCES core.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz;
UPDATE finance.credit_notes c SET customer_id=i.customer_id FROM finance.invoices i
  WHERE i.organization_id=c.organization_id AND i.id=c.invoice_id AND c.customer_id IS NULL;
ALTER TABLE finance.credit_notes ALTER COLUMN invoice_id DROP NOT NULL;
ALTER TABLE finance.credit_notes ALTER COLUMN customer_id SET NOT NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='finance.credit_notes'::regclass AND conname='credit_notes_org_id_unique') THEN
    ALTER TABLE finance.credit_notes ADD CONSTRAINT credit_notes_org_id_unique UNIQUE (organization_id,id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='finance.credit_notes'::regclass AND conname='credit_notes_org_customer_fk') THEN
    ALTER TABLE finance.credit_notes ADD CONSTRAINT credit_notes_org_customer_fk
      FOREIGN KEY (organization_id,customer_id) REFERENCES core.parties(organization_id,id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='finance.credit_notes'::regclass AND conname='credit_notes_note_type_check') THEN
    ALTER TABLE finance.credit_notes ADD CONSTRAINT credit_notes_note_type_check CHECK (note_type IN ('adjustment','sales_return'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='finance.credit_notes'::regclass AND conname='credit_notes_status_check') THEN
    ALTER TABLE finance.credit_notes ADD CONSTRAINT credit_notes_status_check CHECK (status IN ('pending_approval','issued','cancelled'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='finance.credit_notes'::regclass AND conname='credit_notes_refunded_check') THEN
    ALTER TABLE finance.credit_notes ADD CONSTRAINT credit_notes_refunded_check CHECK (refunded_minor>=0 AND refunded_minor<=total_minor);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='finance.invoice_lines'::regclass AND conname='invoice_lines_org_id_unique') THEN
    ALTER TABLE finance.invoice_lines ADD CONSTRAINT invoice_lines_org_id_unique UNIQUE (organization_id,id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='finance.purchase_lines'::regclass AND conname='purchase_lines_org_id_unique') THEN
    ALTER TABLE finance.purchase_lines ADD CONSTRAINT purchase_lines_org_id_unique UNIQUE (organization_id,id);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS finance.return_number_sequences (
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  series text NOT NULL CHECK (series IN ('CN','DN')),
  sequence_year integer NOT NULL,
  next_number bigint NOT NULL CHECK (next_number>0),
  PRIMARY KEY (organization_id,series,sequence_year)
);

CREATE TABLE IF NOT EXISTS finance.credit_note_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  credit_note_id uuid NOT NULL,
  invoice_line_id uuid,
  product_id uuid,
  description text NOT NULL,
  hsn_code text,
  quantity integer NOT NULL CHECK (quantity>0),
  item_condition text NOT NULL DEFAULT 'resaleable' CHECK (item_condition IN ('resaleable','damaged')),
  gst_rate_bps integer NOT NULL DEFAULT 0,
  cgst_rate_bps integer NOT NULL DEFAULT 0,
  sgst_rate_bps integer NOT NULL DEFAULT 0,
  igst_rate_bps integer NOT NULL DEFAULT 0,
  taxable_minor bigint NOT NULL CHECK (taxable_minor>=0),
  cgst_minor bigint NOT NULL DEFAULT 0 CHECK (cgst_minor>=0),
  sgst_minor bigint NOT NULL DEFAULT 0 CHECK (sgst_minor>=0),
  igst_minor bigint NOT NULL DEFAULT 0 CHECK (igst_minor>=0),
  total_minor bigint NOT NULL CHECK (total_minor>=0),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id,credit_note_id) REFERENCES finance.credit_notes(organization_id,id),
  FOREIGN KEY (organization_id,product_id) REFERENCES inventory.products(organization_id,id),
  FOREIGN KEY (organization_id,invoice_line_id) REFERENCES finance.invoice_lines(organization_id,id)
);
CREATE INDEX IF NOT EXISTS credit_note_lines_note_idx ON finance.credit_note_lines(organization_id,credit_note_id);
CREATE INDEX IF NOT EXISTS credit_note_lines_source_idx ON finance.credit_note_lines(organization_id,invoice_line_id);

CREATE TABLE IF NOT EXISTS finance.debit_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  purchase_id uuid NOT NULL,
  supplier_id uuid NOT NULL,
  number text NOT NULL,
  supplier_invoice_number text,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'issued' CHECK (status IN ('pending_approval','issued','cancelled')),
  taxable_minor bigint NOT NULL CHECK (taxable_minor>=0),
  cgst_minor bigint NOT NULL DEFAULT 0 CHECK (cgst_minor>=0),
  sgst_minor bigint NOT NULL DEFAULT 0 CHECK (sgst_minor>=0),
  igst_minor bigint NOT NULL DEFAULT 0 CHECK (igst_minor>=0),
  total_minor bigint NOT NULL CHECK (total_minor>0),
  refunded_minor bigint NOT NULL DEFAULT 0 CHECK (refunded_minor>=0 AND refunded_minor<=total_minor),
  created_by uuid REFERENCES core.users(id) ON DELETE SET NULL,
  approved_by uuid REFERENCES core.users(id) ON DELETE SET NULL,
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id,number),
  UNIQUE (organization_id,id),
  FOREIGN KEY (organization_id,purchase_id) REFERENCES finance.purchases(organization_id,id),
  FOREIGN KEY (organization_id,supplier_id) REFERENCES core.parties(organization_id,id)
);
CREATE INDEX IF NOT EXISTS debit_notes_org_date_idx ON finance.debit_notes(organization_id,created_at DESC,status);
CREATE INDEX IF NOT EXISTS debit_notes_purchase_idx ON finance.debit_notes(organization_id,purchase_id,status);

CREATE TABLE IF NOT EXISTS finance.debit_note_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  debit_note_id uuid NOT NULL,
  purchase_line_id uuid NOT NULL,
  product_id uuid NOT NULL,
  description text NOT NULL,
  hsn_code text,
  quantity integer NOT NULL CHECK (quantity>0),
  gst_rate_bps integer NOT NULL DEFAULT 0,
  cgst_rate_bps integer NOT NULL DEFAULT 0,
  sgst_rate_bps integer NOT NULL DEFAULT 0,
  igst_rate_bps integer NOT NULL DEFAULT 0,
  taxable_minor bigint NOT NULL CHECK (taxable_minor>=0),
  cgst_minor bigint NOT NULL DEFAULT 0 CHECK (cgst_minor>=0),
  sgst_minor bigint NOT NULL DEFAULT 0 CHECK (sgst_minor>=0),
  igst_minor bigint NOT NULL DEFAULT 0 CHECK (igst_minor>=0),
  total_minor bigint NOT NULL CHECK (total_minor>=0),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id,debit_note_id) REFERENCES finance.debit_notes(organization_id,id),
  FOREIGN KEY (organization_id,purchase_line_id) REFERENCES finance.purchase_lines(organization_id,id),
  FOREIGN KEY (organization_id,product_id) REFERENCES inventory.products(organization_id,id)
);
CREATE INDEX IF NOT EXISTS debit_note_lines_note_idx ON finance.debit_note_lines(organization_id,debit_note_id);
CREATE INDEX IF NOT EXISTS debit_note_lines_source_idx ON finance.debit_note_lines(organization_id,purchase_line_id);

CREATE TABLE IF NOT EXISTS finance.return_refunds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  document_type text NOT NULL CHECK (document_type IN ('credit_note','debit_note')),
  document_id uuid NOT NULL,
  direction text NOT NULL CHECK (direction IN ('out','in')),
  amount_minor bigint NOT NULL CHECK (amount_minor>0),
  payment_mode text NOT NULL CHECK (payment_mode IN ('cash','upi','bank_transfer','cheque','card','other')),
  reference text NOT NULL,
  paid_at date NOT NULL,
  created_by uuid REFERENCES core.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS return_refunds_org_date_idx ON finance.return_refunds(organization_id,paid_at DESC);
