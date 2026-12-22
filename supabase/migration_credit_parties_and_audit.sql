-- Credit Parties Directory + Primary Owner vs Co-Owner Security + Immutable Owner Audit Logs
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS owner_level text NOT NULL DEFAULT 'co_owner';

UPDATE public.profiles
SET owner_level = 'primary'
WHERE role = 'owner'
  AND (
    lower(email) = 'sushantchhetri815@gmail.com'
    OR NOT EXISTS (
      SELECT 1 FROM public.profiles WHERE role = 'owner' AND owner_level = 'primary'
    )
  );

CREATE OR REPLACE FUNCTION private.is_primary_owner()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = (SELECT auth.uid())
      AND role = 'owner'
      AND owner_level = 'primary'
  );
$$;

CREATE TABLE IF NOT EXISTS public.credit_parties (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name text NOT NULL,
  phone text NOT NULL DEFAULT '',
  address text NOT NULL DEFAULT '',
  credit_limit integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  note text NOT NULL DEFAULT '',
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_credit_parties_active_name
  ON public.credit_parties (is_active, full_name ASC);

ALTER TABLE public.credit_parties ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "credit_parties_select_staff" ON public.credit_parties;
CREATE POLICY "credit_parties_select_staff"
  ON public.credit_parties FOR SELECT TO authenticated
  USING (
    private.is_owner()
    OR (is_active = true AND EXISTS (SELECT 1 FROM public.riders r WHERE r.user_id = (SELECT auth.uid())))
  );

DROP POLICY IF EXISTS "credit_parties_primary_owner_insert" ON public.credit_parties;
CREATE POLICY "credit_parties_primary_owner_insert"
  ON public.credit_parties FOR INSERT TO authenticated WITH CHECK (private.is_primary_owner());

DROP POLICY IF EXISTS "credit_parties_primary_owner_update" ON public.credit_parties;
CREATE POLICY "credit_parties_primary_owner_update"
  ON public.credit_parties FOR UPDATE TO authenticated
  USING (private.is_primary_owner()) WITH CHECK (private.is_primary_owner());

DROP POLICY IF EXISTS "credit_parties_primary_owner_delete" ON public.credit_parties;
CREATE POLICY "credit_parties_primary_owner_delete"
  ON public.credit_parties FOR DELETE TO authenticated USING (private.is_primary_owner());

GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.credit_parties TO authenticated;
REVOKE ALL ON TABLE public.credit_parties FROM anon;

CREATE TABLE IF NOT EXISTS public.owner_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  actor_name text NOT NULL DEFAULT '',
  actor_email text NOT NULL DEFAULT '',
  actor_role text NOT NULL DEFAULT 'co_owner',
  action_type text NOT NULL,
  verb text NOT NULL DEFAULT 'changed',
  target_label text NOT NULL DEFAULT '',
  details text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_owner_audit_logs_created ON public.owner_audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_owner_audit_logs_actor_role ON public.owner_audit_logs (actor_role, created_at DESC);

ALTER TABLE public.owner_audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "audit_logs_primary_owner_select" ON public.owner_audit_logs;
CREATE POLICY "audit_logs_primary_owner_select"
  ON public.owner_audit_logs FOR SELECT TO authenticated USING (private.is_primary_owner());

DROP POLICY IF EXISTS "audit_logs_owner_insert" ON public.owner_audit_logs;
CREATE POLICY "audit_logs_owner_insert"
  ON public.owner_audit_logs FOR INSERT TO authenticated
  WITH CHECK (private.is_owner() AND actor_id = (SELECT auth.uid()));

GRANT SELECT, INSERT ON TABLE public.owner_audit_logs TO authenticated;
REVOKE ALL ON TABLE public.owner_audit_logs FROM anon;

NOTIFY pgrst, 'reload schema';
