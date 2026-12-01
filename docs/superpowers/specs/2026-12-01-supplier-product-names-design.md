# Supplier product names on reorders (Buy → Reorder)

**Date:** 2026-12-01 · **App:** aadinath-showcase (admin · Buy → Reorder)

## Intent / Why
When placing a reorder, the shop wants to put the **supplier's own name** for each
product on the order (suppliers name items differently from our catalogue). The
order PDF/CSV should show the supplier's name where given, else our product name.
Names are remembered per (supplier, product) for reuse — and this also builds the
name map a future "photo → match names → auto-add to purchase" feature will use.

## Decision
**Supplier is optional** (owner's choice). No supplier picked → the page behaves
exactly as today (our names). Reuse the existing `supplier_product_names` table
(`supplier_id, product_id, supplier_product_name, updated_at`) — confirmed present
in production, along with `suppliers`.

## Model (Reorder.tsx only; no migration)
- Add an optional **Supplier** picker. On pick, fetch that supplier's rows from
  `supplier_product_names` → prefill an editable **"Supplier name"** input per
  product (a column shown only when a supplier is chosen; placeholder = our name).
- `nameFor(p)` = supplier chosen AND a non-empty entered name → that name; else
  `p.product_name`.
- **Order PDF:** add a `Supplier: <name>` line; the Product column uses `nameFor`.
- **CSV:** columns Product (name used) · Our name · SKU · Current stock · Order qty.
- **On export (PDF or CSV):** upsert the entered names to `supplier_product_names`
  for every selected product with a non-empty name, so they're remembered next time.
- Admin-only table (existing RLS); all calls degrade gracefully on error (the order
  still exports; names just aren't prefilled/saved).

## Non-goals
- The image/OCR auto-match feature (future).
- Persisting the supplier choice across reloads (names persist in the DB; the qty
  draft stays in localStorage as today).

## Verify
Build passes. Pick a supplier → the Supplier-name column prefills from the DB; type
a name → the PDF shows it and the CSV carries both names; leave one blank → our name
is used; reopen later with the same supplier → the name is remembered.
