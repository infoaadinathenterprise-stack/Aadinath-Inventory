'use client';

import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import JsBarcode from 'jsbarcode';
import { supabase } from '@/lib/supabase';
import { useProducts } from '@/lib/hooks/useProducts';
import { stockTxn, voidBox } from '@/lib/stockActions';
import { buildAddOps } from '@/lib/stockAdjust';
import { LABEL_PRESETS, buildLabelJobs, queuePrintJob, waitForPrintJob, loadPrinterSettings } from '@/lib/wifiPrint';
import { savedUnitCaption } from '@/lib/savedBoxes';
import type { Product } from '@/lib/types';
import ScanButton from '../../components/ScanButton';

interface Box { box_id: number; location_id: number | null; status: string; created_at: string; kind?: string; unit_price?: number | null }
interface Item { id: number; box_id: number; product_id: number; pcs: number }
interface Row { key: number; productId: number | ''; pcs: string }

function Barcode({ value, pcs }: { value: string; pcs: number }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => { if (ref.current) { try { JsBarcode(ref.current, value, { format: 'CODE128', displayValue: true, height: 42, margin: 0, width: 1.5, fontSize: 13 }); } catch { /* ignore */ } } }, [value]);
  return <svg ref={ref} data-pcs={pcs} />;
}

export default function Boxes() {
  const { products, locations, stockByLoc, refresh } = useProducts();
  const [boxes, setBoxes] = useState<Box[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null);
  const tt = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback((msg: string, ok: boolean) => { setToast({ msg, ok }); if (tt.current) clearTimeout(tt.current); tt.current = setTimeout(() => setToast(null), 2800); }, []);

  const [locId, setLocId] = useState(0);
  const [rows, setRows] = useState<Row[]>([{ key: 1, productId: '', pcs: '' }]);
  const [addStock, setAddStock] = useState(true);
  const [saving, setSaving] = useState(false);
  const [voidId, setVoidId] = useState<number | null>(null);
  const [printIds, setPrintIds] = useState<number[]>([]);
  const nextKey = useRef(2);

  const load = useCallback(async () => {
    const [b, it] = await Promise.all([
      supabase.from('product_boxes').select('box_id, location_id, status, created_at, kind, unit_price').in('status', ['sealed', 'open']).order('box_id', { ascending: false }).limit(500),
      supabase.from('box_items').select('id, box_id, product_id, pcs'),
    ]);
    setBoxes((b.data ?? []) as Box[]);
    setItems((it.data ?? []) as Item[]);
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (!locId && locations.length) setLocId(locations[0].location_id); }, [locations, locId]);

  const prodName = (id: number) => products.find(p => p.product_id === id)?.product_name ?? `#${id}`;
  const locName = (id: number | null) => id == null ? '—' : (locations.find(l => l.location_id === id)?.location_name ?? `Loc ${id}`);
  const itemsByBox = useMemo(() => { const m: Record<number, Item[]> = {}; for (const it of items) (m[it.box_id] ??= []).push(it); return m; }, [items]);

  // Label printer, for sending a box/pack sticker straight to the thermal printer.
  const [printer, setPrinter] = useState({ ip: '', port: '9100', preset: '40x30' });
  const [printingId, setPrintingId] = useState<number | null>(null);
  useEffect(() => { loadPrinterSettings().then(s => setPrinter(p => ({ ...p, ip: s.printerIp, port: s.printerPort }))); }, []);

  // Print a box/pack sticker to the label printer, captioned with its kind + total
  // pieces + BX id so same-product packs of different sizes can be told apart.
  async function printBox(b: Box) {
    const its = itemsByBox[b.box_id] ?? [];
    const tot = its.reduce((s, it) => s + it.pcs, 0);
    const kind = b.kind === 'pack' ? 'pack' : 'box';
    const name = its.length === 1 ? prodName(its[0].product_id) : `${its.length} products`;
    const product = { product_name: name, stock_keeping_unit: null } as Product;
    const cap = savedUnitCaption(kind, tot, b.box_id);
    setPrintingId(b.box_id);
    try {
      const pr = LABEL_PRESETS.find(p => p.key === printer.preset) ?? LABEL_PRESETS[0];
      const jobs = await buildLabelJobs([{ product, copies: 1, barcodeValue: `BX${b.box_id}`, caption: cap }], pr.widthMm, pr.heightMm);
      const jobId = await queuePrintJob(jobs, printer.ip, parseInt(printer.port) || 9100);
      const res = await waitForPrintJob(jobId);
      if (res?.status === 'done') show(`Printed ${cap} ✓`, true);
      else if (res?.status === 'failed') show(`Printer error: ${res.message ?? 'failed'}`, false);
      else show('Queued — the printer PC has not reported back yet', false);
    } catch (e) { show(e instanceof Error ? e.message : 'Could not print', false); }
    finally { setPrintingId(null); }
  }

  // loose pieces available to label for a product at a location (stock minus what's already in active boxes there)
  const looseAt = (productId: number, lId: number) => {
    const stock = stockByLoc[lId]?.[productId] ?? 0;
    const inBoxes = items.filter(it => it.product_id === productId && boxes.find(b => b.box_id === it.box_id)?.location_id === lId).reduce((s, it) => s + it.pcs, 0);
    return stock - inBoxes;
  };

  function setRow(key: number, patch: Partial<Row>) { setRows(rs => rs.map(r => r.key === key ? { ...r, ...patch } : r)); }
  function addRow() { setRows(rs => [...rs, { key: nextKey.current++, productId: '', pcs: '' }]); }
  function rmRow(key: number) { setRows(rs => rs.length === 1 ? rs : rs.filter(r => r.key !== key)); }

  const validRows = rows.filter(r => r.productId !== '' && (parseInt(r.pcs) || 0) > 0);
  const totalPcs = validRows.reduce((s, r) => s + (parseInt(r.pcs) || 0), 0);

  async function createBox() {
    if (validRows.length === 0) { show('Add at least one product with a quantity', false); return; }
    if (!addStock) {
      for (const r of validRows) { const avail = looseAt(Number(r.productId), locId); if ((parseInt(r.pcs) || 0) > avail) { show(`Only ${avail} loose ${prodName(Number(r.productId))} to label here — tick "add to stock" for new goods`, false); return; } }
    }
    setSaving(true);
    try {
      // product_boxes keeps legacy NOT-NULL product_id/pcs; set them from the box as a whole.
      const { data: box, error: be } = await supabase.from('product_boxes')
        .insert({ location_id: locId, status: 'sealed', product_id: Number(validRows[0].productId), pcs: totalPcs })
        .select('box_id').single();
      if (be || !box) throw be ?? new Error('Could not create the box');
      const boxId = (box as { box_id: number }).box_id;
      const { error: ie } = await supabase.from('box_items').insert(validRows.map(r => ({ box_id: boxId, product_id: Number(r.productId), pcs: parseInt(r.pcs) || 0 })));
      if (ie) throw ie;
      if (addStock) {
        const ops = validRows.flatMap(r => { const p = products.find(x => x.product_id === Number(r.productId)); return p ? buildAddOps(p, locId, parseInt(r.pcs) || 0, `Boxed into BX${boxId}`) : []; });
        if (ops.length) await stockTxn(ops);
      }
      show(`Box #${boxId} created · ${validRows.length} product${validRows.length === 1 ? '' : 's'} · ${totalPcs} pcs`, true);
      setPrintIds([boxId]); setRows([{ key: nextKey.current++, productId: '', pcs: '' }]);
      load(); refresh();
    } catch (e) { show(e instanceof Error ? e.message : 'Could not create box', false); }
    finally { setSaving(false); }
  }

  async function doVoid(boxId: number) {
    try { await voidBox(boxId); setVoidId(null); show(`Box #${boxId} voided`, true); load(); refresh(); }
    catch (e) { show(e instanceof Error ? e.message : 'Could not void', false); }
  }

  const q = search.trim().toLowerCase();
  const visibleBoxes = boxes.filter(b => {
    if (!q) return true;
    if (`bx${b.box_id}`.includes(q) || String(b.box_id) === q) return true;
    return (itemsByBox[b.box_id] ?? []).some(it => prodName(it.product_id).toLowerCase().includes(q));
  });
  const toPrint = boxes.filter(b => printIds.includes(b.box_id));

  return (
    <>
      {/* Create box */}
      <div className="ops-card print-hide" style={{ marginBottom: 16 }}>
        <div className="ch"><h3>Create a box</h3></div>
        <div style={{ padding: '12px 16px' }}>
          <div className="ops-field"><label>Location</label><select value={locId} onChange={e => setLocId(Number(e.target.value))}>{locations.map(l => <option key={l.location_id} value={l.location_id}>{l.location_name}</option>)}</select></div>
          <label className="ops-lbl">What&rsquo;s in the box <span style={{ fontWeight: 400, color: 'var(--ink-3)' }}>(add each product and how many pieces)</span></label>
          {rows.map(r => (
            <div key={r.key} className="ops-boxrow">
              <select className="ops-boxrow-prod" value={r.productId} onChange={e => setRow(r.key, { productId: e.target.value === '' ? '' : Number(e.target.value) })}
                style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '8px 10px', fontFamily: 'inherit', fontSize: 13, background: 'var(--surface-2)' }}>
                <option value="">Select product…</option>
                {products.filter(p => p.active_status !== false).map(p => <option key={p.product_id} value={p.product_id}>{p.product_name}</option>)}
              </select>
              <input className="ops-boxrow-pcs" type="number" min="1" value={r.pcs} onChange={e => setRow(r.key, { pcs: e.target.value })} onWheel={e => e.currentTarget.blur()} placeholder="pcs" style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '8px', fontFamily: 'inherit', textAlign: 'center' }} />
              <button className="cx" onClick={() => rmRow(r.key)} aria-label="Remove">×</button>
            </div>
          ))}
          <button className="ops-btn" onClick={addRow} style={{ marginTop: 2 }}>+ Add product</button>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, cursor: 'pointer', margin: '12px 0 8px' }}>
            <input type="checkbox" checked={addStock} onChange={e => setAddStock(e.target.checked)} /> Add these pieces to stock (new goods arriving)
          </label>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
            <span style={{ fontSize: 13, color: 'var(--ink-2)', fontWeight: 600 }}>Box total: {totalPcs} pcs</span>
            <button className="ops-btn primary" disabled={saving || validRows.length === 0} onClick={createBox}>{saving ? 'Creating…' : 'Create box'}</button>
          </div>
        </div>
      </div>

      {/* Active boxes */}
      <div className="ops-pagehead print-hide">
        <div><h2 style={{ fontSize: 17 }}>Active boxes &amp; packs</h2><p>{boxes.length} sealed/open · packs sell at their pack price, boxes at the piece price</p></div>
        {boxes.length > 0 && <button className="ops-btn" onClick={() => { setPrintIds(boxes.map(b => b.box_id)); setTimeout(() => window.print(), 80); }}>Print all stickers</button>}
      </div>
      <div className="ops-search print-hide"><input className="ops-input" autoFocus placeholder="Search or scan — box number or product…" value={search} onChange={e => setSearch(e.target.value)} /><ScanButton onScan={setSearch} /></div>

      <div className="print-hide">
        {loading ? <div className="ops-spin" /> : visibleBoxes.length === 0 ? <div className="ops-card"><div className="ops-empty">No active boxes.</div></div> : (
          <div style={{ display: 'grid', gap: 10 }}>
            {visibleBoxes.map(b => {
              const its = itemsByBox[b.box_id] ?? [];
              const tot = its.reduce((s, it) => s + it.pcs, 0);
              return (
                <div className="ops-card" key={b.box_id} style={{ padding: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 6 }}>
                        <span className="ops-tag teal mono">BX{b.box_id}</span>
                        <span className={`ops-tag ${b.kind === 'pack' ? 'amber' : 'gray'}`}>{b.kind === 'pack' ? 'Pack' : 'Box'}</span>
                        <span className={`ops-tag ${b.status === 'open' ? 'amber' : 'gray'}`}>{b.status}</span>
                        <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>{locName(b.location_id)} · {tot} pcs{b.kind === 'pack' && b.unit_price != null ? ` · Ksh ${Math.round(b.unit_price).toLocaleString('en-KE')}/pack` : ''}</span>
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                        {its.map(it => <div key={it.id} style={{ fontSize: 13 }}><b className="mono">{it.pcs}</b> × {prodName(it.product_id)}</div>)}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <button className="link" disabled={printingId != null} onClick={() => printBox(b)}>{printingId === b.box_id ? 'printing…' : 'print'}</button>
                      {voidId === b.box_id ? (
                        <>
                          <button className="ops-mini no" onClick={() => doVoid(b.box_id)}>Void</button>
                          <button className="link" onClick={() => setVoidId(null)}>cancel</button>
                        </>
                      ) : <button className="link" onClick={() => setVoidId(b.box_id)}>void</button>}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* printable box stickers */}
      {toPrint.length > 0 && (
        <div className="label-page">
          {toPrint.map(b => {
            const its = itemsByBox[b.box_id] ?? [];
            const tot = its.reduce((s, it) => s + it.pcs, 0);
            return (
              <div className="label" key={b.box_id}>
                <Barcode value={`BX${b.box_id}`} pcs={tot} />
                <span className="label-name">{its.length === 1 ? prodName(its[0].product_id) : `${its.length} products`}</span>
                <span className="label-price">{b.kind === 'pack' ? 'Pack' : 'Box'} · {tot} pcs · BX{b.box_id}</span>
              </div>
            );
          })}
        </div>
      )}

      {toast && <div className={`ops-toast ${toast.ok ? 'ok' : 'err'}`}>{toast.msg}</div>}
    </>
  );
}
