-- ============================================================================
-- KHANTE PINTE — Separate CR Good Vendor Table (Primary Owner Only)
-- Standalone credit ledger for goods/items taken on credit for a period of time
-- Completely separate from Inventory Vendors — no vendor profile setup needed
-- ============================================================================

CREATE TABLE IF NOT EXISTS public.cr_good_vendors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_name text NOT NULL,
  phone text NOT NULL DEFAULT '',
  item_details text NOT NULL DEFAULT '',
  amount integer NOT NULL CHECK (amount > 0),
  paid_amount integer NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
  status text NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid', 'partial', 'paid')),
  payment_mode text NOT NULL DEFAULT 'Credit',
  taken_date date NOT NULL DEFAULT CURRENT_DATE,
  due_date date,
  paid_at timestamptz,
  note text NOT NULL DEFAULT '',
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_cr_good_vendors_status_date
  ON public.cr_good_vendors (status, taken_date DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_cr_good_vendors_due_date
  ON public.cr_good_vendors (due_date) WHERE status <> 'paid' AND due_date IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cr_good_vendors_created_by
  ON public.cr_good_vendors (created_by) WHERE created_by IS NOT NULL;

ALTER TABLE public.cr_good_vendors ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "cr_good_vendors_primary_select" ON public.cr_good_vendors;
CREATE POLICY "cr_good_vendors_primary_select"
  ON public.cr_good_vendors FOR SELECT TO authenticated
  USING (private.is_primary_owner());

DROP POLICY IF EXISTS "cr_good_vendors_primary_insert" ON public.cr_good_vendors;
CREATE POLICY "cr_good_vendors_primary_insert"
  ON public.cr_good_vendors FOR INSERT TO authenticated
  WITH CHECK (private.is_primary_owner());

DROP POLICY IF EXISTS "cr_good_vendors_primary_update" ON public.cr_good_vendors;
CREATE POLICY "cr_good_vendors_primary_update"
  ON public.cr_good_vendors FOR UPDATE TO authenticated
  USING (private.is_primary_owner())
  WITH CHECK (private.is_primary_owner());

DROP POLICY IF EXISTS "cr_good_vendors_primary_delete" ON public.cr_good_vendors;
CREATE POLICY "cr_good_vendors_primary_delete"
  ON public.cr_good_vendors FOR DELETE TO authenticated
  USING (private.is_primary_owner());

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.cr_good_vendors TO authenticated;
GRANT ALL ON TABLE public.cr_good_vendors TO service_role;
REVOKE ALL ON TABLE public.cr_good_vendors FROM anon;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'cr_good_vendors'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.cr_good_vendors;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
