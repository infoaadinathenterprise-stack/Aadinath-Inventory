// The owner's own product order (Stock → Arrange).
//
// A saved list is ONE sequence: a number is a product id, { g } is a group
// heading. A product belongs to the nearest heading above it. Products that
// are not in the sequence at all ("unplaced", e.g. newly added) always show
// first, so nothing is ever hidden by a list.
//
// Pure functions only — no React, no Supabase — so the rules are testable
// (lib/productOrder.test.mjs, run with `node --test`).

export type ListItem = number | { g: string };

export const NEW_SECTION_TITLE = 'New';
export const MAX_LISTS = 5;

export function isGroup(item: ListItem): item is { g: string } {
  return typeof item === 'object' && item !== null;
}

// Coerce stored JSON into a valid sequence. Anything malformed is dropped,
// and a product id seen before is dropped (first occurrence wins).
export function sanitizeItems(raw: unknown): ListItem[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<number>();
  const out: ListItem[] = [];
  for (const it of raw) {
    if (typeof it === 'number') {
      if (!Number.isInteger(it) || seen.has(it)) continue;
      seen.add(it);
      out.push(it);
    } else if (it && typeof it === 'object' && typeof (it as { g?: unknown }).g === 'string' && (it as { g: string }).g !== '') {
      out.push({ g: (it as { g: string }).g });
    }
  }
  return out;
}

// Section indexes: 0 = unplaced ("New"), 1 = placed before the first group
// (no title), 2 + n = the n-th group heading in the sequence.
export interface ProductOrder { sectionOf: Record<number, number>; titles: (string | null)[] }
export interface Ordered<T> { products: T[]; order: ProductOrder | null }

export function applyOrder<T extends { product_id: number }>(products: T[], items: ListItem[] | null | undefined): Ordered<T> {
  if (!items) return { products, order: null };
  const byId = new Map<number, T>();
  for (const p of products) byId.set(p.product_id, p);

  const titles: (string | null)[] = [NEW_SECTION_TITLE, null];
  const sectionOf: Record<number, number> = {};
  const placed: T[] = [];
  let section = 1;
  for (const it of items) {
    if (isGroup(it)) { titles.push(it.g); section = titles.length - 1; continue; }
    const p = byId.get(it);
    if (!p || sectionOf[it] !== undefined) continue;   // unknown or repeated id
    sectionOf[it] = section;
    placed.push(p);
  }
  const unplaced = products.filter(p => sectionOf[p.product_id] === undefined);
  for (const p of unplaced) sectionOf[p.product_id] = 0;
  return { products: [...unplaced, ...placed], order: { sectionOf, titles } };
}

export interface Run<T> { key: number; title: string | null; divider: boolean; products: T[] }

// Split already-ordered, already-filtered products into consecutive section
// runs, so a screen can draw a heading before each one. A section with no
// visible product produces no run.
export function sectionRuns<T extends { product_id: number }>(visible: T[], order: ProductOrder | null): Run<T>[] {
  if (visible.length === 0) return [];
  if (!order) return [{ key: 0, title: null, divider: false, products: visible }];
  const runs: Run<T>[] = [];
  for (const p of visible) {
    const sec = order.sectionOf[p.product_id] ?? 0;
    const last = runs[runs.length - 1];
    if (last && last.key === sec) { last.products.push(p); continue; }
    const title = order.titles[sec] ?? null;
    runs.push({ key: sec, title, divider: title === null && runs.length > 0, products: [p] });
  }
  return runs;
}
