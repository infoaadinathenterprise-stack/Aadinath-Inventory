'use client';

import { useState, useEffect } from 'react';
import HubShell from '../_shell/HubShell';
import { ROLE_KEY, type UserRole } from '@/lib/types';
import Catalogue from '../_views/stock/Catalogue';
import History from '../_views/stock/History';
import Audit from '../_views/stock/Audit';
import Images from '../_views/stock/Images';
import Labels from '../_views/stock/Labels';
import Boxes from '../_views/stock/Boxes';
import Export from '../_views/stock/Export';
import Arrange from '../_views/stock/Arrange';

type Tab = 'catalogue' | 'arrange' | 'boxes' | 'images' | 'labels' | 'history' | 'audit' | 'export';

export default function StockPage() {
  const [role, setRole] = useState<UserRole>('admin');
  const [tab, setTab] = useState<Tab>('catalogue');

  useEffect(() => {
    setRole((localStorage.getItem(ROLE_KEY) as UserRole) || 'admin');
    const t = new URLSearchParams(window.location.search).get('tab');
    if (['catalogue', 'arrange', 'boxes', 'images', 'labels', 'history', 'audit', 'export'].includes(t ?? '')) setTab(t as Tab);
  }, []);

  const tabs: { id: Tab; label: string; admin?: boolean }[] = [
    { id: 'catalogue', label: 'Catalogue' },
    { id: 'arrange', label: 'Arrange', admin: true },
    { id: 'boxes', label: 'Boxes', admin: true },
    { id: 'images', label: 'Images', admin: true },
    { id: 'labels', label: 'Labels', admin: true },
    { id: 'history', label: 'History', admin: true },
    { id: 'audit', label: 'Audit' },
    { id: 'export', label: 'Export', admin: true },
  ];
  const visible = tabs.filter(t => !t.admin || role === 'admin');
  const active = visible.find(t => t.id === tab)?.id ?? 'catalogue';

  return (
    <HubShell active="stock" title="Stock" crumb={visible.find(t => t.id === active)?.label}>
      <div className="ops-tabs">
        {visible.map(t => <button key={t.id} className={active === t.id ? 'on' : ''} onClick={() => setTab(t.id)}>{t.label}</button>)}
      </div>
      {active === 'catalogue' && <Catalogue role={role} />}
      {active === 'arrange' && <Arrange />}
      {active === 'boxes' && <Boxes />}
      {active === 'images' && <Images />}
      {active === 'labels' && <Labels />}
      {active === 'history' && <History />}
      {active === 'audit' && <Audit />}
      {active === 'export' && <Export role={role} />}
    </HubShell>
  );
}
