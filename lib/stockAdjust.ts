// Pure stock-adjust logic — builds atomic StockOps for add / remove / transfer
// at a location (box-aware). Applied via stock_txn. No UI.
import type { Product } from '@/lib/types';
import type { StockOp } from '@/lib/stockActions';
import { DEFAULT_COMPANY_ID } from '@/lib/types';

// Remove `qtyPieces` from a spot holding (pcs loose, bx boxes): drain loose
// first, break whole boxes only when loose runs out. Returns (dq, db) deltas.
function removeDeltas(pcs: number, bx: number, qtyPieces: number, ppb: number): { dq: number; db: number } {
  const fromLoose = Math.min(qtyPieces, pcs);
  const fromBox = qtyPieces - fromLoose;
  const boxesToBreak = ppb > 0 ? Math.ceil(fromBox / ppb) : 0;
  return { dq: -fromLoose + boxesToBreak * ppb - fromBox, db: -boxesToBreak };
}

export function buildAddOps(p: Product, locationId: number, qtyPieces: number, reason: string): StockOp[] {
  return [{
    product_id: p.product_id, location_id: locationId, company_id: DEFAULT_COMPANY_ID,
    dq: qtyPieces, db: 0, mov_type: 'ADJUSTMENT_IN', mov_qty: qtyPieces, mov_from: null, mov_to: locationId, reason,
  }];
}

export function buildRemoveOps(p: Product, locationId: number, qtyPieces: number, curPcs: number, curBx: number, reason: string): StockOp[] {
  const ppb = p.pieces_per_box ?? 0;
  if (qtyPieces > curPcs + curBx * ppb) throw new Error('Not enough stock to remove');
  const d = removeDeltas(curPcs, curBx, qtyPieces, ppb);
  return [{
    product_id: p.product_id, location_id: locationId, company_id: DEFAULT_COMPANY_ID,
    dq: d.dq, db: d.db, mov_type: 'ADJUSTMENT_OUT', mov_qty: qtyPieces, mov_from: locationId, mov_to: null, reason,
  }];
}

export function buildTransferOps(p: Product, srcId: number, dstId: number, qtyPieces: number, srcPcs: number, srcBx: number, reason: string): StockOp[] {
  const ppb = p.pieces_per_box ?? 0;
  if (qtyPieces > srcPcs + srcBx * ppb) throw new Error('Not enough at the source location');
  const d = removeDeltas(srcPcs, srcBx, qtyPieces, ppb);
  return [
    { product_id: p.product_id, location_id: srcId, company_id: DEFAULT_COMPANY_ID, dq: d.dq, db: d.db, mov_type: 'TRANSFER', mov_qty: qtyPieces, mov_from: srcId, mov_to: dstId, reason },
    { product_id: p.product_id, location_id: dstId, company_id: DEFAULT_COMPANY_ID, dq: qtyPieces, db: 0 },
  ];
}
