-- ============================================================================
-- KHANTE PINTE — Per-Shift Sequential Order Counter (Asia/Kathmandu / NPT)
-- Keeps existing order_code (e.g. KP-482910) untouched and adds an atomic
-- daily_order_number (1, 2, 3...) that runs continuously across the late-night
-- restaurant shift (9:00 PM – 4:00 AM NPT) and resets to 1 at 6:00 AM NPT
-- before the next day's shift begins.
-- ============================================================================

-- 1. Add shift/daily counter columns to public.orders
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS daily_order_date date,
  ADD COLUMN IF NOT EXISTS daily_order_number integer;

-- 2. Atomic per-shift counter table (prevents duplicates under concurrent orders)
CREATE TABLE IF NOT EXISTS public.daily_order_counters (
  order_date date PRIMARY KEY,
  last_number integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.daily_order_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.daily_order_counters FROM public, anon, authenticated;

-- 3. Backfill / align existing orders by restaurant shift date (6:00 AM NPT cutoff)
DROP INDEX IF EXISTS public.idx_orders_daily_order_number;

WITH numbered AS (
  SELECT
    id,
    ((created_at AT TIME ZONE 'Asia/Kathmandu') - interval '6 hours')::date AS shift_date,
    ROW_NUMBER() OVER (
      PARTITION BY ((created_at AT TIME ZONE 'Asia/Kathmandu') - interval '6 hours')::date
      ORDER BY created_at ASC, id ASC
    )::integer AS seq_num
  FROM public.orders
)
UPDATE public.orders o
SET
  daily_order_date = n.shift_date,
  daily_order_number = n.seq_num
FROM numbered n
WHERE o.id = n.id
  AND (
    o.daily_order_date IS DISTINCT FROM n.shift_date
    OR o.daily_order_number IS DISTINCT FROM n.seq_num
  );

-- Rebuild daily_order_counters from the shift-aligned sequence
DELETE FROM public.daily_order_counters;
INSERT INTO public.daily_order_counters (order_date, last_number, updated_at)
SELECT
  daily_order_date,
  MAX(daily_order_number),
  now()
FROM public.orders
WHERE daily_order_date IS NOT NULL
  AND daily_order_number IS NOT NULL
GROUP BY daily_order_date;

-- 4. Unique index per restaurant shift date + daily order number
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_daily_order_number
  ON public.orders (daily_order_date, daily_order_number)
  WHERE daily_order_date IS NOT NULL AND daily_order_number IS NOT NULL;

-- 5. BEFORE INSERT trigger so Customer, Owner, and Rider orders all get a shift counter
CREATE OR REPLACE FUNCTION public.assign_daily_order_number()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_shift_date date;
  v_next_num integer;
BEGIN
  -- Shift cutoff at 6:00 AM NPT: 9:00 PM – 4:00 AM stays in one continuous shift,
  -- and the counter resets to 1 at 6:00 AM NPT before the next day's shift starts.
  v_shift_date := ((COALESCE(NEW.created_at, now()) AT TIME ZONE 'Asia/Kathmandu') - interval '6 hours')::date;

  IF NEW.daily_order_number IS NULL OR NEW.daily_order_number <= 0 THEN
    INSERT INTO public.daily_order_counters (order_date, last_number, updated_at)
    VALUES (v_shift_date, 1, now())
    ON CONFLICT (order_date) DO UPDATE
      SET last_number = public.daily_order_counters.last_number + 1,
          updated_at = now()
    RETURNING last_number INTO v_next_num;

    NEW.daily_order_date := v_shift_date;
    NEW.daily_order_number := v_next_num;
  ELSE
    NEW.daily_order_date := COALESCE(NEW.daily_order_date, v_shift_date);
    INSERT INTO public.daily_order_counters (order_date, last_number, updated_at)
    VALUES (NEW.daily_order_date, NEW.daily_order_number, now())
    ON CONFLICT (order_date) DO UPDATE
      SET last_number = GREATEST(public.daily_order_counters.last_number, EXCLUDED.last_number),
          updated_at = now();
  END IF;

  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_assign_daily_order_number ON public.orders;
CREATE TRIGGER trg_assign_daily_order_number
  BEFORE INSERT ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.assign_daily_order_number();

REVOKE EXECUTE ON FUNCTION public.assign_daily_order_number() FROM public, anon, authenticated;
