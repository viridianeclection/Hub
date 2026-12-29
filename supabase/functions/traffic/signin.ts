// Signs the Hub in to Google with its service account, acting for one mailbox.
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
