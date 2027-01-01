/* Phones and small tablets: one slim bar (menu, logo, bell) and a side menu that slides in from the left.
   Runs after website.js and todos.js. Desktop is untouched. */
(() => {
  const before = window.hubWebsite || (p => p);
  const css = `
.mbar,.mscrim,.mclose{display:none}
@media (max-width:900px){
  html,body{overflow-x:hidden}
  body .app{grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr);height:100vh;height:100dvh}
  body .main{min-width:0;grid-row:2;overflow-x:hidden}
  .mbar{display:grid;grid-template-columns:48px 1fr 48px;align-items:center;grid-row:1;height:78px;padding:0 10px;background:var(--page);border-bottom:1px solid var(--line)}
  .mbar svg.logo{width:124px;height:auto;display:block;justify-self:center}
  .mbtn{all:unset;box-sizing:border-box;width:48px;height:48px;display:flex;align-items:center;justify-content:center;cursor:pointer;color:var(--bottle);border-radius:8px;-webkit-tap-highlight-color:transparent}
  .mbtn:active{background:var(--mist2)}.mbtn:focus-visible{outline:2px solid var(--viridian);outline-offset:-2px}
  .mbtn svg{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round}
  body .nt{top:17px;right:12px}
  body .side{position:fixed;top:0;left:0;bottom:0;z-index:166;width:min(320px,86vw);flex-direction:column;flex-wrap:nowrap;align-items:stretch;gap:14px;padding:18px 12px calc(20px + env(safe-area-inset-bottom));border-right:1px solid var(--line);border-bottom:0;overflow-x:hidden;overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;transform:translateX(-102%);visibility:hidden;transition:transform .26s cubic-bezier(.2,.7,.2,1),visibility 0s .26s}
  body.menu-open .side{transform:none;visibility:visible;transition:transform .26s cubic-bezier(.2,.7,.2,1);box-shadow:12px 0 40px rgba(16,38,33,.18)}
  .mclose{display:flex;position:absolute;top:10px;right:8px}
  body .side .brand{flex-direction:column}body .side .brand .logo{width:150px}
  body .nav{flex-direction:column;flex-wrap:nowrap;width:100%}body .nav .sep{display:block}
  body .nav a{padding:12px;min-height:46px;font-size:13px;letter-spacing:.12em}
  body .nav-g{display:block}body .nav-gh{display:flex;min-height:46px;font-size:11.5px}
  body .nav-gb{display:flex}body .nav-gb[hidden]{display:none}
  body .who{display:flex;flex:none}
  .mscrim{display:block;position:fixed;inset:0;z-index:165;background:rgba(16,38,33,.34);opacity:0;pointer-events:none;transition:opacity .26s}
  body.menu-open .mscrim{opacity:1;pointer-events:auto}
  body .head{flex-wrap:wrap}body .head>*{min-width:0;max-width:100%}body .actions{flex-wrap:wrap}
  body .tbl-wrap{max-width:100%;overflow-x:auto}
  /* Pages: less scrolling to reach the work */
  body .wrap{padding:16px 16px calc(72px + env(safe-area-inset-bottom))}
  body .head{gap:12px;margin-bottom:0;align-items:center}
  body .head .lede:not(:has(button)){display:none}body .lede{font-size:17px;line-height:1.35}
  body h1{font-size:27px;line-height:1.15}
  body .stats{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-bottom:22px}
  body .stat{gap:10px;padding:12px;align-items:flex-start;min-width:0}body .stat>div{min-width:0}
  body .stat .ic{width:30px;height:30px}body .stat .ic svg.i{width:16px;height:16px}
  body .stat .n{font-size:21px;overflow-wrap:anywhere}body .stat .l{font-size:10px;letter-spacing:.08em;line-height:1.35}
  body .btn{min-height:42px}body .btn.link{min-height:0}body .btn.sm{min-height:38px}
  body .panel{padding:16px 14px}
  /* Tab rows slide sideways on one line */
  body .seg{display:flex;max-width:100%;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch}body .seg::-webkit-scrollbar{display:none}
  body .seg>button{flex:1 0 auto;white-space:nowrap;min-height:42px}
  body .toolbar{gap:8px}body .toolbar>.search{flex:1 0 100%;max-width:none}body .toolbar>.seg{flex:1 1 100%}body .toolbar>select{flex:1 1 40%;min-width:0;max-width:none;min-height:42px}
  /* Orders read as cards */
  body .tbl-wrap:has(td .next){border:0;box-shadow:none;background:none;overflow:visible}
  .tbl-wrap:has(td .next) table,.tbl-wrap:has(td .next) tbody{display:block;width:100%;min-width:0}.tbl-wrap:has(td .next) thead{display:none}
  .tbl-wrap:has(td .next) tr{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:3px 12px;padding:13px 14px;margin-bottom:10px;border:1px solid var(--line);border-radius:10px;background:var(--page)}
  body .tbl-wrap:has(td .next) td{display:block;padding:0;border:0;min-width:0;text-align:left;white-space:normal}
  .tbl-wrap:has(td .next) td:nth-child(3){order:1}body .tbl-wrap:has(td .next) td:nth-child(4){order:2;text-align:right;font-weight:500}
  .tbl-wrap:has(td .next) td:nth-child(1){order:3}body .tbl-wrap:has(td .next) td:nth-child(2){order:4;text-align:right}.tbl-wrap:has(td .next) td:nth-child(5){order:5;grid-column:1/-1;margin-top:5px}
  .tbl-wrap:has(td .next) td:nth-child(1) .sm{display:inline;margin-left:8px}
  body .process{grid-template-columns:repeat(6,minmax(0,1fr))}body .step{grid-column:span 2;padding:10px 10px 12px;gap:4px}body .step:nth-child(n+4){grid-column:span 3;border-top:1px solid var(--line)}
  body .step .no{display:none}body .step .nm{font-size:10.5px;letter-spacing:.06em;gap:6px}body .step .ct2{font-size:21px}
  body .board{grid-auto-columns:82%;scroll-snap-type:x proximity}body .board>.col{scroll-snap-align:start}
  /* Team chat: people and channels in one sliding row, conversation below */
  body .ch{grid-template-columns:minmax(0,1fr);gap:10px}body .ch>*{min-width:0}
  body .ch-chs{flex-flow:row nowrap;overflow-x:auto;gap:6px;scrollbar-width:none;align-items:center}body .ch-chs>*{flex:0 0 auto}body .ch-chs .ch-sec{display:none}
  body .ch-chs .ch-row{width:auto;max-width:190px;border:1px solid var(--line)}body .ch-chs .ch-rp{display:none}body .ch-chs .ch-ng{flex:0 0 260px}
  body .ch-main{height:calc(100dvh - 270px);min-height:360px}body .ch-m{max-width:88%}
  body .head>.actions{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;padding:2px}body .head>.actions>*{flex:none}body .head>.actions::-webkit-scrollbar,body .famtabs::-webkit-scrollbar,body .ch-chs::-webkit-scrollbar{display:none}
  body .head .btn{padding-left:13px;padding-right:13px;letter-spacing:.1em}
  body .famtabs{flex-wrap:nowrap;overflow-x:auto;overflow-y:hidden;scrollbar-width:none;margin-bottom:14px}body .famtabs a{flex:none;padding:11px 10px;letter-spacing:.08em}
  body .rolo-track{height:400px}
  /* Wide lists read as labelled cards */
  table.mcards,table.mcards>tbody{display:block;width:100%;min-width:0}table.mcards>thead{display:none}
  body .tbl-wrap:has(>table.mcards){border:0;box-shadow:none;background:none;overflow:visible}
  table.mcards>tbody>tr{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px 14px;padding:13px 14px;margin-bottom:10px;border:1px solid var(--line);border-radius:10px;background:var(--page)}
  body table.mcards>tbody>tr>td{display:block;padding:0;border:0;min-width:0;width:auto;text-align:left;white-space:normal;overflow-wrap:anywhere}
  body table.mcards>tbody>tr>td:first-child,body table.mcards>tbody>tr>td[colspan]{grid-column:1/-1}table.mcards>tbody>tr>td:first-child{font-weight:500;font-size:15px}
  table.mcards>tbody>tr>td:empty{display:none}
  table.mcards>tbody>tr>td[data-l]:not(:first-child)::before{content:attr(data-l);display:block;font-size:10px;letter-spacing:.1em;text-transform:uppercase;color:var(--muted);margin-bottom:1px}
  body .sect-h{flex-wrap:wrap}body .sect-h>*{min-width:0;max-width:100%}body .sect-h .actions .btn,body .sect-h>.btn{white-space:normal}
  body .main .btn{white-space:normal;max-width:100%}body .head .btn{white-space:nowrap}
  body .mo-tbl{display:block;max-width:100%;overflow-x:auto}
  body .modal,body .drawer{width:100%;height:100dvh}
  /* iPhones zoom the page in when a field's text is under 16px */
  body input:not([type=checkbox]):not([type=radio]):not([type=range]),body select,body textarea{font-size:16px}
}
@media (max-width:900px) and (prefers-reduced-motion:reduce){body .side,body.menu-open .side,.mscrim{transition:none}}
@media print{.mbar,.mscrim{display:none!important}}
`;
  const run = () => {
    const app = document.querySelector(".app"), side = document.querySelector(".side"), main = document.getElementById("main");
    if (!app || !side || !main || document.querySelector(".mbar")) return;
    const small = matchMedia("(max-width:900px)"), body = document.body;
    const button = (cls, label, path) => { const b = document.createElement("button"); b.type = "button"; b.className = cls; b.setAttribute("aria-label", label);
      b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + path + '"/></svg>'; return b; };
    const bar = document.createElement("header"); bar.className = "mbar";
    const menu = button("mbtn", "Open menu", "M4 7h16M4 12h16M4 17h16"), close = button("mbtn mclose", "Close menu", "M6 6l12 12M18 6L6 18");
    side.id = side.id || "side-menu"; side.setAttribute("aria-label", "Menu");
    menu.setAttribute("aria-controls", side.id); menu.setAttribute("aria-expanded", "false");
    bar.append(menu); const logo = side.querySelector("svg.logo"); if (logo) bar.append(logo.cloneNode(true));
    const scrim = document.createElement("div"); scrim.className = "mscrim";
    app.prepend(bar); side.prepend(close); app.append(scrim);
    const set = (open, focus) => {
      open = open && small.matches; body.classList.toggle("menu-open", open); menu.setAttribute("aria-expanded", String(open));
      side.inert = small.matches && !open; main.inert = open; bar.inert = open;
      if (open) { const on = side.querySelector(".nav a.on"); if (on) on.scrollIntoView({ block: "nearest" }); close.focus({ preventScroll: true }); }
      else if (focus && small.matches) menu.focus({ preventScroll: true }); };
    menu.onclick = () => set(true); close.onclick = () => set(false, true); scrim.onclick = () => set(false, true);
    side.addEventListener("click", e => { if (e.target.closest(".nav a")) set(false); });
    addEventListener("hashchange", () => set(false));
    document.addEventListener("keydown", e => { if (e.key === "Escape" && body.classList.contains("menu-open")) set(false, true); });
    // After each redraw: label list cards, and keep sliding rows where they were with the chosen tab in view
    const rows = new Map(), SLIDE = ".seg,.ch-chs,.famtabs";
    const tidy = () => { if (!small.matches) return;
      main.querySelectorAll(".tbl-wrap>table:not(.mcards)").forEach(t => { const heads = [...t.querySelectorAll("thead th")];
        if (heads.length < 4 || t.querySelector("td .next") || heads.some(x => x.onclick || x.querySelector("button,input"))) return;
        t.classList.add("mcards");
        t.querySelectorAll("tbody>tr").forEach(r => { if (r.cells.length === heads.length) [...r.cells].forEach((c, i) => { const l = heads[i].textContent.trim(); if (l) c.dataset.l = l; }); }); });
      main.querySelectorAll(SLIDE).forEach((el, i) => { if (el.scrollWidth <= el.clientWidth + 1) return;
        const key = location.hash + i, on = el.querySelector(".on"), name = on ? on.textContent : "", was = rows.get(key);
        if (was && was.name === name) el.scrollLeft = was.left;
        else if (on) el.scrollLeft = on.offsetLeft - el.offsetLeft - (el.clientWidth - on.offsetWidth) / 2;
        rows.set(key, { name, left: el.scrollLeft });
        if (!el.dataset.slide) { el.dataset.slide = "1"; el.addEventListener("scroll", () => rows.set(key, { name, left: el.scrollLeft }), { passive: true }); } }); };
    new MutationObserver(tidy).observe(main, { childList: true }); small.addEventListener("change", tidy); tidy();
    let x = 0, y = 0;
    side.addEventListener("touchstart", e => { x = e.touches[0].clientX; y = e.touches[0].clientY; }, { passive: true });
    side.addEventListener("touchend", e => { const dx = e.changedTouches[0].clientX - x, dy = e.changedTouches[0].clientY - y; if (dx < -60 && Math.abs(dy) < 50) set(false, true); }, { passive: true });
    small.addEventListener("change", () => set(false)); set(false);
  };
  const block = "<!-- phone side menu --><style>" + css + "</style><script>(" + run + ")();<\/script>\n";
  window.hubWebsite = raw => { const p = before(raw), i = p.lastIndexOf("</body>"); return i < 0 || p.includes("<!-- phone side menu -->") ? p : p.slice(0, i) + block + p.slice(i); };
})();
