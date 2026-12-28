-- Billing and Inventory already share inventory.products through
-- finance.invoice_lines.product_id. Extend that master in place so existing
-- invoice links and stock history remain intact.
ALTER TABLE core.organizations
  ADD COLUMN IF NOT EXISTS allow_negative_stock boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS sample_data_loaded_at timestamptz;

ALTER TABLE inventory.products
  ADD COLUMN IF NOT EXISTS category text,
  ADD COLUMN IF NOT EXISTS hsn_code text,
  ADD COLUMN IF NOT EXISTS gst_rate_bps integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS opening_stock integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS is_sample boolean NOT NULL DEFAULT false;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory.products'::regclass AND conname='products_gst_rate_bps_check') THEN
    ALTER TABLE inventory.products ADD CONSTRAINT products_gst_rate_bps_check CHECK (gst_rate_bps BETWEEN 0 AND 10000);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory.products'::regclass AND conname='products_opening_stock_check') THEN
    ALTER TABLE inventory.products ADD CONSTRAINT products_opening_stock_check CHECK (opening_stock >= 0);
  END IF;
END $$;

ALTER TABLE inventory.stock_movements
  ADD COLUMN IF NOT EXISTS stock_before integer,
  ADD COLUMN IF NOT EXISTS stock_after integer,
  ADD COLUMN IF NOT EXISTS reference_type text,
  ADD COLUMN IF NOT EXISTS reference_id uuid,
  ADD COLUMN IF NOT EXISTS created_by uuid;

-- Preserve the legacy invoice link and classify old movement rows before
-- replacing the narrow legacy movement type constraint.
UPDATE inventory.stock_movements
SET reference_type = CASE WHEN invoice_id IS NOT NULL THEN 'invoice' ELSE 'inventory' END,
    reference_id = COALESCE(reference_id, invoice_id, product_id)
WHERE reference_type IS NULL;
UPDATE inventory.stock_movements SET reference_id=product_id WHERE reference_id IS NULL;
ALTER TABLE inventory.stock_movements
  ALTER COLUMN reference_type SET NOT NULL,
  ALTER COLUMN reference_id SET NOT NULL;

UPDATE inventory.products p
SET opening_stock = COALESCE((
  SELECT SUM(m.quantity_delta)::integer
  FROM inventory.stock_movements m
  WHERE m.organization_id=p.organization_id AND m.product_id=p.id AND m.movement_type='opening'
), 0)
WHERE opening_stock=0;

ALTER TABLE inventory.stock_movements DROP CONSTRAINT IF EXISTS stock_movements_movement_type_check;
UPDATE inventory.stock_movements SET movement_type='stock_in' WHERE movement_type='received';
UPDATE inventory.stock_movements SET movement_type='correction' WHERE movement_type='removed';
ALTER TABLE inventory.stock_movements
  ADD CONSTRAINT stock_movements_movement_type_check
  CHECK (movement_type IN ('opening','purchase','purchase_edit_adjustment','purchase_cancel_reversal',
    'stock_in','sale','invoice_cancel_reversal','invoice_edit_adjustment','damage','correction',
    'manual_adjustment','return','received','removed','purchase_reversal',
    'transfer_dispatch','transfer_receive','transfer_cancel'));

-- Backfill snapshots in the original ledger order only where they are absent.
WITH ordered AS (
  SELECT id, quantity_delta,
    SUM(quantity_delta) OVER (
      PARTITION BY organization_id, product_id
      ORDER BY created_at, id ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
    )::integer AS running_stock
  FROM inventory.stock_movements
)
UPDATE inventory.stock_movements m
SET stock_before = o.running_stock - o.quantity_delta,
    stock_after = o.running_stock
FROM ordered o
WHERE o.id=m.id AND (m.stock_before IS NULL OR m.stock_after IS NULL);

ALTER TABLE inventory.stock_movements
  ALTER COLUMN stock_before SET NOT NULL,
  ALTER COLUMN stock_after SET NOT NULL;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory.stock_movements'::regclass AND conname='stock_movements_snapshot_check') THEN
    ALTER TABLE inventory.stock_movements ADD CONSTRAINT stock_movements_snapshot_check CHECK (stock_after = stock_before + quantity_delta);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='inventory.stock_movements'::regclass AND conname='stock_movements_created_by_fk') THEN
    ALTER TABLE inventory.stock_movements ADD CONSTRAINT stock_movements_created_by_fk FOREIGN KEY (created_by) REFERENCES core.users(id) ON DELETE SET NULL;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS stock_movements_reference_idx
  ON inventory.stock_movements(organization_id, reference_type, reference_id)
  WHERE reference_id IS NOT NULL;

-- Keep ledger guarantees even if an older API instance writes during a
-- rolling deployment. New routes supply these values explicitly.
CREATE OR REPLACE FUNCTION inventory.fill_stock_movement_snapshot()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.stock_before IS NULL OR NEW.stock_after IS NULL THEN
    PERFORM 1 FROM inventory.products
      WHERE organization_id=NEW.organization_id AND id=NEW.product_id FOR UPDATE;
    SELECT COALESCE(SUM(quantity_delta),0)::integer INTO NEW.stock_before
      FROM inventory.stock_movements
      WHERE organization_id=NEW.organization_id AND product_id=NEW.product_id;
    NEW.stock_after := NEW.stock_before + NEW.quantity_delta;
  END IF;
  IF NEW.reference_type IS NULL THEN
    NEW.reference_type := CASE WHEN NEW.invoice_id IS NOT NULL THEN 'invoice' ELSE 'inventory' END;
  END IF;
  IF NEW.reference_id IS NULL THEN
    NEW.reference_id := COALESCE(NEW.invoice_id, NEW.product_id);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS stock_movements_fill_snapshot ON inventory.stock_movements;
CREATE TRIGGER stock_movements_fill_snapshot
BEFORE INSERT ON inventory.stock_movements
FOR EACH ROW EXECUTE FUNCTION inventory.fill_stock_movement_snapshot();

ALTER TABLE finance.invoices DROP CONSTRAINT IF EXISTS invoices_status_check;
ALTER TABLE finance.invoices
  ADD CONSTRAINT invoices_status_check CHECK (status IN ('draft','issued','paid','void'));
