CREATE TABLE IF NOT EXISTS finance.customer_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  customer_id uuid NOT NULL,
  receipt_number text NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  payment_mode text NOT NULL CHECK (payment_mode IN ('cash','upi','bank_transfer','card','other')),
  reference text NOT NULL,
  received_at date NOT NULL DEFAULT current_date,
  created_by uuid REFERENCES core.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id,id),
  UNIQUE (organization_id,receipt_number),
  FOREIGN KEY (organization_id,customer_id) REFERENCES core.parties(organization_id,id)
);
CREATE INDEX IF NOT EXISTS customer_receipts_party_date_idx ON finance.customer_receipts(organization_id,customer_id,received_at DESC);

CREATE TABLE IF NOT EXISTS finance.customer_payment_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  receipt_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id,id),
  UNIQUE (organization_id,receipt_id,invoice_id),
  FOREIGN KEY (organization_id,receipt_id) REFERENCES finance.customer_receipts(organization_id,id),
  FOREIGN KEY (organization_id,invoice_id) REFERENCES finance.invoices(organization_id,id)
);
CREATE INDEX IF NOT EXISTS customer_allocations_invoice_idx ON finance.customer_payment_allocations(organization_id,invoice_id);

ALTER TABLE finance.payments ADD COLUMN IF NOT EXISTS receipt_id uuid;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='finance.payments'::regclass AND conname='payments_receipt_fk') THEN
    ALTER TABLE finance.payments ADD CONSTRAINT payments_receipt_fk
      FOREIGN KEY (organization_id,receipt_id) REFERENCES finance.customer_receipts(organization_id,id);
  END IF;
END $$;
