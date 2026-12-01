'use client';

import { useState, useMemo, useRef } from 'react';
import type { Product } from '@/lib/types';
import { isGroup, type ListItem } from '@/lib/productOrder';
import { appendToGroup, removeProducts, addGroup, renameGroup, removeGroup, placedIds } from '@/lib/productListEdit';

const GROUP_NAME_MAX = 40;
const hay = (p: Product) => [p.product_name, p.brand, p.model, p.stock_keeping_unit, p.type].filter(Boolean).join(' ').toLowerCase();
const sub = (p: Product) => [p.stock_keeping_unit, p.brand || p.type].filter(Boolean).join(' · ');

type Heading = { g: string };
type GroupRow = { kind: 'g'; index: number; item: Heading; count: number };
type ProductRow = { kind: 'p'; index: number; id: number; product: Product; group: Heading | null };
type Row = GroupRow | ProductRow;

// The two panes of Stock → Arrange. Left: products not placed in the list yet.
// Right: the list — products and group headings in sequence. Controlled: it
// only reports the next sequence through onChange; saving is the parent's job.
export default function ArrangeBoard({ products, items, onChange }: {
  products: Product[];                  // active products, any order
  items: ListItem[];
  onChange: (next: ListItem[]) => void;
}) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const [trayTicked, setTrayTicked] = useState<Set<number>>(new Set());
  const [listTicked, setListTicked] = useState<Set<number>>(new Set());
  const [collapsed, setCollapsed] = useState<Set<ListItem>>(new Set());   // heading objects
  const [renaming, setRenaming] = useState<{ index: number; value: string } | null>(null);
  const [adding, setAdding] = useState<string | null>(null);              // new group name being typed
  const [find, setFind] = useState('');
  const [found, setFound] = useState<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const byId = useMemo(() => new Map(products.map(p => [p.product_id, p])), [products]);
  const placed = useMemo(() => placedIds(items), [items]);
  const unplaced = useMemo(() => products.filter(p => !placed.has(p.product_id))
    .sort((a, b) => a.product_name.localeCompare(b.product_name)), [products, placed]);
  const categories = useMemo(() => ['All', ...Array.from(new Set(unplaced.map(p => p.type).filter(Boolean))).sort() as string[]], [unplaced]);
  const cat = categories.includes(category) ? category : 'All';
  const tray = useMemo(() => {
    const q = search.trim().toLowerCase();
    return unplaced.filter(p => (cat === 'All' || p.type === cat) && (!q || hay(p).includes(q)));
  }, [unplaced, cat, search]);

  // Group headings with their position, for the "add / move to" pickers.
  const groups = useMemo(() => items.flatMap((it, i) => (isGroup(it) ? [{ index: i, name: it.g }] : [])), [items]);
  const listedCount = useMemo(() => items.filter(it => !isGroup(it) && byId.has(it)).length, [items, byId]);

  const toggle = (set: Set<number>, id: number) => { const n = new Set(set); if (n.has(id)) n.delete(id); else n.add(id); return n; };
  const trayIds = () => unplaced.filter(p => trayTicked.has(p.product_id)).map(p => p.product_id);
  const listIds = () => items.filter((it): it is number => !isGroup(it) && listTicked.has(it));
  const allShowingTicked = tray.length > 0 && tray.every(p => trayTicked.has(p.product_id));

  function tickAllShowing() {
    setTrayTicked(s => { const n = new Set(s); for (const p of tray) { if (allShowingTicked) n.delete(p.product_id); else n.add(p.product_id); } return n; });
  }
  // target: '' = nothing chosen, 'end' = end of list, otherwise a heading index.
  function sendTo(ids: number[], target: string) {
    if (!target || ids.length === 0) return;
    onChange(appendToGroup(items, ids, target === 'end' ? null : Number(target)));
    setTrayTicked(new Set()); setListTicked(new Set());
  }
  function removeTicked() {
    onChange(removeProducts(items, listIds()));
    setListTicked(new Set());
  }
  function commitAdd() {
    if (adding?.trim()) {
      onChange(addGroup(items, adding));
      requestAnimationFrame(() => { const el = listRef.current; if (el) el.scrollTop = el.scrollHeight; });
    }
    setAdding(null);
  }
  function commitRename() {
    if (renaming) onChange(renameGroup(items, renaming.index, renaming.value));
    setRenaming(null);
  }
  function toggleCollapse(h: ListItem) {
    setCollapsed(s => { const n = new Set(s); if (n.has(h)) n.delete(h); else n.add(h); return n; });
  }
  // Find a product in the list: open its group if needed, scroll to it, mark it.
  function runFind(text: string) {
    setFind(text);
    const q = text.trim().toLowerCase();
    if (!q) { setFound(null); return; }
    let heading: ListItem | null = null;
    for (const it of items) {
      if (isGroup(it)) { heading = it; continue; }
      const p = byId.get(it);
      if (!p || !hay(p).includes(q)) continue;
      if (heading && collapsed.has(heading)) { const h = heading; setCollapsed(s => { const n = new Set(s); n.delete(h); return n; }); }
      setFound(it);
      requestAnimationFrame(() => listRef.current?.querySelector(`[data-pid="${it}"]`)?.scrollIntoView({ block: 'center' }));
      return;
    }
    setFound(null);
  }

  // Rows of the right pane, in sequence; `index` is the position in `items`.
  const rows = useMemo(() => {
    const out: Row[] = [];
    let head: GroupRow | null = null;
    items.forEach((it, index) => {
      if (isGroup(it)) { head = { kind: 'g', index, item: it, count: 0 }; out.push(head); return; }
      const product = byId.get(it);
      if (!product) return;                      // no longer an active product: dropped on Save
      if (head) head.count++;
      out.push({ kind: 'p', index, id: it, product, group: head ? head.item : null });
    });
    return out;
  }, [items, byId]);

  return (
    <div className="ops-arr">
      {/* ── Not placed yet ── */}
      <div className="ops-arrpane">
        <div className="ph">
          <div className="pt"><b>Not placed yet</b><span className="ops-tag gray">{unplaced.length}</span></div>
          <input className="ops-input" placeholder="Search name, brand, model or SKU…" value={search} onChange={e => setSearch(e.target.value)} />
          <div className="ops-arrchips">{categories.map(c => <span key={c} className={`ops-chip${cat === c ? ' on' : ''}`} onClick={() => setCategory(c)}>{c}</span>)}</div>
        </div>
        <div className="pl">
          {unplaced.length === 0 ? <div className="ops-empty">Every product is placed in this list.</div>
            : tray.length === 0 ? <div className="ops-empty">No products match.</div>
            : tray.map(p => (
              <label className="ops-arrrow" key={p.product_id}>
                <input type="checkbox" checked={trayTicked.has(p.product_id)} onChange={() => setTrayTicked(s => toggle(s, p.product_id))} />
                <span className="nm">{p.product_name}</span>
                <span className="mt">{sub(p)}</span>
              </label>
            ))}
        </div>
        <div className="pf">
          <button className="ops-btn" onClick={tickAllShowing} disabled={tray.length === 0}>{allShowingTicked ? 'Untick all showing' : `Tick all showing (${tray.length})`}</button>
          <select className="ops-arrsel" value="" disabled={trayTicked.size === 0} onChange={e => sendTo(trayIds(), e.target.value)}>
            <option value="">Add ticked ({trayTicked.size}) to…</option>
            {groups.map(g => <option key={g.index} value={g.index}>{g.name}</option>)}
            <option value="end">End of list</option>
          </select>
        </div>
      </div>

      {/* ── The list ── */}
      <div className="ops-arrpane">
        <div className="ph">
          <div className="pt">
            <b>{listedCount} products · {groups.length} groups</b>
            <input className="ops-input" style={{ maxWidth: 220, marginLeft: 'auto', padding: '6px 10px', fontSize: 13 }} placeholder="Find in list…" value={find} onChange={e => runFind(e.target.value)} />
            <button className="ops-btn" onClick={() => setAdding('')}>+ Add group</button>
          </div>
          {adding !== null && (
            <div className="pt">
              <input className="ops-input" autoFocus maxLength={GROUP_NAME_MAX} placeholder="Group name" value={adding}
                onChange={e => setAdding(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') commitAdd(); if (e.key === 'Escape') setAdding(null); }} />
              <button className="ops-btn primary" onClick={commitAdd}>Add</button>
              <button className="ops-btn" onClick={() => setAdding(null)}>Cancel</button>
            </div>
          )}
        </div>
        <div className="pl" ref={listRef}>
          {items.length === 0 && <div className="ops-empty">This list is empty. Tick products on the left and add them, or add a group first.</div>}
          {rows.map(r => {
            if (r.kind === 'g') {
              const it = r.item, i = r.index;
              const closed = collapsed.has(it);
              return (
                <div className="ops-arrgrp" key={`g${i}`}>
                  <button className="tg" onClick={() => toggleCollapse(it)} aria-label={closed ? 'Open group' : 'Close group'}>{closed ? '▸' : '▾'}</button>
                  {renaming?.index === i ? (
                    <input className="ops-input" autoFocus maxLength={GROUP_NAME_MAX} value={renaming.value} style={{ padding: '4px 8px', fontSize: 13 }}
                      onChange={e => setRenaming({ index: i, value: e.target.value })} onBlur={commitRename}
                      onKeyDown={e => { if (e.key === 'Enter') commitRename(); if (e.key === 'Escape') setRenaming(null); }} />
                  ) : <span className="gn">{it.g}</span>}
                  <span className="ops-tag gray">{r.count}</span>
                  <span className="ga">
                    <button onClick={() => setRenaming({ index: i, value: it.g })}>rename</button>
                    <button onClick={() => onChange(removeGroup(items, i))} title="Remove this heading (its products stay)" aria-label="Remove group">×</button>
                  </span>
                </div>
              );
            }
            if (r.group && collapsed.has(r.group)) return null;   // under a closed heading
            const it = r.id, p = r.product;
            return (
              <label className={`ops-arrrow${r.group ? ' in' : ''}${found === it ? ' found' : ''}`} key={`p${it}`} data-pid={it}>
                <input type="checkbox" checked={listTicked.has(it)} onChange={() => setListTicked(s => toggle(s, it))} />
                <span className="nm">{p.product_name}</span>
                <span className="mt">{sub(p)}</span>
              </label>
            );
          })}
        </div>
        <div className="pf">
          <select className="ops-arrsel" value="" disabled={listTicked.size === 0} onChange={e => sendTo(listIds(), e.target.value)}>
            <option value="">Move ticked ({listTicked.size}) to…</option>
            {groups.map(g => <option key={g.index} value={g.index}>{g.name}</option>)}
            <option value="end">End of list</option>
          </select>
          <button className="ops-btn" disabled={listTicked.size === 0} onClick={removeTicked}>Remove ticked</button>
        </div>
      </div>
    </div>
  );
}
