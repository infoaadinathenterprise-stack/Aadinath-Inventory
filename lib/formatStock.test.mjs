import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stockBreakdown } from './formatStock.ts';

test('box → pack → pcs, top-down, only the sizes the product has', () => {
  assert.equal(stockBreakdown(30, 24, 6), '1 box · 1 pack');
  assert.equal(stockBreakdown(51, 24, 6), '2 boxes · 3 pcs');
  assert.equal(stockBreakdown(59, 24, 6), '2 boxes · 1 pack · 5 pcs');
  assert.equal(stockBreakdown(48, 24, 0), '2 boxes');
  assert.equal(stockBreakdown(25, 12, 0), '2 boxes · 1 pc');
});

test('no box size → packs then pcs', () => {
  assert.equal(stockBreakdown(14, 0, 6), '2 packs · 2 pcs');
  assert.equal(stockBreakdown(14, null, 6), '2 packs · 2 pcs');
});

test('no box or pack size → pcs', () => {
  assert.equal(stockBreakdown(30, 0, 0), '30 pcs');
  assert.equal(stockBreakdown(30, null, null), '30 pcs');
});

test('less than one pack, zero, and negative amounts', () => {
  assert.equal(stockBreakdown(5, 24, 6), '5 pcs');
  assert.equal(stockBreakdown(1, 0, 0), '1 pc');
  assert.equal(stockBreakdown(0, 24, 6), '0 pcs');
  assert.equal(stockBreakdown(-6, 24, 6), '1 pack');
});
