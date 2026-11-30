# Paper text for the updated DFDs and flowcharts

Stocktake, Shift X/Z, and Manager PINs are left out on purpose (experimental).
Files: `dfd/` (`DFD_Level0` and one whole `DFD_Level1`) and `flowcharts/` (22 parts). Each has PNG and SVG.

---

## Dataflow Diagram Level 0 (`dfd/DFD_Level0`)

The Level 0 Data Flow Diagram illustrates the overall interaction between the **Integrated Inventory Management System with POS** and its external entities: Staff/Cashier, Admin/Owner, Supplier, and Gemini API. It presents the main data exchanged between the system and each external entity without showing the internal processes or databases.

The **Staff/Cashier** provides login details, orders, payment and discount details, GCash receipts, stock received, wastage reports, and product requests. In return, the system provides the login result, receipts and change, the order queue, and stock information and alerts. The **Admin/Owner** provides login credentials, product and recipe details, raw material and supplier details, purchase orders, void approvals, account and permission updates, feature switches and POS settings, website content, and report requests. The system then returns account status, inventory status, purchase order status, reports, forecasts, and audit and transaction logs.

The system communicates with the **Supplier** by sending purchase orders, delivery dates, and catalog notifications, and receiving login credentials, order responses and proposals, expiry dates, and catalog and price updates. Lastly, the system sends sales history, GCash receipt images, and delivery document images to the **Gemini API**, and receives forecast adjustments, reference numbers, and scanned item details.

---

## Dataflow Diagram Level 1 (`dfd/DFD_Level1`)

The Level 1 Data Flow Diagram presents the internal processes and data stores of the system. The diagram decomposes the main system into nine processes.

- **1.0 Authenticate User:** Verifies the login credentials of Staff, Admin/Owner, and Supplier accounts. It checks the user account, role, and permissions in the User Database, applies the login lockout and single-session rules, applies the Owner's feature switches, and returns the login result and access scope.
- **2.0 POS and Transaction:** Handles sales. It receives orders, discount details, and payments from the Staff/Cashier, reads product, recipe, stock, payment method, and discount settings, and sends GCash receipt images to the Gemini API to read reference numbers. After a successful sale it saves the sale, items, payments, and queue tickets, deducts ingredients and product stock (using first-expiry-first-out batches), and returns the receipt. It also processes void requests approved by an Admin/Owner and moves voided ingredients to the wastage log.
- **3.0 Report Wastage:** Records wasted or damaged ingredients, saves them with their estimated cost in the Waste Log Database, and deducts the quantities from inventory and batches.
- **4.0 Purchasing and Stock Received:** Manages purchase orders and receiving. It sends purchase orders to the Supplier, receives responses, proposals, expiry dates, and catalog and price updates, and records received stock with converted units and batch expiry dates. Delivery documents can be scanned through the Gemini API.
- **5.0 Manage Products and Recipes:** Allows the Admin/Owner to add, update, and archive products, categories, sizes, add-ons, and recipes, with a duplicate-name warning. Staff can view products and recipes and send product requests.
- **6.0 Manage Raw Materials:** Manages raw material records, units, conversions, and low-stock levels, and provides stock information, low-stock alerts, and expiry alerts from the inventory and batch data.
- **7.0 Reports, Forecasting, and Logs:** Generates sales, inventory, stock movement, and wastage reports, the receipt journal, and audit and transaction logs. It builds demand forecasts from daily sales, special dates, and the Gemini API adjustments, and returns them to the Admin/Owner.
- **8.0 Account and Access Control:** Manages user accounts, roles, and custom permissions, and records account activity in the Audit Log Database.
- **9.0 Manage CMS Content and System Settings:** Allows the Admin/Owner to manage website content, POS settings (payment methods, promotions, and discount types), and feature switches. It also publishes the live menu board and store information.

The system uses eleven data stores to maintain its records:

- D1 – User Database
- D2 – Product Database
- D3 – Recipe Database
- D4 – Transaction Database
- D5 – Inventory Database
- D6 – Waste Log Database
- D7 – Purchasing and Supplier Database
- D8 – CMS Content and Settings Database
- D9 – Audit Log Database
- D10 – Batch Inventory Database
- D11 – Forecast Database

Changes from the old paper: Customer removed per panel revision; D8 renamed; D11 added (so "ten data stores" becomes "eleven"); process 9.0 renamed.

---

## Flowcharts (`flowcharts/`)

Redrawn from the paper's Figures 5.1 to 5.9 (same figure names and wording), with the new features added inside them. Large figures are split into parts (a, b, c, ...). Stocktake, shift X/Z, and Manager PINs are left out.

| Figure | Caption | Description to put under it |
|---|---|---|
| 5.1 | Login Flowchart | Shows how users open the login page, enter their credentials, are locked out for 5 minutes after 3 failed attempts, and are sent to the dashboard for their role (Admin/Owner, Staff, Supplier, or Custom role). |
| 5.2a | Staff Flowchart – POS Terminal (Select Function) | Shows the POS terminal functions: Point of Sale, Ongoing Orders, Order Queue, Void Sales, and Report Wastage. |
| 5.2b | Staff Flowchart – POS Terminal (Order Taking: Select Products) | Shows how staff view product information and ingredients, choose the cup size, lid and straw options, add-ons, and quantity, check stock, and add the item to the transaction. |
| 5.2c | Staff Flowchart – POS Terminal (Order Taking: Cart and Create Order) | Shows the transaction cart, the order type (dine-in, take-out, or delivery), reviewing the total amount due, and creating the order. |
| 5.2d | Staff Flowchart – POS Terminal (Ongoing Orders) | Shows how held orders are edited, paid, or cancelled. |
| 5.2e | Staff Flowchart – POS Terminal (Payment) | Shows discounts and promos (Senior/PWD with name, ID number, and ID photo validation), cash, GCash (with receipt scanning), or split payment, confirmation, queue ticket, and receipt. |
| 5.2f | Staff Flowchart – POS Terminal (Void Sales) | Shows how a completed paid sale is voided with Owner/Admin authorization, and how voided ingredients go to the wastage log. |
| 5.2g | Staff Flowchart – POS Terminal (Order Queue) | Shows how Barista and Kitchen tickets move from pending to preparing, ready, and served. |
| 5.2h | Staff Flowchart – POS Terminal (Report Wastage) | Shows how wasted ingredients are recorded and deducted from stock. |
| 5.3 | Staff Flowchart – Product Management | Shows how staff view products and recipes and send requests to add or modify a product. |
| 5.4 | Staff Flowchart – Inventory Control | Shows how staff check raw material and product stock, low-stock and expiry alerts, and go to stock received. |
| 5.5a | Admin Flowchart – Product Management (Select Function) | Shows the products list and the manage products actions. |
| 5.5b | Admin Flowchart – Product Management (Add Product) | Shows adding a product with sizes, add-ons, and the ingredient quantity per size, with a warning for similar product names. |
| 5.5c | Admin Flowchart – Product Management (Modify and Archive Product) | Shows updating product details and ingredient quantities per size, and archiving or restoring products. |
| 5.5d | Admin Flowchart – Product Management (Add-ons Default) | Shows the default sizes, add-ons, and prep station of a category. |
| 5.6a | Admin Flowchart – Inventory Control (Stock Monitoring) | Shows raw material stock, product stock, and low-stock and expiry alerts. |
| 5.6b | Admin Flowchart – Inventory Control (Material Inventory) | Shows adding (with duplicate warning), modifying, and archiving raw materials. |
| 5.6c | Admin Flowchart – Inventory Control (Manage Suppliers and Pricing) | Shows the supplier directory, price comparison, and adding suppliers. |
| 5.6d | Admin Flowchart – Inventory Control (Purchase Orders) | Shows creating purchase orders manually or from the forecast queue, notifying the supplier, and handling supplier proposals. |
| 5.6e | Admin Flowchart – Inventory Control (Receive Stock) | Shows receiving by purchase order or direct delivery, optional document scanning (OCR), expiry and batch checks, and the stock update. |
| 5.7a | Admin Flowchart – Logs and Receipt Journal | Shows audit logs, the receipt journal, and the Owner-only transaction logs. |
| 5.7b | Admin Flowchart – Demand Forecasting | Shows forecast generation with AI adjustment, special dates, forecast range, and sending items to the purchase order queue. |
| 5.7c | Admin Flowchart – Reports Module | Shows choosing a report, the period (daily, weekly, monthly, or yearly), and exporting to CSV or printing. |
| 5.8a | Admin Flowchart – Staff and Security (Accounts) | Shows creating, editing, restoring, and archiving accounts with roles and page permissions. |
| 5.8b | Owner Flowchart – Staff and Security (Feature Switches and POS Setup) | Shows the Owner-only feature switches and role menu hiding, and the POS setup of payment methods, discount types, and promo codes. |
| 5.9 | Admin Flowchart – Website Management | Shows updating the brand and browser, landing page, promotions, and store location and footer tabs. |
| 5.10a | Supplier Flowchart – Purchase Orders | Shows how suppliers accept, decline, or propose changes to orders, enter item expiry dates, and dispatch. |
| 5.10b | Supplier Flowchart – Catalog and Pricing | Shows how suppliers update prices and add or remove items; new raw materials need the café's approval. |

Figures 5.10a and 5.10b are new, because the paper had no Supplier flowchart.

**Connector circles:** a circle with a letter marks where a flow leaves one figure and where it enters another. The same letter appears in both figures. A = 5.2a to 5.2b, B = 5.2a to 5.2d, C = 5.2a to 5.2g, D = 5.2a to 5.2f, E = 5.2a to 5.2h, R = 5.2b to 5.2c, T = 5.2c to 5.2b (add another product), F = 5.2c to 5.2d, G = 5.2d to 5.2c (edit order), H = 5.2d to 5.2e, I = 5.4 to 5.6e, J = 5.5a to 5.5b, K = 5.5a to 5.5c, L = 5.5a to 5.5d, M = 5.6d to 5.6e, N = 5.7b to 5.6d, O = 5.6d to 5.10a, Q = 5.10a to 5.6e.

## To verify before submitting
- The single-session rule in 5.1 (code stores `current_session_id`, logic not read).
- The restock-or-wastage choice in 5.5. The code has both policies (`sale_voids.restock_policy`), but the changelog also says voided ingredients go to wastage automatically.
- The "order queue" statuses in 5.6 are taken from the allowed ticket statuses in `posOperationsService.js`.
- Staff default permissions (POS, Products, stock, wastage) were checked; whether staff may receive stock through a purchase order was taken from REQ014.
