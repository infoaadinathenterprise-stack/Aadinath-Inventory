// Editing a product list's sequence (Stock → Arrange): move products, add
// them to a group, move a whole group. See lib/productOrder.ts for what the
// sequence means.
//
// Pure functions: they never change the array they are given, and never lose
// or duplicate a product. Every `index` is a position in the array passed in.
// Tested in lib/productListEdit.test.mjs (run with `node --test`).

import type { ListItem } from './productOrder';

// (Not imported from productOrder: Node's test run can't resolve a value
// import between these files without a .ts extension the Next build rejects.)
const isHeading = (it: ListItem | undefined): it is { g: string } => typeof it === 'object' && it !== null;

// Index of the first heading at or after `from`, or the array length.
function nextHeading(items: ListItem[], from: number): number {
  let i = Math.max(0, from);
  while (i < items.length && !isHeading(items[i])) i++;
  return Math.min(i, items.length);
}

// Take `ids` out of the sequence wherever they are, then insert them (in the
// order given) immediately before the entry that was at `index`. If that
// entry is itself being moved, the next one that isn't is used. An index past
// the end appends.
export function placeProducts(items: ListItem[], ids: number[], index: number): ListItem[] {
  const uniq = [...new Set(ids)];
  if (uniq.length === 0) return items;
  const moving = new Set(uniq);
  let a = Math.max(0, index);
  while (a < items.length && typeof items[a] === 'number' && moving.has(items[a] as number)) a++;
  const anchor = a < items.length ? items[a] : null;
  const rest = items.filter(it => !(typeof it === 'number' && moving.has(it)));
  const pos = anchor === null ? rest.length : rest.indexOf(anchor);
  return [...rest.slice(0, pos), ...uniq, ...rest.slice(pos)];
}

// Put `ids` at the end of the group whose heading is at `groupIndex` (just
// before the next heading). null → the end of the whole sequence.
export function appendToGroup(items: ListItem[], ids: number[], groupIndex: number | null): ListItem[] {
  const end = groupIndex === null ? items.length : nextHeading(items, groupIndex + 1);
  return placeProducts(items, ids, end);
}

export function removeProducts(items: ListItem[], ids: number[]): ListItem[] {
  const gone = new Set(ids);
  return items.filter(it => !(typeof it === 'number' && gone.has(it)));
}

export function addGroup(items: ListItem[], name: string): ListItem[] {
  const g = name.trim();
  return g ? [...items, { g }] : items;
}

export function renameGroup(items: ListItem[], index: number, name: string): ListItem[] {
  const g = name.trim();
  if (!g || !isHeading(items[index])) return items;
  return items.map((it, i) => (i === index ? { g } : it));
}

// Removes the heading only: its products stay where they are and so join the
// group above.
export function removeGroup(items: ListItem[], index: number): ListItem[] {
  if (!isHeading(items[index])) return items;
  return items.filter((_, i) => i !== index);
}

// Move the heading at `index` together with its products. A group can only
// land on a group boundary: before the heading at `toIndex`, or — when
// `toIndex` is a product — before the next heading after it, or at the end.
// Landing inside itself or where it already ends changes nothing.
export function moveGroup(items: ListItem[], index: number, toIndex: number): ListItem[] {
  if (!isHeading(items[index])) return items;
  const blockEnd = nextHeading(items, index + 1);
  const target = nextHeading(items, toIndex);
  if (target >= index && target <= blockEnd) return items;
  const block = items.slice(index, blockEnd);
  const rest = [...items.slice(0, index), ...items.slice(blockEnd)];
  const pos = target < index ? target : target - block.length;
  return [...rest.slice(0, pos), ...block, ...rest.slice(pos)];
}

// Product ids in the sequence.
export function placedIds(items: ListItem[]): Set<number> {
  const s = new Set<number>();
  for (const it of items) if (typeof it === 'number') s.add(it);
  return s;
}
