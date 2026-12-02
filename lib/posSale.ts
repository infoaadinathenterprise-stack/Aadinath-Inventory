// Pure POS sale logic — builds the atomic stock operations + sale payload for a
// cart, reused by the redesigned POS. No UI, no React. Single company
// (Jay Aadinath Enterprises Ltd). Mirrors the proven old-POS math: deduct from
// the sale location first, overflow to other locations, auto-deduct components,
// split boxes/loose correctly. The DB applies these deltas atomically (stock_txn).
import type { Product, LocationInfo, StockByLoc, ComponentMap } from '@/lib/types';
import type { StockOp, SalePayload } from '@/lib/stockActions';
import { DEFAULT_COMPANY_ID } from '@/lib/types';
import { localDay } from '@/lib/day';

export type PosUnit = 'piece' | 'pack' | 'box';

export interface CartLine {
  lineId: number;      // unique per cart row (lets the same product appear twice)
  product: Product;
  qty: number;
  unit: PosUnit;
  sellPrice: number | null;
  unticked: number[];  // component_product_ids NOT to deduct
  boxId?: number;      // set when this row sells pieces FROM a scanned box/pack
  boxPcs?: number;     // that box's remaining pieces (qty cap)
  kind?: 'box' | 'pack'; // 'pack' = a scanned pack record, sold whole at flatPrice
  flatPrice?: number;  // whole-line price (a pack sells for this, not sellPrice × qty)
}

// (dq, db) deltas when removing `qty` of `unit` from a spot holding (pcs, bx).
// Piece mode drains loose first, breaking a box only when loose runs out.
function deductDeltas(pcs: number, bx: number, qty: number, unit: PosUnit, ppb: number): { dq: number; db: number } {
  if (unit === 'box') {
    const fromWhole = Math.min(qty, bx);
    const rem = qty - fromWhole;
    return { dq: -(rem * ppb), db: -fromWhole };
  }
  const fromLoose = Math.min(qty, pcs);
  const fromBoxPieces = qty - fromLoose;
  const boxesToBreak = ppb > 0 ? Math.ceil(fromBoxPieces / ppb) : 0;
  return { dq: -fromLoose + boxesToBreak * ppb - fromBoxPieces, db: -boxesToBreak };
}

export function unitLabel(p: Product, u: PosUnit): string {
  if (u === 'box') return (p.display_unit?.trim()) || 'Box';
  if (u === 'pack') return 'Pack';
  return (p.unit_of_measure?.trim()) || 'Piece';
}

// Pieces represented by one of `unit` for this product. Falls back to 1 when the
// tier isn't defined, so an undefined unit degrades to a piece sale.
export function unitPieces(p: Product, u: PosUnit): number {
  if (u === 'box') return p.pieces_per_box || 1;
  if (u === 'pack') return p.pcs_per_pack || 1;
  return 1;
}

export function hasBulkUnit(p: Product): boolean { return (p.pieces_per_box ?? 0) > 0; }
export function hasPackUnit(p: Product): boolean { return (p.pcs_per_pack ?? 0) > 0; }

type Comp = { component_product_id: number; quantity: number; choice_group: string | null; price: number | null };

// Default component selection for a product: untick all-but-the-first alternative
// in each choice-group (always-deduct components stay ticked). Returns the
// unticked component ids, so only one option per group is deducted by default.
export function defaultUnticked(comps: Comp[]): number[] {
  const byGroup: Record<string, number[]> = {};
  for (const c of comps) if (c.choice_group) (byGroup[c.choice_group] ??= []).push(c.component_product_id);
  const out: number[] = [];
  for (const ids of Object.values(byGroup)) ids.slice(1).forEach(id => out.push(id));
  return out;
}

// Sell price implied by the picked choice-group options (exactly one ticked per
// group, carrying a price). Null when no picked option has a price, so the
// caller keeps the base price.
export function choiceSellPrice(comps: Comp[], unticked: number[]): number | null {
  const byGroup: Record<string, Comp[]> = {};
  for (const c of comps) if (c.choice_group && !unticked.includes(c.component_product_id)) (byGroup[c.choice_group] ??= []).push(c);
  const picks = Object.values(byGroup).filter(g => g.length === 1).map(g => g[0]).filter(c => c.price != null);
  if (picks.length === 0) return null;
  return picks.reduce((s, c) => s + (c.price ?? 0), 0);
}

export function defaultSellPrice(p: Product, unit: PosUnit): number | null {
  if (unit === 'box') {
    if (p.box_selling_price != null) return p.box_selling_price;
    const ppb = p.pieces_per_box ?? 0;
    if (p.selling_price != null && ppb > 0) return p.selling_price * ppb;
    return null;
  }
  if (unit === 'pack') {
    if (p.pack_selling_price != null) return p.pack_selling_price;
    const n = p.pcs_per_pack ?? 0;
    if (p.selling_price != null && n > 0) return p.selling_price * n;
    return null;
  }
  return p.selling_price ?? null;
}

// Total sellable pieces of a product across all locations.
export function totalPieces(pid: number, ppb: number, locations: LocationInfo[], stockByLoc: StockByLoc, boxByLoc: StockByLoc): number {
  return locations.reduce((s, l) => s + (stockByLoc[l.location_id]?.[pid] ?? 0) + (boxByLoc[l.location_id]?.[pid] ?? 0) * ppb, 0);
}

export function maxForProduct(p: Product, unit: PosUnit, locations: LocationInfo[], stockByLoc: StockByLoc, boxByLoc: StockByLoc): number {
  const ppb = p.pieces_per_box ?? 0;
  const perPack = p.pcs_per_pack ?? 0;
  const pool = totalPieces(p.product_id, ppb, locations, stockByLoc, boxByLoc);
  if (unit === 'box' && ppb > 0) return Math.floor(pool / ppb);
  if (unit === 'pack' && perPack > 0) return Math.floor(pool / perPack);
  return pool;
}

interface Ctx {
  locationId: number;
  locations: LocationInfo[];
  stockByLoc: StockByLoc;
  boxByLoc: StockByLoc;
  products: Product[];
  componentMap: ComponentMap;
}

// Build the atomic stock ops for selling one cart line. Pure; throws a clear
// message when there isn't enough of the product or a component. `work` carries
// running stock so several lines sharing a component don't double-spend.
export function buildSellOps(line: CartLine, ctx: Ctx, work: Map<string, { pcs: number; bx: number }> = new Map()): StockOp[] {
  const { product: p, qty, unit, sellPrice, unticked } = line;
  const { locationId, locations, stockByLoc, boxByLoc, products, componentMap } = ctx;
  const ops: StockOp[] = [];
  const ppb = p.pieces_per_box ?? 0;
  const isBox = unit === 'box' && ppb > 0;
  const movPieces = qty * unitPieces(p, unit);
  const locName = locations.find(l => l.location_id === locationId)?.location_name ?? '';

  const at = (pid: number, lId: number) => work.get(`${pid}:${lId}`) ?? { pcs: stockByLoc[lId]?.[pid] ?? 0, bx: boxByLoc[lId]?.[pid] ?? 0 };
  const totalOf = (pid: number, pPpb: number) => locations.reduce((s, l) => { const x = at(pid, l.location_id); return s + x.pcs + x.bx * pPpb; }, 0);
  const ppbOf = (pid: number) => products.find(x => x.product_id === pid)?.pieces_per_box ?? 0;
  const nameOf = (pid: number) => products.find(x => x.product_id === pid)?.product_name ?? `#${pid}`;

  if (movPieces > totalOf(p.product_id, ppb)) {
    throw new Error(`Only ${totalOf(p.product_id, ppb)} ${unitLabel(p, 'piece').toLowerCase()}s of ${p.product_name} in stock`);
  }
  const comps = (componentMap[p.product_id] ?? []).filter(c => !unticked.includes(c.component_product_id));
  for (const c of comps) {
    const need = movPieces * c.quantity;
    if (totalOf(c.component_product_id, ppbOf(c.component_product_id)) < need) {
      throw new Error(`Not enough "${nameOf(c.component_product_id)}": need ${need} across all locations`);
    }
  }

  const priceSuffix = line.flatPrice != null
    ? ` · pack of ${qty} @ Ksh ${line.flatPrice.toLocaleString('en-KE')}`
    : sellPrice != null
    ? ` · ${qty} ${unitLabel(p, unit).toLowerCase()}${qty === 1 ? '' : 's'} @ Ksh ${sellPrice} = Ksh ${(qty * sellPrice).toLocaleString('en-KE')}`
    : '';

  const drain = (pid: number, pPpb: number, needPieces: number, allowBox: boolean, mkOp: (lId: number, take: number, dq: number, db: number, same: boolean) => StockOp) => {
    let need = needPieces;
    const order = [locationId, ...locations.map(l => l.location_id).filter(id => id !== locationId)];
    for (const lId of order) {
      if (need <= 0) break;
      const { pcs, bx } = at(pid, lId);
      const tot = pcs + bx * pPpb;
      if (tot <= 0) continue;
      const take = Math.min(need, tot);
      const whole = allowBox && isBox && take === needPieces && bx * pPpb >= take;
      const d = whole ? deductDeltas(pcs, bx, qty, 'box', pPpb) : deductDeltas(pcs, bx, take, 'piece', pPpb);
      work.set(`${pid}:${lId}`, { pcs: pcs + d.dq, bx: bx + d.db });
      ops.push(mkOp(lId, take, d.dq, d.db, lId === locationId));
      need -= take;
    }
  };

  drain(p.product_id, ppb, movPieces, true, (lId, take, dq, db, same) => ({
    product_id: p.product_id, location_id: lId, company_id: DEFAULT_COMPANY_ID,
    dq, db, mov_type: 'SALE', mov_qty: take, mov_from: lId, mov_to: null,
    reason: same ? `Sold from ${locName}${priceSuffix}` : `Sold from ${locations.find(l => l.location_id === lId)?.location_name} (POS overflow)${priceSuffix}`,
  }));
  for (const c of comps) {
    drain(c.component_product_id, ppbOf(c.component_product_id), movPieces * c.quantity, false, (lId, take, dq, db) => ({
      product_id: c.component_product_id, location_id: lId, company_id: DEFAULT_COMPANY_ID,
      dq, db, mov_type: 'AUTO_DEDUCT', mov_qty: take, mov_from: lId, mov_to: null,
      reason: `Auto: component of ${p.product_name}`,
    }));
  }
  return ops;
}

// The money a cart line brings in: a pack's whole-line flatPrice, otherwise
// the per-unit price × quantity.
export function lineRevenue(i: CartLine): number {
  return i.flatPrice ?? (i.sellPrice ?? 0) * i.qty;
}

export function buildSalePayload(lines: CartLine[], locationId: number): SalePayload {
  return {
    sale_date: localDay(),
    location_id: locationId,
    total_amount: lines.reduce((s, i) => s + lineRevenue(i), 0),
    item_count: lines.reduce((s, i) => s + i.qty, 0),
    items: lines.map(i => ({
      product_id: i.product.product_id,
      product_name: i.product.product_name,
      quantity: i.qty,
      unit: i.boxId ? (i.kind === 'pack' ? `Pack #${i.boxId}` : `From box #${i.boxId}`) : unitLabel(i.product, i.unit),
      unit_price: i.flatPrice != null ? (i.qty > 0 ? i.flatPrice / i.qty : i.flatPrice) : (i.sellPrice ?? null),
      cost_price: i.product.buying_price ?? null,
      line_total: i.flatPrice != null ? i.flatPrice : (i.sellPrice != null ? i.sellPrice * i.qty : null),
      company_id: DEFAULT_COMPANY_ID,
    })),
  };
}
