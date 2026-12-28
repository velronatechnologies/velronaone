-- Workspace scoped cash, bank, UPI and expense records. Existing payment
-- rows are mapped to a default account without changing their amounts.
CREATE TABLE IF NOT EXISTS finance.money_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  code text NOT NULL,
  name text NOT NULL,
  account_type text NOT NULL CHECK (account_type IN ('cash','bank','upi')),
  opening_balance_minor bigint NOT NULL DEFAULT 0 CHECK (opening_balance_minor>=0),
  opening_date date NOT NULL DEFAULT current_date,
  is_default boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES core.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id,id),
  UNIQUE (organization_id,code)
);
-- Before branches, each organization has one default per account type. After
-- branch backfill the branch-scoped index from migration 016 owns this rule;
-- avoid recreating an org-only index when replaying migrations on live data.
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema='finance' AND table_name='money_accounts' AND column_name='branch_id'
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS money_accounts_one_default_per_type_idx
      ON finance.money_accounts(organization_id,account_type) WHERE is_default;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS money_accounts_org_type_idx ON finance.money_accounts(organization_id,account_type,is_active);

CREATE TABLE IF NOT EXISTS finance.money_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  account_id uuid NOT NULL,
  movement_type text NOT NULL CHECK (movement_type IN ('opening','customer_payment','pos_payment','supplier_payment','customer_refund','supplier_refund','expense','owner_drawing','capital_introduced','transfer_out','transfer_in','cash_variance')),
  direction text NOT NULL CHECK (direction IN ('in','out')),
  amount_minor bigint NOT NULL CHECK (amount_minor>0),
  occurred_on date NOT NULL,
  reference text NOT NULL DEFAULT '',
  source_type text NOT NULL,
  source_id uuid NOT NULL,
  transfer_id uuid,
  actor_user_id uuid REFERENCES core.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id,id),
  UNIQUE (organization_id,source_type,source_id),
  FOREIGN KEY (organization_id,account_id) REFERENCES finance.money_accounts(organization_id,id)
);
CREATE INDEX IF NOT EXISTS money_movements_account_date_idx ON finance.money_movements(organization_id,account_id,occurred_on,created_at,id);
CREATE INDEX IF NOT EXISTS money_movements_org_date_idx ON finance.money_movements(organization_id,occurred_on DESC);

CREATE TABLE IF NOT EXISTS finance.expense_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  name text NOT NULL,
  is_system boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES core.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id,id),
  UNIQUE (organization_id,name)
);
CREATE TABLE IF NOT EXISTS finance.expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  category_id uuid NOT NULL,
  account_id uuid NOT NULL,
  expense_date date NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor>0),
  paid_to text NOT NULL,
  payment_mode text NOT NULL CHECK (payment_mode IN ('cash','upi','bank_transfer','cheque','card','other')),
  bill_reference text,
  notes text,
  vendor_gstin text,
  taxable_minor bigint NOT NULL DEFAULT 0 CHECK (taxable_minor>=0),
  cgst_minor bigint NOT NULL DEFAULT 0 CHECK (cgst_minor>=0),
  sgst_minor bigint NOT NULL DEFAULT 0 CHECK (sgst_minor>=0),
  igst_minor bigint NOT NULL DEFAULT 0 CHECK (igst_minor>=0),
  created_by uuid REFERENCES core.users(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES core.users(id) ON DELETE SET NULL,
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id,id),
  FOREIGN KEY (organization_id,category_id) REFERENCES finance.expense_categories(organization_id,id),
  FOREIGN KEY (organization_id,account_id) REFERENCES finance.money_accounts(organization_id,id)
);
CREATE INDEX IF NOT EXISTS expenses_org_date_idx ON finance.expenses(organization_id,expense_date DESC) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS expenses_category_date_idx ON finance.expenses(organization_id,category_id,expense_date DESC) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS finance.recurring_expense_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  category_id uuid NOT NULL,
  account_id uuid NOT NULL,
  name text NOT NULL,
  paid_to text NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor>0),
  payment_mode text NOT NULL CHECK (payment_mode IN ('cash','upi','bank_transfer','cheque','card','other')),
  due_day integer NOT NULL CHECK (due_day BETWEEN 1 AND 31),
  notes text,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES core.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id,id),
  FOREIGN KEY (organization_id,category_id) REFERENCES finance.expense_categories(organization_id,id),
  FOREIGN KEY (organization_id,account_id) REFERENCES finance.money_accounts(organization_id,id)
);

CREATE TABLE IF NOT EXISTS finance.cash_verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  account_id uuid NOT NULL,
  verified_on date NOT NULL,
  system_balance_minor bigint NOT NULL,
  counted_balance_minor bigint NOT NULL CHECK (counted_balance_minor>=0),
  variance_minor bigint NOT NULL,
  reason text NOT NULL,
  created_by uuid REFERENCES core.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id,account_id) REFERENCES finance.money_accounts(organization_id,id)
);

ALTER TABLE finance.payments ADD COLUMN IF NOT EXISTS account_id uuid;
ALTER TABLE finance.customer_receipts ADD COLUMN IF NOT EXISTS account_id uuid;
ALTER TABLE finance.supplier_payments ADD COLUMN IF NOT EXISTS account_id uuid;
ALTER TABLE finance.return_refunds ADD COLUMN IF NOT EXISTS account_id uuid;

CREATE OR REPLACE FUNCTION finance.seed_money_workspace_defaults(p_organization_id uuid)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO finance.money_accounts(organization_id,code,name,account_type,is_default)
  VALUES (p_organization_id,'CASH','Cash in Hand','cash',true),
         (p_organization_id,'BANK','Bank Account','bank',true),
         (p_organization_id,'UPI','UPI Collections','upi',true)
  ON CONFLICT (organization_id,code) DO NOTHING;
  INSERT INTO finance.expense_categories(organization_id,name,is_system)
  SELECT p_organization_id,name,true FROM (VALUES
    ('Rent'),('Salary'),('Electricity'),('Transport / fuel'),('Packaging'),
    ('Marketing'),('Software'),('Maintenance'),('Bank charges'),('Miscellaneous')
  ) categories(name)
  ON CONFLICT (organization_id,name) DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION finance.seed_money_workspace_trigger()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM finance.seed_money_workspace_defaults(NEW.id);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS organizations_seed_money_defaults ON core.organizations;
CREATE TRIGGER organizations_seed_money_defaults AFTER INSERT ON core.organizations
FOR EACH ROW EXECUTE FUNCTION finance.seed_money_workspace_trigger();

SELECT finance.seed_money_workspace_defaults(id) FROM core.organizations;

CREATE OR REPLACE FUNCTION finance.default_money_account(p_organization_id uuid,p_payment_mode text)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE wanted text;
DECLARE found_id uuid;
BEGIN
  wanted := CASE WHEN lower(COALESCE(p_payment_mode,''))='upi' THEN 'upi'
                 WHEN lower(COALESCE(p_payment_mode,'')) IN ('bank_transfer','cheque','card') THEN 'bank'
                 ELSE 'cash' END;
  SELECT id INTO found_id FROM finance.money_accounts
  WHERE organization_id=p_organization_id AND account_type=wanted AND is_active
  ORDER BY is_default DESC,created_at,id LIMIT 1;
  IF found_id IS NULL THEN
    SELECT id INTO found_id FROM finance.money_accounts
    WHERE organization_id=p_organization_id AND account_type='cash' AND is_active
    ORDER BY is_default DESC,created_at,id LIMIT 1;
  END IF;
  RETURN found_id;
END $$;

CREATE OR REPLACE FUNCTION finance.assign_money_account()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.account_id IS NULL THEN NEW.account_id := finance.default_money_account(NEW.organization_id,NEW.payment_mode); END IF;
  IF NEW.account_id IS NULL THEN RAISE EXCEPTION 'No active money account is configured for this workspace'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS payments_assign_money_account ON finance.payments;
CREATE TRIGGER payments_assign_money_account BEFORE INSERT OR UPDATE ON finance.payments FOR EACH ROW EXECUTE FUNCTION finance.assign_money_account();
DROP TRIGGER IF EXISTS customer_receipts_assign_money_account ON finance.customer_receipts;
CREATE TRIGGER customer_receipts_assign_money_account BEFORE INSERT OR UPDATE ON finance.customer_receipts FOR EACH ROW EXECUTE FUNCTION finance.assign_money_account();
DROP TRIGGER IF EXISTS supplier_payments_assign_money_account ON finance.supplier_payments;
CREATE TRIGGER supplier_payments_assign_money_account BEFORE INSERT OR UPDATE ON finance.supplier_payments FOR EACH ROW EXECUTE FUNCTION finance.assign_money_account();
DROP TRIGGER IF EXISTS return_refunds_assign_money_account ON finance.return_refunds;
CREATE TRIGGER return_refunds_assign_money_account BEFORE INSERT OR UPDATE ON finance.return_refunds FOR EACH ROW EXECUTE FUNCTION finance.assign_money_account();

-- Legacy movements are assigned to cash in hand. This keeps historic balances
-- intact and avoids guessing the historic bank account from a payment label.
UPDATE finance.payments p SET account_id=a.id FROM finance.money_accounts a
 WHERE p.organization_id=a.organization_id AND a.code='CASH' AND p.account_id IS NULL;
UPDATE finance.customer_receipts p SET account_id=a.id FROM finance.money_accounts a
 WHERE p.organization_id=a.organization_id AND a.code='CASH' AND p.account_id IS NULL;
UPDATE finance.supplier_payments p SET account_id=a.id FROM finance.money_accounts a
 WHERE p.organization_id=a.organization_id AND a.code='CASH' AND p.account_id IS NULL;
UPDATE finance.return_refunds p SET account_id=a.id FROM finance.money_accounts a
 WHERE p.organization_id=a.organization_id AND a.code='CASH' AND p.account_id IS NULL;
ALTER TABLE finance.payments ALTER COLUMN account_id SET NOT NULL;
ALTER TABLE finance.customer_receipts ALTER COLUMN account_id SET NOT NULL;
ALTER TABLE finance.supplier_payments ALTER COLUMN account_id SET NOT NULL;
ALTER TABLE finance.return_refunds ALTER COLUMN account_id SET NOT NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='finance.payments'::regclass AND conname='payments_org_account_fk') THEN
    ALTER TABLE finance.payments ADD CONSTRAINT payments_org_account_fk FOREIGN KEY(organization_id,account_id) REFERENCES finance.money_accounts(organization_id,id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='finance.customer_receipts'::regclass AND conname='customer_receipts_org_account_fk') THEN
    ALTER TABLE finance.customer_receipts ADD CONSTRAINT customer_receipts_org_account_fk FOREIGN KEY(organization_id,account_id) REFERENCES finance.money_accounts(organization_id,id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='finance.supplier_payments'::regclass AND conname='supplier_payments_org_account_fk') THEN
    ALTER TABLE finance.supplier_payments ADD CONSTRAINT supplier_payments_org_account_fk FOREIGN KEY(organization_id,account_id) REFERENCES finance.money_accounts(organization_id,id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='finance.return_refunds'::regclass AND conname='return_refunds_org_account_fk') THEN
    ALTER TABLE finance.return_refunds ADD CONSTRAINT return_refunds_org_account_fk FOREIGN KEY(organization_id,account_id) REFERENCES finance.money_accounts(organization_id,id);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION finance.sync_money_source()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE row_data jsonb;
DECLARE org_id uuid;
DECLARE source_row_id uuid;
DECLARE source text;
DECLARE movement text;
DECLARE movement_direction text;
DECLARE movement_amount bigint;
DECLARE movement_date date;
DECLARE account uuid;
DECLARE reference_text text;
DECLARE actor uuid;
BEGIN
  row_data := CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  org_id := (row_data->>'organization_id')::uuid;
  source_row_id := (row_data->>'id')::uuid;
  source := CASE TG_TABLE_NAME WHEN 'payments' THEN 'invoice_payment' WHEN 'customer_receipts' THEN 'customer_receipt' WHEN 'supplier_payments' THEN 'supplier_payment' WHEN 'return_refunds' THEN 'return_refund' END;
  IF TG_OP='DELETE' THEN
    DELETE FROM finance.money_movements WHERE organization_id=org_id AND source_type=source AND source_id=source_row_id;
    RETURN OLD;
  END IF;
  IF TG_TABLE_NAME='payments' AND NULLIF(row_data->>'receipt_id','') IS NOT NULL THEN
    RETURN NEW;
  END IF;
  movement := CASE TG_TABLE_NAME WHEN 'payments' THEN CASE WHEN COALESCE(row_data->>'reference','') LIKE 'POS-%' THEN 'pos_payment' ELSE 'customer_payment' END WHEN 'customer_receipts' THEN 'customer_payment' WHEN 'supplier_payments' THEN 'supplier_payment' WHEN 'return_refunds' THEN CASE WHEN row_data->>'direction'='in' THEN 'supplier_refund' ELSE 'customer_refund' END END;
  movement_direction := CASE WHEN TG_TABLE_NAME='return_refunds' THEN row_data->>'direction' WHEN TG_TABLE_NAME='supplier_payments' THEN 'out' ELSE 'in' END;
  movement_amount := (row_data->>'amount_minor')::bigint;
  movement_date := COALESCE(NULLIF(row_data->>'received_at','')::date,NULLIF(row_data->>'paid_at','')::date,NULLIF(row_data->>'created_at','')::timestamptz::date,current_date);
  account := NULLIF(row_data->>'account_id','')::uuid;
  IF account IS NULL THEN account := finance.default_money_account(org_id,row_data->>'payment_mode'); END IF;
  reference_text := COALESCE(NULLIF(row_data->>'reference',''),NULLIF(row_data->>'receipt_number',''),source);
  actor := NULLIF(row_data->>'created_by','')::uuid;
  IF account IS NULL THEN RAISE EXCEPTION 'No active money account is configured for this workspace'; END IF;
  INSERT INTO finance.money_movements(organization_id,account_id,movement_type,direction,amount_minor,occurred_on,reference,source_type,source_id,actor_user_id)
  VALUES(org_id,account,movement,movement_direction,movement_amount,movement_date,reference_text,source,source_row_id,actor)
  ON CONFLICT(organization_id,source_type,source_id) DO UPDATE SET
    account_id=EXCLUDED.account_id,movement_type=EXCLUDED.movement_type,direction=EXCLUDED.direction,
    amount_minor=EXCLUDED.amount_minor,occurred_on=EXCLUDED.occurred_on,reference=EXCLUDED.reference,actor_user_id=EXCLUDED.actor_user_id;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS payments_sync_money_movement ON finance.payments;
CREATE TRIGGER payments_sync_money_movement AFTER INSERT OR UPDATE OR DELETE ON finance.payments FOR EACH ROW EXECUTE FUNCTION finance.sync_money_source();
DROP TRIGGER IF EXISTS customer_receipts_sync_money_movement ON finance.customer_receipts;
CREATE TRIGGER customer_receipts_sync_money_movement AFTER INSERT OR UPDATE OR DELETE ON finance.customer_receipts FOR EACH ROW EXECUTE FUNCTION finance.sync_money_source();
DROP TRIGGER IF EXISTS supplier_payments_sync_money_movement ON finance.supplier_payments;
CREATE TRIGGER supplier_payments_sync_money_movement AFTER INSERT OR UPDATE OR DELETE ON finance.supplier_payments FOR EACH ROW EXECUTE FUNCTION finance.sync_money_source();
DROP TRIGGER IF EXISTS return_refunds_sync_money_movement ON finance.return_refunds;
CREATE TRIGGER return_refunds_sync_money_movement AFTER INSERT OR UPDATE OR DELETE ON finance.return_refunds FOR EACH ROW EXECUTE FUNCTION finance.sync_money_source();

-- Backfill one cash movement per historical receipt/payment. Allocated receipt
-- payment mirrors are omitted so each collection appears exactly once.
INSERT INTO finance.money_movements(organization_id,account_id,movement_type,direction,amount_minor,occurred_on,reference,source_type,source_id,actor_user_id)
SELECT p.organization_id,p.account_id,'customer_payment','in',p.amount_minor,p.received_at::date,p.reference,'invoice_payment',p.id,NULL
FROM finance.payments p WHERE p.receipt_id IS NULL
ON CONFLICT(organization_id,source_type,source_id) DO NOTHING;
INSERT INTO finance.money_movements(organization_id,account_id,movement_type,direction,amount_minor,occurred_on,reference,source_type,source_id,actor_user_id)
SELECT r.organization_id,r.account_id,'customer_payment','in',r.amount_minor,r.received_at,COALESCE(NULLIF(r.reference,''),r.receipt_number),'customer_receipt',r.id,r.created_by
FROM finance.customer_receipts r
ON CONFLICT(organization_id,source_type,source_id) DO NOTHING;
INSERT INTO finance.money_movements(organization_id,account_id,movement_type,direction,amount_minor,occurred_on,reference,source_type,source_id,actor_user_id)
SELECT p.organization_id,p.account_id,'supplier_payment','out',p.amount_minor,p.paid_at,p.reference,'supplier_payment',p.id,p.created_by
FROM finance.supplier_payments p
ON CONFLICT(organization_id,source_type,source_id) DO NOTHING;
INSERT INTO finance.money_movements(organization_id,account_id,movement_type,direction,amount_minor,occurred_on,reference,source_type,source_id,actor_user_id)
SELECT r.organization_id,r.account_id,CASE WHEN r.direction='in' THEN 'supplier_refund' ELSE 'customer_refund' END,r.direction,r.amount_minor,r.paid_at,r.reference,'return_refund',r.id,r.created_by
FROM finance.return_refunds r
ON CONFLICT(organization_id,source_type,source_id) DO NOTHING;

CREATE OR REPLACE FUNCTION finance.record_account_opening()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.opening_balance_minor>0 THEN
    INSERT INTO finance.money_movements(organization_id,account_id,movement_type,direction,amount_minor,occurred_on,reference,source_type,source_id,actor_user_id)
    VALUES(NEW.organization_id,NEW.id,'opening','in',NEW.opening_balance_minor,NEW.opening_date,'Opening balance','account_opening',NEW.id,NEW.created_by)
    ON CONFLICT(organization_id,source_type,source_id) DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS money_accounts_record_opening ON finance.money_accounts;
CREATE TRIGGER money_accounts_record_opening AFTER INSERT ON finance.money_accounts FOR EACH ROW EXECUTE FUNCTION finance.record_account_opening();

CREATE OR REPLACE FUNCTION finance.sync_expense_movement()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' OR (TG_OP='UPDATE' AND NEW.deleted_at IS NOT NULL) THEN
    DELETE FROM finance.money_movements WHERE organization_id=OLD.organization_id AND source_type='expense' AND source_id=OLD.id;
    RETURN CASE WHEN TG_OP='DELETE' THEN OLD ELSE NEW END;
  END IF;
  INSERT INTO finance.money_movements(organization_id,account_id,movement_type,direction,amount_minor,occurred_on,reference,source_type,source_id,actor_user_id)
  VALUES(NEW.organization_id,NEW.account_id,'expense','out',NEW.amount_minor,NEW.expense_date,COALESCE(NULLIF(NEW.bill_reference,''),NEW.paid_to),'expense',NEW.id,COALESCE(NEW.updated_by,NEW.created_by))
  ON CONFLICT(organization_id,source_type,source_id) DO UPDATE SET account_id=EXCLUDED.account_id,amount_minor=EXCLUDED.amount_minor,occurred_on=EXCLUDED.occurred_on,reference=EXCLUDED.reference,actor_user_id=EXCLUDED.actor_user_id;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS expenses_sync_money_movement ON finance.expenses;
CREATE TRIGGER expenses_sync_money_movement AFTER INSERT OR UPDATE OR DELETE ON finance.expenses FOR EACH ROW EXECUTE FUNCTION finance.sync_expense_movement();
