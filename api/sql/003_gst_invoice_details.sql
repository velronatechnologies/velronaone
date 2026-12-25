-- GST line detail is added in place so existing invoice IDs, payments and
-- stock references remain valid.
ALTER TABLE finance.invoices
  ADD COLUMN IF NOT EXISTS place_of_supply_state text,
  ADD COLUMN IF NOT EXISTS supply_type text NOT NULL DEFAULT 'intra_state',
  ADD COLUMN IF NOT EXISTS round_off_minor integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS total_words text,
  ADD COLUMN IF NOT EXISTS public_share_token_hash text,
  ADD COLUMN IF NOT EXISTS public_share_expires_at timestamptz;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='finance.invoices'::regclass AND conname='invoices_supply_type_check') THEN
    ALTER TABLE finance.invoices ADD CONSTRAINT invoices_supply_type_check
      CHECK (supply_type IN ('intra_state','inter_state'));
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS invoices_share_token_hash_idx
  ON finance.invoices(public_share_token_hash) WHERE public_share_token_hash IS NOT NULL;

ALTER TABLE finance.invoice_lines
  ADD COLUMN IF NOT EXISTS hsn_code text,
  ADD COLUMN IF NOT EXISTS gst_rate_bps integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS taxable_minor bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cgst_rate_bps integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cgst_minor bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS sgst_rate_bps integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS sgst_minor bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS igst_rate_bps integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS igst_minor bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS line_total_minor bigint NOT NULL DEFAULT 0;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='finance.invoice_lines'::regclass AND conname='invoice_lines_gst_rate_check') THEN
    ALTER TABLE finance.invoice_lines ADD CONSTRAINT invoice_lines_gst_rate_check
      CHECK (gst_rate_bps BETWEEN 0 AND 10000);
  END IF;
END $$;

-- Existing product references remain linked; historical lines receive their
-- product tax metadata without rewriting invoice totals.
UPDATE finance.invoice_lines l
SET hsn_code=COALESCE(l.hsn_code,p.hsn_code),
    gst_rate_bps=CASE WHEN l.gst_rate_bps=0 THEN COALESCE(p.gst_rate_bps,0) ELSE l.gst_rate_bps END,
    taxable_minor=CASE WHEN l.taxable_minor=0 THEN l.quantity*l.unit_price_minor ELSE l.taxable_minor END,
    line_total_minor=CASE WHEN l.line_total_minor=0 THEN l.quantity*l.unit_price_minor ELSE l.line_total_minor END
FROM inventory.products p
WHERE p.organization_id=l.organization_id AND p.id=l.product_id;

UPDATE finance.invoice_lines
SET taxable_minor=quantity*unit_price_minor,
    line_total_minor=quantity*unit_price_minor
WHERE taxable_minor=0 OR line_total_minor=0;
