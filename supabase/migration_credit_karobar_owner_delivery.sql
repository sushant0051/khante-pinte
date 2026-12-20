-- 1. Orders: Owner Self Delivery + Owner Credit + Rider Credit Ledger Columns
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS delivered_by_owner boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS delivered_by_name text,
  ADD COLUMN IF NOT EXISTS credit_type text NOT NULL DEFAULT 'none'
    CHECK (credit_type IN ('none', 'owner_credit', 'rider_credit')),
  ADD COLUMN IF NOT EXISTS credit_status text NOT NULL DEFAULT 'none'
    CHECK (credit_status IN ('none', 'unpaid', 'partial', 'paid', 'deducted_from_salary')),
  ADD COLUMN IF NOT EXISTS credit_party_name text,
  ADD COLUMN IF NOT EXISTS credit_party_phone text,
  ADD COLUMN IF NOT EXISTS credit_paid_amount integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS credit_due_at timestamptz,
  ADD COLUMN IF NOT EXISTS credit_paid_at timestamptz,
  ADD COLUMN IF NOT EXISTS credit_note text,
  ADD COLUMN IF NOT EXISTS credit_deducted_payout_id uuid REFERENCES public.rider_payouts(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_orders_credit_active
  ON public.orders (credit_type, credit_status, credit_due_at)
  WHERE credit_type <> 'none';

-- 2. Store Settings: Owner Profile & Configurable Rider Credit Due Period (default 90 days = 3 months)
ALTER TABLE public.store_settings
  ADD COLUMN IF NOT EXISTS rider_credit_due_days integer NOT NULL DEFAULT 90,
  ADD COLUMN IF NOT EXISTS owner_display_name text NOT NULL DEFAULT 'Owner',
  ADD COLUMN IF NOT EXISTS business_phone text NOT NULL DEFAULT '9822551213',
  ADD COLUMN IF NOT EXISTS business_address text NOT NULL DEFAULT 'Biratnagar, Morang, Nepal';

-- 3. Rider Payouts: Track Overdue Rider Credit Salary Deductions
ALTER TABLE public.rider_payouts
  ADD COLUMN IF NOT EXISTS credit_deduction integer NOT NULL DEFAULT 0;

-- 4. Business Transactions (Karobar-style Expenses & Other Income Ledger)
CREATE TABLE IF NOT EXISTS public.business_transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tx_type text NOT NULL CHECK (tx_type IN ('expense', 'other_income')),
  category text NOT NULL DEFAULT 'General',
  title text NOT NULL,
  amount integer NOT NULL CHECK (amount >= 0),
  payment_mode text NOT NULL DEFAULT 'Cash',
  party_name text,
  note text,
  tx_date date NOT NULL DEFAULT CURRENT_DATE,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_business_transactions_type_date
  ON public.business_transactions (tx_type, tx_date DESC);

ALTER TABLE public.business_transactions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "owners_manage_business_transactions" ON public.business_transactions;
CREATE POLICY "owners_manage_business_transactions"
  ON public.business_transactions
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = (SELECT auth.uid()) AND p.role = 'owner'
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.profiles p
      WHERE p.id = (SELECT auth.uid()) AND p.role = 'owner'
    )
  );
