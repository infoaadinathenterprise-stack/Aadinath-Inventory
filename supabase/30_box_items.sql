-- ============================================================================
--  30_box_items.sql — boxes that hold MULTIPLE products. ADDITIVE & SAFE on live.
--
--  A box (product_boxes) becomes a container; its contents move to box_items
--  (one row per product in the box, with its own piece count). A box can hold
--  one product (your existing 477 boxes) or several different products.
--
--  Backward compatible: existing single-product boxes are backfilled into
--  box_items, so old and new boxes behave identically afterwards. product_boxes'
--  legacy product_id/pcs columns are left untouched but are no longer the live
--  source of a box's contents — box_items is.
--
--  INVARIANT per (product, location): SUM(box_items.pcs over active boxes at that
--  location) <= stock_by_location.quantity. The rest of quantity is loose. Selling
--  reduces quantity; these functions reduce box_items to match.
-- ============================================================================

create table if not exists public.box_items (
  id         bigserial primary key,
  box_id     bigint  not null references public.product_boxes(box_id) on delete cascade,
  product_id integer not null references public.products(product_id),
  pcs        integer not null check (pcs >= 0)
);
create index if not exists box_items_box_idx     on public.box_items(box_id);
create index if not exists box_items_product_idx on public.box_items(product_id);

alter table public.box_items enable row level security;
drop policy if exists p_box_items_read on public.box_items;
drop policy if exists p_box_items_ins  on public.box_items;
create policy p_box_items_read on public.box_items for select using (public.app_role() in ('admin','staff'));
create policy p_box_items_ins  on public.box_items for insert with check (public.app_role() = 'admin');
-- updates/deletes only through the functions below (security definer).

-- Backfill: every existing ACTIVE single-product box → one box_item (once).
-- Only sealed/open boxes: a legacy 'sold' box's pieces were already removed from
-- stock, so copying them into box_items would double-count and break the invariant.
insert into public.box_items (box_id, product_id, pcs)
  select b.box_id, b.product_id, b.pcs
    from public.product_boxes b
   where b.product_id is not null and b.pcs > 0 and b.status in ('sealed','open')
     and not exists (select 1 from public.box_items bi where bi.box_id = b.box_id);

-- A box's total remaining pieces (helper for status checks).
create or replace function public.box_remaining(p_box_id bigint)
returns integer language sql stable security definer set search_path = public as $$
  select coalesce(sum(pcs), 0)::integer from public.box_items where box_id = p_box_id;
$$;

-- Sell p_qty pieces of ONE product from ONE box. Reduces that box_item; marks the
-- box 'sold' once nothing is left. stock_by_location is handled by the caller's
-- stock_txn, so this does not touch it. Returns the item's remaining pcs.
create or replace function public.deplete_box_item(p_box_id bigint, p_product_id integer, p_qty integer)
returns integer language plpgsql security definer set search_path = public as $$
declare rem integer;
begin
  if coalesce(public.app_role(),'') not in ('admin','staff') then raise exception 'Not allowed' using errcode='42501'; end if;
  if p_qty <= 0 then raise exception 'Quantity must be positive'; end if;
  update public.box_items set pcs = greatest(pcs - p_qty, 0)
    where box_id = p_box_id and product_id = p_product_id returning pcs into rem;
  if rem is null then raise exception 'That product is not in box %', p_box_id; end if;
  update public.product_boxes set status = 'sold', sold_at = now()
    where box_id = p_box_id and status in ('sealed','open') and public.box_remaining(p_box_id) = 0;
  update public.product_boxes set status = 'open'
    where box_id = p_box_id and status = 'sealed' and public.box_remaining(p_box_id) > 0;
  return rem;
end $$;
grant execute on function public.deplete_box_item(bigint, integer, integer) to authenticated;

-- After a plain piece sale/adjust of a product, draw its box_items down (oldest
-- box first) so SUM(box_items.pcs) never exceeds the product's stock at that loc.
create or replace function public.reconcile_boxes(p_product_id integer, p_location_id integer)
returns void language plpgsql security definer set search_path = public as $$
declare q integer; deficit integer; r record;
begin
  if coalesce(public.app_role(),'') not in ('admin','staff') then raise exception 'Not allowed' using errcode='42501'; end if;
  select quantity into q from public.stock_by_location where product_id = p_product_id and location_id = p_location_id;
  if q is null then q := 0; end if;
  select coalesce(sum(bi.pcs),0) - q into deficit
    from public.box_items bi join public.product_boxes b on b.box_id = bi.box_id
   where bi.product_id = p_product_id and b.location_id = p_location_id and b.status in ('sealed','open');
  if deficit <= 0 then return; end if;
  for r in
    select bi.id, bi.pcs, bi.box_id from public.box_items bi join public.product_boxes b on b.box_id = bi.box_id
     where bi.product_id = p_product_id and b.location_id = p_location_id and b.status in ('sealed','open') and bi.pcs > 0
     order by b.created_at asc, b.box_id asc
  loop
    exit when deficit <= 0;
    if r.pcs <= deficit then
      update public.box_items set pcs = 0 where id = r.id; deficit := deficit - r.pcs;
    else
      update public.box_items set pcs = pcs - deficit where id = r.id; deficit := 0;
    end if;
    update public.product_boxes set status = 'sold', sold_at = now() where box_id = r.box_id and status in ('sealed','open') and public.box_remaining(r.box_id) = 0;
    update public.product_boxes set status = 'open' where box_id = r.box_id and status = 'sealed' and public.box_remaining(r.box_id) > 0;
  end loop;
end $$;
grant execute on function public.reconcile_boxes(integer, integer) to authenticated;

-- To undo:  drop table if exists public.box_items cascade;
--           (and restore reconcile_boxes from 29_box_depletion.sql)
