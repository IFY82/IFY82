-- FITTOBEME app: database setup. Run once in Supabase > SQL Editor.
-- BEFORE running: create your own login in Authentication > Users > Add user,
-- then put that same email between the quotes on the line marked CHANGE ME.

begin;

create table public.coaches (user_id uuid primary key references auth.users(id) on delete cascade);

do $$
declare coach_email text := 'you@example.com';   -- CHANGE ME
        uid uuid;
begin
  select id into uid from auth.users where lower(email) = lower(trim(coach_email));
  if uid is null then
    raise exception 'No login found for %. Create it in Authentication > Users first, then run this again.', coach_email;
  end if;
  insert into public.coaches values (uid);
end $$;

create table public.settings (
  id int primary key default 1 check (id = 1),
  data jsonb not null default '{}'
);
insert into public.settings (data) values ('{"name":"Ify","buffer":30,"link":""}');

create table public.clients (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references auth.users(id) on delete set null,
  name text not null,
  email text, phone text,
  status text not null default 'active' check (status in ('active','paused')),
  training text not null default 'both' check (training in ('physical','virtual','both')),
  goal text,
  targets jsonb not null default '{}',
  meals jsonb not null default '[]',
  habits jsonb not null default '[]',
  consent_at timestamptz,
  created_at timestamptz not null default now()
);

-- Health answers, your private notes and the invite code. Clients can never read this table.
create table public.client_private (
  client_id uuid primary key references public.clients(id) on delete cascade,
  intake jsonb not null default '{}',
  invite_code text unique
);

create table public.orgs (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  contact text, role text, email text, phone text, staff text,
  stage text not null default 'lead' check (stage in ('lead','pitched','talking','booked','closed')),
  follow_up date, notes text, pitch text,
  created_at timestamptz not null default now()
);

create table public.workouts (
  id uuid primary key default gen_random_uuid(),
  name text not null, notes text,
  exercises jsonb not null default '[]',
  created_at timestamptz not null default now()
);

create table public.events (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('client','corporate','personal')),
  client_id uuid references public.clients(id) on delete cascade,
  org_id uuid references public.orgs(id) on delete cascade,
  mode text not null check (mode in ('physical','virtual','solo')),
  title text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  place text,
  workout jsonb,
  series_id uuid,
  check (ends_at > starts_at),
  check (kind <> 'client' or client_id is not null),
  -- The database itself refuses to double-book you. Solo workouts don't use your time.
  constraint no_double_booking exclude using gist (tstzrange(starts_at, ends_at) with &&) where (mode <> 'solo')
);
create index on public.events (client_id, starts_at);

create table public.session_logs (
  event_id uuid primary key references public.events(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  done jsonb not null default '[]',
  completed_at timestamptz,
  feeling text, note text,
  updated_at timestamptz not null default now()
);
create index on public.session_logs (client_id);

create table public.day_logs (
  client_id uuid not null references public.clients(id) on delete cascade,
  day date not null,
  steps int check (steps between 0 and 200000),
  sleep numeric check (sleep between 0 and 24),
  water int check (water between 0 and 60),
  ticks jsonb not null default '[]',
  note text,
  updated_at timestamptz not null default now(),
  primary key (client_id, day)
);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  from_coach boolean not null,
  body text not null check (length(body) between 1 and 4000),
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index on public.messages (client_id, created_at);

-- Who is asking?
create function public.is_coach() returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.coaches where user_id = (select auth.uid())) $$;

create function public.my_client_id() returns uuid language sql stable security definer set search_path = '' as
$$ select id from public.clients where user_id = (select auth.uid()) and status = 'active' $$;

create function public.whoami() returns text language sql stable security definer set search_path = '' as
$$ select case
     when public.is_coach() then 'coach'
     when public.my_client_id() is not null then 'client'
     when exists (select 1 from public.clients where user_id = (select auth.uid())) then 'paused'
     else 'none' end $$;

-- A client uses their invite code once, and it ties their login to their record.
create function public.claim_invite(code text, consent boolean) returns void language plpgsql security definer set search_path = '' as $$
declare cid uuid;
begin
  if (select auth.uid()) is null then raise exception 'Please log in first.'; end if;
  if consent is not true then raise exception 'Please agree before you continue.'; end if;
  if public.is_coach() then raise exception 'This is the coach login. Clients need their own.'; end if;
  if exists (select 1 from public.clients where user_id = (select auth.uid())) then
    raise exception 'This login is already linked to a client.'; end if;
  select client_id into cid from public.client_private where invite_code = upper(trim(code)) for update;
  if cid is null then raise exception 'That invite code is not valid. Ask your coach for a new one.'; end if;
  update public.clients set user_id = (select auth.uid()), consent_at = now() where id = cid and user_id is null;
  if not found then raise exception 'That invite has already been used.'; end if;
  update public.client_private set invite_code = null where client_id = cid;
end $$;

create function public.mark_read(cid uuid) returns void language sql security definer set search_path = '' as $$
  update public.messages set read_at = now()
  where client_id = cid and read_at is null
    and ((public.is_coach() and not from_coach) or (cid = public.my_client_id() and from_coach))
$$;

-- Lock every table, then open only what each person needs.
do $$ declare t text; begin
  foreach t in array array['coaches','settings','clients','client_private','orgs','workouts','events','session_logs','day_logs','messages'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    if t <> 'coaches' then
      execute format('grant select, insert, update, delete on public.%I to authenticated', t);
      execute format('create policy coach_all on public.%I for all to authenticated using ((select public.is_coach())) with check ((select public.is_coach()))', t);
    end if;
  end loop;
end $$;

create policy client_reads on public.settings for select to authenticated using ((select public.my_client_id()) is not null);
create policy client_reads on public.clients for select to authenticated using (id = (select public.my_client_id()));
create policy client_reads on public.events for select to authenticated using (client_id = (select public.my_client_id()));
create policy client_logs on public.day_logs for all to authenticated
  using (client_id = (select public.my_client_id())) with check (client_id = (select public.my_client_id()));
create policy client_logs on public.session_logs for all to authenticated
  using (client_id = (select public.my_client_id()))
  with check (client_id = (select public.my_client_id())
    and exists (select 1 from public.events e where e.id = event_id and e.client_id = (select public.my_client_id())));
create policy client_reads on public.messages for select to authenticated using (client_id = (select public.my_client_id()));
create policy client_sends on public.messages for insert to authenticated
  with check (client_id = (select public.my_client_id()) and not from_coach and read_at is null);

revoke execute on all functions in schema public from public, anon;
grant execute on function public.is_coach(), public.my_client_id(), public.whoami(),
  public.claim_invite(text, boolean), public.mark_read(uuid) to authenticated;

commit;
