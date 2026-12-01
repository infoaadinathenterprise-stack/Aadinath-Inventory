# App-wide image lightbox

**Date:** 2026-12-01 · **App:** aadinath-showcase (admin + storefront)

## Intent / Why
Tapping any photo anywhere in the app (a product image, a purchase invoice, a
transport bill) should open it **big in a popup over the current page** — dimming
everything behind it — with a **×** close button that returns you exactly where you
were. One reusable popup, used everywhere; nothing navigates away.

## Decisions (from the owner)
- **Scope:** everywhere — the staff/admin side AND the public storefront.
- **Multiple photos:** when one item has several (e.g. a purchase with 2–3 invoice
  pages), the popup has **next/prev arrows and swipe** to move between them.
- **Actions:** **zoom** the image (pinch on phone, scroll/double-tap on laptop) and
  **close** — no download or open-in-new-tab buttons.

## Approach (one sensible way)
A single global **Lightbox** mounted once at the app root so it covers both UIs.
- `app/components/Lightbox.tsx`: a React context `LightboxProvider` + `useLightbox()`
  hook exposing `open(images: string[], startIndex = 0)`. The provider renders the
  overlay through a portal at a very high z-index, above every drawer/modal.
- Mount `<LightboxProvider>` in `app/layout.tsx` (wraps admin + storefront).
- **Overlay:** fixed full-screen dark backdrop; the image centered and contained;
  **×** top-right; close on backdrop tap, the × , and **Esc**. When `images.length > 1`:
  left/right arrows, swipe (touch), and ‹ › keys; a small "2 / 3" counter.
- **Zoom:** scroll-wheel / pinch to zoom, drag to pan when zoomed, double-tap/click
  toggles 1×↔2×; reset on close. Background scroll is locked while open.
- Works the same on phone and laptop (full-screen, large reachable × and arrows).

## Wiring (what becomes clickable)
Each photo calls `open(...)` on click (cursor: zoom-in):
- **Admin:** purchase **invoice images** (the array → arrows), the **transporter
  bill** photo, product images (ProductForm preview, Catalogue, AdminProductCard,
  POS product image).
- **Storefront:** product-card images and the product-page image(s).
Images reached today via `target="_blank"` links switch to opening the lightbox.
(Barcodes, tiny icons and logos are left alone.)

## Non-goals
- Captions, slideshows/autoplay, rotate, or editing in the popup.
- A download or share button (owner chose view + close).

## Verify
Build passes. In admin: tap a product image, a purchase invoice (flip with arrows /
swipe, see "1 / N"), and a transport bill — each opens a centered popup over the page;
×, backdrop, and Esc close it and leave the page unchanged; scroll/pinch zooms. In the
storefront: tapping a product image opens the same popup. Verified on phone and laptop.
