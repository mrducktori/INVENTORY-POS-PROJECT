import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isSupplierTransitionAllowed,
  isSupplierExpiryEditable,
  poLineName,
  poLineIsPerishable
} from '../services/purchasingService.js';

test('supplier cannot regress or touch terminal POs', () => {
  assert.equal(isSupplierTransitionAllowed('Partial', 'Accepted'), false);
  assert.equal(isSupplierTransitionAllowed('Delivering', 'Accepted'), false);
  assert.equal(isSupplierTransitionAllowed('Received', 'Delivering'), false);
  assert.equal(isSupplierTransitionAllowed('Proposal Pending', 'Accepted'), false);
});

test('supplier forward moves are allowed', () => {
  assert.equal(isSupplierTransitionAllowed('Pending', 'Accepted'), true);
  assert.equal(isSupplierTransitionAllowed('Accepted', 'Delivering'), true);
  assert.equal(isSupplierTransitionAllowed('Partial', 'Delivering'), true);
});

test('supplier cannot edit expiry dates once PO is Delivering or terminal', () => {
  assert.equal(isSupplierExpiryEditable('Accepted'), true);
  assert.equal(isSupplierExpiryEditable('To Be Delivered'), true);
  assert.equal(isSupplierExpiryEditable('Postponed'), true);
  assert.equal(isSupplierExpiryEditable('Partial'), true);
  assert.equal(isSupplierExpiryEditable('Delivering'), false);
  assert.equal(isSupplierExpiryEditable('In Transit'), false);
  assert.equal(isSupplierExpiryEditable('Received'), false);
  assert.equal(isSupplierExpiryEditable('Cancelled'), false);
  assert.equal(isSupplierExpiryEditable('Declined'), false);
});

test('PO line helpers resolve finished product and ingredient names & perishability consistently', () => {
  assert.equal(poLineName({ products: { name: 'Butter Croissant' } }), 'Butter Croissant');
  assert.equal(poLineName({ ingredients: { name: 'Fresh Milk' } }), 'Fresh Milk');
  assert.equal(poLineName({}), 'Item');

  assert.equal(poLineIsPerishable({ product_id: 'p1', products: { shelf_life_days: 3 } }), true);
  assert.equal(poLineIsPerishable({ product_id: 'p2', products: { shelf_life_days: null } }), false);
  assert.equal(poLineIsPerishable({ ingredient_id: 'i1', ingredients: { is_perishable: false } }), false);
  assert.equal(poLineIsPerishable({ ingredient_id: 'i2', ingredients: { is_perishable: true } }), true);
});
