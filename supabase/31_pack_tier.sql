-- ============================================================================
--  31_pack_tier.sql — a PACK tier between piece and box. ADDITIVE & SAFE on live.
--
--  A product can now be defined with:
--    pcs_per_pack   — pieces in one pack  (e.g. head gasket = 2)
--    packs_per_box  — packs in one box    (e.g. 400)
--  so one box = pcs_per_pack × packs_per_box pieces (= pieces_per_box, which the
--  product form keeps in sync). pack_selling_price is an optional price for one
--  pack; when null the POS uses selling_price × pcs_per_pack.
--
--  Nothing is required: a product with pcs_per_pack NULL simply has no pack tier
--  and behaves exactly as before. Stock is still stored as loose pieces +
--  whole boxes (stock_by_location); packs are derived, never stored.
--  Existing products.* RLS policies already cover these new columns.
-- ============================================================================

alter table public.products add column if not exists pcs_per_pack       integer;
alter table public.products add column if not exists packs_per_box      integer;
alter table public.products add column if not exists pack_selling_price numeric(12,2);

-- To undo:
--   alter table public.products drop column if exists pack_selling_price;
--   alter table public.products drop column if exists packs_per_box;
--   alter table public.products drop column if exists pcs_per_pack;
