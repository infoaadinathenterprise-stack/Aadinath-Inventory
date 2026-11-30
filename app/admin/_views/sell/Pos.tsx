'use client';

import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useProducts } from '@/lib/hooks/useProducts';
import { useProductComponents } from '@/lib/hooks/useProductComponents';
import { stockTxn, type StockOp } from '@/lib/stockActions';
import { productImageDataUrl } from '@/lib/productImage';
import type { Product } from '@/lib/types';
import {
  type CartLine, type PosUnit, buildSellOps, buildSalePayload,
  defaultSellPrice, unitLabel, hasBulkUnit, maxForProduct,
} from '@/lib/posSale';

const fmtKsh = (n: number) => 'Ksh ' + Math.round(n).toLocaleString('en-KE');

export default function Pos({ onLocationName }: { onLocationName?: (name: string) => void }) {
  const { products, locations, stockByLoc, boxByLoc, loading, stale, refresh } = useProducts();
  const { map: componentMap } = useProductComponents();
  const [locationId, setLocationId] = useState(0);
  const [category, setCategory] = useState('All');
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [processing, setProcessing] = useState(false);
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null);
  const scanRef = useRef<HTMLInputElement>(null);
  const toastT = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => { if (!locationId && locations.length) setLocationId(locations[0].location_id); }, [locations, locationId]);
  const locName = locations.find(l => l.location_id === locationId)?.location_name ?? '';
  useEffect(() => { onLocationName?.(locName); }, [locName, onLocationName]);

  const showToast = useCallback((msg: string, ok: boolean) => {
    setToast({ msg, ok });
    if (toastT.current) clearTimeout(toastT.current);
    toastT.current = setTimeout(() => setToast(null), 2600);
  }, []);

  const sm = stockByLoc[locationId] ?? {};
  const bm = boxByLoc[locationId] ?? {};
  const ctx = useMemo(() => ({ locationId, locations, stockByLoc, boxByLoc, products, componentMap }), [locationId, locations, stockByLoc, boxByLoc, products, componentMap]);

  const inStock = useMemo(() => products.filter(p => {
    const ppb = p.pieces_per_box || 0;
    return (sm[p.product_id] || 0) > 0 || (bm[p.product_id] || 0) * (ppb || 1) > 0;
  }), [products, sm, bm]);

  const categories = useMemo(() => ['All', ...Array.from(new Set(inStock.map(p => p.type).filter(Boolean))).sort() as string[]], [inStock]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return inStock.filter(p => {
      if (category !== 'All' && p.type !== category) return false;
      if (q) {
        const hay = [p.product_name, p.brand, p.model, p.stock_keeping_unit, p.type].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [inStock, category, search]);

  function stockAtLocLabel(p: Product): string {
    const ppb = p.pieces_per_box || 0;
    const pcs = sm[p.product_id] || 0;
    const bx = bm[p.product_id] || 0;
    const tot = pcs + bx * ppb;
    return `${tot} ${unitLabel(p, 'piece').toLowerCase()}${tot === 1 ? '' : 's'}${bx > 0 ? ` · ${bx} ${unitLabel(p, 'box').toLowerCase()}` : ''}`;
  }

  function addToCart(p: Product) {
    if (stale) { showToast('Loading latest stock — try again in a moment', false); return; }
    const max = maxForProduct(p, 'piece', locations, stockByLoc, boxByLoc);
    setCart(prev => {
      const ex = prev.find(c => c.product.product_id === p.product_id);
      if (ex) {
        const exMax = maxForProduct(p, ex.unit, locations, stockByLoc, boxByLoc);
        if (ex.qty >= exMax) { showToast(`Only ${exMax} available for ${p.product_name}`, false); return prev; }
        return prev.map(c => c.product.product_id === p.product_id ? { ...c, qty: c.qty + 1 } : c);
      }
      if (max < 1) { showToast(`No stock for ${p.product_name}`, false); return prev; }
      return [...prev, { product: p, qty: 1, unit: 'piece' as PosUnit, sellPrice: defaultSellPrice(p, 'piece'), unticked: [] }];
    });
  }

  function setQty(pid: number, qty: number) {
    setCart(prev => prev.flatMap(c => {
      if (c.product.product_id !== pid) return [c];
      if (qty <= 0) return [];
      const max = maxForProduct(c.product, c.unit, locations, stockByLoc, boxByLoc);
      return [{ ...c, qty: Math.min(qty, max) }];
    }));
  }
  function toggleUnit(pid: number, unit: PosUnit) {
    setCart(prev => prev.map(c => c.product.product_id === pid ? { ...c, unit, qty: 1, sellPrice: defaultSellPrice(c.product, unit) } : c));
  }
  function setPrice(pid: number, v: string) {
    const n = v === '' ? null : parseFloat(v);
    setCart(prev => prev.map(c => c.product.product_id === pid ? { ...c, sellPrice: n == null || isNaN(n) ? null : n } : c));
  }
  function removeLine(pid: number) { setCart(prev => prev.filter(c => c.product.product_id !== pid)); }

  function resolveScan(code: string) {
    const c = code.trim().toLowerCase();
    if (!c) return;
    const bySku = products.filter(p => (p.stock_keeping_unit ?? '').trim().toLowerCase() === c);
    const byName = products.filter(p => p.product_name.trim().toLowerCase() === c);
    const matches = bySku.length ? bySku : byName;
    if (matches.length === 0) { showToast(`No product: ${code}`, false); return; }
    if (matches.length > 1) { showToast(`"${code}" matches several — use search`, false); return; }
    const p = matches[0];
    if (!((sm[p.product_id] || 0) > 0 || (bm[p.product_id] || 0) > 0)) { showToast(`Not in ${locName}: ${p.product_name}`, false); return; }
    addToCart(p);
  }

  const total = cart.reduce((s, c) => s + (c.sellPrice ?? 0) * c.qty, 0);
  const estProfit = cart.reduce((s, c) => {
    const cost = c.product.buying_price;
    if (c.sellPrice == null || cost == null) return s;
    const ppb = c.product.pieces_per_box ?? 0;
    const costPer = c.unit === 'box' ? cost * ppb : cost;
    return s + (c.sellPrice - costPer) * c.qty;
  }, 0);
  const anyMissingPrice = cart.some(c => c.sellPrice == null || c.sellPrice <= 0);
  const vat = total * 16 / 116; // prices are VAT-inclusive (Kenya 16%)

  async function completeSale() {
    if (cart.length === 0) return;
    if (anyMissingPrice) { showToast('Set a price on every line first', false); return; }
    setProcessing(true);
    try {
      const ops: StockOp[] = [];
      const work = new Map<string, { pcs: number; bx: number }>();
      for (const line of cart) ops.push(...buildSellOps(line, ctx, work));
      await stockTxn(ops, buildSalePayload(cart, locationId));
      setCart([]);
      showToast(`Sold ${cart.length} item${cart.length === 1 ? '' : 's'} · ${fmtKsh(total)} ✓`, true);
      refresh();
      setTimeout(() => scanRef.current?.focus(), 100);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not complete sale', false);
      refresh();
    } finally { setProcessing(false); }
  }

  if (loading && products.length === 0) return <div className="ops-spin" />;

  return (
    <>
      {/* location tabs */}
      <div className="ops-chips" style={{ marginBottom: 12 }}>
        {locations.map(l => (
          <button key={l.location_id} className={`ops-chip${l.location_id === locationId ? ' on' : ''}`}
            onClick={() => { setLocationId(l.location_id); setCategory('All'); }}>{l.location_name}</button>
        ))}
      </div>

      <div className="ops-pos">
        <div>
          <div className="ops-search">
            <input className="ops-input" placeholder="Search a product, brand or SKU…" value={search} onChange={e => setSearch(e.target.value)} />
            <input ref={scanRef} className="ops-input" style={{ maxWidth: 220 }} placeholder="⌕ Scan barcode + Enter"
              onKeyDown={e => { if (e.key === 'Enter') { resolveScan(e.currentTarget.value); e.currentTarget.value = ''; } }} />
          </div>
          <div className="ops-chips">
            {categories.map(c => <span key={c} className={`ops-chip${category === c ? ' on' : ''}`} onClick={() => setCategory(c)}>{c}</span>)}
          </div>
          {visible.length === 0 ? <div className="ops-empty">No products in stock at {locName}.</div> : (
            <div className="ops-pgrid">
              {visible.map(p => {
                const ppb = p.pieces_per_box || 0;
                const tot = (sm[p.product_id] || 0) + (bm[p.product_id] || 0) * ppb;
                const low = tot <= (p.reorder_level ?? 0);
                return (
                  <button key={p.product_id} className="ops-prod" onClick={() => addToCart(p)}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <div className="thumb"><img src={p.image_url ?? productImageDataUrl(p)} alt="" /></div>
                    <div className="pn">{p.product_name}</div>
                    <div className="pb">{[p.brand, p.model].filter(Boolean).join(' · ') || p.type}</div>
                    <div className="pp mono">{p.selling_price != null ? fmtKsh(p.selling_price) : 'No price'}</div>
                    <div className={`st${low ? ' low' : ''}`}>{stockAtLocLabel(p)}</div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="ops-cart">
          <div className="cth"><h3>Current sale</h3><span className="pill">{cart.reduce((s, c) => s + c.qty, 0)} item{cart.reduce((s, c) => s + c.qty, 0) === 1 ? '' : 's'}</span></div>
          <div className="clist">
            {cart.length === 0 ? <div className="ops-empty">Tap products to add them.</div> : cart.map(c => {
              const line = (c.sellPrice ?? 0) * c.qty;
              const comps = componentMap[c.product.product_id] ?? [];
              return (
                <div className="ops-citem" key={c.product.product_id}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="cn">{c.product.product_name}</div>
                    {comps.length > 0 && <div className="cmeta">auto-deducts {comps.length} component{comps.length === 1 ? '' : 's'}</div>}
                    <div className="cq">
                      <button className="qb" onClick={() => setQty(c.product.product_id, c.qty - 1)}>−</button>
                      <span className="qn mono">{c.qty}</span>
                      <button className="qb" onClick={() => setQty(c.product.product_id, c.qty + 1)}>+</button>
                      {hasBulkUnit(c.product) && (
                        <>
                          <button className={`utog${c.unit === 'piece' ? ' on' : ''}`} onClick={() => toggleUnit(c.product.product_id, 'piece')}>{unitLabel(c.product, 'piece')}</button>
                          <button className={`utog${c.unit === 'box' ? ' on' : ''}`} onClick={() => toggleUnit(c.product.product_id, 'box')}>{unitLabel(c.product, 'box')}</button>
                        </>
                      )}
                    </div>
                  </div>
                  <div className="cprice">
                    <input type="number" min="0" value={c.sellPrice ?? ''} placeholder="price"
                      onChange={e => setPrice(c.product.product_id, e.target.value)} onWheel={e => e.currentTarget.blur()} />
                    <div className="cmeta mono" style={{ marginTop: 3 }}>{fmtKsh(line)}</div>
                  </div>
                  <button className="cx" onClick={() => removeLine(c.product.product_id)} aria-label="Remove">×</button>
                </div>
              );
            })}
          </div>
          <div className="ops-totals">
            <div className="ops-tl"><span>Subtotal</span><span className="mono">{fmtKsh(total)}</span></div>
            {estProfit !== 0 && <div className="ops-tl"><span>Est. profit</span><span className="mono" style={{ color: 'var(--green)' }}>+ {fmtKsh(estProfit)}</span></div>}
            {total > 0 && <div className="ops-tl"><span>incl. VAT (16%)</span><span className="mono" style={{ color: 'var(--ink-3)' }}>{fmtKsh(vat)}</span></div>}
            <div className="ops-tl big"><span>Total</span><span className="mono">{fmtKsh(total)}</span></div>
          </div>
          <div className="ops-pay">
            <button className="big" disabled={cart.length === 0 || processing} onClick={completeSale}>
              {processing ? 'Saving…' : `Complete sale · ${fmtKsh(total)}`}
            </button>
            {cart.length > 0 && <button className="ops-btn" onClick={() => setCart([])}>Clear</button>}
          </div>
        </div>
      </div>

      {toast && <div className={`ops-toast ${toast.ok ? 'ok' : 'err'}`}>{toast.msg}</div>}
    </>
  );
}
