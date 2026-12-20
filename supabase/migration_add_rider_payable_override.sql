-- Allow Owner to customize a rider's live payable amount / adjustment before payout settlement
ALTER TABLE public.riders
  ADD COLUMN IF NOT EXISTS custom_payable_amount integer DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS payable_adjustment integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS payable_note text NOT NULL DEFAULT '';
