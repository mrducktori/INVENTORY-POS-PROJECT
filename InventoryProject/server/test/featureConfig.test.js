import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { supabase } from "../config/supabaseClient.js";
import { getFeatureConfig, getDisabledFeatures, setFeatureConfig, requireFeature, requireOwnSwitch } from "../services/featureService.js";
import featuresRouter from "../routes/features.js";

let stored; // undefined = no row
let upserts;
supabase.from = () => ({
  select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: stored === undefined ? null : { description: stored }, error: null }) }) }),
  upsert: async (row) => { upserts.push(row); stored = row.description; return { error: null }; },
});
beforeEach(() => { stored = undefined; upserts = []; });

const gate = async (mw) => {
  const out = { nexted: false };
  const res = { status(c) { out.status = c; return this; }, json(b) { out.body = b; return this; } };
  await mw({}, res, (e) => { out.nexted = !e; out.err = e; });
  return out;
};
const rejects = (p, status) => assert.rejects(p, (e) => e.status === status);

test("missing row = nothing disabled", async () => {
  await setFeatureConfig({ disabled: [] }); stored = undefined; // sets cache null
  const c = await getFeatureConfig();
  assert.deepEqual(c.disabled, []);
  assert.deepEqual(c.hidden.Staff, []);
});

test("old plain array reads as disabled with empty hidden", async () => {
  await setFeatureConfig({ disabled: [] }); // invalidates the cache
  stored = JSON.stringify(["POS", "Bogus"]);
  assert.deepEqual(await getDisabledFeatures(), ["POS"]);
});

test("new format round trip, dedupes, keeps hidden on bare disabled", async () => {
  const cfg = await setFeatureConfig({ disabled: ["POS", "POS", "POS.KDS"], hidden: { Staff: ["Reports", "Reports"], Admin: ["Forecasting.SpecialDates"] } });
  assert.deepEqual(cfg.disabled, ["POS", "POS.KDS"]);
  assert.deepEqual(JSON.parse(upserts.at(-1).description).hidden.Staff, ["Reports"]);
  assert.deepEqual((await getFeatureConfig()).hidden.Admin, ["Forecasting.SpecialDates"]);
  const again = await setFeatureConfig({ disabled: ["POS"] }); // old client
  assert.deepEqual(again.hidden.Staff, ["Reports"]);
});

test("validation rejects unknown key, unknown role, protected keys (also for the Owner)", async () => {
  await rejects(setFeatureConfig({ disabled: ["Nope"] }), 400);
  await rejects(setFeatureConfig({ disabled: [], hidden: { Staff: ["Nope"] } }), 400);
  await rejects(setFeatureConfig({ disabled: [], hidden: { Janitor: [] } }), 400);
  await rejects(setFeatureConfig({ disabled: [], hidden: { Owner: ["FeatureSwitches"] } }), 400);
  await rejects(setFeatureConfig({ disabled: ["Dashboard"] }), 400);
  await rejects(setFeatureConfig({ disabled: [], hidden: { Staff: ["FeatureSwitches"] } }), 400);
});

test("the Owner can hide features from themselves", async () => {
  const cfg = await setFeatureConfig({ disabled: [], hidden: { Owner: ["Reports"] } });
  assert.deepEqual(cfg.hidden.Owner, ["Reports"]);
  await setFeatureConfig({ disabled: [], hidden: {} });
});

test("corrupt stored value fails closed", async () => {
  await setFeatureConfig({ disabled: [] });
  stored = "{not json";
  await assert.rejects(getFeatureConfig());
  stored = JSON.stringify({ hidden: {} }); // no disabled array
  await assert.rejects(getFeatureConfig());
});

test("dotted key: parent off blocks sub; sub off blocks only sub", async () => {
  await setFeatureConfig({ disabled: ["Forecasting"] });
  assert.equal((await gate(requireFeature("Forecasting.SpecialDates"))).status, 403);
  await setFeatureConfig({ disabled: ["Forecasting.SpecialDates"] });
  assert.equal((await gate(requireFeature("Forecasting"))).nexted, true);
  assert.equal((await gate(requireFeature("Forecasting.SpecialDates"))).status, 403);
});

test("requireOwnSwitch ignores the parent switch", async () => {
  await setFeatureConfig({ disabled: ["StockReceived"] });
  assert.equal((await gate(requireOwnSwitch("Inventory.DocumentOCR"))).nexted, true);
  await setFeatureConfig({ disabled: ["Inventory.DocumentOCR"] });
  assert.equal((await gate(requireOwnSwitch("Inventory.DocumentOCR"))).status, 403);
});

test("GET /api/features payload is per role; hiddenByRole only for Owner", async () => {
  await setFeatureConfig({ disabled: ["POS"], hidden: { Staff: ["Reports"], Admin: ["AuditLogs"] } });
  const handler = featuresRouter.stack.find((l) => l.route?.path === "/" && l.route.methods.get).route.stack[0].handle;
  const call = async (role) => { let body; await handler({ user: { role } }, { json: (b) => { body = b; } }, (e) => { throw e; }); return body; };
  const staff = await call("Staff");
  assert.deepEqual(staff.hidden, ["Reports"]);
  assert.equal(staff.hiddenByRole, undefined);
  assert.ok(staff.switchable.includes("POS.KDS") && staff.subFeatures["POS.KDS"] === "POS");
  const owner = await call("Owner");
  assert.deepEqual(owner.hidden, []);
  assert.deepEqual(owner.hiddenByRole.Admin, ["AuditLogs"]);
});
