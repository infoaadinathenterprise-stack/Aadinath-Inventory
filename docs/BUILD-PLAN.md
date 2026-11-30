# Build plan — close the gap to a full replacement

Prioritized plan to make the rebuilt admin a true 1:1 replacement, based on what
the **real production data** proves is in use (see REAL-DATA-VALIDATION.md).
Order is by usage impact × dependency. Effort is rough dev-days for build +
in-app testing; all stock-touching work reuses the atomic `stock_txn` / RPC engine.

---

## P0 — Schema reconciliation (do FIRST; everything builds on it)
**Why:** the local DB was reconstructed, not dumped. `products` is missing real
columns (`supplier_item_name`, `conversion_factor`, `meters_per_roll`), and other
tables may differ subtly. P3 can't even be built without the length columns.
**Do:**
1. Pull a real schema dump: Supabase dashboard → Settings → Database → connection
   string, then `pg_dump --schema-only` (or the dashboard schema export).
2. Replace `supabase/00_base_schema.sql` with the real schema (keep the 01–28
   migrations applying cleanly on top).
3. Re-seed local from a **real-data snapshot** (products + stock + components +
   boxes) so later features test against real sealed boxes / choice-groups / etc.
   `buying_price` and stock need admin access (service role or dashboard export),
   not the anon API used so far.
**Prereq from you:** DB connection string or service-role key (or run the dump
yourself and share the file). **Effort: ~0.5 day.**

---

## P1 — Sealed-box selling  ★ highest use (477 sealed boxes)
**What exists:** `product_boxes` (box_id, product_id, location_id, pcs, status),
`sell_boxes(box_ids[])`, `void_box(id)`. Pieces live in normal `stock_by_location`;
a box is a sealed group. Sticker barcode = `BX<box_id>` (legacy `BX:<SKU>:<pcs>` too).
**Build:**
- POS barcode parse: `BX<id>` → fetch sealed box → cart line "sealed box · N pcs";
  also handle legacy `BX:<SKU>:<pcs>`; keep SKU/name matching for normal scans.
- Checkout: deduct `pcs` via `stock_txn` (SALE) **and** `sell_boxes([box_id])`;
  guard double-sell (sell_boxes returns count flipped).
- Labels: "create sealed boxes" (insert rows, print `BX<id>` barcodes), `void_box`.
**Test:** against the 477 real sealed boxes — scan, sell, confirm stock −pcs and
box→sold; void a box. **Effort: ~2–3 days.**

## P2 — Choice-group component picker (12 components use `choice_group`)
**What exists:** `product_components.choice_group` + per-choice `price`;
`useProductComponents`; `buildSellOps` already deducts always-components.
**Build:**
- Extend `CartLine` with chosen option per choice_group; POS shows a picker when a
  product has grouped components; apply the chosen option's price.
- `buildSellOps`: deduct the chosen alternative (not all) for each group.
**Test:** on the 12 real choice-group products — pick each alternative, confirm the
right component deducts and price updates. **Effort: ~1–1.5 days.**

## P3 — Sell-by-length / meter (9 pipe/cable products)  — needs P0
**What exists (prod):** `split_type`, `conversion_factor`, `meters_per_roll` on
products (missing locally until P0).
**Build:** POS length mode — enter meters, price = meters × rate via
`conversion_factor`; deduct stock in the product's base unit; ProductForm exposes
the length fields. **Test:** the 9 real length products. **Effort: ~1–1.5 days.**

## P4 — Purchase extras (bill images + delivery + transporter + VAT/discount)
**What exists (prod):** `purchases.bill_image_url / delivery_charge /
delivery_receipt_path / transporter_id`, `purchase_items.tax_inclusive /
discount_pct`; `transporters` table; storage helpers (`lib/deliveryReceipt`,
`productImageStore`).
**Build:** extend the Record-purchase form — transporter select, delivery charge,
bill-image upload (storage), per-item VAT-inclusive + discount %, recompute totals;
show them in the detail drawer. **Effort: ~1.5–2 days.**

## P5 — WiFi label-relay printing (331 jobs, 2 relays)
**What exists:** `print_relays`, `print_jobs`, `print_relay_status` RPC; Labels page
already renders barcodes.
**Build:** send a label batch to `print_jobs`, poll `print_relay_status`, mark
`labels_printed`. **Test:** build + verify job creation/polling; full print needs the
physical relay. **Effort: ~1.5 days (limited hardware test).**

---

## Recommended sequence & notes
1. **P0** (unblocks the rest and makes testing real).
2. **P1 → P2 → P3** — all touch the POS / `posSale.ts`, so do them in series to
   avoid merge conflicts; each ends in its own commit.
3. **P4** (Buy) and **P5** (Labels) are independent areas — can run in parallel
   with the POS work if you want more than one session.
4. Every stock-touching path reuses the proven atomic engine; test each feature in
   the browser against the real-data snapshot, then re-run the regression set
   (TEST-LOG.md) before calling it done.

**Total: ~8–12 dev-days.** After all six land + P0, re-run the full validation and
a production build, then it's a genuine drop-in replacement.

## Open decision
- Provide DB access for the schema dump + real-data snapshot (P0)? Without it I can
  still build against the reconstructed schema, but P3 needs the length columns and
  testing stays on synthetic stock.
