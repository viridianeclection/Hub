// Viridian Eclection Hub: website numbers from Google Search Console and Google Analytics, read only.
// Uses the same Google service account secret as the connect function.
// Optional secret GA4_PROPERTY_ID; otherwise the Analytics property is found by the shop's address.

import { googleToken } from "./signin.ts";
const env = (k: string) => Deno.env.get(k) || "";
const SB_URL = env("SUPABASE_URL"), SB_ANON = env("SUPABASE_ANON_KEY");
const DOMAIN = "viridianeclection.com";
const MAIL_USER = env("GMAIL_USER") || "support@" + DOMAIN;
const TZ = "America/Los_Angeles";
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS" };
class Problem extends Error { constructor(msg: string, public status = 400) { super(msg); } }
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });

/* The few records the Hub's schedule may touch */
const SVC = env("SUPABASE_SERVICE_ROLE_KEY");
async function rpc(fn: string, args: unknown): Promise<any> {
  const r = await fetch(SB_URL + "/rest/v1/rpc/" + fn, { method: "POST", headers: { apikey: SVC, Authorization: "Bearer " + SVC, "Content-Type": "application/json" }, body: JSON.stringify(args) });
  if (!r.ok) throw new Problem("The Hub's records answered " + r.status + ".", 502); const t = await r.text(); return t ? JSON.parse(t) : null;
}
/* Only the Hub's own schedule, or people on the hub's team list */
async function member(req: Request): Promise<boolean> {
  const key = req.headers.get("x-hub-key");
  if (key) { if (await rpc("hub_sync_key_ok", { k: key })) return true; throw new Problem("Not allowed.", 401); }
  const r = await fetch(SB_URL + "/rest/v1/rpc/hub_whoami", { method: "POST", headers: { Authorization: req.headers.get("Authorization") || "", apikey: SB_ANON, "Content-Type": "application/json" }, body: "{}" });
  const rows = r.ok ? await r.json().catch(() => []) : [];
  if (!Array.isArray(rows) || !rows.length) throw new Problem("Sign in to the hub first.", 401);
  return false;
}

async function g(scope: string, url: string, body?: unknown): Promise<any> {
  const r = await fetch(url, { method: body ? "POST" : "GET", headers: { Authorization: "Bearer " + await googleToken(MAIL_USER, scope), "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Problem((j.error && j.error.message) || "Google answered " + r.status, 502); return j;
}

const SC_SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
const GA_SCOPE = "https://www.googleapis.com/auth/analytics.readonly";
const day = (d: string, n: number) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const setupNeeded = (m: string) => /unauthorized|not authorized|hasn't been added|has not been used|is disabled|insufficient|permission/i.test(m);
async function searchConsole(days: number) {
  const sc = (path: string, body?: unknown) => g(SC_SCOPE, "https://www.googleapis.com/webmasters/v3/" + path, body);
  const sites = ((await sc("sites")) as any).siteEntry || [];
  const own = sites.filter((s: any) => s.permissionLevel !== "siteUnverifiedUser" && String(s.siteUrl).includes(DOMAIN));
  const site = (own.find((s: any) => s.siteUrl === "sc-domain:" + DOMAIN) || own[0])?.siteUrl;
  if (!site) throw new Problem("No Search Console permission for " + DOMAIN + " on " + MAIL_USER + ".", 503);
  const q = async (startDate: string, endDate: string, dimensions: string[], rowLimit = 1000) =>
    ((await sc("sites/" + encodeURIComponent(site) + "/searchAnalytics/query", { startDate, endDate, dimensions, rowLimit })) as any).rows || [];
  // Google finishes counting a day two or three days later, so the span ends on the last finished day.
  const now = new Date().toISOString().slice(0, 10);
  const daily = await q(day(now, -(2 * days + 6)), now, ["date"]);
  if (!daily.length) return { site, days, empty: true };
  const to = daily.map((r: any) => r.keys[0]).sort().pop() as string;
  const from = day(to, -(days - 1)), pTo = day(from, -1), pFrom = day(pTo, -(days - 1));
  const by = new Map(daily.map((r: any) => [r.keys[0], r]));
  const span = (a: string) => Array.from({ length: days }, (_, i) => { const d = day(a, i), r: any = by.get(d); return { d, clicks: r?.clicks || 0, impressions: r?.impressions || 0, ctr: r ? r.ctr : null, position: r ? r.position : null }; });
  const [t, pt, qs, pqs, pages, wide, pPages, devices] = await Promise.all([q(from, to, []), q(pFrom, pTo, []), q(from, to, ["query"], 25), q(pFrom, pTo, ["query"], 1000), q(from, to, ["page"], 10),
    q(from, to, ["query"], 400), q(pFrom, pTo, ["page"], 1000), q(from, to, ["device"])]);
  const pagesAll = await q(from, to, ["page"], 100);
  // The newest days, which Google is still counting, and the latest 24 hours it has. Shown apart from the finished span; if Google won't give them, the rest still loads.
  const early = async (startDate: string, dimensions: string[], dataState: string) =>
    ((await sc("sites/" + encodeURIComponent(site) + "/searchAnalytics/query", { startDate, endDate: now, dimensions, dataState, rowLimit: 200 }).catch(() => ({}))) as any).rows || [];
  const [newest, hours] = await Promise.all([early(day(to, 1), ["date"], "all"), early(day(now, -3), ["hour"], "hourly_all")]);
  const fresh = newest.filter((r: any) => r.keys[0] > to).map((r: any) => ({ d: r.keys[0], c: r.clicks, i: r.impressions })).sort((a: any, b: any) => a.d < b.d ? -1 : 1);
  const lastHour = Math.max(0, ...hours.map((r: any) => Date.parse(r.keys[0]) || 0));
  const recent = hours.filter((r: any) => Date.parse(r.keys[0]) > lastHour - 24 * 36e5);
  const last24 = lastHour ? { c: recent.reduce((n: number, r: any) => n + r.clicks, 0), i: recent.reduce((n: number, r: any) => n + r.impressions, 0), to: new Date(lastHour + 36e5).toISOString() } : null;
  const tot = (r: any) => r ? { clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position } : { clicks: 0, impressions: 0, ctr: null, position: null };
  const was = new Map(pqs.map((r: any) => [r.keys[0], r.position])), wasClicks = new Map(pqs.map((r: any) => [r.keys[0], r.clicks])), pageWas = new Map(pPages.map((r: any) => [r.keys[0], r.clicks]));
  const r1 = (n: number) => Math.round(n * 10) / 10;
  // Every search Google named, with last span's clicks and place, so the page can find openings: near page one, seen but not clicked, rising and falling.
  const terms = wide.map((r: any) => ({ q: r.keys[0], c: r.clicks, i: r.impressions, p: r1(r.position), pc: wasClicks.get(r.keys[0]) ?? null, pp: was.has(r.keys[0]) ? r1(was.get(r.keys[0]) as number) : null }));
  const pageStats = pagesAll.map((r: any) => ({ url: r.keys[0], c: r.clicks, i: r.impressions, p: r1(r.position), pc: pageWas.get(r.keys[0]) ?? null }));
  return { site, days, from, to, fresh, last24, total: tot(t[0]), prev: tot(pt[0]), series: span(from), before: span(pFrom),
    queries: qs.map((r: any) => ({ q: r.keys[0], clicks: r.clicks, impressions: r.impressions, position: r.position, was: was.get(r.keys[0]) ?? null })),
    pages: pages.map((r: any) => ({ url: r.keys[0], clicks: r.clicks, impressions: r.impressions, position: r.position })),
    terms, pageStats, devices: devices.map((r: any) => ({ k: r.keys[0], c: r.clicks, i: r.impressions, p: r1(r.position) })) };
}
let gaProp = "";
async function gaProperty(): Promise<string> {
  const set = env("GA4_PROPERTY_ID").replace(/\D/g, ""); if (set) return "properties/" + set;
  if (gaProp) return gaProp;
  const ad = (p: string) => g(GA_SCOPE, "https://analyticsadmin.googleapis.com/v1beta/" + p);
  const props: string[] = []; let tok = "";
  do { const j = await ad("accountSummaries?pageSize=200" + (tok ? "&pageToken=" + tok : "")); for (const a of j.accountSummaries || []) for (const p of a.propertySummaries || []) props.push(p.property); tok = j.nextPageToken || ""; } while (tok);
  // More than one property can name the shop's address; the one with the most visits lately is the one in use.
  const hits: string[] = [];
  for (const p of props) { const s = await ad(p + "/dataStreams").catch(() => ({})); if ((s.dataStreams || []).some((x: any) => String(x.webStreamData?.defaultUri || "").includes(DOMAIN))) hits.push(p); }
  if (!hits.length) throw new Problem("No Google Analytics permission for " + DOMAIN + " on " + MAIL_USER + ".", 503);
  let best = hits[0], most = -1;
  if (hits.length > 1) for (const p of hits) { const r: any = await gaRun(p, [{ dateRanges: [{ startDate: "28daysAgo", endDate: "yesterday" }], metrics: [{ name: "sessions" }] }]).catch(() => null);
    const n = +(r?.[0]?.rows?.[0]?.metricValues?.[0]?.value || 0); if (r && n > most) { most = n; best = p; } }
  return gaProp = best;
}
/* ---------- Who counts as a visitor ----------
   The shop sells to the United States only, so visits from elsewhere (Singapore's bots above all) are left out.
   Inside the United States, bots arrive in batches that look alike: the same month, city, system and browser, dozens of visits, and next to nobody stays.
   Google calls a visit "engaged" when it lasts over 10 seconds, opens a second page, or does something. A batch is left out whole when
     20 or more visits have under 10% engaged, or average under 2 seconds on the site; or 10 or more visits have nobody engaged at all;
     or the computer is a Linux desktop or won't name itself, which for this shop means servers in data centers, not shoppers.
   A real person who looks and leaves is still counted, because others like them do stay. Judging by calendar month keeps 7, 28 and 90 days in agreement. */
type F = Record<string, unknown>;
const is = (fieldName: string, value: string): F => ({ filter: { fieldName, stringFilter: { value, caseSensitive: true } } });
const all = (...expressions: F[]): F => ({ andGroup: { expressions } });
const US = is("country", "United States");
const BATCH = ["yearMonth", "city", "operatingSystem", "browser"], SERVERS = ["Linux", "(not set)"];
export const isBot = (r: { sessions: number; engaged: number; seconds: number }) => (r.sessions >= 20 && (r.engaged / r.sessions < 0.1 || r.seconds / r.sessions < 2)) || (r.sessions >= 10 && r.engaged === 0);
// In August and September 2026 a wave of bots faked staying on the page and can't be told apart, so nothing is compared with days before this.
const CLEAN_FROM = "2026-10-01";
const M = (...n: string[]) => n.map(name => ({ name })), D = M;
const ga = async (prop: string, requests: F[]) => (await g(GA_SCOPE, "https://analyticsdata.googleapis.com/v1beta/" + prop + ":batchRunReports", { requests })).reports || [];
const gaRun = (prop: string, requests: F[]) => ga(prop, requests.map(q => ({ ...q, dimensionFilter: US })));
const val = (r: any, i = 0) => +(r?.metricValues?.[i]?.value || 0);
async function visitors(prop: string, days: number) {
  const first = new Date(Date.now() - 2 * days * 864e5).toISOString().slice(0, 8) + "01";
  const notServer: F = { notExpression: { filter: { fieldName: "operatingSystem", inListFilter: { values: SERVERS } } } }, base = all(US, notServer);
  const [b] = await ga(prop, [{ dateRanges: [{ startDate: first, endDate: "today" }], dimensions: D(...BATCH), metrics: M("sessions", "engagedSessions", "userEngagementDuration"), orderBys: [{ metric: { metricName: "sessions" }, desc: true }], limit: "5000", dimensionFilter: base }]);
  const rows = (b?.rows || []).map((r: any) => ({ k: r.dimensionValues.map((v: any) => v.value) as string[], sessions: val(r), engaged: val(r, 1), seconds: val(r, 2) }));
  const bots = rows.filter(isBot).slice(0, 400);
  const people = bots.length ? all(US, notServer, { notExpression: { orGroup: { expressions: bots.map((x: any) => all(...BATCH.map((d, i) => is(d, x.k[i])))) } } }) : base;
  return { people, bots };
}
async function analytics(days: number) {
  const prop = await gaProperty(), { people, bots } = await visitors(prop, days);
  // The span runs through today, so every refresh picks up new visits; the comparison is the same number of days just before it.
  const cur = { startDate: days - 1 + "daysAgo", endDate: "today", name: "now" }, prev = { startDate: 2 * days - 1 + "daysAgo", endDate: days + "daysAgo", name: "before" };
  const top = (dim: string, limit: number) => ({ dateRanges: [cur], dimensions: D(dim), metrics: M("sessions"), orderBys: [{ metric: { metricName: "sessions" }, desc: true }], limit: String(limit), dimensionFilter: people });
  const keys = ["sessions", "activeUsers", "engagementRate"], steps = ["view_item", "add_to_cart", "begin_checkout", "purchase"];
  // Steps are counted as visits that did it at least once, so a rate can never be inflated by one visit doing it five times.
  const [[t, daily, channels, landing, cities], [step, now, raw]] = await Promise.all([ga(prop, [
    { dateRanges: [cur, prev], metrics: M(...keys), dimensionFilter: people },
    { dateRanges: [{ startDate: 2 * days - 1 + "daysAgo", endDate: "today" }], dimensions: D("date"), metrics: M("sessions"), orderBys: [{ dimension: { dimensionName: "date" } }], limit: "400", dimensionFilter: people },
    top("sessionDefaultChannelGroup", 8), top("landingPage", 10), top("city", 8)]), ga(prop, [
    { dateRanges: [cur, prev], dimensions: D("eventName"), metrics: M("sessions"), dimensionFilter: all(people, { filter: { fieldName: "eventName", inListFilter: { values: steps } } }) },
    { dateRanges: [{ startDate: "today", endDate: "today" }], metrics: M("sessions", "activeUsers"), dimensionFilter: people },
    { dateRanges: [cur], dimensions: D("country"), metrics: M("sessions"), limit: "300" }])]);
  // Where visits come from in detail, which devices, how each first page holds people, and which pieces get looked at but not added.
  const quality = (dims: string[], limit: number) => ({ dateRanges: [cur], dimensions: D(...dims), metrics: M("sessions", "engagementRate", "ecommercePurchases", "purchaseRevenue"), orderBys: [{ metric: { metricName: "sessions" }, desc: true }], limit: String(limit), dimensionFilter: people });
  const [refs, devs, lands] = await ga(prop, [quality(["sessionSource", "sessionMedium"], 25), quality(["deviceCategory"], 5), quality(["landingPage"], 40)]);
  const [items] = await ga(prop, [{ dateRanges: [cur], dimensions: D("itemName"), metrics: M("itemsViewed", "itemsAddedToCart", "itemsPurchased"), orderBys: [{ metric: { metricName: "itemsViewed" }, desc: true }], limit: "60", dimensionFilter: people }]).catch(() => [null]);
  const q4 = (r: any) => (r?.rows || []).map((x: any) => ({ k: x.dimensionValues.map((v: any) => v.value).join(" / "), n: val(x), er: Math.round(val(x, 1) * 1000) / 1000, buys: val(x, 2), rev: Math.round(val(x, 3) * 100) / 100 }));
  const named = (r: any, name: string) => (r?.rows || []).filter((x: any) => x.dimensionValues?.some((v: any) => v.value === name));
  const did = (name: string, ev: string) => val(named(step, name).find((x: any) => x.dimensionValues[0].value === ev));
  const totals = (name: string) => { const r = named(t, name)[0]; return { ...Object.fromEntries(keys.map((k, i) => [k, val(r, i)])), viewed: did(name, "view_item"), addToCarts: did(name, "add_to_cart"), checkouts: did(name, "begin_checkout"), gaPurchases: did(name, "purchase") } as any; };
  const rows = (r: any) => (r?.rows || []).map((x: any) => ({ k: x.dimensionValues[0].value, n: val(x) }));
  // "Today" follows the property's own time zone.
  const tz = t?.metadata?.timeZone || TZ, local = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(d), to = local(new Date());
  const by = new Map(rows(daily).map((r: any) => [r.k.replace(/(\d{4})(\d\d)(\d\d)/, "$1-$2-$3"), r.n]));
  const span = (a: string) => Array.from({ length: days }, (_, i) => ({ d: day(a, i), sessions: by.get(day(a, i)) || 0 }));
  const from = day(to, -(days - 1)), pFrom = day(from, -days);
  // Sales come from the Hub's own Shopify orders, which miss nothing; Google misses buyers who block tracking.
  const sales = Object.values(await rpc("hub_sync_read", { p_kind: "orders" })).filter((o: any) => o.channelKey === "web" && !o.canceled && !/^walter hinchman$/i.test(o.customer || "")).map((o: any) => ({ d: local(new Date(o.date)), total: +o.total || 0 }));
  const sold = (a: string, b: string) => { const x = sales.filter((o: any) => o.d >= a && o.d <= b); return { orders: x.length, revenue: x.reduce((s: number, o: any) => s + o.total, 0) }; };
  const everyone = rows(raw), us = everyone.find((x: any) => x.k === "United States")?.n || 0, whole = everyone.reduce((a: number, x: any) => a + x.n, 0), total = { ...totals("now"), ...sold(from, to) };
  return { property: prop, days, from, to, total, prev: pFrom >= CLEAN_FROM ? { ...totals("before"), ...sold(pFrom, day(from, -1)) } : null, series: span(from), before: pFrom >= CLEAN_FROM ? span(pFrom) : [], channels: rows(channels), landing: rows(landing), cities: rows(cities),
    sources: q4(refs), devices: q4(devs), landings: q4(lands),
    items: items ? (items.rows || []).map((x: any) => ({ k: x.dimensionValues[0].value, viewed: val(x), added: val(x, 1), bought: val(x, 2) })) : null,
    today: { sessions: val(now?.rows?.[0]), people: val(now?.rows?.[0], 1), ...sold(to, to) },
    left: { all: whole, abroad: whole - us, bots: Math.max(0, us - total.sessions), batches: bots.length }, batches: bots.slice(0, 40).map((b: any) => ({ month: b.k[0], city: b.k[1], system: b.k[2], browser: b.k[3], visits: b.sessions, seconds: Math.round(b.seconds / b.sessions * 10) / 10 })) };
}
Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const scheduled = await member(req), { input } = await req.json().catch(() => ({}));
    // Each half stands alone, so one can show while the other is still being connected.
    const part = (p: Promise<unknown>) => p.then(data => ({ ok: true, data }), e => ({ ok: false, setup: setupNeeded(String(e.message)), error: String(e.message) }));
    const overview = async (days: number) => { const [search, visits] = await Promise.all([part(searchConsole(days)), part(analytics(days))]); return { search, visits, at: new Date().toISOString() }; };
    // The schedule saves all three spans, so the page opens with fresh numbers for everyone. A failed read never replaces a good one.
    if (scheduled) { const done: any = {}; for (const days of [28, 7, 90]) { const o = await overview(days); done[days] = o.search.ok && o.visits.ok ? "saved" : (o.search as any).error || (o.visits as any).error;
      if (done[days] === "saved") await rpc("hub_sync_write", { p_kind: "meta", p_id: "analytics-" + days, p_data: o, p_new: false }); } return json({ ok: true, result: done }); }
    return json({ ok: true, result: await overview([7, 28, 90].includes(+input?.days) ? +input.days : 28) });
  } catch (e) { return json({ ok: false, error: String((e as Error).message || e) }, e instanceof Problem ? e.status : 500); }
});
