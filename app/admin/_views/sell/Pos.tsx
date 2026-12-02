'use client';

import { useState, useEffect, useMemo, useRef, useCallback, Fragment } from 'react';
import { useProducts } from '@/lib/hooks/useProducts';
import { useProductComponents } from '@/lib/hooks/useProductComponents';
import { stockTxn, depleteBoxItem, reconcileBoxes, type StockOp } from '@/lib/stockActions';
import { buildTransferOps } from '@/lib/stockAdjust';
import { supabase } from '@/lib/supabase';
import OpsScanner from './OpsScanner';
import ChipFilter from '../../components/ChipFilter';
import { productImageDataUrl } from '@/lib/productImage';
import type { Product } from '@/lib/types';
import { sectionRuns } from '@/lib/productOrder';
import RunHead from '../../_ui/RunHead';
import {
  type CartLine, type PosUnit, buildSellOps, buildSalePayload, lineRevenue,
  defaultSellPrice, unitLabel, unitPieces, hasBulkUnit, hasPackUnit, maxForProduct,
  defaultUnticked, choiceSellPrice,
} from '@/lib/posSale';

const fmtKsh = (n: number) => 'Ksh ' + Math.round(n).toLocaleString('en-KE');

export default function Pos({ onLocationName }: { onLocationName?: (name: string) => void }) {
  const { products, order, locations, stockByLoc, boxByLoc, loading, stale, refresh } = useProducts();
  const { map: componentMap } = useProductComponents();
  const [locationId, setLocationId] = useState(0);
  const [category, setCategory] = useState('All');
  const [search, setSearch] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [processing, setProcessing] = useState(false);
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null);
  const scanRef = useRef<HTMLInputElement>(null);
  const toastT = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lineSeq = useRef(1);
  // Move stock between stores, right from the POS
  const [moveOpen, setMoveOpen] = useState(false);
  const [mvPid, setMvPid] = useState<number | ''>('');
  const [mvFrom, setMvFrom] = useState(0);
  const [mvTo, setMvTo] = useState(0);
  const [mvQty, setMvQty] = useState('1');
  const [mvUnit, setMvUnit] = useState<PosUnit>('piece');
  const [mvSearch, setMvSearch] = useState('');
  const [mvBusy, setMvBusy] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  const [boxPick, setBoxPick] = useState<{ boxId: number; items: { product_id: number; pcs: number }[] } | null>(null);
  const [pickQty, setPickQty] = useState<Record<number, string>>({});

  useEffect(() => { if (!locationId && locations.length) setLocationId(locations[0].location_id); }, [locations, locationId]);
  // Focus the search/scan box as soon as the page is ready, so a scanner fires
  // straight in. Guard against the initial loading render (the input isn't
  // mounted yet) and only auto-focus once, so later refreshes don't steal focus.
  const didFocus = useRef(false);
  useEffect(() => {
    if (!didFocus.current && !loading && scanRef.current) { scanRef.current.focus(); didFocus.current = true; }
  }, [loading]);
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
      const ex = prev.find(c => c.product.product_id === p.product_id && !c.boxId);
      if (ex) {
        const exMax = maxForProduct(p, ex.unit, locations, stockByLoc, boxByLoc);
        if (ex.qty >= exMax) { showToast(`Only ${exMax} available for ${p.product_name}`, false); return prev; }
        return prev.map(c => c.lineId === ex.lineId ? { ...c, qty: c.qty + 1 } : c);
      }
      if (max < 1) { showToast(`No stock for ${p.product_name}`, false); return prev; }
      const comps = componentMap[p.product_id] ?? [];
      const unticked = defaultUnticked(comps);
      const cp = choiceSellPrice(comps, unticked);
      return [...prev, { lineId: lineSeq.current++, product: p, qty: 1, unit: 'piece' as PosUnit, sellPrice: cp ?? defaultSellPrice(p, 'piece'), unticked }];
    });
  }

  // Pick one alternative within a choice-group for a cart line: untick the other
  // members of that group, keep the chosen one, and apply the option's price.
  function setChoice(lineId: number, group: string, chosenId: number) {
    setCart(prev => prev.map(c => {
      if (c.lineId !== lineId) return c;
      const comps = componentMap[c.product.product_id] ?? [];
      const groupIds = comps.filter(x => x.choice_group === group).map(x => x.component_product_id);
      const unticked = [...c.unticked.filter(id => !groupIds.includes(id)), ...groupIds.filter(id => id !== chosenId)];
      const cp = choiceSellPrice(comps, unticked);
      return { ...c, unticked, sellPrice: cp ?? defaultSellPrice(c.product, c.unit) };
    }));
  }

  function setQty(lineId: number, qty: number) {
    setCart(prev => prev.flatMap(c => {
      if (c.lineId !== lineId) return [c];
      if (c.kind === 'pack') return [c];           // a pack sells as a whole; its qty is fixed
      if (qty <= 0) return [];
      const max = c.boxId ? (c.boxPcs ?? qty) : maxForProduct(c.product, c.unit, locations, stockByLoc, boxByLoc);
      return [{ ...c, qty: Math.min(qty, max) }];
    }));
  }
  function toggleUnit(lineId: number, unit: PosUnit) {
    setCart(prev => prev.map(c => c.lineId === lineId ? { ...c, unit, qty: 1, sellPrice: defaultSellPrice(c.product, unit) } : c));
  }
  function setPrice(lineId: number, v: string) {
    const n = v === '' ? null : parseFloat(v);
    const val = n == null || isNaN(n) ? null : n;
    setCart(prev => prev.map(c => c.lineId === lineId
      ? (c.kind === 'pack' ? { ...c, flatPrice: val ?? undefined } : { ...c, sellPrice: val })
      : c));
  }
  function removeLine(lineId: number) { setCart(prev => prev.filter(c => c.lineId !== lineId)); }

  // Add one product (from a scanned box) as a cart line. The box keeps its
  // identity; qty is capped at what's left of that product in the box.
  function addBoxLine(boxId: number, productId: number, boxPcs: number, qty: number) {
    const p = products.find(x => x.product_id === productId);
    if (!p) return;
    setCart(prev => [...prev, { lineId: lineSeq.current++, product: p, qty, unit: 'piece' as PosUnit, sellPrice: p.selling_price ?? null, unticked: defaultUnticked(componentMap[p.product_id] ?? []), boxId, boxPcs }]);
  }

  // Add a scanned PACK record as one whole line, sold at its stored pack price.
  // qty stays the pack's piece count so stock deducts and the record depletes
  // exactly like a box; the money comes from flatPrice, not price × qty.
  function addPackLine(boxId: number, productId: number, pcs: number, price: number | null) {
    const p = products.find(x => x.product_id === productId);
    if (!p) return;
    setCart(prev => [...prev, { lineId: lineSeq.current++, product: p, qty: pcs, unit: 'piece' as PosUnit, sellPrice: null, flatPrice: price ?? defaultSellPrice(p, 'pack') ?? undefined, kind: 'pack', unticked: defaultUnticked(componentMap[p.product_id] ?? []), boxId, boxPcs: pcs }]);
  }

  // Scan a box sticker "BX<box_id>": a box can hold several products. One product
  // → add it straight; several → open a picker to choose what to sell from it.
  async function addScannedBox(boxId: number) {
    const { data: box } = await supabase.from('product_boxes').select('box_id, status, location_id, kind, unit_price').eq('box_id', boxId).maybeSingle();
    if (!box) { showToast(`No box #${boxId}`, false); return; }
    if (box.status !== 'sealed' && box.status !== 'open') { showToast(`Box #${boxId} is ${box.status}`, false); return; }
    if (box.location_id != null && box.location_id !== locationId) {
      const where = locations.find(l => l.location_id === box.location_id)?.location_name ?? `location ${box.location_id}`;
      showToast(`Box #${boxId} is at ${where} — switch to that store`, false); return;
    }
    const { data: its } = await supabase.from('box_items').select('product_id, pcs').eq('box_id', boxId);
    const live = (its ?? []).filter(i => i.pcs > 0);
    if (live.length === 0) { showToast(`Box #${boxId} is empty`, false); return; }
    if (live.length === 1) {
      const already = cart.filter(c => c.boxId === boxId && c.product.product_id === live[0].product_id).reduce((s, c) => s + c.qty, 0);
      const left = live[0].pcs - already;
      const pname = products.find(p => p.product_id === live[0].product_id)?.product_name;
      const isPack = box.kind === 'pack';
      if (left <= 0) { showToast(`${isPack ? 'Pack' : 'Box'} #${boxId} already in the sale`, false); return; }
      if (isPack) {
        addPackLine(boxId, live[0].product_id, live[0].pcs, box.unit_price ?? null);
        showToast(`Pack #${boxId} — ${pname} · ${live[0].pcs} pcs`, true);
        return;
      }
      addBoxLine(boxId, live[0].product_id, live[0].pcs, left);
      showToast(`Box #${boxId} — ${pname} · ${left}`, true);
      return;
    }
    setPickQty({}); setBoxPick({ boxId, items: live });
  }
  function confirmBoxPick() {
    if (!boxPick) return;
    let added = 0;
    for (const it of boxPick.items) {
      const n = parseInt(pickQty[it.product_id] || '0') || 0;
      if (n > 0) { addBoxLine(boxPick.boxId, it.product_id, it.pcs, Math.min(n, it.pcs)); added++; }
    }
    if (added === 0) { showToast('Enter a quantity for at least one product', false); return; }
    showToast(`Box #${boxPick.boxId} — added ${added} product${added === 1 ? '' : 's'}`, true);
    setBoxPick(null);
  }

  // Add one cart line for a product at the given unit (piece/pack/box), carrying
  // its default price and component selection. Used by pack/box label scans.
  function addUnitLine(p: Product, unit: PosUnit) {
    const comps = componentMap[p.product_id] ?? [];
    const unticked = defaultUnticked(comps);
    const cp = choiceSellPrice(comps, unticked);
    setCart(prev => [...prev, { lineId: lineSeq.current++, product: p, qty: 1, unit, sellPrice: cp ?? defaultSellPrice(p, unit), unticked }]);
  }

  function resolveScan(code: string) {
    const raw = code.trim();
    if (!raw) return;
    const bx = raw.match(/^BX(\d+)$/i);                 // depletable container box sticker
    if (bx) { void addScannedBox(parseInt(bx[1], 10)); return; }
    const pk = raw.match(/^PK:(.+)$/i);                  // product pack label "PK:<SKU>"
    const box = raw.match(/^BOX:(.+)$/i);                // product box label  "BOX:<SKU>"
    const legacy = raw.match(/^BX:([^:]+):(\d+)$/i);     // legacy "BX:<SKU>:<pcs>"
    const key = (pk ? pk[1] : box ? box[1] : legacy ? legacy[1] : raw).trim().toLowerCase();
    const bySku = products.filter(p => (p.stock_keeping_unit ?? '').trim().toLowerCase() === key);
    const byName = products.filter(p => p.product_name.trim().toLowerCase() === key);
    const matches = bySku.length ? bySku : byName;
    if (matches.length === 0) { showToast(`No product: ${code}`, false); return; }
    if (matches.length > 1) { showToast(`"${code}" matches several — use search`, false); return; }
    const p = matches[0];
    if (!((sm[p.product_id] || 0) > 0 || (bm[p.product_id] || 0) > 0)) { showToast(`Not in ${locName}: ${p.product_name}`, false); return; }
    if (pk) {
      if (!hasPackUnit(p)) { showToast(`${p.product_name} has no pack size set`, false); return; }
      addUnitLine(p, 'pack'); showToast(`${p.product_name} · 1 pack`, true); return;
    }
    if (box) {
      if (!hasBulkUnit(p)) { showToast(`${p.product_name} has no box size set`, false); return; }
      addUnitLine(p, 'box'); showToast(`${p.product_name} · 1 box`, true); return;
    }
    if (legacy) {
      const pcs = parseInt(legacy[2], 10);
      setCart(prev => [...prev, { lineId: lineSeq.current++, product: p, qty: pcs, unit: 'piece' as PosUnit, sellPrice: p.selling_price ?? null, unticked: defaultUnticked(componentMap[p.product_id] ?? []) }]);
      showToast(`${p.product_name} · ${pcs} pcs`, true); return;
    }
    addToCart(p);
  }

  const total = cart.reduce((s, c) => s + lineRevenue(c), 0);
  const estProfit = cart.reduce((s, c) => {
    const cost = c.product.buying_price;
    if (cost == null) return s;
    const costPer = cost * unitPieces(c.product, c.unit);
    return s + (lineRevenue(c) - costPer * c.qty);
  }, 0);
  const anyMissingPrice = cart.some(c => { const p = c.flatPrice ?? c.sellPrice; return p == null || p <= 0; });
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
      // Keep depletable boxes in sync with the piece stock: draw any scanned box
      // down by what was sold from it, then reconcile every product's boxes to
      // its quantity so a plain piece sale also opens a box (oldest first).
      for (const line of cart) {
        if (line.boxId) { try { await depleteBoxItem(line.boxId, line.product.product_id, line.qty); } catch { /* reconcile below covers it */ } }
      }
      for (const pid of Array.from(new Set(cart.map(c => c.product.product_id)))) {
        try { await reconcileBoxes(pid, locationId); } catch { /* non-fatal */ }
      }
      setCart([]);
      showToast(`Sold ${cart.length} item${cart.length === 1 ? '' : 's'} · ${fmtKsh(total)} ✓`, true);
      refresh();
      setTimeout(() => scanRef.current?.focus(), 100);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Could not complete sale', false);
      refresh();
    } finally { setProcessing(false); }
  }

  function openMove() {
    // Move stock is independent of the sale cart: you pick the product right in
    // the dialog (search or scan), so nothing is ever added to the cart.
    const other = locations.find(l => l.location_id !== locationId);
    setMvFrom(locationId);
    setMvTo(other?.location_id ?? locationId);
    setMvPid(''); setMvSearch(''); setMvUnit('piece'); setMvQty('1'); setMoveOpen(true);
  }
  const mvProd = mvPid === '' ? null : products.find(p => p.product_id === mvPid) ?? null;
  const mvAvail = mvProd ? (stockByLoc[mvFrom]?.[mvProd.product_id] ?? 0) + (boxByLoc[mvFrom]?.[mvProd.product_id] ?? 0) * (mvProd.pieces_per_box ?? 0) : 0;
  const mvPer = mvProd ? unitPieces(mvProd, mvUnit) : 1;
  const mvAvailUnit = mvPer > 0 ? Math.floor(mvAvail / mvPer) : mvAvail;
  const mvMatches = useMemo(() => {
    const q = mvSearch.trim().toLowerCase();
    if (!q) return [];
    return products.filter(p => p.active_status !== false && [p.product_name, p.stock_keeping_unit, p.brand, p.model].filter(Boolean).join(' ').toLowerCase().includes(q)).slice(0, 12);
  }, [products, mvSearch]);
  async function doMove() {
    if (!mvProd) { showToast('Pick a product', false); return; }
    if (mvFrom === mvTo) { showToast('Pick two different stores', false); return; }
    const qty = parseInt(mvQty) || 0;
    if (qty <= 0) { showToast('Enter a quantity', false); return; }
    setMvBusy(true);
    try {
      const pieces = qty * mvPer;
      const srcPcs = stockByLoc[mvFrom]?.[mvProd.product_id] ?? 0;
      const srcBx = boxByLoc[mvFrom]?.[mvProd.product_id] ?? 0;
      const toName = locations.find(l => l.location_id === mvTo)?.location_name ?? '';
      const fromName = locations.find(l => l.location_id === mvFrom)?.location_name ?? '';
      const ops = buildTransferOps(mvProd, mvFrom, mvTo, pieces, srcPcs, srcBx, `POS move: ${fromName} → ${toName}`);
      await stockTxn(ops);
      showToast(`Moved ${qty} ${unitLabel(mvProd, mvUnit).toLowerCase()}${qty === 1 ? '' : 's'} of ${mvProd.product_name} → ${toName}`, true);
      setMoveOpen(false); refresh();
    } catch (e) { showToast(e instanceof Error ? e.message : 'Move failed', false); }
    finally { setMvBusy(false); }
  }

  if (loading && products.length === 0) return <div className="ops-spin" />;

  return (
    <>
      {/* location tabs */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 12, flexWrap: 'wrap' }}>
        <div className="ops-chips" style={{ marginBottom: 0 }}>
          {locations.map(l => (
            <button key={l.location_id} className={`ops-chip${l.location_id === locationId ? ' on' : ''}`}
              onClick={() => { setLocationId(l.location_id); setCategory('All'); }}>{l.location_name}</button>
          ))}
        </div>
        <button className="ops-btn" onClick={openMove}>⇄ Move stock</button>
      </div>

      <div className="ops-pos">
        <div>
          <div className="ops-search">
            <input ref={scanRef} className="ops-input" placeholder="Search a product, brand or SKU — or scan a barcode + Enter" value={search}
              onChange={e => setSearch(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { resolveScan(e.currentTarget.value); setSearch(''); } }} />
            <button className="ops-btn" onClick={() => setScanOpen(true)} title="Scan with camera">📷 Scan</button>
          </div>
          <ChipFilter items={categories.map(c => ({ v: c, label: c }))} value={category} onChange={setCategory} />
          {visible.length === 0 ? <div className="ops-empty">No products in stock at {locName}.</div> : (
            <div className="ops-pgrid">
              {sectionRuns(visible, order).map(run => (
                <Fragment key={run.key}><RunHead run={run} />{run.products.map(p => {
                const ppb = p.pieces_per_box || 0;
                const tot = (sm[p.product_id] || 0) + (bm[p.product_id] || 0) * ppb;
                const low = tot <= (p.reorder_level ?? 0);
                return (
                  <button key={p.product_id} className="ops-prod" onClick={() => addToCart(p)}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <div className="thumb"><img src={p.image_url ?? productImageDataUrl(p)} alt="" onError={e => { e.currentTarget.onerror = null; e.currentTarget.src = productImageDataUrl(p); }} /></div>
                    <div className="pn">{p.product_name}</div>
                    <div className="pb">{[p.brand, p.model].filter(Boolean).join(' · ') || p.type}</div>
                    <div className="pp mono">{p.selling_price != null ? fmtKsh(p.selling_price) : 'No price'}</div>
                    <div className={`st${low ? ' low' : ''}`}>{stockAtLocLabel(p)}</div>
                  </button>
                );
              })}</Fragment>
              ))}
            </div>
          )}
        </div>

        <div className="ops-cart">
          <div className="cth"><h3>Current sale</h3><span className="pill">{cart.reduce((s, c) => s + c.qty, 0)} item{cart.reduce((s, c) => s + c.qty, 0) === 1 ? '' : 's'}</span></div>
          <div className="clist">
            {cart.length === 0 ? <div className="ops-empty">Tap products to add them.</div> : cart.map(c => {
              const line = lineRevenue(c);
              const comps = componentMap[c.product.product_id] ?? [];
              return (
                <div className="ops-citem" key={c.lineId}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="cn">{c.product.product_name}</div>
                    {c.boxId ? (
                      c.kind === 'pack'
                        ? <div className="cmeta"><span className="ops-tag teal">Pack #{c.boxId}</span> {c.qty} pcs · sold at pack price</div>
                        : <div className="cmeta"><span className="ops-tag teal">Box #{c.boxId}</span> selling {c.qty} of {c.boxPcs} in box</div>
                    ) : comps.length > 0 && (() => {
                      const groups = Array.from(new Set(comps.filter(x => x.choice_group).map(x => x.choice_group as string)));
                      const always = comps.filter(x => !x.choice_group).length;
                      return (
                        <>
                          {always > 0 && <div className="cmeta">auto-deducts {always} component{always === 1 ? '' : 's'}</div>}
                          {groups.map(g => {
                            const opts = comps.filter(x => x.choice_group === g);
                            return (
                              <div className="cmeta" key={g} style={{ display: 'flex', gap: 5, flexWrap: 'wrap', alignItems: 'center', marginTop: 4 }}>
                                <span style={{ color: 'var(--ink-3)', textTransform: 'capitalize' }}>{g}:</span>
                                {opts.map(o => {
                                  const on = !c.unticked.includes(o.component_product_id);
                                  return (
                                    <button key={o.component_product_id} className={`utog${on ? ' on' : ''}`} onClick={() => setChoice(c.lineId, g, o.component_product_id)}>
                                      {products.find(x => x.product_id === o.component_product_id)?.product_name ?? `#${o.component_product_id}`}{o.price != null ? ` · ${fmtKsh(o.price)}` : ''}
                                    </button>
                                  );
                                })}
                              </div>
                            );
                          })}
                        </>
                      );
                    })()}
                    {c.kind === 'pack' ? (
                      <div className="cq"><span className="qn mono">{c.qty} pcs</span></div>
                    ) : (
                    <div className="cq">
                      <button className="qb" onClick={() => setQty(c.lineId, c.qty - 1)}>−</button>
                      {c.boxId ? (
                        <input className="qn mono" type="number" min="1" max={c.boxPcs} value={c.qty} style={{ width: 46, textAlign: 'center', border: '1px solid var(--line)', borderRadius: 6, padding: '2px 4px', fontFamily: 'inherit' }}
                          onChange={e => setQty(c.lineId, parseInt(e.target.value) || 1)} onWheel={e => e.currentTarget.blur()} />
                      ) : <span className="qn mono">{c.qty}</span>}
                      <button className="qb" onClick={() => setQty(c.lineId, c.qty + 1)}>+</button>
                      {!c.boxId && (hasBulkUnit(c.product) || hasPackUnit(c.product)) && (
                        <>
                          <button className={`utog${c.unit === 'piece' ? ' on' : ''}`} onClick={() => toggleUnit(c.lineId, 'piece')}>{unitLabel(c.product, 'piece')}</button>
                          {hasPackUnit(c.product) && <button className={`utog${c.unit === 'pack' ? ' on' : ''}`} onClick={() => toggleUnit(c.lineId, 'pack')}>{unitLabel(c.product, 'pack')}</button>}
                          {hasBulkUnit(c.product) && <button className={`utog${c.unit === 'box' ? ' on' : ''}`} onClick={() => toggleUnit(c.lineId, 'box')}>{unitLabel(c.product, 'box')}</button>}
                        </>
                      )}
                    </div>
                    )}
                  </div>
                  <div className="cprice">
                    <input type="number" min="0" value={(c.kind === 'pack' ? c.flatPrice : c.sellPrice) ?? ''} placeholder={c.kind === 'pack' ? 'pack price' : 'price'}
                      onChange={e => setPrice(c.lineId, e.target.value)} onWheel={e => e.currentTarget.blur()} />
                    <div className="cmeta mono" style={{ marginTop: 3 }}>{fmtKsh(line)}</div>
                  </div>
                  <button className="cx" onClick={() => removeLine(c.lineId)} aria-label="Remove">×</button>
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

      {moveOpen && (
        <div className="ops-overlay" onClick={() => setMoveOpen(false)}>
          <div className="ops-modal" onClick={e => e.stopPropagation()}>
            <div className="mh"><h3>Move stock between stores</h3><button className="x" onClick={() => setMoveOpen(false)}>×</button></div>
            <div className="mb">
              <div className="ops-field">
                <label>Product</label>
                {mvProd ? (
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                    <div style={{ fontWeight: 650, flex: 1, minWidth: 0 }}>{mvProd.product_name}</div>
                    <button className="ops-btn" onClick={() => { setMvPid(''); setMvSearch(''); }}>Change</button>
                  </div>
                ) : (
                  <>
                    <input className="ops-input" autoFocus placeholder="Search or scan a product…" value={mvSearch}
                      onChange={e => setMvSearch(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter' && mvMatches[0]) { setMvPid(mvMatches[0].product_id); setMvSearch(''); } }} />
                    {mvSearch.trim() && (
                      <div style={{ maxHeight: 210, overflowY: 'auto', border: '1px solid var(--line)', borderRadius: 8, marginTop: 6 }}>
                        {mvMatches.length === 0 ? <div className="ops-empty" style={{ padding: 10 }}>No product matches.</div> :
                          mvMatches.map(p => (
                            <button key={p.product_id} onClick={() => { setMvPid(p.product_id); setMvSearch(''); }}
                              style={{ display: 'block', width: '100%', textAlign: 'left', border: 0, borderBottom: '1px solid var(--line-2)', background: 'none', padding: '9px 11px', cursor: 'pointer', font: 'inherit' }}>
                              <span style={{ fontWeight: 600 }}>{p.product_name}</span>
                              {p.stock_keeping_unit ? <span style={{ color: 'var(--ink-3)', fontSize: 12 }}> · {p.stock_keeping_unit}</span> : null}
                            </button>
                          ))}
                      </div>
                    )}
                  </>
                )}
              </div>
              {mvProd && (
                <>
                  <div className="ops-grid-2">
                    <div className="ops-field"><label>From</label><div style={{ fontWeight: 600 }}>{locations.find(l => l.location_id === mvFrom)?.location_name ?? '—'}</div></div>
                    <div className="ops-field"><label>To location</label>
                      <select value={mvTo} onChange={e => setMvTo(Number(e.target.value))}>
                        {locations.filter(l => l.location_id !== mvFrom).map(l => <option key={l.location_id} value={l.location_id}>{l.location_name}</option>)}
                      </select>
                    </div>
                  </div>
                  {(hasPackUnit(mvProd) || hasBulkUnit(mvProd)) && (
                    <div className="ops-field"><label>Move in</label>
                      <div className="ops-seg">
                        <button className={mvUnit === 'piece' ? 'on' : ''} onClick={() => setMvUnit('piece')}>{unitLabel(mvProd, 'piece')}</button>
                        {hasPackUnit(mvProd) && <button className={mvUnit === 'pack' ? 'on' : ''} onClick={() => setMvUnit('pack')}>{unitLabel(mvProd, 'pack')}</button>}
                        {hasBulkUnit(mvProd) && <button className={mvUnit === 'box' ? 'on' : ''} onClick={() => setMvUnit('box')}>{unitLabel(mvProd, 'box')}</button>}
                      </div>
                    </div>
                  )}
                  <div className="ops-field"><label>Quantity ({unitLabel(mvProd, mvUnit).toLowerCase()}s) · {mvAvailUnit} available at {locations.find(l => l.location_id === mvFrom)?.location_name ?? 'source'}</label>
                    <input type="number" min="1" value={mvQty} onChange={e => setMvQty(e.target.value)} onWheel={e => e.currentTarget.blur()} />
                    {mvPer > 1 && <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 4 }}>= {(parseInt(mvQty) || 0) * mvPer} pieces</div>}
                  </div>
                </>
              )}
            </div>
            <div className="mf">
              <button className="ops-btn" style={{ flex: 1, justifyContent: 'center' }} onClick={() => setMoveOpen(false)}>Cancel</button>
              <button className="ops-btn primary" style={{ flex: 1, justifyContent: 'center' }} disabled={mvBusy || !mvProd} onClick={doMove}>{mvBusy ? 'Moving…' : 'Move stock'}</button>
            </div>
          </div>
        </div>
      )}

      {scanOpen && <OpsScanner onScan={code => resolveScan(code)} onClose={() => setScanOpen(false)} />}

      {boxPick && (
        <div className="ops-overlay" onClick={() => setBoxPick(null)}>
          <div className="ops-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 460 }}>
            <div className="mh"><h3>Box #{boxPick.boxId} — what to sell</h3><button className="x" onClick={() => setBoxPick(null)}>×</button></div>
            <div className="mb">
              <p style={{ fontSize: 13, color: 'var(--ink-2)', marginBottom: 10 }}>This box holds several products. Enter how many pieces of each to sell.</p>
              {boxPick.items.map(it => {
                const p = products.find(x => x.product_id === it.product_id);
                return (
                  <div key={it.product_id} style={{ display: 'grid', gridTemplateColumns: '1fr 70px', gap: 10, alignItems: 'center', marginBottom: 8 }}>
                    <div><div style={{ fontWeight: 600, fontSize: 13 }}>{p?.product_name ?? `#${it.product_id}`}</div><div style={{ fontSize: 12, color: 'var(--ink-3)' }}>{it.pcs} in box</div></div>
                    <input type="number" min="0" max={it.pcs} value={pickQty[it.product_id] ?? ''} placeholder="0" onWheel={e => e.currentTarget.blur()}
                      onChange={e => setPickQty(q => ({ ...q, [it.product_id]: e.target.value }))}
                      style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '8px', fontFamily: 'inherit', textAlign: 'center' }} />
                  </div>
                );
              })}
            </div>
            <div className="mf">
              <button className="ops-btn" style={{ flex: 1, justifyContent: 'center' }} onClick={() => setBoxPick(null)}>Cancel</button>
              <button className="ops-btn primary" style={{ flex: 1, justifyContent: 'center' }} onClick={confirmBoxPick}>Add to sale</button>
            </div>
          </div>
        </div>
      )}

      {toast && <div className={`ops-toast ${toast.ok ? 'ok' : 'err'}`}>{toast.msg}</div>}
    </>
  );
}
