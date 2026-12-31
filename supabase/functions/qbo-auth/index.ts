// Viridian Eclection Hub: connects QuickBooks Online once, then keeps the login for the hub's "connect" function.
// POST (signed-in team member)  -> { url } to open Intuit's sign-in.
// GET from Intuit with ?code&state&realmId -> stores the tokens, then returns to the hub.
// Secrets: QBO_CLIENT_ID, QBO_CLIENT_SECRET. Tokens live in public.hub_qbo, which only the service role can read.

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const SB_SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const DOMAIN = "viridianeclection.com";
const HUB = "https://viridianeclection.github.io/Hub/";
const REDIRECT = SB_URL + "/functions/v1/qbo-auth";
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };

const db = (path: string, init: RequestInit = {}) => fetch(SB_URL + "/rest/v1/" + path, {
  ...init, headers: { apikey: SB_SERVICE, Authorization: "Bearer " + SB_SERVICE, "Content-Type": "application/json", Prefer: "return=representation", ...(init.headers || {}) } });
// Intuit's discovery document names the sign-in and token addresses; fall back to the published ones if it can't be read.
let disco: any = null;
async function endpoints() {
  if (disco) return disco;
  const j = await fetch("https://developer.api.intuit.com/.well-known/openid_configuration", { headers: { Accept: "application/json" } }).then(r => r.json()).catch(() => ({}));
  disco = { auth: j.authorization_endpoint || "https://appcenter.intuit.com/connect/oauth2", token: j.token_endpoint || "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer" };
  return disco;
}
const back = (msg: string) => new Response(null, { status: 302, headers: { Location: HUB + "?qbo=" + encodeURIComponent(msg) + "#fin-overview" } });

async function caller(req: Request) {
  const r = await fetch(SB_URL + "/auth/v1/user", { headers: { Authorization: req.headers.get("Authorization") || "", apikey: SB_ANON } });
  if (!r.ok) return null; const u = await r.json(); const e = String(u.email || "").toLowerCase();
  return e.endsWith("@" + DOMAIN) ? e : null;
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const id = Deno.env.get("QBO_CLIENT_ID"), secret = Deno.env.get("QBO_CLIENT_SECRET");
  try {
    if (req.method === "POST") {
      const me = await caller(req);
      if (!me) return new Response(JSON.stringify({ ok: false, error: "Sign in to the hub first." }), { status: 401, headers: { ...CORS, "Content-Type": "application/json" } });
      if (!id || !secret) return new Response(JSON.stringify({ ok: false, error: "QuickBooks keys haven't been added to Supabase yet." }), { status: 503, headers: { ...CORS, "Content-Type": "application/json" } });
      const state = crypto.randomUUID();
      await db("hub_qbo_state?created_at=lt." + new Date(Date.now() - 3600e3).toISOString(), { method: "DELETE" });
      await db("hub_qbo_state", { method: "POST", body: JSON.stringify({ state, email: me }) });
      const url = (await endpoints()).auth + "?" + new URLSearchParams({ client_id: id, response_type: "code", scope: "com.intuit.quickbooks.accounting", redirect_uri: REDIRECT, state });
      return new Response(JSON.stringify({ ok: true, url }), { headers: { ...CORS, "Content-Type": "application/json" } });
    }
    const q = new URL(req.url).searchParams;
    if (q.get("error")) return back("QuickBooks wasn't connected: " + q.get("error"));
    const code = q.get("code"), state = q.get("state"), realm = q.get("realmId");
    if (!code || !state) return new Response(null, { status: 302, headers: { Location: HUB } }); // launch, connect or disconnect links from Intuit
    const st = await (await db("hub_qbo_state?state=eq." + encodeURIComponent(state) + "&select=email,created_at")).json();
    await db("hub_qbo_state?state=eq." + encodeURIComponent(state), { method: "DELETE" });
    if (!Array.isArray(st) || !st.length || Date.now() - new Date(st[0].created_at).getTime() > 15 * 60e3) return back("That sign-in link expired. Start again from the hub.");
    if (!id || !secret) return back("QuickBooks keys haven't been added to Supabase yet.");
    const r = await fetch((await endpoints()).token, { method: "POST",
      headers: { Authorization: "Basic " + btoa(id + ":" + secret), "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: REDIRECT }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.refresh_token) console.warn("QuickBooks sign-in refused", r.status, "intuit_tid=" + (r.headers.get("intuit_tid") || ""), j.error);
    if (!r.ok || !j.refresh_token) return back("QuickBooks refused the sign-in: " + (j.error_description || j.error || r.status));
    await db("hub_qbo?on_conflict=id", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({ id: 1, realm_id: realm, refresh_token: j.refresh_token, access_token: j.access_token, access_exp: new Date(Date.now() + (j.expires_in || 3600) * 1000).toISOString(), connected_by: st[0].email, updated_at: new Date().toISOString() }) });
    return back("connected");
  } catch (e) {
    return back("Something went wrong connecting QuickBooks: " + String((e as Error).message || e));
  }
});
