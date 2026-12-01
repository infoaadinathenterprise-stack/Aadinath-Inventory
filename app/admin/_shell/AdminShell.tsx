'use client';

import { useState, useEffect, type ReactNode } from 'react';
import Link from 'next/link';
import { USER_KEY, ROLE_KEY, type UserRole } from '@/lib/types';
import { logout as apiLogout } from '@/lib/auth';
import '../_ui/ops.css';

type HubId = 'dashboard' | 'sell' | 'stock' | 'buy' | 'people';

interface NavItem { id: HubId; label: string; href: string; icon: ReactNode; roles: UserRole[]; badgeKey?: 'sell' }

// Tabler-style outline icons (inline so no icon dependency).
const I = {
  dash: <svg className="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>,
  sell: <svg className="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M6 6h15l-1.5 9h-12z"/><circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/><path d="M6 6 5 3H2"/></svg>,
  stock: <svg className="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 7l9-4 9 4-9 4z"/><path d="M3 7v10l9 4 9-4V7"/><path d="M12 11v10"/></svg>,
  buy: <svg className="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 5h16v4H4z"/><path d="M6 9v10h12V9"/><path d="M10 13h4"/></svg>,
  people: <svg className="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="8" r="3.4"/><path d="M5 20c0-3.3 3.1-6 7-6s7 2.7 7 6"/></svg>,
};

const NAV: (NavItem | { sec: string })[] = [
  { id: 'dashboard', label: 'Dashboard', href: '/admin', icon: I.dash, roles: ['admin', 'staff'] },
  { sec: 'Operations' },
  { id: 'sell', label: 'Sell', href: '/admin/sell', icon: I.sell, roles: ['admin', 'staff'], badgeKey: 'sell' },
  { id: 'stock', label: 'Stock', href: '/admin/stock', icon: I.stock, roles: ['admin', 'staff'] },
  { id: 'buy', label: 'Buy', href: '/admin/buy', icon: I.buy, roles: ['admin'] },
  { sec: 'Admin' },
  { id: 'people', label: 'People & Settings', href: '/admin/people', icon: I.people, roles: ['admin'] },
];

export default function AdminShell({
  active, title, crumb, locations, role, badges, children,
}: {
  active: HubId;
  title: string;
  crumb?: string;
  locations?: ReactNode;      // optional location-switcher slot for the top bar
  role: UserRole;
  badges?: { sell?: number };
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');

  useEffect(() => { setName(localStorage.getItem(USER_KEY) || 'Staff'); }, []);

  const initials = name.split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase() || 'JA';
  const isAdmin = role === 'admin';

  function logout() { apiLogout(); window.location.href = '/admin'; }

  const items = NAV.filter(n => 'sec' in n || n.roles.includes(role));

  return (
    <div className="ops-root">
      <div className="ops-app">
        {open && <div className="ops-backdrop" onClick={() => setOpen(false)} />}

        <aside className={`ops-rail${open ? ' open' : ''}`}>
          <div className="ops-brand">
            <img className="logo" src="/logo.svg" alt="" width={36} height={36} />
            <span><b>Jay Aadinath</b><small>Enterprises Ltd</small></span>
            <button className="ops-railclose" aria-label="Close menu" onClick={() => setOpen(false)}>×</button>
          </div>
          <nav className="ops-nav">
            {items.map((n, i) => 'sec' in n ? (
              <div className="sec" key={`s${i}`}>{n.sec}</div>
            ) : (
              <Link key={n.id} href={n.href} className={n.id === active ? 'on' : ''} onClick={() => setOpen(false)}>
                {n.icon}{n.label}
                {n.badgeKey && badges?.[n.badgeKey] ? <span className="cnt">{badges[n.badgeKey]}</span> : null}
              </Link>
            ))}
          </nav>
          <div className="ops-railfoot">
            <span className="av">{initials}</span>
            <span><b>{name}</b><small>{isAdmin ? 'Admin' : 'Staff'}</small></span>
          </div>
        </aside>

        <div className="ops-main">
          <header className="ops-top">
            <button className="ops-burger" aria-label="Open menu" onClick={() => setOpen(true)}>
              <span /><span /><span />
            </button>
            <h1>{title}</h1>
            {crumb && <span className="crumb">{crumb}</span>}
            {locations}
            <button className="ops-btn" style={{ marginLeft: locations ? 10 : 'auto' }} onClick={logout}>Sign out</button>
          </header>
          <div className="ops-body">{children}</div>
        </div>
      </div>
    </div>
  );
}
