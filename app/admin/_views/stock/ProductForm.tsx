'use client';

import { useState, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import { stockTxn, type StockOp } from '@/lib/stockActions';
import { storableImageUrl } from '@/lib/productImageStore';
import { DEFAULT_COMPANY_ID, type Product, type LocationInfo } from '@/lib/types';

function errMsg(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (e && typeof e === 'object') { const o = e as { message?: string; details?: string }; return [o.message, o.details].filter(Boolean).join(' · ') || JSON.stringify(e); }
  return String(e);
}
function genSKU(type: string, brand: string, id: number): string {
  if (!type && !brand) return '';
  const clean = (s: string, n: number) => s.replace(/[ -]/g, '').slice(0, n).toUpperCase();
  return String(id).padStart(4, '0') + '-' + clean(type, 3) + clean(brand, 4);
}

export default function ProductForm({
  editing, products, locations, onClose, onSaved,
}: {
  editing: Product | null; products: Product[]; locations: LocationInfo[]; onClose: () => void; onSaved: (msg: string) => void;
}) {
  const [name, setName] = useState(editing?.product_name ?? '');
  const [type, setType] = useState(editing?.type ?? '');
  const [brand, setBrand] = useState(editing?.brand ?? '');
  const [model, setModel] = useState(editing?.model ?? '');
  const [uom, setUom] = useState(editing?.unit_of_measure ?? 'Piece');
  const [unitType, setUnitType] = useState<'piece' | 'box'>(editing?.unit_type === 'box' ? 'box' : 'piece');
  const [ppb, setPpb] = useState(editing?.pieces_per_box != null ? String(editing.pieces_per_box) : '');
  const [buy, setBuy] = useState(editing?.buying_price != null ? String(editing.buying_price) : '');
  const [sell, setSell] = useState(editing?.selling_price != null ? String(editing.selling_price) : '');
  const [boxPrice, setBoxPrice] = useState(editing?.box_selling_price != null ? String(editing.box_selling_price) : '');
  const [pcsPerPack, setPcsPerPack] = useState(editing?.pcs_per_pack != null ? String(editing.pcs_per_pack) : '');
  const [packsPerBox, setPacksPerBox] = useState(editing?.packs_per_box != null ? String(editing.packs_per_box) : '');
  const [packPrice, setPackPrice] = useState(editing?.pack_selling_price != null ? String(editing.pack_selling_price) : '');
  const [reorder, setReorder] = useState(editing?.reorder_level ? String(editing.reorder_level) : '');
  const [image, setImage] = useState<string | null>(editing?.image_url ?? null);
  const [locStock, setLocStock] = useState<Record<number, string>>(() => Object.fromEntries(locations.map(l => [l.location_id, ''])));
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const isBox = unitType === 'box';
  // When both pack figures are set, one box = pcs/pack × packs/box pieces, and
  // that product becomes pieces_per_box (overriding the manual field above).
  const packPpb = (parseInt(pcsPerPack) || 0) * (parseInt(packsPerBox) || 0);
  const acTypes = Array.from(new Set(products.map(p => p.type).filter(Boolean))).sort() as string[];
  const acBrands = Array.from(new Set(products.map(p => p.brand).filter(Boolean))).sort() as string[];
  const dup = !editing && name.trim() && products.find(p => p.product_name.trim().toLowerCase() === name.trim().toLowerCase());

  function pickImage(file: File) {
    if (!file.type.startsWith('image/')) { setErr('Pick an image file'); return; }
    if (file.size > 10 * 1024 * 1024) { setErr('Image too large (max 10MB)'); return; }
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
        setImage(du);
      };
      img.src = e.target?.result as string;
    };
    r.readAsDataURL(file);
  }

  async function save() {
    if (!name.trim()) { setErr('Product name is required'); return; }
    if (dup) { setErr('A product with this name already exists'); return; }
    setSaving(true); setErr('');
    const payload: Record<string, unknown> = {
      product_name: name.trim(), type: type.trim() || null, brand: brand.trim() || null, model: model.trim() || null,
      unit_of_measure: uom.trim() || 'Piece', unit_type: unitType,
      pieces_per_box: isBox ? (packPpb > 0 ? packPpb : (parseInt(ppb) || 1)) : null,
      pcs_per_pack: isBox && pcsPerPack.trim() ? (parseInt(pcsPerPack) || null) : null,
      packs_per_box: isBox && packsPerBox.trim() ? (parseInt(packsPerBox) || null) : null,
      pack_selling_price: isBox && packPrice.trim() ? (parseFloat(packPrice) || null) : null,
      buying_price: buy.trim() ? (parseFloat(buy) || null) : null,
      selling_price: sell.trim() ? (parseFloat(sell) || null) : null,
      box_selling_price: isBox && boxPrice.trim() ? (parseFloat(boxPrice) || null) : null,
      reorder_level: parseInt(reorder) || 0, active_status: true,
    };
    try {
      payload.image_url = await storableImageUrl(image);
      let pid: number;
      if (editing) {
        const { error } = await supabase.from('products').update(payload).eq('product_id', editing.product_id);
        if (error) throw error; pid = editing.product_id;
      } else {
        const { data, error } = await supabase.from('products').insert({ ...payload, stock_keeping_unit: null }).select('product_id').single();
        if (error || !data) throw error ?? new Error('No product returned');
        pid = (data as { product_id: number }).product_id;
        const sku = genSKU(type.trim(), brand.trim(), pid);
        if (sku) await supabase.from('products').update({ stock_keeping_unit: sku }).eq('product_id', pid);
        // Initial stock per location
        const ops: StockOp[] = [];
        for (const l of locations) {
          const n = parseInt(locStock[l.location_id] || '0') || 0;
          if (n <= 0) continue;
          const dq = isBox && parseInt(ppb) > 0 ? 0 : n;
          const db = isBox && parseInt(ppb) > 0 ? n : 0;
          ops.push({ product_id: pid, location_id: l.location_id, company_id: DEFAULT_COMPANY_ID, dq, db, mov_type: 'ADJUSTMENT_IN', mov_qty: isBox ? n * (parseInt(ppb) || 1) : n, mov_from: null, mov_to: l.location_id, reason: 'Initial stock' });
        }
        if (ops.length) await stockTxn(ops);
      }
      onSaved(editing ? 'Product updated' : 'Product added');
    } catch (e) { setErr('Error: ' + errMsg(e)); setSaving(false); }
  }

  async function del() {
    if (!editing) return;
    if (!confirm(`Delete "${editing.product_name}"? It's hidden from inventory and its stock cleared. History is kept.`)) return;
    setSaving(true);
    try {
      await supabase.from('products').update({ active_status: false }).eq('product_id', editing.product_id);
      await supabase.from('stock_by_location').delete().eq('product_id', editing.product_id);
      onSaved('Product deleted');
    } catch (e) { setErr('Could not delete: ' + errMsg(e)); setSaving(false); }
  }

  return (
    <div className="ops-overlay" onClick={onClose}>
      <div className="ops-modal" onClick={e => e.stopPropagation()}>
        <div className="mh"><h3>{editing ? 'Edit product' : 'Add product'}</h3><button className="x" onClick={onClose}>×</button></div>
        <div className="mb">
          <div className="ops-field">
            <label>Product photo (optional)</label>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              {image && /* eslint-disable-next-line @next/next/no-img-element */ <img src={image} alt="" data-lb style={{ width: 56, height: 56, objectFit: 'cover', borderRadius: 9, border: '1px solid var(--line)', cursor: 'zoom-in' }} />}
              <button className="ops-btn" onClick={() => fileRef.current?.click()}>{image ? 'Replace photo' : 'Upload photo'}</button>
              {image && <button className="ops-btn" onClick={() => setImage(null)}>Remove</button>}
              <input ref={fileRef} type="file" accept="image/*" hidden onChange={e => { if (e.target.files?.[0]) pickImage(e.target.files[0]); e.target.value = ''; }} />
            </div>
          </div>
          <div className="ops-grid-2">
            <div className="ops-field"><label>Name *</label><input value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Generator 5kVA" /></div>
            <div className="ops-field"><label>Type / category</label><input list="ac-type" value={type} onChange={e => setType(e.target.value)} placeholder="e.g. Generators" /><datalist id="ac-type">{acTypes.map(t => <option key={t} value={t} />)}</datalist></div>
          </div>
          {dup && <p style={{ color: 'var(--red)', fontSize: 12.5, margin: '-4px 0 10px' }}>⚠ &ldquo;{dup.product_name}&rdquo; already exists — adjust its stock instead.</p>}
          <div className="ops-grid-2">
            <div className="ops-field"><label>Brand</label><input list="ac-brand" value={brand} onChange={e => setBrand(e.target.value)} /><datalist id="ac-brand">{acBrands.map(b => <option key={b} value={b} />)}</datalist></div>
            <div className="ops-field"><label>Model</label><input value={model} onChange={e => setModel(e.target.value)} /></div>
          </div>
          <div className="ops-grid-2">
            <div className="ops-field"><label>Unit of measure</label><input value={uom} onChange={e => setUom(e.target.value)} placeholder="Piece / Litre / Set" /></div>
            <div className="ops-field"><label>Unit type</label><select value={unitType} onChange={e => setUnitType(e.target.value as 'piece' | 'box')}><option value="piece">Piece</option><option value="box">Box (multiple pieces)</option></select></div>
          </div>
          {isBox && (
            <>
              <div className="ops-grid-2">
                <div className="ops-field"><label>Pieces per box{packPpb > 0 ? ' (auto)' : ''}</label><input type="number" min="1" value={packPpb > 0 ? String(packPpb) : ppb} onChange={e => setPpb(e.target.value)} onWheel={e => e.currentTarget.blur()} disabled={packPpb > 0} title={packPpb > 0 ? 'Set from pcs/pack × packs/box below' : undefined} /></div>
                <div className="ops-field"><label>Box price (Ksh)</label><input type="number" min="0" value={boxPrice} onChange={e => setBoxPrice(e.target.value)} onWheel={e => e.currentTarget.blur()} /></div>
              </div>
              <label className="ops-lbl" style={{ marginTop: 2 }}>Pack <span style={{ fontWeight: 400, color: 'var(--ink-3)' }}>(optional — a pack is a smaller labelled unit inside the box)</span></label>
              <div className="ops-grid-2">
                <div className="ops-field"><label>Pieces per pack</label><input type="number" min="1" value={pcsPerPack} onChange={e => setPcsPerPack(e.target.value)} onWheel={e => e.currentTarget.blur()} placeholder="e.g. 2" /></div>
                <div className="ops-field"><label>Packs per box</label><input type="number" min="1" value={packsPerBox} onChange={e => setPacksPerBox(e.target.value)} onWheel={e => e.currentTarget.blur()} placeholder="e.g. 400" /></div>
              </div>
              <div className="ops-grid-2">
                <div className="ops-field"><label>Pack price (Ksh)</label><input type="number" min="0" value={packPrice} onChange={e => setPackPrice(e.target.value)} onWheel={e => e.currentTarget.blur()} /></div>
                <div className="ops-field" style={{ justifyContent: 'flex-end' }}>{packPpb > 0 && <span style={{ fontSize: 12.5, color: 'var(--ink-2)', paddingBottom: 9 }}>= {packPpb} pcs per box</span>}</div>
              </div>
            </>
          )}
          <div className="ops-grid-2">
            <div className="ops-field"><label>Buying price (Ksh)</label><input type="number" min="0" value={buy} onChange={e => setBuy(e.target.value)} onWheel={e => e.currentTarget.blur()} /></div>
            <div className="ops-field"><label>Selling price (Ksh)</label><input type="number" min="0" value={sell} onChange={e => setSell(e.target.value)} onWheel={e => e.currentTarget.blur()} /></div>
          </div>
          <div className="ops-field"><label>Reorder level</label><input type="number" min="0" value={reorder} placeholder="0" onFocus={e => e.currentTarget.select()} onChange={e => setReorder(e.target.value)} onWheel={e => e.currentTarget.blur()} /></div>
          {!editing && (
            <div className="ops-field">
              <label>Initial stock per location ({isBox ? 'boxes' : 'pieces'})</label>
              {locations.map(l => (
                <div key={l.location_id} style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
                  <span style={{ flex: 1, fontSize: 13, color: 'var(--ink-2)' }}>{l.location_name}</span>
                  <input style={{ width: 110 }} type="number" min="0" value={locStock[l.location_id] ?? ''} placeholder="0" onFocus={e => e.currentTarget.select()} onChange={e => setLocStock(s => ({ ...s, [l.location_id]: e.target.value }))} onWheel={e => e.currentTarget.blur()} />
                </div>
              ))}
            </div>
          )}
          {editing && <button className="ops-mini no" style={{ marginTop: 4 }} onClick={del} disabled={saving}>Delete product</button>}
          {err && <p style={{ color: 'var(--red)', fontSize: 13, marginTop: 8 }}>{err}</p>}
        </div>
        <div className="mf">
          <button className="ops-btn" style={{ flex: 1, justifyContent: 'center' }} onClick={onClose}>Cancel</button>
          <button className="ops-btn primary" style={{ flex: 1, justifyContent: 'center' }} disabled={saving || !!dup} onClick={save}>{saving ? 'Saving…' : editing ? 'Update product' : 'Add product'}</button>
        </div>
      </div>
    </div>
  );
}
