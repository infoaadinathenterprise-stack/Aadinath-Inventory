'use client';

import { useState, useMemo, useRef, useCallback } from 'react';
import { useProducts } from '@/lib/hooks/useProducts';
import { productImageDataUrl } from '@/lib/productImage';
import type { Product, UserRole } from '@/lib/types';
import AdjustModal from './AdjustModal';
import ProductForm from './ProductForm';

const fmtKsh = (n: number) => 'Ksh ' + Math.round(n).toLocaleString('en-KE');
type StockFilter = 'all' | 'in' | 'out';

export default function Catalogue({ role }: { role: UserRole }) {
  const { products, locations, stockByLoc, boxByLoc, loading, refresh } = useProducts();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const [filter, setFilter] = useState<StockFilter>('all');
  const [adjust, setAdjust] = useState<{ product: Product; locationId: number; mode: 'add' | 'remove' } | null>(null);
  const [edit, setEdit] = useState<{ product: Product | null } | null>(null);
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null);
  const tt = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback((msg: string, ok: boolean) => { setToast({ msg, ok }); if (tt.current) clearTimeout(tt.current); tt.current = setTimeout(() => setToast(null), 2600); }, []);
  const isAdmin = role === 'admin';

  const totalPieces = useCallback((p: Product) => {
    const ppb = p.pieces_per_box ?? 0;
    return locations.reduce((s, l) => s + (stockByLoc[l.location_id]?.[p.product_id] ?? 0) + (boxByLoc[l.location_id]?.[p.product_id] ?? 0) * ppb, 0);
  }, [locations, stockByLoc, boxByLoc]);

  const active = useMemo(() => products.filter(p => p.active_status !== false), [products]);
  const categories = useMemo(() => ['All', ...Array.from(new Set(active.map(p => p.type).filter(Boolean))).sort() as string[]], [active]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return active.filter(p => {
      if (category !== 'All' && p.type !== category) return false;
      const tot = totalPieces(p);
      if (filter === 'in' && tot <= 0) return false;
      if (filter === 'out' && tot > 0) return false;
      if (q) { const hay = [p.product_name, p.brand, p.model, p.stock_keeping_unit, p.type].filter(Boolean).join(' ').toLowerCase(); if (!hay.includes(q)) return false; }
      return true;
    }).sort((a, b) => a.product_name.localeCompare(b.product_name));
  }, [active, category, filter, search, totalPieces]);

  function done(msg: string) { setAdjust(null); setEdit(null); show(msg, true); refresh(); }

  if (loading && products.length === 0) return <div className="ops-spin" />;

  return (
    <>
      <div className="ops-pagehead">
        <div><h2 style={{ fontSize: 17 }}>Product catalogue</h2><p>{active.length} active products across {locations.length} locations</p></div>
        {isAdmin && <button className="ops-btn primary" onClick={() => setEdit({ product: null })}>+ Add product</button>}
      </div>

      <div className="ops-search">
        <input className="ops-input" placeholder="Search name, brand, model or SKU…" value={search} onChange={e => setSearch(e.target.value)} />
        <div className="ops-seg" style={{ width: 230 }}>
          {(['all', 'in', 'out'] as StockFilter[]).map(f => <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>{f === 'all' ? 'All' : f === 'in' ? 'In stock' : 'Out'}</button>)}
        </div>
      </div>
      <div className="ops-chips">{categories.map(c => <span key={c} className={`ops-chip${category === c ? ' on' : ''}`} onClick={() => setCategory(c)}>{c}</span>)}</div>

      {visible.length === 0 ? <div className="ops-card"><div className="ops-empty">No products match.</div></div> : (
        <div className="ops-pgrid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(280px,1fr))' }}>
          {visible.map(p => {
            const ppb = p.pieces_per_box ?? 0;
            const reorder = p.reorder_level ?? 0;
            return (
              <div className="ops-pcard" key={p.product_id}>
                <div className="top">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <div className="thumb"><img src={p.image_url ?? productImageDataUrl(p)} alt="" onError={e => { e.currentTarget.onerror = null; e.currentTarget.src = productImageDataUrl(p); }} /></div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="pn">{p.product_name}</div>
                    <div className="pb">{[p.brand, p.model, p.stock_keeping_unit].filter(Boolean).join(' · ') || p.type}</div>
                    <div className="pp mono">{p.selling_price != null ? fmtKsh(p.selling_price) : 'No price'}{isBoxLabel(p)}</div>
                  </div>
                  {isAdmin && <button className="ops-btn" style={{ padding: '5px 9px', alignSelf: 'flex-start' }} onClick={() => setEdit({ product: p })}>Edit</button>}
                </div>
                <div className="locrow">
                  {locations.map(l => {
                    const pcs = stockByLoc[l.location_id]?.[p.product_id] ?? 0;
                    const bx = boxByLoc[l.location_id]?.[p.product_id] ?? 0;
                    const tot = pcs + bx * ppb;
                    const cls = tot === 0 ? 'zero' : reorder > 0 && tot <= reorder ? 'low' : '';
                    return (
                      <div className="loc" key={l.location_id}>
                        <span className="ln">{l.location_name}</span>
                        <span className={`lq mono ${cls}`}>{tot}</span>
                        {isAdmin && (
                          <span className="pm">
                            <button onClick={() => setAdjust({ product: p, locationId: l.location_id, mode: 'remove' })} aria-label="Remove">−</button>
                            <button onClick={() => setAdjust({ product: p, locationId: l.location_id, mode: 'add' })} aria-label="Add">+</button>
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {adjust && <AdjustModal product={adjust.product} locations={locations} stockByLoc={stockByLoc} boxByLoc={boxByLoc} defaultLocationId={adjust.locationId} defaultMode={adjust.mode} onClose={() => setAdjust(null)} onDone={done} />}
      {edit && <ProductForm editing={edit.product} products={products} locations={locations} onClose={() => setEdit(null)} onSaved={done} />}
      {toast && <div className={`ops-toast ${toast.ok ? 'ok' : 'err'}`}>{toast.msg}</div>}
    </>
  );
}

function isBoxLabel(p: Product) {
  if ((p.pieces_per_box ?? 0) > 0 && p.box_selling_price != null) return ` · ${'Ksh ' + Math.round(p.box_selling_price).toLocaleString('en-KE')}/box`;
  return '';
}
