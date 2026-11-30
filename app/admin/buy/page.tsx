'use client';

import { useState, useEffect } from 'react';
import HubShell from '../_shell/HubShell';
import Purchases from '../_views/buy/Purchases';
import Parties from '../_views/buy/Parties';

type Tab = 'purchases' | 'reorder' | 'parties';

export default function BuyPage() {
  const [tab, setTab] = useState<Tab>('purchases');
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (['purchases', 'reorder', 'parties'].includes(t ?? '')) setTab(t as Tab);
  }, []);

  const tabs: { id: Tab; label: string }[] = [
    { id: 'purchases', label: 'Purchases' },
    { id: 'reorder', label: 'Reorder / Place an order' },
    { id: 'parties', label: 'Suppliers & Transporters' },
  ];

  return (
    <HubShell active="buy" title="Buy" crumb={tabs.find(t => t.id === tab)?.label} requireAdmin>
      <div className="ops-tabs">
        {tabs.map(t => <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)}>{t.label}</button>)}
      </div>
      {tab === 'purchases' && <Purchases />}
      {tab === 'reorder' && <div className="ops-card"><div className="ops-empty">Reorder / Place an order (suggestions, order PDF, drafts) — building next.</div></div>}
      {tab === 'parties' && <Parties />}
    </HubShell>
  );
}
