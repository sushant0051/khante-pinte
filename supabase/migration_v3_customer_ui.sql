-- Allow 3rd Customer UI View ('v3') in store_settings
ALTER TABLE public.store_settings
  DROP CONSTRAINT IF EXISTS store_settings_customer_ui_mode_check;

ALTER TABLE public.store_settings
  ADD CONSTRAINT store_settings_customer_ui_mode_check
  CHECK (customer_ui_mode IN ('v1', 'v2', 'v3'));

NOTIFY pgrst, 'reload schema';
