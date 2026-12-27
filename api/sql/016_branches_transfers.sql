-- Multi-branch foundation. Existing records are assigned to each workspace's
-- Main Branch; quantities, amounts, and payment balances are not rewritten.
CREATE TABLE IF NOT EXISTS core.branches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  name text NOT NULL,
  code text NOT NULL,
  branch_type text NOT NULL DEFAULT 'shop' CHECK (branch_type IN ('shop','warehouse','head_office')),
  address text,
  state text,
  gstin text,
  phone text,
  manager_user_id uuid REFERENCES core.users(id) ON DELETE SET NULL,
  is_default boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES core.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id,id),
  UNIQUE (organization_id,code),
  UNIQUE (organization_id,name)
);
CREATE UNIQUE INDEX IF NOT EXISTS branches_one_default_idx ON core.branches(organization_id) WHERE is_default;
CREATE INDEX IF NOT EXISTS branches_org_active_idx ON core.branches(organization_id,is_active,name);

-- Every existing workspace receives a location matching its current company
-- profile, so the backfill can preserve existing ledgers exactly.
INSERT INTO core.branches(organization_id,name,code,branch_type,address,state,gstin,phone,is_default)
SELECT o.id,'Main Branch','MAIN','head_office',concat_ws(', ',o.address_line1,o.address_line2,o.city,o.postal_code),o.state,o.gstin,o.phone_e164,true
FROM core.organizations o
ON CONFLICT (organization_id,code) DO NOTHING;

CREATE OR REPLACE FUNCTION core.create_default_branch()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO core.branches(organization_id,name,code,branch_type,address,state,gstin,phone,is_default)
  VALUES (NEW.id,'Main Branch','MAIN','head_office',concat_ws(', ',NEW.address_line1,NEW.address_line2,NEW.city,NEW.postal_code),NEW.state,NEW.gstin,NEW.phone_e164,true)
  ON CONFLICT (organization_id,code) DO NOTHING;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS organizations_create_main_branch ON core.organizations;
CREATE TRIGGER organizations_create_main_branch AFTER INSERT ON core.organizations FOR EACH ROW EXECUTE FUNCTION core.create_default_branch();

CREATE TABLE IF NOT EXISTS core.user_branch_access (
  organization_id uuid NOT NULL,
  user_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  can_view boolean NOT NULL DEFAULT true,
  can_operate boolean NOT NULL DEFAULT true,
  assigned_by uuid REFERENCES core.users(id) ON DELETE SET NULL,
  assigned_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id,user_id,branch_id),
  FOREIGN KEY (organization_id,user_id) REFERENCES core.memberships(organization_id,user_id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,branch_id) REFERENCES core.branches(organization_id,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS user_branch_access_branch_idx ON core.user_branch_access(organization_id,branch_id,user_id);

-- Owners/managers receive access to all branches; other existing team members
-- start on Main Branch only. The migration is additive and idempotent.
INSERT INTO core.user_branch_access(organization_id,user_id,branch_id,can_view,can_operate)
SELECT m.organization_id,m.user_id,b.id,true,(m.role <> 'viewer')
FROM core.memberships m
JOIN core.branches b ON b.organization_id=m.organization_id
WHERE (m.role IN ('owner','admin','manager') OR b.is_default)
ON CONFLICT (organization_id,user_id,branch_id) DO NOTHING;

CREATE OR REPLACE FUNCTION core.assign_default_branch_access()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.role IN ('owner','admin','manager') THEN
    INSERT INTO core.user_branch_access(organization_id,user_id,branch_id,can_view,can_operate)
    SELECT NEW.organization_id,NEW.user_id,b.id,true,true FROM core.branches b WHERE b.organization_id=NEW.organization_id
    ON CONFLICT (organization_id,user_id,branch_id) DO NOTHING;
  ELSE
    INSERT INTO core.user_branch_access(organization_id,user_id,branch_id,can_view,can_operate)
    SELECT NEW.organization_id,NEW.user_id,b.id,true,(NEW.role <> 'viewer') FROM core.branches b WHERE b.organization_id=NEW.organization_id AND b.is_default
    ON CONFLICT (organization_id,user_id,branch_id) DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS memberships_branch_access_seed ON core.memberships;
CREATE TRIGGER memberships_branch_access_seed AFTER INSERT OR UPDATE OF role ON core.memberships FOR EACH ROW EXECUTE FUNCTION core.assign_default_branch_access();

CREATE OR REPLACE FUNCTION core.grant_admins_new_branch()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO core.user_branch_access(organization_id,user_id,branch_id,can_view,can_operate)
  SELECT m.organization_id,m.user_id,NEW.id,true,true FROM core.memberships m WHERE m.organization_id=NEW.organization_id AND m.role IN ('owner','admin','manager')
  ON CONFLICT (organization_id,user_id,branch_id) DO NOTHING;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS branches_grant_admin_access ON core.branches;
CREATE TRIGGER branches_grant_admin_access AFTER INSERT ON core.branches FOR EACH ROW EXECUTE FUNCTION core.grant_admins_new_branch();

-- Add location identifiers to every location-bearing record. Keep columns
-- nullable while adding/backfilling them, then enforce the invariant.
-- The legacy expense sync trigger rewrites its money movement on UPDATE. During
-- this backfill that would attempt an INSERT without the newly required
-- branch_id (even though ON CONFLICT would find the existing movement). The
-- movement rows are backfilled independently below, so pause the sync trigger
-- only for the additive branch assignment and restore it immediately after.
ALTER TABLE finance.expenses DISABLE TRIGGER expenses_sync_money_movement;
DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'finance.invoices','finance.purchases','finance.quotations','finance.sales_orders',
    'finance.pos_bills','finance.credit_notes','finance.debit_notes',
    'finance.customer_receipts','finance.supplier_payments','finance.payments','finance.return_refunds',
    'finance.money_accounts','finance.money_movements','finance.expenses',
    'finance.recurring_expense_templates','finance.cash_verifications','inventory.stock_movements',
    'inventory.stock_reservations'
  ] LOOP
    IF to_regclass(table_name) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE %s ADD COLUMN IF NOT EXISTS branch_id uuid',table_name);
      EXECUTE format('UPDATE %s t SET branch_id=b.id FROM core.branches b WHERE b.organization_id=t.organization_id AND b.is_default AND t.branch_id IS NULL',table_name);
      EXECUTE format('ALTER TABLE %s ALTER COLUMN branch_id SET NOT NULL',table_name);
      IF NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conrelid=to_regclass(table_name) AND c.conname=replace(table_name,'.','_')||'_branch_fk') THEN
        EXECUTE format('ALTER TABLE %s ADD CONSTRAINT %I FOREIGN KEY(organization_id,branch_id) REFERENCES core.branches(organization_id,id)',table_name,replace(table_name,'.','_')||'_branch_fk');
      END IF;
      EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %s(organization_id,branch_id)',replace(table_name,'.','_')||'_branch_idx',table_name);
    END IF;
  END LOOP;
END $$;

-- Returns inherit the original transaction's branch, and movements inherit
-- the linked money account's branch when a source row is written by old code.
CREATE OR REPLACE FUNCTION core.fill_record_branch()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE default_id uuid;
BEGIN
  IF NEW.branch_id IS NULL THEN
    IF TG_TABLE_NAME='credit_notes' THEN
      IF NEW.invoice_id IS NOT NULL THEN SELECT branch_id INTO NEW.branch_id FROM finance.invoices WHERE organization_id=NEW.organization_id AND id=NEW.invoice_id; END IF;
    ELSIF TG_TABLE_NAME='debit_notes' THEN
      IF NEW.purchase_id IS NOT NULL THEN SELECT branch_id INTO NEW.branch_id FROM finance.purchases WHERE organization_id=NEW.organization_id AND id=NEW.purchase_id; END IF;
    ELSIF TG_TABLE_NAME='payments' THEN
      IF NEW.invoice_id IS NOT NULL THEN SELECT branch_id INTO NEW.branch_id FROM finance.invoices WHERE organization_id=NEW.organization_id AND id=NEW.invoice_id; END IF;
    ELSIF TG_TABLE_NAME='customer_receipts' THEN
      IF NEW.sales_order_id IS NOT NULL THEN SELECT branch_id INTO NEW.branch_id FROM finance.sales_orders WHERE organization_id=NEW.organization_id AND id=NEW.sales_order_id; END IF;
    ELSIF TG_TABLE_NAME='return_refunds' THEN
      IF NEW.document_id IS NOT NULL THEN
        IF NEW.document_type='credit_note' THEN SELECT branch_id INTO NEW.branch_id FROM finance.credit_notes WHERE organization_id=NEW.organization_id AND id=NEW.document_id;
        ELSE SELECT branch_id INTO NEW.branch_id FROM finance.debit_notes WHERE organization_id=NEW.organization_id AND id=NEW.document_id; END IF;
      END IF;
    ELSIF TG_TABLE_NAME='money_movements' OR TG_TABLE_NAME='expenses' OR TG_TABLE_NAME='recurring_expense_templates' OR TG_TABLE_NAME='cash_verifications' THEN
      IF NEW.account_id IS NOT NULL THEN SELECT branch_id INTO NEW.branch_id FROM finance.money_accounts WHERE organization_id=NEW.organization_id AND id=NEW.account_id; END IF;
    END IF;
    IF NEW.branch_id IS NULL THEN
      SELECT id INTO default_id FROM core.branches WHERE organization_id=NEW.organization_id AND is_default;
      NEW.branch_id := default_id;
    END IF;
  END IF;
  IF NEW.branch_id IS NULL THEN RAISE EXCEPTION 'Workspace has no active branch'; END IF;
  RETURN NEW;
END $$;
DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'finance.invoices','finance.purchases','finance.quotations','finance.sales_orders',
    'finance.pos_bills','finance.credit_notes','finance.debit_notes',
    'finance.customer_receipts','finance.supplier_payments','finance.payments','finance.return_refunds',
    'finance.money_accounts','finance.money_movements','finance.expenses',
    'finance.recurring_expense_templates','finance.cash_verifications','inventory.stock_movements',
    'inventory.stock_reservations'
  ] LOOP
    IF to_regclass(table_name) IS NOT NULL THEN
      EXECUTE format('DROP TRIGGER IF EXISTS fill_record_branch ON %s',table_name);
      EXECUTE format('CREATE TRIGGER fill_record_branch BEFORE INSERT ON %s FOR EACH ROW EXECUTE FUNCTION core.fill_record_branch()',table_name);
    END IF;
  END LOOP;
END $$;
ALTER TABLE finance.expenses ENABLE TRIGGER expenses_sync_money_movement;

-- Existing default money accounts and source rows are all kept under Main.
-- Split default accounts by branch while preserving every existing account and
-- movement. New payment rows resolve their account from their branch.
DROP INDEX IF EXISTS finance.money_accounts_one_default_per_type_idx;
CREATE UNIQUE INDEX IF NOT EXISTS money_accounts_one_default_per_branch_type_idx
  ON finance.money_accounts(organization_id,branch_id,account_type) WHERE is_default;

CREATE OR REPLACE FUNCTION finance.default_money_account(p_organization_id uuid,p_payment_mode text,p_branch_id uuid)
RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE wanted text;
DECLARE found_id uuid;
BEGIN
  wanted := CASE WHEN lower(COALESCE(p_payment_mode,''))='upi' THEN 'upi'
                 WHEN lower(COALESCE(p_payment_mode,'')) IN ('bank_transfer','cheque','card') THEN 'bank'
                 ELSE 'cash' END;
  SELECT id INTO found_id FROM finance.money_accounts
  WHERE organization_id=p_organization_id AND branch_id=p_branch_id AND account_type=wanted AND is_active
  ORDER BY is_default DESC,created_at,id LIMIT 1;
  IF found_id IS NULL THEN
    SELECT id INTO found_id FROM finance.money_accounts
    WHERE organization_id=p_organization_id AND branch_id=p_branch_id AND account_type='cash' AND is_active
    ORDER BY is_default DESC,created_at,id LIMIT 1;
  END IF;
  RETURN found_id;
END $$;
CREATE OR REPLACE FUNCTION finance.default_money_account(p_organization_id uuid,p_payment_mode text)
RETURNS uuid LANGUAGE sql AS $$
  SELECT finance.default_money_account(p_organization_id,p_payment_mode,b.id)
  FROM core.branches b WHERE b.organization_id=p_organization_id AND b.is_default LIMIT 1
$$;

CREATE OR REPLACE FUNCTION finance.seed_branch_money_accounts()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE suffix text;
BEGIN
  suffix := upper(regexp_replace(NEW.code,'[^A-Z0-9]','','g'));
  INSERT INTO finance.money_accounts(organization_id,branch_id,code,name,account_type,is_default)
  VALUES(NEW.organization_id,NEW.id,CASE WHEN NEW.is_default THEN 'CASH' ELSE 'CASH-'||suffix END,
         CASE WHEN NEW.is_default THEN 'Cash in Hand' ELSE NEW.name||' Cash' END,'cash',true),
        (NEW.organization_id,NEW.id,CASE WHEN NEW.is_default THEN 'BANK' ELSE 'BANK-'||suffix END,
         CASE WHEN NEW.is_default THEN 'Bank Account' ELSE NEW.name||' Bank' END,'bank',true),
        (NEW.organization_id,NEW.id,CASE WHEN NEW.is_default THEN 'UPI' ELSE 'UPI-'||suffix END,
         CASE WHEN NEW.is_default THEN 'UPI Collections' ELSE NEW.name||' UPI' END,'upi',true)
  ON CONFLICT(organization_id,code) DO NOTHING;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS branches_seed_money_accounts ON core.branches;
CREATE TRIGGER branches_seed_money_accounts AFTER INSERT ON core.branches FOR EACH ROW EXECUTE FUNCTION finance.seed_branch_money_accounts();
-- Migration backfill runs after the initial Main Branch insert, so assign the
-- existing default accounts to that branch without changing balances.
UPDATE finance.money_accounts a SET branch_id=b.id
FROM core.branches b WHERE b.organization_id=a.organization_id AND b.is_default AND a.branch_id IS NULL;

CREATE OR REPLACE FUNCTION finance.assign_money_account()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.branch_id IS NULL THEN
    IF TG_TABLE_NAME='payments' THEN SELECT branch_id INTO NEW.branch_id FROM finance.invoices WHERE organization_id=NEW.organization_id AND id=NEW.invoice_id;
    ELSIF TG_TABLE_NAME='supplier_payments' THEN SELECT branch_id INTO NEW.branch_id FROM finance.purchases WHERE organization_id=NEW.organization_id AND id=NEW.purchase_id;
    ELSIF TG_TABLE_NAME='return_refunds' THEN
      IF NEW.direction='out' THEN SELECT branch_id INTO NEW.branch_id FROM finance.credit_notes WHERE organization_id=NEW.organization_id AND id=NEW.credit_note_id;
      ELSE SELECT branch_id INTO NEW.branch_id FROM finance.debit_notes WHERE organization_id=NEW.organization_id AND id=NEW.debit_note_id; END IF;
    END IF;
  END IF;
  IF NEW.account_id IS NULL THEN NEW.account_id := finance.default_money_account(NEW.organization_id,NEW.payment_mode,NEW.branch_id); END IF;
  IF NEW.account_id IS NULL THEN RAISE EXCEPTION 'No active money account is configured for this branch'; END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION finance.sync_money_source()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE row_data jsonb; DECLARE org_id uuid; DECLARE source_row_id uuid; DECLARE source text; DECLARE movement text;
DECLARE movement_direction text; DECLARE movement_amount bigint; DECLARE movement_date date; DECLARE account uuid;
DECLARE reference_text text; DECLARE actor uuid; DECLARE branch uuid;
BEGIN
  row_data := CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  org_id := (row_data->>'organization_id')::uuid; source_row_id := (row_data->>'id')::uuid;
  source := CASE TG_TABLE_NAME WHEN 'payments' THEN 'invoice_payment' WHEN 'customer_receipts' THEN 'customer_receipt' WHEN 'supplier_payments' THEN 'supplier_payment' WHEN 'return_refunds' THEN 'return_refund' END;
  IF TG_OP='DELETE' THEN DELETE FROM finance.money_movements WHERE organization_id=org_id AND source_type=source AND source_id=source_row_id; RETURN OLD; END IF;
  IF TG_TABLE_NAME='payments' AND NULLIF(row_data->>'receipt_id','') IS NOT NULL THEN RETURN NEW; END IF;
  movement := CASE TG_TABLE_NAME WHEN 'payments' THEN CASE WHEN COALESCE(row_data->>'reference','') LIKE 'POS-%' THEN 'pos_payment' ELSE 'customer_payment' END WHEN 'customer_receipts' THEN 'customer_payment' WHEN 'supplier_payments' THEN 'supplier_payment' WHEN 'return_refunds' THEN CASE WHEN row_data->>'direction'='in' THEN 'supplier_refund' ELSE 'customer_refund' END END;
  movement_direction := CASE WHEN TG_TABLE_NAME='return_refunds' THEN row_data->>'direction' WHEN TG_TABLE_NAME='supplier_payments' THEN 'out' ELSE 'in' END;
  movement_amount := (row_data->>'amount_minor')::bigint;
  movement_date := COALESCE(NULLIF(row_data->>'received_at','')::date,NULLIF(row_data->>'paid_at','')::date,NULLIF(row_data->>'created_at','')::timestamptz::date,current_date);
  account := NULLIF(row_data->>'account_id','')::uuid;
  SELECT branch_id INTO branch FROM finance.money_accounts WHERE organization_id=org_id AND id=account;
  reference_text := COALESCE(NULLIF(row_data->>'reference',''),NULLIF(row_data->>'receipt_number',''),source);
  actor := NULLIF(row_data->>'created_by','')::uuid;
  IF account IS NULL THEN RAISE EXCEPTION 'No active money account is configured for this branch'; END IF;
  INSERT INTO finance.money_movements(organization_id,account_id,branch_id,movement_type,direction,amount_minor,occurred_on,reference,source_type,source_id,actor_user_id)
  VALUES(org_id,account,branch,movement,movement_direction,movement_amount,movement_date,reference_text,source,source_row_id,actor)
  ON CONFLICT(organization_id,source_type,source_id) DO UPDATE SET account_id=EXCLUDED.account_id,branch_id=EXCLUDED.branch_id,movement_type=EXCLUDED.movement_type,direction=EXCLUDED.direction,amount_minor=EXCLUDED.amount_minor,occurred_on=EXCLUDED.occurred_on,reference=EXCLUDED.reference,actor_user_id=EXCLUDED.actor_user_id;
  RETURN NEW;
END $$;
ALTER TABLE inventory.stock_movements DROP CONSTRAINT IF EXISTS stock_movements_movement_type_check;
ALTER TABLE inventory.stock_movements ADD CONSTRAINT stock_movements_movement_type_check
  CHECK (movement_type IN ('opening','stock_in','sale','invoice_cancel_reversal','invoice_edit_adjustment','damage','correction','manual_adjustment','return','received','removed','purchase','purchase_edit_adjustment','purchase_cancel_reversal','purchase_reversal','transfer_dispatch','transfer_receive','transfer_cancel'));

CREATE TABLE IF NOT EXISTS inventory.stock_transfer_sequences (
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  sequence_year integer NOT NULL,
  next_number bigint NOT NULL DEFAULT 1 CHECK (next_number>0),
  PRIMARY KEY (organization_id,sequence_year)
);
CREATE TABLE IF NOT EXISTS inventory.stock_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  number text NOT NULL,
  from_branch_id uuid NOT NULL,
  to_branch_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','dispatched','partially_received','received','cancelled')),
  transfer_date date NOT NULL DEFAULT current_date,
  notes text,
  transport_reference text,
  dispatched_at timestamptz,
  received_at timestamptz,
  cancelled_at timestamptz,
  created_by uuid REFERENCES core.users(id) ON DELETE SET NULL,
  dispatched_by uuid REFERENCES core.users(id) ON DELETE SET NULL,
  cancelled_by uuid REFERENCES core.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id,id),
  UNIQUE (organization_id,number),
  CHECK (from_branch_id<>to_branch_id),
  FOREIGN KEY (organization_id,from_branch_id) REFERENCES core.branches(organization_id,id),
  FOREIGN KEY (organization_id,to_branch_id) REFERENCES core.branches(organization_id,id)
);
CREATE INDEX IF NOT EXISTS stock_transfers_org_date_idx ON inventory.stock_transfers(organization_id,transfer_date DESC,status);
CREATE TABLE IF NOT EXISTS inventory.stock_transfer_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  transfer_id uuid NOT NULL,
  product_id uuid NOT NULL,
  quantity_dispatched integer NOT NULL CHECK (quantity_dispatched>0),
  quantity_received integer NOT NULL DEFAULT 0 CHECK (quantity_received>=0),
  quantity_shortage integer NOT NULL DEFAULT 0 CHECK (quantity_shortage>=0),
  shortage_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id,id),
  FOREIGN KEY (organization_id,transfer_id) REFERENCES inventory.stock_transfers(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,product_id) REFERENCES inventory.products(organization_id,id),
  CHECK (quantity_received+quantity_shortage<=quantity_dispatched),
  CHECK ((quantity_shortage=0) OR length(btrim(COALESCE(shortage_reason,'')))>0)
);
CREATE INDEX IF NOT EXISTS stock_transfer_lines_parent_idx ON inventory.stock_transfer_lines(organization_id,transfer_id);
