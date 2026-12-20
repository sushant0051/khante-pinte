ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_payment_method_check;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_payment_method_check
  CHECK (payment_method = ANY (ARRAY[
    'esewa'::text,
    'khalti'::text,
    'mobile_bank'::text,
    'cod'::text,
    'owner_comp'::text,
    'rider_deduct'::text,
    'owner_credit'::text,
    'rider_credit'::text
  ]));
