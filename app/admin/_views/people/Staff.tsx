'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { staffApi } from '@/lib/auth';

interface AppUser { user_id: number; full_name: string; email: string | null; role: 'admin' | 'staff'; active_status: boolean }

export default function Staff() {
  const [users, setUsers] = useState<AppUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState(''); const [email, setEmail] = useState(''); const [pin, setPin] = useState(''); const [role, setRole] = useState<'admin' | 'staff'>('staff');
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null);
  const tt = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = (msg: string, ok: boolean) => { setToast({ msg, ok }); if (tt.current) clearTimeout(tt.current); tt.current = setTimeout(() => setToast(null), 2800); };

  const load = useCallback(async () => {
    const res = await staffApi<{ users: AppUser[] }>('list');
    if (!res.ok) show(res.error || 'Could not load staff', false);
    setUsers((res.data?.users ?? []) as AppUser[]);
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !pin.trim()) { show('Name and PIN are required', false); return; }
    setSaving(true);
    const res = await staffApi('create', { full_name: name.trim(), email: email.trim() || null, pin: pin.trim(), role });
    setSaving(false);
    if (!res.ok) { show(res.error || 'Error adding user', false); return; }
    show(`${name} added`, true); setName(''); setEmail(''); setPin(''); setRole('staff'); setShowForm(false); load();
  }
  async function toggle(u: AppUser) {
    const res = await staffApi('set-active', { user_id: u.user_id, active: !u.active_status });
    if (!res.ok) { show(res.error || 'Could not update', false); return; }
    setUsers(us => us.map(m => m.user_id === u.user_id ? { ...m, active_status: !m.active_status } : m));
    show(u.active_status ? 'Deactivated' : 'Activated', true);
  }
  async function resetPin(u: AppUser) {
    const p = window.prompt(`New PIN for ${u.full_name}:`);
    if (!p?.trim()) return;
    const res = await staffApi('reset-pin', { user_id: u.user_id, pin: p.trim() });
    show(res.ok ? `PIN updated for ${u.full_name}` : (res.error || 'Could not reset PIN'), res.ok);
  }

  const inputCls = 'ops-input';

  return (
    <>
      <div className="ops-pagehead">
        <div><h2 style={{ fontSize: 17 }}>Staff accounts</h2><p>{users.length} member{users.length === 1 ? '' : 's'}</p></div>
        <button className="ops-btn primary" onClick={() => setShowForm(s => !s)}>{showForm ? '× Cancel' : '+ Add staff'}</button>
      </div>

      {showForm && (
        <form onSubmit={add} className="ops-card" style={{ marginBottom: 14, padding: 16 }}>
          <div className="ops-grid-2">
            <div className="ops-field"><label>Full name *</label><input className={inputCls} value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Grace Otieno" /></div>
            <div className="ops-field"><label>Email (optional)</label><input className={inputCls} type="email" value={email} onChange={e => setEmail(e.target.value)} /></div>
            <div className="ops-field"><label>PIN / password *</label><input className={inputCls} type="password" value={pin} onChange={e => setPin(e.target.value)} /></div>
            <div className="ops-field"><label>Role</label><select className={inputCls} value={role} onChange={e => setRole(e.target.value as 'admin' | 'staff')}><option value="staff">Staff</option><option value="admin">Admin</option></select></div>
          </div>
          <button type="submit" className="ops-btn primary" disabled={saving} style={{ width: '100%', justifyContent: 'center' }}>{saving ? 'Adding…' : 'Add member'}</button>
        </form>
      )}

      <div className="ops-card" style={{ marginBottom: 14, padding: '12px 16px', background: 'var(--amber-50)', borderColor: '#f0d9b8' }}>
        <div style={{ fontSize: 12.5, color: 'var(--amber)' }}><b>Staff</b> see Dashboard, Sell (POS + Approvals) and Stock (Audit). <b>Admins</b> get everything. Staff log in with their full name or email + PIN.</div>
      </div>

      {loading ? <div className="ops-spin" /> : (
        <div className="ops-card">
          {users.map(m => (
            <div className="ops-row" key={m.user_id} style={!m.active_status ? { opacity: .55 } : undefined}>
              <span className="pic" style={{ background: m.role === 'admin' ? 'var(--amber-50)' : 'var(--teal-50)', color: m.role === 'admin' ? 'var(--amber)' : 'var(--teal)', fontWeight: 800 }}>{m.full_name.charAt(0).toUpperCase()}</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="nm">{m.full_name} <span className={`ops-tag ${m.role === 'admin' ? 'amber' : 'teal'}`}>{m.role}</span>{!m.active_status && <span className="ops-tag red" style={{ marginLeft: 4 }}>inactive</span>}</div>
                <div className="mt">{m.email ?? 'No email'}</div>
              </div>
              <div className="ops-act">
                <button className="ops-mini" style={{ borderColor: 'var(--line)', color: 'var(--ink-2)' }} onClick={() => resetPin(m)}>Reset PIN</button>
                <button className={`ops-mini ${m.active_status ? 'no' : 'ok'}`} onClick={() => toggle(m)}>{m.active_status ? 'Deactivate' : 'Activate'}</button>
              </div>
            </div>
          ))}
          {users.length === 0 && <div className="ops-empty">No users.</div>}
        </div>
      )}
      {toast && <div className={`ops-toast ${toast.ok ? 'ok' : 'err'}`}>{toast.msg}</div>}
    </>
  );
}
