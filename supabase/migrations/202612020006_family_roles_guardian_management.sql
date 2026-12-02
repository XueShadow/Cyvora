alter table public.family_members
  drop constraint if exists family_members_role_check;

update public.family_members
set role = 'ADULT_MEMBER'
where role = 'member';

alter table public.family_members
  add constraint family_members_role_check
  check (role in ('owner', 'GUARDIAN', 'ADULT_MEMBER', 'CHILD_MEMBER'));

drop policy if exists family_members_delete_member
  on public.family_members;
create policy family_members_delete_member
  on public.family_members
for delete to authenticated
using (
  (
    role <> 'owner'
    and private.is_family_owner(family_id)
  )
  or (
    user_id = (select auth.uid())
    and role <> 'owner'
  )
);

alter table public.family_invites
  add column role text not null default 'ADULT_MEMBER'
    check (role in ('GUARDIAN', 'ADULT_MEMBER', 'CHILD_MEMBER'));

create or replace function private.is_family_manager(target_family_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.family_members member
    where member.family_id = target_family_id
      and member.user_id = (select auth.uid())
      and member.role in ('owner', 'GUARDIAN')
  );
$$;

revoke all on function private.is_family_manager(uuid)
  from public, anon;
grant execute on function private.is_family_manager(uuid)
  to authenticated, service_role;

drop policy if exists mvp_parental_controls_family
  on public.parental_controls;
create policy mvp_parental_controls_family
  on public.parental_controls
for select to authenticated
using (
  (
    target_member_user_id = (select auth.uid())
    and private.is_family_member(family_id)
  )
  or (
    private.is_family_manager(family_id)
    and private.has_active_family_consent(
      family_id,
      target_member_user_id,
      'PARENTAL_POLICY'
    )
  )
);

drop policy if exists family_invites_select_owner
  on public.family_invites;
drop policy if exists family_invites_select_manager
  on public.family_invites;
create policy family_invites_select_manager
  on public.family_invites
for select to authenticated
using (private.is_family_manager(family_id));

drop policy if exists mvp_parental_controls_owner_insert
  on public.parental_controls;
drop policy if exists mvp_parental_controls_owner_update
  on public.parental_controls;
drop policy if exists mvp_parental_controls_owner_delete
  on public.parental_controls;
drop policy if exists mvp_parental_controls_manager_insert
  on public.parental_controls;
drop policy if exists mvp_parental_controls_manager_update
  on public.parental_controls;
drop policy if exists mvp_parental_controls_manager_delete
  on public.parental_controls;

create policy mvp_parental_controls_manager_insert
  on public.parental_controls
for insert to authenticated
with check (
  private.is_family_manager(family_id)
  and exists (
    select 1
    from public.families family
    where family.id = parental_controls.family_id
      and family.owner_id = parental_controls.owner_user_id
  )
  and exists (
    select 1
    from public.family_members member
    where member.family_id = parental_controls.family_id
      and member.user_id = parental_controls.target_member_user_id
  )
  and private.has_active_family_consent(
    family_id,
    target_member_user_id,
    'PARENTAL_POLICY'
  )
);

create policy mvp_parental_controls_manager_update
  on public.parental_controls
for update to authenticated
using (
  private.is_family_manager(family_id)
  and exists (
    select 1
    from public.families family
    where family.id = parental_controls.family_id
      and family.owner_id = parental_controls.owner_user_id
  )
  and exists (
    select 1
    from public.family_members member
    where member.family_id = parental_controls.family_id
      and member.user_id = parental_controls.target_member_user_id
  )
)
with check (
  private.is_family_manager(family_id)
  and exists (
    select 1
    from public.families family
    where family.id = parental_controls.family_id
      and family.owner_id = parental_controls.owner_user_id
  )
  and exists (
    select 1
    from public.family_members member
    where member.family_id = parental_controls.family_id
      and member.user_id = parental_controls.target_member_user_id
  )
  and private.has_active_family_consent(
    family_id,
    target_member_user_id,
    'PARENTAL_POLICY'
  )
);

create policy mvp_parental_controls_manager_delete
  on public.parental_controls
for delete to authenticated
using (
  private.is_family_manager(family_id)
  and exists (
    select 1
    from public.families family
    where family.id = parental_controls.family_id
      and family.owner_id = parental_controls.owner_user_id
  )
  and exists (
    select 1
    from public.family_members member
    where member.family_id = parental_controls.family_id
      and member.user_id = parental_controls.target_member_user_id
  )
);

drop function public.create_family_invite(
  uuid, text, text, uuid, timestamptz
);
create function public.create_family_invite(
  p_family_id uuid,
  p_invited_email text,
  p_token_hash text,
  p_invited_by uuid,
  p_expires_at timestamptz,
  p_role text default 'ADULT_MEMBER'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  invite_count bigint;
  invite_id uuid;
  request_time timestamptz;
begin
  if p_role is null
     or p_role not in ('GUARDIAN', 'ADULT_MEMBER', 'CHILD_MEMBER') then
    raise exception using
      errcode = '22023',
      message = 'invalid_family_role';
  end if;

  if not exists (
    select 1
    from public.family_members member
    where member.family_id = p_family_id
      and member.user_id = p_invited_by
      and member.role in ('owner', 'GUARDIAN')
  ) then
    raise exception using
      errcode = '42501',
      message = 'family_manager_required';
  end if;

  if p_role = 'GUARDIAN'
     and not exists (
       select 1
       from public.family_members member
       where member.family_id = p_family_id
         and member.user_id = p_invited_by
         and member.role = 'owner'
     ) then
    raise exception using
      errcode = '42501',
      message = 'family_owner_required_to_assign_guardian';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('family_invites:' || p_family_id::text, 0)
  );
  request_time := pg_catalog.clock_timestamp();

  select count(*)
    into invite_count
    from public.family_invites
   where family_id = p_family_id
     and created_at >= request_time - interval '1 hour';

  if invite_count >= 5 then
    raise exception using
      errcode = 'P0001',
      message = 'family_invite_rate_limit';
  end if;

  insert into public.family_invites (
    family_id,
    invited_email,
    token_hash,
    invited_by,
    expires_at,
    created_at,
    role
  )
  values (
    p_family_id,
    p_invited_email,
    p_token_hash,
    p_invited_by,
    p_expires_at,
    request_time,
    p_role
  )
  returning id into invite_id;

  return invite_id;
end;
$$;

revoke all on function public.create_family_invite(
  uuid, text, text, uuid, timestamptz, text
) from public, anon, authenticated;
grant execute on function public.create_family_invite(
  uuid, text, text, uuid, timestamptz, text
) to service_role;

create or replace function public.consume_family_invite(
  invite_token_hash text,
  joining_user_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  invitation public.family_invites%rowtype;
  account_email text;
  email_confirmed_at timestamptz;
begin
  select *
    into invitation
    from public.family_invites
   where token_hash = invite_token_hash
     and accepted_at is null
     and expires_at > now()
   for update;

  if not found then
    raise exception 'Invitation is invalid or expired';
  end if;

  select
    u.email,
    coalesce(
      nullif(to_jsonb(u) ->> 'email_confirmed_at', '')::timestamptz,
      nullif(to_jsonb(u) ->> 'confirmed_at', '')::timestamptz
    )
    into account_email, email_confirmed_at
    from auth.users u
   where u.id = joining_user_id;

  if account_email is null
     or email_confirmed_at is null
     or lower(account_email) <> lower(invitation.invited_email) then
    raise exception 'Sign in with the verified email address that received this invitation';
  end if;

  insert into public.family_members (family_id, user_id, role)
  values (invitation.family_id, joining_user_id, invitation.role);

  update public.family_invites
     set accepted_at = now()
   where id = invitation.id;

  return invitation.family_id;
end;
$$;

revoke all on function public.consume_family_invite(text, uuid)
  from public, anon, authenticated;
grant execute on function public.consume_family_invite(text, uuid)
  to service_role;

notify pgrst, 'reload schema';
