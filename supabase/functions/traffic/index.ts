// Viridian Eclection Hub: website numbers from Google Search Console and Google Analytics, read only.
// Uses the same Google service account secret as the connect function.
// Optional secret GA4_PROPERTY_ID; otherwise the Analytics property is found by the shop's address.

const env = (k: string) => Deno.env.get(k) || "";
const SB_URL = env("SUPABASE_URL"), SB_ANON = env("SUPABASE_ANON_KEY");
const DOMAIN = "viridianeclection.com";
const MAIL_USER = env("GMAIL_USER") || "support@" + DOMAIN;
const TZ = "America/Los_Angeles";
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS" };
class Problem extends Error { constructor(msg: string, public status = 400) { super(msg); } }
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });

/* Only people on the hub's team list */
async function member(req: Request) {
  const r = await fetch(SB_URL + "/rest/v1/rpc/hub_whoami", { method: "POST", headers: { Authorization: req.headers.get("Authorization") || "", apikey: SB_ANON, "Content-Type": "application/json" }, body: "{}" });
  const rows = r.ok ? await r.json().catch(() => []) : [];
  if (!Array.isArray(rows) || !rows.length) throw new Problem("Sign in to the hub first.", 401);
}

const b64url = (b: ArrayBuffer | string) => { let s = ""; for (const x of typeof b === "string" ? new TextEncoder().encode(b) : new Uint8Array(b)) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
const tokens = new Map<string, { t: string; exp: number }>();
async function googleToken(scope: string): Promise<string> {
  const c = tokens.get(scope); if (c && c.exp > Date.now() + 60e3) return c.t;
  const raw = env("GOOGLE_SA_KEY"); if (!raw) throw new Problem("The Google service account hasn't been added to Supabase.", 503);
  const sa = JSON.parse(raw), now = Math.floor(Date.now() / 1000), aud = "https://oauth2.googleapis.com/token";
  const body = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" })) + "." + b64url(JSON.stringify({ iss: sa.client_email, sub: MAIL_USER, scope, aud, iat: now, exp: now + 3600 }));
  const der = Uint8Array.from(atob(String(sa.private_key).replace(/-----[^-]+-----/g, "").replace(/\s+/g, "")), ch => ch.charCodeAt(0));
  const k = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", k, new TextEncoder().encode(body));
  const r = await fetch(aud, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: body + "." + b64url(sig) }) });
  const j = await r.json(); if (!r.ok) throw new Problem("Google refused the hub for " + MAIL_USER + ": " + (j.error_description || j.error || r.status), 502);
  tokens.set(scope, { t: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 }); return j.access_token;
}
async function g(scope: string, url: string, body?: unknown): Promise<any> {
  const r = await fetch(url, { method: body ? "POST" : "GET", headers: { Authorization: "Bearer " + await googleToken(scope), "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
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
  const [t, pt, qs, pqs, pages] = await Promise.all([q(from, to, []), q(pFrom, pTo, []), q(from, to, ["query"], 25), q(pFrom, pTo, ["query"], 1000), q(from, to, ["page"], 10)]);
  const tot = (r: any) => r ? { clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position } : { clicks: 0, impressions: 0, ctr: null, position: null };
  const was = new Map(pqs.map((r: any) => [r.keys[0], r.position]));
  return { site, days, from, to, total: tot(t[0]), prev: tot(pt[0]), series: span(from), before: span(pFrom),
    queries: qs.map((r: any) => ({ q: r.keys[0], clicks: r.clicks, impressions: r.impressions, position: r.position, was: was.get(r.keys[0]) ?? null })),
    pages: pages.map((r: any) => ({ url: r.keys[0], clicks: r.clicks, impressions: r.impressions, position: r.position })) };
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
// The shop sells to the United States only, and bots elsewhere (Singapore above all) swamp the counts.
const US = { filter: { fieldName: "country", stringFilter: { value: "United States" } } };
const gaRun = async (prop: string, requests: Record<string, unknown>[]) => (await g(GA_SCOPE, "https://analyticsdata.googleapis.com/v1beta/" + prop + ":batchRunReports", { requests: requests.map(q => ({ ...q, dimensionFilter: US })) })).reports || [];
async function analytics(days: number) {
  const prop = await gaProperty();
  const cur = { startDate: days + "daysAgo", endDate: "yesterday", name: "now" }, prev = { startDate: 2 * days + "daysAgo", endDate: days + 1 + "daysAgo", name: "before" };
  const M = (...n: string[]) => n.map(name => ({ name })), D = M;
  const top = (dim: string, limit: number) => ({ dateRanges: [cur], dimensions: D(dim), metrics: M("sessions"), orderBys: [{ metric: { metricName: "sessions" }, desc: true }], limit: String(limit) });
  const keys = ["sessions", "activeUsers", "engagementRate", "addToCarts", "checkouts", "ecommercePurchases", "purchaseRevenue"];
  const [t, daily, channels, landing, cities] = await gaRun(prop, [
    { dateRanges: [cur, prev], metrics: M(...keys) },
    { dateRanges: [{ startDate: 2 * days + "daysAgo", endDate: "yesterday" }], dimensions: D("date"), metrics: M("sessions"), orderBys: [{ dimension: { dimensionName: "date" } }], limit: "400" },
    top("sessionDefaultChannelGroup", 8), top("landingPage", 10), top("city", 8)]);
  const totals = (name: string) => { const r = (t?.rows || []).find((x: any) => x.dimensionValues?.some((v: any) => v.value === name)); return Object.fromEntries(keys.map((k, i) => [k, +(r?.metricValues?.[i]?.value || 0)])); };
  const rows = (r: any) => (r?.rows || []).map((x: any) => ({ k: x.dimensionValues[0].value, n: +x.metricValues[0].value }));
  // "Yesterday" follows the property's own time zone.
  const tz = t?.metadata?.timeZone || TZ, to = day(new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date()), -1);
  const by = new Map(rows(daily).map((r: any) => [r.k.replace(/(\d{4})(\d\d)(\d\d)/, "$1-$2-$3"), r.n]));
  const span = (a: string) => Array.from({ length: days }, (_, i) => ({ d: day(a, i), sessions: by.get(day(a, i)) || 0 }));
  const from = day(to, -(days - 1));
  return { property: prop, days, from, to, total: totals("now"), prev: totals("before"), series: span(from), before: span(day(from, -days)), channels: rows(channels), landing: rows(landing), cities: rows(cities) };
}
Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    await member(req); const { input } = await req.json();
    const days = [7, 28, 90].includes(+input?.days) ? +input.days : 28;
    // Each half stands alone, so one can show while the other is still being connected.
    const part = (p: Promise<unknown>) => p.then(data => ({ ok: true, data }), e => ({ ok: false, setup: setupNeeded(String(e.message)), error: String(e.message) }));
    const [search, visits] = await Promise.all([part(searchConsole(days)), part(analytics(days))]);
    return json({ ok: true, result: { search, visits, at: new Date().toISOString() } });
  } catch (e) { return json({ ok: false, error: String((e as Error).message || e) }, e instanceof Problem ? e.status : 500); }
});
