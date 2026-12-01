-- ============================================================================
--  33_export_templates.sql — saved PDF-export setups. ADDITIVE & SAFE on live.
--
--  Stock → Export lets you save a named structure (which columns, count-sheet,
--  stock filter) and reuse it to generate the same PDF any time. Stored here so
--  the templates are the same on the owner's phone and laptop. Admins only.
-- ============================================================================

create table if not exists public.export_templates (
  id          bigserial   primary key,
  name        text        not null unique,
  config      jsonb       not null default '{}'::jsonb,
  created_by  text,
  created_at  timestamptz not null default now()
);

alter table public.export_templates enable row level security;
drop policy if exists p_export_templates_read on public.export_templates;
drop policy if exists p_export_templates_ins  on public.export_templates;
drop policy if exists p_export_templates_upd  on public.export_templates;
drop policy if exists p_export_templates_del  on public.export_templates;
create policy p_export_templates_read on public.export_templates for select using (public.app_role() = 'admin');
create policy p_export_templates_ins  on public.export_templates for insert with check (public.app_role() = 'admin');
create policy p_export_templates_upd  on public.export_templates for update using (public.app_role() = 'admin') with check (public.app_role() = 'admin');
create policy p_export_templates_del  on public.export_templates for delete using (public.app_role() = 'admin');

-- To undo:  drop table if exists public.export_templates;
