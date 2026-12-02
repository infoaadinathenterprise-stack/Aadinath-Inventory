-- ============================================================================
--  35_pack_records.sql — packs as first-class saved records. ADDITIVE & SAFE on live.
--
--  A saved record in product_boxes is either a BOX (sealed group sold at the
--  piece price, the existing behaviour) or a PACK (sold as a whole at its own
--  pack price). Both carry an arbitrary piece count in box_items and scan as
--  "BX<id>" at the POS. `kind` tells them apart; `unit_price` is the price a
--  pack sells for (null for boxes — they keep selling at the piece price).
--
--  Nothing about existing boxes changes: kind defaults to 'box', unit_price
--  stays null, and every current row keeps behaving exactly as before.
-- ============================================================================

alter table public.product_boxes
  add column if not exists kind text not null default 'box'
    check (kind in ('box', 'pack'));

alter table public.product_boxes
  add column if not exists unit_price numeric
    check (unit_price is null or unit_price >= 0);

-- To undo:
--   alter table public.product_boxes drop column if exists unit_price;
--   alter table public.product_boxes drop column if exists kind;
