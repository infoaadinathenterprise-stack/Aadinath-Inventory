import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOrder, sanitizeItems, sectionRuns } from './productOrder.ts';

const P = id => ({ product_id: id });

test('no list → unchanged, order null', () => {
  const r = applyOrder([P(1), P(2)], null);
  assert.deepEqual(r.products.map(p => p.product_id), [1, 2]);
  assert.equal(r.order, null);
  assert.equal(applyOrder([P(1)], undefined).order, null);
});

test('unplaced first, then list sequence with sections', () => {
  const r = applyOrder([P(1), P(2), P(3), P(4), P(5)], [4, { g: 'Fast' }, 2, { g: 'Plumb' }, 1]);
  assert.deepEqual(r.products.map(p => p.product_id), [3, 5, 4, 2, 1]);
  assert.deepEqual(r.order.titles, ['New', null, 'Fast', 'Plumb']);
  assert.deepEqual(r.order.sectionOf, { 3: 0, 5: 0, 4: 1, 2: 2, 1: 3 });
});

test('unknown ids skipped; empty list → everything is New', () => {
  assert.deepEqual(applyOrder([P(1)], [99, 1]).products.map(p => p.product_id), [1]);
  assert.deepEqual(applyOrder([P(1), P(2)], []).order.sectionOf, { 1: 0, 2: 0 });
});

test('two groups with the same name stay separate sections', () => {
  const r = applyOrder([P(1), P(2)], [{ g: 'A' }, 1, { g: 'A' }, 2]);
  assert.deepEqual(r.order.sectionOf, { 1: 2, 2: 3 });
});

test('sanitizeItems drops junk and duplicate ids', () => {
  assert.deepEqual(sanitizeItems([1, '2', null, { g: '' }, { g: 'A' }, 1, 2.5, { x: 1 }, 3]), [1, { g: 'A' }, 3]);
  assert.deepEqual(sanitizeItems('nope'), []);
  assert.deepEqual(sanitizeItems(undefined), []);
});

test('sectionRuns: headings only for sections with visible products', () => {
  const { products, order } = applyOrder([P(1), P(2), P(3), P(4)], [4, { g: 'Fast' }, 2, { g: 'Empty' }, { g: 'Plumb' }, 1]);
  const runs = sectionRuns(products, order);
  assert.deepEqual(runs.map(r => [r.title, r.divider, r.products.map(p => p.product_id)]),
    [['New', false, [3]], [null, true, [4]], ['Fast', false, [2]], ['Plumb', false, [1]]]);
  const filtered = sectionRuns(products.filter(p => p.product_id !== 3 && p.product_id !== 2), order);
  assert.deepEqual(filtered.map(r => [r.title, r.divider]), [[null, false], ['Plumb', false]]);
});

test('sectionRuns with no order → one untitled run; empty → []', () => {
  assert.deepEqual(sectionRuns([P(1), P(2)], null).map(r => [r.title, r.divider, r.products.length]), [[null, false, 2]]);
  assert.deepEqual(sectionRuns([], null), []);
});
