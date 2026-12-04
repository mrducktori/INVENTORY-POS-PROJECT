import { test } from "node:test";
import assert from "node:assert/strict";
import * as pos from "../services/posService.js";
import * as ops from "../services/posOperationsService.js";
import { isPurchaseOrderOverdue } from "../services/purchasingService.js";
import { extractGcashReferenceFromText } from "../services/ocrService.js";
import { resolveRecipeQuantityForSize } from "../services/recipesService.js";
import { getSizeVolumeRank, validateMonotonicSizeQuantities } from "../utils/sizeUtils.js";
import { isSaleVoidedOrRefunded, matchesSaleSearch, resolveSaleDerivedStatus } from "../routes/sales.js";
import { reconcileStockMovementsWithVoids } from "../../src/features/reports/utils/stockMovementReconcile.js";

test("relative stock math", () => {
  assert.equal(pos.computeNextProductStock(5, -3), 2);
  assert.equal(pos.computeNextProductStock(2, -3), null);
  assert.equal(pos.computeNextProductStock(null, 4), 4);
  assert.equal(pos.computeNextProductStock(9, 5, 10), 10);
});

test("catalog-derived add-ons and size", () => {
  const product = {
    id: "p1", name: "Latte", category: "COFFEE", price: 100,
    sizes: [{ name: "16 oz", price_add: 15, ingredient_id: "cup16", recipe_multiplier: 1.5 }],
    add_ons: [{ name: "Pearl", price: 10, ingredient_id: "ing-pearl", quantity: 30, unit: "g" }]
  };
  const map = new Map([["p1", product]]);
  const ok = ops.calculateCartPricingFromCatalog([{
    id: "p1", qty: 2, cup_size: "16 oz", cup_size_obj: { name: "16 oz", recipe_multiplier: 99, ingredient_id: "evil" },
    add_ons: [{ name: "pearl", price: 0, ingredient_id: "evil", quantity: 9999, customer_qty: 2 }, { name: "Extra Love", price: 0, customer_qty: 1 }]
  }], map);
  assert.equal(ok.itemPrices[0].unit_price, 135);
  assert.equal(ok.itemPrices[0].cup_size_obj.ingredient_id, "cup16");
  assert.deepEqual(ok.itemPrices[0].add_ons[0], { ...product.add_ons[0], customer_qty: 2 });
  assert.deepEqual(ok.itemPrices[0].add_ons[1], { name: "Extra Love", price: 0, customer_qty: 1 });
  assert.throws(() => ops.calculateCartPricingFromCatalog([{ id: "p1", qty: 1, add_ons: [{ name: "Gold", price: 50 }] }], map), { status: 400 });
  assert.throws(() => ops.calculateCartPricingFromCatalog([{ id: "p1", qty: 1, add_ons: [{ name: "Gold", ingredient_id: "x" }] }], map), { status: 400 });
});

test("shift ownership", () => {
  assert.doesNotThrow(() => ops.assertCanAccessShift({ cashier_id: "u1" }, { id: "u1", role: "Staff" }));
  assert.doesNotThrow(() => ops.assertCanAccessShift({ cashier_id: "u1" }, { id: "u2", role: "Admin" }));
  assert.throws(() => ops.assertCanAccessShift({ cashier_id: "u1" }, { id: "u2", role: "Staff" }), { status: 403 });
});

test("effectiveSizes: inherits category, hides toggled-off, never empties without sentinel, supports single & __NO_SIZE__", () => {
  const cat = [{ name: "12 oz" }, { name: "16 oz" }, { name: "22 oz" }];
  assert.deepEqual(pos.effectiveSizes({ sizes: [] }, cat).map((s) => s.name), ["12 oz", "16 oz", "22 oz"]);
  assert.deepEqual(pos.effectiveSizes({ sizes: [], hidden_sizes: ["22 OZ"] }, cat).map((s) => s.name), ["12 oz", "16 oz"]);
  assert.deepEqual(pos.effectiveSizes({ sizes: [] }, [{ name: "12 oz", is_hidden: true }, { name: "16 oz" }, { name: "22 oz" }]).map((s) => s.name), ["16 oz", "22 oz"]);
  assert.deepEqual(pos.effectiveSizes({ sizes: [{ name: "16 oz" }] }, cat).map((s) => s.name), ["16 oz"]);
  assert.deepEqual(pos.effectiveSizes({ sizes: [{ name: "Large", price_add: 0 }] }, cat).map((s) => s.name), ["Large"]);
  assert.equal(pos.effectiveSizes({ sizes: [], hidden_sizes: ["12 oz", "16 oz", "22 oz"] }, cat).length, 3);
  assert.deepEqual(pos.effectiveSizes({ sizes: [{ name: "16 oz" }], hidden_sizes: ["__NO_SIZE__"] }, cat), []);
  assert.deepEqual(pos.effectiveSizes({ sizes: [], hidden_sizes: ["__no_size__"] }, cat), []);
});

test("Senior/PWD discounts are locked by law whatever settings say", () => {
  const s = ops.normalizePosSettings({
    discount_types: [
      { id: "SENIOR", label: "Senior", rate_percent: 5, requires_id: false, vat_exempt: false, active: false },
      { id: "STUDENT", label: "Student", rate_percent: 10 }
    ]
  });
  const senior = s.discount_types.find((d) => d.id === "SENIOR");
  const pwd = s.discount_types.find((d) => d.id === "PWD");
  assert.deepEqual([senior.rate_percent, senior.vat_exempt, senior.requires_id, senior.active], [20, true, true, true]);
  assert.deepEqual([pwd.rate_percent, pwd.vat_exempt, pwd.active], [20, true, true]);
});

test("lids are deducted for dine-in too; straws only for take-out and delivery", () => {
  const size = { ingredient_id: "cup", lid_ingredient_id: "lid", straw_ingredient_id: "straw" };
  const labels = (type, sz = size) => pos.resolvePackagingIngredientIds(sz, type).map((p) => p.label);
  assert.deepEqual(labels("DINE_IN"), ["cup", "lid"]);
  assert.deepEqual(labels("TAKE_OUT"), ["cup", "lid", "straw"]);
  assert.deepEqual(labels("DINE_IN", { ...size, dine_in_no_cup: true }), ["lid"]);
  assert.deepEqual(pos.resolvePackagingIngredientIds(size, "TAKE_OUT", { noStraw: true }).map((p) => p.label), ["cup", "lid"]);
  // The cashier can serve a drink without a lid.
  assert.deepEqual(pos.resolvePackagingIngredientIds(size, "DINE_IN", { noLid: true }).map((p) => p.label), ["cup"]);
});

test("an Owner-unlocked Senior rate is kept instead of being reset to 20%", () => {
  const s = ops.normalizePosSettings({
    statutory_unlocked: true,
    discount_types: [{ id: "SENIOR", label: "Senior", rate_percent: 25, requires_id: true, vat_exempt: true, active: true }]
  });
  assert.equal(s.statutory_unlocked, true);
  assert.equal(s.discount_types.find((d) => d.id === "SENIOR").rate_percent, 25);
  // Without the flag the same input is forced back to the legal rate.
  assert.equal(ops.normalizePosSettings({ discount_types: [{ id: "SENIOR", rate_percent: 25 }] }).discount_types.find((d) => d.id === "SENIOR").rate_percent, 20);
});

test("manager PIN rate limit counts an attempt before its async work, closing a parallel-guess race", async () => {
  const rateKey = `pin-race-test-${Date.now()}`;
  // No PINs configured, so every guess fails after the synchronous reservation runs.
  // Fire more guesses than PIN_MAX_ATTEMPTS (10) at once: with the bug, they'd all read
  // the same stale "0 attempts" count and all run before any got counted.
  const attempts = Array.from({ length: 15 }, () => ops.verifyManagerPin("0000", rateKey).catch((e) => e));
  const results = await Promise.all(attempts);
  const rateLimited = results.filter((e) => e?.status === 429).length;
  // Once the 10-attempt budget is reserved, the rest must be rejected for being over the limit,
  // not for simply having the wrong PIN.
  assert.ok(rateLimited >= 5, `expected several 429s once the budget is used up, got ${rateLimited}`);
});

test("Senior/PWD discounts require customer name, ID number, and safe ID photo URL", () => {
  assert.throws(
    () =>
      ops.validateAndComputeDiscount({
        subtotal: 224,
        discount_type: "SENIOR",
        customer_name: "Maria Santos",
        discount_id_number: "SC-12345",
        discount_id_photo_url: ""
      }),
    { status: 400 }
  );

  assert.throws(
    () =>
      ops.validateAndComputeDiscount({
        subtotal: 224,
        discount_type: "PWD",
        customer_name: "Juan Dela Cruz",
        discount_id_number: "PWD-999",
        discount_id_photo_url: "javascript:alert(1)"
      }),
    { status: 400 }
  );

  const goodPath = "1700000000000_123e4567-e89b-12d3-a456-426614174000.jpg";
  for (const bad of ["https://x", "../x", "javascript:alert(1)"]) {
    assert.equal(ops.isValidProofPath(bad), false);
    assert.throws(
      () => ops.validateAndComputeDiscount({ subtotal: 224, discount_type: "SENIOR", customer_name: "Maria Santos", discount_id_number: "SC-12345", discount_id_photo_url: bad }),
      { status: 400 }
    );
  }
  const valid = ops.validateAndComputeDiscount({
    subtotal: 224,
    discount_type: "SENIOR",
    customer_name: "Maria Santos",
    discount_id_number: "SC-12345",
    discount_id_photo_url: goodPath
  });
  assert.equal(valid.discount_details.id_photo_path, goodPath);
  assert.equal(valid.discount_details.customer_name, "Maria Santos");
  assert.equal(valid.discount_details.discount_id_number, "SC-12345");

  // Single-word name, digits in name, repeated-character IDs, or non-digit IDs must be rejected.
  for (const badName of ["YES", "Maria", "123 456", "aaa bbb", "a".repeat(101)]) {
    assert.throws(
      () => ops.validateAndComputeDiscount({ subtotal: 224, discount_type: "SENIOR", customer_name: badName, discount_id_number: "OSCA-1234", discount_id_photo_url: goodPath }),
      { status: 400 }
    );
  }
  for (const badId of ["88888888888888888888888", "000000", "TEST", "123", "A".repeat(26)]) {
    assert.throws(
      () => ops.validateAndComputeDiscount({ subtotal: 224, discount_type: "SENIOR", customer_name: "Maria Santos", discount_id_number: badId, discount_id_photo_url: goodPath }),
      { status: 400 }
    );
  }
  const ncdaPwd = ops.validateAndComputeDiscount({
    subtotal: 224,
    discount_type: "PWD",
    customer_name: "Ma. Elena O'Connor",
    discount_id_number: "13-7404-000-0123456",
    discount_id_photo_url: goodPath
  });
  for (const okName of ["Jose Rizal III", "Maria Aaron", "Juan Dela Cruz"]) {
    assert.doesNotThrow(() => ops.validateBeneficiaryFullName(okName));
  }
  assert.equal(ncdaPwd.discount_details.customer_name, "Ma. Elena O'Connor");
  assert.equal(ncdaPwd.discount_details.discount_id_number, "13-7404-000-0123456");
});

test("validateAndNormalizePayments: CARD/MAYA/QRPH rejected while disabled (defaults)", () => {
  for (const legacy of ["CARD", "MAYA", "QRPH"]) {
    assert.throws(
      () =>
        ops.validateAndNormalizePayments({
          payment_method: legacy,
          transaction_reference: "REF12345",
          finalTotal: 150
        }),
      { status: 400 }
    );
    assert.throws(
      () =>
        ops.validateAndNormalizePayments({
          payment_method: "SPLIT",
          finalTotal: 150,
          payments: [
            { method: "CASH", amount: 50 },
            { method: legacy, amount: 100, reference_number: "REF12345" }
          ]
        }),
      { status: 400 }
    );
  }

  const cashRes = ops.validateAndNormalizePayments({
    payment_method: "CASH",
    amount_received: 200,
    finalTotal: 150
  });
  assert.equal(cashRes.payment_method, "CASH");
  assert.equal(cashRes.change_amount, 50);

  const gcashRes = ops.validateAndNormalizePayments({
    payment_method: "GCASH",
    transaction_reference: "0012345678901",
    finalTotal: 150
  });
  assert.equal(gcashRes.payment_method, "GCASH");
  assert.equal(gcashRes.transaction_reference, "0012345678901");

  const splitCashFirst = ops.validateAndNormalizePayments({
    payment_method: "SPLIT",
    finalTotal: 150,
    payments: [
      { method: "CASH", amount: 60 },
      { method: "GCASH", amount: 100, reference_number: "0099887766554" }
    ]
  });
  assert.equal(splitCashFirst.payment_method, "SPLIT");
  assert.equal(splitCashFirst.amount_received, 160);
  assert.equal(splitCashFirst.change_amount, 10);
  assert.equal(splitCashFirst.payments.length, 2);

  const splitGcashFirst = ops.validateAndNormalizePayments({
    payment_method: "SPLIT",
    finalTotal: 150,
    payments: [
      { method: "GCASH", amount: 50, reference_number: "0011223344556" },
      { method: "CASH", amount: 100 }
    ]
  });
  assert.equal(splitGcashFirst.payment_method, "SPLIT");
  assert.equal(splitGcashFirst.amount_received, 150);
  assert.equal(splitGcashFirst.change_amount, 0);
});

test("isPurchaseOrderOverdue: enforces 24h late-day creation grace and terminal exemption", () => {
  const nowMs = Date.now();
  const basePo = { status: "Pending", expected_date: "2020-01-01" };

  assert.equal(
    isPurchaseOrderOverdue({ ...basePo, created_at: new Date(nowMs - 2 * 3600 * 1000).toISOString() }, nowMs),
    false
  );
  assert.equal(
    isPurchaseOrderOverdue({ ...basePo, created_at: new Date(nowMs - 26 * 3600 * 1000).toISOString() }, nowMs),
    true
  );
  for (const terminal of ["Received", "Cancelled", "Declined", "DECLINED"]) {
    assert.equal(
      isPurchaseOrderOverdue(
        { status: terminal, expected_date: "2020-01-01", created_at: new Date(nowMs - 48 * 3600 * 1000).toISOString() },
        nowMs
      ),
      false
    );
  }
});

test("extractGcashReferenceFromText extracts spaced and labeled references cleanly", () => {
  assert.equal(
    extractGcashReferenceFromText("GCash Express Send\nRef. No. 0012 345 678901\nAmount P150.00"),
    "0012345678901"
  );
  assert.equal(extractGcashReferenceFromText("Transaction 0098 765 432100 confirmed"), "0098765432100");
  assert.equal(extractGcashReferenceFromText("No numeric identifier present"), null);
  assert.equal(extractGcashReferenceFromText(""), null);
});

test("normalizePosSettings strict promo checks and ewallet defaults", () => {
  const defaults = ops.normalizePosSettings({});
  assert.equal(defaults.statutory_unlocked, false);
  assert.ok(defaults.ewallet_accounts && typeof defaults.ewallet_accounts.GCASH === "object");

  assert.throws(
    () =>
      ops.normalizePosSettings(
        { promo_codes: [{ code: "X", type: "PERCENT", value: 10 }] },
        { strict: true }
      ),
    { status: 400 }
  );
});


test("resolveRecipeQuantityForSize uses explicit size_quantities and never auto-scales by recipe_multiplier", () => {
  const recipe = {
    quantity_used: 30,
    size_quantities: { "22 oz": 50 }
  };
  assert.equal(resolveRecipeQuantityForSize(recipe, "22 oz", { name: "22 oz", recipe_multiplier: 1.5 }), 50);
  // No size override -> uses exact base quantity_used (30), NOT 30 * 1.5 = 45
  assert.equal(resolveRecipeQuantityForSize(recipe, "16 oz", { name: "16 oz", recipe_multiplier: 1.5 }), 30);
  assert.equal(resolveRecipeQuantityForSize({ quantity_used: 20 }, "12 oz", { name: "12 oz", recipe_multiplier: 2 }), 20);
});

test("resolvePackagingIngredientIds honors strawOverrideId for take-out and delivery while respecting noStraw & dine-in", () => {
  const size = { ingredient_id: "cup", lid_ingredient_id: "lid", straw_ingredient_id: "regular-straw" };
  assert.deepEqual(
    pos.resolvePackagingIngredientIds(size, "TAKE_OUT", { strawOverrideId: "big-straw" }),
    [
      { ingredient_id: "cup", label: "cup" },
      { ingredient_id: "lid", label: "lid" },
      { ingredient_id: "big-straw", label: "straw" }
    ]
  );
  assert.deepEqual(
    pos.resolvePackagingIngredientIds(size, "DELIVERY", { strawOverrideId: "big-straw" }).find((p) => p.label === "straw"),
    { ingredient_id: "big-straw", label: "straw" }
  );
  assert.deepEqual(
    pos.resolvePackagingIngredientIds(size, "TAKE_OUT", { noStraw: true, strawOverrideId: "big-straw" }).map((p) => p.label),
    ["cup", "lid"]
  );
  assert.deepEqual(
    pos.resolvePackagingIngredientIds(size, "DINE_IN", { strawOverrideId: "big-straw" }).map((p) => p.label),
    ["cup", "lid"]
  );
  assert.deepEqual(
    pos.resolvePackagingIngredientIds({ ingredient_id: "cup" }, "TAKE_OUT", { strawOverrideId: "big-straw" }).map((p) => p.ingredient_id),
    ["cup", "big-straw"]
  );
});

test("calculateCartPricingFromCatalog validates add-on suggested straw overrides", () => {
  const product = {
    id: "p-coffee",
    name: "Iced Latte",
    category: "COFFEE",
    price: 120,
    sizes: [{ name: "16 oz", price_add: 10, ingredient_id: "cup16", straw_ingredient_id: "regular-straw" }],
    add_ons: []
  };
  const catMap = new Map([
    [
      "COFFEE",
      {
        category: "COFFEE",
        sizes: product.sizes,
        add_ons: [
          {
            name: "Tapioca Pearls",
            price: 15,
            ingredient_id: "ing-pearl",
            quantity: 25,
            unit: "G",
            suggested_straw_ingredient_id: "big-straw"
          }
        ]
      }
    ]
  ]);
  const prodMap = new Map([["p-coffee", product]]);

  // Valid add-on suggested straw is accepted and client-supplied straw_name is stripped
  const validOverride = ops.calculateCartPricingFromCatalog(
    [
      {
        id: "p-coffee",
        qty: 1,
        cup_size: "16 oz",
        add_ons: [{ name: "Tapioca Pearls", customer_qty: 1 }],
        modifiers: { straw_ingredient_id: "big-straw", straw_name: "SPOOFED NAME" }
      }
    ],
    prodMap,
    catMap
  );
  assert.equal(validOverride.itemPrices[0].modifiers.straw_ingredient_id, "big-straw");
  assert.equal(validOverride.itemPrices[0].modifiers.straw_name, undefined);

  // Choosing size default straw canonicalizes without storing override
  const defaultSame = ops.calculateCartPricingFromCatalog(
    [
      {
        id: "p-coffee",
        qty: 1,
        cup_size: "16 oz",
        add_ons: [{ name: "Tapioca Pearls", customer_qty: 1 }],
        modifiers: { straw_ingredient_id: "regular-straw" }
      }
    ],
    prodMap,
    catMap
  );
  assert.equal(defaultSame.itemPrices[0].modifiers.straw_ingredient_id, undefined);

  // Selecting an arbitrary straw not suggested by selected add-ons throws 400
  assert.throws(
    () =>
      ops.calculateCartPricingFromCatalog(
        [
          {
            id: "p-coffee",
            qty: 1,
            cup_size: "16 oz",
            add_ons: [],
            modifiers: { straw_ingredient_id: "big-straw" }
          }
        ],
        prodMap,
        catMap
      ),
    { status: 400 }
  );
});

test("void/refund status derivation and search match both native status and void_info records", () => {
  const voidsMap = {
    s1: { action_type: "VOID", status: "VOIDED", reason: "Wrong drink prepared", approved_by_name: "Ms. Ortega" },
    s2: { action_type: "REFUND", status: "REFUNDED", reason: "Spilled order", approved_by_name: "Milkie Ann" }
  };

  assert.equal(resolveSaleDerivedStatus({ id: "s1", status: "COMPLETED" }, voidsMap), "VOIDED");
  assert.equal(resolveSaleDerivedStatus({ id: "s2", status: "COMPLETED" }, voidsMap), "REFUNDED");
  assert.equal(resolveSaleDerivedStatus({ id: "s3", status: "COMPLETED" }, voidsMap), "COMPLETED");

  assert.equal(isSaleVoidedOrRefunded({ id: "s1", status: "COMPLETED" }, voidsMap), true);
  assert.equal(isSaleVoidedOrRefunded({ id: "s4", status: "VOIDED" }, {}), true);
  assert.equal(isSaleVoidedOrRefunded({ id: "s3", status: "COMPLETED" }, voidsMap), false);

  const sampleSale = {
    id: "s1-uuid",
    receipt_number: "RCP-20261121-64068381",
    users: { name: "Cashier One" },
    payment_method: "GCASH",
    sale_items: [{ products: { name: "Iced Latte", category: "COFFEE" } }]
  };
  assert.equal(matchesSaleSearch(sampleSale, "wrong drink", voidsMap.s1), true);
  assert.equal(matchesSaleSearch(sampleSale, "ortega", voidsMap.s1), true);
  assert.equal(matchesSaleSearch(sampleSale, "64068381", voidsMap.s1), true);
  assert.equal(matchesSaleSearch(sampleSale, "unmatched", voidsMap.s1), false);
});

test("reconcileStockMovementsWithVoids replaces/reclassifies voided sale deductions without double subtraction", () => {
  const voidedSalesById = new Map([
    [
      "sale-drink",
      {
        id: "sale-drink",
        receipt_number: "RCP-1001",
        status: "VOIDED",
        void_info: {
          action_type: "VOID",
          reason: "Wrong item prepared",
          approved_by_name: "Ms. Ortega",
          created_at: "2026-12-01T01:19:35Z"
        }
      }
    ],
    [
      "sale-cookie",
      {
        id: "sale-cookie",
        receipt_number: "RCP-1002",
        status: "VOIDED",
        void_info: {
          action_type: "VOID",
          reason: "Cancelled pastry",
          approved_by_name: "Ms. Ortega",
          created_at: "2026-12-01T01:19:40Z"
        }
      }
    ]
  ]);

  const directWastageMovements = [
    {
      id: "wastage-w1",
      timestamp: "2026-12-01T01:19:36Z",
      action: "WASTAGE",
      movementType: "WASTAGE",
      directionLabel: "Void (Wastage)",
      itemType: "Ingredient",
      ingredientId: "ing-milk",
      name: "FRESH MILK",
      unit: "ML",
      qtyChange: -160,
      absQty: 160,
      rawReason: "[VOID] Wrong item prepared",
      reason: "Wastage: [VOID] Wrong item prepared (Est. ₱15.00)",
      recordedBy: "Staff"
    }
  ];

  const parsedAuditMovements = [
    {
      id: "aud-milk-void",
      timestamp: "2026-12-01T01:18:00Z",
      action: "INGREDIENT_DEDUCTED",
      movementType: "OUT",
      directionLabel: "Stock Out",
      itemType: "Ingredient",
      saleId: "sale-drink",
      ingredientId: "ing-milk",
      name: "FRESH MILK",
      unit: "ML",
      qtyChange: -160,
      absQty: 160,
      reason: "POS Order #sale-dri",
      recordedBy: "Cashier"
    },
    {
      id: "aud-cookie-void",
      timestamp: "2026-12-01T01:18:10Z",
      action: "PRODUCT_DEDUCTED",
      movementType: "OUT",
      directionLabel: "Stock Out",
      itemType: "Product",
      saleId: "sale-cookie",
      productId: "prod-cookie",
      name: "Butter Croissant",
      unit: "pcs",
      qtyChange: -1,
      absQty: 1,
      reason: "POS Order #sale-coo",
      recordedBy: "Cashier"
    },
    {
      id: "aud-milk-ok",
      timestamp: "2026-12-01T01:25:00Z",
      action: "INGREDIENT_DEDUCTED",
      movementType: "OUT",
      directionLabel: "Stock Out",
      itemType: "Ingredient",
      saleId: "sale-valid",
      ingredientId: "ing-milk",
      name: "FRESH MILK",
      unit: "ML",
      qtyChange: -120,
      absQty: 120,
      reason: "POS Order #sale-val",
      recordedBy: "Cashier"
    }
  ];

  const result = reconcileStockMovementsWithVoids({
    directWastageMovements,
    parsedAuditMovements,
    voidedSalesById
  });

  // Total 3 rows (not 4): voided milk deduction replaced by wastage row; voided cookie reclassified; valid milk stays OUT.
  assert.equal(result.length, 3);
  const outRows = result.filter((m) => m.movementType === "OUT");
  const wasteRows = result.filter((m) => m.movementType === "WASTAGE");
  assert.equal(outRows.length, 1);
  assert.equal(outRows[0].absQty, 120);
  assert.equal(wasteRows.length, 2);
  assert.equal(
    wasteRows.reduce((s, m) => s + m.absQty, 0),
    161
  );
  assert.match(wasteRows.find((w) => w.name === "FRESH MILK").reason, /RCP-1001/);
  assert.equal(wasteRows.find((w) => w.name === "Butter Croissant").directionLabel, "Void (Wastage)");
});

test("validateMonotonicSizeQuantities blocks larger cup sizes below smaller sizes and allows valid overrides", () => {
  const sizes = [{ name: "12 oz" }, { name: "16 oz" }, { name: "22 oz" }, { name: "8 OZ" }];
  assert.ok(getSizeVolumeRank("8 OZ") < getSizeVolumeRank("12 oz"));
  assert.ok(getSizeVolumeRank("16 oz") < getSizeVolumeRank("22 oz"));

  // Valid ascending amounts across 8 OZ -> Base (12 oz) -> 16 oz -> 22 oz
  assert.equal(
    validateMonotonicSizeQuantities({
      sizes,
      baseQty: 20,
      sizeQuantities: { "8 OZ": 10, "16 oz": 30, "22 oz": 40 },
      unit: "ML"
    }),
    null
  );

  // Intermediate size can be saved before customizing larger sizes yet
  assert.equal(
    validateMonotonicSizeQuantities({
      sizes,
      baseQty: 20,
      sizeQuantities: { "16 oz": 30 },
      unit: "ML"
    }),
    null
  );

  // Reject 22 oz (10 ML) < 16 oz (30 ML)
  const errLargerTooSmall = validateMonotonicSizeQuantities({
    sizes,
    baseQty: 20,
    sizeQuantities: { "16 oz": 30, "22 oz": 10 },
    unit: "ML"
  });
  assert.match(errLargerTooSmall, /22 oz quantity \(10 ML\) cannot be smaller than 16 oz \(30 ML\)/);

  // Reject Base (12 oz) raised above configured 16 oz
  const errBaseTooLarge = validateMonotonicSizeQuantities({
    sizes,
    baseQty: 35,
    sizeQuantities: { "16 oz": 30 },
    unit: "ML"
  });
  assert.match(errBaseTooLarge, /16 oz quantity \(30 ML\) cannot be smaller than Base \(12 oz\) \(35 ML\)/);

  // Reject smaller 8 OZ exceeding Base (12 oz)
  const errSmallTooLarge = validateMonotonicSizeQuantities({
    sizes,
    baseQty: 20,
    sizeQuantities: { "8 OZ": 25 },
    unit: "ML"
  });
  assert.match(errSmallTooLarge, /Base \(12 oz\) quantity \(20 ML\) cannot be smaller than 8 OZ \(25 ML\)/);
});
