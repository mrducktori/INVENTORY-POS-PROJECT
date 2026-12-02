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

Redrawn from the paper's Figures 5.1 to 5.9 (same figure names and wording), with the new features added inside them. Related small figures are combined. The Login figure leads to the module figures (5.1b, 5.1c), and each function figure starts from the lettered circle that comes from there. Stocktake, shift X/Z, and Manager PINs are left out. Figures 5.1b, 5.1c, 5.10a, and 5.10b are new.

| Figure | Caption | Description to put under it |
|---|---|---|
| 5.1 | Login Flowchart | Shows how users open the login page, enter their credentials, are locked out for 5 minutes after 3 failed attempts, and reach the dashboard for their role (Admin/Owner, Staff or Custom role, or Supplier). |
| 5.1b | Login Flowchart (Admin / Owner Modules) | Shows the modules an Admin/Owner can open from the dashboard: Product Management, Inventory Control, Suppliers and Purchase Orders, Logs and Demand Forecasting, Reports, Staff and Security, and Website Management. |
| 5.1c | Login Flowchart (Staff and Supplier Modules) | Shows the modules a Staff or Custom-role user can open (POS Terminal, Product Management, Inventory Control) and the modules a Supplier can open (Purchase Orders, Catalog and Pricing). |
| 5.2a | Staff Flowchart – POS Terminal (Select Function) | Shows the POS terminal functions: Point of Sale, Ongoing Orders, Order Queue, Void Sales, and Report Wastage. |
| 5.2b | Staff Flowchart – POS Terminal (Order Taking) | Shows how staff view product information and ingredients, choose the cup size, lid and straw options, add-ons, and quantity, check stock, build the transaction cart, select the order type (dine-in, take-out, or delivery), and create the order. |
| 5.2c | Staff Flowchart – POS Terminal (Ongoing Orders and Payment) | Shows how held orders are edited, paid, or cancelled, and the payment steps: discounts and promos (Senior/PWD with name, ID number, and ID photo validation), cash, GCash (with receipt scanning), or split payment, confirmation, queue ticket, and receipt. |
| 5.2d | Staff Flowchart – POS Terminal (Order Queue, Void Sales, and Report Wastage) | Shows how Barista and Kitchen tickets move from pending to preparing, ready, and served; how a completed paid sale is voided with Owner/Admin authorization; and how wasted ingredients are recorded and deducted from stock. |
| 5.3 | Staff Flowchart – Product Management | Shows how staff view products and recipes and send requests to add or modify a product. |
| 5.4 | Staff Flowchart – Inventory Control | Shows how staff check raw material and product stock, low-stock and expiry alerts, and go to stock received. |
| 5.5 | Admin Flowchart – Product Management | Shows the products list with recipes, adding a product (with duplicate-name warning and ingredient quantity per size), modifying and archiving products, and the default sizes, add-ons, and prep station of a category. |
| 5.6a | Admin Flowchart – Inventory Control (Stock Monitoring and Material Inventory) | Shows raw material and product stock, low-stock and expiry alerts, and adding (with duplicate warning), modifying, and archiving raw materials. |
| 5.6b | Admin Flowchart – Inventory Control (Suppliers and Purchase Orders) | Shows the supplier directory, price comparison, and adding suppliers, and creating purchase orders manually or from the forecast queue, notifying the supplier, and handling supplier proposals. |
| 5.6c | Admin Flowchart – Inventory Control (Receive Stock) | Shows receiving by purchase order or direct delivery, optional document scanning (OCR), expiry and batch checks, and the stock update. |
| 5.7a | Admin Flowchart – Logs, Receipt Journal, and Demand Forecasting | Shows audit logs, the receipt journal, the Owner-only transaction logs, and demand forecasting with AI adjustment, special dates, forecast range, and sending items to the purchase order queue. |
| 5.7b | Admin Flowchart – Reports Module | Shows choosing a report, the period (daily, weekly, monthly, or yearly), and exporting to CSV or printing. |
| 5.8 | Admin Flowchart – Staff and Security (Accounts, Feature Switches, and POS Setup) | Shows creating, editing, restoring, and archiving accounts with roles and page permissions, the Owner-only feature switches and role menu hiding, and the POS setup of payment methods, discount types, and promo codes. |
| 5.9 | Admin Flowchart – Website Management | Shows updating the brand and browser, landing page, promotions, and store location and footer tabs. |
| 5.10a | Supplier Flowchart – Purchase Orders | Shows how suppliers accept, decline, or propose changes to orders, enter item expiry dates, and dispatch. |
| 5.10b | Supplier Flowchart – Catalog and Pricing | Shows how suppliers update prices and add or remove items; new raw materials need the Admin/Owner's approval. |

**Connector circles:** a circle with a letter marks where a flow leaves one figure and where it enters another. The same letter appears in both figures.

- Login (5.1) to modules: H = 5.1 to 5.1b (Admin/Owner), J = 5.1 to 5.1c (Staff/Custom), K = 5.1 to 5.1c (Supplier).
- Admin/Owner modules (5.1b): S = 5.5, T = 5.6a, U = 5.6b, V = 5.7a, W = 5.7b, X = 5.8, Y = 5.9.
- Staff and Supplier modules (5.1c): L = 5.2a, P = 5.3, R = 5.4, Z = 5.10a, AA = 5.10b.
- POS: A = 5.2a to 5.2b, B = 5.2a to 5.2c, C, D, and E = 5.2a to 5.2d (queue, void, wastage), F = 5.2b to 5.2c (create order), G = 5.2c to 5.2b (edit order).
- Other links: I = 5.4 to 5.6c (stock received), M = 5.6b to 5.6c (receive delivery), N = 5.7a to 5.6b (forecast order queue), O = 5.6b to 5.10a (notify supplier), Q = 5.10a to 5.6c (dispatched order).

## To verify before submitting
- The single-session rule in 5.1 (code stores `current_session_id`, logic not read).
- The restock-or-wastage choice in 5.5. The code has both policies (`sale_voids.restock_policy`), but the changelog also says voided ingredients go to wastage automatically.
- The "order queue" statuses in 5.6 are taken from the allowed ticket statuses in `posOperationsService.js`.
- Staff default permissions (POS, Products, stock, wastage) were checked; whether staff may receive stock through a purchase order was taken from REQ014.
