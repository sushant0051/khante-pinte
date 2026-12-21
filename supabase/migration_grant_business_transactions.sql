-- Fix permission denied for table business_transactions (RLS already restricts to Owners via private.is_owner())
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.business_transactions TO authenticated;
REVOKE ALL ON TABLE public.business_transactions FROM anon;
NOTIFY pgrst, 'reload schema';
