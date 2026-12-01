interface StockDisplay {
  label:     string;   // "3 boxes" | "45 pcs" | "Out of Stock"
  inStock:   boolean;
  unitBadge: 'BOX' | 'PCS';
}

export function formatStock(totalPieces: number, unitType: string | null, unitOfMeasure: string | null, piecesPerBox: number | null): StockDisplay {
  const ut  = (unitType      || '').trim().toLowerCase();
  const uom = (unitOfMeasure || '').trim().toLowerCase();
  const isBoxType = ut === 'box' || ut === 'boxes' || uom === 'box' || uom === 'boxes';
  const ppb = (piecesPerBox ?? 0);

  if (totalPieces <= 0) {
    return { label: 'Out of Stock', inStock: false, unitBadge: isBoxType ? 'BOX' : 'PCS' };
  }

  if (isBoxType && ppb > 0) {
    const boxes = Math.floor(totalPieces / ppb);
    const rem   = totalPieces % ppb;
    const label = boxes > 0
      ? rem > 0 ? `${boxes} box${boxes > 1 ? 'es' : ''} + ${rem} pcs` : `${boxes} box${boxes > 1 ? 'es' : ''}`
      : `${rem} pcs`;
    return { label, inStock: true, unitBadge: 'BOX' };
  }

  return { label: `${totalPieces} pcs`, inStock: true, unitBadge: 'PCS' };
}

// Break a piece count into box → pack → pcs, top-down, using only the sizes
// the product has: a box size → boxes first; else a pack size → packs; neither
// → just pcs. e.g. 59 with 24/box and 6/pack → "2 boxes · 1 pack · 5 pcs".
// The sign is dropped; the caller adds its own + / −.
export function stockBreakdown(pieces: number, perBox: number | null, perPack: number | null): string {
  let rem = Math.abs(pieces);
  const parts: string[] = [];
  if (perBox && perBox > 0) { const b = Math.floor(rem / perBox); if (b) parts.push(`${b} box${b === 1 ? '' : 'es'}`); rem %= perBox; }
  if (perPack && perPack > 0) { const k = Math.floor(rem / perPack); if (k) parts.push(`${k} pack${k === 1 ? '' : 's'}`); rem %= perPack; }
  if (rem > 0 || parts.length === 0) parts.push(`${rem} ${rem === 1 ? 'pc' : 'pcs'}`);
  return parts.join(' · ');
}
