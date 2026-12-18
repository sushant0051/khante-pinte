-- Fix infinite recursion (42P17) on public.profiles UPDATE by removing self-referential
-- policy subquery and using SECURITY DEFINER on guard_profile_privileged_columns().

create or replace function public.guard_profile_privileged_columns()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  jwt_role text := coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), auth.role());
begin
  if jwt_role in ('authenticated', 'anon') then
    if not private.is_owner() then
      new.role := old.role;
      new.reward_points := old.reward_points;
    end if;
  end if;
  return new;
end;
$$;

drop policy if exists "profiles_update_own" on public.profiles;
drop policy if exists "Users can update own profile" on public.profiles;

create policy "profiles_update_own"
  on public.profiles
  for update
  to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);
