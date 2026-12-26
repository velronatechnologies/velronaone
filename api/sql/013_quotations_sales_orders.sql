-- Commercial documents add a quote -> order -> invoice path without changing
-- existing invoices, customer receipts, or stock movement history.
CREATE TABLE IF NOT EXISTS finance.commercial_number_sequences (
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  series text NOT NULL CHECK (series IN ('QT','SO')),
  sequence_year integer NOT NULL,
  next_number bigint NOT NULL CHECK (next_number>0),
  PRIMARY KEY (organization_id,series,sequence_year)
);

CREATE TABLE IF NOT EXISTS finance.quotations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  customer_id uuid,
  walk_in_name text,
  number text NOT NULL,
  series_key text NOT NULL,
  revision integer NOT NULL DEFAULT 1 CHECK (revision>0),
  revision_of_id uuid,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sent','accepted','rejected','expired','converted','revised')),
  currency char(3) NOT NULL DEFAULT 'INR',
  valid_until date NOT NULL,
  terms text,
  notes text,
  subtotal_minor bigint NOT NULL DEFAULT 0 CHECK (subtotal_minor>=0),
  discount_minor bigint NOT NULL DEFAULT 0 CHECK (discount_minor>=0),
  taxable_minor bigint NOT NULL DEFAULT 0 CHECK (taxable_minor>=0),
  cgst_minor bigint NOT NULL DEFAULT 0 CHECK (cgst_minor>=0),
  sgst_minor bigint NOT NULL DEFAULT 0 CHECK (sgst_minor>=0),
  igst_minor bigint NOT NULL DEFAULT 0 CHECK (igst_minor>=0),
  round_off_minor integer NOT NULL DEFAULT 0,
  total_minor bigint NOT NULL DEFAULT 0 CHECK (total_minor>=0),
  supply_type text NOT NULL DEFAULT 'inter_state' CHECK (supply_type IN ('intra_state','inter_state')),
  place_of_supply_state text,
  created_by uuid REFERENCES core.users(id) ON DELETE SET NULL,
  share_token_hash text,
  share_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id,id),
  UNIQUE (organization_id,number),
  FOREIGN KEY (organization_id,customer_id) REFERENCES core.parties(organization_id,id),
  FOREIGN KEY (organization_id,revision_of_id) REFERENCES finance.quotations(organization_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS quotations_share_token_idx ON finance.quotations(share_token_hash) WHERE share_token_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS quotations_org_date_idx ON finance.quotations(organization_id,created_at DESC,status);

CREATE TABLE IF NOT EXISTS finance.quotation_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  quotation_id uuid NOT NULL,
  product_id uuid,
  description text NOT NULL,
  hsn_code text,
  quantity integer NOT NULL CHECK (quantity>0),
  unit_price_minor bigint NOT NULL CHECK (unit_price_minor>=0),
  line_discount_minor bigint NOT NULL DEFAULT 0 CHECK (line_discount_minor>=0),
  gst_rate_bps integer NOT NULL DEFAULT 0 CHECK (gst_rate_bps BETWEEN 0 AND 10000),
  taxable_minor bigint NOT NULL DEFAULT 0 CHECK (taxable_minor>=0),
  cgst_minor bigint NOT NULL DEFAULT 0 CHECK (cgst_minor>=0),
  sgst_minor bigint NOT NULL DEFAULT 0 CHECK (sgst_minor>=0),
  igst_minor bigint NOT NULL DEFAULT 0 CHECK (igst_minor>=0),
  line_total_minor bigint NOT NULL DEFAULT 0 CHECK (line_total_minor>=0),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (organization_id,quotation_id) REFERENCES finance.quotations(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,product_id) REFERENCES inventory.products(organization_id,id)
);
CREATE INDEX IF NOT EXISTS quotation_lines_parent_idx ON finance.quotation_lines(organization_id,quotation_id);

CREATE TABLE IF NOT EXISTS finance.sales_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id),
  customer_id uuid NOT NULL,
  quotation_id uuid,
  number text NOT NULL,
  status text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','partially_invoiced','fully_invoiced','cancelled','on_hold')),
  currency char(3) NOT NULL DEFAULT 'INR',
  order_date date NOT NULL DEFAULT current_date,
  delivery_date date,
  customer_po text,
  terms text,
  notes text,
  subtotal_minor bigint NOT NULL DEFAULT 0 CHECK (subtotal_minor>=0),
  discount_minor bigint NOT NULL DEFAULT 0 CHECK (discount_minor>=0),
  taxable_minor bigint NOT NULL DEFAULT 0 CHECK (taxable_minor>=0),
  cgst_minor bigint NOT NULL DEFAULT 0 CHECK (cgst_minor>=0),
  sgst_minor bigint NOT NULL DEFAULT 0 CHECK (sgst_minor>=0),
  igst_minor bigint NOT NULL DEFAULT 0 CHECK (igst_minor>=0),
  round_off_minor integer NOT NULL DEFAULT 0,
  total_minor bigint NOT NULL DEFAULT 0 CHECK (total_minor>=0),
  supply_type text NOT NULL DEFAULT 'inter_state' CHECK (supply_type IN ('intra_state','inter_state')),
  place_of_supply_state text,
  created_by uuid REFERENCES core.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id,id),
  UNIQUE (organization_id,number),
  FOREIGN KEY (organization_id,customer_id) REFERENCES core.parties(organization_id,id),
  FOREIGN KEY (organization_id,quotation_id) REFERENCES finance.quotations(organization_id,id)
);
CREATE INDEX IF NOT EXISTS sales_orders_org_date_idx ON finance.sales_orders(organization_id,order_date DESC,status);

CREATE TABLE IF NOT EXISTS finance.sales_order_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  sales_order_id uuid NOT NULL,
  product_id uuid,
  description text NOT NULL,
  hsn_code text,
  quantity integer NOT NULL CHECK (quantity>0),
  invoiced_quantity integer NOT NULL DEFAULT 0 CHECK (invoiced_quantity>=0),
  unit_price_minor bigint NOT NULL CHECK (unit_price_minor>=0),
  line_discount_minor bigint NOT NULL DEFAULT 0 CHECK (line_discount_minor>=0),
  gst_rate_bps integer NOT NULL DEFAULT 0 CHECK (gst_rate_bps BETWEEN 0 AND 10000),
  taxable_minor bigint NOT NULL DEFAULT 0 CHECK (taxable_minor>=0),
  cgst_minor bigint NOT NULL DEFAULT 0 CHECK (cgst_minor>=0),
  sgst_minor bigint NOT NULL DEFAULT 0 CHECK (sgst_minor>=0),
  igst_minor bigint NOT NULL DEFAULT 0 CHECK (igst_minor>=0),
  line_total_minor bigint NOT NULL DEFAULT 0 CHECK (line_total_minor>=0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id,id),
  FOREIGN KEY (organization_id,sales_order_id) REFERENCES finance.sales_orders(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,product_id) REFERENCES inventory.products(organization_id,id)
);
CREATE INDEX IF NOT EXISTS sales_order_lines_parent_idx ON finance.sales_order_lines(organization_id,sales_order_id);

CREATE TABLE IF NOT EXISTS inventory.stock_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  sales_order_id uuid NOT NULL,
  sales_order_line_id uuid NOT NULL,
  product_id uuid NOT NULL,
  quantity_reserved integer NOT NULL DEFAULT 0 CHECK (quantity_reserved>=0),
  quantity_shortfall integer NOT NULL DEFAULT 0 CHECK (quantity_shortfall>=0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id,sales_order_line_id),
  FOREIGN KEY (organization_id,sales_order_id) REFERENCES finance.sales_orders(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,sales_order_line_id) REFERENCES finance.sales_order_lines(organization_id,id) ON DELETE CASCADE,
  FOREIGN KEY (organization_id,product_id) REFERENCES inventory.products(organization_id,id)
);
CREATE INDEX IF NOT EXISTS stock_reservations_product_idx ON inventory.stock_reservations(organization_id,product_id);

ALTER TABLE finance.invoices ADD COLUMN IF NOT EXISTS sales_order_id uuid;
ALTER TABLE finance.invoice_lines ADD COLUMN IF NOT EXISTS sales_order_line_id uuid;
ALTER TABLE finance.invoice_lines ADD COLUMN IF NOT EXISTS line_discount_minor bigint NOT NULL DEFAULT 0 CHECK (line_discount_minor>=0);
ALTER TABLE finance.customer_receipts ADD COLUMN IF NOT EXISTS sales_order_id uuid;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='finance.invoices'::regclass AND conname='invoices_org_sales_order_fk') THEN
    ALTER TABLE finance.invoices ADD CONSTRAINT invoices_org_sales_order_fk FOREIGN KEY (organization_id,sales_order_id) REFERENCES finance.sales_orders(organization_id,id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='finance.invoice_lines'::regclass AND conname='invoice_lines_org_sales_order_line_fk') THEN
    ALTER TABLE finance.invoice_lines ADD CONSTRAINT invoice_lines_org_sales_order_line_fk FOREIGN KEY (organization_id,sales_order_line_id) REFERENCES finance.sales_order_lines(organization_id,id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='finance.customer_receipts'::regclass AND conname='customer_receipts_org_sales_order_fk') THEN
    ALTER TABLE finance.customer_receipts ADD CONSTRAINT customer_receipts_org_sales_order_fk FOREIGN KEY (organization_id,sales_order_id) REFERENCES finance.sales_orders(organization_id,id);
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS invoice_sales_order_idx ON finance.invoices(organization_id,sales_order_id) WHERE sales_order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS invoice_line_sales_order_idx ON finance.invoice_lines(organization_id,sales_order_line_id) WHERE sales_order_line_id IS NOT NULL;

