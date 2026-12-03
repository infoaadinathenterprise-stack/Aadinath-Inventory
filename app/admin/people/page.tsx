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

  // Switch tab and remember it in the URL (?tab=…) so a page refresh stays on
  // the same tab instead of dropping back to the first one.
  function pickTab(t: Tab) {
    setTab(t);
    const url = new URL(window.location.href);
    url.searchParams.set('tab', t);
    window.history.replaceState(null, '', url.pathname + url.search);
  }
  const tabs: { id: Tab; label: string }[] = [
    { id: 'staff', label: 'Staff' },
    { id: 'printer', label: 'Printer' },
    { id: 'company', label: 'Company' },
  ];
  return (
    <HubShell active="people" title="People &amp; Settings" crumb={tabs.find(t => t.id === tab)?.label} requireAdmin>
      <div className="ops-tabs">{tabs.map(t => <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => pickTab(t.id)}>{t.label}</button>)}</div>
      {tab === 'staff' && <Staff />}
      {tab === 'printer' && <Printer />}
      {tab === 'company' && <Company />}
    </HubShell>
  );
}
