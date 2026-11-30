'use client';

import { useState, useEffect, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import { DEFAULT_COMPANY_ID } from '@/lib/types';

export default function Company() {
  const [name, setName] = useState('');
  const [original, setOriginal] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null);
  const tt = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = (msg: string, ok: boolean) => { setToast({ msg, ok }); if (tt.current) clearTimeout(tt.current); tt.current = setTimeout(() => setToast(null), 2600); };

  useEffect(() => {
    supabase.from('companies').select('company_name').eq('company_id', DEFAULT_COMPANY_ID).single()
      .then(({ data }) => { const n = (data as { company_name?: string } | null)?.company_name ?? ''; setName(n); setOriginal(n); setLoading(false); });
  }, []);

  async function save() {
    if (!name.trim()) { show('Company name is required', false); return; }
    setSaving(true);
    const { error } = await supabase.from('companies').update({ company_name: name.trim() }).eq('company_id', DEFAULT_COMPANY_ID);
    setSaving(false);
    if (error) { show('Error: ' + error.message, false); return; }
    setOriginal(name.trim()); show('Company name saved', true);
  }

  if (loading) return <div className="ops-spin" />;

  return (
    <>
      <div className="ops-pagehead"><div><h2 style={{ fontSize: 17 }}>Company</h2><p>Shown on labels, receipts and the storefront</p></div></div>
      <div className="ops-card" style={{ maxWidth: 520, padding: 18 }}>
        <div className="ops-field"><label>Company name</label><input className="ops-input" value={name} onChange={e => setName(e.target.value)} /></div>
        <button className="ops-btn primary" disabled={saving || name.trim() === original} onClick={save} style={{ justifyContent: 'center', width: 160 }}>{saving ? 'Saving…' : 'Save'}</button>
      </div>
      {toast && <div className={`ops-toast ${toast.ok ? 'ok' : 'err'}`}>{toast.msg}</div>}
    </>
  );
}
