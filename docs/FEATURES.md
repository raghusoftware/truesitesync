# True Site Sync — what every feature does, and where the data goes

This is the map of the app as it stands on the working branch. For each feature:
**what it is for**, and **what happens when someone enters data** (which other screens,
reports and alerts pick it up).

Everything entered is saved on the phone first (works offline) and synced to the cloud.
Other phones in the company receive it on their next sync. Deleting anything moves it to
the **Recycle Bin**. Every record keeps who made it and when.

---

## 1. Company setup (Profile menu / Setup)

| Feature | What it does | When data is entered |
|---|---|---|
| **Company Settings** | Company name, logo, GSTIN, address, PDF header | Printed on every PDF (invoices, POs, RA bills, statements, work orders, agreements) |
| **Team & Roles (Roles & Access)** | Invite users, give roles (Owner, Admin, PM, Engineer, Supervisor, Accountant…), tick which screens each role can open, put users on projects | Decides what each person sees. Site users only see their own projects' data. A new member or role change sends a notification |
| **Notifications** *(new, admins only)* | On/off for 61 alerts, and who gets each one | Admins get every alert that's on; picked people too; site users only for their projects |
| **Parties / Clients / Vendors** | Master list of clients, suppliers, sub contractors | Used in invoices, POs, bills, payments, statements |
| **Materials & Items** | Material list with unit, rate, minimum stock, HSN | Used in BOQ, PO, GRN, stock, requests |
| **Company Bank A/C** | Bank and cash accounts | Every payment in/out moves the balance |
| **Subscription** | Plan and payment (1 / 3 / 6 / 12 months) | Trial ending sends an alert 3 days before |
| **Recycle Bin** | Restore or permanently delete | Restored records come back everywhere |

## 2. Projects

| Feature | What it does | When data is entered |
|---|---|---|
| **Add / Edit Project** | Name, client, contract value, dates, BOQ / PO, team | The project appears in All Projects; its team members can open it |
| **Project Home** | Tiles for every site feature (below) | — |
| **Dashboard / Analytics** | Progress, cost, billing for one or all sites | Reads everything below |

## 3. Site work (Project Home)

| Feature | What it does | When data is entered |
|---|---|---|
| **Daily Progress (DPR)** | One "Today's work" list: each item measured as Nos × L × B × H, plus weather, labour, machines, materials, photos, notes | Saved as the day's report → admins notified. Items ticked **"Add to RA bill"** go into that location's **Measurement sheet** → **RA Bill**. Work on a sub contractor's task also goes to their **Daily Log**. Plan vs Actual updates in Planning. If no DPR by the set time (default 7 pm), an alert goes out |
| **Concrete** | Pour cards with pre-pour checklist, cubes | Cube test results feed the Cube Test report and Quality & Safety |
| **Attendance (labour muster)** | Present / absent / half day / OT per worker per day | Wages are worked out from it. One attendance summary per site is sent to the admin ~90 s after marking stops. Pulled into the Daily Report ("Pull from Attendance") and Payroll |
| **Staff Attendance** | Staff check in/out with face match + GPS geofence | Outside the site or face not matched → goes to **Approvals** (admin) with a remark. Late check-in and missed check-out alerts. Monthly summary → Reports and Payroll. Staff see only their own; the team board is for admins and people given "View & Approve Team Staff Attendance" |
| **Sub Contractor** | Contractors/gangs, **Work Orders** (form + agreement PDF), **Daily Logs**, labour bills | Daily Logs only allow items from that contractor's Work Order. Logged work → unbilled work → Labour Bill (retention, advance recovery, material recovery from the WO) → final settlement. Alerts for WO issued, work logged, bill raised/approved |
| **Measurement** | Measurement sheets (Classic and Group view) with BBS steel | Sheets feed **Abstracts** and **RA Bills**. BBS saves as you type |
| **RA Bills / Abstracts** | Client running bills from measurements | Become sale invoices → receivables, cash forecast, project profit |
| **Planning** | Locations → tasks → subtasks; drag BOQ items in or type non-BOQ tasks; days/hours, labour, machines, materials, links ("starts after"); Gantt + critical path; baseline, milestones, look-ahead | Tasks go to **Scheduling → Pending**. Look-ahead can **raise a Material Request** for upcoming tasks. Milestone reached/missed alerts |
| **Scheduling** | Pending for Scheduling / Plan; assign engineer, start, duration; **Auto-schedule** by links, priority and workers | Cannot go before the location start, after its finish, or beyond its allotted days. The assigned engineer is notified. Scheduled tasks show in the Daily Report for Plan vs Actual |
| **Delays & Changes** | Delays, client changes, site issues, extra work, snags; meetings with decisions, owners and due dates; report + PDF | Logged items alert admins. An approved extension of time moves the location or project finish date. Meeting decisions are written back onto each item |
| **Inspections** | Inspection requests, hold points, checklists | The task stays "On hold" until passed. Pass/fail tells the requester |
| **Quality & Safety** | Tests (cube, slump, steel, lab), NCR/CAPA, permits, toolbox talks, PPE checks, JSA, safety audits, incidents | Failed test, NCR, incident, safety walk issues → alerts. Feeds project health in the Owner Cockpit |
| **Instructions & Actions** | Numbered site instructions and action tracker | The person it's for is notified; overdue actions show in the cockpit |
| **Site Photos & QR** | Date/GPS-stamped photos, gallery, QR codes for assets/documents | Photos uploaded → alert |
| **Document Control / Drawings & Docs** | Document register with revisions, RFIs, submittals, transmittals, handover | New drawing or revision, RFI raised/answered → alerts |
| **Budget & Cost** | Cost codes, approved budget, budget vs actual vs committed, cost to complete | Actual = bills + expenses + wages + staff salaries; committed = open POs. Budget for approval → alert. Over budget → alert |
| **Variations & Claims** | Extra items, variation orders, claims, price variation | Approved variation adds to the BOQ and contract value; approved days extend the finish |
| **Manage Materials / Receiving** | Stock per site, GRN, issue, transfer, returns, inspection | GRN raises stock and marks the PO received (short/excess flagged). Issue lowers stock. Below minimum → reorder alert |
| **Material Request** | Engineer asks for materials | → buyer's **Requests & RFQs** → quotes → comparative statement → approval → PO. Requester told when approved/rejected |
| **Equipment Usage** | Hours/km, fuel, breakdown, repair | Machine cost per hour; breakdown stops rental billing; service due alerts |
| **Payments** | Money in and out for the project | Updates bank balance, party ledger, cash flow, profit |
| **Subcontractors (packages)** | Contract packages with retention and payment certificates | Retention held, payment certificates |
| **Mix Design, Guarantees, WPS Salary, Chat, Reports, Engineer Tools** | As named | Guarantees warn 30 days before expiry |

## 4. Business (company-wide)

| Area | Features | When data is entered |
|---|---|---|
| **Insights** | Dashboard, **Owner Cockpit** (project health score, alerts, one approvals list, people scorecards, targets, cash), Reports hub | Reads everything |
| **Sales** | Sale invoices, Estimates/Quotations (→ convert to order + project), Leads & Tenders (pipeline, follow-ups, bids), Proforma, Other income | Invoice → receivables and cash forecast; payment received → alert; estimate approved → alert; follow-ups due → alert |
| **Purchase** | Requests & RFQs, Receiving & Returns, Rates & Suppliers, Purchase bills (incl. Scan Bill), Central Store, Stock Control, Purchase Orders (stages, amendments, delivery schedule), Expenses, Purchase returns | PO issued / amended / overdue delivery → alerts. Bill matched against PO and GRN (warns on mismatch). Bill → supplier outstanding → cash forecast. Large expense → alert |
| **Finance** | Payments, Party ledgers + **Generate Statement** (PDF/Excel), Bank & Cash, **Petty Cash** (one wallet per person; private to them, their supervisor and admins), Cash Flow, Cost & Profit, Accounts Desk (bank reconciliation, GST, TDS, Tally export) | Every entry posts to the right ledger; low wallet → alert |
| **People** | Staff Attendance, Payroll & HR (payroll run, payslips, leave, statutory registers), Labour Master with Worker Profile (tasks, qty, pay, PPE, tools) | Payroll for approval / approved, leave requested / decided → alerts. Approved salaries count as project cost |
| **Assets** | Maintenance & Fleet (service plans, trips, hire), Compliance register (licences, insurance, fitness, calibration) | Service due and expiry reminders |

## 5. Alerts (Notifications)

Bell icon on every screen, plus phone push once the AAB with push is installed and the
FCM secret is added in Supabase. The admin chooses who gets what in **Profile → Notifications**.
The person who did something is never notified about it, and each alert goes out once,
from the phone where it happened.

## 6. Super Admin (only the app owner)

Command Center, support, health, sales, revenue, users, leads, organisations, and
**Follow-ups** (log calls/WhatsApp/demos, do-not-contact, book demos into Google Calendar).
