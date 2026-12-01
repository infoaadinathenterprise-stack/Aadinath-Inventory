import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  placeProducts, appendToGroup, removeProducts, addGroup, renameGroup, removeGroup, moveGroup, placedIds,
} from './productListEdit.ts';

const A = { g: 'A' }, B = { g: 'B' };

test('placeProducts', () => {
  assert.deepEqual(placeProducts([1, 2, 3], [3], 0), [3, 1, 2]);
  assert.deepEqual(placeProducts([1, A, 2, 3], [9, 8], 2), [1, A, 9, 8, 2, 3]);       // from the tray
  assert.deepEqual(placeProducts([1, 2, 3, 4], [2, 3], 1), [1, 2, 3, 4]);             // dropped on itself
  assert.deepEqual(placeProducts([1, 2, 3, 4], [1, 3], 2), [2, 1, 3, 4]);             // anchor is in the moved set
  assert.deepEqual(placeProducts([1, 2, 3], [1], 99), [2, 3, 1]);
  assert.deepEqual(placeProducts([1, 2], [5, 5], 0), [5, 1, 2]);
  assert.deepEqual(placeProducts([A, 1, B, 2], [2], 1), [A, 2, 1, B]);                // across groups
});

test('appendToGroup', () => {
  assert.deepEqual(appendToGroup([1, A, 2, B, 3], [9], 1), [1, A, 2, 9, B, 3]);
  assert.deepEqual(appendToGroup([1, A, 2, B, 3], [2], 3), [1, A, B, 3, 2]);
  assert.deepEqual(appendToGroup([1], [9], null), [1, 9]);
  assert.deepEqual(appendToGroup([A, 1], [1], 0), [A, 1]);
});

test('removeProducts / placedIds', () => {
  assert.deepEqual(removeProducts([1, A, 2, 3], [2, 7]), [1, A, 3]);
  assert.deepEqual([...placedIds([1, A, 2])], [1, 2]);
});

test('groups: add, rename, remove', () => {
  assert.deepEqual(addGroup([1], '  Taps '), [1, { g: 'Taps' }]);
  assert.deepEqual(addGroup([1], '   '), [1]);
  assert.deepEqual(renameGroup([A, 1], 0, 'Z'), [{ g: 'Z' }, 1]);
  assert.deepEqual(renameGroup([A, 1], 1, 'Z'), [A, 1]);
  assert.deepEqual(removeGroup([1, A, 2, B, 3], 1), [1, 2, B, 3]);
});

test('moveGroup', () => {
  assert.deepEqual(moveGroup([1, A, 2, B, 3, 4], 3, 1), [1, B, 3, 4, A, 2]);
  assert.deepEqual(moveGroup([1, A, 2, B, 3], 1, 99), [1, B, 3, A, 2]);
  assert.deepEqual(moveGroup([A, 2, B, 3], 0, 1), [A, 2, B, 3]);       // inside itself
  assert.deepEqual(moveGroup([A, 2, B, 3], 0, 2), [A, 2, B, 3]);       // its own end
  assert.deepEqual(moveGroup([A, 1, 2, B, 3], 3, 1), [A, 1, 2, B, 3]); // mid-group target snaps forward to B itself
  assert.deepEqual(moveGroup([1, A, 2, B, 3], 3, 0), [1, B, 3, A, 2]); // product target snaps to next heading (A)
});

test('inputs are not mutated', () => {
  const src = [1, A, 2]; const copy = JSON.stringify(src);
  placeProducts(src, [2], 0); moveGroup(src, 1, 0); removeGroup(src, 1);
  assert.equal(JSON.stringify(src), copy);
});
