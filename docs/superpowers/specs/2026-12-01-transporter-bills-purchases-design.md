# Transporter bills & purchase improvements (Buy page)

**Date:** 2026-12-01
**App:** aadinath-showcase (admin · Buy page) — Next.js 16 static export, Supabase, teal "ops" admin.

## Intent / Why

The shop buys goods from suppliers (purchases) and pays transporters to deliver
them. Often **one transporter trip delivers several separate purchases** (e.g.
one order from Almadar + one from ASL) on a **single transporter bill** (e.g.
10,000). The owner needs to: see which purchases came on a given transporter
bill, split that charge across them, and from that work out a selling price that
covers cost + transport + a 30% margin. Also, opening an old purchase currently
doesn't show its products, and purchases can't be edited to fix mistakes.

## Goals

1. **Fix:** opening a past purchase reliably shows its product lines.
2. Upload a **transporter bill photo separately** from the purchase bill photo.
3. **Group several purchases under one transporter bill** — chosen while recording
   a purchase (attach to an existing open bill for that transporter, or start a
   new bill).
4. Per transporter bill: **see which purchases are on it**, with each purchase's
   **transport share** (default = bill total ÷ number of purchases, **editable**),
   and a running remainder so the shares still sum to the bill total.
5. A **suggested selling price** per product = landed cost × 1.30, where landed
   cost = unit purchase price + that product's share of the purchase's transport.
6. **Edit a purchase** after the fact — quantities, prices, tax, supplier, both
   bill photos — safely re-applying the stock difference.

## Non-goals

- Automatic weight/volume-based split (owner sets the real split by hand).
- Touching the separate `purchase_orders` / Reorder flow.
- A full accounting/landed-cost ledger — the suggested price is a guide, not a
  posted cost.

## Anti-goals

- Breaking existing purchase recording or the goods-in → stock path.
- An edit that corrupts stock counts (double-applying or losing goods-in).

## Constraints

- Migrations additive & safe on live prod (copy the `30_box_items.sql` header style).
- Webview: no native `confirm`/`prompt` — use `.ops-overlay` modals.
- Reuse `lib/deliveryReceipt` (`uploadReceipt`/`receiptLink`) for images.
- Prices are VAT-inclusive (Kenya 16%).

## Current state (found)

- `purchases` (purchase_id, supplier_id, purchase_date, total_amount, status,
  notes, **transporter_id**, **delivery_charge**, **bill_image_url**).
- `purchase_items` (id, purchase_id, product_id, quantity, unit_price,
  total_price, location_id, discount_pct, tax_inclusive) — one row per product.
- `transporters` (transporter_id, name, phone, …).
- Buy page `Purchases.tsx`: records to purchases + purchase_items; goods-in via
  `stockTxn`; updates each product's `buying_price`; one bill photo; **delete
  only, no edit**.
- **Bug cause:** the items load is a single `purchase_items` query capped at
  `.limit(2000)` with no ordering — once total items exceed 2,000, some
  purchases' lines don't load, so the list count and detail show empty.

## Approaches considered

1. **Even split, editable per order, shared-bill entity** — *CHOSEN* (owner's
   call). Default share = total ÷ N, each editable; a new `transporter_bills`
   table groups purchases. Simple, matches how the owner actually decides the split.
2. Auto value/box/weight split — rejected: the owner says the real cost depends on
   load/size/weight the system can't know, so a computed split would be wrong and
   still need manual correction.

## The model (decided)

### New table — `transporter_bills`
`bill_id` (pk), `transporter_id` (fk), `bill_date` (default today),
`total_charge` numeric, `bill_image_url` text, `notes` text, `created_at`.
RLS: admin-only (mirror `transporters`).

### `purchases` — new columns
- `transporter_bill_id integer null` → links a purchase to a shared bill.
- Reuse existing **`delivery_charge`** as that purchase's **transport share**
  (both for standalone purchases and bill-linked ones).
- `transporter_bill_image_url` is **not** needed on purchases — the transporter
  photo lives on the bill; the existing `bill_image_url` stays the *purchase*
  (supplier invoice) photo.

### Split behaviour
- When a purchase is attached to a bill, its `delivery_charge` defaults to
  `round(total_charge / N)` where N = purchases on that bill. Editable per
  purchase. The bill view shows `Σ shares` vs `total_charge` and the remainder.
- `transporter_id` on a bill-linked purchase is set from the bill.

### Per-product transport (for the price helper)
Within a purchase, spread its transport share across lines **by line value**
(each line's `total_price` ÷ purchase subtotal). Per-unit transport =
line's transport share ÷ line qty. *(My call — proportional to cost; the owner
can always override the purchase's total share, which is what they asked for.)*

### Suggested price (helper, per product line)
`landed_unit = unit_price + per_unit_transport`; **suggested = landed_unit × 1.30**,
shown as a VAT-inclusive guide next to each line in the purchase/bill detail.
*(My call: 30% on landed cost, i.e. cost + transport; a guide, not stored.)*

### Bug fix
After loading the (≤100) purchases, load their items with
`purchase_items.select(...).in('purchase_id', purchaseIds)` — bounded to the
visible purchases, removing the global 2,000 cap. List counts and detail both fixed.

### Editing a purchase (Phase 3)
Open the existing detail in an editable form (reuse the record-purchase form,
pre-filled). On save: compute the **stock delta** per product (new pieces − old
pieces) and apply one atomic `stockTxn` (positive or negative), update
`purchase_items` (upsert changed, delete removed, insert added), update
`purchases` fields, re-point/space the bill share, and refresh `buying_price`.
If a reduction would drive stock negative (already sold), reject with a clear
message (same guard as delete). Both photos replaceable.

## Phasing (ship in order)
1. **Bug fix** — items load. Small, independent, shipped first.
2. **Transporter bills** — table + columns, attach-to-bill in the record form,
   separate transporter photo, a bill view (linked purchases, editable shares,
   remainder), and the suggested-price helper.
3. **Edit a purchase** — stock-safe edit of everything. Heaviest; last.

## Left to the builder
- Exact placement of the "attach to transporter bill" control in the record form.
- Where the bill view lives (new tab on the Buy page vs. a section under Parties).
- Styling of the suggested-price column.

## Verify
- Build passes. Bug: a purchase with items beyond the old 2,000 cap shows its
  lines. Bill: two purchases on one 10,000 bill show 5,000 each; editing one to
  6,000 shows the other's remainder / warns if Σ ≠ total. Price: a line with
  unit 100 + 20 transport shows suggested 156. Edit: changing a qty re-applies
  the stock difference; over-reduction past sold stock is rejected.
