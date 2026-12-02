'use client';

import { useState, useEffect, useRef, useMemo, useCallback, type CSSProperties } from 'react';
import JsBarcode from 'jsbarcode';
import { useProducts } from '@/lib/hooks/useProducts';
import { supabase } from '@/lib/supabase';
import { USER_KEY, type Product } from '@/lib/types';
import { defaultSellPrice, hasPackUnit, hasBulkUnit } from '@/lib/posSale';
import { LABEL_PRESETS, buildLabelJobs, queuePrintJob, waitForPrintJob, loadPrinterSettings, savePrinterSettings } from '@/lib/wifiPrint';
import ScanButton from '../../components/ScanButton';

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

// A product whose stickers were already printed, from the shared labels_printed
// table. One mark per product; cleared with "Clear printed" for a new batch.
type Printed = Record<number, { by: string | null; at: string }>;
type Confirm = { title: string; msg: string; yesLabel: string; onYes: () => void };
type PrintTier = 'piece' | 'pack' | 'box';
type LabelInstance = { product: Product; tier: PrintTier };

export default function Labels() {
  const { products, loading, stockByLoc, boxByLoc, refresh } = useProducts();
  const [search, setSearch] = useState('');
  const [sel, setSel] = useState<Record<number, number>>({});
  // In-progress edits to a product's pack/box size, keyed by product_id, saved
  // to the products table on blur/Enter so every stock & sell page sees them.
  const [sizeDraft, setSizeDraft] = useState<Record<number, string>>({});
  // Which label to print: a plain piece (SKU), a pack (PK:<SKU>) or a box
  // (BOX:<SKU>). Products without that tier fall back to a piece label.
  const [labelType, setLabelType] = useState<'piece' | 'pack' | 'box' | 'all'>('piece');
  // WiFi printing
  const [preset, setPreset] = useState<string>('40x30');
  const [printerIp, setPrinterIp] = useState('');
  const [printerPort, setPrinterPort] = useState('9100');
  const [sending, setSending] = useState(false);
  const [showPrinter, setShowPrinter] = useState(false);
  const [wifiMsg, setWifiMsg] = useState<{ text: string; ok: boolean } | null>(null);
  useEffect(() => { loadPrinterSettings().then(s => { setPrinterIp(s.printerIp); setPrinterPort(s.printerPort); }); }, []);

  // ── Shared "✓ Printed" marks (labels_printed, supabase/27) ──────────────────
  // Stored in the database so a label printed from one device shows as printed
  // on every other device. Picked up on open, every 5s while the tab is visible,
  // and when you return to it.
  const [printed, setPrinted] = useState<Printed>({});
  const [confirm, setConfirm] = useState<Confirm | null>(null);

  const loadPrinted = useCallback(async () => {
    const { data, error } = await supabase.from('labels_printed').select('product_id, printed_by, printed_at');
    if (error) return; // can't read: keep what's on screen
    const next: Printed = {};
    for (const r of (data ?? []) as { product_id: number; printed_by: string | null; printed_at: string }[]) next[r.product_id] = { by: r.printed_by, at: r.printed_at };
    setPrinted(next);
  }, []);
  useEffect(() => {
    loadPrinted();
    const t = setInterval(() => { if (document.visibilityState === 'visible') loadPrinted(); }, 5000);
    const onShow = () => { if (document.visibilityState === 'visible') loadPrinted(); };
    document.addEventListener('visibilitychange', onShow);
    window.addEventListener('focus', onShow);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onShow); window.removeEventListener('focus', onShow); };
  }, [loadPrinted]);

  // Record that these products were just printed — shared with every device.
  const markPrinted = useCallback(async (ids: number[]) => {
    if (ids.length === 0) return;
    const by = (() => { try { return localStorage.getItem(USER_KEY); } catch { return null; } })();
    const at = new Date().toISOString();
    setPrinted(prev => { const next = { ...prev }; for (const id of ids) next[id] = { by, at }; return next; });
    const { error } = await supabase.from('labels_printed').upsert(ids.map(product_id => ({ product_id, printed_by: by, printed_at: at })));
    if (error) setWifiMsg({ text: 'Printed, but the ✓ mark could not be saved for other devices: ' + error.message, ok: false });
  }, []);

  function clearPrinted() {
    setConfirm({
      title: 'Clear printed marks',
      msg: 'Clear the “✓ Printed” marks for everyone? Do this when you start a fresh batch of labels.',
      yesLabel: 'Clear printed',
      onYes: async () => { setConfirm(null); setPrinted({}); await supabase.from('labels_printed').delete().gte('product_id', 0); },
    });
  }

  // "Warn but allow": if any of these were already printed, ask before printing.
  function withReprintCheck(ids: number[], proceed: () => void) {
    const dupes = ids.filter(id => printed[id]);
    if (dupes.length === 0) { proceed(); return; }
    setConfirm({
      title: 'Already printed',
      msg: `${dupes.length} of these ${dupes.length === 1 ? 'label was' : 'labels were'} already printed by someone. Print again?`,
      yesLabel: 'Print again',
      onYes: () => { setConfirm(null); proceed(); },
    });
  }

  const active = useMemo(() => products.filter(p => p.active_status !== false), [products]);
  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    return active.filter(p => !q || p.product_name.toLowerCase().includes(q) || (p.stock_keeping_unit ?? '').toLowerCase().includes(q));
  }, [active, search]);

  // Which sticker tiers to print for a product. 'all' prints every tier it has
  // (piece always; pack / box when their size is set); a single type falls back
  // to a piece label when the product lacks that tier.
  const tiersFor = useCallback((p: Product): PrintTier[] => {
    if (labelType === 'all') {
      const t: PrintTier[] = ['piece'];
      if (hasPackUnit(p)) t.push('pack');
      if (hasBulkUnit(p)) t.push('box');
      return t;
    }
    if (labelType === 'pack') return [hasPackUnit(p) ? 'pack' : 'piece'];
    if (labelType === 'box') return [hasBulkUnit(p) ? 'box' : 'piece'];
    return ['piece'];
  }, [labelType]);

  const instances: LabelInstance[] = useMemo(() => {
    const out: LabelInstance[] = [];
    for (const p of active) {
      const n = sel[p.product_id] ?? 0;
      if (n <= 0) continue;
      for (const tier of tiersFor(p)) for (let i = 0; i < n; i++) out.push({ product: p, tier });
    }
    return out;
  }, [active, sel, tiersFor]);
  const pages = useMemo(() => { const ps: LabelInstance[][] = []; for (let i = 0; i < instances.length; i += PER_PAGE) ps.push(instances.slice(i, i + PER_PAGE)); return ps; }, [instances]);
  const totalLabels = instances.length;
  const printedCount = Object.keys(printed).length;

  function setCopies(pid: number, n: number) { setSel(s => { const next = { ...s }; if (n <= 0) delete next[pid]; else next[pid] = n; return next; }); }

  // Save the pack/box size for a product so pack/box stickers become printable
  // and the number shows on every other stock & sell page. For the current
  // label type: 'pack' writes pcs_per_pack, 'box' writes pieces_per_box.
  async function saveSize(pid: number, raw: string) {
    const val = parseInt(raw) || 0;
    const field = labelType === 'pack' ? 'pcs_per_pack' : 'pieces_per_box';
    const { error } = await supabase.from('products').update({ [field]: val > 0 ? val : null }).eq('product_id', pid);
    setSizeDraft(d => { const n = { ...d }; delete n[pid]; return n; });
    if (error) { setWifiMsg({ text: 'Could not save the size: ' + error.message, ok: false }); return; }
    refresh();
  }

  // Barcode value + price for a product's label at a given tier. tiersFor has
  // already confirmed the product has that tier. No SKU → a NO-SKU label.
  const labelFor = useCallback((p: Product, tier: PrintTier): { value: string; price: number | null } => {
    const sku = (p.stock_keeping_unit ?? '').trim();
    if (sku && tier === 'pack') return { value: `PK:${sku}`, price: defaultSellPrice(p, 'pack') };
    if (sku && tier === 'box') return { value: `BOX:${sku}`, price: defaultSellPrice(p, 'box') };
    return { value: sku, price: p.selling_price ?? null };
  }, []);

  // Stock split for a product, summed across all locations. quantity = loose
  // pieces, box_quantity = whole boxes; total = loose + boxes × pieces_per_box.
  const stockOf = useCallback((pid: number, piecesPerBox: number | null) => {
    let loose = 0, boxes = 0;
    for (const lid in stockByLoc) loose += stockByLoc[+lid]?.[pid] ?? 0;
    for (const lid in boxByLoc) boxes += boxByLoc[+lid]?.[pid] ?? 0;
    const perBox = piecesPerBox || 1;
    return { loose, boxes, perBox, boxPcs: boxes * perBox, total: loose + boxes * perBox };
  }, [stockByLoc, boxByLoc]);

  // A4 sheet print (browser). Marks the printed products and unchecks them.
  function printSheet() {
    const ids = Object.keys(sel).map(Number);
    if (ids.length === 0) return;
    withReprintCheck(ids, () => {
      window.print();
      markPrinted(ids);
      setSel({});
    });
  }

  const runWifi = useCallback(async (ids: number[]) => {
    const items: { product: Product; copies: number; barcodeValue: string }[] = [];
    for (const id of ids) {
      const product = active.find(p => p.product_id === id);
      if (!product) continue;
      for (const tier of tiersFor(product)) { const value = labelFor(product, tier).value; if (value) items.push({ product, copies: sel[id], barcodeValue: value }); }
    }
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
      if (res?.status === 'done') {
        // Really printed now → mark for every device and uncheck.
        await markPrinted(ids);
        setSel(s => { const n = { ...s }; for (const id of ids) delete n[id]; return n; });
        setWifiMsg({ text: `Printed ${count} label${count === 1 ? '' : 's'} ✓ — unchecked`, ok: true });
      }
      else if (res?.status === 'failed') setWifiMsg({ text: `Printer error: ${res.message ?? 'failed'}`, ok: false });
      else setWifiMsg({ text: 'Queued — the printer PC has not reported back yet. Check the relay.', ok: false });
    } catch (e) { setWifiMsg({ text: e instanceof Error ? e.message : 'Could not send to printer', ok: false }); }
    finally { setSending(false); }
  }, [sel, active, preset, printerIp, printerPort, markPrinted, labelFor, tiersFor]);

  function sendWifi() {
    const ids = Object.keys(sel).map(Number);
    if (ids.length === 0) return;
    withReprintCheck(ids, () => { runWifi(ids); });
  }

  if (loading && products.length === 0) return <div className="ops-spin" />;

  return (
    <>
      <div className="labels-top print-hide">
      <div className="ops-pagehead">
        <div><h2 style={{ fontSize: 17 }}>Print labels</h2><p>{totalLabels} label{totalLabels === 1 ? '' : 's'} selected · sent to the WiFi label printer</p></div>
        <div style={{ display: 'flex', gap: 8 }}>
          {printedCount > 0 && <button className="ops-btn" onClick={clearPrinted} title="Reset the shared ✓ Printed marks">Clear printed ({printedCount})</button>}
          {totalLabels > 0 && <button className="ops-btn" onClick={() => setSel({})}>Clear selection</button>}
          <button className="ops-btn" onClick={() => setShowPrinter(s => !s)} aria-expanded={showPrinter} title="Printer label size / IP">⚙ Printer {showPrinter ? '▲' : '▾'}</button>
          <button className="ops-btn primary" disabled={totalLabels === 0 || sending} onClick={sendWifi}>{sending ? 'Sending…' : `Print ${totalLabels || ''}`}</button>
        </div>
      </div>

      <div className="ops-card" style={{ marginBottom: 0, padding: '10px 14px', display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink-2)' }}>Label type</span>
        {(['piece', 'pack', 'box', 'all'] as const).map(t => (
          <button key={t} className={`ops-btn${labelType === t ? ' primary' : ''}`} style={{ textTransform: 'capitalize' }} onClick={() => setLabelType(t)}>{t}</button>
        ))}
        <span className="labels-type-hint" style={{ fontSize: 11.5, color: 'var(--ink-3)' }}>Pack scans as <code>PK:SKU</code>, Box as <code>BOX:SKU</code> · {labelType === 'piece' ? 'a product without that size prints as a piece.' : labelType === 'all' ? 'All prints every sticker a product has — piece, plus pack / box where a size is set.' : `set a product's ${labelType} size in the table to print its ${labelType} sticker.`}</span>
      </div>

      <div className="ops-search" style={{ marginBottom: 0, marginTop: 10 }}>
        <input className="ops-input" autoFocus placeholder="Search or scan products…" value={search} onChange={e => setSearch(e.target.value)} />
        <ScanButton onScan={setSearch} />
      </div>
      </div>

      {wifiMsg && <div className="print-hide" style={{ margin: '10px 0 0', fontSize: 13, fontWeight: 500, color: wifiMsg.ok ? 'var(--green)' : 'var(--red)' }}>{wifiMsg.text}</div>}
      {showPrinter && (
        <div className="ops-card print-hide" style={{ margin: '12px 0', padding: 14 }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <div className="ops-field" style={{ margin: 0 }}><label>🖨️ Label size</label>
              <select value={preset} onChange={e => setPreset(e.target.value)}>{LABEL_PRESETS.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}</select></div>
            <div className="ops-field" style={{ margin: 0 }}><label>Printer IP</label><input value={printerIp} onChange={e => setPrinterIp(e.target.value)} placeholder="e.g. 192.168.1.50 or usb" style={{ width: 150 }} /></div>
            <div className="ops-field" style={{ margin: 0 }}><label>Port</label><input value={printerPort} onChange={e => setPrinterPort(e.target.value)} style={{ width: 70 }} /></div>
            <button className="ops-btn" disabled={totalLabels === 0} onClick={printSheet} title="Print on an A4 sheet in the browser instead">Print A4 sheet</button>
          </div>
          <div style={{ marginTop: 6, fontSize: 11.5, color: 'var(--ink-3)' }}>“Print” sends the selected labels to the relay on the shop PC. A “✓ Printed” mark is shared with every device so the same sticker isn’t printed twice. Relay status is in People &amp; Settings → Printer.</div>
        </div>
      )}

      <div className="print-hide">
        <div className="ops-tablewrap" style={{ marginBottom: 16 }}>
          <table className="ops-table">
            <thead><tr><th>Product</th><th>SKU</th>{(labelType === 'pack' || labelType === 'box') && <th className="num">{labelType === 'pack' ? 'Pcs/pack' : 'Pcs/box'}</th>}<th className="num">Price</th><th className="num">In stock</th><th className="num">Copies</th></tr></thead>
            <tbody>
              {list.map(p => {
                const n = sel[p.product_id] ?? 0;
                const pr = printed[p.product_id];
                return (
                  <tr key={p.product_id} style={n > 0 ? { background: 'var(--teal-50)' } : undefined}>
                    <td style={{ fontWeight: 600 }}>
                      {p.product_name}
                      {pr && <span className="ops-tag green" style={{ marginLeft: 8, fontSize: 10, verticalAlign: 'middle' }}
                        title={`Printed${pr.by ? ' by ' + pr.by : ''} · ${new Date(pr.at).toLocaleString()}`}>✓ Printed{pr.by ? ' · ' + pr.by : ''}</span>}
                    </td>
                    <td style={{ fontFamily: 'var(--font-mono, monospace)', fontSize: 12, color: p.stock_keeping_unit ? 'var(--ink-2)' : 'var(--ink-3)' }}>{p.stock_keeping_unit || '— no SKU —'}</td>
                    {(labelType === 'pack' || labelType === 'box') && (() => {
                      const cur = labelType === 'pack' ? (p.pcs_per_pack ?? 0) : (p.pieces_per_box ?? 0);
                      const draft = sizeDraft[p.product_id];
                      const shown = draft != null ? draft : (cur > 0 ? String(cur) : '');
                      return (
                        <td className="num">
                          <input type="number" min="0" value={shown} placeholder="—"
                            onChange={e => setSizeDraft(d => ({ ...d, [p.product_id]: e.target.value }))}
                            onFocus={e => e.currentTarget.select()}
                            onBlur={e => { if ((parseInt(e.target.value) || 0) !== cur) saveSize(p.product_id, e.target.value); else setSizeDraft(d => { const n = { ...d }; delete n[p.product_id]; return n; }); }}
                            onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                            onWheel={e => e.currentTarget.blur()}
                            title={labelType === 'pack' ? 'Pieces in one pack — saved to the product so its pack sticker can print' : 'Pieces in one box — saved to the product so its box sticker can print'}
                            style={{ width: 62, height: 28, textAlign: 'center', border: cur > 0 ? '1px solid var(--line)' : '1px solid var(--amber)', borderRadius: 8, padding: '4px 6px', fontFamily: 'inherit' }} />
                        </td>
                      );
                    })()}
                    <td className="num mono">{p.selling_price != null ? fmtKsh(p.selling_price) : '—'}</td>
                    <td className="num">
                      {(() => {
                        const s = stockOf(p.product_id, p.pieces_per_box);
                        const perPack = p.pcs_per_pack || 0;
                        const packs = perPack > 0 ? Math.floor(s.loose / perPack) : 0;
                        const fill: CSSProperties = { background: 'none', border: 0, padding: 0, cursor: 'pointer', color: 'var(--teal)', font: 'inherit' };
                        return (
                          <div style={{ fontSize: 12, lineHeight: 1.45, textAlign: 'right' }}>
                            <button style={{ ...fill, fontWeight: 700 }} title="Set copies to every piece in stock" onClick={() => setCopies(p.product_id, s.total)}>{s.total} pcs</button>
                            <div style={{ color: 'var(--ink-3)', fontSize: 11 }}>
                              <button style={fill} title="Set copies to the loose pieces" onClick={() => setCopies(p.product_id, s.loose)}>{s.loose} loose</button>
                              {perPack > 0 && packs > 0 && <> · <button style={fill} title="Set copies to the number of packs" onClick={() => setCopies(p.product_id, packs)}>{packs} pack{packs === 1 ? '' : 's'}</button><span style={{ color: 'var(--ink-3)' }}> ×{perPack}</span></>}
                              {s.boxes > 0 && <> · <button style={fill} title="Set copies to the number of boxes" onClick={() => setCopies(p.product_id, s.boxes)}>{s.boxes} box{s.boxes === 1 ? '' : 'es'}</button><span style={{ color: 'var(--ink-3)' }}> ×{s.perBox}</span></>}
                            </div>
                          </div>
                        );
                      })()}
                    </td>
                    <td className="num">
                      <div className="ops-stepper" style={{ justifyContent: 'flex-end' }}>
                        <button style={{ width: 28, height: 28 }} onClick={() => setCopies(p.product_id, n - 1)}>−</button>
                        <input style={{ width: 48, height: 28, margin: 0 }} type="number" min="0" value={n || ''} placeholder="0" onFocus={e => e.currentTarget.select()} onChange={e => setCopies(p.product_id, parseInt(e.target.value) || 0)} onWheel={e => e.currentTarget.blur()} />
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
              {page.map((inst, i) => {
                const lf = labelFor(inst.product, inst.tier);
                return (
                  <div className="label" key={i}>
                    {lf.value ? <Barcode value={lf.value} /> : <span className="label-nosku">NO SKU</span>}
                    <span className="label-name">{inst.product.product_name}</span>
                    {lf.price != null && <span className="label-price">{fmtKsh(lf.price)}</span>}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}

      {confirm && (
        <div className="ops-overlay print-hide" onClick={() => setConfirm(null)}>
          <div className="ops-card" style={{ maxWidth: 380, padding: 20 }} onClick={e => e.stopPropagation()}>
            <div style={{ fontWeight: 650, fontSize: 15, marginBottom: 8 }}>{confirm.title}</div>
            <p style={{ fontSize: 13, color: 'var(--ink-2)', margin: '0 0 16', lineHeight: 1.5 }}>{confirm.msg}</p>
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
              <button className="ops-btn" onClick={() => setConfirm(null)}>Cancel</button>
              <button className="ops-btn primary" onClick={confirm.onYes}>{confirm.yesLabel}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
