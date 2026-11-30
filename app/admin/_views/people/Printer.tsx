'use client';

import { useState, useEffect, useCallback } from 'react';
import { supabase } from '@/lib/supabase';

export default function Printer() {
  const [status, setStatus] = useState<string>('unknown');
  const [checking, setChecking] = useState(true);

  const check = useCallback(async () => {
    setChecking(true);
    try {
      const { data, error } = await supabase.rpc('print_relay_status');
      if (error) throw error;
      const s = typeof data === 'string' ? data : (data as { status?: string } | null)?.status;
      setStatus(s || 'offline');
    } catch { setStatus('not configured'); }
    setChecking(false);
  }, []);
  useEffect(() => { check(); }, [check]);

  const online = status === 'online' || status === 'ready';
  const tag = online ? 'green' : status === 'not configured' ? 'gray' : 'amber';

  return (
    <>
      <div className="ops-pagehead"><div><h2 style={{ fontSize: 17 }}>Printer</h2><p>WiFi label-printer relay</p></div><button className="ops-btn" onClick={check}>Refresh</button></div>
      <div className="ops-card" style={{ maxWidth: 560, padding: 18 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <span className="pic" style={{ background: online ? 'var(--green-50)' : 'var(--amber-50)', color: online ? 'var(--green)' : 'var(--amber)' }}>🖨️</span>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 650, fontSize: 14 }}>Relay status</div>
            <div style={{ color: 'var(--ink-3)', fontSize: 12 }}>Reports whether the WiFi print relay is reachable</div>
          </div>
          <span className={`ops-tag ${tag}`}>{checking ? 'checking…' : status}</span>
        </div>
        <p style={{ fontSize: 12.5, color: 'var(--ink-2)', marginTop: 14, lineHeight: 1.6 }}>
          Labels are built in <b>Stock → Labels</b> and printed on an A4 sheet from the browser, or sent to a WiFi relay printer when one is configured. Direct WiFi printing from the Labels page is part of the remaining POS/label extras.
        </p>
      </div>
    </>
  );
}
