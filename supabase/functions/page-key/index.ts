// Viridian Eclection Hub: gives a signed-in team member the key that opens the encrypted hub page (app.enc in the repository).
// The key is the HUB_PAGE_KEY secret; only people on the hub's team list (hub_whoami) receive it.

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const reply = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" } });

Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const auth = req.headers.get("Authorization") || "";
  const r = await fetch(SB_URL + "/rest/v1/rpc/hub_whoami", { method: "POST", headers: { Authorization: auth, apikey: SB_ANON, "Content-Type": "application/json" }, body: "{}" });
  const rows = r.ok ? await r.json().catch(() => []) : [];
  if (!Array.isArray(rows) || !rows.length) return reply({ ok: false, error: "This account isn't on the hub's team list." }, 403);
  const key = Deno.env.get("HUB_PAGE_KEY"); if (!key) return reply({ ok: false, error: "The page key hasn't been set up." }, 503);
  return reply({ ok: true, key });
});
