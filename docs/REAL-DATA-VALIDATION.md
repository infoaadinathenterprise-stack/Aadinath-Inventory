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

## PRODUCTION USAGE — read via the Supabase dashboard (read-only SQL)

**The features I earlier deferred as "no data / low ROI" are ACTIVELY USED in
production.** My deferral was wrong because it was judged on empty seed data.
Real counts:

| Feature | Evidence | In rebuild? |
|---------|----------|-------------|
| **Sealed-box selling** (`product_boxes` / `sell_boxes`) | **477 sealed boxes**, 2 sold | ❌ missing |
| **Choice-group component picker** (`product_components.choice_group`) | **12 of 26** components have a choice_group | ❌ missing (auto-deducts all) |
| **WiFi label-relay printing** (`print_relays` / `print_jobs`) | **331 print jobs**, 2 relays | ❌ missing |
| **Purchase bill images + delivery + transporter** (`purchases`) | real columns `bill_image_url`, `delivery_charge`, `delivery_receipt_path`, `transporter_id` | ❌ missing |
| **Purchase per-item VAT + discount** (`purchase_items`) | real columns `tax_inclusive`, `discount_pct` | ❌ missing |
| **Sell-by-length / meter** (`split_type`, `conversion_factor`, `meters_per_roll`) | **9 products** split, 8 metered, 9 with conversion (pipes/cables) | ❌ missing |

Other real volumes: 183 sales, 477 stock rows — the admin tables are live.

## Schema diff (real vs my reconstructed `00_base_schema.sql`)
Core tables match well (`stock_by_location`, `sale_items`, `stock_requests`,
`product_components`, `product_boxes` all align). **`products` is missing 3
real columns in my reconstruction:** `supplier_item_name`, `conversion_factor`,
`meters_per_roll` (the last two drive sell-by-length). Also real `products` uses
column-level grants and a different identity setup. So the local DB is NOT a
faithful production replica — a real `pg_dump` of the schema should replace the
reconstruction before trusting edge behavior.

## Real cost/profit
`buying_price` is anon-denied, so the loaded snapshot uses a synthetic cost
(0.7×price) and synthetic stock; profit figures in the snapshot are illustrative.

## VERDICT
The rebuild solidly covers the **core daily workflow** (sell loose + whole-box
via the unit toggle, cart, cross-location overflow, always-deduct components,
stock adjust/transfer, approvals, basic goods-in purchases, catalogue with real
images, today's sales, void/restock, audit) — verified at real scale. But it is
**NOT a 1:1 replacement**: at least **6 actively-used features are missing**
(above), and the local schema is missing 3 real `products` columns. These must be
built (and the schema reconciled from a real dump) before it can replace the
live site.

## Note on the loaded data
The local DB now holds the **real 534-product catalogue with real images, names,
prices and categories**, but **synthetic stock quantities and cost**. To restore
the clean controlled 15-product seed: re-run the dev DB setup
(`node scripts/db-apply.mjs` then apply `supabase/seed_dev.sql`).
