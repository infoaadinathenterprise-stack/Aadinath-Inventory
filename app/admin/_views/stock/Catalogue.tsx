'use client';

import { useState, useMemo, useRef, useCallback, Fragment } from 'react';
import { useProducts } from '@/lib/hooks/useProducts';
import { productImageDataUrl } from '@/lib/productImage';
import type { Product, UserRole } from '@/lib/types';
import { sectionRuns } from '@/lib/productOrder';
import RunHead from '../../_ui/RunHead';
import AdjustModal from './AdjustModal';
import ProductForm from './ProductForm';
import ChipFilter from '../../components/ChipFilter';
import ScanButton from '../../components/ScanButton';
import { supabase } from '@/lib/supabase';
import type { PosUnit } from '@/lib/posSale';

const fmtKsh = (n: number) => 'Ksh ' + Math.round(n).toLocaleString('en-KE');
type StockFilter = 'all' | 'in' | 'out';
// A soft-deleted (hidden) product, for the "Deleted products" view. deleted_at/
// by/qty are only recorded from supabase/36 onward — earlier deletions show "—".
type DeletedRow = { product_id: number; product_name: string; stock_keeping_unit: string | null; brand: string | null; model: string | null; type: string | null; deleted_at: string | null; deleted_by: string | null; deleted_qty: number | null };

export default function Catalogue({ role }: { role: UserRole }) {
  const { products, order, locations, stockByLoc, boxByLoc, loading, refresh } = useProducts();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const [filter, setFilter] = useState<StockFilter>('all');
  const [adjust, setAdjust] = useState<{ product: Product; locationId: number; mode: 'add' | 'remove'; unit?: PosUnit } | null>(null);
  const [edit, setEdit] = useState<{ product: Product | null } | null>(null);
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null);
  // "Deleted products" view: hidden products (active_status = false) aren't
  // loaded by useProducts, so this view fetches them on demand.
  const [showDeleted, setShowDeleted] = useState(false);
  const [deleted, setDeleted] = useState<DeletedRow[] | null>(null);
  const [loadingDel, setLoadingDel] = useState(false);
  const loadDeleted = useCallback(async () => {
    setLoadingDel(true);
    const { data } = await supabase.from('products')
      .select('product_id, product_name, stock_keeping_unit, brand, model, type, deleted_at, deleted_by, deleted_qty')
      .eq('active_status', false)
      .order('deleted_at', { ascending: false, nullsFirst: false })
      .order('product_name');
    setDeleted((data ?? []) as DeletedRow[]);
    setLoadingDel(false);
  }, []);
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
    });
  }, [active, category, filter, search, totalPieces]);

  function done(msg: string) { setAdjust(null); setEdit(null); show(msg, true); refresh(); }

  // Scanned/typed a code: resolve it to a product and filter the list down to
  // that product's row — the operation pop-up only opens when the user clicks
  // the row's + or − button. A saved box sticker (BX123) is looked up for its
  // product; our pack/box stickers carry the SKU behind a PK:/BOX:/BX: prefix.
  // No match → filter the list by the raw text.
  const handleScan = useCallback(async (raw: string) => {
    const code = (raw ?? '').trim();
    if (!code) return;
    const saved = /^BX(\d+)$/i.exec(code);
    if (saved) {
      const { data } = await supabase.from('product_boxes').select('product_id').eq('box_id', Number(saved[1])).maybeSingle();
      const prod = data?.product_id ? active.find(p => p.product_id === data.product_id) : undefined;
      if (prod) { setSearch((prod.stock_keeping_unit ?? prod.product_name) || code); return; }
    }
    const sku = code.replace(/^(PK:|BOX:|BX:)/i, '').replace(/:\d+$/, '').trim();
    const prod = active.find(p => (p.stock_keeping_unit ?? '').trim().toLowerCase() === sku.toLowerCase());
    setSearch(prod ? (prod.stock_keeping_unit ?? prod.product_name) : (sku || code));
  }, [active]);

  if (loading && products.length === 0) return <div className="ops-spin" />;

  if (showDeleted) {
    return (
      <>
        <div className="ops-pagehead">
          <div><h2 style={{ fontSize: 17 }}>Deleted products</h2><p>{deleted?.length ?? 0} hidden product{(deleted?.length ?? 0) === 1 ? '' : 's'} — still kept in the database</p></div>
          <button className="ops-btn" onClick={() => setShowDeleted(false)}>← Back to catalogue</button>
        </div>
        <div className="ops-card" style={{ marginBottom: 10, padding: '10px 14px' }}>
          <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>Deleting a product hides it and clears its stock; the row is kept here. <b>Deleted on</b>, <b>by</b> and <b>quantity</b> are recorded from this update onward — products deleted earlier show &ldquo;—&rdquo;.</span>
        </div>
        {loadingDel && !deleted ? <div className="ops-spin" /> : (deleted && deleted.length === 0) ? (
          <div className="ops-card"><div className="ops-empty">No deleted products.</div></div>
        ) : (
          <div className="ops-tablewrap">
            <table className="ops-table">
              <thead><tr><th>Product</th><th>SKU</th><th className="num">Qty at deletion</th><th>Deleted on</th><th>Deleted by</th></tr></thead>
              <tbody>
                {deleted?.map(d => {
                  const none = <span style={{ color: 'var(--ink-3)' }}>—</span>;
                  return (
                    <tr key={d.product_id}>
                      <td style={{ fontWeight: 600 }}>{d.product_name}
                        {[d.brand, d.model, d.type].filter(Boolean).length > 0 && <div style={{ fontSize: 11, color: 'var(--ink-3)', fontWeight: 400 }}>{[d.brand, d.model, d.type].filter(Boolean).join(' · ')}</div>}
                      </td>
                      <td style={{ fontFamily: 'var(--font-mono, monospace)', fontSize: 12, color: d.stock_keeping_unit ? 'var(--ink-2)' : 'var(--ink-3)' }}>{d.stock_keeping_unit || '—'}</td>
                      <td className="num">{d.deleted_qty != null ? d.deleted_qty.toLocaleString('en-KE') : none}</td>
                      <td>{d.deleted_at ? new Date(d.deleted_at).toLocaleString() : none}</td>
                      <td>{d.deleted_by || none}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {toast && <div className={`ops-toast ${toast.ok ? 'ok' : 'err'}`}>{toast.msg}</div>}
      </>
    );
  }

  return (
    <>
      <div className="ops-pagehead">
        <div><h2 style={{ fontSize: 17 }}>Product catalogue</h2><p>{active.length} active products across {locations.length} locations</p></div>
        <div style={{ display: 'flex', gap: 8 }}>
          {isAdmin && <button className="ops-btn" onClick={() => { setShowDeleted(true); loadDeleted(); }} title="See products that were deleted (hidden) from the catalogue">🗑 Deleted</button>}
          {isAdmin && <button className="ops-btn primary" onClick={() => setEdit({ product: null })}>+ Add product</button>}
        </div>
      </div>

      <div className="ops-search">
        <input className="ops-input" autoFocus placeholder="Search or scan — name, brand, model or SKU…" value={search} onChange={e => setSearch(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && search.trim()) handleScan(search); }} />
        <ScanButton onScan={handleScan} />
        <div className="ops-seg" style={{ width: 230 }}>
          {(['all', 'in', 'out'] as StockFilter[]).map(f => <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>{f === 'all' ? 'All' : f === 'in' ? 'In stock' : 'Out'}</button>)}
        </div>
      </div>
      <ChipFilter items={categories.map(c => ({ v: c, label: c }))} value={category} onChange={setCategory} />

      {visible.length === 0 ? <div className="ops-card"><div className="ops-empty">No products match.</div></div> : (
        <div className="ops-pgrid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(280px,1fr))' }}>
          {sectionRuns(visible, order).map(run => (
            <Fragment key={run.key}><RunHead run={run} />{run.products.map(p => {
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
                    {ppb > 0 && <div style={{ fontSize: 10.5, color: 'var(--ink-3)' }}>{p.pcs_per_pack ? `${p.pcs_per_pack}/pack · ` : ''}{ppb}/box</div>}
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
                        <span className={`lq mono ${cls}`} title={`${tot} pcs total`} style={{ fontSize: ppb > 0 ? 11 : undefined }}>{hierStr(tot, ppb, p.pcs_per_pack ?? 0)}</span>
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
          })}</Fragment>
          ))}
        </div>
      )}

      {adjust && <AdjustModal product={adjust.product} locations={locations} stockByLoc={stockByLoc} boxByLoc={boxByLoc} defaultLocationId={adjust.locationId} defaultMode={adjust.mode} defaultUnit={adjust.unit} onClose={() => setAdjust(null)} onDone={done} />}
      {edit && <ProductForm editing={edit.product} products={products} locations={locations} stockByLoc={stockByLoc} onClose={() => setEdit(null)} onSaved={done} />}
      {toast && <div className={`ops-toast ${toast.ok ? 'ok' : 'err'}`}>{toast.msg}</div>}
    </>
  );
}

function isBoxLabel(p: Product) {
  if ((p.pieces_per_box ?? 0) > 0 && p.box_selling_price != null) return ` · ${'Ksh ' + Math.round(p.box_selling_price).toLocaleString('en-KE')}/box`;
  return '';
}

// Break a piece total into the box → pack → pieces hierarchy (top-down), showing
// only the units that apply. e.g. 1605 with box=800, pack=2 → "2 bx · 2 pk · 1 pc".
function hierStr(total: number, perBox: number, perPack: number): string {
  if (total <= 0) return '0';
  if (perBox <= 0 && perPack <= 0) return String(total);
  let rem = total; const parts: string[] = [];
  if (perBox > 0) { const b = Math.floor(rem / perBox); if (b) parts.push(`${b} bx`); rem %= perBox; }
  if (perPack > 0) { const k = Math.floor(rem / perPack); if (k) parts.push(`${k} pk`); rem %= perPack; }
  if (rem > 0 || parts.length === 0) parts.push(`${rem} pc`);
  return parts.join(' · ');
}
