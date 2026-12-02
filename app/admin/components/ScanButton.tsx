'use client';

import { useState } from 'react';
import BarcodeScanner from './BarcodeScanner';

// Strip our own sticker prefixes so a scanned pack/box label (PK:SKU / BOX:SKU)
// still matches the product's SKU when dropped into a search box.
export function cleanScan(code: string): string {
  return code.trim().replace(/^(PK:|BOX:)/i, '');
}

// A small camera-scan button for search bars. Opens the shared BarcodeScanner
// (phone/laptop camera, QR + 1D barcodes) and hands the scanned code to onScan.
export default function ScanButton({ onScan, title = 'Scan a barcode / QR code' }: { onScan: (code: string) => void; title?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="ops-btn" title={title} aria-label="Scan barcode or QR code"
        onClick={() => setOpen(true)}
        style={{ flex: '0 0 auto', display: 'inline-flex', alignItems: 'center', gap: 6, whiteSpace: 'nowrap' }}>
        <span aria-hidden style={{ fontSize: 15, lineHeight: 1 }}>📷</span> Scan
      </button>
      {open && <BarcodeScanner onScan={code => { onScan(cleanScan(code)); setOpen(false); }} onClose={() => setOpen(false)} />}
    </>
  );
}
