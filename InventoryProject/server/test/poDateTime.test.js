import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeExpectedTime } from '../services/purchasingService.js';
import { formatDisplayDate, formatDisplayDateTime, parseUTCDate } from '../utils/dateUtils.js';

test('normalizeExpectedTime validates HH:MM and returns null when empty', () => {
  assert.equal(normalizeExpectedTime(null), null);
  assert.equal(normalizeExpectedTime(''), null);
  assert.equal(normalizeExpectedTime('09:30'), '09:30');
  assert.equal(normalizeExpectedTime('14:45:00'), '14:45');
  assert.throws(() => normalizeExpectedTime('25:00'), { status: 400 });
  assert.throws(() => normalizeExpectedTime('not-a-time'), { status: 400 });
});

test('server formatDisplayDate does not invent 8:00 AM on YYYY-MM-DD dates', () => {
  const formatted = formatDisplayDate('2026-12-04');
  assert.equal(/8:00/i.test(formatted), false);
  assert.match(formatted, /Dec 4, 2026/);
});

test('parseUTCDate treats offsetless Postgres timestamps as UTC for Manila conversion', () => {
  const d = parseUTCDate('2026-11-30T08:48:16.085607');
  assert.equal(d.toISOString(), '2026-11-30T08:48:16.085Z');
  assert.match(formatDisplayDateTime('2026-11-30T08:48:16.085607'), /4:48 PM/);
});
