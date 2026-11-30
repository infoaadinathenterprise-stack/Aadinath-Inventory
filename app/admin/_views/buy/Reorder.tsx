'use client';

import { useState, useMemo, useCallback, useRef } from 'react';
import { jsPDF } from 'jspdf';
import { useProducts } from '@/lib/hooks/useProducts';
import type { Product } from '@/lib/types';

const DRAFT_KEY = 'aad_reorder_draft';

export default function Reorder() {
  const { products, locations, stockByLoc, boxByLoc, loading } = useProducts();
  const [search, setSearch] = useState('');
  const [qty, setQty] = useState<Record<number, string>>(() => { try { return JSON.parse(localStorage.getItem(DRAFT_KEY) || '{}'); } catch { return {}; } });
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null);
  const tt = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback((msg: string, ok: boolean) => { setToast({ msg, ok }); if (tt.current) clearTimeout(tt.current); tt.current = setTimeout(() => setToast(null), 2600); }, []);

  const total = useCallback((p: Product) => {
    const ppb = p.pieces_per_box ?? 0;
    return locations.reduce((s, l) => s + (stockByLoc[l.location_id]?.[p.product_id] ?? 0) + (boxByLoc[l.location_id]?.[p.product_id] ?? 0) * ppb, 0);
  }, [locations, stockByLoc, boxByLoc]);

  const active = useMemo(() => products.filter(p => p.active_status !== false), [products]);
  const low = useMemo(() => active.filter(p => (p.reorder_level ?? 0) > 0 && total(p) <= (p.reorder_level ?? 0)), [active, total]);
  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    return active.filter(p => !q || p.product_name.toLowerCase().includes(q)).sort((a, b) => {
      const la = total(a) <= (a.reorder_level ?? 0) && (a.reorder_level ?? 0) > 0 ? 0 : 1;
      const lb = total(b) <= (b.reorder_level ?? 0) && (b.reorder_level ?? 0) > 0 ? 0 : 1;
      return la - lb || a.product_name.localeCompare(b.product_name);
    });
  }, [active, search, total]);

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
    let y = 44;
    doc.setFontSize(10); doc.setFont('helvetica', 'bold');
    doc.text('Product', 14, y); doc.text('SKU', 120, y); doc.text('Order qty', 170, y, { align: 'right' });
    doc.setFont('helvetica', 'normal'); y += 4; doc.line(14, y, 196, y); y += 6;
    for (const p of selected) {
      doc.text(String(p.product_name).slice(0, 54), 14, y);
      doc.text(String(p.stock_keeping_unit ?? '—'), 120, y);
      doc.text(String(qty[p.product_id]), 170, y, { align: 'right' });
      y += 7; if (y > 280) { doc.addPage(); y = 20; }
    }
    y += 2; doc.line(14, y, 196, y); y += 7;
    doc.setFont('helvetica', 'bold');
    doc.text(`${selected.length} products · ${selected.reduce((s, p) => s + (parseInt(qty[p.product_id]) || 0), 0)} units`, 14, y);
    doc.save(`order-${new Date().toISOString().split('T')[0]}.pdf`);
  }

  function exportCsv() {
    if (selected.length === 0) { show('Add quantities first', false); return; }
    const rows = [['Product', 'SKU', 'Current stock', 'Order qty'], ...selected.map(p => [p.product_name, p.stock_keeping_unit ?? '', String(total(p)), qty[p.product_id]])];
    const csv = rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a'); a.href = url; a.download = `order-${new Date().toISOString().split('T')[0]}.csv`; a.click(); URL.revokeObjectURL(url);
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
      <div className="ops-search"><input className="ops-input" placeholder="Search products…" value={search} onChange={e => setSearch(e.target.value)} /></div>

      <div className="ops-tablewrap">
        <table className="ops-table">
          <thead><tr><th>Product</th><th className="num">In stock</th><th className="num">Reorder at</th><th className="num">Order qty</th></tr></thead>
          <tbody>
            {list.map(p => {
              const tot = total(p); const reorder = p.reorder_level ?? 0;
              const isLow = reorder > 0 && tot <= reorder;
              return (
                <tr key={p.product_id} style={(parseInt(qty[p.product_id] || '0') || 0) > 0 ? { background: 'var(--teal-50)' } : undefined}>
                  <td><div style={{ fontWeight: 600 }}>{p.product_name}{isLow && <span className="ops-tag red" style={{ marginLeft: 6 }}>low</span>}</div><div style={{ fontSize: 11, color: 'var(--ink-3)' }}>{p.brand || p.type}</div></td>
                  <td className="num mono" style={{ color: isLow ? 'var(--red)' : 'var(--ink)' }}>{tot}</td>
                  <td className="num mono" style={{ color: 'var(--ink-3)' }}>{reorder || '—'}</td>
                  <td className="num"><input type="number" min="0" value={qty[p.product_id] ?? ''} onChange={e => setQ(p.product_id, e.target.value)} onWheel={e => e.currentTarget.blur()} style={{ width: 80, border: '1px solid var(--line)', borderRadius: 7, padding: '5px 8px', textAlign: 'right', fontFamily: 'inherit' }} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {toast && <div className={`ops-toast ${toast.ok ? 'ok' : 'err'}`}>{toast.msg}</div>}
    </>
  );
}
