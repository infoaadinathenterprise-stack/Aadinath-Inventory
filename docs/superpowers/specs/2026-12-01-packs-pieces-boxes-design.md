# Pieces → Packs → Boxes (3-tier units)

**Date:** 2026-12-01
**App:** aadinath-showcase (admin side) — Next.js 16 static export, Supabase, teal "ops" admin.

## Intent / Why

The shop handles goods at three physical levels: a loose **piece**, a **pack**
(e.g. a head gasket pack = 2 pcs), and a **box** (e.g. 400 packs = 800 pcs).
Some products can't take a per-piece sticker (too small, won't stick), so the
owner labels the **pack** and scans that; sometimes a whole **box** is sold.

The system must count and convert across all three levels and, when any label is
scanned, deduct the right quantity — with the ability to **step down**: scan a
pack but sell 1 piece; scan a box but sell N packs or N pieces. This must work at
the till (Sell / POS), and the Labels page must be able to print piece, pack and
box labels.

## Goals

- Per product, define **pcs per pack** and **packs per box**.
- Show stock as **boxes + packs + loose pcs** where it's useful (Labels, POS).
- Print **piece / pack / box** labels from the Labels page (A4 sheet + WiFi).
- At POS, scanning a piece/pack/box label adds a cart line defaulting to that
  unit; the operator can switch the line's unit (piece/pack/box) and change the
  quantity before selling; stock deducts correctly.
- Fix the Stock → Box page so the pcs field is usable on a phone.

## Non-goals

- Serial tracking of each individual physical pack (that is Approach 2, rejected).
- Tracking different products mixed inside one *pack*. (The existing `BX<id>`
  container feature already covers genuinely mixed *boxes* and stays as-is.)
- Changing how stock is stored (`quantity` loose pcs + `box_quantity` whole boxes stay).

## Anti-goals (failure even if it technically works)

- Making the owner create/label every individual pack (too much daily work).
- Breaking existing piece/box sales, existing `BX<id>` container stickers, or the
  current stock math on the live 182-product catalogue.

## Constraints

- Migrations must be **additive and safe on the live production DB** (it's in use).
- Webview suppresses native `confirm()`/`prompt()` → use `.ops-overlay` modals.
- Static export; no server code beyond Supabase RPC.

## Approaches considered

1. **One stock number, three labels** — *CHOSEN.* Product-level `pcs_per_pack` /
   `packs_per_box`; stock stays in loose pcs + whole boxes; packs are derived;
   three *encoded* barcodes. Simple, reuses the POS drain/box logic and the
   legacy `BX:<SKU>:<pcs>` sticker parsing that already exists.
2. **Serialized nested containers** — rejected. Every pack and box uniquely
   labelled and nested; handles mixed contents but forces the owner to label
   every pack (400/box) one at a time, and is a far bigger build.

Owner picked #1: uniform packs, charge by whatever the scanned label is,
sometimes sell a whole box.

## The model (decided)

### Product settings — new columns on `products`
- `pcs_per_pack integer` — pieces in one pack (e.g. 2).
- `packs_per_box integer` — packs in one box (e.g. 400).
- `pack_selling_price numeric(12,2) null` — optional price of one pack; when
  blank, derived as `selling_price × pcs_per_pack`.
- On save, set `pieces_per_box = pcs_per_pack × packs_per_box` so **all existing
  box logic is untouched**. If `pcs_per_pack` is blank, the product simply has no
  pack tier (behaves exactly as today).

### Stock storage — unchanged
`stock_by_location.quantity` (loose pcs) + `box_quantity` (whole boxes). Packs are
a **view**, not stored: from loose pcs, `packs = floor(loose / pcs_per_pack)`,
`remainder = loose % pcs_per_pack`. Display e.g. `3 boxes · 120 packs · 5 pcs`.

### Barcodes / labels — encoded, no new columns
- **Piece** label → barcode = `stock_keeping_unit` (SKU). Unchanged.
- **Pack** label → barcode = `PK:<SKU>` (count comes from the product's current
  `pcs_per_pack` at scan time).
- **Box** label → barcode = `BOX:<SKU>` (count from current `pieces_per_box`).
- **Legacy** `BX:<SKU>:<pcs>` stickers keep their exact current behaviour
  (a piece line of `pcs`) so nothing already printed changes.
- Container boxes keep their own `BX<id>` stickers — different thing, still works.

Rationale: deriving the count from current product settings (rather than baking a
number into the sticker) means re-pricing/re-packing a product doesn't require
reprinting, and matches "charge by the pcs in that pack". Distinct `PK:`/`BOX:`
prefixes avoid any collision with the legacy `BX:` and container `BX<id>` codes.

### POS unit model
- Extend `PosUnit` from `'piece' | 'box'` to `'piece' | 'pack' | 'box'`.
- `unitPieces(p, unit)` = `1` / `pcs_per_pack` / `pieces_per_box`.
- `defaultSellPrice`: pack → `pack_selling_price ?? selling_price × pcs_per_pack`;
  box → existing `box_selling_price ?? selling_price × pieces_per_box`.
- `buildSellOps`: `movPieces = qty × unitPieces(unit)`; the existing drain
  (loose-first, break boxes, multi-location overflow, components) is reused
  unchanged. Keep the whole-box optimization for box unit.
- Update `unitLabel`, `maxForProduct`, and the profit estimate for the pack unit.

### POS scan (`resolveScan`)
- `PK:<SKU>` → product by SKU → add line `{unit:'pack', qty:1}`.
- `BOX:<SKU>` → add line `{unit:'box', qty:1}`.
- `BX:<SKU>:<pcs>` (legacy) → unchanged (piece line of `pcs`).
- SKU alone → piece line (current `addToCart`, unchanged).
- `BX<digits>` → container box (unchanged).
- **Every added line gets a unit switch (Pc / Pack / Box) and an editable qty**,
  so "scan a pack, sell 1 pc" or "scan a box, sell 3 packs" just works. Switching
  the unit recomputes price and the max.

### Labels page
- Add a **label-type** choice for the print run: Piece / Pack / Box.
- The copies you set print as that type, encoding the matching barcode and showing
  the unit + the matching price (pack price / box price).
- Add a tappable **packs** figure to the existing in-stock cell (total / loose /
  packs / boxes), consistent with what's there now.
- This is what fixes "can't print box labels" — the Labels page simply had no box
  option before. The separate Stock → Box `BX<id>` container print is unaffected.
- Keep the shared "✓ Printed" marks; v1 keeps them **per product** (not per type).

### Stock → Box mobile fix
The create-box row uses a 3-column grid `1fr 86px 28px`; on a narrow phone the
86px pcs input is cramped to the point of being unusable. Make the row **stack**
below ~560px: product selector full width, then a clearly-labelled pcs field and
the remove button on their own line. Pure layout/CSS; no logic change.

## Left to the builder
- ProductForm layout for pcs/pack and packs/box, with a live "= N pcs per box" hint.
- Exact placement of the per-line unit switch in the POS cart row.
- Wording/figures shown on the pack and box stickers.
- Whether the ✓-printed mark should later become per-(product, label-type).

## Verify
- Build passes.
- POS: scan a pack → line = `pcs_per_pack` pcs; switch to Pc → 1 pc; scan a box →
  box line; completing the sale reduces stock correctly (loose first, breaks a box
  when needed). Existing piece/box sales and `BX<id>` containers still work.
- Labels: print each of the three types; each barcode scans back to the right unit.
- Phone: Stock → Box pcs field is visible and usable.
