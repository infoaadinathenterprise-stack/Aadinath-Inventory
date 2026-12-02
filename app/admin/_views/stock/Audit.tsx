'use client';

import { useState, useMemo, useRef, useCallback } from 'react';
import { useProducts } from '@/lib/hooks/useProducts';
import { stockTxn } from '@/lib/stockActions';
import { buildAddOps, buildRemoveOps } from '@/lib/stockAdjust';
import type { Product } from '@/lib/types';
import ScanButton from '../../components/ScanButton';

export default function Audit() {
  const { products, locations, stockByLoc, boxByLoc, loading, refresh } = useProducts();
  const [locationId, setLocationId] = useState(0);
  const [search, setSearch] = useState('');
  const [counts, setCounts] = useState<Record<number, string>>({});
  const [done, setDone] = useState<Record<number, boolean>>({});
  const [saving, setSaving] = useState<number | null>(null);
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null);
  const tt = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback((msg: string, ok: boolean) => { setToast({ msg, ok }); if (tt.current) clearTimeout(tt.current); tt.current = setTimeout(() => setToast(null), 2600); }, []);

  const loc = locationId || locations[0]?.location_id || 0;
  const current = useCallback((p: Product) => {
    const ppb = p.pieces_per_box ?? 0;
    return (stockByLoc[loc]?.[p.product_id] ?? 0) + (boxByLoc[loc]?.[p.product_id] ?? 0) * ppb;
  }, [loc, stockByLoc, boxByLoc]);

  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter(p => p.active_status !== false)
      .filter(p => !q || p.product_name.toLowerCase().includes(q) || (p.stock_keeping_unit ?? '').toLowerCase().includes(q));
  }, [products, search]);

  const checkedCount = Object.values(done).filter(Boolean).length;

  async function saveRow(p: Product) {
    const raw = counts[p.product_id];
    if (raw === undefined || raw === '') { show('Enter the counted quantity', false); return; }
    const counted = parseInt(raw, 10);
    if (isNaN(counted) || counted < 0) { show('Enter a valid count', false); return; }
    const cur = current(p);
    const delta = counted - cur;
    setSaving(p.product_id);
    try {
      if (delta !== 0) {
        const pcs = stockByLoc[loc]?.[p.product_id] ?? 0, bx = boxByLoc[loc]?.[p.product_id] ?? 0;
        const ops = delta > 0 ? buildAddOps(p, loc, delta, 'Audit correction') : buildRemoveOps(p, loc, -delta, pcs, bx, 'Audit correction');
        await stockTxn(ops);
      }
      setDone(d => ({ ...d, [p.product_id]: true }));
      show(delta === 0 ? `${p.product_name}: count matches ✓` : `${p.product_name}: corrected ${delta > 0 ? '+' : ''}${delta}`, true);
      refresh();
    } catch (e) { show(e instanceof Error ? e.message : 'Failed', false); } finally { setSaving(null); }
  }

  if (loading && products.length === 0) return <div className="ops-spin" />;

  return (
    <>
      <div className="ops-pagehead">
        <div><h2 style={{ fontSize: 17 }}>Physical stock audit</h2><p>{checkedCount} of {list.length} checked · correct any mismatch</p></div>
        <button className="ops-btn" onClick={() => { setDone({}); setCounts({}); }}>Reset</button>
      </div>
      <div className="ops-chips">
        {locations.map(l => <span key={l.location_id} className={`ops-chip${l.location_id === loc ? ' on' : ''}`} onClick={() => { setLocationId(l.location_id); setDone({}); setCounts({}); }}>{l.location_name}</span>)}
      </div>
      <div className="ops-search"><input className="ops-input" autoFocus placeholder="Search or scan products…" value={search} onChange={e => setSearch(e.target.value)} /><ScanButton onScan={setSearch} /></div>

      <div className="ops-tablewrap">
        <table className="ops-table">
          <thead><tr><th>Product</th><th className="num">System</th><th className="num">Counted</th><th></th></tr></thead>
          <tbody>
            {list.map(p => {
              const cur = current(p);
              const isDone = done[p.product_id];
              const raw = counts[p.product_id] ?? '';
              const diff = raw !== '' ? parseInt(raw) - cur : null;
              return (
                <tr key={p.product_id} style={isDone ? { background: 'var(--green-50)' } : undefined}>
                  <td><div style={{ fontWeight: 600 }}>{p.product_name}</div><div style={{ fontSize: 11, color: 'var(--ink-3)' }}>{p.brand || p.type}</div></td>
                  <td className="num mono">{cur}</td>
                  <td className="num">
                    <input type="number" min="0" value={raw} onChange={e => setCounts(c => ({ ...c, [p.product_id]: e.target.value }))} onWheel={e => e.currentTarget.blur()}
                      style={{ width: 80, border: '1px solid var(--line)', borderRadius: 7, padding: '5px 8px', textAlign: 'right', fontFamily: 'inherit' }} />
                    {diff != null && diff !== 0 && <div className="mono" style={{ fontSize: 11, color: diff > 0 ? 'var(--green)' : 'var(--red)', marginTop: 2 }}>{diff > 0 ? '+' : ''}{diff}</div>}
                  </td>
                  <td className="num">
                    <button className={`ops-mini ${isDone ? 'ok' : ''}`} style={!isDone ? { borderColor: 'var(--line)', color: 'var(--teal)' } : undefined} disabled={saving === p.product_id} onClick={() => saveRow(p)}>
                      {isDone ? '✓ Done' : saving === p.product_id ? '…' : 'Confirm'}
                    </button>
                  </td>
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
