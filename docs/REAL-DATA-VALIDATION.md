# Validation against real production data

Goal: confirm the rebuilt admin shows the real catalogue with real images and
that calculations work at real scale — **without writing anything to production.**

Method: read the real catalogue through production's own public API (the same
anon key and column grants the live storefront uses — read-only), loaded a
snapshot into the **isolated local DB**, and exercised the admin there. No
production writes. (The earlier `npm run build` also read production — the
storefront SSG — which is how the live deploy already builds.)

## What the real data looks like
- **534 products total, 361 active** (my seed had only 15).
- **Images:** 335 products have real photo URLs in a public `product-images`
  storage bucket, 196 have none, 3 are data-URIs. Sampled image URLs return
  HTTP 206 `image/jpeg` — the bucket is public and loads.
- **21 box-unit products**, **72 real categories** (messy real names:
  "Posho Mill Iteams", "BRUSH CUTTER PARTS", "Kichungi", mixed case).
- **Locations match the seed exactly:** Main Store, Back Godown, Main Store First Floor.
- **Production hardening not in the local reconstruction:** `products` uses
  **column-level grants** (anon can read storefront columns but not
  `reorder_level`, `buying_price`, `current_stock`, `split_type`,
  `parent_product_id`); `select=*` is denied to anon.

## What was verified in the admin (local, real catalogue loaded)
- ✅ **Catalogue renders all 361 active products** across 3 locations.
- ✅ **Real product photos render** (generators, grease guns, kichungi filters)
  straight from the production bucket; products without a photo fall back to the
  branded placeholder.
- ✅ **72 categories** render as filter chips.
- ✅ **All Supabase data queries return 200** at this scale (products, stock,
  components, sales, etc.).
- ✅ **Box math on a real product:** sold 1 box of "400 CC GREASE GUN KRICKWOOD"
  (20 pcs/box) → price Ksh 20,000, box_quantity 2→1. Correct.

## Issues found (and status)
- **FIXED — dead image URLs showed a broken image.** A few real `image_url`s
  are dangling (bucket object gone) → HTTP 400 and a broken thumbnail. Added an
  `onError` fallback to the branded placeholder on all four product-image
  renders (Catalogue, POS, Dashboard, Images).
- **Minor — Approvals dev warning** "setState while rendering a different
  component" (the child updates the parent's count badge). Dev-only; approvals
  work correctly. To tidy later.
- **UX at scale — 72 category chips** make a very tall filter row that pushes
  products down in POS/Catalogue. Consider a scrollable/collapsible category bar.
- **Perf — no list virtualization.** POS/Catalogue render all ~361 cards at once.
  Fine now; revisit if the catalogue grows much larger.

## Still NOT validated (needs broader access than the public API)
- **Full admin schema vs the reconstruction.** Confirmed one reconstruction
  difference already (`products.product_id` is GENERATED ALWAYS IDENTITY locally;
  real column-level grants not replicated). The RLS-protected tables
  (`stock_by_location`, `sales`, `product_components.choice_group`,
  `product_boxes`) could not be read with the anon key. **Needs** the Supabase
  dashboard (Claude-in-Chrome was not connected this run) or the service-role key
  to pull real schema + real stock/components/boxes.
- **Real choice-groups / sealed boxes.** Whether production actually uses
  `product_components.choice_group` or `product_boxes` (which drive two deferred
  features) is still unknown — those tables are RLS-protected.
- **Real cost/profit.** `buying_price` is anon-denied, so the loaded snapshot uses
  a synthetic cost (0.7×price) and synthetic stock; profit figures in this
  snapshot are illustrative, not real.

## Note on the loaded data
The local DB now holds the **real 534-product catalogue with real images, names,
prices and categories**, but **synthetic stock quantities and cost**. To restore
the clean controlled 15-product seed: re-run the dev DB setup
(`node scripts/db-apply.mjs` then apply `supabase/seed_dev.sql`).
