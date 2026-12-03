'use client';

import { supabase } from '@/lib/supabase';
import { USER_KEY } from '@/lib/types';

// The staff name saved at login — the same attribution used for printed labels
// (labels_printed.printed_by) and stock audits. null when it isn't available.
export function currentUserName(): string | null {
  try { return localStorage.getItem(USER_KEY); } catch { return null; }
}

type StockRow = { quantity: number | null; box_quantity: number | null };

// Soft-delete a product: flip active_status to false and record who deleted it,
// when, and a snapshot of its total pieces (since the stock rows are then
// cleared). The product stays in the table so history and the Catalogue
// "Deleted products" view keep working. Returns whether a row was actually
// flipped (false if it was already inactive or the update was blocked) and any
// error, so callers can surface it or best-effort ignore it.
export async function softDeleteProduct(productId: number): Promise<{ flipped: boolean; error: string | null }> {
  // Snapshot the quantity before the stock rows are removed.
  const [{ data: prod }, { data: rows }] = await Promise.all([
    supabase.from('products').select('pieces_per_box').eq('product_id', productId).maybeSingle(),
    supabase.from('stock_by_location').select('quantity, box_quantity').eq('product_id', productId),
  ]);
  const ppb = ((prod?.pieces_per_box as number | null) ?? 0) || 1;
  const qty = ((rows ?? []) as StockRow[]).reduce((n, r) => n + (r.quantity ?? 0) + (r.box_quantity ?? 0) * ppb, 0);

  const { data: upd, error } = await supabase.from('products')
    .update({ active_status: false, deleted_at: new Date().toISOString(), deleted_by: currentUserName(), deleted_qty: qty })
    .eq('product_id', productId).eq('active_status', true)
    .select('product_id');
  if (error) return { flipped: false, error: error.message };
  const flipped = !!upd && upd.length > 0;
  if (flipped) await supabase.from('stock_by_location').delete().eq('product_id', productId);
  return { flipped, error: null };
}
