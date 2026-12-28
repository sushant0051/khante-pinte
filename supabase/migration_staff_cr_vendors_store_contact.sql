-- ============================================================================
-- KHANTE PINTE — Migration: Staff & Salary Management, CR Vendor Credit Ledger,
-- Co-Owner Strict Vendor Isolation + Credit Edit Rights, and Dynamic Store
-- Auto Hours / WhatsApp / Contact Numbers
-- ============================================================================

-- 1. STORE SETTINGS: Owner-editable Auto Open/Close Time, WhatsApp & Contact Numbers
ALTER TABLE public.store_settings
  ADD COLUMN IF NOT EXISTS auto_open_time text NOT NULL DEFAULT '21:00',
  ADD COLUMN IF NOT EXISTS auto_close_time text NOT NULL DEFAULT '04:00',
  ADD COLUMN IF NOT EXISTS whatsapp_number text NOT NULL DEFAULT '9804364438',
  ADD COLUMN IF NOT EXISTS secondary_phone text NOT NULL DEFAULT '9849073408',
  ADD COLUMN IF NOT EXISTS contact_label_primary text NOT NULL DEFAULT 'Kitchen Desk',
  ADD COLUMN IF NOT EXISTS contact_label_secondary text NOT NULL DEFAULT 'Delivery Support';

-- 2. STAFF MEMBERS TABLE (Cooks, Riders, Kitchen Helpers, Cashiers, Custom Roles)
CREATE TABLE IF NOT EXISTS public.staff_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name text NOT NULL,
  role text NOT NULL DEFAULT 'cook',
  phone text NOT NULL DEFAULT '',
  pay_type text NOT NULL DEFAULT 'monthly' CHECK (pay_type IN ('monthly', 'daily', 'weekly', 'custom')),
  base_salary integer NOT NULL DEFAULT 0 CHECK (base_salary >= 0),
  is_active boolean NOT NULL DEFAULT true,
  joined_date date NOT NULL DEFAULT CURRENT_DATE,
  note text NOT NULL DEFAULT '',
  linked_rider_id uuid REFERENCES public.riders(id) ON DELETE SET NULL,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_staff_members_role_active
  ON public.staff_members (role, is_active, full_name ASC);
CREATE INDEX IF NOT EXISTS idx_staff_members_linked_rider
  ON public.staff_members (linked_rider_id) WHERE linked_rider_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_staff_members_created_by
  ON public.staff_members (created_by) WHERE created_by IS NOT NULL;

ALTER TABLE public.staff_members ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "staff_members_owner_select" ON public.staff_members;
CREATE POLICY "staff_members_owner_select"
  ON public.staff_members FOR SELECT TO authenticated
  USING (private.is_owner());

DROP POLICY IF EXISTS "staff_members_primary_insert" ON public.staff_members;
CREATE POLICY "staff_members_primary_insert"
  ON public.staff_members FOR INSERT TO authenticated
  WITH CHECK (private.is_primary_owner());

DROP POLICY IF EXISTS "staff_members_primary_update" ON public.staff_members;
CREATE POLICY "staff_members_primary_update"
  ON public.staff_members FOR UPDATE TO authenticated
  USING (private.is_primary_owner())
  WITH CHECK (private.is_primary_owner());

DROP POLICY IF EXISTS "staff_members_primary_delete" ON public.staff_members;
CREATE POLICY "staff_members_primary_delete"
  ON public.staff_members FOR DELETE TO authenticated
  USING (private.is_primary_owner());

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.staff_members TO authenticated;
GRANT ALL ON TABLE public.staff_members TO service_role;
REVOKE ALL ON TABLE public.staff_members FROM anon;

-- 3. STAFF PAYMENTS / SALARY & ADVANCE LEDGER
CREATE TABLE IF NOT EXISTS public.staff_payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  staff_id uuid NOT NULL REFERENCES public.staff_members(id) ON DELETE CASCADE,
  payment_type text NOT NULL DEFAULT 'salary' CHECK (payment_type IN ('salary', 'advance', 'bonus', 'wage', 'other')),
  amount integer NOT NULL CHECK (amount > 0),
  payment_mode text NOT NULL DEFAULT 'Cash',
  paid_date date NOT NULL DEFAULT CURRENT_DATE,
  note text NOT NULL DEFAULT '',
  paid_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_staff_payments_staff_date
  ON public.staff_payments (staff_id, paid_date DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_staff_payments_paid_date
  ON public.staff_payments (paid_date DESC);
CREATE INDEX IF NOT EXISTS idx_staff_payments_paid_by
  ON public.staff_payments (paid_by) WHERE paid_by IS NOT NULL;

ALTER TABLE public.staff_payments ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "staff_payments_owner_select" ON public.staff_payments;
CREATE POLICY "staff_payments_owner_select"
  ON public.staff_payments FOR SELECT TO authenticated
  USING (private.is_owner());

DROP POLICY IF EXISTS "staff_payments_primary_insert" ON public.staff_payments;
CREATE POLICY "staff_payments_primary_insert"
  ON public.staff_payments FOR INSERT TO authenticated
  WITH CHECK (private.is_primary_owner());

DROP POLICY IF EXISTS "staff_payments_primary_update" ON public.staff_payments;
CREATE POLICY "staff_payments_primary_update"
  ON public.staff_payments FOR UPDATE TO authenticated
  USING (private.is_primary_owner())
  WITH CHECK (private.is_primary_owner());

DROP POLICY IF EXISTS "staff_payments_primary_delete" ON public.staff_payments;
CREATE POLICY "staff_payments_primary_delete"
  ON public.staff_payments FOR DELETE TO authenticated
  USING (private.is_primary_owner());

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.staff_payments TO authenticated;
GRANT ALL ON TABLE public.staff_payments TO service_role;
REVOKE ALL ON TABLE public.staff_payments FROM anon;

-- 4. CR VENDORS UPGRADE + STRICT PRIMARY-OWNER-ONLY VENDOR VISIBILITY
ALTER TABLE public.vendors
  ADD COLUMN IF NOT EXISTS opening_balance integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS credit_days integer NOT NULL DEFAULT 30;

ALTER TABLE public.vendor_purchases
  ADD COLUMN IF NOT EXISTS payment_status text NOT NULL DEFAULT 'paid' CHECK (payment_status IN ('paid', 'credit', 'partial')),
  ADD COLUMN IF NOT EXISTS paid_amount numeric NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS due_date date;

UPDATE public.vendor_purchases
SET paid_amount = total_cost
WHERE payment_status = 'paid' AND paid_amount = 0 AND total_cost > 0;

-- Strictly hide vendors & vendor_purchases from Authorized Co-Owners!
DROP POLICY IF EXISTS "vendors_owner_select" ON public.vendors;
CREATE POLICY "vendors_owner_select"
  ON public.vendors FOR SELECT TO authenticated
  USING (private.is_primary_owner());

DROP POLICY IF EXISTS "vendor_purchases_owner_select" ON public.vendor_purchases;
CREATE POLICY "vendor_purchases_owner_select"
  ON public.vendor_purchases FOR SELECT TO authenticated
  USING (private.is_primary_owner());

-- Dedicated CR Vendor Credit Bills & Vendor Payments Out Ledger (Primary Owner ONLY)
CREATE TABLE IF NOT EXISTS public.vendor_credit_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id uuid NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  entry_type text NOT NULL CHECK (entry_type IN ('credit_bill', 'payment_out')),
  title text NOT NULL,
  amount integer NOT NULL CHECK (amount > 0),
  paid_amount integer NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  status text NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid', 'partial', 'paid', 'settled')),
  payment_mode text NOT NULL DEFAULT 'Credit',
  invoice_no text NOT NULL DEFAULT '',
  entry_date date NOT NULL DEFAULT CURRENT_DATE,
  due_date date,
  note text NOT NULL DEFAULT '',
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_vendor_credit_entries_vendor_date
  ON public.vendor_credit_entries (vendor_id, entry_date DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_vendor_credit_entries_unpaid
  ON public.vendor_credit_entries (status, due_date) WHERE entry_type = 'credit_bill' AND status <> 'paid';
CREATE INDEX IF NOT EXISTS idx_vendor_credit_entries_created_by
  ON public.vendor_credit_entries (created_by) WHERE created_by IS NOT NULL;

ALTER TABLE public.vendor_credit_entries ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "vendor_credit_entries_primary_select" ON public.vendor_credit_entries;
CREATE POLICY "vendor_credit_entries_primary_select"
  ON public.vendor_credit_entries FOR SELECT TO authenticated
  USING (private.is_primary_owner());

DROP POLICY IF EXISTS "vendor_credit_entries_primary_insert" ON public.vendor_credit_entries;
CREATE POLICY "vendor_credit_entries_primary_insert"
  ON public.vendor_credit_entries FOR INSERT TO authenticated
  WITH CHECK (private.is_primary_owner());

DROP POLICY IF EXISTS "vendor_credit_entries_primary_update" ON public.vendor_credit_entries;
CREATE POLICY "vendor_credit_entries_primary_update"
  ON public.vendor_credit_entries FOR UPDATE TO authenticated
  USING (private.is_primary_owner())
  WITH CHECK (private.is_primary_owner());

DROP POLICY IF EXISTS "vendor_credit_entries_primary_delete" ON public.vendor_credit_entries;
CREATE POLICY "vendor_credit_entries_primary_delete"
  ON public.vendor_credit_entries FOR DELETE TO authenticated
  USING (private.is_primary_owner());

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.vendor_credit_entries TO authenticated;
GRANT ALL ON TABLE public.vendor_credit_entries TO service_role;
REVOKE ALL ON TABLE public.vendor_credit_entries FROM anon;

-- 5. CO-OWNER CREDIT PARTY ADD/EDIT RIGHTS (Delete stays Primary Owner only; all edits audited)
DROP POLICY IF EXISTS "credit_parties_primary_owner_insert" ON public.credit_parties;
CREATE POLICY "credit_parties_owner_insert"
  ON public.credit_parties FOR INSERT TO authenticated
  WITH CHECK (private.is_owner());

DROP POLICY IF EXISTS "credit_parties_primary_owner_update" ON public.credit_parties;
CREATE POLICY "credit_parties_owner_update"
  ON public.credit_parties FOR UPDATE TO authenticated
  USING (private.is_owner())
  WITH CHECK (private.is_owner());

-- 6. REALTIME PUBLICATION FOR NEW TABLES
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'staff_members'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.staff_members;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'staff_payments'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.staff_payments;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'vendor_credit_entries'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.vendor_credit_entries;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
