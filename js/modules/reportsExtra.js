/**
 * reportsExtra.js — reports for the newer modules (pure; tests/reportsExtra.test.js).
 *   Sub Contractor : summary (work done · paid · balance), Work Order register, daily log
 *   Planning/Delays: Plan vs Actual, Issue & Delay register
 *   Inventory/Tools: Tools issued register   ·   Labour: PPE issue register
 * Each returns { columns, rows, aggregateRow, kpis } in the Report Engine's shape, filtered by
 * params.dateRange { start, end } and params.filters.projectId.
 */
import { statementEntries, buildStatement } from './partyStatementCalc.js?v=1.0.0';
import { planVsActual } from './sitePlanCalc.js?v=1.1.0';
import { woProgress } from './workOrderCalc.js?v=1.0.0';
import { monthSummary } from './staffAttendanceCalc.js?v=1.0.1';

const N = v => { const x = parseFloat(v); return Number.isFinite(x) ? x : 0; };
const r2 = v => Math.round(N(v) * 100) / 100;
const col = (key, label, type = 'text') => ({ key, label, type, ...(type === 'currency' || type === 'number' || type === 'percent' ? { align: 'right' } : {}) });
const sum = (rows, k) => r2(rows.reduce((s, r) => s + N(r[k]), 0));

function scope(params = {}) {
  const f = params.filters || {}, d = params.dateRange || {};
  const pid = f.projectId || f.siteId || '';
  return {
    pid,
    inP: rec => !pid || (rec.projectId || rec.siteId) === pid,
    inD: iso => { const x = String(iso || '').slice(0, 10); return (!d.start || !x || x >= d.start) && (!d.end || !x || x <= d.end); },
  };
}
const nameOf = (S, key, id) => (S[key] || []).find(x => x.id === id)?.name || '';
const projName = (S, id) => nameOf(S, 'projects', id);

/** Reports this module answers, with the filters their bar shows. */
export const EXTRA_FILTERS = {
  subcon_summary: ['dateRange', 'project'], work_order_register: ['dateRange', 'project'], subcon_daily_log: ['dateRange', 'project'],
  plan_vs_actual: ['project'], issue_delay_register: ['dateRange', 'project'], tools_issued: ['project'], ppe_issued: ['dateRange', 'project'],
  staff_attendance_monthly: ['dateRange', 'project'],
};

const BUILD = {
  subcon_summary(S, p) {
    const sc = scope(p);
    const rows = (S.labourContractors || []).map(g => {
      const st = buildStatement(statementEntries(S, 'Contractor', g.id), { from: p.dateRange?.start, to: p.dateRange?.end, projectId: sc.pid });
      const wos = (S.workOrders || []).filter(w => w.gangId === g.id && w.status !== 'cancelled' && sc.inP(w) && sc.inD(w.date));
      return { name: g.name || 'Sub contractor', wos: wos.length, woValue: r2(wos.reduce((s, w) => s + N(w.total), 0)), work: st.totalCr, paid: st.totalDr, balance: r2(-st.closing) };
    }).filter(r => r.wos || r.work || r.paid || r.balance);
    return {
      columns: [col('name', 'Sub Contractor'), col('wos', 'Work Orders', 'number'), col('woValue', 'WO Value', 'currency'), col('work', 'Work Done / Billed', 'currency'), col('paid', 'Paid', 'currency'), col('balance', 'Balance Payable', 'currency')],
      rows, aggregateRow: { wos: sum(rows, 'wos'), woValue: sum(rows, 'woValue'), work: sum(rows, 'work'), paid: sum(rows, 'paid'), balance: sum(rows, 'balance') },
      kpis: { sub_contractors: rows.length, work_done: sum(rows, 'work'), paid: sum(rows, 'paid'), balance_payable: sum(rows, 'balance') },
    };
  },
  work_order_register(S, p) {
    const sc = scope(p);
    const logs = S.workMeasurements || [];
    const rows = (S.workOrders || []).filter(w => sc.inP(w) && sc.inD(w.date)).sort((a, b) => String(b.date).localeCompare(String(a.date))).map(w => ({
      woNo: w.woNo, date: w.date, sub: nameOf(S, 'labourContractors', w.gangId), site: projName(S, w.projectId), kind: w.workType || w.type || '',
      status: w.status === 'issued' ? 'Issued' : w.status === 'cancelled' ? 'Cancelled' : 'Draft', total: r2(w.total), progress: woProgress(w, logs).pct,
    }));
    const live = rows.filter(r => r.status !== 'Cancelled');
    return {
      columns: [col('woNo', 'WO No.'), col('date', 'Date', 'date'), col('sub', 'Sub Contractor'), col('site', 'Site'), col('kind', 'Type'), col('status', 'Status', 'badge'), col('total', 'Value', 'currency'), col('progress', 'Progress', 'percent')],
      rows, aggregateRow: { total: sum(live, 'total') }, kpis: { work_orders: rows.length, issued: rows.filter(r => r.status === 'Issued').length, total_value: sum(live, 'total') },
    };
  },
  subcon_daily_log(S, p) {
    const sc = scope(p);
    const rows = (S.workMeasurements || []).filter(m => m.gangId && sc.inP(m) && sc.inD(m.date)).sort((a, b) => String(b.date).localeCompare(String(a.date))).map(m => {
      const rate = (S.workItemRates || []).find(r => r.id === m.rateId);
      const wo = (S.workOrders || []).find(w => w.id === m.woId);
      return { date: m.date, sub: nameOf(S, 'labourContractors', m.gangId), site: projName(S, m.projectId), item: m.description || rate?.workCategory || m.itemName || 'Work', qty: N(m.quantity), unit: m.unit || rate?.uom || '', woNo: wo?.woNo || '', approved: m.approved ? 'Yes' : 'No' };
    });
    return { columns: [col('date', 'Date', 'date'), col('sub', 'Sub Contractor'), col('site', 'Site'), col('item', 'Item'), col('qty', 'Qty', 'number'), col('unit', 'Unit'), col('woNo', 'WO No.'), col('approved', 'Approved', 'badge')], rows, aggregateRow: null, kpis: { entries: rows.length, approved: rows.filter(r => r.approved === 'Yes').length } };
  },
  plan_vs_actual(S, p) {
    const sc = scope(p), today = new Date().toISOString().slice(0, 10);
    const loc = id => (S.planLocations || []).find(l => l.id === id)?.name || '';
    const rows = (S.planActivities || []).filter(a => sc.inP(a)).map(a => {
      const pva = planVsActual(a, S.planActuals || [], today);
      const q = pva.rows.find(r => r.key === 'qty') || {};
      return { location: loc(a.locationId), activity: a.name, trade: a.trade || '', who: a.assignee?.kind === 'sub' ? nameOf(S, 'labourContractors', a.assignee.gangId) : 'In-house', plan: N(q.plan), done: N(q.actual), unit: a.unit || '', progress: pva.progress, status: a.schedule?.start ? pva.status : 'Not scheduled' };
    });
    return {
      columns: [col('location', 'Location'), col('activity', 'Activity'), col('trade', 'Trade'), col('who', 'Assigned To'), col('plan', 'Planned Qty', 'number'), col('done', 'Done Qty', 'number'), col('unit', 'Unit'), col('progress', 'Progress', 'percent'), col('status', 'Status', 'badge')],
      rows, aggregateRow: null, kpis: { activities: rows.length, on_track: rows.filter(r => r.status === 'On Track').length, delayed: rows.filter(r => r.status === 'Delayed').length, done: rows.filter(r => r.status === 'Done').length },
    };
  },
  issue_delay_register(S, p) {
    const sc = scope(p);
    const loc = id => (S.planLocations || []).find(l => l.id === id)?.name || '';
    const rows = (S.delayItems || []).filter(i => sc.inP(i) && sc.inD(i.date)).sort((a, b) => String(b.date).localeCompare(String(a.date))).map(i => {
      const d = (i.decisions || []).slice().sort((a, b) => String(b.meetingDate).localeCompare(String(a.meetingDate)))[0];
      return { ref: i.refNo, date: i.date, type: i.type, title: i.title, location: loc(i.locationId), reason: i.reasonCat || '', by: i.initiator || '', days: r2(N(i.impactDays) + N(i.impactHours) / 8), cost: N(i.costImpact), decision: d ? d.action : '', owner: d?.owner || '', status: i.status || 'Open' };
    });
    return {
      columns: [col('ref', 'Ref'), col('date', 'Date', 'date'), col('type', 'Type'), col('title', 'Item'), col('location', 'Location'), col('reason', 'Reason'), col('by', 'Initiated By'), col('days', 'Delay (days)', 'number'), col('cost', 'Cost Impact', 'currency'), col('decision', 'Decision'), col('owner', 'Owner'), col('status', 'Status', 'badge')],
      rows, aggregateRow: { days: sum(rows, 'days'), cost: sum(rows, 'cost') },
      kpis: { items: rows.length, open: rows.filter(r => r.status !== 'Closed').length, delay_days: sum(rows, 'days'), client_caused_days: sum(rows.filter(r => r.by === 'Client'), 'days') },
    };
  },
  tools_issued(S, p) {
    const sc = scope(p), now = Date.now();
    const rows = (S.toolRegister || []).filter(t => sc.inP(t) && t.status === 'in_use' && t.holder).map(t => ({
      tool: t.name, code: t.code || '', site: projName(S, t.projectId), holder: nameOf(S, 'labourMaster', t.holder.labourId), since: t.holder.since || '',
      days: t.holder.since ? Math.max(0, Math.floor((now - new Date(t.holder.since + 'T00:00:00').getTime()) / 86400000)) : 0, value: N(t.value),
    })).sort((a, b) => b.days - a.days);
    return { columns: [col('tool', 'Tool'), col('code', 'Tag'), col('site', 'Site'), col('holder', 'Issued To'), col('since', 'Issued On', 'date'), col('days', 'Days Out', 'number'), col('value', 'Value', 'currency')], rows, aggregateRow: { value: sum(rows, 'value') }, kpis: { tools_out: rows.length, over_7_days: rows.filter(r => r.days > 7).length, value_out: sum(rows, 'value') } };
  },
  ppe_issued(S, p) {
    const sc = scope(p);
    const rows = (S.labourPPE || []).filter(x => sc.inP(x) && sc.inD(x.date)).sort((a, b) => String(b.date).localeCompare(String(a.date))).map(x => ({
      date: x.date, worker: nameOf(S, 'labourMaster', x.labourId), items: (x.items || []).map(i => `${i.name}${N(i.qty) > 1 ? ' ×' + i.qty : ''}${i.size ? ' (' + i.size + ')' : ''}`).join(', '), value: N(x.totalValue), status: x.returned ? 'Returned' : 'Issued', returned: x.returnedDate || '',
    }));
    return { columns: [col('date', 'Issued On', 'date'), col('worker', 'Worker'), col('items', 'Items'), col('value', 'Value', 'currency'), col('status', 'Status', 'badge'), col('returned', 'Returned On', 'date')], rows, aggregateRow: { value: sum(rows, 'value') }, kpis: { issues: rows.length, not_returned: rows.filter(r => r.status === 'Issued').length, value_out: sum(rows.filter(r => r.status === 'Issued'), 'value') } };
  },
  staff_attendance_monthly(S, p) {
    // One calendar month: the month of the "From" date (else this month). Staff come from the
    // device's (already privacy-scoped) list; a site filter keeps staff assigned to that site.
    const from = (p.dateRange || {}).start || new Date().toISOString().slice(0, 10);
    const month = from.slice(0, 7);
    const pid = (p.filters || {}).projectId || (p.filters || {}).siteId || '';
    const vis = p.staffVisible || null;                       // Set of staff ids this user may see (null = all)
    const staff = (S.staffMaster || []).filter(s => s.active !== false && (!pid || (s.siteIds || [s.projectId]).includes(pid)))
      .filter(s => !vis || vis.has(s.id));
    const rows = monthSummary({ staff, punches: S.staffPunches || [], leaves: S.staffLeaves || [], month, S })
      .map(r => ({ ...r, month })).sort((a, b) => a.name.localeCompare(b.name));
    const cols = [col('name', 'Staff'), col('designation', 'Designation'), col('present', 'Present', 'number'), col('late', 'Late', 'number'), col('half', 'Half Day', 'number'), col('absent', 'Absent', 'number'), col('leave', 'Leave', 'number'), col('hours', 'Total Hours', 'number'), col('pending', 'Pending Approval', 'number')];
    const agg = {}; ['present', 'late', 'half', 'absent', 'leave', 'hours', 'pending'].forEach(k => { agg[k] = Math.round(sum(rows, k) * 100) / 100; });
    return { columns: cols, rows, aggregateRow: agg, kpis: { month, staff: rows.length, days_present: agg.present || 0, late_marks: agg.late || 0, total_hours: agg.hours || 0 } };
  },
};

/** Result for one of these reports, or null when the id isn't one of them. */
export function extraReport(reportId, S, params = {}) {
  const fn = BUILD[reportId];
  if (!fn) return null;
  const out = fn(S, params);
  return { summary: {}, headers: null, ...out };
}
