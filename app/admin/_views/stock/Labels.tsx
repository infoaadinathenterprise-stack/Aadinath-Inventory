'use client';

import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import JsBarcode from 'jsbarcode';
import { useProducts } from '@/lib/hooks/useProducts';
import type { Product } from '@/lib/types';
import { LABEL_PRESETS, buildLabelJobs, queuePrintJob, waitForPrintJob, loadPrinterSettings, savePrinterSettings } from '@/lib/wifiPrint';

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
  // WiFi printing
  const [preset, setPreset] = useState<string>('40x30');
  const [printerIp, setPrinterIp] = useState('');
  const [printerPort, setPrinterPort] = useState('9100');
  const [sending, setSending] = useState(false);
  const [wifiMsg, setWifiMsg] = useState<{ text: string; ok: boolean } | null>(null);
  useEffect(() => { loadPrinterSettings().then(s => { setPrinterIp(s.printerIp); setPrinterPort(s.printerPort); }); }, []);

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

  const sendWifi = useCallback(async () => {
    const items = Object.entries(sel).map(([pid, copies]) => ({ product: active.find(p => p.product_id === Number(pid)), copies }))
      .filter((x): x is { product: Product; copies: number } => !!x.product);
    if (items.length === 0) return;
    const pr = LABEL_PRESETS.find(p => p.key === preset) ?? LABEL_PRESETS[0];
    setSending(true); setWifiMsg(null);
    try {
      await savePrinterSettings(printerIp, printerPort);
      const jobs = await buildLabelJobs(items, pr.widthMm, pr.heightMm);
      const count = jobs.reduce((n, j) => n + j.copies, 0);
      const jobId = await queuePrintJob(jobs, printerIp, parseInt(printerPort) || 9100);
      setWifiMsg({ text: `Sent ${count} label${count === 1 ? '' : 's'} — waiting for the printer…`, ok: true });
      const res = await waitForPrintJob(jobId);
      if (res?.status === 'done') setWifiMsg({ text: `Printed ${count} label${count === 1 ? '' : 's'} ✓`, ok: true });
      else if (res?.status === 'failed') setWifiMsg({ text: `Printer error: ${res.message ?? 'failed'}`, ok: false });
      else setWifiMsg({ text: 'Queued — the printer PC has not reported back yet. Check the relay.', ok: false });
    } catch (e) { setWifiMsg({ text: e instanceof Error ? e.message : 'Could not send to printer', ok: false }); }
    finally { setSending(false); }
  }, [sel, active, preset, printerIp, printerPort]);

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

      <div className="ops-card print-hide" style={{ marginBottom: 16, padding: 14 }}>
        <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <div className="ops-field" style={{ margin: 0 }}><label>🖨️ WiFi printer · label size</label>
            <select value={preset} onChange={e => setPreset(e.target.value)}>{LABEL_PRESETS.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}</select></div>
          <div className="ops-field" style={{ margin: 0 }}><label>Printer IP</label><input value={printerIp} onChange={e => setPrinterIp(e.target.value)} placeholder="e.g. 192.168.1.50 or usb" style={{ width: 150 }} /></div>
          <div className="ops-field" style={{ margin: 0 }}><label>Port</label><input value={printerPort} onChange={e => setPrinterPort(e.target.value)} style={{ width: 70 }} /></div>
          <button className="ops-btn primary" disabled={totalLabels === 0 || sending} onClick={sendWifi}>{sending ? 'Sending…' : `Send ${totalLabels || ''} to WiFi printer`}</button>
        </div>
        {wifiMsg && <div style={{ marginTop: 8, fontSize: 13, color: wifiMsg.ok ? 'var(--green)' : 'var(--red)' }}>{wifiMsg.text}</div>}
        <div style={{ marginTop: 6, fontSize: 11.5, color: 'var(--ink-3)' }}>Sends the selected labels (DataMatrix of the SKU + name) to the relay on the shop PC. Relay status is in People &amp; Settings → Printer.</div>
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

      {totalLabels === 0 ? <div className="ops-empty print-hide">Select products and set how many of each to print.</div> : (
        <div className="print-only">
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
