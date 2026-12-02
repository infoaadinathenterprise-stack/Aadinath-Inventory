'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import { STORE_TABS } from '@/lib/types';
import { localDay } from '@/lib/day';
import { stockBreakdown } from '@/lib/formatStock';
import ChipFilter from '../../components/ChipFilter';
import ScanButton from '../../components/ScanButton';

interface Mov { id: number; product_id: number; from_location_id: number | null; to_location_id: number | null; quantity: number; movement_type: string; reason: string | null; at: string }

const TYPES: Record<string, { label: string; tag: string }> = {
  SALE: { label: 'Sale', tag: 'amber' },
  TRANSFER: { label: 'Transfer', tag: 'blue' },
  ADJUSTMENT_IN: { label: 'Stock in', tag: 'green' },
  ADJUSTMENT_OUT: { label: 'Stock out', tag: 'red' },
  PURCHASE_IN: { label: 'Purchase', tag: 'teal' },
  AUTO_DEDUCT: { label: 'Component', tag: 'gray' },
  DAMAGED: { label: 'Damaged', tag: 'red' },
};
const FILTERS = ['ALL', 'SALE', 'TRANSFER', 'ADJUSTMENT_IN', 'ADJUSTMENT_OUT', 'PURCHASE_IN', 'AUTO_DEDUCT'];

function parseReason(raw: string | null): { user: string | null; text: string; snap: { b: number; a: number } | null } {
  if (!raw) return { user: null, text: '', snap: null };
  const um = raw.match(/^\[([^\]]+)\]\s*([\s\S]*)$/);
  const user = um ? um[1].trim() : null;
  let body = um ? um[2].trim() : raw;
  const sm = body.match(/\s*\(was:\s*(\d+)\s*→\s*now:\s*(\d+)\)\s*$/);
  const snap = sm ? { b: parseInt(sm[1]), a: parseInt(sm[2]) } : null;
  if (sm) body = body.slice(0, body.length - sm[0].length).trim();
  return { user, text: body, snap };
}

function DetailRow({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
      <span style={{ color: 'var(--ink-3)' }}>{label}</span>
      <span className="mono" style={{ fontWeight: 600, color: color ?? 'var(--ink)', textAlign: 'right' }}>{value}</span>
    </div>
  );
}

export default function History() {
  const today = localDay();
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [type, setType] = useState('ALL');
  const [search, setSearch] = useState('');
  const [movs, setMovs] = useState<Mov[]>([]);
  const [names, setNames] = useState<Record<number, string>>({});
  const [sizes, setSizes] = useState<Record<number, { box: number; pack: number }>>({}); // pieces per box / per pack
  const [locs, setLocs] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<number | null>(null); // movement whose detail is open

  const load = useCallback(async () => {
    setLoading(true);
    const start = new Date(from + 'T00:00:00').toISOString();
    const endD = new Date(to + 'T00:00:00'); endD.setDate(endD.getDate() + 1);
    // Movements live in two places: the legacy stock_movements table and
    // stock_requests (where stock_txn logs each change as an APPROVED row).
    const [m, rq, p, l, s] = await Promise.all([
      supabase.from('stock_movements').select('movement_id, product_id, from_location_id, to_location_id, quantity, movement_type, reason, movement_at').gte('movement_at', start).lt('movement_at', endD.toISOString()).order('movement_id', { ascending: false }).limit(1000),
      supabase.from('stock_requests').select('request_id, product_id, from_location_id, to_location_id, quantity, request_type, notes, requested_at').neq('status', 'PENDING').gte('requested_at', start).lt('requested_at', endD.toISOString()).order('request_id', { ascending: false }).limit(1000),
      supabase.from('products').select('product_id, product_name'),
      supabase.from('locations').select('location_id, location_name'),
      // Box / pack sizes, to show quantities as box → pack → pcs. Asked for on
      // their own so a failure here can never blank the product names.
      supabase.from('products').select('product_id, pieces_per_box, pcs_per_pack'),
    ]);
    // A database without the pack column yet still gets box sizes.
    const sizeRows: { product_id: number; pieces_per_box: number | null; pcs_per_pack?: number | null }[] =
      s.data ?? (await supabase.from('products').select('product_id, pieces_per_box')).data ?? [];
    const fromMov: Mov[] = (m.data ?? []).map(r => ({ id: r.movement_id, product_id: r.product_id, from_location_id: r.from_location_id, to_location_id: r.to_location_id, quantity: r.quantity, movement_type: r.movement_type, reason: r.reason, at: r.movement_at }));
    const fromReq: Mov[] = (rq.data ?? []).map(r => ({ id: r.request_id, product_id: r.product_id, from_location_id: r.from_location_id, to_location_id: r.to_location_id, quantity: r.quantity, movement_type: r.request_type, reason: r.notes, at: r.requested_at }));
    setMovs([...fromMov, ...fromReq].sort((a, b) => (b.at ?? '').localeCompare(a.at ?? '')));
    const nm: Record<number, string> = {}; for (const x of p.data ?? []) nm[x.product_id] = x.product_name; setNames(nm);
    const sz: Record<number, { box: number; pack: number }> = {}; for (const x of sizeRows) sz[x.product_id] = { box: x.pieces_per_box ?? 0, pack: x.pcs_per_pack ?? 0 }; setSizes(sz);
    const lm: Record<number, string> = {}; for (const x of l.data ?? []) lm[x.location_id] = x.location_name; setLocs(lm);
    setLoading(false);
  }, [from, to]);
  useEffect(() => { load(); }, [load]);

  const locName = (id: number | null) => id == null ? null : (STORE_TABS.find(t => t.locationId === id)?.label ?? locs[id] ?? `Loc ${id}`);
  const when = (iso: string) => new Date(iso).toLocaleString('en-KE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return movs.filter(m => {
      if (type !== 'ALL' && m.movement_type !== type) return false;
      if (q) { const hay = [names[m.product_id], parseReason(m.reason).text].filter(Boolean).join(' ').toLowerCase(); if (!hay.includes(q)) return false; }
      return true;
    });
  }, [movs, type, search, names]);

  return (
    <>
      <div className="ops-pagehead">
        <div><h2 style={{ fontSize: 17 }}>Stock movement history</h2><p>{filtered.length} record{filtered.length === 1 ? '' : 's'}</p></div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <input className="ops-input" type="date" value={from} max={to} onChange={e => setFrom(e.target.value)} style={{ width: 150 }} />
          <span style={{ color: 'var(--ink-3)' }}>–</span>
          <input className="ops-input" type="date" value={to} min={from} max={today} onChange={e => setTo(e.target.value)} style={{ width: 150 }} />
          <button className="ops-btn" onClick={() => { setFrom(today); setTo(today); }}>Today</button>
        </div>
      </div>

      <div className="ops-search">
        <input className="ops-input" autoFocus placeholder="Search or scan — product or reason…" value={search} onChange={e => setSearch(e.target.value)} />
        <ScanButton onScan={setSearch} />
      </div>
      <ChipFilter items={FILTERS.map(f => ({ v: f, label: f === 'ALL' ? 'All' : TYPES[f]?.label ?? f }))} value={type} onChange={setType} label="Type" />

      {loading ? <div className="ops-spin" /> : filtered.length === 0 ? (
        <div className="ops-card"><div className="ops-empty">No movements in this range.</div></div>
      ) : (
        <div className="ops-card">
          {filtered.map(m => {
            const meta = TYPES[m.movement_type] ?? { label: m.movement_type, tag: 'gray' };
            const { user, text, snap } = parseReason(m.reason);
            const isIn = m.movement_type === 'ADJUSTMENT_IN' || m.movement_type === 'PURCHASE_IN';
            const isTransfer = m.movement_type === 'TRANSFER';
            const dir = isTransfer ? `${locName(m.from_location_id) ?? '?'} → ${locName(m.to_location_id) ?? '?'}` : isIn ? `→ ${locName(m.to_location_id) ?? '—'}` : `← ${locName(m.from_location_id) ?? '—'}`;
            const open = expanded === m.id;
            const bill = m.reason?.match(/Purchase #(\d+)/)?.[1] ?? null;
            const received = m.reason?.match(/received\s+(\d{4}-\d{2}-\d{2})/)?.[1] ?? null;
            // A piece count as box → pack → pcs for this product, with the piece total
            // in brackets whenever it is shown in boxes or packs.
            const sz = sizes[m.product_id] ?? { box: 0, pack: 0 };
            const units = (n: number) => { const s = stockBreakdown(n, sz.box, sz.pack); return /box|pack/.test(s) ? `${s} (${Math.abs(n)} pcs)` : s; };
            return (
              <div key={m.id}>
                <div className="ops-row" onClick={() => setExpanded(open ? null : m.id)} style={{ cursor: 'pointer' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="nm">{names[m.product_id] ?? `#${m.product_id}`} <span className={`ops-tag ${meta.tag}`} style={{ marginLeft: 4 }}>{meta.label}</span></div>
                    <div className="mt">{dir}{text ? ` · ${text}` : ''}{snap ? ` · ${snap.b}→${snap.a}` : ''} · {when(m.at)}{user ? ` · ${user}` : ''}</div>
                  </div>
                  <div className="right" style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
                    <span className="mono" style={{ fontWeight: 800, fontSize: 15, color: isIn ? 'var(--green)' : isTransfer ? 'var(--blue)' : 'var(--red)' }}>{isIn ? '+' : isTransfer ? '↔' : '−'}{m.quantity}</span>
                    <span style={{ fontSize: 10, color: 'var(--ink-3)' }}>{open ? '▴ hide' : '▾ details'}</span>
                  </div>
                </div>
                {open && (
                  <div style={{ padding: '10px 14px 14px', borderTop: '1px solid var(--line-2)', background: 'var(--surface-2)', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px 16px', fontSize: 12.5 }}>
                    <DetailRow label="What happened" value={meta.label} />
                    <DetailRow label="Quantity" value={`${isIn ? '+' : isTransfer ? '' : '−'}${units(m.quantity)}`} color={isIn ? 'var(--green)' : isTransfer ? 'var(--blue)' : 'var(--red)'} />
                    {snap && <DetailRow label="Stock before" value={units(snap.b)} />}
                    {snap && <DetailRow label="Stock after" value={units(snap.a)} color={snap.a < snap.b ? 'var(--red)' : 'var(--green)'} />}
                    {m.from_location_id != null && <DetailRow label="From" value={locName(m.from_location_id) ?? '—'} />}
                    {m.to_location_id != null && <DetailRow label="To" value={locName(m.to_location_id) ?? '—'} />}
                    {bill && <DetailRow label="Purchase bill" value={`#${bill}`} color="var(--teal)" />}
                    {received && <DetailRow label="Goods received" value={received} />}
                    <DetailRow label="When" value={when(m.at)} />
                    {user && <DetailRow label="By" value={user} />}
                    {text && <div style={{ gridColumn: '1 / -1' }}><DetailRow label="Note" value={text} /></div>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}
