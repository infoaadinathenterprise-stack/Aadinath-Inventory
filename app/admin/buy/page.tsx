'use client';

import { useState, useEffect } from 'react';
import HubShell from '../_shell/HubShell';
import Purchases from '../_views/buy/Purchases';
import Reorder from '../_views/buy/Reorder';
import Parties from '../_views/buy/Parties';

type Tab = 'purchases' | 'reorder' | 'parties';

export default function BuyPage() {
  const [tab, setTab] = useState<Tab>('purchases');
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (['purchases', 'reorder', 'parties'].includes(t ?? '')) setTab(t as Tab);
  }, []);

  // Switch tab and remember it in the URL (?tab=…) so a page refresh stays on
  // the same tab instead of dropping back to the first one.
  function pickTab(t: Tab) {
    setTab(t);
    const url = new URL(window.location.href);
    url.searchParams.set('tab', t);
    window.history.replaceState(null, '', url.pathname + url.search);
  }

  const tabs: { id: Tab; label: string }[] = [
    { id: 'purchases', label: 'Purchases' },
    { id: 'reorder', label: 'Reorder / Place an order' },
    { id: 'parties', label: 'Suppliers & Transporters' },
  ];

  return (
    <HubShell active="buy" title="Buy" crumb={tabs.find(t => t.id === tab)?.label} requireAdmin>
      <div className="ops-tabs">
        {tabs.map(t => <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => pickTab(t.id)}>{t.label}</button>)}
      </div>
      {tab === 'purchases' && <Purchases />}
      {tab === 'reorder' && <Reorder />}
      {tab === 'parties' && <Parties />}
    </HubShell>
  );
}
