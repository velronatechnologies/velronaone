CREATE TABLE IF NOT EXISTS core.subscriptions (
  organization_id uuid PRIMARY KEY REFERENCES core.organizations(id) ON DELETE CASCADE,
  plan text NOT NULL DEFAULT 'starter' CHECK (plan IN ('starter','growth','multi_branch')),
  status text NOT NULL DEFAULT 'trialing' CHECK (status IN ('trialing','active','past_due','read_only','cancelled')),
  billing_cycle text NOT NULL DEFAULT 'annual' CHECK (billing_cycle IN ('monthly','annual')),
  trial_ends_at timestamptz,
  period_start timestamptz,
  period_end timestamptz,
  grace_until timestamptz,
  founding boolean NOT NULL DEFAULT false,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  razorpay_customer_id text,
  razorpay_subscription_id text,
  razorpay_plan_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Preserve each existing workspace's current license end date. This migration
-- is safe to replay and never extends or shortens an already-created trial.
INSERT INTO core.subscriptions(organization_id,status,trial_ends_at,period_start,period_end)
SELECT l.organization_id,
       CASE WHEN l.status='active' THEN 'active' ELSE 'trialing' END,
       CASE WHEN l.status='trial' THEN l.expires_at ELSE NULL END,
       CASE WHEN l.status='active' THEN now() ELSE NULL END,
       CASE WHEN l.status='active' THEN l.expires_at ELSE NULL END
FROM core.licenses l
ON CONFLICT (organization_id) DO NOTHING;
CREATE INDEX IF NOT EXISTS subscriptions_status_end_idx ON core.subscriptions(status,trial_ends_at,period_end);
CREATE UNIQUE INDEX IF NOT EXISTS subscriptions_razorpay_subscription_unique_idx ON core.subscriptions(razorpay_subscription_id) WHERE razorpay_subscription_id IS NOT NULL;
ALTER TABLE core.subscriptions ADD COLUMN IF NOT EXISTS pending_plan text CHECK (pending_plan IS NULL OR pending_plan IN ('starter','growth','multi_branch'));
ALTER TABLE core.subscriptions ADD COLUMN IF NOT EXISTS pending_billing_cycle text CHECK (pending_billing_cycle IS NULL OR pending_billing_cycle IN ('monthly','annual'));
ALTER TABLE core.subscriptions ADD COLUMN IF NOT EXISTS pending_effective_at timestamptz;

CREATE TABLE IF NOT EXISTS core.subscription_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES core.organizations(id) ON DELETE CASCADE,
  plan text NOT NULL CHECK (plan IN ('starter','growth','multi_branch')),
  billing_cycle text NOT NULL CHECK (billing_cycle IN ('monthly','annual')),
  status text NOT NULL CHECK (status IN ('created','authorized','captured','failed','refunded')),
  taxable_paise bigint NOT NULL CHECK (taxable_paise >= 0),
  cgst_paise bigint NOT NULL DEFAULT 0 CHECK (cgst_paise >= 0),
  sgst_paise bigint NOT NULL DEFAULT 0 CHECK (sgst_paise >= 0),
  igst_paise bigint NOT NULL DEFAULT 0 CHECK (igst_paise >= 0),
  total_paise bigint NOT NULL CHECK (total_paise >= 0),
  razorpay_customer_id text,
  razorpay_subscription_id text,
  razorpay_payment_id text,
  razorpay_order_id text,
  receipt_number text NOT NULL,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id,receipt_number)
);
CREATE UNIQUE INDEX IF NOT EXISTS subscription_payments_razorpay_payment_idx
  ON core.subscription_payments(razorpay_payment_id) WHERE razorpay_payment_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS subscription_payments_org_date_idx ON core.subscription_payments(organization_id,created_at DESC);

CREATE TABLE IF NOT EXISTS core.razorpay_webhook_events (
  event_key text PRIMARY KEY,
  organization_id uuid REFERENCES core.organizations(id) ON DELETE SET NULL,
  event_type text NOT NULL,
  raw_event jsonb NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now(),
  processing_result text NOT NULL DEFAULT 'received'
);
