'use client';

import { useState, useEffect, type ReactNode } from 'react';
import { ROLE_KEY, type UserRole } from '@/lib/types';
import { isAuthenticated, logout as apiLogout } from '@/lib/auth';
import AdminShell from './AdminShell';

type HubId = 'dashboard' | 'sell' | 'stock' | 'buy' | 'people';

// Auth gate for the hub routes: unauthenticated users bounce to /admin
// (the login screen); staff hitting an admin-only hub bounce to /admin too.
export default function HubShell({
  active, title, crumb, locations, requireAdmin, children,
}: {
  active: HubId; title: string; crumb?: string; locations?: ReactNode; requireAdmin?: boolean; children: ReactNode;
}) {
  const [role, setRole] = useState<UserRole | null>(null);

  useEffect(() => {
    if (!isAuthenticated()) { apiLogout(); window.location.href = '/admin'; return; }
    const r = (localStorage.getItem(ROLE_KEY) as UserRole) || 'admin';
    if (requireAdmin && r !== 'admin') { window.location.href = '/admin'; return; }
    setRole(r);
  }, [requireAdmin]);

  if (!role) return <div className="ops-root"><div className="ops-spin" /></div>;

  return <AdminShell active={active} title={title} crumb={crumb} locations={locations} role={role}>{children}</AdminShell>;
}
