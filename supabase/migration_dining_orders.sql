-- Allow Dining Order (Khante Pinte Office) as a valid delivery_ride_type on public.orders
ALTER TABLE public.orders DROP CONSTRAINT IF EXISTS orders_delivery_ride_type_check;
ALTER TABLE public.orders ADD CONSTRAINT orders_delivery_ride_type_check
  CHECK (delivery_ride_type IN ('short', 'long', 'pickup', 'dining'));
