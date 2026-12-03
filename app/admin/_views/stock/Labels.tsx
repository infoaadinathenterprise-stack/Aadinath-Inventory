'use client';

import { useState, useEffect, useRef, useMemo, useCallback, type CSSProperties } from 'react';
import JsBarcode from 'jsbarcode';
import { useProducts } from '@/lib/hooks/useProducts';
import { supabase } from '@/lib/supabase';
import { USER_KEY, type Product } from '@/lib/types';
import { defaultSellPrice, hasPackUnit, hasBulkUnit } from '@/lib/posSale';
import { LABEL_PRESETS, buildLabelJobs, queuePrintJob, waitForPrintJob, loadPrinterSettings, savePrinterSettings, BarcodeError } from '@/lib/wifiPrint';
import { loadSavedBoxes, savedUnitsByProduct, savedUnitCaption, type SavedUnit } from '@/lib/savedBoxes';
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
// Copies to print of each sticker type, per product. piece → SKU, pack → PK:SKU,
// box → BOX:SKU. Each product picks its own mix, so a pack and a box can carry
// different sizes/prices per product and still print together in one batch.
type Copies = { piece: number; pack: number; box: number };
type LabelInstance = { product: Product; tier: PrintTier };

// Live printer status (print_relay_status, supabase/21). info is what the shop-PC
// relay reports; last_seen refreshes ~every 10s, so the relay counts as online
// when last_seen is under 25s old — same thresholds as People & Settings → Printer.
type RelayInfo = { printerConnected?: boolean; queueFound?: boolean };
type RelayStatus = { last_seen: string | null; name: string | null; info: RelayInfo | null };

const EMPTY: Copies = { piece: 0, pack: 0, box: 0 };

export default function Labels() {
  const { products, loading, stockByLoc, boxByLoc } = useProducts();
  const [search, setSearch] = useState('');
  const [sel, setSel] = useState<Record<number, Copies>>({});
  // WiFi printing
  const [preset, setPreset] = useState<string>('40x30');
  const [printerIp, setPrinterIp] = useState('');
  const [printerPort, setPrinterPort] = useState('9100');
  const [sending, setSending] = useState(false);
  const [showPrinter, setShowPrinter] = useState(false);
  const [wifiMsg, setWifiMsg] = useState<{ text: string; ok: boolean } | null>(null);
  // Products whose barcode couldn't be generated on the last attempt. While set,
  // nothing was printed; "Fix this barcode" regenerates from the same SKU.
  const [fixNeeded, setFixNeeded] = useState<{ product: Product; value: string }[] | null>(null);
  // A product's saved packs/boxes (product_boxes), so each can be printed here
  // with its own "Pack · N pcs · BX id" sticker.
  const [savedUnits, setSavedUnits] = useState<Record<number, SavedUnit[]>>({});
  const [printingUnit, setPrintingUnit] = useState<number | null>(null);
  const loadSaved = useCallback(async () => { const { boxes, items } = await loadSavedBoxes(); setSavedUnits(savedUnitsByProduct(boxes, items)); }, []);
  useEffect(() => { loadSaved(); }, [loadSaved]);
  useEffect(() => { loadPrinterSettings().then(s => { setPrinterIp(s.printerIp); setPrinterPort(s.printerPort); }); }, []);

  // Live printer-connected indicator — polls the shop-PC relay's reported status
  // so a disconnected printer is visible here before a batch is sent (the "printer
  // not connected" error comes from the relay's USB check, not from label size).
  const [relay, setRelay] = useState<RelayStatus | null>(null);
  const [, tickRelay] = useState(0); // re-render so "last seen" freshness stays current
  useEffect(() => {
    const check = async () => { const { data, error } = await supabase.rpc('print_relay_status'); if (!error) setRelay(data as RelayStatus | null); };
    check();
    const poll = setInterval(check, 15000);
    const clock = setInterval(() => tickRelay(t => t + 1), 5000);
    return () => { clearInterval(poll); clearInterval(clock); };
  }, []);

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

  // The sticker tiers a product can print: piece always; pack / box only when
  // that size is set in Catalogue → Edit (so a product without a pack/box size
  // never offers that sticker).
  const tiersOf = useCallback((p: Product): PrintTier[] => {
    const t: PrintTier[] = ['piece'];
    if (hasPackUnit(p)) t.push('pack');
    if (hasBulkUnit(p)) t.push('box');
    return t;
  }, []);

  const instances: LabelInstance[] = useMemo(() => {
    const out: LabelInstance[] = [];
    for (const p of active) {
      const c = sel[p.product_id];
      if (!c) continue;
      for (const tier of tiersOf(p)) { const n = c[tier]; for (let i = 0; i < n; i++) out.push({ product: p, tier }); }
    }
    return out;
  }, [active, sel, tiersOf]);
  const pages = useMemo(() => { const ps: LabelInstance[][] = []; for (let i = 0; i < instances.length; i += PER_PAGE) ps.push(instances.slice(i, i + PER_PAGE)); return ps; }, [instances]);
  const totalLabels = instances.length;
  const printedCount = Object.keys(printed).length;

  // Set how many of one sticker tier to print for a product. Dropping every tier
  // to zero removes the product from the selection.
  function setCopies(pid: number, tier: PrintTier, n: number) {
    setSel(s => {
      const cur = s[pid] ?? EMPTY;
      const next: Copies = { ...cur, [tier]: Math.max(0, n) };
      const out = { ...s };
      if (next.piece <= 0 && next.pack <= 0 && next.box <= 0) delete out[pid];
      else out[pid] = next;
      return out;
    });
  }

  // Barcode value + price for a product's label at a given tier. No SKU → a
  // NO-SKU label. Pack/box carry that product's own pack/box price.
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

  // A4 sheet print (browser). Marks the printed products and clears them.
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
      const c = sel[id];
      if (!product || !c) continue;
      for (const tier of tiersOf(product)) { const n = c[tier]; if (n <= 0) continue; const value = labelFor(product, tier).value; if (value) items.push({ product, copies: n, barcodeValue: value }); }
    }
    if (items.length === 0) return;
    const pr = LABEL_PRESETS.find(p => p.key === preset) ?? LABEL_PRESETS[0];
    setSending(true); setWifiMsg(null); setFixNeeded(null);
    try {
      await savePrinterSettings(printerIp, printerPort);
      const jobs = await buildLabelJobs(items, pr.widthMm, pr.heightMm);
      const count = jobs.reduce((n, j) => n + j.copies, 0);
      const jobId = await queuePrintJob(jobs, printerIp, parseInt(printerPort) || 9100);
      setWifiMsg({ text: `Sent ${count} label${count === 1 ? '' : 's'} — waiting for the printer…`, ok: true });
      const res = await waitForPrintJob(jobId);
      if (res?.status === 'done') {
        // Really printed now → mark for every device and clear.
        await markPrinted(ids);
        setSel(s => { const n = { ...s }; for (const id of ids) delete n[id]; return n; });
        setWifiMsg({ text: `Printed ${count} label${count === 1 ? '' : 's'} ✓ — cleared`, ok: true });
      }
      else if (res?.status === 'failed') setWifiMsg({ text: `Printer error: ${res.message ?? 'failed'}`, ok: false });
      else setWifiMsg({ text: 'Queued — the printer PC has not reported back yet. Check the relay.', ok: false });
    } catch (e) {
      if (e instanceof BarcodeError) {
        // The barcode couldn't be made — buildLabelJobs queued nothing, so no
        // stickers were used. Offer a retry instead of printing anything bad.
        setFixNeeded(e.failures);
        const names = e.failures.map(f => f.product.product_name).join(', ');
        setWifiMsg({ text: `Nothing was printed — the barcode for ${names} couldn't be generated, so the batch was stopped before any sticker was sent.`, ok: false });
      } else {
        setWifiMsg({ text: e instanceof Error ? e.message : 'Could not send to printer', ok: false });
      }
    }
    finally { setSending(false); }
  }, [sel, active, preset, printerIp, printerPort, markPrinted, labelFor, tiersOf]);

  function sendWifi() {
    const ids = Object.keys(sel).map(Number);
    if (ids.length === 0) return;
    withReprintCheck(ids, () => { runWifi(ids); });
  }

  // Retry a batch whose barcodes failed. The SKU is unchanged, so the barcode is
  // regenerated to the exact same value — any labels already printed keep scanning.
  function fixBarcodes() {
    if (!fixNeeded) return;
    const ids = fixNeeded.map(f => f.product.product_id);
    setFixNeeded(null);
    runWifi(ids);
  }

  // Print one saved pack/box sticker (scans as BXid) to the label printer, with
  // its "Pack · N pcs · BX id" caption so same-product packs are distinguishable.
  async function printSavedUnit(product: Product, unit: SavedUnit) {
    const cap = savedUnitCaption(unit.kind, unit.pcs, unit.boxId);
    setPrintingUnit(unit.boxId); setWifiMsg(null); setFixNeeded(null);
    try {
      await savePrinterSettings(printerIp, printerPort);
      const pr = LABEL_PRESETS.find(p => p.key === preset) ?? LABEL_PRESETS[0];
      const jobs = await buildLabelJobs([{ product, copies: 1, barcodeValue: `BX${unit.boxId}`, caption: cap }], pr.widthMm, pr.heightMm);
      const jobId = await queuePrintJob(jobs, printerIp, parseInt(printerPort) || 9100);
      setWifiMsg({ text: `Sent ${cap} — waiting for the printer…`, ok: true });
      const res = await waitForPrintJob(jobId);
      if (res?.status === 'done') setWifiMsg({ text: `Printed ${cap} ✓`, ok: true });
      else if (res?.status === 'failed') setWifiMsg({ text: `Printer error: ${res.message ?? 'failed'}`, ok: false });
      else setWifiMsg({ text: 'Queued — the printer PC has not reported back yet. Check the relay.', ok: false });
    } catch (e) {
      if (e instanceof BarcodeError) setWifiMsg({ text: `Nothing was printed — the barcode for BX${unit.boxId} couldn't be generated.`, ok: false });
      else setWifiMsg({ text: e instanceof Error ? e.message : 'Could not send to printer', ok: false });
    } finally { setPrintingUnit(null); }
  }

  // One sticker-tier stepper cell. Disabled (—) when the product has no size for
  // that tier; the tooltip points to where to set it.
  function tierCell(p: Product, tier: PrintTier, enabled: boolean) {
    if (!enabled) return <td className="num"><span style={{ fontSize: 11, color: 'var(--ink-3)' }} title={`Set this product's ${tier} size in Catalogue → Edit to print its ${tier} sticker`}>—</span></td>;
    const n = (sel[p.product_id] ?? EMPTY)[tier];
    return (
      <td className="num">
        <div className="ops-stepper" style={{ justifyContent: 'flex-end' }}>
          <button style={{ width: 26, height: 26 }} onClick={() => setCopies(p.product_id, tier, n - 1)}>−</button>
          <input style={{ width: 42, height: 26, margin: 0 }} type="number" min="0" value={n || ''} placeholder="0" onFocus={e => e.currentTarget.select()} onChange={e => setCopies(p.product_id, tier, parseInt(e.target.value) || 0)} onWheel={e => e.currentTarget.blur()} />
          <button style={{ width: 26, height: 26 }} onClick={() => setCopies(p.product_id, tier, n + 1)}>+</button>
        </div>
      </td>
    );
  }

  const relaySecsAgo = relay?.last_seen ? Math.max(0, Math.round((Date.now() - Date.parse(relay.last_seen)) / 1000)) : null;
  const relayOnline = relaySecsAgo != null && relaySecsAgo < 25;
  const printerConnected = relayOnline && !!relay?.info?.printerConnected;
  const printerStatusText = !relayOnline ? 'Relay offline' : printerConnected ? '🖨 Printer connected' : 'Printer not connected';
  const printerStatusTag = printerConnected ? 'green' : relayOnline ? 'amber' : 'gray';
  const printerStatusTitle = !relayOnline
    ? 'The shop-PC relay is not reporting in — labels can’t print until it’s running. Full status in People & Settings → Printer.'
    : printerConnected
      ? 'The sticker printer is plugged in and reachable from the relay.'
      : 'The relay is running but can’t reach the printer — plug its USB cable back in (or check it’s on) before printing a batch.';

  if (loading && products.length === 0) return <div className="ops-spin" />;

  return (
    <>
      <div className="labels-top print-hide">
      <div className="ops-pagehead">
        <div><h2 style={{ fontSize: 17 }}>Print labels</h2><p>{totalLabels} label{totalLabels === 1 ? '' : 's'} selected · sent to the WiFi label printer</p></div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <span className={`ops-tag ${printerStatusTag}`} title={printerStatusTitle} style={{ whiteSpace: 'nowrap' }}>{printerStatusText}</span>
          {printedCount > 0 && <button className="ops-btn" onClick={clearPrinted} title="Reset the shared ✓ Printed marks">Clear printed ({printedCount})</button>}
          {totalLabels > 0 && <button className="ops-btn" onClick={() => setSel({})}>Clear selection</button>}
          <button className="ops-btn" onClick={() => setShowPrinter(s => !s)} aria-expanded={showPrinter} title="Printer label size / IP">⚙ Printer {showPrinter ? '▲' : '▾'}</button>
          <button className="ops-btn primary" disabled={totalLabels === 0 || sending} onClick={sendWifi}>{sending ? 'Sending…' : `Print ${totalLabels || ''}`}</button>
        </div>
      </div>

      <div className="ops-card" style={{ marginBottom: 0, padding: '10px 14px' }}>
        <span style={{ fontSize: 12.5, color: 'var(--ink-3)' }}>
          For each product set how many <b>Pcs</b>, <b>Pack</b> or <b>Box</b> stickers to print — tap a stock figure to fill that column. A pack sticker scans as <code>PK:SKU</code> and a box as <code>BOX:SKU</code>, each selling at that product&rsquo;s own pack / box price. Set a product&rsquo;s pack / box size &amp; price in Catalogue → Edit.
        </span>
      </div>

      <div className="ops-search" style={{ marginBottom: 0, marginTop: 10 }}>
        <input className="ops-input" autoFocus placeholder="Search or scan products…" value={search} onChange={e => setSearch(e.target.value)} />
        <ScanButton onScan={setSearch} />
      </div>
      </div>

      {wifiMsg && <div className="print-hide" style={{ margin: '10px 0 0', fontSize: 13, fontWeight: 500, color: wifiMsg.ok ? 'var(--green)' : 'var(--red)' }}>{wifiMsg.text}</div>}
      {fixNeeded && (
        <div className="ops-card print-hide" style={{ margin: '10px 0 0', padding: 14, border: '1px solid var(--red)', background: 'var(--red-50, #fff5f5)' }}>
          <div style={{ fontWeight: 650, fontSize: 14, marginBottom: 6 }}>⚠ Barcode couldn’t be generated — nothing was printed</div>
          <p style={{ fontSize: 13, color: 'var(--ink-2)', margin: '0 0 10', lineHeight: 1.6 }}>
            No stickers were used. Press <b>Fix this barcode</b> to regenerate it — the barcode keeps the same value, so any labels already printed will still scan.
            <br />
            {fixNeeded.map(f => <span key={f.product.product_id}>• {f.product.product_name} — <code>{f.value}</code><br /></span>)}
          </p>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="ops-btn primary" disabled={sending} onClick={fixBarcodes}>{sending ? 'Fixing…' : 'Fix this barcode'}</button>
            <button className="ops-btn" onClick={() => setFixNeeded(null)}>Dismiss</button>
          </div>
        </div>
      )}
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
            <thead><tr><th>Product</th><th>SKU</th><th className="num">In stock</th><th className="num">Pcs</th><th className="num">Pack</th><th className="num">Box</th></tr></thead>
            <tbody>
              {list.map(p => {
                const c = sel[p.product_id];
                const anySel = !!c && (c.piece > 0 || c.pack > 0 || c.box > 0);
                const pr = printed[p.product_id];
                const canPack = hasPackUnit(p);
                const canBox = hasBulkUnit(p);
                const s = stockOf(p.product_id, p.pieces_per_box);
                const perPack = p.pcs_per_pack || 0;
                const packs = perPack > 0 ? Math.floor(s.loose / perPack) : 0;
                const fill: CSSProperties = { background: 'none', border: 0, padding: 0, cursor: 'pointer', color: 'var(--teal)', font: 'inherit' };
                const dot = <span style={{ color: 'var(--ink-3)' }}> · </span>;
                return (
                  <tr key={p.product_id} style={anySel ? { background: 'var(--teal-50)' } : undefined}>
                    <td style={{ fontWeight: 600 }}>
                      {p.product_name}
                      {pr && <span className="ops-tag green" style={{ marginLeft: 8, fontSize: 10, verticalAlign: 'middle' }}
                        title={`Printed${pr.by ? ' by ' + pr.by : ''} · ${new Date(pr.at).toLocaleString()}`}>✓ Printed{pr.by ? ' · ' + pr.by : ''}</span>}
                      {(savedUnits[p.product_id]?.length ?? 0) > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                          {savedUnits[p.product_id].map(u => (
                            <button key={u.boxId} type="button" className="ops-btn" disabled={printingUnit != null}
                              title={`Print this ${u.kind}'s sticker to the label printer (scans as BX${u.boxId})`}
                              onClick={() => printSavedUnit(p, u)}
                              style={{ padding: '2px 8px', fontSize: 11, fontWeight: 500 }}>
                              {printingUnit === u.boxId ? 'Printing…' : `🖨 ${u.kind === 'pack' ? 'Pack' : 'Box'} · ${u.pcs} pcs · BX${u.boxId}`}
                            </button>
                          ))}
                        </div>
                      )}
                    </td>
                    <td style={{ fontFamily: 'var(--font-mono, monospace)', fontSize: 12, color: p.stock_keeping_unit ? 'var(--ink-2)' : 'var(--ink-3)' }}>{p.stock_keeping_unit || '— no SKU —'}</td>
                    <td className="num">
                      {s.total === 0 ? <span style={{ color: 'var(--ink-3)', fontSize: 12 }}>0</span> : (
                        <div style={{ fontSize: 12, lineHeight: 1.5, textAlign: 'right' }}>
                          {canBox && s.boxes > 0 && <button style={fill} title="Fill the Box column with the boxes in stock" onClick={() => setCopies(p.product_id, 'box', s.boxes)}>{s.boxes} box{s.boxes === 1 ? '' : 'es'}</button>}
                          {canBox && s.boxes > 0 && (packs > 0 || s.loose > 0) && dot}
                          {canPack && packs > 0 && <button style={fill} title="Fill the Pack column with the packs in stock" onClick={() => setCopies(p.product_id, 'pack', packs)}>{packs} pack{packs === 1 ? '' : 's'}</button>}
                          {canPack && packs > 0 && s.loose > 0 && dot}
                          {s.loose > 0 && <button style={fill} title="Fill the Pcs column with the loose pieces" onClick={() => setCopies(p.product_id, 'piece', s.loose)}>{s.loose} pcs</button>}
                        </div>
                      )}
                    </td>
                    {tierCell(p, 'piece', true)}
                    {tierCell(p, 'pack', canPack)}
                    {tierCell(p, 'box', canBox)}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {totalLabels === 0 ? <div className="ops-empty print-hide">Set how many Pcs, Pack or Box stickers to print for each product.</div> : (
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
