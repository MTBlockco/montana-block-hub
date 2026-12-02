-- Nobody stays on the clock past 5:10 PM (Denver) unless Mitchell or an admin approves it for that day.
--  - late_approvals: who is OK to stay late on which day.
--  - A clock-in (regular or Extra hours) at/after 5:10 PM without approval makes a to-do for Mitchell.
--  - The 5:10 PM auto clock-out runs in the timeclock edge function (action auto_clockout), started by pg_cron.
create table if not exists public.late_approvals (
  user_id uuid not null references public.profiles on delete cascade,
  work_date date not null,
  approved_by uuid references public.profiles,
  created_at timestamptz not null default now(),
  primary key (user_id, work_date)
);
alter table public.late_approvals enable row level security;
create policy late_approvals_read on public.late_approvals for select using (user_id = auth.uid() or my_role() in ('admin', 'owner'));
create policy late_approvals_write on public.late_approvals for all using (my_role() in ('admin', 'owner')) with check (my_role() in ('admin', 'owner'));

-- Late clock-in to-dos carry who/which day so the Approve / Clock out buttons know what to act on.
alter table public.todos add column if not exists late_user uuid references public.profiles on delete set null;
alter table public.todos add column if not exists late_date date;

create or replace function public.late_clock_in_todo() returns trigger language plpgsql security definer set search_path = public as $$
declare
  local_in timestamp := new.clock_in at time zone 'America/Denver';
  owner_id uuid := (select id from profiles where role = 'owner' and active limit 1);
  who text := coalesce((select full_name from profiles where id = new.user_id), 'Someone');
  which text := case when tg_table_name = 'extra_time_entries' then 'Extra hours clock' else 'time clock' end;
begin
  if owner_id is null or new.user_id = owner_id or local_in::time < time '17:10' then return new; end if;
  if exists (select 1 from late_approvals where user_id = new.user_id and work_date = local_in::date) then return new; end if;
  if exists (select 1 from todos where late_user = new.user_id and late_date = local_in::date and done_at is null) then return new; end if;
  insert into todos (title, note, assigned_to, created_by, for_everyone, due_date, late_user, late_date)
  values ('Late clock-in – ' || who || ' at ' || to_char(local_in, 'FMHH12:MI AM'),
          who || ' clocked in on the ' || which || ' at ' || to_char(local_in, 'FMHH12:MI AM') || ' on ' || to_char(local_in, 'Dy Mon FMDD') ||
          ', after the 5:10 PM cutoff. Approve to let them stay, or clock them out.',
          owner_id, owner_id, false, local_in::date, new.user_id, local_in::date);
  return new;
end $$;

drop trigger if exists late_clock_in_todo on public.time_entries;
create trigger late_clock_in_todo after insert on public.time_entries for each row execute function public.late_clock_in_todo();
drop trigger if exists late_clock_in_todo on public.extra_time_entries;
create trigger late_clock_in_todo after insert on public.extra_time_entries for each row execute function public.late_clock_in_todo();

-- 5:10 PM Denver auto clock-out. Cron is UTC, so it fires at both 23:10 and 00:10 UTC;
-- the edge function only acts when it is 5:10-5:25 PM in Denver (covers daylight saving).
create or replace function public.auto_clockout_tick() returns void language plpgsql security definer set search_path = public as $$
begin
  perform net.http_post(
    url := 'https://gvievsxpeqgmtcffnttf.supabase.co/functions/v1/timeclock',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', (select value from app_settings where key = 'cron_token')),
    body := '{"action":"auto_clockout"}'::jsonb,
    timeout_milliseconds := 30000);
end $$;
revoke all on function public.auto_clockout_tick() from public, anon, authenticated;
select cron.schedule('auto-clockout-510', '10 23,0 * * *', 'select public.auto_clockout_tick()');
