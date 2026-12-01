-- ============================================================================
--  32_transporter_bills.sql — shared transporter bills. ADDITIVE & SAFE on live.
--
--  One transporter trip can deliver several separate purchases on a single bill
--  (e.g. one order from Almadar + one from ASL on one lorry, charged 10,000).
--  A transporter_bill groups those purchases; each purchase links to it via
--  purchases.transporter_bill_id and carries its own transport SHARE in the
--  existing purchases.delivery_charge (default = total ÷ count, edited by hand).
--
--  Nothing is required: a purchase with transporter_bill_id NULL behaves exactly
--  as before (standalone delivery_charge). Admins only, like transporters.
-- ============================================================================

create table if not exists public.transporter_bills (
  bill_id         bigserial   primary key,
  transporter_id  integer,
  bill_date       date        not null default current_date,
  total_charge    numeric,
  bill_image_url  text,
  notes           text,
  created_at      timestamptz not null default now()
);

alter table public.purchases add column if not exists transporter_bill_id integer;

alter table public.transporter_bills enable row level security;
drop policy if exists p_transporter_bills_read on public.transporter_bills;
drop policy if exists p_transporter_bills_ins  on public.transporter_bills;
drop policy if exists p_transporter_bills_upd  on public.transporter_bills;
drop policy if exists p_transporter_bills_del  on public.transporter_bills;
create policy p_transporter_bills_read on public.transporter_bills for select using (public.app_role() = 'admin');
create policy p_transporter_bills_ins  on public.transporter_bills for insert with check (public.app_role() = 'admin');
create policy p_transporter_bills_upd  on public.transporter_bills for update using (public.app_role() = 'admin') with check (public.app_role() = 'admin');
create policy p_transporter_bills_del  on public.transporter_bills for delete using (public.app_role() = 'admin');

-- To undo:
--   alter table public.purchases drop column if exists transporter_bill_id;
--   drop table if exists public.transporter_bills;
