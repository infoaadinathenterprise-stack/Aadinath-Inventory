// Saved product lists (Stock → Arrange): database calls + the on-device draft.
// What a list's `items` means is in lib/productOrder.ts.

import { supabase } from '@/lib/supabase';
import { USER_KEY } from '@/lib/types';
import { sanitizeItems, type ListItem } from '@/lib/productOrder';

export interface ProductList { id: number; name: string; items: ListItem[]; is_active: boolean; updated_at: string }

type Row = { id: number; name: string; items: unknown; is_active: boolean; updated_at: string };
const COLS = 'id, name, items, is_active, updated_at';
const toList = (r: Row): ProductList => ({ id: r.id, name: r.name, items: sanitizeItems(r.items), is_active: !!r.is_active, updated_at: r.updated_at });

// Database errors in the owner's words.
function fail(e: { message: string; code?: string }): never {
  if (e.code === '23505') throw new Error('A list with that name already exists');
  throw new Error(e.message);
}

// Ordered by id. Throws when the table can't be read (e.g. migration not run).
export async function fetchLists(): Promise<ProductList[]> {
  const { data, error } = await supabase.from('product_lists').select(COLS).order('id');
  if (error) fail(error);
  return ((data ?? []) as Row[]).map(toList);
}

export async function createList(name: string, items: ListItem[]): Promise<ProductList> {
  const { data, error } = await supabase.from('product_lists')
    .insert({ name, items, updated_by: localStorage.getItem(USER_KEY) }).select(COLS).single();
  if (error) fail(error);
  return toList(data as Row);
}

export async function renameList(id: number, name: string): Promise<void> {
  const { error } = await supabase.from('product_lists').update({ name }).eq('id', id);
  if (error) fail(error);
}

export async function deleteList(id: number): Promise<void> {
  const { error } = await supabase.from('product_lists').delete().eq('id', id);
  if (error) fail(error);
}

// Saves the arrangement; returns the new updated_at.
export async function saveListItems(id: number, items: ListItem[]): Promise<string> {
  const { data, error } = await supabase.from('product_lists')
    .update({ items, updated_at: new Date().toISOString(), updated_by: localStorage.getItem(USER_KEY) })
    .eq('id', id).select('updated_at').single();
  if (error) fail(error);
  return (data as { updated_at: string }).updated_at;
}

export async function fetchUpdatedAt(id: number): Promise<string | null> {
  const { data, error } = await supabase.from('product_lists').select('updated_at').eq('id', id).maybeSingle();
  if (error) fail(error);
  return (data as { updated_at: string } | null)?.updated_at ?? null;
}

// The list the whole app follows; null = none (plain A–Z).
export async function setActiveList(id: number | null): Promise<void> {
  const { error } = await supabase.rpc('set_active_product_list', { p_id: id });
  if (error) fail(error);
}

// ── Draft: the arrangement being edited, kept on this device so a refresh
// loses nothing. Deliberately outside the page-cache prefix, so logging out
// does not clear it.
export interface Draft { items: ListItem[]; baseUpdatedAt: string }
const draftKey = (listId: number) => `aad_arrange_draft:${listId}`;

export function readDraft(listId: number): Draft | null {
  try {
    const raw = localStorage.getItem(draftKey(listId));
    if (!raw) return null;
    const d = JSON.parse(raw) as { items?: unknown; baseUpdatedAt?: unknown };
    if (typeof d.baseUpdatedAt !== 'string') return null;
    return { items: sanitizeItems(d.items), baseUpdatedAt: d.baseUpdatedAt };
  } catch { return null; }
}

export function writeDraft(listId: number, draft: Draft): void {
  try { localStorage.setItem(draftKey(listId), JSON.stringify(draft)); } catch { /* storage full or blocked: no draft this time */ }
}

export function clearDraft(listId: number): void {
  try { localStorage.removeItem(draftKey(listId)); } catch { /* nothing to clear */ }
}
