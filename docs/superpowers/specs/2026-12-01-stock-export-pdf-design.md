# Stock product export (PDF builder)

**Date:** 2026-12-01 · **App:** aadinath-showcase (admin · Stock)

## Intent / Why
Make any product list exportable as a PDF the owner configures: filter and tick
the products, tick which columns to include (barcodes, prices, supplier name, …),
and download or print it. Reusable **saved templates** (e.g. "count sheet",
"prices", "barcodes") mean the common exports are one click. One tool, phone + laptop.

## Decisions (from the owner)
- **One Export tool** (a single page in Stock), not a button per tab.
- **Barcodes as separate columns** — piece, pack and box barcodes can each be their
  own column (only for products that have that size).
- Tick columns on/off; tick the products (in a scrollable list) that go in the PDF.
- A **stock-count** PDF (a count sheet with a blank "Counted" column).
- **Saved, named templates**: save the current columns + filters under a name;
  picking it later re-applies everything and you just Generate/Download.
- A **date filter**: only products added (or modified) in a chosen range, combined
  with the other filters.
- **Download or print.** Layout is my call — no constant scrolling, works on both
  phone and laptop.

## Approach
A new **Stock → Export** page.

**Layout (no-scroll, phone + laptop):** a **sticky top toolbar** that always stays
on screen — search, category, stock (all/in/out), date-added range, a "Columns"
button opening a tick-list, a "Template" picker, selected-count, and **Generate PDF /
Print**. Below it, the **product list scrolls** with a tick-box per row and a
"Select all (filtered)" control. Because the toolbar is pinned, you tick products as
you scroll and Generate without scrolling back up. On phone the toolbar wraps and the
column tick-list is a popover.

**Columns (each a toggle):** product name, SKU, **piece barcode**, **pack barcode**,
**box barcode**, purchase price, selling price, supplier's name, stock (box·pack·pcs),
brand/model, category, reorder level. "Supplier's name" uses an optional supplier
picker → `supplier_product_names` (falls back to the product's `supplier_item_name`,
then our name).

**Stock-count mode:** a toggle (or a built-in "Count sheet" template) that sets the
columns to name · SKU · current stock (box·pack·pcs) and adds a wide blank **Counted**
column to write in; one row per selected product.

**Date filter:** "Added between" uses `products.created_at`. *Modified* isn't tracked
yet (no `updated_at` on products) — v1 does "added"; adding "modified" needs a small
migration (an `updated_at` column + a touch trigger), offered separately.

**Saved templates:** a new table `export_templates(id, name, config jsonb, created_by,
created_at)` (admin RLS), so templates sync across the owner's phone and laptop. The
config stores the ticked columns, filters, barcode choice and count-sheet flag. Save /
rename / delete; picking one applies its config. **Needs a migration run in Supabase**
(like the others). Until then the tool still works; only saving/loading templates is off.

**PDF generation (jsPDF, already a dependency):** a paginated table of the selected
products with the chosen columns and a title/date header. Barcode columns render with
JsBarcode → canvas → data-URL → `addImage`. **Download** = `doc.save(...)`; **Print** =
open the PDF blob and trigger print (`autoPrint`).

## Non-goals
- Excel/Word export (PDF is the deliverable; a CSV button is a cheap optional add).
- Editing products from the export.
- Per-tab export buttons (chosen: one tool).

## Build order (phases)
1. Export page + sticky toolbar + product list (filters incl. date-added, select).
2. PDF generation with the toggleable columns (incl. the separate barcodes) +
   Download/Print.
3. Count-sheet mode.
4. Saved templates (migration + save/load/delete).

## Verify
Build passes. In the tool: filter + date-range narrows the list; ticking columns and
products then Generate produces a PDF with exactly those columns (barcodes scan);
Count-sheet adds the blank column; a saved template reloads its columns+filters.
**Testing note:** the Export page is behind the admin login, so I can't click-test it
myself — I'll verify the build and reason through the phone/laptop flows carefully, and
you confirm; I'll iterate on anything awkward.
