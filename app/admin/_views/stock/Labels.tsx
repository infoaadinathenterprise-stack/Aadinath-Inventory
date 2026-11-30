'use client';

import { useState, useEffect, useRef, useMemo } from 'react';
import JsBarcode from 'jsbarcode';
import { useProducts } from '@/lib/hooks/useProducts';
import type { Product } from '@/lib/types';

function Barcode({ value }: { value: string }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    if (ref.current && value) {
      try { JsBarcode(ref.current, value, { format: 'CODE128', displayValue: false, height: 34, margin: 0, width: 1.3 }); } catch { /* invalid value */ }
    }
  }, [value]);
  return <svg ref={ref} />;
}

const fmtKsh = (n: number) => 'Ksh ' + Math.round(n).toLocaleString('en-KE');
const PER_PAGE = 24;

export default function Labels() {
  const { products, loading } = useProducts();
  const [search, setSearch] = useState('');
  const [sel, setSel] = useState<Record<number, number>>({});

  const active = useMemo(() => products.filter(p => p.active_status !== false), [products]);
  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    return active.filter(p => !q || p.product_name.toLowerCase().includes(q) || (p.stock_keeping_unit ?? '').toLowerCase().includes(q)).sort((a, b) => a.product_name.localeCompare(b.product_name));
  }, [active, search]);

  const instances: Product[] = useMemo(() => {
    const out: Product[] = [];
    for (const p of active) { const n = sel[p.product_id] ?? 0; for (let i = 0; i < n; i++) out.push(p); }
    return out;
  }, [active, sel]);
  const pages = useMemo(() => { const ps: Product[][] = []; for (let i = 0; i < instances.length; i += PER_PAGE) ps.push(instances.slice(i, i + PER_PAGE)); return ps; }, [instances]);
  const totalLabels = instances.length;

  function setCopies(pid: number, n: number) { setSel(s => { const next = { ...s }; if (n <= 0) delete next[pid]; else next[pid] = n; return next; }); }

  if (loading && products.length === 0) return <div className="ops-spin" />;

  return (
    <>
      <div className="ops-pagehead print-hide">
        <div><h2 style={{ fontSize: 17 }}>Print labels</h2><p>{totalLabels} label{totalLabels === 1 ? '' : 's'} selected · barcode + name + price (A4 sheet)</p></div>
        <div style={{ display: 'flex', gap: 8 }}>
          {totalLabels > 0 && <button className="ops-btn" onClick={() => setSel({})}>Clear</button>}
          <button className="ops-btn primary" disabled={totalLabels === 0} onClick={() => window.print()}>Print {totalLabels || ''}</button>
        </div>
      </div>

      <div className="print-hide">
        <div className="ops-search"><input className="ops-input" placeholder="Search products…" value={search} onChange={e => setSearch(e.target.value)} /></div>
        <div className="ops-tablewrap" style={{ marginBottom: 16 }}>
          <table className="ops-table">
            <thead><tr><th>Product</th><th>SKU</th><th className="num">Price</th><th className="num">Copies</th></tr></thead>
            <tbody>
              {list.map(p => {
                const n = sel[p.product_id] ?? 0;
                return (
                  <tr key={p.product_id} style={n > 0 ? { background: 'var(--teal-50)' } : undefined}>
                    <td style={{ fontWeight: 600 }}>{p.product_name}</td>
                    <td style={{ fontFamily: 'var(--font-mono, monospace)', fontSize: 12, color: p.stock_keeping_unit ? 'var(--ink-2)' : 'var(--ink-3)' }}>{p.stock_keeping_unit || '— no SKU —'}</td>
                    <td className="num mono">{p.selling_price != null ? fmtKsh(p.selling_price) : '—'}</td>
                    <td className="num">
                      <div className="ops-stepper" style={{ justifyContent: 'flex-end' }}>
                        <button style={{ width: 28, height: 28 }} onClick={() => setCopies(p.product_id, n - 1)}>−</button>
                        <input style={{ width: 48, height: 28, margin: 0 }} type="number" min="0" value={n} onChange={e => setCopies(p.product_id, parseInt(e.target.value) || 0)} onWheel={e => e.currentTarget.blur()} />
                        <button style={{ width: 28, height: 28 }} onClick={() => setCopies(p.product_id, n + 1)}>+</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {totalLabels === 0 ? <div className="ops-empty print-hide">Set a copy count on products to build the label sheet.</div> : (
        <div>
          {pages.map((page, pi) => (
            <div className="label-page" key={pi}>
              {page.map((p, i) => (
                <div className="label" key={i}>
                  {p.stock_keeping_unit ? <Barcode value={p.stock_keeping_unit} /> : <span className="label-nosku">NO SKU</span>}
                  <span className="label-name">{p.product_name}</span>
                  {p.selling_price != null && <span className="label-price">{fmtKsh(p.selling_price)}</span>}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}
    </>
  );
}
