# Aadinath Admin — Deep Test Pass

Every flow below was exercised through the real UI against the **isolated local
database** (never production) and verified with direct SQL. Dates/quantities are
from the actual run; outputs were checked, not assumed.

Legend: ✓ = verified in DB after the action.

## Point of sale — 5 sales, varied shapes
| Sale | What | Expected | Result |
|------|------|----------|--------|
| #6 | Makita ×1 (piece) | loc1 11→10 | ✓ |
| #7 | Bosch ×2 (piece) | loc1 10→8 | ✓ (later voided) |
| #8 | SKF 6204 ×1 **box** | loc1 box 1→0, loose unchanged | ✓ |
| #9 | Bosch ×10 **cross-location** | loc1 8→0, overflow pulls loc3 4→2 | ✓ |
| #10 | Posho Mill Complete Set ×1 **components** | set→0; auto-deduct prod3 ×1, prod13 ×1, prod12 ×2 | ✓ |

Totals after the run: 5 sales, Ksh 195,200, 15 items. Revenue/cost/profit on
Today's Sales matched (Ksh 195,200 / 153,100 / 42,100).

## Void + restock
- Voided sale #7 (Bosch ×2) with a reason → status VOIDED, Bosch restocked
  loc1 0→2, completed revenue 195,200→182,400. ✓
- **Bug found & fixed:** Void and withdrawal-delete used native `prompt()` /
  `confirm()`, which are suppressed in embedded webviews — Void silently did
  nothing. Replaced with ops-styled modals (commit `723f08d`).

## Approvals
- Approved request #2 (Bosch +5 → Main Store) → APPROVED, loc1 2→7 (atomic add). ✓
- Rejected request #1 (Pedrollo +20) → REJECTED, **no** stock change. ✓
- Pending count 3→1.

## Stock adjust
- Add 10 Engine Oil @ Main Store → loc1 28→38, logged ADJUSTMENT_IN. ✓
- Remove 5 Engine Oil @ Main Store → loc1 38→33, logged ADJUSTMENT_OUT. ✓
- Transfer covered by POS "Move stock" (SKF 6204 loc1 18→13 / loc3 22→27). ✓

## Audit
- Counted Makita = 8 vs system 10 → stock corrected loc1 10→8, logged
  "Audit correction (was: 10 → now: 8)". ✓

## Purchases (prior turn)
- Recorded purchase (10 @ 100) → stock +, buying_price updated. ✓
- Overpay flag: 200 vs median 100 → inline warning + row/drawer badge. ✓
- Delete purchase → atomic stock reversal (loc1 23→18), logged ADJUSTMENT_OUT. ✓

## Edge cases & atomicity
| Attempt | Guard | DB after |
|---------|-------|----------|
| Remove 50 Makita (8 on hand) | "Not enough stock to remove" | unchanged (8) ✓ |
| Move 100 Makita (8 at source) | "Not enough at the source location" | unchanged (8) ✓ |
| Void with empty reason | "A reason is required to void" | sale #10 still COMPLETED ✓ |

**Atomicity holds:** every failed operation left the database untouched — no
partial stock writes, no stray movement rows (confirmed via `stock_by_location`
and `stock_requests`).

## Not covered (needs hardware/data)
Live camera decode (no device in test pane — manual fallback verified), WiFi
label relay, sealed-box selling (no `product_boxes` data), choice-group picker
(no `choice_group` set). See FEATURE-INVENTORY.md for rationale.
