'use client';

import { useState, useEffect } from 'react';
import HubShell from '../_shell/HubShell';
import Staff from '../_views/people/Staff';
import Printer from '../_views/people/Printer';
import Company from '../_views/people/Company';

type Tab = 'staff' | 'printer' | 'company';

export default function PeoplePage() {
  const [tab, setTab] = useState<Tab>('staff');
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (['staff', 'printer', 'company'].includes(t ?? '')) setTab(t as Tab);
  }, []);
  const tabs: { id: Tab; label: string }[] = [
    { id: 'staff', label: 'Staff' },
    { id: 'printer', label: 'Printer' },
    { id: 'company', label: 'Company' },
  ];
  return (
    <HubShell active="people" title="People &amp; Settings" crumb={tabs.find(t => t.id === tab)?.label} requireAdmin>
      <div className="ops-tabs">{tabs.map(t => <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => setTab(t.id)}>{t.label}</button>)}</div>
      {tab === 'staff' && <Staff />}
      {tab === 'printer' && <Printer />}
      {tab === 'company' && <Company />}
    </HubShell>
  );
}
