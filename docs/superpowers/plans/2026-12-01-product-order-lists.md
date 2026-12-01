# Product Order Lists Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the owner arrange products into up to 5 saved, grouped lists on a new Stock → Arrange page, and make every Sell / Stock / Buy product list and PDF strictly follow the list in use.

**Architecture:** Each list is one `product_lists` row whose `items` JSON is the whole sequence (`number` = product id, `{ g }` = group heading). Pure modules in `lib/` turn products + items into display order and edit the sequence; the shared loader `useProducts` applies the active list so every screen receives ordered products plus section info for headings. The Arrange page edits a local draft and writes the sequence on Save.

**Tech Stack:** Next.js 16 static export, React 19, TypeScript, Supabase (Postgres + RLS), jsPDF, plain CSS (`ops-*`). Tests: Node's built-in runner.

**Spec:** `docs/superpowers/specs/2026-12-01-product-order-lists-design.md`

## Global Constraints

- All paths are relative to `aadinath-showcase/`. Work on a new branch `feat/product-order-lists` cut from `master`; commit only there.
- Read the relevant guide in `node_modules/next/dist/docs/` before writing any Next.js code (`AGENTS.md`).
- **No new dependencies.** Drag and drop uses the browser's built-in drag events.
- Migration is additive and safe on live; copy the header / "To undo" style of `supabase/33_export_templates.sql`.
- No native `confirm` / `prompt` / `alert` — use `.ops-overlay` + `.ops-modal` (see the Move-stock modal in `app/admin/_views/sell/Pos.tsx`).
- Limits and copy, exactly: at most **5** lists; list name 1–30 chars; group name 1–40 chars (both trimmed); unplaced section heading **"New"**; tray title **"Not placed yet"**; badges **"In use"** and **"Unsaved changes"**; buttons **"Use this list"**, **"Use A–Z (no list)"**, **"Save"**, **"Reload"**.
- A list never hides a product. No list in use → today's A–Z behaviour, no headings.
- Do not edit: the public site (`app/products`, `app/components/ProductsBrowser.tsx`, `lib/catalog.ts`), the Sell cart, the Dashboard, or the old pages under `app/admin/{pos,stats,purchases,labels,images,inventory-audit,sales,history,approvals,staff,suppliers}/` and `app/admin/components/`.
- **Unit tests:** `node --test lib/<name>.test.mjs` (Node 22 runs `.ts` imports natively). Test files are `.mjs` inside `lib/` so Next, tsc and Playwright ignore them. Modules under test must use only erasable TypeScript (no enums / parameter properties), and may import from other files **only with `import type`** (relative path) — a value import between `lib/` modules would need a `.ts` extension that the Next build rejects.
- **In-app checks** need the local stack: local Supabase running, `node scripts/db-apply.mjs`, `node scripts/local-auth-server.mjs`, and the `dev` server from `.claude/launch.json`. Dev logins are in `tests/local-auth.spec.ts`. If the local stack cannot be started, say so in the task report instead of claiming the check passed.
- Every task ends with `npm run build` and `npm run lint` passing.

## Review Focus

- **`product_lists` table missing or unreadable** (migration not run yet, RLS, offline) → every screen loads A–Z with no error banner and no empty list. (Task 2)
- **Saved `items` contain junk** — malformed entries, a product id twice, ids of deleted products, a non-array → display skips them, nothing crashes, nothing shows twice. (Task 1)
- **Last-visit cache written before this release** (no `list` field) → first paint is A–Z, no crash. (Tasks 1, 2)
- **Awkward drops** — onto its own position, a ticked set that includes the row dropped on, a group dropped inside itself or mid-group → sequence stays valid, no product lost or duplicated. (Task 4)
- **Draft older than the saved list** (list saved on another device after the draft began) → Save asks before overwriting; choosing no keeps the draft. (Task 6)

---

### Task 1: Display-order module

**Files:**
- Create: `lib/productOrder.ts`
- Test: `lib/productOrder.test.mjs`

**Interfaces:**
- Consumes: `Product` from `lib/types.ts` (type only).
- Produces:

```ts
export type ListItem = number | { g: string };
export const NEW_SECTION_TITLE = 'New';
export const MAX_LISTS = 5;
export function isGroup(item: ListItem): item is { g: string };
/** Coerce stored JSON into a valid sequence: non-arrays → []; keep finite
 *  integers and objects with a non-empty string `g`; drop everything else;
 *  a product id seen before is dropped (first occurrence wins). */
export function sanitizeItems(raw: unknown): ListItem[];
/** Section indexes: 0 = unplaced ("New"), 1 = placed before the first group
 *  (title null), 2 + n = the n-th group heading in `items`. */
export interface ProductOrder { sectionOf: Record<number, number>; titles: (string | null)[] }
export interface Ordered<T> { products: T[]; order: ProductOrder | null }
/** items null/undefined → { products (unchanged), order: null }. Otherwise:
 *  unplaced products first in their input order, then placed products in
 *  `items` order; ids in `items` with no matching product are skipped. */
export function applyOrder<T extends { product_id: number }>(products: T[], items: ListItem[] | null | undefined): Ordered<T>;
export interface Run<T> { key: number; title: string | null; divider: boolean; products: T[] }
/** Split already-ordered, already-filtered products into consecutive section
 *  runs. order null → one run { key: 0, title: null, divider: false } (or []
 *  when `visible` is empty). `divider` is true only for an untitled run that
 *  is not the first run. */
export function sectionRuns<T extends { product_id: number }>(visible: T[], order: ProductOrder | null): Run<T>[];
```

- [ ] **Step 1: Write the failing tests** in `lib/productOrder.test.mjs` (`node:test` + `node:assert/strict`, importing `./productOrder.ts`). Use `const P = id => ({ product_id: id })`.

```js
test('no list → unchanged, order null', () => {
  const r = applyOrder([P(1), P(2)], null);
  assert.deepEqual(r.products.map(p => p.product_id), [1, 2]);
  assert.equal(r.order, null);
  assert.equal(applyOrder([P(1)], undefined).order, null);
});
test('unplaced first, then list sequence with sections', () => {
  const r = applyOrder([P(1), P(2), P(3), P(4), P(5)], [4, { g: 'Fast' }, 2, { g: 'Plumb' }, 1]);
  assert.deepEqual(r.products.map(p => p.product_id), [3, 5, 4, 2, 1]);
  assert.deepEqual(r.order.titles, ['New', null, 'Fast', 'Plumb']);
  assert.deepEqual(r.order.sectionOf, { 3: 0, 5: 0, 4: 1, 2: 2, 1: 3 });
});
test('unknown ids skipped; empty list → everything is New', () => {
  assert.deepEqual(applyOrder([P(1)], [99, 1]).products.map(p => p.product_id), [1]);
  assert.deepEqual(applyOrder([P(1), P(2)], []).order.sectionOf, { 1: 0, 2: 0 });
});
test('two groups with the same name stay separate sections', () => {
  const r = applyOrder([P(1), P(2)], [{ g: 'A' }, 1, { g: 'A' }, 2]);
  assert.deepEqual(r.order.sectionOf, { 1: 2, 2: 3 });
});
test('sanitizeItems drops junk and duplicate ids', () => {
  assert.deepEqual(sanitizeItems([1, '2', null, { g: '' }, { g: 'A' }, 1, 2.5, { x: 1 }, 3]), [1, { g: 'A' }, 3]);
  assert.deepEqual(sanitizeItems('nope'), []);
  assert.deepEqual(sanitizeItems(undefined), []);
});
test('sectionRuns: headings only for sections with visible products', () => {
  const { products, order } = applyOrder([P(1), P(2), P(3), P(4)], [4, { g: 'Fast' }, 2, { g: 'Empty' }, { g: 'Plumb' }, 1]);
  const runs = sectionRuns(products, order);
  assert.deepEqual(runs.map(r => [r.title, r.divider, r.products.map(p => p.product_id)]),
    [['New', false, [3]], [null, true, [4]], ['Fast', false, [2]], ['Plumb', false, [1]]]);
  const filtered = sectionRuns(products.filter(p => p.product_id !== 3 && p.product_id !== 2), order);
  assert.deepEqual(filtered.map(r => [r.title, r.divider]), [[null, false], ['Plumb', false]]);
});
test('sectionRuns with no order → one untitled run; empty → []', () => {
  assert.deepEqual(sectionRuns([P(1), P(2)], null).map(r => [r.title, r.divider, r.products.length]), [[null, false, 2]]);
  assert.deepEqual(sectionRuns([], null), []);
});
```

- [ ] **Step 2: Run** `node --test lib/productOrder.test.mjs` → FAIL (module not found).
- [ ] **Step 3: Implement** `lib/productOrder.ts` to the signatures above. `Run.key` is the section index.
- [ ] **Step 4: Run** `node --test lib/productOrder.test.mjs` → all pass. `npm run build` && `npm run lint` → pass.
- [ ] **Step 5: Commit** `feat: product display-order rules (lists, groups, unplaced first)`.

### Task 2: Loader applies the active list; screens stop sorting A–Z

**Files:**
- Modify: `lib/hooks/useProducts.ts`
- Modify (remove the trailing `.sort((a, b) => a.product_name.localeCompare(b.product_name))` only): `app/admin/_views/stock/Catalogue.tsx:42`, `app/admin/_views/stock/Export.tsx:98`, `app/admin/_views/stock/Images.tsx:25`, `app/admin/_views/stock/Labels.tsx:101`, `app/admin/_views/stock/Audit.tsx:30`
- Modify: `app/admin/_views/buy/Reorder.tsx:51-58` — `list` becomes filter-only (delete the low-first / name `.sort`). Keep `low`, the "low" tag and `suggestLow`.

**Interfaces:**
- Consumes: `applyOrder`, `sanitizeItems`, `ProductOrder`, `ListItem` from Task 1.
- Produces — `useProducts()` result gains two fields; `products` is now in display order:

```ts
order:    ProductOrder | null;   // null when no list is in use
listName: string | null;
```

- [ ] **Step 1:** In `useProducts.ts`: add `list?: { name: string; items: ListItem[] } | null` to `RawProducts` (cached with the rest). In `load()`, add to the `Promise.all`: `supabase.from('product_lists').select('name, items').eq('is_active', true).order('id').limit(1)`. **Its error is ignored** (→ `list: null`); it must not reach `setError` or `redirectIfSessionInvalid`. Store `items` through `sanitizeItems`.
- [ ] **Step 2:** In `apply()`: after the order-only filter, run `applyOrder(filtered, raw.list?.items)`; `setProducts(result.products)`, and set new state `order` / `listName`. A cached `RawProducts` without `list` must behave as no list.
- [ ] **Step 3:** Remove the six per-screen sorts listed under Files. Do not touch category-chip `.sort()` calls or anything in `Dashboard.tsx`.
- [ ] **Step 4:** `npm run build` && `npm run lint` → pass.
- [ ] **Step 5: In-app check, before the Task 3 migration is applied locally:** open Sell, Stock → Catalogue / Export / Images / Labels / Audit, Buy → Reorder. Each lists products A–Z, no error message, no empty list (a failed `product_lists` request in the network tab is expected). Reorder is now plain A–Z with "low" tags still shown.
- [ ] **Step 6: Commit** `feat: shared loader applies the product list in use; screens keep loader order`.

### Task 3: Database migration

**Files:**
- Create: `supabase/34_product_lists.sql`

**Interfaces:**
- Produces: table `public.product_lists(id bigserial pk, name text not null unique, items jsonb not null default '[]', is_active boolean not null default false, updated_by text, updated_at timestamptz not null default now(), created_at timestamptz not null default now())` and RPC `public.set_active_product_list(p_id bigint)` (`null` = no list in use).

- [ ] **Step 1:** Write the migration, idempotent (`create table if not exists`, `drop policy if exists`, `create or replace function`, `drop trigger if exists`):
  - Table as above. RLS on. Policies named `p_product_lists_read|ins|upd|del`: **select** `public.app_role() in ('admin','staff')`; **insert / update / delete** `public.app_role() = 'admin'` (update has both `using` and `with check`).
  - Trigger `trg_product_lists_max5` (`before insert … for each row`): raise exception `'You can have at most 5 product lists'` when `(select count(*) from public.product_lists) >= 5`.
  - `set_active_product_list(p_id bigint) returns void`, `language sql`, security invoker, one statement so the switch is atomic:
    ```sql
    update public.product_lists
       set is_active = (p_id is not null and id = p_id)
     where is_active or id = p_id;
    ```
  - Header comment explaining the feature in the owner's terms, and a "To undo" block dropping the function, trigger, trigger function and table.
- [ ] **Step 2:** `node scripts/db-apply.mjs` → finishes without error; run it a second time → still no error.
- [ ] **Step 3: Verify in SQL** (psql in the `supabase_db` container, as `db-apply.mjs` does): insert 5 rows → ok; a 6th → the exception text above; `select set_active_product_list(<id2>)` then `<id3>` → exactly one row active each time; `select set_active_product_list(null)` → none active. Delete the test rows afterwards.
- [ ] **Step 4: Commit** `feat(db): product_lists — saved product orders with groups (max 5, one in use)`.

### Task 4: List-editing module

**Files:**
- Create: `lib/productListEdit.ts`
- Test: `lib/productListEdit.test.mjs`

**Interfaces:**
- Consumes: `ListItem` from Task 1 — `import type` only. Do not import `isGroup`; use a private one-line heading check in this file (see the unit-test rule in Global Constraints).
- Produces — all pure, never mutate the input, never duplicate or lose a product; every `index` refers to a position in the **input** array:

```ts
/** Take `ids` out of the sequence wherever they are, then insert them (in the
 *  given order, de-duplicated) immediately before the entry that was at
 *  `index`. If that entry is itself being moved, use the next entry that is
 *  not. index >= items.length → append at the end. */
export function placeProducts(items: ListItem[], ids: number[], index: number): ListItem[];
/** Move/insert `ids` to the end of the group whose heading is at `groupIndex`
 *  (just before the next heading, or the end). null → end of the sequence. */
export function appendToGroup(items: ListItem[], ids: number[], groupIndex: number | null): ListItem[];
export function removeProducts(items: ListItem[], ids: number[]): ListItem[];
/** Appends { g: name.trim() }. Blank name → unchanged. */
export function addGroup(items: ListItem[], name: string): ListItem[];
/** Blank name or index not a heading → unchanged. */
export function renameGroup(items: ListItem[], index: number, name: string): ListItem[];
/** Removes the heading only; its products stay in place. */
export function removeGroup(items: ListItem[], index: number): ListItem[];
/** Move the heading at `index` together with its products. The block lands
 *  before the heading at `toIndex`; if `toIndex` is not a heading, before the
 *  next heading after it, or at the end. A target inside the block itself,
 *  or equal to the block's own end → unchanged. */
export function moveGroup(items: ListItem[], index: number, toIndex: number): ListItem[];
/** Ids in the sequence. */
export function placedIds(items: ListItem[]): Set<number>;
```

- [ ] **Step 1: Write the failing tests.** With `const A = { g: 'A' }, B = { g: 'B' }`:

```js
test('placeProducts', () => {
  assert.deepEqual(placeProducts([1, 2, 3], [3], 0), [3, 1, 2]);
  assert.deepEqual(placeProducts([1, A, 2, 3], [9, 8], 2), [1, A, 9, 8, 2, 3]);       // from the tray
  assert.deepEqual(placeProducts([1, 2, 3, 4], [2, 3], 1), [1, 2, 3, 4]);             // dropped on itself
  assert.deepEqual(placeProducts([1, 2, 3, 4], [1, 3], 2), [2, 1, 3, 4]);             // anchor is in the moved set
  assert.deepEqual(placeProducts([1, 2, 3], [1], 99), [2, 3, 1]);
  assert.deepEqual(placeProducts([1, 2], [5, 5], 0), [5, 1, 2]);
  assert.deepEqual(placeProducts([A, 1, B, 2], [2], 1), [A, 2, 1, B]);                // across groups
});
test('appendToGroup', () => {
  assert.deepEqual(appendToGroup([1, A, 2, B, 3], [9], 1), [1, A, 2, 9, B, 3]);
  assert.deepEqual(appendToGroup([1, A, 2, B, 3], [2], 3), [1, A, B, 3, 2]);
  assert.deepEqual(appendToGroup([1], [9], null), [1, 9]);
  assert.deepEqual(appendToGroup([A, 1], [1], 0), [A, 1]);
});
test('removeProducts / placedIds', () => {
  assert.deepEqual(removeProducts([1, A, 2, 3], [2, 7]), [1, A, 3]);
  assert.deepEqual([...placedIds([1, A, 2])], [1, 2]);
});
test('groups: add, rename, remove', () => {
  assert.deepEqual(addGroup([1], '  Taps '), [1, { g: 'Taps' }]);
  assert.deepEqual(addGroup([1], '   '), [1]);
  assert.deepEqual(renameGroup([A, 1], 0, 'Z'), [{ g: 'Z' }, 1]);
  assert.deepEqual(renameGroup([A, 1], 1, 'Z'), [A, 1]);
  assert.deepEqual(removeGroup([1, A, 2, B, 3], 1), [1, 2, B, 3]);
});
test('moveGroup', () => {
  assert.deepEqual(moveGroup([1, A, 2, B, 3, 4], 3, 1), [1, B, 3, 4, A, 2]);
  assert.deepEqual(moveGroup([1, A, 2, B, 3], 1, 99), [1, B, 3, A, 2]);
  assert.deepEqual(moveGroup([A, 2, B, 3], 0, 1), [A, 2, B, 3]);     // inside itself
  assert.deepEqual(moveGroup([A, 2, B, 3], 0, 2), [A, 2, B, 3]);     // its own end
  assert.deepEqual(moveGroup([A, 1, 2, B, 3], 3, 1), [A, 1, 2, B, 3]); // mid-group target snaps forward to B itself
  assert.deepEqual(moveGroup([1, A, 2, B, 3], 3, 0), [1, B, 3, A, 2]); // product target snaps to next heading (A)
});
test('inputs are not mutated', () => {
  const src = [1, A, 2]; const copy = JSON.stringify(src);
  placeProducts(src, [2], 0); moveGroup(src, 1, 0); removeGroup(src, 1);
  assert.equal(JSON.stringify(src), copy);
});
```

- [ ] **Step 2: Run** `node --test lib/productListEdit.test.mjs` → FAIL.
- [ ] **Step 3: Implement** to the signatures.
- [ ] **Step 4: Run** the tests → pass. `npm run build` && `npm run lint` → pass.
- [ ] **Step 5: Commit** `feat: pure editing operations for product lists`.

### Task 5: Arrange tab — managing lists

**Files:**
- Create: `lib/productLists.ts` (Supabase calls + draft storage)
- Create: `app/admin/_views/stock/Arrange.tsx`
- Modify: `app/admin/stock/page.tsx` — add tab `{ id: 'arrange', label: 'Arrange', admin: true }` after `catalogue`, the `'arrange'` id in the `Tab` type and the URL `?tab=` whitelist, and render `<Arrange />`.

**Interfaces:**
- Consumes: `ListItem`, `sanitizeItems`, `MAX_LISTS` (Task 1); table + RPC (Task 3); `USER_KEY` from `lib/types.ts` for `updated_by`.
- Produces in `lib/productLists.ts`:

```ts
export interface ProductList { id: number; name: string; items: ListItem[]; is_active: boolean; updated_at: string }
/** Ordered by id. Throws on error — the caller shows the "not set up yet" notice. */
export async function fetchLists(): Promise<ProductList[]>;
export async function createList(name: string, items: ListItem[]): Promise<ProductList>;
export async function renameList(id: number, name: string): Promise<void>;
export async function deleteList(id: number): Promise<void>;
/** Writes items + updated_at = now + updated_by; returns the new updated_at. */
export async function saveListItems(id: number, items: ListItem[]): Promise<string>;
export async function fetchUpdatedAt(id: number): Promise<string | null>;
export async function setActiveList(id: number | null): Promise<void>;   // rpc set_active_product_list
export interface Draft { items: ListItem[]; baseUpdatedAt: string }
export function readDraft(listId: number): Draft | null;                   // localStorage key `aad_arrange_draft:<id>`
export function writeDraft(listId: number, draft: Draft): void;
export function clearDraft(listId: number): void;
```

  The draft key is deliberately outside the `aad_cache_v1:` prefix so logout does not clear it. All functions throw `Error(message)` on a Supabase error.
- Produces in `Arrange.tsx`: `export default function Arrange()` holding `lists`, `currentId`, and the working `items` for the current list (used by Task 6).

- [ ] **Step 1:** Implement `lib/productLists.ts`.
- [ ] **Step 2:** Build the Arrange header (see the sketch in the spec): list picker; **+ New list** (modal: name, and "Start empty" / "Copy of *current list*"; disabled with the note "You can have at most 5 lists" at `MAX_LISTS`); **Rename** (modal); **Delete** (confirm modal; says the app goes back to A–Z when the list is in use); **In use** badge or **Use this list** button; **Use A–Z (no list)** shown while any list is in use. Each action writes to the database at once, then refreshes `lists`; errors (duplicate name, the max-5 exception) show in the existing `ops-toast` pattern.
- [ ] **Step 3:** When `fetchLists()` throws, render one card: "Product lists are not set up yet. Run `supabase/34_product_lists.sql` in Supabase." and nothing else. With zero lists, render an empty state with the **+ New list** button.
- [ ] **Step 4:** `npm run build` && `npm run lint` → pass.
- [ ] **Step 5: In-app check (admin login):** create 5 lists (one as a copy) → sixth is blocked; duplicate name shows an error toast; rename and delete work; "Use this list" moves the In-use badge; "Use A–Z (no list)" clears it; deleting the in-use list leaves none in use. Staff login: no Arrange tab, and `/admin/stock?tab=arrange` falls back to Catalogue.
- [ ] **Step 6: Commit** `feat: Stock → Arrange tab — create, rename, delete and select product lists`.

### Task 6: Arrange board — tray, list, groups, tick actions, draft and Save

**Files:**
- Create: `app/admin/_views/stock/ArrangeBoard.tsx`
- Modify: `app/admin/_views/stock/Arrange.tsx`
- Modify: `app/admin/_ui/ops.css` — add `ops-arr*` classes (two-pane layout, compact rows, group header row).

**Interfaces:**
- Consumes: Task 4 editing functions; `placedIds`; `useProducts()` (its `products` supply names; ignore its `order`); Task 5 draft + save functions.
- Produces — a controlled component, no data access inside:

```ts
export default function ArrangeBoard(props: {
  products: Product[];                 // active products, any order
  items: ListItem[];
  onChange: (next: ListItem[]) => void;
}): JSX.Element;
```

- [ ] **Step 1: Board, left pane "Not placed yet (n)":** products whose id is not in `placedIds(items)`, sorted A–Z; search (name, brand, model, SKU, type — same haystack as Catalogue); category chips; tick boxes; **Tick all showing**; **Add ticked to ▾** listing every group by name plus "End of list" → `appendToGroup`. Ticks clear after an action.
- [ ] **Step 2: Board, right pane:** renders `items` in sequence — product rows (tick box, name, `SKU · brand` line) and group header rows (collapse toggle, name, product count, **rename**, **×**). **+ Add group** (inline name input) → `addGroup`; rename → `renameGroup`; × → `removeGroup`. **Move ticked to ▾** → `appendToGroup`; **Remove ticked** → `removeProducts`. A find box: typing scrolls to and highlights the first matching product (expanding its group if collapsed). Collapse state is local to the board. Header line shows "`<n>` products · `<m>` groups". Layout: two panes side by side, each scrolling on its own within the viewport height; below 980px they stack.
- [ ] **Step 3: Draft + Save in `Arrange.tsx`:**
  - Opening a list: working `items` = its draft if one exists, else the saved items.
  - Every `onChange` updates state and `writeDraft(id, { items, baseUpdatedAt })`, where `baseUpdatedAt` is the list's `updated_at` when the draft was started.
  - "Unsaved changes" badge when the working items differ from the saved items (compare `JSON.stringify`).
  - **Save:** `fetchUpdatedAt(id)`; if it differs from the draft's `baseUpdatedAt`, show a modal "This list was changed on another device since you started. Overwrite it?" — No keeps the draft untouched. Otherwise (or on Yes): drop ids that match no loaded product, `saveListItems`, `clearDraft`, update `lists`, toast "Saved".
  - **Reload:** confirm modal when there are unsaved changes; then `clearDraft`, refetch lists, show the saved items.
  - "Use this list" with unsaved changes: after switching, toast "In use — showing the last saved version until you Save".
- [ ] **Step 4:** `npm run build` && `npm run lint` → pass.
- [ ] **Step 5: In-app check:** add ticked products to a new group; make a second group; move and remove ticked; refresh the browser mid-edit → the arrangement is back with "Unsaved changes"; Save → badge clears, refresh → still saved; Reload after an edit → returns to saved. **Stale draft:** edit without saving, then in SQL `update product_lists set updated_at = now() where id = <id>`, press Save → the overwrite question appears; No keeps the draft, Yes saves.
- [ ] **Step 6: Commit** `feat: Arrange board — build a list with groups, auto-kept draft, Save / Reload`.

### Task 7: Drag and drop on the Arrange board

**Files:**
- Modify: `app/admin/_views/stock/ArrangeBoard.tsx`, `app/admin/_ui/ops.css`

**Interfaces:**
- Consumes: `placeProducts`, `appendToGroup`, `removeProducts`, `moveGroup` (Task 4). No new exports.

- [ ] **Step 1:** Product rows in both panes and group headers are `draggable` (rows show a ⠿ handle). Dragging a ticked product drags every ticked product of that pane; dragging an unticked one drags only it.
- [ ] **Step 2:** Drop targets and the function each one calls:
  - On a right-pane row (product or heading), upper half → `placeProducts(items, ids, thatIndex)`; lower half → `thatIndex + 1`.
  - On a collapsed group header → `appendToGroup(items, ids, headerIndex)`.
  - On the empty area below the last row → `placeProducts(items, ids, items.length)`.
  - Anywhere on the left pane, for products dragged from the right → `removeProducts`.
  - A dragged group header over a right-pane row → `moveGroup(items, groupIndex, thatIndex)` (lower half: `thatIndex + 1`); below the last row → `items.length`.
- [ ] **Step 3:** Show a drop line at the position the drop will land (for a group: at the snapped heading boundary `moveGroup` uses). The pane scrolls when dragging near its top or bottom edge. Clear the indicator on drop, drag end and drag leave.
- [ ] **Step 4:** `npm run build` && `npm run lint` → pass.
- [ ] **Step 5: In-app check:** drag one product from the tray to between two rows; tick three and drag them together; drag within a group, into another group, to before the first group; drag a row back to the tray; drag a group above another; drop a row on itself and a group inside itself → nothing changes. After each, the product count on the right plus the tray count equals the number of active products.
- [ ] **Step 6: Commit** `feat: drag and drop on the Arrange board`.

### Task 8: Group headings on screens

**Files:**
- Modify: `app/admin/_ui/ops.css` — `.ops-ghead` (heading; `grid-column: 1 / -1` inside `.ops-pgrid`), `.ops-gdiv` (plain divider, same span), and a table variant for `tr.ops-ghead td`.
- Modify: `app/admin/_views/sell/Pos.tsx` (product grid only), `app/admin/_views/stock/Catalogue.tsx` (grid), `app/admin/_views/stock/Export.tsx` (on-screen list), `app/admin/_views/buy/Reorder.tsx` (table body)

**Interfaces:**
- Consumes: `order` from `useProducts()` (Task 2); `sectionRuns` (Task 1).

- [ ] **Step 1:** In each of the four screens, render the already-filtered list through `sectionRuns(list, order)`: per run, a heading element when `run.title`, a divider element when `run.divider`, then the run's products exactly as rendered today. React keys: `run.key` for the run, `product_id` for products. In Reorder the heading is a `<tr className="ops-ghead"><td colSpan={…}>` — `colSpan` must follow the conditional supplier column.
- [ ] **Step 2:** `npm run build` && `npm run lint` → pass.
- [ ] **Step 3: In-app check** with a list in use that has two groups, one product placed before the first group, and one product not placed: all four screens show "New" first, then a divider, then the groups; search for a product in the second group → only that heading remains; Images, Labels, Audit and the Move-stock dropdown show the same order with no headings; "Use A–Z (no list)" → no headings anywhere; in Sell, scan or tap three products out of list order → the cart keeps tap order.
- [ ] **Step 4: Commit** `feat: group headings on Sell, Catalogue, Export and Reorder`.

### Task 9: Group headings in the PDFs

**Files:**
- Modify: `app/admin/_views/stock/Export.tsx` (`buildPdf`), `app/admin/_views/buy/Reorder.tsx` (`exportPdf`)

**Interfaces:**
- Consumes: `sectionRuns`, `order`.

- [ ] **Step 1: Export PDF** (normal and count-sheet): iterate `sectionRuns(chosen, order)`. Before a run with a title draw a 7 mm band — light grey fill across the table width, bold 9 pt title; for a `divider` run draw a darker rule and no text. Page-break rule: start a new page (and redraw the column header) when the heading **plus one product row** does not fit, so a heading is never last on a page. The "N products" count in the page header is unchanged.
- [ ] **Step 2: Order PDF:** iterate `sectionRuns(selected, order)`; a titled run prints its title in bold on its own line before its products (same never-last-on-a-page rule with the existing `y > 280` break); a `divider` run prints a rule. CSV is unchanged.
- [ ] **Step 3:** `npm run build` && `npm run lint` → pass.
- [ ] **Step 4: In-app check:** Export → Download PDF with products from "New" and two groups → rows in list order under their headings; same with Count sheet; pick enough products to pass one page → no heading at a page bottom. Reorder → Order PDF with quantities in two groups → same. With "Use A–Z (no list)" both PDFs look as they did before.
- [ ] **Step 5: Commit** `feat: PDFs follow the product list and print group headings`.

### Task 10: Final pass

- [ ] **Step 1:** `node --test lib/productOrder.test.mjs lib/productListEdit.test.mjs`, `npm run build`, `npm run lint` → all pass.
- [ ] **Step 2:** Walk the spec's **Verify** section end to end as admin, then as staff (order and headings visible, no Arrange tab).
- [ ] **Step 3:** `git diff master --stat` — confirm none of the "Do not edit" paths in Global Constraints changed.
- [ ] **Step 4:** Add one line to `DEPLOY.md` under "Step 1 — Apply the one DB migration" that `supabase/34_product_lists.sql` must be run in Supabase; commit `docs: note the product_lists migration`.
