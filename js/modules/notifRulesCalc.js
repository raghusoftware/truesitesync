/**
 * True Site Sync — notification rules (pure logic, no DOM / no state import).
 *
 *  EVENTS            every event the app can notify about, grouped for the settings screen
 *  defaultSettings() the org-wide settings object (state.notifSettings)
 *  ruleOf(S, key)    { on, users[] } for one event
 *  recipients(...)   admins + users picked for the event (+ the requester / assignee),
 *                    site users only for their own projects, never the person who did it
 *  WATCH             state key → watchers that turn a new / changed record into an event
 *  diffRecords(...)  new and changed records between two saves
 */

export const GROUPS = [
  ['people', 'Attendance & people'],
  ['site', 'Site work'],
  ['material', 'Materials & purchase'],
  ['money', 'Money'],
  ['subcon', 'Sub contractors'],
  ['quality', 'Quality & safety'],
  ['machine', 'Machinery'],
  ['docs', 'Documents'],
  ['sales', 'Sales & account'],
  ['other', 'Other'],
];

/** key, group, label, on by default, tell the requester/assignee too */
export const EVENTS = [
  // Attendance & people
  { key: 'attendance', group: 'people', label: 'Labour attendance marked', def: true },
  { key: 'staff_approval', group: 'people', label: 'Staff punch needs approval (outside site, face not matched)', def: true },
  { key: 'staff_late', group: 'people', label: 'Staff checked in late', def: true },
  { key: 'staff_missed_out', group: 'people', label: 'Staff forgot to check out', def: true },
  { key: 'leave_request', group: 'people', label: 'Leave requested', def: true },
  { key: 'leave_decided', group: 'people', label: 'Leave approved or rejected', def: true, requester: true },
  { key: 'labour_paid', group: 'people', label: 'Advance or wages paid to a worker', def: true },
  { key: 'payroll_approval', group: 'people', label: 'Payroll ready for approval', def: true },
  { key: 'payroll_decided', group: 'people', label: 'Payroll approved', def: true, requester: true },
  // Site work
  { key: 'dpr', group: 'site', label: 'DPR / daily report submitted', def: true },
  { key: 'dpr_missing', group: 'site', label: 'DPR not submitted by the set time', def: true },
  { key: 'measurement', group: 'site', label: 'Measurement created', def: true },
  { key: 'photos', group: 'site', label: 'Site photos uploaded', def: true },
  { key: 'task_assigned', group: 'site', label: 'Task assigned / scheduled', def: true, requester: true },
  { key: 'delay_alert', group: 'site', label: 'Task delayed, behind plan or over budget', def: true },
  { key: 'milestone', group: 'site', label: 'Milestone reached or missed', def: true },
  { key: 'issue_logged', group: 'site', label: 'Issue, delay, change or snag logged', def: true },
  { key: 'snag_closed', group: 'site', label: 'Snag or issue closed', def: true, requester: true },
  { key: 'meeting', group: 'site', label: 'Meeting recorded / decision made', def: true },
  { key: 'site_instruction', group: 'site', label: 'Site instruction issued', def: true },
  // Materials & purchase
  { key: 'mr_raised', group: 'material', label: 'Material request raised', def: true },
  { key: 'mr_decided', group: 'material', label: 'Material request approved or rejected', def: true, requester: true },
  { key: 'purchase_approval', group: 'material', label: 'Purchase waiting for approval', def: true },
  { key: 'po_issued', group: 'material', label: 'Purchase order issued', def: true },
  { key: 'po_amend', group: 'material', label: 'PO amendment waiting for approval', def: true },
  { key: 'delivery_overdue', group: 'material', label: 'Delivery overdue', def: true },
  { key: 'grn', group: 'material', label: 'Goods received (incl. short / excess)', def: true },
  { key: 'stock_alert', group: 'material', label: 'Stock low / batch expiring / gate pass not returned', def: true },
  { key: 'material_move', group: 'material', label: 'Material issued, transferred or returned to supplier', def: true },
  // Money
  { key: 'sale_invoice', group: 'money', label: 'Sale invoice / RA bill created', def: true },
  { key: 'payment_in', group: 'money', label: 'Payment received from a client', def: true },
  { key: 'purchase_bill', group: 'money', label: 'Purchase bill added', def: true },
  { key: 'payment_out', group: 'money', label: 'Payment made to a supplier', def: true },
  { key: 'big_expense', group: 'money', label: 'Expense above the set amount', def: true },
  { key: 'petty_low', group: 'money', label: 'Petty cash wallet balance low', def: true, requester: true },
  { key: 'budget_approval', group: 'money', label: 'Budget waiting for approval', def: true },
  { key: 'guarantee', group: 'money', label: 'Bank guarantee expiring', def: true },
  // Sub contractors
  { key: 'work_order', group: 'subcon', label: 'Work order issued', def: true },
  { key: 'subcon_log', group: 'subcon', label: 'Sub contractor work logged', def: true },
  { key: 'labour_bill', group: 'subcon', label: 'Labour bill raised', def: true },
  { key: 'labour_bill_decided', group: 'subcon', label: 'Labour bill approved / paid', def: true, requester: true },
  // Quality & safety
  { key: 'inspection_req', group: 'quality', label: 'Inspection requested', def: true },
  { key: 'inspection_result', group: 'quality', label: 'Inspection passed or failed', def: true, requester: true },
  { key: 'test_failed', group: 'quality', label: 'Material / lab test failed', def: true },
  { key: 'ncr', group: 'quality', label: 'NCR or corrective action raised', def: true },
  { key: 'incident', group: 'quality', label: 'Safety incident or near miss', def: true },
  { key: 'safety_walk', group: 'quality', label: 'Safety walk found issues', def: true },
  // Machinery
  { key: 'breakdown', group: 'machine', label: 'Machine breakdown / repair done', def: true },
  { key: 'service_due', group: 'machine', label: 'Service due or overdue', def: true },
  { key: 'fuel', group: 'machine', label: 'Fuel issued', def: false },
  { key: 'compliance', group: 'machine', label: 'Licence, insurance, fitness or permit expiring', def: true },
  // Documents
  { key: 'doc_new', group: 'docs', label: 'New drawing / document or revision', def: true },
  { key: 'rfi', group: 'docs', label: 'RFI raised or answered', def: true, requester: true },
  { key: 'submittal', group: 'docs', label: 'Submittal / transmittal sent to someone', def: true },
  // Sales & account
  { key: 'sales_followups', group: 'sales', label: 'Sales & tender follow-ups due', def: true },
  { key: 'lead_new', group: 'sales', label: 'New lead added', def: true },
  { key: 'estimate_approved', group: 'sales', label: 'Estimate approved by the client', def: true },
  { key: 'team', group: 'sales', label: 'Team member joined or role changed', def: true },
  { key: 'subscription', group: 'sales', label: 'Subscription or trial ending', def: true },
  // Other
  { key: 'daily_summary', group: 'other', label: 'Daily summary (evening)', def: false },
  { key: 'activity', group: 'other', label: 'Everything else that gets saved (bell only, no phone alert)', def: true },
];
export const EVENT = Object.fromEntries(EVENTS.map(e => [e.key, e]));

export function defaultSettings() {
  return { rules: {}, dprDeadline: '19:00', expenseLimit: 10000, pettyLow: 1000, summaryTime: '19:30', sent: {} };
}
export function normSettings(S) {
  const d = defaultSettings();
  const s = S && typeof S === 'object' && !Array.isArray(S) ? S : {};
  return { ...d, ...s, rules: { ...(s.rules || {}) }, sent: { ...(s.sent || {}) } };
}
export function ruleOf(S, key) {
  const r = (S && S.rules && S.rules[key]) || {};
  const ev = EVENT[key];
  return { on: r.on === undefined ? (ev ? ev.def !== false : true) : !!r.on, users: Array.isArray(r.users) ? r.users : [] };
}

const low = v => String(v || '').toLowerCase();
const sameUser = (a, b) => !!a && !!b && ((a.id && b.id && a.id === b.id) || (a.email && b.email && low(a.email) === low(b.email)));

/**
 * Who gets an event: every active admin, the users picked for it, and (for
 * "decided" events) the requester / assignee. A site user who is assigned to
 * some projects only hears about those projects. The actor is always skipped.
 * @returns {Array<object>} rbac users
 */
export function recipients({ S, event, users = [], projects = [], projectId = null, actor = null, extra = [], isAdmin = () => false }) {
  const rule = ruleOf(S, event);
  if (!rule.on) return [];
  const live = users.filter(u => u && u.active !== false);
  const picked = new Set([...rule.users, ...((EVENT[event]?.requester ? extra : []) || [])].filter(Boolean).map(String));
  const proj = projectId ? projects.find(p => p && p.id === projectId) : null;
  const inProject = u => {
    if (!projectId || isAdmin(u)) return true;
    const mine = projects.filter(p => Array.isArray(p.teamMembers) && p.teamMembers.includes(u.id));
    if (!mine.length) return true;                              // not tied to any site (e.g. accountant) → all
    return !!proj && Array.isArray(proj.teamMembers) && proj.teamMembers.includes(u.id);
  };
  const out = [], seen = new Set();
  live.forEach(u => {
    const want = isAdmin(u) || picked.has(String(u.id)) || (u.email && picked.has(String(u.email)));
    if (!want || !inProject(u) || sameUser(u, actor)) return;
    const k = low(u.email || u.id);
    if (!k || seen.has(k)) return;
    seen.add(k); out.push(u);
  });
  return out;
}

/* ── Record helpers (field names differ between modules) ──────────────── */
const N = v => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
export const amountOf = r => N(r.totalAmount ?? r.grandTotal ?? r.total ?? r.netPayable ?? r.amount ?? r.netAmount ?? r.value);
export const money = n => '₹' + Math.round(N(n)).toLocaleString('en-IN');
export const refOf = r => r.invoiceNum || r.invoiceNo || r.billNo || r.poNo || r.woNo || r.grnId || r.mrNo || r.refNo || r.receiptNo || r.number || r.no || '';
export const nameOf = r => r.title || r.name || r.subject || r.description || r.item || r.activity || '';
export const projOf = r => r.projectId || r.project || r.siteId || null;
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : (many || one + 's'));
const st = r => low(r.status || r.result || r.stage || '');

/**
 * Watchers per state key. kind 'create' fires for records this device added;
 * kind 'change' fires when sig(record) changes to something `when` accepts.
 * build(list, ctx) → { title, body, view, projectId, extra }  (one alert per save per event)
 * ctx: { S (notif settings), state, projName(id), userName(id) }
 */
export const WATCH = {
  // Labour muster is marked one worker at a time → batched: one summary per site per day (see ATT_BATCH_MS)
  attendanceLogs: [
    { event: 'attendance', kind: 'create', batch: true },
    { event: 'attendance', kind: 'change', sig: r => String(r.status || '') + ':' + (Number(r.ot) || 0), when: (r, p) => p !== undefined, batch: true },
  ],
  staffPunches: [
    { event: 'attendance', kind: 'create', when: (r, _p, c) => r.approval !== 'pending' && !(r.type === 'in' && c.isLate?.(r)), build: (l, c) => ({ title: l.length === 1 ? c.staffName(l[0].staffId) + (l[0].type === 'out' ? ' checked out' : ' checked in') : plural(l.length, 'staff punch', 'staff punches'), body: l.map(r => (l.length > 1 ? c.staffName(r.staffId) + ' ' : '') + (r.type === 'out' ? 'out ' : 'in ') + String(r.at || '').slice(11, 16) + (r.geo === 'outside' || r.geofence === 'outside' ? ' · outside site' : '')).join(', '), view: 'staffAttView' }) },
    { event: 'staff_late', kind: 'create', when: (r, _p, c) => r.approval !== 'pending' && r.type === 'in' && !!c.isLate?.(r), build: (l, c) => ({ title: 'Late check-in', body: l.map(r => c.staffName(r.staffId) + ' · ' + String(r.at || '').slice(11, 16)).join(', '), view: 'staffAttView' }) },
  ],
  labourLeaves: [{ event: 'leave_decided', kind: 'change', sig: st, when: (r, p) => p !== undefined && ['approved', 'rejected'].includes(st(r)), build: l => ({ title: 'Leave ' + st(l[0]), body: plural(l.length, 'request'), view: 'payrollView', extra: l.map(r => r.createdById) }) }],
  staffLeaves: [{ event: 'leave_decided', kind: 'change', sig: st, when: (r, p) => p !== undefined && ['approved', 'rejected'].includes(st(r)), build: l => ({ title: 'Leave ' + st(l[0]), body: plural(l.length, 'request'), view: 'staffAttView', extra: l.map(r => r.createdById) }) }],
  labourPayments: [{ event: 'labour_paid', kind: 'create', build: l => ({ title: 'Wages paid', body: plural(l.length, 'payment') + ' · ' + money(l.reduce((s, r) => s + amountOf(r), 0)), view: 'labourView', projectId: projOf(l[0]) }) }],
  labourAdvances: [{ event: 'labour_paid', kind: 'create', build: l => ({ title: 'Advance given', body: plural(l.length, 'advance') + ' · ' + money(l.reduce((s, r) => s + amountOf(r), 0)), view: 'labourView', projectId: projOf(l[0]) }) }],
  payrollRuns: [{ event: 'payroll_decided', kind: 'change', sig: st, when: (r, p) => p !== undefined && st(r) === 'approved', build: l => ({ title: 'Payroll approved', body: l.map(r => r.month || '').join(', '), view: 'payrollView', extra: l.map(r => r.createdById) }) }],
  sitePhotos: [{ event: 'photos', kind: 'create', build: (l, c) => ({ title: plural(l.length, 'site photo') + ' uploaded', body: c.projName(projOf(l[0])), view: 'fieldMediaView', projectId: projOf(l[0]) }) }],
  planActivities: [{ event: 'task_assigned', kind: 'change', sig: r => (r.schedule && r.schedule.engineerId) || r.engineerId || '', when: r => !!((r.schedule && r.schedule.engineerId) || r.engineerId),
    build: (l, c) => ({ title: l.length === 1 ? 'Task assigned: ' + (l[0].name || l[0].title || 'task') : plural(l.length, 'task') + ' assigned', body: l.map(r => c.userName((r.schedule && r.schedule.engineerId) || r.engineerId) + (r.schedule && r.schedule.start ? ' · from ' + r.schedule.start : '')).join(', '), view: 'scheduleView', projectId: projOf(l[0]), extra: l.map(r => (r.schedule && r.schedule.engineerId) || r.engineerId) }) }],
  planMilestones: [{ event: 'milestone', kind: 'change', sig: st, when: (r, p) => p !== undefined && /done|achiev|complete|missed|late/.test(st(r)), build: l => ({ title: 'Milestone ' + st(l[0]) + ': ' + nameOf(l[0]), body: l[0].date || '', view: 'planningView', projectId: projOf(l[0]) }) }],
  milestones: [{ event: 'milestone', kind: 'change', sig: st, when: (r, p) => p !== undefined && /done|achiev|complete|missed|late/.test(st(r)), build: l => ({ title: 'Milestone ' + st(l[0]) + ': ' + nameOf(l[0]), body: l[0].date || '', view: 'planningView', projectId: projOf(l[0]) }) }],
  delayItems: [{ event: 'issue_logged', kind: 'create', build: (l, c) => ({ title: (l[0].type || 'Delay / change') + ' logged' + (l.length > 1 ? ' (+' + (l.length - 1) + ')' : ''), body: [nameOf(l[0]) || l[0].reasonText || l[0].explanation || '', c.projName(projOf(l[0]))].filter(Boolean).join(' · '), view: 'delayLogView', projectId: projOf(l[0]) }) }],
  issues: [
    { event: 'issue_logged', kind: 'create', build: (l, c) => ({ title: 'Snag / issue raised' + (l.length > 1 ? ' (' + l.length + ')' : ''), body: [nameOf(l[0]), c.projName(projOf(l[0]))].filter(Boolean).join(' · '), view: 'issuesView', projectId: projOf(l[0]) }) },
    { event: 'snag_closed', kind: 'change', sig: st, when: (r, p) => p !== undefined && /closed|resolved|done/.test(st(r)), build: l => ({ title: 'Snag closed: ' + (nameOf(l[0]) || 'issue'), body: plural(l.length, 'item'), view: 'issuesView', projectId: projOf(l[0]), extra: l.map(r => r.createdById) }) },
  ],
  meetings: [{ event: 'meeting', kind: 'create', build: (l, c) => ({ title: 'Meeting recorded: ' + (nameOf(l[0]) || 'site meeting'), body: c.projName(projOf(l[0])), view: 'delayLogView', projectId: projOf(l[0]) }) }],
  meetingMinutes: [{ event: 'meeting', kind: 'create', build: (l, c) => ({ title: 'Meeting minutes: ' + (nameOf(l[0]) || 'meeting'), body: c.projName(projOf(l[0])), view: 'siteActionsView', projectId: projOf(l[0]) }) }],
  materialRequests: [{ event: 'mr_decided', kind: 'change', sig: st, when: (r, p) => p !== undefined && /approved|rejected|ordered/.test(st(r)), build: l => ({ title: 'Material request ' + (l[0].mrNo || '') + ' ' + st(l[0]), body: plural(l.length, 'request'), view: 'procurementView', projectId: projOf(l[0]), extra: l.map(r => r.createdById || r.requestedById) }) }],
  purchaseOrders: [{ event: 'po_issued', kind: 'create', when: r => low(r.stage) !== 'draft', build: (l, c) => ({ title: l.length === 1 ? 'PO issued ' + (l[0].poNo || '') : plural(l.length, 'PO') + ' issued', body: l.map(r => c.vendorName(r.vendorId) + ' · ' + money(amountOf(r))).join(', '), view: 'purchaseOrdersView', projectId: projOf(l[0]) }) }],
  grnRecords: [{ event: 'grn', kind: 'create', build: (l, c) => {
    const short = l.filter(r => N(r.expectedQty) > 0 && N(r.qty) < N(r.expectedQty)), excess = l.filter(r => N(r.expectedQty) > 0 && N(r.qty) > N(r.expectedQty));
    return { title: (short.length ? 'Short delivery received' : excess.length ? 'Excess delivery received' : 'Goods received') + (l[0].poNo ? ' · ' + l[0].poNo : ''),
      body: l.slice(0, 4).map(r => (r.name || c.matName(r.rawMaterialId || r.matId)) + ' ' + N(r.qty) + (r.unit ? ' ' + r.unit : '') + (N(r.expectedQty) && N(r.qty) !== N(r.expectedQty) ? ' of ' + N(r.expectedQty) : '')).join(', ') + (l.length > 4 ? ' +' + (l.length - 4) : ''),
      view: 'grnView', projectId: projOf(l[0]) }; } }],
  materialIssues: [{ event: 'material_move', kind: 'create', build: (l, c) => ({ title: 'Material issued', body: plural(l.length, 'item') + ' · ' + c.projName(projOf(l[0])), view: 'inventoryView', projectId: projOf(l[0]) }) }],
  itemTransfers: [{ event: 'material_move', kind: 'create', build: l => ({ title: 'Material transfer', body: plural(l.length, 'item') + (l[0].fromLocation || l[0].from ? ' · ' + (l[0].fromLocation || l[0].from) + ' → ' + (l[0].toLocation || l[0].to || '') : ''), view: 'inventoryView', projectId: projOf(l[0]) }) }],
  purchaseReturns: [{ event: 'material_move', kind: 'create', build: (l, c) => ({ title: 'Returned to supplier', body: l.map(r => c.vendorName(r.vendorId) + ' · ' + money(amountOf(r))).join(', '), view: 'purchaseView', projectId: projOf(l[0]) }) }],
  saleInvoices: [{ event: 'sale_invoice', kind: 'create', build: (l, c) => ({ title: 'Sale invoice ' + (refOf(l[0]) || '') + (l.length > 1 ? ' +' + (l.length - 1) : ''), body: c.clientName(l[0].clientId) + ' · ' + money(l.reduce((s, r) => s + amountOf(r), 0)), view: 'saleInvoiceView', projectId: projOf(l[0]) }) }],
  raBills: [{ event: 'sale_invoice', kind: 'create', build: (l, c) => ({ title: 'RA bill created ' + (refOf(l[0]) || ''), body: c.projName(projOf(l[0])) + ' · ' + money(amountOf(l[0])), view: 'raBillView', projectId: projOf(l[0]) }) }],
  paymentsIn: [{ event: 'payment_in', kind: 'create', build: (l, c) => ({ title: 'Payment received ' + money(l.reduce((s, r) => s + amountOf(r), 0)), body: c.clientName(l[0].clientId || l[0].partyId) + (l[0].receiptNo ? ' · ' + l[0].receiptNo : ''), view: 'paymentsHubView', projectId: projOf(l[0]) }) }],
  invoices: [{ event: 'purchase_bill', kind: 'create', build: (l, c) => ({ title: 'Purchase bill added' + (refOf(l[0]) ? ' ' + refOf(l[0]) : ''), body: c.vendorName(l[0].vendorId) + ' · ' + money(l.reduce((s, r) => s + amountOf(r), 0)), view: 'purchaseView', projectId: projOf(l[0]) }) }],
  vendorPayments: [{ event: 'payment_out', kind: 'create', build: (l, c) => ({ title: 'Paid to supplier ' + money(l.reduce((s, r) => s + amountOf(r), 0)), body: c.vendorName(l[0].vendorId) + (l[0].mode ? ' · ' + l[0].mode : ''), view: 'paymentsHubView', projectId: projOf(l[0]) }) }],
  // Petty cash: large expenses. Only people allowed to see that wallet are told (see notifRules: custodianId filter).
  pettyCashTxns: [{ event: 'big_expense', kind: 'create', when: (r, _p, c) => r.type === 'EXPENSE' && amountOf(r) >= N(c.S.expenseLimit || 10000),
    build: (l, c) => ({ title: 'Large petty cash expense ' + money(amountOf(l[0])), body: [c.custName?.(l[0].custodianId), l[0].category, l[0].payeeName || l[0].description, c.projName(projOf(l[0]))].filter(Boolean).join(' · '), view: 'pettyCashView', projectId: projOf(l[0]), custodianId: l[0].custodianId }) }],
  expenses: [{ event: 'big_expense', kind: 'create', when: (r, _p, c) => amountOf(r) >= N(c.S.expenseLimit || 10000), build: (l, c) => ({ title: 'Large expense ' + money(amountOf(l[0])), body: [l[0].category, nameOf(l[0]) || l[0].notes, c.projName(projOf(l[0]))].filter(Boolean).join(' · '), view: 'expensesView', projectId: projOf(l[0]) }) }],
  workOrders: [{ event: 'work_order', kind: 'create', build: (l, c) => ({ title: 'Work order issued ' + (refOf(l[0]) || ''), body: [c.contractorName(l[0].contractorId || l[0].subcontractorId), money(amountOf(l[0]))].filter(Boolean).join(' · '), view: 'labourView', projectId: projOf(l[0]) }) }],
  workMeasurements: [{ event: 'subcon_log', kind: 'create', build: (l, c) => ({ title: 'Sub contractor work logged', body: plural(l.length, 'entry', 'entries') + ' · ' + c.projName(projOf(l[0])), view: 'labourView', projectId: projOf(l[0]) }) }],
  labourBills: [
    { event: 'labour_bill', kind: 'create', build: (l, c) => ({ title: 'Labour bill raised ' + (refOf(l[0]) || ''), body: [c.contractorName(l[0].contractorId), money(amountOf(l[0]))].filter(Boolean).join(' · '), view: 'labourView', projectId: projOf(l[0]) }) },
    { event: 'labour_bill_decided', kind: 'change', sig: st, when: (r, p) => p !== undefined && /approved|certified|paid/.test(st(r)), build: l => ({ title: 'Labour bill ' + st(l[0]) + ' ' + (refOf(l[0]) || ''), body: money(amountOf(l[0])), view: 'labourView', projectId: projOf(l[0]), extra: l.map(r => r.createdById) }) },
  ],
  inspections: [{ event: 'inspection_result', kind: 'change', sig: st, when: (r, p) => p !== undefined && /pass|fail|approved|rejected/.test(st(r)), build: l => ({ title: 'Inspection ' + st(l[0]) + ' · ' + (l[0].refNo || ''), body: l[0].stage || nameOf(l[0]) || '', view: 'inspectView', projectId: projOf(l[0]), extra: l.map(r => r.createdById || r.requestedById) }) }],
  ncrReports: [{ event: 'ncr', kind: 'create', build: (l, c) => ({ title: 'NCR raised', body: [nameOf(l[0]), c.projName(projOf(l[0]))].filter(Boolean).join(' · '), view: 'qsDeskView', projectId: projOf(l[0]) }) }],
  capas: [{ event: 'ncr', kind: 'create', build: (l, c) => ({ title: 'Corrective action raised', body: [nameOf(l[0]), c.projName(projOf(l[0]))].filter(Boolean).join(' · '), view: 'qsDeskView', projectId: projOf(l[0]) }) }],
  incidents: [{ event: 'incident', kind: 'create', build: (l, c) => ({ title: (l[0].severity ? l[0].severity + ' ' : '') + (low(l[0].type).includes('near') ? 'near miss' : 'safety incident'), body: [nameOf(l[0]) || l[0].details, c.projName(projOf(l[0]))].filter(Boolean).join(' · '), view: 'qsDeskView', projectId: projOf(l[0]) }) }],
  equipmentList: [{ event: 'breakdown', kind: 'change', sig: r => low(r.status), when: (r, p) => p !== undefined && (/repair|breakdown/.test(low(r.status)) || (/repair|breakdown/.test(p) && low(r.status) === 'active')),
    build: l => ({ title: /repair|breakdown/.test(low(l[0].status)) ? 'Breakdown: ' + (l[0].name || 'machine') : 'Repaired: ' + (l[0].name || 'machine'), body: l[0].regNo || l[0].registrationNo || '', view: 'equipmentView', projectId: projOf(l[0]) }) }],
  fuelTxns: [{ event: 'fuel', kind: 'create', build: l => ({ title: 'Fuel issued', body: plural(l.length, 'entry', 'entries') + ' · ' + l.reduce((s, r) => s + N(r.litres || r.qty), 0) + ' L', view: 'equipmentView', projectId: projOf(l[0]) }) }],
  docRegister: [
    { event: 'doc_new', kind: 'create', build: (l, c) => ({ title: l.length === 1 ? 'New document: ' + (l[0].docNo || l[0].number || '') + ' ' + (l[0].title || '') : plural(l.length, 'document') + ' added', body: c.projName(projOf(l[0])), view: 'docControlView', projectId: projOf(l[0]) }) },
    { event: 'doc_new', kind: 'change', sig: r => String(r.rev ?? r.revision ?? ''), when: () => true, build: (l, c) => ({ title: l.length === 1 ? 'Revised: ' + (l[0].docNo || l[0].number || '') + ' ' + (l[0].title || '') + (l[0].rev != null ? ' Rev ' + l[0].rev : '') : plural(l.length, 'document') + ' added / revised', body: c.projName(projOf(l[0])), view: 'docControlView', projectId: projOf(l[0]) }) },
  ],
  docRfis: [
    { event: 'rfi', kind: 'create', build: (l, c) => ({ title: 'RFI raised ' + (refOf(l[0]) || ''), body: [nameOf(l[0]) || l[0].question, c.projName(projOf(l[0]))].filter(Boolean).join(' · '), view: 'docControlView', projectId: projOf(l[0]) }) },
    { event: 'rfi', kind: 'change', sig: st, when: (r, p) => p !== undefined && /answer|closed|responded/.test(st(r)), build: l => ({ title: 'RFI answered ' + (refOf(l[0]) || ''), body: nameOf(l[0]) || '', view: 'docControlView', projectId: projOf(l[0]), extra: l.map(r => r.createdById) }) },
  ],
  leads: [{ event: 'lead_new', kind: 'create', build: l => ({ title: 'New lead: ' + (l[0].name || l[0].company || l[0].title || ''), body: [l[0].company, l[0].phone, l.length > 1 ? '+' + (l.length - 1) + ' more' : ''].filter(Boolean).join(' · '), view: 'crmDeskView' }) }],
  estimates: [{ event: 'estimate_approved', kind: 'change', sig: st, when: (r, p) => p !== undefined && st(r) === 'approved', build: (l, c) => ({ title: 'Estimate approved ' + (l[0].estNo || refOf(l[0]) || ''), body: [c.clientName(l[0].clientId), money(amountOf(l[0]))].filter(Boolean).join(' · '), view: 'estimateView' }) }],
  rbacUsers: [
    { event: 'team', kind: 'create', build: l => ({ title: 'New team member: ' + (l[0].name || l[0].email || ''), body: (l[0].role || '') + (l.length > 1 ? ' · +' + (l.length - 1) + ' more' : ''), view: 'rbacView' }) },
    { event: 'team', kind: 'change', sig: r => r.role || '', when: (r, p) => p !== undefined && p !== '', build: l => ({ title: 'Role changed: ' + (l[0].name || l[0].email || ''), body: 'now ' + (l[0].role || ''), view: 'rbacView' }) },
  ],
};

/** Keys whose watchers need a status / field signature. */
export const sigOf = (key, r) => (WATCH[key] || []).filter(w => w.kind === 'change').map(w => String(w.sig(r) ?? '')).join('|');

/**
 * New and changed records between the previous snapshot (Map id → sig) and the array now.
 * @returns {{ created: object[], changed: Array<{r:object, prev:string[]}> }}
 */
export function diffRecords(key, prevMap, arr) {
  const created = [], changed = [];
  (Array.isArray(arr) ? arr : []).forEach(r => {
    if (!r || r.id == null || r.deleted) return;
    const id = String(r.id);
    if (!prevMap.has(id)) { created.push(r); return; }
    const now = sigOf(key, r), before = prevMap.get(id);
    if (now !== before) changed.push({ r, prev: String(before || '').split('|') });
  });
  return { created, changed };
}

/** Too old to be something the user just did (migrations, imports, restored backups). */
export const isStale = (r, nowMs = Date.now()) => {
  const t = typeof r.createdAt === 'number' ? r.createdAt : Date.parse(r.createdAt || '');
  return Number.isFinite(t) && t > 0 && nowMs - t > 15 * 60000;
};

/**
 * Turn one save's diff into alerts: [{ event, title, body, view, projectId, extra }].
 * Change watchers compare against the old value at the watcher's own position.
 */
export function alertsFromDiff(key, diff, ctx, nowMs = Date.now()) {
  const out = [];
  (WATCH[key] || []).forEach(w => {
    let list = [];
    if (w.kind === 'create') list = diff.created.filter(r => !isStale(r, nowMs) && (!w.when || w.when(r, undefined, ctx)));
    else {
      const changeWs = (WATCH[key] || []).filter(x => x.kind === 'change');
      const pos = changeWs.indexOf(w);
      list = diff.changed.filter(({ r, prev }) => w.when(r, prev[pos], ctx)).map(x => x.r)
        .concat(diff.created.filter(r => w.event === 'task_assigned' && !isStale(r, nowMs) && w.when(r, undefined, ctx)));
    }
    if (!list.length) return;
    if (w.batch) { [...new Set(list.map(r => (projOf(r) || '') + '|' + (r.date || '')))].forEach(k => { const [projectId, date] = k.split('|'); out.push({ event: w.event, batch: true, projectId: projectId || null, date }); }); return; }
    // one alert per project, so site users only see their own sites
    const byProj = new Map();
    list.forEach(r => { const p = projOf(r) || ''; if (!byProj.has(p)) byProj.set(p, []); byProj.get(p).push(r); });
    byProj.forEach(l => {
      const a = w.build(l, ctx) || {};
      out.push({ event: w.event, title: a.title, body: a.body || '', view: a.view || '', projectId: a.projectId || projOf(l[0]) || null, extra: (a.extra || []).filter(Boolean), ...(a.custodianId ? { custodianId: a.custodianId } : {}) });
    });
  });
  return out;
}

/** Map an older direct call (type + title) to an event key. */
export function eventForLegacy(p) {
  const t = low(p.title), ty = low(p.type);
  if (p.event) return p.event;
  if (ty === 'dpr') return 'dpr';
  if (ty === 'measurement') return 'measurement';
  if (ty === 'attendance') return t.includes('approval') ? 'staff_approval' : 'attendance';
  if (ty === 'purchase') return t.startsWith('material request') ? 'mr_raised' : t.startsWith('po amendment') ? 'po_amend' : 'purchase_approval';
  if (ty === 'inspection') return 'inspection_req';
  if (ty === 'safety') return t.includes('incident') ? 'incident' : 'safety_walk';
  if (ty === 'instruction') return 'site_instruction';
  if (ty === 'guarantee') return 'guarantee';
  if (ty === 'approval') return t.includes('payroll') ? 'payroll_approval' : t.includes('leave') ? 'leave_request' : 'budget_approval';
  if (ty === 'alert') {
    if (t.startsWith('sales & tenders')) return 'sales_followups';
    if (t.includes('not returned') || t.includes('batch') || t.includes('stock')) return 'stock_alert';
    if (t.startsWith('test failed')) return 'test_failed';
    if (/(expires|expired|expiring)/.test(t)) return 'compliance';
    if (/( due| overdue|service)/.test(t) && !t.includes('follow-up')) return 'service_due';
    return 'delay_alert';
  }
  return 'activity';
}

/** A marker so a time-based alert goes out once (synced across devices). */
export const markerDue = (S, key, value) => !S.sent || S.sent[key] !== value;

export const ATT_BATCH_MS = 90000;
const ATT_LABEL = { P: 'present', A: 'absent', H: 'half day', HD: 'half day', L: 'on leave' };
/** One line for a site's muster on a day: "12 present · 2 absent · 1 half day · OT 6h". */
export function attendanceSummary(logs, projectId, date) {
  const day = (logs || []).filter(a => a && !a.deleted && a.date === date && (a.siteId || null) === (projectId || null));
  const c = {};
  let ot = 0;
  day.forEach(a => { const k = ATT_LABEL[String(a.status || 'P').toUpperCase()] || String(a.status || 'present').toLowerCase(); c[k] = (c[k] || 0) + 1; ot += Number(a.ot) || 0; });
  const order = ['present', 'half day', 'absent', 'on leave'];
  const parts = Object.keys(c).sort((x, y) => (order.indexOf(x) + 1 || 9) - (order.indexOf(y) + 1 || 9)).map(k => c[k] + ' ' + k);
  if (ot) parts.push('OT ' + Math.round(ot * 10) / 10 + 'h');
  return { total: day.length, text: parts.join(' · ') };
}
