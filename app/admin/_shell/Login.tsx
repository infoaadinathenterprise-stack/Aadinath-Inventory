'use client';

import { useState, useRef, useEffect } from 'react';
import { login as apiLogin } from '@/lib/auth';
import '../_ui/ops.css';

export default function Login({ onSuccess }: { onSuccess: () => void }) {
  const [username, setUsername] = useState('');
  const [pin, setPin] = useState('');
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const userRef = useRef<HTMLInputElement>(null);

  useEffect(() => { userRef.current?.focus(); }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const u = username.trim(), p = pin.trim();
    if (!u || !p) { setErr('Enter username and PIN'); return; }
    setLoading(true); setErr('');
    try {
      const res = await apiLogin(u, p);
      if (res.ok) { onSuccess(); return; }
      setErr(res.error || 'Incorrect username or PIN'); setPin('');
    } finally { setLoading(false); }
  }

  return (
    <div className="ops-root" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20 }}>
      <form onSubmit={submit} style={{ width: '100%', maxWidth: 380, background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 16, boxShadow: '0 12px 40px rgba(16,24,40,.08)', padding: 30 }}>
        <div style={{ textAlign: 'center', marginBottom: 24 }}>
          <span style={{ width: 52, height: 52, borderRadius: 14, background: 'linear-gradient(135deg,#18a07c,#0f6e56)', color: '#fff', fontWeight: 800, fontSize: 17, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginBottom: 12 }}>JA</span>
          <div style={{ fontSize: 19, fontWeight: 750, letterSpacing: '-.01em' }}>Jay Aadinath Enterprises Ltd</div>
          <span className="ops-tag teal" style={{ marginTop: 8, display: 'inline-block', letterSpacing: '.12em' }}>STAFF PANEL</span>
        </div>
        <label style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--ink-3)', display: 'block', marginBottom: 6 }}>Username</label>
        <input ref={userRef} className="ops-input" value={username} autoComplete="username"
          onChange={e => { setUsername(e.target.value); setErr(''); }} placeholder="Enter your username" style={{ marginBottom: 14 }} />
        <label style={{ fontSize: 11, fontWeight: 700, letterSpacing: '.06em', textTransform: 'uppercase', color: 'var(--ink-3)', display: 'block', marginBottom: 6 }}>PIN / Password</label>
        <input className="ops-input" type="password" value={pin} autoComplete="current-password"
          onChange={e => { setPin(e.target.value); setErr(''); }} placeholder="Enter your PIN or password" />
        {err && <p style={{ color: 'var(--red)', fontSize: 13, margin: '10px 0 0' }}>{err}</p>}
        <button type="submit" className="ops-btn primary" disabled={loading}
          style={{ width: '100%', justifyContent: 'center', marginTop: 18, padding: '12px', fontSize: 14 }}>
          {loading ? 'Signing in…' : 'Sign In'}
        </button>
      </form>
    </div>
  );
}
