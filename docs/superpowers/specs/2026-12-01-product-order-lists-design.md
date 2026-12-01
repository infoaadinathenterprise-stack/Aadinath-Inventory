# Product order lists (Stock → Arrange)

**Date:** 2026-12-01 · **App:** aadinath-showcase (admin · Sell, Stock, Buy)

## Intent / Why
Today every admin screen shows products A–Z by name. The owner wants products
shown in **his own order**, arranged once on a laptop by dragging, saved, and then
followed **strictly** everywhere products are listed in Sell, Stock and Buy — with
or without filters — and in the PDFs. He also wants **groups** (named headings)
inside the order, and up to **5 saved lists** to switch between.

## Decisions (from the owner)
- A new page to build the order by **dragging**; laptop first (phone only needs to
  not break).
- The order is **saved** and can be edited again later. A refresh must never lose
  work.
- **Up to 5 lists.** The one he selects is applied across the whole application.
- Every screen follows the order **strictly** — including Reorder (no more
  low-stock-first) and the **PDFs**.
- **Groups** can be made while arranging; group names show in the product lists and
  in the PDFs.
- **Newly added products** (not placed in the list yet) show **at the top**, so he
  can drag them to the right place.
- The **Sell cart stays in scan order**; only the product grid follows the list.
- The **public website stays A–Z**.

## Goals
- One saved order drives every product list in the hub screens (Sell, Stock, Buy).
- Arranging hundreds of products is quick: tick several and move them together.
- Works the same on every device: the selected list is stored in the database.

## Non-goals
- The public site (`app/products`, `app/components/ProductsBrowser.tsx`,
  `lib/catalog.ts`) — unchanged, A–Z.
- The Sell cart — unchanged, scan/tap order.
- The old pre-hub pages (`/admin/pos`, `/admin/stats`, `/admin/purchases`,
  `/admin/labels`, `/admin/images`, `/admin/inventory-audit`, …). They are not
  linked from the hub. They are not edited; any that use the shared loader simply
  receive products in the new order.
- Screens that list **records by time**, not products: Today's sales, History,
  Approvals, Purchases bills. Unchanged.
- A different list per screen or per user. One selected list for the whole shop.
- Live push to other open devices. Other screens pick up a saved order the next
  time they load.

## Anti-goals
- A list must **never hide** a product. It changes order and adds headings only. A
  product missing from the list still shows (at the top) and can still be sold.
- A half-arranged list must not go live by accident: nothing changes for the shop
  until **Save**.
- If the new table is missing or unreadable, the app must keep working A–Z, not
  show an error or an empty product list.

## Approaches considered
1. **One record per list, holding the whole sequence as JSON** *(chosen)*. A list
   is a name plus one ordered array of group headings and product ids. Saving is a
   single write, so a list is never half-saved. Same pattern as
   `export_templates`. Groups and multiple lists come for free.
2. **Separate rows** for lists, groups and items with a position number each. More
   tables and many row writes per save; a save can fail half-way. No benefit at
   this size (a few hundred products, 5 lists).
3. **A position number on each product.** Simplest, but cannot hold 5 lists or
   groups. Ruled out by the requirements.

The owner handed the "how" over; approach 1 is my pick.

## Data

New migration `supabase/34_product_lists.sql` (additive, safe on live, same header
and "to undo" style as `33_export_templates.sql`):

```
product_lists
  id          bigserial primary key
  name        text not null unique
  items       jsonb not null default '[]'
  is_active   boolean not null default false
  updated_by  text
  updated_at  timestamptz not null default now()
  created_at  timestamptz not null default now()
```

- **`items`** is one ordered array. Each entry is either a **product id** (number)
  or a **group heading** `{ "g": "Group name" }`. A product belongs to the nearest
  heading above it. Products before the first heading are in the list but
  ungrouped.
  Example: `[12, 40, {"g":"Fast movers"}, 7, 3, {"g":"Plumbing"}, 88]`
- A product appears **at most once** in a list. Group names need not be unique.
  Empty groups are allowed and are kept.
- **At most one row has `is_active = true`.** None active means plain A–Z.
  Switching must be atomic (one statement or one function), so there is never a
  moment with two active lists.
- **At most 5 rows.** The page blocks a sixth; the database also refuses it.
- **Access (RLS):** admin and staff can **read** (staff screens need the order);
  only admin can insert, update or delete. Uses `public.app_role()` like the other
  tables.
- The owner runs the migration in Supabase, as with earlier ones.

## One place that applies the order

New pure module `lib/productOrder.ts` (no React, no Supabase — testable on its own):

- **Apply a list to products.** Input: products (A–Z) and `items`. Output: the
  products in display order, plus which section each product is in.
  Display order is:
  1. **Unplaced products** — active products not in `items` — A–Z, section title
     **"New"**.
  2. Then every product in `items`, in sequence. Products before the first heading
     form a section with **no title**; each heading starts a titled section.
  Ids in `items` that match no loaded product are skipped.
- **Split a filtered list into runs.** Input: the products a screen is about to
  show (already filtered, still in display order). Output: consecutive runs
  `{ title, products }`. A section with no visible product produces no run, so its
  heading does not show.

`lib/hooks/useProducts.ts`:
- Fetches the active list (`name`, `items`) alongside the products.
- Returns `products` **already in display order**, plus what a screen needs to draw
  headings (the section of each product and the section titles).
- The active list is stored in the same last-visit cache as the products, so the
  first paint is already in the right order.
- If the list query fails (table missing, RLS, offline) → no list → A–Z, no error.
- No list active → exactly today's behaviour and no headings.

## Screens that change

| Screen | Change |
|---|---|
| Sell → Point of sale (`_views/sell/Pos.tsx`) | Product grid follows the order, with group headings. Cart untouched. Scanning unchanged. |
| Stock → Catalogue | Remove its own A–Z sort. Group headings in the grid. |
| Stock → Export | Remove its own A–Z sort. Headings in the on-screen list **and in the PDF** (normal and count-sheet). |
| Buy → Reorder | Remove low-stock-first sorting: strict list order (plain A–Z when no list is in use). Headings in the table **and in the Order PDF**. The "low" tag and "Suggest low stock" button stay. CSV follows the order, without heading rows. |
| Stock → Images, Labels, Audit | Remove their own A–Z sorts so the order holds. No headings. |
| Product dropdowns (Move stock, Boxes, Purchases, Adjust, …) | Follow the order automatically through the loader. No headings. |
| Dashboard | Unchanged. Its "running low" panel is a ranking by urgency, not a product list. |

Heading rules, everywhere headings show:
- A heading is drawn before the first visible product of each section.
- With a search or a category/stock filter on, the order still holds, and only
  sections with a matching product show their heading.
- The untitled section (products placed before the first group) shows no heading
  text; if it follows the "New" section it gets a plain divider line so the two
  don't run together.
- In a grid the heading spans the full row. In a table it is a full-width row. In a
  PDF it is a bold line/band above that group's rows; a heading is not left alone
  at the bottom of a page.

## The Arrange page

**Where:** Stock → new tab **Arrange**, admin only
(`app/admin/_views/stock/Arrange.tsx`, registered in `app/admin/stock/page.tsx`).
Styled with the existing `ops-*` classes.

```
List: [ Shop order ▼ ]  [+ New list] [Rename] [Delete]   ● In use / [Use this list]
                                              Unsaved changes   [Reload] [Save]

NOT PLACED YET (12)              |  SHOP ORDER  (348 products · 9 groups)   [find…]
[search…] [category chips]       |  ⠿ ☐ Product 40
☐ New product A                  |  ▼ Fast movers                  [rename] [×]
☐ New product B          drag →  |     ⠿ ☐ Product 7
☐ …                              |     ⠿ ☐ Product 3
[Tick all showing]               |  ▼ Plumbing                     [rename] [×]
[Add ticked to ▼]                |     ⠿ ☐ Product 88
                                 |  [+ Add group]   [Move ticked to ▼] [Remove ticked]
```

**Lists**
- Picker shows the saved lists (max 5). **New list** asks for a name and whether to
  start **empty** or as a **copy** of the list on screen. Disabled with a short
  note when 5 exist.
- **Rename**, **Delete** (with a confirm). Deleting the list in use puts the app
  back to A–Z.
- **Use this list** makes it the one the whole app follows; the list in use shows
  an "In use" badge. A **"Use A–Z (no list)"** choice switches lists off.
- Selecting a list in the picker only opens it for editing. It does not change
  what the shop sees.
- New list, Rename, Delete and Use this list take effect **straight away** in the
  database (a new list is created at once, empty or copied, so it has an id).
  Only the **arrangement** — products and groups — waits for Save.
- "Use this list" on a list with unsaved changes applies its **last saved**
  version; the page says so.

**Left: Not placed yet**
- Every active product that is not in the list being edited, A–Z.
- Search and category chips, so he never scrolls the whole catalogue.
- Tick boxes, **Tick all showing**, and **Add ticked to** (a group, or the end of
  the list).
- Drag one product — or, when dragging a ticked one, all ticked — to an exact spot
  on the right.

**Right: the list**
- Rows have a drag handle. Drag to reorder within a group, into another group, or
  to before the first group.
- **Add group** adds a heading at the end; headings can be renamed, collapsed, and
  dragged — dragging a heading moves the whole group with its products. Collapsed
  or open is only a view on this page; it is not saved and does not affect other
  screens.
- Removing a group heading (×) keeps its products where they are; they join the
  group above.
- Tick boxes with **Move ticked to** (a group) and **Remove ticked** (back to Not
  placed yet).
- A find box to locate a product in a long list.
- Rows are compact (name, then SKU/brand) so many fit on a laptop screen.

**Saving — "a refresh must not lose it"**
- Every change is kept automatically as a **draft on this laptop** (browser
  storage, one draft per list). Refreshing, closing the tab or logging out and
  back in brings the draft back, marked **Unsaved changes**.
- **Save** writes the list to the database and clears the draft. From then on
  every device shows the new order on its next load.
- **Reload** throws away the draft (after a confirm if there are unsaved changes)
  and loads the last saved version.
- If the saved list was changed on another device after this draft was started,
  Save asks before overwriting.
- On Save, product ids that no longer match an active product are dropped.

**If the migration has not been run:** the page says so plainly instead of
failing, and the rest of the app carries on A–Z.

## Left to the builder
- Drag-and-drop mechanics. My call: the browser's built-in drag and drop, **no new
  dependency**. Mouse on a laptop is the target; touch dragging is not required.
- Exact component split inside the Arrange page, state shape, draft storage key.
- How to guarantee one-active and max-5 in SQL (function, trigger or constraint).
- Exact look of headings, within the existing `ops-*` styling.
- Reading `node_modules/next/dist/docs/` first, as `AGENTS.md` requires.

## Build order
1. Migration + `lib/productOrder.ts` with tests for the ordering rules.
2. Loader applies the active list; remove the per-screen A–Z sorts. (With no list
   saved, nothing looks different yet.)
3. Arrange page: lists, tray, drag, groups, draft, Save / Reload, Use this list.
4. Group headings on Sell grid, Catalogue, Export, Reorder.
5. Group headings in the Export PDF and the Reorder Order PDF.

## Verify
- Ordering rules covered by tests: unplaced first A–Z under "New"; list sequence
  kept; unknown ids skipped; filtered runs drop empty sections; no list → A–Z.
- `npm run build` and `npm run lint` pass.
- In the app: arrange a list with two groups, Save, refresh → still there. Mark it
  in use → Sell grid, Catalogue, Reorder, Export, Images, Labels and Audit show the
  same order; headings where specified. Search and category filters keep the order.
  Add a product → it shows first under "New" everywhere and in the Not placed tray.
  Export PDF and Order PDF print in the same order with group headings. Switch to
  another list, then to A–Z → every screen follows. Refresh mid-edit → the draft is
  back with "Unsaved changes". Staff login: sees the order, has no Arrange tab.
- Scan three products in Sell out of list order → cart keeps scan order.
