# Pieces → Packs → Boxes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give each product a pack tier (pcs per pack, packs per box) so stock is counted and sold as pieces/packs/boxes, any label scans to the right unit with step-down, and the Labels page prints all three label types.

**Architecture:** Product-level packing settings (Approach 1). Stock stays stored as loose pcs + whole boxes; packs are a derived view. A "pack" is a new unit multiplier between piece and box, reusing the existing POS drain logic. Labels encode `PK:<SKU>` / `BOX:<SKU>`; counts come from current product settings at scan time.

**Tech Stack:** Next.js 16 static export, React 19, TypeScript, Supabase, Tailwind 4.

**Spec:** `docs/superpowers/specs/2026-12-01-packs-pieces-boxes-design.md`

## Global Constraints

- Supabase migrations must be **additive and safe on the live production DB** (copy the "ADDITIVE & SAFE" header style of `supabase/30_box_items.sql`).
- No native `confirm()`/`prompt()` — use `.ops-overlay` modals (webview suppresses them).
- Static export only; logic in Supabase RPC + client. No new npm dependencies.
- No unit-test harness exists; **do not add one**. Verify each task with `npm run build` (run from `aadinath-showcase/`) plus the named in-app check. Keep conversion math in pure, exported functions.
- Money is VAT-inclusive Ksh; prices are per selected unit.

## Review Focus

- **`pcs_per_pack` null/blank** → product has no pack tier; everything behaves exactly as today, no crash, no pack button. (Task 3, Task 6-Labels)
- **Division by zero / non-exact packs** → `packs = floor(loose / pcs_per_pack)`; if `pcs_per_pack` is 0 or null, treat as "no packs" and never divide. (Task 3)
- **Scanning `PK:`/`BOX:` for an unknown SKU or a product not stocked at the POS location** → the existing "No product" / "Not in <location>" error path fires, no line added. (Task 4)
- **Selling more packs/boxes than in stock** → `buildSellOps`'s existing total-pieces guard throws a clear message in piece terms. (Task 3)
- **Switching a scanned line's unit (box→pack→pc)** → qty cap / max recomputes for the new unit so the operator can't oversell. (Task 4)

---

### Task 1: DB migration + Product type

**Files:**
- Create: `supabase/31_pack_tier.sql`
- Modify: `lib/types.ts` (the `Product` interface, after `pieces_per_box`/`box_selling_price`)

**Interfaces:**
- Produces: `products.pcs_per_pack integer`, `products.packs_per_box integer`, `products.pack_selling_price numeric(12,2)`; `Product.pcs_per_pack: number | null`, `Product.packs_per_box: number | null`, `Product.pack_selling_price: number | null`.

- [ ] **Step 1:** Write `supabase/31_pack_tier.sql`: `alter table public.products add column if not exists pcs_per_pack integer; ... packs_per_box integer; ... pack_selling_price numeric(12,2);` with the ADDITIVE/SAFE comment header and an `-- To undo:` footer dropping the three columns. No RLS change (products policies already cover new columns).
- [ ] **Step 2:** Add the three fields to `Product` in `lib/types.ts`.
- [ ] **Step 3:** `npm run build` → passes.
- [ ] **Step 4:** Commit (`feat: pack-tier columns + Product type`). The owner runs `31_pack_tier.sql` in Supabase before the feature is used (note this in the final summary).

### Task 2: ProductForm — enter pcs/pack & packs/box

**Files:**
- Modify: `app/admin/_views/stock/ProductForm.tsx`

**Interfaces:**
- Consumes: `Product.pcs_per_pack`, `packs_per_box`, `pack_selling_price` (Task 1).
- Produces: on save, writes those three fields and sets `pieces_per_box = (pcs_per_pack || 0) × (packs_per_box || 0)` when both are present (else leaves `pieces_per_box` to its own existing field).

- [ ] **Step 1:** Add two number inputs near the existing `pieces_per_box`/box-price fields: "Pieces per pack" (`pcs_per_pack`) and "Packs per box" (`packs_per_box`), plus an optional "Pack price" (`pack_selling_price`). Match existing `ops-field` styling.
- [ ] **Step 2:** Show a live hint: `= {pcs_per_pack × packs_per_box} pcs per box` when both set.
- [ ] **Step 3:** On save, include the three new fields; when both pcs/pack and packs/box are set, also set `pieces_per_box` to their product. Leave `pieces_per_box` directly editable as today when pack fields are blank.
- [ ] **Step 4:** `npm run build` → passes.
- [ ] **Step 5:** In-app check (preview, `/admin` → Stock → a product): the three fields show, the hint computes, saving persists and sets `pieces_per_box`.
- [ ] **Step 6:** Commit (`feat: product pack settings in ProductForm`).

### Task 3: POS unit model — add the 'pack' unit (pure logic)

**Files:**
- Modify: `lib/posSale.ts`

**Interfaces:**
- Consumes: `Product.pcs_per_pack`, `pack_selling_price` (Task 1).
- Produces: `PosUnit = 'piece' | 'pack' | 'box'`; `unitPieces(p: Product, u: PosUnit): number`; `unitLabel`, `defaultSellPrice`, `maxForProduct` extended for `'pack'`. `CartLine.unit` now accepts `'pack'`.

- [ ] **Step 1:** Change `PosUnit` to include `'pack'`. Add `export function unitPieces(p, u)` returning `1` (piece), `p.pcs_per_pack || 1` (pack), `p.pieces_per_box || 1` (box).
- [ ] **Step 2:** `unitLabel`: pack → `'Pack'`. `defaultSellPrice`: pack → `pack_selling_price ?? (selling_price != null && pcs_per_pack ? selling_price × pcs_per_pack : null)`.
- [ ] **Step 3:** `maxForProduct`: for pack → `floor(pool / (pcs_per_pack||1))`. In `buildSellOps`, compute `movPieces = qty × unitPieces(p, unit)` (replacing the `isBox ? qty*ppb : qty` line); keep the whole-box optimization gated on `unit === 'box'`.
- [ ] **Step 4:** `npm run build` → passes. Reason-check in the commit message: pack of `pcs_per_pack` drains as pieces (loose first, breaks a box only when loose runs out), identical path to a piece sale of that many pieces.
- [ ] **Step 5:** Commit (`feat: pack unit in POS sale logic`).

### Task 4: POS UI — scan to unit + per-line unit switch

**Files:**
- Modify: `app/admin/_views/sell/Pos.tsx`

**Interfaces:**
- Consumes: `unitPieces`, `PosUnit`, `unitLabel`, `defaultSellPrice`, `maxForProduct` (Task 3).

- [ ] **Step 1:** In `resolveScan`, add before the SKU lookup: match `^PK:(.+)$` → resolve product by that SKU → add a cart line `{unit:'pack', qty:1, sellPrice: defaultSellPrice(p,'pack')}`; match `^BOX:(.+)$` → same with `unit:'box'`. Keep `BX<digits>` and legacy `BX:<SKU>:<pcs>` exactly as they are.
- [ ] **Step 2:** On each cart line, add a unit switch (Pc / Pack / Box) shown only for products with the relevant tier (`pcs_per_pack` for Pack, `pieces_per_box` for Box). Changing unit sets `line.unit`, resets `sellPrice` to `defaultSellPrice(p, newUnit)`, and clamps `qty` to `maxForProduct(p, newUnit, …)`.
- [ ] **Step 3:** Update the profit estimate: `costPer = buying_price × unitPieces(p, unit)`.
- [ ] **Step 4:** `npm run build` → passes.
- [ ] **Step 5:** In-app check (preview POS): typing `PK:<an existing SKU>` + Enter adds a Pack line; `BOX:<SKU>` adds a Box line; switching that line to Pc changes the unit; completing a sale reduces stock by the right pieces (watch the product's stock before/after). Unknown SKU → error, no line.
- [ ] **Step 6:** Commit (`feat: scan packs/boxes and switch unit per line at POS`).

### Task 5: Labels page — print piece / pack / box

**Files:**
- Modify: `lib/wifiPrint.ts` (`buildLabelJobs`)
- Modify: `app/admin/_views/stock/Labels.tsx`

**Interfaces:**
- Consumes: `Product` pack fields; `unitPieces`/`defaultSellPrice` from `lib/posSale.ts` for price per label type.
- Produces: `buildLabelJobs(items, widthMm, heightMm)` where each item carries an explicit `barcodeValue` and `price` (so pack/box labels encode `PK:`/`BOX:` and show the matching price).

- [ ] **Step 1:** Extend `buildLabelJobs` item shape to `{ product, copies, barcodeValue, price, unitLabel }` (add fields; keep behaviour identical when they default to SKU/selling_price).
- [ ] **Step 2:** In `Labels.tsx`, add a label-type selector (Piece / Pack / Box) for the print run. Compute each selected product's `barcodeValue` (`SKU` / `PK:<SKU>` / `BOX:<SKU>`) and price (piece / pack / box default) from the chosen type.
- [ ] **Step 3:** Thread `barcodeValue`/price into both the A4 `<Barcode>`/`label-price` render and the WiFi `buildLabelJobs` call. Disable Pack/Box in the selector for products lacking that tier.
- [ ] **Step 4:** Add a tappable **packs** figure to the in-stock cell: `packs = floor(loose / pcs_per_pack)` when `pcs_per_pack` set, alongside the existing total/loose/boxes.
- [ ] **Step 5:** `npm run build` → passes.
- [ ] **Step 6:** In-app check (preview Labels): pick a pack-enabled product, choose each type, Print (A4) — the on-sheet barcode reads `PK:`/`BOX:`/SKU accordingly and price matches; the packs figure shows and sets copies.
- [ ] **Step 7:** Commit (`feat: print piece/pack/box labels on Labels page`).

### Task 6: Stock → Box mobile layout fix

**Files:**
- Modify: `app/admin/_views/stock/Boxes.tsx` (the create-box row grid) and/or `app/admin/_ui/ops.css`

- [ ] **Step 1:** Make the create-box product row stack below ~560px: product selector full width on its own line, then a clearly-labelled "pcs" input and the remove button on a second line. Use a responsive class in `ops.css` rather than the fixed inline `gridTemplateColumns: '1fr 86px 28px'`.
- [ ] **Step 2:** `npm run build` → passes.
- [ ] **Step 3:** In-app check (preview at 375px width, Stock → Box): the pcs field is fully visible and tappable; desktop layout unchanged at wide width.
- [ ] **Step 4:** Commit (`fix: Stock → Box create row usable on phone`).

---

## Notes for the owner (post-build)
- Run `supabase/31_pack_tier.sql` in the Supabase SQL editor before using the feature.
- Set "pcs per pack" / "packs per box" on the products that need it (e.g. head gasket = 2 / 400). Products left blank behave exactly as before.
- Nothing is pushed to production until you say so.
