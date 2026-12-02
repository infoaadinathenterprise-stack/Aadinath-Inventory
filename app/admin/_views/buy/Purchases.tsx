'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { supabase } from '@/lib/supabase';
import { useProducts } from '@/lib/hooks/useProducts';
import { stockTxn, type StockOp } from '@/lib/stockActions';
import { uploadReceipt, receiptLink } from '@/lib/deliveryReceipt';
import { DEFAULT_COMPANY_ID } from '@/lib/types';
import { useLightbox } from '@/app/components/Lightbox';
import ScanButton from '../../components/ScanButton';

import { localDay } from '@/lib/day';
const fmtKsh = (n: number | null | undefined) => n == null ? '—' : 'Ksh ' + Math.round(n).toLocaleString('en-KE');
const todayISO = () => localDay();

// bill_image_url holds either a JSON array of data-URLs (older invoices, stored
// inline in the DB) or a single value — a data-URL, an http(s) URL, or a storage
// path (newer uploads). Parse to a list; a path is signed, the rest render as-is.
function parseBillUrls(s: string | null): string[] {
  if (!s) return [];
  const t = s.trim();
  if (t.startsWith('[')) { try { const a = JSON.parse(t); return Array.isArray(a) ? a.filter((x): x is string => typeof x === 'string' && x.length > 0) : [s]; } catch { return [s]; } }
  return [s];
}
const isDirectUrl = (u: string) => u.startsWith('data:') || u.startsWith('http://') || u.startsWith('https://');

interface PurchaseRow { purchase_id: number; supplier_id: number | null; purchase_date: string | null; total_amount: number | null; status: string; notes: string | null; transporter_id: number | null; delivery_charge: number | null; bill_image_url: string | null; transporter_bill_id: number | null; delivery_receipt_path: string | null }
interface PItem { item_id: number; purchase_id: number; product_id: number; quantity: number; unit_price: number | null; total_price: number | null; location_id: number | null; discount_pct: number | null; tax_inclusive: boolean | null }
interface BillRow { bill_id: number; transporter_id: number | null; total_charge: number | null; bill_image_url: string | null; bill_date: string | null }
interface Line { key: number; productId: number | ''; qty: string; price: string; disc: string }
// One invoice line matching a product search: which purchase bought it, when,
// at what unit price, and that purchase's transport charge (delivery_charge —
// a one-off cost, or the purchase's share of a shared transporter bill).
interface FindRow { purchaseId: number; productId: number; supplierId: number | null; date: string | null; qty: number; unitPrice: number | null; lineTotal: number | null; discount: number | null; transport: number; sharedBillId: number | null }

// median unit cost across all recorded purchases, per product
function computeMedians(items: PItem[]): Record<number, number> {
  const byProd: Record<number, number[]> = {};
  for (const it of items) {
    if (it.unit_price == null || it.unit_price <= 0) continue;
    (byProd[it.product_id] ??= []).push(it.unit_price);
  }
  const out: Record<number, number> = {};
  for (const [pid, arr] of Object.entries(byProd)) {
    arr.sort((a, b) => a - b);
    const mid = Math.floor(arr.length / 2);
    out[Number(pid)] = arr.length % 2 ? arr[mid] : (arr[mid - 1] + arr[mid]) / 2;
  }
  return out;
}
const OVERPAY_FACTOR = 1.15; // 15% above the median flags as overpay

export default function Purchases() {
  const { products, locations, refresh } = useProducts();
  const { open: openImage } = useLightbox();
  const [purchases, setPurchases] = useState<PurchaseRow[]>([]);
  const [allItems, setAllItems] = useState<PItem[]>([]);
  const [suppliers, setSuppliers] = useState<{ id: number; name: string }[]>([]);
  const [transporters, setTransporters] = useState<{ id: number; name: string }[]>([]);
  const [bills, setBills] = useState<BillRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState<number | null>(null);
  const [confirmDel, setConfirmDel] = useState(false);
  const [view, setView] = useState<'purchases' | 'bills'>('purchases');
  const [prodSearch, setProdSearch] = useState('');
  const [findRows, setFindRows] = useState<FindRow[] | null>(null);
  const [finding, setFinding] = useState(false);
  const [billDetail, setBillDetail] = useState<number | null>(null);
  const [shareEdits, setShareEdits] = useState<Record<number, string>>({});
  const [savingShares, setSavingShares] = useState(false);
  const [billPhotoUrl, setBillPhotoUrl] = useState<string | null>(null);
  const [editId, setEditId] = useState<number | null>(null); // purchase being edited (null = new)
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null);
  const tt = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback((msg: string, ok: boolean) => { setToast({ msg, ok }); if (tt.current) clearTimeout(tt.current); tt.current = setTimeout(() => setToast(null), 2800); }, []);

  // form
  const [supplierId, setSupplierId] = useState<number | ''>('');
  const [date, setDate] = useState(todayISO());
  const [locId, setLocId] = useState(0);
  const [transporterId, setTransporterId] = useState<number | ''>('');
  const [deliveryCharge, setDeliveryCharge] = useState('');
  const [vatIncl, setVatIncl] = useState(true);
  const [billFiles, setBillFiles] = useState<File[]>([]); // NEW invoice pages to add
  const [existingBills, setExistingBills] = useState<string[]>([]);      // pages already on the purchase (raw, kept on save)
  const [existingBillUrls, setExistingBillUrls] = useState<string[]>([]); // resolved for display in the edit form
  // Shared transporter bill: '' = one-off (use deliveryCharge), 'new' = create a
  // new bill, number = attach to that existing bill. transBillFile = its photo.
  const [billSel, setBillSel] = useState<'' | 'new' | number>('');
  const [billTotal, setBillTotal] = useState('');
  const [transBillFile, setTransBillFile] = useState<File | null>(null);
  const [billImages, setBillImages] = useState<string[]>([]); // resolved invoice image srcs
  const [billLoading, setBillLoading] = useState(false);
  const [transportImg, setTransportImg] = useState<string | null>(null); // old transport bill photo (delivery_receipt_path)
  const [detailItemsLive, setDetailItemsLive] = useState<PItem[] | null>(null); // items fetched for the open detail
  const [lines, setLines] = useState<Line[]>([{ key: 1, productId: '', qty: '1', price: '', disc: '' }]);
  const [saving, setSaving] = useState(false);
  const nextKey = useRef(2);

  const load = useCallback(async () => {
    const [p, s, tr, tb] = await Promise.all([
      supabase.from('purchases').select('purchase_id, supplier_id, purchase_date, total_amount, status, notes, transporter_id, delivery_charge, bill_image_url, transporter_bill_id, delivery_receipt_path').order('purchase_id', { ascending: false }).limit(100),
      supabase.from('suppliers').select('supplier_id, supplier_name').eq('active_status', true).order('supplier_name'),
      supabase.from('transporters').select('transporter_id, transporter_name').eq('active_status', true).order('transporter_name'),
      supabase.from('transporter_bills').select('bill_id, transporter_id, total_charge, bill_image_url, bill_date').order('bill_id', { ascending: false }).limit(200),
    ]);
    const purchaseRows = (p.data ?? []) as PurchaseRow[];
    setPurchases(purchaseRows);
    setSuppliers((s.data ?? []).map(r => ({ id: r.supplier_id, name: r.supplier_name })));
    setTransporters((tr.data ?? []).map(r => ({ id: r.transporter_id, name: r.transporter_name })));
    setBills((tb.data ?? []) as BillRow[]);
    // Load items for exactly the purchases shown (was a global .limit(2000), which
    // dropped some purchases' lines once the table grew past 2000 rows).
    const ids = purchaseRows.map(r => r.purchase_id);
    const it = ids.length
      ? await supabase.from('purchase_items').select('item_id, purchase_id, product_id, quantity, unit_price, total_price, location_id, discount_pct, tax_inclusive').in('purchase_id', ids)
      : { data: [] as PItem[] };
    setAllItems((it.data ?? []) as PItem[]);
    setLoading(false);
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (!locId && locations.length) setLocId(locations[0].location_id); }, [locations, locId]);
  useEffect(() => {
    const row = detail == null ? null : purchases.find(p => p.purchase_id === detail);
    const raw = parseBillUrls(row?.bill_image_url ?? null);
    if (raw.length === 0) { setBillImages([]); setBillLoading(false); return; }
    let cancelled = false;
    setBillImages([]); setBillLoading(true);
    Promise.all(raw.map(u => isDirectUrl(u) ? Promise.resolve(u) : receiptLink(u).then(s => s ?? '')))
      .then(list => { if (cancelled) return; setBillImages(list.filter(Boolean)); setBillLoading(false); });
    return () => { cancelled = true; };
  }, [detail, purchases]);
  // Old transport bill photo (purchases.delivery_receipt_path, a storage path).
  useEffect(() => {
    const row = detail == null ? null : purchases.find(p => p.purchase_id === detail);
    const path = row?.delivery_receipt_path ?? null;
    if (!path) { setTransportImg(null); return; }
    let cancelled = false;
    setTransportImg(null);
    (isDirectUrl(path) ? Promise.resolve(path) : receiptLink(path).then(s => s ?? '')).then(u => { if (!cancelled) setTransportImg(u || null); });
    return () => { cancelled = true; };
  }, [detail, purchases]);
  // Resolve the edit form's existing invoice pages for display (thumbnails).
  useEffect(() => {
    if (existingBills.length === 0) { setExistingBillUrls([]); return; }
    let cancelled = false;
    Promise.all(existingBills.map(u => isDirectUrl(u) ? Promise.resolve(u) : receiptLink(u).then(s => s ?? '')))
      .then(list => { if (!cancelled) setExistingBillUrls(list); });
    return () => { cancelled = true; };
  }, [existingBills]);
  // Always fetch the open purchase's items directly, so the detail shows them
  // regardless of the bulk list load (and stays fresh after an edit).
  useEffect(() => {
    if (detail == null) { setDetailItemsLive(null); return; }
    let cancelled = false;
    setDetailItemsLive(null);
    supabase.from('purchase_items').select('item_id, purchase_id, product_id, quantity, unit_price, total_price, location_id, discount_pct, tax_inclusive').eq('purchase_id', detail)
      .then(({ data }) => { if (!cancelled) setDetailItemsLive((data ?? []) as PItem[]); });
    return () => { cancelled = true; };
  }, [detail]);
  useEffect(() => {
    const b = billDetail == null ? null : bills.find(x => x.bill_id === billDetail);
    if (b?.bill_image_url) receiptLink(b.bill_image_url).then(setBillPhotoUrl); else setBillPhotoUrl(null);
  }, [billDetail, bills]);

  const supName = (id: number | null) => suppliers.find(s => s.id === id)?.name ?? (id == null ? 'No supplier' : `#${id}`);
  const prodName = (id: number) => products.find(p => p.product_id === id)?.product_name ?? `#${id}`;
  const locName = (id: number | null) => id == null ? '—' : (locations.find(l => l.location_id === id)?.location_name ?? `Loc ${id}`);
  const trName = (id: number | null) => transporters.find(t => t.id === id)?.name ?? (id == null ? '—' : `#${id}`);
  const billById = (id: number | null) => id == null ? undefined : bills.find(b => b.bill_id === id);
  const countOnBill = (billId: number) => purchases.filter(p => p.transporter_bill_id === billId).length;
  const billsForTransporter = useMemo(() => transporterId === '' ? [] : bills.filter(b => b.transporter_id === transporterId), [bills, transporterId]);
  const purchasesOnBill = (billId: number) => purchases.filter(p => p.transporter_bill_id === billId);
  const sumShares = (billId: number) => purchasesOnBill(billId).reduce((s, p) => s + (p.delivery_charge ?? 0), 0);
  const lineNet = (l: Line) => { const q = parseInt(l.qty) || 0; const p = parseFloat(l.price) || 0; const d = parseFloat(l.disc) || 0; return q * p * (1 - Math.min(Math.max(d, 0), 100) / 100); };
  const subtotal = useMemo(() => lines.reduce((s, l) => s + lineNet(l), 0), [lines]);
  const delivery = parseFloat(deliveryCharge) || 0;
  const total = subtotal + delivery;
  const vatPortion = vatIncl ? total * 16 / 116 : 0;

  const medians = useMemo(() => computeMedians(allItems), [allItems]);
  const itemsByPurchase = useMemo(() => {
    const m: Record<number, PItem[]> = {};
    for (const it of allItems) (m[it.purchase_id] ??= []).push(it);
    return m;
  }, [allItems]);
  const isOverpay = useCallback((productId: number, unitPrice: number | null) =>
    unitPrice != null && medians[productId] != null && unitPrice > medians[productId] * OVERPAY_FACTOR, [medians]);

  // Find a product across ALL invoices (not only the loaded page): match products
  // locally, then query their purchase_items and the parent purchases for the
  // date and transport charge. Debounced; cleared when the box is empty.
  useEffect(() => {
    const q = prodSearch.trim().toLowerCase();
    if (!q) { setFindRows(null); setFinding(false); return; }
    const pids = products
      .filter(p => [p.product_name, p.stock_keeping_unit, p.brand, p.model].filter(Boolean).join(' ').toLowerCase().includes(q))
      .map(p => p.product_id).slice(0, 40);
    if (pids.length === 0) { setFindRows([]); setFinding(false); return; }
    let cancelled = false;
    setFinding(true);
    const timer = setTimeout(async () => {
      const { data: its } = await supabase.from('purchase_items')
        .select('purchase_id, product_id, quantity, unit_price, total_price, discount_pct').in('product_id', pids).limit(1000);
      const itemRows = (its ?? []) as { purchase_id: number; product_id: number; quantity: number; unit_price: number | null; total_price: number | null; discount_pct: number | null }[];
      const puids = Array.from(new Set(itemRows.map(r => r.purchase_id)));
      const purMap: Record<number, { date: string | null; supplier_id: number | null; delivery_charge: number | null; transporter_bill_id: number | null }> = {};
      if (puids.length) {
        const { data: purs } = await supabase.from('purchases')
          .select('purchase_id, purchase_date, supplier_id, delivery_charge, transporter_bill_id').in('purchase_id', puids);
        for (const r of (purs ?? []) as { purchase_id: number; purchase_date: string | null; supplier_id: number | null; delivery_charge: number | null; transporter_bill_id: number | null }[])
          purMap[r.purchase_id] = { date: r.purchase_date, supplier_id: r.supplier_id, delivery_charge: r.delivery_charge, transporter_bill_id: r.transporter_bill_id };
      }
      if (cancelled) return;
      const rows: FindRow[] = itemRows.map(it => {
        const pr = purMap[it.purchase_id];
        return { purchaseId: it.purchase_id, productId: it.product_id, supplierId: pr?.supplier_id ?? null, date: pr?.date ?? null, qty: it.quantity, unitPrice: it.unit_price, lineTotal: it.total_price, discount: it.discount_pct, transport: pr?.delivery_charge ?? 0, sharedBillId: pr?.transporter_bill_id ?? null };
      }).sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || b.purchaseId - a.purchaseId);
      setFindRows(rows);
      setFinding(false);
    }, 350);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [prodSearch, products]);

  const findGroups = useMemo(() => {
    const m: Record<number, FindRow[]> = {};
    for (const r of findRows ?? []) (m[r.productId] ??= []).push(r);
    return Object.entries(m).map(([pid, rows]) => ({ pid: Number(pid), rows }));
  }, [findRows]);

  function setLine(key: number, patch: Partial<Line>) { setLines(ls => ls.map(l => l.key === key ? { ...l, ...patch } : l)); }
  function addLine() { setLines(ls => [...ls, { key: nextKey.current++, productId: '', qty: '1', price: '', disc: '' }]); }
  function rmLine(key: number) { setLines(ls => ls.length === 1 ? ls : ls.filter(l => l.key !== key)); }
  function resetForm() { setEditId(null); setSupplierId(''); setTransporterId(''); setDeliveryCharge(''); setVatIncl(true); setBillFiles([]); setExistingBills([]); setExistingBillUrls([]); setBillSel(''); setBillTotal(''); setTransBillFile(null); setDate(todayISO()); setLines([{ key: nextKey.current++, productId: '', qty: '1', price: '', disc: '' }]); }

  // Upload one or more invoice pages for a purchase and store them together as a
  // JSON array in bill_image_url (the detail view + lightbox already read arrays).
  // Store a purchase's invoice pages: the kept existing pages + any new uploads,
  // as a JSON array in bill_image_url (null when none remain). New purchases pass
  // existing = []; edits pass the kept pages, so new pages are APPENDED, not replaced.
  async function saveBills(pid: number, existing: string[], files: File[]): Promise<void> {
    const paths: string[] = [...existing];
    for (const f of files) { try { paths.push(await uploadReceipt(pid, f)); } catch { /* skip a failed page */ } }
    await supabase.from('purchases').update({ bill_image_url: paths.length ? JSON.stringify(paths) : null }).eq('purchase_id', pid);
  }

  // Open the record form pre-filled from an existing purchase (edit mode). The
  // shared-bill transport share stays editable in the bill view, not here.
  function startEdit(pid: number) {
    const row = purchases.find(p => p.purchase_id === pid);
    const its = itemsByPurchase[pid] ?? [];
    if (!row) return;
    setEditId(pid);
    setSupplierId(row.supplier_id ?? '');
    setDate(row.purchase_date ?? todayISO());
    setLocId(its[0]?.location_id ?? locId);
    setTransporterId(row.transporter_id ?? '');
    setBillSel(row.transporter_bill_id ?? '');
    setBillTotal(''); setTransBillFile(null); setBillFiles([]); setExistingBills(parseBillUrls(row.bill_image_url));
    setDeliveryCharge(row.transporter_bill_id == null && row.delivery_charge != null ? String(row.delivery_charge) : '');
    setVatIncl(its[0]?.tax_inclusive ?? true);
    setLines(its.length ? its.map(it => ({ key: nextKey.current++, productId: it.product_id, qty: String(it.quantity), price: it.unit_price != null ? String(it.unit_price) : '', disc: it.discount_pct != null ? String(it.discount_pct) : '' })) : [{ key: nextKey.current++, productId: '', qty: '1', price: '', disc: '' }]);
    setDetail(null); setConfirmDel(false); setOpen(true);
  }

  // Save edits to an existing purchase: re-apply the stock DIFFERENCE (new − old)
  // atomically (rejected if it would drive stock negative), then replace its items
  // and fields. The shared-bill link and its share are left untouched.
  async function saveEdit() {
    if (editId == null) return;
    const items = lines.filter(l => l.productId !== '' && (parseInt(l.qty) || 0) > 0);
    if (items.length === 0) { show('Add at least one item', false); return; }
    setSaving(true);
    try {
      const oldItems = itemsByPurchase[editId] ?? [];
      const piecesOf = (productId: number, qty: number) => { const prod = products.find(p => p.product_id === productId); const ppb = prod?.pieces_per_box ?? 0; return (prod?.unit_type === 'box' && ppb > 0) ? qty * ppb : qty; };
      const delta = new Map<string, { product_id: number; location_id: number; pieces: number }>();
      const bump = (productId: number, locationId: number, pieces: number) => { const k = `${productId}:${locationId}`; const cur = delta.get(k) ?? { product_id: productId, location_id: locationId, pieces: 0 }; cur.pieces += pieces; delta.set(k, cur); };
      for (const it of oldItems) bump(it.product_id, it.location_id ?? locId, -piecesOf(it.product_id, it.quantity));
      for (const l of items) bump(Number(l.productId), locId, piecesOf(Number(l.productId), parseInt(l.qty) || 0));
      const ops: StockOp[] = [];
      for (const d of delta.values()) {
        if (d.pieces === 0) continue;
        ops.push({ product_id: d.product_id, location_id: d.location_id, company_id: DEFAULT_COMPANY_ID, dq: d.pieces, db: 0, mov_type: d.pieces >= 0 ? 'PURCHASE_IN' : 'ADJUSTMENT_OUT', mov_qty: Math.abs(d.pieces), mov_from: d.pieces >= 0 ? null : d.location_id, mov_to: d.pieces >= 0 ? d.location_id : null, reason: `Edited purchase #${editId}` });
      }
      if (ops.length) await stockTxn(ops); // atomic; throws before any item change if stock would go negative

      await supabase.from('purchase_items').delete().eq('purchase_id', editId);
      await supabase.from('purchase_items').insert(items.map(l => ({ purchase_id: editId, product_id: Number(l.productId), quantity: parseInt(l.qty) || 0, unit_price: parseFloat(l.price) || null, total_price: lineNet(l), location_id: locId, discount_pct: parseFloat(l.disc) || null, tax_inclusive: vatIncl })));

      const curBill = purchases.find(p => p.purchase_id === editId)?.transporter_bill_id ?? null;
      const upd: Record<string, unknown> = { supplier_id: supplierId === '' ? null : supplierId, purchase_date: date, total_amount: total };
      if (curBill == null) { upd.transporter_id = transporterId === '' ? null : transporterId; upd.delivery_charge = delivery || null; }
      await supabase.from('purchases').update(upd).eq('purchase_id', editId);
      for (const l of items) if (l.price) await supabase.from('products').update({ buying_price: parseFloat(l.price) }).eq('product_id', Number(l.productId));
      await saveBills(editId, existingBills, billFiles); // keep existing pages + append any new ones

      show(`Purchase #${editId} updated`, true);
      setOpen(false); resetForm(); load(); refresh();
    } catch (e) { show(e instanceof Error ? e.message : 'Could not update — stock may go negative', false); setSaving(false); }
    finally { setSaving(false); }
  }

  async function save() {
    const items = lines.filter(l => l.productId !== '' && (parseInt(l.qty) || 0) > 0);
    if (items.length === 0) { show('Add at least one item', false); return; }
    if (billSel === 'new' && transporterId === '') { show('Pick a transporter for the new bill', false); return; }
    setSaving(true);
    try {
      // Resolve the shared transporter bill (create new / link existing / none).
      let billId: number | null = null;
      let billTotalCharge = 0;
      let effTransporter: number | null = transporterId === '' ? null : transporterId;
      if (billSel === 'new') {
        const { data: bill, error: be } = await supabase.from('transporter_bills')
          .insert({ transporter_id: transporterId === '' ? null : transporterId, total_charge: parseFloat(billTotal) || null, bill_date: date })
          .select('bill_id, total_charge').single();
        if (be || !bill) throw be ?? new Error('Could not create transporter bill');
        billId = (bill as { bill_id: number }).bill_id;
        billTotalCharge = (bill as { total_charge: number | null }).total_charge ?? 0;
        if (transBillFile) { try { const path = await uploadReceipt(billId, transBillFile); await supabase.from('transporter_bills').update({ bill_image_url: path }).eq('bill_id', billId); } catch { /* photo optional */ } }
      } else if (typeof billSel === 'number') {
        billId = billSel;
        const b = billById(billId);
        billTotalCharge = b?.total_charge ?? 0;
        effTransporter = b?.transporter_id ?? effTransporter;
      }

      const { data: pur, error: pe } = await supabase.from('purchases').insert({
        supplier_id: supplierId === '' ? null : supplierId, purchase_date: date,
        total_amount: total, status: 'CONFIRMED', company_id: DEFAULT_COMPANY_ID,
        transporter_id: effTransporter,
        transporter_bill_id: billId,
        delivery_charge: billId ? null : (delivery || null),
      }).select('purchase_id').single();
      if (pe || !pur) throw pe ?? new Error('Could not create purchase');
      const pid = (pur as { purchase_id: number }).purchase_id;

      await supabase.from('purchase_items').insert(items.map(l => ({
        purchase_id: pid, product_id: Number(l.productId), quantity: parseInt(l.qty) || 0,
        unit_price: parseFloat(l.price) || null, total_price: lineNet(l), location_id: locId,
        discount_pct: parseFloat(l.disc) || null, tax_inclusive: vatIncl,
      })));

      // Goods-in → stock (as pieces), and refresh each product's buying_price.
      const ops: StockOp[] = [];
      for (const l of items) {
        const prod = products.find(p => p.product_id === Number(l.productId));
        const ppb = prod?.pieces_per_box ?? 0;
        const qty = parseInt(l.qty) || 0;
        const pieces = (prod?.unit_type === 'box' && ppb > 0) ? qty * ppb : qty;
        ops.push({ product_id: Number(l.productId), location_id: locId, company_id: DEFAULT_COMPANY_ID, dq: pieces, db: 0, mov_type: 'PURCHASE_IN', mov_qty: pieces, mov_from: null, mov_to: locId, reason: `Purchase #${pid} · ${supName(supplierId === '' ? null : supplierId)} · received ${date}` });
        if (l.price) await supabase.from('products').update({ buying_price: parseFloat(l.price) }).eq('product_id', Number(l.productId));
      }
      if (ops.length) await stockTxn(ops);

      try { if (billFiles.length) await saveBills(pid, [], billFiles); } catch (e) { show(e instanceof Error ? `Saved, but bill image failed: ${e.message}` : 'Saved, bill image failed', false); }

      // Even-split the transporter charge across every purchase now on this bill;
      // the owner fine-tunes each share later in the bill view.
      if (billId) {
        const { data: list } = await supabase.from('purchases').select('purchase_id').eq('transporter_bill_id', billId);
        const n = (list ?? []).length || 1;
        const share = Math.round((billTotalCharge || 0) / n);
        await supabase.from('purchases').update({ delivery_charge: share }).eq('transporter_bill_id', billId);
      }

      show(`Purchase #${pid} recorded · ${fmtKsh(total)}`, true);
      setOpen(false); resetForm(); load(); refresh();
    } catch (e) { show(e instanceof Error ? e.message : 'Failed', false); setSaving(false); }
    finally { setSaving(false); }
  }

  // Delete a purchase: reverse the goods-in from stock (atomic), then remove the
  // purchase + its items. If the received goods have since been sold, the stock
  // reversal fails and nothing is deleted.
  async function removePurchase(pid: number) {
    setBusy(true);
    try {
      const its = itemsByPurchase[pid] ?? [];
      const ops: StockOp[] = its.map(it => {
        const prod = products.find(p => p.product_id === it.product_id);
        const ppb = prod?.pieces_per_box ?? 0;
        const pieces = (prod?.unit_type === 'box' && ppb > 0) ? it.quantity * ppb : it.quantity;
        const loc = it.location_id ?? locId;
        return { product_id: it.product_id, location_id: loc, company_id: DEFAULT_COMPANY_ID, dq: -pieces, db: 0, mov_type: 'ADJUSTMENT_OUT', mov_qty: pieces, mov_from: loc, mov_to: null, reason: `Reversed purchase #${pid} (deleted)` };
      });
      if (ops.length) await stockTxn(ops);
      await supabase.from('purchase_items').delete().eq('purchase_id', pid);
      await supabase.from('purchases').delete().eq('purchase_id', pid);
      show(`Purchase #${pid} deleted · stock reversed`, true);
      setDetail(null); setConfirmDel(false); load(); refresh();
    } catch (e) { show(e instanceof Error ? e.message : 'Could not delete — goods may already be sold', false); }
    finally { setBusy(false); }
  }

  function openBill(billId: number) {
    setBillDetail(billId);
    setShareEdits(Object.fromEntries(purchases.filter(p => p.transporter_bill_id === billId).map(p => [p.purchase_id, String(p.delivery_charge ?? 0)])));
  }
  async function saveShares(billId: number) {
    setSavingShares(true);
    try {
      for (const p of purchases.filter(x => x.transporter_bill_id === billId)) {
        const v = Math.round(parseFloat(shareEdits[p.purchase_id] ?? '') || 0);
        if (v !== (p.delivery_charge ?? 0)) await supabase.from('purchases').update({ delivery_charge: v }).eq('purchase_id', p.purchase_id);
      }
      show('Transport shares saved', true); setBillDetail(null); load();
    } catch (e) { show(e instanceof Error ? e.message : 'Could not save shares', false); }
    finally { setSavingShares(false); }
  }

  const when = (iso: string | null) => iso ? new Date(iso + 'T00:00:00').toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
  const detailRow = detail == null ? null : purchases.find(p => p.purchase_id === detail);
  const detailItems = detail == null ? [] : (detailItemsLive ?? itemsByPurchase[detail] ?? []);
  const detailSubtotal = detailItems.reduce((s, it) => s + (it.total_price ?? 0), 0);
  const detailShare = detailRow?.delivery_charge ?? 0; // this purchase's transport cost
  const billDetailRow = billDetail == null ? null : bills.find(b => b.bill_id === billDetail) ?? null;
  const billPurchases = billDetail == null ? [] : purchases.filter(p => p.transporter_bill_id === billDetail);
  const billShareSum = billPurchases.reduce((s, p) => s + (Math.round(parseFloat(shareEdits[p.purchase_id] ?? '') || 0)), 0);

  return (
    <>
      <div className="ops-pagehead">
        <div><h2 style={{ fontSize: 17 }}>{view === 'bills' ? 'Transporter bills' : 'Purchases'}</h2><p>{view === 'bills' ? `${bills.length} bill${bills.length === 1 ? '' : 's'} · one lorry, several orders` : `${purchases.length} recorded · goods received into stock`}</p></div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: 4, background: 'var(--surface-2)', border: '1px solid var(--line)', borderRadius: 10, padding: 4 }}>
            {(['purchases', 'bills'] as const).map(v => (
              <button key={v} onClick={() => setView(v)} style={{ border: 0, borderRadius: 7, padding: '6px 12px', fontSize: 13, fontWeight: 600, cursor: 'pointer', background: view === v ? 'var(--surface)' : 'transparent', color: view === v ? 'var(--ink)' : 'var(--ink-2)', boxShadow: view === v ? 'var(--shadow)' : 'none' }}>{v === 'bills' ? 'Transporter bills' : 'Purchases'}</button>
            ))}
          </div>
          {view === 'purchases' && <button className="ops-btn primary" onClick={() => { resetForm(); setOpen(true); }}>+ Record purchase</button>}
        </div>
      </div>

      {view === 'purchases' && (
        <>
          <div className="ops-search" style={{ marginTop: 2 }}>
            <input className="ops-input" placeholder="Find a product across invoices — name, brand or SKU…" value={prodSearch} onChange={e => setProdSearch(e.target.value)} />
            <ScanButton onScan={setProdSearch} />
            {prodSearch && <button className="ops-btn" onClick={() => setProdSearch('')}>Clear</button>}
          </div>

          {prodSearch.trim() ? (
            finding && findRows == null ? <div className="ops-spin" /> :
            (findRows?.length ?? 0) === 0 ? <div className="ops-card"><div className="ops-empty">No invoices found with “{prodSearch.trim()}”.</div></div> : (
              <>
                {finding && <div style={{ fontSize: 12, color: 'var(--ink-3)', margin: '0 0 8px' }}>Updating…</div>}
                {findGroups.map(g => {
                  const prices = g.rows.map(r => r.unitPrice).filter((n): n is number => n != null);
                  const lo = prices.length ? Math.min(...prices) : null;
                  const hi = prices.length ? Math.max(...prices) : null;
                  return (
                    <div className="ops-card" key={g.pid} style={{ marginBottom: 12, padding: 0, overflow: 'hidden' }}>
                      <div style={{ padding: '10px 14px', borderBottom: '1px solid var(--line)', display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                        <div style={{ fontWeight: 700 }}>{prodName(g.pid)}</div>
                        <div style={{ fontSize: 12, color: 'var(--ink-3)' }}>{g.rows.length} invoice{g.rows.length === 1 ? '' : 's'}{lo != null ? ` · ${lo === hi ? fmtKsh(lo) : `${fmtKsh(lo)} – ${fmtKsh(hi)}`}/unit` : ''}</div>
                      </div>
                      <div className="ops-tablewrap" style={{ margin: 0 }}>
                        <table className="ops-table">
                          <thead><tr><th>Date</th><th>Invoice</th><th>Supplier</th><th className="num">Qty</th><th className="num">Unit price</th><th className="num">Transport</th><th></th></tr></thead>
                          <tbody>
                            {g.rows.map((r, i) => (
                              <tr key={`${r.purchaseId}:${i}`} onClick={() => { setDetail(r.purchaseId); setConfirmDel(false); }} style={{ cursor: 'pointer' }}>
                                <td>{when(r.date)}</td>
                                <td className="mono">#{r.purchaseId}</td>
                                <td>{supName(r.supplierId)}</td>
                                <td className="num">{r.qty}{r.discount ? <span style={{ color: 'var(--ink-3)' }}> −{r.discount}%</span> : null}</td>
                                <td className="num mono" style={{ fontWeight: 600 }}>{fmtKsh(r.unitPrice)}</td>
                                <td className="num mono">{r.transport ? fmtKsh(r.transport) : '—'}{r.sharedBillId ? <span className="ops-tag gray" style={{ marginLeft: 6 }} title="this order’s share of a shared transporter bill">bill #{r.sharedBillId}</span> : null}</td>
                                <td className="num" style={{ color: 'var(--ink-3)' }}>›</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                })}
              </>
            )
          ) : (loading ? <div className="ops-spin" /> : purchases.length === 0 ? (
            <div className="ops-card"><div className="ops-empty">No purchases yet. Record one to bring goods into stock.</div></div>
          ) : (
            <div className="ops-tablewrap">
              <table className="ops-table">
                <thead><tr><th>#</th><th>Supplier</th><th>Date</th><th className="num">Total</th><th>Items</th><th></th></tr></thead>
                <tbody>
                  {purchases.map(p => {
                    const its = itemsByPurchase[p.purchase_id] ?? [];
                    const over = its.some(it => isOverpay(it.product_id, it.unit_price));
                    return (
                      <tr key={p.purchase_id} onClick={() => { setDetail(p.purchase_id); setConfirmDel(false); }} style={{ cursor: 'pointer' }}>
                        <td className="mono">#{p.purchase_id}</td>
                        <td style={{ fontWeight: 600 }}>{supName(p.supplier_id)}</td>
                        <td>{when(p.purchase_date)}</td>
                        <td className="num mono" style={{ fontWeight: 700 }}>{fmtKsh(p.total_amount)}</td>
                        <td>{its.length}{over && <span className="ops-tag amber" style={{ marginLeft: 6 }}>overpay</span>}</td>
                        <td className="num" style={{ color: 'var(--ink-3)' }}>›</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ))}
        </>
      )}

      {view === 'bills' && (loading ? <div className="ops-spin" /> : bills.length === 0 ? (
        <div className="ops-card"><div className="ops-empty">No transporter bills yet. While recording a purchase, pick a transporter and choose &ldquo;New shared bill&rdquo;.</div></div>
      ) : (
        <div className="ops-tablewrap">
          <table className="ops-table">
            <thead><tr><th>#</th><th>Transporter</th><th>Date</th><th className="num">Total</th><th className="num">Orders</th><th className="num">Allocated</th><th></th></tr></thead>
            <tbody>
              {bills.map(b => {
                const n = countOnBill(b.bill_id);
                const alloc = sumShares(b.bill_id);
                const rem = Math.round((b.total_charge ?? 0) - alloc);
                return (
                  <tr key={b.bill_id} onClick={() => openBill(b.bill_id)} style={{ cursor: 'pointer' }}>
                    <td className="mono">#{b.bill_id}</td>
                    <td style={{ fontWeight: 600 }}>{trName(b.transporter_id)}</td>
                    <td>{when(b.bill_date)}</td>
                    <td className="num mono" style={{ fontWeight: 700 }}>{fmtKsh(b.total_charge)}</td>
                    <td className="num mono">{n}</td>
                    <td className="num mono">{fmtKsh(alloc)}{rem !== 0 && <span className="ops-tag amber" style={{ marginLeft: 4 }}>{rem > 0 ? `${fmtKsh(rem)} left` : `over ${fmtKsh(-rem)}`}</span>}</td>
                    <td className="num" style={{ color: 'var(--ink-3)' }}>›</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ))}

      {/* Record purchase modal */}
      {open && (
        <div className="ops-overlay" onClick={() => { setOpen(false); setEditId(null); }}>
          <div className="ops-modal" style={{ maxWidth: 640 }} onClick={e => e.stopPropagation()}>
            <div className="mh"><h3>{editId != null ? `Edit purchase #${editId}` : 'Record purchase'}</h3><button className="x" onClick={() => { setOpen(false); setEditId(null); }}>×</button></div>
            <div className="mb">
              <div className="ops-grid-2">
                <div className="ops-field"><label>Supplier</label><select value={supplierId} onChange={e => setSupplierId(e.target.value === '' ? '' : Number(e.target.value))}><option value="">— none —</option>{suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
                <div className="ops-field"><label>Date received</label><input type="date" value={date} max={todayISO()} onChange={e => setDate(e.target.value)} /></div>
              </div>
              <div className="ops-field"><label>Goods received into</label><select value={locId} onChange={e => setLocId(Number(e.target.value))}>{locations.map(l => <option key={l.location_id} value={l.location_id}>{l.location_name}</option>)}</select></div>
              <div className="ops-grid-2">
                <div className="ops-field"><label>Transporter</label><select value={transporterId} onChange={e => { setTransporterId(e.target.value === '' ? '' : Number(e.target.value)); setBillSel(''); }}><option value="">— none —</option>{transporters.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></div>
                {billSel === '' && <div className="ops-field"><label>Delivery charge</label><input type="number" min="0" value={deliveryCharge} onChange={e => setDeliveryCharge(e.target.value)} onWheel={e => e.currentTarget.blur()} placeholder="0" /></div>}
              </div>
              {editId == null && transporterId !== '' && (
                <div className="ops-field"><label>Transporter bill <span style={{ fontWeight: 400, color: 'var(--ink-3)' }}>(share one bill across several purchases)</span></label>
                  <select value={String(billSel)} onChange={e => setBillSel(e.target.value === '' ? '' : e.target.value === 'new' ? 'new' : Number(e.target.value))}>
                    <option value="">One-off — this delivery only</option>
                    {billsForTransporter.map(b => <option key={b.bill_id} value={b.bill_id}>{when(b.bill_date)} · {fmtKsh(b.total_charge)} · {countOnBill(b.bill_id)} order{countOnBill(b.bill_id) === 1 ? '' : 's'}</option>)}
                    <option value="new">+ New shared bill</option>
                  </select>
                </div>
              )}
              {editId == null && billSel === 'new' && (
                <div className="ops-grid-2">
                  <div className="ops-field"><label>Bill total (Ksh)</label><input type="number" min="0" value={billTotal} onChange={e => setBillTotal(e.target.value)} onWheel={e => e.currentTarget.blur()} placeholder="e.g. 10000" /></div>
                  <div className="ops-field"><label>Transporter bill photo {transBillFile && <span style={{ color: 'var(--teal)' }}>· {transBillFile.name}</span>}</label><input type="file" accept="image/*" onChange={e => setTransBillFile(e.target.files?.[0] ?? null)} style={{ fontSize: 13 }} /></div>
                </div>
              )}
              {editId == null && typeof billSel === 'number' && (() => { const b = billById(billSel); const n = countOnBill(billSel) + 1; const share = b?.total_charge ? Math.round(b.total_charge / n) : 0; return (
                <div style={{ fontSize: 12, color: 'var(--ink-2)', margin: '-2px 0 8px' }}>Joins bill #{billSel} ({fmtKsh(b?.total_charge)}). Shares re-even to ≈ {fmtKsh(share)} each across {n} order{n === 1 ? '' : 's'}; fine-tune later in Transporter bills.</div>
              ); })()}
              <label className="ops-lbl">Items <span style={{ fontWeight: 400, color: 'var(--ink-3)' }}>(qty · unit price · discount %)</span></label>
              {lines.map(l => {
                const prod = products.find(p => p.product_id === Number(l.productId));
                const med = l.productId !== '' ? medians[Number(l.productId)] : undefined;
                const over = isOverpay(Number(l.productId), parseFloat(l.price) || null);
                return (
                  <div key={l.key} style={{ marginBottom: 8, padding: 8, border: '1px solid var(--line)', borderRadius: 10, background: 'var(--surface)' }}>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 6 }}>
                      <select value={l.productId} onChange={e => { const v = e.target.value === '' ? '' : Number(e.target.value); const pr = products.find(p => p.product_id === Number(v)); setLine(l.key, { productId: v, price: l.price || (pr?.buying_price != null ? String(pr.buying_price) : '') }); }}
                        style={{ flex: 1, minWidth: 0, border: '1px solid var(--line)', borderRadius: 8, padding: '8px 10px', fontFamily: 'inherit', fontSize: 13, background: 'var(--surface-2)' }}>
                        <option value="">Select product…</option>
                        {products.filter(p => p.active_status !== false).map(p => <option key={p.product_id} value={p.product_id}>{p.product_name}</option>)}
                      </select>
                      <button className="cx" onClick={() => rmLine(l.key)} aria-label="Remove">×</button>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <label style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2, fontSize: 10, fontWeight: 600, color: 'var(--ink-3)', textTransform: 'uppercase', letterSpacing: '.03em' }}>Qty
                        <input type="number" min="1" value={l.qty} onChange={e => setLine(l.key, { qty: e.target.value })} onWheel={e => e.currentTarget.blur()} placeholder="qty" style={{ width: '100%', boxSizing: 'border-box', border: '1px solid var(--line)', borderRadius: 8, padding: '8px 6px', fontFamily: 'inherit', fontSize: 13, textAlign: 'center' }} />
                      </label>
                      <label style={{ flex: 1.3, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2, fontSize: 10, fontWeight: 600, color: 'var(--ink-3)', textTransform: 'uppercase', letterSpacing: '.03em' }}>Unit price
                        <input type="number" min="0" value={l.price} onChange={e => setLine(l.key, { price: e.target.value })} onWheel={e => e.currentTarget.blur()} placeholder={prod?.buying_price != null ? String(prod.buying_price) : 'price'} style={{ width: '100%', boxSizing: 'border-box', border: `1px solid ${over ? 'var(--amber)' : 'var(--line)'}`, borderRadius: 8, padding: '8px 6px', fontFamily: 'inherit', fontSize: 13, textAlign: 'right' }} />
                      </label>
                      <label style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2, fontSize: 10, fontWeight: 600, color: 'var(--ink-3)', textTransform: 'uppercase', letterSpacing: '.03em' }}>Disc %
                        <input type="number" min="0" max="100" value={l.disc} onChange={e => setLine(l.key, { disc: e.target.value })} onWheel={e => e.currentTarget.blur()} placeholder="0" style={{ width: '100%', boxSizing: 'border-box', border: '1px solid var(--line)', borderRadius: 8, padding: '8px 6px', fontFamily: 'inherit', fontSize: 13, textAlign: 'center' }} />
                      </label>
                    </div>
                    {over && <div style={{ fontSize: 11, color: 'var(--amber)', marginTop: 6 }}>⚠ above usual cost (median {fmtKsh(med)})</div>}
                  </div>
                );
              })}
              <button className="ops-btn" onClick={addLine} style={{ marginTop: 2 }}>+ Add item</button>
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13, cursor: 'pointer', marginTop: 12 }}>
                <input type="checkbox" checked={vatIncl} onChange={e => setVatIncl(e.target.checked)} /> Prices include 16% VAT
              </label>
              <div className="ops-field" style={{ marginTop: 10 }}>
                <label>Bill / invoice photo{(existingBills.length + billFiles.length) > 0 ? ` · ${existingBills.length + billFiles.length} page${existingBills.length + billFiles.length === 1 ? '' : 's'}` : ''} <span style={{ fontWeight: 400, color: 'var(--ink-3)' }}>(pick several for a multi-page invoice)</span></label>
                {existingBills.length > 0 && (
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
                    {existingBills.map((_, i) => (
                      <div key={i} style={{ position: 'relative' }}>
                        {existingBillUrls[i]
                          ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={existingBillUrls[i]} alt={`Page ${i + 1}`} onClick={() => openImage(existingBillUrls.filter(Boolean), i)} style={{ width: 52, height: 52, objectFit: 'cover', borderRadius: 8, border: '1px solid var(--line)', cursor: 'zoom-in' }} />
                          : <div style={{ width: 52, height: 52, borderRadius: 8, border: '1px solid var(--line)', background: 'var(--surface-2)', fontSize: 10, color: 'var(--ink-3)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>…</div>}
                        <button type="button" onClick={() => { setExistingBills(b => b.filter((_, j) => j !== i)); setExistingBillUrls(u => u.filter((_, j) => j !== i)); }} aria-label="Remove page" style={{ position: 'absolute', top: -6, right: -6, width: 18, height: 18, borderRadius: 999, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--red)', cursor: 'pointer', fontSize: 12, lineHeight: 1, padding: 0 }}>×</button>
                      </div>
                    ))}
                  </div>
                )}
                <input type="file" accept="image/*" multiple onChange={e => setBillFiles(Array.from(e.target.files ?? []))} style={{ fontSize: 13 }} />
                {billFiles.length > 0 && <div style={{ fontSize: 11.5, color: 'var(--teal)', marginTop: 4 }}>+ {billFiles.length} new page{billFiles.length === 1 ? '' : 's'} to add</div>}
              </div>
              <div style={{ marginTop: 10, borderTop: '1px solid var(--line-2)', paddingTop: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, color: 'var(--ink-2)' }}><span>Subtotal</span><span className="mono">{fmtKsh(subtotal)}</span></div>
                {delivery > 0 && <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, color: 'var(--ink-2)', marginTop: 3 }}><span>Delivery</span><span className="mono">{fmtKsh(delivery)}</span></div>}
                {vatIncl && <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--ink-3)', marginTop: 3 }}><span>incl. VAT (16%)</span><span className="mono">{fmtKsh(vatPortion)}</span></div>}
                <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 6, fontWeight: 800, fontSize: 16 }}><span>Total</span><span className="mono">{fmtKsh(total)}</span></div>
              </div>
            </div>
            <div className="mf">
              <button className="ops-btn" style={{ flex: 1, justifyContent: 'center' }} onClick={() => { setOpen(false); setEditId(null); }}>Cancel</button>
              <button className="ops-btn primary" style={{ flex: 1, justifyContent: 'center' }} disabled={saving} onClick={editId != null ? saveEdit : save}>{saving ? 'Saving…' : editId != null ? 'Update & adjust stock' : 'Record & add to stock'}</button>
            </div>
          </div>
        </div>
      )}

      {/* Purchase detail drawer */}
      {detailRow && (
        <div className="ops-overlay" onClick={() => { setDetail(null); setConfirmDel(false); }}>
          <div className="ops-modal" onClick={e => e.stopPropagation()}>
            <div className="mh"><h3>Purchase #{detailRow.purchase_id}</h3><button className="x" onClick={() => { setDetail(null); setConfirmDel(false); }}>×</button></div>
            <div className="mb">
              <div className="ops-grid-2" style={{ marginBottom: 12 }}>
                <div><div className="ops-lbl">Supplier</div><div style={{ fontWeight: 600 }}>{supName(detailRow.supplier_id)}</div></div>
                <div><div className="ops-lbl">Received</div><div>{when(detailRow.purchase_date)}</div></div>
                <div><div className="ops-lbl">Transporter</div><div>{trName(detailRow.transporter_id)}</div></div>
                <div><div className="ops-lbl">Delivery charge</div><div className="mono">{detailRow.delivery_charge ? fmtKsh(detailRow.delivery_charge) : '—'}</div></div>
              </div>
              <div className="ops-tablewrap">
                <table className="ops-table">
                  <thead><tr><th>Product</th><th>Into</th><th className="num">Qty</th><th className="num">Unit</th><th className="num">Total</th><th className="num">Suggested</th></tr></thead>
                  <tbody>
                    {detailItems.map(it => {
                      const over = isOverpay(it.product_id, it.unit_price);
                      const lineShare = detailSubtotal > 0 ? detailShare * ((it.total_price ?? 0) / detailSubtotal) : 0;
                      const perUnit = it.quantity > 0 ? lineShare / it.quantity : 0;
                      const suggested = it.unit_price != null ? Math.round(((it.unit_price ?? 0) + perUnit) * 1.3) : null;
                      return (
                        <tr key={it.item_id}>
                          <td style={{ fontWeight: 600 }}>{prodName(it.product_id)}</td>
                          <td style={{ color: 'var(--ink-3)' }}>{locName(it.location_id)}</td>
                          <td className="num mono">{it.quantity}</td>
                          <td className="num mono">{fmtKsh(it.unit_price)}{over && <span className="ops-tag amber" style={{ marginLeft: 4 }}>overpay</span>}</td>
                          <td className="num mono" style={{ fontWeight: 700 }}>{fmtKsh(it.total_price)}</td>
                          <td className="num mono" title="unit cost + transport share + 30%" style={{ color: 'var(--teal)', fontWeight: 700 }}>{suggested != null ? fmtKsh(suggested) : '—'}</td>
                        </tr>
                      );
                    })}
                    {detailItems.length === 0 && <tr><td colSpan={6} style={{ color: 'var(--ink-3)', padding: '10px 2px' }}>{detailItemsLive === null ? 'Loading items…' : 'No products recorded on this purchase.'}</td></tr>}
                  </tbody>
                </table>
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--ink-3)', marginTop: 6 }}>Suggested = unit cost + this order&rsquo;s transport share ({fmtKsh(detailShare)}, split across lines by value) + 30% margin.</div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 12, fontWeight: 800, fontSize: 16 }}><span>Total</span><span className="mono">{fmtKsh(detailRow.total_amount)}</span></div>
              {detailRow.bill_image_url && (
                <div style={{ marginTop: 12 }}>
                  <div className="ops-lbl" style={{ marginBottom: 6 }}>Invoice photo{billImages.length > 1 ? `s (${billImages.length})` : ''}</div>
                  {billLoading ? <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>loading…</span>
                    : billImages.length === 0 ? <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>bill photo unavailable</span>
                    : <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>{billImages.map((src, i) => (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img key={i} src={src} alt={`Invoice ${i + 1}`} onClick={() => openImage(billImages, i)} style={{ width: '100%', borderRadius: 10, border: '1px solid var(--line)', display: 'block', cursor: 'zoom-in' }} />
                      ))}</div>}
                </div>
              )}
              {detailRow.delivery_receipt_path && (
                <div style={{ marginTop: 12 }}>
                  <div className="ops-lbl" style={{ marginBottom: 6 }}>Transport bill</div>
                  {transportImg
                    ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={transportImg} alt="Transport bill" onClick={() => openImage([transportImg])} style={{ width: '100%', borderRadius: 10, border: '1px solid var(--line)', display: 'block', cursor: 'zoom-in' }} />
                    : <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>loading…</span>}
                </div>
              )}
            </div>
            <div className="mf">
              {!confirmDel ? (
                <>
                  <button className="ops-btn" style={{ flex: 1, justifyContent: 'center' }} onClick={() => startEdit(detailRow.purchase_id)}>Edit</button>
                  <button className="ops-btn danger" style={{ flex: 1, justifyContent: 'center' }} onClick={() => setConfirmDel(true)}>Delete</button>
                </>
              ) : (
                <>
                  <button className="ops-btn" style={{ flex: 1, justifyContent: 'center' }} disabled={busy} onClick={() => setConfirmDel(false)}>Cancel</button>
                  <button className="ops-btn danger" style={{ flex: 1, justifyContent: 'center' }} disabled={busy} onClick={() => removePurchase(detailRow.purchase_id)}>{busy ? 'Deleting…' : 'Confirm — reverse stock & delete'}</button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Transporter bill detail */}
      {billDetailRow && (
        <div className="ops-overlay" onClick={() => setBillDetail(null)}>
          <div className="ops-modal" onClick={e => e.stopPropagation()}>
            <div className="mh"><h3>Transporter bill #{billDetailRow.bill_id}</h3><button className="x" onClick={() => setBillDetail(null)}>×</button></div>
            <div className="mb">
              <div className="ops-grid-2" style={{ marginBottom: 12 }}>
                <div><div className="ops-lbl">Transporter</div><div style={{ fontWeight: 600 }}>{trName(billDetailRow.transporter_id)}</div></div>
                <div><div className="ops-lbl">Date</div><div>{when(billDetailRow.bill_date)}</div></div>
                <div><div className="ops-lbl">Total charge</div><div className="mono" style={{ fontWeight: 700 }}>{fmtKsh(billDetailRow.total_charge)}</div></div>
                <div><div className="ops-lbl">Remainder</div>{(() => { const rem = Math.round((billDetailRow.total_charge ?? 0) - billShareSum); return <div className="mono" style={{ fontWeight: 700, color: rem === 0 ? 'var(--green)' : 'var(--amber)' }}>{fmtKsh(rem)}{rem !== 0 ? (rem > 0 ? ' left' : ' over') : ''}</div>; })()}</div>
              </div>
              <label className="ops-lbl">Transport share per order <span style={{ fontWeight: 400, color: 'var(--ink-3)' }}>(edit so they add up to the total)</span></label>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
                {billPurchases.map(p => (
                  <div key={p.purchase_id} style={{ display: 'grid', gridTemplateColumns: '1fr 120px', gap: 8, alignItems: 'center' }}>
                    <div style={{ fontSize: 13, minWidth: 0 }}><b className="mono">#{p.purchase_id}</b> · {supName(p.supplier_id)} <span style={{ color: 'var(--ink-3)' }}>· goods {fmtKsh(p.total_amount)}</span></div>
                    <input type="number" min="0" value={shareEdits[p.purchase_id] ?? ''} onChange={e => setShareEdits(s => ({ ...s, [p.purchase_id]: e.target.value }))} onWheel={e => e.currentTarget.blur()} style={{ border: '1px solid var(--line)', borderRadius: 8, padding: '7px 9px', fontFamily: 'inherit', textAlign: 'right' }} />
                  </div>
                ))}
                {billPurchases.length === 0 && <div style={{ fontSize: 13, color: 'var(--ink-3)' }}>No purchases on this bill yet.</div>}
              </div>
              {billDetailRow.bill_image_url && <div style={{ marginTop: 12 }}>{billPhotoUrl ? <button className="ops-btn" onClick={() => openImage([billPhotoUrl])}>🧾 View transporter bill photo</button> : <span style={{ fontSize: 12, color: 'var(--ink-3)' }}>loading photo…</span>}</div>}
            </div>
            <div className="mf">
              <button className="ops-btn" style={{ flex: 1, justifyContent: 'center' }} onClick={() => setBillDetail(null)}>Close</button>
              <button className="ops-btn primary" style={{ flex: 1, justifyContent: 'center' }} disabled={savingShares || billPurchases.length === 0} onClick={() => saveShares(billDetailRow.bill_id)}>{savingShares ? 'Saving…' : 'Save shares'}</button>
            </div>
          </div>
        </div>
      )}

      {toast && <div className={`ops-toast ${toast.ok ? 'ok' : 'err'}`}>{toast.msg}</div>}
    </>
  );
}
