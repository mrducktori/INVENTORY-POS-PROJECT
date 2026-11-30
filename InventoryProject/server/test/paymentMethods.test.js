import { test } from "node:test";
import assert from "node:assert/strict";
import * as ops from "../services/posOperationsService.js";
import { isFeatureOff } from "../services/featureService.js";

const withMethods = (patch = {}, extra = {}) =>
  ops.normalizePosSettings({
    payment_methods: ops.DEFAULT_POS_SETTINGS.payment_methods.map((m) => ({ ...m, ...(patch[m.id] || {}) })),
    ...extra
  });
const pay = (o, posSettings) => ops.validateAndNormalizePayments({ finalTotal: 150, posSettings, ...o });

test("settings defaults: 5 fixed methods, CASH locked on, split 2 legs", () => {
  const s = ops.normalizePosSettings({});
  assert.deepEqual(s.payment_methods.map((m) => m.id), ["CASH", "GCASH", "MAYA", "QRPH", "CARD"]);
  const by = Object.fromEntries(s.payment_methods.map((m) => [m.id, m]));
  assert.equal(by.GCASH.enabled, true);
  assert.deepEqual([by.GCASH.ref_min, by.GCASH.ref_max, by.GCASH.ref_numeric], [13, 13, true]);
  assert.equal(by.MAYA.enabled, false);
  assert.equal(by.CARD.type, "CARD");
  assert.equal(s.allow_split, true);
  assert.equal(s.max_split_legs, 2);
});

test("settings sanitise: cash forced on, unknown ids dropped, bounds clamped, legs capped", () => {
  const s = ops.normalizePosSettings({
    payment_methods: [
      { id: "CASH", enabled: false, requires_reference: true },
      { id: "BITCOIN", enabled: true },
      { id: "MAYA", enabled: true, ref_min: 0, ref_max: 999 }
    ],
    max_split_legs: 99
  });
  assert.equal(s.payment_methods.length, 5);
  assert.equal(s.payment_methods[0].enabled, true);
  assert.equal(s.payment_methods[0].requires_reference, false);
  const maya = s.payment_methods.find((m) => m.id === "MAYA");
  assert.equal(maya.enabled, true);
  assert.ok(maya.ref_min >= 1 && maya.ref_max <= 60);
  assert.equal(s.max_split_legs, 5);
  assert.throws(() => ops.normalizePosSettings({ payment_methods: [{ id: "MAYA", ref_min: 20, ref_max: 5 }] }, { strict: true }), { status: 400 });
  assert.throws(() => ops.normalizePosSettings({ payment_methods: [{ id: "MAYA", qr_image_url: "javascript:x" }] }, { strict: true }), { status: 400 });
});

test("legacy ewallet_accounts seed payment_methods when missing", () => {
  const s = ops.normalizePosSettings({ ewallet_accounts: { GCASH: { account_name: "Juan", account_number: "0917" } } });
  const g = s.payment_methods.find((m) => m.id === "GCASH");
  assert.equal(g.account_name, "Juan");
  assert.equal(g.account_number, "0917");
});

test("payments: disabled methods rejected, enabled accepted with reference rules", () => {
  for (const id of ["MAYA", "QRPH", "CARD"]) {
    assert.throws(() => pay({ payment_method: id, transaction_reference: "REF12345" }), { status: 400 });
  }
  const on = withMethods({ MAYA: { enabled: true }, CARD: { enabled: true } });
  assert.equal(pay({ payment_method: "MAYA", transaction_reference: "REF12345" }, on).payments[0].method, "MAYA");
  assert.equal(pay({ payment_method: "CARD", transaction_reference: "APPR99" }, on).payment_method, "CARD");
  assert.throws(() => pay({ payment_method: "MAYA", transaction_reference: "ab" }, on), { status: 400 });
  // GCash default is exactly 13 digits
  assert.throws(() => pay({ payment_method: "GCASH", transaction_reference: "123456789012" }), { status: 400 });
  assert.throws(() => pay({ payment_method: "GCASH", transaction_reference: "12345678901ab" }), { status: 400 });
  // reference not required -> blank allowed
  const noRef = withMethods({ MAYA: { enabled: true, requires_reference: false } });
  assert.equal(pay({ payment_method: "MAYA" }, noRef).transaction_reference, "");
});

test("split: allow_split off and leg cap", () => {
  const legs3 = [
    { method: "CASH", amount: 50 },
    { method: "GCASH", amount: 50, reference_number: "0012345678901" },
    { method: "CASH", amount: 50 }
  ];
  assert.throws(() => pay({ payment_method: "SPLIT", payments: legs3 }), { status: 400 });
  assert.equal(pay({ payment_method: "SPLIT", payments: legs3 }, withMethods({}, { max_split_legs: 3 })).payments.length, 3);
  assert.throws(() => pay({ payment_method: "SPLIT", payments: legs3.slice(0, 2) }, withMethods({}, { allow_split: false })), { status: 400 });
  assert.throws(
    () => pay({ payment_method: "SPLIT", payments: [{ method: "CASH", amount: 100 }, { method: "MAYA", amount: 50, reference_number: "REF12345" }] }),
    { status: 400 }
  );
});

test("assertEwalletReferencesUnused ignores card and empty refs without touching the DB", async () => {
  await ops.assertEwalletReferencesUnused([{ method: "CARD", reference_number: "APPR99" }, { method: "CASH", reference_number: null }]);
});

test("shift totals: unknown method is not counted as drawer cash", () => {
  const r = ops.aggregateShiftReading({ sales: [{ id: "1", total_amount: 100, payment_method: "WEIRD", status: "COMPLETED" }] });
  assert.equal(r.cash_sales, 0);
});

test("isFeatureOff: dotted key off when it or its parent is off", () => {
  assert.equal(isFeatureOff([], "POS.KDS"), false);
  assert.equal(isFeatureOff(["POS"], "POS.KDS"), true);
  assert.equal(isFeatureOff(["POS.KDS"], "POS.KDS"), true);
  assert.equal(isFeatureOff(["POS.KDS"], "POS.Voids"), false);
  assert.equal(isFeatureOff(["StockReceived"], "Inventory.DocumentOCR"), true);
  assert.equal(isFeatureOff(["POS"], "POS"), true);
});

test("payments: GCash reference typed with spaces is accepted and stored without them", () => {
  const r = pay({ payment_method: "GCASH", transaction_reference: "0012 345 678901" });
  assert.equal(r.transaction_reference, "0012345678901");
});

test("withEwalletLock runs e-wallet checkouts one at a time and lets cash through", async () => {
  const order = [];
  const job = (name) => async () => { order.push(`${name}:start`); await new Promise((r) => setTimeout(r, 20)); order.push(`${name}:end`); };
  await Promise.all([ops.withEwalletLock({ payment_method: "GCASH" }, job("a")), ops.withEwalletLock({ payments: [{ method: "maya" }] }, job("b"))]);
  assert.deepEqual(order, ["a:start", "a:end", "b:start", "b:end"]);
  order.length = 0;
  await Promise.all([ops.withEwalletLock({ payment_method: "CASH" }, job("c")), ops.withEwalletLock({ payment_method: "CASH" }, job("d"))]);
  assert.deepEqual(order, ["c:start", "d:start", "c:end", "d:end"]);
});

const SAMPLE_PROOF = "1733000000000_123e4567-e89b-12d3-a456-426614174000.png";

test("proof_mode normalization: forces CASH to REFERENCE, validates unknown modes cleanly", () => {
  const s = ops.normalizePosSettings({
    payment_methods: [
      { id: "CASH", proof_mode: "PHOTO" },
      { id: "GCASH", proof_mode: "BOTH" },
      { id: "MAYA", proof_mode: "PAYMONGO", enabled: true }
    ]
  });
  const by = Object.fromEntries(s.payment_methods.map((m) => [m.id, m]));
  assert.equal(by.CASH.proof_mode, "REFERENCE");
  assert.equal(by.CASH.requires_reference, false);
  assert.equal(by.GCASH.proof_mode, "BOTH");
  assert.equal(by.GCASH.requires_reference, true);
  assert.equal(by.MAYA.proof_mode, "PAYMONGO");
  assert.equal(by.MAYA.requires_reference, false);
  assert.throws(
    () => ops.normalizePosSettings({ payment_methods: [{ id: "GCASH", proof_mode: "BOGUS" }] }, { strict: true }),
    { status: 400 }
  );
});

test("proof_mode validation: PHOTO, BOTH, EITHER, PAYMONGO, invalid paths, and split legs", () => {
  const photoCfg = withMethods({ GCASH: { proof_mode: "PHOTO" } });
  assert.throws(() => pay({ payment_method: "GCASH", transaction_reference: "0012345678901" }, photoCfg), { status: 400 });
  assert.throws(() => pay({ payment_method: "GCASH", payment_proof_path: "../bad.png" }, photoCfg), { status: 400 });
  const photoOk = pay({ payment_method: "GCASH", payment_proof_path: SAMPLE_PROOF }, photoCfg);
  assert.equal(photoOk.payments[0].proof_path, SAMPLE_PROOF);
  assert.equal(photoOk.payments[0].reference_number, null);

  const bothCfg = withMethods({ GCASH: { proof_mode: "BOTH" } });
  assert.throws(() => pay({ payment_method: "GCASH", transaction_reference: "0012345678901" }, bothCfg), { status: 400 });
  assert.throws(() => pay({ payment_method: "GCASH", payment_proof_path: SAMPLE_PROOF }, bothCfg), { status: 400 });
  const bothOk = pay({ payment_method: "GCASH", transaction_reference: "0012345678901", payment_proof_path: SAMPLE_PROOF }, bothCfg);
  assert.equal(bothOk.payments[0].reference_number, "0012345678901");
  assert.equal(bothOk.payments[0].proof_path, SAMPLE_PROOF);

  const eitherCfg = withMethods({ GCASH: { proof_mode: "EITHER" }, MAYA: { enabled: true, proof_mode: "PAYMONGO" } });
  assert.throws(() => pay({ payment_method: "GCASH" }, eitherCfg), { status: 400 });
  assert.throws(() => pay({ payment_method: "GCASH", transaction_reference: "123" }, eitherCfg), { status: 400 });
  assert.equal(pay({ payment_method: "GCASH", payment_proof_path: SAMPLE_PROOF }, eitherCfg).payments[0].proof_path, SAMPLE_PROOF);
  assert.equal(pay({ payment_method: "GCASH", transaction_reference: "0012345678901" }, eitherCfg).payments[0].reference_number, "0012345678901");
  assert.equal(pay({ payment_method: "MAYA" }, eitherCfg).payments[0].method, "MAYA");

  const splitRes = pay({
    payment_method: "SPLIT",
    payments: [
      { method: "CASH", amount: 50 },
      { method: "GCASH", amount: 100, proof_path: SAMPLE_PROOF }
    ]
  }, eitherCfg);
  assert.equal(splitRes.payments[1].proof_path, SAMPLE_PROOF);
  assert.equal(splitRes.payments[0].proof_path, null);
});

test("hashCheckoutPayload changes when payment proof path changes", () => {
  const h1 = ops.hashCheckoutPayload({ payment_method: "GCASH", payment_proof_path: SAMPLE_PROOF });
  const h2 = ops.hashCheckoutPayload({ payment_method: "GCASH", payment_proof_path: "" });
  assert.notEqual(h1, h2);
});
