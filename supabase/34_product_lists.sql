-- ============================================================================
--  34_product_lists.sql — your own product order. ADDITIVE & SAFE on live.
--
--  Stock → Arrange lets the owner drag products into his own order, with
--  named groups, and save it as a list (up to 5 lists). The list marked
--  "in use" is the order every Sell / Stock / Buy screen and PDF follows.
--  No list in use = plain A–Z, exactly as before.
--
--  `items` is the whole sequence in one JSON array: a number is a product id,
--  {"g": "Name"} is a group heading, e.g. [12, 40, {"g":"Fast movers"}, 7, 3].
--  A product that is not in the list is never hidden — it shows first.
--
--  Staff can read (their screens follow the order); only admins can change.
-- ============================================================================

create table if not exists public.product_lists (
  id          bigserial   primary key,
  name        text        not null unique,
  items       jsonb       not null default '[]'::jsonb,
  is_active   boolean     not null default false,
  updated_by  text,
  updated_at  timestamptz not null default now(),
  created_at  timestamptz not null default now()
);

alter table public.product_lists enable row level security;
drop policy if exists p_product_lists_read on public.product_lists;
drop policy if exists p_product_lists_ins  on public.product_lists;
drop policy if exists p_product_lists_upd  on public.product_lists;
drop policy if exists p_product_lists_del  on public.product_lists;
create policy p_product_lists_read on public.product_lists for select using (public.app_role() in ('admin','staff'));
create policy p_product_lists_ins  on public.product_lists for insert with check (public.app_role() = 'admin');
create policy p_product_lists_upd  on public.product_lists for update using (public.app_role() = 'admin') with check (public.app_role() = 'admin');
create policy p_product_lists_del  on public.product_lists for delete using (public.app_role() = 'admin');

-- At most 5 lists.
create or replace function public.product_lists_max5()
returns trigger
language plpgsql
as $$
begin
  if (select count(*) from public.product_lists) >= 5 then
    raise exception 'You can have at most 5 product lists';
  end if;
  return new;
end
$$;

drop trigger if exists trg_product_lists_max5 on public.product_lists;
create trigger trg_product_lists_max5
  before insert on public.product_lists
  for each row execute function public.product_lists_max5();

-- Choose the list in use (null = none, plain A–Z). One statement, so there is
-- never a moment with two lists in use. Runs as the caller: RLS still decides
-- who may do it (admins only).
create or replace function public.set_active_product_list(p_id bigint)
returns void
language sql
as $$
  update public.product_lists
     set is_active = (p_id is not null and id = p_id)
   where is_active or id = p_id;
$$;
grant execute on function public.set_active_product_list(bigint) to authenticated;

-- To undo:
--   drop function if exists public.set_active_product_list(bigint);
--   drop trigger  if exists trg_product_lists_max5 on public.product_lists;
--   drop function if exists public.product_lists_max5();
--   drop table    if exists public.product_lists;
