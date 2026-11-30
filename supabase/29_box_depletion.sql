-- ============================================================================
--  29_box_depletion.sql — make barcoded boxes DEPLETABLE and keep them in sync
--  with the shared piece stock. ADDITIVE and SAFE to run on a live database.
--
--  Before: a box (product_boxes) was all-or-nothing — sell_boxes() flipped the
--  whole box sealed→sold. Now a box has a running `pcs` that draws down as its
--  pieces are sold, so a 20-pc box becomes 15 after selling 5, and the box keeps
--  its identity until it reaches 0 (then it is 'sold').
--
--  INVARIANT per (product, location): the pieces still sitting in boxes never
--  exceed the total piece stock —  SUM(box.pcs) <= stock_by_location.quantity.
--  The remainder of `quantity` is loose (unboxed) pieces. Selling pieces reduces
--  `quantity`; these functions reduce the boxes to match, oldest box first.
-- ============================================================================

-- 1) Allow a box to reach 0 pieces, and add an 'open' (partly-sold) status.
alter table public.product_boxes drop constraint if exists product_boxes_pcs_check;
alter table public.product_boxes add  constraint product_boxes_pcs_check check (pcs >= 0);
alter table public.product_boxes drop constraint if exists product_boxes_status_check;
alter table public.product_boxes add  constraint product_boxes_status_check
  check (status in ('sealed', 'open', 'sold', 'void'));

-- 2) Deplete ONE specific box by p_qty pieces (used when a box barcode is scanned
--    at the POS). Does NOT touch stock_by_location — the caller's stock_txn has
--    already removed those pieces from `quantity`. Returns the box's remaining pcs.
create or replace function public.deplete_box(p_box_id bigint, p_qty integer)
returns integer
language plpgsql security definer set search_path = public as $$
declare rem integer;
begin
  if coalesce(public.app_role(), '') not in ('admin', 'staff') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_qty <= 0 then raise exception 'Quantity must be positive'; end if;
  update product_boxes
     set pcs     = greatest(pcs - p_qty, 0),
         status  = case when pcs - p_qty <= 0 then 'sold' else 'open' end,
         sold_at = case when pcs - p_qty <= 0 then now() else sold_at end
   where box_id = p_box_id and status in ('sealed', 'open')
   returning pcs into rem;
  if rem is null then raise exception 'Box % is not available', p_box_id; end if;
  return rem;
end $$;
grant execute on function public.deplete_box(bigint, integer) to authenticated;

-- 3) Reconcile boxes to the piece stock for one (product, location): if the
--    pieces counted in boxes now exceed `quantity` (because loose pieces were
--    sold), draw the excess down from the OLDEST boxes first, opening/closing
--    them as needed. Call after a normal piece sale/adjust of a boxed product.
create or replace function public.reconcile_boxes(p_product_id integer, p_location_id integer)
returns void
language plpgsql security definer set search_path = public as $$
declare q integer; deficit integer; b record;
begin
  if coalesce(public.app_role(), '') not in ('admin', 'staff') then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select quantity into q from stock_by_location
   where product_id = p_product_id and location_id = p_location_id;
  if q is null then q := 0; end if;
  select coalesce(sum(pcs), 0) - q into deficit from product_boxes
   where product_id = p_product_id and location_id = p_location_id and status in ('sealed', 'open');
  if deficit <= 0 then return; end if;
  for b in select box_id, pcs from product_boxes
             where product_id = p_product_id and location_id = p_location_id and status in ('sealed', 'open')
             order by created_at asc, box_id asc loop
    exit when deficit <= 0;
    if b.pcs <= deficit then
      update product_boxes set pcs = 0, status = 'sold', sold_at = now() where box_id = b.box_id;
      deficit := deficit - b.pcs;
    else
      update product_boxes set pcs = pcs - deficit, status = 'open' where box_id = b.box_id;
      deficit := 0;
    end if;
  end loop;
end $$;
grant execute on function public.reconcile_boxes(integer, integer) to authenticated;

-- 4) Voiding now works on a partly-sold ('open') box too, not just 'sealed'.
--    Voiding only removes the box label; its remaining pieces stay in the piece
--    stock as loose (quantity is untouched).
create or replace function public.void_box(p_box_id bigint)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(public.app_role(), '') <> 'admin' then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  update product_boxes set status = 'void' where box_id = p_box_id and status in ('sealed', 'open');
end $$;
grant execute on function public.void_box(bigint) to authenticated;

-- To undo:
--   drop function if exists public.reconcile_boxes(integer, integer);
--   drop function if exists public.deplete_box(bigint, integer);
