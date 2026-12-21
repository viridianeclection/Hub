/* Serves the Hub's private files and pictures to a signed-in person. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
async function login() {
  for (const c of await self.clients.matchAll({ type: "window", includeUncontrolled: true })) {
    const t = await new Promise(r => { const ch = new MessageChannel(); ch.port1.onmessage = e => r(e.data); c.postMessage("hub-token", [ch.port2]); setTimeout(() => r(null), 1500); });
    if (t) return t; }
  return null; }
self.addEventListener("fetch", e => {
  const base = new URL(self.registration.scope), u = new URL(e.request.url);
  if (u.origin !== base.origin || e.request.method !== "GET" || !u.pathname.startsWith(base.pathname)) return;
  const p = u.pathname.slice(base.pathname.length), blob = /^_blob\/([\w-]+)$/.exec(p), art = /^art\/[\w\/.-]+$/.test(p) && !p.includes("..");
  if (!blob && !art) return;
  e.respondWith((async () => {
    const t = await login(); if (!t) return new Response("Sign in to the Hub first.", { status: 401 });
    const get = path => fetch(t.url + "/storage/v1/object/authenticated/" + path, { headers: { apikey: t.key, authorization: "Bearer " + t.token } });
    let r = await get(blob ? "hub-files/" + blob[1] : "hub-app/" + p);
    // Files copied over from the old Hub sit at the top of hub-app; new uploads go to hub-files
    if (!r.ok && blob) r = await get("hub-app/" + blob[1]);
    if (!r.ok) return new Response("Not found", { status: 404 });
    let type = (r.headers.get("content-type") || "").split(";")[0], body = r.body;
    // Files dragged in without a name ending come back untyped; tell PDFs and photos apart by their first bytes
    if (!type || /octet-stream/.test(type)) {
      const buf = new Uint8Array(await r.arrayBuffer()), sig = String.fromCharCode(...buf.slice(0, 12));
      type = sig.startsWith("%PDF") ? "application/pdf" : buf[0] === 0xff && buf[1] === 0xd8 ? "image/jpeg" : sig.startsWith("\x89PNG") ? "image/png" : sig.slice(4, 12) === "ftypheic" ? "image/heic" : "application/octet-stream";
      body = buf; }
    const h = new Headers({ "content-type": type || "application/octet-stream", "x-content-type-options": "nosniff", "cache-control": "private, max-age=3600" });
    // Only pictures, PDFs and plain text open in the page; anything else downloads
    if (!/^(image\/(png|jpe?g|gif|webp|avif|heic)|application\/(pdf|json)|text\/(plain|csv))$/.test(type)) { h.set("content-disposition", "attachment"); h.set("content-security-policy", "sandbox"); }
    return new Response(body, { headers: h }); })());
});
