'use client';

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { useProducts } from '@/lib/hooks/useProducts';
import { approveRequest, rejectRequest } from '@/lib/stockActions';
import { STORE_TABS, type UserRole } from '@/lib/types';
import { productImageDataUrl } from '@/lib/productImage';

import { localDay } from '@/lib/day';
const todayISO = () => localDay();
const fmtKsh = (n: number) => 'Ksh ' + Math.round(n).toLocaleString('en-KE');

interface PendingReq { request_id: number; product_id: number; quantity: number; to_location_id: number | null; notes: string | null }

function userFromNotes(notes: string | null): string {
  const m = notes?.match(/^\[([^\]]+)\]/);
  return m ? m[1] : 'Staff';
}

export default function Dashboard({ role }: { role: UserRole }) {
  const { products, locations, stockByLoc, boxByLoc, loading } = useProducts();
  const [revenue, setRevenue] = useState<number | null>(null);
  const [profit, setProfit] = useState<number | null>(null);
  const [itemsSold, setItemsSold] = useState(0);
  const [saleCount, setSaleCount] = useState(0);
  const [pending, setPending] = useState<PendingReq[]>([]);
  const [acting, setActing] = useState<number | null>(null);
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null);
  const toastT = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((msg: string, ok: boolean) => {
    setToast({ msg, ok });
    if (toastT.current) clearTimeout(toastT.current);
    toastT.current = setTimeout(() => setToast(null), 3000);
  }, []);

  const loadSalesAndRequests = useCallback(async () => {
    const [salesRes, reqRes] = await Promise.all([
      supabase.from('sales').select('sale_id, total_amount, item_count, status').eq('sale_date', todayISO()),
      supabase.from('stock_requests').select('request_id, product_id, quantity, to_location_id, notes').eq('status', 'PENDING').order('requested_at', { ascending: true }),
    ]);
    const live = (salesRes.data ?? []).filter(s => s.status !== 'VOIDED');
    setRevenue(live.reduce((s, r) => s + (r.total_amount ?? 0), 0));
    setItemsSold(live.reduce((s, r) => s + (r.item_count ?? 0), 0));
    setSaleCount(live.length);
    setPending((reqRes.data ?? []) as PendingReq[]);

    const ids = live.map(s => s.sale_id);
    if (ids.length) {
      const { data: its } = await supabase.from('sale_items').select('quantity, unit_price, cost_price').in('sale_id', ids);
      let p = 0, known = 0, total = 0;
      for (const it of its ?? []) {
        total++;
        if (it.unit_price != null && it.cost_price != null) { known++; p += (it.unit_price - it.cost_price) * it.quantity; }
      }
      setProfit(total > 0 && known === total ? p : null);
    } else setProfit(0);
  }, []);

  useEffect(() => { loadSalesAndRequests(); }, [loadSalesAndRequests]);

  const totalStock = useCallback((pid: number, ppb: number) =>
    locations.reduce((s, loc) =>
      s + (stockByLoc[loc.location_id]?.[pid] ?? 0) + (boxByLoc[loc.location_id]?.[pid] ?? 0) * (ppb || 0), 0),
    [locations, stockByLoc, boxByLoc]);

  const perLoc = useCallback((pid: number, ppb: number) =>
    locations.map(loc => ({
      id: loc.location_id,
      qty: (stockByLoc[loc.location_id]?.[pid] ?? 0) + (boxByLoc[loc.location_id]?.[pid] ?? 0) * (ppb || 0),
    })), [locations, stockByLoc, boxByLoc]);

  const lowStock = useMemo(() => products
    .filter(p => (p.reorder_level ?? 0) > 0 && totalStock(p.product_id, p.pieces_per_box ?? 0) <= (p.reorder_level ?? 0))
    .map(p => ({ p, left: totalStock(p.product_id, p.pieces_per_box ?? 0) }))
    .sort((a, b) => a.left - b.left), [products, totalStock]);

  const prodName = (id: number) => products.find(p => p.product_id === id)?.product_name ?? `#${id}`;
  const prodUnit = (id: number) => (products.find(p => p.product_id === id)?.unit_of_measure ?? 'unit').toLowerCase();
  const locName = (id: number | null) => id == null ? '—' :
    (STORE_TABS.find(t => t.locationId === id)?.label ?? locations.find(l => l.location_id === id)?.location_name ?? `Loc ${id}`);

  async function act(req: PendingReq, approve: boolean) {
    setActing(req.request_id);
    try {
      if (approve) await approveRequest(req.request_id); else await rejectRequest(req.request_id);
      setPending(ps => ps.filter(x => x.request_id !== req.request_id));
      showToast(approve ? 'Approved — stock updated' : 'Request rejected', true);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Action failed', false);
    } finally { setActing(null); }
  }

  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const dateStr = new Date().toLocaleDateString('en-KE', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' });

  if (loading && products.length === 0) return <div className="ops-spin" />;

  return (
    <>
      <div className="ops-pagehead">
        <div>
          <h2>{greet}</h2>
          <p>Here&rsquo;s what&rsquo;s happening across Jay Aadinath today · {dateStr}</p>
        </div>
        <Link href="/admin/sell" className="ops-btn primary">+ New sale</Link>
      </div>

      <div className="ops-kpis">
        <div className="ops-kpi"><div className="lab"><span className="dot" style={{ background: 'var(--teal)' }} />Today&rsquo;s revenue</div>
          <div className="val mono">{revenue == null ? '—' : fmtKsh(revenue)}</div>
          <div className="sub">{saleCount} sale{saleCount === 1 ? '' : 's'}</div></div>
        <div className="ops-kpi"><div className="lab"><span className="dot" style={{ background: 'var(--green)' }} />Profit</div>
          <div className="val mono">{profit == null ? '—' : fmtKsh(profit)}</div>
          <div className="sub">{profit == null ? 'add prices to complete' : 'today'}</div></div>
        <div className="ops-kpi"><div className="lab"><span className="dot" style={{ background: 'var(--blue)' }} />Items sold</div>
          <div className="val mono">{itemsSold}</div><div className="sub">today</div></div>
        <div className="ops-kpi"><div className="lab"><span className="dot" style={{ background: 'var(--red)' }} />Low stock</div>
          <div className="val mono">{lowStock.length}</div><div className="sub down">{lowStock.length ? 'need reorder' : 'all good'}</div></div>
        <div className="ops-kpi"><div className="lab"><span className="dot" style={{ background: 'var(--amber)' }} />Pending approvals</div>
          <div className="val mono">{pending.length}</div><div className="sub">stock requests</div></div>
      </div>

      <div className="ops-grid2">
        <div className="ops-card">
          <div className="ch"><h3>Low stock — reorder soon</h3>{role === 'admin' && <Link href="/admin/buy">Open Buy →</Link>}</div>
          {lowStock.length === 0 ? <div className="ops-empty">Nothing below its reorder level. 🎉</div> :
            lowStock.slice(0, 6).map(({ p, left }) => (
              <div className="ops-row" key={p.product_id}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <span className="pic"><img src={p.image_url ?? productImageDataUrl(p)} alt="" onError={e => { e.currentTarget.onerror = null; e.currentTarget.src = productImageDataUrl(p); }} /></span>
                <div style={{ flex: 1, minWidth: 0 }}><div className="nm">{p.product_name}</div>
                  <div className="mt">reorder at {p.reorder_level}{p.brand ? ` · ${p.brand}` : ''}</div>
                  <div className="mt" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 3 }}>
                    {perLoc(p.product_id, p.pieces_per_box ?? 0).map(x => (
                      <span key={x.id} style={{ color: x.qty === 0 ? 'var(--red)' : 'var(--ink-3)' }}>{locName(x.id)} <b style={{ color: x.qty === 0 ? 'var(--red)' : 'var(--ink)' }}>{x.qty}</b></span>
                    ))}
                  </div>
                </div>
                <div className="right"><span className={`ops-tag ${left === 0 ? 'red' : 'amber'}`}>{left} left</span></div>
              </div>
            ))}
        </div>

        <div className="ops-card">
          <div className="ch"><h3>Pending approvals</h3>{pending.length > 0 && role === 'admin' && <Link href="/admin/sell?tab=approvals">Review all →</Link>}</div>
          {pending.length === 0 ? <div className="ops-empty">All caught up — no pending requests.</div> :
            pending.slice(0, 4).map(req => (
              <div className="ops-row" key={req.request_id}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="nm">+{req.quantity} {prodName(req.product_id)}</div>
                  <div className="mt">→ {locName(req.to_location_id)} · by {userFromNotes(req.notes)}</div>
                </div>
                {role === 'admin' ? (
                  <div className="ops-act">
                    <button className="ops-mini no" disabled={acting === req.request_id} onClick={() => act(req, false)}>Reject</button>
                    <button className="ops-mini ok" disabled={acting === req.request_id} onClick={() => act(req, true)}>Approve</button>
                  </div>
                ) : <span className="ops-tag gray">pending</span>}
              </div>
            ))}
          <div className="ops-quick">
            <Link href="/admin/stock?tab=labels" style={{ textDecoration: 'none' }}><button style={{ width: '100%' }}><span className="qi">🏷️</span><b>Print labels</b><small>Barcodes &amp; boxes</small></button></Link>
            <Link href="/admin/buy" style={{ textDecoration: 'none' }}><button style={{ width: '100%' }}><span className="qi">🧾</span><b>Record purchase</b><small>Goods received</small></button></Link>
          </div>
        </div>
      </div>

      {toast && <div className={`ops-toast ${toast.ok ? 'ok' : 'err'}`}>{toast.msg}</div>}
    </>
  );
}
