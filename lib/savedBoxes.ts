// Saved packs/boxes (product_boxes) as they apply to a single product, shared by
// the Catalogue, Labels and Boxes views so each shows the same pack/box detail.
import { supabase } from '@/lib/supabase';

export interface SavedBox { box_id: number; location_id: number | null; status: string; kind: string | null; unit_price: number | null }
export interface SavedBoxItem { box_id: number; product_id: number; pcs: number }
// One saved pack/box as it holds a given product: how many pieces of that product
// it contains, its kind and its pack price.
export interface SavedUnit { boxId: number; kind: 'pack' | 'box'; pcs: number; unitPrice: number | null; locationId: number | null }

// All active (sealed/open) saved packs/boxes and their contents.
export async function loadSavedBoxes(): Promise<{ boxes: SavedBox[]; items: SavedBoxItem[] }> {
  const [b, it] = await Promise.all([
    supabase.from('product_boxes').select('box_id, location_id, status, kind, unit_price').in('status', ['sealed', 'open']).order('box_id', { ascending: false }).limit(1000),
    supabase.from('box_items').select('box_id, product_id, pcs'),
  ]);
  return { boxes: (b.data ?? []) as SavedBox[], items: (it.data ?? []) as SavedBoxItem[] };
}

// Group saved packs/boxes by product: each product → its saved units, newest first.
export function savedUnitsByProduct(boxes: SavedBox[], items: SavedBoxItem[]): Record<number, SavedUnit[]> {
  const byBox: Record<number, SavedBox> = {};
  for (const b of boxes) byBox[b.box_id] = b;
  const out: Record<number, SavedUnit[]> = {};
  for (const it of items) {
    if (it.pcs <= 0) continue;
    const b = byBox[it.box_id];
    if (!b) continue;
    (out[it.product_id] ??= []).push({ boxId: b.box_id, kind: b.kind === 'pack' ? 'pack' : 'box', pcs: it.pcs, unitPrice: b.unit_price, locationId: b.location_id });
  }
  for (const pid in out) out[+pid].sort((a, z) => z.boxId - a.boxId);
  return out;
}

// Human caption printed on a saved pack/box sticker and shown in the product
// detail, e.g. "Pack · 50 pcs · BX568" — so same-product packs of different
// sizes can be told apart at a glance.
export function savedUnitCaption(kind: 'pack' | 'box', pcs: number, boxId: number): string {
  return `${kind === 'pack' ? 'Pack' : 'Box'} · ${pcs} pcs · BX${boxId}`;
}
