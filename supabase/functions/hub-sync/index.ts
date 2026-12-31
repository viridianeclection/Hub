// Viridian Eclection Hub: keeps orders current with nobody pressing anything.
// Runs every 10 minutes from the database's own schedule, and when someone presses Sync on the Orders page.
// It reads Shopify orders and carrier tracking, reads Faire's order, cancellation and payout emails, and writes the Hub's records.
// It changes nothing in Shopify, Faire or Gmail.

import { googleToken, shopify } from "./signin.ts";
const env = (k: string) => Deno.env.get(k) || "";
const SB_URL = env("SUPABASE_URL"), SB_ANON = env("SUPABASE_ANON_KEY"), SB_SERVICE = env("SUPABASE_SERVICE_ROLE_KEY");
const MAIL_USER = env("GMAIL_USER") || "support@viridianeclection.com";
const TZ = "America/Los_Angeles";
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS" };
class Problem extends Error { constructor(msg: string, public status = 400) { super(msg); } }
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const nowISO = () => new Date().toISOString();
const localDay = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(d);

/* ---------- Hub records ---------- */
const svc = { apikey: SB_SERVICE, Authorization: "Bearer " + SB_SERVICE, "Content-Type": "application/json" };
async function rest(path: string, init: RequestInit = {}): Promise<any> {
  const r = await fetch(SB_URL + "/rest/v1/" + path, { ...init, headers: { ...svc, ...(init.headers || {}) } });
  if (!r.ok) throw new Problem("The Hub's records answered " + r.status + ": " + (await r.text()).slice(0, 200), 502);
  const t = await r.text(); return t ? JSON.parse(t) : null;
}
const rpc = (fn: string, args: unknown) => rest("rpc/" + fn, { method: "POST", body: JSON.stringify(args) });
const docs = async (kind: string): Promise<Map<string, any>> => new Map(Object.entries(await rpc("hub_sync_read", { p_kind: kind })));
const insert = (kind: string, id: string, data: unknown) => rpc("hub_sync_write", { p_kind: kind, p_id: id, p_data: data, p_new: true });
// Merges only the given fields, so an edit someone makes at the same moment is kept.
const patch = (kind: string, id: string, data: unknown) => rpc("hub_sync_write", { p_kind: kind, p_id: id, p_data: data, p_new: false });
const canon = (v: any): string => Array.isArray(v) ? "[" + v.map(canon).join(",") + "]" : v && typeof v === "object" ? "{" + Object.keys(v).sort().map(k => k + ":" + canon(v[k])).join(",") + "}" : JSON.stringify(v ?? null);
const diff = (cur: any, next: any) => Object.fromEntries(Object.entries(next).filter(([k, v]) => canon(cur[k]) !== canon(v)));

/* ---------- Who may run it: the schedule, or someone on the Hub's team list ---------- */
async function allowed(req: Request) {
  const key = req.headers.get("x-hub-key");
  if (key) { if (await rpc("hub_sync_key_ok", { k: key })) return; throw new Problem("Not allowed.", 401); }
  const r = await fetch(SB_URL + "/rest/v1/rpc/hub_whoami", { method: "POST", headers: { Authorization: req.headers.get("Authorization") || "", apikey: SB_ANON, "Content-Type": "application/json" }, body: "{}" });
  const rows = r.ok ? await r.json().catch(() => []) : []; if (!Array.isArray(rows) || !rows.length) throw new Problem("Sign in to the hub first.", 401);
}

/* ---------- Shopify ---------- */
const ORDERS = `query($n:Int!,$after:String){ orders(first:$n, after:$after, sortKey:CREATED_AT, reverse:true){ pageInfo{hasNextPage endCursor} nodes{
  id name createdAt displayFinancialStatus displayFulfillmentStatus cancelledAt sourceName app{name} totalPriceSet{shopMoney{amount}}
  customer{ displayName defaultEmailAddress{emailAddress} defaultPhoneNumber{phoneNumber} } shippingAddress{ city provinceCode } billingAddress{ provinceCode }
  subtotalPriceSet{shopMoney{amount}} totalTaxSet{shopMoney{amount}} totalShippingPriceSet{shopMoney{amount}}
  lineItems(first:50){ nodes{ title quantity product{ id productType } discountedTotalSet{shopMoney{amount}} } }
  fulfillments(first:5){ status displayStatus createdAt inTransitAt deliveredAt estimatedDeliveryAt trackingInfo(first:3){ company number url } } } } }`;
const CHANNELS: Record<string, string> = { faire: "Faire", web: "Online store", pos: "In store", shopify_draft_order: "Payment link", quick_sale: "Quick sale" };
const amt = (m: any) => Number(m?.shopMoney?.amount) || 0;
/* What the carrier says, over every parcel on the order. Delivered only when each one is. */
function shipment(n: any) {
  const f = (n.fulfillments || []).filter((x: any) => x.status === "SUCCESS"); if (!f.length) return null;
  const done = (x: any) => !!x.deliveredAt || x.displayStatus === "DELIVERED";
  const parcels = f.flatMap((x: any) => (x.trackingInfo || []).map((t: any) => ({ carrier: t.company || "", number: t.number || "", url: t.url || "" }))).filter((t: any) => t.number);
  const open = f.find((x: any) => !done(x));
  return { status: f.every(done) ? "DELIVERED" : String(open.displayStatus || "FULFILLED"), shippedAt: f.map((x: any) => x.createdAt).sort()[0], parcels,
    deliveredAt: f.every(done) ? f.map((x: any) => x.deliveredAt || "").sort().pop() || null : null, eta: open?.estimatedDeliveryAt || null };
}
async function syncOrders(canceled: Map<string, string>) {
  const nodes: any[] = []; let after: string | null = null;
  for (let i = 0; i < 10; i++) { const c = (await shopify(ORDERS, { n: 50, after })).orders; nodes.push(...c.nodes); if (!c.pageInfo.hasNextPage) break; after = c.pageInfo.endCursor; }
  const cur = await docs("orders"); let added = 0, updated = 0; const delivered: string[] = [];
  for (const n of nodes) {
    const lines = n.lineItems?.nodes || [], num = String(n.name || "").replace(/^#/, ""), aid = String(n.id).split("/").pop()!, id = "s-" + aid;
    const was = cur.get(id);
    // Once canceled, an order stays canceled: Shopify can't un-cancel, Faire's email ages out of the search window, and a cancel marked in the Hub must stick.
    const gone = n.cancelledAt || (n.sourceName === "faire" && canceled.get(num)) || (was?.canceled ? (was.canceledAt || nowISO()) : null);
    const d: any = { src: "shopify", adminId: aid, number: num, date: n.createdAt, channelKey: n.sourceName || "other", channel: CHANNELS[n.sourceName] || n.app?.name || "Shopify",
      financial: n.displayFinancialStatus || "", fulfillment: n.displayFulfillmentStatus || "", canceled: !!gone, canceledAt: gone, total: amt(n.totalPriceSet),
      customer: n.customer?.displayName || "", city: n.shippingAddress?.city || "", state: n.shippingAddress?.provinceCode || "", billState: n.billingAddress?.provinceCode || "",
      subtotal: amt(n.subtotalPriceSet), tax: amt(n.totalTaxSet), shipping: amt(n.totalShippingPriceSet),
      items: lines.map((l: any) => l.title + (l.quantity > 1 ? " ×" + l.quantity : "")),
      lines: lines.map((l: any) => ({ title: l.title || "", qty: +l.quantity || 1, amt: amt(l.discountedTotalSet), pid: l.product ? String(l.product.id).split("/").pop() : "", ptype: l.product?.productType || "" })),
      qty: lines.filter((l: any) => !/freight|shipping|packing|crating/i.test(l.title || "")).reduce((a: number, l: any) => a + (+l.quantity || 1), 0), ship: shipment(n) };
    if (!was) { await insert("orders", id, { ...d, syncedAt: nowISO() }); added++; }
    else { const p = diff(was, d); if (Object.keys(p).length) { await patch("orders", id, { ...p, syncedAt: nowISO() }); updated++; } }
    if (d.ship?.status === "DELIVERED" && was?.ship?.status !== "DELIVERED") delivered.push(num);
  }
  // Faire orders older than Shopify still shows this app
  const seen = new Set(nodes.map(n => "s-" + String(n.id).split("/").pop()));
  for (const [id, o] of cur) if (!seen.has(id) && o.channelKey === "faire" && !o.canceled && canceled.has(o.number)) { await patch("orders", id, { canceled: true, canceledAt: canceled.get(o.number), syncedAt: nowISO() }); updated++; }
  // An order canceled in Shopify will never be paid out by Faire
  const dead = new Set(nodes.filter(n => n.sourceName === "faire" && n.cancelledAt).map(n => String(n.name).replace(/^#/, "")));
  for (const [id, p] of await docs("payouts")) if (dead.has(p.reference) && !p.date && (p.status || "upcoming") === "upcoming") await patch("payouts", id, { status: "canceled", updatedAt: nowISO() });
  const clients = await syncClients(nodes);
  await patch("meta", "shopifySync", { at: nowISO(), by: null, auto: true, count: nodes.length });
  return { read: nodes.length, added, updated, delivered, clients };
}
/* Direct Shopify buyers become retail clients, as the Orders page has always done */
async function syncClients(nodes: any[]) {
  const agg = new Map<string, any>();
  for (const n of nodes) {
    if (n.sourceName === "faire" || n.cancelledAt || !n.customer || (n.lineItems?.nodes || []).some((l: any) => /freight|shipping|packing/i.test(l.title || ""))) continue;
    const name = String(n.customer.displayName || "").trim(); if (!name || /^walter hinchman$/i.test(name)) continue;
    let email = String(n.customer.defaultEmailAddress?.emailAddress || "").trim(); if (/relay\.faire\.com|codisto\.com/i.test(email)) email = "";
    const k = email ? email.toLowerCase() : "n:" + name.toLowerCase();
    const a = agg.get(k) || { name, email, phone: n.customer.defaultPhoneNumber?.phoneNumber || "", city: n.shippingAddress?.city || "", state: n.shippingAddress?.provinceCode || "", count: 0, total: 0, last: "", chan: CHANNELS[n.sourceName] || "Shopify" };
    a.count++; a.total += amt(n.totalPriceSet); const d = String(n.createdAt).slice(0, 10); if (d > a.last) a.last = d; agg.set(k, a);
  }
  if (!agg.size) return 0;
  const people = [...(await docs("contacts"))]; let added = 0;
  for (const a of agg.values()) {
    const low = a.name.toLowerCase(), total = Math.round(a.total * 100) / 100;
    const hit = (a.email && people.find(([, c]) => c.emailKey === a.email.toLowerCase())) || people.find(([, c]) => c.type === "client" && [c.firstName, c.lastName].filter(Boolean).join(" ").toLowerCase() === low);
    if (hit) { const [id, c] = hit; if (c.type !== "client") continue; const p: any = {};
      if ((c.orderCount || 0) < a.count) p.orderCount = a.count; if ((c.totalSpent || 0) < a.total - 0.005) p.totalSpent = total; if ((c.lastOrderDate || "") < a.last) p.lastOrderDate = a.last;
      if (Object.keys(p).length) await patch("contacts", id, { ...p, updatedAt: nowISO() }); continue; }
    const parts = a.name.split(/\s+/), at = nowISO();
    const rec: any = { firstName: parts[0], lastName: parts.slice(1).join(" "), type: "client", pipeline: "trade", stage: "sold", source: "Shopify", orderCount: a.count, totalSpent: total, lastOrderDate: a.last,
      notes: "Bought through " + a.chan + " (Shopify).", ownerId: null, createdAt: at, updatedAt: at, createdBy: null };
    if (a.email) { rec.email = a.email; rec.emailKey = a.email.toLowerCase(); } if (a.phone) rec.phone = a.phone; if (a.city) rec.city = a.city; if (a.state) rec.state = a.state;
    await insert("contacts", "r-" + low.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""), rec); added++;
  }
  return added;
}

/* ---------- Faire's emails, read only ---------- */
async function gmail(path: string): Promise<any> {
  const tok = await googleToken(MAIL_USER, "https://www.googleapis.com/auth/gmail.modify");
  for (let i = 0; ; i++) { const r = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/" + path, { headers: { Authorization: "Bearer " + tok } });
    if (r.status === 429 && i < 4) { await new Promise(z => setTimeout(z, 700 * 2 ** i)); continue; }
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Problem("Gmail answered " + r.status + ": " + (j.error?.message || ""), 502); return j; }
}
async function mails(q: string, full = false) {
  const ids: string[] = []; let tok = "";
  do { const j = await gmail("messages?maxResults=100&q=" + encodeURIComponent(q) + (tok ? "&pageToken=" + tok : "")); ids.push(...(j.messages || []).map((m: any) => m.id)); tok = j.nextPageToken || ""; } while (tok && ids.length < 500);
  const out: any[] = [];
  for (const id of ids) { const m = await gmail("messages/" + id + (full ? "?format=full" : "?format=metadata&metadataHeaders=Subject"));
    out.push({ subject: (m.payload?.headers || []).find((h: any) => h.name.toLowerCase() === "subject")?.value || "", snippet: String(m.snippet || "").replace(/&#39;/g, "'").replace(/&amp;/g, "&"), date: new Date(+m.internalDate), text: full ? bodyText(m.payload) : "" }); }
  return out;
}
export function bodyText(p: any): string {
  const find = (x: any, t: string): string => { if (x?.mimeType === t && x.body?.data) { const s = atob(x.body.data.replace(/-/g, "+").replace(/_/g, "/")); return new TextDecoder().decode(Uint8Array.from(s, c => c.charCodeAt(0))); } for (const c of x?.parts || []) { const r = find(c, t); if (r) return r; } return ""; };
  const h = find(p, "text/html") || find(p, "text/plain");
  return h.replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, "\n").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&#x27;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/[ \t\u00a0]+/g, " ").replace(/\s*\n\s*/g, "\n");
}
const money = (s: string) => Number(s.replace(/,/g, ""));
const cents = (n: number) => Math.round(n * 100) / 100;
/* One line per order in a payout email: #ORDER, customer, amount */
export const payoutLines = (t: string) => [...t.matchAll(/#([A-Z0-9]{8,12})\n([^\n]+)\n\$([\d,]+\.\d\d)/g)].map(m => ({ ref: m[1], retailer: m[2].trim(), amount: money(m[3]) }));
async function syncFaire(days: number) {
  const from = "from:faire.com newer_than:" + days + "d ";
  const [news, gone, paid] = await Promise.all([mails(from + 'subject:"New wholesale order"'), mails(from + 'subject:cancellation -subject:review'), mails(from + "subject:payout subject:deposited", true)]);
  const cur = await docs("payouts"), by = new Map([...cur].map(([id, d]) => [String(d.reference || "").replace(/^#/, ""), { id, d }]));
  const canceled = new Map<string, string>(); let added = 0, updated = 0;
  const change = async (ref: string, p: any) => { const x = by.get(ref)!; const c = diff(x.d, p); if (!Object.keys(c).length) return; await patch("payouts", x.id, { ...c, updatedAt: nowISO() }); Object.assign(x.d, c); updated++; };
  const add = async (d: any) => { const id = "fp-" + d.reference, at = nowISO(); await insert("payouts", id, { ...d, createdAt: at, updatedAt: at, createdBy: null }); by.set(d.reference, { id, d }); added++; };
  for (const m of news) {
    const s = /order from (.+?) \(#?([A-Z0-9]{6,})\)/.exec(m.subject); if (!s) continue;
    const t = /\$([\d,]+\.\d\d) order/.exec(m.snippet), total = t ? money(t[1]) : null, x = by.get(s[2])?.d;
    if (!x) { await add({ reference: s[2], retailer: s[1].trim(), orderTotal: total, orderDate: localDay(m.date), amount: 0, status: "upcoming", importedFrom: "Faire order email" }); continue; }
    const p: any = {}; if (!x.orderTotal && total) p.orderTotal = total; if (!x.retailer) p.retailer = s[1].trim(); if (!x.orderDate) p.orderDate = localDay(m.date); await change(s[2], p);
  }
  // "Confirmed cancellation for Order X", "Order X cancellation confirmed", and Faire's follow-up when a retailer's request went through unanswered
  // ("Update regarding order X cancellation request"). "Review the cancellation request" is only a request, so it's left out.
  for (const m of gone) { const s = /Confirmed cancell?ation for Order #?([A-Z0-9]{6,})|Order #?([A-Z0-9]{6,}) cancell?ation confirmed|Update regarding order #?([A-Z0-9]{6,}) cancell?ation request/i.exec(m.subject); if (!s) continue;
    const ref = (s[1] || s[2] || s[3]).toUpperCase(); canceled.set(ref, m.date.toISOString());
    const x = by.get(ref)?.d; if (x && !x.date && x.status !== "reconciled") await change(ref, { status: "canceled" }); }
  for (const m of paid) {
    const dm = /Deposit Date:\s*([A-Za-z]+ \d{1,2}, \d{4})/.exec(m.text), date = dm ? new Date(dm[1] + " 12:00 UTC").toISOString().slice(0, 10) : localDay(m.date);
    for (const l of payoutLines(m.text)) { const x = by.get(l.ref)?.d;
      if (!x) { await add({ reference: l.ref, retailer: l.retailer, amount: l.amount, date, status: "pending", importedFrom: "Faire payout email" }); continue; }
      if (x.date && +x.amount) continue; // already filed, perhaps corrected by hand; an amount with no deposit date was only an estimate
      const p: any = { amount: l.amount, date }; if (!x.status || x.status === "upcoming") p.status = "pending"; if (!x.retailer) p.retailer = l.retailer; if (x.orderTotal) p.totalCommission = cents(x.orderTotal - l.amount);
      await change(l.ref, p); }
  }
  return { canceled, summary: { orders: news.length, canceled: gone.length, payouts: paid.length, added, updated } };
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    await allowed(req); const body = await req.json().catch(() => ({}));
    const days = Math.min(365, Math.max(7, +(body?.input?.days ?? body?.days) || 30)); const out: any = { at: nowISO() }; let canceled = new Map<string, string>();
    // Each half stands alone, so a Gmail hiccup never stops the Shopify orders.
    try { const f = await syncFaire(days); canceled = f.canceled; out.faire = f.summary; } catch (e) { out.faire = { error: String((e as Error).message) }; }
    try { out.shopify = await syncOrders(canceled); } catch (e) { out.shopify = { error: String((e as Error).message) }; }
    await patch("meta", "orderSync", out);
    return json({ ok: true, result: out });
  } catch (e) { return json({ ok: false, error: String((e as Error).message || e) }, e instanceof Problem ? e.status : 500); }
});
