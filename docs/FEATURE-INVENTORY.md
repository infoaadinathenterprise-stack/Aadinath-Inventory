# Aadinath Admin — Complete Feature Inventory

Every feature in the current admin, organized by the 5 new hubs. This is the
build checklist for the fresh rebuild: each item gets implemented in the new
ops design (reusing only the pure data/RPC layer, never the old UI) and tested
before it's ticked.

Legend: `[x]` done · `[ ]` to build · **RPC**/table notes in parentheses.

---

## BUILD STATUS (updated)
All **5 hubs are built, wired to real local data, and tested in the browser**, in the fresh ops design:
- ✅ **Dashboard** — KPIs, low-stock, live approvals
- ✅ **Sell** — POS (location tabs, grid, scan, cart, piece/box selling, component auto-deduct, cross-location sourcing, atomic checkout), Today's Sales (totals, line items, void+restock, withdrawals), Approvals
- ✅ **Stock** — Catalogue (+adjust add/remove/transfer, add/edit/delete product), Images (upload+bulk generate), Labels (barcode A4 sheet), History (ledger), Audit (count+correct)
- ✅ **Buy** — Purchases (goods-in → stock), Reorder (suggestions, order PDF/CSV, draft), Suppliers & Transporters
- ✅ **People & Settings** — Staff (CRUD/PIN/role), Printer (relay status), Company
- ✅ **Responsive** — mobile nav drawer + stacked layouts verified at 375px
- ✅ **Local-day fix** — business day matches the Kenya clock

### Polish round (done)
- ✅ POS **VAT (16% inclusive)** breakdown line in the sale totals
- ✅ POS **camera barcode scanner** (ops-styled, zxing, back camera + TRY_HARDER) with always-on manual fallback
- ✅ POS **move stock between stores** (atomic transfer, shows available at source)
- ✅ Purchases **detail drawer**, **delete with atomic stock reversal** (fails safe if goods already sold), **overpay flag** (inline + row/drawer badges vs median unit cost)
- ✅ Dashboard **per-location breakdown** on every low-stock row (zeros in red)

### REQUIRED — missing, confirmed in ACTIVE production use (see REAL-DATA-VALIDATION.md)
The real database proves these are used (my earlier "no data, defer" was wrong — it was judged on empty seed data):
- ✅ **DONE — Depletable barcoded boxes** (migration 29 + POS + Stock>Boxes tab). A box keeps its identity and its count draws down, synced to total stock both ways: scan `BX<id>` to sell N from a box, or sell loose pieces and the oldest box opens (reconcile). Boxes tab views/creates/prints/voids boxes. Production: apply migration 29 + verify against the 477 real boxes.
- **Choice-group option picker** — **12 of 26** `product_components` rows set `choice_group`. POS must let the cashier pick an alternative per group (currently auto-deducts all). NOT built.
- **WiFi label-relay printing** (`print_relays` / `print_jobs`) — **331 print jobs**, 2 relays. Labels must send to the relay and poll status. NOT built (needs relay to fully test).
- **Purchase bill images + delivery charge + transporter** — real columns on `purchases`. NOT built.
- **Purchase per-item VAT + discount** (`tax_inclusive`, `discount_pct`) — real columns on `purchase_items`. NOT built.
- **Sell-by-length / meter** (`split_type`, `conversion_factor`, `meters_per_roll`) — **9 products** (pipes/cables). The rebuild has no length-selling mode, and the local schema is missing `conversion_factor` + `meters_per_roll`. NOT built.

### Still-optional / lower priority
- **Purchase item-level edit**: delete + re-record is the safe path already built.
- **Live camera decode**: wired; needs a device to verify (manual fallback works).
- **Price memory**: skipped as a footgun unless made an explicit opt-in.

### Schema reconciliation needed
Local `00_base_schema.sql` was reconstructed, not dumped. `products` is missing real columns `supplier_item_name`, `conversion_factor`, `meters_per_roll`. Replace the reconstruction with a real `pg_dump --schema-only` before trusting edge behavior.

---

## 0. Foundations (cross-cutting)
- [x] Isolated local database (schema + seed) — never production
- [x] Local login (username + PIN) → signed token; admin & staff roles
- [x] App shell: dark teal nav rail, top bar, mobile drawer, role gating
- [x] Design system (ops.css): cards, KPIs, tabs, tables, chips, tags, toasts, modals
- [ ] Shared primitives to build: DataTable, Modal/Sheet, Tabs wrapper, Toast provider, LocationTabs, SearchBar, ConfirmDialog, money/stock formatters
- [ ] Barcode scanning: hardware-scanner input + camera scan (@zxing) + barcode parsing (SKU / box `BX<id>` / box bundles)
- [ ] PDF generation (jsPDF): purchase orders, delivery receipts
- [ ] Image capture + compression helper
- [ ] Responsive pass (phone / tablet / desktop) for every screen

## 1. Dashboard  `[x] built`
- [x] Greeting + date; "New sale" shortcut
- [x] KPIs: today's revenue, profit, items sold, low-stock count, pending-approvals count
- [x] Low-stock "reorder soon" list (total stock ≤ reorder level)
- [x] Pending approvals list with inline Approve / Reject
- [x] Quick actions (print labels, record purchase)
- [ ] Polish: live-refresh, click-through filters, per-location breakdown

## 2. Sell hub
### 2a. POS  (tables: products, stock_by_location, product_boxes, product_components · RPC: stock_txn, sell_boxes)
- [ ] Location tabs (3 stores); products in stock at the location
- [ ] Category chips + search (name/brand/model/SKU/type)
- [ ] Barcode: hardware input, camera scan, SKU/box/box-bundle parsing, ambiguous-match guard
- [ ] Add to cart by tap or scan; piece **or** box unit
- [ ] Cart panel: qty ±, unit toggle, editable sell price, remove, clear
- [ ] Box selling: box bundles, sealed boxes (product_boxes), mark sold (sell_boxes)
- [ ] Components auto-deduct: tick/untick, choice-groups, per-choice option pricing
- [ ] Cross-location overflow (pull shortfall from other stores)
- [ ] Complete sale — atomic stock + sale header + line items (stock_txn)
- [ ] Transfer / "Move" a line between locations
- [ ] Price memory (save typed price onto product / choice option)
- [ ] Restock alert after sale (low here, available elsewhere)
- [ ] VAT (16% inclusive) breakdown display
### 2b. Today's Sales  (tables: sales, sale_items, withdrawals · RPC: void_sale, add_withdrawal)
- [ ] Day picker (prev / next / today)
- [ ] Summary: revenue, cost, profit/loss, withdrawals, net cash
- [ ] Per-sale cards → expand to line items (qty, buy, sell, profit)
- [ ] Void sale (reverse + restock + log reason) — void_sale
- [ ] Withdrawals: record (add_withdrawal), list, delete
### 2c. Approvals  (table: stock_requests · RPC: approve_stock_request, reject_stock_request)
- [ ] Pending stock-in requests (product, qty, → location, requester, time)
- [ ] Approve (atomic stock add) / Reject

## 3. Stock hub
### 3a. Catalogue (+ 3 location tabs)  (products, stock_by_location, product_components · RPC: stock_txn)
- [ ] Product cards per location with live stock; stock filter (all / in / out)
- [ ] Search; category filter
- [ ] Adjust stock ± (in / out / transfer / receive) with reason — AdjustStockModal
- [ ] Add product: name, type, brand, model, auto-SKU, unit of measure, unit type (piece/box), pieces-per-box, buy/sell/box prices, reorder level, image, initial stock per location
- [ ] Edit product; duplicate / similar-name guard
- [ ] Delete product (soft-delete + clear stock, keep history)
### 3b. Components (BOM)  (product_components)
- [ ] Add/remove components on a product; always-deduct vs choice-group alternatives; per-choice sell price
### 3c. Images  (products, storage)
- [ ] Per-product photo upload (compressed)
- [ ] Bulk-generate branded placeholder images
- [ ] Move inline photos → storage; category/location filter; preview grid
### 3d. Labels  (print_jobs, product_boxes, labels_printed, print_settings · RPC: print_relay_status, void_box)
- [ ] Select products + copies; select all / clear
- [ ] Barcode label render (name + barcode + price); size presets; A4 sheet
- [ ] Print via WiFi relay (print_jobs + status polling); mark printed (labels_printed)
- [ ] Box labels: create sealed boxes, box barcodes, void box (void_box)
### 3e. History  (stock_movements, stock_requests)
- [ ] Movement ledger: sale / transfer / stock-in / stock-out / purchase / auto-deduct / damaged
- [ ] Date-range picker + per-day calendar counts; type filters; search
- [ ] Expand: before/after snapshot, purchase bill ref, prices, est. revenue/cost
### 3f. Audit  (inventory_audit_checks, stock_by_location)
- [ ] Physical count per product; mark checked; edit stock during count
- [ ] Persist checks; reset audit; count sheet view

## 4. Buy hub
### 4a. Purchases (received)  (purchases, purchase_items, suppliers, transporters, stock_by_location · RPC: stock_txn)
- [ ] Record purchase: supplier, line items (product, qty, unit price), VAT (16% incl), discount %
- [ ] Delivery charge + receipt photo + transporter
- [ ] Bill image(s) upload (compressed, multiple)
- [ ] Goods-in → stock update (atomic)
- [ ] Edit purchase (add/edit items, reverse stock ops, add bill image)
- [ ] Delete purchase (reverse stock)
- [ ] Purchase detail drawer
- [ ] Price history per product + overpay flag (vs median unit cost)
### 4b. Reorder / Place an Order  (purchase_orders, order_drafts, supplier_products, supplier_product_names)
- [ ] Reorder suggestions (low stock) + select products, set quantities
- [ ] Per-supplier order lines; link products to suppliers; supplier product names
- [ ] Last purchase record per product; stock-by-location reference
- [ ] Generate order PDF; export Excel
- [ ] Add manual product; delete selected; save / load draft (order_drafts)
### 4c. Suppliers & Transporters  (suppliers, transporters)
- [ ] Suppliers CRUD (name, phone, address, notes) + search + soft-delete
- [ ] Transporters CRUD (same shape)

## 5. People & Settings hub
### 5a. Staff  (app_users via local auth /staff)
- [ ] User list; add (name, email, PIN, role)
- [ ] Reset PIN; activate / deactivate; role (admin/staff); last-admin guard
### 5b. Printer / Print Settings  (print_settings, print_relays)
- [ ] Relay status; printer settings
### 5c. Company  (companies)
- [ ] Company name / details (single company)

---

## Role gating (preserved)
- **Staff:** Dashboard · Sell (POS, Approvals view) · Stock (add-only → pending approval, Audit)
- **Admin:** everything

## Build order (proposed)
1. Shared primitives + barcode + PDF/image helpers
2. Sell hub (POS → Today's Sales → Approvals) — the daily driver
3. Stock hub (Catalogue → Components → Adjust → Images → Labels → History → Audit)
4. Buy hub (Purchases → Reorder → Suppliers/Transporters)
5. People & Settings
6. Responsive + full cross-feature test pass (each feature exercised with varied data)
