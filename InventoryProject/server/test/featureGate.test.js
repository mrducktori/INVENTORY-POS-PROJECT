import { test } from "node:test";
import assert from "node:assert/strict";
import { supabase } from "../config/supabaseClient.js";
import { requireFeature } from "../services/featureService.js";

// Stub the one query getDisabledFeatures makes; its result is cached for 10s, enough for this file.
supabase.from = () => ({
  select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { description: JSON.stringify(["ManageProducts"]) }, error: null }) }) }),
});

const run = async (...keys) => {
  const out = { nexted: false };
  const res = { status(c) { out.status = c; return this; }, json(b) { out.body = b; return this; } };
  await requireFeature(...keys)({}, res, () => { out.nexted = true; });
  return out;
};

test("disabled feature gets 403 with featureDisabled", async () => {
  const r = await run("ManageProducts");
  assert.equal(r.nexted, false);
  assert.equal(r.status, 403);
  assert.equal(r.body.featureDisabled, "ManageProducts");
});

test("enabled feature passes through", async () => {
  assert.equal((await run("POS")).nexted, true);
});

test("multi-key gate blocks only when every listed feature is off", async () => {
  assert.equal((await run("ManageProducts", "POS")).nexted, true);
  const r = await run("ManageProducts");
  assert.equal(r.status, 403);
});
