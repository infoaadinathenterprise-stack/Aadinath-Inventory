'use client';

import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import JsBarcode from 'jsbarcode';
import { supabase } from '@/lib/supabase';
import { useProducts } from '@/lib/hooks/useProducts';
import { stockTxn, voidBox } from '@/lib/stockActions';
import { buildAddOps } from '@/lib/stockAdjust';
import type { Product } from '@/lib/types';

interface Box { box_id: number; product_id: number; location_id: number | null; pcs: number; status: string; created_at: string }

function Barcode({ value }: { value: string }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (ref.current && value) {
      try { JsBarcode(ref.current, value, { format: 'CODE128', displayValue: true, height: 42, margin: 0, width: 1.5, fontSize: 13 }); } catch { /* ignore */ }
    }
  }, [value]);
  return <svg ref={ref} />;
}

const TAG: Record<string, string> = { sealed: 'teal', open: 'amber', sold: 'gray', void: 'red' };

export default function Boxes() {
  const { products, locations, stockByLoc, refresh } = useProducts();
  const [search, setSearch] = useState('');
  const [sel, setSel] = useState<Product | null>(null);
  const [boxes, setBoxes] = useState<Box[]>([]);
  const [loadingBoxes, setLoadingBoxes] = useState(false);
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null);
  const tt = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback((msg: string, ok: boolean) => { setToast({ msg, ok }); if (tt.current) clearTimeout(tt.current); tt.current = setTimeout(() => setToast(null), 2800); }, []);

  const [locId, setLocId] = useState(0);
  const [pcs, setPcs] = useState('');
  const [count, setCount] = useState('1');
  const [addStock, setAddStock] = useState(true);
  const [saving, setSaving] = useState(false);
  const [voidId, setVoidId] = useState<number | null>(null);
  const [printIds, setPrintIds] = useState<number[]>([]);

  const loadBoxes = useCallback(async (pid: number) => {
    setLoadingBoxes(true);
    const { data } = await supabase.from('product_boxes').select('box_id, product_id, location_id, pcs, status, created_at').eq('product_id', pid).order('box_id', { ascending: false });
    setBoxes((data ?? []) as Box[]); setLoadingBoxes(false);
  }, []);
  useEffect(() => { if (sel) loadBoxes(sel.product_id); else setBoxes([]); }, [sel, loadBoxes]);
  useEffect(() => { if (!locId && locations.length) setLocId(locations[0].location_id); }, [locations, locId]);

  const results = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [] as Product[];
    return products.filter(p => p.active_status !== false && (p.product_name.toLowerCase().includes(q) || (p.stock_keeping_unit ?? '').toLowerCase().includes(q))).slice(0, 12);
  }, [products, search]);

  const live = boxes.filter(b => b.status === 'sealed' || b.status === 'open');
  const locName = (id: number | null) => id == null ? '—' : (locations.find(l => l.location_id === id)?.location_name ?? `Loc ${id}`);

  // loose pieces available to label at a location = stock − pieces already in live boxes there
  const looseAt = (lId: number) => {
    if (!sel) return 0;
    const stock = stockByLoc[lId]?.[sel.product_id] ?? 0;
    const inBoxes = live.filter(b => b.location_id === lId).reduce((s, b) => s + b.pcs, 0);
    return stock - inBoxes;
  };

  async function createBoxes() {
    if (!sel) return;
    const pc = parseInt(pcs) || 0, n = parseInt(count) || 0;
    if (pc <= 0) { show('Enter pieces per box', false); return; }
    if (n <= 0) { show('How many boxes?', false); return; }
    if (!addStock && pc * n > looseAt(locId)) { show(`Only ${looseAt(locId)} loose pieces to label here — tick "add to stock" for new goods`, false); return; }
    setSaving(true);
    try {
      const rows = Array.from({ length: n }, () => ({ product_id: sel.product_id, location_id: locId, pcs: pc, status: 'sealed' }));
      const { data, error } = await supabase.from('product_boxes').insert(rows).select('box_id');
      if (error) throw error;
      const ids = (data ?? []).map((r: { box_id: number }) => r.box_id);
      if (addStock) await stockTxn(buildAddOps(sel, locId, pc * n, `Received ${n}×${pc}-pc box${n === 1 ? '' : 'es'}`));
      show(`Created ${n} box${n === 1 ? '' : 'es'} of ${pc} — print the stickers below`, true);
      setPrintIds(ids); setPcs(''); setCount('1');
      loadBoxes(sel.product_id); refresh();
    } catch (e) { show(e instanceof Error ? e.message : 'Could not create boxes', false); }
    finally { setSaving(false); }
  }

  async function doVoid(boxId: number) {
    try { await voidBox(boxId); setVoidId(null); show(`Box #${boxId} voided`, true); if (sel) loadBoxes(sel.product_id); refresh(); }
    catch (e) { show(e instanceof Error ? e.message : 'Could not void', false); }
  }

  const toPrint = boxes.filter(b => printIds.includes(b.box_id));

  return (
    <>
      {/* picker */}
      <div className="print-hide">
        <div className="ops-pagehead"><div><h2 style={{ fontSize: 17 }}>Boxes</h2><p>Create, label, view and void barcoded boxes · a box&rsquo;s pieces are part of the product&rsquo;s stock</p></div></div>
        <div className="ops-search"><input className="ops-input" placeholder="Find a product to manage its boxes…" value={search} onChange={e => { setSearch(e.target.value); }} /></div>
        {!sel && search && (
          <div className="ops-card">
            {results.length === 0 ? <div className="ops-empty">No match.</div> : results.map(p => (
              <div className="ops-row" key={p.product_id} style={{ cursor: 'pointer' }} onClick={() => { setSel(p); setSearch(''); setPrintIds([]); }}>
                <div style={{ flex: 1 }}><div className="nm">{p.product_name}</div><div className="mt">{[p.brand, p.model, p.stock_keeping_unit].filter(Boolean).join(' · ')}</div></div>
                <span style={{ color: 'var(--ink-3)' }}>›</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {sel && (
        <>
          <div className="ops-card print-hide" style={{ marginBottom: 14 }}>
            <div className="ch"><h3>{sel.product_name}</h3><button className="link" onClick={() => { setSel(null); setPrintIds([]); }}>change product</button></div>
            <div style={{ padding: '12px 16px' }}>
              <label className="ops-lbl">Create boxes</label>
              <div className="ops-grid-2">
                <div className="ops-field"><label>Location</label><select value={locId} onChange={e => setLocId(Number(e.target.value))}>{locations.map(l => <option key={l.location_id} value={l.location_id}>{l.location_name}</option>)}</select></div>
                <div className="ops-field"><label>Pieces per box</label><input type="number" min="1" value={pcs} onChange={e => setPcs(e.target.value)} onWheel={e => e.currentTarget.blur()} placeholder="e.g. 20" /></div>
              </div>
              <div className="ops-grid-2">
                <div className="ops-field"><label>How many boxes</label><input type="number" min="1" value={count} onChange={e => setCount(e.target.value)} onWheel={e => e.currentTarget.blur()} /></div>
                <div className="ops-field"><label>&nbsp;</label>
                  <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, cursor: 'pointer', padding: '8px 0' }}>
                    <input type="checkbox" checked={addStock} onChange={e => setAddStock(e.target.checked)} /> Add these pieces to stock (new goods)
                  </label>
                </div>
              </div>
              <div style={{ fontSize: 12, color: 'var(--ink-3)', marginBottom: 8 }}>{addStock ? `Adds ${(parseInt(pcs) || 0) * (parseInt(count) || 0)} pcs to ${locName(locId)}.` : `Labels existing stock — ${looseAt(locId)} loose pcs available at ${locName(locId)}.`}</div>
              <button className="ops-btn primary" disabled={saving} onClick={createBoxes}>{saving ? 'Creating…' : '+ Create boxes'}</button>
            </div>
          </div>

          <div className="ops-pagehead print-hide">
            <div><h3 style={{ fontSize: 15 }}>{live.length} active box{live.length === 1 ? '' : 'es'}</h3></div>
            {live.length > 0 && <button className="ops-btn" onClick={() => { setPrintIds(live.map(b => b.box_id)); setTimeout(() => window.print(), 80); }}>Print all stickers</button>}
          </div>

          <div className="ops-tablewrap print-hide">
            {loadingBoxes ? <div className="ops-spin" /> : boxes.length === 0 ? <div className="ops-empty">No boxes yet for this product.</div> : (
              <table className="ops-table">
                <thead><tr><th>Box</th><th>Location</th><th className="num">Pieces left</th><th>Status</th><th></th></tr></thead>
                <tbody>
                  {boxes.map(b => (
                    <tr key={b.box_id}>
                      <td className="mono">BX{b.box_id}</td>
                      <td>{locName(b.location_id)}</td>
                      <td className="num mono" style={{ fontWeight: 700 }}>{b.pcs}</td>
                      <td><span className={`ops-tag ${TAG[b.status] ?? 'gray'}`}>{b.status}</span></td>
                      <td className="num">
                        {(b.status === 'sealed' || b.status === 'open') && (
                          voidId === b.box_id ? (
                            <span style={{ display: 'inline-flex', gap: 6 }}>
                              <button className="ops-mini no" onClick={() => doVoid(b.box_id)}>Void</button>
                              <button className="link" onClick={() => setVoidId(null)}>Cancel</button>
                            </span>
                          ) : <button className="link" onClick={() => setVoidId(b.box_id)}>void</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* printable box stickers */}
          {toPrint.length > 0 && (
            <div className="label-page">
              {toPrint.map(b => (
                <div className="label" key={b.box_id}>
                  <Barcode value={`BX${b.box_id}`} />
                  <span className="label-name">{sel.product_name}</span>
                  <span className="label-price">{b.pcs} pcs · BX{b.box_id}</span>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {toast && <div className={`ops-toast ${toast.ok ? 'ok' : 'err'}`}>{toast.msg}</div>}
    </>
  );
}
