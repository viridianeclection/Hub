/* Puts the To Do's and calendar back to the original Hub look: The Morris drawing with each area below it.
   Takes out the later list, ring and table designs if the Hub page still carries them. Runs after website.js. */
(() => {
  const before = window.hubWebsite || (p => p);
  const cut = (p, a, b) => { const i = p.indexOf(a); if (i < 0) return p; const j = p.indexOf(b, i); return j < 0 ? p : p.slice(0, i) + p.slice(j); };
  // Analytics: show the newest days Google is still counting, next to the finished ones.
  const fresh = [["k.push([\"Clicks from Google\",trNum(G.total.clicks),G.prev?trVs(G.total.clicks,G.prev.clicks):\"\"]", "k.push([\"Clicks from Google\",trNum(G.total.clicks),(G.prev?trVs(G.total.clicks,G.prev.clicks):\"\")+(trFresh(G)?\". Plus \"+trNum(trFresh(G))+\" since \"+fmtDate(G.to):\"\")]"], ["\". Google finishes counting searches 2 to 3 days late\"", "\", the days Google has finished counting\""], ["h(\"p\",{class:\"tr-say\"},trNum(G.total.clicks)+\" clicks from Google search, \"+trVs(G.total.clicks,G.prev.clicks)+\".\"),", "h(\"p\",{class:\"tr-say\"},trNum(G.total.clicks)+\" clicks from Google search, \"+trVs(G.total.clicks,G.prev.clicks)+\".\"),\n      (G.fresh||[]).length?h(\"p\",{style:\"margin:0 0 12px\"},\"Newest days, still being counted: \",G.fresh.map((r,i)=>[i?\" · \":\"\",fmtDate(r.d)+\" \",h(\"b\",null,trNum(r.c)+\" click\"+(r.c===1?\"\":\"s\")),i===G.fresh.length-1?\" so far\":\"\"])):null,"], ["function trKpis(G,V){", "/* Clicks since the last finished day; Google is still counting these, so they stay out of the comparison. */\nconst trFresh=G=>(G.fresh||[]).reduce((n,r)=>n+r.c,0);\nfunction trKpis(G,V){"]];
  window.hubWebsite = raw => {
    let p = before(raw);
    p = cut(p, "\n/* To Do's: thin progress lines */", "</style>");
    p = cut(p, "/* ---------- To Do's as thin progress lines ---------- */", "/* ---------- Calendar & My day ---------- */");
    if (!p.includes("const trFresh=") && fresh.every(([x]) => p.split(x).length === 2)) for (const [x, y] of fresh) p = p.split(x).join(y);
    return p.replace("  /* The building drawing is retired; the areas show on their own. */", () => "  top.firstChild.innerHTML=morrisSvg(items);mrWire(top.firstChild);wrap.append(top);"); };
})();
