# Paper Updates (Draft v1)

Replacement and added text for the capstone paper, written to match the current system.
**Excluded on purpose (experimental):** Stocktake / Stock Count, Shift X/Z readings, Manager PINs.
Keep them out of the paper. Switch them off under Feature Switches before the defense.
Update this file as more features are added.

---

## 1. Scope (Chapter 1, pp. 8–12): changes

### 1. Public Landing Page and CMS: no change.

### 2. Authentication and Access Control: replace the RBAC bullet
- **Role-Based Access Control (RBAC):** Restricts interface views and API endpoints according to the defined roles (Staff, Admin, Owner, Supplier, and Custom roles with granular permission assignment).
- **Feature Switches (new):** Allows the Owner to enable or disable system modules and sub-features, and to hide menu items per role. Switches are enforced by the server, so a disabled feature cannot be reached through the API.

### 3. Point of Sale: replace "Split Payment Methods" and add bullets
- **Owner-Configurable Payment Methods:** Supports Cash and GCash by default. The Owner may also enable Maya, QRPH, and Card. Each method has its own reference-number validation, and a transaction can be split across methods up to a configurable limit.
- **GCash Receipt Scanning:** Reads the reference number from an uploaded GCash receipt image using Google Gemini, to reduce encoding errors.
- **Senior Citizen / PWD Discount Verification:** Requires the customer's full name, ID number, and an uploaded ID photo. The photo is kept in private storage and is shown on the receipt record through a signed link.
- **Configurable Promotions and Discount Types:** Lets the Owner/Admin define promo codes (percentage, fixed amount, buy-1-take-1) and editable discount types, including a minimum subtotal and whether an ID or VAT exemption applies.
- **Order Queue (Kitchen Display):** Routes paid and held orders to the Barista or Kitchen station by product category.
- **Void Sales:** Voids only completed paid sales, after an Owner/Admin approves with their username and password. The ingredients of a voided sale are moved to the Wastage Log.
- **Extra Supplies Deduction:** Automatically deducts packaging items, such as carrier bags, for take-out and delivery orders.

### 4. Inventory and Stock Control: add bullets
- **Batch and Expiry Tracking:** Tracks raw materials by batch and expiry date, issues expiring-soon and expired alerts, and uses first-expiry-first-out when stock is deducted.
- **Document Scanning on Receiving:** Reads supplier delivery documents using Google Gemini to pre-fill the receiving form for the staff to confirm.
- **Standalone and Flexible Product Sizing:** Supports products with a single size or no cup size, explicit per-cup recipe quantities, and a duplicate-name warning when adding products.

### 5. Purchasing and Supplier Portal: add bullets
- **Supplier Catalog Self-Service:** Suppliers can add or remove the items they sell. The café is notified of added, removed, and repriced items. Raw materials a supplier proposes need the café's approval.
- **Supplier-Encoded Expiry Dates:** Suppliers record the expiry dates of items before dispatch. The café verifies them on receiving.
- **Overdue Grace Period:** A purchase order is flagged overdue or backordered only after a 24-hour grace period.

### 6. Demand Forecasting: replace the AI bullet
- **AI-Powered Demand Projections:** Uses Google Gemini together with deterministic seasonal algorithms (per-day and up to 56-day ranges, plus configurable special dates) to produce reorder recommendations. Recommendations account for open purchase orders and cap restock quantities by shelf life.
- **Purchase Order Queue from Forecast:** Selecting **Order** or **Queue POs** sends the recommended items to the Purchase Orders module, grouped by supplier.

### 7–9: no change. Optional line for 7: sales are voided or refunded and excluded from forecasts.

---

## 2. Limitations (p. 12): replace the first bullet

- **Payment Methods:** The system supports Cash and GCash by default, and the Owner may enable Maya, QRPH, and Card as recorded payment channels. Payments are recorded only. The system does not connect to a payment gateway or verify payments with the e-wallet provider, so reference numbers are validated by format and duplicate checks only.

Keep Connectivity and Walk-In Transactions Only as they are. Add:
- **AI Dependency:** Forecast adjustments, GCash receipt scanning, and delivery-document scanning depend on the Google Gemini service. If it is unavailable, the system falls back to its deterministic forecast and manual encoding.

(Check the fallback claim in `forecastService.js` / `ocrService.js` before submitting. See "To verify" below.)

---

## 3. Requirements Documentation (pp. 37–40): renumbered

Total is REQ063. Changes against the paper:
- **Edited:** REQ002, REQ010 (now has its subject), REQ024, and the RBAC security line (old REQ036, now REQ047).
- **New:** REQ028–038 (functional sections 1.4–1.6) and REQ050–051 (security).
- **Renumbered:** old REQ028–038 became REQ039–049 (+11). Old REQ039–050 became REQ052–063 (+13). REQ001–027 are unchanged.

Update any other place that cites REQ numbers (test tables, traceability).

**1.1 Log in and Access Control**
- REQ001. The system shall allow users to log in using a registered username and password.
- REQ002. The system shall provide role-based access for Staff, Admin, Owner, Supplier, and Custom-permission accounts.
- REQ003. The system shall restrict access to modules and features based on the assigned user role.

**1.2 Staff Functions: REQ004–REQ016.** Same as the paper, except:
- REQ010. The staff shall be able to process payments using the payment methods enabled by the Owner (Cash and GCash by default).

**1.3 Admin/Owner Functions: REQ017–REQ027.** Same as the paper, except:
- REQ024. The Admin/Owner shall be able to export reports in CSV format (Excel-compatible) and print them.

**1.4 Purchasing and Supplier Portal**
- REQ028. The Admin/Owner shall be able to create purchase orders and monitor their status.
- REQ029. The Admin/Owner shall be able to record the receiving of deliveries against purchase orders.
- REQ030. The supplier shall be able to log in, view purchase orders, confirm availability, and propose delivery changes.
- REQ031. The supplier shall be able to manage the items and prices in their own catalog.

**1.5 POS Operations**
- REQ032. The system shall apply Senior Citizen, PWD, and configured discounts and promotions, and require ID details where applicable.
- REQ033. The system shall allow an authorized Owner/Admin to void a completed sale and move its ingredients to the wastage log.
- REQ034. The system shall route orders to the Barista or Kitchen queue.
- REQ035. The Owner shall be able to enable or disable payment methods.

**1.6 Forecasting, Content Management, and System Configuration**
- REQ036. The system shall generate demand forecasts and reorder recommendations from historical sales.
- REQ037. The Admin/Owner shall be able to update the landing page content, promotions, and menu without changing source code.
- REQ038. The Owner shall be able to enable or disable system features and hide them from specific roles.

**2.1 Usability:** REQ039–042 (old 028–031)
**2.2 Accessibility:** REQ043–045 (old 032–034)

**2.3 Security**
- REQ046. The system shall require authentication before granting access to the system. (old 035)
- REQ047. The system shall implement role-based access control for Staff, Admin, Owner, Supplier, and Custom-permission accounts. (old 036, edited)
- REQ048. The system shall restrict unauthorized users from accessing sensitive records and modules. (old 037)
- REQ049. The system shall securely store user credentials and transaction records in the database. (old 038)
- REQ050. The system shall lock an account after repeated failed log-in attempts and allow only one active session per user. (new)
- REQ051. The system shall end sessions after 2 hours of inactivity. (new)

**2.4 Performance:** REQ052–055 (old 039–042)
**2.5 Reliability:** REQ056–059 (old 043–046)
**2.6 Maintainability:** REQ060–062 (old 047–049)
**2.7 Language:** REQ063 (old 050)

## 4. Technical Background: Table 1.0 changes
- Google Gemini API row, Purpose: "Generates demand forecast adjustments from historical sales data, and reads GCash receipts and supplier delivery documents."
- Supabase row: add "private storage for discount ID photos".
- Fix the typo "Recharts" (it appears as "Recharts" in one row and is misspelled elsewhere in the table).

## 5. Resources, p. 32
- Delete "Local Server: Live Server (Integrated in VSC)". Replace with "Development Server: Vite".
- Fix "NODE.js (EXPERESS)" to "Node.js (Express)".

## 6. Description of Prototype and figures
Retake Figures 8.0 to 11.0 from the current build. The sidebar now shows Cashier Register, Order Queue, Void Sales and so on. Hide the experimental items (Stocktake, Shift X/Z, Manager PINs) before taking screenshots.

## 7. Document fixes
- Table of contents: Recommendation (p.129) vs References (p.127); Thesis Expense and User's Guide both p.218.
- Calendar of Activities: Week 30 text duplicates Week 31.
- Re-export the Gantt chart upright.
- OrderGrid year: 2024 in the review, 2026 in the synthesis.
- Customer beta paragraph on p.113 is cut off ("products, pri").
- State which build the alpha and beta tests used, or re-run the tests for the new features.

## To verify before submitting
1. Gemini-unavailable fallback (Limitations).
2. Account lockout and single-session claims (REQ062). They come from the paper's own scope; confirm in `server/routes/auth.js`.
3. ERD, DFD Level 1 and flowcharts need updating for the new tables and flows. Not reviewed yet.
