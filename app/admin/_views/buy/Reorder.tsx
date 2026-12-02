'use client';

import { useState, useMemo, useCallback, useRef, useEffect, Fragment } from 'react';
import { jsPDF } from 'jspdf';
import { supabase } from '@/lib/supabase';
import { useProducts } from '@/lib/hooks/useProducts';
import type { Product } from '@/lib/types';
import { sectionRuns } from '@/lib/productOrder';
import RunHead from '../../_ui/RunHead';
import ScanButton from '../../components/ScanButton';

const DRAFT_KEY = 'aad_reorder_draft';

export default function Reorder() {
  const { products, order, locations, stockByLoc, boxByLoc, loading } = useProducts();
  const [search, setSearch] = useState('');
  const [qty, setQty] = useState<Record<number, string>>(() => { try { return JSON.parse(localStorage.getItem(DRAFT_KEY) || '{}'); } catch { return {}; } });
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null);
  const tt = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback((msg: string, ok: boolean) => { setToast({ msg, ok }); if (tt.current) clearTimeout(tt.current); tt.current = setTimeout(() => setToast(null), 2600); }, []);

  // Optional supplier for this order + the supplier's own name per product
  // (supplier_product_names). No supplier → our names, exactly as before.
  const [suppliers, setSuppliers] = useState<{ id: number; name: string }[]>([]);
  const [supplierId, setSupplierId] = useState<number | ''>('');
  const [supNames, setSupNames] = useState<Record<number, string>>({});
  useEffect(() => {
    supabase.from('suppliers').select('supplier_id, supplier_name').eq('active_status', true).order('supplier_name')
      .then(({ data }) => setSuppliers((data ?? []).map((r: { supplier_id: number; supplier_name: string }) => ({ id: r.supplier_id, name: r.supplier_name }))));
  }, []);
  useEffect(() => {
    if (supplierId === '') { setSupNames({}); return; }
    let cancelled = false;
    supabase.from('supplier_product_names').select('product_id, supplier_product_name').eq('supplier_id', supplierId)
      .then(({ data }) => { if (cancelled) return; const m: Record<number, string> = {}; for (const r of (data ?? []) as { product_id: number; supplier_product_name: string }[]) m[r.product_id] = r.supplier_product_name ?? ''; setSupNames(m); });
    return () => { cancelled = true; };
  }, [supplierId]);
  const setSupName = (pid: number, v: string) => setSupNames(s => ({ ...s, [pid]: v }));
  const nameFor = (p: Product) => (supplierId !== '' && supNames[p.product_id]?.trim()) ? supNames[p.product_id].trim() : p.product_name;
  const supplierLabel = supplierId === '' ? '' : (suppliers.find(s => s.id === supplierId)?.name ?? '');
  async function saveSupplierNames(pids: number[]) {
    if (supplierId === '') return;
    const rows = pids.filter(pid => supNames[pid]?.trim()).map(pid => ({ supplier_id: supplierId as number, product_id: pid, supplier_product_name: supNames[pid].trim(), updated_at: new Date().toISOString() }));
    if (rows.length) { const { error } = await supabase.from('supplier_product_names').upsert(rows); if (error) show('Order made, but supplier names could not be saved: ' + error.message, false); }
  }

  const total = useCallback((p: Product) => {
    const ppb = p.pieces_per_box ?? 0;
    return locations.reduce((s, l) => s + (stockByLoc[l.location_id]?.[p.product_id] ?? 0) + (boxByLoc[l.location_id]?.[p.product_id] ?? 0) * ppb, 0);
  }, [locations, stockByLoc, boxByLoc]);

  const active = useMemo(() => products.filter(p => p.active_status !== false), [products]);
  const low = useMemo(() => active.filter(p => (p.reorder_level ?? 0) > 0 && total(p) <= (p.reorder_level ?? 0)), [active, total]);
  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    return active.filter(p => !q || p.product_name.toLowerCase().includes(q));
  }, [active, search]);

  const selected = useMemo(() => active.filter(p => (parseInt(qty[p.product_id] || '0') || 0) > 0), [active, qty]);
  const setQ = (pid: number, v: string) => setQty(s => { const next = { ...s }; if (!v || parseInt(v) <= 0) delete next[pid]; else next[pid] = v; return next; });

  function suggestLow() {
    const next = { ...qty };
    for (const p of low) { const need = (p.reorder_level ?? 0) * 2 - total(p); if (need > 0) next[p.product_id] = String(need); }
    setQty(next); show(`Suggested ${low.length} low-stock items`, true);
  }
  function saveDraft() { localStorage.setItem(DRAFT_KEY, JSON.stringify(qty)); show('Draft saved on this device', true); }
  function clearAll() { setQty({}); localStorage.removeItem(DRAFT_KEY); }

  function exportPdf() {
    if (selected.length === 0) { show('Add quantities first', false); return; }
    const doc = new jsPDF();
    doc.setFontSize(16); doc.text('Purchase Order', 14, 18);
    doc.setFontSize(10); doc.text('Jay Aadinath Enterprises Ltd', 14, 26);
    doc.text(new Date().toLocaleDateString('en-KE', { day: 'numeric', month: 'long', year: 'numeric' }), 14, 32);
    let y = 40;
    if (supplierLabel) { doc.setFont('helvetica', 'bold'); doc.text(`Supplier: ${supplierLabel}`, 14, y); doc.setFont('helvetica', 'normal'); y += 8; }
    doc.setFontSize(10); doc.setFont('helvetica', 'bold');
    doc.text('Product', 14, y); doc.text('SKU', 120, y); doc.text('Order qty', 170, y, { align: 'right' });
    doc.setFont('helvetica', 'normal'); y += 4; doc.line(14, y, 196, y); y += 6;
    // Group headings from the product list in use: a bold line before the first product of each group.
    const runStart = new Map(sectionRuns(selected, order).map(r => [r.products[0].product_id, r]));
    for (const p of selected) {
      const run = runStart.get(p.product_id);
      if (run && (run.title || run.divider)) {
        if (y + 7 > 280) { doc.addPage(); y = 20; }          // keep a heading with its first product
        if (run.title) { doc.setFont('helvetica', 'bold'); doc.text(run.title, 14, y); doc.setFont('helvetica', 'normal'); y += 7; }
        else { doc.line(14, y - 4, 196, y - 4); y += 2; }
      }
      doc.text(String(nameFor(p)).slice(0, 54), 14, y);
      doc.text(String(p.stock_keeping_unit ?? '—'), 120, y);
      doc.text(String(qty[p.product_id]), 170, y, { align: 'right' });
      y += 7; if (y > 280) { doc.addPage(); y = 20; }
    }
    y += 2; doc.line(14, y, 196, y); y += 7;
    doc.setFont('helvetica', 'bold');
    doc.text(`${selected.length} products · ${selected.reduce((s, p) => s + (parseInt(qty[p.product_id]) || 0), 0)} units`, 14, y);
    doc.save(`order-${new Date().toISOString().split('T')[0]}.pdf`);
    void saveSupplierNames(selected.map(p => p.product_id));
  }

  function exportCsv() {
    if (selected.length === 0) { show('Add quantities first', false); return; }
    const rows = supplierLabel
      ? [['Product (supplier name)', 'Our name', 'SKU', 'Current stock', 'Order qty'], ...selected.map(p => [nameFor(p), p.product_name, p.stock_keeping_unit ?? '', String(total(p)), qty[p.product_id]])]
      : [['Product', 'SKU', 'Current stock', 'Order qty'], ...selected.map(p => [p.product_name, p.stock_keeping_unit ?? '', String(total(p)), qty[p.product_id]])];
    const csv = rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a'); a.href = url; a.download = `order-${new Date().toISOString().split('T')[0]}.csv`; a.click(); URL.revokeObjectURL(url);
    void saveSupplierNames(selected.map(p => p.product_id));
  }

  if (loading && products.length === 0) return <div className="ops-spin" />;

  return (
    <>
      <div className="ops-pagehead">
        <div><h2 style={{ fontSize: 17 }}>Reorder / place an order</h2><p>{low.length} low-stock · {selected.length} on this order</p></div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="ops-btn" onClick={suggestLow}>Suggest low stock</button>
          <button className="ops-btn" onClick={saveDraft}>Save draft</button>
          {selected.length > 0 && <button className="ops-btn" onClick={clearAll}>Clear</button>}
          <button className="ops-btn" onClick={exportCsv}>Export CSV</button>
          <button className="ops-btn primary" onClick={exportPdf}>Order PDF</button>
        </div>
      </div>
      <div className="ops-card" style={{ marginBottom: 12, padding: '10px 14px', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <label style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-2)' }}>Supplier</label>
        <select value={supplierId} onChange={e => setSupplierId(e.target.value === '' ? '' : Number(e.target.value))} style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '7px 10px', fontFamily: 'inherit', fontSize: 13, background: 'var(--surface-2)', minWidth: 180 }}>
          <option value="">— none (use our names) —</option>
          {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <span style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>{supplierId === '' ? 'Optional — pick a supplier to put their product names on the order.' : 'Type each product’s name as this supplier calls it (blank = our name). Saved for next time.'}</span>
      </div>
      <div className="ops-search"><input className="ops-input" autoFocus placeholder="Search or scan products…" value={search} onChange={e => setSearch(e.target.value)} /><ScanButton onScan={setSearch} /></div>

      <div className="ops-tablewrap">
        <table className="ops-table">
          <thead><tr><th>Product</th>{supplierId !== '' && <th>Supplier&rsquo;s name</th>}<th className="num">In stock</th><th className="num">Reorder at</th><th className="num">Order qty</th></tr></thead>
          <tbody>
            {sectionRuns(list, order).map(run => (
              <Fragment key={run.key}><RunHead run={run} colSpan={supplierId !== '' ? 5 : 4} />{run.products.map(p => {
              const tot = total(p); const reorder = p.reorder_level ?? 0;
              const isLow = reorder > 0 && tot <= reorder;
              return (
                <tr key={p.product_id} style={(parseInt(qty[p.product_id] || '0') || 0) > 0 ? { background: 'var(--teal-50)' } : undefined}>
                  <td><div style={{ fontWeight: 600 }}>{p.product_name}{isLow && <span className="ops-tag red" style={{ marginLeft: 6 }}>low</span>}</div><div style={{ fontSize: 11, color: 'var(--ink-3)' }}>{p.brand || p.type}</div></td>
                  {supplierId !== '' && <td><input value={supNames[p.product_id] ?? ''} onChange={e => setSupName(p.product_id, e.target.value)} placeholder={p.product_name} style={{ width: 180, border: '1px solid var(--line)', borderRadius: 7, padding: '5px 8px', fontFamily: 'inherit', fontSize: 13 }} /></td>}
                  <td className="num mono" style={{ color: isLow ? 'var(--red)' : 'var(--ink)' }}>{tot}</td>
                  <td className="num mono" style={{ color: 'var(--ink-3)' }}>{reorder || '—'}</td>
                  <td className="num"><input type="number" min="0" value={qty[p.product_id] ?? ''} onChange={e => setQ(p.product_id, e.target.value)} onWheel={e => e.currentTarget.blur()} style={{ width: 80, border: '1px solid var(--line)', borderRadius: 7, padding: '5px 8px', textAlign: 'right', fontFamily: 'inherit' }} /></td>
                </tr>
              );
            })}</Fragment>
            ))}
          </tbody>
        </table>
      </div>
      {toast && <div className={`ops-toast ${toast.ok ? 'ok' : 'err'}`}>{toast.msg}</div>}
    </>
  );
}
