// WiFi label printing — queues print jobs for the relay helper that forwards
// them to the thermal sticker printer (XP-330B). Ported verbatim from the proven
// legacy Labels page so the raster format the relay expects is unchanged:
// each label is rendered client-side to a monochrome, byte-aligned raster
// (DataMatrix of the SKU + the product name), base64'd, and sent in a print_jobs
// row. A relay on the shop PC claims the job and prints it.
import { supabase } from '@/lib/supabase';
import type { Product } from '@/lib/types';

const STICKER_DPI = 203;          // this printer family's fixed resolution
const LEFT_UNPRINTABLE_MM = 3;    // the leftmost ~3 mm of the label can't print

export const LABEL_PRESETS = [
  { key: '40x30', label: '40 × 30 mm', widthMm: 40, heightMm: 30 },
  { key: '50x30', label: '50 × 30 mm', widthMm: 50, heightMm: 30 },
  { key: '50x25', label: '50 × 25 mm', widthMm: 50, heightMm: 25 },
  { key: '40x20', label: '40 × 20 mm', widthMm: 40, heightMm: 20 },
] as const;

export type LabelBitmap = { widthPx: number; heightPx: number; bytesPerRow: number; rasterBase64: string };
export type LabelJob = LabelBitmap & { widthMm: number; heightMm: number; copies: number };

// Draw a DataMatrix of `text` onto `canvas`. Throws if bwip-js can't load or the
// text can't be encoded — callers must treat a throw as "do not print this".
async function drawDataMatrix(canvas: HTMLCanvasElement, text: string, scale: number): Promise<void> {
  const bwip = (await import('bwip-js/browser')).default;
  bwip.toCanvas(canvas, { bcid: 'datamatrix', text, scale, backgroundcolor: 'ffffff', barcolor: '000000' });
}

// Thrown by buildLabelJobs when one or more labels' barcodes can't be generated.
// Carries the offending products so the UI can offer to fix/retry, and guarantees
// nothing was queued for printing.
export class BarcodeError extends Error {
  readonly failures: { product: Product; value: string }[];
  constructor(failures: { product: Product; value: string }[]) {
    super(`Could not make a barcode for ${failures.length} product${failures.length === 1 ? '' : 's'}`);
    this.name = 'BarcodeError';
    this.failures = failures;
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''; const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(binary);
}
function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > maxWidth) t = t.slice(0, -1);
  return `${t}…`;
}
function fitNameLines(ctx: CanvasRenderingContext2D, name: string, maxWidth: number, maxFontPx: number, minFontPx: number): { lines: string[]; fontPx: number } {
  for (let font = maxFontPx; font >= minFontPx; font -= 1) {
    ctx.font = `600 ${font}px sans-serif`;
    if (ctx.measureText(name).width <= maxWidth) return { lines: [name], fontPx: font };
  }
  ctx.font = `600 ${minFontPx}px sans-serif`;
  const words = name.split(' ');
  if (words.length < 2) return { lines: [fitText(ctx, name, maxWidth)], fontPx: minFontPx };
  let best = { line1: words[0], line2: words.slice(1).join(' ') }; let bestWidth = Infinity;
  for (let i = 1; i < words.length; i++) {
    const line1 = words.slice(0, i).join(' '); const line2 = words.slice(i).join(' ');
    const w = Math.max(ctx.measureText(line1).width, ctx.measureText(line2).width);
    if (w < bestWidth) { bestWidth = w; best = { line1, line2 }; }
  }
  return { lines: [fitText(ctx, best.line1, maxWidth), fitText(ctx, best.line2, maxWidth)], fontPx: minFontPx };
}

// Render one product label (barcode DataMatrix + name) to a 1-bit raster.
// `barcodeValue` is what the DataMatrix encodes and prints (defaults to the SKU);
// pack/box labels pass "PK:<SKU>"/"BOX:<SKU>" so the scan resolves to that unit.
export async function renderLabelBitmap(product: Product, widthMm: number, heightMm: number, barcodeValue?: string, caption?: string): Promise<LabelBitmap> {
  const code = (barcodeValue ?? product.stock_keeping_unit) || null;
  const bytesPerRow = Math.ceil(Math.round((widthMm / 25.4) * STICKER_DPI) / 8);
  const widthPx = bytesPerRow * 8;
  const heightPx = Math.round((heightMm / 25.4) * STICKER_DPI);
  const canvas = document.createElement('canvas');
  canvas.width = widthPx; canvas.height = heightPx;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas rendering is not supported in this browser');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, widthPx, heightPx);
  ctx.fillStyle = '#000'; ctx.textAlign = 'center';

  const safeLeft = Math.round((LEFT_UNPRINTABLE_MM / 25.4) * STICKER_DPI);
  const safeRight = widthPx - Math.round((0.5 / 25.4) * STICKER_DPI);
  const centerX = Math.round((safeLeft + safeRight) / 2);
  const maxTextW = safeRight - safeLeft - 4;
  function fitFont(text: string, weight: string, startPx: number, minPx: number, family = 'sans-serif'): number {
    let px = startPx; ctx!.font = `${weight} ${px}px ${family}`;
    while (px > minPx && ctx!.measureText(text).width > maxTextW) { px -= 1; ctx!.font = `${weight} ${px}px ${family}`; }
    return px;
  }

  let y = Math.round(heightPx * 0.04);
  if (code) {
    const sku = code;
    // Render the barcode. If it can't be encoded, let the error throw (no silent
    // "BAD SKU" placeholder) so the caller aborts the whole batch before anything
    // is queued — a blank/placeholder sticker must never reach the printer.
    const maxDim = Math.round(heightPx * 0.5);
    let dm: HTMLCanvasElement | null = null;
    for (const sc of [4, 3, 2]) {
      const c = document.createElement('canvas');
      await drawDataMatrix(c, sku, sc);
      if (c.width <= maxDim || sc === 2) { dm = c; break; }
    }
    const d = dm!;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(d, Math.round(centerX - d.width / 2), y);
    y += d.height + 6;
    // Line under the barcode: a caption ("Pack · 50 pcs · BX568") when given,
    // else the raw code. Captions use sans-serif (words); codes stay monospace.
    const under = caption || sku;
    const family = caption ? 'sans-serif' : 'monospace';
    const underPx = fitFont(under, '600', Math.round(heightPx * 0.10), 9, family);
    ctx.font = `600 ${underPx}px ${family}`; ctx.textBaseline = 'top';
    ctx.fillText(under, centerX, y); y += underPx + 6;
  } else {
    ctx.textBaseline = 'top'; ctx.font = `${Math.round(heightPx * 0.16)}px monospace`;
    ctx.fillText(product.product_name.slice(0, 16), centerX, y); y += Math.round(heightPx * 0.2);
  }

  const room = heightPx - y - 4;
  const { lines: nameLines, fontPx: nameFontPx } = fitNameLines(ctx, product.product_name, maxTextW,
    Math.min(Math.round(heightPx * 0.12), Math.floor(room / 2.3)), Math.max(8, Math.round(heightPx * 0.06)));
  ctx.font = `700 ${nameFontPx}px sans-serif`;
  const block = nameLines.length === 1 ? nameFontPx : nameFontPx * 2.15;
  let ny = y + Math.max(0, (room - block) / 2);
  for (const line of nameLines.slice(0, 2)) { ctx.fillText(line, centerX, ny); ny += nameFontPx * 1.15; }

  const imageData = ctx.getImageData(0, 0, widthPx, heightPx);
  const bytes = new Uint8Array(bytesPerRow * heightPx);
  for (let yy = 0; yy < heightPx; yy++) {
    for (let x = 0; x < widthPx; x++) {
      const i = (yy * widthPx + x) * 4;
      const lum = 0.299 * imageData.data[i] + 0.587 * imageData.data[i + 1] + 0.114 * imageData.data[i + 2];
      if (lum < 140) bytes[yy * bytesPerRow + (x >> 3)] |= 1 << (7 - (x & 7));
    }
  }
  return { widthPx, heightPx, bytesPerRow, rasterBase64: bytesToBase64(bytes) };
}

// Build print jobs for selected products at the chosen label size. Every barcode
// is generated up front; if any can't be made, we throw BarcodeError and queue
// nothing, so a bad/placeholder sticker can never be sent to the printer.
export async function buildLabelJobs(items: { product: Product; copies: number; barcodeValue?: string; caption?: string }[], widthMm: number, heightMm: number): Promise<LabelJob[]> {
  const failures: { product: Product; value: string }[] = [];
  const checked = new Set<string>();
  for (const { product, barcodeValue } of items) {
    const value = (barcodeValue ?? product.stock_keeping_unit) || '';
    if (!value || checked.has(value)) continue;
    checked.add(value);
    try { await drawDataMatrix(document.createElement('canvas'), value, 2); }
    catch { failures.push({ product, value }); }
  }
  if (failures.length) throw new BarcodeError(failures);

  const jobs: LabelJob[] = [];
  for (const { product, copies, barcodeValue, caption } of items) {
    const bm = await renderLabelBitmap(product, widthMm, heightMm, barcodeValue, caption);
    jobs.push({ ...bm, widthMm, heightMm, copies: Math.max(1, copies) });
  }
  return jobs;
}

// Queue a print job for the relay. Returns job_id.
export async function queuePrintJob(jobs: LabelJob[], printerIp: string, printerPort: number): Promise<number> {
  const labelCount = jobs.reduce((n, j) => n + (j.copies || 1), 0);
  const { data, error } = await supabase.from('print_jobs')
    .insert({ payload: { printerIp: printerIp.trim() || 'usb', printerPort: printerPort || 9100, jobs }, label_count: labelCount })
    .select('job_id').single();
  if (error || !data) throw new Error(error?.message ?? 'Could not queue the print job');
  return (data as { job_id: number }).job_id;
}

// Follow a job until the shop PC reports done/failed (up to a minute). null = no reply.
export async function waitForPrintJob(jobId: number): Promise<{ status: string; message: string | null } | null> {
  const started = Date.now();
  while (Date.now() - started < 60_000) {
    await new Promise(r => setTimeout(r, 1500));
    const { data } = await supabase.from('print_jobs').select('status, message').eq('job_id', jobId).single();
    if (data && (data.status === 'done' || data.status === 'failed')) return data as { status: string; message: string | null };
  }
  return null;
}

// Printer IP/port, remembered in print_settings (id=1), merged so other keys survive.
export async function loadPrinterSettings(): Promise<{ printerIp: string; printerPort: string }> {
  const { data } = await supabase.from('print_settings').select('settings').eq('id', 1).maybeSingle();
  const s = (data?.settings ?? {}) as { printerIp?: string; printerPort?: string };
  return { printerIp: s.printerIp ?? '', printerPort: s.printerPort ?? '9100' };
}
export async function savePrinterSettings(printerIp: string, printerPort: string): Promise<void> {
  const { data } = await supabase.from('print_settings').select('settings').eq('id', 1).maybeSingle();
  const prev = (data?.settings ?? {}) as Record<string, unknown>;
  await supabase.from('print_settings').upsert({ id: 1, settings: { ...prev, printerIp, printerPort }, updated_at: new Date().toISOString() });
}
