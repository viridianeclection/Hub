// Signs the Hub in to Google (its service account, acting for one mailbox) and to the Shopify store.
const b64url = (b: ArrayBuffer | string) => { let s = ""; for (const x of typeof b === "string" ? new TextEncoder().encode(b) : new Uint8Array(b)) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
const held = new Map<string, { t: string; exp: number }>();
export async function googleToken(sub: string, scope: string): Promise<string> {
  const c = held.get(scope); if (c && c.exp > Date.now() + 60e3) return c.t;
  const sa = JSON.parse(Deno.env.get("GOOGLE_SA_KEY") || "{}"), now = Math.floor(Date.now() / 1000), aud = "https://oauth2.googleapis.com/token";
  const body = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" })) + "." + b64url(JSON.stringify({ iss: sa.client_email, sub, scope, aud, iat: now, exp: now + 3600 }));
  const der = Uint8Array.from(atob(String(sa.private_key).replace(/-----[^-]+-----/g, "").replace(/\s+/g, "")), ch => ch.charCodeAt(0));
  const k = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", k, new TextEncoder().encode(body));
  const r = await fetch(aud, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: body + "." + b64url(sig) }) });
  const j = await r.json(); if (!r.ok) throw new Error("Google refused the Hub: " + (j.error_description || j.error));
  held.set(scope, { t: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 }); return j.access_token;
}

const STORE = "7pym11-jr.myshopify.com", SHOP_API = "2026-01", env = (k: string) => Deno.env.get(k) || "";
export async function shopify(query: string, variables: Record<string, unknown>): Promise<any> {
  const t = await fetch("https://" + STORE + "/admin/oauth/access_token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: env("SHOPIFY_CLIENT_ID"), client_secret: env("SHOPIFY_CLIENT_SECRET") }) });
  const tj = await t.json().catch(() => ({})); if (!t.ok || !tj.access_token) throw new Error("Shopify refused the Hub: " + (tj.error_description || tj.error || t.status));
  const r = await fetch("https://" + STORE + "/admin/api/" + SHOP_API + "/graphql.json", { method: "POST", headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": tj.access_token }, body: JSON.stringify({ query, variables }) });
  const j = await r.json().catch(() => ({})); if (!r.ok || !j.data) throw new Error("Shopify answered " + r.status + ": " + JSON.stringify(j.errors || "").slice(0, 300));
  return j.data;
}
