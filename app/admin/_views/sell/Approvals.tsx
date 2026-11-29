'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import { approveRequest, rejectRequest } from '@/lib/stockActions';
import { STORE_TABS } from '@/lib/types';
import type { UserRole } from '@/lib/types';

interface Req { request_id: number; product_id: number; quantity: number; to_location_id: number | null; notes: string | null; requested_at: string }

const userOf = (n: string | null) => n?.match(/^\[([^\]]+)\]/)?.[1] ?? 'Staff';

export default function Approvals({ role, onCount }: { role: UserRole; onCount?: (n: number) => void }) {
  const [reqs, setReqs] = useState<Req[]>([]);
  const [names, setNames] = useState<Record<number, string>>({});
  const [locs, setLocs] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState<number | null>(null);
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null);
  const tt = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = (msg: string, ok: boolean) => { setToast({ msg, ok }); if (tt.current) clearTimeout(tt.current); tt.current = setTimeout(() => setToast(null), 2600); };

  const load = useCallback(async () => {
    const [r, p, l] = await Promise.all([
      supabase.from('stock_requests').select('request_id, product_id, quantity, to_location_id, notes, requested_at').eq('status', 'PENDING').order('requested_at'),
      supabase.from('products').select('product_id, product_name, unit_of_measure'),
      supabase.from('locations').select('location_id, location_name'),
    ]);
    setReqs((r.data ?? []) as Req[]);
    const nm: Record<number, string> = {}; for (const x of p.data ?? []) nm[x.product_id] = x.product_name; setNames(nm);
    const lm: Record<number, string> = {}; for (const x of l.data ?? []) lm[x.location_id] = x.location_name; setLocs(lm);
    setLoading(false);
    onCount?.((r.data ?? []).length);
  }, [onCount]);
  useEffect(() => { load(); }, [load]);

  async function act(req: Req, approve: boolean) {
    setActing(req.request_id);
    try {
      if (approve) await approveRequest(req.request_id); else await rejectRequest(req.request_id);
      setReqs(rs => { const next = rs.filter(x => x.request_id !== req.request_id); onCount?.(next.length); return next; });
      show(approve ? 'Approved — stock updated' : 'Request rejected', true);
    } catch (e) { show(e instanceof Error ? e.message : 'Failed', false); } finally { setActing(null); }
  }

  const locName = (id: number | null) => id == null ? '—' : (STORE_TABS.find(t => t.locationId === id)?.label ?? locs[id] ?? `Loc ${id}`);
  const when = (iso: string) => new Date(iso).toLocaleString('en-KE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  if (loading) return <div className="ops-spin" />;

  return (
    <>
      <div className="ops-card">
        <div className="ch"><h3>Pending approvals</h3><span className="ops-tag amber">{reqs.length}</span></div>
        {reqs.length === 0 ? <div className="ops-empty">All caught up — no pending requests. 🎉</div> : reqs.map(req => (
          <div className="ops-row" key={req.request_id}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="nm">+{req.quantity} {names[req.product_id] ?? `#${req.product_id}`}</div>
              <div className="mt">→ {locName(req.to_location_id)} · by {userOf(req.notes)} · {when(req.requested_at)}</div>
            </div>
            {role === 'admin' ? (
              <div className="ops-act">
                <button className="ops-mini no" disabled={acting === req.request_id} onClick={() => act(req, false)}>Reject</button>
                <button className="ops-mini ok" disabled={acting === req.request_id} onClick={() => act(req, true)}>Approve</button>
              </div>
            ) : <span className="ops-tag gray">pending</span>}
          </div>
        ))}
      </div>
      {toast && <div className={`ops-toast ${toast.ok ? 'ok' : 'err'}`}>{toast.msg}</div>}
    </>
  );
}
