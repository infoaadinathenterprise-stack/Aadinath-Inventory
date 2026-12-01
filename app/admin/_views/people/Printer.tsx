'use client';

import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';

// print_relay_status() (supabase/21) returns { last_seen, name, info }, where
// info is what the shop-PC relay reports: { host, queue, queueFound,
// printerConnected }. The helper refreshes last_seen ~every 10s, so we treat it
// as online when last_seen is under 25s old (matches the relay's report cycle).
type RelayInfo = { host?: string; queue?: string; queueFound?: boolean; printerConnected?: boolean };
type RelayStatus = { last_seen: string | null; name: string | null; info: RelayInfo | null };

function ago(secs: number): string {
  if (secs < 90) return `${secs}s ago`;
  if (secs < 3600) return `${Math.round(secs / 60)}m ago`;
  return `${Math.round(secs / 3600)}h ago`;
}

export default function Printer() {
  const [data, setData] = useState<RelayStatus | null>(null);
  const [checking, setChecking] = useState(true);
  const [err, setErr] = useState(false);
  const [, tick] = useState(0); // re-render so "last seen" stays current

  const check = useCallback(async () => {
    setChecking(true); setErr(false);
    try {
      const { data, error } = await supabase.rpc('print_relay_status');
      if (error) throw error;
      setData(data as RelayStatus | null);
    } catch { setErr(true); setData(null); }
    setChecking(false);
  }, []);
  useEffect(() => {
    check();
    const poll = setInterval(check, 15000);
    const clock = setInterval(() => tick(t => t + 1), 5000);
    return () => { clearInterval(poll); clearInterval(clock); };
  }, [check]);

  const lastSeenMs = data?.last_seen ? Date.parse(data.last_seen) : null;
  const secsAgo = lastSeenMs != null ? Math.max(0, Math.round((Date.now() - lastSeenMs) / 1000)) : null;
  const relayOnline = secsAgo != null && secsAgo < 25;
  const printerConnected = relayOnline && !!data?.info?.printerConnected;
  const host = data?.info?.host || data?.name;

  const relayText = checking && !data ? 'checking…'
    : err ? 'error'
    : relayOnline ? 'online'
    : secsAgo != null ? `offline · last seen ${ago(secsAgo)}`
    : 'never connected';
  const relayTag = relayOnline ? 'green' : err ? 'gray' : 'amber';

  const printerText = !relayOnline ? '—'
    : printerConnected ? 'connected'
    : data?.info?.queueFound === false ? 'print queue not found'
    : 'not connected';
  const printerTag = printerConnected ? 'green' : !relayOnline ? 'gray' : 'amber';

  return (
    <>
      <div className="ops-pagehead">
        <div><h2 style={{ fontSize: 17 }}>Printer</h2><p>WiFi label-printer relay</p></div>
        <button className="ops-btn" onClick={check} disabled={checking}>{checking ? 'Checking…' : 'Refresh'}</button>
      </div>

      <div className="ops-card" style={{ maxWidth: 560, padding: 18 }}>
        {/* Relay (shop PC helper) */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span className="pic" style={{ background: relayOnline ? 'var(--green-50)' : 'var(--amber-50)', color: relayOnline ? 'var(--green)' : 'var(--amber)' }}>💻</span>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 650, fontSize: 14 }}>Relay (shop PC){host ? ` · ${host}` : ''}</div>
            <div style={{ color: 'var(--ink-3)', fontSize: 12 }}>The helper program that forwards labels to the printer</div>
          </div>
          <span className={`ops-tag ${relayTag}`}>{relayText}</span>
        </div>

        <div style={{ borderTop: '1px solid var(--line)', margin: '14px 0' }} />

        {/* Sticker printer */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span className="pic" style={{ background: printerConnected ? 'var(--green-50)' : 'var(--amber-50)', color: printerConnected ? 'var(--green)' : 'var(--amber)' }}>🖨️</span>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 650, fontSize: 14 }}>Sticker printer</div>
            <div style={{ color: 'var(--ink-3)', fontSize: 12 }}>Whether the label printer is reachable from the relay</div>
          </div>
          <span className={`ops-tag ${printerTag}`}>{printerText}</span>
        </div>

        <p style={{ fontSize: 12.5, color: 'var(--ink-2)', marginTop: 16, lineHeight: 1.6 }}>
          {relayOnline
            ? (printerConnected
                ? 'Ready to print. Build labels in Stock → Labels and use “Send to WiFi printer”.'
                : 'The relay is running but can’t reach the printer. For USB: plug in the cable and check the printer is on. For WiFi: confirm the printer IP in Stock → Labels.')
            : 'The shop PC helper isn’t reporting in. Make sure the relay program is running on the printer PC and that PC is online, then press Refresh.'}
        </p>
      </div>
    </>
  );
}
