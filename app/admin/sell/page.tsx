'use client';

import { useState, useEffect } from 'react';
import HubShell from '../_shell/HubShell';
import { supabase } from '@/lib/supabase';
import { ROLE_KEY, type UserRole } from '@/lib/types';
import Pos from '../_views/sell/Pos';
import TodaySales from '../_views/sell/TodaySales';
import Approvals from '../_views/sell/Approvals';

type Tab = 'pos' | 'sales' | 'approvals';

export default function SellPage() {
  const [role, setRole] = useState<UserRole>('admin');
  const [tab, setTab] = useState<Tab>('pos');
  const [pending, setPending] = useState(0);

  useEffect(() => {
    setRole((localStorage.getItem(ROLE_KEY) as UserRole) || 'admin');
    const t = new URLSearchParams(window.location.search).get('tab');
    if (t === 'approvals' || t === 'sales' || t === 'pos') setTab(t as Tab);
    supabase.from('stock_requests').select('request_id', { count: 'exact', head: true }).eq('status', 'PENDING')
      .then(({ count }) => setPending(count ?? 0));
  }, []);

  // Switch tab and remember it in the URL (?tab=…) so a page refresh stays on
  // the same tab instead of dropping back to the first one.
  function pickTab(t: Tab) {
    setTab(t);
    const url = new URL(window.location.href);
    url.searchParams.set('tab', t);
    window.history.replaceState(null, '', url.pathname + url.search);
  }

  const tabs: { id: Tab; label: string; admin?: boolean }[] = [
    { id: 'pos', label: 'Point of sale' },
    { id: 'sales', label: "Today's sales", admin: true },
    { id: 'approvals', label: 'Approvals' },
  ];
  const visible = tabs.filter(t => !t.admin || role === 'admin');
  const active = visible.find(t => t.id === tab)?.id ?? 'pos';

  return (
    <HubShell active="sell" title="Sell" crumb={visible.find(t => t.id === active)?.label}>
      <div className="ops-tabs">
        {visible.map(t => (
          <button key={t.id} className={active === t.id ? 'on' : ''} onClick={() => pickTab(t.id)}>
            {t.label}{t.id === 'approvals' && pending > 0 ? <span className="cnt">{pending}</span> : null}
          </button>
        ))}
      </div>
      {active === 'pos' && <Pos />}
      {active === 'sales' && <TodaySales />}
      {active === 'approvals' && <Approvals role={role} onCount={setPending} />}
    </HubShell>
  );
}
