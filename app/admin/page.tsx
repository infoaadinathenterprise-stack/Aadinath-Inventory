'use client';

import { useState, useEffect } from 'react';
import { ROLE_KEY, type UserRole } from '@/lib/types';
import { isAuthenticated, logout as apiLogout } from '@/lib/auth';
import { supabase } from '@/lib/supabase';
import AdminShell from './_shell/AdminShell';
import Login from './_shell/Login';
import Dashboard from './_views/Dashboard';

export default function AdminPage() {
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [role, setRole] = useState<UserRole>('admin');
  const [pending, setPending] = useState(0);

  useEffect(() => {
    const ok = isAuthenticated();
    setAuthed(ok);
    if (ok) setRole((localStorage.getItem(ROLE_KEY) as UserRole) || 'admin');
    else apiLogout();
  }, []);

  useEffect(() => {
    if (!authed) return;
    supabase.from('stock_requests').select('request_id', { count: 'exact', head: true }).eq('status', 'PENDING')
      .then(({ count }) => setPending(count ?? 0));
  }, [authed]);

  function onLoginSuccess() {
    setRole((localStorage.getItem(ROLE_KEY) as UserRole) || 'admin');
    setAuthed(true);
  }

  if (authed === null) return <div className="ops-root" style={{ minHeight: '100dvh' }} />;
  if (!authed) return <Login onSuccess={onLoginSuccess} />;

  const crumb = new Date().toLocaleDateString('en-KE', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' });
  return (
    <AdminShell active="dashboard" title="Dashboard" crumb={crumb} role={role} badges={{ sell: pending }}>
      <Dashboard role={role} />
    </AdminShell>
  );
}
