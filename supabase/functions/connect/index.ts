// Viridian Eclection Hub: the connections the hub page uses (Gmail, Google Calendar, Shopify, QuickBooks in qbo.ts).
// The page sends {server, tool, input}; this answers in the same shape the hub already reads.
// Keys live only in this project's secrets: GOOGLE_SA_KEY, SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET.
// Optional secrets: GMAIL_USER (default support@viridianeclection.com), HUB_EXTRA_EMAILS (comma list allowed besides @viridianeclection.com).

import { quickbooks, QboProblem } from "./qbo.ts";
const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SB_ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const DOMAIN = "viridianeclection.com";
const MAIL_USER = Deno.env.get("GMAIL_USER") || "support@" + DOMAIN;
const STORE = "7pym11-jr.myshopify.com";
const SHOP_API = "2026-01";
const TZ = "America/Los_Angeles";
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS" };

class Problem extends Error { constructor(msg: string, public status = 400) { super(msg); } }
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });

/* ---------- Who is asking ---------- */
async function caller(req: Request): Promise<string> {
  const auth = req.headers.get("Authorization") || "";
  const r = await fetch(SB_URL + "/auth/v1/user", { headers: { Authorization: auth, apikey: SB_ANON } });
  if (!r.ok) throw new Problem("Sign in to the hub first.", 401);
  const u = await r.json(); const email = String(u.email || "").toLowerCase();
  const extra = (Deno.env.get("HUB_EXTRA_EMAILS") || "").toLowerCase().split(",").map(s => s.trim()).filter(Boolean);
  if (!email.endsWith("@" + DOMAIN) && !extra.includes(email)) throw new Problem("This account isn't on the hub's team list.", 403);
  return email;
}

/* ---------- Google: service account with domain-wide delegation ---------- */
const b64url = (b: ArrayBuffer | Uint8Array | string) => {
  const bytes = typeof b === "string" ? new TextEncoder().encode(b) : new Uint8Array(b as ArrayBuffer);
  let s = ""; for (const x of bytes) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const tokens = new Map<string, { t: string; exp: number }>();
async function googleToken(subject: string, scope: string): Promise<string> {
  const key = subject + "|" + scope; const c = tokens.get(key); if (c && c.exp > Date.now() + 60e3) return c.t;
  const raw = Deno.env.get("GOOGLE_SA_KEY"); if (!raw) throw new Problem("Google isn't connected yet: the service account key hasn't been added to Supabase.", 503);
  const sa = JSON.parse(raw); const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const body = b64url(JSON.stringify({ iss: sa.client_email, sub: subject, scope, aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }));
  const pem = String(sa.private_key).replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(pem), ch => ch.charCodeAt(0));
  const k = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", k, new TextEncoder().encode(head + "." + body));
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: head + "." + body + "." + b64url(sig) }) });
  const j = await r.json(); if (!r.ok) throw new Problem("Google refused the hub's key for " + subject + ": " + (j.error_description || j.error || r.status), 502);
  tokens.set(key, { t: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 }); return j.access_token;
}
async function g(subject: string, scope: string, url: string, init: RequestInit = {}) {
  const t = await googleToken(subject, scope);
  const r = await fetch(url, { ...init, headers: { ...(init.headers || {}), Authorization: "Bearer " + t, ...(init.body ? { "Content-Type": "application/json" } : {}) } });
  if (r.status === 204) return {};
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Problem((j.error && j.error.message) || ("Google answered " + r.status), r.status === 404 ? 404 : 502);
  return j;
}

/* ---------- Gmail ---------- */
const GM = "https://gmail.googleapis.com/gmail/v1/users/me/";
const GM_SCOPE = "https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/gmail.settings.basic";
const gm = (path: string, init?: RequestInit) => g(MAIL_USER, GM_SCOPE, GM + path, init);
const hdr = (m: any, n: string) => ((m.payload && m.payload.headers) || []).find((x: any) => x.name.toLowerCase() === n.toLowerCase())?.value || "";
function addrs(v: string) { const out: { emailAddress: string; displayName: string }[] = [];
  for (const part of v.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)) { const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(part); const e = m ? m[2] : part.trim();
    if (e) out.push({ emailAddress: e.trim().toLowerCase(), displayName: m ? m[1].trim() : "" }); } return out; }
function dec(data?: string) { if (!data) return ""; const s = atob(data.replace(/-/g, "+").replace(/_/g, "/")); return new TextDecoder().decode(Uint8Array.from(s, c => c.charCodeAt(0))); }
function walk(p: any, out: { text: string; html: string; atts: any[] }) {
  if (!p) return out; const mt = p.mimeType || "";
  if (p.filename && p.body && (p.body.attachmentId || p.body.size)) out.atts.push({ filename: p.filename, mimeType: mt, size: p.body.size || 0, attachmentId: p.body.attachmentId || "" });
  else if (mt === "text/plain" && !out.text) out.text = dec(p.body && p.body.data);
  else if (mt === "text/html" && !out.html) out.html = dec(p.body && p.body.data);
  for (const c of p.parts || []) walk(c, out); return out;
}
const strip = (h: string) => h.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, "").replace(/<br\s*\/?>|<\/p>|<\/div>|<\/tr>/gi, "\n").replace(/<[^>]+>/g, "")
  .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\n{3,}/g, "\n\n").trim();
function shapeMsg(m: any, fmt = "MINIMAL") {
  const from = addrs(hdr(m, "From")), to = addrs(hdr(m, "To")), cc = addrs(hdr(m, "Cc")), bcc = addrs(hdr(m, "Bcc"));
  const o: any = { id: m.id, threadId: m.threadId, snippet: m.snippet || "", subject: hdr(m, "Subject"), sender: from[0]?.emailAddress || "",
    toRecipients: to.map(a => a.emailAddress), ccRecipients: cc.map(a => a.emailAddress), bccRecipients: bcc.map(a => a.emailAddress),
    date: m.internalDate ? new Date(+m.internalDate).toISOString() : "", labelIds: m.labelIds || [], internalDate: m.internalDate,
    addressDisplayNames: [...from, ...to, ...cc].filter((a, i, all) => all.findIndex(b => b.emailAddress === a.emailAddress) === i),
    viewUrl: "https://mail.google.com/mail/?authuser=" + MAIL_USER + "#all/" + m.threadId,
    messageIdHeader: hdr(m, "Message-ID"), references: hdr(m, "References") };
  if (fmt === "PLAIN_TEXT" || fmt === "FULL_CONTENT") { const b = walk(m.payload, { text: "", html: "", atts: [] });
    o.plaintextBody = b.text || strip(b.html); if (fmt === "FULL_CONTENT") o.htmlBody = b.html || "";
    o.attachments = b.atts; o.attachmentIds = b.atts.map((a: any) => a.attachmentId); }
  return o;
}
const fmtParam = (f?: string) => (f === "PLAIN_TEXT" || f === "FULL_CONTENT") ? "format=full" : "format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Date&metadataHeaders=Message-ID&metadataHeaders=References";
async function signature(): Promise<string> { try { const j: any = await gm("settings/sendAs"); const p = (j.sendAs || []).find((x: any) => x.isPrimary) || (j.sendAs || [])[0]; return (p && p.signature) || ""; } catch { return ""; } }
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
function mime(h: Record<string, string>, text: string, sig: string) {
  const html = "<div>" + esc(text).replace(/\n/g, "<br>") + "</div>" + (sig ? "<br><div>" + sig + "</div>" : "");
  const bnd = "ve" + crypto.randomUUID().replace(/-/g, "");
  const enc = (v: string) => /[^\x20-\x7e]/.test(v) ? "=?UTF-8?B?" + btoa(String.fromCharCode(...new TextEncoder().encode(v))) + "?=" : v;
  const lines = Object.entries(h).filter(([, v]) => v).map(([k, v]) => k + ": " + (k === "Subject" ? enc(v) : v));
  const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/(.{76})/g, "$1\r\n");
  const raw = [...lines, "MIME-Version: 1.0", 'Content-Type: multipart/alternative; boundary="' + bnd + '"', "",
    "--" + bnd, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64(text + (sig ? "\n\n" + strip(sig) : "")),
    "--" + bnd, "Content-Type: text/html; charset=UTF-8", "Content-Transfer-Encoding: base64", "", b64(html), "--" + bnd + "--", ""].join("\r\n");
  return b64url(raw);
}
const list = (v: unknown) => (Array.isArray(v) ? v : v ? String(v).split(",") : []).map(s => String(s).trim()).filter(Boolean);
async function replyParts(messageId: string, input: any) {
  const m: any = await gm("messages/" + messageId + "?" + fmtParam("MINIMAL")); const o = shapeMsg(m);
  const me = MAIL_USER.toLowerCase(); let to = list(input.to), cc = list(input.cc);
  if (!to.length) { const replyTo = addrs(hdr(m, "Reply-To"))[0]?.emailAddress; to = [o.sender === me ? (o.toRecipients[0] || "") : (replyTo || o.sender)];
    if (input.replyAll) { cc = [...o.toRecipients, ...o.ccRecipients].filter((e: string) => e !== me && !to.includes(e)); } }
  const subj = /^re:/i.test(o.subject) ? o.subject : "Re: " + o.subject;
  return { m: o, h: { From: MAIL_USER, To: to.join(", "), Cc: cc.join(", "), Bcc: list(input.bcc).join(", "), Subject: input.subject || subj,
    "In-Reply-To": o.messageIdHeader, References: [o.references, o.messageIdHeader].filter(Boolean).join(" ") } };
}
async function gmail(tool: string, i: any) {
  switch (tool) {
    case "search_threads": {
      const q = new URLSearchParams({ maxResults: String(Math.min(+i.pageSize || 20, 50)) }); if (i.query) q.set("q", i.query); if (i.pageToken) q.set("pageToken", i.pageToken); if (i.includeTrash) q.set("includeSpamTrash", "true");
      const j: any = await gm("threads?" + q); const ids = (j.threads || []).map((t: any) => t.id);
      if (i.view === "THREAD_VIEW_IDS_ONLY") return { threads: ids.map((id: string) => ({ id })), nextPageToken: j.nextPageToken, resultCountEstimate: String(j.resultSizeEstimate || ids.length) };
      // Gmail refuses too many requests at once, so threads are read 5 at a time.
      const one = async (id: string) => { const t: any = await gm("threads/" + id + "?" + fmtParam("MINIMAL"));
        const msgs = (t.messages || []).map((m: any) => shapeMsg(m)); const shown = i.view === "THREAD_VIEW_SUMMARY" ? msgs.slice(-1) : msgs.slice(-5);
        return { id, messages: shown, messageCount: msgs.length, viewUrl: "https://mail.google.com/mail/?authuser=" + MAIL_USER + "#all/" + id }; };
      const threads: any[] = []; for (let k = 0; k < ids.length; k += 5) threads.push(...await Promise.all(ids.slice(k, k + 5).map(one)));
      return { threads, nextPageToken: j.nextPageToken, resultCountEstimate: String(j.resultSizeEstimate || threads.length) };
    }
    case "get_thread": { const t: any = await gm("threads/" + i.threadId + "?" + fmtParam(i.messageFormat || "PLAIN_TEXT"));
      return { id: t.id, messages: (t.messages || []).map((m: any) => shapeMsg(m, i.messageFormat || "PLAIN_TEXT")), viewUrl: "https://mail.google.com/mail/?authuser=" + MAIL_USER + "#all/" + t.id }; }
    case "get_message": { const m: any = await gm("messages/" + i.messageId + "?" + fmtParam(i.messageFormat || "PLAIN_TEXT")); return shapeMsg(m, i.messageFormat || "PLAIN_TEXT"); }
    case "label_thread": case "unlabel_thread": { const ids = list(i.labelIds);
      await gm("threads/" + i.threadId + "/modify", { method: "POST", body: JSON.stringify(tool === "label_thread" ? { addLabelIds: ids } : { removeLabelIds: ids }) }); return { id: i.threadId, ok: true }; }
    case "label_message": case "unlabel_message": { const ids = list(i.labelIds);
      await gm("messages/" + i.messageId + "/modify", { method: "POST", body: JSON.stringify(tool === "label_message" ? { addLabelIds: ids } : { removeLabelIds: ids }) }); return { id: i.messageId, ok: true }; }
    case "list_labels": return await gm("labels");
    case "reply": { const { m, h } = await replyParts(i.messageId, i); const sig = i.includeSignature === false ? "" : await signature();
      const r: any = await gm("messages/send", { method: "POST", body: JSON.stringify({ threadId: m.threadId, raw: mime(h, String(i.body || ""), sig) }) }); return { id: r.id, threadId: r.threadId }; }
    case "create_draft": { let h: Record<string, string>, threadId = "";
      if (i.replyToMessageId) { const p = await replyParts(i.replyToMessageId, i); h = p.h; threadId = p.m.threadId; }
      else h = { From: MAIL_USER, To: list(i.to).join(", "), Cc: list(i.cc).join(", "), Bcc: list(i.bcc).join(", "), Subject: i.subject || "" };
      const sig = i.includeSignature === false ? "" : await signature();
      const r: any = await gm("drafts", { method: "POST", body: JSON.stringify({ message: { raw: mime(h, String(i.body || ""), sig), ...(threadId ? { threadId } : {}) } }) });
      return { id: r.id, message: r.message }; }
    case "send_message": { const sig = i.includeSignature === false ? "" : await signature();
      const r: any = await gm("messages/send", { method: "POST", body: JSON.stringify({ raw: mime({ From: MAIL_USER, To: list(i.to).join(", "), Cc: list(i.cc).join(", "), Bcc: list(i.bcc).join(", "), Subject: i.subject || "" }, String(i.body || ""), sig) }) });
      return { id: r.id, threadId: r.threadId }; }
    case "download_gmail_attachment": case "get_attachment": { const a: any = await gm("messages/" + i.messageId + "/attachments/" + i.attachmentId);
      return { data: String(a.data || "").replace(/-/g, "+").replace(/_/g, "/"), size: a.size }; }
  }
  throw new Problem("The hub asked Gmail for something this connection doesn't do yet: " + tool);
}

/* ---------- Google Calendar ---------- */
const CAL = "https://www.googleapis.com/calendar/v3/";
const CAL_SCOPE = "https://www.googleapis.com/auth/calendar";
function offset(local: string) { // "2026-12-21T09:00:00" in Los Angeles -> with its UTC offset
  if (/[zZ]|[+-]\d\d:\d\d$/.test(local)) return local;
  const guess = new Date(local + "Z");
  const p = new Intl.DateTimeFormat("en-US", { timeZone: TZ, timeZoneName: "longOffset" }).formatToParts(guess).find(x => x.type === "timeZoneName")?.value || "GMT-08:00";
  const m = /GMT([+-]\d\d):?(\d\d)?/.exec(p); return local + (m ? m[1] + ":" + (m[2] || "00") : "-08:00");
}
const who = (cal: string, me: string) => (!cal || cal === "primary") ? me : cal.endsWith("@" + DOMAIN) ? cal : MAIL_USER;
async function calendar(tool: string, i: any, me: string) {
  const cal = i.calendarId || "primary"; const as = who(cal, me); const id = encodeURIComponent(cal === "primary" ? as : cal);
  const cg = (path: string, init?: RequestInit) => g(as, CAL_SCOPE, CAL + path, init);
  const when = (s: string, allDay: boolean) => allDay ? { date: s.slice(0, 10) } : { dateTime: offset(s.length === 16 ? s + ":00" : s), timeZone: TZ };
  switch (tool) {
    case "list_events": { const q = new URLSearchParams({ singleEvents: "true", orderBy: "startTime", maxResults: String(Math.min(+i.pageSize || 250, 2500)) });
      if (i.startTime) q.set("timeMin", offset(i.startTime)); if (i.endTime) q.set("timeMax", offset(i.endTime)); if (i.pageToken) q.set("pageToken", i.pageToken); if (i.query) q.set("q", i.query);
      const j: any = await cg("calendars/" + id + "/events?" + q); return { events: j.items || [], nextPageToken: j.nextPageToken }; }
    case "get_event": return await cg("calendars/" + id + "/events/" + encodeURIComponent(i.eventId));
    case "create_event": { const body: any = { summary: i.summary, location: i.location, description: i.description, start: when(i.startTime, !!i.allDay), end: when(i.endTime, !!i.allDay) };
      if (i.attendees) body.attendees = list(i.attendees).map(e => ({ email: e }));
      if (i.meet) body.conferenceData = { createRequest: { requestId: crypto.randomUUID(), conferenceSolutionKey: { type: "hangoutsMeet" } } };
      return await cg("calendars/" + id + "/events?conferenceDataVersion=1&sendUpdates=" + (i.notificationLevel === "ALL" ? "all" : "none"), { method: "POST", body: JSON.stringify(body) }); }
    case "update_event": { const ev: any = await cg("calendars/" + id + "/events/" + encodeURIComponent(i.eventId)); const patch: any = {};
      if (i.addedAttendees) { const have = new Set((ev.attendees || []).map((a: any) => a.email.toLowerCase())); patch.attendees = [...(ev.attendees || []), ...list(i.addedAttendees).filter(e => !have.has(e.toLowerCase())).map(e => ({ email: e }))]; }
      for (const k of ["summary", "location", "description"]) if (i[k] !== undefined) patch[k] = i[k];
      if (i.startTime) patch.start = when(i.startTime, !!i.allDay); if (i.endTime) patch.end = when(i.endTime, !!i.allDay);
      if (i.addMeet && !ev.hangoutLink) patch.conferenceData = { createRequest: { requestId: crypto.randomUUID(), conferenceSolutionKey: { type: "hangoutsMeet" } } };
      return await cg("calendars/" + id + "/events/" + encodeURIComponent(i.eventId) + "?conferenceDataVersion=1&sendUpdates=" + (i.notificationLevel === "ALL" ? "all" : "none"), { method: "PATCH", body: JSON.stringify(patch) }); }
    case "delete_event": await cg("calendars/" + id + "/events/" + encodeURIComponent(i.eventId), { method: "DELETE" }); return { ok: true };
  }
  throw new Problem("The hub asked Google Calendar for something this connection doesn't do yet: " + tool);
}

/* ---------- Shopify: Dev Dashboard app, client credentials ---------- */
let shopTok: { t: string; exp: number } | null = null;
async function shopToken() {
  if (shopTok && shopTok.exp > Date.now() + 60e3) return shopTok.t;
  const id = Deno.env.get("SHOPIFY_CLIENT_ID"), secret = Deno.env.get("SHOPIFY_CLIENT_SECRET");
  if (!id || !secret) throw new Problem("Shopify isn't connected yet: the app's client id and secret haven't been added to Supabase.", 503);
  const r = await fetch("https://" + STORE + "/admin/oauth/access_token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: id, client_secret: secret }) });
  const j = await r.json().catch(() => ({})); if (!r.ok || !j.access_token) throw new Problem("Shopify refused the app's key: " + (j.error_description || j.error || r.status), 502);
  shopTok = { t: j.access_token, exp: Date.now() + ((j.expires_in || 86399) * 1000) }; return shopTok.t;
}
async function shopify(tool: string, i: any) {
  if (tool !== "graphql_query" && tool !== "graphql_mutation") throw new Problem("The hub asked Shopify for something this connection doesn't do yet: " + tool);
  const variables = { ...(i.variables || {}) }; if (i.first !== undefined && variables.first === undefined) variables.first = i.first; if (i.after && variables.after === undefined) variables.after = i.after;
  const r = await fetch("https://" + STORE + "/admin/api/" + SHOP_API + "/graphql.json", { method: "POST", headers: { "Content-Type": "application/json", "X-Shopify-Access-Token": await shopToken() },
    body: JSON.stringify({ query: i.query, variables }) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Problem("Shopify answered " + r.status + (j.errors ? ": " + JSON.stringify(j.errors).slice(0, 300) : ""), 502);
  return j;
}

/* ---------- Entry ---------- */
Deno.serve(async req => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const me = await caller(req);
    const { server, tool, input } = await req.json();
    let out: unknown;
    if (server === "Gmail") out = await gmail(tool, input || {});
    else if (server === "Google Calendar") out = await calendar(tool, input || {}, me);
    else if (server === "Shopify") out = await shopify(tool, input || {});
    else if (server === "Intuit QuickBooks") { try { out = await quickbooks(tool, input || {}); } catch (e) { if (e instanceof QboProblem) throw new Problem(e.message, e.status); throw e; } }
    else throw new Problem((server || "That service") + " isn't connected to the hub yet.", 501);
    return json({ ok: true, result: out });
  } catch (e) {
    const p = e instanceof Problem ? e : new Problem(String((e && (e as Error).message) || e), 500);
    return json({ ok: false, error: p.message }, p.status);
  }
});
