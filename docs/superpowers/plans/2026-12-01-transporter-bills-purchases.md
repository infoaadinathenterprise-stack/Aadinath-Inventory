# Transporter Bills & Purchase Improvements — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the missing-products bug on purchases, add shared transporter bills (group purchases, split the charge, suggest prices), and make a purchase editable stock-safely.

**Architecture:** Reuse the existing `purchases` + `purchase_items` model. Add a `transporter_bills` table; link purchases via `transporter_bill_id`; reuse `delivery_charge` as each purchase's (editable) transport share. All UI in `Purchases.tsx` (Buy page). Ships in 3 phases: bug fix → transporter bills → editing.

**Tech Stack:** Next.js 16 static export, React 19, TypeScript, Supabase, Tailwind 4.

**Spec:** `docs/superpowers/specs/2026-12-01-transporter-bills-purchases-design.md`

## Global Constraints

- Supabase migrations additive & safe on live prod (copy `30_box_items.sql` header style).
- No native `confirm`/`prompt` — `.ops-overlay` modals.
- No unit-test harness; **do not add one**. Verify each task with `npm run build`
  (from `aadinath-showcase/`) + the named in-app check. Images via `lib/deliveryReceipt`.
- Prices VAT-inclusive (16%). Goods-in/out only through `stockTxn`.

## Review Focus

- **Purchase with items beyond the old 2,000 cap** → its lines and count now load. (Task 1)
- **Σ shares ≠ bill total** → the bill view shows the remainder and warns, but still saves. (Task 4)
- **Editing one share** → others unchanged, remainder recomputes live. (Task 4)
- **Edit reduces a qty below what's already sold** → rejected with a clear message (same guard as delete). (Task 5)
- **Suggested price with missing cost/transport (nulls, zero qty)** → shows "—", no divide-by-zero. (Task 4)

---

### Task 1: Fix missing-products bug (scoped item load)

**Files:** Modify `app/admin/_views/buy/Purchases.tsx` (`load`, line ~63-75).

- [ ] **Step 1:** After the purchases query resolves, load items scoped to the visible purchases: replace the global `purchase_items ... .limit(2000)` with `supabase.from('purchase_items').select(...).in('purchase_id', purchaseIds)` where `purchaseIds` = the loaded purchases' ids (guard empty array → skip query, set `[]`).
- [ ] **Step 2:** `npm run build` → passes.
- [ ] **Step 3:** In-app check: open a purchase whose lines previously showed empty → products now appear; list "Items" counts are correct.
- [ ] **Step 4:** Commit (`fix: load purchase items scoped to visible purchases (was capped at 2000)`).

### Task 2: DB migration — transporter_bills + purchase link

**Files:** Create `supabase/32_transporter_bills.sql`.

**Interfaces:** Produces `transporter_bills(bill_id pk, transporter_id int, bill_date date default current_date, total_charge numeric, bill_image_url text, notes text, created_at timestamptz)` and `purchases.transporter_bill_id integer`.

- [ ] **Step 1:** Write the migration: `create table if not exists public.transporter_bills (...)`; `alter table public.purchases add column if not exists transporter_bill_id integer;`. RLS admin-only mirroring `transporters` (read/ins/upd/del where `app_role()='admin'`). ADDITIVE/SAFE header + `-- To undo:` footer.
- [ ] **Step 2:** `npm run build` → passes (no app code yet; SQL file only).
- [ ] **Step 3:** Commit (`feat: transporter_bills table + purchases link (migration)`). Owner runs it in Supabase before Phase 2 is used — note in summary.

### Task 3: Record form — attach to a transporter bill + separate photo

**Files:** Modify `app/admin/_views/buy/Purchases.tsx` (form state, `save`, record modal).

**Interfaces:** Consumes Task 2 schema. Produces: on save, a purchase may carry `transporter_bill_id`; `delivery_charge` defaults to `round(bill.total_charge / N)`.

- [ ] **Step 1:** Load open transporter bills in `load`: `transporter_bills.select('bill_id, transporter_id, total_charge, bill_image_url, bill_date')`. Add a `billsByTransporter` memo.
- [ ] **Step 2:** In the record modal, add a "Transporter bill" control: when a transporter is picked, offer its existing bills (each: date · total · N purchases) **or** "New bill" → inputs for total charge + a **transporter bill photo** (separate `File` state).
- [ ] **Step 3:** In `save`: if "New bill", insert `transporter_bills` (upload photo via `uploadReceipt`-style helper → `bill_image_url`), get `bill_id`; else use the chosen `bill_id`. Set the purchase's `transporter_bill_id` and `transporter_id` (from the bill), and `delivery_charge = round(total_charge / (existingCount + 1))`. Keep the standalone path (no bill) unchanged.
- [ ] **Step 4:** `npm run build` → passes.
- [ ] **Step 5:** In-app check: record a purchase with a new bill (total 10000, photo) → saved with share 5000-ish; record a second purchase attached to that bill → both linked.
- [ ] **Step 6:** Commit (`feat: attach a purchase to a shared transporter bill + separate photo`).

### Task 4: Transporter bill view — shares, remainder, suggested price

**Files:** Modify `app/admin/_views/buy/Purchases.tsx` (add a bills section/tab + detail).

**Interfaces:** Consumes Tasks 2-3.

- [ ] **Step 1:** Add a "Transporter bills" view (toggle/tab on the Buy page): list bills with transporter, date, total, purchase count, Σ shares vs total.
- [ ] **Step 2:** Bill detail: list its purchases, each with an **editable transport share** (`delivery_charge`), a live **remainder** (`total − Σ shares`) with a warning tag when non-zero; Save writes each changed `delivery_charge`. Show the transporter photo (`receiptLink`).
- [ ] **Step 3:** Suggested-price helper: for each product line in a purchase, `perUnitTransport = (lineShare)/qty` where `lineShare = purchaseShare × (line.total_price / purchaseSubtotal)`; `suggested = (unit_price + perUnitTransport) × 1.30`. Show in the purchase detail table; `—` when inputs are null/zero (no divide-by-zero).
- [ ] **Step 4:** `npm run build` → passes.
- [ ] **Step 5:** In-app check: two purchases on a 10000 bill show 5000 each; edit one to 6000 → remainder shows −1000 warning; a line unit 100 + 20 transport shows suggested 156.
- [ ] **Step 6:** Commit (`feat: transporter bill view with editable shares + suggested price`).

### Task 5: Edit a purchase (stock-safe)

**Files:** Modify `app/admin/_views/buy/Purchases.tsx` (detail → edit mode; `save` reused for edit).

- [ ] **Step 1:** Add an "Edit" action on the purchase detail that opens the record form pre-filled from the purchase + its items (supplier, date, location, transporter/bill, lines, tax, photos).
- [ ] **Step 2:** On edit-save: compute per-product **stock delta** = newPieces − oldPieces; apply one atomic `stockTxn` (mov_type `PURCHASE_IN` for positive, `ADJUSTMENT_OUT` for negative); upsert changed `purchase_items`, delete removed, insert added; update `purchases` fields + `total_amount`; replace photos if changed; refresh `buying_price`.
- [ ] **Step 3:** Guard: if a reduction drives any product's stock negative, the `stockTxn` fails → surface the error, change nothing (same as delete's guard).
- [ ] **Step 4:** `npm run build` → passes.
- [ ] **Step 5:** In-app check: edit a purchase's qty up → stock rises by the delta; edit down → falls; over-reduce past sold stock → rejected with a message; edit a price → line + buying_price update.
- [ ] **Step 6:** Commit (`feat: edit a purchase, re-applying the stock difference`).

---

## Notes for the owner (post-build)
- Run `supabase/32_transporter_bills.sql` in Supabase before using transporter bills.
- Nothing is pushed to production until you say so.
