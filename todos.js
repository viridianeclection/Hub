/* Puts the To Do's and calendar back to the original Hub look: The Morris drawing with each area below it.
   Takes out the later list, ring and table designs if the Hub page still carries them. Runs after website.js. */
(() => {
  const before = window.hubWebsite || (p => p);
  const cut = (p, a, b) => { const i = p.indexOf(a); if (i < 0) return p; const j = p.indexOf(b, i); return j < 0 ? p : p.slice(0, i) + p.slice(j); };
  window.hubWebsite = raw => {
    let p = before(raw);
    p = cut(p, "\n/* To Do's: thin progress lines */", "</style>");
    p = cut(p, "/* ---------- To Do's as thin progress lines ---------- */", "/* ---------- Calendar & My day ---------- */");
    return p.replace("  /* The building drawing is retired; the areas show on their own. */", () => "  top.firstChild.innerHTML=morrisSvg(items);mrWire(top.firstChild);wrap.append(top);"); };
})();
