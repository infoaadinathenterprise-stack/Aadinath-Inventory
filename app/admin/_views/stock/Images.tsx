'use client';

import { useState, useMemo, useRef, useCallback } from 'react';
import { useProducts } from '@/lib/hooks/useProducts';
import { supabase } from '@/lib/supabase';
import { productImageDataUrl } from '@/lib/productImage';
import { isInlinePhoto, uploadProductPhoto } from '@/lib/productImageStore';
import type { Product } from '@/lib/types';

export default function Images() {
  const { products, loading, refresh } = useProducts();
  const [category, setCategory] = useState('All');
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [savingId, setSavingId] = useState<number | null>(null);
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const activeId = useRef<number | null>(null);
  const tt = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback((msg: string, ok: boolean) => { setToast({ msg, ok }); if (tt.current) clearTimeout(tt.current); tt.current = setTimeout(() => setToast(null), 2800); }, []);

  const active = useMemo(() => products.filter(p => p.active_status !== false), [products]);
  const categories = useMemo(() => ['All', ...Array.from(new Set(active.map(p => p.type).filter(Boolean))).sort() as string[]], [active]);
  const visible = useMemo(() => active.filter(p => (category === 'All' || p.type === category) && (!onlyMissing || !p.image_url)).sort((a, b) => a.product_name.localeCompare(b.product_name)), [active, category, onlyMissing]);
  const targets = useMemo(() => (onlyMissing ? active.filter(p => !p.image_url) : active), [active, onlyMissing]);

  function compress(file: File): Promise<string> {
    return new Promise((res, rej) => {
      if (!file.type.startsWith('image/')) return rej(new Error('Pick an image file'));
      const r = new FileReader();
      r.onload = e => {
        const img = new window.Image();
        img.onload = () => {
          const MAX = 600; let w = img.width, h = img.height;
          if (w > MAX || h > MAX) { if (w > h) { h = Math.round(h * MAX / w); w = MAX; } else { w = Math.round(w * MAX / h); h = MAX; } }
          const c = document.createElement('canvas'); c.width = w; c.height = h;
          c.getContext('2d')?.drawImage(img, 0, 0, w, h);
          let q = 0.75, du = c.toDataURL('image/jpeg', q);
          while (du.split(',')[1].length * 0.75 > 250_000 && q > 0.4) { q -= 0.1; du = c.toDataURL('image/jpeg', q); }
          res(du);
        };
        img.onerror = () => rej(new Error('Bad image'));
        img.src = e.target?.result as string;
      };
      r.readAsDataURL(file);
    });
  }

  async function onPick(file: File) {
    const pid = activeId.current; if (pid == null) return;
    setSavingId(pid);
    try {
      const du = await compress(file);
      const url = await uploadProductPhoto(du);
      const { error } = await supabase.from('products').update({ image_url: url }).eq('product_id', pid);
      if (error) throw error;
      show('Photo saved', true); refresh();
    } catch (e) { show(e instanceof Error ? e.message : 'Upload failed', false); } finally { setSavingId(null); }
  }

  async function generateAll() {
    if (targets.length === 0) { show('Nothing to generate', false); return; }
    setBusy(true); setProgress(0);
    const CHUNK = 12; let done = 0, failed = 0;
    for (let i = 0; i < targets.length; i += CHUNK) {
      const chunk = targets.slice(i, i + CHUNK);
      await Promise.all(chunk.map(async (p: Product) => {
        const url = productImageDataUrl(p);
        const { error } = await supabase.from('products').update({ image_url: url }).eq('product_id', p.product_id);
        if (error) failed++;
      }));
      done += chunk.length; setProgress(Math.round((done / targets.length) * 100));
    }
    setBusy(false);
    show(failed ? `Generated ${done - failed}, ${failed} failed` : `Generated images for ${done} products`, !failed);
    refresh();
  }

  if (loading && products.length === 0) return <div className="ops-spin" />;

  return (
    <>
      <div className="ops-pagehead">
        <div><h2 style={{ fontSize: 17 }}>Product images</h2><p>Upload a photo per product, or generate clean branded graphics</p></div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <label style={{ fontSize: 13, color: 'var(--ink-2)', display: 'flex', gap: 6, alignItems: 'center' }}>
            <input type="checkbox" checked={onlyMissing} onChange={e => setOnlyMissing(e.target.checked)} /> Only without an image
          </label>
          <button className="ops-btn primary" disabled={busy} onClick={generateAll}>{busy ? `Generating ${progress}%` : `Generate & save (${targets.length})`}</button>
        </div>
      </div>
      <div className="ops-chips">{categories.map(c => <span key={c} className={`ops-chip${category === c ? ' on' : ''}`} onClick={() => setCategory(c)}>{c}</span>)}</div>

      <div className="ops-pgrid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(150px,1fr))' }}>
        {visible.map(p => (
          <div className="ops-prod" key={p.product_id} style={{ cursor: 'default' }}>
            <div className="thumb" style={{ height: 110, position: 'relative' }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.image_url ?? productImageDataUrl(p)} alt="" onError={e => { e.currentTarget.onerror = null; e.currentTarget.src = productImageDataUrl(p); }} />
              {isInlinePhoto(p.image_url) && <span className="ops-tag amber" style={{ position: 'absolute', top: 6, left: 6 }}>inline</span>}
            </div>
            <div className="pn" style={{ marginTop: 8 }}>{p.product_name}</div>
            <button className="ops-btn" style={{ width: '100%', justifyContent: 'center', marginTop: 8 }} disabled={savingId === p.product_id}
              onClick={() => { activeId.current = p.product_id; fileRef.current?.click(); }}>
              {savingId === p.product_id ? 'Saving…' : p.image_url ? 'Replace photo' : 'Upload photo'}
            </button>
          </div>
        ))}
      </div>
      {visible.length === 0 && <div className="ops-empty">No products match.</div>}

      <input ref={fileRef} type="file" accept="image/*" hidden onChange={e => { if (e.target.files?.[0]) onPick(e.target.files[0]); e.target.value = ''; }} />
      {toast && <div className={`ops-toast ${toast.ok ? 'ok' : 'err'}`}>{toast.msg}</div>}
    </>
  );
}
