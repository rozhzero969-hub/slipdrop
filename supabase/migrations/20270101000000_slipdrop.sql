-- SlipDrop: two kinds of login (sender = phone, receiver = PC) sharing one private box of receipts.
-- Everything is locked down with row level security: a login only ever sees its own team's receipts,
-- and an account without a profile row sees nothing at all.

create schema if not exists private;

-- ───────────────────────── tables ─────────────────────────

create table public.teams (
  id          uuid primary key default gen_random_uuid(),
  name        text not null unique,
  created_at  timestamptz not null default now()
);

create table public.profiles (
  id            uuid primary key references auth.users (id) on delete cascade,
  team_id       uuid not null references public.teams (id) on delete cascade,
  username      text not null unique check (username ~ '^[a-z0-9][a-z0-9._-]{1,30}$'),
  display_name  text not null,
  role          text not null check (role in ('sender', 'receiver')),
  created_at    timestamptz not null default now()
);

create table public.receipts (
  id              uuid primary key default gen_random_uuid(),
  team_id         uuid not null references public.teams (id) on delete cascade,
  sent_by         uuid references public.profiles (id) on delete set null,
  -- becomes the file name on the PC, so it may not hold anything Windows refuses
  invoice_number  text not null check (
                    char_length(invoice_number) between 1 and 40
                    and invoice_number !~ '[\\/:*?"<>|#[:cntrl:]]'
                    and invoice_number !~ '(^[ .])|([ .]$)'
                  ),
  -- second photo of the same invoice is page 2, saved as "0088 (2).jpg"
  page            smallint not null check (page between 1 and 99),
  photo_path      text not null,
  thumb_path      text not null,
  version         integer not null default 1,
  width           integer not null check (width > 0),
  height          integer not null check (height > 0),
  bytes           integer not null check (bytes > 0),
  taken_at        timestamptz not null default now(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  saved_at        timestamptz,   -- the PC has written the file into the folder
  entered_at      timestamptz,   -- ticked off as typed into the work system
  unique (team_id, invoice_number, page),
  -- a receipt can only point at photos in its own folder
  constraint own_photos check (starts_with(photo_path, team_id || '/' || id || '/') and starts_with(thumb_path, team_id || '/' || id || '/'))
);

create index receipts_team_taken  on public.receipts (team_id, taken_at desc);
create index receipts_team_unsaved on public.receipts (team_id) where saved_at is null;
create index receipts_sent_by on public.receipts (sent_by);
create index profiles_team on public.profiles (team_id);

-- ───────────────────────── who am I ─────────────────────────

create function private.my_team() returns uuid
  language sql stable security definer set search_path = ''
  as $$ select team_id from public.profiles where id = (select auth.uid()) $$;

create function private.my_role() returns text
  language sql stable security definer set search_path = ''
  as $$ select role from public.profiles where id = (select auth.uid()) $$;

-- ───────────────────────── rules that must hold whatever the client sends ─────────────────────────

create function private.receipt_before_insert() returns trigger
  language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is not null then
    new.team_id := private.my_team();
    new.sent_by := (select auth.uid());
  end if;
  new.version    := 1;
  new.created_at := now();
  new.updated_at := now();
  new.saved_at   := null;
  new.entered_at := null;
  if new.page is null then
    -- one at a time per team, so two quick photos can't both become page 2
    perform pg_advisory_xact_lock(hashtextextended(new.team_id::text, 0));
    select coalesce(max(page), 0) + 1 into new.page
      from public.receipts
     where team_id = new.team_id and invoice_number = new.invoice_number;
  end if;
  return new;
end $$;

create trigger receipt_before_insert before insert on public.receipts
  for each row execute function private.receipt_before_insert();

create function private.receipt_before_update() returns trigger
  language plpgsql security definer set search_path = ''
as $$
declare
  r text := private.my_role();
  photo_changed boolean := new.photo_path is distinct from old.photo_path;
begin
  new.id := old.id;  new.team_id := old.team_id;  new.sent_by := old.sent_by;  new.created_at := old.created_at;

  if r = 'sender' then
    new.saved_at := old.saved_at;
    new.entered_at := old.entered_at;
  elsif r = 'receiver' and photo_changed then
    raise exception 'Only the phone can replace a photo';
  end if;

  -- renumbered: take the next free page of the new invoice instead of colliding
  if new.invoice_number is distinct from old.invoice_number then
    perform pg_advisory_xact_lock(hashtextextended(new.team_id::text, 0));
    select coalesce(max(page), 0) + 1 into new.page
      from public.receipts
     where team_id = new.team_id and invoice_number = new.invoice_number and id <> new.id;
    new.saved_at := null;   -- the PC has to rename the file
  end if;

  if photo_changed then
    new.version := old.version + 1;
    new.saved_at := null;   -- the PC has to fetch the new photo
    new.entered_at := null;
  else
    new.version := old.version;
  end if;

  new.updated_at := now();
  return new;
end $$;

create trigger receipt_before_update before update on public.receipts
  for each row execute function private.receipt_before_update();

-- ───────────────────────── row level security ─────────────────────────

alter table public.teams    enable row level security;
alter table public.profiles enable row level security;
alter table public.receipts enable row level security;

revoke all on public.teams, public.profiles, public.receipts from anon, authenticated;
grant select on public.teams, public.profiles to authenticated;
grant select, insert, update, delete on public.receipts to authenticated;
grant all on public.teams, public.profiles, public.receipts to service_role;
grant usage on schema private to authenticated;
revoke execute on all functions in schema private from public, anon;
grant execute on function private.my_team(), private.my_role() to authenticated;

create policy "see own team" on public.teams for select to authenticated
  using (id = (select private.my_team()));

create policy "see people in own team" on public.profiles for select to authenticated
  using (team_id = (select private.my_team()));

create policy "see own team's receipts" on public.receipts for select to authenticated
  using (team_id = (select private.my_team()));

create policy "phone sends receipts" on public.receipts for insert to authenticated
  with check (team_id = (select private.my_team()) and (select private.my_role()) = 'sender');

create policy "team updates receipts" on public.receipts for update to authenticated
  using (team_id = (select private.my_team()))
  with check (team_id = (select private.my_team()));

create policy "team deletes receipts" on public.receipts for delete to authenticated
  using (team_id = (select private.my_team()));

-- ───────────────────────── photo storage (private bucket) ─────────────────────────
-- paths look like  <team id>/<receipt id>/<random>.jpg

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 15728640, array['image/jpeg'])
on conflict (id) do update
  set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create policy "team reads its photos" on storage.objects for select to authenticated
  using (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select private.my_team())::text);

create policy "phone uploads photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select private.my_team())::text
              and (select private.my_role()) = 'sender');

create policy "phone retries uploads" on storage.objects for update to authenticated
  using (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select private.my_team())::text
         and (select private.my_role()) = 'sender')
  with check (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select private.my_team())::text);

create policy "team deletes its photos" on storage.objects for delete to authenticated
  using (bucket_id = 'receipts' and (storage.foldername(name))[1] = (select private.my_team())::text);

-- ───────────────────────── live updates ─────────────────────────

alter publication supabase_realtime add table public.receipts;

-- ───────────────────────── helpers ─────────────────────────

-- how much of the plan's storage the photos use
create function public.storage_used() returns bigint
  language sql stable security invoker set search_path = ''
  as $$ select coalesce(sum(bytes), 0)::bigint from public.receipts $$;
revoke execute on function public.storage_used() from public, anon;
grant execute on function public.storage_used() to authenticated;

-- Admin only (run it in the SQL editor): makes a username + password login.
--   select private.create_login('My shop', 'phone', 'a-good-password', 'sender', 'Phone');
create function private.create_login(
  p_team text, p_username text, p_password text, p_role text, p_display_name text default null
) returns uuid
  language plpgsql security definer set search_path = ''
as $$
declare
  v_team uuid;
  v_user uuid := gen_random_uuid();
  v_email text := lower(p_username) || '@login.slipdrop.invalid';
begin
  if char_length(p_password) < 8 then raise exception 'Use a password of at least 8 characters'; end if;
  insert into public.teams (name) values (p_team) on conflict (name) do update set name = excluded.name returning id into v_team;

  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change, email_change_token_new
  ) values (
    '00000000-0000-0000-0000-000000000000', v_user, 'authenticated', 'authenticated', v_email,
    extensions.crypt(p_password, extensions.gen_salt('bf', 10)), now(),
    '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', ''
  );
  insert into auth.identities (id, user_id, provider_id, provider, identity_data, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), v_user, v_user::text, 'email',
          jsonb_build_object('sub', v_user::text, 'email', v_email, 'email_verified', true), now(), now(), now());

  insert into public.profiles (id, team_id, username, display_name, role)
  values (v_user, v_team, lower(p_username), coalesce(p_display_name, p_username), p_role);
  return v_user;
end $$;
revoke execute on function private.create_login(text, text, text, text, text) from public, anon, authenticated;
