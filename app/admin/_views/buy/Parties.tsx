'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '@/lib/supabase';

type Kind = 'supplier' | 'transporter';
const META = {
  supplier: { table: 'suppliers', id: 'supplier_id', name: 'supplier_name', label: 'Supplier', plural: 'Suppliers' },
  transporter: { table: 'transporters', id: 'transporter_id', name: 'transporter_name', label: 'Transporter', plural: 'Transporters' },
} as const;

interface Party { id: number; name: string; phone: string | null; address: string | null; notes: string | null }
interface FormState { name: string; phone: string; address: string; notes: string }
const EMPTY: FormState = { name: '', phone: '', address: '', notes: '' };

export default function Parties() {
  const [kind, setKind] = useState<Kind>('supplier');
  const [lists, setLists] = useState<Record<Kind, Party[]>>({ supplier: [], transporter: [] });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [modal, setModal] = useState<{ editing: Party | null } | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null);
  const tt = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = (msg: string, ok: boolean) => { setToast({ msg, ok }); if (tt.current) clearTimeout(tt.current); tt.current = setTimeout(() => setToast(null), 2600); };

  const load = useCallback(async () => {
    const [s, t] = await Promise.all([
      supabase.from('suppliers').select('*').eq('active_status', true).order('supplier_name'),
      supabase.from('transporters').select('*').eq('active_status', true).order('transporter_name'),
    ]);
    setLists({
      supplier: (s.data ?? []).map(r => ({ id: r.supplier_id, name: r.supplier_name, phone: r.phone, address: r.address, notes: r.notes })),
      transporter: t.error ? [] : (t.data ?? []).map(r => ({ id: r.transporter_id, name: r.transporter_name, phone: r.phone, address: r.address, notes: r.notes })),
    });
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);

  const m = META[kind];
  const q = search.toLowerCase();
  const filtered = lists[kind].filter(p => !q || p.name.toLowerCase().includes(q) || (p.phone ?? '').includes(search) || (p.address ?? '').toLowerCase().includes(q));

  function openAdd() { setForm(EMPTY); setModal({ editing: null }); }
  function openEdit(p: Party) { setForm({ name: p.name, phone: p.phone ?? '', address: p.address ?? '', notes: p.notes ?? '' }); setModal({ editing: p }); }

  async function save() {
    if (!modal) return;
    if (!form.name.trim()) { show(`${m.label} name is required`, false); return; }
    setSaving(true);
    const payload = { [m.name]: form.name.trim(), phone: form.phone.trim() || null, address: form.address.trim() || null, notes: form.notes.trim() || null, active_status: true };
    const { error } = modal.editing
      ? await supabase.from(m.table).update(payload).eq(m.id, modal.editing.id)
      : await supabase.from(m.table).insert(payload);
    setSaving(false);
    if (error) { show('Error: ' + error.message, false); return; }
    show(modal.editing ? `${m.label} updated` : `${m.label} added`, true); setModal(null); load();
  }
  async function remove(p: Party) {
    if (!confirm(`Remove ${p.name}? Past records are kept.`)) return;
    const { error } = await supabase.from(m.table).update({ active_status: false }).eq(m.id, p.id);
    if (error) show('Error: ' + error.message, false); else { show(`${m.label} removed`, true); load(); }
  }

  return (
    <>
      <div className="ops-pagehead">
        <div><h2 style={{ fontSize: 17 }}>Suppliers &amp; transporters</h2><p>{lists.supplier.length} suppliers · {lists.transporter.length} transporters</p></div>
        <button className="ops-btn primary" onClick={openAdd}>+ Add {m.label.toLowerCase()}</button>
      </div>
      <div className="ops-seg" style={{ width: 280, marginBottom: 14 }}>
        {(['supplier', 'transporter'] as Kind[]).map(k => <button key={k} className={kind === k ? 'on' : ''} onClick={() => { setKind(k); setSearch(''); }}>{META[k].plural} ({lists[k].length})</button>)}
      </div>
      <div className="ops-search"><input className="ops-input" autoFocus placeholder={`Search ${m.plural.toLowerCase()}…`} value={search} onChange={e => setSearch(e.target.value)} /></div>

      {loading ? <div className="ops-spin" /> : filtered.length === 0 ? (
        <div className="ops-card"><div className="ops-empty">No {m.plural.toLowerCase()} yet.</div></div>
      ) : (
        <div className="ops-pgrid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(260px,1fr))' }}>
          {filtered.map(p => (
            <div className="ops-card" key={p.id}>
              <div style={{ padding: '14px 16px' }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 650, fontSize: 14 }}>{p.name}</div>
                    <div style={{ color: 'var(--ink-3)', fontSize: 12, marginTop: 2 }}>{[p.phone, p.address].filter(Boolean).join(' · ') || 'No contact'}</div>
                    {p.notes && <div style={{ color: 'var(--ink-3)', fontSize: 12, marginTop: 3 }}>{p.notes}</div>}
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button className="ops-btn" style={{ padding: '5px 9px' }} onClick={() => openEdit(p)}>Edit</button>
                    <button className="ops-mini no" onClick={() => remove(p)}>Remove</button>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {modal && (
        <div className="ops-overlay" onClick={() => setModal(null)}>
          <div className="ops-modal" style={{ maxWidth: 440 }} onClick={e => e.stopPropagation()}>
            <div className="mh"><h3>{modal.editing ? 'Edit' : 'Add'} {m.label.toLowerCase()}</h3><button className="x" onClick={() => setModal(null)}>×</button></div>
            <div className="mb">
              {(['name', 'phone', 'address', 'notes'] as const).map(f => (
                <div className="ops-field" key={f}>
                  <label>{f === 'name' ? `${m.label} name *` : f.charAt(0).toUpperCase() + f.slice(1)}</label>
                  <input value={form[f]} onChange={e => setForm(s => ({ ...s, [f]: e.target.value }))} onKeyDown={e => e.key === 'Enter' && f !== 'notes' && save()} placeholder={f === 'phone' ? '+254…' : ''} />
                </div>
              ))}
            </div>
            <div className="mf">
              <button className="ops-btn" style={{ flex: 1, justifyContent: 'center' }} onClick={() => setModal(null)}>Cancel</button>
              <button className="ops-btn primary" style={{ flex: 1, justifyContent: 'center' }} disabled={saving} onClick={save}>{saving ? 'Saving…' : modal.editing ? 'Update' : 'Add'}</button>
            </div>
          </div>
        </div>
      )}
      {toast && <div className={`ops-toast ${toast.ok ? 'ok' : 'err'}`}>{toast.msg}</div>}
    </>
  );
}
