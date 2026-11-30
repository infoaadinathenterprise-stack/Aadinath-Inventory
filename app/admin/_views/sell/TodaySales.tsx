'use client';

import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import type { Sale, SaleItem, Withdrawal } from '@/lib/types';
import { localDay } from '@/lib/day';

const DASH = '—';
const fmtKsh = (n: number | null | undefined) => n == null ? DASH : 'Ksh ' + Math.round(n).toLocaleString('en-KE');
const signed = (n: number) => (n < 0 ? '− ' : '') + 'Ksh ' + Math.abs(Math.round(n)).toLocaleString('en-KE');
const todayISO = () => localDay();
const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' });
function dayLabel(iso: string) {
  const d = new Date(iso + 'T00:00:00'); const t = new Date(); t.setHours(0, 0, 0, 0);
  const y = new Date(t); y.setDate(t.getDate() - 1);
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  const f = d.toLocaleDateString('en-KE', { weekday: 'short', day: 'numeric', month: 'short' });
  return same(d, t) ? `Today · ${f}` : same(d, y) ? `Yesterday · ${f}` : f;
}

export default function TodaySales() {
  const [day, setDay] = useState(todayISO());
  const [sales, setSales] = useState<Sale[]>([]);
  const [items, setItems] = useState<Record<number, SaleItem[]>>({});
  const [withdrawals, setWithdrawals] = useState<Withdrawal[]>([]);
  const [buyMap, setBuyMap] = useState<Record<number, number>>({});
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [wOpen, setWOpen] = useState(false);
  const [wAmt, setWAmt] = useState(''); const [wReason, setWReason] = useState('');
  const [voidFor, setVoidFor] = useState<Sale | null>(null);
  const [voidReason, setVoidReason] = useState(''); const [voidBusy, setVoidBusy] = useState(false);
  const [delWId, setDelWId] = useState<number | null>(null);
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null);
  const tt = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = (msg: string, ok: boolean) => { setToast({ msg, ok }); if (tt.current) clearTimeout(tt.current); tt.current = setTimeout(() => setToast(null), 2800); };

  const load = useCallback(async () => {
    const [sRes, wRes] = await Promise.all([
      supabase.from('sales').select('*').eq('sale_date', day).order('created_at', { ascending: false }),
      supabase.from('withdrawals').select('*').eq('withdrawal_date', day).order('created_at', { ascending: false }),
    ]);
    const srows = (sRes.data ?? []) as Sale[];
    setSales(srows);
    setWithdrawals((wRes.error ? [] : wRes.data ?? []) as Withdrawal[]);
    if (srows.length) {
      const ids = srows.map(s => s.sale_id);
      const { data: its } = await supabase.from('sale_items').select('*').in('sale_id', ids).order('id');
      const map: Record<number, SaleItem[]> = {};
      for (const it of (its ?? []) as SaleItem[]) (map[it.sale_id] ||= []).push(it);
      setItems(map);
      const pids = Array.from(new Set((its ?? []).map(i => (i as SaleItem).product_id).filter((x): x is number => x != null)));
      if (pids.length) {
        const { data: ps } = await supabase.from('products').select('product_id, buying_price').in('product_id', pids);
        const bm: Record<number, number> = {};
        for (const p of ps ?? []) if (p.buying_price != null) bm[p.product_id] = p.buying_price;
        setBuyMap(bm);
      } else setBuyMap({});
    } else { setItems({}); setBuyMap({}); }
    setLoading(false);
  }, [day]);
  useEffect(() => { load(); }, [load]);

  const cost = (it: SaleItem) => it.cost_price ?? (it.product_id != null ? buyMap[it.product_id] ?? null : null);

  const sum = useMemo(() => {
    let revenue = 0, costTot = 0, qty = 0, known = 0, lines = 0, voided = 0;
    for (const s of sales) {
      if (s.status === 'VOIDED') { voided++; continue; }
      const its = items[s.sale_id] ?? [];
      if (its.length === 0) { if (s.total_amount) { revenue += s.total_amount; qty += s.item_count; lines += Math.max(s.item_count, 1); } continue; }
      for (const it of its) {
        lines++; qty += it.quantity;
        if (it.unit_price != null) revenue += it.unit_price * it.quantity;
        const c = cost(it);
        if (it.unit_price != null && c != null) { known++; costTot += c * it.quantity; }
      }
    }
    const wTot = withdrawals.reduce((s, w) => s + (w.amount || 0), 0);
    const profit = known === lines && lines > 0 ? revenue - costTot : null;
    return { revenue, costTot, profit, qty, known, lines, voided, wTot, net: revenue - wTot };
  }, [sales, items, withdrawals, buyMap]);

  function shiftDay(d: number) { const x = new Date(day + 'T00:00:00'); x.setDate(x.getDate() + d); setDay(x.toISOString().split('T')[0]); }

  async function addWithdrawal() {
    const amt = parseFloat(wAmt);
    if (!amt || amt <= 0) { show('Enter a positive amount', false); return; }
    if (!wReason.trim()) { show('Enter a reason', false); return; }
    const { error } = await supabase.rpc('add_withdrawal', { p_amount: amt, p_reason: wReason.trim(), p_date: day });
    if (error) { show('Could not record: ' + error.message, false); return; }
    setWAmt(''); setWReason(''); setWOpen(false); show('Withdrawal recorded', true); load();
  }
  async function delWithdrawal(id: number) {
    const { error } = await supabase.from('withdrawals').delete().eq('withdrawal_id', id);
    if (error) { show('Could not delete: ' + error.message, false); return; }
    setDelWId(null); show('Withdrawal deleted', true); load();
  }
  async function confirmVoid() {
    if (!voidFor) return;
    if (!voidReason.trim()) { show('A reason is required to void', false); return; }
    setVoidBusy(true);
    const { error } = await supabase.rpc('void_sale', { p_sale_id: voidFor.sale_id, p_reason: voidReason.trim() });
    setVoidBusy(false);
    if (error) { show('Could not void: ' + error.message, false); return; }
    setVoidFor(null); show('Sale voided & items restocked', true); load();
  }

  return (
    <>
      <div className="ops-pagehead">
        <div>
          <h2 style={{ fontSize: 17 }}>Sales · {dayLabel(day)}</h2>
          <p>{sales.length} sale{sales.length === 1 ? '' : 's'}{sum.voided ? ` · ${sum.voided} voided` : ''} · {sum.qty} item{sum.qty === 1 ? '' : 's'}</p>
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <button className="ops-btn" onClick={() => shiftDay(-1)}>‹</button>
          <input className="ops-input" type="date" value={day} max={todayISO()} onChange={e => setDay(e.target.value)} style={{ width: 150 }} />
          <button className="ops-btn" onClick={() => shiftDay(1)} disabled={day >= todayISO()}>›</button>
          <button className="ops-btn primary" onClick={() => setDay(todayISO())}>Today</button>
        </div>
      </div>

      <div className="ops-kpis" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(150px,1fr))' }}>
        <div className="ops-kpi"><div className="lab">Revenue</div><div className="val mono" style={{ color: 'var(--teal)' }}>{sum.revenue > 0 ? fmtKsh(sum.revenue) : DASH}</div></div>
        <div className="ops-kpi"><div className="lab">Cost</div><div className="val mono" style={{ color: 'var(--ink-2)' }}>{sum.lines === 0 ? DASH : (sum.known === sum.lines ? fmtKsh(sum.costTot) : fmtKsh(sum.costTot) + ' *')}</div></div>
        <div className="ops-kpi"><div className="lab">Profit / Loss</div><div className="val mono" style={{ color: sum.profit == null ? 'var(--ink-3)' : sum.profit >= 0 ? 'var(--green)' : 'var(--red)' }}>{sum.profit == null ? DASH : signed(sum.profit)}</div>{sum.profit == null && sum.lines > 0 && <div className="sub">add prices to {sum.lines - sum.known} line{sum.lines - sum.known === 1 ? '' : 's'}</div>}</div>
        <div className="ops-kpi"><div className="lab">Withdrawals</div><div className="val mono" style={{ color: 'var(--amber)' }}>{sum.wTot > 0 ? fmtKsh(sum.wTot) : DASH}</div></div>
        <div className="ops-kpi"><div className="lab">Net cash</div><div className="val mono" style={{ color: sum.net >= 0 ? 'var(--green)' : 'var(--red)' }}>{sum.revenue === 0 && sum.wTot === 0 ? DASH : signed(sum.net)}</div><div className="sub">revenue − withdrawals</div></div>
      </div>

      <div className="ops-card" style={{ marginBottom: 16 }}>
        <div className="ch"><h3>Withdrawals · {withdrawals.length}</h3><button className="link" onClick={() => setWOpen(o => !o)}>{wOpen ? '× Cancel' : '+ Add'}</button></div>
        {wOpen && (
          <div style={{ display: 'flex', gap: 8, padding: '12px 16px', borderBottom: '1px solid var(--line-2)', flexWrap: 'wrap' }}>
            <input className="ops-input" type="number" min="0" placeholder="Amount (Ksh)" value={wAmt} onChange={e => setWAmt(e.target.value)} onWheel={e => e.currentTarget.blur()} style={{ width: 150 }} />
            <input className="ops-input" placeholder="Reason (e.g. supplier payment)" value={wReason} onChange={e => setWReason(e.target.value)} style={{ flex: 1, minWidth: 180 }} />
            <button className="ops-btn primary" onClick={addWithdrawal}>Record</button>
          </div>
        )}
        {withdrawals.length === 0 ? <div className="ops-empty" style={{ padding: '18px 16px' }}>No withdrawals this day.</div> : withdrawals.map(w => (
          <div className="ops-row" key={w.withdrawal_id}>
            <div style={{ flex: 1, minWidth: 0 }}><div className="nm">{w.reason || 'Cash out'}</div><div className="mt">{fmtTime(w.created_at)}{w.performed_by ? ` · ${w.performed_by}` : ''}</div></div>
            <span className="mono" style={{ fontWeight: 700, color: 'var(--amber)' }}>{fmtKsh(w.amount)}</span>
            {delWId === w.withdrawal_id ? (
              <span style={{ display: 'inline-flex', gap: 6, marginLeft: 10, alignItems: 'center' }}>
                <button className="ops-mini no" onClick={() => delWithdrawal(w.withdrawal_id)}>Delete</button>
                <button className="link" onClick={() => setDelWId(null)}>Cancel</button>
              </span>
            ) : (
              <button className="cx" style={{ marginLeft: 10 }} onClick={() => setDelWId(w.withdrawal_id)} aria-label="Delete">×</button>
            )}
          </div>
        ))}
      </div>

      {loading ? <div className="ops-spin" /> : sales.length === 0 ? (
        <div className="ops-card"><div className="ops-empty">No sales on this day. Ring one up in Point of sale.</div></div>
      ) : (
        <div style={{ display: 'grid', gap: 10 }}>
          {sales.map(s => {
            const its = items[s.sale_id] ?? [];
            const voided = s.status === 'VOIDED';
            const isOpen = expanded === s.sale_id;
            let rev = 0, cst = 0, known = 0;
            for (const it of its) { if (it.unit_price != null) rev += it.unit_price * it.quantity; const c = cost(it); if (it.unit_price != null && c != null) { known++; cst += c * it.quantity; } }
            const profit = known === its.length && its.length > 0 ? rev - cst : null;
            return (
              <div className="ops-card" key={s.sale_id} style={voided ? { opacity: .7 } : undefined}>
                <div className="ch" style={{ cursor: 'pointer' }} onClick={() => setExpanded(isOpen ? null : s.sale_id)}>
                  <div>
                    <h3>Sale #{s.sale_id} {voided && <span className="ops-tag red">VOIDED</span>}</h3>
                    <div className="mt" style={{ fontSize: 12, color: 'var(--ink-3)' }}>{s.item_count} item{s.item_count === 1 ? '' : 's'}{s.performed_by ? ` · ${s.performed_by}` : ''} · {fmtTime(s.created_at)}</div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <div className="mono" style={{ fontWeight: 800, fontSize: 17, color: voided ? 'var(--ink-3)' : 'var(--amber)', textDecoration: voided ? 'line-through' : 'none' }}>{fmtKsh(s.total_amount)}</div>
                    {!voided && profit != null && <div className="mono" style={{ fontSize: 11, color: profit >= 0 ? 'var(--green)' : 'var(--red)' }}>{signed(profit)}</div>}
                    <div style={{ fontSize: 11, color: 'var(--ink-3)' }}>{isOpen ? '▴ hide' : '▾ details'}</div>
                  </div>
                </div>
                {isOpen && (
                  <div style={{ padding: '0 0 4px' }}>
                    <table className="ops-table">
                      <thead><tr><th>Item</th><th className="num">Qty</th><th className="num">Buy</th><th className="num">Sell</th><th className="num">Profit</th></tr></thead>
                      <tbody>
                        {its.length === 0 ? <tr><td colSpan={5} style={{ color: 'var(--ink-3)' }}>No line items recorded.</td></tr> : its.map(it => {
                          const c = cost(it); const sell = it.unit_price != null ? it.unit_price * it.quantity : null;
                          const cl = c != null ? c * it.quantity : null; const pr = sell != null && cl != null ? sell - cl : null;
                          return (
                            <tr key={it.id}>
                              <td>{it.product_name || `#${it.product_id}`}<div style={{ fontSize: 11, color: 'var(--ink-3)' }}>{(it.unit || '').toLowerCase()}</div></td>
                              <td className="num">{it.quantity}</td>
                              <td className="num" style={{ color: 'var(--ink-2)' }}>{c != null ? fmtKsh(c) : DASH}{it.cost_price == null && c != null ? ' *' : ''}</td>
                              <td className="num" style={{ color: 'var(--teal)' }}>{it.unit_price != null ? fmtKsh(it.unit_price) : DASH}</td>
                              <td className="num" style={{ fontWeight: 700, color: pr == null ? 'var(--ink-3)' : pr >= 0 ? 'var(--green)' : 'var(--red)' }}>{pr == null ? DASH : signed(pr)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {!voided && <div style={{ padding: '10px 14px' }}><button className="ops-mini no" onClick={() => { setVoidFor(s); setVoidReason(''); }}>Void this sale</button></div>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {voidFor && (
        <div className="ops-overlay" onClick={() => { if (!voidBusy) setVoidFor(null); }}>
          <div className="ops-modal" onClick={e => e.stopPropagation()} style={{ maxWidth: 440 }}>
            <div className="mh"><h3>Void sale #{voidFor.sale_id}</h3><button className="x" onClick={() => setVoidFor(null)}>×</button></div>
            <div className="mb">
              <p style={{ fontSize: 13, color: 'var(--ink-2)', marginBottom: 12 }}>Reverses {fmtKsh(voidFor.total_amount)}, restocks the items and logs the void. This cannot be undone.</p>
              <div className="ops-field"><label>Reason (required)</label>
                <input autoFocus value={voidReason} placeholder="e.g. customer returned, wrong item"
                  onChange={e => setVoidReason(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') confirmVoid(); }} /></div>
            </div>
            <div className="mf">
              <button className="ops-btn" style={{ flex: 1, justifyContent: 'center' }} disabled={voidBusy} onClick={() => setVoidFor(null)}>Cancel</button>
              <button className="ops-btn danger" style={{ flex: 1, justifyContent: 'center' }} disabled={voidBusy} onClick={confirmVoid}>{voidBusy ? 'Voiding…' : 'Void & restock'}</button>
            </div>
          </div>
        </div>
      )}

      {toast && <div className={`ops-toast ${toast.ok ? 'ok' : 'err'}`}>{toast.msg}</div>}
    </>
  );
}
