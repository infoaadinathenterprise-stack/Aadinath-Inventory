'use client';

// Camera barcode scanner for the POS, in the ops design. Reuses the proven
// zxing decode approach (back camera, TRY_HARDER, CODE128/EAN/UPC hints) and
// always offers a manual-entry box so a sale can proceed even with no camera.
import { useEffect, useRef, useState } from 'react';

interface Props { onScan: (code: string) => void; onClose: () => void }

export default function OpsScanner({ onScan, onClose }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const firedRef = useRef(false);
  const [err, setErr] = useState<string | null>(null);
  const [manual, setManual] = useState('');

  useEffect(() => {
    let stopped = false;
    let controls: { stop: () => void } | null = null;

    async function start() {
      try {
        const { BrowserMultiFormatReader } = await import('@zxing/browser');
        const { DecodeHintType, BarcodeFormat } = await import('@zxing/library');
        const hints = new Map();
        hints.set(DecodeHintType.TRY_HARDER, true);
        hints.set(DecodeHintType.POSSIBLE_FORMATS, [
          BarcodeFormat.CODE_128, BarcodeFormat.CODE_39, BarcodeFormat.EAN_13,
          BarcodeFormat.EAN_8, BarcodeFormat.UPC_A, BarcodeFormat.UPC_E,
          BarcodeFormat.QR_CODE, BarcodeFormat.DATA_MATRIX,
        ]);
        const reader = new BrowserMultiFormatReader(hints);
        const devices = await BrowserMultiFormatReader.listVideoInputDevices();
        const back = devices.find(d => /back|rear|environment/i.test(d.label)) ?? devices[devices.length - 1] ?? devices[0];
        controls = await reader.decodeFromVideoDevice(back?.deviceId ?? undefined, videoRef.current!, (result) => {
          if (!result || stopped || firedRef.current) return;
          firedRef.current = true;
          onScan(result.getText());
          setTimeout(() => { if (!stopped) firedRef.current = false; }, 1500);
        });
      } catch (e) {
        if (!stopped) setErr(e instanceof Error ? e.message : 'Camera unavailable');
      }
    }
    start();
    return () => {
      stopped = true;
      if (controls) { try { controls.stop(); } catch { /* ignore */ } }
      const v = videoRef.current;
      if (v?.srcObject) { (v.srcObject as MediaStream).getTracks().forEach(t => t.stop()); v.srcObject = null; }
    };
  }, [onScan]);

  function submitManual() {
    const code = manual.trim();
    if (!code) return;
    onScan(code);
    setManual('');
  }

  return (
    <div className="ops-scan-overlay" onClick={onClose}>
      <div className="ops-scan" onClick={e => e.stopPropagation()}>
        {err ? (
          <div className="ops-scan-err">{err}<br /><span>Enter the barcode or SKU below instead.</span></div>
        ) : (
          <video ref={videoRef} autoPlay muted playsInline />
        )}
        <p className="ops-scan-hint">Point the camera at a barcode — it&rsquo;s read automatically.</p>
        <div className="ops-scan-manual">
          <input autoFocus value={manual} placeholder="Type barcode / SKU + Enter"
            onChange={e => setManual(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') submitManual(); }} />
          <button className="ops-btn primary" onClick={submitManual}>Add</button>
        </div>
        <button className="ops-btn" onClick={onClose}>✓ Done</button>
      </div>
    </div>
  );
}
