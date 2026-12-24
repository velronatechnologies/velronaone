CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA IF NOT EXISTS core;
CREATE SCHEMA IF NOT EXISTS finance;
CREATE SCHEMA IF NOT EXISTS inventory;
CREATE SCHEMA IF NOT EXISTS crm;
CREATE SCHEMA IF NOT EXISTS people;
CREATE SCHEMA IF NOT EXISTS pos;
CREATE SCHEMA IF NOT EXISTS projects;
CREATE SCHEMA IF NOT EXISTS manufacturing;
CREATE SCHEMA IF NOT EXISTS analytics;

CREATE TABLE IF NOT EXISTS core.organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE core.organizations ADD COLUMN IF NOT EXISTS trade_name text;
ALTER TABLE core.organizations ADD COLUMN IF NOT EXISTS gstin text;
ALTER TABLE core.organizations ADD COLUMN IF NOT EXISTS pan text;
ALTER TABLE core.organizations ADD COLUMN IF NOT EXISTS billing_email text;
ALTER TABLE core.organizations ADD COLUMN IF NOT EXISTS phone_e164 text;
ALTER TABLE core.organizations ADD COLUMN IF NOT EXISTS address_line1 text;
ALTER TABLE core.organizations ADD COLUMN IF NOT EXISTS address_line2 text;
ALTER TABLE core.organizations ADD COLUMN IF NOT EXISTS city text;
ALTER TABLE core.organizations ADD COLUMN IF NOT EXISTS state text;
ALTER TABLE core.organizations ADD COLUMN IF NOT EXISTS postal_code text;
ALTER TABLE core.organizations ADD COLUMN IF NOT EXISTS country_code char(2) NOT NULL DEFAULT 'IN';
CREATE TABLE IF NOT EXISTS core.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS core.memberships (
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  user_id uuid NOT NULL REFERENCES core.users(id),
  role text NOT NULL CHECK (role IN ('owner', 'admin', 'member')),
  PRIMARY KEY (organization_id, user_id)
);
CREATE TABLE IF NOT EXISTS core.licenses (
  organization_id uuid PRIMARY KEY REFERENCES core.organizations(id),
  status text NOT NULL CHECK (status IN ('trial', 'active', 'suspended')),
  expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS core.parties (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  kind text NOT NULL CHECK (kind IN ('customer', 'vendor')),
  name text NOT NULL,
  email text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id)
);
ALTER TABLE core.parties ADD COLUMN IF NOT EXISTS phone_e164 text;
ALTER TABLE core.parties ADD COLUMN IF NOT EXISTS whatsapp_opt_in_at timestamptz;

CREATE TABLE IF NOT EXISTS finance.accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  code text NOT NULL,
  name text NOT NULL,
  type text NOT NULL CHECK (type IN ('asset', 'liability', 'equity', 'income', 'expense')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, code),
  UNIQUE (organization_id, id)
);
CREATE TABLE IF NOT EXISTS finance.invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  customer_id uuid NOT NULL,
  number text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'issued', 'paid')),
  currency char(3) NOT NULL,
  issued_at timestamptz,
  due_at date NOT NULL,
  total_minor bigint NOT NULL DEFAULT 0 CHECK (total_minor >= 0),
  paid_minor bigint NOT NULL DEFAULT 0 CHECK (paid_minor >= 0 AND paid_minor <= total_minor),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, number),
  UNIQUE (organization_id, id),
  FOREIGN KEY (organization_id, customer_id) REFERENCES core.parties(organization_id, id)
);
ALTER TABLE finance.invoices ADD COLUMN IF NOT EXISTS billing_period text;
ALTER TABLE finance.invoices ADD COLUMN IF NOT EXISTS sac_code text;
ALTER TABLE finance.invoices ADD COLUMN IF NOT EXISTS reverse_charge boolean NOT NULL DEFAULT false;
ALTER TABLE finance.invoices ADD COLUMN IF NOT EXISTS discount_minor bigint NOT NULL DEFAULT 0;
ALTER TABLE finance.invoices ADD COLUMN IF NOT EXISTS taxable_minor bigint NOT NULL DEFAULT 0;
ALTER TABLE finance.invoices ADD COLUMN IF NOT EXISTS cgst_rate_bps integer NOT NULL DEFAULT 0;
ALTER TABLE finance.invoices ADD COLUMN IF NOT EXISTS cgst_minor bigint NOT NULL DEFAULT 0;
ALTER TABLE finance.invoices ADD COLUMN IF NOT EXISTS sgst_rate_bps integer NOT NULL DEFAULT 0;
ALTER TABLE finance.invoices ADD COLUMN IF NOT EXISTS sgst_minor bigint NOT NULL DEFAULT 0;
UPDATE finance.invoices SET taxable_minor=total_minor
  WHERE taxable_minor=0 AND discount_minor=0 AND cgst_minor=0 AND sgst_minor=0 AND total_minor>0;
CREATE TABLE IF NOT EXISTS finance.invoice_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  description text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price_minor bigint NOT NULL CHECK (unit_price_minor >= 0),
  FOREIGN KEY (organization_id, invoice_id) REFERENCES finance.invoices(organization_id, id)
);
CREATE TABLE IF NOT EXISTS finance.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  invoice_id uuid NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor > 0),
  reference text NOT NULL,
  payment_mode text NOT NULL DEFAULT 'other' CHECK (payment_mode IN ('cash', 'upi', 'bank_transfer', 'card', 'other')),
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, id),
  UNIQUE (organization_id, invoice_id, reference),
  FOREIGN KEY (organization_id, invoice_id) REFERENCES finance.invoices(organization_id, id)
);
ALTER TABLE finance.payments ADD COLUMN IF NOT EXISTS payment_mode text NOT NULL DEFAULT 'other';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'finance.payments'::regclass AND conname = 'payments_payment_mode_check') THEN
    ALTER TABLE finance.payments ADD CONSTRAINT payments_payment_mode_check CHECK (payment_mode IN ('cash', 'upi', 'bank_transfer', 'card', 'other'));
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'finance.payments'::regclass AND conname = 'payments_org_id_unique') THEN
    ALTER TABLE finance.payments ADD CONSTRAINT payments_org_id_unique UNIQUE (organization_id, id);
  END IF;
END $$;
CREATE TABLE IF NOT EXISTS finance.whatsapp_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  party_id uuid NOT NULL,
  invoice_id uuid,
  payment_id uuid,
  message_type text NOT NULL CHECK (message_type IN ('invoice', 'reminder', 'receipt')),
  status text NOT NULL CHECK (status IN ('sent', 'failed')),
  provider_message_id text,
  error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id, party_id) REFERENCES core.parties(organization_id, id),
  FOREIGN KEY (organization_id, invoice_id) REFERENCES finance.invoices(organization_id, id),
  FOREIGN KEY (organization_id, payment_id) REFERENCES finance.payments(organization_id, id)
);
CREATE INDEX IF NOT EXISTS whatsapp_messages_org_created_idx ON finance.whatsapp_messages(organization_id, created_at DESC);
