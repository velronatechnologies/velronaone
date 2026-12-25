-- Read-only reporting indexes. These are additive and safe to replay.
CREATE INDEX IF NOT EXISTS invoices_org_issued_status_report_idx
  ON finance.invoices(organization_id, issued_at DESC, status);
CREATE INDEX IF NOT EXISTS purchases_org_date_status_report_idx
  ON finance.purchases(organization_id, purchase_date DESC, status);
CREATE INDEX IF NOT EXISTS purchases_org_due_status_report_idx
  ON finance.purchases(organization_id, due_date, status);
CREATE INDEX IF NOT EXISTS customer_receipts_org_date_report_idx
  ON finance.customer_receipts(organization_id, received_at DESC);
CREATE INDEX IF NOT EXISTS supplier_payments_org_date_report_idx
  ON finance.supplier_payments(organization_id, paid_at DESC);
CREATE INDEX IF NOT EXISTS stock_movements_org_type_date_report_idx
  ON inventory.stock_movements(organization_id, movement_type, created_at DESC);
CREATE INDEX IF NOT EXISTS invoice_lines_org_product_report_idx
  ON finance.invoice_lines(organization_id, product_id, invoice_id);
