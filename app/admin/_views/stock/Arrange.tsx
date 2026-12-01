'use client';

import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useProducts } from '@/lib/hooks/useProducts';
import { MAX_LISTS, type ListItem } from '@/lib/productOrder';
import {
  fetchLists, createList, renameList, deleteList, saveListItems, fetchUpdatedAt, setActiveList,
  readDraft, writeDraft, clearDraft, type ProductList,
} from '@/lib/productLists';
import ArrangeBoard from './ArrangeBoard';

const LIST_NAME_MAX = 30;
const same = (a: ListItem[], b: ListItem[]) => JSON.stringify(a) === JSON.stringify(b);

type Modal =
  | { kind: 'new'; name: string; copy: boolean }
  | { kind: 'rename'; name: string }
  | { kind: 'delete' }
  | { kind: 'reload' }
  | { kind: 'overwrite' };

// Stock → Arrange: build your own product order. Up to 5 saved lists; the one
// "in use" is the order Sell, Stock, Buy and the PDFs follow. The arrangement
// being edited is kept as a draft on this device until Save.
export default function Arrange() {
  const { products, loading, stale, error } = useProducts();
  const active = useMemo(() => products.filter(p => p.active_status !== false), [products]);

  const [lists, setLists] = useState<ProductList[] | null>(null);
  const [missing, setMissing] = useState(false);          // table not there yet (migration not run)
  const [currentId, setCurrentId] = useState<number | null>(null);
  const [items, setItems] = useState<ListItem[]>([]);     // the arrangement on screen
  const [base, setBase] = useState('');                   // updated_at of the saved version this edit started from
  const [modal, setModal] = useState<Modal | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null);
  const tt = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback((msg: string, ok: boolean) => { setToast({ msg, ok }); if (tt.current) clearTimeout(tt.current); tt.current = setTimeout(() => setToast(null), 3200); }, []);

  const current = lists?.find(l => l.id === currentId) ?? null;
  const dirty = !!current && !same(items, current.items);
  const anyInUse = !!lists?.some(l => l.is_active);

  // Open a list for editing: its draft from this device if there is one, else the saved version.
  const open = useCallback((l: ProductList | null) => {
    const d = l ? readDraft(l.id) : null;
    setCurrentId(l ? l.id : null);
    setItems(d ? d.items : l ? l.items : []);
    setBase(d ? d.baseUpdatedAt : l ? l.updated_at : '');
  }, []);

  useEffect(() => {
    fetchLists()
      .then(ls => { setLists(ls); open(ls.find(l => l.is_active) ?? ls[0] ?? null); })
      .catch(() => setMissing(true));
  }, [open]);

  async function refresh(): Promise<ProductList[]> { const ls = await fetchLists(); setLists(ls); return ls; }

  // Run a database action; show its error instead of throwing.
  async function act(fn: () => Promise<void>) {
    setBusy(true);
    try { await fn(); } catch (e) { show(e instanceof Error ? e.message : 'Something went wrong', false); }
    finally { setBusy(false); }
  }

  function change(next: ListItem[]) {
    setItems(next);
    if (!current) return;
    if (same(next, current.items)) clearDraft(current.id);
    else writeDraft(current.id, { items: next, baseUpdatedAt: base });
  }

  const doNew = (name: string, copy: boolean) => act(async () => {
    const n = name.trim();
    if (!n) { show('Give the list a name', false); return; }
    const created = await createList(n, copy ? items : []);
    await refresh();
    open(created);
    setModal(null);
    show(`List “${n}” created`, true);
  });

  const doRename = (name: string) => act(async () => {
    const n = name.trim();
    if (!current || !n) { show('Give the list a name', false); return; }
    await renameList(current.id, n);
    await refresh();
    setModal(null);
  });

  const doDelete = () => act(async () => {
    if (!current) return;
    await deleteList(current.id);
    clearDraft(current.id);
    const ls = await refresh();
    open(ls.find(l => l.is_active) ?? ls[0] ?? null);
    setModal(null);
    show(`List “${current.name}” deleted`, true);
  });

  const use = (id: number | null) => act(async () => {
    await setActiveList(id);
    await refresh();
    show(id === null ? 'Back to A–Z — no list in use'
      : dirty ? 'In use — showing the last saved version until you Save'
      : 'This list is now in use', true);
  });

  const save = (overwrite: boolean) => act(async () => {
    if (!current) return;
    // Saving drops ids that match no active product, so it must not run on a
    // stale, failed or empty product load — that would empty the list.
    if (stale || loading || error || active.length === 0) { show('Products are not loaded yet — try again in a moment', false); return; }
    const latest = await fetchUpdatedAt(current.id);
    if (latest === null) {                                  // deleted on another device
      clearDraft(current.id);
      const ls = await refresh();
      open(ls.find(l => l.is_active) ?? ls[0] ?? null);
      setModal(null);
      show('This list was deleted on another device', false);
      return;
    }
    if (latest !== base && !overwrite) { setModal({ kind: 'overwrite' }); return; }
    // Products that are no longer active leave the list here.
    const ids = new Set(active.map(p => p.product_id));
    const cleaned = items.filter(it => typeof it !== 'number' || ids.has(it));
    const ts = await saveListItems(current.id, cleaned);
    clearDraft(current.id);
    setItems(cleaned);
    setBase(ts);
    setLists(ls => (ls ?? []).map(l => (l.id === current.id ? { ...l, items: cleaned, updated_at: ts } : l)));
    setModal(null);
    show('Saved', true);
  });

  const reload = () => act(async () => {
    if (current) clearDraft(current.id);
    const ls = await refresh();
    open(ls.find(l => l.id === currentId) ?? ls.find(l => l.is_active) ?? ls[0] ?? null);
    setModal(null);
    show('Loaded the last saved version', true);
  });

  if (missing) {
    return (
      <div className="ops-card"><div className="ops-empty">
        Product lists are not set up yet. Run <span className="mono">supabase/34_product_lists.sql</span> in Supabase.
      </div></div>
    );
  }
  if (!lists || (loading && products.length === 0)) return <div className="ops-spin" />;

  const full = lists.length >= MAX_LISTS;

  return (
    <>
      <div className="ops-pagehead">
        <div>
          <h2 style={{ fontSize: 17 }}>Arrange products</h2>
          <p>Put products in your own order. The list in use is followed on Sell, Stock, Buy and in the PDFs.</p>
        </div>
      </div>

      {lists.length === 0 ? (
        <div className="ops-card"><div className="ops-empty">
          <p style={{ marginBottom: 12 }}>No lists yet. Until you make one, products show A–Z.</p>
          <button className="ops-btn primary" onClick={() => setModal({ kind: 'new', name: '', copy: false })}>+ New list</button>
        </div></div>
      ) : (
        <>
          <div className="ops-card ops-arrbar">
            <span className="ops-lbl" style={{ margin: 0 }}>List</span>
            <select className="ops-arrsel" value={currentId ?? ''} onChange={e => open(lists.find(l => l.id === Number(e.target.value)) ?? null)}>
              {lists.map(l => <option key={l.id} value={l.id}>{l.name}{l.is_active ? ' (in use)' : ''}</option>)}
            </select>
            {current?.is_active
              ? <span className="ops-tag green">In use</span>
              : <button className="ops-btn" disabled={busy || !current} onClick={() => current && use(current.id)}>Use this list</button>}
            <button className="ops-btn" disabled={busy || full} title={full ? `You can have at most ${MAX_LISTS} lists` : undefined}
              onClick={() => setModal({ kind: 'new', name: '', copy: false })}>+ New list</button>
            <button className="ops-btn" disabled={busy || !current} onClick={() => current && setModal({ kind: 'rename', name: current.name })}>Rename</button>
            <button className="ops-btn" disabled={busy || !current} onClick={() => setModal({ kind: 'delete' })}>Delete</button>
            {anyInUse && <button className="ops-btn" disabled={busy} onClick={() => use(null)}>Use A–Z (no list)</button>}
            {full && <span style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>You can have at most {MAX_LISTS} lists</span>}
            <span style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
              {dirty && <span className="ops-tag amber">Unsaved changes</span>}
              <button className="ops-btn" disabled={busy || !current} onClick={() => (dirty ? setModal({ kind: 'reload' }) : reload())}>Reload</button>
              <button className="ops-btn primary" disabled={busy || !dirty} onClick={() => save(false)}>Save</button>
            </span>
          </div>

          {current && <ArrangeBoard key={current.id} products={active} items={items} onChange={change} />}
        </>
      )}

      {modal?.kind === 'new' && (
        <Dialog title="New list" onClose={() => setModal(null)} confirm="Create list" busy={busy} onConfirm={() => doNew(modal.name, modal.copy)}>
          <div className="ops-field"><label>Name</label>
            <input autoFocus maxLength={LIST_NAME_MAX} value={modal.name} placeholder="e.g. Shop order"
              onChange={e => setModal({ ...modal, name: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') doNew(modal.name, modal.copy); }} />
          </div>
          {current && (
            <div className="ops-seg">
              <button className={!modal.copy ? 'on' : ''} onClick={() => setModal({ ...modal, copy: false })}>Start empty</button>
              <button className={modal.copy ? 'on' : ''} onClick={() => setModal({ ...modal, copy: true })}>Copy of “{current.name}”</button>
            </div>
          )}
        </Dialog>
      )}
      {modal?.kind === 'rename' && (
        <Dialog title="Rename list" onClose={() => setModal(null)} confirm="Rename" busy={busy} onConfirm={() => doRename(modal.name)}>
          <div className="ops-field"><label>Name</label>
            <input autoFocus maxLength={LIST_NAME_MAX} value={modal.name}
              onChange={e => setModal({ ...modal, name: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') doRename(modal.name); }} />
          </div>
        </Dialog>
      )}
      {modal?.kind === 'delete' && current && (
        <Dialog title={`Delete “${current.name}”?`} onClose={() => setModal(null)} confirm="Delete list" danger busy={busy} onConfirm={doDelete}>
          <p className="ops-arrmsg">This list and its groups are removed for good.{current.is_active ? ' It is the list in use, so the app goes back to A–Z.' : ''}</p>
        </Dialog>
      )}
      {modal?.kind === 'reload' && (
        <Dialog title="Discard unsaved changes?" onClose={() => setModal(null)} confirm="Discard and reload" danger busy={busy} onConfirm={reload}>
          <p className="ops-arrmsg">Your unsaved changes to this list will be lost and the last saved version loaded.</p>
        </Dialog>
      )}
      {modal?.kind === 'overwrite' && (
        <Dialog title="Overwrite the saved list?" onClose={() => setModal(null)} confirm="Overwrite" danger busy={busy} onConfirm={() => save(true)}>
          <p className="ops-arrmsg">This list was changed on another device since you started. Overwrite it with what is on this screen?</p>
        </Dialog>
      )}

      {toast && <div className={`ops-toast ${toast.ok ? 'ok' : 'err'}`}>{toast.msg}</div>}
    </>
  );
}

function Dialog({ title, confirm, danger, busy, onConfirm, onClose, children }: {
  title: string; confirm: string; danger?: boolean; busy: boolean;
  onConfirm: () => void; onClose: () => void; children: React.ReactNode;
}) {
  return (
    <div className="ops-overlay" onClick={onClose}>
      <div className="ops-modal" style={{ maxWidth: 440 }} onClick={e => e.stopPropagation()}>
        <div className="mh"><h3>{title}</h3><button className="x" onClick={onClose}>×</button></div>
        <div className="mb">{children}</div>
        <div className="mf">
          <button className="ops-btn" style={{ flex: 1, justifyContent: 'center' }} onClick={onClose}>Cancel</button>
          <button className={`ops-btn ${danger ? 'danger' : 'primary'}`} style={{ flex: 1, justifyContent: 'center' }} disabled={busy} onClick={onConfirm}>{confirm}</button>
        </div>
      </div>
    </div>
  );
}
