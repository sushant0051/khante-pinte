-- ============================================================================
-- KHANTE PINTE — Co-Owner Full Operational Control (Audited) + Strict Isolation
-- Co-Owner CAN add/edit/delete: orders, credits, credit_parties, menu_items,
-- delivery_zones, vouchers, business_transactions (all audited in owner_audit_logs)
-- Co-Owner CANNOT see: vendors, vendor_purchases, vendor_credit_entries,
-- cr_good_vendors, staff_members, staff_payments, rider_payouts, owner_audit_logs
-- ============================================================================

-- 1. MENU ITEMS: Allow Co-Owners to add/edit/delete (all actions audited)
DROP POLICY IF EXISTS "menu_owner_insert" ON public.menu_items;
CREATE POLICY "menu_owner_insert"
  ON public.menu_items FOR INSERT TO authenticated
  WITH CHECK (private.is_owner());

DROP POLICY IF EXISTS "menu_owner_update" ON public.menu_items;
CREATE POLICY "menu_owner_update"
  ON public.menu_items FOR UPDATE TO authenticated
  USING (private.is_owner())
  WITH CHECK (private.is_owner());

DROP POLICY IF EXISTS "menu_owner_delete" ON public.menu_items;
CREATE POLICY "menu_owner_delete"
  ON public.menu_items FOR DELETE TO authenticated
  USING (private.is_owner());

-- 2. DELIVERY ZONES: Allow Co-Owners to add/edit/delete (all actions audited)
DROP POLICY IF EXISTS "delivery_zones_owner_insert" ON public.delivery_zones;
CREATE POLICY "delivery_zones_owner_insert"
  ON public.delivery_zones FOR INSERT TO authenticated
  WITH CHECK (private.is_owner());

DROP POLICY IF EXISTS "delivery_zones_owner_update" ON public.delivery_zones;
CREATE POLICY "delivery_zones_owner_update"
  ON public.delivery_zones FOR UPDATE TO authenticated
  USING (private.is_owner())
  WITH CHECK (private.is_owner());

DROP POLICY IF EXISTS "delivery_zones_owner_delete" ON public.delivery_zones;
CREATE POLICY "delivery_zones_owner_delete"
  ON public.delivery_zones FOR DELETE TO authenticated
  USING (private.is_owner());

-- 3. VOUCHERS: Allow Co-Owners to add/edit/delete (all actions audited)
DROP POLICY IF EXISTS "vouchers_owner_insert" ON public.vouchers;
CREATE POLICY "vouchers_owner_insert"
  ON public.vouchers FOR INSERT TO authenticated
  WITH CHECK (private.is_owner());

DROP POLICY IF EXISTS "vouchers_owner_update" ON public.vouchers;
CREATE POLICY "vouchers_owner_update"
  ON public.vouchers FOR UPDATE TO authenticated
  USING (private.is_owner())
  WITH CHECK (private.is_owner());

DROP POLICY IF EXISTS "vouchers_owner_delete" ON public.vouchers;
CREATE POLICY "vouchers_owner_delete"
  ON public.vouchers FOR DELETE TO authenticated
  USING (private.is_owner());

-- 4. CREDIT PARTIES: Allow Co-Owners to delete too (all actions audited)
DROP POLICY IF EXISTS "credit_parties_primary_owner_delete" ON public.credit_parties;
CREATE POLICY "credit_parties_owner_delete"
  ON public.credit_parties FOR DELETE TO authenticated
  USING (private.is_owner());

-- 5. BUSINESS TRANSACTIONS (Expenses & Income): Allow Co-Owners (all actions audited)
DROP POLICY IF EXISTS "business_tx_primary_write" ON public.business_transactions;
CREATE POLICY "business_tx_owner_write"
  ON public.business_transactions FOR INSERT TO authenticated
  WITH CHECK (private.is_owner());

DROP POLICY IF EXISTS "business_tx_primary_update" ON public.business_transactions;
CREATE POLICY "business_tx_owner_update"
  ON public.business_transactions FOR UPDATE TO authenticated
  USING (private.is_owner())
  WITH CHECK (private.is_owner());

DROP POLICY IF EXISTS "business_tx_primary_delete" ON public.business_transactions;
CREATE POLICY "business_tx_owner_delete"
  ON public.business_transactions FOR DELETE TO authenticated
  USING (private.is_owner());

-- 6. STRICTLY HIDE STAFF & PAYROLL FROM CO-OWNERS (Primary Owner ONLY!)
DROP POLICY IF EXISTS "staff_members_owner_select" ON public.staff_members;
CREATE POLICY "staff_members_primary_select"
  ON public.staff_members FOR SELECT TO authenticated
  USING (private.is_primary_owner());

DROP POLICY IF EXISTS "staff_payments_owner_select" ON public.staff_payments;
CREATE POLICY "staff_payments_primary_select"
  ON public.staff_payments FOR SELECT TO authenticated
  USING (private.is_primary_owner());

DROP POLICY IF EXISTS "rider_payouts_select" ON public.rider_payouts;
CREATE POLICY "rider_payouts_select"
  ON public.rider_payouts FOR SELECT TO authenticated
  USING (
    private.is_primary_owner()
    OR rider_id IN (SELECT r.id FROM public.riders r WHERE r.user_id = (SELECT auth.uid()))
  );

NOTIFY pgrst, 'reload schema';
