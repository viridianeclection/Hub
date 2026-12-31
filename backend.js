/* Connects the Hub page to Supabase: sign-in, records, live updates and files. */
(() => {
  const C = window.HUB_CONFIG, sb = supabase.createClient(C.url, C.key), $ = id => document.getElementById(id);
  let me = null, roster = [], started = false;

  /* ---------- Records: one local copy, kept live ---------- */
  const store = new Map();            // kind -> Map(id -> data)
  const subs = new Map();             // kind -> Set(listener)
  let live = false;
  const of = k => store.get(k) || store.set(k, new Map()).get(k);
  const copy = x => (x === undefined ? x : JSON.parse(JSON.stringify(x)));
  const fail = e => { const s = String((e && e.code) || ""); const o = new Error((e && e.message) || "Request failed");
    o.code = s === "42501" || s === "PGRST301" ? "permission_denied" : s === "P0002" ? "not_found" : /fetch|network/i.test(o.message) ? "unavailable" : "unknown"; return o; };
  const ok = r => { if (r.error) throw fail(r.error); return r.data; };
  function view(kind, id, d) { d = copy(d);
    // Each person on the team list signs in with their own account
    if (kind === "meta" && id === "team" && Array.isArray(d.members)) d.members.forEach(m => { m.userId = "team:" + m.key; });
    if (kind === "thumbsheets" && typeof d.url === "string" && d.url.startsWith("/_blob/")) d.url = "." + d.url;
    return d; }
  const docSnap = (kind, id, d) => ({ id, exists: d !== undefined, data: () => view(kind, id, d) });
  function tell(kind) { for (const f of subs.get(kind) || []) f(); }
  function put(r) { of(r.kind).set(r.id, r.data); tell(r.kind); }
  function drop(kind, id) { if (of(kind).delete(id)) tell(kind); }
  let loading = null, dirty = new Set(), gone = new Set();
  function loadAll() { return loading || (loading = (async () => {
    dirty = new Set(); gone = new Set(); const rows = [];
    for (let from = 0; ; from += 1000) {
      const part = ok(await sb.from("hub_docs").select("kind,id,data").order("kind").order("id").range(from, from + 999));
      rows.push(...part); if (part.length < 1000) break; }
    const next = new Map();
    for (const r of rows) { if (!next.has(r.kind)) next.set(r.kind, new Map()); next.get(r.kind).set(r.id, r.data); }
    // Keep anything that changed while this was loading
    for (const key of dirty) { const [k, i] = JSON.parse(key); const cur = of(k).get(i);
      if (gone.has(key) || cur === undefined) { if (next.has(k)) next.get(k).delete(i); }
      else { if (!next.has(k)) next.set(k, new Map()); next.get(k).set(i, cur); } }
    const kinds = new Set([...store.keys(), ...next.keys(), ...subs.keys()]);
    const changed = [...kinds].filter(k => !live || JSON.stringify([...of(k)].sort()) !== JSON.stringify([...(next.get(k) || new Map())].sort()));
    for (const k of kinds) store.set(k, next.get(k) || new Map());
    live = true; changed.forEach(tell);
  })().finally(() => { loading = null; })); }
  const mark = (k, i, g) => { const key = JSON.stringify([k, i]); dirty.add(key); g ? gone.add(key) : gone.delete(key); };
  // Live updates: other people's changes arrive as they are saved. Every 20 seconds, and whenever the page or the
  // internet comes back, it also asks for anything newer than the last change it knows about, in case one was missed.
  let since = null, asking = false;
  async function catchUp() {
    if (asking || !live || document.hidden) return; asking = true;
    try {
      if (!since) { const r = ok(await sb.from("hub_docs").select("updated_at").order("updated_at", { ascending: false }).limit(1)); since = r[0] ? r[0].updated_at : new Date(0).toISOString(); return; }
      const from = new Date(new Date(since).getTime() - 15000).toISOString();
      const rows = ok(await sb.from("hub_docs").select("kind,id,data,updated_at").gte("updated_at", from).order("updated_at").limit(1000));
      for (const r of rows) { if (r.updated_at > since) since = r.updated_at;
        if (JSON.stringify(of(r.kind).get(r.id)) !== JSON.stringify(r.data)) { mark(r.kind, r.id); put(r); } }
    } catch (e) {} finally { asking = false; } }
  function listen() {
    let ch = null, retry = null;
    const join = () => { clearTimeout(retry); retry = null; const old = ch, mine = ch = sb.channel("hub-" + Date.now()); if (old) sb.removeChannel(old);
      mine.on("postgres_changes", { event: "*", schema: "public", table: "hub_docs" }, async p => {
        if (mine !== ch) return;
        if (p.eventType === "DELETE") { mark(p.old.kind, p.old.id, true); return drop(p.old.kind, p.old.id); }
        let r = p.new; if (!r || !r.kind) return;
        if (r.data === undefined || r.data === null) { const g = await sb.from("hub_docs").select("kind,id,data").eq("kind", r.kind).eq("id", r.id).maybeSingle(); if (!g.data) return; r = g.data; }
        mark(r.kind, r.id); put(r);
      }).subscribe(s => { if (mine !== ch) return;
        if (s === "SUBSCRIBED") { clearTimeout(retry); retry = null; loadAll().catch(() => {}); }
        else if (!retry) retry = setTimeout(join, 5000); }); };
    join(); let last = Date.now();
    const back = () => { if (document.hidden) return; catchUp(); if (Date.now() - last > 60000) { last = Date.now(); loadAll().catch(() => {}); } };
    document.addEventListener("visibilitychange", back); window.addEventListener("online", () => { last = 0; back(); });
    setInterval(catchUp, 20000);
  }
  const newId = () => { const a = "abcdefghijklmnopqrstuvwxyz0123456789"; return [...crypto.getRandomValues(new Uint8Array(20))].map(b => a[b % 36]).join(""); };
  function docRef(kind, id = newId()) { return { id, path: kind + "/" + id,
    async get() { return docSnap(kind, id, of(kind).get(id)); },
    async set(d) { const r = ok(await sb.from("hub_docs").upsert({ kind, id, data: copy(d) }, { onConflict: "kind,id" }).select("kind,id,data").single()); mark(kind, id); put(r); },
    async update(d) { const r = ok(await sb.rpc("hub_patch", { p_kind: kind, p_id: id, p_data: copy(d) })); mark(kind, id); put(r[0]); },
    async delete() { ok(await sb.from("hub_docs").delete().eq("kind", kind).eq("id", id)); mark(kind, id, true); drop(kind, id); } }; }
  function query(kind, sort) { return {
    orderBy: (f, dir) => query(kind, [f, dir === "desc" ? -1 : 1]),
    onSnapshot(cb) {
      const run = () => { let a = [...of(kind)].map(([i, d]) => docSnap(kind, i, d));
        if (sort) a.sort((x, y) => { const p = x.data()[sort[0]], q = y.data()[sort[0]]; return (p < q ? -1 : p > q ? 1 : 0) * sort[1]; });
        cb({ docs: a, empty: !a.length, size: a.length, metadata: { fromCache: !live } }); };
      if (!subs.has(kind)) subs.set(kind, new Set()); subs.get(kind).add(run);
      if (live) queueMicrotask(run); return () => subs.get(kind).delete(run); } }; }
  const db = { collection: kind => ({ ...query(kind), doc: id => docRef(kind, id), async add(d) { const r = docRef(kind); await r.set(d); return r; } }) };

  /* ---------- People ---------- */
  const avatar = n => "data:image/svg+xml;charset=utf-8," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" rx="20" fill="#40826D"/><text x="20" y="25.5" text-anchor="middle" font-family="Jost,Arial,sans-serif" font-size="15" font-weight="600" fill="#fff">' +
    n.split(/\s+/).map(w => w[0] || "").join("").slice(0, 2).toUpperCase().replace(/[^A-Z]/g, "") + "</text></svg>");
  const person = m => ({ id: "team:" + m.key, name: m.name, avatarUrl: avatar(m.name), isMe: m.key === me.key });
  const user = { me: async () => person(me), can: async () => true,
    profiles: async ids => Object.fromEntries(roster.filter(m => ids.includes("team:" + m.key)).map(m => ["team:" + m.key, person(m)])),
    search: async q => roster.filter(m => m.name.toLowerCase().includes((q || "").toLowerCase())).map(person) };

  /* ---------- Files ---------- */
  const assets = { async upload(file) { const id = crypto.randomUUID().replace(/-/g, "");
    ok(await sb.storage.from("hub-files").upload(id, file, { contentType: file.type || "application/octet-stream" }));
    return { id, contentType: file.type || "application/octet-stream", sizeBytes: file.size }; } };
  const downloads = { async save({ filename, data }) { const u = URL.createObjectURL(data instanceof Blob ? data : new Blob([data]));
    const a = document.createElement("a"); a.href = u; a.download = filename; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); } };
  async function fileWorker() {
    if (!navigator.serviceWorker) return;
    navigator.serviceWorker.addEventListener("message", async e => { if (e.data !== "hub-token" || !e.ports[0]) return;
      const { data } = await sb.auth.getSession(); e.ports[0].postMessage(data.session ? { url: C.url, key: C.key, token: data.session.access_token } : null); });
    navigator.serviceWorker.startMessages();
    await navigator.serviceWorker.register("sw.js"); await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) await new Promise(r => { navigator.serviceWorker.addEventListener("controllerchange", r, { once: true }); setTimeout(r, 4000); });
  }

  /* Gmail, Google Calendar, Shopify and QuickBooks go through the hub's own Supabase function (supabase/functions/connect).
     The receipt reader is not connected here yet; the function says so when asked. */
  // Gmail refuses more than a few requests at once, so calls to each service wait their turn (3 at a time) and retry when told to slow down.
  const lanes = {};
  const lane = (server, job) => { const L = lanes[server] || (lanes[server] = { n: 0, q: [] });
    return new Promise((res, rej) => { const go = () => { L.n++; job().then(res, rej).finally(() => { L.n--; const nx = L.q.shift(); if (nx) nx(); }); };
      L.n < 3 ? go() : L.q.push(go); }); };
  const busy = e => /concurrent|rate limit|quota|429|too many/i.test(e && e.message || "");
  const mcp = { async callTool(server, tool, input) {
    return lane(server, async () => { for (let i = 0; ; i++) { try { return await mcp.call1(server, tool, input); }
      catch (e) { if (i < 4 && busy(e)) { await new Promise(r => setTimeout(r, 800 * 2 ** i)); continue; } throw e; } } }); },
    async call1(server, tool, input) {
    const { data } = await sb.auth.getSession(); if (!data.session) throw Object.assign(new Error("Sign in to the hub first."), { code: "unauthenticated" });
    let r; try { r = await fetch(C.url + "/functions/v1/" + ({ "Google Traffic": "traffic", "Hub Sync": "hub-sync" }[server] || "connect"), { method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + data.session.access_token, apikey: C.key },
      body: JSON.stringify({ server, tool, input: input || {} }) }); }
    catch (e) { throw Object.assign(new Error("The hub couldn't reach " + server + ". Check the connection and try again."), { code: "unavailable" }); }
    const j = await r.json().catch(() => ({ ok: false, error: server + " didn't answer (" + r.status + ")." }));
    if (!j.ok) throw Object.assign(new Error(j.error || "Request failed"), { code: r.status === 503 || r.status === 501 ? "not_connected" : "unavailable" });
    // QuickBooks answers as text or JSON in the layout of Intuit's connector; everything else as JSON.
    if (j.result && j.result.__mcp) return { payload: j.result.text, content: [{ type: "text", text: j.result.text }], structuredContent: j.result.data, isError: false };
    const t = JSON.stringify(j.result); return { payload: t, content: [{ type: "text", text: t }], isError: false };
  },
    // Which connections this hub has. QuickBooks counts once someone has connected it (Connect QuickBooks in the account menu).
    async listTools(name) {
      const here = ["Shopify", "Gmail", "Google Calendar", "Google Traffic", "Hub Sync"];
      try { const q = (await sb.rpc("hub_qbo_status")).data; if (q && q.connected) here.push("Intuit QuickBooks"); } catch (e) {}
      const list = (name ? [name] : [...here, "Intuit QuickBooks"]).map(server => ({ server, authStatus: here.includes(server) ? "connected" : "needs_reauth", tools: [] }));
      return { servers: list };
    } };
  window.claude = { use: async n => ({ db, user, assets, downloads, mcp })[n] || null };

  /* ---------- Sign in, then open the Hub ---------- */
  // Arriving from an invite or a reset email: ask for a password straight after the Hub opens
  const fromLink = /type=(invite|recovery)/.test(location.hash);
  const say = t => { $("msg").textContent = t; };
  // Always fetch the newest Hub page: skip the browser and storage caches so an upload shows on the next load
  // The Hub page lives encrypted in this site (app.enc); signed-in team members get the key from Supabase.
  const storedPage = async () => {
    const { data } = await sb.auth.getSession();
    const r = await fetch(C.url + "/storage/v1/object/authenticated/hub-app/index.html?v=" + Date.now(),
      { cache: "no-store", headers: { apikey: C.key, authorization: "Bearer " + data.session.access_token } });
    if (!r.ok) throw new Error("Could not load the Hub page (" + r.status + ")");
    return r.text(); };
  const sealedPage = async () => {
    const k = ok(await sb.rpc("hub_page_key")); if (!k) throw new Error("no page key");
    const r = await fetch("app.enc?v=" + Date.now(), { cache: "no-store" }); if (!r.ok) throw new Error("no app.enc");
    const buf = new Uint8Array(await r.arrayBuffer());
    const key = await crypto.subtle.importKey("raw", Uint8Array.from(atob(k), c => c.charCodeAt(0)), "AES-GCM", false, ["decrypt"]);
    const gz = await crypto.subtle.decrypt({ name: "AES-GCM", iv: buf.slice(0, 12) }, key, buf.slice(12));
    return new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream("gzip"))).text(); };
  const freshPage = async () => { try { return await sealedPage(); } catch (e) { console.warn("Using the stored Hub page:", e); return storedPage(); } };
  // The opening drawing: The Morris, then the VE mark, shown while the Hub loads
  const veMark = $("velogo"), veSlot = $("loadmark"); if (veMark && veSlot && !veSlot.firstChild) veSlot.append(veMark.cloneNode(true));
  const showLoader = on => document.body.classList.toggle("loading", on);
  function form(t) { showLoader(false); $("f").hidden = false; $("msg").className = ""; say(t || ""); $("b").disabled = false; }
  async function open() {
    if (started) return; started = true;
    try {
      showLoader(true); say(""); $("b").disabled = true; const shown = new Promise(r => setTimeout(r, 2300));
      me = ok(await sb.rpc("hub_whoami"))[0];
      if (!me) { await sb.auth.signOut(); started = false; return form("This email isn't on the Hub's team list. Ask Walter to add it."); }
      const [r, page] = await Promise.all([sb.from("hub_members").select("key,name"), freshPage(), fileWorker().catch(() => {}), loadAll()]);
      roster = ok(r); const html = window.hubWebsite ? window.hubWebsite(page) : page; await shown;
      listen();
      document.open(); document.write(html); document.close();
      account();
      if (fromLink) { history.replaceState(null, "", location.pathname); setTimeout(password, 600); }
    } catch (e) { started = false; form("The Hub couldn't open. Check your connection and try again."); console.error(e); }
  }
  function account() {
    const box = document.getElementById("who"); if (!box) return setTimeout(account, 200);
    const link = (t, f) => { const b = document.createElement("button"); b.type = "button"; b.className = "btn link sm"; b.textContent = t; b.onclick = f; return b; };
    const add = () => { if (box.querySelector("[data-acct]")) return; const s = document.createElement("span"); s.dataset.acct = "1"; s.style.cssText = "margin-left:auto;display:flex;flex-direction:column;align-items:flex-end";
      s.append(link("QuickBooks", quickbooks), link("Password", password), link("Sign out", async () => { await sb.auth.signOut(); location.reload(); })); box.append(s); };
    new MutationObserver(add).observe(box, { childList: true }); add();
  }
  // QuickBooks: one person connects it once, in Intuit's own window; then it works for everyone.
  async function quickbooks() {
    const st = (await sb.rpc("hub_qbo_status")).data || {};
    if (st.connected && !confirm("QuickBooks is connected" + (st.by ? " (by " + st.by + ")" : "") + ". Connect it again?")) return;
    const { data } = await sb.auth.getSession();
    const r = await fetch(C.url + "/functions/v1/qbo-auth", { method: "POST", headers: { Authorization: "Bearer " + data.session.access_token, apikey: C.key } });
    const j = await r.json().catch(() => ({}));
    if (j.url) location.href = j.url; else alert(j.error || "QuickBooks couldn't be reached. Try again in a minute.");
  }
  // Back from Intuit: say how it went once, then tidy the address.
  { const m = /[?&]qbo=([^&#]*)/.exec(location.search); if (m) { const msg = decodeURIComponent(m[1]); history.replaceState(null, "", location.pathname + location.hash);
    setTimeout(() => alert(msg === "connected" ? "QuickBooks is connected to the Hub." : msg), 2500); } }
  function password() {
    const d = document.createElement("dialog"); d.style.cssText = "border:1px solid #CBD8D1;border-radius:10px;padding:24px;width:min(340px,90vw)";
    d.innerHTML = '<form><h2 style="margin:0 0 12px">'+(fromLink?"Set your password":"New password")+'</h2><input class="inp" type="password" autocomplete="new-password" minlength="12" required aria-label="New password" placeholder="At least 12 characters"><p class="small" role="status"></p><div class="actions"><button class="btn" type="submit">Save</button><button class="btn ghost" type="button">Cancel</button></div></form>';
    const f = d.querySelector("form"); f.onsubmit = async e => { e.preventDefault(); const r = await sb.auth.updateUser({ password: f.querySelector("input").value }); if (r.error) f.querySelector("p").textContent = r.error.message; else d.remove(); };
    d.querySelector("[type=button]").onclick = () => d.remove(); document.body.append(d); d.showModal();
  }
  $("f").addEventListener("submit", async e => { e.preventDefault(); $("b").disabled = true; $("msg").className = "ok"; say("Signing in…");
    const r = await sb.auth.signInWithPassword({ email: $("e").value.trim(), password: $("p").value });
    if (r.error) return form(/invalid/i.test(r.error.message) ? "That email and password don't match." : r.error.message); open(); });
  $("r").addEventListener("click", async () => { const email = $("e").value.trim();
    if (!email) return say("Type your email above, then press this again.");
    const r = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
    say(r.error ? r.error.message : "Check your email for a link to set a new password."); });
  sb.auth.onAuthStateChange((ev) => { if (ev === "SIGNED_OUT" && me) location.reload(); });
  sb.auth.getSession().then(({ data }) => data.session ? open() : form());
})();

/* Newer Hub available: checks every 3 minutes. A tab in the background reloads itself;
   an open tab shows a bar with Reload, so nobody keeps working on yesterday's version. */
(function () {
  let base = null, shown = false;
  const stamp = async () => { try { const r = await fetch("app.enc?h=" + Date.now(), { method: "HEAD", cache: "no-store" }); return r.ok ? (r.headers.get("last-modified") || r.headers.get("etag")) : null; } catch (e) { return null; } };
  const bar = () => { if (shown) return; shown = true; const d = document.createElement("div");
    d.setAttribute("role", "status");
    d.style.cssText = "position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:99999;display:flex;align-items:center;gap:14px;padding:12px 14px 12px 18px;border-radius:12px;background:#1B3D32;color:#fff;font:500 14px/1.3 Jost,system-ui,sans-serif;box-shadow:0 10px 30px rgba(16,38,33,.28)";
    const t = document.createElement("span"); t.textContent = "The Hub has been updated.";
    const b = document.createElement("button"); b.textContent = "Reload"; b.style.cssText = "border:0;border-radius:8px;padding:8px 14px;background:#fff;color:#1B3D32;font:600 13px Jost,system-ui,sans-serif;letter-spacing:.06em;text-transform:uppercase;cursor:pointer";
    b.onclick = () => location.reload(); d.append(t, b); document.body.append(d); };
  const check = async () => { const v = await stamp(); if (!v) return; if (!base) { base = v; return; } if (v === base) return; if (document.hidden) location.reload(); else bar(); };
  setTimeout(check, 4000); setInterval(check, 180000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) check(); });
})();
