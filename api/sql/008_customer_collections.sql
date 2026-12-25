ALTER TABLE core.parties ADD COLUMN IF NOT EXISTS credit_days smallint NOT NULL DEFAULT 0;
ALTER TABLE core.parties ADD COLUMN IF NOT EXISTS credit_limit_minor bigint NOT NULL DEFAULT 0;
ALTER TABLE core.organizations ADD COLUMN IF NOT EXISTS block_credit_over_limit boolean NOT NULL DEFAULT false;
ALTER TABLE finance.customer_receipts ADD COLUMN IF NOT EXISTS notes text;
ALTER TABLE finance.customer_receipts ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='finance.customer_receipts'::regclass AND conname='customer_receipts_payment_mode_check') THEN
    ALTER TABLE finance.customer_receipts DROP CONSTRAINT customer_receipts_payment_mode_check;
  END IF;
  ALTER TABLE finance.customer_receipts ADD CONSTRAINT customer_receipts_payment_mode_check CHECK (payment_mode IN ('cash','upi','bank_transfer','cheque','card','other'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='finance.payments'::regclass AND conname='payments_payment_mode_check') THEN
    ALTER TABLE finance.payments DROP CONSTRAINT payments_payment_mode_check;
  END IF;
  ALTER TABLE finance.payments ADD CONSTRAINT payments_payment_mode_check CHECK (payment_mode IN ('cash','upi','bank_transfer','cheque','card','other'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS finance.payment_reminder_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  customer_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  share_url text NOT NULL,
  message text NOT NULL,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id,customer_id) REFERENCES core.parties(organization_id,id),
  FOREIGN KEY (organization_id,invoice_id) REFERENCES finance.invoices(organization_id,id)
);
CREATE INDEX IF NOT EXISTS payment_reminder_customer_idx ON finance.payment_reminder_log(organization_id,customer_id,created_at DESC);
CREATE INDEX IF NOT EXISTS payment_reminder_invoice_idx ON finance.payment_reminder_log(organization_id,invoice_id,created_at DESC);
