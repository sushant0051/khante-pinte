-- Performance indexes + RLS initPlan optimization for faster Owner & Rider queries
CREATE INDEX IF NOT EXISTS idx_orders_rider_created
  ON public.orders (rider_id, created_at DESC)
  WHERE rider_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_orders_status_created
  ON public.orders (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_vendor_purchases_purchased_at
  ON public.vendor_purchases (purchased_at DESC);

CREATE INDEX IF NOT EXISTS idx_business_transactions_date_created
  ON public.business_transactions (tx_date DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_menu_items_available_sort
  ON public.menu_items (available, sort_order ASC);

DROP POLICY IF EXISTS "Owners manage vendors" ON public.vendors;
CREATE POLICY "Owners manage vendors"
  ON public.vendors
  FOR ALL
  TO authenticated
  USING (private.is_owner())
  WITH CHECK (private.is_owner());

DROP POLICY IF EXISTS "Owners manage vendor purchases" ON public.vendor_purchases;
CREATE POLICY "Owners manage vendor purchases"
  ON public.vendor_purchases
  FOR ALL
  TO authenticated
  USING (private.is_owner())
  WITH CHECK (private.is_owner());

DROP POLICY IF EXISTS "owners_manage_business_transactions" ON public.business_transactions;
CREATE POLICY "owners_manage_business_transactions"
  ON public.business_transactions
  FOR ALL
  TO authenticated
  USING (private.is_owner())
  WITH CHECK (private.is_owner());

DROP POLICY IF EXISTS "Users can view own profile" ON public.profiles;

DROP POLICY IF EXISTS "Users can insert own profile" ON public.profiles;
CREATE POLICY "Users can insert own profile"
  ON public.profiles
  FOR INSERT
  TO authenticated
  WITH CHECK ((SELECT auth.uid()) = id);
