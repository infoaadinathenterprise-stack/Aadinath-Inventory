'use client';

// App-wide image popup (lightbox). Mounted once at the app root; any image calls
// useLightbox().open([...srcs], startIndex) on click. Overlay renders via a portal
// to <body> so it sits above every drawer/modal, on both admin and storefront.
import { createContext, useContext, useState, useCallback, useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

type Ctx = { open: (images: string[], startIndex?: number) => void };
const LightboxContext = createContext<Ctx>({ open: () => {} });
export const useLightbox = () => useContext(LightboxContext);

export function LightboxProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ images: string[]; start: number } | null>(null);
  const open = useCallback((images: string[], startIndex = 0) => {
    const list = images.filter(Boolean);
    if (list.length === 0) return;
    setState({ images: list, start: Math.max(0, Math.min(startIndex, list.length - 1)) });
  }, []);

  // Any <img data-lb> opens in the lightbox (add data-lb-src for a full-size URL,
  // data-lb-group to flip between images that share the group). Lets images opt in
  // app-wide with a single attribute, no per-image handler.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const img = (e.target as HTMLElement)?.closest?.('img[data-lb]') as HTMLImageElement | null;
      if (!img) return;
      e.preventDefault(); e.stopPropagation();
      const group = img.getAttribute('data-lb-group');
      const srcOf = (el: HTMLImageElement) => el.getAttribute('data-lb-src') || el.currentSrc || el.src;
      if (group) {
        const els = Array.from(document.querySelectorAll<HTMLImageElement>('img[data-lb-group="' + group.replace(/"/g, '\\"') + '"]'));
        open(els.map(srcOf), Math.max(0, els.indexOf(img)));
      } else open([srcOf(img)]);
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [open]);

  return (
    <LightboxContext.Provider value={{ open }}>
      {children}
      {state && <Overlay key={state.images.join('|')} images={state.images} start={state.start} onClose={() => setState(null)} />}
    </LightboxContext.Provider>
  );
}

const dist = (t: React.TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

function Overlay({ images, start, onClose }: { images: string[]; start: number; onClose: () => void }) {
  const [mounted, setMounted] = useState(false);
  const [i, setI] = useState(start);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const touch = useRef<{ x: number; startZoom: number; pinch: number | null }>({ x: 0, startZoom: 1, pinch: null });
  const multi = images.length > 1;

  useEffect(() => { setMounted(true); }, []);
  const step = useCallback((d: number) => { setI(p => (p + d + images.length) % images.length); setZoom(1); setPan({ x: 0, y: 0 }); }, [images.length]);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight' && multi) step(1);
      else if (e.key === 'ArrowLeft' && multi) step(-1);
    };
    window.addEventListener('keydown', onKey);
    return () => { document.body.style.overflow = prev; window.removeEventListener('keydown', onKey); };
  }, [multi, step, onClose]);

  const onWheel = (e: React.WheelEvent) => { setZoom(z => Math.min(4, Math.max(1, +(z - e.deltaY * 0.0015).toFixed(3)))); };
  const toggleZoom = () => { setZoom(z => (z > 1 ? 1 : 2)); setPan({ x: 0, y: 0 }); };
  const onPointerDown = (e: React.PointerEvent) => { if (zoom > 1) { drag.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y }; (e.target as Element).setPointerCapture?.(e.pointerId); } };
  const onPointerMove = (e: React.PointerEvent) => { if (drag.current) setPan({ x: drag.current.px + (e.clientX - drag.current.x), y: drag.current.py + (e.clientY - drag.current.y) }); };
  const onPointerUp = () => { drag.current = null; };

  const onTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) { touch.current.pinch = dist(e.touches); touch.current.startZoom = zoom; }
    else { touch.current.x = e.touches[0].clientX; touch.current.pinch = null; }
  };
  const onTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && touch.current.pinch) setZoom(Math.min(4, Math.max(1, +(touch.current.startZoom * dist(e.touches) / touch.current.pinch).toFixed(3))));
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    if (touch.current.pinch == null && zoom === 1 && multi) {
      const dx = (e.changedTouches[0]?.clientX ?? touch.current.x) - touch.current.x;
      if (dx > 50) step(-1); else if (dx < -50) step(1);
    }
    if (zoom <= 1 && (pan.x || pan.y)) setPan({ x: 0, y: 0 });
  };

  if (!mounted) return null;
  const btn: React.CSSProperties = { position: 'fixed', background: 'rgba(0,0,0,.45)', color: '#fff', border: '1px solid rgba(255,255,255,.25)', borderRadius: 999, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', lineHeight: 1, zIndex: 1 };

  return createPortal(
    <div onClick={onClose} onWheel={onWheel} onTouchStart={onTouchStart} onTouchMove={onTouchMove} onTouchEnd={onTouchEnd}
      style={{ position: 'fixed', inset: 0, zIndex: 100000, background: 'rgba(8,10,16,.93)', display: 'flex', alignItems: 'center', justifyContent: 'center', touchAction: 'none', overscrollBehavior: 'contain' }}>
      <button onClick={e => { e.stopPropagation(); onClose(); }} aria-label="Close" style={{ ...btn, top: 14, right: 14, width: 44, height: 44, fontSize: 26 }}>×</button>
      {multi && <>
        <button onClick={e => { e.stopPropagation(); step(-1); }} aria-label="Previous" style={{ ...btn, left: 10, top: '50%', transform: 'translateY(-50%)', width: 44, height: 44, fontSize: 30 }}>‹</button>
        <button onClick={e => { e.stopPropagation(); step(1); }} aria-label="Next" style={{ ...btn, right: 10, top: '50%', transform: 'translateY(-50%)', width: 44, height: 44, fontSize: 30 }}>›</button>
        <div style={{ position: 'fixed', bottom: 16, left: '50%', transform: 'translateX(-50%)', background: 'rgba(0,0,0,.5)', color: '#fff', padding: '4px 12px', borderRadius: 999, fontSize: 13, zIndex: 1 }}>{i + 1} / {images.length}</div>
      </>}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={images[i]} alt="" draggable={false}
        onClick={e => e.stopPropagation()} onDoubleClick={toggleZoom}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerLeave={onPointerUp}
        style={{ maxWidth: '94vw', maxHeight: '90vh', objectFit: 'contain', borderRadius: 8, userSelect: 'none', transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`, transition: drag.current ? 'none' : 'transform .12s ease', cursor: zoom > 1 ? 'grab' : 'zoom-in' }} />
    </div>,
    document.body,
  );
}
