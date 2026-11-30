import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyActingOwner } from '../services/posOperationsService.js';

test('only the Owner can re-authenticate for Owner-only changes', async () => {
  await assert.rejects(verifyActingOwner({ id: 'a1', role: 'Admin' }, { password: 'x' }), (e) => e.status === 403);
});

test('Owner must give a PIN or a password', async () => {
  await assert.rejects(verifyActingOwner({ id: 'o1', role: 'Owner' }, {}), (e) => e.status === 403);
});
