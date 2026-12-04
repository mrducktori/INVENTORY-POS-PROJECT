import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanExpiryLots } from '../services/purchasingService.js';
import { getManilaDateOnly } from '../utils/dateUtils.js';

const daysFromToday = (n) => {
  const d = new Date(`${getManilaDateOnly()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

test('fewer than 2 lots means the line is not split', () => {
  assert.equal(cleanExpiryLots(undefined, 5), null);
  assert.equal(cleanExpiryLots([], 5), null);
  assert.equal(cleanExpiryLots([{ quantity: 5, expiry_date: daysFromToday(3) }], 5), null);
});

test('2 + 3 split of 5 is accepted and sorted earliest expiry first', () => {
  const lots = cleanExpiryLots(
    [
      { quantity: 3, expiry_date: daysFromToday(10), batch_code: 'B' },
      { quantity: 2, expiry_date: daysFromToday(4), batch_code: 'A' }
    ],
    5
  );
  assert.deepEqual(lots.map((l) => l.quantity), [2, 3]);
  assert.equal(lots[0].expiry_date, daysFromToday(4));
  assert.equal(lots[0].batch_code, 'A');
});

test('lot quantities must add up to the quantity being delivered', () => {
  assert.throws(
    () => cleanExpiryLots([{ quantity: 2, expiry_date: daysFromToday(4) }, { quantity: 2, expiry_date: daysFromToday(5) }], 5),
    /add up to 4 but 5/
  );
});

test('every lot needs a valid, non-past expiry and a positive quantity', () => {
  assert.throws(() => cleanExpiryLots([{ quantity: 2 }, { quantity: 3, expiry_date: daysFromToday(5) }], 5), /lot 1 needs an expiration date/);
  assert.throws(() => cleanExpiryLots([{ quantity: 2, expiry_date: daysFromToday(-1) }, { quantity: 3, expiry_date: daysFromToday(5) }], 5), /already past/);
  assert.throws(() => cleanExpiryLots([{ quantity: 0, expiry_date: daysFromToday(2) }, { quantity: 5, expiry_date: daysFromToday(5) }], 5), /quantity must be more than 0/);
});

test('the same lot code cannot be used twice in one line', () => {
  assert.throws(
    () => cleanExpiryLots([{ quantity: 2, expiry_date: daysFromToday(4), batch_code: 'X1' }, { quantity: 3, expiry_date: daysFromToday(5), batch_code: 'x1' }], 5),
    /used twice/
  );
});
