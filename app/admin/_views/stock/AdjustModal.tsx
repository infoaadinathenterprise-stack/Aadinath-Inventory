'use client';

import { useState } from 'react';
import { stockTxn, type StockOp } from '@/lib/stockActions';
import { buildAddOps, buildRemoveOps, buildTransferOps } from '@/lib/stockAdjust';
import { unitPieces, unitLabel, hasPackUnit, hasBulkUnit, type PosUnit } from '@/lib/posSale';
import type { Product, LocationInfo, StockByLoc } from '@/lib/types';

type Mode = 'add' | 'remove' | 'transfer';

export default function AdjustModal({
  product, locations, stockByLoc, boxByLoc, defaultLocationId, defaultMode = 'add', defaultUnit, onClose, onDone,
}: {
  product: Product; locations: LocationInfo[]; stockByLoc: StockByLoc; boxByLoc: StockByLoc;
  defaultLocationId: number; defaultMode?: Mode; defaultUnit?: PosUnit; onClose: () => void; onDone: (msg: string) => void;
}) {
  // Which units this product can be counted in — always pieces, plus pack / box
  // when those tiers are defined. Quantities entered in the chosen unit are
  // converted to pieces before the atomic stock op is built.
  const unitOk = (u: PosUnit) => u === 'piece' || (u === 'pack' && hasPackUnit(product)) || (u === 'box' && hasBulkUnit(product));
  const units: PosUnit[] = ['piece', ...(hasPackUnit(product) ? ['pack'] as const : []), ...(hasBulkUnit(product) ? ['box'] as const : [])];

  const [mode, setMode] = useState<Mode>(defaultMode);
  const [unit, setUnit] = useState<PosUnit>(defaultUnit && unitOk(defaultUnit) ? defaultUnit : 'piece');
  const [locationId, setLocationId] = useState(defaultLocationId);
  const [destId, setDestId] = useState(locations.find(l => l.location_id !== defaultLocationId)?.location_id ?? defaultLocationId);
  const [qty, setQty] = useState('1');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const per = unitPieces(product, unit);          // pieces in one of the chosen unit
  const ppb = product.pieces_per_box ?? 0;
  const pcs = stockByLoc[locationId]?.[product.product_id] ?? 0;
  const bx = boxByLoc[locationId]?.[product.product_id] ?? 0;
  const availPieces = pcs + bx * ppb;
  const availInUnit = per > 0 ? Math.floor(availPieces / per) : availPieces;
  const uLabel = unitLabel(product, unit).toLowerCase();

  async function apply() {
    const n = parseInt(qty, 10);
    if (!n || n <= 0) { setErr('Enter a quantity'); return; }
    if (mode === 'transfer' && destId === locationId) { setErr('Pick a different destination'); return; }
    const pieces = n * per;
    setSaving(true); setErr('');
    try {
      let ops: StockOp[];
      const why = reason.trim() || (mode === 'add' ? 'Stock added' : mode === 'remove' ? 'Stock removed' : 'Transfer');
      if (mode === 'add') ops = buildAddOps(product, locationId, pieces, why);
      else if (mode === 'remove') ops = buildRemoveOps(product, locationId, pieces, pcs, bx, why);
      else ops = buildTransferOps(product, locationId, destId, pieces, pcs, bx, why);
      await stockTxn(ops);
      const label = `${n} ${uLabel}${n === 1 ? '' : 's'}`;
      onDone(mode === 'add' ? `Added ${label}` : mode === 'remove' ? `Removed ${label}` : `Moved ${label}`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed');
      setSaving(false);
    }
  }

  return (
    <div className="ops-overlay" onClick={onClose}>
      <div className="ops-modal" style={{ maxWidth: 440 }} onClick={e => e.stopPropagation()}>
        <div className="mh"><h3>Adjust stock · {product.product_name}</h3><button className="x" onClick={onClose}>×</button></div>
        <div className="mb">
          <div className="ops-seg" style={{ marginBottom: 14 }}>
            {(['add', 'remove', 'transfer'] as Mode[]).map(m => (
              <button key={m} className={mode === m ? 'on' : ''} onClick={() => setMode(m)}>{m === 'add' ? 'Add' : m === 'remove' ? 'Remove' : 'Transfer'}</button>
            ))}
          </div>
          <div className="ops-field">
            <label>{mode === 'transfer' ? 'From location' : 'Location'}</label>
            <select value={locationId} onChange={e => setLocationId(Number(e.target.value))}>
              {locations.map(l => <option key={l.location_id} value={l.location_id}>{l.location_name}</option>)}
            </select>
            <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 4 }}>In stock here: <b>{availInUnit}</b> {uLabel}{availInUnit === 1 ? '' : 's'}{per > 1 ? ` (${availPieces} pcs)` : ''}</div>
          </div>
          {mode === 'transfer' && (
            <div className="ops-field">
              <label>To location</label>
              <select value={destId} onChange={e => setDestId(Number(e.target.value))}>
                {locations.filter(l => l.location_id !== locationId).map(l => <option key={l.location_id} value={l.location_id}>{l.location_name}</option>)}
              </select>
            </div>
          )}
          {units.length > 1 && (
            <div className="ops-field">
              <label>Count in</label>
              <div className="ops-seg">
                {units.map(u => <button key={u} className={unit === u ? 'on' : ''} style={{ textTransform: 'capitalize' }} onClick={() => setUnit(u)}>{unitLabel(product, u)}</button>)}
              </div>
            </div>
          )}
          <div className="ops-field">
            <label>Quantity ({uLabel}s)</label>
            <div className="ops-stepper">
              <button onClick={() => setQty(String(Math.max(1, (parseInt(qty) || 0) - 1)))}>−</button>
              <input className="ops-field" style={{ margin: 0 }} type="number" min="1" value={qty} onChange={e => setQty(e.target.value)} onWheel={e => e.currentTarget.blur()} />
              <button onClick={() => setQty(String((parseInt(qty) || 0) + 1))}>+</button>
            </div>
            {per > 1 && <div style={{ fontSize: 12, color: 'var(--ink-3)', marginTop: 4 }}>= {(parseInt(qty) || 0) * per} pieces</div>}
          </div>
          <div className="ops-field">
            <label>Reason (optional)</label>
            <input value={reason} onChange={e => setReason(e.target.value)} placeholder={mode === 'add' ? 'e.g. received from supplier' : mode === 'remove' ? 'e.g. damaged / write-off' : 'e.g. restock main store'} />
          </div>
          {err && <p style={{ color: 'var(--red)', fontSize: 13, margin: 0 }}>{err}</p>}
        </div>
        <div className="mf">
          <button className="ops-btn" style={{ flex: 1, justifyContent: 'center' }} onClick={onClose}>Cancel</button>
          <button className="ops-btn primary" style={{ flex: 1, justifyContent: 'center' }} disabled={saving} onClick={apply}>
            {saving ? 'Saving…' : mode === 'add' ? 'Add stock' : mode === 'remove' ? 'Remove stock' : 'Transfer'}
          </button>
        </div>
      </div>
    </div>
  );
}
