# Paper text for the updated DFDs and flowcharts

Stocktake, Shift X/Z, and Manager PINs are left out on purpose (experimental).
Files: `dfd/` (`DFD_Level0` and one whole `DFD_Level1`) and `flowcharts/` (22 parts). Each has PNG and SVG. Black lines are core flows, blue lines are Supplier Portal, public menu, and Gemini AI flows.

---

## Dataflow Diagram Level 0 (`dfd/DFD_Level0`)

The Level 0 Data Flow Diagram illustrates the overall interaction between the **Integrated Inventory Management System with POS** and its external entities: Staff/Cashier, Admin/Owner, Supplier, Customer, and Gemini API. It presents the main data exchanged between the system and each external entity without showing the internal processes or databases.

The **Staff/Cashier** provides login details, orders, payment and discount details, GCash receipts, stock received, wastage reports, and product requests. In return, the system provides the login result, receipts and change, the order queue, and stock information and alerts. The **Admin/Owner** provides login credentials, product and recipe details, raw material and supplier details, purchase orders, void approvals, account and permission updates, feature switches and POS settings, website content, and report requests. The system then returns account status, inventory status, purchase order status, reports, forecasts, and audit and transaction logs.

The system communicates with the **Supplier** by sending purchase orders, delivery dates, and catalog notifications, and receiving login credentials, order responses and proposals, expiry dates, and catalog and price updates. The **Customer** sends menu browsing requests and receives the digital menu, promotions, and store information from the public website. Lastly, the system sends sales history, GCash receipt images, and delivery document images to the **Gemini API**, and receives forecast adjustments, reference numbers, and scanned item details.

---

## Dataflow Diagram Level 1 (`dfd/DFD_Level1`)

The Level 1 Data Flow Diagram presents the internal processes and data stores of the system. The diagram decomposes the main system into nine processes. Black lines show the core POS, inventory, wastage, access control, and reporting flows, and blue lines show the Supplier Portal, public menu, and Gemini AI flows.

- **1.0 Authenticate User:** Verifies the login credentials of Staff, Admin/Owner, and Supplier accounts. It checks the user account, role, and permissions in the User Database, applies the login lockout and single-session rules, applies the Owner's feature switches, and returns the login result and access scope.
- **2.0 POS and Transaction:** Handles sales. It receives orders, discount details, and payments from the Staff/Cashier, reads product, recipe, stock, payment method, and discount settings, and sends GCash receipt images to the Gemini API to read reference numbers. After a successful sale it saves the sale, items, payments, and queue tickets, deducts ingredients and product stock (using first-expiry-first-out batches), and returns the receipt. It also processes void requests approved by an Admin/Owner and moves voided ingredients to the wastage log.
- **3.0 Report Wastage:** Records wasted or damaged ingredients, saves them with their estimated cost in the Waste Log Database, and deducts the quantities from inventory and batches.
- **4.0 Purchasing and Stock Received:** Manages purchase orders and receiving. It sends purchase orders to the Supplier, receives responses, proposals, expiry dates, and catalog and price updates, and records received stock with converted units and batch expiry dates. Delivery documents can be scanned through the Gemini API.
- **5.0 Manage Products and Recipes:** Allows the Admin/Owner to add, update, and archive products, categories, sizes, add-ons, and recipes, with a duplicate-name warning. Staff can view products and recipes and send product requests.
- **6.0 Manage Raw Materials:** Manages raw material records, units, conversions, and low-stock levels, and provides stock information, low-stock alerts, and expiry alerts from the inventory and batch data.
- **7.0 Reports, Forecasting, and Logs:** Generates sales, inventory, stock movement, and wastage reports, the receipt journal, and audit and transaction logs. It builds demand forecasts from daily sales, special dates, and the Gemini API adjustments, and returns them to the Admin/Owner.
- **8.0 Account and Access Control:** Manages user accounts, roles, and custom permissions, and records account activity in the Audit Log Database.
- **9.0 Manage CMS Content and System Settings:** Allows the Admin/Owner to manage website content, POS settings (payment methods, promotions, and discount types), and feature switches. It also serves the public menu board and promotions to customers.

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

Changes from the old paper: Customer entity added; D8 renamed; D11 added (so "ten data stores" becomes "eleven"); process 9.0 renamed.

---

## Flowcharts (`flowcharts/`)

Each flowchart covers one function so that it stays readable. Suggested figure numbers and the sentence to put under each figure:

| Fig. | File | Caption and description |
|---|---|---|
| 5.1 | `01_login` | **Login Flowchart.** Shows how users open the login page, enter their credentials, get locked out for 5 minutes after 3 failed attempts, and are sent to the dashboard for their role. The menu is limited by permissions and feature switches. |
| 5.2 | `02_pos_order_taking` | **Staff Flowchart – POS: Order Taking.** Shows how staff search products, view recipes, choose size and add-ons, check stock, build the cart, and then create or hold the order. |
| 5.3 | `03_pos_payment` | **Staff Flowchart – POS: Payment.** Shows discounts and promos (Senior/PWD with ID details and photo), the payment method (cash, e-wallet or card, or split), confirmation, stock deduction, queue ticket, and receipt. |
| 5.4 | `04_pos_ongoing` | **Staff Flowchart – POS: Ongoing Orders.** Shows how held orders are edited, paid, or cancelled. |
| 5.5 | `05_pos_void` | **Staff Flowchart – POS: Void Sales.** Shows how a completed sale is voided with Owner/Admin authorization and how ingredients are restocked or moved to the wastage log. |
| 5.6 | `06_pos_queue` | **Staff Flowchart – POS: Order Queue.** Shows how Barista and Kitchen tickets move from preparing to ready to served, or are cancelled. |
| 5.7 | `07_staff_wastage` | **Staff Flowchart – Report Wastage.** Shows how wasted ingredients are recorded and deducted from stock. |
| 5.8 | `08_staff_products` | **Staff Flowchart – Products and Recipes.** Shows how staff view products and recipes and send product requests. |
| 5.9 | `09_staff_inventory` | **Staff Flowchart – Inventory Control.** Shows how staff check raw material and product stock, low-stock alerts, and expiry alerts. |
| 5.10 | `10_receive_stock` | **Staff/Admin Flowchart – Receive Stock.** Shows receiving by purchase order or direct delivery, optional document scanning, expiry and batch checks, and the stock update. |
| 5.11 | `11_admin_products` | **Admin Flowchart – Product Management.** Shows adding (with duplicate-name warning), modifying, and archiving products. |
| 5.12 | `12_admin_categories` | **Admin Flowchart – Categories and Staff Requests.** Shows category defaults (sizes, add-ons, prep station) and review of staff product requests. |
| 5.13 | `13_admin_raw_materials` | **Admin Flowchart – Raw Materials.** Shows adding, editing, and archiving raw materials. |
| 5.14 | `14_admin_purchasing` | **Admin Flowchart – Suppliers and Purchase Orders.** Shows managing suppliers, creating purchase orders manually or from the forecast queue, handling supplier proposals, and receiving. |
| 5.15 | `15_admin_forecast` | **Admin Flowchart – Demand Forecasting.** Shows forecast generation with Gemini, special dates, forecast range, and sending items to the purchase order queue. |
| 5.16 | `16_admin_reports` | **Admin Flowchart – Reports.** Shows choosing a report and date range, and exporting to CSV or printing. |
| 5.17 | `17_admin_logs` | **Admin Flowchart – Logs and Receipt Journal.** Shows the receipt journal, audit logs, and the Owner-only transaction logs. |
| 5.18 | `18_admin_accounts` | **Admin Flowchart – Account and Access Control.** Shows creating accounts, assigning roles and custom permissions, and activating, deactivating, or archiving accounts. |
| 5.19 | `19_admin_switches` | **Owner/Admin Flowchart – Feature Switches and POS Setup.** Shows the Owner-only feature switches and role menu hiding, and the POS setup of payment methods, discount types, and promo codes. |
| 5.20 | `20_admin_website` | **Admin Flowchart – Website Management.** Shows editing the brand, hero, promotions, and location and footer content of the website. |
| 5.21 | `21_supplier_orders` | **Supplier Flowchart – Purchase Orders.** Shows how suppliers accept, decline, or propose changes to orders, enter expiry dates, and dispatch. |
| 5.22 | `22_supplier_catalog` | **Supplier Flowchart – My Catalog and Pricing.** Shows how suppliers update prices, add or remove items, and notify the café; new raw materials need the café's approval. |

Old figure list (5.1 to 5.9) now becomes 5.1 to 5.22, so update the List of Figures and any figure numbers cited in the text.

## To verify before submitting
- The single-session rule in 5.1 (code stores `current_session_id`, logic not read).
- The restock-or-wastage choice in 5.5. The code has both policies (`sale_voids.restock_policy`), but the changelog also says voided ingredients go to wastage automatically.
- The "order queue" statuses in 5.6 are taken from the allowed ticket statuses in `posOperationsService.js`.
- Staff default permissions (POS, Products, stock, wastage) were checked; whether staff may receive stock through a purchase order was taken from REQ014.
