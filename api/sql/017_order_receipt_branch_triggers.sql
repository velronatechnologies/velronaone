-- Branch defaults must be set before money-account lookup for customer
-- receipts. PostgreSQL executes same-timing triggers alphabetically; the
-- legacy customer_receipts_* trigger sorted before fill_record_branch and
-- therefore attempted account lookup with a NULL branch.
DROP TRIGGER IF EXISTS customer_receipts_assign_money_account ON finance.customer_receipts;
DROP TRIGGER IF EXISTS z_customer_receipts_assign_money_account ON finance.customer_receipts;
CREATE TRIGGER z_customer_receipts_assign_money_account
  BEFORE INSERT OR UPDATE ON finance.customer_receipts
  FOR EACH ROW EXECUTE FUNCTION finance.assign_money_account();
