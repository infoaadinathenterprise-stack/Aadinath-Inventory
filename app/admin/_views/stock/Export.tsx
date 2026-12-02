'use client';

// Stock → Export: build a product-list PDF. Filter + tick products (scrollable
// list under a sticky toolbar), tick which columns to include (incl. separate
// piece/pack/box barcode columns), make a count sheet, and save reusable named
// templates (export_templates). Download or print.
import { useState, useMemo, useEffect, useCallback, useRef, Fragment } from 'react';
import { jsPDF } from 'jspdf';
import JsBarcode from 'jsbarcode';
import { useProducts } from '@/lib/hooks/useProducts';
import { supabase } from '@/lib/supabase';
import type { Product, UserRole } from '@/lib/types';
import ScanButton from '../../components/ScanButton';
import { sectionRuns } from '@/lib/productOrder';
import RunHead from '../../_ui/RunHead';

type ColKey = 'name' | 'sku' | 'bc_piece' | 'bc_pack' | 'bc_box' | 'buy' | 'sell' | 'supplier' | 'stock' | 'brand' | 'category' | 'reorder';
const ALL_COLS: { key: ColKey; label: string; barcode?: boolean }[] = [
  { key: 'name', label: 'Product name' },
  { key: 'sku', label: 'SKU' },
  { key: 'bc_piece', label: 'Piece barcode', barcode: true },
  { key: 'bc_pack', label: 'Pack barcode', barcode: true },
  { key: 'bc_box', label: 'Box barcode', barcode: true },
  { key: 'buy', label: 'Purchase price' },
  { key: 'sell', label: 'Selling price' },
  { key: 'supplier', label: "Supplier's name" },
  { key: 'stock', label: 'Stock (box·pack·pcs)' },
  { key: 'brand', label: 'Brand / Model' },
  { key: 'category', label: 'Category' },
  { key: 'reorder', label: 'Reorder level' },
];
const fmtKsh = (n: number | null | undefined) => n == null ? '' : 'Ksh ' + Math.round(n).toLocaleString('en-KE');

function hierStr(total: number, perBox: number, perPack: number): string {
  if (total <= 0) return '0';
  if (perBox <= 0 && perPack <= 0) return String(total);
  let rem = total; const parts: string[] = [];
  if (perBox > 0) { const b = Math.floor(rem / perBox); if (b) parts.push(`${b} bx`); rem %= perBox; }
  if (perPack > 0) { const k = Math.floor(rem / perPack); if (k) parts.push(`${k} pk`); rem %= perPack; }
  if (rem > 0 || parts.length === 0) parts.push(`${rem} pc`);
  return parts.join(' · ');
}
function barcodeDataUrl(value: string): string | null {
  try { const c = document.createElement('canvas'); JsBarcode(c, value, { format: 'CODE128', displayValue: false, height: 26, width: 1.1, margin: 0 }); return c.toDataURL('image/png'); } catch { return null; }
}

interface Template { id: number; name: string; config: TplConfig }
interface TplConfig { cols: ColKey[]; count: boolean; stock: 'all' | 'in' | 'out' }

export default function Export({ role }: { role: UserRole }) {
  const { products, order, locations, stockByLoc, boxByLoc, loading } = useProducts();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const [stockF, setStockF] = useState<'all' | 'in' | 'out'>('all');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [cols, setCols] = useState<Set<ColKey>>(() => new Set<ColKey>(['name', 'sku', 'sell']));
  const [count, setCount] = useState(false);
  const [showCols, setShowCols] = useState(false);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const [supplierId, setSupplierId] = useState<number | ''>('');
  const [suppliers, setSuppliers] = useState<{ id: number; name: string }[]>([]);
  const [supNames, setSupNames] = useState<Record<number, string>>({});
  const [templates, setTemplates] = useState<Template[]>([]);
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null);
  const tt = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback((msg: string, ok: boolean) => { setToast({ msg, ok }); if (tt.current) clearTimeout(tt.current); tt.current = setTimeout(() => setToast(null), 2800); }, []);

  useEffect(() => {
    supabase.from('suppliers').select('supplier_id, supplier_name').eq('active_status', true).order('supplier_name')
      .then(({ data }) => setSuppliers((data ?? []).map((r: { supplier_id: number; supplier_name: string }) => ({ id: r.supplier_id, name: r.supplier_name }))));
    supabase.from('export_templates').select('id, name, config').order('name').then(({ data }) => setTemplates((data ?? []) as Template[]));
  }, []);
  useEffect(() => {
    if (supplierId === '') { setSupNames({}); return; }
    supabase.from('supplier_product_names').select('product_id, supplier_product_name').eq('supplier_id', supplierId)
      .then(({ data }) => { const m: Record<number, string> = {}; for (const r of (data ?? []) as { product_id: number; supplier_product_name: string }[]) m[r.product_id] = r.supplier_product_name ?? ''; setSupNames(m); });
  }, [supplierId]);

  const totalPieces = useCallback((p: Product) => {
    const ppb = p.pieces_per_box ?? 0;
    return locations.reduce((s, l) => s + (stockByLoc[l.location_id]?.[p.product_id] ?? 0) + (boxByLoc[l.location_id]?.[p.product_id] ?? 0) * ppb, 0);
  }, [locations, stockByLoc, boxByLoc]);

  const active = useMemo(() => products.filter(p => p.active_status !== false), [products]);
  const categories = useMemo(() => ['All', ...Array.from(new Set(active.map(p => p.type).filter(Boolean))).sort() as string[]], [active]);
  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    const f = from ? new Date(from + 'T00:00:00').getTime() : null;
    const t = to ? new Date(to + 'T00:00:00').getTime() + 86400000 : null;
    return active.filter(p => {
      if (category !== 'All' && p.type !== category) return false;
      const tot = totalPieces(p);
      if (stockF === 'in' && tot <= 0) return false;
      if (stockF === 'out' && tot > 0) return false;
      const created = (p as Product & { created_at?: string }).created_at;
      if (f != null && (!created || new Date(created).getTime() < f)) return false;
      if (t != null && (!created || new Date(created).getTime() >= t)) return false;
      if (q) { const hay = [p.product_name, p.brand, p.model, p.stock_keeping_unit, p.type].filter(Boolean).join(' ').toLowerCase(); if (!hay.includes(q)) return false; }
      return true;
    });
  }, [active, category, stockF, from, to, search, totalPieces]);

  const toggleCol = (k: ColKey) => setCols(s => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const toggleSel = (id: number) => setSel(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const allFilteredSelected = list.length > 0 && list.every(p => sel.has(p.product_id));
  const selectAllFiltered = () => setSel(s => { const n = new Set(s); if (allFilteredSelected) list.forEach(p => n.delete(p.product_id)); else list.forEach(p => n.add(p.product_id)); return n; });

  const chosen = useMemo(() => list.filter(p => sel.has(p.product_id)), [list, sel]);
  const supplierName = (p: Product) => (supplierId !== '' && supNames[p.product_id]?.trim()) || (p as Product & { supplier_item_name?: string }).supplier_item_name || p.product_name;

  // Columns actually drawn, in canonical order; count-sheet forces a fixed set.
  const drawCols = useMemo<{ key: ColKey | 'counted'; label: string; barcode?: boolean }[]>(() => {
    if (count) return [{ key: 'name', label: 'Product name' }, { key: 'sku', label: 'SKU' }, { key: 'stock', label: 'System stock' }, { key: 'counted', label: 'Counted' }];
    const picked = ALL_COLS.filter(c => cols.has(c.key));
    return (picked.length ? picked : [{ key: 'name', label: 'Product name' }]) as { key: ColKey | 'counted'; label: string; barcode?: boolean }[];
  }, [cols, count]);

  function cellText(p: Product, key: ColKey | 'counted'): string {
    const ppb = p.pieces_per_box ?? 0, perPack = p.pcs_per_pack ?? 0;
    switch (key) {
      case 'name': return p.product_name;
      case 'sku': return p.stock_keeping_unit ?? '';
      case 'buy': return fmtKsh(p.buying_price);
      case 'sell': return fmtKsh(p.selling_price);
      case 'supplier': return supplierName(p);
      case 'stock': return hierStr(totalPieces(p), ppb, perPack);
      case 'brand': return [p.brand, p.model].filter(Boolean).join(' · ');
      case 'category': return p.type ?? '';
      case 'reorder': return p.reorder_level != null ? String(p.reorder_level) : '';
      default: return '';
    }
  }
  function barcodeValue(p: Product, key: ColKey): string | null {
    const sku = (p.stock_keeping_unit ?? '').trim();
    if (!sku) return null;
    if (key === 'bc_piece') return sku;
    if (key === 'bc_pack') return (p.pcs_per_pack ?? 0) > 0 ? `PK:${sku}` : null;
    if (key === 'bc_box') return (p.pieces_per_box ?? 0) > 0 ? `BOX:${sku}` : null;
    return null;
  }

  function buildPdf(): jsPDF | null {
    if (chosen.length === 0) { show('Tick at least one product', false); return null; }
    const anyBarcode = drawCols.some(c => c.barcode);
    const landscape = anyBarcode || drawCols.length > 5;
    const doc = new jsPDF({ orientation: landscape ? 'landscape' : 'portrait', unit: 'mm', format: 'a4' });
    const pageW = doc.internal.pageSize.getWidth(), pageH = doc.internal.pageSize.getHeight();
    const M = 10, usable = pageW - M * 2;
    // Column widths: barcodes & counted get fixed room; the rest share the remainder.
    const fixed: Record<string, number> = { bc_piece: 36, bc_pack: 36, bc_box: 36, counted: 34, sku: 26, sell: 24, buy: 24, reorder: 18, stock: 30 };
    let used = 0; let flex = 0;
    for (const c of drawCols) { if (fixed[c.key]) used += fixed[c.key]; else flex++; }
    const flexW = flex > 0 ? Math.max(24, (usable - used) / flex) : 0;
    const widths = drawCols.map(c => fixed[c.key] ?? flexW);
    const rowH = (anyBarcode || count) ? 13 : 8;

    const title = count ? 'Stock count sheet' : 'Product list';
    let y = M;
    const header = () => {
      doc.setFontSize(14); doc.setFont('helvetica', 'bold'); doc.text(title, M, y + 4);
      doc.setFontSize(9); doc.setFont('helvetica', 'normal');
      doc.text(`Jay Aadinath Enterprises Ltd · ${new Date().toLocaleDateString('en-KE', { day: 'numeric', month: 'long', year: 'numeric' })} · ${chosen.length} products`, M, y + 9);
      y += 14;
      doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5);
      let x = M;
      drawCols.forEach((c, i) => { doc.text(c.label, x + 1, y + 4); x += widths[i]; });
      y += 6; doc.setDrawColor(150); doc.line(M, y, pageW - M, y); y += 1;
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
    };
    header();
    // Group headings from the product list in use: a band before the first row of each group.
    const headH = 7;
    const runStart = new Map(sectionRuns(chosen, order).map(r => [r.products[0].product_id, r]));
    for (const p of chosen) {
      const run = runStart.get(p.product_id);
      if (run && (run.title || run.divider)) {
        // Keep a heading with its first row: never leave it alone at the bottom of a page.
        if (y + (run.title ? headH : 2) + rowH > pageH - M) { doc.addPage(); y = M; header(); }
        if (run.title) {
          doc.setFillColor(236, 239, 243); doc.rect(M, y, usable, headH, 'F');
          doc.setFont('helvetica', 'bold'); doc.text(run.title, M + 1.5, y + 4.8); doc.setFont('helvetica', 'normal');
          y += headH;
        } else { doc.setDrawColor(110); doc.line(M, y + 1, pageW - M, y + 1); y += 2; }
      }
      if (y + rowH > pageH - M) { doc.addPage(); y = M; header(); }
      let x = M;
      drawCols.forEach((c, i) => {
        const w = widths[i];
        if (c.barcode) {
          const v = barcodeValue(p, c.key as ColKey);
          const url = v ? barcodeDataUrl(v) : null;
          if (url) { doc.addImage(url, 'PNG', x + 1, y + 1.5, w - 3, rowH - 5); doc.setFontSize(6); doc.text(v ?? '', x + 1, y + rowH - 1); doc.setFontSize(9); }
        } else if (c.key === 'counted') {
          doc.setDrawColor(200); doc.rect(x + 1, y + 1, w - 2, rowH - 2);
        } else {
          const txt = cellText(p, c.key);
          doc.text(doc.splitTextToSize(txt, w - 2)[0] ?? '', x + 1, y + rowH / 2 + 1.5);
        }
        x += w;
      });
      doc.setDrawColor(230); doc.line(M, y + rowH, pageW - M, y + rowH);
      y += rowH;
    }
    return doc;
  }
  function download() { const d = buildPdf(); if (d) d.save(`${count ? 'count-sheet' : 'products'}-${new Date().toISOString().split('T')[0]}.pdf`); }
  function printPdf() { const d = buildPdf(); if (!d) return; d.autoPrint(); const url = d.output('bloburl'); window.open(url as unknown as string, '_blank'); }

  async function saveTemplate() {
    const name = window.prompt('Save this setup as… (name)')?.trim();
    if (!name) return;
    const config: TplConfig = { cols: [...cols], count, stock: stockF };
    const { data, error } = await supabase.from('export_templates').upsert({ name, config }, { onConflict: 'name' }).select('id, name, config').single();
    if (error) { show('Could not save template: ' + error.message, false); return; }
    setTemplates(ts => [...ts.filter(t => t.name !== name), data as Template].sort((a, b) => a.name.localeCompare(b.name)));
    show(`Template “${name}” saved`, true);
  }
  function applyTemplate(id: number) {
    const t = templates.find(x => x.id === id); if (!t) return;
    setCols(new Set(t.config.cols)); setCount(!!t.config.count); setStockF(t.config.stock ?? 'all');
    show(`Template “${t.name}” applied`, true);
  }
  async function deleteTemplate(id: number) {
    await supabase.from('export_templates').delete().eq('id', id);
    setTemplates(ts => ts.filter(t => t.id !== id));
  }

  if (loading && products.length === 0) return <div className="ops-spin" />;
  const isAdmin = role === 'admin';

  return (
    <>
      <div className="export-top">
        <div className="ops-pagehead" style={{ marginBottom: 10 }}>
          <div><h2 style={{ fontSize: 17 }}>Export</h2><p>{chosen.length} of {list.length} selected</p></div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="ops-btn" onClick={() => setShowCols(s => !s)}>Columns ({count ? 4 : cols.size}) {showCols ? '▴' : '▾'}</button>
            <button className="ops-btn" onClick={() => setCount(c => !c)} title="Blank column to write counted stock">{count ? '✓ Count sheet' : 'Count sheet'}</button>
            <button className="ops-btn" onClick={printPdf}>Print</button>
            <button className="ops-btn primary" onClick={download}>Download PDF</button>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
          <input className="ops-input" autoFocus placeholder="Search or scan…" value={search} onChange={e => setSearch(e.target.value)} style={{ flex: '1 1 160px', minWidth: 120 }} />
          <ScanButton onScan={setSearch} />
          <select className="ops-input" value={category} onChange={e => setCategory(e.target.value)} style={{ width: 150 }}>{categories.map(c => <option key={c} value={c}>{c}</option>)}</select>
          <div className="ops-seg" style={{ width: 190 }}>{(['all', 'in', 'out'] as const).map(f => <button key={f} className={stockF === f ? 'on' : ''} onClick={() => setStockF(f)}>{f === 'all' ? 'All' : f === 'in' ? 'In' : 'Out'}</button>)}</div>
          <label style={{ fontSize: 12, color: 'var(--ink-3)' }}>Added</label>
          <input className="ops-input" type="date" value={from} max={to || undefined} onChange={e => setFrom(e.target.value)} style={{ width: 140 }} />
          <span style={{ color: 'var(--ink-3)' }}>–</span>
          <input className="ops-input" type="date" value={to} min={from || undefined} onChange={e => setTo(e.target.value)} style={{ width: 140 }} />
        </div>
        {showCols && !count && (
          <div className="ops-card" style={{ padding: '10px 12px', marginBottom: 8, display: 'flex', gap: '6px 14px', flexWrap: 'wrap' }}>
            {ALL_COLS.map(c => (
              <label key={c.key} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12.5, cursor: 'pointer' }}>
                <input type="checkbox" checked={cols.has(c.key)} onChange={() => toggleCol(c.key)} /> {c.label}
              </label>
            ))}
            {cols.has('supplier') && (
              <select className="ops-input" value={supplierId} onChange={e => setSupplierId(e.target.value === '' ? '' : Number(e.target.value))} style={{ width: 200 }}>
                <option value="">Supplier names: — our names —</option>
                {suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            )}
          </div>
        )}
        {isAdmin && (
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
            <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>Templates:</span>
            {templates.length === 0 && <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>none yet</span>}
            {templates.map(t => (
              <span key={t.id} className="ops-chip" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                <button style={{ border: 0, background: 'none', cursor: 'pointer', font: 'inherit', color: 'inherit' }} onClick={() => applyTemplate(t.id)}>{t.name}</button>
                <button style={{ border: 0, background: 'none', cursor: 'pointer', color: 'var(--red)' }} title="Delete" onClick={() => deleteTemplate(t.id)}>×</button>
              </span>
            ))}
            <button className="ops-btn" onClick={saveTemplate}>Save current as…</button>
          </div>
        )}
        <div className="ops-row" style={{ background: 'var(--surface-2)', borderRadius: 8 }}>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
            <input type="checkbox" checked={allFilteredSelected} onChange={selectAllFiltered} /> Select all ({list.length})
          </label>
          <span style={{ marginLeft: 'auto', fontSize: 12, color: 'var(--ink-3)' }}>{chosen.length} chosen</span>
        </div>
      </div>

      <div className="ops-card" style={{ marginTop: 8 }}>
        {list.length === 0 ? <div className="ops-empty">No products match.</div> : sectionRuns(list, order).map(run => (
          <Fragment key={run.key}><RunHead run={run} />{run.products.map(p => (
          <label className="ops-row" key={p.product_id} style={{ cursor: 'pointer', background: sel.has(p.product_id) ? 'var(--teal-50)' : undefined }}>
            <input type="checkbox" checked={sel.has(p.product_id)} onChange={() => toggleSel(p.product_id)} style={{ marginRight: 10 }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="nm">{p.product_name}</div>
              <div className="mt">{[p.stock_keeping_unit, p.brand || p.type].filter(Boolean).join(' · ')} · {hierStr(totalPieces(p), p.pieces_per_box ?? 0, p.pcs_per_pack ?? 0)}</div>
            </div>
          </label>
        ))}</Fragment>
        ))}
      </div>
      {toast && <div className={`ops-toast ${toast.ok ? 'ok' : 'err'}`}>{toast.msg}</div>}
    </>
  );
}
