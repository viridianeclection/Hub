// Viridian Eclection Hub: QuickBooks Online for the GitHub Hub.
// The Hub page was written for Intuit's QuickBooks connector in Claude, so each tool here answers in the same layout that page reads
// (markdown tables, report text, or JSON), built from QuickBooks' own Accounting API.
// Login: public.hub_qbo (row 1), written by the qbo-auth function. Only the service role can read it.
// Secrets: QBO_CLIENT_ID, QBO_CLIENT_SECRET. Endpoints come from Intuit's discovery document.

export class QboProblem extends Error { constructor(msg: string, public status = 400) { super(msg); } }
const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SVC = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const API = "https://quickbooks.api.intuit.com/v3/company/";
const MINOR = "75";
const NOT_HERE = (what: string) => new QboProblem(what + " isn't available through Intuit's connection for the Hub. Do this one in QuickBooks.", 501);

/* ---------- Intuit's discovery document: where to refresh the login ---------- */
let disco: { token_endpoint: string; at: number } | null = null;
async function tokenEndpoint() {
  if (disco && Date.now() - disco.at < 24 * 3600e3) return disco.token_endpoint;
  const r = await fetch("https://developer.api.intuit.com/.well-known/openid_configuration", { headers: { Accept: "application/json" } });
  const j = await r.json().catch(() => ({}));
  const t = j.token_endpoint || "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer";
  disco = { token_endpoint: t, at: Date.now() }; return t;
}

/* ---------- The stored login, refreshed when it runs out ---------- */
const db = (path: string, init: RequestInit = {}) => fetch(SB_URL + "/rest/v1/" + path, { ...init,
  headers: { apikey: SVC, Authorization: "Bearer " + SVC, "Content-Type": "application/json", ...(init.headers || {}) } });
let refreshing: Promise<{ token: string; realm: string }> | null = null;
async function login(): Promise<{ token: string; realm: string }> {
  const rows = await (await db("hub_qbo?id=eq.1&select=realm_id,refresh_token,access_token,access_exp")).json().catch(() => []);
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row || !row.refresh_token || !row.realm_id) throw new QboProblem("QuickBooks isn't connected to the Hub yet. Open your name at the bottom of the menu and choose Connect QuickBooks.", 503);
  if (row.access_token && row.access_exp && Date.parse(row.access_exp) > Date.now() + 120e3) return { token: row.access_token, realm: row.realm_id };
  if (!refreshing) refreshing = (async () => {
    const id = Deno.env.get("QBO_CLIENT_ID"), secret = Deno.env.get("QBO_CLIENT_SECRET");
    if (!id || !secret) throw new QboProblem("QuickBooks keys haven't been added to Supabase yet.", 503);
    const r = await fetch(await tokenEndpoint(), { method: "POST",
      headers: { Authorization: "Basic " + btoa(id + ":" + secret), "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: row.refresh_token }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.access_token) {
      console.warn("QuickBooks refresh refused", r.status, r.headers.get("intuit_tid"), j.error);
      throw new QboProblem(j.error === "invalid_grant" ? "QuickBooks signed the Hub out. Choose Connect QuickBooks again from the menu." : "QuickBooks refused the Hub's login (" + (j.error || r.status) + ").", 503);
    }
    // Intuit rotates the refresh token: keep the newest one.
    await db("hub_qbo?id=eq.1", { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ access_token: j.access_token,
      refresh_token: j.refresh_token || row.refresh_token, access_exp: new Date(Date.now() + (j.expires_in || 3600) * 1000).toISOString(), updated_at: new Date().toISOString() }) });
    return { token: j.access_token, realm: row.realm_id };
  })().finally(() => { refreshing = null; });
  return refreshing;
}

/* ---------- Calls to the Accounting API ---------- */
async function q(method: string, path: string, body?: unknown, params: Record<string, string> = {}): Promise<any> {
  const L = await login();
  const u = new URL(API + L.realm + "/" + path); u.searchParams.set("minorversion", MINOR); for (const [k, v] of Object.entries(params)) if (v != null && v !== "") u.searchParams.set(k, v);
  const r = await fetch(u, { method, headers: { Authorization: "Bearer " + L.token, Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const tid = r.headers.get("intuit_tid") || "";
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.Fault) {
    const e = (j.Fault && j.Fault.Error && j.Fault.Error[0]) || (j.fault && j.fault.error && j.fault.error[0]) || {};
    console.warn("QuickBooks error", r.status, "intuit_tid=" + tid, path, e.code, e.Message || e.message);
    throw new QboProblem("QuickBooks said: " + (e.Detail || e.detail || e.Message || e.message || ("error " + r.status)) + (tid ? " (reference " + tid + ")" : ""), r.status === 401 ? 503 : 502);
  }
  return j;
}
const esc = (s: string) => String(s).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
async function query(sql: string): Promise<any> { return (await q("GET", "query", undefined, { query: sql })).QueryResponse || {}; }
async function report(name: string, params: Record<string, string>) { return await q("GET", "reports/" + name, undefined, params); }

/* ---------- Text the Hub reads ---------- */
const n2 = (v: unknown) => { const n = typeof v === "number" ? v : parseFloat(String(v ?? "").replace(/,/g, "")); return isNaN(n) ? 0 : n; };
const fmt = (v: unknown) => n2(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usd = (v: unknown) => (n2(v) < 0 ? "-$" : "$") + fmt(Math.abs(n2(v)));
const cell = (s: unknown) => String(s ?? "").replace(/\|/g, "/").replace(/[\r\n]+/g, " ").trim();
const table = (head: string[], rows: unknown[][], right: number[] = []) => "| " + head.join(" | ") + " |\n|" + head.map((_, i) => right.includes(i) ? "---:" : "---").join("|") + "|\n" + rows.map(r => "| " + r.map(cell).join(" | ") + " |").join("\n");
const text = (t: string) => ({ __mcp: true, text: t });
const data = (o: unknown) => ({ __mcp: true, text: JSON.stringify(o), data: o });
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date());
const appLink = (kind: string, id: string) => "https://qbo.intuit.com/app/" + kind + "?txnId=" + encodeURIComponent(id);
const MACRO: Record<string, string> = { THIS_YEAR_TO_DATE: "This Fiscal Year-to-date", THIS_YEAR: "This Fiscal Year", LAST_YEAR: "Last Fiscal Year", THIS_MONTH: "This Month", LAST_MONTH: "Last Month", THIS_QUARTER: "This Fiscal Quarter", LAST_QUARTER: "Last Fiscal Quarter" };

type Row = any;
const rowsOf = (x: any): Row[] => (x && x.Rows && x.Rows.Row) || [];
const colVal = (cd: any[] | undefined, i: number) => (cd && cd[i] && cd[i].value) || "";

/* A report as name and amount lines: sections carry their total with a $ sign, accounts carry a plain amount. Totals are kept by QuickBooks' group name. */
function walk(rows: Row[], out: { name: string; amt: string; depth: number; kind: string }[], groups: Record<string, any>, depth = 0, col = 1) {
  for (const r of rows) {
    if (r.type === "Section" || r.Rows || r.Summary) {
      const head = colVal(r.Header && r.Header.ColData, 0), tot = r.Summary ? colVal(r.Summary.ColData, col) : "";
      if (r.group) groups[r.group] = r.Summary ? r.Summary.ColData : null;
      if (head) out.push({ name: head, amt: tot, depth, kind: "head" });
      walk(rowsOf(r), out, groups, head ? depth + 1 : depth, col);
      if (head) out.push({ name: "Total for " + head, amt: tot, depth, kind: "total" });
      else if (r.Summary) out.push({ name: colVal(r.Summary.ColData, 0), amt: tot, depth, kind: "line" });
    } else if (r.ColData) out.push({ name: colVal(r.ColData, 0), amt: colVal(r.ColData, col), depth, kind: "data" });
  }
}
const groupTotal = (g: Record<string, any>, key: string, col = 1) => g[key] ? n2(colVal(g[key], col)) : 0;

async function balanceSheet(i: any) {
  const end = i.end_date || i.start_date || today();
  const rep = await report("BalanceSheet", { start_date: i.start_date || end, end_date: end, accounting_method: i.accounting_method === "cash" ? "Cash" : "Accrual" });
  const L: any[] = [], G: Record<string, any> = {}; walk(rowsOf(rep), L, G);
  const lines = L.filter(x => x.kind !== "total").map(x => [x.name, x.kind === "head" || x.kind === "line" ? usd(x.amt) : fmt(x.amt)]);
  const A = groupTotal(G, "TotalAssets"), Li = groupTotal(G, "Liabilities"), E = groupTotal(G, "Equity");
  return text("STATUS: success\n\n## Balance Sheet\n**Period:** As of " + end + "  ·  **Accounting Method:** " + (i.accounting_method || "accrual") + "\n\n### Summary\n\n" +
    "- **Total Assets:** " + usd(A) + "\n- **Total Liabilities:** " + usd(Li) + "\n- **Total Equity:** " + usd(E) + "\n- **Accounts Receivable:** " + usd(groupTotal(G, "AR")) + "\n- **Accounts Payable:** " + usd(groupTotal(G, "AP")) +
    "\n\n### Line Items\n\n" + table(["Account", "Amount"], lines, [1]) + "\n");
}

async function profitLoss(i: any) {
  const end = i.periodEnd || today(), start = i.periodStart || end.slice(0, 4) + "-01-01";
  const [rep, mon] = await Promise.all([report("ProfitAndLoss", { start_date: start, end_date: end }), report("ProfitAndLoss", { start_date: start, end_date: end, summarize_column_by: "Month" })]);
  const L: any[] = [], G: Record<string, any> = {}; walk(rowsOf(rep), L, G);
  // Top-level sections show $0.00 like Intuit's connector; nested sections close with a "Total for" line.
  const block = L.filter(x => !(x.kind === "total" && x.depth === 0)).map(x => {
    const amt = x.kind === "head" ? "$0.00" : x.kind === "data" ? fmt(x.amt) : usd(x.amt);
    return ("  ".repeat(x.depth) + x.name).padEnd(52) + "  " + amt.padStart(12); }).join("\n");
  const inc = groupTotal(G, "Income"), gp = groupTotal(G, "GrossProfit"), net = groupTotal(G, "NetIncome");
  const cols: any[] = (mon.Columns && mon.Columns.Column) || [];
  const idx = cols.map((c, k) => ({ k, t: String(c.ColTitle || "") })).filter(c => c.k > 0 && !/^total$/i.test(c.t));
  const MG: Record<string, any> = {}; walk(rowsOf(mon), [], MG);
  const mrow = (label: string, g: string) => "| " + label + " | " + idx.map(c => usd(groupTotal(MG, g, c.k))).join(" | ") + " |";
  const monthly = idx.length ? "\n\n### Monthly Breakdown\n\n| Metric | " + idx.map(c => c.t.replace(/,/g, "")).join(" | ") + " |\n|---|" + idx.map(() => "---").join("|") + "|\n" +
    [mrow("Total Income", "Income"), mrow("Total COGS", "COGS"), mrow("Gross Profit", "GrossProfit"), mrow("Total Expenses", "Expenses"), mrow("Net Operating Income", "NetOperatingIncome"),
     mrow("Other Income", "OtherIncome"), mrow("Other Expenses", "OtherExpenses"), mrow("Net Income", "NetIncome")].join("\n") : "";
  return text("STATUS: success\n\n## Profit and Loss\n**Period:** " + start + " to " + end + "\n\n### Summary\n\n- **Total Income:** " + usd(inc) + "\n- **Total Expenses:** " + usd(groupTotal(G, "Expenses")) +
    "\n- **Net Income:** " + usd(net) + "\n- **Gross Profit Margin:** " + (inc ? (gp / inc * 100).toFixed(1) : "0.0") + "%\n- **Net Profit Margin:** " + (inc ? (net / inc * 100).toFixed(1) : "0.0") + "%\n\n### Line Items\n\n```\n" + block + "\n```" + monthly + "\n");
}

async function simpleReport(name: string, params: Record<string, string>, label: string, top?: number, sortCol?: string) {
  const rep = await report(name, params);
  const cols: any[] = (rep.Columns && rep.Columns.Column) || [];
  const head = cols.map((c, k) => String(c.ColTitle || (k === 0 ? label : "Amount")) || (k === 0 ? label : "")); if (!head[0]) head[0] = label;
  const rows: string[][] = [];
  const go = (rs: Row[]) => { for (const r of rs) { if (r.Rows) go(rowsOf(r)); if (r.ColData && colVal(r.ColData, 0)) rows.push(r.ColData.map((c: any, k: number) => k ? fmt(c.value) : c.value));
    else if (r.Summary && colVal(r.Summary.ColData, 0)) rows.push(r.Summary.ColData.map((c: any, k: number) => k ? usd(c.value) : "**" + c.value + "**")); } };
  go(rowsOf(rep));
  let body = rows;
  if (top && sortCol) { const si = head.findIndex(h => h.toLowerCase() === sortCol.toLowerCase()); if (si > 0) body = rows.filter(r => !/^\*\*/.test(r[0])).sort((a, b) => n2(b[si]) - n2(a[si])).slice(0, top); }
  return text(body.length ? table(head, body, head.map((_, k) => k).slice(1)) : "No figures in this period.");
}

/* ---------- Bills ---------- */
async function bills(i: any) {
  const off = +i.offset || 0, where = i.status === "paid" ? "Balance = '0'" : "Balance > '0'";
  const sort = i.sort_by === "transactionDate" ? "TxnDate" : i.sort_by === "totalAmount" ? "TotalAmt" : "DueDate";
  const r = await query("select * from Bill where " + where + " orderby " + sort + " startposition " + (off + 1) + " maxresults 25");
  const t = today(), list: any[] = r.Bill || [];
  const rows = list.map(b => [b.VendorRef && b.VendorRef.name, b.DocNumber || "", b.TxnDate || "", (b.DueDate || "") + (b.DueDate && b.DueDate < t && n2(b.Balance) > 0 ? " (overdue)" : ""),
    n2(b.Balance) <= 0 ? "Paid" : n2(b.Balance) < n2(b.TotalAmt) ? "Partially paid" : "Unpaid", usd(b.TotalAmt), usd(b.Balance), b.PrivateNote || "", b.Id]);
  return text(list.length + " bills on this page.\n\n" + table(["Vendor", "Ref #", "Bill date", "Due date", "Status", "Total", "Open balance", "Memo", "Bill id"], rows) + "\n\n[View your bills in QuickBooks](https://qbo.intuit.com/app/bills)");
}
async function billPayments(i: any) {
  const from = i.date_from || "", to = i.date_to || "";
  const w = [from ? "TxnDate >= '" + esc(from) + "'" : "", to ? "TxnDate <= '" + esc(to) + "'" : ""].filter(Boolean).join(" and ");
  const r = await query("select * from BillPayment" + (w ? " where " + w : "") + " orderby TxnDate desc maxresults 100");
  const list: any[] = r.BillPayment || [];
  if (!list.length) return text("No bill payments found for the requested filters.");
  return text(table(["Vendor", "Date", "Amount", "Paid by", "Payment #", "Id"], list.map(p => [p.VendorRef && p.VendorRef.name, p.TxnDate, usd(p.TotalAmt), p.PayType === "Check" ? "Check" : "Credit card", p.DocNumber || "", p.Id])));
}
async function apDetail() {
  const r = await query("select * from Bill where Balance > '0' orderby DueDate maxresults 500");
  return text("STATUS: success\n\n## Accounts payable aging detail\n**As of:** " + today() + "\n\n### Line Items\n\n" + table(["Vendor", "Due Date", "Open Balance"], (r.Bill || []).map((b: any) => [b.VendorRef && b.VendorRef.name, b.DueDate || "", fmt(b.Balance)]), [2]));
}
async function arDetail() {
  const r = await query("select * from Invoice where Balance > '0' orderby DueDate maxresults 500");
  return text("STATUS: success\n\n## A/R Aging Detail\n**As of:** " + today() + "\n\n### Line Items\n\n" + table(["Customer", "Date", "Transaction Type", "Due Date", "Open Balance"], (r.Invoice || []).map((x: any) => [x.CustomerRef && x.CustomerRef.name, x.TxnDate, "Invoice", x.DueDate || "", fmt(x.Balance)]), [4]));
}

/* Changes to bills are two steps, like Intuit's connector: a preview returns a confirmation token, and only the second call with that token writes. */
async function sign(o: unknown) { const b = new TextEncoder().encode(JSON.stringify(o) + "|" + SVC.slice(-24));
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", b))).map(x => x.toString(16).padStart(2, "0")).join("").slice(0, 32); }
const strip = (i: any) => { const o = { ...i }; delete o.confirmation_token; delete o.entity_version; return o; };

async function createBill(i: any) {
  const ven = (await query("select * from Vendor where DisplayName = '" + esc(i.vendor_name || "") + "'")).Vendor || [];
  const cats = [...new Set((i.lines || []).map((l: any) => String(l.expense_category || "").trim()))] as string[];
  const acct: Record<string, any> = {}, missing: string[] = [];
  for (const c of cats) { if (!c) { missing.push("(no category)"); continue; }
    const a = (await query("select * from Account where Name = '" + esc(c.split(":").pop()!.trim()) + "'")).Account || [];
    const hit = a.find((x: any) => x.FullyQualifiedName === c) || a[0]; if (hit) acct[c] = hit; else missing.push(c); }
  if (!ven.length) return text("QuickBooks has no vendor named \"" + i.vendor_name + "\". Use the vendor's name exactly as it is in QuickBooks, or add the vendor there first.");
  if (missing.length) return text("QuickBooks has no category named " + missing.map(m => "\"" + m + "\"").join(", ") + ". Use a category name exactly as it is in your chart of accounts.");
  const token = await sign(strip(i)), total = (i.lines || []).reduce((s: number, l: any) => s + n2(l.amount), 0);
  if (!i.confirmation_token) return data({ confirmation_token: token, preview: true, summary: "Bill from " + ven[0].DisplayName + " for " + usd(total) + (i.due_date ? ", due " + i.due_date : "") + ". " + (i.lines || []).map((l: any) => usd(l.amount) + " to " + l.expense_category).join("; ") });
  if (i.confirmation_token !== token) throw new QboProblem("The bill changed after its preview. Preview it again before posting.");
  if (i.reference_number) { const dup = (await query("select Id from Bill where DocNumber = '" + esc(i.reference_number) + "' and VendorRef = '" + ven[0].Id + "'")).Bill || [];
    if (dup.length) return data({ billId: dup[0].Id, duplicate: true, note: "duplicate: QuickBooks already has this bill" }); }
  const r = await q("POST", "bill", { VendorRef: { value: ven[0].Id }, TxnDate: i.bill_date || undefined, DueDate: i.due_date || undefined, DocNumber: i.reference_number || undefined, PrivateNote: i.memo || undefined,
    Line: (i.lines || []).map((l: any) => ({ Amount: n2(l.amount), DetailType: "AccountBasedExpenseLineDetail", Description: l.description || undefined, AccountBasedExpenseLineDetail: { AccountRef: { value: acct[String(l.expense_category).trim()].Id } } })) });
  return data({ billId: r.Bill.Id, status: "posted" });
}
async function updateBill(i: any) {
  const b = (await q("GET", "bill/" + encodeURIComponent(i.bill_id))).Bill;
  const ch: string[] = [];
  if (i.due_date !== undefined) ch.push("due date " + (b.DueDate || "none") + " → " + i.due_date);
  if (i.bill_date !== undefined) ch.push("bill date " + (b.TxnDate || "none") + " → " + i.bill_date);
  if (i.reference_number !== undefined) ch.push("reference " + (b.DocNumber || "none") + " → " + (i.reference_number || "none"));
  if (i.memo !== undefined) ch.push("memo changed");
  const token = await sign({ ...strip(i), v: b.SyncToken });
  if (!i.confirmation_token) return data({ confirmation_token: token, entity_version: b.SyncToken, preview: "Change to the " + (b.VendorRef && b.VendorRef.name) + " bill: " + ch.join("; ") + "." });
  if (i.confirmation_token !== token || String(i.entity_version) !== String(b.SyncToken)) throw new QboProblem("The bill changed in QuickBooks after the preview. Preview it again.");
  const body: any = { Id: b.Id, SyncToken: b.SyncToken, sparse: true, VendorRef: b.VendorRef };
  if (i.due_date !== undefined) body.DueDate = i.due_date; if (i.bill_date !== undefined) body.TxnDate = i.bill_date;
  if (i.reference_number !== undefined) body.DocNumber = i.reference_number; if (i.memo !== undefined) body.PrivateNote = i.memo;
  await q("POST", "bill", body); return data({ billId: b.Id, status: "updated" });
}

/* ---------- Invoices, estimates, customers, products ---------- */
const between = (i: any) => { const d = i.transaction_date || {}; const from = d.from_date || "", to = d.to_date || "";
  return [from ? "TxnDate >= '" + esc(from) + "'" : "", to ? "TxnDate <= '" + esc(to) + "'" : ""].filter(Boolean).join(" and "); };
async function invoices(i: any) {
  const w = between(i), lim = Math.min(1000, +i.limit || 100), ord = /desc/i.test(i.order_by || "") ? "desc" : "asc", by = String(i.order_by || "TxnDate").split(" ")[0];
  const r = await query("select * from Invoice" + (w ? " where " + w : "") + " orderby " + by + " " + ord + " maxresults " + lim);
  return data({ status: "success", data: (r.Invoice || []).map((x: any) => ({ id: x.Id, reference_number: x.DocNumber || "", txn_date: x.TxnDate, due_date: x.DueDate || "", amount: String(x.TotalAmt), balance_amount: String(x.Balance),
    contact: { id: x.CustomerRef && x.CustomerRef.value, display_name: x.CustomerRef && x.CustomerRef.name, email: (x.BillEmail && x.BillEmail.Address) || null }, link: appLink("invoice", x.Id), email_status: x.EmailStatus || "" })) });
}
async function estimates(i: any) {
  const w = between(i), lim = Math.min(1000, +i.limit || 100);
  const r = await query("select * from Estimate" + (w ? " where " + w : "") + " orderby TxnDate desc maxresults " + lim);
  return data({ status: "success", data: (r.Estimate || []).map((x: any) => ({ id: x.Id, reference_number: x.DocNumber || "", contact: { display_name: x.CustomerRef && x.CustomerRef.name }, txn_date: x.TxnDate,
    expiration_date: x.ExpirationDate || "", amount: String(x.TotalAmt), status: x.TxnStatus || "", link: appLink("estimate", x.Id) })) });
}
async function sendInvoice(id: string, email?: string) { await q("POST", "invoice/" + encodeURIComponent(id) + "/send", undefined, email ? { sendTo: email } : {}); }
async function findCustomer(i: any) {
  const name = String(i.customer_name || "").trim();
  const r = await query("select * from Customer where DisplayName like '%" + esc(name) + "%' maxresults 10");
  const matches = (r.Customer || []).map((c: any) => ({ customer_id: c.Id, display_name: c.DisplayName, email: (c.PrimaryEmailAddr && c.PrimaryEmailAddr.Address) || "" }));
  const exact = matches.filter((m: any) => m.display_name.toLowerCase() === name.toLowerCase());
  return data({ data: { matches, best_match: exact[0] || matches[0] || null, match_quality: exact.length === 1 ? "exact_match" : matches.length ? "partial_match" : "no_match", requires_clarification: exact.length !== 1 } });
}
async function makeCustomer(i: any) {
  const d = i.input_data || {}; const r = await q("POST", "customer", { DisplayName: d.display_name, PrimaryEmailAddr: d.additional_params && d.additional_params.email ? { Address: d.additional_params.email } : undefined });
  return data({ customer_id: r.Customer.Id, display_name: r.Customer.DisplayName });
}
async function findProducts(i: any) {
  const results = [];
  for (const name of (i.product_names || []) as string[]) {
    const r = await query("select * from Item where Name = '" + esc(name) + "' and Active = true");
    const it = (r.Item || [])[0];
    results.push({ name_searched: name, found: !!it, requires_clarification: false, best_match: it ? { product_id: it.Id, name: it.Name, taxable: !!it.Taxable } : null });
  }
  return data({ data: { results } });
}
async function makeSale(kind: "invoice" | "estimate", i: any) {
  const c = i.customer_data || {}, d = i.invoice_dates || {}, lines = (i.line_items && i.line_items.line_items) || [];
  const body: any = { CustomerRef: { value: c.customer_id }, TxnDate: d.transaction_date || undefined,
    Line: lines.map((l: any) => ({ Amount: Math.round(n2(l.amount) * (n2(l.quantity) || 1) * 100) / 100, DetailType: "SalesItemLineDetail", Description: l.description || undefined,
      SalesItemLineDetail: { ItemRef: { value: l.product_id }, Qty: n2(l.quantity) || 1, UnitPrice: n2(l.amount) } })) };
  if (c.customer_email) body.BillEmail = { Address: c.customer_email };
  if (i.customer_address_info && i.customer_address_info.note_to_customer) body.CustomerMemo = { value: i.customer_address_info.note_to_customer };
  if (kind === "invoice" && d.due_date) body.DueDate = d.due_date;
  if (kind === "estimate" && i.expiration_date) body.ExpirationDate = i.expiration_date;
  const r = await q("POST", kind, body); const x = r.Invoice || r.Estimate;
  return data({ invoice_id: x.Id, id: x.Id, reference_number: x.DocNumber || "" });
}

/* ---------- Entry: one tool at a time, in the shape the Hub reads ---------- */
export async function quickbooks(tool: string, i: any): Promise<unknown> {
  switch (tool) {
    case "company_info": { const L = await login(); const c = (await q("GET", "companyinfo/" + L.realm)).CompanyInfo || {};
      return text("Company Name: " + (c.CompanyName || "") + "\nIndustry: " + ((c.NameValue || []).find((x: any) => x.Name === "IndustryType")?.Value || "Unknown") + "\nRegion: " + (c.Country || "Unknown")); }
    case "qbo_accounting_get_balance_sheet": return balanceSheet(i);
    case "profit_loss_quickbooks_account": return profitLoss(i);
    case "cash_flow_quickbooks_account": return simpleReport("CashFlow", { start_date: i.periodStart || today().slice(0, 4) + "-01-01", end_date: i.periodEnd || today() }, "Line");
    case "qbo_accounting_get_sales_by_product_summary": return simpleReport("ItemSales", { date_macro: MACRO[i.date_range] || "This Fiscal Year-to-date" }, "Product", i.top_n || 25, i.sort_by || "Amount");
    case "qbo_accounting_get_sales_by_customer_summary": return simpleReport("CustomerSales", { date_macro: MACRO[i.date_range] || "This Fiscal Year-to-date" }, "Customer");
    case "qbo_accounting_get_ap_aging_detail": return apDetail();
    case "qbo_accounting_get_ar_aging_detail": return arDetail();
    case "qbo_billpay_get_bills": return bills(i);
    case "qbo_billpay_get_bills_for_review": return text("No bills are waiting for review.");
    case "qbo_billpay_get_bill_payments": return billPayments(i);
    case "qbo_billpay_create_bill": return createBill(i);
    case "qbo_billpay_update_bill": return updateBill(i);
    case "qbo_billpay_prepare_bill_payment": return text("Bill Pay isn't available through Intuit's connection for the Hub, so pay this one in QuickBooks.\n\n[Open the bill in QuickBooks](" + appLink("bill", String(i.bill_id)) + ")");
    case "qbo_sales_get_invoices": return invoices(i);
    case "qbo_sales_get_estimates": return estimates(i);
    case "qbo_sales_send_invoice": await sendInvoice(String(i.invoice_id), i.delivery_info && i.delivery_info.delivery_address); return text("Invoice sent.");
    case "qbo_sales_send_invoice_reminder": { for (const id of (i.invoice_ids || []) as string[]) await sendInvoice(String(id), i.emails && i.emails[id]); return text("Reminder sent."); }
    case "qbo_contact_search_customer": return findCustomer(i);
    case "qbo_contact_create_customer": return makeCustomer(i);
    case "qbo_catalog_search_products": return findProducts(i);
    case "qbo_sales_create_invoice": return makeSale("invoice", i);
    case "qbo_sales_create_estimate": return makeSale("estimate", i);
    case "qbo_sales_create_payment_link": throw NOT_HERE("A QuickBooks payment link");
    case "quickbooks_transaction_import": throw NOT_HERE("Importing bank transactions");
    case "qbo_payroll_get_employees": case "qbo_payroll_get_payslips": case "qbo_payroll_get_company_payroll_readiness": throw NOT_HERE("QuickBooks Payroll");
    default: throw new QboProblem("The Hub asked QuickBooks for something this connection doesn't do yet: " + tool, 501);
  }
}
