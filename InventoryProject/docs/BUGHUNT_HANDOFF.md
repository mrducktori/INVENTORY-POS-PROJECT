# Bug hunt handoff

Repo: InventoryProject (Express 5 + Supabase in `server/`, React 19 + Vite in `src/`). Branch `Trying-something-wierd`.

## State
- Multi-agent audit done: 9 hunters found ~67 candidates, a fresh skeptic checked each one.
- 0 Critical, 2 High, 15 Medium, plus smaller items and a disproven list.
- **No code edited yet.** Waiting for the owner to pick which numbers to fix.
- No subagents running.

## Findings to fix (numbered)
**High**
1. Changing payment after a timeout can ring the sale twice (`src/features/pos/components/PaymentModal.jsx:595-601`, `src/api/client.js:81`). Keep the idempotency key after a network/timeout failure; new key only after a definite server rejection. (Checked by me only, no skeptic.)
2. Stock Movement report covers only newest 100 events (`src/api/auditApi.js:4-11`, `useStockMovementReport.js:75`). Forward `limit`/`offset`, page until `total`.

**Medium**
3. Fake ID/proof path accepted (`server/services/posOperationsService.js:702,837,912`). Check file exists in `pos-proofs` and is unused.
4. Unknown/missing cup size sold at base price (`posOperationsService.js:593-606`). Return 400.
5. Manager PIN set without password re-auth (`posOperationsService.js:1291`, `routes/pos.js:17`). Require `confirm_password`.
6. Duplicate manager PINs (`posOperationsService.js:1318,1402`). Reject on set; skip inactive matches.
7. PO conversion factor from client (`purchasingService.js:913-921,983`). Take from catalog/ingredient.
8. Supplier item responses unvalidated (`purchasingService.js:1240-1262`). Validate against PO lines.
9. `respondToSupplierProposal` no lock, empty-PO path (`purchasingService.js:1387-1540`). Add `withPoLock`; cancel parent if no lines.
10. Partially Accepted dead end + "Deliver Ready Items" always 409 (`purchasingService.js:1032,1399`).
11. `GET /api/purchasing` has no permission check (`server/routes/purchasing.js:20`). Add `requirePermission("PurchaseOrders")`.
12. Failed multi-line receipt skips audit logs (`purchasingController.js:149-198`).
13. `updateRecipe` nulls `recipe_unit` when omitted (`recipesService.js:345`). Set only when sent. *(probable)*
14. Ingredient unit change with stock/recipes in place (`inventoryService.js:349`). *(probable)*
15. Proof upload attaches to wrong split leg (`PaymentModal.jsx:312,360-472`).
16. Dashboard "Today" headline mixes in Top Sales period (`useDashboardStats.js:82`, `RevenueSnapshot.jsx:95-118`).
17. `GET /api/audit` open to any `Reports` holder (`server/routes/audit.js:9`). *(probable)*

**Lower:** category chart gross vs net, Stock Movement unit sums, wastage report invented costs, tracked-product add-ons not deducted, void after Z-close, shift load swallowing errors, OCR parsing bugs, case-sensitive/split references, missing permission checks on a few GETs, landing promos `[]`, 10 MB body parsed before auth, and others.

## Suggested order
1. First: 1, 2, 3, 5, 11, 13 (small, independent).
2. Then 4 and 6.
3. Supplier/PO group 7-10 together.

## Disproven (don't re-chase)
X-Forwarded-For limiter bypass on Render, reorder plan hard-fail, one-centavo tolerance (deliberate), unpaginated catalog (6x under cap), stale forecast cache, supplier catalog "disclosure" (by design). 12 oz filter is likely a deliberate menu rule; confirm with owner.

## Earlier audit items still open
ID-photo URL exposure, growing JSON blob in `cms_content`, untracked SQL migrations, weak default `owner`/`miki` passwords, checkout atomic only with phase14, raw 500 errors, missing tests, dead route mounts, duplicate dependency lists.

## Checks
- `npm test` in `server/` (72 pass). `test/suggestedPurchase.test.mjs` is skipped by the glob; run it directly.
- `npx eslint .` in the project root.
- Subagents: sonnet/haiku only; usage-limit windows can kill them mid-run.

Full transcript: `C:\Users\glory\.claude\projects\d--CODING-THINGS-CAPSTONE-PROJECT-INVENTORY-POS-PROJECT\ca379463-5b12-4836-945f-ced1c85903ec.jsonl`
