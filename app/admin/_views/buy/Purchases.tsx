'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import { useProducts } from '@/lib/hooks/useProducts';
import { stockTxn, type StockOp } from '@/lib/stockActions';
import { uploadReceipt, receiptLink } from '@/lib/deliveryReceipt';
import { DEFAULT_COMPANY_ID } from '@/lib/types';

import { localDay } from '@/lib/day';
const fmtKsh = (n: number | null | undefined) => n == null ? '—' : 'Ksh ' + Math.round(n).toLocaleString('en-KE');
const todayISO = () => localDay();

interface PurchaseRow { purchase_id: number; supplier_id: number | null; purchase_date: string | null; total_amount: number | null; status: string; notes: string | null; transporter_id: number | null; delivery_charge: number | null; bill_image_url: string | null; transporter_bill_id: number | null }
interface PItem { id: number; purchase_id: number; product_id: number; quantity: number; unit_price: number | null; total_price: number | null; location_id: number | null; discount_pct: number | null; tax_inclusive: boolean | null }
interface BillRow { bill_id: number; transporter_id: number | null; total_charge: number | null; bill_image_url: string | null; bill_date: string | null }
interface Line { key: number; productId: number | ''; qty: string; price: string; disc: string }

// median unit cost across all recorded purchases, per product
function computeMedians(items: PItem[]): Record<number, number> {
  const byProd: Record<number, number[]> = {};
  for (const it of items) {
    if (it.unit_price == null || it.unit_price <= 0) continue;
    (byProd[it.product_id] ??= []).push(it.unit_price);
  }
  const out: Record<number, number> = {};
  for (const [pid, arr] of Object.entries(byProd)) {
    arr.sort((a, b) => a - b);
    const mid = Math.floor(arr.length / 2);
    out[Number(pid)] = arr.length % 2 ? arr[mid] : (arr[mid - 1] + arr[mid]) / 2;
  }
  return out;
}
const OVERPAY_FACTOR = 1.15; // 15% above the median flags as overpay

export default function Purchases() {
  const { products, locations, refresh } = useProducts();
  const [purchases, setPurchases] = useState<PurchaseRow[]>([]);
  const [allItems, setAllItems] = useState<PItem[]>([]);
  const [suppliers, setSuppliers] = useState<{ id: number; name: string }[]>([]);
  const [transporters, setTransporters] = useState<{ id: number; name: string }[]>([]);
  const [bills, setBills] = useState<BillRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<number | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null);
  const tt = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback((msg: string, ok: boolean) => { setToast({ msg, ok }); if (tt.current) clearTimeout(tt.current); tt.current = setTimeout(() => setToast(null), 2800); }, []);

  // form
  const [supplierId, setSupplierId] = useState<number | ''>('');
  const [date, setDate] = useState(todayISO());
  const [locId, setLocId] = useState(0);
  const [transporterId, setTransporterId] = useState<number | ''>('');
  const [deliveryCharge, setDeliveryCharge] = useState('');
  const [vatIncl, setVatIncl] = useState(true);
  const [billFile, setBillFile] = useState<File | null>(null);
  // Shared transporter bill: '' = one-off (use deliveryCharge), 'new' = create a
  // new bill, number = attach to that existing bill. transBillFile = its photo.
  const [billSel, setBillSel] = useState<'' | 'new' | number>('');
  const [billTotal, setBillTotal] = useState('');
  const [transBillFile, setTransBillFile] = useState<File | null>(null);
  const [billUrl, setBillUrl] = useState<string | null>(null);
  const [lines, setLines] = useState<Line[]>([{ key: 1, productId: '', qty: '1', price: '', disc: '' }]);
  const [saving, setSaving] = useState(false);
  const nextKey = useRef(2);

  const load = useCallback(async () => {
    const [p, s, tr, tb] = await Promise.all([
      supabase.from('purchases').select('purchase_id, supplier_id, purchase_date, total_amount, status, notes, transporter_id, delivery_charge, bill_image_url, transporter_bill_id').order('purchase_id', { ascending: false }).limit(100),
      supabase.from('suppliers').select('supplier_id, supplier_name').eq('active_status', true).order('supplier_name'),
      supabase.from('transporters').select('transporter_id, transporter_name').eq('active_status', true).order('transporter_name'),
      supabase.from('transporter_bills').select('bill_id, transporter_id, total_charge, bill_image_url, bill_date').order('bill_id', { ascending: false }).limit(200),
    ]);
    const purchaseRows = (p.data ?? []) as PurchaseRow[];
    setPurchases(purchaseRows);
    setSuppliers((s.data ?? []).map(r => ({ id: r.supplier_id, name: r.supplier_name })));
    setTransporters((tr.data ?? []).map(r => ({ id: r.transporter_id, name: r.transporter_name })));
    setBills((tb.data ?? []) as BillRow[]);
    // Load items for exactly the purchases shown (was a global .limit(2000), which
    // dropped some purchases' lines once the table grew past 2000 rows).
    const ids = purchaseRows.map(r => r.purchase_id);
    const it = ids.length
      ? await supabase.from('purchase_items').select('id, purchase_id, product_id, quantity, unit_price, total_price, location_id, discount_pct, tax_inclusive').in('purchase_id', ids)
      : { data: [] as PItem[] };
    setAllItems((it.data ?? []) as PItem[]);
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (!locId && locations.length) setLocId(locations[0].location_id); }, [locations, locId]);
  useEffect(() => {
    const row = detail == null ? null : purchases.find(p => p.purchase_id === detail);
    if (row?.bill_image_url) receiptLink(row.bill_image_url).then(setBillUrl); else setBillUrl(null);
  }, [detail, purchases]);

  const supName = (id: number | null) => suppliers.find(s => s.id === id)?.name ?? (id == null ? 'No supplier' : `#${id}`);
  const prodName = (id: number) => products.find(p => p.product_id === id)?.product_name ?? `#${id}`;
  const locName = (id: number | null) => id == null ? '—' : (locations.find(l => l.location_id === id)?.location_name ?? `Loc ${id}`);
  const trName = (id: number | null) => transporters.find(t => t.id === id)?.name ?? (id == null ? '—' : `#${id}`);
  const billById = (id: number | null) => id == null ? undefined : bills.find(b => b.bill_id === id);
  const countOnBill = (billId: number) => purchases.filter(p => p.transporter_bill_id === billId).length;
  const billsForTransporter = useMemo(() => transporterId === '' ? [] : bills.filter(b => b.transporter_id === transporterId), [bills, transporterId]);
  const lineNet = (l: Line) => { const q = parseInt(l.qty) || 0; const p = parseFloat(l.price) || 0; const d = parseFloat(l.disc) || 0; return q * p * (1 - Math.min(Math.max(d, 0), 100) / 100); };
  const subtotal = useMemo(() => lines.reduce((s, l) => s + lineNet(l), 0), [lines]);
  const delivery = parseFloat(deliveryCharge) || 0;
  const total = subtotal + delivery;
  const vatPortion = vatIncl ? total * 16 / 116 : 0;

  const medians = useMemo(() => computeMedians(allItems), [allItems]);
  const itemsByPurchase = useMemo(() => {
    const m: Record<number, PItem[]> = {};
    for (const it of allItems) (m[it.purchase_id] ??= []).push(it);
    return m;
  }, [allItems]);
  const isOverpay = useCallback((productId: number, unitPrice: number | null) =>
    unitPrice != null && medians[productId] != null && unitPrice > medians[productId] * OVERPAY_FACTOR, [medians]);

  function setLine(key: number, patch: Partial<Line>) { setLines(ls => ls.map(l => l.key === key ? { ...l, ...patch } : l)); }
  function addLine() { setLines(ls => [...ls, { key: nextKey.current++, productId: '', qty: '1', price: '', disc: '' }]); }
  function rmLine(key: number) { setLines(ls => ls.length === 1 ? ls : ls.filter(l => l.key !== key)); }
  function resetForm() { setSupplierId(''); setTransporterId(''); setDeliveryCharge(''); setVatIncl(true); setBillFile(null); setBillSel(''); setBillTotal(''); setTransBillFile(null); setDate(todayISO()); setLines([{ key: nextKey.current++, productId: '', qty: '1', price: '', disc: '' }]); }

  async function save() {
    const items = lines.filter(l => l.productId !== '' && (parseInt(l.qty) || 0) > 0);
    if (items.length === 0) { show('Add at least one item', false); return; }
    if (billSel === 'new' && transporterId === '') { show('Pick a transporter for the new bill', false); return; }
    setSaving(true);
    try {
      // Resolve the shared transporter bill (create new / link existing / none).
      let billId: number | null = null;
      let billTotalCharge = 0;
      let effTransporter: number | null = transporterId === '' ? null : transporterId;
      if (billSel === 'new') {
        const { data: bill, error: be } = await supabase.from('transporter_bills')
          .insert({ transporter_id: transporterId === '' ? null : transporterId, total_charge: parseFloat(billTotal) || null, bill_date: date })
          .select('bill_id, total_charge').single();
        if (be || !bill) throw be ?? new Error('Could not create transporter bill');
        billId = (bill as { bill_id: number }).bill_id;
        billTotalCharge = (bill as { total_charge: number | null }).total_charge ?? 0;
        if (transBillFile) { try { const path = await uploadReceipt(billId, transBillFile); await supabase.from('transporter_bills').update({ bill_image_url: path }).eq('bill_id', billId); } catch { /* photo optional */ } }
      } else if (typeof billSel === 'number') {
        billId = billSel;
        const b = billById(billId);
        billTotalCharge = b?.total_charge ?? 0;
        effTransporter = b?.transporter_id ?? effTransporter;
      }

      const { data: pur, error: pe } = await supabase.from('purchases').insert({
        supplier_id: supplierId === '' ? null : supplierId, purchase_date: date,
        total_amount: total, status: 'COMPLETED',
        transporter_id: effTransporter,
        transporter_bill_id: billId,
        delivery_charge: billId ? null : (delivery || null),
      }).select('purchase_id').single();
      if (pe || !pur) throw pe ?? new Error('Could not create purchase');
      const pid = (pur as { purchase_id: number }).purchase_id;

      await supabase.from('purchase_items').insert(items.map(l => ({
        purchase_id: pid, product_id: Number(l.productId), quantity: parseInt(l.qty) || 0,
        unit_price: parseFloat(l.price) || null, total_price: lineNet(l), location_id: locId,
        discount_pct: parseFloat(l.disc) || null, tax_inclusive: vatIncl,
      })));

      // Goods-in → stock (as pieces), and refresh each product's buying_price.
      const ops: StockOp[] = [];
      for (const l of items) {
        const prod = products.find(p => p.product_id === Number(l.productId));
        const ppb = prod?.pieces_per_box ?? 0;
        const qty = parseInt(l.qty) || 0;
        const pieces = (prod?.unit_type === 'box' && ppb > 0) ? qty * ppb : qty;
        ops.push({ product_id: Number(l.productId), location_id: locId, company_id: DEFAULT_COMPANY_ID, dq: pieces, db: 0, mov_type: 'PURCHASE_IN', mov_qty: pieces, mov_from: null, mov_to: locId, reason: `Purchase #${pid} · ${supName(supplierId === '' ? null : supplierId)} · received ${date}` });
        if (l.price) await supabase.from('products').update({ buying_price: parseFloat(l.price) }).eq('product_id', Number(l.productId));
      }
      if (ops.length) await stockTxn(ops);

      if (billFile) {
        try { const path = await uploadReceipt(pid, billFile); await supabase.from('purchases').update({ bill_image_url: path }).eq('purchase_id', pid); }
        catch (e) { show(e instanceof Error ? `Saved, but bill image failed: ${e.message}` : 'Saved, bill image failed', false); }
      }

      // Even-split the transporter charge across every purchase now on this bill;
      // the owner fine-tunes each share later in the bill view.
      if (billId) {
        const { data: list } = await supabase.from('purchases').select('purchase_id').eq('transporter_bill_id', billId);
        const n = (list ?? []).length || 1;
        const share = Math.round((billTotalCharge || 0) / n);
        await supabase.from('purchases').update({ delivery_charge: share }).eq('transporter_bill_id', billId);
      }

      show(`Purchase #${pid} recorded · ${fmtKsh(total)}`, true);
      setOpen(false); resetForm(); load(); refresh();
    } catch (e) { show(e instanceof Error ? e.message : 'Failed', false); setSaving(false); }
    finally { setSaving(false); }
  }

  // Delete a purchase: reverse the goods-in from stock (atomic), then remove the
  // purchase + its items. If the received goods have since been sold, the stock
  // reversal fails and nothing is deleted.
  async function removePurchase(pid: number) {
    setBusy(true);
    try {
      const its = itemsByPurchase[pid] ?? [];
      const ops: StockOp[] = its.map(it => {
        const prod = products.find(p => p.product_id === it.product_id);
        const ppb = prod?.pieces_per_box ?? 0;
        const pieces = (prod?.unit_type === 'box' && ppb > 0) ? it.quantity * ppb : it.quantity;
        const loc = it.location_id ?? locId;
        return { product_id: it.product_id, location_id: loc, company_id: DEFAULT_COMPANY_ID, dq: -pieces, db: 0, mov_type: 'ADJUSTMENT_OUT', mov_qty: pieces, mov_from: loc, mov_to: null, reason: `Reversed purchase #${pid} (deleted)` };
      });
      if (ops.length) await stockTxn(ops);
      await supabase.from('purchase_items').delete().eq('purchase_id', pid);
      await supabase.from('purchases').delete().eq('purchase_id', pid);
      show(`Purchase #${pid} deleted · stock reversed`, true);
      setDetail(null); setConfirmDel(false); load(); refresh();
    } catch (e) { show(e instanceof Error ? e.message : 'Could not delete — goods may already be sold', false); }
    finally { setBusy(false); }
  }

  const when = (iso: string | null) => iso ? new Date(iso + 'T00:00:00').toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
  const detailRow = detail == null ? null : purchases.find(p => p.purchase_id === detail);
  const detailItems = detail == null ? [] : (itemsByPurchase[detail] ?? []);

  return (
    <>
      <div className="ops-pagehead">
        <div><h2 style={{ fontSize: 17 }}>Purchases</h2><p>{purchases.length} recorded · goods received into stock</p></div>
        <button className="ops-btn primary" onClick={() => { resetForm(); setOpen(true); }}>+ Record purchase</button>
      </div>

      {loading ? <div className="ops-spin" /> : purchases.length === 0 ? (
        <div className="ops-card"><div className="ops-empty">No purchases yet. Record one to bring goods into stock.</div></div>
      ) : (
        <div className="ops-tablewrap">
          <table className="ops-table">
            <thead><tr><th>#</th><th>Supplier</th><th>Date</th><th className="num">Total</th><th>Items</th><th></th></tr></thead>
            <tbody>
              {purchases.map(p => {
                const its = itemsByPurchase[p.purchase_id] ?? [];
                const over = its.some(it => isOverpay(it.product_id, it.unit_price));
                return (
                  <tr key={p.purchase_id} onClick={() => { setDetail(p.purchase_id); setConfirmDel(false); }} style={{ cursor: 'pointer' }}>
                    <td className="mono">#{p.purchase_id}</td>
                    <td style={{ fontWeight: 600 }}>{supName(p.supplier_id)}</td>
                    <td>{when(p.purchase_date)}</td>
                    <td className="num mono" style={{ fontWeight: 700 }}>{fmtKsh(p.total_amount)}</td>
                    <td>{its.length}{over && <span className="ops-tag amber" style={{ marginLeft: 6 }}>overpay</span>}</td>
                    <td className="num" style={{ color: 'var(--ink-3)' }}>›</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Record purchase modal */}
      {open && (
        <div className="ops-overlay" onClick={() => setOpen(false)}>
          <div className="ops-modal" onClick={e => e.stopPropagation()}>
            <div className="mh"><h3>Record purchase</h3><button className="x" onClick={() => setOpen(false)}>×</button></div>
            <div className="mb">
              <div className="ops-grid-2">
                <div className="ops-field"><label>Supplier</label><select value={supplierId} onChange={e => setSupplierId(e.target.value === '' ? '' : Number(e.target.value))}><option value="">— none —</option>{suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
                <div className="ops-field"><label>Date received</label><input type="date" value={date} max={todayISO()} onChange={e => setDate(e.target.value)} /></div>
              </div>
              <div className="ops-field"><label>Goods received into</label><select value={locId} onChange={e => setLocId(Number(e.target.value))}>{locations.map(l => <option key={l.location_id} value={l.location_id}>{l.location_name}</option>)}</select></div>
              <div className="ops-grid-2">
                <div className="ops-field"><label>Transporter</label><select value={transporterId} onChange={e => { setTransporterId(e.target.value === '' ? '' : Number(e.target.value)); setBillSel(''); }}><option value="">— none —</option>{transporters.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
                {billSel === '' && <div className="ops-field"><label>Delivery charge</label><input type="number" min="0" value={deliveryCharge} onChange={e => setDeliveryCharge(e.target.value)} onWheel={e => e.currentTarget.blur()} placeholder="0" /></div>}
              </div>
              {transporterId !== '' && (
                <div className="ops-field"><label>Transporter bill <span style={{ fontWeight: 400, color: 'var(--ink-3)' }}>(share one bill across several purchases)</span></label>
                  <select value={String(billSel)} onChange={e => setBillSel(e.target.value === '' ? '' : e.target.value === 'new' ? 'new' : Number(e.target.value))}>
                    <option value="">One-off — this delivery only</option>
                    {billsForTransporter.map(b => <option key={b.bill_id} value={b.bill_id}>{when(b.bill_date)} · {fmtKsh(b.total_charge)} · {countOnBill(b.bill_id)} order{countOnBill(b.bill_id) === 1 ? '' : 's'}</option>)}
                    <option value="new">+ New shared bill</option>
                  </select>
                </div>
              )}
              {billSel === 'new' && (
                <div className="ops-grid-2">
                  <div className="ops-field"><label>Bill total (Ksh)</label><input type="number" min="0" value={billTotal} onChange={e => setBillTotal(e.target.value)} onWheel={e => e.currentTarget.blur()} placeholder="e.g. 10000" /></div>
                  <div className="ops-field"><label>Transporter bill photo {transBillFile && <span style={{ color: 'var(--teal)' }}>· {transBillFile.name}</span>}</label><input type="file" accept="image/*" onChange={e => setTransBillFile(e.target.files?.[0] ?? null)} style={{ fontSize: 13 }} /></div>
                </div>
              )}
              {typeof billSel === 'number' && (() => { const b = billById(billSel); const n = countOnBill(billSel) + 1; const share = b?.total_charge ? Math.round(b.total_charge / n) : 0; return (
                <div style={{ fontSize: 12, color: 'var(--ink-2)', margin: '-2px 0 8px' }}>Joins bill #{billSel} ({fmtKsh(b?.total_charge)}). Shares re-even to ≈ {fmtKsh(share)} each across {n} order{n === 1 ? '' : 's'}; fine-tune later in Transporter bills.</div>
              ); })()}
              <label className="ops-lbl">Items <span style={{ fontWeight: 400, color: 'var(--ink-3)' }}>(qty · unit price · discount %)</span></label>
              {lines.map(l => {
                const prod = products.find(p => p.product_id === Number(l.productId));
                const med = l.productId !== '' ? medians[Number(l.productId)] : undefined;
                const over = isOverpay(Number(l.productId), parseFloat(l.price) || null);
                return (
                  <div key={l.key} style={{ marginBottom: 7 }}>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 52px 78px 48px 28px', gap: 6, alignItems: 'center' }}>
                      <select value={l.productId} onChange={e => { const v = e.target.value === '' ? '' : Number(e.target.value); const pr = products.find(p => p.product_id === Number(v)); setLine(l.key, { productId: v, price: l.price || (pr?.buying_price != null ? String(pr.buying_price) : '') }); }}
                        style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '8px 10px', fontFamily: 'inherit', fontSize: 13, background: 'var(--surface-2)' }}>
                        <option value="">Select product…</option>
                        {products.filter(p => p.active_status !== false).map(p => <option key={p.product_id} value={p.product_id}>{p.product_name}</option>)}
                      </select>
                      <input type="number" min="1" value={l.qty} onChange={e => setLine(l.key, { qty: e.target.value })} onWheel={e => e.currentTarget.blur()} placeholder="qty" style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '8px 4px', fontFamily: 'inherit', textAlign: 'center' }} />
                      <input type="number" min="0" value={l.price} onChange={e => setLine(l.key, { price: e.target.value })} onWheel={e => e.currentTarget.blur()} placeholder={prod?.buying_price != null ? String(prod.buying_price) : 'price'} style={{ border: `1px solid ${over ? 'var(--amber)' : 'var(--line)'}`, borderRadius: 8, padding: '8px 4px', fontFamily: 'inherit', textAlign: 'right' }} />
                      <input type="number" min="0" max="100" value={l.disc} onChange={e => setLine(l.key, { disc: e.target.value })} onWheel={e => e.currentTarget.blur()} placeholder="%" title="discount %" style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '8px 4px', fontFamily: 'inherit', textAlign: 'center' }} />
                      <button className="cx" onClick={() => rmLine(l.key)} aria-label="Remove">×</button>
                    </div>
                    {over && <div style={{ fontSize: 11, color: 'var(--amber)', marginTop: 3 }}>⚠ above usual cost (median {fmtKsh(med)})</div>}
                  </div>
                );
              })}
              <button className="ops-btn" onClick={addLine} style={{ marginTop: 2 }}>+ Add item</button>
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, cursor: 'pointer', marginTop: 12 }}>
                <input type="checkbox" checked={vatIncl} onChange={e => setVatIncl(e.target.checked)} /> Prices include 16% VAT
              </label>
              <div className="ops-field" style={{ marginTop: 10 }}><label>Bill / invoice photo {billFile && <span style={{ color: 'var(--teal)' }}>· {billFile.name}</span>}</label>
                <input type="file" accept="image/*" onChange={e => setBillFile(e.target.files?.[0] ?? null)} style={{ fontSize: 13 }} /></div>
              <div style={{ marginTop: 10, borderTop: '1px solid var(--line-2)', paddingTop: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, color: 'var(--ink-2)' }}><span>Subtotal</span><span className="mono">{fmtKsh(subtotal)}</span></div>
                {delivery > 0 && <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, color: 'var(--ink-2)', marginTop: 3 }}><span>Delivery</span><span className="mono">{fmtKsh(delivery)}</span></div>}
                {vatIncl && <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--ink-3)', marginTop: 3 }}><span>incl. VAT (16%)</span><span className="mono">{fmtKsh(vatPortion)}</span></div>}
                <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 6, fontWeight: 800, fontSize: 16 }}><span>Total</span><span className="mono">{fmtKsh(total)}</span></div>
              </div>
            </div>
            <div className="mf">
              <button className="ops-btn" style={{ flex: 1, justifyContent: 'center' }} onClick={() => setOpen(false)}>Cancel</button>
              <button className="ops-btn primary" style={{ flex: 1, justifyContent: 'center' }} disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Record & add to stock'}</button>
            </div>
          </div>
        </div>
      )}

      {/* Purchase detail drawer */}
      {detailRow && (
        <div className="ops-overlay" onClick={() => { setDetail(null); setConfirmDel(false); }}>
          <div className="ops-modal" onClick={e => e.stopPropagation()}>
            <div className="mh"><h3>Purchase #{detailRow.purchase_id}</h3><button className="x" onClick={() => { setDetail(null); setConfirmDel(false); }}>×</button></div>
            <div className="mb">
              <div className="ops-grid-2" style={{ marginBottom: 12 }}>
                <div><div className="ops-lbl">Supplier</div><div style={{ fontWeight: 600 }}>{supName(detailRow.supplier_id)}</div></div>
                <div><div className="ops-lbl">Received</div><div>{when(detailRow.purchase_date)}</div></div>
                <div><div className="ops-lbl">Transporter</div><div>{trName(detailRow.transporter_id)}</div></div>
                <div><div className="ops-lbl">Delivery charge</div><div className="mono">{detailRow.delivery_charge ? fmtKsh(detailRow.delivery_charge) : '—'}</div></div>
              </div>
              <div className="ops-tablewrap">
                <table className="ops-table">
                  <thead><tr><th>Product</th><th>Into</th><th className="num">Qty</th><th className="num">Unit</th><th className="num">Total</th></tr></thead>
                  <tbody>
                    {detailItems.map(it => {
                      const over = isOverpay(it.product_id, it.unit_price);
                      return (
                        <tr key={it.id}>
                          <td style={{ fontWeight: 600 }}>{prodName(it.product_id)}</td>
                          <td style={{ color: 'var(--ink-3)' }}>{locName(it.location_id)}</td>
                          <td className="num mono">{it.quantity}</td>
                          <td className="num mono">{fmtKsh(it.unit_price)}{over && <span className="ops-tag amber" style={{ marginLeft: 4 }}>overpay</span>}</td>
                          <td className="num mono" style={{ fontWeight: 700 }}>{fmtKsh(it.total_price)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 12, fontWeight: 800, fontSize: 16 }}><span>Total</span><span className="mono">{fmtKsh(detailRow.total_amount)}</span></div>
              {detailRow.bill_image_url && <div style={{ marginTop: 12 }}>{billUrl ? <a href={billUrl} target="_blank" rel="noreferrer" className="ops-btn" style={{ textDecoration: 'none' }}>🧾 View bill photo</a> : <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>loading bill…</span>}</div>}
            </div>
            <div className="mf">
              {!confirmDel ? (
                <button className="ops-btn danger" style={{ flex: 1, justifyContent: 'center' }} onClick={() => setConfirmDel(true)}>Delete purchase</button>
              ) : (
                <>
                  <button className="ops-btn" style={{ flex: 1, justifyContent: 'center' }} disabled={busy} onClick={() => setConfirmDel(false)}>Cancel</button>
                  <button className="ops-btn danger" style={{ flex: 1, justifyContent: 'center' }} disabled={busy} onClick={() => removePurchase(detailRow.purchase_id)}>{busy ? 'Deleting…' : 'Confirm — reverse stock & delete'}</button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {toast && <div className={`ops-toast ${toast.ok ? 'ok' : 'err'}`}>{toast.msg}</div>}
    </>
  );
}
