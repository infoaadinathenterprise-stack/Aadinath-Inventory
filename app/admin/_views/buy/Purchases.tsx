'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import { useProducts } from '@/lib/hooks/useProducts';
import { stockTxn, type StockOp } from '@/lib/stockActions';
import { DEFAULT_COMPANY_ID } from '@/lib/types';

import { localDay } from '@/lib/day';
const fmtKsh = (n: number | null | undefined) => n == null ? '—' : 'Ksh ' + Math.round(n).toLocaleString('en-KE');
const todayISO = () => localDay();

interface PurchaseRow { purchase_id: number; supplier_id: number | null; purchase_date: string | null; total_amount: number | null; status: string; notes: string | null }
interface Line { key: number; productId: number | ''; qty: string; price: string }

export default function Purchases() {
  const { products, locations, refresh } = useProducts();
  const [purchases, setPurchases] = useState<PurchaseRow[]>([]);
  const [suppliers, setSuppliers] = useState<{ id: number; name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null);
  const tt = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback((msg: string, ok: boolean) => { setToast({ msg, ok }); if (tt.current) clearTimeout(tt.current); tt.current = setTimeout(() => setToast(null), 2800); }, []);

  // form
  const [supplierId, setSupplierId] = useState<number | ''>('');
  const [date, setDate] = useState(todayISO());
  const [locId, setLocId] = useState(0);
  const [lines, setLines] = useState<Line[]>([{ key: 1, productId: '', qty: '1', price: '' }]);
  const [saving, setSaving] = useState(false);
  const nextKey = useRef(2);

  const load = useCallback(async () => {
    const [p, s] = await Promise.all([
      supabase.from('purchases').select('purchase_id, supplier_id, purchase_date, total_amount, status, notes').order('purchase_id', { ascending: false }).limit(100),
      supabase.from('suppliers').select('supplier_id, supplier_name').eq('active_status', true).order('supplier_name'),
    ]);
    setPurchases((p.data ?? []) as PurchaseRow[]);
    setSuppliers((s.data ?? []).map(r => ({ id: r.supplier_id, name: r.supplier_name })));
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (!locId && locations.length) setLocId(locations[0].location_id); }, [locations, locId]);

  const supName = (id: number | null) => suppliers.find(s => s.id === id)?.name ?? (id == null ? 'No supplier' : `#${id}`);
  const total = useMemo(() => lines.reduce((s, l) => s + (parseFloat(l.price) || 0) * (parseInt(l.qty) || 0), 0), [lines]);

  function setLine(key: number, patch: Partial<Line>) { setLines(ls => ls.map(l => l.key === key ? { ...l, ...patch } : l)); }
  function addLine() { setLines(ls => [...ls, { key: nextKey.current++, productId: '', qty: '1', price: '' }]); }
  function rmLine(key: number) { setLines(ls => ls.length === 1 ? ls : ls.filter(l => l.key !== key)); }
  function resetForm() { setSupplierId(''); setDate(todayISO()); setLines([{ key: nextKey.current++, productId: '', qty: '1', price: '' }]); }

  async function save() {
    const items = lines.filter(l => l.productId !== '' && (parseInt(l.qty) || 0) > 0);
    if (items.length === 0) { show('Add at least one item', false); return; }
    setSaving(true);
    try {
      const { data: pur, error: pe } = await supabase.from('purchases').insert({
        supplier_id: supplierId === '' ? null : supplierId, purchase_date: date,
        total_amount: total, status: 'COMPLETED',
      }).select('purchase_id').single();
      if (pe || !pur) throw pe ?? new Error('Could not create purchase');
      const pid = (pur as { purchase_id: number }).purchase_id;

      await supabase.from('purchase_items').insert(items.map(l => ({
        purchase_id: pid, product_id: Number(l.productId), quantity: parseInt(l.qty) || 0,
        unit_price: parseFloat(l.price) || null, total_price: (parseFloat(l.price) || 0) * (parseInt(l.qty) || 0), location_id: locId,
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

      show(`Purchase #${pid} recorded · ${fmtKsh(total)}`, true);
      setOpen(false); resetForm(); load(); refresh();
    } catch (e) { show(e instanceof Error ? e.message : 'Failed', false); setSaving(false); }
    finally { setSaving(false); }
  }

  const when = (iso: string | null) => iso ? new Date(iso + 'T00:00:00').toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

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
            <thead><tr><th>#</th><th>Supplier</th><th>Date</th><th className="num">Total</th><th>Status</th></tr></thead>
            <tbody>
              {purchases.map(p => (
                <tr key={p.purchase_id}>
                  <td className="mono">#{p.purchase_id}</td>
                  <td style={{ fontWeight: 600 }}>{supName(p.supplier_id)}</td>
                  <td>{when(p.purchase_date)}</td>
                  <td className="num mono" style={{ fontWeight: 700 }}>{fmtKsh(p.total_amount)}</td>
                  <td><span className={`ops-tag ${p.status === 'COMPLETED' ? 'green' : 'gray'}`}>{p.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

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
              <label className="ops-lbl">Items</label>
              {lines.map(l => {
                const prod = products.find(p => p.product_id === Number(l.productId));
                return (
                  <div key={l.key} style={{ display: 'grid', gridTemplateColumns: '1fr 64px 86px 28px', gap: 7, marginBottom: 7, alignItems: 'center' }}>
                    <select value={l.productId} onChange={e => { const v = e.target.value === '' ? '' : Number(e.target.value); const pr = products.find(p => p.product_id === Number(v)); setLine(l.key, { productId: v, price: l.price || (pr?.buying_price != null ? String(pr.buying_price) : '') }); }}
                      style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '8px 10px', fontFamily: 'inherit', fontSize: 13, background: 'var(--surface-2)' }}>
                      <option value="">Select product…</option>
                      {products.filter(p => p.active_status !== false).map(p => <option key={p.product_id} value={p.product_id}>{p.product_name}</option>)}
                    </select>
                    <input type="number" min="1" value={l.qty} onChange={e => setLine(l.key, { qty: e.target.value })} onWheel={e => e.currentTarget.blur()} placeholder="qty" style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '8px', fontFamily: 'inherit', textAlign: 'center' }} />
                    <input type="number" min="0" value={l.price} onChange={e => setLine(l.key, { price: e.target.value })} onWheel={e => e.currentTarget.blur()} placeholder={prod?.buying_price != null ? String(prod.buying_price) : 'price'} style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '8px', fontFamily: 'inherit', textAlign: 'right' }} />
                    <button className="cx" onClick={() => rmLine(l.key)} aria-label="Remove">×</button>
                  </div>
                );
              })}
              <button className="ops-btn" onClick={addLine} style={{ marginTop: 2 }}>+ Add item</button>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 14, fontWeight: 800, fontSize: 16 }}><span>Total</span><span className="mono">{fmtKsh(total)}</span></div>
            </div>
            <div className="mf">
              <button className="ops-btn" style={{ flex: 1, justifyContent: 'center' }} onClick={() => setOpen(false)}>Cancel</button>
              <button className="ops-btn primary" style={{ flex: 1, justifyContent: 'center' }} disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Record & add to stock'}</button>
            </div>
          </div>
        </div>
      )}
      {toast && <div className={`ops-toast ${toast.ok ? 'ok' : 'err'}`}>{toast.msg}</div>}
    </>
  );
}
