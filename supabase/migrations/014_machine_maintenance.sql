-- Machine maintenance: machines, recurring tasks (with how-to), and a log of what was done.
create table public.machines (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  make_model text,
  notes text,
  created_at timestamptz not null default now()
);
create table public.maintenance_tasks (
  id uuid primary key default gen_random_uuid(),
  machine_id uuid not null references public.machines on delete cascade,
  title text not null,
  interval_days integer not null check (interval_days > 0),
  instructions text not null default '',
  last_done_at timestamptz,
  created_at timestamptz not null default now()
);
create table public.maintenance_log (
  id uuid primary key default gen_random_uuid(),
  machine_id uuid not null references public.machines on delete cascade,
  task_id uuid references public.maintenance_tasks on delete set null,
  task_title text not null,
  done_at timestamptz not null default now(),
  done_by uuid references auth.users default auth.uid(),
  notes text
);
create index on public.maintenance_tasks (machine_id);
create index on public.maintenance_log (machine_id, done_at desc);

alter table public.machines enable row level security;
alter table public.maintenance_tasks enable row level security;
alter table public.maintenance_log enable row level security;

create policy machines_read on public.machines for select to authenticated using (public.has_role('shop'));
create policy machines_write on public.machines for all to authenticated using (public.has_role('lead')) with check (public.has_role('lead'));
create policy mtasks_read on public.maintenance_tasks for select to authenticated using (public.has_role('shop'));
create policy mtasks_write on public.maintenance_tasks for all to authenticated using (public.has_role('lead')) with check (public.has_role('lead'));
create policy mlog_read on public.maintenance_log for select to authenticated using (public.has_role('shop'));
create policy mlog_insert on public.maintenance_log for insert to authenticated with check (public.has_role('shop') and done_by = auth.uid());
create policy mlog_delete on public.maintenance_log for delete to authenticated using (public.has_role('admin'));

-- Anyone in the shop can log a completed task; this stamps the task's last-done date.
create or replace function public.maintenance_log_stamp() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.task_id is not null then
    update public.maintenance_tasks set last_done_at = greatest(coalesce(last_done_at, new.done_at), new.done_at) where id = new.task_id;
  end if;
  return new;
end $$;
create trigger maintenance_log_stamp after insert on public.maintenance_log for each row execute function public.maintenance_log_stamp();
