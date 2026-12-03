'use client';

import { useState, useRef, useEffect } from 'react';
import { supabase } from '@/lib/supabase';
import { stockTxn, type StockOp } from '@/lib/stockActions';
import { storableImageUrl } from '@/lib/productImageStore';
import { DEFAULT_COMPANY_ID, type Product, type LocationInfo } from '@/lib/types';
import { buildAddOps } from '@/lib/stockAdjust';
import { savedBoxBarcode } from '@/lib/boxBarcode';
import { savedUnitCaption, loadSavedBoxes, savedUnitsByProduct, type SavedUnit } from '@/lib/savedBoxes';
import { LABEL_PRESETS, buildLabelJobs, queuePrintJob, waitForPrintJob, loadPrinterSettings } from '@/lib/wifiPrint';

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
  editing, products, locations, stockByLoc, onClose, onSaved,
}: {
  editing: Product | null; products: Product[]; locations: LocationInfo[]; stockByLoc: Record<number, Record<number, number>>; onClose: () => void; onSaved: (msg: string) => void;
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

  // Optional: physical packs/boxes to create as saved records with scannable BX
  // labels (the same records Stock → Boxes makes). Created right after the
  // product is saved, so a brand-new product can be set up and labelled in one go.
  const [showGroups, setShowGroups] = useState(false);
  const [grpMode, setGrpMode] = useState<'box' | 'pack'>('pack');
  const [grpLoc, setGrpLoc] = useState(locations[0]?.location_id ?? 1);
  const [grpRows, setGrpRows] = useState<{ key: number; pcs: string }[]>([{ key: 1, pcs: '' }]);
  const [grpPrice, setGrpPrice] = useState('');
  const [grpAddStock, setGrpAddStock] = useState(false);
  const grpKey = useRef(2);
  const [printer, setPrinter] = useState({ ip: '', port: '9100', preset: '40x30' });
  useEffect(() => { loadPrinterSettings().then(s => setPrinter(p => ({ ...p, ip: s.printerIp, port: s.printerPort }))); }, []);

  // Existing saved packs/boxes for the product being edited — shown so you can
  // see each one (type + pieces + BX id) and reprint its sticker.
  const [existingUnits, setExistingUnits] = useState<SavedUnit[]>([]);
  const [printingUnit, setPrintingUnit] = useState<number | null>(null);
  useEffect(() => {
    if (!editing) { setExistingUnits([]); return; }
    loadSavedBoxes().then(({ boxes, items }) => setExistingUnits(savedUnitsByProduct(boxes, items)[editing.product_id] ?? []));
  }, [editing]);

  async function reprintUnit(unit: SavedUnit) {
    if (!editing) return;
    setPrintingUnit(unit.boxId);
    try {
      const pr = LABEL_PRESETS.find(p => p.key === printer.preset) ?? LABEL_PRESETS[0];
      const jobs = await buildLabelJobs([{ product: editing, copies: 1, barcodeValue: savedBoxBarcode(unit.boxId), caption: savedUnitCaption(unit.kind, unit.pcs, unit.boxId) }], pr.widthMm, pr.heightMm);
      const jobId = await queuePrintJob(jobs, printer.ip, parseInt(printer.port) || 9100);
      await waitForPrintJob(jobId);
      setErr('');
    } catch (e) { setErr('Could not print BX' + unit.boxId + ': ' + errMsg(e)); }
    finally { setPrintingUnit(null); }
  }

  const isBox = unitType === 'box';
  // When both pack figures are set, one box = pcs/pack × packs/box pieces, and
  // that product becomes pieces_per_box (overriding the manual field above).
  const packPpb = (parseInt(pcsPerPack) || 0) * (parseInt(packsPerBox) || 0);
  const acTypes = Array.from(new Set(products.map(p => p.type).filter(Boolean))).sort() as string[];
  const acBrands = Array.from(new Set(products.map(p => p.brand).filter(Boolean))).sort() as string[];
  const dup = !editing && name.trim() && products.find(p => p.product_name.trim().toLowerCase() === name.trim().toLowerCase());

  // ── Packs & boxes to create (optional) ──────────────────────────────────────
  const isPackGrp = grpMode === 'pack';
  const grpCounts = grpRows.map(r => parseInt(r.pcs) || 0).filter(n => n > 0);
  // Default pack price = the pack price typed above, else selling × pcs/pack.
  const grpDefPack = packPrice.trim()
    ? (parseFloat(packPrice) || null)
    : (sell.trim() && (parseInt(pcsPerPack) || 0) > 0 ? (parseFloat(sell) || 0) * (parseInt(pcsPerPack) || 0) : null);
  const grpPackPrice = isPackGrp ? (grpPrice.trim() ? (parseFloat(grpPrice) || 0) : grpDefPack) : null;
  function setGrpRow(key: number, pcs: string) { setGrpRows(rs => rs.map(r => r.key === key ? { ...r, pcs } : r)); }
  function addGrpRow() { setGrpRows(rs => [...rs, { key: grpKey.current++, pcs: '' }]); }
  function rmGrpRow(key: number) { setGrpRows(rs => rs.length === 1 ? rs : rs.filter(r => r.key !== key)); }

  // Loose pieces free to pack/box up at a location = stock quantity minus pieces
  // already committed to active boxes (keeps SUM(box_items) ≤ quantity, 30_box_items).
  async function looseAt(productId: number, locId: number): Promise<number> {
    const quantity = stockByLoc[locId]?.[productId] ?? 0;
    const { data: boxesHere } = await supabase.from('product_boxes').select('box_id').eq('product_id', productId).eq('location_id', locId).in('status', ['sealed', 'open']);
    const ids = (boxesHere ?? []).map(b => (b as { box_id: number }).box_id);
    if (!ids.length) return quantity;
    const { data: bi } = await supabase.from('box_items').select('pcs').eq('product_id', productId).in('box_id', ids);
    return quantity - (bi ?? []).reduce((s, r) => s + ((r as { pcs: number }).pcs || 0), 0);
  }

  // Create the saved pack/box records, then print their BX labels. Returns a
  // short note for the success toast; never throws on a printer problem.
  async function createGroups(prod: Product): Promise<string> {
    const addStock = editing ? grpAddStock : true;  // a brand-new product's pieces always arrive with it
    const made: { id: number; pcs: number }[] = [];
    for (const pcs of grpCounts) {
      const { data: box, error: be } = await supabase.from('product_boxes')
        .insert({ location_id: grpLoc, status: 'sealed', product_id: prod.product_id, pcs, kind: grpMode, unit_price: isPackGrp ? grpPackPrice : null }).select('box_id').single();
      if (be || !box) throw be ?? new Error(`Could not create the ${grpMode}`);
      const boxId = (box as { box_id: number }).box_id;
      const { error: ie } = await supabase.from('box_items').insert({ box_id: boxId, product_id: prod.product_id, pcs });
      if (ie) throw ie;
      if (addStock) { const addOps = buildAddOps(prod, grpLoc, pcs, `${isPackGrp ? 'Packed' : 'Boxed'} into BX${boxId}`); if (addOps.length) await stockTxn(addOps); }
      made.push({ id: boxId, pcs });
    }
    const word = made.length === 1 ? (isPackGrp ? 'pack' : 'box') : (isPackGrp ? 'packs' : 'boxes');
    try {
      // Each sticker carries its caption ("Pack · 50 pcs · BX568") so packs of the
      // same product but different sizes can be told apart.
      const items = made.map(m => ({ product: prod, copies: 1, barcodeValue: savedBoxBarcode(m.id), caption: savedUnitCaption(grpMode === 'pack' ? 'pack' : 'box', m.pcs, m.id) }));
      const pr = LABEL_PRESETS.find(p => p.key === printer.preset) ?? LABEL_PRESETS[0];
      const jobs = await buildLabelJobs(items, pr.widthMm, pr.heightMm);
      const jobId = await queuePrintJob(jobs, printer.ip, parseInt(printer.port) || 9100);
      await waitForPrintJob(jobId);
      return ` · created ${made.length} ${word}, sent to printer ✓`;
    } catch {
      return ` · created ${made.length} ${word} (${made.map(m => 'BX' + m.id).join(', ')}) — reprint from Stock → Boxes`;
    }
  }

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
    const makingGroups = grpCounts.length > 0;
    if (makingGroups && isPackGrp && (grpPackPrice == null || grpPackPrice <= 0)) { setErr('Set a pack price for the packs (blank uses the Pack price above).'); return; }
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
      let prod: Product;
      if (editing) {
        // Carving from existing loose stock: check it's there before writing anything.
        if (makingGroups && !grpAddStock) {
          const loose = await looseAt(editing.product_id, grpLoc);
          const totalPcs = grpCounts.reduce((s, n) => s + n, 0);
          if (totalPcs > loose) { setErr(`Only ${loose} loose piece${loose === 1 ? '' : 's'} at that location to ${isPackGrp ? 'pack' : 'box'} up — tick “new goods” if these are arriving stock.`); setSaving(false); return; }
        }
        const { error } = await supabase.from('products').update(payload).eq('product_id', editing.product_id);
        if (error) throw error;
        prod = { ...editing, product_name: name.trim() };
      } else {
        const { data, error } = await supabase.from('products').insert({ ...payload, stock_keeping_unit: null }).select('product_id').single();
        if (error || !data) throw error ?? new Error('No product returned');
        const pid = (data as { product_id: number }).product_id;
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
        prod = { product_id: pid, product_name: name.trim(), stock_keeping_unit: sku || null } as Product;
      }
      const grpMsg = makingGroups ? await createGroups(prod) : '';
      onSaved((editing ? 'Product updated' : 'Product added') + grpMsg);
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
          <div style={{ borderTop: '1px solid var(--line)', marginTop: 12, paddingTop: 12 }}>
            <button type="button" className="ops-btn" style={{ width: '100%', justifyContent: 'space-between' }} onClick={() => setShowGroups(s => !s)} aria-expanded={showGroups}>
              <span>📦 Packs &amp; boxes {grpCounts.length > 0 ? `(${grpCounts.length} to make)` : '(optional)'}</span>
              <span>{showGroups ? '▲' : '▾'}</span>
            </button>
            {editing && existingUnits.length > 0 && (
              <div className="ops-card" style={{ padding: 10, marginTop: 8, marginBottom: 0 }}>
                <div style={{ fontSize: 12, fontWeight: 650, color: 'var(--ink-2)', marginBottom: 6 }}>Saved packs / boxes for this product</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {existingUnits.map(u => (
                    <div key={u.boxId} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                      <span className={`ops-tag ${u.kind === 'pack' ? 'amber' : 'gray'}`} style={{ textTransform: 'capitalize' }}>{u.kind}</span>
                      <span className="mono" style={{ fontWeight: 600 }}>{u.pcs} pcs</span>
                      <span className="mono" style={{ color: 'var(--ink-3)' }}>BX{u.boxId}</span>
                      {u.unitPrice != null && <span style={{ color: 'var(--ink-3)' }}>· Ksh {Math.round(u.unitPrice).toLocaleString('en-KE')}</span>}
                      <button type="button" className="ops-btn" style={{ marginLeft: 'auto', padding: '2px 10px' }} disabled={printingUnit != null} onClick={() => reprintUnit(u)}>{printingUnit === u.boxId ? 'Printing…' : '🖨 Print'}</button>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {showGroups && (
              <div className="ops-card" style={{ padding: 12, marginTop: 8, marginBottom: 0 }}>
                <div className="ops-seg" style={{ marginBottom: 10 }}>
                  {(['box', 'pack'] as const).map(m => <button key={m} type="button" className={grpMode === m ? 'on' : ''} style={{ textTransform: 'capitalize' }} onClick={() => setGrpMode(m)}>{m}</button>)}
                </div>
                <p style={{ fontSize: 12, color: 'var(--ink-3)', margin: '0 0 10' }}>
                  {isPackGrp
                    ? <>Each becomes a saved <b>pack</b> with a scannable <code>BX</code> label that sells the whole pack at the pack price.</>
                    : <>Each becomes a saved <b>box</b> (e.g. the 5 left over from a box of 20) with a scannable <code>BX</code> label that sells at the piece price.</>}
                </p>
                <div className="ops-grid-2">
                  <div className="ops-field"><label>Location</label><select value={grpLoc} onChange={e => setGrpLoc(Number(e.target.value))}>{locations.map(l => <option key={l.location_id} value={l.location_id}>{l.location_name}</option>)}</select></div>
                  {isPackGrp && <div className="ops-field"><label>Pack price (Ksh)</label><input type="number" min="0" value={grpPrice} placeholder={grpDefPack != null ? String(grpDefPack) : 'price per pack'} onFocus={e => e.currentTarget.select()} onChange={e => setGrpPrice(e.target.value)} onWheel={e => e.currentTarget.blur()} /></div>}
                </div>
                <label className="ops-lbl" style={{ textTransform: 'capitalize' }}>{isPackGrp ? 'Packs' : 'Boxes'} to make <span style={{ fontWeight: 400, color: 'var(--ink-3)' }}>(pieces in each)</span></label>
                {grpRows.map(r => (
                  <div key={r.key} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                    <input type="number" min="1" value={r.pcs} placeholder="pcs" onFocus={e => e.currentTarget.select()} onChange={e => setGrpRow(r.key, e.target.value)} onWheel={e => e.currentTarget.blur()} style={{ flex: 1, border: '1px solid var(--line)', borderRadius: 8, padding: '8px 10px', fontFamily: 'inherit' }} />
                    {grpRows.length > 1 && <button type="button" className="cx" onClick={() => rmGrpRow(r.key)} aria-label="Remove">×</button>}
                  </div>
                ))}
                <button type="button" className="ops-btn" onClick={addGrpRow} style={{ marginTop: 2 }}>+ Another {isPackGrp ? 'pack' : 'box'}</button>
                {editing ? (
                  <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, cursor: 'pointer', margin: '12px 0 0' }}>
                    <input type="checkbox" checked={grpAddStock} onChange={e => setGrpAddStock(e.target.checked)} /> These are new goods — add the pieces to stock
                  </label>
                ) : (
                  <p style={{ fontSize: 11.5, color: 'var(--ink-3)', margin: '12px 0 0' }}>The pieces in these {isPackGrp ? 'packs' : 'boxes'} are added to the new product’s stock. They print and save when you add the product.</p>
                )}
              </div>
            )}
          </div>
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
