import test from 'node:test';
import assert from 'node:assert/strict';
import { checkCompositeDuplicate } from '../utils/stringHelper.js';

const milk = [{ id: 1, name: 'Fresh Milk', category: 'DAIRY', brand: 'Alaska' }];

test('same name, category and brand is a hard duplicate', () => {
  const dup = checkCompositeDuplicate('fresh  milk', 'dairy', milk, null, { brand: 'alaska' });
  assert.equal(dup?.isHardDuplicate, true);
});

test('same name and category with a different brand is not a duplicate', () => {
  assert.equal(checkCompositeDuplicate('Fresh Milk', 'DAIRY', milk, null, { brand: 'Magnolia' }), null);
});

test('no brand only collides with other no-brand items', () => {
  assert.equal(checkCompositeDuplicate('Fresh Milk', 'DAIRY', milk), null);
  const plain = [{ id: 2, name: 'Sugar', category: 'DRY', brand: null }];
  assert.equal(checkCompositeDuplicate('Sugar', 'DRY', plain)?.isHardDuplicate, true);
});

test('products reject exact same name and category unless category differs', () => {
  const prods = [{ id: 'p1', name: 'BLUEBERRY BREW', category: 'COFFEE', is_archived: false }];
  const sameCat = checkCompositeDuplicate('  blueberry   brew ', 'coffee', prods);
  assert.equal(sameCat?.isHardDuplicate, true);
  const diffCat = checkCompositeDuplicate('BLUEBERRY BREW', 'BREWED', prods);
  assert.equal(diffCat?.isHardDuplicate, false);
  assert.equal(diffCat?.isDuplicateWarning, true);
});
