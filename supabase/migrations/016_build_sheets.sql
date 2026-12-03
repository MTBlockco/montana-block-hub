-- End grain butcher block calculator: shop settings (admins edit) and saved build sheets (attached to a job or an order #).
create table if not exists public.calc_settings (
  key text primary key,
  value jsonb not null,
  updated_by uuid references public.profiles,
  updated_at timestamptz not null default now()
);
alter table public.calc_settings enable row level security;
create policy calc_settings_read on public.calc_settings for select using (has_role('shop'::app_role));
create policy calc_settings_write on public.calc_settings for all using (has_role('admin'::app_role)) with check (has_role('admin'::app_role));
create policy ro_no_insert on public.calc_settings as restrictive for insert to authenticated with check (not is_read_only());
create policy ro_no_update on public.calc_settings as restrictive for update to authenticated using (not is_read_only());

insert into public.calc_settings (key, value) values ('butcher_block', jsonb_build_object(
  'layer', 1.6875, 'std_thickness', 2, 'std_slice', 2.3125, 'flatten', 0.25, 'kerf', 0.125,
  'min_over', 0.25, 'trim', 0.5, 'waste_pct', 20)) on conflict (key) do nothing;

create table if not exists public.build_sheets (
  id uuid primary key default gen_random_uuid(),
  job_id uuid references public.jobs on delete set null,
  order_ref text,
  title text not null,
  inputs jsonb not null,
  settings jsonb not null,
  created_by uuid not null default auth.uid() references public.profiles,
  created_at timestamptz not null default now()
);
create index if not exists build_sheets_job on public.build_sheets (job_id);
create index if not exists build_sheets_order on public.build_sheets (lower(order_ref));
alter table public.build_sheets enable row level security;
create policy build_sheets_read on public.build_sheets for select using (has_role('shop'::app_role));
create policy build_sheets_insert on public.build_sheets for insert with check (created_by = auth.uid() and has_role('shop'::app_role));
create policy build_sheets_delete on public.build_sheets for delete using (created_by = auth.uid() or has_role('admin'::app_role));
create policy ro_no_insert on public.build_sheets as restrictive for insert to authenticated with check (not is_read_only());
create policy ro_no_delete on public.build_sheets as restrictive for delete to authenticated using (not is_read_only());
