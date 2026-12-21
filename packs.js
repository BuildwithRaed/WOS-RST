// WOS RST: the Packs page, My packs and the Pack calendar.
// Loaded by app.js the first time one of those pages opens (loadCode("packs"),
// pageCodeReady), so visitors who never open them don't download it. A plain script:
// its functions and variables join app.js's. Only names used by these pages alone
// live here; anything another page (or admin.js / scan.js / the planner worker) uses
// stays in app.js. The site loads the packed copy packs.min.js (tools/stamp.js).
window.PACKS_BUILD = "ef4c9fa8c5";

// A one-time flag ("…_seeded"): like loadCalcState, but a failed read counts
// as "already done", so a network error can never make the Packs pages
// create the starter tables / templates a second time.
async function calcFlagSet(calcName) {
  await preloadCalcStates();
  if (CALC_STATE_CACHE && CALC_STATE_CACHE_USER === USER_ID && (CALC_STATE_CACHE[calcName] != null || !calcNotPreloaded(calcName))) return CALC_STATE_CACHE[calcName] != null;
  try {
    const rows = await sb(`calc_state?user_id=eq.${USER_ID}&calc_name=eq.${encodeURIComponent(calcName)}&select=calc_name`);
    return !Array.isArray(rows) || rows.length > 0;
  } catch (err) {
    return true;
  }
}




// ============================================================
// PACKS PAGE
// ============================================================
// Visitors: the dates of the packs the admin lets them change (their state's
// calendar, or when they start a card). Saved to their account.
let MY_DATES_PREVIEW_OPEN = (() => { try { return localStorage.getItem("my_pack_dates_open") === "1"; } catch (e) { return false; } })();
// ---- My packs -------------------------------------------------------------
const MP_PRICE_STEPS = [0.99, 2.99, 4.99, 9.99, 19.99, 49.99, 99.99];
function mpNum(v) { const n = parseFloat(String(v == null ? "" : v).replace(/[^0-9.-]/g, "")); return Number.isFinite(n) ? n : 0; }
function mpGems(price) { const k = Math.round(price * 100) / 100; return MP_GEMS[k] != null ? MP_GEMS[k] : Math.round((price + 0.01) * 500); }
let MY_PACKS_OPEN = new Set();
let MY_PACKS_SAVE_T = null;
function mpSaveSoon() { clearTimeout(MY_PACKS_SAVE_T); MY_PACKS_SAVE_T = setTimeout(() => { saveMyPacks(); }, 400); }
// Admin, once: copies Wishfull, Mix & Match and Lunar Amber Pack into the
// "Pack templates" category (a snapshot; your real tables stay separate).
async function packSeedTemplates(tables) {
  let made = 0, order = tables.length;
  for (const src of PACK_TEMPLATE_SOURCES) {
    const from = tables.find((tb) => src.from.some((n) => String(tb.title || "").trim().toLowerCase() === n.toLowerCase()));
    if (!from) continue;
    const payload = { title: src.title, columns: from.columns.slice(), rows: from.rows.map((r) => ({ ...r, cells: (r.cells || []).slice() })), sort_order: order++, scale_enabled: false, updated_at: new Date().toISOString() };
    try {
      const [saved] = await sb(`pack_tables`, { method: "POST", body: JSON.stringify({ user_id: USER_ID, ...payload }) });
      const l = JSON.parse(JSON.stringify(PACK_LINKS[String(from.id)] || { priceCol: 0, cols: {} }));
      delete l.linkSet; delete l.visitorDate; delete l.hideVisitors; delete l.dateWith; delete l.eventName;
      PACK_LINKS[String(saved.id)] = { ...l, group: PACK_TEMPLATE_GROUP, pages: [] };
      made++;
    } catch (e) { /* skip this one */ }
  }
  if (made) await savePackLinks();
  return made;
}
let PKB_OPEN_PENDING = null; // admin: the Packs page opens this pack's window once drawn
function mpIconHtml(name) {
  if (!name) return "";
  const icon = itemRegIcon(name) || (String(name).toLowerCase() === "gems" ? MATERIAL_ICONS.gems : "") || bpIcon({ name }) || materialIconSrc(name) || "";
  return icon ? `<img src="${esc(icon)}" alt="" loading="lazy" />` : "";
}
function mpRowIcon(names) { for (const n of names) { const h = mpIconHtml(n); if (h) return h; } return "&#127873;"; }
// The columns that are items (not the price, not Gems).
function mpItemCols(columns, link) {
  const pc = typeof link.priceCol === "number" ? link.priceCol : 0;
  const gc = columns.findIndex((c) => /gem/i.test(String(c || "")));
  return columns.map((_, ci) => ci).filter((ci) => ci !== pc && ci !== gc);
}
function mpWhenText(link) {
  const r = link.reset;
  if (r == null || r === "") return "";
  if (r === "unlimited") return t("pack_reset_unlimited");
  if (r === "once" || r >= PACK_ONE_TIME_DAYS) return t("pack_reset_once");
  if (packStackInfo(r)) return packStackText(r);
  const p = PACK_RESET_PRESETS.find((x) => x.days === r);
  return p ? t("pack_reset_" + p.key) : `${t("pack_reset_every")} ${r}${t("pack_days_short")}`;
}
function mpKindText(link) { return t("mp_kind_" + packTemplateKind(link)); }
// Plain names for the kinds (the person never sees the word "template").
const MP_KIND_KEYS = { regular: ["mpn_ladder", "mpn_ladder_d"], wishful: ["mpn_wishful", "mpn_wishful_d"], mixmatch: ["mpn_mix", "mpn_mix_d"] };
function mpKindName(link) { return t(MP_KIND_KEYS[packTemplateKind(link)][0]); }
function mpPagesUsed(link) {
  const pages = Array.isArray(link.pages) ? link.pages : [];
  const names = PACK_PAGE_GROUPS.filter((g) => g.pages.some((k) => pages.includes(k))).map(packGroupLabel);
  return names.length ? names : [t("mp_all_pages")];
}
// My packs cards (step 164): the Packs page's card look (pkl-card): picture, title, how
// often · kind, the shown step's items as boxes (Gems first), the price box (▾ = another
// step, for the visit), Count in Budgets. o = { id, title, tb (columns, rows), link, names }.
const MPK_STEP = new Map(); // pack id -> shown step (for the visit)
let MPK_QUERY = "";
function mpkAmt(name, n) {
  if (/\(minutes\)\s*$/i.test(String(name || ""))) { const m = Number(n) || 0; if (m < 60) return `${Math.round(m)}m`; const h = m / 60; if (h > 99) { const tot = Math.round(h), d = Math.floor(tot / 24), r = tot % 24; return r ? `${d}d ${r}h` : `${d}d`; } return `${Math.round(h * 10) / 10}h`; }
  const v = Number(n) || 0;
  if (v >= 1e6) return `${Math.round(v / 1e5) / 10}M`;
  if (v >= 1e4) return `${Math.round(v / 1000)}K`;
  return (Math.round(v * 100) / 100).toLocaleString(LANG === "en" ? undefined : LANG);
}
function mpkBox(name, n, cls) {
  const tm = pkSpeedTime(name), label = materialDisplayName(name) || name;
  const ic = tm ? (pkItemIcon(name) ? `<img src="${esc(pkItemIcon(name))}" alt="" loading="lazy" />` : "") : pkIconHtml(name) || mpIconHtml(name);
  return `<span class="pkl-bx${cls || ""}${tm ? " spd" : ""}" title="${esc(label)}: ${esc(mpkAmt(name, n))}">${tm ? `<i class="pkl-tm">${esc(tm)}</i>` : ""}${ic || `<i class="pkd-cn">${esc(label)}</i>`}<b>${esc(mpkAmt(name, n))}</b></span>`;
}
// The steps of a pack: rows with a price, each with its price in the shown currency.
function mpkSteps(o) {
  const pc = typeof o.link.priceCol === "number" ? o.link.priceCol : 0;
  return (o.tb.rows || []).map((r, ri) => ({ r, ri, p: mpNum((r.cells || [])[pc]) })).filter((x) => String(((x.r.cells || [])[pc]) ?? "").trim() !== "")
    .map((x) => ({ ...x, n: x.p > 0 ? Number(packConvert(x.p, o.link.currency).n) || 0 : 0 }));
}
const mpkBare = (n) => bidiNum(Number(n || 0).toLocaleString(LANG === "en" ? undefined : LANG, { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
// A pack with options on My packs (one table per option, one linkSet): one card, the options as
// chips (MPK_OPT = the option shown, for the visit), "N options", one Count in Budgets tick for all.
const MPK_OPT = new Map();
function mpCardHtml(o0, set) {
  const o = set ? set.list[Math.min(MPK_OPT.get(set.lead) || 0, set.list.length - 1)] : o0;
  const steps = mpkSteps(o), si = Math.min(Math.max(0, MPK_STEP.get(o.id) || 0), Math.max(0, steps.length - 1)), st = steps[si];
  const cols = o.tb.columns || [];
  const gc = cols.findIndex((c) => /gem/i.test(String(c || "")));
  const bx = [];
  if (st && gc >= 0 && mpNum(st.r.cells[gc]) > 0) bx.push(mpkBox("Gems", mpNum(st.r.cells[gc]), " gm"));
  if (st) mpItemCols(cols, o.link).forEach((ci, k) => { const v = mpNum((st.r.cells || [])[ci]); if (v > 0) bx.push(mpkBox(o.names[k] || String(cols[ci] || ""), v, "")); });
  const boxes = bx.length > 6 ? bx.slice(0, 5).join("") + `<span class="pkl-bx more"><b>+${bx.length - 5}</b></span>` : bx.join("");
  const pos = steps.filter((x) => x.n > 0).map((x) => x.n), lo = pos.length ? Math.min(...pos) : 0, hi = pos.length ? Math.max(...pos) : 0;
  const range = !pos.length ? "" : hi > lo ? `${mpkBare(lo)} – ${mpkBare(hi)}` : mpkBare(lo);
  const pTxt = !st ? "—" : st.n > 0 ? mpkBare(st.n) : t("pkb_free"), many = steps.length > 1;
  const pbox = `<${many ? `button type="button" data-mpkstep="${esc(o.id)}" aria-haspopup="true"` : "span"} class="pkl-pb${si > 0 ? " sel" : ""}"><b>${esc(pTxt)}${many ? '<u aria-hidden="true">&#9662;</u>' : ""}</b><small>${esc(range)}</small></${many ? "button" : "span"}>`;
  const sub = [mpWhenText(o.link), mpKindText(o.link)].filter(Boolean).join(" · ");
  const all = set ? set.list : [o];
  const q = all.flatMap((x) => [x.title, ...x.names.map((n) => `${n} ${materialDisplayName(n) || ""}`)]).join(" ").toLowerCase();
  const inB = all.some((x) => x.inB);
  const title = set ? set.name : o.title;
  const pic = set ? `<span class="pkl-stk">${all.slice(0, 3).map((x) => `<span>${mpRowIcon(x.names)}</span>`).join("")}</span>` : `<span class="pkl-pic">${mpRowIcon(o.names)}</span>`;
  const chips = set ? `<span class="pkl-tags"><span class="pkl-ochs">${all.map((x, i) => `<button type="button" class="pkl-och${x === o ? " on" : ""}" data-mpkopt="${esc(set.lead)}|${i}" aria-pressed="${x === o}">${esc(x.opt)}</button>`).join("")}</span><em class="pkb-bdg">${esc(t("pkl_n_opts").replace("{n}", all.length))}</em></span>` : "";
  const small = set && !many && st ? t("pkl_one_price") : range;
  const pbox2 = set ? pbox.replace(`<small>${esc(range)}</small>`, `<small>${esc(small)}</small>`) : pbox;
  return `<div class="pkl-card mpk-card${inB ? "" : " pkb-off"}" data-mprow="${esc(o.id)}"${set ? ` data-mpkset="${esc(set.lead)}"` : ""} data-mpkq="${esc(q)}" role="button" tabindex="0">
    <div class="pkl-l"><div class="pkl-rt">${pic}<div class="pkl-cm"><b>${esc(title)}</b>${sub ? `<small class="pkl-src mpk-sub">${esc(sub)}</small>` : ""}${chips}${o.used.length ? `<small class="mpk-used">${esc(o.used.join(" · "))}</small>` : ""}</div></div>${boxes ? `<div class="pkl-bxs">${boxes}</div>` : ""}</div>
    <div class="pkl-r">${si > 0 ? `<small class="pkl-stl">${esc(t("pkl_step_of").replace("{n}", si + 1).replace("{m}", steps.length))}</small>` : ""}${pbox2}<label class="pkb-tk mpk-tk" title="${esc(t("pk_in_budgets_hint"))}"><input type="checkbox" data-mpbud="${esc(o.id)}"${set ? ` data-mpbudset="${esc(all.map((x) => x.id).join(","))}"` : ""} ${inB ? "checked" : ""} aria-label="${esc(t("pk_in_budgets"))}" /></label></div>
  </div>`;
}
// A copy of a template with the chosen items: the price and Gems columns stay
// (with every row's price and Gems), the item columns become `items` (amounts
// kept for an item that stays, empty for a new one).
function mpBuildFromTemplate(tb, link, items) {
  const pc = typeof link.priceCol === "number" ? link.priceCol : 0;
  const gc = tb.columns.findIndex((c) => /gem/i.test(String(c || "")));
  const itemIdx = tb.columns.map((_, ci) => ci).filter((ci) => ci !== pc && ci !== gc);
  const at = itemIdx.length ? itemIdx[0] : (gc >= 0 ? gc : tb.columns.length);
  const out = [];
  let put = false;
  const putItems = () => { if (put) return; put = true; items.forEach((it) => out.push({ name: it.name, src: it.from != null && it.from >= 0 ? it.from : -1 })); };
  tb.columns.forEach((c, ci) => { if (ci === pc || ci === gc) { if (ci >= at) putItems(); out.push({ name: c, src: ci }); } });
  putItems();
  const map = {};
  out.forEach((o, i) => { if (o.src >= 0) map[o.src] = i; });
  const l = { ...link, priceCol: map[pc] != null ? map[pc] : 0, cols: {} };
  if (l.daily && Array.isArray(l.daily.cols)) l.daily = { ...l.daily, cols: l.daily.cols.filter((n) => map[n] != null).map((n) => map[n]) };
  return {
    columns: out.map((o) => o.name),
    rows: tb.rows.map((r) => ({ ...r, cells: out.map((o) => (o.src >= 0 ? String((r.cells || [])[o.src] ?? "") : "")) })),
    link: l,
  };
}
// Admin: a pack of yours opens in the Packs window (its editor lives there).
// The window takes the Packs page's history entry, so Back returns to My packs.
// A new pack with options: the Packs page opens on its category with the pack window (its tabs).
let PKB_INFO_PENDING = null;
function mpOpenSetOnPacks(leadId) {
  PKB_INFO_PENDING = "ev:" + String(leadId);
  const g = packLinkFor(leadId).group;
  try { localStorage.setItem("packs_filter", g ? "cat:" + g : "all"); } catch (e) { /* blocked */ }
  goToTab("packs");
}
function mpOpenOnPacks(id) {
  PKB_OPEN_PENDING = String(id);
  const g = packLinkFor(id).group;
  try { localStorage.setItem("packs_filter", g ? "cat:" + g : "all"); } catch (e) { /* blocked */ }
  goToTab("packs");
}
async function renderMyPacksPageMain() {
  const seq = RENDER_SEQ;
  const hs = history.state;
  MPW_OPEN = hs && hs.tab === "mypacks" && hs.mpw ? String(hs.mpw) : null;
  // Step 164: the same header as the Packs page (Marketplace, All | Mine, 📅).
  content.innerHTML = `
    <div class="page-head"><div><h2>${esc(t("mp_title"))}</h2><p class="desc">${esc(IS_OWNER ? t("mp_page_desc_admin") : t("mpk_desc"))}</p></div>
      <div class="pkb-hbtns pkl-hbtns">
        ${pgSwShown("packs") ? `<span class="pkl-seg" role="tablist"><button type="button" role="tab" aria-selected="false" data-pgswgo="packs">${esc(t("pkl_all"))}</button><button type="button" role="tab" aria-selected="true" class="on" data-pklmine>${esc(t("pkl_mine"))}</button></span>` : ""}
        ${hiddenForVisitor("page", "packcalendar") ? "" : `<button type="button" class="pkl-hb pkl-calb" id="mpkCalendarBtn" aria-label="${esc(t("pkl_cal"))}" title="${esc(t("pkl_cal"))}">&#128197;</button>`}
      </div></div>
    <div id="myPacksBody"><div class="empty">Loading&hellip;</div></div>`;
  { const cb = document.getElementById("mpkCalendarBtn"); if (cb) cb.addEventListener("click", () => { PACK_CAL_FROM_PACKS = true; goToTab("packcalendar"); }); }
  const [loaded] = await Promise.all([
    packTablesRows(),
    ensurePackLinks(),
  ]);
  if (seq !== RENDER_SEQ || TAB !== "mypacks") return;
  let all = (loaded || []).filter((tb) => IS_OWNER || !packLinkFor(tb.id).hideVisitors);
  let templates = all.filter((tb) => packLinkFor(tb.id).template);
  if (IS_OWNER && !templates.length && !(await calcFlagSet("pack_templates_seeded"))) {
    if (seq !== RENDER_SEQ) return;
    const made = await packSeedTemplates(all);
    saveCalcState("pack_templates_seeded", { at: Date.now(), made });
    if (seq !== RENDER_SEQ) return;
    if (made) { toast(`${made} ${t("mp_templates_added")}`); return renderMyPacksPage(); }
  }
  PACK_TABLES_ALL = PACK_TABLES_ALL || all;
  renderMyPacks(document.getElementById("myPacksBody"), templates, renderMyPacksPage, all);
}
function renderMyPacks(el, templates, rerenderPage, allTables) {
  if (!el) return;
  const own = IS_OWNER;
  const limit = packMyPacksLimit();
  const mine = own ? (allTables || []).filter((tb) => packLinkForBase(tb.id).group === PACK_MINE_GROUP) : MY_PACKS;
  const used = mine.length, full = !own && used >= limit;
  const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 100;
  if (MPW_OPEN && (own || !packMineFind(MPW_OPEN))) MPW_OPEN = null;
  const cardData = new Map(), setData = new Map();
  const objs = mine.map((tb) => {
    const link = own ? packLinkForBase(tb.id) : (tb.link || {});
    const eff = own ? packEffectiveCols(tb) : [];
    const names = mpItemCols(tb.columns, link).map((ci) => eff[ci] || String(tb.columns[ci] || ""));
    const o = { id: String(tb.id), title: tb.title, tb, names, link, used: mpPagesUsed(link), inB: packInBudgets(tb.id) };
    cardData.set(o.id, o);
    return o;
  });
  // tables of one pack with options (same linkSet, option): one card, in the order they were made
  objs.forEach((o) => {
    const ls = o.link.option && o.link.linkSet ? String(o.link.linkSet) : "";
    if (!ls) return;
    const mates = objs.filter((x) => x.link.option && String(x.link.linkSet || "") === ls);
    if (mates.length < 2 || setData.has(ls)) return;
    const pre = (x) => { const s2 = String(x.title || ""), i = s2.indexOf(":"); return i > 0 ? s2.slice(0, i).trim() : ""; };
    const p0 = pre(mates[0]), name = p0 && mates.every((x) => pre(x) === p0) ? p0 : mates[0].title;
    mates.forEach((x) => { x.opt = p0 && pre(x) === p0 ? String(x.title).slice(String(x.title).indexOf(":") + 1).trim() || x.title : x.title; x.inSet = ls; });
    setData.set(ls, { lead: ls, name, list: mates });
  });
  const rowsHtml = objs.map((o) => (o.inSet ? (setData.get(o.inSet).list[0] === o ? mpCardHtml(o, setData.get(o.inSet)) : "") : mpCardHtml(o))).join("");
  // Every kind of the New pack window (Card only for the owner), each with the template it starts from.
  const tplKinds = templates.length ? mpnKinds().map((kd) => ({ kd, tb: templates.find((tb) => packTemplateKind(packLinkForBase(tb.id)) === kd.tpl) || templates.find((tb) => packTemplateKind(packLinkForBase(tb.id)) === "regular") || templates[0] })) : [];
  const tplHtml = tplKinds.map(({ kd, tb }) => {
    return `<div class="mpk-tpl-r"><span class="pkb-ic mpk-kic">${kd.ic}</span>
      <span class="pkb-m"><b>${esc(t("mpn_k_" + kd.k))}</b><small>${esc(t("mpk_starts_from").replace("{t}", tb.title))}</small></span>
      <span class="mpk-tpl-b">${own
        ? `<button type="button" class="btn small ghost" data-mpaedit>${esc(t("pk_edit"))}</button><button type="button" class="btn small ghost" data-mpadup="${esc(tb.id)}" data-mpkk="${kd.k}">${esc(t("mp_duplicate"))}</button>`
        : `<button type="button" class="btn small ghost" data-mpdup="${esc(tb.id)}" data-mpkk="${kd.k}" ${full ? "disabled" : ""}>${esc(t("mp_duplicate"))}</button>`}</span></div>`;
  }).join("");
  const tplOpen = (() => { try { return localStorage.getItem("mpk_tpl_open") === "1"; } catch (e) { return false; } })();
  el.innerHTML = `<div class="panel pkb-top pkl-top mpk-top">
      ${used ? `<div class="pkl-srow"><label class="pkb-search"><span aria-hidden="true">&#128269;</span><input type="search" id="mpkSearch" placeholder="${esc(t("mpk_search"))}" value="${esc(MPK_QUERY)}" autocomplete="off" enterkeyhint="search" /></label></div>` : ""}
      <div class="mpk-k"><span>${esc(t("mp_your_tables"))}</span><span class="mpk-cnt">${own || !limit
        ? esc(used === 1 ? t("mpk_1_pack") : t("mpk_n_packs").replace("{n}", used))
        : `<b>${used}</b> ${esc(t("mpk_of_used").replace("{m}", limit))}`}</span></div>
      ${own || !limit ? "" : `<div class="mpk-bar"><i style="width:${pct}%;${full ? " background:var(--danger);" : ""}"></i></div>`}
      <button type="button" class="btn mpk-new${full ? " full" : ""}" data-mpnew ${!templates.length ? "disabled" : ""}${full ? ' aria-disabled="true"' : ""}>${full ? esc(t("mpk_limit_full")) : "+ " + esc(t("mpk_new"))}</button>
      <div class="meta mpk-d"${full ? ` style="color:var(--danger);"` : ""}>${esc(full ? t("mp_full").replace("{n}", limit) : t("mpk_new_d"))}</div>
    </div>
    ${used ? `<div class="pkl-list mpk-cards">${rowsHtml}</div><div class="empty mpk-nomatch" hidden>${esc(t("pkb_no_match"))}</div><div class="meta mpk-tap">${esc(t(own ? "mpk_tap_admin" : "mpk_tap"))}</div>` : `<div class="empty mpk-empty">${esc(t("mpk_empty"))}</div>`}
    <details class="pkb-cat mpk-fold" data-mpktpl${tplOpen ? " open" : ""}>
      <summary class="pkb-cat-h"><span class="pkb-n">${tplKinds.length}</span><span class="pkb-cat-t"><b>${esc(t("mpk_kinds"))}</b><small>${esc(own ? t("mp_template_note") : t("mpk_kinds_d"))}</small></span><span class="pkb-caret" aria-hidden="true">&#9656;</span></summary>
      ${tplHtml || `<div class="meta pkb-note">${esc(t("mp_no_templates"))}</div>`}
      ${own ? `<div class="meta pkb-note">${esc(t("mp_template_edit_hint"))}</div>` : ""}
    </details>
    ${own ? `<details class="pkb-cat mpk-fold">
      <summary class="pkb-cat-h"><span class="pkb-n">&#9881;</span><span class="pkb-cat-t"><b>${esc(t("mp_admin_settings"))}</b><small>${esc(t("mp_limit_label"))}: ${limit}</small></span><span class="pkb-caret" aria-hidden="true">&#9656;</span></summary>
      <div class="mpk-adm"><label class="pkb-budrow"><span>${esc(t("mp_limit_label"))}</span><input type="number" min="0" max="50" step="1" class="keep-w" data-mplimit value="${limit}" /></label><div class="meta">${esc(t("mp_admin_desc"))}</div></div>
      <div class="mpk-adm mpk-kpick"><div class="mpk-kph">${esc(t("mpk_vis_pick"))}</div>${MPN_KINDS.map((kd) => `<label class="pkb-budrow"><span><span class="mpk-kic">${kd.ic}</span> ${esc(t("mpn_k_" + kd.k))}</span><input type="checkbox" class="pkv-sw" data-mpkind="${kd.k}" ${mpnKindsOff().includes(kd.k) ? "" : "checked"} /></label>`).join("")}<div class="meta">${esc(t("mpk_vis_pick_d"))}</div></div>
    </details>` : ""}
    ${used ? `<div class="mpk-speed">&#9201; ${esc(t("mpk_speed"))}</div>` : ""}
    ${MPW_OPEN ? mpWindowHtml(packMineFind(MPW_OPEN)) : ""}
    <div id="mpNewHost"></div>`;
  const redraw = () => {
    const b = el.querySelector(".mpw-panel > .pk-body"), st = b ? b.scrollTop : 0;
    keepBoxes(el, () => renderMyPacks(el, templates, rerenderPage, allTables));
    const b2 = el.querySelector(".mpw-panel > .pk-body");
    if (b2) b2.scrollTop = st;
  };
  const changed = (redrawToo) => { mpSaveSoon(); PACK_PLAN_CACHE.clear(); PACK_TABLES_CACHE = PACK_TABLES_STASH = null; if (typeof budgetInvalidate === "function") budgetInvalidate(); if (redrawToo) setTimeout(redraw, 0); };
  // The window (visitors) has its own history entry: Back / ‹ / Esc / the dim edge close it.
  const mpwOpen = (id) => {
    MPW_OPEN = String(id);
    if (!(history.state && history.state.tab === "mypacks" && history.state.mpw === MPW_OPEN)) history.pushState({ tab: "mypacks", mpw: MPW_OPEN }, "", location.pathname + location.search);
    redraw();
    const b = el.querySelector(".mpw-panel > .pk-body");
    if (b) b.scrollTop = 0;
  };
  const mpwClose = () => {
    if (history.state && history.state.tab === "mypacks" && history.state.mpw) { history.back(); return; }
    MPW_OPEN = null;
    redraw();
  };
  MPW_HOOK = {
    history: (id) => { MPW_OPEN = id && packMineFind(id) ? String(id) : null; redraw(); },
    close: mpwClose,
    closeNew: () => { MP_NEW = null; drawNew(); },
  };
  const fold = el.querySelector("[data-mpktpl]");
  if (fold) fold.addEventListener("toggle", () => { try { localStorage.setItem("mpk_tpl_open", fold.open ? "1" : "0"); } catch (e) { /* blocked */ } });
  // Count in Budgets: the row's tick and the window's switch.
  const budChange = (cb) => {
    const id = cb.dataset.mpbud;
    (cb.dataset.mpbudset ? cb.dataset.mpbudset.split(",") : [id]).forEach((x) => { if (cb.checked) delete PACK_BUDGET_OFF[x]; else PACK_BUDGET_OFF[x] = true; cardData.has(x) && (cardData.get(x).inB = cb.checked); });
    saveCalcState("pack_budget_off", PACK_BUDGET_OFF);
    PACK_PLAN_CACHE.clear();
    if (typeof budgetInvalidate === "function") budgetInvalidate();
    el.querySelectorAll(`[data-mpbud="${window.CSS.escape(id)}"]`).forEach((x) => { x.checked = cb.checked; const row = x.closest(".pkb-row, .pkl-card"); if (row) row.classList.toggle("pkb-off", !cb.checked); });
  };
  el.querySelectorAll("[data-mpbud]").forEach((cb) => { if (!cb.closest(".mpk-cards")) cb.addEventListener("change", () => budChange(cb)); });
  // A card's price box: the pack's steps in a small list (placePop); nothing saved.
  let mpkPop = null;
  const mpkPopClose = () => { if (mpkPop) { popForget(mpkPop); mpkPop.remove(); mpkPop = null; document.removeEventListener("click", mpkOut, true); } };
  const mpkOut = (e) => { if (mpkPop && !mpkPop.contains(e.target) && !(e.target.closest && e.target.closest("[data-mpkstep]"))) mpkPopClose(); };
  const mpkStepPop = (btn) => {
    const id = btn.dataset.mpkstep, again = mpkPop && mpkPop.dataset.k === id;
    mpkPopClose();
    if (again) return;
    const o = cardData.get(id);
    if (!o) return;
    const steps = mpkSteps(o), si = MPK_STEP.get(id) || 0;
    const pop = document.createElement("div");
    pop.className = "pkl-pop"; pop.dataset.k = id; pop.setAttribute("role", "listbox");
    pop.innerHTML = `<div class="pkl-poph">${esc(t("pkl_price_step"))}</div>${steps.map((x, i) => `<button type="button" role="option" aria-selected="${i === si}" class="${i === si ? "on" : ""}" data-mpksel="${i}"><span>${esc(t("pkl_step_n").replace("{n}", i + 1))}</span><b>${esc(x.n > 0 ? mpkBare(x.n) : t("pkb_free"))}</b>${i === si ? "<i>&#10003;</i>" : ""}</button>`).join("")}`;
    document.body.appendChild(pop);
    mpkPop = pop;
    placePop(pop, btn, { away: mpkPopClose, align: "end" });
    document.addEventListener("click", mpkOut, true);
    pop.addEventListener("click", (e) => {
      e.stopPropagation();
      const b = e.target.closest("[data-mpksel]");
      if (!b) return;
      MPK_STEP.set(id, Number(b.dataset.mpksel) || 0);
      mpkPopClose();
      const card = el.querySelector(`.mpk-cards [data-mprow="${window.CSS.escape(id)}"]`);
      if (card) { const tmp = document.createElement("div"); tmp.innerHTML = o.inSet ? mpCardHtml(o, setData.get(o.inSet)) : mpCardHtml(o); const nc = tmp.firstElementChild; card.replaceWith(nc); wireRow(nc); }
    });
  };
  const wireRow = (row) => {
    const go = () => (own ? mpOpenOnPacks(row.dataset.mprow) : mpwOpen(row.dataset.mprow));
    row.addEventListener("click", (e) => {
      if (e.target.closest(".pkb-tk")) return;
      const oc = e.target.closest("[data-mpkopt]");
      if (oc) { e.stopPropagation(); const v = oc.dataset.mpkopt, c = v.lastIndexOf("|"), sd = setData.get(v.slice(0, c)); if (!sd) return; MPK_OPT.set(sd.lead, Number(v.slice(c + 1)) || 0); const tmp = document.createElement("div"); tmp.innerHTML = mpCardHtml(null, sd); const nc = tmp.firstElementChild; row.replaceWith(nc); wireRow(nc); return; }
      const sb2 = e.target.closest("[data-mpkstep]"); if (sb2) { e.stopPropagation(); mpkStepPop(sb2); return; } go(); });
    row.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && !e.target.closest(".pkb-tk, [data-mpkstep]")) { e.preventDefault(); go(); } });
    const cb = row.querySelector("[data-mpbud]");
    if (cb) cb.addEventListener("change", () => budChange(cb));
  };
  el.querySelectorAll("[data-mprow]").forEach(wireRow);
  // Search: names and the items they give; cards are hidden in place (the box keeps focus).
  const mpkSearch = () => {
    const q = MPK_QUERY.trim().toLowerCase(), cards = [...el.querySelectorAll(".mpk-cards > [data-mpkq]")];
    let n = 0;
    cards.forEach((c) => { const on = !q || c.dataset.mpkq.includes(q); c.hidden = !on; if (on) n++; });
    const nm = el.querySelector(".mpk-nomatch"); if (nm) nm.hidden = n > 0 || !cards.length;
  };
  const sIn = el.querySelector("#mpkSearch");
  if (sIn) sIn.addEventListener("input", () => { MPK_QUERY = sIn.value; mpkSearch(); });
  mpkSearch();
  { const mb = document.querySelector("[data-pklmine]"); if (mb) mb.textContent = `${t("pkl_mine")} ${used}`; }
  const ov = el.querySelector("[data-mpwov]");
  if (ov) ov.addEventListener("click", (e) => { if (e.target === ov || e.target.closest("[data-mpwclose]")) mpwClose(); });
  // ---- "+ New pack": page 1 (kind, then the pack itself), page 2 (settings) ----
  const host = el.querySelector("#mpNewHost");
  const tplOf = (id) => templates.find((x) => String(x.id) === String(id));
  const tplForKind = (kd) => templates.find((tb) => packTemplateKind(packLinkForBase(tb.id)) === kd.tpl) || templates.find((tb) => packTemplateKind(packLinkForBase(tb.id)) === "regular") || templates[0];
  const defName = (kd) => `${t("mpn_k_" + kd.k)} (${t("mp_mine_suffix")})`;
  const kindOf = () => mpnKinds().find((x) => x.k === MP_NEW.kind) || mpnKinds()[0];
  function drawNew() {
    if (!host) return;
    if (!MP_NEW) { host.innerHTML = ""; return; }
    const car0 = host.querySelector("[data-mpncar]"), sl = car0 ? car0.scrollLeft : null;
    const pvOf = (x) => { const tb = tplForKind(x); if (!tb) return null; try { return { d: mpnDraftFrom(x, tb), title: tb.title }; } catch (e) { return null; } };
    const sh0 = host.querySelector(".mpn-sh"), shs = sh0 ? sh0.scrollTop : 0, b0 = host.querySelector(".mpn-b"), bs = b0 ? b0.scrollTop : 0;
    host.innerHTML = mpnHtml(MP_NEW.d ? null : pvOf);
    const sh1 = host.querySelector(".mpn-sh"), b1 = host.querySelector(".mpn-b");
    if (sh1 && MP_NEW.keepSh) sh1.scrollTop = shs;
    if (b1) b1.scrollTop = bs;
    MP_NEW.keepSh = false;
    const car = host.querySelector("[data-mpncar]");
    if (car) {
      const i = mpnKinds().findIndex((x) => x.k === MP_NEW.kind);
      if (sl != null) car.scrollLeft = sl; else { const c = car.children[i]; if (c) car.scrollLeft = c.offsetLeft - car.offsetLeft; }
      let tm = 0;
      car.addEventListener("scroll", () => {
        clearTimeout(tm);
        tm = setTimeout(() => {
          const kids = [...car.children], mid = car.scrollLeft + car.clientWidth / 2;
          let best = 0;
          kids.forEach((c, j) => { if (Math.abs(c.offsetLeft - car.offsetLeft + c.offsetWidth / 2 - mid) < Math.abs(kids[best].offsetLeft - car.offsetLeft + kids[best].offsetWidth / 2 - mid)) best = j; });
          const k = mpnKinds()[best] && mpnKinds()[best].k;
          if (k && k !== MP_NEW.kind) { MP_NEW.kind = k; kids.forEach((c, j) => c.classList.toggle("on", j === best)); host.querySelectorAll(".mpn-dots i").forEach((d, j) => d.classList.toggle("on", j === best)); }
        }, 80);
      }, { passive: true });
    }
    const nm = host.querySelector("[data-mpnname]");
    if (nm) nm.addEventListener("input", () => { MP_NEW.title = nm.value; MP_NEW.named = true; });
  }
  const num = (v) => Math.max(0, mpNum(v));
  host.onclick = async (e) => {
    if (!MP_NEW) return;
    const s = MP_NEW, d = s.d;
    if (e.target.matches("[data-mpnov]") || e.target.closest("[data-mpnclose]")) {
      const fromScan = !!(MP_NEW.d && MP_NEW.d.fromScan && MP_SCAN_BACK);
      MP_NEW = null; drawNew();
      // made from a screenshot: back to the Packs page and Scan's check screen
      if (fromScan) { if (history.state && history.state.tab === "mypacks" && history.length > 1) history.back(); else { goToTab("packs"); mpScanBackRun(); } }
      return;
    }
    const so = e.target.closest("[data-mpnopt]");
    if (so && s.set) {
      const k = Number(so.dataset.mpnopt), nx = s.set[k] && s.set[k].d;
      if (!nx || k === s.setI) return;
      // the settings are one for the whole pack: they go along
      ["reset", "start", "win", "bud", "gems"].forEach((f) => { nx[f] = s.d[f]; });
      s.setI = k; s.d = nx; s.sel = 0; s.it = null; drawNew(); return;
    }
    const kc = e.target.closest("[data-mpnkc]");
    if (kc) { s.kind = kc.dataset.mpnkc; drawNew(); return; }
    if (e.target.closest("[data-mpnuse]")) {
      const kd = kindOf(), tb = tplForKind(kd);
      if (!tb) return;
      s.tpl = String(tb.id);
      s.d = { ...mpnDraftFrom(kd, tb), buys: [], bud: true, start: "", win: "" };
      s.sel = 0; s.it = null;
      if (!s.named) s.title = defName(kd);
      drawNew();
      return;
    }
    if (e.target.closest("[data-mpnkinds]")) { s.d = null; s.it = null; drawNew(); return; }
    const pg = e.target.closest("[data-mpnpage]");
    if (pg) { if (!d) return; s.page = Number(pg.dataset.mpnpage); s.it = null; drawNew(); return; }
    if (!d) return;
    const snapRow = () => { s.snap = { r: JSON.parse(JSON.stringify(d.rows[s.sel || 0])), items: d.items.slice() }; };
    const shutSheet = (undo) => {
      if (undo && s.snap) { d.rows[s.sel || 0] = s.snap.r; if (s.added) { d.items = s.snap.items; d.rows.forEach((r) => { r.a.length = d.items.length; }); } }
      s.sheet = null; s.pp = null; s.pps = null; s.pick = null; s.q = ""; s.snap = null; s.added = false; drawNew();
    };
    if (e.target.matches("[data-mpnshov]") || e.target.closest("[data-mpnshx]")) { shutSheet(true); return; }
    if (e.target.closest("[data-mpnshok]")) {
      const r = d.rows[s.sel || 0];
      if (s.sheet === "price" && r && (s.pp != null || r.chk)) { if (s.pp != null) r.p = s.pp; delete r.chk; s.sel = mpnSortRows(d, s.sel || 0); }
      if (s.sheet === "addprice") {
        // several prices at once (owner, 3 Dec 2026): lowest first, each copies the step below it
        const picks = [...(s.pps || [])].sort((a, b) => a - b);
        if (!picks.length) return;
        let last = -1;
        // "Fill items from the game ladder" (step 164): from the nearest step at a ladder price
        const lad = mpnLadder(), refs = s.fill ? mpnLadderRefs(d) : [];
        picks.forEach((pp) => {
          mpnSortRows(d, 0);
          const below = d.rows.filter((x) => x.p < pp).pop() || d.rows[0] || { g: 0, a: d.items.map(() => 0) };
          const x = lad.find((q) => Math.abs(q.n - pp) < 0.005);
          const ref = x && refs.length ? refs.slice().sort((a, b) => Math.abs(a.l.li - x.li) - Math.abs(b.l.li - x.li) || b.l.li - a.l.li)[0] : null;
          if (ref) d.rows.push({ p: pp, g: pkLadderAmt(ref.r.g, ref.l, x, true), a: ref.r.a.map((v) => pkLadderAmt(v, ref.l, x, false)), wk: true });
          else if (s.fill && d.rows.length) {
            // off the ladder (step 189): scaled from the step below it (none: the lowest step above)
            const src = d.rows.filter((q) => q.p < pp).pop() || d.rows[0];
            const fu = mpnUsdOf(src.p), tu = mpnUsdOf(pp);
            d.rows.push({ p: pp, g: d.gems ? pkScaleAmt(src.g || 0, fu, tu, true) : src.g || 0, a: src.a.map((v) => pkScaleAmt(v, fu, tu, false)), wk: true });
          } else d.rows.push({ p: pp, g: below.g || 0, a: below.a.slice() });
          if (Array.isArray(d.buys)) d.buys.push(1);
          last = pp;
        });
        mpnSortRows(d, 0);
        s.sel = Math.max(0, d.rows.findIndex((x) => x.p === last));
        s.pps = null;
      }
      if (s.sheet === "item" && s.pick && s.it != null) {
        const dup = d.items.findIndex((x, i) => i !== s.it && String(x).toLowerCase() === s.pick.toLowerCase());
        if (dup < 0) d.items[s.it] = s.pick;
      }
      shutSheet(false); return;
    }
    const ppb = e.target.closest("[data-mpnpp]");
    if (ppb) {
      const p = mpnPP().find((q) => q.usd === Number(ppb.dataset.mpnpp));
      if (!p) return;
      if (s.sheet === "addprice") { s.pps = s.pps || new Set(); if (s.pps.has(p.n)) s.pps.delete(p.n); else s.pps.add(p.n); }
      else s.pp = p.n;
      s.keepSh = true; drawNew(); return;
    }
    const pkk = e.target.closest("[data-mpnpick]");
    if (pkk) { s.pick = pkk.dataset.mpnpick; s.keepSh = true; drawNew(); return; }
    const rs = e.target.closest("[data-mpnrmstep]");
    if (rs) {
      const i = Number(rs.dataset.mpnrmstep);
      if (d.rows.length > 1) { d.rows.splice(i, 1); d.buys.splice(i, 1); s.sel = Math.max(0, Math.min(d.rows.length - 1, (s.sel || 0) > i ? s.sel - 1 : s.sel || 0)); }
      s.sheet = null; s.snap = null; s.pp = null; drawNew(); return;
    }
    const st = e.target.closest("[data-mpnstep]");
    if (st) { s.sel = Number(st.dataset.mpnstep); s.it = null; snapRow(); s.sheet = "price"; s.pp = null; drawNew(); return; }
    if (e.target.closest("[data-mpnaddstep]")) {
      if (!mpnFreePP(d, -1).length) return;
      s.it = null; s.snap = null; s.sheet = "addprice"; s.pp = null; s.pps = new Set(); s.fill = d.rows.length > 0; drawNew(); return;
    }
    const it = e.target.closest("[data-mpnitem]");
    if (it) { s.it = Number(it.dataset.mpnitem); snapRow(); s.sheet = "item"; s.pick = null; s.q = ""; drawNew(); return; }
    if (e.target.closest("[data-mpnadditem]")) {
      snapRow();
      const have = new Set(d.items.map((x) => String(x).toLowerCase()));
      const name = packResourceChoices("").find((n) => !have.has(n.toLowerCase()) && !/^gems$/i.test(n)) || "Item";
      d.items.push(name); d.rows.forEach((r) => r.a.push(0)); s.it = d.items.length - 1; s.added = true; s.sheet = "item"; s.pick = null; s.q = ""; drawNew(); return;
    }
    if (e.target.closest("[data-mpnrmitem]")) { if (d.items.length > 1 && s.it != null) { d.items.splice(s.it, 1); d.rows.forEach((r) => r.a.splice(s.it, 1)); s.it = null; } s.sheet = null; s.snap = null; s.added = false; drawNew(); return; }
    const pk = e.target.closest("[data-mpnpk]");
    if (pk) { d.picks = Math.max(1, Math.min(6, d.picks + Number(pk.dataset.mpnpk))); drawNew(); return; }
    const swb = e.target.closest("[data-mpnswclr], [data-mpnswpick], [data-mpnswub]");
    if (swb && s.d) {
      const d = s.d;
      if (swb.dataset.mpnswclr != null) { delete d.sw; drawNew(); return; }
      if (swb.dataset.mpnswub) { d.ub = swb.dataset.mpnswub === "a"; drawNew(); return; }
      pkswPickOpen(null, (sid) => { d.sw = sid; if (/^n:/.test(sid) && d.ub == null) { d.ub = false; if (!d.win) d.win = 3; } drawNew(); }, d.sw || null);
      return;
    }
    const pgb = e.target.closest("[data-mpnpg]");
    if (pgb) { const key = pgb.dataset.mpnpg, i = s.groups.indexOf(key); if (i >= 0) s.groups.splice(i, 1); else s.groups.push(key); pgb.classList.toggle("on", i < 0); pgb.setAttribute("aria-pressed", String(i < 0)); return; }
    const mk = e.target.closest("[data-mpnmake]");
    if (mk) { mk.disabled = true; if (s.set) await mpCreateSet(); else await mpCreate(); }
  };
  host.oninput = (e) => {
    const s = MP_NEW, d = s && s.d;
    if (!d) return;
    const r = d.rows[s.sel || 0];
    if (e.target.matches("[data-mpnq]")) {
      s.q = e.target.value; const q = s.q.toLowerCase();
      host.querySelectorAll("[data-mpnpick]").forEach((b) => { b.hidden = !!q && !b.dataset.mpnpick.toLowerCase().includes(q) && !b.textContent.toLowerCase().includes(q); });
      return;
    }
    if (e.target.matches("[data-mpngemamt]") && r) r.g = num(e.target.value);
    else if (e.target.matches("[data-mpnamt]") && r && s.it != null) r.a[s.it] = num(e.target.value);
    else if (e.target.matches("[data-mpnbuys]")) d.buys[Number(e.target.dataset.mpnbuys)] = Math.max(1, Math.round(num(e.target.value)) || 1);
    else if (e.target.matches("[data-mpnwin], [data-mpnswdays]")) d.win = Math.round(num(e.target.value)) || "";
  };
  host.onchange = (e) => {
    const s = MP_NEW, d = s && s.d;
    if (!d) return;
    if (e.target.matches("[data-mpngemamt], [data-mpnamt]")) {
      // the step chip and the box follow without a redraw (a tap may be on its way)
      const r = d.rows[s.sel || 0], ch = host.querySelector(`[data-mpnstep="${s.sel || 0}"] small`), bx = s.it != null ? host.querySelector(`[data-mpnitem="${s.it}"] b`) : null;
      if (ch && r) ch.textContent = r.p.toFixed(2);
      if (bx && r) bx.textContent = shortAmount(r.a[s.it] || 0);
      return;
    }
    if (e.target.matches("[data-mpngems]")) { d.gems = e.target.checked; drawNew(); return; }
    if (e.target.matches("[data-mpnfill]")) { s.fill = e.target.checked; return; }
    if (e.target.matches("[data-mpnreset]")) { const v = e.target.value; d.reset = /^\d+$/.test(v) ? Number(v) : v; return; }
    if (e.target.matches("[data-mpnstart]")) { d.start = e.target.value; return; }
    if (e.target.matches("[data-mpnbud]")) d.bud = e.target.checked;
  };
  async function mpCreate() {
    MP_SCAN_BACK = null;
    const s = MP_NEW, d = s && s.d, tb = s && tplOf(s.tpl), kd = kindOf();
    if (!tb || !d) return;
    const base = JSON.parse(JSON.stringify((PACK_LINKS || {})[String(tb.id)] || { priceCol: 0, cols: {} }));
    const columns = ["$", ...d.items, ...(d.gems ? ["Gems"] : [])];
    const rows = d.rows.map((r) => ({ cells: [String(r.p), ...r.a.map((n) => (n > 0 ? String(n) : "")), ...(d.gems ? [r.g > 0 ? String(r.g) : ""] : [])] }));
    const rowMax = {};
    d.rows.forEach((_, i) => { const n = Number((d.buys || [])[i]) || 1; if (n > 1) rowMax[i] = n; });
    const link = { ...base, priceCol: 0, cols: {}, currency: mpnCur(), sequential: !!kd.seq, pickCols: kd.pick ? d.picks : 0, pickOrder: !!(kd.pick && kd.seq), colOptions: false, option: false, choice: false, reset: d.reset, rowMax };
    delete link.daily; delete link.template; delete link.trigger;
    if (d.start) link.resetDay = d.start; else delete link.resetDay;
    if (d.win) link.window = d.win; else delete link.window;
    if (d.sw) { link.startWith = d.sw; if (/^n:/.test(d.sw)) { link.untilBought = d.ub === true; if (d.ub === true) delete link.window; else link.window = d.win || 3; } else delete link.untilBought; } else { delete link.startWith; delete link.untilBought; }
    const pages = [];
    PACK_PAGE_GROUPS.filter((g) => s.groups.includes(g.key)).forEach((g) => g.pages.forEach((k) => { if (!pages.includes(k)) pages.push(k); }));
    const title = (String(s.title || "").trim() || defName(kd)).slice(0, 60);
    const budOff = (id) => { if (d.bud === false) { PACK_BUDGET_OFF[String(id)] = true; saveCalcState("pack_budget_off", PACK_BUDGET_OFF); } };
    if (own) {
      const payload = { title, columns, rows, sort_order: (allTables || []).length, scale_enabled: false, updated_at: new Date().toISOString() };
      try {
        const [saved] = await sb(`pack_tables`, { method: "POST", body: JSON.stringify({ user_id: USER_ID, ...payload }) });
        PACK_LINKS[String(saved.id)] = { ...link, group: PACK_MINE_GROUP, hideVisitors: true, pages };
        await savePackLinks();
        budOff(saved.id);
        PACK_TABLES_CACHE = PACK_TABLES_STASH = null;
        PACK_PLAN_CACHE.clear();
        if (typeof budgetInvalidate === "function") budgetInvalidate();
        MP_NEW = null;
        toast(t("mpk_made"));
        mpOpenOnPacks(saved.id);
      } catch (err) { toast("Couldn't make that pack", true); drawNew(); }
      return;
    }
    if (MY_PACKS.length >= packMyPacksLimit()) { MP_NEW = null; redraw(); return; }
    delete link.group; delete link.linkSet; delete link.visitorDate; delete link.hideVisitors; delete link.dateWith; delete link.eventName;
    const mp = { id: "my-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), from: tb.title, title, columns, rows, link: { ...link, pages } };
    MY_PACKS.push(mp);
    budOff(mp.id);
    MP_NEW = null;
    changed(false);
    toast(t("mpk_made"));
    mpwOpen(mp.id);
  }
  // One pack with options from Scan: a table per option ("<title>: <option>"), linked like
  // Artisans Trove / Dawn Market (same linkSet = the first table's id, option: true).
  async function mpCreateSet() {
    MP_SCAN_BACK = null;
    const s = MP_NEW, cur = s && s.d, tb = s && tplOf(s.tpl);
    if (!tb || !cur || !s.set) return;
    const n = s.set.length;
    if (!own && MY_PACKS.length + n > packMyPacksLimit()) { toast(t("mpk_limit_full")); drawNew(); return; }
    const base = JSON.parse(JSON.stringify((PACK_LINKS || {})[String(tb.id)] || { priceCol: 0, cols: {} }));
    const name = (String(s.title || "").trim() || defName(kindOf())).slice(0, 48);
    const gems = !!cur.gems;
    const made = s.set.map((o) => {
      const d = o.d;
      const columns = ["$", ...d.items, ...(gems ? ["Gems"] : [])];
      const rows = d.rows.map((r) => ({ cells: [String(r.p), ...r.a.map((v) => (v > 0 ? String(v) : "")), ...(gems ? [r.g > 0 ? String(r.g) : ""] : [])] }));
      return { title: `${name}: ${o.opt}`.slice(0, 60), columns, rows };
    });
    const rowMax = {};
    cur.rows.forEach((_, i) => { const k = Number((cur.buys || [])[i]) || 1; if (k > 1) rowMax[i] = k; });
    const link = { ...base, priceCol: 0, cols: {}, currency: mpnCur(), sequential: true, pickCols: 0, pickOrder: false, colOptions: false, option: true, choice: false, lockOption: false, freeSteps: false, reset: cur.reset, rowMax };
    delete link.daily; delete link.template; delete link.trigger; delete link.dateWith; delete link.eventName;
    if (cur.start) link.resetDay = cur.start; else delete link.resetDay;
    if (cur.win) link.window = cur.win; else delete link.window;
    const pages = [];
    PACK_PAGE_GROUPS.filter((g) => s.groups.includes(g.key)).forEach((g) => g.pages.forEach((k) => { if (!pages.includes(k)) pages.push(k); }));
    const budOff = (id) => { if (cur.bud === false) PACK_BUDGET_OFF[String(id)] = true; };
    if (own) {
      try {
        const ids = [];
        for (let i = 0; i < made.length; i++) {
          const [saved] = await sb(`pack_tables`, { method: "POST", body: JSON.stringify({ user_id: USER_ID, ...made[i], sort_order: (allTables || []).length + i, scale_enabled: false, updated_at: new Date().toISOString() }) });
          ids.push(String(saved.id));
        }
        // stored like Artisans Trove: one linkSet, the other options follow the first one's dates,
        // tabs in the game's order
        ids.forEach((id, i) => { PACK_LINKS[id] = { ...JSON.parse(JSON.stringify(link)), linkSet: ids[0], group: PACK_MINE_GROUP, hideVisitors: true, pages, ...(i ? { dateWith: ids[0] } : {}) }; budOff(id); });
        PACK_LINKS.__rowOrder = { ...(PACK_LINKS.__rowOrder || {}), ["ev:" + ids[0]]: ids };
        await savePackLinks();
        if (cur.bud === false) saveCalcState("pack_budget_off", PACK_BUDGET_OFF);
        PACK_TABLES_CACHE = PACK_TABLES_STASH = null;
        PACK_PLAN_CACHE.clear();
        if (typeof budgetInvalidate === "function") budgetInvalidate();
        MP_NEW = null;
        toast(t("mpn_set_made").replace("{n}", n));
        mpOpenSetOnPacks(ids[0]);
      } catch (err) { toast("Couldn't make that pack", true); drawNew(); }
      return;
    }
    delete link.group; delete link.visitorDate; delete link.hideVisitors;
    const stamp = Date.now().toString(36);
    const mps = made.map((x, i) => ({ id: "my-" + stamp + i + Math.random().toString(36).slice(2, 5), from: tb.title, ...x, link: { ...JSON.parse(JSON.stringify(link)), pages } }));
    mps.forEach((mp) => { mp.link.linkSet = mps[0].id; MY_PACKS.push(mp); budOff(mp.id); });
    if (cur.bud === false) saveCalcState("pack_budget_off", PACK_BUDGET_OFF);
    MP_NEW = null;
    changed(false);
    toast(t("mpn_set_made").replace("{n}", n));
    // visitors' own packs live on My packs: the set's card there, its first option's window open
    mpwOpen(mps[0].id);
  }
  const newBtn = el.querySelector("[data-mpnew]");
  if (newBtn) newBtn.addEventListener("click", () => {
    if (!own && MY_PACKS.length >= packMyPacksLimit()) { toast(t("mpk_limit_full")); return; }
    if (!templates.length) return;
    MP_NEW = { page: 1, kind: "ladder", tpl: null, title: "", named: false, groups: [], d: null, sel: 0, it: null };
    drawNew();
  });
  // "+ Create it" from Scan packs (step 159): the New pack window, filled from the screenshot.
  if (MP_SCAN_DRAFT && templates.length && (own || MY_PACKS.length < packMyPacksLimit())) {
    const dr = MP_SCAN_DRAFT, kd = MPN_KINDS[0], tb = tplForKind(kd);
    MP_SCAN_DRAFT = null;
    MP_SCAN_BACK = dr.back || null;
    const sp = mpnScanPrice(dr);
    if (tb && Array.isArray(dr.set) && dr.set.length > 1) {
      // one pack with options (Scan, 7 Dec 2026): one draft per option, one Settings page for all
      const set = dr.set.map((o) => ({ opt: o.opt, d: { items: o.items.map((x) => x.name), rows: [{ p: sp.p, chk: !sp.sure, g: o.gems || 0, a: o.items.map((x) => x.n) }], gems: true, picks: 3, reset: 7, buys: [], bud: true, start: "", win: "", fromScan: true, unknown: dr.unknown || 0 } }));
      MP_NEW = { page: 1, kind: kd.k, tpl: String(tb.id), title: dr.title || "", named: !!dr.title, groups: [], sel: 0, it: null, set, setI: 0, d: set[0].d };
    } else if (tb && Array.isArray(dr.steps) && dr.steps.length > 1) {
      // one pack read as several steps (Scan, 8 Dec 2026): one row per step, in price order
      const items = [];
      dr.steps.forEach((st) => st.items.forEach((x) => { if (!items.includes(x.name)) items.push(x.name); }));
      const rows = dr.steps.map((st) => { const q = mpnScanPrice(st); return { p: q.p, chk: !q.sure, g: st.gems || 0, a: items.map((n) => { const f = st.items.find((x) => x.name === n); return f ? f.n : 0; }) }; });
      MP_NEW = { page: 1, kind: kd.k, tpl: String(tb.id), title: dr.title || "", named: !!dr.title, groups: [], sel: 0, it: null,
        d: { items, rows, gems: true, picks: 3, reset: dr.once ? "once" : 7, buys: dr.limit > 1 ? rows.map(() => dr.limit) : [], bud: true, start: "", win: "", fromScan: true, unknown: dr.unknown || 0 } };
    } else if (tb) {
      const items = dr.items.map((x) => x.name);
      MP_NEW = { page: 1, kind: kd.k, tpl: String(tb.id), title: dr.title || "", named: !!dr.title, groups: [], sel: 0, it: null,
        d: { items, rows: [{ p: sp.p, chk: !sp.sure, g: dr.gems || 0, a: dr.items.map((x) => x.n) }], gems: true, picks: 3, reset: dr.once ? "once" : 7, buys: dr.limit > 1 ? [dr.limit] : [], bud: true, start: "", win: "", fromScan: true, unknown: dr.unknown || 0 } };
    }
  }
  drawNew();
  if (own) {
    const inp = el.querySelector("[data-mplimit]");
    if (inp) inp.addEventListener("change", async () => {
      const n = Math.max(0, Math.min(50, Math.floor(Number(inp.value) || 0)));
      inp.value = n;
      PACK_LINKS.__settings = { ...(PACK_LINKS.__settings || {}), myPacksLimit: n };
      await savePackLinks();
      toast(t("mp_limit_saved"));
    });
    el.querySelectorAll("[data-mpkind]").forEach((cb) => cb.addEventListener("change", async () => {
      const off = [...el.querySelectorAll("[data-mpkind]")].filter((x) => !x.checked).map((x) => x.dataset.mpkind);
      PACK_LINKS.__settings = { ...(PACK_LINKS.__settings || {}), kindsOff: off };
      await savePackLinks();
      toast(t("mpk_vis_saved"));
    }));
    // Templates are not listed on the Packs page; Edit opens just them there.
    el.querySelectorAll("[data-mpaedit]").forEach((b) => b.addEventListener("click", () => { try { localStorage.setItem("packs_filter", "cat:" + PACK_TEMPLATE_GROUP); } catch (e) {} goToTab("packs"); }));
    el.querySelectorAll("[data-mpadup]").forEach((b) => b.addEventListener("click", async () => {
      const tb = templates.find((x) => String(x.id) === b.dataset.mpadup);
      if (!tb) return;
      b.disabled = true;
      const kd = MPN_KINDS.find((x) => x.k === b.dataset.mpkk);
      const payload = { title: kd ? defName(kd) : `${tb.title} (${t("mp_mine_suffix")})`, columns: tb.columns.slice(), rows: tb.rows.map((r) => ({ ...r, cells: (r.cells || []).slice() })), sort_order: (allTables || []).length, scale_enabled: false, updated_at: new Date().toISOString() };
      try {
        const [saved] = await sb(`pack_tables`, { method: "POST", body: JSON.stringify({ user_id: USER_ID, ...payload }) });
        const src = JSON.parse(JSON.stringify(PACK_LINKS[String(tb.id)] || { priceCol: 0, cols: {} }));
        PACK_LINKS[String(saved.id)] = { ...src, group: PACK_MINE_GROUP, hideVisitors: true, pages: [] };
        await savePackLinks();
        PACK_TABLES_CACHE = PACK_TABLES_STASH = null;
        toast(t("mp_admin_copied"));
        mpOpenOnPacks(saved.id);
      } catch (err) { b.disabled = false; toast("Couldn't duplicate table", true); }
    }));
    return;
  }
  el.querySelectorAll("[data-mpdup]").forEach((b) => b.addEventListener("click", () => {
    if (MY_PACKS.length >= packMyPacksLimit()) return;
    const tb = templates.find((x) => String(x.id) === b.dataset.mpdup);
    if (!tb) return;
    const src = JSON.parse(JSON.stringify((PACK_LINKS || {})[String(tb.id)] || {}));
    delete src.group; delete src.linkSet; delete src.visitorDate; delete src.hideVisitors; delete src.dateWith; delete src.eventName;
    const kd = MPN_KINDS.find((x) => x.k === b.dataset.mpkk);
    if (kd && kd.tpl === "regular" && !kd.card) src.sequential = !!kd.seq;
    const mp = { id: "my-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), from: tb.title, title: kd ? defName(kd) : `${tb.title} (${t("mp_mine_suffix")})`, columns: tb.columns.slice(), rows: tb.rows.map((r) => ({ cells: (r.cells || []).slice() })), link: { ...src, pages: [], cols: {} } };
    MY_PACKS.push(mp);
    MY_PACKS_OPEN.add(mp.id);
    changed(false);
    mpwOpen(mp.id);
  }));
  el.querySelectorAll("[data-mpcard]").forEach((card) => {
    const mp = packMineFind(card.dataset.mpcard);
    if (!mp) return;
    const link = (mp.link = mp.link || {});
    const priceCol = typeof link.priceCol === "number" ? link.priceCol : 0;
    const gemsCi = () => mp.columns.findIndex((c) => /gem/i.test(String(c || "")));
    card.querySelector("[data-mpdel]").addEventListener("click", (e) => {
      e.preventDefault(); e.stopPropagation();
      if (!confirm(t("mp_delete_confirm").replace("{t}", mp.title))) return;
      MY_PACKS = MY_PACKS.filter((x) => x !== mp);
      changed(false);
      mpwClose();
    });
    const title = card.querySelector("[data-mptitle]");
    title.addEventListener("change", () => { mp.title = title.value.trim().slice(0, 60) || mp.from || "My pack"; changed(true); });
    card.querySelectorAll("[data-mpcell]").forEach((inp) => inp.addEventListener("change", () => {
      const n = Math.max(0, Math.round(mpNum(inp.value)));
      inp.value = n ? n.toLocaleString() : "";
      mp.rows[Number(inp.dataset.row)].cells[Number(inp.dataset.col)] = n ? String(n) : "";
      changed(false);
    }));
    card.querySelectorAll("[data-mpcol]").forEach((sel) => sel.addEventListener("change", () => { mp.columns[Number(sel.dataset.mpcol)] = sel.value; changed(true); }));
    card.querySelectorAll("[data-mprowmax]").forEach((inp) => inp.addEventListener("change", () => {
      const ri = Number(inp.dataset.mprowmax), n = Math.floor(Number(inp.value) || 0);
      link.rowMax = { ...(link.rowMax || {}) };
      if (n > 1) link.rowMax[ri] = n; else { delete link.rowMax[ri]; inp.value = ""; }
      changed(false);
    }));
    card.querySelectorAll("[data-mppage]").forEach((cb) => cb.addEventListener("change", () => {
      const g = PACK_PAGE_GROUPS.find((x) => x.key === cb.dataset.mppage);
      let pages = Array.isArray(link.pages) ? link.pages.slice() : [];
      if (cb.checked) g.pages.forEach((k) => { if (!pages.includes(k)) pages.push(k); }); else pages = pages.filter((k) => !g.pages.includes(k));
      link.pages = pages;
      changed(true);
    }));
    const date = card.querySelector("[data-mpdate]");
    if (date) date.addEventListener("change", () => { if (packValidDay(date.value)) link.resetDay = date.value; else delete link.resetDay; changed(false); });
    card.querySelector("[data-mpaddcol]").addEventListener("click", () => {
      const have = new Set(mp.columns.map((c) => (packResourceByName(c) || String(c)).toLowerCase()));
      const name = packResourceChoices("").find((n) => !have.has(n.toLowerCase())) || packResourceChoices("")[0] || "Item";
      const at = gemsCi() >= 0 ? gemsCi() : mp.columns.length;
      mp.columns.splice(at, 0, name);
      mp.rows.forEach((r) => r.cells.splice(at, 0, ""));
      changed(true);
    });
    card.querySelector("[data-mpdelcol]").addEventListener("click", () => {
      const g = gemsCi();
      const res = mp.columns.map((c, ci) => ci).filter((ci) => ci !== priceCol && ci !== g);
      if (res.length <= 1) return;
      const ci = res[res.length - 1];
      mp.columns.splice(ci, 1);
      mp.rows.forEach((r) => r.cells.splice(ci, 1));
      changed(true);
    });
    card.querySelector("[data-mpaddrow]").addEventListener("click", () => {
      const last = mp.rows[mp.rows.length - 1];
      const top = Math.max(0, ...mp.rows.map((r) => mpNum(r.cells[priceCol])));
      const next = MP_PRICE_STEPS.find((v) => v > top + 0.001);
      if (next == null) return;
      const ratio = top > 0 ? mpGems(next) / mpGems(top) : 1;
      const g = gemsCi();
      const cells = mp.columns.map((_, ci) => {
        if (ci === priceCol) return String(next);
        if (ci === g) return mpGems(next).toLocaleString();
        const v = last ? mpNum(last.cells[ci]) : 0;
        return v ? String(Math.round(v * ratio)) : "";
      });
      mp.rows.push({ cells });
      changed(true);
    });
    card.querySelector("[data-mpdelrow]").addEventListener("click", () => {
      if (mp.rows.length <= 1) return;
      mp.rows.pop();
      if (link.rowMax) delete link.rowMax[mp.rows.length];
      changed(true);
    });
    // "Fill from step 1": every later step = step 1 × the price's tier (like Gems:
    // 4.99 → 9.99 is ×2), the price and Gems stay.
    card.querySelector("[data-mpfill]").addEventListener("click", () => {
      const g = gemsCi(), p0 = mpNum((mp.rows[0] || { cells: [] }).cells[priceCol]);
      if (!p0) return;
      const res = mp.columns.map((c, ci) => ci).filter((ci) => ci !== priceCol && ci !== g);
      mp.rows.forEach((r, ri) => {
        if (!ri) return;
        const ratio = mpGems(mpNum(r.cells[priceCol])) / mpGems(p0);
        res.forEach((ci) => { const v = mpNum(mp.rows[0].cells[ci]); r.cells[ci] = v ? String(Math.round(v * ratio)) : ""; });
      });
      changed(true);
    });
  });
}
// P3 (visitors): the pack's window. The steps are the sideways table the Packs
// window uses (every pack keeps the table): one row per price
// step, one column per item with its picture as the header (tap = the item list,
// a see-through select over the picture), the price column fixed, + Item / − in
// the header, + Step / − / Fill from step 1 under it, then Used for chips, Count
// in Budgets, next date. Every box keeps the old data-mp* attribute, so the save
// code is the old one.
function mpWindowHtml(mp) {
  if (!mp) return "";
  const link = mp.link || {};
  const priceCol = typeof link.priceCol === "number" ? link.priceCol : 0;
  const gemsCi = mp.columns.findIndex((c) => /gem/i.test(String(c || "")));
  const top = Math.max(0, ...mp.rows.map((r) => mpNum(r.cells[priceCol])));
  const canRow = MP_PRICE_STEPS.some((v) => v > top + 0.001);
  const resCols = mp.columns.map((c, ci) => ci).filter((ci) => ci !== priceCol && ci !== gemsCi);
  const pages = Array.isArray(link.pages) ? link.pages : [];
  const numericReset = typeof link.reset === "number";
  const nameOf = (ci) => packResourceByName(mp.columns[ci]) || String(mp.columns[ci] || "");
  const cur = link.currency || "USD";
  const gemsName = gemsCi >= 0 ? (materialDisplayName(mp.columns[gemsCi]) || "Gems") : "";
  const money = (r) => packFmtMoney(mpNum(r.cells[priceCol]), cur);
  const headItem = (ci) => {
    const nm = nameOf(ci), known = packResourceChoices(nm), lbl = materialDisplayName(nm) || nm || "?";
    const ic = mpIconHtml(nm);
    return `<th class="mpt-th mpt-it" title="${esc(lbl)}"><span class="mpt-hd">${ic || `<b>${esc(String(lbl).slice(0, 3))}</b>`}<span class="mpt-cv" aria-hidden="true">&#9662;</span>
      <select data-mpcol="${ci}" class="pack-col-pick keep-w mpt-sel" aria-label="${esc(lbl)}">
      ${known.map((n) => `<option value="${esc(n)}" ${n.toLowerCase() === nm.toLowerCase() ? "selected" : ""}>${esc(materialDisplayName(n))}</option>`).join("")}
      ${known.some((n) => n.toLowerCase() === nm.toLowerCase()) || !nm ? "" : `<option value="${esc(nm)}" selected>${esc(nm)}</option>`}
    </select></span><span class="mpt-nm">${esc(lbl)}</span></th>`;
  };
  const row = (r, ri) => `<tr>
      <td class="mpt-pr"><b>${esc(money(r))}</b></td>
      ${resCols.map((ci) => `<td class="mpt-c"><input inputmode="numeric" class="keep-w" data-mpcell data-row="${ri}" data-col="${ci}" value="${esc(mpNum(r.cells[ci]) ? Number(mpNum(r.cells[ci])).toLocaleString() : "")}" aria-label="${esc(materialDisplayName(nameOf(ci)))} · ${esc(money(r))}" /></td>`).join("")}
      ${gemsCi >= 0 ? `<td class="mpt-gm">${esc(mpNum(r.cells[gemsCi]) ? Number(mpNum(r.cells[gemsCi])).toLocaleString() : "")}</td>` : ""}
      <td class="mpt-mx"><input type="number" min="1" step="1" data-mprowmax="${ri}" class="keep-w" value="${esc((link.rowMax || {})[ri] || "")}" placeholder="1" aria-label="${esc(t("mp_max"))} · ${esc(money(r))}" /></td>
      <td class="mpt-ad"></td>
    </tr>`;
  const table = `<div class="pk-tbl-wrap mpt-wrap"><table class="mpt">
      <thead><tr>
        <th class="mpt-th mpt-pr">${esc(cur === "USD" ? "$" : cur)}</th>
        ${resCols.map(headItem).join("")}
        ${gemsCi >= 0 ? `<th class="mpt-th mpt-gm" title="${esc(gemsName)}"><span class="mpt-hd">${mpIconHtml(mp.columns[gemsCi]) || esc(gemsName)}</span><span class="mpt-nm">${esc(gemsName)}</span></th>` : ""}
        <th class="mpt-th mpt-mx">${esc(t("mp_max"))}</th>
        <th class="mpt-th mpt-ad"><span class="mpt-adb"><button type="button" class="pkc-chip pkc-add" data-mpaddcol>+ ${esc(t("pkc_item"))}</button><button type="button" class="pkc-chip pkc-add" data-mpdelcol ${resCols.length <= 1 ? "disabled" : ""} aria-label="${esc(t("pkc_del_item"))}" title="${esc(t("pkc_del_item"))}">&minus;</button></span></th>
      </tr></thead>
      <tbody>${mp.rows.map(row).join("")}</tbody>
    </table></div>`;
  const when = [mpWhenText(link), mpKindText(link)].filter(Boolean).join(" · ");
  return `<div class="pkb-ov mpw-ov" data-mpwov><div class="pkb-panel mpw-panel" role="dialog" aria-label="${esc(mp.title)}" data-mpcard="${esc(mp.id)}"><div class="pk-body">
    <div class="pk-ed-bar mpw-bar"><button type="button" class="pkb-back" data-mpwclose aria-label="${esc(t("close_button"))}">&#8249;</button><input data-mptitle value="${esc(mp.title)}" maxlength="60" aria-label="${esc(mp.title)}" /><span class="mpw-tag">${esc(t("mp_tag"))}</span><button type="button" class="btn small ghost mpw-del" data-mpdel="${esc(mp.id)}">${esc(t("mp_delete"))}</button>${when ? `<div class="pkb-when">${esc(when)}</div>` : ""}</div>
    <div class="pkc-k">${esc(t("pkc_steps"))} · ${esc(mpKindText(link))}</div>
    ${table}
    <div class="pkc-acts"><button type="button" class="btn ghost" data-mpaddrow ${canRow ? "" : "disabled"}>+ ${esc(t("pkc_step"))}</button><button type="button" class="btn ghost pkc-sm" data-mpdelrow ${mp.rows.length <= 1 ? "disabled" : ""} aria-label="${esc(t("pkc_del_step"))}" title="${esc(t("pkc_del_step"))}">&minus;</button><button type="button" class="btn ghost" data-mpfill>${esc(t("pkc_fill"))}</button></div>
    ${canRow ? "" : `<div class="meta pkc-note" style="color:var(--danger);">${esc(t("mp_row_top"))}</div>`}
    <div class="meta pkc-note">${esc(t("mp_row_hint"))}</div>
    <div class="pkb-sec">
      <div class="pkb-used"><span class="pkb-k">${esc(t("mp_used_for"))}</span><div class="mpk-pgs">${PACK_PAGE_GROUPS.map((g) => `<label class="pks-chip"><input type="checkbox" data-mppage="${esc(g.key)}" ${g.pages.some((k) => pages.includes(k)) ? "checked" : ""} /><span>${esc(packGroupLabel(g))}</span></label>`).join("")}</div>${pages.length ? "" : `<div class="meta pkc-note">${esc(t("mp_all_pages"))}</div>`}</div>
      <label class="pkb-budrow"><span>${esc(t("pk_in_budgets"))}</span><input type="checkbox" class="bset-sw" data-mpbud="${esc(mp.id)}" ${packInBudgets(mp.id) ? "checked" : ""} /></label>
      ${numericReset ? `<label class="pkb-budrow mpk-next"><span>${esc(t("pkc_next_on"))}<small class="meta">${esc(t("mp_every_days").replace("{n}", link.reset))}</small></span><input type="date" class="keep-w" data-mpdate value="${esc(packValidDay(link.resetDay) || "")}" /></label>` : ""}
    </div>
    <div class="meta pkc-note">&#128274; ${esc(t("mpk_locked"))}</div>
  </div></div></div>`;
}
// P2: the "+ New pack" sheet.
// ---- "+ New pack" (owner's design, 29 Nov 2026): two pages, "Pack" and
// "Settings". Page 1: swipe through the kinds (Ladder, Any price, Wishful,
// Mix & Match; Card kept for the owner only), each with a card that says how
// it is bought; "Use this kind ›" opens the pack as a window to fill in (name,
// price steps, Gems on / off, items and amounts, picks per step). Page 2:
// Used for, Comes back, I start on, Lasts, Buys per run per price, Count in
// Budgets, Create pack. Prices are typed in the Packs page's currency.
// The game's price ladder (owner, 3 Dec 2026): $4.99 ×1, $9.99 ×2, $19.99 ×4, $49.99 ×10,
// $99.99 ×20; shared by the owner grid's Add steps sheet and My packs' New pack (step 164).
const PK_GAME_LADDER = [[4.99, 1], [9.99, 2], [19.99, 4], [49.99, 10], [99.99, 20]];
// One amount of a new ladder step x ({ usd, f }) worked out from a step at another ladder
// price ref ({ usd, f }): × the factor ratio, whole numbers; Gems 500 a dollar when the
// reference follows that rule. 0 = leave the box empty.
function pkLadderAmt(v, ref, x, gem) {
  if (!(v > 0)) return 0;
  if (gem) { const rule = Math.round(ref.usd) * 500; return Math.abs(v - rule) < 1 ? Math.round(x.usd) * 500 : Math.round(v * x.f / ref.f); }
  const w = v * x.f / ref.f;
  return w >= 1 ? Math.round(w) : Math.max(1, Math.round(w));
}
// A price off the game ladder (step 189): an amount scaled from another step by the price
// ratio (USD + 1 cent each, so $29.99 from $19.99 = ×1.5), whole numbers; Gems 500 a dollar
// when the reference step follows that rule. 0 = leave the box empty.
function pkScaleAmt(v, fromUsd, toUsd, gem) {
  if (!(v > 0) || !(fromUsd > 0) || !(toUsd > 0)) return 0;
  if (gem && Math.abs(v - Math.round(fromUsd) * 500) < 1) return Math.round(toUsd) * 500;
  const w = v * (toUsd + 0.01) / (fromUsd + 0.01);
  return w >= 1 ? Math.round(w) : Math.max(1, Math.round(w));
}
// New pack (step 164): the draft's steps at a ladder price (shown currency), as references.
function mpnLadder() { const pps = mpnPP(); return PK_GAME_LADDER.map(([usd, f], li) => { const q = pps.find((x) => x.usd === usd); return q ? { usd, f, li, n: q.n } : null; }).filter(Boolean); }
function mpnLadderRefs(d) {
  const lad = mpnLadder();
  return d.rows.map((r) => ({ r, l: lad.find((x) => Math.abs(x.n - r.p) < 0.005) })).filter((x) => x.l);
}
const MPN_KINDS = [
  { k: "ladder", tpl: "regular", seq: true, ic: "&#129692;" },
  { k: "any", tpl: "regular", seq: false, ic: "&#127991;" },
  { k: "wishful", tpl: "wishful", seq: true, pick: true, ic: "&#10024;" },
  { k: "mix", tpl: "mixmatch", seq: false, pick: true, ic: "&#128256;" },
  { k: "card", tpl: "regular", seq: false, card: true, ownerOnly: true, ic: "&#128179;" },
];
// Kinds visitors can pick: owner's switches in My packs › admin settings (PACK_LINKS.__settings.kindsOff,
// missing = Card off); the owner always sees all 5.
function mpnKindsOff() {
  const v = PACK_LINKS && PACK_LINKS.__settings ? PACK_LINKS.__settings.kindsOff : null;
  return Array.isArray(v) ? v.map(String) : MPN_KINDS.filter((x) => x.ownerOnly).map((x) => x.k);
}
const mpnKinds = () => (IS_OWNER ? MPN_KINDS.slice() : MPN_KINDS.filter((x) => !mpnKindsOff().includes(x.k)));
const mpnCur = () => (typeof DISPLAY_CURRENCY === "string" && DISPLAY_CURRENCY) || "USD";
// The price read from a screenshot in the shown currency, snapped to the game's price
// list (step 159); none read → $4.99's.
function mpnScanPrice(dr) {
  // { p, sure }: the read price snapped to the game's price list; not sure when the
  // reader had to fix a letter, the price isn't a game price, or it wasn't read.
  const pps = mpnPP(), cur = mpnCur();
  let n = Number(dr.price) || 0;
  if (n > 0 && dr.code && dr.code !== cur) { const r = currencyRates(); n = r[dr.code] > 0 && r[cur] > 0 ? (n / r[dr.code]) * r[cur] : 0; }
  if (!(n > 0) || !pps.length) return { p: (pps[3] || {}).n || 0, sure: false };
  // a lost decimal point ("17.99" read as 1799 / 179): try a tenth and a hundredth too
  const cands = [n].concat(Number.isInteger(Number(dr.price)) ? [n / 10, n / 100] : []);
  let best = null;
  cands.forEach((v, ci) => pps.forEach((q) => { const d = Math.abs(q.n - v) / v; if (!best || d < best.d) best = { d, q, ci }; }));
  // read in the Packs currency: must be the exact game price; converted from another currency: within 1.5%
  const conv = !!(dr.code && dr.code !== cur);
  if (best && best.d <= (conv ? 0.015 : 0.01)) return { p: best.q.n, sure: dr.sure !== false && best.ci === 0 && best.d < (conv ? 0.015 : 0.001) };
  const near = pps.slice().sort((a, b) => Math.abs(a.n - n) - Math.abs(b.n - n))[0];
  return near && Math.abs(near.n - n) <= n * 0.04 ? { p: near.n, sure: false } : { p: Math.round(n * 100) / 100, sure: false };
}
// A draft from the kind's template: items, prices (in the shown currency), gems.
function mpnDraftFrom(kind, tb) {
  const link = packLinkForBase(tb.id), eff = packEffectiveCols(tb), pc = link.priceCol || 0;
  const gc = tb.columns.findIndex((c) => /^gems$/i.test(String(c || "").trim()));
  const cols = mpItemCols(tb.columns, link).filter((ci) => ci !== gc);
  const items = cols.map((ci) => eff[ci] || String(tb.columns[ci] || ""));
  let rows = (tb.rows || []).filter((r) => mpNum((r.cells || [])[pc]) > 0).map((r) => ({
    p: Math.round(Number(packConvert(mpNum(r.cells[pc]), link.currency).n) * 100) / 100,
    g: gc >= 0 ? mpNum(r.cells[gc]) : 0,
    a: items.map((_, i) => mpNum(r.cells[cols[i]])),
  }));
  if (kind.card) rows = rows.slice(0, 1);
  return { items, rows, gems: gc >= 0, picks: Math.max(1, Number(link.pickCols) || 3), reset: kind.card ? "unlimited" : (typeof link.reset === "number" ? link.reset : 7) };
}
function mpnKindCard(x) {
  const pts = [1, 2, 3].map((i) => t(`mpn_${x.k}_p${i}`)).filter((s) => s && !/^mpn_/.test(s));
  return `<div class="mpn-kc"><span class="mpn-ki">${x.ic}</span><div class="mpn-kt"><b>${esc(t("mpn_k_" + x.k))}${x.k === "any" ? ` <em class="mpn-new">${esc(t("mpn_new_tag"))}</em>` : ""}</b><ul>${pts.map((s) => `<li>${esc(s)}</li>`).join("")}</ul><div class="mpn-dg">${mpnDiagram(x.k)}</div></div></div>`;
}
// The kind card's little picture of how it's bought (mock-up final_6 B – E).
function mpnDiagram(k) {
  const box = (n) => `<i>${n}</i>`, ar = '<em>&rarr;</em>';
  if (k === "ladder") return [1, 2, 3, 4, 5].map(box).join(ar);
  if (k === "any") return `${box("1")}${box("2")}${box("3")}<small>${esc(t("mpn_any_order"))}</small>`;
  if (k === "wishful") return `<i class="p">+</i><i class="p">+</i><i class="p">+</i>${ar}${[1, 2, 3].map(box).join(ar)}<small>${esc(t("mpn_in_order"))}</small>`;
  if (k === "mix") return `<i class="p">+</i><i class="p">+</i><i class="p">+</i>${ar}${[3, 1, 5, 2].map(box).join("")}<small>${esc(t("mpn_any_order"))}</small>`;
  return box(1);
}
// One price point list for the step price sheet: the game's USD prices in the shown currency.
// The Packs page's Prices list (site_config pack_price_points, via currencyPriceSlots), else the built-in game prices.
const MPN_USD = [0.99, 1.99, 2.99, 4.99, 9.99, 19.99, 49.99, 99.99];
function pkPricePointsUsd() {
  const l = typeof currencyPriceSlots === "function" ? currencyPriceSlots().map(Number).filter((n) => n > 0) : [];
  return l.length ? l : MPN_USD.slice();
}
const mpnPP = () => pkPricePointsUsd().map((u) => { const c = packConvert(u, "USD"); return { usd: u, n: Math.round(Number(c.n) * 100) / 100 }; });
// The next game price above p (shown currency), or null once p is the top price.
// Game prices not used by the draft's steps (skip = the step being changed).
// A shown-currency price's USD (the game price it matches, else by the shown rate).
function mpnUsdOf(p) {
  const pps = mpnPP(), q = pps.find((x) => Math.abs(x.n - p) < 0.005);
  if (q) return q.usd;
  const r = pps.find((x) => x.n > 0);
  return r ? p * r.usd / r.n : p;
}
const mpnFreePP = (d, skip) => mpnPP().filter((q) => !d.rows.some((r, i) => i !== skip && Math.abs(r.p - q.n) < 0.005));
// Steps always in price order (lowest first); returns where row `keep` went.
function mpnSortRows(d, keep) {
  const idx = d.rows.map((_, i) => i).sort((a, b) => d.rows[a].p - d.rows[b].p);
  d.rows = idx.map((i) => d.rows[i]);
  if (Array.isArray(d.buys)) d.buys = idx.map((i) => d.buys[i]);
  return idx.indexOf(keep);
}
// The preview of a kind (its template's numbers) as a small pack window.
function mpnPreviewHtml(kind, d, tplTitle) {
  if (!d || !d.rows.length) return "";
  const r = d.rows[0], cur = mpnCur();
  const chips = d.rows.slice(0, 5).map((x, i) => `<span class="pwn-ch${i === 0 ? " on" : ""}"><b>${kind.seq || kind.pick ? i + 1 : esc(x.p.toFixed(2))}</b><small>${kind.seq || kind.pick ? esc(x.p.toFixed(2)) : `&times;${(d.buys || [])[i] || 1}`}</small></span>`).join("");
  const boxes = d.items.map((n, i) => (r.a[i] > 0 ? `<span class="pwn-bx"><span class="pwn-ic">${pkIconHtml(n) || mpIconHtml(n)}</span><b>${esc(shortAmount(r.a[i]))}</b></span>` : "")).join("");
  const note = kind.pick ? `<div class="pwn-lab b"><b>${esc(t("pkw_pick_of").replace("{n}", d.picks).replace("{m}", d.items.length))}</b> <small>${esc(t("pkw_step_amounts").replace("{n}", 1))}</small></div>` : "";
  return `<div class="mpn-pv"><div class="mpn-pvh"><small>${esc(t("mpn_k_" + kind.k))} &middot; ${esc(t("mpn_pv_" + kind.k))}</small><b>${esc(tplTitle || "")}</b></div>
    <div class="mpn-pvb">${kind.card ? `<span class="pwn-ch full on"><b>${esc(t("pkw_one_price"))} &middot; ${esc(packFmtMoney(r.p, cur))}</b></span>` : `<div class="pwn-chs">${chips}</div>`}${d.gems && r.g > 0 ? pkbGemStripS(r.g) : ""}${note}<div class="pwn-bxs">${boxes}</div><div class="pwn-note">${esc(t("mpn_pvnote_" + kind.k))}</div></div></div>`;
}
const pkbGemStripS = (n) => `<div class="pwn-gem"><img src="${esc(MATERIAL_ICONS.gems)}" alt="" /><b>${esc(Math.round(n).toLocaleString())}</b></div>`;
function mpnHtml(previewOf) {
  const s = MP_NEW, kinds = mpnKinds(), cur = mpnCur();
  const tabs = `<div class="mpn-tabs"><button type="button" class="${s.page >= 1 ? "on" : ""}" data-mpnpage="1"><i></i>${esc(t("mpn_tab_pack"))}</button><button type="button" class="${s.page === 2 ? "on" : ""}" data-mpnpage="2" ${s.d ? "" : "disabled"}><i></i>${esc(t("mpn_tab_set"))}</button></div>`;
  let body = "", foot = "", sheet = "";
  if (s.page === 1 && !s.d) {
    body = `<div class="mpn-car" data-mpncar>${kinds.map((x) => { const pv = previewOf ? previewOf(x) : null; return `<div class="mpn-slide${x.k === s.kind ? " on" : ""}" data-mpnkc="${x.k}">${mpnKindCard(x)}${pv ? mpnPreviewHtml(x, pv.d, pv.title) : ""}</div>`; }).join("")}</div><div class="crs-dots mpn-dots">${kinds.map((x) => `<i class="${x.k === s.kind ? "on" : ""}"></i>`).join("")}</div><div class="mpn-sw">&#8249; ${esc(t("mpn_swipe"))} &#8250;</div>`;
    foot = `<button type="button" class="mpn-go" data-mpnuse>${esc(t("mpn_use"))} &#8250;</button>`;
  } else if (s.page === 1) {
    const d = s.d, kind = kinds.find((x) => x.k === s.kind) || kinds[0], sel = Math.min(s.sel || 0, d.rows.length - 1), r = d.rows[sel];
    const chips = d.rows.map((x, i) => `<span class="mpn-stw"><button type="button" class="pwn-ch${i === sel ? " on" : ""}${x.chk ? " chk" : ""}${x.wk ? " wk" : ""}" data-mpnstep="${i}"${x.wk ? ` title="${esc(t("mpn_worked_out"))}"` : ""}><b>${esc(kind.seq || kind.pick ? t("pkd_step").replace("{n}", i + 1) : t("pkd_price_n").replace("{n}", i + 1))}</b><small>${esc(x.p.toFixed(2))}</small>${x.chk ? `<em class="mpn-chk">${esc(t("mpn_check_price"))}</em>` : ""}</button>${d.rows.length > 1 && !kind.card ? `<button type="button" class="mpn-stx" data-mpnrmstep="${i}" aria-label="${esc(t("mpn_rm_step"))}">&times;</button>` : ""}</span>`).join("") + (kind.card || !mpnFreePP(d, -1).length ? "" : `<button type="button" class="pwn-ch mpn-addst" data-mpnaddstep><b>+ ${esc(t("mpn_step_l"))}</b></button>`);
    const boxes = d.items.map((n, i) => `<button type="button" class="pwn-bx mpn-dsh${s.it === i ? " on" : ""}" data-mpnitem="${i}" title="${esc(materialDisplayName(n) || n)}"><span class="pwn-ic">${pkIconHtml(n) || mpIconHtml(n)}</span><b>${esc(shortAmount(r.a[i] || 0))}</b></button>`).join("") + `<button type="button" class="pwn-bx mpn-dsh mpn-plus" data-mpnadditem aria-label="${esc(t("pkc_item"))}"><b>+</b></button>`;
    body = `<div class="mpn-win"><div class="mpn-wh"><small>${esc(t("mpn_k_" + kind.k))} &middot; ${esc(t("mpn_yours"))}</small><label class="mpn-nmw"><input class="mpn-nm" data-mpnname maxlength="60" value="${esc(s.title)}" placeholder="${esc(t("mpn_name_ph"))}" autocomplete="off" /><span aria-hidden="true">&#9998;</span></label></div>
      <div class="mpn-wb">${d.fromScan ? `<div class="pks-made">&#128247; ${esc(t("pks_made_note"))}${d.unknown ? `<small>${esc(t("pks_unknown_out").replace("{n}", d.unknown))}</small>` : ""}</div>` : ""}<div class="mpn-tip">&#9998; ${esc(t("mpn_tap_tip"))}</div>
      ${s.set ? `<div class="mpn-optl">${esc(t("mpn_set_opts").replace("{n}", s.set.length))}</div><div class="pwn-seg mpn-opts" role="group">${s.set.map((o, i) => `<button type="button" class="pwn-tab${i === s.setI ? " on" : ""}" data-mpnopt="${i}" aria-pressed="${i === s.setI}">${esc(o.opt)}</button>`).join("")}</div>` : ""}
      <div class="pwn-chs mpn-chs" role="group">${chips}</div>
      <div class="mpn-gem${d.gems ? "" : " off"}"><span class="mpn-gv"><img src="${esc(MATERIAL_ICONS.gems)}" alt="" /><b>${d.gems ? esc(Math.round(r.g || 0).toLocaleString()) : esc(t("mpn_gems"))}</b></span><input type="checkbox" class="pkv-sw" data-mpngems ${d.gems ? "checked" : ""} aria-label="${esc(t("mpn_gems"))}" /></div>
      ${kind.pick ? `<div class="mpn-picks"><span>${esc(t("mpn_picks"))}</span><span class="mpn-stp"><button type="button" data-mpnpk="-1">&minus;</button><b>${d.picks}</b><button type="button" data-mpnpk="1">+</button></span></div><div class="pwn-lab b"><b>${esc(t("pkw_pick_of").replace("{n}", d.picks).replace("{m}", d.items.length))}</b> <small>${esc(t("pkw_step_amounts").replace("{n}", sel + 1))}</small></div>` : ""}
      <div class="pwn-bxs">${boxes}</div>
      <div class="mpn-cur">${esc(t("mpn_cur_note").replace("{cur}", cur))}</div></div></div>`;
    foot = `<button type="button" class="mpn-go" data-mpnpage="2">${esc(t("mpn_next_set"))} &#8250;</button>`;
    if (s.sheet === "price" || s.sheet === "addprice") {
      const add = s.sheet === "addprice", pps = mpnFreePP(d, add ? -1 : sel), cand = s.pp != null ? s.pp : add ? -1 : r.p;
      const isOn = (p) => (add ? !!(s.pps && s.pps.has(p.n)) : Math.abs(p.n - cand) < 0.005), nAdd = add && s.pps ? s.pps.size : 0;
      sheet = `<div class="mpn-sh"><div class="mpn-shh"><b>${esc(add ? t("mpn_add_step") : t("mpn_step_price").replace("{n}", sel + 1))}</b><small>${esc(t("mpn_cur_note").replace("{cur}", cur))}</small></div>
        ${!add && r.chk ? `<div class="mpn-chkl">&#9888; ${esc(t("mpn_check_price_l"))}</div>` : ""}<div class="mpn-ppl${add ? " multi" : ""}">${pps.map((p) => `<button type="button" class="mpn-pp${isOn(p) ? " on" : ""}" data-mpnpp="${p.usd}"${add ? ` role="checkbox" aria-checked="${isOn(p)}"` : ""}>${add ? '<i class="mpn-tick" aria-hidden="true"></i>' : ""}<span>${esc(packFmtMoney(p.n, cur))}${cur !== "USD" ? ` <small>&middot; $${p.usd.toFixed(2)}</small>` : ""}</span>${isOn(p) && !add ? "<b>&#10003;</b>" : ""}</button>`).join("")}</div>
        ${d.gems && !add ? `<div class="mpn-k">${esc(t("mpn_gems_step"))}</div><input class="mpn-in" inputmode="numeric" data-mpngemamt value="${esc(String(r.g || 0))}" />` : ""}
        ${add && d.rows.length && nAdd ? (() => { const rf = mpnLadder().some((x) => s.pps.has(x.n)) ? mpnLadderRefs(d).sort((a, b) => b.l.li - a.l.li)[0] : null; return `<label class="pkoe-asf mpn-fill"><span><b>${esc(t("pkoe_as_fill"))}</b><small>&times;1 &times;2 &times;4 &times;10 &times;20 &middot; ${esc(rf ? t("pkoe_as_from").replace("{p}", packFmtMoney(rf.r.p, cur)) + " · " + t("pkoe_as_scaled") : t("pkoe_as_scaled"))}</small></span><input type="checkbox" class="pkv-sw" data-mpnfill ${s.fill ? "checked" : ""} /></label>`; })() : ""}
        ${add ? `<div class="mpn-cur">${esc(t(s.fill && d.rows.length && nAdd ? "mpn_add_fill_note" : "mpn_add_step_note"))}</div>` : ""}
        ${!add && d.rows.length > 1 && !kind.card ? `<button type="button" class="mpn-rm" data-mpnrmstep="${sel}">&times; ${esc(t("mpn_rm_step"))}</button>` : ""}
        <div class="mpn-shf"><button type="button" class="mpn-cx" data-mpnshx>${esc(t("cancel"))}</button><button type="button" class="mpn-ok" data-mpnshok${add && !nAdd ? " disabled" : ""}>${esc(add ? (nAdd > 1 ? t("mpn_add_n_steps").replace("{n}", nAdd) : t("mpn_add_step_ok")) : t("mpn_done"))}</button></div></div>`;
    } else if (s.sheet === "item" && s.it != null && d.items[s.it] != null) {
      const cur0 = s.pick || d.items[s.it], q = String(s.q || "").toLowerCase();
      const all = packResourceChoices("").filter((n) => !/^gems$/i.test(n));
      const list = all.filter((n) => !q || n.toLowerCase().includes(q) || String(materialDisplayName(n) || "").toLowerCase().includes(q));
      sheet = `<div class="mpn-sh"><div class="mpn-shh"><b>${esc(t("mpn_change_item"))}</b><small>${esc(t("pkd_step").replace("{n}", sel + 1))} &middot; ${esc(t("mpn_row_n").replace("{n}", s.it + 1))}</small></div>
        <input type="search" class="mpn-in mpn-q" data-mpnq value="${esc(s.q || "")}" placeholder="&#128269; ${esc(t("mpn_search"))}" />
        <div class="mpn-amt"><span>${esc(t("mpn_amount"))}</span><input class="mpn-in" inputmode="numeric" data-mpnamt value="${esc(String(r.a[s.it] || ""))}" />${d.items.length > 1 ? `<button type="button" class="mpn-rmi" data-mpnrmitem>&times; ${esc(t("pkc_del_item"))}</button>` : ""}</div>
        <div class="mpn-k">${esc(t("mpn_res_mat"))}</div>
        <div class="mpn-grid">${list.map((n) => `<button type="button" class="mpn-gi${n.toLowerCase() === String(cur0).toLowerCase() ? " on" : ""}" data-mpnpick="${esc(n)}" title="${esc(materialDisplayName(n) || n)}"><span>${pkTileIcHtml(n) || mpIconHtml(n)}</span><small>${esc(pkTileName(n))}</small></button>`).join("")}</div>
        <div class="mpn-shf"><button type="button" class="mpn-cx" data-mpnshx>${esc(t("cancel"))}</button><button type="button" class="mpn-ok" data-mpnshok>${esc(t("mpn_use_item").replace("{x}", materialDisplayName(itemShortName(cur0)) || cur0))}</button></div></div>`;
    }
  } else {
    const d = s.d, kind = kinds.find((x) => x.k === s.kind) || kinds[0];
    const resets = [["7", t("pack_reset_weekly")], ["14", t("pack_reset_biweekly")], ["28", t("pack_reset_monthly")], ["1", t("pack_reset_daily")], ["once", t("pack_reset_once")], ["unlimited", t("pack_reset_unlimited")]];
    const card = (ic, title, sub, inner) => `<section class="pkv-card mpn-sc"><div class="pkv-h"><span class="pkv-ic">${ic}</span><span class="pkv-t"><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</span></div><div class="pkv-b">${inner}</div></section>`;
    body = card("&#127919;", t("mp_used_for"), t("mpn_used_sub"), `<div class="mpk-pgs">${PACK_PAGE_GROUPS.map((g) => `<button type="button" class="mpn-pg${s.groups.includes(g.key) ? " on" : ""}" data-mpnpg="${esc(g.key)}" aria-pressed="${s.groups.includes(g.key)}">${esc(packGroupLabel(g))}</button>`).join("")}</div>`)
      + card("&#128197;", t("mpn_when"), "", `<div class="mpn-sw">${pkswRowsHtml(d.sw || "", d.ub === true, d.win, "mpnsw")}</div>${/^n:/.test(d.sw || "") ? "" : `<label class="bset-row"><span class="bset-l">${esc(t("pkd_back"))}<small>${esc(t("mpn_back_sub"))}</small></span><span class="bset-c"><select class="keep-w" data-mpnreset>${resets.map(([v, l]) => `<option value="${v}" ${String(d.reset) === v ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></span></label>
        <label class="bset-row"><span class="bset-l">${esc(t("mpn_start"))}</span><span class="bset-c"><input type="date" class="keep-w" data-mpnstart value="${esc(d.start || "")}" /></span></label>
        <label class="bset-row"><span class="bset-l">${esc(t("mpn_lasts"))}</span><span class="bset-c"><input type="number" min="1" class="keep-w mpn-num" data-mpnwin value="${esc(String(d.win || ""))}" placeholder="&mdash;" /> ${esc(t("pkd_days_k").toLowerCase())}</span></label>`}`)
      + card("&#128722;", t("mpn_buys"), t("mpn_buys_d"), d.rows.map((x, i) => `<label class="bset-row"><span class="bset-l">${esc(kind.seq || kind.pick ? t("pkd_step").replace("{n}", i + 1) : t("pkd_price_n").replace("{n}", i + 1))} &middot; ${esc(packFmtMoney(x.p, cur))}</span><span class="bset-c"><input type="number" min="1" class="keep-w mpn-num" data-mpnbuys="${i}" value="${esc(String((d.buys || [])[i] || 1))}" /></span></label>`).join(""))
      + card("&#129518;", t("pkv_budgets"), "", `<label class="pkb-budrow"><span>${esc(t("pk_in_budgets"))}</span><input type="checkbox" class="pkv-sw" data-mpnbud ${d.bud === false ? "" : "checked"} /></label>`)
      + `<div class="mpn-cur">${esc(t("mpn_cur_note").replace("{cur}", cur))}</div>`;
    if (s.set) body = `<div class="mpn-optl">${esc(t("mpn_set_all").replace("{n}", s.set.length))} &middot; ${esc(s.set.map((o) => o.opt).join(" · "))}</div>` + body;
    foot = `<button type="button" class="mpn-bk" data-mpnpage="1">&#8249; ${esc(t("mpn_back"))}</button><button type="button" class="mpn-go" data-mpnmake>&#10003; ${esc(t("mpn_create_pack"))}</button>`;
  }
  return `<div class="modal-overlay mpn-ov" data-mpnov><div class="modal-box mpn mpn2" role="dialog" aria-label="${esc(t("mpk_new"))}">
    <div class="mpn-h"><div><small>${esc(t("mpk_new"))} &middot; ${esc(s.d && s.d.fromScan ? t("pks_from_shot") : t("mpn_page_of").replace("{n}", s.page))}</small><b>${esc(s.page === 2 ? t("mpn_set_title").replace("{name}", s.title || "") : s.d ? t("mpn_fill") : t("mpn_choose"))}</b></div><button type="button" class="mpn-x" data-mpnclose aria-label="${esc(t("close_button"))}">&times;</button></div>
    ${tabs}<div class="mpn-b">${body}</div><div class="mpn-f2${s.page === 2 ? " two" : ""}">${foot}</div>${sheet ? `<div class="mpn-shov" data-mpnshov>${sheet}</div>` : ""}</div></div>`;
}
// Packs page "Pack dates": every pack whose
// link lets visitors set their own date, except the stacking weekly /
// monthly cards (My Purchases → Weekly cards) and the New Gen packs (their
// own card on My Purchases). One short row each: name, how often and when
// it comes next, one date box, ⚙ (admin: open the pack's settings).
// Visitors save their own date (calc_state my_pack_dates); the admin sets the
// pack's date, which is also visitors' default.
function renderMyPackDates(el, tables, flat) {
  if (!el) return;
  const ownerEdit = IS_OWNER;
  const list = tables.filter((tb) => { const l = packLinkForBase(tb.id); return l.visitorDate && typeof l.reset === "number" && !packStackInfo(l.reset) && !packIsNewGen(l) && !l.template; });
  if (!list.length) { el.innerHTML = `<p class="meta" style="margin:4px 2px;">${esc(t("pkb_dates_empty"))}</p>`; return; }
  // Pack days run on the game's UTC day (see packStartOfToday), so these
  // dates do too - local dates were a day off near midnight UTC.
  const today = packStartOfToday();
  const fmt = (days) => { const d = new Date(today.getTime() + days * 86400000); try { return d.toLocaleDateString(LANG === "en" ? undefined : LANG, { day: "numeric", month: "short", timeZone: "UTC" }); } catch (e) { return packDayKey(d); } };
  // Dated packs of one group move together (see partners below), so they're
  // one row: e.g. both Myriad Bazaar tables are "Myriad Bazzar".
  const rows = [], together = new Map(); // lead id -> how many tables it stands for
  // Only tables linked as one pack (same "Same pack as" set, e.g. the two
  // Myriad Bazaar tables) share a row; a shared category (Events: Fishing Event,
  // Dreamscape Memory) does not (Fishing Event was hidden
  // inside the Dreamscape Memory row).
  const setKey = (id) => packLinkSetOf(id) || "";
  // "Same dates as": a pack that follows another pack's
  // dates (e.g. Megeventure Boost → Mergeventure) is one row with the leader,
  // shown under the leader's name only, one date box (it changes the leader).
  const dateLead = (id) => packLinkForBase(id).dateWith || String(id);
  const rowKey = (id) => { const ld = dateLead(id); return setKey(ld) ? "s:" + setKey(ld) : "d:" + ld; };
  const byId = new Map(tables.map((x) => [String(x.id), x]));
  list.forEach((tb) => {
    const k = rowKey(tb.id);
    const at = rows.findIndex((x) => rowKey(x.id) === k);
    const isSet = k.startsWith("s:") && !!setKey(tb.id) && setKey(tb.id) === k.slice(2);
    if (at < 0) {
      // The row stands for the leader (when it is one of the tables).
      const ld = dateLead(tb.id), lt = byId.get(ld);
      rows.push(lt && !setKey(ld) ? lt : tb);
      return;
    }
    const lead = rows[at];
    if (isSet) together.set(String(lead.id), (together.get(String(lead.id)) || 1) + 1);
  });
  const rowTitle = (tb) => { const n = together.get(String(tb.id));
    // An event (a pack others follow): its event name, see packEventName.
    const ld = byId.get(dateLead(tb.id)) || tb;
    if (packEventFollowers(ld, tables).length) return `<b>&#128279; ${esc(packEventName(ld, tables))}</b>${n ? ` <span class="meta">(${esc(t("pk_tables_n").replace("{n}", n))})</span>` : ""}`;
    return n ? `<b>${esc(String(tb.title || "").split(":")[0].trim())}</b> <span class="meta">(${esc(t("pk_tables_n").replace("{n}", n))})</span>` : `<b>${esc(tb.title || "")}</b>`; };
  const anyMine = list.some((tb) => MY_PACK_DATES[String(tb.id)] || MY_PACK_DATES[dateLead(tb.id)]);
  // flat (the Pack dates window, step 162): the rows only, no fold or long description
  el.innerHTML = `${flat ? `<div class="pkd-box pkd-flat" data-mydatesbox>` : `<details class="panel pkd-box" data-mydatesbox ${MY_DATES_PREVIEW_OPEN ? "open" : ""}>
    <summary class="pkd-sum"><span class="pkd-t"><span data-mydatesarrow>${MY_DATES_PREVIEW_OPEN ? "&#9662;" : "&#9656;"}</span> ${esc(t("pk_dates_title"))}${!ownerEdit && anyMine ? ` <span class="pkd-mine">${esc(t("pk_your_date"))}</span>` : ""}</span><span class="meta">${rows.length} ${esc(t("pk_preview_packs"))}</span></summary>
    <div class="meta pkd-desc">${esc(t(ownerEdit ? "pk_dates_owner_desc" : "pk_dates_desc"))}</div>`}
    ${rows.map((tb) => {
      const l = packLinkFor(tb.id);
      const offs = packResetOffsets(l.reset, l.resetDay, 400, l.window);
      const next = offs.find((o) => o > 0);
      const then = next != null ? offs.find((o) => o > next) : null;
      const sub = `${packEveryText(l.reset, l.resetDay)}${offs[0] === 0 ? ` · ${t("pur_now")}` : ""}${next != null ? ` · ${t("pk_dates_next").replace("{date}", fmt(next))}` : ""}${then != null ? ` · ${t("pk_dates_then").replace("{date}", fmt(then))}` : ""}`;
      const value = next != null ? packDayKey(new Date(today.getTime() + next * 86400000)) : (packValidDay(l.resetDay) || "");
      return `<div class="pkd-row">
        <div class="pkd-n">${rowTitle(tb)}<div class="meta">${esc(sub)}</div></div>
        <input type="date" class="keep-w pkd-in" data-mydate="${esc(tb.id)}" value="${esc(value)}" aria-label="${esc(t("pk_arrives_on"))}" />
        ${ownerEdit ? `<button type="button" class="pkd-gear" data-mydatesopen="${esc(tb.id)}" title="${esc(t("pk_preview_open"))}" aria-label="${esc(t("pk_preview_open"))}">&#9881;</button>` : ""}
      </div>`;
    }).join("")}
    ${ownerEdit || anyMine ? `<div class="pkd-foot">${ownerEdit ? `<span class="meta">&#9881; = ${esc(t("pk_admin_only"))}</span>` : "<span></span>"}${anyMine ? `<button type="button" class="linklike" data-mydateresetall>${esc(t("pk_reset_all_dates"))}</button>` : ""}</div>` : ""}
  ${flat ? "</div>" : "</details>"}`;
  if (!flat) {
    const det = el.querySelector("details");
    det.addEventListener("toggle", () => {
      MY_DATES_PREVIEW_OPEN = det.open;
      try { localStorage.setItem("my_pack_dates_open", det.open ? "1" : "0"); } catch (e) {}
      const a = det.querySelector("[data-mydatesarrow]"); if (a) a.innerHTML = det.open ? "&#9662;" : "&#9656;";
    });
  }
  el.querySelectorAll("[data-mydatesopen]").forEach((b) => b.addEventListener("click", () => packOpenSettingsHere(b.dataset.mydatesopen)));
  const save = async () => {
    Object.keys(MY_PACK_DATES).forEach((k) => { if (!packValidDay(MY_PACK_DATES[k])) delete MY_PACK_DATES[k]; });
    PACK_PLAN_CACHE.clear(); PACK_EARLIEST_CACHE.clear();
    if (typeof budgetInvalidate === "function") budgetInvalidate();
    PACK_TABLES_CACHE = PACK_TABLES_STASH = null;
    setTimeout(() => renderMyPackDates(el, tables, flat), 0); // not while the input is still handling its change/blur
    await saveCalcState("my_pack_dates", MY_PACK_DATES);
  };
  // Linked dated packs come together, so a new date moves every table of the set.
  // A date-joined row changes its leader (the others follow it).
  const partners = (id0) => {
    const id = dateLead(id0);
    const g = setKey(id);
    if (!g) return [String(id)];
    return list.filter((tb) => setKey(tb.id) === g && !packLinkForBase(tb.id).dateWith).map((tb) => String(tb.id));
  };
  el.querySelectorAll("[data-mydate]").forEach((inp) => inp.addEventListener("change", () => {
    const id0 = inp.dataset.mydate;
    // Admin: the pack's own date, the same box as in its settings.
    if (ownerEdit) {
      if (!packValidDay(inp.value)) return;
      partners(id0).forEach((id) => { PACK_LINKS[id] = PACK_LINKS[id] || { pages: [], priceCol: 0, cols: {} }; PACK_LINKS[id].resetDay = inp.value; });
      PACK_EARLIEST_CACHE.clear(); PACK_TABLES_CACHE = PACK_TABLES_STASH = null;
      savePackLinks();
      setTimeout(() => renderMyPackDates(el, tables, flat), 0);
      return;
    }
    partners(id0).forEach((id) => { if (inp.value) MY_PACK_DATES[id] = inp.value; else delete MY_PACK_DATES[id]; });
    save();
  }));
  const all = el.querySelector("[data-mydateresetall]");
  // Only the packs in this box (the weekly cards have their own Reset all).
  if (all) all.addEventListener("click", () => { list.forEach((tb) => { delete MY_PACK_DATES[String(tb.id)]; delete MY_PACK_DATES[dateLead(tb.id)]; }); save(); });
}
// Packs page: open a pack's settings (its editor is built on first Edit).
function packOpenSettingsHere(id) {
  if (PKB_HOOK && TAB === "packs") {
    // Packs B: open the pack's window, its settings showing
    const dp = document.getElementById("pkbDpSheet");
    if (dp) dp.hidden = true;
    PKB_HOOK.open(id);
    setTimeout(() => { const box = document.querySelector(".pkb-panel details[data-packlink]"); if (box) { box.open = true; box.scrollIntoView({ behavior: "smooth", block: "start" }); } }, 60);
    return;
  }
  const panel = document.querySelector(`[data-packtable][data-pkid="${window.CSS.escape(String(id))}"]`);
  if (!panel) { toast(t("pk_preview_notshown")); return; }
  if (!PACKS_OPEN.has(String(id))) { const ed = panel.querySelector("[data-pk-toggle]"); if (ed) ed.click(); }
  const box = panel.querySelector("details[data-packlink]");
  if (!box) { panel.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
  box.open = true;
  box.scrollIntoView({ behavior: "smooth", block: "center" });
}
// The green line under a card's "Still active" box.
function packActiveNoteText(tableId) {
  const n = packActiveDays(tableId);
  if (!n) return "";
  const l = packLinkFor(tableId), st0 = packStackInfo(packLinkForBase(tableId).reset);
  if (!st0) return "";
  const fmtD = (d) => d.toLocaleDateString(LANG === "en" ? undefined : LANG, { day: "numeric", month: "short", timeZone: "UTC" });
  if (!l.activeDaysLeft) return t("pk_active_done");
  const next = new Date(l.activeUntil.getTime() + 86400000);
  const more = Math.max(0, Math.floor((st0.cap - l.activeDaysLeft) / st0.days));
  return t("pk_active_note").replace("{date}", fmtD(l.activeUntil)).replace("{left}", l.activeDaysLeft).replace("{next}", fmtD(next)).replace("{more}", more);
}
// My Purchases' "change ›" opens the Packs page's Pack dates & prices window at New heroes.
let PKB_DP_FOCUS = null;

// ============================================================
// PACK CALENDAR - when each pack comes and how long it stays.
// Its own page, reached from the Calendar button on the Packs page.
// Design C2 "Week strip + bars": two answer boxes
// (today / next event), one week at a time as 7 day tiles over a bar chart
// (events first, then packs; bars past the week edge are cut ‹ ›), then the
// picked day's list. A bar or a row opens the pack's sheet (dates, what it
// gives, price steps with ★ for the steps in the person's plan, + Will buy,
// Open pack ›); ⚙ Filter (types, ★ In my plan only); the week title opens a
// month picker. Every item is drawn from data the pack already carries: how
// often it comes back, its next date and how many days one copy lasts.
// ============================================================
let PACK_CAL_KEY = null;
let PACK_CAL_MORE_BARS = false; // "+ N more bars" opened
let PACK_CAL_SHEET = null;      // { type: "pack", g, a, ti } | { type: "filter" } | { type: "month", m }
// Filter (kept in this browser like the old chips): kinds switched off and
// "★ In my plan only". Default = everything on, plan-only off.
const PACK_CAL_KINDS = ["weekly", "monthly", "event", "newheroes", "unlocks"];
const PACK_CAL_FILTER = (() => {
  const f = { off: new Set(), plan: false };
  try {
    const s = JSON.parse(localStorage.getItem("packcal_filter") || "null");
    if (s && Array.isArray(s.off)) s.off.forEach((k) => { if (PACK_CAL_KINDS.includes(k)) f.off.add(k); });
    if (s && s.plan === true) f.plan = true;
  } catch (e) { /* blocked */ }
  return f;
})();
function packCalSaveFilter() {
  try { localStorage.setItem("packcal_filter", JSON.stringify({ off: [...PACK_CAL_FILTER.off], plan: PACK_CAL_FILTER.plan })); } catch (e) { /* blocked */ }
}
// A tinted box in an event's colour (background / border alpha).
function gameEventTint(key, bg = 0.13, bd = 0.35) {
  const h = gameEventColor(key).slice(1), r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  return `background:rgba(${r},${g},${b},${bg});border-color:rgba(${r},${g},${b},${bd});`;
}
function packCalIconSrc(name) {
  if (!name) return "";
  return itemRegIcon(name) || (String(name).toLowerCase() === "gems" ? MATERIAL_ICONS.gems : "") || bpIcon({ name }) || materialIconSrc(name) || "";
}
function packCalImg(name, cls) {
  const s = packCalIconSrc(name);
  return s ? `<img class="${cls || ""}" src="${esc(s)}" alt="" loading="lazy" />` : "";
}
// A bar's name that doesn't fit inside it goes beside it, on the side with the
// most room (two lines there when needed); with no room on either side it
// wraps to two lines inside the bar.
function packCalFit(root) {
  (root || document).querySelectorAll(".pcg-bar").forEach((b) => {
    const row = b.parentElement;
    row.querySelectorAll(".pcg-side").forEach((x) => x.remove());
    b.classList.remove("out", "two");
    const nm = b.querySelector(".nm");
    if (!nm || nm.scrollWidth <= nm.clientWidth + 1) return;
    const need = nm.scrollWidth + 2;
    const a = Number(b.style.getPropertyValue("--a")) || 0, w = Number(b.style.getPropertyValue("--w")) || 1;
    const colW = row.clientWidth / 7;
    const rRoom = (7 - a - w) * colW - 8, lRoom = a * colW - 8;
    const side = rRoom >= lRoom ? "r" : "l", room = Math.max(rRoom, lRoom);
    if (room >= need || (room >= 56 && room * 1.9 >= need)) {
      const o = document.createElement("span");
      o.className = `pcg-side ${side}${room >= need ? "" : " two"}`;
      o.textContent = nm.textContent;
      o.style.setProperty("--a", a); o.style.setProperty("--w", w);
      o.style.maxWidth = `${Math.floor(room)}px`;
      o.addEventListener("click", () => b.click());
      row.appendChild(o);
      b.classList.add("out");
    } else b.classList.add("two");
  });
}
// The day row stays at the top of the screen while the grid scrolls past
// (CSS sticky can't work: the body is the scroll box, see wirePlxPinned).
let PACK_CAL_PINF = null;
function packCalPin(root) {
  if (PACK_CAL_PINF) { window.removeEventListener("scroll", PACK_CAL_PINF); window.removeEventListener("resize", PACK_CAL_PINF); PACK_CAL_PINF = null; }
  const ph = root.querySelector(".pcg-dh-ph"), el = ph && ph.firstElementChild, grid = root.querySelector(".pcg");
  if (!el || !grid) return;
  let lastW = innerWidth;
  const f = () => {
    if (!el.isConnected) { window.removeEventListener("scroll", f); window.removeEventListener("resize", f); if (PACK_CAL_PINF === f) PACK_CAL_PINF = null; return; }
    if (innerWidth !== lastW) { lastW = innerWidth; packCalFit(root); }
    const r = ph.getBoundingClientRect(), gb = grid.getBoundingClientRect().bottom;
    const pin = r.top < 0 && gb > el.offsetHeight + 40;
    if (pin !== el.classList.contains("is-pinned")) { ph.style.height = pin ? `${ph.offsetHeight}px` : ""; el.classList.toggle("is-pinned", pin); }
    if (pin) { el.style.left = `${r.left}px`; el.style.width = `${r.width}px`; } else { el.style.left = ""; el.style.width = ""; }
  };
  PACK_CAL_PINF = f;
  window.addEventListener("scroll", f, { passive: true });
  window.addEventListener("resize", f);
  f();
}
let PACK_CAL_FROM_PACKS = false; // the calendar was opened from the Packs page's 📅 (its ‹ Marketplace goes back)
async function renderPackCalendarPageMain() {
  const seq = RENDER_SEQ;
  const [tablesLoaded] = await Promise.all([packTablesRows(), ensurePackLinks()]);
  if (seq !== RENDER_SEQ) return;
  const { loc, t0, monIdx, dateOf, offOf, fmt, md, wd, wdmd, groups, plan, inPlanAt, planGroups, collect } = packCalModel(tablesLoaded);
  const shownItem = (it) => {
    if (it.kind === "event") return !PACK_CAL_FILTER.off.has("event");
    if (PACK_CAL_FILTER.off.has(it.kind)) return false;
    if (PACK_CAL_FILTER.plan && it.gi != null) return groups[it.gi].plan.length > 0;
    return true;
  };
  const evCol = (it) => (it.kind === "event" ? (it.ev === "wheel" ? PACK_CAL_COL.wheel : gameEventColor(it.ev)) : PACK_CAL_COL[it.kind] || PACK_CAL_COL.weekly);

  // ---- the pack sheet ----
  const resetText = (l) => {
    const r = l.reset;
    if (r >= PACK_ONE_TIME_DAYS) return t("pack_reset_once");
    const preset = PACK_RESET_PRESETS.find((x) => x.days === r);
    return preset ? t("pack_reset_" + preset.key) : packEveryText(r, l.resetDay);
  };
  const kindName = (k) => t({ weekly: "pack_cal_weekly", monthly: "pack_cal_monthly", event: "pack_cal_events", newheroes: "pack_cal_new_heroes", unlocks: "pcl_unlocks" }[k] || "pack_cal_other");
  const needMap = plan && plan.need ? plan.need : null;
  const isNeeded = (k, d = 0) => !!needMap && ((needMap[k] || 0) > 0 || (d < 2 && !!PACK_BUNDLES[k] && Object.keys(PACK_BUNDLES[k]).some((c) => isNeeded(c, d + 1))));
  const appsOf = (gp, horizon) => {
    const l = gp.link;
    return gp.newGen && newGenBaseDay()
      ? newGenAppearances(gp.tables[0].id, Number(l.window) || 0).map((x) => ({ a: offOf(x.start), b: offOf(x.start) + x.days - 1 })).filter((x) => x.b >= 0)
      : packAppearances(l.reset, packPlanAnchor(l), l.window, horizon).map((x) => ({ a: x.offset, b: x.offset + (l.window > 0 ? l.window : 1) - 1 }));
  };
  const daysLeftPill = (a, b, gp) => {
    if (gp && gp.link.reset === 1 && !gp.newGen) return `<span class="pcl-pill now">${esc(t("pcl_every_day"))}</span>`;
    if (a > 0) return `<span class="pcl-pill ice">${esc(t("pcl_starts_in").replace("{n}", a))}</span>`;
    const left = b + 1;
    if (left <= 1) return `<span class="pcl-pill end">${esc(t("pcl_last_day"))}</span>`;
    return `<span class="pcl-pill ${left <= 3 ? "end" : "now"}">${esc(left <= 3 ? t("pcl_ends_day").replace("{day}", wd(b)).replace("{n}", left) : t("pcl_days_left").replace("{n}", left))}</span>`;
  };
  function packSheetHtml(st) {
    const gp = groups[st.g];
    if (!gp) return "";
    const ti = Math.min(st.ti || 0, gp.tables.length - 1);
    const tb = gp.tables[ti], l = packLinkFor(tb.id);
    const apps = appsOf(gp, 400);
    const cur = apps.find((x) => x.a <= st.a && x.b >= st.a) || apps.find((x) => x.b >= st.a) || { a: st.a, b: st.a };
    const next = apps.find((x) => x.a > cur.b);
    const range = (x) => (x.a === x.b ? wdmd(x.a) : `${md(x.a)} → ${md(x.b)}`);
    const win = Number(l.window) || 0;
    const wdays = win > 0 && win < 7 && l.reset % 7 === 0 ? ` · ${wd(cur.a)}–${wd(cur.a + win - 1)}` : "";
    const sub = gp.newGen
      ? `${t("pack_cal_new_heroes")}${packNewGenLabel(dateOf(cur.a), l.reset, gp.tables[0].id) ? " · " + packNewGenLabel(dateOf(cur.a), l.reset, gp.tables[0].id) : ""} · ${t("pcl_one_time")}`
      : [l.reset === 1 ? "" : kindName(gp.kind), resetText(l)].filter((x, i, a) => x && a.indexOf(x) === i).join(" · ") + wdays;
    const cols = packCalCols(tb);
    // Main item = the first needed column, else the first one.
    const main = cols.find((c) => isNeeded(c.name)) || cols[0];
    const chips = cols.slice().sort((x, y) => (isNeeded(y.name) ? 1 : 0) - (isNeeded(x.name) ? 1 : 0)).map((c) => `<span class="pcl-chip${isNeeded(c.name) ? " need" : ""}" title="${esc(materialDisplayName(c.name) || c.name)}">${packCalImg(c.name)}<span>${esc(materialDisplayName(c.name) || c.name)}</span></span>`).join("");
    // Steps in the plan (★): plain rows / buy-in-order runs of this table.
    const mine = gp.plan.filter((x) => (x.r.tables || []).map(String).includes(String(tb.id)));
    const starred = new Set();
    mine.forEach((x) => { if (x.r.row == null) return; if (l.sequential) { for (let k = x.r.from || 0; k <= x.r.row; k++) starred.add(k); } else starred.add(x.r.row); });
    const steps = (tb.rows || []).map((r, ri) => ({ ri, price: packParseNum((r.cells || [])[l.priceCol || 0]), qty: main ? packParseNum((r.cells || [])[main.ci]) : 0 })).filter((s) => s.price > 0);
    const stepsHtml = steps.map((s, k) => `<div class="pcl-step${starred.has(s.ri) ? " on" : ""}"><span class="pcl-st-n">${starred.has(s.ri) ? "★ " : ""}${esc(t("pcl_step").replace("{n}", k + 1))}</span><span class="pcl-st-q">${main ? packCalImg(main.name) : ""}${s.qty > 0 ? esc(Math.round(s.qty).toLocaleString()) : ""}</span><b>${esc(packFmtMoney(s.price, l.currency))}</b></div>`).join("");
    // "★ In your plan": which steps, what it costs, on which dates.
    let planBox = "";
    if (mine.length) {
      const idx = [...starred].map((ri) => steps.findIndex((s) => s.ri === ri) + 1).filter((n) => n > 0).sort((a, b) => a - b);
      const what = idx.length ? (idx.length > 1 && idx[idx.length - 1] - idx[0] === idx.length - 1 ? t("pcl_plan_steps").replace("{a}", idx[0]).replace("{b}", idx[idx.length - 1]) : idx.length === 1 ? t("pcl_step").replace("{n}", idx[0]).toLowerCase() : idx.join(", ")) : String(mine[0].r.label || "").replace(/[⁦-⁩]/g, "");
      const tot = mine.reduce((s, x) => s + packRowLocal(x.r), 0);
      const offs = [...new Set(mine.flatMap((x) => x.xs.map((s) => Math.max(0, s.off))))].sort((a, b) => a - b);
      const cnt = mine.reduce((s, x) => s + x.r.count, 0);
      const when = offs.length ? (offs.length === 1 ? md(offs[0]) : `${md(offs[0])} → ${md(offs[offs.length - 1])} · ${t("pur_when_dates").replace("{n}", offs.length)}`) : "";
      planBox = `<div class="pcl-planbox"><span class="pcl-star">★</span><div><b>${esc(t("pcl_plan_box").replace("{what}", what))}</b><small>${cnt > 1 ? `×${cnt} · ` : ""}${esc(when)}</small></div><b class="pcl-plan-p">${esc(packFmtLocal(tot, mine[0].r.currency, false, mine[0].r.price))}</b></div>`;
    }
    const canBuy = mine.length && (IS_OWNER || visitorCan("budgets"));
    return `<div class="pcl-ov" data-pclclose><div class="pcl-sheet" role="dialog" aria-modal="true" aria-label="${esc(gp.label)}">
      <div class="pcl-grab"></div>
      <div class="pcl-sh">${packCalImg(gp.icon, "pcl-sh-ic")}<div class="pcl-sh-t"><b>${esc(gp.label)}</b><small>${esc(sub)}</small></div><button type="button" class="pcl-x" data-pclx aria-label="${esc(t("close_button"))}">&times;</button></div>
      ${gp.tables.length > 1 ? `<div class="pcl-tabs">${gp.tables.map((x, i) => { const ev = packEventOfTables(gp.tables), dn = packDisplayName(x, x.title || ""); const nm = ev && dn.startsWith(ev + " · ") ? dn.slice(ev.length + 3) : String(x.title || ""); const c = nm.indexOf(":"); return `<button type="button" class="${i === ti ? "on" : ""}" data-pclti="${i}">${esc(c > 0 ? nm.slice(c + 1).trim() : nm)}</button>`; }).join("")}</div>` : ""}
      <div class="pcl-dates"><i style="background:${evCol({ kind: gp.kind })}"></i><b>${esc(range(cur))}</b>${daysLeftPill(cur.a, cur.b, gp)}</div>
      ${next && !gp.newGen ? `<div class="pcl-next">${esc(t("pcl_next_copy").replace("{range}", next.a === next.b ? wdmd(next.a) : `${wdmd(next.a)} → ${wdmd(next.b)}`))}</div>` : ""}
      ${chips ? `<div class="pcl-k">${esc(t("pcl_gives"))}</div><div class="pcl-chips">${chips}</div>` : ""}
      ${stepsHtml ? `<div class="pcl-k">${esc(t("pcl_steps"))}${l.sequential ? `<span>${esc(t("pcl_in_order"))}</span>` : ""}</div><div class="pcl-steps">${stepsHtml}</div>` : ""}
      ${planBox}
      <div class="pcl-btns">${canBuy ? `<button type="button" class="btn pcl-wb" data-pclbuy>+ ${esc(t("pur_will_buy"))}</button>` : ""}<button type="button" class="btn ghost" data-pclopen="${esc(String(tb.id))}">${esc(t("pcl_open_pack"))}</button></div>
    </div></div>`;
  }
  function filterSheetHtml() {
    const ms = new Date(Date.UTC(t0.getUTCFullYear(), t0.getUTCMonth(), 1)), me = new Date(Date.UTC(t0.getUTCFullYear(), t0.getUTCMonth() + 1, 0));
    const its = collect(offOf(ms), offOf(me), true);
    const cnt = (k) => (k === "event" ? its.filter((x) => x.kind === "event" && x.ev !== "wheel").length : new Set(its.filter((x) => x.kind === k).map((x) => (x.gi != null ? "g" + x.gi : x.title))).size);
    const nCh = PACK_CAL_FILTER.off.size + (PACK_CAL_FILTER.plan ? 1 : 0);
    const chip = (k) => `<button type="button" class="pcl-fchip${PACK_CAL_FILTER.off.has(k) ? " off" : ""}" data-pclkind="${k}" aria-pressed="${PACK_CAL_FILTER.off.has(k) ? "false" : "true"}"><i style="background:${PACK_CAL_COL[k]}"></i>${esc(kindName(k))}<span>${cnt(k)}</span></button>`;
    return `<div class="pcl-ov" data-pclclose><div class="pcl-sheet" role="dialog" aria-modal="true" aria-label="${esc(t("pcl_filter"))}">
      <div class="pcl-grab"></div>
      <div class="pcl-sh"><div class="pcl-sh-t"><b>${esc(t("pcl_filter"))}${nCh ? ` <span class="pcl-badge">${nCh}</span> <small class="pcl-inl">${esc(t("pcl_f_changes"))}</small>` : ""}</b></div><button type="button" class="pcl-x" data-pclx aria-label="${esc(t("close_button"))}">&times;</button></div>
      <div class="pcl-k">${esc(t("pcl_f_show"))}</div>
      <div class="pcl-fchips">${PACK_CAL_KINDS.map(chip).join("")}</div>
      <label class="pcl-fplan"><span><b>★ ${esc(t("pcl_f_plan"))}</b><small>${esc(plan ? t("pcl_f_plan_d").replace("{n}", planGroups).replace("{m}", groups.length) : t("pcl_f_noplan"))}</small></span><input type="checkbox" class="bset-sw" data-pclplan ${PACK_CAL_FILTER.plan ? "checked" : ""} ${plan ? "" : "disabled"} /></label>
      <div class="meta pcl-fnote">${esc(t("pcl_f_note"))}</div>
      <div class="pcl-btns"><button type="button" class="btn ghost" data-pclreset>${esc(t("pcl_reset"))}</button><button type="button" class="btn pcl-wb" data-pclx>${esc(t("pcl_done"))}</button></div>
    </div></div>`;
  }
  function monthSheetHtml(m) {
    const ms = new Date(Date.UTC(t0.getUTCFullYear(), t0.getUTCMonth() + m, 1)), me = new Date(Date.UTC(ms.getUTCFullYear(), ms.getUTCMonth() + 1, 0));
    const a0 = offOf(ms) - ((ms.getUTCDay() + 6) % 7), b0 = offOf(me) + (6 - (me.getUTCDay() + 6) % 7);
    const its = collect(a0, b0, false).filter((x) => x.kind === "event" && x.ev !== "wheel" || x.kind === "newheroes");
    const shownWeek = PACK_CAL_WEEK * 7 - monIdx;
    const rows = [];
    for (let w = a0; w <= b0; w += 7) {
      const wk = Math.round((w + monIdx) / 7);
      const evs = its.filter((x) => x.kind === "event" && x.b >= w && x.a <= w + 6);
      const lbl = wk === 0 ? t("pcl_this_week") : wk === 1 ? t("pcl_m_next") : evs.length ? evs.map((x) => x.title).join(" · ") : md(w);
      const cells = Array.from({ length: 7 }, (_, i) => {
        const o = w + i, inM = dateOf(o).getUTCMonth() === ms.getUTCMonth();
        const ev = its.find((x) => x.kind === "event" && x.a <= o && x.b >= o);
        const star = its.some((x) => x.kind === "newheroes" && x.a === o);
        return `<span class="pcl-mc${inM ? "" : " out"}${o === 0 ? " td" : ""}">${dateOf(o).getUTCDate()}${star ? "<em>⭐</em>" : ""}${ev ? `<u style="background:${evCol(ev)}"></u>` : ""}</span>`;
      }).join("");
      rows.push(`<button type="button" class="pcl-mrow${w === shownWeek ? " on" : ""}${evs.length ? " ev" : ""}" data-pclwk="${wk}"><span class="pcl-ml">${esc(lbl)}</span>${cells}</button>`);
    }
    const ng = its.find((x) => x.kind === "newheroes");
    const title = ms.toLocaleDateString(loc, { month: "long", year: "numeric", timeZone: "UTC" });
    return `<div class="pcl-ov pcl-ov-m" data-pclclose><div class="pcl-sheet pcl-month" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <div class="pcl-mh"><button type="button" class="pcl-nb" data-pclm="-1" aria-label="previous">&#8249;</button><b>${esc(title)}</b><button type="button" class="pcl-nb" data-pclm="1" aria-label="next">&#8250;</button></div>
      <div class="pcl-mrow pcl-mdow"><span class="pcl-ml"></span>${Array.from({ length: 7 }, (_, i) => `<span class="pcl-mc">${esc(fmt(i - monIdx, { weekday: "narrow" }))}</span>`).join("")}</div>
      ${rows.join("")}
      <div class="pcl-leg">${GAME_EVENTS.map((e) => `<span><u style="background:${gameEventColor(e.key)}"></u>${esc(e.name)}</span>`).join("")}${ng ? `<span>⭐ ${esc(t("pack_cal_new_heroes"))} ${esc(md(ng.a))}</span>` : ""}</div>
      <div class="pcl-btns"><button type="button" class="btn ghost" data-pclwk="0">${esc(t("pack_cal_today_btn"))}</button><button type="button" class="btn ghost" data-pclx>${esc(t("close_button"))}</button></div>
    </div></div>`;
  }

  function draw() {
    if (seq !== RENDER_SEQ || TAB !== "packcalendar") return;
    const mon = PACK_CAL_WEEK * 7 - monIdx, sun = mon + 6;
    const pick = PACK_CAL_DAY != null ? PACK_CAL_DAY : (PACK_CAL_WEEK === 0 ? monIdx : 0);
    const dOff = mon + pick;
    // This week's items (and a few days around it for the day list's "back <date>").
    const all = collect(mon, sun, true);
    const items = all.filter(shownItem);
    // ---- answer boxes (today, whatever the filter) ----
    const todayAll = collect(0, 0, true);
    const onToday = todayAll.filter((x) => x.gi != null);
    const nOn = new Set(onToday.map((x) => x.gi)).size, nEnd = new Set(onToday.filter((x) => x.b === 0 && !x.daily).map((x) => x.gi)).size;
    const evs = collect(-6, 120, false).filter((x) => x.kind === "event" && x.ev !== "wheel" || (x.kind === "newheroes" && x.milestone)).filter((x) => x.b >= 0).sort((x, y) => x.a - y.a);
    const evText = (x) => {
      const nm = x.kind === "event" ? x.title : t("pack_cal_new_heroes");
      if (x.a <= 0) return x.b === 0 ? t("pcl_ev_ends_today").replace("{name}", nm) : t("pcl_ev_ends").replace("{name}", nm).replace("{day}", wd(x.b));
      return x.a === 1 ? t("pcl_ev_tomorrow").replace("{name}", nm) : t("pcl_ev_in").replace("{name}", nm).replace("{n}", x.a);
    };
    const ev1 = evs[0], ev2 = evs[1];
    const evCls = ev1 ? (ev1.kind === "event" ? (ev1.ev === "koi" ? "koi" : "svs") : "gen") : "";
    const evSty = ev1 && ev1.kind === "event" && ev1.ev !== "svs" && ev1.ev !== "koi" ? ` style="${gameEventTint(ev1.ev, 0.10)}--evc:${gameEventColor(ev1.ev)}"` : "";
    // ---- week strip ----
    const wkLbl = PACK_CAL_WEEK === 0 ? t("pcl_this_week") : PACK_CAL_WEEK === 1 ? t("pcl_next_week") : PACK_CAL_WEEK === -1 ? t("pcl_last_week") : "";
    const sameM = dateOf(mon).getUTCMonth() === dateOf(sun).getUTCMonth();
    const wkRange = `${md(mon)} – ${sameM ? dateOf(sun).getUTCDate() : md(sun)}`;
    // ---- the game-style grid: a day row, then one bar per row (Events, ★ In
    // your plan, other packs folded), today's column gold, the picked one shaded ----
    const picked = PACK_CAL_DAY != null;
    const dayRow = Array.from({ length: 7 }, (_, i) => {
      const o = mon + i;
      return `<button type="button" class="pcg-d${o === 0 ? " td" : ""}${o < 0 ? " past" : ""}${picked && i === pick ? " sel" : ""}" data-pclday="${i}" aria-pressed="${i === pick}"><span class="w">${esc(wd(o))}</span><b>${dateOf(o).getUTCDate()}</b></button>`;
    }).join("");
    const starOf = (it) => it.gi != null && inPlanAt(groups[it.gi], it.a, it.b);
    const bar = (it) => {
      const c0 = Math.max(it.a, mon) - mon, c1 = Math.min(it.b, sun) - mon;
      const cutL = it.a < mon && !it.daily, cutR = it.b > sun && !it.daily;
      const star = starOf(it);
      const nm = `${it.title}${it.count > 1 ? ` ×${it.count}` : ""}${it.daily ? " · " + t("pcl_every_day") : ""}`;
      const sel = PACK_CAL_SHEET && PACK_CAL_SHEET.type === "pack" && PACK_CAL_SHEET.g === it.gi && PACK_CAL_SHEET.a >= it.a && PACK_CAL_SHEET.a <= it.b;
      const tap = it.gi != null ? ` data-pclg="${it.gi}|${Math.max(it.a, mon)}"` : ` data-pcltip="${esc([it.title, it.tip].filter(Boolean).join(" · "))}"`;
      const pic = it.gi != null ? (packCalImg(groups[it.gi].icon) || "<em>&#127873;</em>") : it.kind === "event" && it.ev !== "wheel" ? "<em>&#9876;</em>" : "";
      return `<div class="pcg-row"><span class="pcg-bar${cutL ? " cl" : ""}${cutR ? " cr" : ""}${it.kind === "event" || it.milestone ? " ev" : ""}${sel ? " hot" : ""}" style="--a:${c0};--w:${c1 - c0 + 1};--c:${evCol(it)}" title="${esc(nm + (star ? " ★" : ""))}" role="button" tabindex="0"${tap}>${pic}<span class="nm">${esc(nm)}</span>${star ? `<i class="st">&#9733;</i>` : ""}</span></div>`;
    };
    const ordered = items.slice().sort((x, y) => Math.max(x.a, mon) - Math.max(y.a, mon) || y.b - x.b || x.title.localeCompare(y.title));
    const evItems = ordered.filter((x) => x.gi == null);
    const planItems = ordered.filter((x) => x.gi != null && starOf(x));
    const otherItems = ordered.filter((x) => x.gi != null && !starOf(x));
    const nPk = (l) => new Set(l.map((x) => x.gi)).size;
    const band = (cls, label, n) => `<div class="pcg-band ${cls}"><span>${esc(label)}</span><small>${n}</small></div>`;
    let gridBody = "";
    if (!items.length) gridBody = `<div class="meta pcl-empty">${esc(t("pack_cal_empty"))}</div>`;
    else {
      if (evItems.length) gridBody += band("ev", t("pack_cal_events"), evItems.length) + evItems.map(bar).join("");
      if (planItems.length) gridBody += band("plan", "★ " + t("pcl_g_plan"), nPk(planItems)) + planItems.map(bar).join("");
      if (otherItems.length) {
        const n = nPk(otherItems);
        if (PACK_CAL_MORE_BARS) {
          gridBody += band("oth", t("pcl_g_other"), n) + otherItems.map(bar).join("") + `<button type="button" class="pcl-more pcg-less" data-pclbars="0">${esc(t("pcl_show_less"))} &#9652;</button>`;
        } else {
          const ics = [...new Set(otherItems.map((x) => groups[x.gi].icon).filter(Boolean))].map((nm) => packCalImg(nm)).filter(Boolean).slice(0, 5).join("");
          gridBody += `<button type="button" class="pcg-more" data-pclbars="1">${ics ? `<span class="pcg-stk">${ics}</span>` : ""}${esc(t(planItems.length ? "pcl_g_more" : "pcl_g_packs").replace("{n}", n))} &#9662;</button>`;
        }
      }
    }
    const todayCol = 0 - mon;
    // An event starting next week is hinted under the bars (tap = next week).
    const nextEv = collect(sun + 1, sun + 7, false).find((x) => x.kind === "event" && x.ev !== "wheel" && x.a > sun);
    const hintHtml = nextEv && !items.some((x) => x.kind === "event" && x.ev === nextEv.ev) ? `<button type="button" class="pcl-hint" data-pclweek="1"><i style="background:${evCol(nextEv)}"></i>${esc(t("pcl_ev_next_week").replace("{name}", nextEv.title).replace("{day}", `${wd(nextEv.a)} ${dateOf(nextEv.a).getUTCDate()}`))} &#8250;</button>` : "";
    // ---- the picked day ----
    const onDay = items.filter((x) => x.a <= dOff && x.b >= dOff);
    const dayEvs = onDay.filter((x) => x.kind === "event" || x.milestone);
    const dayPacks = onDay.filter((x) => x.gi != null);
    const tagOf = (x) => (x.daily ? "on" : x.a === dOff && x.b !== dOff ? "st" : x.b === dOff ? "end" : "on");
    const dRank = (x) => ({ st: 0, end: 1, on: 2 }[tagOf(x)]) * 2 + (inPlanAt(groups[x.gi], x.a, x.b) ? 0 : 1);
    dayPacks.sort((x, y) => dRank(x) - dRank(y) || x.title.localeCompare(y.title));
    const nextAfter = (gp, b) => { const n = appsOf(gp, b + 120).find((x) => x.a > b); return n ? n.a : null; };
    const rowHtml = (x) => {
      const gp = groups[x.gi], tg = tagOf(x), star = inPlanAt(gp, x.a, x.b);
      const bits = [];
      if (star) bits.push(`★ ${t("pcl_in_plan")}`);
      if (gp.link.reset === 1) bits.push(t("pcl_every_day"));
      else if (tg === "end") { if (x.b === 0) bits.push(t("pcl_ends_today")); const n = nextAfter(gp, x.b); if (n != null && !gp.newGen) bits.push(t("pcl_back").replace("{date}", n - x.b <= 7 ? `${wd(n)} ${dateOf(n).getUTCDate()}` : md(n))); }
      else if (x.b > dOff) bits.push(t("pcl_to").replace("{date}", x.b - dOff <= 6 ? `${wd(x.b)} ${dateOf(x.b).getUTCDate()}` : md(x.b)));
      if (tg === "st" && !gp.newGen && gp.link.reset > 7) bits.unshift(resetText(gp.link).toLowerCase());
      const pill = `<span class="pcl-pill ${tg === "st" ? "now" : tg === "end" ? "end" : "on"}">${esc(t(tg === "st" ? "pcl_starts" : tg === "end" ? "pcl_ends" : "pcl_on"))}</span>`;
      return `<div class="pcl-rw" data-pclg="${x.gi}|${dOff}" role="button" tabindex="0"><span class="pcl-ic">${packCalImg(gp.icon) || "&#127873;"}</span><span class="pcl-rt"><b>${esc(x.title)}${x.count > 1 ? ` <small>×${x.count}</small>` : ""}</b><span>${pill} ${esc(bits.join(" · "))}</span></span><span class="pcl-rp">${esc(gp.price)}</span></div>`;
    };
    const evRow = (x) => {
      const lbl = x.milestone ? (x.tip || "") : x.b === dOff ? t("pcl_last_day") : t("pcl_day_n").replace("{n}", dOff - x.a + 1).replace("{m}", x.days);
      return `<div class="pcl-evb ${x.kind === "event" ? (x.ev === "koi" ? "koi" : x.ev === "wheel" ? "wh" : "svs") : x.kind === "unlocks" ? "ul" : "gen"}"${x.kind === "event" && x.ev !== "wheel" && x.ev !== "svs" && x.ev !== "koi" ? ` style="${gameEventTint(x.ev)}"` : ""}>${x.kind === "event" && x.ev !== "wheel" ? "&#9876; " : ""}${esc(x.title)}<small>${esc(lbl)}</small></div>`;
    };
    const DMAX = 4;
    const listShown = PACK_CAL_DAY_MORE ? dayPacks : dayPacks.slice(0, DMAX);
    const dayHead = `${wdmd(dOff)}${dOff === 0 ? " · " + t("pcl_on_now") : ""}`;
    const nCh = PACK_CAL_FILTER.off.size + (PACK_CAL_FILTER.plan ? 1 : 0);

    const y = window.scrollY;
    content.innerHTML = `
      <div class="plx-head pcl-head"><div class="pcl-ht"><button type="button" class="pcl-fbtn hd-btn pcl-back" data-pclback>&#8249; ${esc(t("mm_marketplace"))}</button><h2>${esc(t("pack_cal_title"))}</h2></div><button type="button" class="pcl-fbtn hd-btn" data-pclfilter>&#9881; ${esc(t("pcl_filter"))}${nCh ? `<span class="pcl-badge">${nCh}</span>` : ""}</button></div>
      <p class="desc">${esc(t("pcl_desc"))}</p>
      <div class="panel pcl-ans">
        <div class="pcl-two">
          <div class="pcl-bx"><span class="l">${esc(t("pcl_today"))}</span><b>${esc(t("pcl_packs_on").replace("{n}", nOn))}</b><small>${esc(nEnd ? t("pcl_end_today").replace("{n}", nEnd) : t("pcl_none_end"))}</small></div>
          <div class="pcl-bx ${evCls}"${evSty}><span class="l">${esc(t("pcl_next_event"))}</span><b>${esc(ev1 ? evText(ev1) : "—")}</b><small>${esc(ev2 ? evText(ev2) : "")}</small></div>
        </div>
      </div>
      <div class="panel pcl-wk">
        <div class="pcl-wkh"><button type="button" class="pcl-nb" data-pclweek="-1" aria-label="previous">&#8249;</button><button type="button" class="pcl-wkt" data-pclmonth aria-haspopup="dialog"><b>${esc(wkRange)}${wkLbl ? ` · ${esc(wkLbl)}` : ""}</b> &#9662;</button>${PACK_CAL_WEEK ? `<button type="button" class="pcl-today" data-pcltoday>${esc(t("pack_cal_today_btn"))}</button>` : ""}<button type="button" class="pcl-nb" data-pclweek="1" aria-label="next">&#8250;</button></div>
        <div class="pcg">
          <div class="pcg-dh-ph"><div class="pcg-dh">${dayRow}</div></div>
          <div class="pcg-body">
            ${[1, 2, 3, 4, 5, 6].map((i) => `<span class="pcg-col" style="--a:${i}"></span>`).join("")}
            ${todayCol >= 0 && todayCol <= 6 ? `<span class="pcg-tdcol" style="--a:${todayCol}"></span>` : ""}
            ${picked && pick !== todayCol ? `<span class="pcg-selcol" style="--a:${pick}"></span>` : ""}
            ${gridBody}
          </div>
        </div>
        ${hintHtml}
      </div>
      <div class="panel pcl-day">
        <div class="pcl-dh"><b>${esc(dayHead)}</b><span>${esc(dayPacks.length === 1 ? t("pur_1_pack") : t("pcl_n_packs").replace("{n}", dayPacks.length))}</span></div>
        ${dayEvs.map(evRow).join("")}
        ${listShown.map(rowHtml).join("") || (dayEvs.length ? "" : `<div class="meta pcl-empty">${esc(t("pcl_no_packs_day"))}</div>`)}
        ${dayPacks.length > DMAX ? `<button type="button" class="pcl-more" data-pcldaymore="${PACK_CAL_DAY_MORE ? 0 : 1}">${esc(PACK_CAL_DAY_MORE ? t("pcl_show_less") + " ▴" : t("pcl_more").replace("{n}", dayPacks.length - DMAX))}</button>` : ""}
        <div class="meta pcl-utc">${esc(t("pcl_utc"))}</div>
      </div>
      <div id="pclSheetHost">${!PACK_CAL_SHEET ? "" : PACK_CAL_SHEET.type === "pack" ? packSheetHtml(PACK_CAL_SHEET) : PACK_CAL_SHEET.type === "filter" ? filterSheetHtml() : monthSheetHtml(PACK_CAL_SHEET.m)}</div>`;
    if (y && Math.abs(window.scrollY - y) > 1) window.scrollTo(0, y);
    packCalFit(content);
    packCalPin(content);
    wire();
  }
  const closeSheet = () => { PACK_CAL_SHEET = null; draw(); };
  function wire() {
    const q = (s) => content.querySelectorAll(s);
    // back to Marketplace (owner, 3 Dec 2026): history back when opened from the Packs page
    q("[data-pclback]").forEach((b) => b.addEventListener("click", () => { if (PACK_CAL_FROM_PACKS) { PACK_CAL_FROM_PACKS = false; history.back(); } else goToTab("packs"); }));
    q("[data-pclfilter]").forEach((b) => b.addEventListener("click", () => { PACK_CAL_SHEET = { type: "filter" }; draw(); }));
    q("[data-pclday]").forEach((b) => b.addEventListener("click", () => { PACK_CAL_DAY = Number(b.dataset.pclday); PACK_CAL_DAY_MORE = false; draw(); }));
    q("[data-pclweek]").forEach((b) => b.addEventListener("click", () => { PACK_CAL_WEEK = Math.max(-8, Math.min(52, PACK_CAL_WEEK + Number(b.dataset.pclweek))); PACK_CAL_DAY = null; PACK_CAL_DAY_MORE = false; PACK_CAL_MORE_BARS = false; draw(); }));
    q("[data-pcltoday]").forEach((b) => b.addEventListener("click", () => { PACK_CAL_WEEK = 0; PACK_CAL_DAY = null; PACK_CAL_DAY_MORE = false; PACK_CAL_MORE_BARS = false; draw(); }));
    q("[data-pclmonth]").forEach((b) => b.addEventListener("click", () => {
      const ms = dateOf(PACK_CAL_WEEK * 7 - monIdx);
      PACK_CAL_SHEET = { type: "month", m: (ms.getUTCFullYear() - t0.getUTCFullYear()) * 12 + ms.getUTCMonth() - t0.getUTCMonth() };
      draw();
    }));
    q("[data-pclbars]").forEach((b) => b.addEventListener("click", () => {
      const open = b.dataset.pclbars === "1";
      const card = content.querySelector(".pcl-wk"), top = card ? card.getBoundingClientRect().top : 0;
      PACK_CAL_MORE_BARS = open; draw();
      // "Show less": the week card stays where it was on screen.
      if (!open) { const c2 = content.querySelector(".pcl-wk"); if (c2) window.scrollBy(0, c2.getBoundingClientRect().top - top); }
    }));
    q("[data-pcldaymore]").forEach((b) => b.addEventListener("click", () => { PACK_CAL_DAY_MORE = b.dataset.pcldaymore === "1"; draw(); }));
    const openPack = (el) => { const [g, a] = el.dataset.pclg.split("|").map(Number); PACK_CAL_SHEET = { type: "pack", g, a, ti: 0 }; draw(); };
    q("[data-pclg]").forEach((el) => {
      el.addEventListener("click", () => openPack(el));
      el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openPack(el); } });
    });
    q("[data-pcltip]").forEach((el) => el.addEventListener("click", () => toast(el.dataset.pcltip)));
    // ---- sheets ----
    const host = document.getElementById("pclSheetHost");
    if (!host || !PACK_CAL_SHEET) return;
    const ov = host.querySelector("[data-pclclose]");
    ov.addEventListener("click", (e) => { if (e.target === ov) closeSheet(); });
    host.querySelectorAll("[data-pclx]").forEach((b) => b.addEventListener("click", closeSheet));
    host.querySelectorAll("[data-pclti]").forEach((b) => b.addEventListener("click", () => { PACK_CAL_SHEET = { ...PACK_CAL_SHEET, ti: Number(b.dataset.pclti) }; draw(); }));
    host.querySelectorAll("[data-pclopen]").forEach((b) => b.addEventListener("click", () => { PACK_CAL_SHEET = null; packOpenOnPacks(b.dataset.pclopen); }));
    host.querySelectorAll("[data-pclbuy]").forEach((b) => b.addEventListener("click", () => {
      const st = PACK_CAL_SHEET, gp = groups[st.g];
      const tb = gp.tables[Math.min(st.ti || 0, gp.tables.length - 1)];
      const mine = gp.plan.filter((x) => (x.r.tables || []).map(String).includes(String(tb.id)));
      PUR_FOCUS = { table: String((mine[0] ? tb : gp.tables[0]).id), off: Math.max(0, st.a), at: Date.now() };
      PACK_CAL_SHEET = null;
      goToTab("purchases");
    }));
    host.querySelectorAll("[data-pclkind]").forEach((b) => b.addEventListener("click", () => { const k = b.dataset.pclkind; if (PACK_CAL_FILTER.off.has(k)) PACK_CAL_FILTER.off.delete(k); else PACK_CAL_FILTER.off.add(k); packCalSaveFilter(); draw(); }));
    host.querySelectorAll("[data-pclplan]").forEach((b) => b.addEventListener("change", () => { PACK_CAL_FILTER.plan = b.checked; packCalSaveFilter(); draw(); }));
    host.querySelectorAll("[data-pclreset]").forEach((b) => b.addEventListener("click", () => { PACK_CAL_FILTER.off.clear(); PACK_CAL_FILTER.plan = false; packCalSaveFilter(); draw(); }));
    host.querySelectorAll("[data-pclm]").forEach((b) => b.addEventListener("click", () => { PACK_CAL_SHEET = { type: "month", m: Math.max(-6, Math.min(12, PACK_CAL_SHEET.m + Number(b.dataset.pclm))) }; draw(); }));
    host.querySelectorAll("[data-pclwk]").forEach((b) => b.addEventListener("click", () => { PACK_CAL_WEEK = Math.max(-8, Math.min(52, Number(b.dataset.pclwk))); PACK_CAL_DAY = null; PACK_CAL_DAY_MORE = false; PACK_CAL_MORE_BARS = false; PACK_CAL_SHEET = null; draw(); }));
  }
  PACK_CAL_SHEET = null;
  draw();
  // Esc closes an open sheet (only while this page is drawn).
  const onKey = (e) => {
    if (TAB !== "packcalendar") { document.removeEventListener("keydown", onKey); return; }
    if (e.key === "Escape" && PACK_CAL_SHEET) closeSheet();
  };
  document.removeEventListener("keydown", PACK_CAL_KEY);
  PACK_CAL_KEY = onKey;
  document.addEventListener("keydown", onKey);
}
// Calendar → "Open pack ›": the Packs page with that pack's window open.
let PACK_OPEN_FOCUS = null;
function packOpenOnPacks(id) {
  PACK_OPEN_FOCUS = String(id);
  const g = packLinkFor(id).group;
  try { localStorage.setItem("packs_filter", g ? "cat:" + g : "all"); } catch (e) { /* blocked */ }
  goToTab("packs");
}
// Packs B: the search text and the categories showing all
// their rows, kept for the visit; PKB_HOOK opens / closes the pack window from
// outside the page (Back button, ⚙ in Pack dates, My Purchases' weekly cards).
let PKB_QUERY = "";
let PKB_OWN_ONLY = false; // visitors: the list shows only packs with their own amounts (for the visit)
const PKB_MORE = new Set();
const PKB_EV_OPEN = new Set(); // event cards opened on the list (for the visit)
const PKB_VIEW = new Map(); // owner: pack window view per pack, "set" | "items" (for the visit)
const PKV_SHUT = new Set(); // owner: settings cards folded shut (for the visit)
const PKV_TAB = new Map(); // owner: Pack settings tab per pack, "b" | "s" | "m" (for the visit)
// The owner's "Arrange" fold (its category key, null = none), kept for the visit.
let PKB_ARRANGE_CAT = null;
// The owner's own order of rows in a fold / inside an event card, saved for
// everyone in packs_links.__rowOrder = { "<category>": [ids], "ev:<leaderId>": [ids] }.
function pkbRowOrder() {
  const o = PACK_LINKS && PACK_LINKS.__rowOrder;
  return o && typeof o === "object" && !Array.isArray(o) ? o : {};
}
// Puts items in the saved order; items not in it (new packs) follow in the
// order they came (A to Z), ids no longer there are skipped. No saved list =
// the same array back.
function pkbByOrder(list, saved, idOf) {
  if (!Array.isArray(saved) || !saved.length) return list;
  const pos = new Map(saved.map((id, i) => [String(id), i]));
  const known = list.filter((x) => pos.has(String(idOf(x)))).sort((a, b) => pos.get(String(idOf(a))) - pos.get(String(idOf(b))));
  return known.concat(list.filter((x) => !pos.has(String(idOf(x)))));
}
// Pack tables in "⇅ Arrange" mode (a ⋮⋮ under each column to drag it), kept for the visit.
let MP_SCAN_DRAFT = null; // "+ Create it" from Scan packs: { title, price, sure, items, gems, unknown, back, once?, limit? (buys per run) }
// While the New pack window made from a screenshot is open: brings Scan's check screen
// back (✕, tapping outside, phone Back), like the owner's Edit pack step.
let MP_SCAN_BACK = null;
function mpScanBackRun() { const b = MP_SCAN_BACK; MP_SCAN_BACK = null; if (b) setTimeout(b, 0); }
const PK_ARRANGE = new Set();
async function renderPacksPageMain() {
  PACK_CAL_FROM_PACKS = false;
  const seq = RENDER_SEQ;
  if (!(history.state && history.state.tab === "packs" && history.state.pkb)) PACKS_OPEN.clear();
  let pkbReady = false;
  content.innerHTML = `
    <div class="page-head">
      <div>
        <h2>${esc(t("packs_title"))}</h2>
        <p class="desc">${esc(IS_OWNER ? t("packs_desc") : t("packs_desc_visitor"))}</p>
      </div>
      <div class="pkb-hbtns pkl-hbtns">
        ${pgSwShown("mypacks") ? `<span class="pkl-seg" role="tablist"><button type="button" role="tab" aria-selected="true" class="on">${esc(t("pkl_all"))}</button><button type="button" role="tab" aria-selected="false" data-pgswgo="mypacks" data-pklmine>${esc(t("pkl_mine"))}</button></span>` : ""}
        ${hiddenForVisitor("page", "packcalendar") ? "" : `<button type="button" class="pkl-hb pkl-calb" id="packsCalendarBtn" aria-label="${esc(t("pkl_cal"))}" title="${esc(t("pkl_cal"))}">&#128197;</button>`}
        ${IS_OWNER ? `<span class="pkl-morew"><button type="button" class="pkl-hb" data-pklmenu aria-label="${esc(t("pkl_more"))}" aria-expanded="false">&#8943;</button><span class="pkl-menu" hidden>
          <button type="button" id="packsAddTable">${esc(t("add_table_button"))}</button>
        </span></span>` : ""}
      </div>
    </div>
    <div class="pk-zone-note">ℹ️ ${esc(t("pk_zone_note"))}</div>
    <div class="panel pkb-top pkl-top">
      <div class="pkl-srow"><label class="pkb-search"><span aria-hidden="true">&#128269;</span><input type="search" id="pkbSearch" placeholder="${esc(t("pkb_search"))}" value="${esc(PKB_QUERY)}" autocomplete="off" enterkeyhint="search" /></label>${visitorCan("packscan") ? `<button type="button" class="pkl-scb" data-pkbscan title="${esc(t("pks_btn"))}" aria-label="${esc(t("pks_btn"))}">&#128247;<em>${esc(t("pks_new"))}</em></button>` : ""}</div>
      <div class="pkb-tri pkl-two">
        <button type="button" class="pkb-tb" data-pkbdp="dates"><span class="pkb-tb-ic" aria-hidden="true">&#128197;</span><span class="pkb-tb-t"><b>${esc(t("pkb_dates_t"))}</b><small class="meta" data-pkbdpsub="dates"></small></span></button>
        <button type="button" class="pkb-tb" data-pkbdp="prices"><span class="pkb-tb-ic pkb-tb-usd" aria-hidden="true">$</span><span class="pkb-tb-t"><b>${esc(t("pkb_prices_t"))}</b><small class="meta" data-pkbdpsub="prices"></small></span></button>
      </div>
    </div>
    <div class="pkb-ov pkb-dpov" id="pkbDpSheet" hidden>
      <div class="pkb-sheet pkb-dps" role="dialog" aria-label="${esc(t("pkb_dates_prices"))}">
        <div class="pkb-dpgr" aria-hidden="true"></div>
        <div class="pkb-sh-h"><b id="pkbDpTitle">${esc(t("pkb_dates_prices"))}</b>${closeXHtml("data-pkbdpclose", "pkb-dpx")}</div>
        <div class="pkb-sh-b"><div class="pkl-pdh" data-pkbpart="dates">&#128197; <b>${esc(t("pkb_dates_t"))}</b><button type="button" class="pkl-pdi" data-pkldi aria-expanded="false" aria-label="${esc(t("info_more"))}">i</button></div><div class="meta pkl-pdd" data-pkbpart="dates" hidden>${esc(t("pkl_dates_sub"))} &middot; ${esc(t(IS_OWNER ? "pk_dates_owner_desc" : "pk_dates_desc"))}</div><div id="packsMyDates" data-pkbpart="dates"></div><div id="packsPriceStrip" data-pkbpart="prices"></div></div>
      </div>
    </div>
    <div class="pkl-barw"><div class="pkl-bar" id="pklBar"></div></div>
    <div id="packsList"></div>
  `;

  const calBtn = document.getElementById("packsCalendarBtn");
  if (calBtn) calBtn.addEventListener("click", () => { PACK_CAL_FROM_PACKS = true; goToTab("packcalendar"); });
  // Packs B: search (pack names and the items they give) and the
  // "Pack dates & prices" window.
  const pkbScanBtn = content.querySelector("[data-pkbscan]");
  if (pkbScanBtn) pkbScanBtn.addEventListener("click", () => { if (PKB_HOOK && PKB_HOOK.scan) PKB_HOOK.scan(null); });
  const pkbSearchIn = document.getElementById("pkbSearch");
  let pkbSearchT = 0;
  pkbSearchIn.addEventListener("input", () => {
    clearTimeout(pkbSearchT);
    pkbSearchT = setTimeout(() => { PKB_QUERY = pkbSearchIn.value; if (pkbReady) renderAll(); }, 150);
  });
  const pkbDp = document.getElementById("pkbDpSheet");
  // the (i) beside "📅 Pack dates": its description under the heading
  pkbDp.addEventListener("click", (e) => { const ib = e.target.closest("[data-pkldi]"); if (!ib) return; const d = pkbDp.querySelector(".pkl-pdd"); if (!d) return; d.dataset.open = d.dataset.open === "1" ? "" : "1"; d.hidden = d.dataset.open !== "1"; ib.setAttribute("aria-expanded", String(d.dataset.open === "1")); });
  // Three boxes (New heroes / Pack dates / Prices), each opening the same
  // window with only its own part showing.
  const PKB_DP_TITLES = { ng: "pkb_new_heroes", dates: "pkb_dates_t", prices: "pkb_prices_t" };
  const pkbDpShow = (on, part) => {
    if (on) {
      // the New heroes part sits on top of the Pack dates window (step 161)
      const pt = part === "ng" ? "dates" : PKB_DP_TITLES[part] ? part : "dates";
      const ngEl0 = document.getElementById("packsNewHeroes");
      pkbDp.querySelectorAll("[data-pkbpart]").forEach((el) => { el.hidden = !(el.dataset.pkbpart === pt || (pt === "dates" && el.dataset.pkbpart === "ng" && ngEl0 && ngEl0.firstChild)); });
      { const dd = pkbDp.querySelector(".pkl-pdd"); if (dd && dd.dataset.open !== "1") dd.hidden = true; }
      const ttl = t(PKB_DP_TITLES[pt]);
      const ttlEl = document.getElementById("pkbDpTitle");
      ttlEl.textContent = ttl;
      ttlEl.classList.remove("has-info");
      pkbDp.querySelector(".pkb-sheet").setAttribute("aria-label", ttl);
      const sb = pkbDp.querySelector(".pkb-sh-b"); if (sb) sb.scrollTop = 0;
      if (pt === "dates") { const box = pkbDp.querySelector("details.pkd-box"); if (box && !box.open) box.open = true; }
    }
    pkbDp.hidden = !on;
  };
  content.querySelectorAll("[data-pkbdp]").forEach((b) => b.addEventListener("click", () => pkbDpShow(true, b.dataset.pkbdp)));
  pkbDp.addEventListener("click", (e) => { if (e.target === pkbDp || e.target.closest("[data-pkbdpclose]")) pkbDpShow(false); });
  // The short line under each box.
  const pkbDpSub = () => {
    const sub = (k, txt) => { const el = content.querySelector(`[data-pkbdpsub="${k}"]`); if (el) el.textContent = txt; };
    const n = pkbDp.querySelectorAll("#packsMyDates .pkd-row").length;
    sub("prices", DISPLAY_CURRENCY || "USD");
    const dTxt = n ? t("pkb_dates_n").replace("{n}", n) : t("pkb_dates_none");
    sub("dates", dTxt);
  };
  // ⋯ menu (owner: + Add table); 📅 Pack calendar is its own button beside it (step 162)
  const pklMenuBtn = content.querySelector("[data-pklmenu]"), pklMenu = pklMenuBtn && pklMenuBtn.parentElement.querySelector(".pkl-menu");
  if (pklMenuBtn && !pklMenu.children.length) pklMenuBtn.parentElement.hidden = true;
  if (pklMenuBtn) {
    const close = () => { pklMenu.hidden = true; pklMenuBtn.setAttribute("aria-expanded", "false"); popForget(pklMenu); };
    pklMenuBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!pklMenu.hidden) { close(); return; }
      pklMenu.hidden = false; pklMenuBtn.setAttribute("aria-expanded", "true"); placePop(pklMenu, pklMenuBtn);
      document.addEventListener("click", close, { once: true });
    });
  }
  const listEl = document.getElementById("packsList");
  // Tap a summary card's Edit (or its title) to open / close that table.
  // "Budgets" tick on each card: count this pack in Budgets or not.
  listEl.addEventListener("change", (e) => {
    const cb = e.target.closest("[data-pkbud], [data-pkbudrow]");
    if (!cb) return;
    const id = String(cb.dataset.pkbudrow || cb.closest("[data-packtable]").dataset.pkid);
    if (cb.checked) delete PACK_BUDGET_OFF[id]; else PACK_BUDGET_OFF[id] = true;
    const panel = cb.closest("[data-packtable]");
    if (panel) panel.classList.toggle("pk-budoff", !cb.checked);
    saveCalcState("pack_budget_off", PACK_BUDGET_OFF);
    PACK_PLAN_CACHE.clear();
    budgetInvalidate();
    pkbSyncBudget(id);
  });
  // Packs B: a category opens (one at a time) or folds, "Show N more", a row
  // opens its pack's window; the window's ‹ / dim edge closes it.
  listEl.addEventListener("input", (e) => {
    const x = e.target.closest && e.target.closest("[data-pkbpx]"); if (x) pkbStepProxy(x, false);
    const oe = e.target.closest && e.target.closest("[data-pkoe], .pkoe [data-pkwgift]");
    if (oe && IS_OWNER && PKB_OE) pkbOEInput(oe);
  });
  // Visitors' edit mode in the pack window: a step's box or a Free amount, kept on this phone.
  listEl.addEventListener("change", (e) => {
    const oe = e.target.closest && e.target.closest("[data-pkoe], .pkoe [data-pkwgift]");
    if (oe && IS_OWNER && PKB_OE) { pkbOEInput(oe); return; }
    const c = e.target.closest && e.target.closest("[data-pkwcell], [data-pkwgift], [data-pkwmax]");
    if (!c) return;
    const id = pkbWinTableId(), tb = id && tables.find((x) => String(x.id) === id);
    if (!tb) return;
    packSrcSet([id], "edit");
    const v = String(c.value).replace(/[^\d.]/g, "");
    if (c.dataset.pkwmax != null) {
      const ri = Number(c.dataset.pkwmax), base = Number(((packLinkRaw(id).l || {}).rowMax || {})[ri]) || 0, n = Math.floor(Number(v) || 0);
      const all = packMyRowMax(), mine = all[id] || {};
      if (!(n > 0) || n === base) delete mine[ri]; else mine[ri] = n;
      if (Object.keys(mine).length) all[id] = mine; else delete all[id];
      packSaveMyRowMax(all);
    } else if (c.dataset.pkwcell) {
      const [ri, ci] = c.dataset.pkwcell.split("|").map(Number);
      const orig = String(((tb._orig || tb.rows)[ri].cells || [])[ci] ?? "");
      const all = packMyEdits(), mine = all[id] || {};
      if (v === orig || (v === "" && orig === "")) delete mine[ri + "," + ci]; else mine[ri + "," + ci] = { v, was: orig };
      if (Object.keys(mine).length) all[id] = mine; else delete all[id];
      tb.rows[ri].cells[ci] = v;
      packSaveMyEdits(all);
    } else {
      const n = c.dataset.pkwgift, base = (packLinkFor(id).freeGiftBase || { items: {} }).items, all = packMyGifts(), mine = all[id] || {};
      if (Number(v) === Number(base[n])) delete mine[n]; else mine[n] = Math.max(0, Number(v) || 0);
      if (Object.keys(mine).length) all[id] = mine; else delete all[id];
      packSaveMyGifts(all);
    }
  });
  listEl.addEventListener("change", (e) => {
    const x = e.target.closest && e.target.closest("[data-pkbpx]");
    if (x) { pkbStepProxy(x, true); return; }
    const dy = e.target.closest && e.target.closest("[data-pkbday]");
    if (dy) { const pnl = dy.closest(".pkb-panel"), real = pnl && pnl.querySelector("[data-pkdailydays]"); if (real) { real.value = String(Math.max(1, Math.round(Number(dy.value) || 7))); dy.value = real.value; pkbDirtyAdd(pnl, real); } }
  });
  listEl.addEventListener("click", (e) => {
    if (e.target.closest(".pkb-tk") || e.target.closest(".pkb-cat .ds-h") || e.target.closest(".pkl-card .ds-h")) return;
    // step 161 cards: an option chip, the price box's step list, "N not checked"
    const pko = e.target.closest("[data-pklopt]");
    if (pko) { const v = pko.dataset.pklopt, i = v.lastIndexOf("|"), k = v.slice(0, i); PKL_OPT.set(k, Number(v.slice(i + 1)) || 0); pklPopClose(); pklRedraw(k); return; }
    const pkof = e.target.closest("[data-pkloffer]");
    if (pkof) { pklOfferPop(pkof); return; }
    const pks = e.target.closest("[data-pklstep]");
    if (pks) { pklStepPop(pks); return; }
    if (e.target.closest("[data-pklchk]")) { if (visitorCan("packscan") && PKB_HOOK && PKB_HOOK.scan) PKB_HOOK.scan(null); return; }
    // the details sheet: ✕ / the dim edge close it, "Open pack ›" opens the
    // pack window, Shining City's Normal | First buy switch
    const sv = e.target.closest("[data-pkbsave]");
    if (sv) { const pnl = sv.closest(".pkb-panel"); if (pnl) pkbDirtySave(pnl); return; }
    const ud = e.target.closest("[data-pkbundo]");
    if (ud) { const pnl = ud.closest(".pkb-panel"); if (pnl) { PKB_DIRTY.delete(String(pnl.dataset.pkid)); renderAll(); } return; }
    const ot = e.target.closest("[data-pkbotab]");
    if (ot) {
      const pnl = ot.closest(".pkb-panel"), to = ot.dataset.pkbotab;
      if (!pnl || to === String(pnl.dataset.pkid) || !pkbDirtyOk(pnl.dataset.pkid)) return;
      PKB_VIEW.set(to, "items");
      PACKS_OPEN.clear(); PACKS_OPEN.add(to);
      history.replaceState({ tab: "packs", pkb: to }, "", location.pathname + location.search);
      renderAll();
      return;
    }
    const mxb = e.target.closest("[data-pkbmx]");
    if (mxb) {
      const [dv, ri] = mxb.dataset.pkbmx.split("|"), sc = mxb.closest(".pkb-scm"), inp = sc && sc.querySelector("[data-pkbpx]"), nb = sc && sc.querySelector(".pkb-scst b");
      if (!inp || !nb) return;
      const n = Math.max(1, (Number(nb.textContent) || 1) + Number(dv));
      nb.textContent = n; inp.value = String(n);
      const minus = sc.querySelector('[data-pkbmx^="-1"]'); if (minus) minus.disabled = n <= 1;
      pkbStepProxy(inp, false); pkbStepProxy(inp, true);
      return;
    }
    const dmore = e.target.closest("[data-pkbdmore]");
    if (dmore) { const pk = dmore.parentElement.querySelector(".pkb-daypick"); if (pk) pk.hidden = !pk.hidden; return; }
    const dcol = e.target.closest("[data-pkbdcol]");
    if (dcol) {
      const pnl = dcol.closest(".pkb-panel"), cb = pnl && pnl.querySelector(`[data-pkdailycol="${dcol.dataset.pkbdcol}"]`);
      if (!cb) return;
      cb.checked = !cb.checked;
      pkbDirtyAdd(pnl, cb);
      pkbStepCards(pnl, tables.find((x) => String(x.id) === String(pnl.dataset.pkid)) || {}, packLinkFor(pnl.dataset.pkid));
      return;
    }
    const vw = e.target.closest("[data-pkbview]");
    // Pack settings → "Edit items ›": the pack window in edit mode (owner, 2 Dec 2026)
    if (vw && vw.classList.contains("pkv-edit")) {
      const pnl = vw.closest(".pkb-panel"), id = pnl && String(pnl.dataset.pkid);
      if (id) {
        if (!pkbDirtyOk(id)) return;
        PACKS_OPEN.clear();
        PKB_INFO = "t:" + id; PKB_W = { ...PKB_W0(), edit: true }; PKB_OE = null;
        const st0 = history.state || {};
        history.replaceState({ tab: "packs", pkbi: PKB_INFO, ...(st0.d ? { d: st0.d, o: st0.o } : {}) }, "", location.pathname + location.search);
        renderAll();
        if (!listEl.querySelector("[data-pkbinfoov]")) pkbInfoDraw();
        return;
      }
    }
    if (vw && vw.dataset.pkbview === "set") {
      const pnl = vw.closest(".pkb-panel");
      if (pnl && pkbDirtyN(pnl.dataset.pkid)) { if (!pkbDirtyOk(pnl.dataset.pkid)) return; PKB_VIEW.set(String(pnl.dataset.pkid), "set"); renderAll(); return; }
    }
    if (vw && vw.hasAttribute("data-pkbdayadd")) { const pnl = vw.closest(".pkb-panel"); if (pnl && !PKB_DAY_SHOW.has(String(pnl.dataset.pkid))) { PKB_DAY_SHOW.add(String(pnl.dataset.pkid)); pkbStepCards(pnl, tables.find((x) => String(x.id) === String(pnl.dataset.pkid)) || {}, packLinkFor(pnl.dataset.pkid)); } }
    if (vw) { const pnl = vw.closest(".pkb-panel"); if (pnl) { PKB_VIEW.set(String(pnl.dataset.pkid), vw.dataset.pkbview); pnl.classList.toggle("pkb-vset", vw.dataset.pkbview === "set"); pnl.classList.toggle("pkb-vitems", vw.dataset.pkbview === "items"); const sc = pnl.closest(".pkb-ov"); if (sc) [sc, ...sc.querySelectorAll("*")].forEach((x) => { if (x.scrollTop) x.scrollTop = 0; }); } return; }
    const px = e.target.closest("[data-pkbproxy]");
    if (px) {
      const pnl = px.closest(".pkb-panel"), tg = pnl && pnl.querySelector(px.dataset.pkbproxy);
      if (!pkbDirtyFirst(pnl)) return;
      if (pnl && px.dataset.pkbproxy === "[data-pkarrange]") PKB_VIEW.set(String(pnl.dataset.pkid), "items");
      if (tg) tg.click();
      return;
    }
    const vtb = e.target.closest("[data-pkvtab]");
    if (vtb) { const pnl = vtb.closest(".pkb-panel"), k = vtb.dataset.pkvtab; if (pnl) { PKV_TAB.set(String(pnl.dataset.pkid), k); pnl.querySelectorAll("[data-pkvtab]").forEach((x) => { x.classList.toggle("on", x === vtb); x.setAttribute("aria-selected", String(x === vtb)); }); pnl.querySelectorAll(".pkv-tabc").forEach((c) => c.classList.toggle("on", c.dataset.pkvt === k)); } return; }
    const vgf = e.target.closest("[data-pkvgift]");
    if (vgf) { pkvGiftOpen(vgf.dataset.pkvgift); return; }
    const vus = e.target.closest("[data-pkvused]");
    if (vus) { pkvUsedOpen(vus.closest(".pkb-panel")); return; }
    const vev = e.target.closest("[data-pkvev]");
    if (vev) { const ov = vev.closest(".pkb-panel") && vev.closest(".pkb-panel").querySelector(".pkv-evov"); if (ov) { PKX_STATE = history.state; ov.hidden = false; } return; }
    const vevx = e.target.closest("[data-pkvevclose]");
    if (vevx || (e.target.matches && e.target.matches(".pkv-evov"))) { pkvEvClose(); return; }
    const vf = e.target.closest("[data-pkvfold]");
    if (vf) { const k = vf.dataset.pkvfold, c = vf.closest(".pkv-card"); if (PKV_SHUT.has(k)) PKV_SHUT.delete(k); else PKV_SHUT.add(k); if (c) { c.classList.toggle("shut", PKV_SHUT.has(k)); vf.setAttribute("aria-expanded", String(!PKV_SHUT.has(k))); } return; }
    const vm = e.target.closest("[data-pkvmenu]");
    if (vm) { const m = vm.parentElement.querySelector(".pkv-menu"); if (m) { m.hidden = !m.hidden; vm.setAttribute("aria-expanded", String(!m.hidden)); } return; }
    if (!e.target.closest(".pkv-menu")) listEl.querySelectorAll(".pkv-menu:not([hidden])").forEach((m) => { m.hidden = true; });
    const vgc = e.target.closest("[data-pkvgrpc]");
    if (vgc) { const pnl = vgc.closest(".pkb-panel"), g = pnl && pnl.querySelector("[data-pkbgrp]"); if (g) { g.value = vgc.dataset.pkvgrpc; g.dispatchEvent(new Event("change", { bubbles: true })); pnl.querySelectorAll("[data-pkvgrpc]").forEach((x) => x.classList.toggle("on", x === vgc)); } return; }
    const vet = e.target.closest("[data-pkvevt]");
    if (vet) { pkvEvtOpen(vet.closest(".pkb-panel")); return; }
    const vop = e.target.closest("[data-pkvopt]");
    if (vop) { const ov = vop.closest(".pkb-panel") && vop.closest(".pkb-panel").querySelector(".pkv-opov"); if (ov) { PKX_STATE = history.state; ov.hidden = false; } return; }
    const vpk = e.target.closest("[data-pkvpick]");
    if (vpk) { if (vpk._pkvEl) pkvPickOpen(vpk._pkvEl); return; }
    const vsa = e.target.closest("[data-pkvsameall]");
    if (vsa) { const pnl = vsa.closest(".pkb-panel"), w = pnl && pnl.querySelector(".pkv-same"); if (w) { const on = w.classList.toggle("all"); vsa.classList.toggle("on", on); vsa.textContent = on ? t("pkv_done") : t("pkv_add_t"); } return; }
    const ppic = e.target.closest("[data-pkbpic]");
    if (ppic) { if (!pkbDirtyFirst(ppic.closest(".pkb-panel"))) return; const pnl = ppic.closest(".pkb-panel"), h = pnl && pnl.querySelector(`[data-pkhd="${ppic.dataset.pkbpic}"]`); if (h) h.click(); return; }
    const clr = e.target.closest("[data-pkbclr]");
    if (clr) { const inp = clr.parentElement.querySelector("[data-pkbpx]"); if (inp) { inp.value = ""; pkbStepProxy(inp, false); pkbStepProxy(inp, true); } return; }
    const wbx = e.target.closest("[data-pkwbx]");
    if (wbx) { pkbBoxPop(wbx); return; }
    if (e.target.closest(".pwn-pop")) return;
    if (e.target.closest("[data-pkbinfoov] .pkd")) pkbBoxPopClose();
    const wof = e.target.closest("[data-pkwoffer]");
    if (wof) { const tbo = tables.find((x) => String(x.id) === wof.dataset.pkwoffer); if (tbo) pkOfferPopOpen(wof, tbo, () => { PKB_W.step = "all"; pkbInfoDraw(); renderAll(); }); return; }
    const wst = e.target.closest("[data-pkwstep]");
    if (wst) { const v = wst.dataset.pkwstep; PKB_W.step = v === "buyall" || v === "all" ? v : Number(v); pkbInfoDraw(); return; }
    const wop = e.target.closest("[data-pkwopt]");
    if (wop) { PKB_W.opt = Number(wop.dataset.pkwopt) || 0; pkbInfoDraw(); return; }
    const wev = e.target.closest("[data-pkwev]");
    if (wev) { PKB_W = { ...PKB_W0(), ev: Number(wev.dataset.pkwev) || 0 }; pkbInfoDraw(); return; }
    const wgo = e.target.closest("[data-pkwgo]");
    if (wgo) { pkbInfoSwap("t:" + wgo.dataset.pkwgo); return; }
    if (e.target.closest("[data-pkbiclose]") || (e.target.matches && e.target.matches("[data-pkbinfoov]"))) { pkbInfoX(); return; }
    if (e.target.closest("[data-pkwedit]")) {
      if (IS_OWNER && PKB_W.edit && PKB_OE && PKB_OE.dirty) { if (!confirm(pkbOELeaveMsg())) return; pkbOEUndo(); }
      if (PKB_W.edit && pkbScanBack("edited")) return;
      PKB_W.edit = !PKB_W.edit;
      if (!PKB_W.edit) PKB_OE = null;
      if (!PKB_W.edit && pkbFixBack()) return;
      if (!PKB_W.edit && !IS_OWNER) { renderAll(); return; }
      pkbInfoDraw(); return;
    }
    const wsc = e.target.closest("[data-pkwscan]");
    if (wsc) { if (IS_OWNER && PKB_OE && PKB_OE.dirty && !confirm(t("pkv_save_first"))) return; pkbScanOpen(wsc.dataset.pkwscan); return; }
    if (IS_OWNER && PKB_W.edit && pkbOEClick(e)) return;
    if (e.target.closest("[data-pkwreset]")) {
      const id = pkbWinTableId();
      if (id) { packSrcClear(id); const a = packMyEdits(); delete a[id]; packSaveMyEdits(a); const g = packMyGifts(); delete g[id]; packSaveMyGifts(g); const mx = packMyRowMax(); delete mx[id]; packSaveMyRowMax(mx); const tb = tables.find((x) => String(x.id) === id); if (tb && tb._orig) tb.rows = tb._orig.map((r) => ({ ...r, cells: r.cells.slice() })); }
      if (!PKB_W.edit) { renderAll(); return; }
      pkbInfoDraw(); return;
    }
    const opn = e.target.closest("[data-pkbopen]");
    if (opn) { pkbOpen(opn.dataset.pkbopen); return; }
    if (e.target.closest(".pkd-sw")) return;
    if (e.target.closest("[data-pkbownonly]")) { PKB_OWN_ONLY = !PKB_OWN_ONLY; renderAll(); return; }
    const arrB = e.target.closest("[data-pkbarr]");
    if (arrB) {
      const k = arrB.dataset.pkbarr;
      PKB_ARRANGE_CAT = PKB_ARRANGE_CAT === k ? null : k;
      renderAll();
      return;
    }
    const arrR = e.target.closest("[data-pkbarrreset]");
    if (arrR) { pkbArrangeReset(arrR.dataset.pkbarrreset); return; }
    // the event's one tick: all on, or all off when all are on
    const evAll = e.target.closest("[data-pkbevall]");
    if (evAll) {
      const ids = evAll.dataset.pkbevall.split(",").filter(Boolean), allOn = ids.every((id) => packInBudgets(id));
      ids.forEach((id) => { if (allOn) PACK_BUDGET_OFF[id] = true; else delete PACK_BUDGET_OFF[id]; });
      saveCalcState("pack_budget_off", PACK_BUDGET_OFF);
      PACK_PLAN_CACHE.clear();
      budgetInvalidate();
      ids.forEach((id) => pkbSyncBudget(id));
      return;
    }
    const evFold = e.target.closest("[data-pkbevfold]");
    if (evFold) { if (!evFold.closest(".pkb-arranging")) { const k = evFold.dataset.pkbevfold; if (PKB_EV_OPEN.has(k)) PKB_EV_OPEN.delete(k); else PKB_EV_OPEN.add(k); renderAll(); } return; }
    const evTap = e.target.closest("[data-pkbevtap]");
    if (evTap) { if (!evTap.closest(".pkb-arranging")) pkbInfoOpen("ev:" + evTap.dataset.pkbevtap); return; }
    const fold = e.target.closest("[data-pkbfold]");
    if (fold) {
      const k = fold.dataset.pkbfold, wasOpen = fold.closest(".pkb-cat").classList.contains("open"), top0 = fold.getBoundingClientRect().top;
      if (wasOpen) { PKB_OPEN.delete(k); if (PKB_ARRANGE_CAT === k) PKB_ARRANGE_CAT = null; } else PKB_OPEN.add(k);
      pkbOpenSave();
      renderAll();
      // keep the tapped heading where it was on the screen
      const again = listEl.querySelector(`[data-pkbfold="${window.CSS.escape(k)}"]`);
      if (again) { const d = again.getBoundingClientRect().top - top0; if (Math.abs(d) > 1) window.scrollBy(0, d); }
      return;
    }
    const more = e.target.closest("[data-pkbmore]");
    if (more) { PKB_MORE.add(more.dataset.pkbmore); renderAll(); return; }
    if (e.target.closest("[data-pkbclose]") || (e.target.matches && e.target.matches("[data-pkbsheet]"))) { pkbClose(false); return; }
    const go = e.target.closest("[data-pkbgo]");
    if (go) { pkbOpen(go.dataset.pkbgo); return; }
    const row = e.target.closest("[data-pkrowid]");
    if (row && !row.closest(".pkb-arranging")) pkbInfoOpen("t:" + row.dataset.pkrowid);
  });
  listEl.addEventListener("keydown", (e) => {
    if ((e.key === "Enter" || e.key === " ") && e.target.matches && e.target.matches("[data-pkrowid]")) { e.preventDefault(); if (!e.target.closest(".pkb-arranging")) pkbInfoOpen("t:" + e.target.dataset.pkrowid); }
    if ((e.key === "Enter" || e.key === " ") && e.target.matches && e.target.matches("[data-pkbevtap],[data-pkbevfold]")) { e.preventDefault(); e.target.click(); }
  });
  // "How it's bought" dropdown in the window sets the same radio buttons as before.
  listEl.addEventListener("change", (e) => {
    const sel = e.target.closest && e.target.closest("select[data-pkbhow]");
    if (!sel) return;
    const panel = sel.closest("[data-packtable]"), radio = panel && panel.querySelector(`input[data-pkhow="${window.CSS.escape(sel.value)}"]`);
    if (radio && !radio.checked) { radio.checked = true; radio.dispatchEvent(new Event("change", { bubbles: true })); }
  });
  listEl.addEventListener("click", (e) => {
    const b = e.target.closest("[data-pk-toggle]");
    if (!b) return;
    const panel = b.closest("[data-packtable]");
    const id = panel.dataset.pkid;
    const open = !PACKS_OPEN.has(id);
    if (open) PACKS_OPEN.add(id); else PACKS_OPEN.delete(id);
    if (open) buildPkBody(panel);
    panel.classList.toggle("pk-open", open);
    panel.querySelector(".pk-body").hidden = !open;
    panel.querySelector("[data-pk-toggle].btn").textContent = open ? t("pk_close") : t("pk_edit");
  });
  // Column dropdowns are built with only their shown option; fill in the
  // full list on the first touch / click / focus / key, before it opens.
  const fillPackColPick = (e) => {
    const sel = e.target && e.target.closest ? e.target.closest("select[data-pt-lazy]") : null;
    if (!sel) return;
    const panel = sel.closest("[data-packtable]");
    const tb = panel && tables[Number(panel.dataset.packtable)];
    if (!tb) return;
    sel.removeAttribute("data-pt-lazy");
    sel.innerHTML = packColumnOptionsHtml(tb, Number(sel.dataset.col));
  };
  ["pointerdown", "mousedown", "touchstart", "focusin", "keydown"].forEach((ev) => listEl.addEventListener(ev, fillPackColPick, true));
  // A1: "⇅ Arrange" shows a ⋮⋮ under each column to drag it sideways; a column picture opens
  // the item list (with search).
  listEl.addEventListener("click", (e) => {
    // A tap anywhere else closes an open ⋯ menu.
    pkCloseMenus(e.target);
    const arr = e.target.closest("[data-pkarrange]");
    if (arr) {
      const panel = arr.closest("[data-packtable]"), id = panel && panel.dataset.pkid;
      if (!id) return;
      if (PK_ARRANGE.has(id)) PK_ARRANGE.delete(id); else PK_ARRANGE.add(id);
      panel.classList.toggle("pk-arrange", PK_ARRANGE.has(id));
      arr.classList.toggle("on", PK_ARRANGE.has(id));
      return;
    }
    const inf = e.target.closest("[data-pksinfo]");
    if (inf) {
      e.preventDefault();
      const box = inf.closest("[data-packlink]"), txt = box && box.querySelector(`[data-pksinfotext="${window.CSS.escape(inf.dataset.pksinfo)}"]`);
      if (txt) txt.hidden = !txt.hidden;
      return;
    }
    const step = e.target.closest("[data-pksstep]");
    if (step) {
      const inp = step.parentElement.querySelector("input[type=number]");
      if (!inp) return;
      const v = Math.max(Number(inp.min) || 1, Math.min(Number(inp.max) || 99, (Number(inp.value) || 0) + Number(step.dataset.pksstep)));
      if (v !== Number(inp.value)) { inp.value = v; inp.dispatchEvent(new Event("change", { bubbles: true })); }
      return;
    }
    const hd = e.target.closest("[data-pkhd]");
    if (hd) {
      const panel = hd.closest("[data-packtable]"), tb = panel && tables[Number(panel.dataset.packtable)];
      if (tb) pkOpenItemSheet(panel, tb, Number(hd.dataset.pkhd));
    }
  });
  function pkOpenItemSheet(panel, tb, ci) {
    const th = panel.querySelectorAll("thead th.pk-th")[ci];
    const sel = th && th.querySelector("select[data-pt-colpick]");
    if (!sel) return;
    if (sel.hasAttribute("data-pt-lazy")) { sel.removeAttribute("data-pt-lazy"); sel.innerHTML = packColumnOptionsHtml(tb, ci); }
    const opts = [...sel.options].map((o) => ({ v: o.value, txt: o.textContent, on: o.selected }));
    document.querySelector(".pk-sheet-back")?.remove();
    const back = document.createElement("div");
    back.className = "pk-sheet-back";
    const listHtml = (q) => opts.filter((o) => !q || o.txt.toLowerCase().includes(q)).map((o) => {
      const real = o.v && !o.v.startsWith("__"), tm = real ? pkSpeedTime(o.v) : "";
      const txt = tm ? `<b>${esc(tm)}</b> · ${esc(o.txt.replace(/\s*\d+\s*(m|min|mins|h|hr|hrs)\.?$/i, ""))}` : esc(o.txt);
      return `<button type="button" class="pk-sheet-o${o.on ? " on" : ""}${o.v === "__remove__" ? " del" : ""}" data-pkopt="${esc(o.v)}"><span class="pk-sheet-ic">${real ? pkIconHtml(o.v) : ""}</span><span>${txt}</span></button>`;
    }).join("") || `<div class="meta" style="padding:10px;">—</div>`;
    back.innerHTML = `<div class="pk-sheet" role="dialog">
      <div class="pk-sheet-h"><b>${esc(t("pk_col_item").replace("{n}", ci + 1))}</b><input type="search" data-pksearch placeholder="${esc(t("pk_search_items"))}" /><button type="button" class="pk-sheet-x" data-pkclose aria-label="Close">&times;</button></div>
      <div class="pk-sheet-list">${listHtml("")}</div></div>`;
    document.body.appendChild(back);
    const close = () => { back.remove(); document.removeEventListener("keydown", onKey); };
    const onKey = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("keydown", onKey);
    const list = back.querySelector(".pk-sheet-list");
    list.querySelector(".on")?.scrollIntoView({ block: "center" });
    back.querySelector("[data-pksearch]").addEventListener("input", (e) => { list.innerHTML = listHtml(e.target.value.trim().toLowerCase()); });
    back.addEventListener("click", (e) => {
      if (e.target === back || e.target.closest("[data-pkclose]")) { close(); return; }
      const o = e.target.closest("[data-pkopt]");
      if (o) {
        close();
        if (sel.value === o.dataset.pkopt && o.dataset.pkopt !== "__custom__") return;
        sel.value = o.dataset.pkopt;
        sel.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });
  }

  const [tablesLoaded] = await Promise.all([
    packTablesRows(),
    ensurePackLinks(),
    ensureSiteConfig(),
    ensureBarHidden(),
  ]);
  if (seq !== RENDER_SEQ) return;
  // Natalia Reward Pack / VIP Packs: "done" marks (reads only when needed).
  if ((tablesLoaded || []).some((tb) => packIsFirstBuy(tb.id) || vipPackHeroOf(tb.id))) { await vipHeroesCheck(); if (seq !== RENDER_SEQ) return; }
  let tables = packApplyMyEdits(tablesLoaded).filter((tb) => IS_OWNER || !packLinkFor(tb.id).hideVisitors);
  // Visitors copy the templates in "My packs"; they aren't listed as packs.
  const templateTables = tables.filter((tb) => packLinkFor(tb.id).template);
  if (!IS_OWNER) tables = tables.filter((tb) => !packLinkFor(tb.id).template);
  // Admin: the three Pack templates are made once, copied from your own tables.
  if (IS_OWNER && !templateTables.length && !(await calcFlagSet("pack_templates_seeded"))) {
    const made = await packSeedTemplates(tables);
    saveCalcState("pack_templates_seeded", { at: Date.now(), made });
    if (made) { toast(`${made} ${t("mp_templates_added")}`); renderPacksPage(); return; }
  }

  PACK_TABLES_ALL = tables;
  packTablesStash(); // pages re-read them fresh after any edit here
  // First visit: the in-game pack tables are created automatically (once
  // per account, so deleting one later doesn't bring it back).
  if (IS_OWNER && !(await calcFlagSet("pack_presets_seeded"))) {
    saveCalcState("pack_presets_seeded", { at: Date.now() });
    const added = await packAddPresets(tables);
    if (added) { toast(`${added} ${t("pack_presets_added")}`); renderPacksPage(); return; }
  }


  function blankRow(colCount) {
    return { cells: Array(colCount).fill(""), is_total: false };
  }

  // Gems is a fixed, universal WOS price table (not something that varies
  // per-pack like FC/Speedups), so it's looked up directly rather than
  // scaled from Row 1 - it fills on every row, including Row 1 itself.
  // (Admin → Rules "Gems in a pack by price", MP_GEMS / mpGems.)

  // The Amount column itself follows this same fixed sequence in every
  // table. Typing Row 1's Amount as one of these values auto-fills every
  // row below it with the next value in the sequence - e.g. Row 1 = 0.99
  // fills Row 2 with 2.99, Row 3 with 4.99, and so on for however many
  // rows exist (or however far the sequence goes, whichever is shorter).
  // The prices of the Rules "Gems in a pack by price" table, low to high.
  const amountSequence = () => Object.keys(MP_GEMS).map(Number).filter((v) => v > 0).sort((a, b) => a - b);
  function applyAmountSequence(panel, t, onlyRowIndex) {
    const AMOUNT_SEQUENCE = amountSequence();
    const row0Amount = parseNum(panel.querySelector('[data-pt-cell][data-row="0"][data-col="0"]')?.value);
    const startIdx = AMOUNT_SEQUENCE.findIndex((v) => Math.abs(v - row0Amount) < 0.001);
    if (startIdx === -1) return;
    const rowEls = panel.querySelectorAll("tbody tr");
    rowEls.forEach((tr, ri) => {
      if (ri === 0) return; // Row 1 is what was just typed - never overwritten
      if (onlyRowIndex != null && ri !== onlyRowIndex) return; // scoped to one row - leaves other rows' manual edits alone
      const seqVal = AMOUNT_SEQUENCE[startIdx + ri];
      if (seqVal == null) return; // sequence ran out before the rows did
      const amountCell = tr.querySelector('[data-pt-cell][data-col="0"]');
      if (amountCell) amountCell.value = fmtNum(seqVal);
    });
  }

  // Row 1 (the first row) sets the scale for every OTHER column (not Gems -
  // see mpGems): its ratio to the Amount (column 0) is measured
  // from Row 1's own values. Typing an Amount into any other row then
  // auto-fills that row's remaining (non-Gems) columns using that ratio -
  // e.g. if Row 1 is $4.99 / 60 FC / 35 Speedups, FC is locked at 12.02x the
  // amount and Speedups at ~7.01x, and typing "9.99" as Amount on Row 2 fills
  // FC/Speedups automatically.
  function parseNum(str) {
    const n = parseFloat(String(str).replace(/[^0-9.-]/g, ""));
    return Number.isFinite(n) ? n : null;
  }
  function fmtNum(n) {
    return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
  }
  // Totals of 100,000 and up are shortened so they fit their column (444K,
  // 1.11M); the full number is in the cell's title (long-press).
  function pkShortNum(n, tight) {
    const a = Math.abs(n);
    if (tight && a >= 1e4 && a < 1e5) return (Math.round(n / 100) / 10).toString().replace(/\.0$/, "") + "K";
    if (a >= 1e6) return (n / 1e6).toFixed(a >= 1e7 ? 1 : 2).replace(/\.?0+$/, "") + "M";
    if (a >= 1e5) return Math.round(n / 1e3) + "K";
    return fmtNum(n);
  }
  // A1 header: each column shows its item's picture.
  // The owner taps it to choose the item (pkOpenItemSheet); the real
  // dropdown stays hidden underneath and does the work.
  function pkColItem(tb, ci) {
    return packEffectiveCols(tb)[ci] || String(tb.columns[ci] || "").trim();
  }
  function pkHeadHtml(tb, ci) {
    const link = packLinkFor(tb.id);
    const cur = String(tb.columns[ci] || "").trim();
    const fixed = ci === link.priceCol || (packIsNonResourceColumn(cur) && cur.toLowerCase() !== "gems");
    if (fixed) return `<div class="pk-hd">${packColumnControlHtml(tb, ci)}</div>`;
    const name = pkColItem(tb, ci), label = materialDisplayName(name) || name, tm = pkSpeedTime(name);
    // A hero's own shards / widgets: the hero's face in the corner (two heroes' shards look alike).
    const face = (pkIconHtml(name) || `<b>${esc(String(label || "?").slice(0, 3))}</b>`) + heroCornerHtml(name, "pk-hface");
    if (cur.toLowerCase() === "gems") {
      return `<div class="pk-hd"><span class="pk-hdi" title="${esc(label)}">${face}${IS_OWNER ? `<button type="button" class="pk-hdx" data-pt-gemsdel data-col="${ci}" title="${esc(t("pack_remove_column"))}">&times;</button>` : ""}</span></div>`;
    }
    return `<div class="pk-hd">${IS_OWNER
      ? `<button type="button" class="pk-hdi${tm ? " pk-ring" : ""}" data-pkhd="${ci}"${tm ? ` style="--ring:${pkTimeRing(tm)}"` : ""} title="${esc(label)}" aria-label="${esc(label)}">${face}<i>&#9662;</i></button>`
      : `<span class="pk-hdi${tm ? " pk-ring" : ""}"${tm ? ` style="--ring:${pkTimeRing(tm)}"` : ""} title="${esc(label)}">${face}</span>`}</div><div class="pk-hd-ctl">${packColumnControlHtml(tb, ci)}</div>`;
  }
  // Which column holds the price - the only one that may have decimals.
  function priceColOf(tb) {
    const ci = packLinkFor(tb.id).priceCol;
    return typeof ci === "number" ? ci : 0;
  }
  // Quantities are whole items: auto-filled values round to the nearest
  // whole number (48 at $0.99 scaled to $2.99 is 144.97 -> 145, and to
  // $1.99 is 96.48 -> 96). Only the price column keeps decimals.
  function fmtQty(n) {
    return Math.round(Number(n) || 0).toLocaleString();
  }
  function fmtCell(tb, ci, n) {
    return ci === priceColOf(tb) ? fmtNum(n) : fmtQty(n);
  }
  // Gems always fills on any typed Amount, in every table, regardless of
  // the Scale toggle - it's a fixed, universal game price point, not a
  // per-table custom ratio like FC/Speedups.
  // The Gems column is found by name (not assumed to be the last one).
  function gemsColOf(tb) {
    return tb.columns.findIndex((c) => /gem/i.test(String(c || "")));
  }
  // Gems for a price: the fixed game table, or the same 500-per-dollar
  // rule for any other price (4.99 -> 2,500, 9.99 -> 5,000, 49.99 -> 25,000).
  function gemsForPrice(amount) {
    return mpGems(amount);
  }
  function applyGemsLookup(panel, t, onlyRowIndex) {
    const lastCi = gemsColOf(t);
    if (lastCi === -1) return;
    panel.querySelectorAll("tbody tr").forEach((tr) => {
      const ri = Number(tr.dataset.row);
      if (onlyRowIndex != null && ri !== onlyRowIndex) return; // scoped to one row - leaves other rows' manual edits alone
      const amount = parseNum(tr.querySelector(`[data-pt-cell][data-col="${priceColOf(t)}"]`)?.value);
      if (amount == null || amount <= 0) return;
      const gemsCell = tr.querySelector(`[data-pt-cell][data-col="${lastCi}"]`);
      if (gemsCell) gemsCell.value = fmtQty(gemsForPrice(amount));
    });
  }
  // Fills every OTHER column (not Gems, not Amount) using the ratio each
  // one holds to the Amount in Row 1 - only runs when Scale is on for
  // this table, since it assumes a fixed proportional relationship that
  // not every table's data actually follows.
  // Every other column follows the game's tier multipliers, not the raw
  // price ratio: the tiers 4.99 / 9.99 / 19.99 / 49.99 / 99.99 are x1, x2,
  // x4, x10, x20 of the first (exactly like Gems 2,500 -> 5,000 -> 10,000
  // -> 25,000 -> 50,000), so 12 in row 1 fills 24 / 48 / 120 / 240. The
  // price column itself is never touched.
  function applyRatioScale(panel, t, onlyRowIndex) {
    const gemsCi = gemsColOf(t);
    const priceCi = priceColOf(t);
    const row0Amount = parseNum(panel.querySelector(`[data-pt-cell][data-row="0"][data-col="${priceCi}"]`)?.value);
    if (!row0Amount) return;
    const base = t.columns.map((_, ci) => {
      if (ci === priceCi || ci === gemsCi) return null; // Amount and Gems are handled separately
      const v = parseNum(panel.querySelector(`[data-pt-cell][data-row="0"][data-col="${ci}"]`)?.value);
      return v == null ? null : v;
    });
    panel.querySelectorAll("tbody tr").forEach((tr) => {
      const ri = Number(tr.dataset.row);
      if (ri === 0) return; // row 1 is the source, never auto-filled itself
      if (onlyRowIndex != null && ri !== onlyRowIndex) return; // scoped to one row - leaves other rows' manual edits alone
      const amount = parseNum(tr.querySelector(`[data-pt-cell][data-col="${priceCi}"]`)?.value);
      if (amount == null) return;
      const mult = gemsForPrice(amount) / gemsForPrice(row0Amount);
      t.columns.forEach((_, ci) => {
        if (base[ci] == null) return;
        const cell = tr.querySelector(`[data-pt-cell][data-col="${ci}"]`);
        if (cell) cell.value = fmtCell(t, ci, base[ci] * mult);
      });
    });
  }
  // Runs both - used when the Scale toggle is switched on, to fill
  // everything (ratio columns + Gems) in one go.
  function applyScale(panel, t) {
    applyRatioScale(panel, t);
    applyGemsLookup(panel, t);
    refreshTotalsIn(panel, t);
  }
  // Re-sums every column straight from the cells on screen, so the totals
  // row is right after typing, auto-fill, adding a row, or toggling Scale.
  function refreshTotalsIn(panel, t) {
    const link = packLinkFor(t.id);
    t.columns.forEach((_, ci) => {
      let sum = 0;
      const money = !IS_OWNER && ci === link.priceCol;
      let code = link.currency;
      panel.querySelectorAll(`[data-pt-cell][data-col="${ci}"]`).forEach((inp) => {
        const v = parseNum(inp.value) || 0;
        if (money && v) { const c = packConvert(v, link.currency); sum += c.n; code = c.code; } else sum += v;
      });
      const cell = panel.querySelector(`[data-pt-total="${ci}"]`);
      if (cell) { cell.textContent = sum ? (money ? fmtMoneyIn(sum, code) : pkShortNum(sum, t.columns.length > 8)) : ""; cell.title = sum && !money ? fmtNum(sum) : ""; }
    });
  }

  // Filter tabs: the category (group name) you gave each table on the
  // Packs page, e.g. "Weekly/Monthly Calendar Packs"; tables without a
  // category sit under "Not assigned".
  let packsFilter = localStorage.getItem("packs_filter") || "all";
  // Several category folds can be open at once (mock-up B, 30 Nov 2026): the
  // open ones are kept in localStorage packs_open_cats ([group names], "" =
  // Not assigned). A request from another page (packs_filter "cat:<name>")
  // opens that fold too, once. Nothing saved yet: the old packs_filter says
  // which one ("all" = the first).
  let PKB_OPEN = null;
  try { const v = JSON.parse(localStorage.getItem("packs_open_cats") || "null"); if (Array.isArray(v)) PKB_OPEN = new Set(v.map(String)); } catch (e) { /* blocked */ }
  if (!PKB_OPEN) { PKB_OPEN = new Set(); if (packsFilter === "none") PKB_OPEN.add(""); else if (packsFilter.startsWith("cat:")) PKB_OPEN.add(packsFilter.slice(4)); }
  else if (packsFilter.startsWith("cat:")) PKB_OPEN.add(packsFilter.slice(4));
  const pkbOpenSave = () => { try { localStorage.setItem("packs_open_cats", JSON.stringify([...PKB_OPEN])); localStorage.removeItem("packs_filter"); } catch (e) { /* blocked */ } };
  if (packsFilter.startsWith("cat:") || PKB_OPEN.size) pkbOpenSave();
  const categoryOf = (tb) => packLinkFor(tb.id).group;
  // Category order: saved by the owner (PACK_LINKS.__order.categories);
  // categories not in that list follow in order of first appearance.
  // Pack templates live on the My packs page: here they
  // show only when "Edit" there opens their category.
  // Step 161: one category chip at a time ("all", "cat:<name>", "none" = Not
  // assigned), remembered in localStorage packs_cat; a request from another page
  // (packs_filter "cat:<name>") picks that chip once. First visit = All.
  let PKL_CAT = "all";
  try { PKL_CAT = localStorage.getItem("packs_cat") || "all"; } catch (e) { /* blocked */ }
  if (packsFilter.startsWith("cat:") || packsFilter === "none") PKL_CAT = packsFilter;
  const pklCatSave = () => { try { localStorage.setItem("packs_cat", PKL_CAT); localStorage.removeItem("packs_filter"); } catch (e) { /* blocked */ } };
  if (packsFilter.startsWith("cat:") || packsFilter === "none") pklCatSave();
  const tplOpen = () => PKL_CAT === "cat:" + PACK_TEMPLATE_GROUP;
  const isTpl = (tb) => !!packLinkFor(tb.id).template;
  function categoryOrder() {
    const seen = [];
    tables.forEach((tb) => { const g = categoryOf(tb); if (g && !seen.includes(g) && (!isTpl(tb) || tplOpen())) seen.push(g); });
    const saved = (PACK_LINKS && PACK_LINKS.__order && Array.isArray(PACK_LINKS.__order.categories)) ? PACK_LINKS.__order.categories : [];
    return [...saved.filter((g) => seen.includes(g)), ...seen.filter((g) => !saved.includes(g))];
  }
  function categoryTabs() {
    return [{ key: "all" }, ...categoryOrder().map((g) => ({ key: "cat:" + g, name: g })), { key: "none" }];
  }
  // Packs B: no category buttons; every category is a fold
  // and packsFilter says which one is open ("cat:<name>", "none" = Not
  // assigned, "all" = the first, "closed" = none).
  function renderPageTabs() {
    if (packsFilter === "all" || packsFilter === "closed" || packsFilter === "none") return;
    if (!categoryTabs().some((pt) => pt.key === packsFilter)) packsFilter = "all";
  }
  // A redraw keeps the page where it was, and the editors' sideways boxes too.
  // The pack window keeps its own scroll place too when it's drawn again for
  // the same pack (a new table that just got its real id counts as the same).
  function renderAll() {
    const y = window.scrollY, putBoxes = saveBoxScroll(listEl);
    const ob = listEl.querySelector(".pkb-panel > .pk-body"), oPanel = ob && ob.closest(".pkb-panel");
    const oId = oPanel ? oPanel.dataset.pkid : null, oTop = ob ? ob.scrollTop : 0, oLeft = ob ? [...ob.querySelectorAll(".pk-tbl-wrap")].map((w) => w.scrollLeft) : [];
    // The control just used (focused) stays where it was on screen, even when a
    // line above it comes or goes (e.g. "Hidden from visitors").
    const act = document.activeElement, actAt = ob && act && ob.contains(act) ? [...act.attributes].find((a) => a.name.startsWith("data-")) : null;
    const actKey = actAt ? `[${actAt.name}="${window.CSS.escape(actAt.value)}"]` : "", actOff = actKey ? act.getBoundingClientRect().top - ob.getBoundingClientRect().top : 0;
    renderAllCore();
    putBoxes();
    if (oId != null) {
      const nb = listEl.querySelector(".pkb-panel > .pk-body"), nPanel = nb && nb.closest(".pkb-panel");
      if (nPanel && (nPanel.dataset.pkid === oId || PKB_RENAMED[oId] === nPanel.dataset.pkid)) {
        nb.scrollTop = oTop;
        nb.querySelectorAll(".pk-tbl-wrap").forEach((w, i) => { if (oLeft[i]) w.scrollLeft = oLeft[i]; });
        const nAct = actKey ? nb.querySelector(actKey) : null;
        if (nAct) {
          nb.scrollTop += nAct.getBoundingClientRect().top - nb.getBoundingClientRect().top - actOff;
          try { nAct.focus({ preventScroll: true }); } catch (e) {}
        }
      }
    }
    if (Math.abs(window.scrollY - y) > 1) window.scrollTo(0, y);
  }
  // A new table gets its real id on its first save: the open window (and its
  // history entry, Arrange mode) follow the new id, so the next redraw keeps it open.
  const PKB_RENAMED = {};
  function pkbRenamed(oldId, newId) {
    oldId = String(oldId); newId = String(newId);
    PKB_RENAMED[oldId] = newId;
    if (PACKS_OPEN.has(oldId)) { PACKS_OPEN.delete(oldId); PACKS_OPEN.add(newId); }
    if (PK_ARRANGE.has(oldId)) { PK_ARRANGE.delete(oldId); PK_ARRANGE.add(newId); }
    if (history.state && history.state.tab === "packs" && String(history.state.pkb) === oldId) history.replaceState({ ...history.state, pkb: newId }, "", location.pathname + location.search);
    listEl.querySelectorAll(`[data-pkid="${window.CSS.escape(oldId)}"]`).forEach((el) => { el.dataset.pkid = newId; });
  }
  // Speed (Packs B): a table's editor is built the first time it's opened
  // (Edit), or when it's drawn open (PACKS_OPEN); closed cards only carry an
  // empty hidden body (data-pk-lazy). buildPkBody fills and wires it.
  function pkBodyHtml(t, ti) {
    const totals = t.columns.map((_, ci) =>
      t.rows.reduce((sum, r) => sum + (parseNum(r.cells[ci]) || 0), 0)
    );
    const lk = packLinkFor(t.id);
    const groupPh = window.t("pack_group_placeholder"), groupTitle = window.t("pack_group_title");
    // Each column's kind and a small picture / label per box (hidden: the step
    // cards that showed them were dropped; the classes still style the table).
    const pcI = priceColOf(t), gcI = gemsColOf(t);
    const pkcCls = (ci) => (ci === pcI ? " pkc-price" : ci === gcI ? " pkc-gems" : " pkc-item");
    const pkcIcons = t.columns.map((_, ci) => (ci === pcI ? "" : pkIconHtml(pkColItem(t, ci))));
    const pkcLead = (ci) => (ci === pcI ? `<span class="pkc-cur">${esc(String(t.columns[ci] || "$"))}</span>` : `<span class="pkc-ic">${pkcIcons[ci]}</span>`);
    const rowMaxTitle = window.t("pack_rowmax_title"), rowMaxHead = window.t("pack_rowmax_head"), dupTitle = window.t("pack_duplicate"), restoreTitle = window.t("pack_restore"), dailyDayLbl = window.t("pk_daily_day"), hiddenTag = window.t("pk_hidden_tag");
    return `
        ${IS_OWNER && lk.hideVisitors ? `<div style="font-size:10.5px; font-weight:700; color:var(--danger); margin-bottom:6px;">${esc(hiddenTag)}</div>` : ""}
        <div class="pk-ed-scroll pk-ed-bar">
          <input data-pt-title value="${esc(t.title)}" style="font-size:14px; font-weight:700; background:none; border:none; padding:0; flex:1 1 90px; min-width:90px;" />
          ${IS_OWNER ? `<button type="button" class="btn small ghost${PK_ARRANGE.has(String(t.id)) ? " on" : ""}" data-pkarrange>&#8645; ${esc(window.t("pk_arrange"))}</button>` : ""}
          <details class="pk-more"><summary class="btn small ghost" title="${esc(window.t("pk_more"))}">&middot;&middot;&middot;</summary><div class="pk-menu">
            <label class="pk-mi"><span>${esc(window.t("pk_group"))}</span><input data-pt-group list="packGroupNames" value="${esc(packLinkFor(t.id).group)}" placeholder="${esc(groupPh)}" title="${esc(groupTitle)}" class="keep-w" /></label>
            <label class="pk-mi" title="Fills the rest of the table from Row 1's ratios. Turn off for tables whose rows don't follow a fixed scale."><span>${esc(window.t("pk_scale"))}</span><input type="checkbox" class="bset-sw" data-pt-scaletoggle ${t.scale_enabled !== false ? "checked" : ""} /></label>
            <div class="pk-mi"><span>${esc(window.t("mp_column"))}</span><span class="pk-mi-pm"><button type="button" class="btn small ghost" data-pt-addcol title="Add column">+</button><button type="button" class="btn small ghost" data-pt-delcollast title="Remove last column">&minus;</button></span></div>
            <div class="pk-mi"><span>${esc(window.t("mp_row"))}</span><span class="pk-mi-pm"><button type="button" class="btn small ghost" data-pt-addrow title="Add row">+</button><button type="button" class="btn small ghost" data-pt-delrowlast title="Remove last row">&minus;</button></span></div>
            ${PACK_PRESET_TABLES.some((pp) => pp.title === t.title) ? `<button type="button" class="pk-mi pk-mi-b" data-pt-restore><span>${esc(restoreTitle)}</span><span>&#8634;</span></button>` : ""}
            <button type="button" class="pk-mi pk-mi-b" data-pt-duplicate><span>${esc(dupTitle)}</span><span>&#10697;</span></button>
            <button type="button" class="pk-mi pk-mi-b pk-mi-del" data-pt-delete><span>${esc(window.t("pk_delete_table"))}</span><span>&times;</span></button>
          </div></details>
        </div>
        <div class="pk-tbl-wrap" style="overflow-x:auto;">
          <table style="width:100%; border-collapse:collapse; font-size:11px; table-layout:fixed;">
            <thead>
              <tr>
                ${t.columns
                  .map(
                    (c, ci) => `<th class="pk-th${pkcCls(ci)}" style="padding:4px 2px; border-bottom:1px solid var(--line); text-align:center;">
                      ${pkHeadHtml(t, ci)}<span class="pkc-nm">${esc(materialDisplayName(pkColItem(t, ci)) || pkColItem(t, ci) || "?")}</span>
                      ${IS_OWNER ? `<div class="pk-arr">${dsHandleHtml(`data-pt-coldrag data-col="${ci}"`)}</div>` : ""}
                      ${packColMultiplier(packLinkFor(t.id), ci) > 1 ? `<div class="meta" style="font-size:9px; color:var(--ice);">/${esc(dailyDayLbl)} \u00d7${packLinkFor(t.id).daily.days}</div>` : ""}
                      <input type="hidden" data-pt-colname data-col="${ci}" value="${esc(c)}" />
                    </th>`
                  )
                  .join("")}
                <th style="width:36px;" class="meta pkc-maxth" title="${esc(rowMaxTitle)}">${esc(rowMaxHead)}</th>
                ${IS_OWNER ? `<th class="pkc-addth"><button type="button" class="pkc-chip pkc-add" data-pkcadd>+ ${esc(window.t("pkc_item"))}</button></th>` : ""}
              </tr>
            </thead>
            <tbody>
              ${t.rows
                .map(
                  (r, ri) => `<tr data-row="${ri}" style="${ri === 0 ? "background:rgba(111,211,242,0.06);" : ""}">
                    ${t.columns
                      .map(
                        (_, ci) => `<td class="${pkcCls(ci).trim()}" style="padding:3px; text-align:center;">${pkcLead(ci)}
                          <input data-pt-cell data-row="${ri}" data-col="${ci}" value="${esc(r.cells[ci] ?? "")}" style="width:100%; max-width:54px; font-size:14px; text-align:center; padding:4px 1px;" />
                        </td>`
                      )
                      .join("")}
                    <td class="pkc-max" style="text-align:center; white-space:nowrap;"><span class="pkc-lb">${esc(rowMaxHead)}</span>
                      <input type="number" min="1" data-pt-rowmax data-row="${ri}" value="${esc((packLinkFor(t.id).rowMax || {})[ri] || "")}" placeholder="×" title="${esc(rowMaxTitle)}" style="width:34px; font-size:10px; padding:2px 1px; text-align:center;" />
                    </td>
                  </tr>`
                )
                .join("")}
              <tr style="border-top:2px solid var(--line); font-weight:700;">
                ${totals.map((sum, ci) => `<td data-pt-total="${ci}" title="${sum ? esc(fmtNum(sum)) : ""}" style="padding:5px 1px; font-size:11px; text-align:center; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${sum ? esc(pkShortNum(sum, t.columns.length > 8)) : ""}</td>`).join("")}
                <td></td>
              </tr>
            </tbody>
          </table>
        </div>
        ${packTriggerStatusHtml(t)}
        ${packLinkEditorHtml(t)}`;
  }
  function buildPkBody(panel) {
    const body = panel && panel.querySelector(".pk-body[data-pk-lazy]");
    if (!body) return;
    const ti = Number(panel.dataset.packtable), tb = tables[ti];
    if (!tb) return;
    body.removeAttribute("data-pk-lazy");
    body.innerHTML = pkBodyHtml(tb, ti) + "\n        ";
    wireTable([panel]);
    wirePackLinkEditors(null, body);
    if (!IS_OWNER) {
      applyPacksReadOnly(panel, true);
      refreshTotalsIn(panel, tb);
    }
  }
  // ---- Packs design B: every category is a fold (how many
  // packs, how many count in Budgets), one open at a time, with slim rows
  // (picture, name, how often, price, on now / next date, Count tick): the first
  // 4, then "Show N more". A row opens the pack in a full-screen window: its
  // table, then Count in Budgets and its settings as sections (the same editor
  // as before, built and wired the same way, buildPkBody). Search finds packs
  // by name or by an item they give.
  const pkbToday = packStartOfToday();
  const pkbLoc = LANG === "en" ? undefined : LANG;
  const pkbFmtD = (days) => { try { return new Date(pkbToday.getTime() + days * 86400000).toLocaleDateString(pkbLoc, { day: "numeric", month: "short", timeZone: "UTC" }); } catch (e) { return ""; } };
  const pkbWd = (d) => { try { return d.toLocaleDateString(pkbLoc, { weekday: "short", timeZone: "UTC" }); } catch (e) { return ""; } };
  function pkbResetText(r) {
    if (Number(r) % 7 === 0 && !PACK_RESET_PRESETS.find((x) => x.days === r) && r < PACK_ONE_TIME_DAYS) return packEveryText(r);
    if (r === "unlimited") return t("pack_reset_unlimited");
    if (r === "once" || r >= PACK_ONE_TIME_DAYS) return t("pack_reset_once");
    if (packStackInfo(r)) return packStackText(r);
    const preset = PACK_RESET_PRESETS.find((x) => x.days === r);
    return preset ? t("pack_reset_" + preset.key) : `${t("pack_reset_every")} ${r}${t("pack_days_short")}`;
  }
  // "Every 2 weeks · Sun–Mon", on now / the next date it comes.
  function pkbWhen(lk, id) {
    const r = lk.reset, out = { text: "", on: false, next: "" };
    if (r == null || r === "") return out;
    const parts = [lk.wheel ? t("pkw_with_wheel") : Number(r) === 30 ? packEveryText(30, lk.resetDay) : pkbResetText(r)];
    if (typeof r === "number" && r < PACK_ONE_TIME_DAYS && !packStackInfo(r)) {
      const win = Number(lk.window) || 0;
      const offs = packResetOffsets(r, lk.resetDay, 400, lk.window);
      out.on = offs[0] === 0;
      const nx = offs.find((o) => o > 0);
      if (nx != null) out.next = pkbFmtD(nx);
      const a = packParseDay(lk.resetDay);
      if (a && win > 0 && win < 7 && r % 7 === 0) { out.days = win === 1 ? pkbWd(a) : `${pkbWd(a)}–${pkbWd(new Date(a.getTime() + (win - 1) * 86400000))}`; parts.push(out.days); }
    }
    // Starts with a State Timeline stop: "With T12 · on now" / "next <date>".
    // "Opens with" a stop still ahead in this state: not on now, next = that day (the
    // pack's own schedule is kept). "Every new heroes / pet unlock" use their own runs.
    if (lk.startWith && lk.opensDay) {
      const st = packStartStop(lk.startWith), d = packParseDay(lk.opensDay);
      parts.push(t("pksw_with").replace("{s}", st ? st.label : lk.startWith));
      out.on = false;
      if (d) out.next = pkbFmtD(Math.round((d - pkbToday) / 86400000));
    } else if (lk.startWith && /^n:/.test(lk.startWith)) {
      const st = packStartStop(lk.startWith);
      parts[0] = st ? st.label : lk.startWith;
      if (lk.untilBought) parts.push(t("pksw_until").toLowerCase());
    }
    // The first purchase reward is on sale from day 1 (no trigger, no date).
    // Once Natalia is unlocked it is done (vipFirstBuyDone).
    if (lk.firstBuy) { out.done = vipFirstBuyDone(); out.on = !out.done; }
    // Natalia / Jeronimo VIP Packs: done once that hero is maxed (5★).
    const vh = id != null ? vipPackHeroOf(id) : null;
    if (vh && vipHeroMaxed(vh)) { out.done = true; out.doneText = t("pkd_hero_maxed").replace("{hero}", dataName(vh)); out.on = false; out.next = ""; }
    // Triggered packs (Dawn Mark Pack · <expert>): done once every trigger level is passed.
    const trig = packTriggerOf(lk);
    if (trig && !out.done) {
      const sts = Object.keys(trig.levels || {}).map((ri) => packTriggerRowStatus(trig, Number(ri)));
      if (sts.length && sts.every((s) => s.state === "done")) { out.done = true; out.doneText = `✓ ${t("pkd_trig_passed").replace("{e}", dataName(trig.expert)).replace("{n}", packExpertLevel(trig.expert).current)}`; out.on = false; out.next = ""; }
    }
    if (out.done && !out.doneText) out.doneText = t("pkd_first_done");
    out.text = parts.filter(Boolean).join(" · ");
    return out;
  }
  // Price range in the shown currency: "$4.99–99.99", "Free + $9.99".
  function pkbPrice(tb, lk, bare) {
    const pc = lk.priceCol || 0, nums = [];
    let free = false;
    tb.rows.forEach((r) => {
      const raw = String(r.cells[pc] ?? "").trim();
      if (!raw) return;
      const n = parseNum(raw);
      if (n > 0) nums.push(n); else if (n === 0 || /free/i.test(raw)) free = true;
    });
    if (!nums.length) return free ? t("pkb_free") : "—";
    const lo = Math.min(...nums), hi = Math.max(...nums), plain = (x) => String(x).replace(/[⁦-⁩]/g, "");
    let txt = bare ? Number(packConvert(lo, lk.currency).n).toLocaleString(pkbLoc, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : plain(packFmtMoney(lo, lk.currency));
    if (hi > lo) { const c = packConvert(hi, lk.currency); txt += `${bare ? " – " : "–"}${Number(c.n).toLocaleString(pkbLoc, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`; }
    return bidiNum(free ? `${t("pkb_free")} + ${txt}` : txt);
  }
  // The row's picture: the first item the pack gives (not its price or Gems).
  function pkbIcon(tb, lk) {
    const pc = lk.priceCol || 0, gc = gemsColOf(tb);
    for (let ci = 0; ci < tb.columns.length; ci++) {
      if (ci === pc || ci === gc) continue;
      const n = pkColItem(tb, ci), ic = n ? pkIconHtml(n) || (/^hero shards?$/i.test(n) ? pkIconHtml("Mythic General Hero Shard") : /^hero widgets?$/i.test(n) ? `<img src="${esc(HERO_ITEM_ICON.widget)}" alt="" loading="lazy" />` : "") : "";
      if (ic) return ic;
    }
    return "";
  }
  const pkbMatch = (tb, q) => !q || String(tb.title || "").toLowerCase().includes(q) || tb.columns.some((_, ci) => {
    const n = pkColItem(tb, ci);
    return !!n && (n.toLowerCase().includes(q) || String(materialDisplayName(n) || "").toLowerCase().includes(q));
  });
  const pkbEvKey = (tb) => `${packLinkFor(tb.id).dateWith || String(tb.id)}|${categoryOf(tb)}`;
  // ev: "lead" / "follow" = a slim row inside an event card (B, owner 6 Nov
  // 2026): its dates are said once in the card's header, so the row shows how
  // often (leader) or "same dates" (follower) and its number of tiers.
  // The event's price range over all its packs, in the shown currency.

  // One tick for the whole event: ✓ all counted, – some, empty none; "2/3" under it.
  function pkbEvTickHtml(list, lab) {
    const ids = list.filter((tb) => !packLinkFor(tb.id).template).map((tb) => String(tb.id));
    if (!ids.length) return "";
    const on = ids.filter((id) => packInBudgets(id)).length, st = on === ids.length ? "all" : on ? "part" : "none";
    return `<button type="button" class="pkb-evtk ${st}${lab ? " pkd-sw" : ""}" data-pkbevall="${esc(ids.join(","))}"${lab ? " data-pkbevlbl" : ""} title="${esc(t("pk_in_budgets_hint"))}" aria-label="${esc(t("pk_in_budgets"))} ${on}/${ids.length}"><span class="pkb-evtk-b" aria-hidden="true">${st === "all" ? "&#10003;" : st === "part" ? "&#8211;" : ""}</span>${lab ? `<span>${esc(t("pkd_count"))}</span>` : ""}<small>${on}/${ids.length}</small></button>`;
  }
  // New Gen hero packs: the per-hero copies (ngHeroTables) of a pattern table
  // (Value Hero Pack / Widget Pack), shown under its row for the next Gen that
  // has copies. Filled once the copies are worked out (PKB_NG); display only.
  let PKB_NG = null; // pattern table id -> { gen, items: [{ name, img, amt, price }] }
  function pkbNgBuild(copies) {
    const out = {};
    (copies || []).forEach((c) => {
      const l = NG_HERO_LINKS[String(c.id)];
      if (!l || !l.tpl) return;
      const k = String(l.tpl), g = Number(l.ngGen) || 0;
      if (!out[k] || g < out[k].gen) out[k] = { gen: g, list: [] };
      if (g === out[k].gen) out[k].list.push(c);
    });
    Object.keys(out).forEach((k) => {
      const cur = packLinkFor(k).currency;
      out[k].items = out[k].list.map((c) => {
        const title = String(c.title || ""), i = title.lastIndexOf(" · "), name = i >= 0 ? title.slice(i + 3) : title;
        const amts = (c.rows || []).map((r) => packParseNum((r.cells || [])[1])).filter((n) => n > 0);
        const lo = amts.length ? Math.min(...amts) : 0, hi = amts.length ? Math.max(...amts) : 0;
        const n = hi > lo ? `${lo.toLocaleString(pkbLoc)}–${hi.toLocaleString(pkbLoc)}` : lo.toLocaleString(pkbLoc);
        return { name, img: HERO_IMG_BY_NAME[name] || "", amt: t(String(c.id).startsWith("ng-w-") ? "pkb_ng_widgets" : "pkb_ng_shards").replace("{n}", n), price: pkbPrice(c, { priceCol: 0, currency: cur }) };
      });
      delete out[k].list;
    });
    return out;
  }
  // The copies arrived after the list was drawn: an open details sheet shows them.
  function pkbNgFill() {
    if (PKB_NG && PKB_INFO) pkbInfoDraw();
  }
  // ---- Packs C: every pack is a mini card, two a row: picture with the
  // Count in Budgets tick under it, name, price (the fold says the currency
  // once) and on now / next. An event (a pack with "Same dates as" followers)
  // is one card with its pictures 2 × 2 and one tick for all ("3/3").
  // Tapping a card opens its details sheet (pkbInfoHtml); "Open pack ›"
  // there opens the pack window as before.
  // "4 weeks", "1 week", "5 days": 7 days or a multiple of 7 are said in weeks.
  function pkbDur(n) {
    n = Math.round(Number(n)) || 0;
    if (n > 0 && n % 7 === 0) return n === 7 ? t("pkd_1week") : t("pkd_weeks").replace("{n}", n / 7);
    return n === 1 ? t("pkd_1day") : t("pkd_days").replace("{n}", n);
  }
  // A visitor's own amounts (step 158): a gold "✎ yours" badge on the card, a line over the
  // folds with Show (only those packs, PKB_OWN_ONLY for the visit).
  let PKB_OWN_IDS = new Set();
  // Is this set of tables one pack with options (same prices, one linkSet)?
  function pkbIsOptSet(all) {
    if (all.length < 2) return false;
    const l0 = packLinkFor(all[0].id), r0 = pkbRowsOf(all[0], l0);
    return all.every((x) => { const l = packLinkFor(x.id), rs = pkbRowsOf(x, l); return l.option && l.linkSet && l.linkSet === l0.linkSet && rs.length === r0.length && rs.every((y, i) => parseNum(String(y.r.cells[l.priceCol || 0])) === parseNum(String(r0[i].r.cells[l0.priceCol || 0]))); });
  }
  // The words every title ends with ("Benefit Card"), "" when none.
  function pkbCommonTail(titles) {
    const ws = titles.map((x) => x.trim().split(/\s+/));
    const out = [];
    for (let k = 1; ; k++) {
      const w = ws[0][ws[0].length - k];
      if (!w || ws.some((a) => a.length <= k || a[a.length - k].toLowerCase() !== w.toLowerCase())) break;
      out.unshift(w);
    }
    return out.join(" ");
  }
  // ---- The details sheet. PKB_INFO = "t:<id>" (a pack) or "ev:<leader id>"
  // (an event card), kept while the list redraws; it has its own browser
  // history entry, so Back closes it (and Back from the pack window comes
  // back to it).
  let PKB_INFO = (history.state && history.state.tab === "packs" && !history.state.pkb && history.state.pkbi) || null;
  const PKB_UNITS = new Map(); // event leader id -> its packs in the shown order
  const pkbVal = (row, ci) => packParseNum((row.cells || [])[ci]);
  const pkbRowsOf = (tb, lk) => tb.rows.map((r, ri) => ({ r, ri })).filter((x) => String(x.r.cells[lk.priceCol || 0] ?? "").trim() !== "");
  const pkbLocal = (tb, lk, ri) => { const n = parseNum(String(tb.rows[ri].cells[lk.priceCol || 0] ?? "")); return n > 0 ? Number(packConvert(n, lk.currency).n) || 0 : 0; };
  const pkbMoneyL = (n, lk) => packFmtMoney(n, packLocalCode(lk.currency), false, true);
  // Speedups stored in minutes ("Research Speedups (minutes)") read as a
  // time: 60 -> "1h", 90 -> "1.5h", 30 -> "30m", 7440 -> "5d 4h".
  const pkbIsMin = (name) => /\(minutes\)\s*$/i.test(String(name || ""));
  function pkbMinTxt(min) {
    const m = Number(min) || 0;
    if (m < 60) return `${Math.round(m)}m`;
    const h = m / 60;
    if (h > 99) { const tot = Math.round(h), d = Math.floor(tot / 24), r = tot % 24; return r ? `${d}d ${r}h` : `${d}d`; }
    return `${Math.round(h * 10) / 10}h`;
  }
  const pkbAmt = (name, n) => (pkbIsMin(name) ? pkbMinTxt(n) : pkShortNum(n, true));
  // What kind of chest an item is: "known" (fixed contents, opened in the
  // sheet: Chief Gear Chest), "random" (chance chests, never opened),
  // "choice" (you pick what it opens into: Pet Chest, Custom Resource
  // Chests …; shown as "a or b or c"), null = not a chest.
  const pkbChestLike = (name) => /\b(chest|crate|box)\b/i.test(String(name || ""));
  const PKB_CHOICE_NAMES = ["Widget Chest"];
  const pkbChoiceMemo = new Map();
  // A choice chest's outcomes from the site's hidden rules (one chest → N of an item).
  function pkbChoiceOutcomes(name) {
    if (pkbChoiceMemo.has(name)) return pkbChoiceMemo.get(name);
    const out = [];
    const keys = new Set([...Object.keys(TRADE_DEFAULT_RATES), ...Object.keys((TRADE_RATES_CACHE && TRADE_RATES_CACHE.rates) || {})]);
    keys.forEach((k) => {
      tradeRatesFor(k).forEach((r) => {
        if (r.from !== name || !r.hidden || !(r.give > 0) || !(r.get > 0) || out.some((o) => o.name === r.to)) return;
        out.push({ name: r.to, per: r.get / r.give });
      });
    });
    pkbChoiceMemo.set(name, out);
    return out;
  }
  function pkbChestKind(name) {
    if (!name) return null;
    // General items (General Sigils, General Hero Shards) are used for any expert / hero: no chest list.
    if (/\bGeneral\b/i.test(name)) return null;
    if (CHANCE_CHESTS.includes(name) || chestOddsOf(name)) return "random";
    if (PKB_CHOICE_NAMES.includes(name) || pkbChoiceOutcomes(name).length >= 2) return "choice";
    if (pkbChestLike(name) && Object.keys(chestGives(name) || {}).some((k) => Number(chestGives(name)[k]) > 0)) return "known";
    return null;
  }
  // A row's items in column order: [{ name, n }] (same names merge).
  const pkbAddItem = (list, name, n) => { const f = list.find((x) => x.name === name); if (f) f.n += n; else list.push({ name, n }); };
  function pkbItemsOf(tb, lk, ri, only) {
    const pc = lk.priceCol || 0, eff = packEffectiveCols(tb), row = tb.rows[ri], out = [];
    tb.columns.forEach((c, ci) => {
      if (ci === pc || (only && !only.includes(ci))) return;
      const n = pkbVal(row, ci);
      if (n > 0) pkbAddItem(out, eff[ci] || String(c || "").trim(), n);
    });
    return out;
  }
  // Daily Deals: a row that gives exactly what all the other rows give together.
  function pkbBuyAll(tb, lk, rows) {
    if (!lk.choice || rows.length < 3) return -1;
    const pc = lk.priceCol || 0, cols = tb.columns.map((_, ci) => ci).filter((ci) => ci !== pc);
    for (const k of rows) {
      const others = rows.filter((x) => x !== k);
      if (cols.some((ci) => pkbVal(k.r, ci) > 0) && cols.every((ci) => Math.abs(pkbVal(k.r, ci) - others.reduce((s, x) => s + pkbVal(x.r, ci), 0)) < 1e-6)) return k.ri;
    }
    return -1;
  }
  // The four boxes: Comes back / Days / Now / Buys.
  function pkbFacts(tb, lk) {
    const r = lk.reset, st = packStackInfo(r), trig = packTriggerOf(lk), ng = packIsNewGen(lk) || /^ng-/.test(String(tb.id));
    const DAY = 86400000, win = Math.round(Number(lk.window) || 0), anchor = packParseDay(lk.resetDay), num = typeof r === "number" && r > 0;
    const once = r === "once" || (num && r >= PACK_ONE_TIME_DAYS);
    const on = (s) => `<span class="on">&#9679; ${esc(t("pkb_on_now"))}</span>${s ? ` · ${esc(s)}` : ""}`;
    let back, days = "—", now = "—";
    if (trig || (once && !ng)) back = t("pkd_once");
    else if (st || r === "unlimited") back = t("pkd_any_time");
    else if (ng) back = num && !once ? t("pkd_with_heroes_n").replace("{d}", pkbDur(r)) : t("pkd_with_heroes");
    else if (r === 1) back = t("pkd_every_day");
    else back = num ? packEveryText(r, lk.resetDay) : "—";
    if (trig) days = t("pkd_when_appears").replace("{d}", pkbDur(trig.days));
    else if (st) days = t("pkd_per_card").replace("{d}", pkbDur(st.days));
    else if (r === 30) days = t("pkd_whole_month");
    else if (r === 1) days = t("pkd_resets_daily");
    else if (num) {
      const w = win > 0 ? (once ? win : Math.min(win, r)) : r;
      const a = anchor || (w === 7 ? packCurrentCycleStart(7, null) : null);
      if (w <= 7 && a && !once) days = (w === 1 ? pkbWd(a) : `${pkbWd(a)} – ${pkbWd(new Date(a.getTime() + (w - 1) * DAY))}`) + (w >= 4 && w < 7 ? ` (${pkbDur(w)})` : "");
      else if (w < PACK_ONE_TIME_DAYS) days = t("pkd_lasts").replace("{d}", pkbDur(w));
    }
    const vh = vipPackHeroOf(tb.id);
    if (vh && vipHeroMaxed(vh)) now = `<span class="mut">${esc(t("pkd_hero_maxed").replace("{hero}", dataName(vh)))}</span>`;
    else if (lk.firstBuy) now = vipFirstBuyDone() ? `<span class="mut">${esc(t("pkd_first_done"))}</span>` : on("");
    else if (trig) {
      const sts = Object.keys(trig.levels).map((ri) => packTriggerRowStatus(trig, Number(ri))), en = dataName(trig.expert);
      if (sts.some((s) => s.state === "now")) now = on("");
      else if (sts.length && sts.every((s) => s.state === "done")) now = `<span class="mut">${esc(t("pkd_trig_passed").replace("{e}", en).replace("{n}", packExpertLevel(trig.expert).current))}</span>`;
      else { const nx = sts.find((s) => s.level); now = nx ? esc(t("pkd_trig_at").replace("{e}", en).replace("{n}", nx.level)) : "—"; }
    } else if (st) {
      const left = Math.round(Number(lk.activeDaysLeft) || 0), n = Math.round(Number(lk.activeBuys) || 0) || Math.ceil(left / st.days);
      now = left > 0 ? `<span class="on">${esc(t("pkd_running"))}</span> · ${esc(t("pkd_running_left").replace("{d}", pkbDur(left)).replace("{n}", n))}` : esc(t("pkd_not_running"));
    } else if (r === "unlimited") now = on("");
    else if (r === 1) now = on(t("pkd_on_today"));
    else if (num) {
      const offs = packResetOffsets(r, lk.resetDay, 800, lk.window);
      if (offs[0] === 0) {
        let end = null;
        if (r === 30) end = new Date(Date.UTC(pkbToday.getUTCFullYear(), pkbToday.getUTCMonth() + 1, 0));
        else { const s0 = packCurrentCycleStart(r, lk.resetDay); if (s0) end = new Date(s0.getTime() + ((win > 0 ? Math.min(win, r) : r) - 1) * DAY); }
        const eo = end ? Math.round((end - pkbToday) / DAY) : -1;
        now = on(eo < 0 ? "" : eo === 0 ? t("pkd_last_day") : t("pkd_to").replace("{d}", eo < 7 ? pkbWd(end) : pkbFmtD(eo)));
      } else {
        const nx = offs.find((o) => o > 0);
        if (nx != null) {
          let s1 = t("pkd_next").replace("{d}", `${pkbWd(new Date(pkbToday.getTime() + nx * DAY))} ${pkbFmtD(nx)}`);
          const g = ng ? purNextNewGen() : null;
          if (g && g.gen && g.days === nx) s1 += ` · Gen ${g.gen}`;
          now = esc(s1);
        }
      }
    }
    return { back: esc(back), days: esc(days), now };
  }
  // Shining City Pack: the free Glorious Tomes for the first buy of each event day.
  function pkbTomeNote(tb, lk) {
    const b = packShiningBonusOf(tb, lk);
    return b ? `<div class="pkd-gnote pkd-tome"><img src="icons/glorious-tome.png" alt="" loading="lazy" /><span>${esc(t("pkd_tomes").replace("{n}", b.qty.toLocaleString(pkbLoc)))}</span></div>` : "";
  }
  // New-hero pattern packs: the copy made for each hero of the next Gen.
  function pkbNgSheetHtml(id) {
    const ng = PKB_NG && PKB_NG[String(id)];
    if (!ng || !ng.items.length) return "";
    return `<div class="pkd-lab">${esc(t("pkb_ng_made").replace("{gen}", ng.gen))}</div><div class="pkd-ngl">${ng.items.map((h) => `<div><span class="pkb-ngh-f">${h.img ? `<img src="${esc(h.img)}" alt="" loading="lazy" />` : esc(h.name.charAt(0))}</span><span class="pkd-ngn"><b>${esc(h.name)}</b><small>${esc(h.amt)} · ${esc(h.price)}</small></span></div>`).join("")}</div>`;
  }
  const pkbSwitchHtml = (tb) => (packLinkFor(tb.id).template ? "" : `<label class="pkd-sw"><input type="checkbox" data-pkbudrow="${esc(String(tb.id))}" ${packInBudgets(tb.id) ? "checked" : ""} /><span>${esc(t("pkd_count"))}</span></label>`);
  // ---- The pack window (owner's design, 29 Nov 2026; redone to the agreed
  // mock-ups 30 Nov 2026): a centred window that opens on "Σ All" (every step
  // added up, shown here in the same boxes as a step). The chips change the
  // view only; option sets have a tab per option. Items are boxes (Backpack
  // tile look, no names; a tap shows the name, the full amount and what a
  // chest holds). Count in Budgets is the only control; the owner's ⚙ opens
  // the pack's editor and settings.
  // PKB_W = what the window shows: step ("all", a position in the rows, or
  // "buyall" on Daily Deals) and the option tab.
  const pkbDays = (n) => (Math.round(n) === 1 ? t("pkd_1day") : t("pkd_days").replace("{n}", Math.round(n)));
  const PKB_W0 = () => ({ step: "all", opt: 0 });
  let PKB_W = PKB_W0();
  let PKB_WITEMS = []; // the boxes on screen, for their tap pop-over
  const pkbIsGem = (name) => /^gems$/i.test(String(name || ""));
  const pkbBare = (n) => bidiNum(Number(n || 0).toLocaleString(pkbLoc, { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  // The pack a window key shows: { tbs (one, or one per option), opt, short, evList }.
  function pkbWinUnit(key) {
    if (!key) return null;
    if (key.startsWith("t:")) {
      const tb = tables.find((x) => String(x.id) === key.slice(2));
      if (!tb) return null;
      const lk = packLinkFor(tb.id), leadId = lk.dateWith ? String(lk.dateWith) : String(tb.id);
      const u = PKB_UNITS.get(leadId);
      const evList = u ? u.all.map((x) => x.tb).filter((x) => String(x.id) !== String(tb.id)) : [];
      if (u && evList.length) {
        const all = u.all.map((x) => x.tb);
        return { tbs: all, opt: false, ev: true, start: Math.max(0, all.findIndex((x) => String(x.id) === String(tb.id))), short: (x) => packEventShort(x.title, u.evNames), evList: [], evName: u.evName, evNames: u.evNames };
      }
      return { tbs: [tb], opt: false, short: () => "", evList, evName: u ? u.evName : "", evNames: u ? u.evNames : null };
    }
    const u = PKB_UNITS.get(key.slice(3));
    if (!u) return null;
    const all = u.all.map((x) => x.tb), lt = u.lead.tb, llk = packLinkFor(lt.id), rowsL = pkbRowsOf(lt, llk), pc = (x) => packLinkFor(x.id).priceCol || 0;
    const opt = all.length > 1 && all.every((x) => { const l = packLinkFor(x.id), rs = pkbRowsOf(x, l); return l.option && l.linkSet && l.linkSet === llk.linkSet && rs.length === rowsL.length && rs.every((y, i) => parseNum(String(y.r.cells[pc(x)])) === parseNum(String(rowsL[i].r.cells[llk.priceCol || 0]))); });
    const short = (x) => (u.sfx ? String(x.title || "").replace(new RegExp("\\s*" + u.sfx.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*$", "i"), "").trim() || x.title : packEventShort(x.title, u.evNames));
    if (opt) return { tbs: all, opt: true, short, evList: [], evName: u.evName, evNames: u.evNames, title: u.evName, free: !!llk.freeSteps || !!(llk.linkSet && packLinkFor(llk.linkSet).freeSteps) };
    if (all.length > 1) return { tbs: all, opt: false, ev: true, start: 0, short, evList: [], evName: u.evName, evNames: u.evNames };
    return { tbs: [lt], opt: false, short, evList: [], evName: u.evName, evNames: u.evNames };
  }
  // Items of one row, Gems apart: { gems, items }.
  function pkbSplitGems(items) {
    let gems = 0;
    const rest = [];
    items.forEach((x) => { if (pkbIsGem(x.name)) gems += x.n; else rest.push(x); });
    return { gems, items: rest };
  }
  const pkbSumRows = (tb, lk, rs, only) => { const out = []; rs.forEach((x) => pkbItemsOf(tb, lk, x.ri, only).forEach((y) => pkbAddItem(out, y.name, y.n))); return out; };
  const pkbItemIc = (name) => {
    let ic = pkIconHtml(name);
    if (!ic && /hero shards?$/i.test(name)) ic = pkIconHtml("Mythic General Hero Shard");
    if (!ic && /hero widgets?$/i.test(name)) ic = `<img src="${esc(HERO_ITEM_ICON.widget)}" alt="" loading="lazy" />`;
    return ic;
  };
  // One item box. `i` = its place in PKB_WITEMS (for the tap pop-over).
  let PKB_EDIT = null; // { tb, lk, ri } while the window draws in a visitor's edit mode
  let PKB_FIX_FROM = null; // the page "✎ Fix" came from: ✓ Done / ✕ go back there
  let PKB_CHG = new Set(); // item names a visitor changed in the view shown (gold boxes)
  // Back to the page "✎ Fix" came from (its two history steps: the Packs page and the window).
  // The owner editing a pack from Scan's check screen: ✓ / ✕ / Save / Back return to Scan.
  let PKB_DEEP = null; // { d, o } while the window's history step is marked (opened from a card, then ⚙)
  let PKB_SCAN_RET = null; // { done(kind), was, w } while that edit is open
  const pkbScanBack = (kind, fromHist) => {
    const r = PKB_SCAN_RET;
    if (!r) return false;
    PKB_SCAN_RET = null; PKB_OE = null;
    if (r.was) { PKB_INFO = r.was; PKB_W = r.w; } else PKB_INFO = null;
    PKB_W.edit = false;
    if (!fromHist && history.state && history.state.pks) history.back();
    pkbInfoDraw();
    r.done(kind);
    return true;
  };
  const pkbFixBack = () => { if (!PKB_FIX_FROM) return false; PKB_FIX_FROM = null; PKB_INFO = null; PKB_W.edit = false; history.go(-2); return true; };
  function pkbEditCol(name) {
    const e = PKB_EDIT;
    if (!e || e.ri == null) return null;
    const eff = packEffectiveCols(e.tb), pc = e.lk.priceCol || 0;
    const cols = e.tb.columns.map((c, ci) => ci).filter((ci) => ci !== pc && (eff[ci] || String(e.tb.columns[ci] || "").trim()) === name && !/gem/i.test(String(e.tb.columns[ci] || "")));
    return cols.length === 1 ? cols[0] : null;
  }
  function pkbBox(x) {
    const ci = pkbEditCol(x.name);
    if (ci != null) {
      const ic = pkbItemIc(x.name), label = materialDisplayName(x.name) || x.name, v = String((PKB_EDIT.tb.rows[PKB_EDIT.ri].cells || [])[ci] ?? "");
      return `<span class="pwn-bx pwn-bxe"><span class="pwn-ic">${ic || `<i class="pkd-cn">${esc(label)}</i>`}</span><input inputmode="decimal" class="keep-w" data-pkwcell="${PKB_EDIT.ri}|${ci}" value="${esc(v)}" aria-label="${esc(label)}" /></span>`;
    }
    const i = PKB_WITEMS.length, k = pkbChestKind(x.name);
    PKB_WITEMS.push(x);
    const ic = pkbItemIc(x.name), label = materialDisplayName(x.name) || x.name;
    return `<button type="button" class="pwn-bx${k === "random" ? " rnd" : ""}${PKB_CHG.has(x.name) ? " own" : ""}" data-pkwbx="${i}" aria-label="${esc(label)}: ${esc(pkbAmt(x.name, x.n))}${pkbSpdDays(x) ? " (" + esc(pkbSpdDays(x).replace(/<[^>]+>/g, "")) + ")" : ""}">${k === "random" ? `<span class="pwn-rt">${esc(t("pkd_random"))}</span>` : ""}${k === "known" || k === "choice" ? '<span class="pwn-kn" aria-hidden="true">&#9662;</span>' : ""}<span class="pwn-ic">${ic || `<i class="pkd-cn">${esc(label)}</i>`}</span><b>${esc(pkbAmt(x.name, x.n))}</b>${pkbSpdDays(x)}</button>`;
  }
  // Speedups counted in pieces: their total time under the amount ("61d 17h").
  function pkbSpdDays(x) {
    if (pkbIsMin(x.name)) return "";
    const per = itemMinutes(x.name);
    if (!(per > 0) || !(x.n > 0)) return "";
    const tot = Math.round(per * x.n), d = Math.floor(tot / 1440), h = Math.floor((tot % 1440) / 60), m = tot % 60;
    const txt = d ? (h ? `${d}d ${h}h` : `${d}d`) : h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;
    return `<small class="pwn-dy">${esc(txt)}</small>`;
  }
  const pkbBoxes5 = (items) => (items.length ? `<div class="pwn-bxs">${items.map(pkbBox).join("")}</div>` : "");
  const pkbGemStrip = (n) => (n > 0 ? `<div class="pwn-gem"><img src="${esc(MATERIAL_ICONS.gems)}" alt="" loading="lazy" /><b>${esc(Math.round(n).toLocaleString(pkbLoc))}</b></div>` : "");
  // A small chip for the "Chest →" line.
  function pkbSmallChip(name, n) {
    const ic = pkbItemIc(name);
    return `<span class="pwn-sc" title="${esc(materialDisplayName(name) || name)}">${ic || `<i class="pkd-cn">${esc(materialDisplayName(name) || name)}</i>`}<b>${esc(pkbAmt(name, n))}</b></span>`;
  }
  // Known chests opened, added to the same items of the step: [{ name, n }].
  function pkbChestOpen(items) {
    const flat = [];
    items.forEach((x) => {
      if (pkbChestKind(x.name) !== "known") return;
      const g = chestGives(x.name);
      Object.keys(g).forEach((m) => { if (Number(g[m]) > 0) pkbAddItem(flat, m, x.n * Number(g[m])); });
    });
    flat.forEach((f) => { items.forEach((x) => { if (x.name === f.name && !pkbChestKind(x.name)) f.n += x.n; }); });
    return flat;
  }
  // "Chest →": known chests opened; each choice chest as its outcomes "a / b / c". Random chests stay closed.
  function pkbChestLine(items) {
    const flat = pkbChestOpen(items), choice = [];
    items.forEach((x) => { if (pkbChestKind(x.name) === "choice" && pkbChoiceOutcomes(x.name).length) choice.push(pkbChoiceOutcomes(x.name).map((o) => ({ name: o.name, n: x.n * o.per }))); });
    if (!flat.length && !choice.length) return "";
    const sl = '<i class="pwn-sl">/</i>';
    const chips = flat.map((x) => pkbSmallChip(x.name, x.n)).join("") + choice.map((g) => `<span class="pwn-chg">${g.map((x) => pkbSmallChip(x.name, x.n)).join(sl)}</span>`).join("");
    return `<div class="pwn-chest"><small>${esc(t("pkw_chest"))} &rarr;</small>${chips}</div>`;
  }
  // The tap pop-over of a box: name, full amount, what a chest holds.
  function pkbBoxPopHtml(x) {
    const k = pkbChestKind(x.name), label = materialDisplayName(x.name) || x.name;
    const full = pkbIsMin(x.name) ? `${pkbMinTxt(x.n)} (${fmtNum(x.n)} min)` : `&times;${esc(fmtNum(Math.round(x.n * 1000) / 1000))}`;
    let more = "";
    if (k === "known") {
      const g = chestGives(x.name), ks = Object.keys(g).filter((m) => Number(g[m]) > 0);
      const each = ks.map((m) => `${esc(fmtNum(Number(g[m])))} ${esc(materialDisplayName(itemShortName(m)))}`).join(" + ");
      const all = ks.map((m) => `${esc(fmtNum(Math.round(x.n * Number(g[m]))))} ${esc(materialDisplayName(itemShortName(m)))}`).join(" · ");
      more = `<small>${esc(t("pkw_pop_each"))} <b>${each}</b></small><small class="g">= ${all}</small>`;
    } else if (k === "random") {
      const od = chestOddsOf(x.name);
      const avg = od ? `${chanceAvgNum(chestOddsAvg(od.rows) * x.n)} ${esc(materialDisplayName(itemShortName(od.item)))}` : chanceAvgParts(x.name, x.n).map(esc).join(" · ");
      more = (avg ? `<small>${esc(t("pkw_pop_avg"))} &asymp; <b>${avg}</b></small>` : "") + `<small>${esc(t("pkw_pop_closed"))}</small>`;
    } else if (k === "choice") {
      const o = pkbChoiceOutcomes(x.name);
      if (o.length) more = `<small>${esc(t("pkw_pop_choice"))} ${o.map((y) => `${esc(fmtNum(Math.round(x.n * y.per * 100) / 100))} ${esc(materialDisplayName(itemShortName(y.name)))}`).join(" / ")}</small>`;
    }
    if (x.pick > 0) { const v = x.n * x.pick; more += `<small class="g">${esc(t("pkw_pop_picked").replace("{n}", x.pick))} <b>${pkbIsMin(x.name) ? esc(pkbMinTxt(v)) : `&times;${esc(fmtNum(Math.round(v * 1000) / 1000))}`}</b></small>`; }
    return `<b class="pwn-pn">${esc(label)}${k === "random" ? ` <span class="pwn-rt in">${esc(t("pkd_random"))}</span>` : ""}</b><b class="pwn-pa">${full}</b>${more}`;
  }
  // Pick packs (Wishful, Mix & Match …): each box knows the pack's pick count, so its
  // pop-over can say what picking that item every time gives (step 165).
  function pkbPickMark(items, lk) { return lk.pickCols > 0 ? items.map((x) => ({ ...x, pick: lk.pickCols })) : items; }
  function pkbBoxPop(btn) {
    const box = btn.closest(".pkd");
    if (!box) return;
    let pop = box.querySelector(".pwn-pop");
    const same = pop && !pop.hidden && pop.dataset.for === btn.dataset.pkwbx;
    box.querySelectorAll(".pwn-bx.on").forEach((b) => b.classList.remove("on"));
    if (same) { pop.hidden = true; popForget(pop); return; }
    const x = PKB_WITEMS[Number(btn.dataset.pkwbx)];
    if (!x) return;
    if (!pop) { pop = document.createElement("div"); pop.className = "pwn-pop"; pop.setAttribute("role", "tooltip"); box.appendChild(pop); }
    pop.dataset.for = btn.dataset.pkwbx;
    pop.innerHTML = pkbBoxPopHtml(x);
    pop.hidden = false;
    btn.classList.add("on");
    placePop(pop, btn, { away: () => { pop.hidden = true; btn.classList.remove("on"); } });
  }
  function pkbBoxPopClose(root) {
    const pop = (root || listEl).querySelector(".pwn-pop");
    if (pop && !pop.hidden) { pop.hidden = true; popForget(pop); }
    (root || listEl).querySelectorAll(".pwn-bx.on").forEach((b) => b.classList.remove("on"));
  }
  // One chip of the step row.
  const pkbWChip = (val, main, sub, cls, on) => `<button type="button" class="pwn-ch${cls ? " " + cls : ""}${on ? " on" : ""}" data-pkwstep="${esc(String(val))}" aria-pressed="${on ? "true" : "false"}"><b>${main}</b>${sub ? `<small>${sub}</small>` : ""}</button>`;
  // How often, in the window's words: Weekly / Daily / Every 4 weeks …
  function pkbOften(tb, lk) {
    const r = lk.reset;
    if (lk.wheel) return t("pkw_with_wheel");
    if (r === 7) return t("pkw_weekly");
    if (r === 1) return t("pkw_daily");
    return pkbFacts(tb, lk).back;
  }
  // The line over the title: how often · what kind of pack.
  function pkbWinSub(tb, lk, u, nOpt) {
    const st = packStackInfo(lk.reset), trig = packTriggerOf(lk), parts = [];
    if (u.ev) return `&#128279; ${esc(u.evName)} &middot; ${esc(t("pkb_ev_packs").replace("{n}", nOpt))}`;
    if (u.evName && !u.opt && (u.evList.length || lk.dateWith)) return `&#128279; ${esc(u.evName)}${lk.sequential && pkbRowsOf(tb, lk).length > 1 && !trig ? ` &middot; ${esc(t("pkw_in_steps"))}` : ""}`;
    if (trig) return esc(t("pkw_triggered"));
    if (st) parts.push(esc(st.days === 7 ? t("pkw_weekly_card") : pkbOften(tb, lk)), esc(t("pkw_stacks")));
    else {
      parts.push(esc(pkbOften(tb, lk)));
      if (nOpt > 1) parts.push(esc(nOpt === 2 ? t("pkd_sides") : t("pkd_options").replace("{n}", nOpt)));
      else if (lk.wheel) parts.push(esc(t("pkw_each_a_day")));
      else if (lk.choice) parts.push(esc(lk.reset === 1 ? t("pkw_one_a_day") : t("pkd_one_of")));
      else if (lk.pickCols > 0) parts.push(esc(t("pkw_pick_step").replace("{n}", lk.pickCols)));
      else if (lk.sequential && pkbRowsOf(tb, lk).length > 1) parts.push(esc(t("pkw_in_steps")));
    }
    return parts.filter(Boolean).join(" · ");
  }
  // The pill under the title: ends in 2d / resets in 5d / next Wed Dec 2 …
  function pkbWinWhen(tb, lk) {
    const r = lk.reset, st = packStackInfo(r), trig = packTriggerOf(lk), DAY = 86400000, num = typeof r === "number" && r > 0;
    const vh = vipPackHeroOf(tb.id);
    if (vh && vipHeroMaxed(vh)) return esc(t("pkd_hero_maxed").replace("{hero}", dataName(vh)));
    if (lk.firstBuy) return vipFirstBuyDone() ? esc(t("pkd_first_done")) : `<span class="on">&#9679; ${esc(t("pkb_on_now"))}</span>`;
    if (trig) return esc(t("pkw_lasts_after").replace("{d}", pkbDur(trig.days)));
    if (st) return esc(t("pkw_sale_daily"));
    if (r === "unlimited") return `<span class="on">&#9679; ${esc(t("pkb_on_now"))}</span>`;
    if (r === 1) { const h = Math.max(1, Math.ceil((DAY - (Date.now() % DAY)) / 3600000)); return esc(t("pkw_new_deals").replace("{h}", h)); }
    if (!num) return "";
    const win = Math.round(Number(lk.window) || 0), once = r >= PACK_ONE_TIME_DAYS;
    const offs = packResetOffsets(r, lk.resetDay, 800, lk.window);
    if (offs[0] === 0) {
      let end = null;
      if (r === 30) end = new Date(Date.UTC(pkbToday.getUTCFullYear(), pkbToday.getUTCMonth() + 1, 0));
      else { const s0 = packCurrentCycleStart(r, lk.resetDay); if (s0) end = new Date(s0.getTime() + ((win > 0 ? Math.min(win, r) : r) - 1) * DAY); }
      if (!end) return `<span class="on">&#9679; ${esc(t("pkb_on_now"))}</span>`;
      const left = Math.round((end - pkbToday) / DAY) + 1, whole = !(win > 0 && win < r) && !once;
      if (left <= 1) return esc(t(whole ? "pkw_resets_tom" : "pkw_ends_today"));
      return esc(t(whole ? "pkw_resets_in" : "pkw_ends_in").replace("{d}", `${left}d`));
    }
    const nx = offs.find((o) => o > 0);
    if (nx == null) return "";
    let s1 = t("pkd_next").replace("{d}", `${pkbWd(new Date(pkbToday.getTime() + nx * DAY))} ${pkbFmtD(nx)}`);
    const g = packIsNewGen(lk) ? purNextNewGen() : null;
    if (g && g.gen && g.days === nx) s1 += ` · Gen ${g.gen}`;
    return esc(s1);
  }
  // The window's pack: what's shown and its numbers (shared by the window and Σ).
  const pkbWinTableId = () => { const m = PKB_INFO ? pkbWinModel(PKB_INFO) : null; return m && m.tb ? String(m.tb.id) : null; };
  function pkbWinModel(key) {
    const u = pkbWinUnit(key);
    if (!u) return null;
    const oi = Math.min(Math.max(0, u.ev ? (PKB_W.ev != null ? PKB_W.ev : u.start) : PKB_W.opt || 0), u.tbs.length - 1);
    const tb = u.tbs[oi], lk = packLinkFor(tb.id), rows = pkbRowsOf(tb, lk), st = packStackInfo(lk.reset), trig = packTriggerOf(lk);
    const k = lk.choice ? pkbBuyAll(tb, lk, rows) : -1;
    const stepRows = k >= 0 ? rows.filter((x) => x.ri !== k) : rows;
    const daily = st && lk.daily && Array.isArray(lk.daily.cols) && lk.daily.cols.length ? lk.daily : null;
    const seq = !trig && (lk.sequential || u.opt || lk.pickCols > 0) && !u.free;
    return { u, oi, tb, lk, rows, st, trig, k, stepRows, daily, seq, one: !st && stepRows.length === 1 && k < 0, title: u.ev ? u.evName : u.opt ? u.title : u.evName && (u.evList.length || lk.dateWith) ? packEventShort(tb.title, u.evNames) || tb.title : tb.title, nOpt: u.opt || u.ev ? u.tbs.length : 1 };
  }
  const pkbPriceOf = (m, x) => pkbLocal(m.tb, m.lk, x.ri);
  // Option tabs: equal segments for 3 or fewer short names, else a chip row.
  function pkbOptTabs(m) {
    const u = m.u;
    if (!u.opt) return "";
    const names = u.tbs.map((x) => u.short(x) || x.title), seg = names.length <= 3 && !u.free && names.every((n) => n.length <= 12);
    return `<div class="${seg ? "pwn-seg" : "pwn-tabs"}" role="group">${names.map((n, i) => `<button type="button" class="pwn-tab${i === m.oi ? " on" : ""}" data-pkwopt="${i}" aria-pressed="${i === m.oi ? "true" : "false"}">${esc(n)}</button>`).join("")}</div>`;
  }
  function pkbWinHtml(key) {
    const m = pkbWinModel(key);
    if (!m) return "";
    PKB_WITEMS = [];
    const { u, tb, lk, rows, st, trig, k, stepRows, daily, seq, one } = m;
    if (IS_OWNER && PKB_W.edit) return pkbOEWinHtml(m);
    // opens on "Σ All"; Daily Deals on Buy all; one-price packs on their price
    const ed = !IS_OWNER && !!PKB_W.edit;
    let step = PKB_W.step;
    // "Your offer" packs (step 162): open on the price this person's game offers.
    const offW = !st && !ed && stepRows.length > 1 && packIsOneOffer(tb.id) ? stepRows.findIndex((x) => x.ri === packOfferRow(tb)) : -1;
    if (offW >= 0 && (step === "all" || step === "buyall")) step = offW;
    if (ed && (step === "all" || step === "buyall")) step = 0;
    if (step === "all" && !st && (one || k >= 0)) step = k >= 0 ? "buyall" : 0;
    if (step === "buyall" && k < 0) step = "all";
    if (step !== "buyall" && step !== "all" && !(Number(step) >= 0 && Number(step) < stepRows.length)) step = one ? 0 : "all";
    if (step === "all" && st && !daily) step = 0;
    const tabs = pkbOptTabs(m);
    let body = "";
    if (u.ev) body += `<div class="pwn-evt" role="tablist">${u.tbs.map((x, i) => `<button type="button" role="tab" class="pwn-evb${i === m.oi ? " on" : ""}" data-pkwev="${i}" aria-selected="${i === m.oi ? "true" : "false"}"><span class="pwn-evi">${pkbIcon(x, packLinkFor(x.id)) || "&#127873;"}</span><span class="pwn-evn">${esc(u.short(x) || x.title)}</span></button>`).join("")}</div>`;
    if (trig) body += pkbTrigLine(tb, lk, trig, rows);
    // option chips above the prices for pick-one sets (Benefit Card) and 2-side sets
    const tabsFirst = u.opt && (u.free || u.tbs.length === 2);
    if (tabsFirst) body += tabs;
    // the step / price row: "Σ All" first (every step added up, shown right
    // here in the same boxes), then the steps / prices
    const sumAll = stepRows.reduce((a, x) => a + pkbPriceOf(m, x), 0);
    const dd = st && daily ? Math.round(daily.days || st.days) || st.days : 0;
    const isAll = step === "all";
    if (st && rows.length) {
      const p0 = pkbPriceOf(m, rows[0]);
      body += `<div class="pwn-chs" role="group">${daily && !ed ? pkbWChip("all", `&Sigma; ${esc(t("pkw_n_days").replace("{n}", dd))}`, esc(pkbBare(p0)), "sum wide", isAll) + pkbWChip(0, esc(t("pkw_day_by_day")), esc(t("pkw_one_card")), "wide", !isAll) : pkbWChip(0, `${esc(t("pkw_one_card"))} &middot; ${esc(pkbBare(p0))}`, "", "full", true)}</div>`;
    }
    if (!st && rows.length) {
      let chips = "";
      if (one) chips = pkbWChip(0, `${esc(t("pkw_one_price"))} &middot; ${esc(pkbBare(pkbPriceOf(m, stepRows[0])))}`, "", "full", true);
      else {
        if (k < 0 && !ed && offW < 0) chips += pkbWChip("all", `&Sigma; ${esc(t("pkw_all"))}`, sumAll > 0 ? esc(pkbBare(sumAll)) : esc(t("pkb_free")), "sum", isAll);
        chips += stepRows.map((x, i) => {
          const c = pkbWStepChip(x, i);
          if (offW < 0) return c;
          return i === offW ? c.replace('class="pwn-ch', 'class="pwn-ch offer').replace("</button>", `<em class="pwn-offt">${esc(t("pkoff_your"))}</em></button>`) : c.replace('class="pwn-ch', 'class="pwn-ch dim');
        }).join("");
        function pkbWStepChip(x, i) {
          const p = pkbPriceOf(m, x), raw = parseNum(String(x.r.cells[lk.priceCol || 0]));
          if (seq) return pkbWChip(i, esc(t("pkd_step").replace("{n}", i + 1)), p > 0 ? pkbBare(p) : esc(t("pkb_free")), "", step === i);
          const vip = vipRowLevel(tb.id, x.ri);
          if (vip) return pkbWChip(i, esc(`VIP ${vip}`), p > 0 ? esc(pkbBare(p)) : esc(t("pkb_free")), "", step === i);
          const sub = trig && trig.levels[x.ri] ? esc(`Lv ${trig.levels[x.ri]}`) : "";
          return pkbWChip(i, p > 0 ? esc(pkbBare(p)) : esc(t("pkb_free")), sub, u.free ? "wide" : "", step === i);
        }
        if (k >= 0 && !ed) chips += pkbWChip("buyall", esc(t("pkw_buy_all")), esc(pkbBare(pkbLocal(tb, lk, k))), "gold", step === "buyall");
      }
      body += `<div class="pwn-chs" role="group">${chips}</div>`;
      if (offW >= 0) { const po = pkbPriceOf(m, stepRows[offW]); body += `<div class="pwn-offl"><span>${esc(t("pkoff_game_offers"))}</span><button type="button" class="pwn-offb" data-pkwoffer="${esc(String(tb.id))}" aria-haspopup="true">${esc(po > 0 ? pkbBare(po) : t("pkb_free"))} &#9662;</button></div><div class="pwn-offn">&#9432; ${esc(t("pkoff_each"))}</div>`; }
    }
    if (u.opt && !tabsFirst) body += tabs;
    if (k >= 0) {
      const own = pkbLocal(tb, lk, k), pct = sumAll > 0 ? Math.round((1 - own / sumAll) * 100) : 0;
      body += `<div class="pwn-save"><span>${esc(t("pkw_n_prices").replace("{n}", stepRows.length))} = <s>${esc(pkbBare(sumAll))}</s></span><span>${esc(t("pkw_buy_all"))} = <b>${esc(pkbBare(own))}${pct > 0 ? ` &middot; ${esc(t("pkw_save_pct").replace("{p}", pct))}` : ""}</b></span></div>`;
    }
    // the items (visitors' edit mode: each box of the step shown can be typed in)
    PKB_EDIT = ed ? { tb, lk, ri: st && rows.length ? rows[0].ri : (stepRows[step] || {}).ri } : null;
    // a visitor's own amounts in the view shown: those items' boxes turn gold (step 158)
    PKB_CHG = new Set();
    const ownN = !ed ? packOwnCount(tb.id) : 0;
    if (ownN) {
      const mine = packMyEdits()[String(tb.id)] || {}, eff = packEffectiveCols(tb);
      const vr = new Set((st && rows.length ? [rows[0]] : step === "all" ? stepRows : step === "buyall" ? rows.filter((y) => y.ri === k) : [stepRows[step]]).filter(Boolean).map((y) => y.ri));
      Object.keys(mine).forEach((key2) => { const [ri, ci] = key2.split(",").map(Number); if (vr.has(ri)) PKB_CHG.add(eff[ci] || String(tb.columns[ci] || "").trim()); });
    }
    let priceLab = "", price = 0, note = "";
    const pickN = lk.pickCols > 0 ? lk.pickCols : lk.colOptions ? 1 : 0;
    if (st && rows.length) {
      const r0 = rows[0];
      if (daily) {
        const now0 = tb.columns.map((_, ci) => ci).filter((ci) => !daily.cols.includes(ci));
        const nowI = pkbItemsOf(tb, lk, r0.ri, now0), dayI = pkbItemsOf(tb, lk, r0.ri, daily.cols), tot = nowI.map((x) => ({ ...x }));
        dayI.forEach((x) => pkbAddItem(tot, x.name, x.n * dd));
        if (isAll) body += `<div class="pwn-lab">${esc(t("pkw_total_days").replace("{n}", dd))}</div>${pkbBoxes5(tot)}`;
        else body += `<div class="pwn-lab">${esc(t("pkw_buy_now"))}</div>${pkbBoxes5(nowI)}<div class="pwn-lab">${esc(t("pkw_every_day").replace("{n}", dd))} &middot; ${esc(t("pkw_per_day"))}</div>${pkbBoxes5(dayI)}`;
      } else {
        const sg = pkbSplitGems(pkbItemsOf(tb, lk, r0.ri));
        body += pkbGemStrip(sg.gems) + pkbBoxes5(sg.items) + pkbChestLine(sg.items);
      }
      { const cap = Number(lk.stackCap) > 0 ? Math.round(Number(lk.stackCap)) : st.cap; note = t("pkw_stack_note").replace("{d}", pkbDays(st.days)).replace("{cap}", pkbDays(cap)).replace("{n}", Math.ceil(cap / st.days)); priceLab = t("pkw_per_card").replace("{d}", pkbDays(cap)); }
      price = pkbPriceOf(m, r0);
    } else if (rows.length && isAll) {
      const n = stepRows.length, sg = pkbSplitGems(pkbSumRows(tb, lk, stepRows));
      body += pkbGemStrip(sg.gems);
      if (pickN) {
        body += `<div class="pwn-lab b"><b>${esc(t("pkw_pick_each_over").replace("{n}", pickN).replace("{m}", n))}</b></div>${pkbBoxes5(pkbPickMark(sg.items, lk))}<div class="pwn-note gold">${esc(t("pkw_you_get_game").replace("{n}", pickN))}</div>`;
      } else body += pkbBoxes5(sg.items) + pkbChestLine(sg.items);
      price = sumAll;
      priceLab = seq ? t("pkd_tot_all").replace("{n}", n) : n === 2 ? t("pkw_both_prices") : t("pkw_all_prices").replace("{n}", n);
      note = u.free ? t("pkw_t_note_both") : t("pkw_t_note");
    } else if (rows.length) {
      const x = step === "buyall" ? rows.find((y) => y.ri === k) : stepRows[step];
      const sg = pkbSplitGems(pkbItemsOf(tb, lk, x.ri));
      body += pkbGemStrip(sg.gems);
      if (k >= 0) body += `<div class="pwn-lab">${esc(t("pkw_gives").replace("{p}", pkbBare(pkbPriceOf(m, x))))}</div>`;
      if (pickN) {
        body += `<div class="pwn-lab b"><b>${esc(t("pkw_pick_of").replace("{n}", pickN).replace("{m}", sg.items.length))}</b> <small>${esc(t("pkw_step_amounts").replace("{n}", step + 1))}</small></div>`;
        body += pkbBoxes5(pkbPickMark(sg.items, lk));
      } else body += pkbBoxes5(sg.items) + pkbChestLine(sg.items);
      price = pkbPriceOf(m, x);
      if (k >= 0) { priceLab = t("pkw_shown_price"); note = t("pkw_daily_note"); }
      else if (one) priceLab = lk.reset === "once" || (typeof lk.reset === "number" && lk.reset >= PACK_ONE_TIME_DAYS) || packIsNewGen(lk) ? t("pkw_one_step_once") : t("pkw_one_price");
      else if (vipRowLevel(tb.id, x.ri)) priceLab = `VIP ${vipRowLevel(tb.id, x.ri)}`;
      else if (trig && trig.levels[x.ri]) priceLab = t("pkw_lv_price").replace("{n}", trig.levels[x.ri]);
      else if (u.free) priceLab = `${u.short(tb) || tb.title} · ${pkbBare(price)}`;
      else if (seq) priceLab = t("pkw_step_price").replace("{n}", step + 1);
      else priceLab = t("pkw_price");
      if (u.free) note = t("pkw_free_note");
      else if (lk.sequential && !u.opt && !lk.pickCols && !trig && stepRows.length > 1) note = t("pkw_seq_note").replace("{o}", pkbOften(tb, lk).toLowerCase());
    }
    // Visitors' edit mode: the step's Max (how many times it can be bought), on rows that have one.
    if (ed && PKB_EDIT && PKB_EDIT.ri != null) {
      const base = Number(((packLinkRaw(tb.id).l || {}).rowMax || {})[PKB_EDIT.ri]) || 0;
      if (base > 0) {
        const cur = Number((lk.rowMax || {})[PKB_EDIT.ri]) || base;
        body += `<label class="pwn-mx"><span>${esc(t("pkw_max_buy"))}</span><input inputmode="numeric" class="keep-w" data-pkwmax="${PKB_EDIT.ri}" value="${esc(String(cur))}" aria-label="${esc(t("pkw_max_buy"))}" /></label>`;
      }
    }
    if (note) body += `<div class="pwn-note">${esc(note)}</div>`;
    // One-price packs with options (Craftsman's Treasure): the other options' items, small (tap = that tab).
    if (u.opt && one && !u.free && !ed && u.tbs.length > 1 && u.tbs.length <= 4) {
      const oth = u.tbs.map((x, i) => [x, i]).filter(([, i]) => i !== m.oi).map(([x, i]) => {
        const lx = packLinkFor(x.id), rx = pkbRowsOf(x, lx)[0];
        if (!rx) return "";
        const sg2 = pkbSplitGems(pkbItemsOf(x, lx, rx.ri)), bx = [];
        if (sg2.gems > 0) bx.push(pklBox("Gems", sg2.gems, " gm"));
        sg2.items.slice(0, sg2.gems > 0 ? 3 : 4).forEach((y) => bx.push(pklBox(y.name, y.n, "")));
        return `<button type="button" class="pwn-oth" data-pkwopt="${i}"><b>${esc(u.short(x) || x.title)}</b><span class="pkl-bxs">${bx.join("")}</span></button>`;
      }).join("");
      if (oth) body += `<div class="pwn-othh">${esc(t("pkw_other_opts"))}</div><div class="pwn-oths">${oth}</div>`;
    }
    // Lucky Chip Pack: the average hero shards the chips of the step shown bring (step 147).
    if (lk.wheel) {
      const chipsOf = (ri) => (pkbItemsOf(tb, lk, ri).find((y) => y.name === LW_RULES.item) || {}).n || 0;
      const n = st ? 0 : isAll ? stepRows.reduce((a, x) => a + chipsOf(x.ri), 0) : step === "buyall" ? 0 : stepRows[step] ? chipsOf(stepRows[step].ri) : 0;
      if (n > 0) body += lwShardsBoxHtml(n);
    }
    body += pkbTomeNote(tb, lk);
    if (u.evList.length) body += `<div class="pwn-also"><span>&#128279; ${esc(t("pkw_also"))}</span>${u.evList.map((x) => `<button type="button" class="pwn-al" data-pkwgo="${esc(String(x.id))}"><span class="pwn-ali">${pkbIcon(x, packLinkFor(x.id)) || "&#127873;"}</span>${esc(u.short(x) || x.title)} &#8250;</button>`).join("")}</div>`;
    body += pkbNgSheetHtml(tb.id);
    const sw = u.opt ? pkbEvTickHtml(u.tbs, true) : pkbSwitchHtml(tb);
    // the price is on the chip picked (owner, 2 Dec 2026: no second total at the bottom)
    void priceLab; void price;
    const foot = `${ownN ? `<span class="pwn-pr pwn-ownf"><b>&#9998; ${esc(t("pcf_changed").replace("{n}", ownN))}</b><button type="button" class="cg-bpbtn pwn-edrs sm" data-pkwreset>&#8634; ${esc(t("pks_reset"))}</button></span>` : '<span class="pwn-pr"></span>'}${sw}`;
    // Visitors: ✎ opens the pack table to change its amounts on their phone (as before 30 Nov 2026).
    const gear = IS_OWNER ? `<button type="button" class="pwn-hb pwn-set" data-pkwedit aria-label="${esc(t("pkw_edit_pack"))}" title="${esc(t("pkw_edit_pack"))}"><span>&#9998;</span></button><button type="button" class="pwn-hb pwn-set" data-pkbopen="${esc(String(tb.id))}" aria-label="${esc(t("pkw_settings"))}" title="${esc(t("pkw_settings"))}"><span>&#9881;</span></button>` : `<button type="button" class="pwn-hb pwn-set${ed ? " on" : ""}" data-pkwedit aria-pressed="${ed}" aria-label="${esc(t(ed ? "pkv_done" : "pkw_my_amounts"))}" title="${esc(t(ed ? "pkv_done" : "pkw_my_amounts"))}"><span>${ed ? "&#10003;" : "&#9998;"}</span></button>`;
    // Visitors' edit mode (step 159): the hint, then 📷 Scan (this pack) and ↺ Reset (grey when nothing changed).
    const edMine = packOwnCount(tb.id) > 0 || !!((packMyEdits()[String(tb.id)] && Object.keys(packMyEdits()[String(tb.id)]).length) || packMyGifts()[String(tb.id)] || packMyRowMax()[String(tb.id)]);
    const edLine = ed ? `<div class="pwn-edl"><span>${esc(t("pks_edit_hint"))}</span></div><div class="pwn-edb">${visitorCan("packscan") ? `<button type="button" class="cg-bpbtn pwn-edsc" data-pkwscan="${esc(String(tb.id))}">&#128247; ${esc(t("pks_scan"))}</button>` : ""}<button type="button" class="cg-bpbtn pwn-edrs" data-pkwreset ${edMine ? "" : "disabled"}>&#8634; ${esc(t("pks_reset"))}</button></div>` : "";
    const when = pkbWinWhen(tb, lk);
    return `<div class="pkb-ov pkb-dov" data-pkbinfoov><div class="pkd pkwin" role="dialog" aria-modal="true" aria-label="${esc(m.title)}" tabindex="-1">
      <div class="pwn-h"><span class="pwn-t"><small>${pkbWinSub(tb, lk, u, m.nOpt)}</small><b>${esc(m.title)}</b><span class="pwn-pls">${when ? `<span class="pwn-when">&#9201; ${when}</span>` : ""}<span class="pwn-when pwn-cur" title="${esc(t("pkb_prices_in").replace("{cur}", packLocalCode(lk.currency)))}">&#128177; ${esc(packLocalCode(lk.currency))}</span>${ownN ? `<span class="pwn-when pwn-own">&#9998; ${esc(t("pcf_your_amounts"))}</span>` : ""}${!ed && visitorCan("packscan") ? `<button type="button" class="pwn-when pwn-scp" data-pkwscan="${esc(String(tb.id))}" title="${esc(t("pks_scan"))}">&#128247; ${esc(t("pks_scan"))}</button>` : ""}</span></span><span class="pwn-hbs">${gear}${closeXHtml("data-pkbiclose", "pwn-hb pwn-x")}</span></div>
      <div class="pkd-b pwn-b">${edLine}${pkbGiftLine({ ...lk, _id: tb.id, _ed: ed })}${body}</div><div class="pwn-f">${foot}</div></div></div>`;
  }
  // Free gift line under the window's header (owner, 2 Dec 2026).
  function pkbGiftLine(lk) {
    let g = lk && lk.freeGift;
    if (lk && lk._own) g = lk.freeGiftBase;
    else if (lk && lk._ed && lk.freeGiftBase) { const my = packMyGifts()[String(lk._id)] || {}; g = { when: lk.freeGiftBase.when, items: Object.fromEntries(Object.entries(lk.freeGiftBase.items).map(([n, v]) => [n, n in my ? Number(my[n]) || 0 : v])) }; }
    if (!g) return "";
    const items = Object.entries(g.items).map(([n, v]) => {
      const nm = packResourceByName(n) || n, ic = pkbItemIc(nm), lab = materialDisplayName(nm) || nm;
      return `<span class="pwn-gi" title="${esc(lab)}"><span class="pwn-gic">${ic || `<i class="pkd-cn">${esc(lab)}</i>`}</span>${lk._ed ? `<input inputmode="decimal" class="keep-w" data-pkwgift="${esc(n)}" value="${esc(String(v))}" aria-label="${esc(lab)}" />` : `<b>${esc(pkbAmt(nm, Number(v)))}</b>`}</span>`;
    }).join("");
    return `<div class="pwn-gift"><b class="pwn-gh">&#127873; ${esc(t("pkw_gift"))}</b>${items}</div>`;
  }

  // ---- Owner edit mode in the pack window (owner, 2 Dec 2026): the same window, every
  // step of the table (also an empty one), price / Gems / Max / items typed in place,
  // items changed by their picture, + Item, + Step, 🗑 a step, ⇅ drag the items; one
  // Save bar (Undo puts back the table and its settings as they were).
  let PKB_OE = null; // { id, snap: { columns, rows, link }, dirty, dels: [row], row, arr }
  // A new item column before Gems in the owner's edit mode (the link's column numbers follow);
  // returns its place. Used by "+" and by Scan's "Add <item> to this pack?" (step 164).
  function pkbOEAddColumn(tb, n) {
    const pc = (PACK_LINKS[PKB_OE.id] || {}).priceCol || 0;
    let at = tb.columns.length;
    const g = tb.columns.findIndex((c, ci) => ci !== pc && /gem/i.test(String(c || "")));
    if (g > pc) at = g; // before Gems
    tb.columns.splice(at, 0, n);
    tb.rows.forEach((rw) => { while (rw.cells.length < tb.columns.length - 1) rw.cells.push(""); rw.cells.splice(at, 0, ""); });
    const l0 = pkbOELink(), remap = (x) => (x >= at ? x + 1 : x);
    if (typeof l0.priceCol === "number") l0.priceCol = remap(l0.priceCol);
    const cols = {}; Object.entries(l0.cols || {}).forEach(([k2, v]) => { cols[remap(Number(k2))] = v; }); l0.cols = cols;
    if (l0.daily && Array.isArray(l0.daily.cols)) l0.daily.cols = l0.daily.cols.map(remap);
    return at;
  }
  function pkbOEStart(tb) {
    const id = String(tb.id);
    if (PKB_OE && PKB_OE.id === id) return PKB_OE;
    PKB_OE = { id, snap: { title: String(tb.title || ""), columns: tb.columns.slice(), rows: JSON.parse(JSON.stringify(tb.rows)), link: PACK_LINKS[id] ? JSON.parse(JSON.stringify(PACK_LINKS[id])) : null }, dirty: false, dels: [], row: 0, arr: false };
    return PKB_OE;
  }
  const pkbOETable = () => {
    if (!PKB_OE) return null;
    // a new table that got its real id meanwhile (its first save)
    if (PKB_RENAMED[PKB_OE.id]) PKB_OE.id = String(PKB_RENAMED[PKB_OE.id]);
    return tables.find((x) => String(x.id) === PKB_OE.id) || null;
  };
  function pkbOEUndo() {
    const o = PKB_OE, tb = pkbOETable();
    if (!o || !tb) return;
    if (o.snap.title != null) tb.title = o.snap.title;
    tb.columns = o.snap.columns.slice();
    tb.rows = JSON.parse(JSON.stringify(o.snap.rows));
    if (o.snap.link) PACK_LINKS[o.id] = JSON.parse(JSON.stringify(o.snap.link)); else delete PACK_LINKS[o.id];
    o.dirty = false; o.dels = []; o.struct = false; o.ops = []; o.wk = null; o.wkN = 0; o.newN = 0;
    o.row = Math.min(o.row, tb.rows.length - 1);
  }
  async function pkbOESave() {
    const o = PKB_OE, tb = pkbOETable();
    if (!o || !tb) return;
    const title = String(tb.title || "").trim() || "Table name here";
    let relist = title !== String(o.snap.title ?? "").trim();
    try {
      if (tb._creating) await tb._creating;
      pkbOETable();
      if (String(tb.id).startsWith("new-")) {
        // a new table (+ Add table): its first save creates it, with the typed name
        const [saved] = await sb(`pack_tables`, { method: "POST", body: JSON.stringify({ user_id: USER_ID, title, columns: tb.columns, rows: tb.rows, sort_order: tb.sort_order || 0, scale_enabled: tb.scale_enabled !== false, updated_at: new Date().toISOString() }) });
        const was = String(tb.id), nid = String(saved.id);
        tb.id = saved.id;
        pkbRenamed(was, nid);
        if (PACK_LINKS[was]) { PACK_LINKS[nid] = PACK_LINKS[was]; delete PACK_LINKS[was]; }
        o.id = nid; relist = true;
        if (PKB_INFO === "t:" + was) { PKB_INFO = "t:" + nid; if (history.state && history.state.pkbi === "t:" + was) history.replaceState({ ...history.state, pkbi: PKB_INFO }, "", location.pathname + location.search); }
      } else {
        await sb(`pack_tables?id=eq.${tb.id}`, { method: "PATCH", body: JSON.stringify({ title, columns: tb.columns, rows: tb.rows, updated_at: new Date().toISOString() }) });
      }
    } catch (e) { toast(t("pkw_save_fail"), true); return; }
    tb.title = title;
    // the owner's purchases of a deleted step move up with the steps after it; a new step moves the later ones down
    const ops = (o.ops || []).length ? o.ops : o.dels.map((ri) => ({ k: "del", ri }));
    if (ops.length) {
      const pl = (PACK_PURCHASES && PACK_PURCHASES.list) || [], seqL = !!(PACK_LINKS[o.id] || {}).sequential;
      // a "Your offer" pick keeps its price
      const myOff = packOfferPicked(o.id);
      if (myOff != null) { let r = myOff; ops.forEach((op) => { if (r == null) return; if (op.k === "ins") { if (r >= op.ri) r++; } else if (r === op.ri) r = null; else if (r > op.ri) r--; }); if (r !== myOff) packOfferSet(o.id, r); }
      ops.forEach(({ k: kind, ri }) => {
        if (kind === "ins") { pl.forEach((p0) => { if (String(p0.table) !== o.id) return; ["row", "from", "extraFrom"].forEach((k2) => { const v = Number(p0[k2]); if (p0[k2] != null && Number.isInteger(v) && v >= ri) p0[k2] = v + 1; }); }); return; }
        for (let j = pl.length - 1; j >= 0; j--) {
          const p0 = pl[j];
          if (String(p0.table) !== o.id) continue;
          if (Number(p0.row) === ri && !p0.choice) { if (seqL && ri > 0 && !(Number(p0.from) >= ri)) p0.row = ri - 1; else { pl.splice(j, 1); continue; } }
          ["row", "from", "extraFrom"].forEach((k2) => { const v = Number(p0[k2]); if (p0[k2] != null && Number.isInteger(v) && v > ri) p0[k2] = v - 1; });
        }
      });
      saveCalcState("pack_purchases", PACK_PURCHASES);
    }
    await savePackLinks();
    PACK_TABLES_CACHE = PACK_TABLES_STASH = null;
    PACK_PLAN_CACHE.clear();
    o.snap = { title: String(tb.title || ""), columns: tb.columns.slice(), rows: JSON.parse(JSON.stringify(tb.rows)), link: PACK_LINKS[o.id] ? JSON.parse(JSON.stringify(PACK_LINKS[o.id])) : null };
    o.dirty = false; o.dels = []; o.struct = false; o.ops = []; o.wk = null; o.wkN = 0; o.newN = 0;
    toast(t("pkv_gift_saved"));
    pkbScanBack("saved");
    return relist;
  }
  const pkbOELink = () => { const id = PKB_OE.id; PACK_LINKS[id] = PACK_LINKS[id] || { pages: [], priceCol: 0, cols: {} }; return PACK_LINKS[id]; };
  // Column ci moves to place cj (cells and the link's column settings follow it).
  function pkbOEMoveCol(tb, ci, cj) {
    if (ci === cj) return;
    const mv = (arr) => { const [x] = arr.splice(ci, 1); arr.splice(cj, 0, x); };
    mv(tb.columns);
    tb.rows.forEach((r) => { while (r.cells.length < tb.columns.length) r.cells.push(""); mv(r.cells); });
    const l0 = pkbOELink();
    const remap = (n) => (n === ci ? cj : ci < cj && n > ci && n <= cj ? n - 1 : cj < ci && n >= cj && n < ci ? n + 1 : n);
    if (typeof l0.priceCol === "number") l0.priceCol = remap(l0.priceCol);
    const cols = {}; Object.entries(l0.cols || {}).forEach(([k2, v]) => { cols[remap(Number(k2))] = v; }); l0.cols = cols;
    if (l0.daily && Array.isArray(l0.daily.cols)) l0.daily.cols = l0.daily.cols.map(remap);
  }
  function pkbOERemoveCol(tb, ci) {
    tb.columns.splice(ci, 1);
    tb.rows.forEach((r) => r.cells.splice(ci, 1));
    const l0 = pkbOELink();
    if (l0.priceCol > ci) l0.priceCol--;
    const cols = {}; Object.entries(l0.cols || {}).forEach(([k2, v]) => { const n = Number(k2); if (n < ci) cols[n] = v; else if (n > ci) cols[n - 1] = v; }); l0.cols = cols;
    if (l0.daily && Array.isArray(l0.daily.cols)) l0.daily.cols = l0.daily.cols.filter((n) => n !== ci).map((n) => (n > ci ? n - 1 : n));
  }
  function pkbOEDelRow(tb, ri) {
    tb.rows.splice(ri, 1);
    const l0 = pkbOELink();
    const shift = (o2) => { const n = {}; Object.keys(o2 || {}).forEach((k2) => { const r = Number(k2); if (!Number.isInteger(r)) { n[k2] = o2[k2]; return; } if (r < ri) n[r] = o2[k2]; else if (r > ri) n[r - 1] = o2[k2]; }); return n; };
    if (l0.rowMax) l0.rowMax = shift(l0.rowMax);
    if (Array.isArray(l0.vipRows)) l0.vipRows.splice(ri, 1);
    if (l0.trigger && Array.isArray(l0.trigger.levels)) l0.trigger.levels.splice(ri, 1);
    PKB_OE.dels.push(ri);
    (PKB_OE.ops = PKB_OE.ops || []).push({ k: "del", ri });
  }
  // A new step at place ri (the steps after it move down one; their link settings follow).
  function pkbOEInsRow(tb, ri, row) {
    tb.rows.splice(ri, 0, row);
    const l0 = pkbOELink();
    const shift = (o2) => { const n = {}; Object.keys(o2 || {}).forEach((k2) => { const r = Number(k2); if (!Number.isInteger(r)) { n[k2] = o2[k2]; return; } n[r >= ri ? r + 1 : r] = o2[k2]; }); return n; };
    if (l0.rowMax) l0.rowMax = shift(l0.rowMax);
    if (Array.isArray(l0.vipRows) && l0.vipRows.length >= ri) l0.vipRows.splice(ri, 0, null);
    if (l0.trigger && Array.isArray(l0.trigger.levels) && l0.trigger.levels.length >= ri) l0.trigger.levels.splice(ri, 0, null);
    (PKB_OE.ops = PKB_OE.ops || []).push({ k: "ins", ri });
  }
  // The game's price ladder (owner, 3 Dec 2026): $4.99 ×1, $9.99 ×2, $19.99 ×4, $49.99 ×10, $99.99 ×20.
  const PKB_LADDER = PK_GAME_LADDER;
  // A USD game price in a table's own currency.
  function pkbUsdIn(usd, cur) {
    const c = cur || "USD";
    if (c === "USD") return usd;
    const own = myStorePrice(usd, c); if (own !== null) return own;
    const slot = currencySlotPrice(usd, c); if (slot !== null) return slot;
    const r = currencyRates();
    return r.USD > 0 && r[c] > 0 ? Math.round((usd / r.USD) * r[c] * 100) / 100 : null;
  }
  // "+ Step" (owner, 3 Dec 2026, mock-up A): tick game prices; new steps filled from the ladder.
  function pkbOEAddSheet(tb) {
    const o = PKB_OE, lk = PACK_LINKS[o.id] || {}, cur = lk.currency || "USD", pc = lk.priceCol || 0;
    const num = (v) => { const n = parseFloat(String(v ?? "").replace(/[^0-9.]/g, "")); return Number.isFinite(n) ? n : 0; };
    const ladder = PKB_LADDER.map(([usd, f], li) => ({ usd, f, li, v: pkbUsdIn(usd, cur) })).filter((x) => x.v > 0);
    const near = (a, p) => Math.abs(a - p) <= Math.max(0.011, a * 0.015);
    const at = (p) => ladder.find((x) => near(x.v, p));
    // every price of the Packs page's Prices list (step 189); ladder prices keep their factor
    const pts = pkPricePointsUsd().map((usd, k) => { const l = ladder.find((x) => Math.abs(x.usd - usd) < 0.005); return { usd, k, v: pkbUsdIn(usd, cur), l: l || null }; }).filter((x) => x.v > 0);
    const have = tb.rows.map((r, ri) => ({ ri, p: num((r.cells || [])[pc]) })).filter((x) => x.p > 0);
    const used = new Set(pts.filter((x) => have.some((h) => near(x.v, h.p))).map((x) => x.k));
    const refs = have.map((x) => ({ ...x, l: at(x.p) })).filter((x) => x.l);
    const sel = new Set(pts.filter((x) => x.l && !used.has(x.k)).map((x) => x.k));
    // the switch shows while a price is ticked and the pack has a step to work from (step 189)
    const fillApplies = () => have.length > 0 && sel.size > 0;
    let fill = have.length > 0;
    const usdOf = (p) => { const q = pts.find((x) => near(x.v, p)); return q ? q.usd : pts.length ? p * pts[0].usd / pts[0].v : p; };
    const ov = document.createElement("div");
    ov.className = "modal-overlay pkx-ov pkvp-ov pkoe-asov";
    const nearest = (li) => refs.slice().sort((a, b) => Math.abs(a.l.li - li) - Math.abs(b.l.li - li) || b.l.li - a.l.li)[0];
    const refTxt = () => { const r = refs.slice().sort((a, b) => b.l.li - a.l.li)[0]; return r ? packFmtMoney(packConvert(r.p, cur).n, packConvert(r.p, cur).code, false, true) : ""; };
    const fillSub = () => (refs.length && pts.some((x) => x.l && sel.has(x.k)) ? t("pkoe_as_from").replace("{p}", refTxt()) + " · " : "") + t("pkoe_as_scaled");
    const draw = () => {
      const n = sel.size;
      ov.innerHTML = `<div class="modal-box pkx-sh pkvp-sh" role="dialog" aria-label="${esc(t("pkoe_as_t"))}"><div class="pkx-gr"></div><div class="pkx-h"><span class="pkoe-ash"><b>${esc(t("pkoe_as_t"))}</b><small>${esc(t("pkoe_as_sub"))}</small></span>${closeXHtml("data-pkoeasx", "pkx-x")}</div>
        <div class="pkoe-asb"><div class="mpn-ppl multi">${pts.map((x) => { const on = sel.has(x.k), dis = used.has(x.k), c = packConvert(x.usd, "USD");
          return `<button type="button" class="mpn-pp${on ? " on" : ""}${dis ? " pkoe-asd" : ""}" data-pkoeasp="${x.k}" role="checkbox" aria-checked="${on}" ${dis ? "disabled" : ""}><i class="mpn-tick" aria-hidden="true"></i><span>${esc(packFmtMoney(c.n, c.code, false, true))}${c.code !== "USD" ? ` <small>&middot; $${x.usd.toFixed(2)}</small>` : ""}</span>${dis ? `<em class="pkoe-asa">${esc(t("pkoe_as_already"))}</em>` : ""}</button>`; }).join("")}</div>
        ${fillApplies() ? `<label class="pkoe-asf"><span><b>${esc(t("pkoe_as_fill"))}</b><small>&times;1 &times;2 &times;4 &times;10 &times;20 &middot; ${esc(fillSub())}</small></span><input type="checkbox" class="pkv-sw" data-pkoeasfill ${fill ? "checked" : ""} /></label>` : ""}</div>
        <button type="button" class="btn pkoe-asgo" data-pkoeasgo ${n ? "" : "disabled"}>${esc(n === 1 ? t("pkoe_as_add1") : t("pkoe_as_add").replace("{n}", n))}</button></div>`;
    };
    draw();
    document.body.appendChild(ov);
    const close = () => ov.remove();
    ov.addEventListener("change", (e) => { if (e.target.closest("[data-pkoeasfill]")) fill = e.target.checked; });
    ov.addEventListener("click", (e) => {
      if (e.target === ov || e.target.closest("[data-pkoeasx]")) { close(); return; }
      const b = e.target.closest("[data-pkoeasp]");
      if (b && !b.disabled) { const k = Number(b.dataset.pkoeasp); if (sel.has(k)) sel.delete(k); else sel.add(k); draw(); return; }
      if (!e.target.closest("[data-pkoeasgo]") || !sel.size) return;
      close();
      const add = pts.filter((x) => sel.has(x.k)).sort((a, b) => a.v - b.v);
      const isGem = (ci) => ci !== pc && /gem/i.test(String(tb.columns[ci] || ""));
      o.wk = o.wk || new WeakSet();
      let nW = 0, from = null;
      add.forEach((x) => {
        // place: after the last step with a lower price
        let ri = 0; tb.rows.forEach((r, k) => { const p = num((r.cells || [])[pc]); if (p > 0 && p < x.v) ri = k + 1; });
        const below = tb.rows[Math.max(0, ri - 1)] || tb.rows[0];
        // ladder price: from the nearest ladder step; other prices (step 189): scaled from the
        // step below by the price ratio (none below: the lowest step above); switch off: a copy
        const ref = fill && x.l && refs.length ? nearest(x.l.li) : null;
        let src = null;
        if (fill && !ref) {
          const priced = tb.rows.filter((r) => num((r.cells || [])[pc]) > 0);
          src = priced.filter((r) => num((r.cells || [])[pc]) < x.v).pop() || priced[0] || null;
        }
        const fu = src ? usdOf(num((src.cells || [])[pc])) : 0;
        const cells = tb.columns.map((_, ci) => {
          if (ci === pc) return String(x.v);
          if (src) { const w = pkScaleAmt(num((src.cells || [])[ci]), fu, x.usd, isGem(ci)); return w > 0 ? String(w) : ""; }
          if (!ref) return below ? String((below.cells || [])[ci] ?? "") : "";
          const w = pkLadderAmt(num((tb.rows[ref.ri].cells || [])[ci]), ref.l, x.l, isGem(ci));
          return w > 0 ? String(w) : "";
        });
        const row = { cells, is_total: false };
        pkbOEInsRow(tb, ri, row);
        // the reference row moves down when a step goes before it
        refs.forEach((r) => { if (r.ri >= ri) r.ri++; });
        if (ref) { o.wk.add(row); nW++; from = from || ref; }
        else if (src) { o.wk.add(row); nW++; from = from || { p: num((src.cells || [])[pc]) }; }
      });
      o.wkN = (o.wkN || 0) + nW;
      if (from) o.wkFrom = packFmtMoney(packConvert(from.p, cur).n, packConvert(from.p, cur).code, false, true);
      o.newN = (o.newN || 0) + add.length;
      o.dirty = true; o.struct = true;
      pkbOEMenuClose(); pkbInfoDraw();
    });
  }
  // Option C (owner, 3 Dec 2026): a grid, steps down, items across; the price column
  // stays put while the grid scrolls sideways; ⋯ on a row = price, buys, delete;
  // a column head = change / remove the item.
  const pkbOEBuys = (lk, ri) => Number((lk.rowMax || {})[ri]) || Number(lk.buys) || 1;
  function pkbOEWinHtml(m) {
    const { u, tb, lk } = m;
    const o = pkbOEStart(tb);
    const pc = lk.priceCol || 0, eff = packEffectiveCols(tb);
    const isGem = (ci) => ci !== pc && /gem/i.test(String(tb.columns[ci] || ""));
    const nameOf = (ci) => eff[ci] || String(tb.columns[ci] || "").trim();
    const cellV = (ri, ci) => String(((tb.rows[ri] || {}).cells || [])[ci] ?? "");
    const chg = (ri, ci) => !o.struct && cellV(ri, ci).trim() !== String(((o.snap.rows[ri] || {}).cells || [])[ci] ?? "").trim();
    let body = "";
    if (u.ev) body += `<div class="pwn-evt" role="tablist">${u.tbs.map((x, i) => `<button type="button" role="tab" class="pwn-evb${i === m.oi ? " on" : ""}" data-pkwev="${i}" aria-selected="${i === m.oi ? "true" : "false"}"><span class="pwn-evi">${pkbIcon(x, packLinkFor(x.id)) || "&#127873;"}</span><span class="pwn-evn">${esc(u.short(x) || x.title)}</span></button>`).join("")}</div>`;
    body += pkbOptTabs(m);
    body += pkbGiftLine({ ...lk, _id: tb.id, _ed: true, _own: true });
    const items = tb.columns.map((_, ci) => ci).filter((ci) => ci !== pc && !isGem(ci));
    const gems = tb.columns.map((_, ci) => ci).filter(isGem);
    const head = (ci) => { const n = nameOf(ci), lab = materialDisplayName(n) || n, ic = pkbItemIc(n);
      return `<th class="pkoe-ch${o.arr ? " arr" : ""}" data-pkoecol="${ci}">${o.arr ? `<span class="pkoe-dh" aria-hidden="true">&#8942;&#8942;</span>` : ""}<button type="button" class="pkoe-hb" ${o.arr ? "" : `data-pkoehd="${ci}"`} title="${esc(lab)}" aria-label="${esc(lab)}">${ic || ""}<span>${esc(lab)}${o.arr ? "" : " &#9662;"}</span></button></th>`; };
    const gHead = (ci) => `<th class="pkoe-ch pkoe-gh"><span class="pkoe-hb"><img src="${esc(MATERIAL_ICONS.gems)}" alt="" /><span>${esc(dataName("Gems") || "Gems")}</span></span></th>`;
    const wk = (ri) => !!(o.wk && tb.rows[ri] && o.wk.has(tb.rows[ri]));
    const inp = (ri, ci, lab, dec) => `<input inputmode="${dec ? "decimal" : "numeric"}" class="keep-w pkoe-c${chg(ri, ci) ? " chg" : ""}${wk(ri) && cellV(ri, ci).trim() ? " wk" : ""}${cellV(ri, ci).trim() ? "" : " empty"}" data-pkoe="cell|${ri}|${ci}" value="${esc(cellV(ri, ci))}" aria-label="${esc(lab)}" />`;
    const stepLab = (ri) => `${esc(t("pkd_step").replace("{n}", ri + 1))} · <span data-pkoebuys="${ri}">&times;${pkbOEBuys(lk, ri)}</span>`;
    const nCols = items.length + gems.length + 2;
    const rows = tb.rows.map((_, ri) => `<tr data-pkoer="${ri}"${wk(ri) ? ' class="wk"' : ""}><td class="pkoe-st">${inp(ri, pc, t("pkw_price"), true)}<small>${stepLab(ri)}</small></td>${items.map((ci) => `<td>${inp(ri, ci, materialDisplayName(nameOf(ci)) || nameOf(ci), true)}</td>`).join("")}${gems.map((ci) => `<td>${inp(ri, ci, "Gems")}</td>`).join("")}<td class="pkoe-ad"><button type="button" class="pkoe-mb" data-pkoemenu="${ri}" aria-label="${esc(t("pkw_oeg_more").replace("{n}", ri + 1))}" title="${esc(t("pkw_oeg_more").replace("{n}", ri + 1))}">&#8943;</button></td></tr>`).join("");
    body += `<div class="pkoe-gw"><table class="pkoe-g"><thead><tr><th class="pkoe-st pkoe-sth"><b>${esc(t("pkw_oeg_step"))}</b><small>${esc(t("pkw_oeg_pb"))}</small></th>${items.map(head).join("")}${gems.map(gHead).join("")}<th class="pkoe-ad">${o.arr ? "" : `<button type="button" class="pkoe-plus" data-pkoeadd aria-label="${esc(t("pkv_gift_pick"))}">+</button><small>${esc(t("pkv_item_w"))}</small>`}</th></tr></thead><tbody>${rows}<tr><td class="pkoe-st pkoe-addr" colspan="${nCols}"><button type="button" class="pkoe-adds" data-pkoestep>+ ${esc(t("pkv_step"))}</button></td></tr></tbody></table></div>`;
    const nWk = o.wk ? tb.rows.filter((r) => o.wk.has(r)).length : 0;
    if (nWk) body += `<div class="pkoe-wkn"><i aria-hidden="true"></i>${esc((nWk === 1 ? t("pkoe_wk_1") : t("pkoe_wk_n")).replace("{n}", nWk).replace("{p}", o.wkFrom || ""))}</div>`;
    body += `<div class="pkoe-tl"><span>${esc(t("pkw_oeg_tip"))}</span><button type="button" class="pkoe-arr${o.arr ? " on" : ""}" data-pkoearr aria-label="${esc(t("pk_arrange"))}" title="${esc(t("pk_arrange"))}">${o.arr ? `&#10003; ${esc(t("pkv_done"))}` : "&#8645;"}</button></div>`;
    const foot = o.dirty ? pkbOEBarHtml() : `<span class="pwn-oebar"><small>${esc(t("pkw_oe_saved"))}</small></span>`;
    // the pack's name: a box in the header (one table) or under the event / option name
    const one = !u.ev && !u.opt, chgT = String(tb.title || "").trim() !== String(o.snap.title ?? tb.title ?? "").trim();
    const when = pkbWinWhen(tb, lk);
    const scan = visitorCan("packscan") ? `<button type="button" class="pwn-hb pwn-set" data-pkwscan="${esc(String(tb.id))}" aria-label="${esc(t("pks_scan"))}" title="${esc(t("pks_scan"))}"><span>&#128247;</span></button>` : "";
    return `<div class="pkb-ov pkb-dov" data-pkbinfoov><div class="pkd pkwin pkoe" role="dialog" aria-modal="true" aria-label="${esc(m.title)}" tabindex="-1">
      <div class="pwn-h"><span class="pwn-t"><small>${pkbWinSub(tb, lk, u, m.nOpt)}</small>${one ? "" : `<b>${esc(m.title)}</b>`}<label class="pkoe-nml${one ? " one" : ""}">${one ? "" : `<small>${esc(t("pkw_oe_name_tab"))}</small>`}<input class="keep-w pkoe-nm${chgT ? " chg" : ""}" data-pkoe="title" value="${esc(String(tb.title || ""))}" maxlength="80" aria-label="${esc(t("pkw_oe_name"))}" placeholder="${esc(t("pkw_oe_name"))}" /></label><span class="pwn-pls">${when ? `<span class="pwn-when">&#9201; ${when}</span>` : ""}<span class="pwn-when pwn-cur">&#128177; ${esc(packLocalCode(lk.currency))}</span></span></span><span class="pwn-hbs">${scan}<button type="button" class="pwn-hb pwn-set on" data-pkwedit aria-label="${esc(t("pkv_done"))}" title="${esc(t("pkv_done"))}"><span>&#10003;</span></button><button type="button" class="pwn-hb pwn-set" data-pkbopen="${esc(String(tb.id))}" aria-label="${esc(t("pkw_settings"))}" title="${esc(t("pkw_settings"))}"><span>&#9881;</span></button>${closeXHtml("data-pkbiclose", "pwn-hb pwn-x")}</span></div>
      <div class="pkoe-hint">&#9998; <b>${esc(t("pkw_oeg_lead"))}</b> · ${esc(t("pkw_oeg_hint"))}</div>
      <div class="pkd-b pwn-b">${body}</div><div class="pwn-f">${foot}</div></div></div>`;
  }
  // How many cells / settings differ from the last save (null = rows or items moved).
  const pkbOELeaveMsg = () => t("pkv_unsaved_leave").replace("{n}", pkbOECount() || 1);
  function pkbOECount() {
    const o = PKB_OE, tb = pkbOETable();
    if (!o || !tb || o.struct) return null;
    let n = String(tb.title || "").trim() !== String(o.snap.title ?? tb.title ?? "").trim() ? 1 : 0;
    tb.rows.forEach((r, ri) => { const s = (o.snap.rows[ri] || {}).cells || []; (r.cells || []).forEach((v, ci) => { if (String(v ?? "").trim() !== String(s[ci] ?? "").trim()) n++; }); });
    const l = PACK_LINKS[o.id] || {}, s = o.snap.link || {}, a = l.rowMax || {}, b = s.rowMax || {};
    new Set([...Object.keys(a), ...Object.keys(b)]).forEach((k2) => { if (Number(a[k2]) !== Number(b[k2])) n++; });
    if (JSON.stringify(l.freeGift || null) !== JSON.stringify(s.freeGift || null)) n++;
    return n;
  }
  const pkbOEBarText = () => { const nn = PKB_OE && PKB_OE.newN; if (nn) return nn === 1 ? t("pkoe_new_1") : t("pkoe_new_n").replace("{n}", nn); const n = pkbOECount(); return !n ? t("pkw_oe_unsaved") : n === 1 ? t("pkw_oeg_1") : t("pkw_oeg_n").replace("{n}", n.toLocaleString()); };
  const pkbOEBarHtml = () => `<span class="pwn-oebar"><b>${esc(pkbOEBarText())}</b></span><span class="pwn-oebtns"><button type="button" class="pwn-oeu" data-pkoeundo>${esc(t("pkv_undo"))}</button><button type="button" class="pwn-oes" data-pkoesave>${esc(t("pkv_save"))}</button></span>`;
  // The Save bar: drawn once, then only its text changes (a tap on Save right after typing isn't lost).
  function pkbOEBarSync() {
    const f = listEl.querySelector(".pkoe .pwn-f");
    if (!f) return;
    if (!f.querySelector("[data-pkoesave]")) { f.innerHTML = pkbOEBarHtml(); return; }
    const b = f.querySelector(".pwn-oebar b"); if (b) b.textContent = pkbOEBarText();
  }
  // A typed value goes into the table at once (no redraw).
  function pkbOEInput(oe) {
    const tb = pkbOETable(); if (!tb) return;
    const v = String(oe.value).trim(), o = PKB_OE;
    if (oe.dataset.pkwgift) {
      const l0 = pkbOELink(), g = packFreeGiftNorm(l0.freeGift) || { items: {}, when: "day" }, n = Math.max(0, Number(v.replace(/[^\d.]/g, "")) || 0);
      if (n > 0) g.items[oe.dataset.pkwgift] = n; else delete g.items[oe.dataset.pkwgift];
      if (Object.keys(g.items).length) l0.freeGift = g; else delete l0.freeGift;
    } else {
      const [kind, a, b] = oe.dataset.pkoe.split("|");
      if (kind === "title") {
        tb.title = String(oe.value);
        const box = oe.closest(".pkd");
        if (box) box.querySelectorAll('[data-pkoe="title"]').forEach((x) => { if (x !== oe && x.value !== oe.value) x.value = oe.value; x.classList.toggle("chg", String(oe.value).trim() !== String(o.snap.title ?? "").trim()); });
      } else if (kind === "max") { const l0 = pkbOELink(), n = Math.floor(Number(v) || 0); l0.rowMax = l0.rowMax || {}; if (n > 0) l0.rowMax[a] = n; else delete l0.rowMax[a]; }
      else {
        const rw = tb.rows[Number(a)]; if (!rw) return;
        while (rw.cells.length <= Number(b)) rw.cells.push(""); rw.cells[Number(b)] = v;
        const box = oe.closest(".pkd");
        if (box) box.querySelectorAll(`[data-pkoe="${oe.dataset.pkoe}"]`).forEach((x) => {
          if (x !== oe && x.value !== oe.value) x.value = oe.value;
          if (!o.struct) x.classList.toggle("chg", v !== String(((o.snap.rows[Number(a)] || {}).cells || [])[Number(b)] ?? "").trim());
          x.classList.toggle("empty", !v);
        });
      }
    }
    o.dirty = true;
    pkbOEBarSync();
  }
  // Small menus (a row's ⋯, a column head).
  function pkbOEMenuClose() {
    const pop = listEl.querySelector(".pkoe-pop");
    if (pop) { popForget(pop); pop.remove(); }
    listEl.querySelectorAll(".pkoe .pkoe-on").forEach((x) => x.classList.remove("pkoe-on"));
  }
  function pkbOEMenu(btn, key, html) {
    const box = btn.closest(".pkd"), old = box && box.querySelector(".pkoe-pop");
    const same = old && old.dataset.for === key;
    pkbOEMenuClose();
    if (same || !box) return;
    const pop = document.createElement("div");
    pop.className = "pkoe-pop"; pop.dataset.for = key; pop.setAttribute("role", "menu");
    pop.innerHTML = html;
    box.appendChild(pop);
    btn.classList.add("pkoe-on");
    placePop(pop, btn, { away: () => pkbOEMenuClose() });
  }
  function pkbOERowMenuHtml(tb, ri) {
    const lk = PACK_LINKS[PKB_OE.id] || {}, pc = lk.priceCol || 0, n = pkbOEBuys(lk, ri);
    const pv = String((tb.rows[ri].cells || [])[pc] ?? "");
    return `<div class="pkoe-ph">${esc(t("pkd_step").replace("{n}", ri + 1))}</div>
      <label class="pkoe-pr"><span>${esc(t("pkw_price"))}</span><input inputmode="decimal" class="keep-w pkoe-c" data-pkoe="cell|${ri}|${pc}" value="${esc(pv)}" aria-label="${esc(t("pkw_price"))}" /></label>
      <div class="pkoe-pr"><span>${esc(t("pkv_buys_run"))}</span><span class="pkoe-stp"><button type="button" data-pkoemx="${ri}|-1" aria-label="−" ${n <= 1 ? "disabled" : ""}>&minus;</button><b data-pkoemxn>${n}</b><button type="button" data-pkoemx="${ri}|1" aria-label="+">+</button></span></div>
      ${tb.rows.length > 1 ? `<button type="button" class="pkoe-pi red" data-pkoedel="${ri}">&#128465; ${esc(t("pkv_del_step").replace("{n}", ri + 1))}</button>` : ""}`;
  }
  const pkbOEHeadMenuHtml = (ci) => `<button type="button" class="pkoe-pi" data-pkoepic="${ci}">&#8644; ${esc(t("pkw_oeg_chg"))}</button><button type="button" class="pkoe-pi red" data-pkoerm="${ci}">&#128465; ${esc(t("pkw_oeg_rm"))}</button>`;
  // Item list sheet (owner edit): change an item / add one.
  function pkbOEPick(title, cb) {
    const ov = document.createElement("div");
    ov.id = "pkoePick";
    ov.className = "modal-overlay pkx-ov pkvp-ov";
    let q = "";
    const list = () => packResourceChoices().filter((n) => !q || String(dataName(n) || n).toLowerCase().includes(q) || n.toLowerCase().includes(q)).map((n) => `<button type="button" class="pk-sheet-o" data-pkoeopt="${esc(n)}"><span class="pk-sheet-ic">${pkIconHtml(n)}</span><span>${esc(dataName(n) || n)}</span></button>`).join("") || `<div class="meta" style="padding:10px;">—</div>`;
    ov.innerHTML = `<div class="modal-box pkx-sh pkvp-sh pkvg" role="dialog" aria-label="${esc(title)}"><div class="pkx-gr"></div><div class="pkx-h"><b>${esc(title)}</b>${closeXHtml("data-pkoepclose", "pkx-x")}</div><input type="search" class="pkvg-s" data-pkoepq placeholder="${esc(t("pk_search_items"))}" autocomplete="off" /><div class="pkx-l pkvp-l pkvg-pl">${list()}</div></div>`;
    document.body.appendChild(ov);
    const close = () => ov.remove();
    ov.addEventListener("click", (e) => {
      if (e.target === ov || e.target.closest("[data-pkoepclose]")) { close(); return; }
      const b = e.target.closest("[data-pkoeopt]");
      if (b) { close(); cb(b.dataset.pkoeopt); }
    });
    ov.querySelector("[data-pkoepq]").addEventListener("input", (e) => { q = e.target.value.trim().toLowerCase(); ov.querySelector(".pkvg-pl").innerHTML = list(); });
  }
  // Owner edit clicks; true when handled.
  function pkbOEClick(e) {
    const tb = pkbOETable();
    if (!tb || !PKB_OE) return false;
    const o = PKB_OE, redraw = () => { o.dirty = true; o.struct = true; pkbOEMenuClose(); pkbInfoDraw(); };
    if (!e.target.closest(".pkoe-pop") && !e.target.closest("[data-pkoemenu], [data-pkoehd]")) pkbOEMenuClose();
    const mn = e.target.closest("[data-pkoemenu]");
    if (mn) { const ri = Number(mn.dataset.pkoemenu); pkbOEMenu(mn, "r" + ri, pkbOERowMenuHtml(tb, ri)); return true; }
    const hd = e.target.closest("[data-pkoehd]");
    if (hd) { pkbOEMenu(hd, "c" + hd.dataset.pkoehd, pkbOEHeadMenuHtml(Number(hd.dataset.pkoehd))); return true; }
    const mx = e.target.closest("[data-pkoemx]");
    if (mx) {
      const [ri, d] = mx.dataset.pkoemx.split("|").map(Number), l0 = pkbOELink(), n = Math.max(1, pkbOEBuys(l0, ri) + d);
      l0.rowMax = l0.rowMax || {}; l0.rowMax[ri] = n;
      const pop = mx.closest(".pkoe-pop"), nb = pop && pop.querySelector("[data-pkoemxn]");
      if (nb) nb.textContent = n;
      if (pop) { const dn = pop.querySelector(`[data-pkoemx="${ri}|-1"]`); if (dn) dn.disabled = n <= 1; }
      const bl = listEl.querySelector(`.pkoe [data-pkoebuys="${ri}"]`); if (bl) bl.textContent = "\u00d7" + n;
      o.dirty = true; pkbOEBarSync(); return true;
    }
    if (e.target.closest("[data-pkoestep]")) { pkbOEAddSheet(tb); return true; }
    if (e.target.closest("[data-pkoestep1]")) {
      const pc = (PACK_LINKS[o.id] || {}).priceCol || 0, last = tb.rows[tb.rows.length - 1];
      tb.rows.push({ cells: tb.columns.map((_, ci) => (ci === pc && last ? String(last.cells[pc] ?? "") : "")), is_total: false });
      o.row = tb.rows.length - 1; redraw();
      const ni = listEl.querySelector(`.pkoe [data-pkoer="${tb.rows.length - 1}"] .pkoe-st input`); if (ni) ni.focus({ preventScroll: false });
      return true;
    }
    const d = e.target.closest("[data-pkoedel]");
    if (d) {
      const ri = Number(d.dataset.pkoedel);
      if (tb.rows.length <= 1 || !confirm(t("pkv_del_step_q").replace("{n}", ri + 1))) return true;
      pkbOEDelRow(tb, ri); o.row = Math.max(0, Math.min(ri, tb.rows.length - 1)); redraw(); return true;
    }
    const rm = e.target.closest("[data-pkoerm]");
    if (rm) {
      const ci = Number(rm.dataset.pkoerm), n = materialDisplayName(tb.columns[ci] || "") || tb.columns[ci];
      if (!confirm(t("pkw_oe_rm_q").replace("{item}", n))) return true;
      pkbOERemoveCol(tb, ci); redraw(); return true;
    }
    const pic = e.target.closest("[data-pkoepic]");
    if (pic && !o.arr) {
      const ci = Number(pic.dataset.pkoepic);
      pkbOEMenuClose();
      pkbOEPick(t("pkv_gift_pick"), (n) => { tb.columns[ci] = n; const l0 = pkbOELink(); if (l0.cols) delete l0.cols[ci]; redraw(); });
      return true;
    }
    if (e.target.closest("[data-pkoeadd]")) {
      pkbOEMenuClose();
      pkbOEPick(t("pkv_gift_pick"), (n) => { pkbOEAddColumn(tb, n); redraw(); });
      return true;
    }
    if (e.target.closest("[data-pkoearr]")) { o.arr = !o.arr; pkbOEMenuClose(); pkbInfoDraw(); return true; }
    if (e.target.closest("[data-pkoeundo]")) { pkbOEUndo(); pkbInfoDraw(); return true; }
    if (e.target.closest("[data-pkoesave]")) { pkbOESave().then((relist) => { if (relist) renderAll(); pkbInfoDraw(); }); return true; }
    const opn = e.target.closest("[data-pkbopen]");
    if (opn && o.dirty) { if (!confirm(pkbOELeaveMsg())) return true; pkbOEUndo(); PKB_OE = null; PKB_W.edit = false; return false; }
    if (opn) { PKB_OE = null; PKB_W.edit = false; return false; }
    return false;
  }
  function pkbOEWire() {
    const tr = listEl.querySelector(".pkoe .pkoe-g thead tr");
    if (!tr || !PKB_OE || !PKB_OE.arr) return;
    tr.querySelectorAll("th.pkoe-ch.arr").forEach((th) => dragSort(th, {
      axis: "x",
      row: "th.pkoe-ch.arr",
      items: () => [...tr.querySelectorAll("th.pkoe-ch.arr")],
      place: () => {},
      done: (r, from, to) => {
        const tb = pkbOETable(); if (!tb) return;
        const cs = [...tr.querySelectorAll("th.pkoe-ch.arr")].map((x) => Number(x.dataset.pkoecol));
        pkbOEMoveCol(tb, cs[from], cs[to]);
        PKB_OE.dirty = true; PKB_OE.struct = true;
        pkbInfoDraw();
      },
    }));
  }
  // Triggered packs: "Appears when Cyrille reaches Lv 20, 40 and 60".
  function pkbTrigLine(tb, lk, trig, rows) {
    const lvs = rows.map((x) => trig.levels[x.ri]).filter(Boolean).map((n) => `Lv ${n}`);
    if (!lvs.length) return "";
    const list = lvs.length > 1 ? lvs.slice(0, -1).join(", ") + ` ${t("pkd_and")} ` + lvs[lvs.length - 1] : lvs[0];
    return `<div class="pwn-trig">&#128276; ${t("pkd_trig_note").replace("{e}", `<b>${esc(dataName(trig.expert))}</b>`).replace("{list}", `<b>${esc(list)}</b>`)}</div>`;
  }
  // Draws (or removes) the window at the end of the list; its scroll is kept.
  // Sideways rows of the window (step chips, option / event tabs, the owner's grid): their
  // scroll is kept across a redraw, matched by class and place among rows of that class.
  const PKB_XROWS = ".pwn-chs, .pwn-tabs, .pwn-seg, .pwn-evt, .pkoe-gw";
  function pkbXScrollSave(root) {
    const out = [];
    if (!root) return out;
    const seen = {};
    root.querySelectorAll(PKB_XROWS).forEach((el) => { const k = el.className; const i = seen[k] = (seen[k] || 0) + 1; if (el.scrollLeft) out.push({ k, i, x: el.scrollLeft }); });
    return out;
  }
  function pkbXScrollPut(root, saved) {
    if (!root) return;
    const seen = {};
    root.querySelectorAll(PKB_XROWS).forEach((el) => {
      const k = el.className, i = seen[k] = (seen[k] || 0) + 1, s = saved.find((v) => v.k === k && v.i === i);
      if (s) el.scrollLeft = s.x;
      // the picked chip / tab fully in view, scrolling the least needed (works in RTL too)
      const on = el.scrollWidth > el.clientWidth + 1 && el.querySelector(":scope > .on");
      if (!on) return;
      const a = on.getBoundingClientRect(), r = el.getBoundingClientRect(), pad = 12;
      if (a.left < r.left) el.scrollLeft += a.left - r.left - (a.width + pad <= r.width ? pad : 0);
      else if (a.right > r.right) el.scrollLeft += a.right - r.right + (a.width + pad <= r.width ? pad : 0);
    });
  }
  function pkbInfoDraw() {
    const old = listEl.querySelector("[data-pkbinfoov]"), y = old ? (old.querySelector(".pkd-b") || {}).scrollTop || 0 : 0;
    const xs = pkbXScrollSave(old);
    if (old) { old.querySelectorAll(".pwn-pop, .pkoe-pop").forEach((pop) => popForget(pop)); old.remove(); }
    if (!PKB_INFO) return;
    const html = pkbWinHtml(PKB_INFO);
    if (!html) { PKB_INFO = null; return; }
    listEl.insertAdjacentHTML("beforeend", html);
    if (IS_OWNER && PKB_W.edit) pkbOEWire();
    const b = listEl.querySelector("[data-pkbinfoov] .pkd-b");
    if (b && y) b.scrollTop = y;
    pkbXScrollPut(listEl.querySelector("[data-pkbinfoov]"), xs);
  }
  // "✎ Fix" from another page: the window of that table (its option tab), in edit mode, on the plan's step.
  function pkbFixHere(f) {
    let key = "t:" + f.id, opt = null;
    for (const [lead, u] of PKB_UNITS) {
      if (!u.all.some((x) => String(x.tb.id) === f.id)) continue;
      const w = pkbWinUnit("ev:" + lead);
      if (w && w.opt) { key = "ev:" + lead; opt = Math.max(0, w.tbs.findIndex((x) => String(x.id) === f.id)); }
      break;
    }
    pkbInfoOpen(key);
    if (opt != null) PKB_W.opt = opt;
    PKB_W.edit = true;
    PKB_FIX_FROM = f.from && f.from !== "packs" ? f.from : null;
    const m = pkbWinModel(key);
    if (m && f.ri != null) { const i = m.stepRows.findIndex((x) => x.ri === f.ri); if (i >= 0) PKB_W.step = i; }
    pkbInfoDraw();
  }
  function pkbInfoOpen(key) {
    PKB_INFO = key;
    PKB_W = PKB_W0();
    if (!(history.state && history.state.tab === "packs" && history.state.pkbi === key)) history.pushState({ tab: "packs", pkbi: key }, "", location.pathname + location.search);
    pkbInfoDraw();
  }
  // "Also in this event": another pack of the event in the same window spot.
  function pkbInfoSwap(key) {
    PKB_INFO = key;
    PKB_W = PKB_W0();
    if (history.state && history.state.tab === "packs" && history.state.pkbi) history.replaceState({ tab: "packs", pkbi: key, ...(history.state.d ? { d: history.state.d, o: history.state.o } : {}) }, "", location.pathname + location.search);
    pkbInfoDraw();
  }
  // A window opened from a card and then ⚙ has two history steps (card + ⚙, marked d: 2);
  // closing goes back over all of them, so the card's step (another pack after a
  // Duplicate) never shows again.
  function pkbInfoClose(fromHistory) {
    if (!fromHistory && history.state && history.state.tab === "packs" && history.state.pkbi) { history.go(-(history.state.d || 1)); return; }
    PKB_INFO = null; PKB_DEEP = null;
    pkbInfoDraw();
  }
  // ✕ / Esc on the pack window: unsaved grid edits ask first.
  function pkbInfoX() {
    if (IS_OWNER && PKB_W.edit && PKB_OE && PKB_OE.dirty) { if (!confirm(pkbOELeaveMsg())) return; pkbOEUndo(); }
    if (pkbScanBack("edited")) return;
    PKB_OE = null; PKB_W.edit = false;
    if (pkbFixBack()) return;
    pkbInfoClose(false);
  }
  function pkbCatSub(list, key) {
    if (key === PACK_TEMPLATE_GROUP) return t("mp_template_note");
    const on = list.filter(({ tb }) => packInBudgets(tb.id)).length;
    return on === list.length ? t("pkb_counted_all").replace("{n}", list.length) : t("pkb_counted_some").replace("{n}", on).replace("{m}", list.length);
  }
  let pkbCats = []; // what the list shows, for pkbSyncBudget
  const PKB_TIER = { classic: 1, sublime: 2, exquisite: 3 };
  const pkbSplit = (title) => { const s0 = String(title || "").trim(), i = s0.indexOf(":"); return i > 0 ? [s0.slice(0, i).trim(), s0.slice(i + 1).trim()] : [s0, ""]; };
  const pkbCmp = (a, b) => a.localeCompare(b, pkbLoc, { numeric: true, sensitivity: "base" });
  function pkbOrder(ta, tb) {
    const [fa, sa] = pkbSplit(ta), [fb, sb] = pkbSplit(tb);
    // "Chief Gear" and "Chief Gears" are the same pack family
    const fam = (x) => x.toLowerCase().replace(/s\b/g, "");
    const c = pkbCmp(fam(fa), fam(fb));
    if (c) return c;
    const ra = PKB_TIER[sa.toLowerCase().split(/\s+/)[0]] || 99, rb = PKB_TIER[sb.toLowerCase().split(/\s+/)[0]] || 99;
    return ra - rb || pkbCmp(sa, sb);
  }
  function renderAllCore() {
    renderPageTabs();
    if (!tables.length) {
      listEl.innerHTML = `<div class="empty"><div class="big">${esc(t("no_tables_yet"))}</div>${esc(t("no_tables_hint"))}</div>`;
      return;
    }
    const q = PKB_QUERY.trim().toLowerCase();
    const order = categoryOrder();
    PKB_OWN_IDS = packOwnIds();
    // the packs (a table, its option set, its event) with own amounts
    const ownKey = (tb) => { const l = packLinkFor(tb.id); return [String(tb.id), l.linkSet ? "s:" + l.linkSet : "", "e:" + String(l.dateWith || tb.id)].filter(Boolean); };
    const ownKeys = new Set();
    tables.forEach((tb) => { if (PKB_OWN_IDS.has(String(tb.id))) ownKey(tb).slice(1).forEach((x) => ownKeys.add(x)); });
    const ownTb = (tb) => PKB_OWN_IDS.has(String(tb.id)) || ownKey(tb).slice(1).some((x) => ownKeys.has(x));
    if (!PKB_OWN_IDS.size) PKB_OWN_ONLY = false;
    const groups = order.map((g) => ({ key: g, label: g, list: [] })), none = { key: "", label: t("packs_filter_none"), list: [] };
    // "Same dates as" events: a pack and its followers in the same category
    // (pkbEvKey). Searching shows the whole event when any of them matches.
    const evHit = new Set();
    if (q) tables.forEach((tb) => { if (pkbMatch(tb, q)) evHit.add(pkbEvKey(tb)); });
    tables.forEach((tb, ti) => {
      if (isTpl(tb) && !tplOpen()) return;
      if (!pkbMatch(tb, q) && !evHit.has(pkbEvKey(tb))) return;
      if (PKB_OWN_ONLY && !ownTb(tb)) return;
      const g = categoryOf(tb);
      (g && groups.find((x) => x.key === g) || none).list.push({ tb, ti });
    });
    pkbCats = [...groups, none].filter((g) => g.list.length);
    // Related packs sit together, in an order you can follow: A to Z by the name before ":" (all
    // "Dawn of Wisdom" tables, then all "Artisans Trove …"), inside one name the
    // game's tiers first (Classic, Sublime, Exquisite), then A to Z with numbers
    // in number order (Lv 2 before Lv 10).
    pkbCats.forEach((g) => g.list.sort((a, b) => pkbOrder(a.tb.title, b.tb.title)));
    // The owner's own order (Arrange), when saved for a fold / an event card.
    const rowOrd = pkbRowOrder();
    if (q || !IS_OWNER) PKB_ARRANGE_CAT = null;
    // Event cards: a leader with followers in the same
    // fold is one unit where the leader sorts; followers aren't listed apart.
    pkbCats.forEach((g) => {
      const ids = new Set(g.list.map((x) => String(x.tb.id))), fol = new Map(), taken = new Set();
      // Option sets (one price ladder, a table per option: Benefit Card,
      // Artisans Trove …) are one card even without "Same dates as".
      const setLead = new Map();
      g.list.forEach((x) => {
        const l = packLinkFor(x.tb.id);
        if (!l.option || !l.linkSet) return;
        const mates = g.list.filter((y) => { const m = packLinkFor(y.tb.id); return m.option && m.linkSet === l.linkSet; });
        if (mates.length < 2) return;
        const byDate = mates.find((y) => !packLinkFor(y.tb.id).dateWith || !ids.has(String(packLinkFor(y.tb.id).dateWith)));
        const lead = ids.has(String(l.linkSet)) && !packLinkFor(l.linkSet).dateWith ? String(l.linkSet) : String((byDate || mates[0]).tb.id);
        if (String(x.tb.id) !== lead) setLead.set(String(x.tb.id), lead);
      });
      g.list.forEach((x) => {
        const lead = setLead.get(String(x.tb.id)) || (setLead.has(String(packLinkFor(x.tb.id).dateWith)) ? setLead.get(String(packLinkFor(x.tb.id).dateWith)) : packLinkFor(x.tb.id).dateWith);
        if (lead && ids.has(String(lead))) { if (!fol.has(String(lead))) fol.set(String(lead), []); fol.get(String(lead)).push(x); taken.add(String(x.tb.id)); }
      });
      g.units = pkbByOrder(g.list.filter((x) => !taken.has(String(x.tb.id))).map((x) => ({ lead: x, fol: fol.get(String(x.tb.id)) || [] })), rowOrd[g.key], (u) => u.lead.tb.id);
      // an option set is one pack: counted once in the fold's numbers
      g.count = g.list.filter((x) => !setLead.has(String(x.tb.id)));
      g.units.forEach((u) => { u.setOnly = u.fol.length > 0 && u.fol.every((f) => setLead.has(String(f.tb.id))); });
    });
    PKB_UNITS.clear();
    // Every unit with followers (an option set, an event) is known by its lead.
    const unitPrep = (u) => {
      if (!u.fol.length) return u;
      const lt = u.lead.tb, id = String(lt.id);
      u.evName = packEventName(lt, tables);
      u.evNames = [u.evName, packEventDefault(lt, packEventFollowers(lt, tables))];
      const allTb = [u.lead, ...u.fol].map((x) => x.tb);
      u.opt = pkbIsOptSet(allTb);
      // An option set without a shared "Name:" part (Building / Pets … Benefit
      // Card): its name is the words every title ends with.
      const own = String(((PACK_LINKS || {})[id] || {}).eventName || "").trim();
      if (u.opt && !own && allTb.some((x) => !String(x.title || "").includes(":"))) {
        const sfx = pkbCommonTail(allTb.map((x) => String(x.title || "")));
        if (sfx) { u.evName = sfx; u.sfx = sfx; }
      }
      // An option set whose tables share "Name: …" but don't follow each other's dates (one made
      // from Scan): its name is that shared part ("Craftsman's Treasure").
      if (u.opt && !own && !u.sfx && u.evName === String(lt.title || "").trim()) {
        const pre = packEventDefault(lt, allTb.filter((x) => x !== lt));
        if (pre && pre !== u.evName) { u.evName = pre; u.evNames = [pre, pre]; }
      }
      // a visitor's own pack with options keeps the order it was made in (the game's)
      const mineSet = u.opt && !rowOrd["ev:" + id] && allTb.every((x) => String(x.id).startsWith("my-"));
      u.all = pkbByOrder([u.lead, ...u.fol].sort((a, b) => (mineSet ? (a.tb.sort_order || 0) - (b.tb.sort_order || 0) : pkbOrder(a.tb.title, b.tb.title))), rowOrd["ev:" + id], (x) => x.tb.id);
      PKB_UNITS.set(id, u);
      return u;
    };
    pkbCats.forEach((g) => g.units.forEach(unitPrep));
    // ---- Step 161: chips (one category at a time), on now first, one card a row.
    const catKey = (g) => (g.key ? "cat:" + g.key : "none");
    if (!q && !PKB_OWN_ONLY && PKL_CAT !== "all" && !pkbCats.some((g) => catKey(g) === PKL_CAT)) { PKL_CAT = "all"; pklCatSave(); }
    // Done packs (every trigger level passed, VIP hero maxed, Natalia unlocked): left out of
    // All (and its count), greyed and last on their own chip; search still finds them.
    const unitDone = (u) => (u.fol.length ? u.all.map((x) => x.tb) : [u.lead.tb]).every((x) => !!pkbWhen(packLinkFor(x.id), x.id).done);
    pkbCats.forEach((g) => { const d = g.units.filter(unitDone); if (d.length) g.units = g.units.filter((u) => !d.includes(u)).concat(d); });
    const allUnits = pkbCats.flatMap((g) => g.units).filter((u) => q || !unitDone(u));
    const picked = !q && !PKB_OWN_ONLY && PKL_CAT !== "all" ? pkbCats.find((g) => catKey(g) === PKL_CAT) : null;
    const arr = !!picked && IS_OWNER && PKB_ARRANGE_CAT === picked.key;
    if (!arr) PKB_ARRANGE_CAT = null;
    pklDrawBar(allUnits.length, catKey, !!q);
    const units = picked ? picked.units : allUnits;
    // Visitors: what was checked against their game (scanned or edited).
    const src = IS_OWNER ? {} : packMySrc();
    const unitTbs = (u) => (u.fol.length ? u.all.map((x) => x.tb) : [u.lead.tb]);
    let nNot = 0, nOwn = 0;
    const canScan = visitorCan("packscan");
    if (!IS_OWNER) allUnits.forEach((u) => { const ids = unitTbs(u).map((x) => String(x.id)); if (ids.some((id) => PKB_OWN_IDS.has(id))) nOwn++; else if (canScan && !ids.some((id) => src[id] && src[id].k === "scan")) nNot++; });
    const chkLine = IS_OWNER || (!nNot && !nOwn) ? "" : `<div class="pkl-chk">${nNot ? `<button type="button" class="b" data-pklchk>&#128247; ${esc(t("pkl_not_checked").replace("{n}", nNot))}</button>` : ""}${nNot && nOwn ? '<span class="dot">&middot;</span>' : ""}${nOwn ? `<button type="button" class="y" data-pkbownonly aria-pressed="${PKB_OWN_ONLY}">&#9998; ${esc(t("pkl_yours").replace("{n}", nOwn))}</button>` : ""}${nOwn ? `<button type="button" class="go" data-pkbownonly aria-pressed="${PKB_OWN_ONLY}">${PKB_OWN_ONLY ? esc(t("pcf_show_all")) : "&#8250;"}</button>` : visitorCan("packscan") ? '<button type="button" class="go" data-pklchk aria-hidden="true" tabindex="-1">&#8250;</button>' : ""}</div>`;
    const onNow = (u) => unitTbs(u).some((x) => { const w = pkbWhen(packLinkFor(x.id), x.id); return w.on && !w.done; });
    PKL_CARDS.clear();
    const list = (us) => `<div class="pkl-list">${us.map((u) => pklCardHtml(u, arr, src)).join("")}</div>`;
    let html = "";
    if (arr) {
      const hasSaved = Array.isArray(rowOrd[picked.key]);
      html = `<section class="pkb-arranging" data-pkbcat="${esc(picked.key)}"><div class="pkb-arr-bar"><span>${esc(t("pkb_arrange_hint"))}</span>${hasSaved ? `<button type="button" class="pkb-arr-reset" data-pkbarrreset="${esc(picked.key)}">${esc(t("pkb_arrange_reset"))}</button>` : ""}</div>${list(units)}</section>`;
    } else if (units.length) {
      // "Your offer" packs sit in a gold box above On now (picked or not, step 162).
      const offs = units.filter((u) => !u.fol.length && packIsOneOffer(u.lead.tb.id)), rest = units.filter((u) => !offs.includes(u));
      // folds / unfolds (calc_state bar_hidden "pkl:offers", open by default)
      if (offs.length) {
        const oHid = BAR_SHOW_ALL["pkl:offers"] === false;
        html += `<section class="pkl-offbox${oHid ? " g1-folded" : ""}"><div class="pkl-offh"><div class="pkl-offt"><b>&#128176; ${esc(t("pkoff_title"))}</b><span class="pkl-offn">&middot; ${esc((offs.length === 1 ? t("pkoff_n1") : t("pkoff_n")).replace("{n}", offs.length))}</span><button type="button" class="g1-fold" data-g1fold="pkl:offers" aria-expanded="${!oHid}">${esc(t(oHid ? "g1_show" : "g1_hide"))} ${oHid ? "&#9662;" : "&#9652;"}</button></div><small>${esc(t("pkoff_sub"))}</small></div>${list(offs)}</section>`;
      }
      const on = rest.filter(onNow), later = rest.filter((u) => !on.includes(u)).sort((a, b) => unitDone(a) - unitDone(b));
      if (on.length) html += `<div class="pkl-gh"><i aria-hidden="true">&#9679;</i> ${esc(t("pkl_on_now"))} <span>&middot; ${on.length}</span></div>${list(on)}`;
      if (later.length) html += `${on.length ? `<div class="pkl-dvd">${esc(t("pkl_later"))}</div>` : ""}${list(later)}`;
    }
    const openId = [...PACKS_OPEN][0];
    const sheetTi = openId != null ? tables.findIndex((tb) => String(tb.id) === String(openId)) : -1;
    const mineB = content.querySelector("[data-pklmine]");
    if (mineB) { const n = pgSwMineCount(); mineB.textContent = n == null ? t("pkl_mine") : `${t("pkl_mine")} ${n}`; }
    listEl.innerHTML = `${chkLine}${picked && picked.key === PACK_MINE_GROUP && IS_OWNER ? `<div class="meta pkb-note">${esc(t("mp_admin_mine_note"))}</div>` : ""}<div class="pkb-cats pkl-cats">${html || `<div class="empty">${esc(t("pkb_no_match"))}</div>`}</div><datalist id="packGroupNames">${order.map((g) => `<option value="${esc(g)}"></option>`).join("")}</datalist>${sheetTi >= 0 ? pkbSheetHtml(sheetTi) : ""}`;
    if (sheetTi >= 0) pkbBuildSheet(); else if (openId != null) PACKS_OPEN.clear();
    if (sheetTi < 0) pkbInfoDraw();
    pkbWireArrange();
    pklPin();
    // back from the New pack window made from a screenshot: Scan's check screen again
    if (MP_SCAN_BACK && TAB === "packs") mpScanBackRun();
  }
  // ---- Step 161 cards: picture, title, option chips (an option set / an
  // event), the shown step's items as boxes (Gems first), the price box (tap
  // ▾ = pick another step, for the visit), on now / next. Visitors see what was
  // checked against their game in the corner (📷 scanned / ✎ edited).
  const PKL_CARDS = new Map(); // card key -> { u, arr }
  const PKL_OPT = new Map(); // card key -> shown option / pack of the unit (for the visit)
  const PKL_STEP = new Map(); // card key (+ "|<option>" on events) -> shown step (for the visit)
  const PKL_ABBR = [[/\bHeroes Gears?\b/i, "Heroes"], [/\bHero Gears?\b/i, "Heroes"], [/\bFire Crystals?\b/i, "FC"]];
  function pklAmt(name, n) {
    if (pkbIsMin(name)) return pkbMinTxt(n);
    const v = Number(n) || 0;
    if (v >= 1e6) return `${Math.round(v / 1e5) / 10}M`;
    if (v >= 1e4) return `${Math.round(v / 1000)}K`;
    return (Math.round(v * 100) / 100).toLocaleString(pkbLoc);
  }
  function pklBox(name, n, cls) {
    const tm = pkSpeedTime(name), label = materialDisplayName(name) || name;
    const ic = tm ? (pkItemIcon(name) ? `<img src="${esc(pkItemIcon(name))}" alt="" loading="lazy" />` : "") : pkbItemIc(name);
    return `<span class="pkl-bx${cls || ""}${tm ? " spd" : ""}" title="${esc(label)}: ${esc(pklAmt(name, n))}">${tm ? `<i class="pkl-tm">${esc(tm)}</i>` : ""}${ic || `<i class="pkd-cn">${esc(label)}</i>`}<b>${esc(pklAmt(name, n))}</b></span>`;
  }
  const pklDay = (on) => { const d = packParseDay(on); if (!d) return ""; try { return d.toLocaleDateString(LANG === "en" ? undefined : LANG, { day: "numeric", month: "short", timeZone: "UTC" }); } catch (e) { return on; } };
  function pklCardHtml(u, arr, src) {
    const isU = u.fol.length > 0, lid = String(u.lead.tb.id), key = isU ? "ev:" + lid : "t:" + lid;
    PKL_CARDS.set(key, { u, arr });
    const tabs = isU ? u.all.map((x) => x.tb) : [u.lead.tb];
    const mode = isU ? (u.opt ? "opt" : "ev") : "";
    const oi = Math.min(Math.max(0, PKL_OPT.get(key) || 0), tabs.length - 1);
    const tb = tabs[oi], lk = packLinkFor(tb.id), rows = pkbRowsOf(tb, lk), stKey = mode === "ev" ? key + "|" + oi : key;
    // "Your offer" packs (step 162): the card shows the row this person's game offers.
    const offer = !isU && packIsOneOffer(lid), offPicked = offer && packOfferPicked(lid) != null;
    let si = Math.min(Math.max(0, PKL_STEP.get(stKey) || 0), Math.max(0, rows.length - 1));
    if (offer) { const oi2 = rows.findIndex((x) => x.ri === packOfferRow(tb)); si = oi2 >= 0 ? oi2 : 0; }
    const row = rows[si];
    const sp = row ? pkbSplitGems(pkbItemsOf(tb, lk, row.ri)) : { gems: 0, items: [] };
    // Visitors' changed boxes (gold), the corner and the "scanned / edited <date>" line.
    const chg = new Set();
    if (!IS_OWNER && row && tb._orig && tb._orig[row.ri]) {
      const eff = packEffectiveCols(tb);
      tb.columns.forEach((c, ci) => { if (String((tb.rows[row.ri].cells || [])[ci] ?? "") !== String((tb._orig[row.ri].cells || [])[ci] ?? "")) chg.add(eff[ci] || String(c || "").trim()); });
    }
    let corner = "", srcLine = "", mine = false;
    if (!IS_OWNER) {
      const ids = tabs.map((x) => String(x.id)), own = ids.some((id) => PKB_OWN_IDS.has(id));
      const ss = ids.map((id) => src[id]).filter((x) => x && (own || x.k === "scan")).sort((a, b) => String(b.on || "").localeCompare(String(a.on || "")))[0];
      // everything about Scan only while Scan packs is on for visitors (owner, 3 Dec 2026)
      const canScan = visitorCan("packscan");
      const k = canScan && ss && ss.k === "scan" ? "scan" : own ? "edit" : "";
      mine = !!k;
      if (k === "scan") { corner = `<span class="pkl-cor scan" title="${esc(t("pkl_scanned_tip"))}">&#128247;</span>`; srcLine = `<span class="pkl-src">&#128247; ${esc(ss.on ? t("pkl_scanned").replace("{date}", pklDay(ss.on)) : t("pkl_scanned0"))}</span>`; }
      else if (k === "edit") { corner = `<span class="pkl-cor edit" title="${esc(t("pkl_edited_tip"))}">&#9998;</span>`; srcLine = `<span class="pkl-src">&#9998; ${esc(ss && ss.on ? t("pkl_edited").replace("{date}", pklDay(ss.on)) : t("pkl_edited0"))}</span>`; }
      else if (canScan) corner = `<span class="pkl-cor f" title="${esc(t("pkl_not_tip"))}">&#128247;</span>`;
    }
    const pics = isU ? `<span class="pkl-stk">${tabs.slice(0, 3).map((x) => `<span>${pkbIcon(x, packLinkFor(x.id)) || "&#127873;"}</span>`).join("")}</span>` : `<span class="pkl-pic">${pkbIcon(tb, lk) || "&#127873;"}</span>`;
    const title = !isU ? tb.title : mode === "ev" ? `\u{1F517} ${u.evName}` : u.evName;
    // option chips: short names only where the full ones don't fit
    let chips = "";
    const free = mode === "opt" && (!!lk.freeSteps || !!(packLinkFor(lid).freeSteps) || !!(lk.linkSet && packLinkFor(lk.linkSet).freeSteps));
    if (free) chips = `<em class="pkb-bdg">${esc(t("pkl_n_cards").replace("{n}", tabs.length))}</em>`;
    else if (mode) {
      let names = tabs.map((x) => (u.sfx ? String(x.title || "").replace(new RegExp("\\s*" + u.sfx.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*$", "i"), "").trim() || x.title : packEventShort(x.title, u.evNames)));
      if (names.join("").length + names.length * 3 > 32) names = names.map((n) => PKL_ABBR.reduce((s, [re, to]) => s.replace(re, to), n));
      chips = `<span class="pkl-ochs">${names.map((n, i) => `<button type="button" class="pkl-och${i === oi ? " on" : ""}" data-pklopt="${esc(key)}|${i}" aria-pressed="${i === oi}">${esc(n)}</button>`).join("")}</span>`;
    }
    const badge = lk.pickCols > 0 ? `<em class="pkb-bdg">${esc(t("pkb_pick_n").replace("{n}", lk.pickCols))}</em>` : mode === "opt" && !free ? `<em class="pkb-bdg">${esc(t("pkl_n_opts").replace("{n}", tabs.length))}</em>` : "";
    // boxes: Gems first, then the step's items (5 shown, then "+N")
    const bx = [];
    if (sp.gems > 0) bx.push(pklBox("Gems", sp.gems, " gm" + ([...chg].some((n) => pkbIsGem(n)) ? " my" : "")));
    sp.items.forEach((x) => bx.push(pklBox(x.name, x.n, chg.has(x.name) ? " my" : "")));
    const boxes = bx.length > 6 ? bx.slice(0, 5).join("") + `<span class="pkl-bx more"><b>+${bx.length - 5}</b></span>` : bx.join("");
    const price = row ? pkbLocal(tb, lk, row.ri) : 0;
    const pTxt = !row ? "—" : price > 0 ? pkbBare(price) : t("pkb_free");
    const many = rows.length > 1;
    const pbox = offer ? (offPicked
      ? `<button type="button" class="pkl-pb pkl-off" data-pkloffer="${esc(key)}" aria-haspopup="true"><small class="pkl-offl">${esc(t("pkoff_your"))}</small><b>${esc(pTxt)}<u aria-hidden="true">&#9662;</u></b><small>${esc(t("pkoff_1_of").replace("{n}", rows.length))}</small></button>`
      : `<button type="button" class="pkl-pb pkl-off pick" data-pkloffer="${esc(key)}" aria-haspopup="true"><b>${esc(t("pkoff_pick"))} &#8250;</b></button><small class="pkl-when mu">${esc(t("pkoff_n_prices").replace("{n}", rows.length))}</small>`)
      : `<${many ? `button type="button" data-pklstep="${esc(stKey)}" aria-haspopup="true"` : "span"} class="pkl-pb${si > 0 ? " sel" : ""}"><b>${esc(pTxt)}${many ? '<u aria-hidden="true">&#9662;</u>' : ""}</b><small>${esc(!many && row && mode === "opt" ? t("pkl_one_price") : pkbPrice(tb, lk, true))}</small></${many ? "button" : "span"}>`;
    const w = pkbWhen(lk, tb.id);
    const st = w.done ? `<small class="pkl-when pkl-dt mu">${esc(w.doneText)}</small>` : w.on ? `<small class="pkl-when pkl-dt on">&#9679; ${esc(t("pkb_on_now"))}</small>` : w.next ? `<small class="pkl-when pkl-dt mu">${esc(t("pkb_next").replace("{date}", w.next))}</small>` : "";
    const hid = IS_OWNER && tabs.some((x) => packLinkFor(x.id).hideVisitors) ? `<small class="pkb-hid">${esc(t("pk_hidden_tag"))}</small>` : "";
    const off = tabs.every((x) => !packInBudgets(x.id) && !packLinkFor(x.id).template);
    const attrs = isU ? `data-pkbev="${esc(lid)}" data-pkbevtap="${esc(lid)}"` : `data-pkrow="${u.lead.ti}" data-pkrowid="${esc(lid)}"`;
    const done = tabs.every((x) => !!pkbWhen(packLinkFor(x.id), x.id).done);
    return `<div class="pkl-card${mine ? " mine" : ""}${off ? " pkb-off" : ""}${done ? " pkl-done" : ""}" data-pklk="${esc(key)}" ${attrs} role="button" tabindex="0">${arr ? dsHandleHtml("data-pkbdrag") : ""}${corner}
      <div class="pkl-l"><div class="pkl-rt">${pics}<div class="pkl-cm"><b>${esc(title)}</b>${srcLine}${chips || badge ? `<span class="pkl-tags">${chips}${badge}</span>` : ""}${hid}</div></div>${boxes ? `<div class="pkl-bxs${offer && !offPicked ? " dim" : ""}">${boxes}</div>` : ""}</div>
      <div class="pkl-r">${si > 0 && !offer ? `<small class="pkl-stl">${esc(t("pkl_step_of").replace("{n}", si + 1).replace("{m}", rows.length))}</small>` : ""}${pbox}${st}</div>
    </div>`;
  }
  // One card drawn again in place (an option chip, a step picked).
  function pklRedraw(key) {
    const c = PKL_CARDS.get(key), el = listEl.querySelector(`[data-pklk="${window.CSS.escape(key)}"]`);
    if (!c || !el) return;
    const tmp = document.createElement("div");
    tmp.innerHTML = pklCardHtml(c.u, c.arr, IS_OWNER ? {} : packMySrc());
    if (tmp.firstElementChild) el.replaceWith(tmp.firstElementChild);
  }
  // The price box's ▾: a small list of the steps (placePop); nothing saved.
  let PKL_POP = null;
  // One document listener closes the list on a tap elsewhere; a tap on a price box is
  // left to its own handler (the old one-shot listener closed the next card's list too).
  let PKL_OUT = false;
  function pklOutsideWire() {
    if (PKL_OUT) return;
    PKL_OUT = true;
    document.addEventListener("click", (e) => {
      if (!PKL_POP || PKL_POP.contains(e.target)) return;
      if (e.target.closest && e.target.closest("[data-pklstep], [data-pkloffer], [data-pkwoffer]")) return;
      pklPopClose();
    });
  }
  function pklPopClose() { if (PKL_POP) { popForget(PKL_POP); PKL_POP.remove(); PKL_POP = null; } }
  function pklStepPop(btn) {
    const stKey = btn.dataset.pklstep, again = PKL_POP && PKL_POP.dataset.k === stKey;
    pklPopClose();
    if (again) return;
    const key = stKey.split("|")[0], c = PKL_CARDS.get(key);
    if (!c) return;
    const u = c.u, tabs = u.fol.length ? u.all.map((x) => x.tb) : [u.lead.tb];
    const oi = Math.min(Math.max(0, PKL_OPT.get(key) || 0), tabs.length - 1), tb = tabs[oi], lk = packLinkFor(tb.id), rows = pkbRowsOf(tb, lk);
    const si = PKL_STEP.get(stKey) || 0;
    const pop = document.createElement("div");
    pop.className = "pkl-pop"; pop.dataset.k = stKey; pop.setAttribute("role", "listbox");
    pop.innerHTML = `<div class="pkl-poph">${esc(t("pkl_price_step"))}</div>${rows.map((r, i) => { const p = pkbLocal(tb, lk, r.ri); return `<button type="button" role="option" aria-selected="${i === si}" class="${i === si ? "on" : ""}" data-pklsel="${i}"><span>${esc(t("pkl_step_n").replace("{n}", i + 1))}</span><b>${esc(p > 0 ? pkbBare(p) : t("pkb_free"))}</b>${i === si ? "<i>&#10003;</i>" : ""}</button>`; }).join("")}`;
    document.body.appendChild(pop);
    PKL_POP = pop;
    placePop(pop, btn, { away: pklPopClose, align: "end" });
    pop.addEventListener("click", (e) => {
      e.stopPropagation();
      const b = e.target.closest("[data-pklsel]");
      if (!b) return;
      PKL_STEP.set(stKey, Number(b.dataset.pklsel) || 0);
      pklPopClose();
      pklRedraw(key);
    });
    pklOutsideWire();
  }
  // "Your offer" packs (step 162): a radio list of the pack's prices; the pick is
  // kept on the phone (pack_my_offer) and plans use only that price.
  function pkOfferPopHtml(tb) {
    const lk = packLinkFor(tb.id), rows = pkbRowsOf(tb, lk), cur = packOfferRow(tb);
    let hi = -1;
    rows.forEach((x) => { const p = pkbLocal(tb, lk, x.ri); if (hi < 0 || p > pkbLocal(tb, lk, hi)) hi = x.ri; });
    return `<div class="pkl-poph">${esc(t("pkoff_pop_t"))}<small>${esc(t("pkoff_pop_s"))}</small></div>${rows.map((x, i) => { const p = pkbLocal(tb, lk, x.ri), on = x.ri === cur; return `<button type="button" role="radio" aria-checked="${on}" class="pkl-offr${on ? " on" : ""}" data-pkloffsel="${x.ri}"><i class="pkl-rad" aria-hidden="true"></i><b>${esc(p > 0 ? pkbBare(p) : t("pkb_free"))}</b><span>${esc(t("pkl_step_n").replace("{n}", i + 1))}</span>${x.ri === hi ? `<em>${esc(t("pkoff_default"))}</em>` : ""}</button>`; }).join("")}`;
  }
  function pkOfferPopOpen(btn, tb, after) {
    const again = PKL_POP && PKL_POP.dataset.k === "off:" + tb.id;
    pklPopClose();
    if (again) return;
    const pop = document.createElement("div");
    pop.className = "pkl-pop pkl-offpop"; pop.dataset.k = "off:" + tb.id; pop.setAttribute("role", "radiogroup");
    pop.innerHTML = pkOfferPopHtml(tb);
    document.body.appendChild(pop);
    PKL_POP = pop;
    placePop(pop, btn, { away: pklPopClose, align: "end" });
    pop.addEventListener("click", (e) => {
      e.stopPropagation();
      const b = e.target.closest("[data-pkloffsel]");
      if (!b) return;
      packOfferSet(tb.id, Number(b.dataset.pkloffsel));
      pklPopClose();
      after();
    });
    pklOutsideWire();
  }
  function pklOfferPop(btn) {
    const key = btn.dataset.pkloffer, c = PKL_CARDS.get(key);
    if (!c) return;
    pkOfferPopOpen(btn, c.u.lead.tb, () => pklRedraw(key));
  }
  // The chip row (Skin Gallery's): ☰ + "All N · <category> N …", the owner's ⇅ square.
  function pklDrawBar(total, catKey, searching) {
    const bar = document.getElementById("pklBar");
    if (!bar) return;
    const items = [{ key: "all", label: t("pkl_all"), count: total }, ...pkbCats.map((g) => ({ key: catKey(g), label: g.label, count: g.units.length }))];
    const cur = searching || PKB_OWN_ONLY ? "all" : PKL_CAT;
    const sig = JSON.stringify([items, cur, PKB_ARRANGE_CAT, IS_OWNER]);
    if (bar.dataset.sig === sig) return;
    bar.dataset.sig = sig;
    bar.innerHTML = `<div class="pkl-cats-in" id="pklCats"></div>${IS_OWNER ? `<button type="button" class="pkl-arr${PKB_ARRANGE_CAT != null ? " on" : ""}" data-pklarr title="${esc(t("pkb_arrange"))}" aria-label="${esc(t("pkb_arrange"))}" aria-pressed="${PKB_ARRANGE_CAT != null}"${cur === "all" ? " disabled" : ""}>${PKB_ARRANGE_CAT != null ? "&#10003;" : "&#8645;"}</button>` : ""}`;
    renderCategorySwitcher(bar.querySelector("#pklCats"), items, cur, (k) => {
      if (k === PKL_CAT && !searching && !PKB_OWN_ONLY) return;
      PKL_CAT = k; pklCatSave();
      PKB_ARRANGE_CAT = null;
      if (searching) { PKB_QUERY = ""; const si = document.getElementById("pkbSearch"); if (si) si.value = ""; }
      PKB_OWN_ONLY = false;
      renderAll();
      const w = document.querySelector(".pkl-barw");
      if (w) { const top = w.getBoundingClientRect().top + window.scrollY - (parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--vavh")) || 0); if (window.scrollY > top) window.scrollTo(0, top); }
    });
    const ab = bar.querySelector("[data-pklarr]");
    if (ab) ab.addEventListener("click", () => {
      const g = pkbCats.find((x) => catKey(x) === PKL_CAT);
      if (!g) return;
      PKB_ARRANGE_CAT = PKB_ARRANGE_CAT === g.key ? null : g.key;
      renderAll();
    });
  }
  // The chip row stays at the top of the screen while the list scrolls past
  // (CSS sticky can't work: the body is the scroll box, see wirePlxPinned).
  let PKL_PINF = null;
  function pklPin() {
    if (PKL_PINF) { window.removeEventListener("scroll", PKL_PINF); window.removeEventListener("resize", PKL_PINF); PKL_PINF = null; }
    const ph = content.querySelector(".pkl-barw"), el = ph && ph.firstElementChild;
    if (!el) return;
    const f = () => {
      if (!el.isConnected) { window.removeEventListener("scroll", f); window.removeEventListener("resize", f); if (PKL_PINF === f) PKL_PINF = null; return; }
      const r = ph.getBoundingClientRect(), lb = listEl.getBoundingClientRect().bottom, top = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--vavh")) || 0;
      const pin = r.top < top && lb > el.offsetHeight + 40;
      if (pin !== el.classList.contains("is-pinned")) { ph.style.height = pin ? `${ph.offsetHeight}px` : ""; el.classList.toggle("is-pinned", pin); }
      if (pin) { el.style.left = `${r.left}px`; el.style.width = `${r.width}px`; } else { el.style.left = ""; el.style.width = ""; }
    };
    PKL_PINF = f;
    window.addEventListener("scroll", f, { passive: true });
    window.addEventListener("resize", f);
    f();
  }
  // Arrange (owner): each row / event card of the fold has a ⋮⋮ handle; rows
  // inside an open event card move among themselves. The drop saves the new
  // order for everyone (packs_links.__rowOrder) and draws the list again.
  const pkbArrItem = (h) => h.closest(".pkl-card");
  const pkbArrList = (el) => [...el.parentElement.children].filter((x) => x.matches(".pkl-card"));
  const pkbArrId = (el) => el.dataset.pkbev || el.dataset.pkrowid;
  function pkbSaveRowOrder(change) {
    const o = { ...pkbRowOrder() };
    change(o);
    if (Object.keys(o).length) PACK_LINKS.__rowOrder = o; else delete PACK_LINKS.__rowOrder;
    savePackLinks();
    renderAll();
    dsSaved();
  }
  function pkbWireArrange() {
    listEl.querySelectorAll(".pkb-arranging .ds-h[data-pkbdrag]").forEach((h) => dragSort(h, {
      item: pkbArrItem,
      items: pkbArrList,
      grid: true,
      place: () => {},
      done: (el, from, to) => {
        const ids = pkbArrList(el).map(pkbArrId);
        const [moved] = ids.splice(from, 1);
        ids.splice(to, 0, moved);
        const sec = el.closest("[data-pkbcat]");
        if (!sec) return;
        const key = sec.dataset.pkbcat;
        pkbSaveRowOrder((o) => { o[key] = ids; });
      },
      refocus: (el) => {
        const id = pkbArrId(el), sel = el.dataset.pkbev ? `.pkb-arranging [data-pkbev="${window.CSS.escape(id)}"] > .ds-h` : `.pkb-arranging [data-pkrowid="${window.CSS.escape(id)}"] > .ds-h`;
        const nh = listEl.querySelector(sel);
        if (nh) nh.focus();
      },
    }));
  }
  // "Reset to A–Z": the fold's own order and its event cards' orders go.
  function pkbArrangeReset(key) {
    const sec = listEl.querySelector(`[data-pkbcat="${window.CSS.escape(key)}"]`);
    const evs = sec ? [...sec.querySelectorAll("[data-pkbev]")].map((x) => "ev:" + x.dataset.pkbev) : [];
    pkbSaveRowOrder((o) => { delete o[key]; evs.forEach((k) => delete o[k]); });
  }
  // Count in Budgets changed (a row's tick or the window's switch): the other
  // one, the row's look and the category's "counted" line follow.
  function pkbSyncBudget(id) {
    const on = packInBudgets(id);
    listEl.querySelectorAll(`[data-pkbudrow="${window.CSS.escape(String(id))}"]`).forEach((cb) => { cb.checked = on; const row = cb.closest(".pkb-row, .pkb-card"); if (row) row.classList.toggle("pkb-off", !on); });
    listEl.querySelectorAll(`.pkb-panel[data-pkid="${window.CSS.escape(String(id))}"] [data-pkbud]`).forEach((cb) => { cb.checked = on; });
    listEl.querySelectorAll("[data-pkbevall]").forEach((b) => {
      const ids = b.dataset.pkbevall.split(",");
      if (!ids.includes(String(id))) return;
      const tmp = document.createElement("div");
      tmp.innerHTML = pkbEvTickHtml(ids.map((x) => tables.find((tb) => String(tb.id) === x)).filter(Boolean), b.hasAttribute("data-pkbevlbl"));
      if (tmp.firstElementChild) b.replaceWith(tmp.firstElementChild);
    });
    listEl.querySelectorAll(".pkb-evc, .pkb-opc").forEach((c) => { const b = c.querySelector("[data-pkbevall]"); if (b) c.classList.toggle("pkb-off", b.classList.contains("none")); });
    pkbCats.forEach((g) => {
      const sub = listEl.querySelector(`[data-pkbcat="${window.CSS.escape(g.key)}"] [data-pkbcatsub]`);
      if (sub) sub.textContent = pkbCatSub(g.count || g.list, g.key);
    });
  }
  function pkbSheetHtml(ti) {
    const tb = tables[ti];
    return `<div class="pkb-ov pkb-tov" data-pkbsheet><div class="panel pk-card pk-open pkb-panel${PK_ARRANGE.has(String(tb.id)) ? " pk-arrange" : ""}${packInBudgets(tb.id) ? "" : " pk-budoff"}" role="dialog" aria-label="${esc(tb.title)}" data-packtable="${ti}" data-pkid="${esc(String(tb.id))}"><div class="pk-body" hidden data-pk-lazy></div></div></div>`;
  }
  // The window: the editor (title bar, table, settings) with a back button and
  // the pack's schedule in the bar, Count in Budgets under the table, the
  // settings open, and "How it's bought" as one dropdown.
  function pkbBuildSheet() {
    const panel = listEl.querySelector(".pkb-panel");
    if (!panel) return;
    buildPkBody(panel);
    const body = panel.querySelector(".pk-body");
    if (!body) return;
    body.hidden = false;
    const tb = tables[Number(panel.dataset.packtable)], lk = packLinkFor(tb.id), w = pkbWhen(lk, tb.id);
    const bar = body.querySelector(".pk-ed-bar");
    if (bar) {
      bar.insertAdjacentHTML("afterbegin", `<button type="button" class="pkb-back" data-pkbclose aria-label="${esc(t("close_button"))}">&#8249;</button>`);
      const line = [w.text, w.done ? w.doneText : w.on ? t("pkb_on_now") : w.next ? t("pkb_next").replace("{date}", w.next) : ""].filter(Boolean).join(" · ");
      if (line) bar.insertAdjacentHTML("beforeend", `<div class="pkb-when">${esc(line)}</div>`);
      const hint = body.querySelector("[data-pack-visitor-hint]");
      if (hint) bar.after(hint);
      // D: a follower says which pack its dates come from.
      const leadTb = lk.dateWith ? tables.find((x) => String(x.id) === String(lk.dateWith)) : null;
      if (leadTb) {
        const sub = [t("pkb_ev_from"), lk.window > 0 ? t("pkb_ev_lasts").replace("{n}", lk.window) : ""].filter(Boolean).join(" · ");
        bar.insertAdjacentHTML("afterend", `<button type="button" class="pkb-evb" data-pkbgo="${esc(String(leadTb.id))}"><span class="pkb-ic">${pkbIcon(leadTb, packLinkFor(leadTb.id)) || "&#127873;"}</span><span class="pkb-evb-t"><b>&#128279; ${esc(t("pkb_ev_part").replace("{name}", packEventName(leadTb, tables)))}</b><small>${esc(sub)}</small></span><span class="pkb-chev" aria-hidden="true">&#8250;</span></button>`);
      }
      if (!IS_OWNER) {
        const edits = packMyEdits()[String(tb.id)];
        if (edits && Object.keys(edits).length) {
          const b = document.createElement("button");
          b.type = "button"; b.className = "btn small ghost pkb-reset"; b.textContent = t("pack_my_edits_reset");
          b.addEventListener("click", () => {
            packSrcClear(tb.id); const all = packMyEdits(); delete all[String(tb.id)]; packSaveMyEdits(all);
            tb.rows = tb._orig.map((r) => ({ ...r, cells: r.cells.slice() }));
            renderAll();
          });
          bar.insertBefore(b, bar.querySelector(".pkb-when"));
        }
      }
    }
    // The settings are built in full here (on the list they're built on first open)
    // and shown open, as sections under the table.
    let settings = body.querySelector("details[data-packlink]");
    if (settings && settings.hasAttribute("data-packlinklazy")) {
      const tmp = document.createElement("div");
      tmp.innerHTML = packLinkEditorFullHtml(tb);
      const full = tmp.querySelector("[data-packlink]");
      if (full) { settings.replaceWith(full); wirePackLinkEditors([full]); settings = full; }
    }
    const usedFor = packUsedForNames(tb);
    const budHtml = lk.template ? "" : `<div class="pkb-sec"><label class="pkb-budrow"><span>${esc(t("pk_in_budgets"))}</span><input type="checkbox" class="bset-sw" data-pkbud ${packInBudgets(tb.id) ? "checked" : ""} /></label>${!IS_OWNER && usedFor.length ? `<div class="pkb-used"><span class="pkb-k">${esc(t("pack_used_for"))} · ${usedFor.length}</span><div class="pk-used-list">${usedFor.map((n) => `<span>${esc(n)}</span>`).join("")}</div></div>` : ""}</div>`;
    // D: the leader lists the packs whose dates follow it.
    const fols = lk.dateWith ? [] : tables.filter((x) => String(x.id) !== String(tb.id) && String(packLinkFor(x.id).dateWith || "") === String(tb.id)).sort((a, b) => pkbOrder(a.title, b.title));
    const evDef = fols.length ? packEventDefault(tb, packEventFollowers(tb, tables)) : "", evName = fols.length ? packEventName(tb, tables) : "", evNames = [evName, evDef];
    const evNameHtml = !fols.length ? "" : IS_OWNER
      ? `<label class="pkb-evn"><span>${esc(t("pkb_ev_name"))}</span><input type="text" class="keep-w" data-pkbevname="${esc(String(tb.id))}" value="${esc(String(((PACK_LINKS || {})[String(tb.id)] || {}).eventName || ""))}" placeholder="${esc(evDef)}" maxlength="80" autocomplete="off" /></label><p class="pkb-evl-n">${esc(t("pkb_ev_name_hint"))}</p>`
      : `<div class="pkb-evn-v">&#128279; ${esc(evName)}</div>`;
    // A pack that follows another can still take others in: it then leads
    // (pkbEvAddSheet), e.g. picking its own leader swaps the two.
    const canLead = IS_OWNER && pkbCanLead(tb);
    const addBtn = canLead ? `<button type="button" class="btn ghost pkb-evadd" data-pkbevadd="${esc(String(tb.id))}">+ ${esc(t("pkb_ev_add"))}</button>` : "";
    const evHtml = fols.length || canLead ? `<div class="pkb-sec pkb-evl"><span class="pkb-k">${esc(t("pkb_ev_with"))}</span>${evNameHtml}${fols.map((x) => { const xl = packLinkFor(x.id); return `<button type="button" class="pkb-evi" data-pkbgo="${esc(String(x.id))}" title="${esc(x.title)}"><span class="pkb-ic">${pkbIcon(x, xl) || "&#127873;"}</span><b>${esc(packEventShort(x.title, evNames))}</b><span class="pkb-evi-p">${esc(pkbPrice(x, xl))}</span><span class="pkb-chev" aria-hidden="true">&#8250;</span></button>`; }).join("")}${fols.length ? `<p class="pkb-evl-n">${esc(t("pkb_ev_move"))}</p>` : lk.dateWith ? "" : `<p class="pkb-evl-n">${esc(t("pkb_ev_none"))}</p>`}${addBtn}</div>` : "";
    if (settings) { settings.insertAdjacentHTML("beforebegin", evHtml + budHtml); settings.open = true; } else body.insertAdjacentHTML("beforeend", evHtml + budHtml);
    const evAdd = body.querySelector("[data-pkbevadd]");
    if (evAdd) evAdd.addEventListener("click", () => pkbEvAddSheet(tb));
    const evIn = body.querySelector("[data-pkbevname]");
    if (evIn) {
      evIn.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); evIn.blur(); } });
      evIn.addEventListener("change", () => {
        const id = evIn.dataset.pkbevname, v = evIn.value.trim().replace(/\s+/g, " ");
        PACK_LINKS[id] = PACK_LINKS[id] || { pages: [], priceCol: 0, cols: {} };
        if (!v || v === evIn.placeholder) delete PACK_LINKS[id].eventName; else PACK_LINKS[id].eventName = v;
        evIn.value = PACK_LINKS[id].eventName || "";
        // the rows in this box follow at once; the list behind redraws on close
        const names = [PACK_LINKS[id].eventName || evIn.placeholder, evIn.placeholder];
        body.querySelectorAll(".pkb-evi").forEach((b) => { const x = b.querySelector("b"); if (x) x.textContent = packEventShort(b.title, names); });
        renderMyPackDates(document.getElementById("packsMyDates"), tables, true);
        savePackLinks();
      });
    }
    const seg = body.querySelector(".pks-seg");
    if (seg) {
      const radios = [...seg.querySelectorAll("input[data-pkhow]")];
      seg.insertAdjacentHTML("beforebegin", `<div class="bset-row pkb-howrow"><span class="bset-l">${esc(t("pkb_how"))}</span><span class="bset-c"><select data-pkbhow class="keep-w">${radios.map((r) => `<option value="${esc(r.dataset.pkhow)}" ${r.checked ? "selected" : ""}>${esc(r.parentElement.textContent.trim())}</option>`).join("")}</select></span></div>`);
      seg.classList.add("pkb-hide");
    }
    if (IS_OWNER) pkbOwnerViews(panel, tb, lk);
  }
  // ---- Owner: the pack window as two views (owner's design, 29 Nov 2026):
  // "Pack settings" (only what applies, then the table actions and
  // "Edit items ›") and "Edit items" (one card per price step: pictures to
  // change an item, amount boxes, the step's Max, + Item / + Step). The
  // step cards type into the table's own boxes, so every save, fill-in and
  // total works as before. View kept per pack for the visit (PKB_VIEW).
  // ---- Pack settings: Used for sheet (owner, 30 Nov 2026; step 143) ----
  const PKV_PAGE_PIC = { chief_gear: "chiefgear", charm: "charmscalc", hero_gear: "herogearcalc", pets: "petsdata", pets_refine: "refinepage", experts_group: "expertspage", research_group: "researchcenter", islands: "islandgallery", shining_skins: "skingallery" };
  const pkvPagePic = (k) => (k === "hero_shards" ? (materialIconSrc("Mythic General Hero Shard") || "") : QUICK_ICONS[PKV_PAGE_PIC[k]] || "");
  function pkvUsedPages(panel) {
    return [...panel.querySelectorAll("input[data-packgroup]")].map((i) => ({ k: i.dataset.packgroup, on: i.checked, n: (i.parentElement.querySelector("span") || {}).textContent || i.dataset.packgroup, el: i }));
  }
  function pkvUsedSync(panel) {
    const b = panel && panel.querySelector("[data-pkvused]");
    if (!b) return;
    const on = pkvUsedPages(panel).filter((x) => x.on), pic = on[0] ? pkvPagePic(on[0].k) : "";
    b.innerHTML = `${pic ? `<img src="${esc(pic)}" alt="" />` : ""}<span>${esc(on.length ? on[0].n : t("pkv_used_all"))}</span>${on.length > 1 ? `<span class="mku-n">+${on.length - 1}</span>` : ""}<span class="car" aria-hidden="true">&#8250;</span>`;
  }
  // Options of one pack: the row's value (pictures + short names).
  function pkvOptSync(panel) {
    const b = panel && panel.querySelector("[data-pkvopt]");
    if (!b) return;
    const me = tables.find((x) => String(x.id) === String(panel.dataset.pkid));
    const picked = [...panel.querySelectorAll("input[data-pksame]:checked")].map((c) => tables.find((x) => String(x.id) === String(c.dataset.pksame))).filter(Boolean);
    if (!picked.length || !me) { b.innerHTML = `<span class="pkv-obn">${esc(t("pkvo_none"))}</span>`; return; }
    const all = [me, ...picked].sort((a, c) => pkbOrder(a.title, c.title));
    const short = (x) => String(x.title || "").split(":").pop().trim();
    const pics = all.slice(0, 3).map((x) => `<span class="pkv-obi">${pkbIcon(x, packLinkFor(x.id)) || "&#127873;"}</span>`).join("");
    b.innerHTML = `<span class="pkv-obp">${pics}</span><span class="pkv-obt"><b>${esc(t("pkvo_n").replace("{n}", all.length))}</b> &middot; ${esc(all.map(short).join(" · "))}</span><span class="car" aria-hidden="true">&#8250;</span>`;
  }
  // Event: which event this pack is in. mode "f" = follows lead, "l" = leads, "o" = own dates.
  function pkvEvtFols(leadId) { const L = String(leadId); return tables.filter((x) => String(x.id) !== L && String(packDateLeaderShown(x.id)) === L).sort((a, c) => pkbOrder(a.title, c.title)); }
  function pkvEvtInfo(tb) {
    const id = String(tb.id), lead = String(packDateLeaderShown(id) || "");
    const leadTb = lead && lead !== id ? tables.find((x) => String(x.id) === lead) : null;
    if (leadTb) return { mode: "f", lead: leadTb, fols: pkvEvtFols(lead) };
    const fols = pkvEvtFols(id);
    return fols.length ? { mode: "l", lead: tb, fols } : { mode: "o" };
  }
  const pkvEvery = (lk) => { const r = Number(lk.reset); return r > 0 && r < PACK_ONE_TIME_DAYS ? packEveryText(r, lk.resetDay) : ""; };
  function pkvEvtSync(panel) {
    const b = panel && panel.querySelector("[data-pkvevt]");
    if (!b) return;
    const tb = tables.find((x) => String(x.id) === String(panel.dataset.pkid));
    if (!tb) return;
    const inf = pkvEvtInfo(tb), sub = panel.querySelector(".pkv-evtsub");
    if (inf.mode === "o") {
      b.innerHTML = `<span>&#128197; ${esc(t("pkve_own"))}</span><span class="car" aria-hidden="true">&#8250;</span>`;
      if (sub) sub.hidden = true;
      return;
    }
    const name = packEventName(inf.lead, tables), n = inf.fols.length + 1;
    b.innerHTML = `<span>&#128279; ${esc(inf.mode === "f" ? t("pkb_ev_part").replace("{name}", name) : name)} &middot; <em>${esc(t("pkve_packs").replace("{n}", n))}</em></span><span class="car" aria-hidden="true">&#8250;</span>`;
    if (sub) {
      const ll = packLinkFor(inf.lead.id);
      const bits = [pkvEvery(ll), ll.window > 0 ? t("pkve_lasts").replace("{n}", ll.window) : ""].filter(Boolean);
      sub.innerHTML = inf.mode === "f" ? `${t("pkve_from").replace("{pack}", `<b>${esc(inf.lead.title || "")}</b>`)}${bits.length ? ` &middot; ${esc(bits.join(" · "))}` : ""}` : esc(bits.join(" · "));
      sub.hidden = !sub.textContent.trim();
    }
  }
  function pkvEvtOpen(panel) {
    const tb = panel && tables.find((x) => String(x.id) === String(panel.dataset.pkid));
    if (!tb) return;
    pkvPickClose();
    PKX_STATE = history.state;
    const sel = panel.querySelector("select[data-pkdatewith]") || null, inf = pkvEvtInfo(tb);
    PKV_PICK = { el: sel, q: "", open: null, more: new Set(), ev: { tb, panel, inf } };
    const ov = pkvSheet("pkvPickSheet", t("pkve_row"), "");
    ov.classList.add("pkve-ov");
    if (inf.mode === "o") pkvPickDraw(); else pkvEvtInDraw();
    pkvPickEvents(ov);
  }
  // The sheet for a pack that is in an event: name, its packs, add, leave.
  function pkvEvtInDraw() {
    const st = PKV_PICK, ov = document.getElementById("pkvPickSheet");
    if (!st || !ov || !st.ev) return;
    const { tb, inf } = st.ev, L = inf.lead, me = String(tb.id);
    const def = packEventDefault(L, packEventFollowers(L, tables));
    const own = String(((PACK_LINKS || {})[String(L.id)] || {}).eventName || "");
    const row = (x, isLead) => {
      const xl = packLinkFor(x.id), mine = String(x.id) === me;
      const sub = isLead ? [pkvEvery(xl), xl.window > 0 ? t("pkve_lasts").replace("{n}", xl.window) : ""].filter(Boolean).join(" · ") : t("pkve_same_as").replace("{pack}", L.title || "");
      const tag = isLead ? `<em class="pkve-tg lead">${esc(t("pkve_leads"))}</em>` : mine ? `<em class="pkve-tg">${esc(t("pkve_this"))}</em>` : "";
      return `<button type="button" class="pkvp-r pkvp-pk${mine ? " on" : ""}" ${mine ? "" : `data-pkvevgo="${esc(String(x.id))}"`}><span class="pkvp-ic">${pkbIcon(x, xl) || "&#127873;"}</span><span class="pkvp-t"><b>${esc(x.title || "")}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</span>${tag || (mine ? "" : `<span class="pkvp-ck" aria-hidden="true">&#8250;</span>`)}</button>`;
    };
    const canAdd = pkbCanLead(L);
    ov.querySelector(".pkvp-l").innerHTML = `<div class="pkve-k">${esc(t("pkve_name"))}</div>
      <label class="pkvp-q pkve-nm"><span aria-hidden="true">&#128279;</span><input type="text" data-pkvevname value="${esc(own)}" placeholder="${esc(def)}" maxlength="80" autocomplete="off" /></label>
      <p class="pkve-tip">${esc(t("pkve_name_hint"))}</p>
      <div class="pkve-k">${esc(t("pkve_in"))} <small>${inf.fols.length + 1}</small></div>
      ${row(L, true)}${inf.fols.map((x) => row(x, false)).join("")}
      ${canAdd ? `<button type="button" class="pkve-add" data-pkvevadd>+ ${esc(t("pkv_ev_add"))}</button>` : ""}
      <p class="pkve-tip">${esc(inf.mode === "f" ? t("pkve_set_on").replace("{pack}", L.title || "") : t("pkve_set_here"))}</p>
      <button type="button" class="pkve-leave" data-pkvevleave>${esc(t("pkve_leave"))}</button>
      <p class="pkve-tip c">${esc(inf.mode === "f" ? t("pkve_leave_f").replace("{pack}", tb.title || "") : t("pkve_leave_l"))}</p>`;
  }
  function pkvUsedClose() { const o = document.getElementById("pkvUsedSheet"); if (o) o.remove(); }
  // The small sheets over the owner window (Used for, Packs with this event):
  // Esc / phone Back close only the sheet (PKB_HOOK.sheetOpen / closeSheet).
  let PKX_STATE = null;
  function pkvEvClose() { listEl.querySelectorAll(".pkv-evov").forEach((o) => { o.hidden = true; }); }
  const pkxOpen = () => !!(document.getElementById("pkvUsedSheet") || listEl.querySelector(".pkv-evov:not([hidden])") || pkvPickIsOpen());
  function pkxCloseAll() { pkvUsedClose(); pkvEvClose(); pkvPickClose(); pkvGiftClose(); const st = PKX_STATE; PKX_STATE = null; return st; }
  function pkvUsedOpen(panel) {
    pkvUsedClose();
    PKX_STATE = history.state;
    const pages = pkvUsedPages(panel);
    const ov = document.createElement("div");
    ov.id = "pkvUsedSheet";
    ov.className = "modal-overlay pkx-ov";
    ov.innerHTML = `<div class="modal-box pkx-sh" role="dialog" aria-label="${esc(t("pkv_used"))}"><div class="pkx-gr"></div><div class="pkx-h"><b>${esc(t("pkv_used"))}</b>${closeXHtml("data-pkvuclose", "pkx-x")}</div><p class="pkx-s">${esc(t("pkv_used_info"))} ${esc(t("cs_used_note"))}</p>
      <div class="pkx-l">${pages.map((x) => { const pic = pkvPagePic(x.k); return `<label class="pkx-r${x.on ? " on" : ""}">${pic ? `<img src="${esc(pic)}" alt="" />` : `<span class="pkx-ph"></span>`}<span>${esc(x.n)}</span><input type="checkbox" data-pkvug="${esc(x.k)}" ${x.on ? "checked" : ""} /></label>`; }).join("")}</div>
      <button type="button" class="pkx-done" data-pkvuclose>${esc(t("pkv_done"))}</button></div>`;
    document.body.appendChild(ov);
    ov.addEventListener("click", (e) => { if (e.target === ov || e.target.closest("[data-pkvuclose]")) pkvUsedClose(); });
    ov.addEventListener("change", (e) => {
      const cb = e.target.closest("[data-pkvug]");
      if (!cb) return;
      const real = pages.find((x) => x.k === cb.dataset.pkvug);
      if (real && real.el.isConnected) { real.el.checked = cb.checked; real.el.dispatchEvent(new Event("change", { bubbles: true })); }
      cb.closest(".pkx-r").classList.toggle("on", cb.checked);
      pkvUsedSync(panel);
    });
  }
  // ---- Pack settings pickers in the site's look (owner approved mock-ups
  // pickers / calendar, 30 Nov 2026; step 143): the selects How it's bought,
  // Comes back, Same dates as and Group, and the Next on date, open a site
  // sheet instead of the phone's own picker. The real <select> / date box
  // stay (hidden) and get the value + a change event, so saving is unchanged.
  const PKV_PICK_SEL = "select[data-pkbhow], select[data-packreset], select[data-pkdatewith], select[data-pkvgrpsel]";
  const PKV_HOW_SUB = { any: "pkvp_any", tiers: "pkvp_tiers", choice: "pkvp_choice", picks: "pkvp_picks" };
  let PKV_PICK = null; // { el, q, open: Set, more: Set } (Same dates as)
  let PKV_CAL = null; // { el, m: first of the month shown (UTC), v: picked day key }
  const pkvPickClose = () => { const o = document.getElementById("pkvPickSheet"); if (o) o.remove(); PKV_PICK = null; const c = document.getElementById("pkvCalSheet"); if (c) c.remove(); PKV_CAL = null; };
  const pkvPickIsOpen = () => !!(document.getElementById("pkvPickSheet") || document.getElementById("pkvCalSheet"));
  function pkvPickLabel(el) {
    if (el.matches("input[type=date]")) { const d = packParseDay(packValidDay(el.value)); return d ? pkfMd(d) : t("pkvp_pick_date"); }
    const o = el.options[el.selectedIndex];
    return o ? o.textContent.trim() : "";
  }
  // Puts a site button in front of each select / the date box (once).
  function pkvPickWire(panel) {
    const list = [...panel.querySelectorAll(PKV_PICK_SEL), ...panel.querySelectorAll("input[type=date][data-packanchor]")];
    list.forEach((el) => {
      if (el.dataset.pkvw || el.disabled || el.type === "hidden") return;
      el.dataset.pkvw = "1";
      const b = document.createElement("button");
      b.type = "button";
      b.className = "pkv-pkb keep-w";
      b.dataset.pkvpick = "1";
      el.insertAdjacentElement("beforebegin", b);
      el.classList.add("pkv-pkhid");
      b._pkvEl = el;
    });
    pkvPickSync(panel);
    if (!panel._pkvPickSync) { panel._pkvPickSync = true; panel.addEventListener("change", () => setTimeout(() => pkvPickSync(panel), 0)); }
  }
  function pkvPickSync(panel) {
    panel.querySelectorAll("[data-pkvpick]").forEach((b) => {
      const el = b._pkvEl;
      if (!el || !el.isConnected) return;
      b.innerHTML = `<span>${esc(pkvPickLabel(el))}</span><span class="car" aria-hidden="true">${el.matches("input[type=date]") ? "&#128197;" : "&#9662;"}</span>`;
      b.style.display = el.style.display === "none" ? "none" : "";
      b.disabled = el.disabled;
    });
  }
  // Free gift (owner, 2 Dec 2026): items the game gives without a buy, every day the pack
  // is on sale or once each time it comes. Saved as `freeGift` on the pack's link.
  function pkvGiftLabel(id) {
    const g = packLinkFor(id).freeGift;
    if (!g) return esc(t("pkv_daily_none"));
    const ks = Object.keys(g.items), one = ks.length === 1;
    const what = one ? `${pkIconHtml(ks[0]) ? `<span class="pkv-gic">${pkIconHtml(ks[0])}</span>` : ""}${esc(Number(g.items[ks[0]]).toLocaleString())} ${esc(dataName(ks[0]) || ks[0])}` : esc(t("pkv_gift_items").replace("{n}", ks.length));
    return `${what} · ${esc(t(g.when === "run" ? "pkv_gift_run" : "pkv_gift_day"))} &#8250;`;
  }
  let PKV_GIFT = null; // { id, items: [[name, qty]], when, pick, q }
  const pkvGiftClose = () => { const o = document.getElementById("pkvGiftSheet"); if (o) o.remove(); PKV_GIFT = null; };
  function pkvGiftOpen(id, mine) {
    pkvGiftClose();
    const lk0 = packLinkFor(id), g = mine ? lk0.freeGiftBase : lk0.freeGift;
    const my = mine ? packMyGifts()[String(id)] || {} : null;
    PKV_GIFT = { id: String(id), mine: !!mine, items: g ? Object.entries(g.items).map(([n, v]) => [n, my && n in my ? Number(my[n]) || 0 : v]) : [], when: g ? g.when : "day", pick: false, q: "" };
    const ov = document.createElement("div");
    ov.id = "pkvGiftSheet";
    ov.className = "modal-overlay pkx-ov pkvp-ov";
    document.body.appendChild(ov);
    pkvGiftDraw();
    ov.addEventListener("click", (e) => {
      const st = PKV_GIFT;
      if (!st) return;
      if (e.target === ov || e.target.closest("[data-pkvgclose]")) { pkvGiftClose(); return; }
      const x = e.target.closest("[data-pkvgx]");
      if (x) { st.items.splice(Number(x.dataset.pkvgx), 1); pkvGiftDraw(); return; }
      if (e.target.closest("[data-pkvgadd]")) { st.pick = true; st.q = ""; pkvGiftDraw(); return; }
      if (e.target.closest("[data-pkvgback]")) { st.pick = false; pkvGiftDraw(); return; }
      const o = e.target.closest("[data-pkvgopt]");
      if (o) { const n = o.dataset.pkvgopt; if (!st.items.some((it) => it[0] === n)) st.items.push([n, 1]); st.pick = false; pkvGiftDraw(); return; }
      const w = e.target.closest("[data-pkvgw]");
      if (w) { st.when = w.dataset.pkvgw; pkvGiftDraw(); return; }
      if (e.target.closest("[data-pkvgsave]")) { pkvGiftSave(); return; }
      if (e.target.closest("[data-pkvgreset]")) { const all = packMyGifts(); delete all[st.id]; packSaveMyGifts(all); pkvGiftClose(); pkbInfoDraw(); return; }
    });
    ov.addEventListener("input", (e) => {
      const st = PKV_GIFT;
      if (!st) return;
      const qi = e.target.closest("[data-pkvgq]");
      if (qi) { st.items[Number(qi.dataset.pkvgq)][1] = Math.max(0, Number(String(qi.value).replace(/[^\d.]/g, "")) || 0); const sm = ov.querySelector(".pkvg-sum"); if (sm) sm.innerHTML = pkvGiftSum(); return; }
      if (e.target.matches("[data-pkvgsearch]")) { st.q = e.target.value.trim().toLowerCase(); const l = ov.querySelector(".pkvg-pl"); if (l) l.innerHTML = pkvGiftPickList(); }
    });
  }
  function pkvGiftPickList() {
    const st = PKV_GIFT, have = new Set(st.items.map((it) => it[0]));
    return packResourceChoices().filter((n) => !have.has(n) && (!st.q || String(dataName(n) || n).toLowerCase().includes(st.q) || n.toLowerCase().includes(st.q))).map((n) => `<button type="button" class="pk-sheet-o" data-pkvgopt="${esc(n)}"><span class="pk-sheet-ic">${pkIconHtml(n)}</span><span>${esc(dataName(n) || n)}</span></button>`).join("") || `<div class="meta" style="padding:10px;">—</div>`;
  }
  function pkvGiftSum() {
    const st = PKV_GIFT, items = st.items.filter((it) => it[1] > 0);
    if (!items.length) return esc(t("pkv_gift_none"));
    const lk = packLinkFor(st.id);
    if (st.when === "run") return esc(t("pkv_gift_sum_run").replace("{o}", (packSaleInfo(st.id).often || "").toLowerCase() || t("pkv_gift_w_run").toLowerCase()));
    const d = Number(lk.window) > 0 ? Math.floor(Number(lk.window)) : 0;
    if (!d) return esc(t("pkv_gift_sum_daily"));
    if (items.length === 1) return `${pkIconHtml(items[0][0]) ? `<span class="pkv-gic">${pkIconHtml(items[0][0])}</span>` : ""}${esc(t("pkv_gift_sum_day1").replace("{q}", (items[0][1] * d).toLocaleString()).replace("{item}", dataName(items[0][0]) || items[0][0]).replace("{d}", d))}`;
    return esc(t("pkv_gift_sum_day").replace("{d}", d));
  }
  function pkvGiftDraw() {
    const st = PKV_GIFT, ov = document.getElementById("pkvGiftSheet");
    if (!st || !ov) return;
    const head = `<div class="pkx-gr"></div><div class="pkx-h"><b>${esc(st.pick ? t("pkv_gift_pick") : t("pkv_gift"))}</b>${closeXHtml("data-pkvgclose", "pkx-x")}</div>`;
    if (st.pick) {
      ov.innerHTML = `<div class="modal-box pkx-sh pkvp-sh pkvg" role="dialog" aria-label="${esc(t("pkv_gift_pick"))}">${head}<input type="search" class="pkvg-s" data-pkvgsearch placeholder="${esc(t("pk_search_items"))}" autocomplete="off" /><div class="pkx-l pkvp-l pkvg-pl">${pkvGiftPickList()}</div><button type="button" class="pkx-done" data-pkvgback>${esc(t("cancel"))}</button></div>`;
      return;
    }
    const rows = st.items.map(([n, v], i) => `<div class="pkvg-r"><span class="pkvg-ic">${pkIconHtml(packResourceByName(n) || n) || "&#127873;"}</span><b>${esc(dataName(n) || n)}</b><input inputmode="numeric" class="keep-w" data-pkvgq="${i}" value="${esc(String(v))}" aria-label="${esc(dataName(n) || n)}" />${st.mine ? "" : closeXHtml(`data-pkvgx="${i}"`, "pkvg-x")}</div>`).join("");
    if (st.mine) {
      const has = !!packMyGifts()[st.id];
      ov.innerHTML = `<div class="modal-box pkx-sh pkvp-sh pkvg" role="dialog" aria-label="${esc(t("pkv_gift"))}">${head}<div class="pkx-l pkvp-l"><p class="pkvg-d">${esc(t("pkv_gift_mine"))}</p><div class="pkvg-hd">${esc(t("pkv_gift_items_h"))}</div>${rows}<div class="pkvg-sum">${pkvGiftSum()}</div></div><div class="pkvg-f">${has ? `<button type="button" class="pkvg-b" data-pkvgreset>${esc(t("pack_my_edits_reset"))}</button>` : `<button type="button" class="pkvg-b" data-pkvgclose>${esc(t("cancel"))}</button>`}<button type="button" class="pkvg-b pkvg-sv" data-pkvgsave>${esc(t("pkv_save"))}</button></div></div>`;
      return;
    }
    const seg = ["day", "run"].map((k) => `<button type="button" class="${st.when === k ? "on" : ""}" data-pkvgw="${k}" aria-pressed="${st.when === k}">${st.when === k ? "&#10003; " : ""}${esc(t(k === "day" ? "pkv_gift_w_day" : "pkv_gift_w_run"))}</button>`).join("");
    ov.innerHTML = `<div class="modal-box pkx-sh pkvp-sh pkvg" role="dialog" aria-label="${esc(t("pkv_gift"))}">${head}<div class="pkx-l pkvp-l"><p class="pkvg-d">${esc(t("pkv_gift_info"))}</p><div class="pkvg-hd">${esc(t("pkv_gift_items_h"))}</div>${rows}<button type="button" class="pkvg-add" data-pkvgadd>+ ${esc(t("pkv_item_w"))}</button><div class="pkvg-hd">${esc(t("pkv_gift_when"))}</div><div class="pkvg-seg">${seg}</div><div class="pkvg-sum">${pkvGiftSum()}</div></div><div class="pkvg-f"><button type="button" class="pkvg-b" data-pkvgclose>${esc(t("cancel"))}</button><button type="button" class="pkvg-b pkvg-sv" data-pkvgsave>${esc(t("pkv_save"))}</button></div></div>`;
  }
  function pkvGiftSave() {
    const st = PKV_GIFT;
    if (!st) return;
    if (st.mine) {
      const all = packMyGifts(), base = packLinkFor(st.id).freeGiftBase || { items: {} }, m = {};
      st.items.forEach(([n, v]) => { if (Number(v) !== Number(base.items[n])) m[n] = Math.max(0, Number(v) || 0); });
      if (Object.keys(m).length) all[st.id] = m; else delete all[st.id];
      packSaveMyGifts(all);
      pkvGiftClose();
      pkbInfoDraw();
      toast(t("pkv_gift_saved"));
      return;
    }
    const items = {};
    st.items.forEach(([n, v]) => { if (v > 0) items[n] = v; });
    PACK_LINKS[st.id] = PACK_LINKS[st.id] || { pages: [], priceCol: 0, cols: {} };
    if (Object.keys(items).length) PACK_LINKS[st.id].freeGift = { items, when: st.when }; else delete PACK_LINKS[st.id].freeGift;
    const id = st.id;
    pkvGiftClose();
    savePackLinks();
    document.querySelectorAll(`[data-pkvgift="${window.CSS.escape(id)}"]`).forEach((b) => { b.innerHTML = pkvGiftLabel(id); });
    toast(t("pkv_gift_saved"));
  }
  function pkvSheet(id, title, inner, foot) {
    const ov = document.createElement("div");
    ov.id = id;
    ov.className = "modal-overlay pkx-ov pkvp-ov";
    ov.innerHTML = `<div class="modal-box pkx-sh pkvp-sh" role="dialog" aria-label="${esc(title)}"><div class="pkx-gr"></div><div class="pkx-h"><b>${esc(title)}</b>${closeXHtml("data-pkvpclose", "pkx-x")}</div><div class="pkx-l pkvp-l">${inner}</div>${foot || ""}</div>`;
    document.body.appendChild(ov);
    return ov;
  }
  function pkvPickOpen(el) {
    pkvPickClose();
    PKX_STATE = history.state;
    if (el.matches("input[type=date]")) { pkvCalOpen(el); return; }
    const row = el.closest(".bset-row"), lab = row && row.querySelector(".bset-l");
    const title = lab ? (lab.childNodes[0] && lab.childNodes[0].nodeType === 3 ? lab.childNodes[0].textContent : lab.textContent).trim() : "";
    if (el.matches("[data-pkdatewith]")) { PKV_PICK = { el, q: "", open: null, more: new Set() }; const ov = pkvSheet("pkvPickSheet", title, ""); pkvPickDraw(); pkvPickEvents(ov); return; }
    const how = el.matches("[data-pkbhow]");
    const opts = [...el.options].filter((o) => !o.disabled);
    const inner = opts.map((o) => { const on = o.value === el.value, sub = how && PKV_HOW_SUB[o.value] ? t(PKV_HOW_SUB[o.value]) : ""; return `<button type="button" class="pkvp-r${on ? " on" : ""}" data-pkvpv="${esc(o.value)}"><span class="pkvp-t"><b>${esc(o.textContent.trim())}</b>${sub ? `<small>${esc(sub)}</small>` : ""}</span><span class="pkvp-ck" aria-hidden="true">${on ? "&#10003;" : ""}</span></button>`; }).join("") + (how ? `<p class="pkvp-tip">${esc(t("pkvp_tap"))}</p>` : "");
    const ov = pkvSheet("pkvPickSheet", title, inner);
    PKV_PICK = { el };
    pkvPickEvents(ov);
  }
  function pkvPickSet(el, v) {
    pkvPickClose();
    if (el.value === v) return;
    el.value = v;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    const pnl = el.closest(".pkb-panel");
    if (pnl) pkvPickSync(pnl);
  }
  function pkvPickEvents(ov) {
    ov.addEventListener("click", (e) => {
      if (e.target === ov || e.target.closest("[data-pkvpclose]")) { pkvPickClose(); return; }
      const st = PKV_PICK;
      if (!st) return;
      if (st.ev && pkvEvtClick(e, st.ev)) return;
      const r = e.target.closest("[data-pkvpv]");
      if (r) { pkvPickSet(st.el, r.dataset.pkvpv); return; }
      const g = e.target.closest("[data-pkvpg]");
      if (g) { const k = g.dataset.pkvpg; if (st.open.has(k)) st.open.delete(k); else st.open.add(k); pkvPickDraw(); return; }
      const m = e.target.closest("[data-pkvpm]");
      if (m) { st.more.add(m.dataset.pkvpm); pkvPickDraw(); }
    });
    ov.addEventListener("change", (e) => { if (e.target.matches("[data-pkvevname]") && PKV_PICK && PKV_PICK.ev) pkvEvtName(e.target, PKV_PICK.ev); });
    ov.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("[data-pkvevname]")) { e.preventDefault(); e.target.blur(); } });
    ov.addEventListener("input", (e) => {
      if (!e.target.matches("[data-pkvpq]") || !PKV_PICK) return;
      PKV_PICK.q = e.target.value;
      pkvPickDraw(true);
    });
  }
  // Event sheet buttons: open a pack, add packs, leave the event, the name box.
  function pkvEvtClick(e, ev) {
    const go = e.target.closest("[data-pkvevgo]");
    if (go) { pkvPickClose(); pkbOpen(go.dataset.pkvevgo); return true; }
    if (e.target.closest("[data-pkvevadd]")) { const L = ev.inf.mode === "o" ? ev.tb : ev.inf.lead; pkvPickClose(); pkbEvAddSheet(L); return true; }
    if (e.target.closest("[data-pkvevleave]")) { pkvPickClose(); pkvEvtLeave(ev); return true; }
    return false;
  }
  function pkvEvtLeave(ev) {
    const sel = ev.panel && ev.panel.querySelector("select[data-pkdatewith]");
    if (ev.inf.mode === "f" && sel) { sel.value = ""; sel.dispatchEvent(new Event("change", { bubbles: true })); return; }
    // A leader: the packs that follow it go back to their own dates (as unticking
    // them all in "+ Add packs" did).
    const L = String(ev.inf.lead.id);
    if (ev.inf.mode === "f") { const id = String(ev.tb.id); if (PACK_LINKS[id]) delete PACK_LINKS[id].dateWith; }
    else Object.keys(PACK_LINKS || {}).forEach((k) => { const y = PACK_LINKS[k]; if (k !== L && y && String(y.dateWith || "") === L) delete y.dateWith; });
    PACK_PLAN_CACHE.clear(); PACK_EARLIEST_CACHE.clear(); PACK_TABLES_CACHE = PACK_TABLES_STASH = null;
    savePackLinks();
    renderAll();
  }
  function pkvEvtName(input, ev) {
    const L = String(ev.inf.lead.id), v = input.value.trim().replace(/\s+/g, " ");
    PACK_LINKS[L] = PACK_LINKS[L] || { pages: [], priceCol: 0, cols: {} };
    if (!v || v === input.placeholder) delete PACK_LINKS[L].eventName; else PACK_LINKS[L].eventName = v;
    input.value = PACK_LINKS[L].eventName || "";
    renderMyPackDates(document.getElementById("packsMyDates"), tables, true);
    savePackLinks();
    pkvEvtSync(ev.panel);
  }
  // Same dates as: search, "— Its own dates" first, packs by category.
  function pkvPickDraw(keepQ) {
    const st = PKV_PICK, ov = document.getElementById("pkvPickSheet");
    if (!st || !ov) return;
    const el = st.el, cur = el ? el.value : "", q = String(st.q || "").trim().toLowerCase();
    const ev = st.ev || null;
    const opts = el ? [...el.options].filter((o) => o.value) : [];
    const items = opts.map((o) => { const tb = tables.find((x) => String(x.id) === o.value), lk = tb ? packLinkFor(tb.id) : {}; return { v: o.value, n: o.textContent.trim(), tb, lk, g: String(lk.group || "") || t("packs_filter_none") }; })
      .filter((x) => !q || x.n.toLowerCase().includes(q) || (x.tb && typeof pkbMatch === "function" && pkbMatch(x.tb, q)));
    const order = categoryOrder();
    const groups = [];
    // Event sheet (own dates): events (packs that lead others) first, then single packs.
    // Real events only (owner, 30 Nov 2026): a leader counts when at least one
    // follower isn't a table of its own option set (Artisans Trove, Dawn Market …).
    const evReal = (v) => { const ls = packLinkSetOf(v); return pkvEvtFols(v).some((f) => !ls || packLinkSetOf(f.id) !== ls); };
    const evItems = ev ? items.filter((x) => evReal(x.v)) : [];
    const single = ev ? items.filter((x) => !evItems.includes(x) && !packDateLeaderShown(x.v)) : items;
    single.forEach((x) => { let g = groups.find((y) => y.k === x.g); if (!g) { g = { k: x.g, list: [] }; groups.push(g); } g.list.push(x); });
    groups.sort((a, b) => { const ia = order.indexOf(a.k), ib = order.indexOf(b.k); return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib); });
    if (!st.open) { st.open = new Set(ev ? ["__ev"] : groups.slice(0, 3).map((g) => g.k)); const sel = items.find((x) => x.v === cur); if (sel) st.open.add(sel.g); }
    const sub = (x) => { const r = Number(x.lk.reset); return r > 0 && r < PACK_ONE_TIME_DAYS ? packEveryText(r, x.lk.resetDay) : ""; };
    const row = (v, pic, n, sm, on) => `<button type="button" class="pkvp-r pkvp-pk${on ? " on" : ""}" data-pkvpv="${esc(v)}"><span class="pkvp-ic">${pic}</span><span class="pkvp-t"><b>${esc(n)}</b>${sm ? `<small>${esc(sm)}</small>` : ""}</span><span class="pkvp-ck" aria-hidden="true">${on ? "&#10003;" : ""}</span></button>`;
    let h = q || ev ? "" : row("", "&#128197;", t("pkvp_own_dates"), t("pkvp_own_dates_sub"), !cur);
    if (ev && evItems.length) {
      const open = q || st.open.has("__ev");
      h += `<button type="button" class="pkvp-gh" data-pkvpg="__ev" aria-expanded="${open ? "true" : "false"}"><span>${esc(t("pkve_events"))}</span><small>${evItems.length}</small><i aria-hidden="true">${open ? "&#9662;" : "&#9656;"}</i></button>`;
      if (open) h += evItems.map((x) => { const n = pkvEvtFols(x.v).length + 1, bits = [t("pkve_packs").replace("{n}", n), sub(x), t("pkve_led_by").replace("{pack}", x.n)].filter(Boolean).join(" \u00b7 "); return row(x.v, (x.tb && pkbIcon(x.tb, x.lk)) || "&#127873;", `\u{1F517} ${x.tb ? packEventName(x.tb, tables) : x.n}`, bits, false); }).join("");
    }
    if (ev && groups.length) h += `<div class="pkve-k pkve-or">${esc(t("pkve_or_follow"))}</div>`;
    h += groups.map((g) => {
      const open = q || st.open.has(g.k), all = q || st.more.has(g.k), show = all ? g.list : g.list.slice(0, 4);
      return `<button type="button" class="pkvp-gh" data-pkvpg="${esc(g.k)}" aria-expanded="${open ? "true" : "false"}"><span>${esc(g.k)}</span><small>${g.list.length}</small><i aria-hidden="true">${open ? "&#9662;" : "&#9656;"}</i></button>${open ? show.map((x) => row(x.v, (x.tb && pkbIcon(x.tb, x.lk)) || "&#127873;", x.n, sub(x), x.v === cur)).join("") + (show.length < g.list.length ? `<button type="button" class="pkvp-more" data-pkvpm="${esc(g.k)}">${esc(t("pkb_show_more").replace("{n}", g.list.length - show.length))}</button>` : "") : ""}`;
    }).join("");
    if (!h) h = `<p class="pkvp-tip">${esc(t("pkvp_none"))}</p>`;
    if (ev && !q && pkbCanLead(ev.tb)) h += `<div class="pkve-start"><b>${esc(t("pkve_start"))}</b><small>${esc(t("pkve_start_sub").replace("{pack}", ev.tb.title || ""))}</small><button type="button" class="btn" data-pkvevadd>+ ${esc(t("pkv_ev_add"))}</button></div>`;
    const l = ov.querySelector(".pkvp-l");
    const top = ev ? (() => { const lk = packLinkFor(ev.tb.id); return `<div class="pkve-own">&#128197; <b>${esc(t("pkve_own"))}</b>${pkvEvery(lk) ? ` &middot; ${esc(pkvEvery(lk))}` : ""} &middot; ${esc(t("pkve_set_above"))}</div><div class="pkve-k">${esc(t("pkve_join"))}</div><p class="pkve-tip">${esc(t("pkve_join_sub"))}</p>`; })() : "";
    if (!keepQ || !ov.querySelector("[data-pkvpq]")) {
      if (ev && !el) { l.innerHTML = top + `<div class="pkvp-list">${h}</div>`; return; }
      l.innerHTML = top + `<label class="pkvp-q"><span aria-hidden="true">&#128269;</span><input type="search" data-pkvpq placeholder="${esc(t("pkvp_search"))}" value="${esc(st.q || "")}" /></label><div class="pkvp-list">${h}</div>`;
    } else l.querySelector(".pkvp-list").innerHTML = h;
  }
  // Next on: a month calendar like the Pack calendar (events, Lucky Wheel, new Gen).
  function pkvCalOpen(el) {
    const v = packValidDay(el.value) || "", d0 = packParseDay(v) || packStartOfToday();
    PKV_CAL = { el, v, m: new Date(Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), 1)) };
    const row = el.closest(".bset-row"), lab = row && row.querySelector(".bset-l");
    const ov = pkvSheet("pkvCalSheet", lab ? lab.textContent.trim() : t("pack_next_on"), "", `<div class="pkvc-ft"><button type="button" class="btn" data-pkvcclear>${esc(t("pkvp_clear"))}</button><button type="button" class="btn" data-pkvpclose>${esc(t("cancel"))}</button><button type="button" class="btn pkvc-set" data-pkvcset>${esc(t("pkvp_set"))}</button></div>`);
    ov.classList.add("pkvc-ov");
    pkvCalDraw();
    ov.addEventListener("click", (e) => {
      const st = PKV_CAL;
      if (e.target === ov || e.target.closest("[data-pkvpclose]")) { pkvPickClose(); return; }
      if (!st) return;
      const nav = e.target.closest("[data-pkvcm]");
      if (nav) { st.m = new Date(Date.UTC(st.m.getUTCFullYear(), st.m.getUTCMonth() + Number(nav.dataset.pkvcm), 1)); pkvCalDraw(); return; }
      const day = e.target.closest("[data-pkvcd]");
      if (day) { st.v = day.dataset.pkvcd; const dd = packParseDay(st.v); if (dd.getUTCMonth() !== st.m.getUTCMonth()) st.m = new Date(Date.UTC(dd.getUTCFullYear(), dd.getUTCMonth(), 1)); pkvCalDraw(); return; }
      if (e.target.closest("[data-pkvcclear]")) { pkvPickSet(st.el, ""); return; }
      if (e.target.closest("[data-pkvcset]")) { if (st.v) pkvPickSet(st.el, st.v); else pkvPickClose(); }
    });
  }
  function pkvCalDraw() {
    const st = PKV_CAL, ov = document.getElementById("pkvCalSheet");
    if (!st || !ov) return;
    const D = 86400000, m0 = st.m, y = m0.getUTCFullYear(), mo = m0.getUTCMonth();
    const mEnd = new Date(Date.UTC(y, mo + 1, 0)), start = new Date(m0.getTime() - ((m0.getUTCDay() + 6) % 7) * D);
    const weeks = Math.ceil((mEnd.getTime() - start.getTime()) / D / 7 + 1 / 7);
    const end = new Date(start.getTime() + (weeks * 7 - 1) * D);
    const today = packDayKey(packStartOfToday());
    const marks = {}; const add = (d, k) => { const key = packDayKey(d); (marks[key] = marks[key] || []).push(k); };
    const evIn = [];
    GAME_EVENTS.forEach((ev) => { try { gameEventStarts(ev, start, end).forEach((d) => { if (d >= start && d <= end) { add(d, { ev: ev.key }); if (d.getUTCMonth() === mo) evIn.push({ d, n: ev.name, c: gameEventColor(ev.key) }); } }); } catch { /* event without dates */ } });
    try { heroWheels(start, end).forEach((w) => { const n = Math.max(1, Number(w.ev.wheelDays) || 1); for (let i = 0; i < n; i++) { const d = new Date(w.day.getTime() + i * D); if (d <= end) add(d, { wheel: 1 }); } }); } catch { /* no wheels */ }
    let gens = [];
    try { gens = packStateDates().filter((d) => d >= start && d <= end); } catch { gens = []; }
    gens.forEach((d) => { add(d, { gen: 1 }); if (d.getUTCMonth() === mo) { const g = packStateGenOf(d); evIn.push({ d, n: `★ ${g != null ? t("tl_gen").replace("{g}", g) : t("pkvp_new_gen")}`, c: "#facc15" }); } });
    evIn.sort((a, b) => a.d - b.d);
    const loc = LANG === "en" ? undefined : LANG;
    const fmt = (d, o) => { try { return d.toLocaleDateString(loc, { ...o, timeZone: "UTC" }); } catch { return packDayKey(d); } };
    const wk = [...Array(7)].map((_, i) => fmt(new Date(Date.UTC(2026, 10, 30 + i)), { weekday: "short" }));
    let cells = "";
    for (let i = 0; i < weeks * 7; i++) {
      const d = new Date(start.getTime() + i * D), k = packDayKey(d), mk = marks[k] || [];
      const dots = mk.filter((x) => x.ev).map((x) => `<i style="background:${esc(gameEventColor(x.ev))}"></i>`).join("") + (mk.some((x) => x.wheel) ? `<em aria-hidden="true">&#127905;</em>` : "");
      cells += `<button type="button" class="pkvc-d${d.getUTCMonth() !== mo ? " out" : ""}${k === today ? " tdy" : ""}${k === st.v ? " on" : ""}" data-pkvcd="${k}">${mk.some((x) => x.gen) ? `<span class="pkvc-st" aria-hidden="true">&#9733;</span>` : ""}<b>${d.getUTCDate()}</b><span class="pkvc-dt">${dots}</span></button>`;
    }
    const evs = GAME_EVENTS.map((ev) => `<span><i style="background:${esc(gameEventColor(ev.key))}"></i>${esc(ev.name)}</span>`).join("");
    const legend = `<div class="pkvc-lg"><span><i class="lt"></i>${esc(t("pcl_today"))}</span><span><i class="lp"></i>${esc(t("pkvp_picked_w"))}</span>${evs}<span>&#127905; ${esc(t("pack_cal_wheel"))}</span><span><b class="pkvc-gs">&#9733;</b> ${esc(t("pkvp_new_gen"))}</span></div>`;
    const month = evIn.length ? `<div class="pkvc-mo">${esc(t("pkvp_this_month"))} ${evIn.map((x) => `<b style="color:${esc(x.c)}">${esc(x.n)}</b> ${x.d.getUTCDate()}`).join(" &middot; ")}</div>` : "";
    const pk = st.v ? packParseDay(st.v) : null;
    const pnl = st.el.closest(".pkb-panel"), lk = (pnl && packLinkFor(pnl.dataset.pkid)) || {};
    const r = Number(lk.reset);
    const then = pk && r > 0 && r < PACK_ONE_TIME_DAYS ? ` &middot; ${esc(t("pkvp_then").replace("{e}", packEveryText(r, st.v).toLowerCase()))}` : "";
    const picked = `<div class="pkvc-pk">${pk ? `${esc(t("pkvp_picked"))} <b>${esc(fmt(pk, { weekday: "short", month: "short", day: "numeric" }))}</b>${then}` : esc(t("pkvp_pick_date"))}</div>`;
    ov.querySelector(".pkvp-l").innerHTML = `<div class="pkvc-mh"><button type="button" data-pkvcm="-1" aria-label="&lsaquo;">&lsaquo;</button><b>${esc(fmt(m0, { month: "long", year: "numeric" }))}</b><button type="button" data-pkvcm="1" aria-label="&rsaquo;">&rsaquo;</button></div><div class="pkvc-g">${wk.map((w) => `<em>${esc(w)}</em>`).join("")}${cells}</div>${month}${legend}${picked}`;
  }
  // New Gen packs (owner, 30 Nov 2026; step 143): "Comes back: With every new Gen",
  // the "Next on" row set by the new heroes (grey) and the next two runs (display only).
  const pkfMd = (d) => { try { return d.toLocaleDateString(LANG === "en" ? undefined : LANG, { month: "short", day: "numeric", timeZone: "UTC" }); } catch { return packDayKey(d); } };
  // New Gen packs: the "Next on" row is set by the new heroes (grey) and the next two runs.
  function pkfNgHtml(id, link) {
    const D = 86400000, t0 = packStartOfToday(), off = Number(packNewGenOffset(id)) || 0, win = Math.max(1, Math.round(Number(link.window) || 28));
    const gens = packStateDates("gen").map((d) => ({ g: packStateGenOf(d), d }));
    const runs = gens.map((x) => ({ g: x.g, gd: x.d, s: new Date(x.d.getTime() + off * D), e: new Date(x.d.getTime() + (off + win - 1) * D) })).filter((r) => r.e >= t0).slice(0, 2);
    const rng = (r) => `${pkfMd(r.s)} – ${pkfMd(r.e)}`;
    const next = runs[0] ? runs[0].s : link.resetDay ? packParseDay(link.resetDay) : null;
    return {
      btn: `<span class="pkf-ng" data-pkfng>${esc(next ? pkfMd(next) : "—")}<small>${esc(t("pkf_ng_set"))}</small></span>`,
      prev: runs.length ? `<div class="pkf-prev" data-pkfprev>${esc(runs[1] ? t("pkf_prev").replace("{a}", rng(runs[0])).replace("{b}", rng(runs[1])) : t("pkf_prev1").replace("{a}", rng(runs[0])))}${runs.some((r) => r.g != null) ? `<small>${esc(runs.filter((r) => r.g != null).map((r) => t("pkf_ng_comes").replace("{g}", r.g).replace("{d}", pkfMd(r.gd))).join(", "))}</small>` : ""}</div>` : "",
    };
  }
  // Lucky Wheel packs (step 147): "Comes back: With every Lucky Wheel", the "Next on"
  // row set by the wheels (grey) and the next two runs (display only).
  function pkfWheelHtml() {
    const t0 = packStartOfToday(), n = lwWheelDays();
    const ws = heroWheels(new Date(t0.getTime() - (n - 1) * 86400000), new Date(t0.getTime() + 80 * 86400000)).map((w) => ({ s: w.day, e: new Date(w.day.getTime() + (n - 1) * 86400000) })).filter((w) => w.e >= t0).slice(0, 2);
    const rng = (r) => `${pkfMd(r.s)} – ${pkfMd(r.e)}`;
    return {
      btn: `<span class="pkf-ng" data-pkfng>${esc(ws[0] ? pkfMd(ws[0].s) : "—")}<small>${esc(t("pkw_wheel_set"))}</small></span>`,
      prev: ws.length ? `<div class="pkf-prev" data-pkfprev>${esc(ws[1] ? t("pkf_prev").replace("{a}", rng(ws[0])).replace("{b}", rng(ws[1])) : t("pkf_prev1").replace("{a}", rng(ws[0])))}</div>` : "",
    };
  }
  function pkbOwnerViews(panel, tb, lk) {
    const body = panel.querySelector(".pk-body");
    if (!body) return;
    const id = String(tb.id), view = PKB_VIEW.get(id) || "set";
    PKB_DIRTY.delete(id);
    panel.classList.toggle("pkb-vset", view === "set");
    panel.classList.toggle("pkb-vitems", view === "items");
    panel.classList.add("pkv");
    // Settings view (mock-up final_5 A / C): the settings are put into folding
    // cards with an icon each. The nodes stay inside the settings box (its own
    // code finds them there), only their order and wrappers change.
    const st = body.querySelector("details[data-packlink]");
    if (st && !st.querySelector(".pkv-card")) {
      st.open = true;
      st.querySelectorAll(".pks-notes").forEach((n) => n.classList.add("pkb-hide"));
      const head = [...st.querySelectorAll(".bset-sec")].find((x) => x.textContent.trim() === t("pk_sec_columns"));
      if (head) { head.classList.add("pkb-hide"); let n = head.nextElementSibling; while (n && !n.classList.contains("bset-sec") && !n.querySelector(":scope > .bset-sec")) { n.classList.add("pkb-hide"); n = n.nextElementSibling; } }
      const own = st.querySelector("[data-pkownwrap]");
      if (own) own.classList.add("pkb-hide2");
      const q = (sel) => st.querySelector(sel) || body.querySelector(sel);
      // Three tabs (owner picked "Tabs", 30 Nov 2026; step 143): Basics |
      // Schedule | More, one shown at a time (kept for the visit, PKV_TAB).
      const tabNow = PKV_TAB.get(id) || "b";
      st.insertAdjacentHTML("beforeend", `<div class="pkv-seg" role="tablist">${[["b", "pkv_tab_basics"], ["s", "pkv_tab_sched"], ["m", "pkv_tab_more"]].map(([k, tk]) => `<button type="button" role="tab" data-pkvtab="${k}" class="${k === tabNow ? "on" : ""}" aria-selected="${k === tabNow}">${esc(t(tk))}</button>`).join("")}</div>`);
      const tab = (k, nodes) => {
        const sec = document.createElement("section");
        sec.className = `pkv-card pkv-tabc${k === tabNow ? " on" : ""}`;
        sec.dataset.pkvt = k;
        const b = document.createElement("div");
        b.className = "pkv-b";
        sec.appendChild(b);
        nodes.map((s) => (typeof s === "string" ? q(s) : s)).filter(Boolean).forEach((el) => b.appendChild(el));
        st.appendChild(sec);
        return sec;
      };
      const row = (cls, label, info, right) => {
        const d = document.createElement("div");
        d.className = `bset-row ${cls}`;
        d.innerHTML = `<span class="bset-l">${esc(label)}${info ? `<small>${esc(info)}</small>` : ""}</span><span class="bset-c">${right}</span>`;
        return d;
      };
      // Basics: Used for is one row; its ticks open in a sheet (pkvUsedOpen).
      const chips = st.querySelector(".pks-chips");
      if (chips) chips.classList.add("pkb-hide2");
      const usedRow = row("pkv-urow", t("pkv_used"), t("pkv_used_info"), `<button type="button" class="mku-v" data-pkvused></button>`);
      const bud = body.querySelector(".pkb-budrow");
      const groups = categoryOrder().filter((g) => g !== PACK_TEMPLATE_GROUP);
      const grp = String(lk.group || "");
      if (grp && !groups.includes(grp)) groups.push(grp);
      const grpRow = row("pkv-grow", t("pk_group"), "", `<select class="keep-w" data-pkvgrpsel>${grp ? "" : `<option value="" selected>&mdash;</option>`}${groups.map((g) => `<option value="${esc(g)}" ${g === grp ? "selected" : ""}>${esc(g)}</option>`).join("")}<option value="__new">+ ${esc(t("pk_group_new"))}</option></select>`);
      // Options of one pack (was "Same pack, several tables" under More): a row
      // under How it's bought; its ticks / switches open in a sheet.
      const same = st.querySelector("[data-pksamewrap]");
      let optRow = null;
      if (same) {
        same.open = true;
        same.classList.add("pkv-same");
        optRow = row("pkv-orow", t("pkvo_row"), t("pk_same_desc"), `<button type="button" class="mku-v pkv-ob" data-pkvopt></button>`);
        const ov = document.createElement("div");
        ov.className = "modal-overlay pkx-ov pkv-evov pkv-opov";
        ov.hidden = true;
        ov.innerHTML = `<div class="modal-box pkx-sh" role="dialog" aria-label="${esc(t("pkvo_row"))}"><div class="pkx-gr"></div><div class="pkx-h"><b>${esc(t("pkvo_row"))}</b>${closeXHtml("data-pkvevclose", "pkx-x")}</div><p class="pkx-s">${esc(t("pk_same_desc"))}</p><div class="pkx-l pkv-opbox"><button type="button" class="pkv-dash pkv-opadd" data-pkvsameall>${esc(t("pkv_add_t"))}</button></div><button type="button" class="pkx-done" data-pkvevclose>${esc(t("pkv_done"))}</button></div>`;
        ov.querySelector(".pkv-opbox").appendChild(same);
        st.appendChild(ov);
        ov.addEventListener("change", () => setTimeout(() => pkvOptSync(panel), 0));
      }
      // "Your offer" packs (step 162): each player gets one price of this pack.
      const offRow = row("pkv-offrow", t("pkoff_sw"), t("pkoff_sw_d"), `<input type="checkbox" class="pkv-sw" data-pkvoneoffer ${packIsOneOffer(tb.id) ? "checked" : ""} aria-label="${esc(t("pkoff_sw"))}" />`);
      offRow.querySelector("[data-pkvoneoffer]").addEventListener("change", (e) => {
        const l0 = PACK_LINKS[id] = PACK_LINKS[id] || {};
        if (e.target.checked) l0.oneOffer = true; else delete l0.oneOffer;
        PACK_PLAN_CACHE.clear();
        if (typeof budgetInvalidate === "function") budgetInvalidate();
        savePackLinks();
      });
      tab("b", [usedRow, chips, "[data-pkhowwrap]", offRow, optRow, bud ? bud.closest(".pkb-sec") : null, grpRow]);
      pkvOptSync(panel);
      const gs = grpRow.querySelector("[data-pkvgrpsel]");
      if (gs) gs.addEventListener("change", () => {
        let v = gs.value;
        if (v === "__new") { v = (prompt(t("pk_group_new")) || "").trim(); if (!v) { gs.value = grp; return; } }
        const o = panel.querySelector("[data-pt-group]");
        if (o) { o.value = v; o.dispatchEvent(new Event("change", { bubbles: true })); }
      });
      pkvUsedSync(panel);
      // Schedule
      // Packs with this event: one row; the box (name, its packs, "+ Add packs") opens in a sheet.
      const evl = body.querySelector(".pkb-evl");
      let evRow = null;
      if (evl) {
        const n = evl.querySelectorAll("[data-pkbgo]").length;
        evRow = row("pkv-evrow", t("pkb_ev_with"), "", n
          ? `<button type="button" class="mku-v" data-pkvev><span>${esc(n === 1 ? t("pca_pack1") : t("pkb_ev_packs").replace("{n}", n))}</span><span class="car" aria-hidden="true">&#8250;</span></button>`
          : `<button type="button" class="pkv-dash" data-pkvev>+ ${esc(t("pkv_ev_add"))}</button>`);
        const ov = document.createElement("div");
        ov.className = "modal-overlay pkx-ov pkv-evov";
        ov.hidden = true;
        ov.innerHTML = `<div class="modal-box pkx-sh" role="dialog" aria-label="${esc(t("pkb_ev_with"))}"><div class="pkx-gr"></div><div class="pkx-h"><b>${esc(t("pkb_ev_with"))}</b>${closeXHtml("data-pkvevclose", "pkx-x")}</div><div class="pkv-evbox"></div><button type="button" class="pkx-done" data-pkvevclose>${esc(t("pkv_done"))}</button></div>`;
        ov.querySelector(".pkv-evbox").appendChild(evl);
        panel.appendChild(ov);
      }
      // Event (owner approved mock-up, 30 Nov 2026; step 143): one row for
      // "Same dates as" + "Packs with this event"; both open one sheet.
      void evRow;
      const dwRow = st.querySelector(".pkdw-row"), evb = body.querySelector(".pkb-evb"), dwNote = st.querySelector("[data-pkdwnote]");
      [dwRow, evb, dwNote].forEach((x) => { if (x) x.classList.add("pkb-hide2"); });
      let evtRow = null;
      if (dwRow || pkvEvtInfo(tb).mode !== "o") {
        evtRow = row("pkv-evtrow", t("pkve_row"), "", `<button type="button" class="mku-v pkv-evtb" data-pkvevt></button>`);
        evtRow.insertAdjacentHTML("beforeend", `<div class="pkv-evtsub" hidden></div>`);
      }
      tab("s", ["[data-pkswwrap]", "[data-pkresetrow]", "[data-pkngafterrow]", "[data-pkanchorrow]", "[data-pkwindowrow]", "[data-pkfprev]", "[data-packbuyswrap]", "[data-pktrigwrap]", "[data-packstackhint]", dwRow, dwNote, evb, evtRow]);
      pkvEvtSync(panel);
      const dw = st.querySelector("[data-pkdailywrap]");
      let dayRow = null;
      if (dw) {
        dw.classList.add("pkb-hide2");
        const n = dw.querySelectorAll("[data-pkdailycol]:checked").length;
        dayRow = row("pkv-mrow", t("pkv_daily"), t("pk_daily_desc"), `<button type="button" class="pkv-lnk" data-pkbview="items" data-pkbdayadd>${esc(n ? t("pkv_daily_n").replace("{n}", n) : t("pkv_daily_none"))}</button>`);
      }
      const giftRow = row("pkv-mrow pkv-grow", t("pkv_gift"), t("pkv_gift_info"), `<button type="button" class="pkv-lnk" data-pkvgift="${esc(String(tb.id))}">${pkvGiftLabel(tb.id)}</button>`);
      tab("m", ["[data-pkvisitorwrap]", giftRow, dayRow]);
      // Buys per reset: each step's "Buys per run" in Edit items says it now.
      const bw = st.querySelector("[data-packbuyswrap]");
      if (bw) bw.classList.add("pkb-hide2");
      // the old section headings go; help lines move behind an (i)
      st.querySelectorAll(":scope > .bset-sec, :scope > .pks-info").forEach((x) => x.classList.add("pkb-hide"));
      st.querySelectorAll(".pkv-tabc .bset-l").forEach((l) => { const sm = l.querySelector(":scope > small"); if (sm && sm.textContent.trim()) { l.classList.add("pkv-il"); infoAttach(l, sm); } });
    }
    // the views' heads and the Table card
    if (!body.querySelector(".pkb-vhd")) {
      const hasRestore = !!body.querySelector("[data-pt-restore]");
      body.insertAdjacentHTML("afterbegin", `<div class="pkb-vhd pkb-vs"><span class="pkb-vt"><small>&#9881; ${esc(tb.title)} <em class="pkv-tag">${esc(t("pkv_owner_only"))}</em></small><b>${esc(t("pkw_settings"))}</b></span>${closeXHtml("data-pkbclose", "pwn-hb pwn-x")}</div>
        <div class="pkb-vhd pkb-vi"><button type="button" class="pwn-hb pkv-back" data-pkbview="set" aria-label="${esc(t("pkw_settings"))}">&#8249;</button><span class="pkb-vt"><small>&#9881; ${esc(t("pkv_owner_only"))} &middot; ${esc(t("pkv_edit_items"))}</small><input class="pkv-title keep-w" data-pkbpx="title" value="${esc(tb.title)}" aria-label="${esc(t("pkv_title"))}" /></span><button type="button" class="pwn-hb" data-pkbproxy="[data-pkarrange]" aria-label="${esc(t("pk_arrange"))}" title="${esc(t("pk_arrange"))}">&#8645;</button><button type="button" class="pwn-hb" data-pkvmenu aria-label="${esc(t("pkv_menu"))}" aria-expanded="false">&#8943;</button><div class="pkv-menu" hidden><label class="pkv-mi"><span><b>${esc(t("pkv_fill"))}</b><small>${esc(t("pkv_fill_sub"))}</small></span><input type="checkbox" class="pkv-sw" data-pkvfill /></label>${hasRestore ? `<button type="button" class="pkv-mi" data-pkbproxy="[data-pt-restore]"><span><b>&#8634; ${esc(t("pkv_restore"))}</b><small>${esc(t("pkv_restore_sub"))}</small></span></button>` : ""}</div></div>
        <div class="pkv-acts pkb-vs"><button type="button" class="pkv-edit" data-pkbview="items">&#9998; ${esc(t("pkv_edit_items"))} &#8250;</button>
        <div class="pkv-tbtn"><button type="button" class="pkv-b2" data-pkbproxy="[data-pt-duplicate]">&#10697; ${esc(t("pkv_dup"))}</button><button type="button" class="pkv-b2 pkv-delb" data-pkbproxy="[data-pt-delete]">&times; ${esc(t("pk_delete_table"))}</button></div></div>`);
      const sc = body.querySelector("[data-pt-scaletoggle]"), fill = body.querySelector("[data-pkvfill]");
      if (fill) { fill.checked = !!(sc && sc.checked); fill.addEventListener("change", () => { if (sc && sc.checked !== fill.checked) sc.click(); }); }
    }
    pkbStepCards(panel, tb, lk);
    pkvPickWire(panel);
  }
  // The step cards of the Edit items view (mock-up final_5 B / D).
  function pkbStepCards(panel, tb, lk) {
    const body = panel.querySelector(".pk-body");
    let box = body.querySelector(".pkb-steps2");
    if (!box) { const wrap = body.querySelector(".pk-tbl-wrap"); if (!wrap) return; wrap.insertAdjacentHTML("beforebegin", `<div class="pkb-steps2 pkb-vi"></div>`); box = body.querySelector(".pkb-steps2"); }
    const pc = priceColOf(tb), cell = (ri, ci) => panel.querySelector(`[data-pt-cell][data-row="${ri}"][data-col="${ci}"]`);
    const rows = [...panel.querySelectorAll("tbody tr[data-row]")].map((tr) => Number(tr.dataset.row));
    const cols = tb.columns.map((_, ci) => ci).filter((ci) => ci !== pc);
    const item = (ci) => pkColItem(tb, ci) || String(tb.columns[ci] || "");
    const pic = (ci) => { const n = item(ci); let ic = pkIconHtml(n); if (!ic && /hero shards?$/i.test(n)) ic = pkIconHtml("Mythic General Hero Shard"); return ic || `<b>${esc(String(materialDisplayName(n) || n || "?").slice(0, 3))}</b>`; };
    const curSym = esc(String(tb.columns[pc] || "$"));
    // Option set (Dawn Market, Artisans Trove …): a tab per option table.
    const tabsOld = body.querySelector(".pkb-otabs");
    if (tabsOld) tabsOld.remove();
    const setId = lk.option && lk.linkSet ? lk.linkSet : null;
    const mem = setId ? packLinkSetMembers(setId).filter((x) => tables.some((y) => String(y.id) === String(x.id))) : [];
    if (mem.length > 1) {
      const tags = packLinkSetTags(mem);
      box.insertAdjacentHTML("beforebegin", `<div class="pwn-evt pkb-otabs pkb-vi" role="tablist">${mem.map((x, i) => `<button type="button" role="tab" class="pwn-evb${String(x.id) === String(tb.id) ? " on" : ""}" data-pkbotab="${esc(String(x.id))}" aria-selected="${String(x.id) === String(tb.id)}"><span class="pwn-evi">${pkbIcon(x, packLinkFor(x.id)) || "&#127873;"}</span><span class="pwn-evn">${esc(tags[i])}</span></button>`).join("")}</div>`);
    }
    const buys0 = Math.max(1, Math.round(Number(lk.buys) || 1));
    // Gems as the strip on top (like the pack view), the other items as boxes
    const gemCi = cols.find((ci) => /^gems?$/i.test(String(item(ci)).trim()));
    const boxCols = cols.filter((ci) => ci !== gemCi);
    box.innerHTML = rows.map((ri, i) => {
      const mx = panel.querySelector(`[data-pt-rowmax][data-row="${ri}"]`);
      const n = Math.max(1, Math.round(Number(mx && mx.value) || buys0));
      return `<div class="pkb-sc"><div class="pkb-sch"><b>${esc(t("pkd_step").replace("{n}", i + 1))}</b>${rows.length > 1 ? `<button type="button" class="pkb-scdel" data-pkbdelstep="${ri}" aria-label="${esc(t("pkv_del_step").replace("{n}", i + 1))}" title="${esc(t("pkv_del_step").replace("{n}", i + 1))}">&#128465;</button>` : ""}<span class="pkb-scx"></span><span class="pkb-scm"><small>${esc(t("pkv_buys_run"))}</small><span class="pur-step pkb-scst"><button type="button" data-pkbmx="-1|${ri}" aria-label="&minus;"${n <= 1 ? " disabled" : ""}>&minus;</button><b>${n}</b><button type="button" data-pkbmx="1|${ri}" aria-label="+">+</button></span><input type="hidden" data-pkbpx="max|${ri}" value="${esc(mx ? mx.value : "")}" /></span><label class="pkb-scp"><small>${curSym}</small><input inputmode="decimal" data-pkbpx="cell|${ri}|${pc}" value="${esc((cell(ri, pc) || {}).value || "")}" /></label></div>
        ${gemCi != null ? `<div class="pwn-gem pkb-scgem"><button type="button" class="pkb-scpic" data-pkbpic="${gemCi}" title="${esc(dataName(item(gemCi)) || item(gemCi))}">${pic(gemCi)}<i aria-hidden="true">&#8644;</i></button><input inputmode="numeric" class="keep-w" placeholder="0" data-pkbpx="cell|${ri}|${gemCi}" value="${esc((cell(ri, gemCi) || {}).value || "")}" aria-label="${esc(dataName(item(gemCi)) || item(gemCi))}" /><small>${esc(dataName(item(gemCi)) || item(gemCi))}</small></div>` : ""}
        <div class="pkb-scg">${boxCols.map((ci) => { const nm = materialDisplayName(item(ci)) || dataName(item(ci)) || item(ci) || "?"; return `<div class="pkb-sgb"><button type="button" class="pkb-scpic" data-pkbpic="${ci}" title="${esc(nm)}" aria-label="${esc(nm)}">${pic(ci)}<i aria-hidden="true">&#8644;</i></button><input inputmode="numeric" class="keep-w" placeholder="0" data-pkbpx="cell|${ri}|${ci}" value="${esc((cell(ri, ci) || {}).value || "")}" aria-label="${esc(nm)}" /><button type="button" class="pkb-sgx" data-pkbclr="${ri}|${ci}" aria-label="${esc(t("pkv_clear"))}">&times;</button></div>`; }).join("")}<button type="button" class="pkb-sgadd" data-pkbproxy="[data-pkcadd]">+<small>${esc(t("pkv_item_w"))}</small></button></div>
        ${i === 0 ? `<p class="pkb-schint">${esc(t("pkv_box_hint"))}</p>` : ""}</div>`;
    }).join("") + `<button type="button" class="pkb-scstep" data-pkbproxy="[data-pt-addrow]">+ ${esc(t("pkv_step"))}</button>` + pkbDailyCardHtml(panel, tb, item, pic);
    if (!body.querySelector(".pkb-ebar")) body.insertAdjacentHTML("beforeend", `<div class="adm-ebar pkb-ebar pkb-vi" hidden><span data-pkbebn></span><button type="button" class="btn small ghost" data-pkbundo>${esc(t("pkv_undo"))}</button><button type="button" class="btn small" data-pkbsave>${esc(t("pkv_save"))}</button></div>`);
    pkbBarSync(panel);
  }
  // "📅 Every day for N days": the Daily rewards editor as a card under the
  // steps; its boxes set the settings box's own (hidden) ones.
  const PKB_DAY_SHOW = new Set();
  function pkbDailyCardHtml(panel, tb, item, pic) {
    const dw = panel.querySelector("[data-pkdailywrap]");
    if (!dw) return "";
    const days = (dw.querySelector("[data-pkdailydays]") || {}).value || 7;
    const cbs = [...dw.querySelectorAll("[data-pkdailycol]")];
    const on = cbs.filter((c) => c.checked), off = cbs.filter((c) => !c.checked);
    // only packs with daily rewards (weekly cards) show the card; More ›
    // Daily rewards "Add ›" shows it to add some (PKB_DAY_SHOW, for the visit)
    if (!on.length && !PKB_DAY_SHOW.has(String(tb.id))) return "";
    const r0 = (panel.querySelector("tbody tr[data-row]") || { dataset: { row: "0" } }).dataset.row;
    const cell = (ci) => panel.querySelector(`[data-pt-cell][data-row="${r0}"][data-col="${ci}"]`);
    return `<div class="pkb-sc pkb-scday"><div class="pkb-sch"><b>&#128197; ${t("pkv_every_day").replace("{n}", `<input inputmode="numeric" class="pkb-dayn" data-pkbday value="${esc(String(days))}" aria-label="${esc(t("pk_daily_days"))}" />`)}</b></div>
      ${on.map((c) => { const ci = Number(c.dataset.pkdailycol); return `<div class="pkb-sci"><span class="pkb-scpic">${pic(ci)}</span><span class="pkb-scn">${esc(dataName(item(ci)) || item(ci) || "?")} <small>${esc(t("pk_daily_per_day"))}</small></span><input inputmode="numeric" data-pkbpx="cell|${r0}|${ci}" value="${esc((cell(ci) || {}).value || "")}" /><button type="button" class="pkb-scclr" data-pkbdcol="${ci}" aria-label="${esc(t("pkv_clear"))}">&times;</button></div>`; }).join("") || `<p class="pkb-dayno">${esc(t("pkv_every_day_none"))}</p>`}
      ${off.length ? `<button type="button" class="pkb-scadd" data-pkbdmore>+ ${esc(t("pkc_item"))}</button><div class="pkb-daypick" hidden>${off.map((c) => { const ci = Number(c.dataset.pkdailycol); return `<button type="button" class="pkv-chip" data-pkbdcol="${ci}">${pic(ci)} ${esc(dataName(item(ci)) || item(ci) || "?")}</button>`; }).join("")}</div>` : ""}</div>`;
  }
  // ---- Edit items waits for Save (owner, 30 Nov 2026): typed amounts, a
  // step's Buys per run and the daily card's changes go to the table's own
  // boxes at once (totals and fill-ins follow), but are saved only by Save;
  // Undo draws the table again from what was saved.
  const PKB_DIRTY = new Map(); // pack id -> { els: Set of the table's own boxes }
  function pkbDirtyAdd(panel, el) {
    const id = String(panel.dataset.pkid);
    const d = PKB_DIRTY.get(id) || { els: new Set() };
    d.els.add(el);
    PKB_DIRTY.set(id, d);
    pkbBarSync(panel);
  }
  const pkbDirtyN = (id) => { const d = PKB_DIRTY.get(String(id)); return d ? [...d.els].filter((x) => x.isConnected).length : 0; };
  function pkbBarSync(panel) {
    const bar = panel.querySelector(".pkb-ebar");
    if (!bar) return;
    const n = pkbDirtyN(panel.dataset.pkid);
    bar.hidden = !n;
    const sp = bar.querySelector("[data-pkbebn]");
    if (sp) sp.textContent = (n === 1 ? t("pkv_unsaved_1") : t("pkv_unsaved_n")).replace("{n}", n);
  }
  function pkbDirtySave(panel) {
    const id = String(panel.dataset.pkid), d = PKB_DIRTY.get(id);
    PKB_DIRTY.delete(id);
    if (!d) return;
    const els = [...d.els].filter((x) => x.isConnected);
    // the table first (one save covers every box), each step's Max, then the
    // daily rewards (they redraw the window)
    const cellEl = els.find((x) => x.matches("[data-pt-cell], [data-pt-title]"));
    if (cellEl) cellEl.dispatchEvent(new Event("change", { bubbles: true }));
    els.filter((x) => x !== cellEl && x.matches("[data-pt-cell], [data-pt-title]")).forEach((x) => x.dispatchEvent(new Event("change", { bubbles: true })));
    els.filter((x) => x.matches("[data-pt-rowmax]")).forEach((x) => x.dispatchEvent(new Event("change", { bubbles: true })));
    const day = els.find((x) => x.matches("[data-pkdailycol], [data-pkdailydays]"));
    pkbBarSync(panel);
    if (day) day.dispatchEvent(new Event("change", { bubbles: true }));
    else pkbStepCards(panel, tables.find((x) => String(x.id) === id) || {}, packLinkFor(id));
  }
  // Leaving / switching with changes not saved: asks first; yes = they're dropped.
  function pkbDirtyOk(id) {
    const n = pkbDirtyN(id);
    if (!n) { PKB_DIRTY.delete(String(id)); return true; }
    if (!confirm(t("pkv_unsaved_leave").replace("{n}", n))) return false;
    PKB_DIRTY.delete(String(id));
    return true;
  }
  // A change that redraws the table (+ Item, + Step, another item, Arrange …)
  // with changes not saved: save them first, or don't go on.
  function pkbDirtyFirst(panel) {
    if (!panel || !pkbDirtyN(panel.dataset.pkid)) return true;
    if (!confirm(t("pkv_save_first"))) return false;
    pkbDirtySave(panel);
    return true;
  }
  // a card box typed: the table's own box gets it (its listeners do the rest)
  function pkbStepProxy(inp, done) {
    const panel = inp.closest(".pkb-panel");
    if (!panel) return;
    const [k, ri, ci] = inp.dataset.pkbpx.split("|");
    const tgt = k === "title" ? panel.querySelector("[data-pt-title]") : k === "max" ? panel.querySelector(`[data-pt-rowmax][data-row="${ri}"]`) : panel.querySelector(`[data-pt-cell][data-row="${ri}"][data-col="${ci}"]`);
    if (!tgt) return;
    tgt.value = inp.value;
    // Edit items: the Save bar shows from the first key typed; Save sends it
    const items = IS_OWNER && panel.classList.contains("pkb-vitems");
    const wait = done && items;
    tgt.dispatchEvent(new Event(done && !wait ? "change" : "input", { bubbles: true }));
    if (items) pkbDirtyAdd(panel, tgt);
    // fill-ins (ratio scale, gems) changed other boxes: show them
    panel.querySelectorAll("[data-pkbpx]").forEach((x) => {
      if (x === inp || x === document.activeElement) return;
      const [k2, r2, c2] = x.dataset.pkbpx.split("|");
      const s = k2 === "title" ? panel.querySelector("[data-pt-title]") : k2 === "max" ? panel.querySelector(`[data-pt-rowmax][data-row="${r2}"]`) : panel.querySelector(`[data-pt-cell][data-row="${r2}"][data-col="${c2}"]`);
      if (s && x.value !== s.value) x.value = s.value;
    });
  }
  function pkbOpen(id) {
    id = String(id);
    const wasInfo = PKB_INFO;
    PKB_INFO = null;
    PACKS_OPEN.clear(); PACKS_OPEN.add(id);
    if (!(history.state && history.state.tab === "packs" && history.state.pkb === id)) {
      // ⚙ from an open pack window: one more step that belongs to the same window
      const st0 = history.state, deep = !!(wasInfo && st0 && st0.tab === "packs" && st0.pkbi === wasInfo);
      PKB_DEEP = deep ? { d: (st0.d || 1) + 1, o: id } : null;
      history.pushState({ tab: "packs", pkb: id, ...(PKB_DEEP || {}) }, "", location.pathname + location.search);
    }
    renderAll();
    const b = listEl.querySelector(".pkb-panel > .pk-body");
    if (b) b.scrollTop = 0;
  }
  // ✕ / ‹ / Esc go back one step in the browser history when the window has
  // its own entry (so the phone's Back closes it too).
  function pkbClose(fromHistory) {
    if (!fromHistory && !pkbDirtyOk([...PACKS_OPEN][0])) return;
    const st = history.state;
    if (!fromHistory && st && st.tab === "packs" && st.pkb) {
      // after a Duplicate the window shows another pack: close it whole; else back to the pack's own window
      if (st.d && String(st.pkb) !== String(st.o)) history.go(-st.d); else history.back();
      return;
    }
    PACKS_OPEN.clear(); PKB_DEEP = null;
    renderAll();
  }
  // Scan packs (step 159): the page's tables, visitors' amounts saved, the owner's edit mode filled.
  const pkbScanOpen = (onlyId) => openPackScan({
    tables, onlyId,
    save: (list) => {
      const all = packMyEdits();
      list.forEach(({ id, cells }) => {
        const tb = tables.find((x) => String(x.id) === id);
        if (!tb) return;
        const mine = all[id] || {};
        Object.entries(cells).forEach(([key, v]) => {
          const [ri, ci] = key.split(",").map(Number), orig = String((((tb._orig || tb.rows)[ri] || {}).cells || [])[ci] ?? "");
          if (String(v) === orig) delete mine[key]; else mine[key] = { v: String(v), was: orig };
          if (tb.rows[ri]) tb.rows[ri].cells[ci] = String(v);
        });
        if (Object.keys(mine).length) all[id] = mine; else delete all[id];
      });
      packSaveMyEdits(all);
      packSrcSet(list.map((x) => x.id), "scan");
      PACK_PLAN_CACHE.clear();
      if (typeof budgetInvalidate === "function") budgetInvalidate();
      const n = packOwnIds().size;
      if (PKB_INFO) pkbInfoDraw(); else renderAll();
      toast("\u2713 " + (n === 1 ? t("pks_saved1") : t("pks_saved").replace("{n}", n)));
    },
    fill: (id, ri, cells, done, addCols) => {
      const tb = tables.find((x) => String(x.id) === id);
      if (!tb) return false;
      const was = PKB_INFO, w = { ...PKB_W, edit: false }, st0 = history.state;
      pkbFixHere({ id, ri: null, from: null });
      // its own history step, so phone Back returns to Scan's check screen
      const st = history.state || {};
      if (st === st0) history.pushState({ ...st, pks: 1 }, "", location.pathname + location.search); else history.replaceState({ ...st, pks: 1 }, "", location.pathname + location.search);
      PKB_SCAN_RET = done ? { done, was, w } : null;
      const o = pkbOEStart(tb);
      Object.entries(cells).forEach(([key, v]) => { const [r, c] = key.split(",").map(Number); if (tb.rows[r]) { tb.rows[r].cells[c] = String(v); o.dirty = true; } });
      // Scan's ticked "Add <item> to this pack?" (step 164): new columns with the read amounts (not saved until Save)
      (addCols || []).forEach((a) => {
        const at = pkbOEAddColumn(tb, a.name);
        Object.entries(a.cells || {}).forEach(([r, v]) => { if (tb.rows[r]) tb.rows[r].cells[at] = String(v); });
        o.dirty = true; o.struct = true;
      });
      if (ri != null) o.row = ri;
      pkbInfoDraw();
      return true;
    },
    create: (draft) => { MP_SCAN_DRAFT = draft; goToTab("mypacks"); },
  });
  PKB_HOOK = {
    scan: pkbScanOpen,
    open: pkbOpen,
    closeUi: () => pkbClose(false),
    history: (id, info) => {
      if (PKB_SCAN_RET && !(history.state && history.state.pks)) { if (PKB_OE && PKB_OE.dirty) pkbOEUndo(); pkbScanBack("edited", true); return; }
      const deep = PKB_DEEP, now = history.state || {};
      PKB_DEEP = now.d ? { d: now.d, o: now.o } : null;
      // leaving the grid with unsaved edits: ask like ✕ (Cancel puts the step back)
      if (IS_OWNER && PKB_INFO && !PACKS_OPEN.size && PKB_W.edit && PKB_OE && PKB_OE.dirty) {
        if (!confirm(pkbOELeaveMsg())) { PKB_DEEP = deep; history.pushState({ tab: "packs", pkbi: PKB_INFO, ...(deep || {}) }, "", location.pathname + location.search); return; }
        pkbOEUndo();
      }
      // Back from a window that has the card's step under it (d: 2): close the whole window,
      // except from Pack settings of the pack itself (back to its own window, like ✕).
      if (deep && info && !id) {
        const was = PACKS_OPEN.size ? [...PACKS_OPEN][0] : null;
        if (was && !pkbDirtyOk(was)) { PKB_DEEP = deep; history.pushState({ tab: "packs", pkb: was, ...deep }, "", location.pathname + location.search); return; }
        if (!(was && was === String(deep.o) && deep.d === 2)) {
          PKB_OE = null; PKB_W.edit = false;
          history.go(-(deep.d - 1));
          return;
        }
      }
      if (PKB_W.edit && IS_OWNER && !info) { PKB_OE = null; PKB_W.edit = false; }
      if (id) { PKB_INFO = null; if (![...PACKS_OPEN].includes(String(id))) { PACKS_OPEN.clear(); PACKS_OPEN.add(String(id)); renderAll(); } return; }
      if (PACKS_OPEN.size) {
        const was = [...PACKS_OPEN][0];
        if (!pkbDirtyOk(was)) { history.pushState({ tab: "packs", pkb: was }, "", location.pathname + location.search); return; }
        PACKS_OPEN.clear(); PKB_INFO = info || null; renderAll(); return;
      }
      if (info) { if (PKB_INFO !== info) { PKB_INFO = info; PKB_W = PKB_W0(); pkbInfoDraw(); } } else if (PKB_INFO) pkbInfoClose(true);
    },
    infoOpen: () => !!PKB_INFO,
    closeInfo: pkbInfoX,
    sheetOpen: pkxOpen,
    closeSheet: pkxCloseAll,
  };
  // Visitors: the tables are shown exactly as the owner set them, with every
  // editing control removed and the settings ("Used for") hidden.
  function applyPacksReadOnly(root, bodyOnly) {
    const panelsIn = root.matches && root.matches("[data-packtable]") ? [root] : [...root.querySelectorAll("[data-packtable]")];
    root.querySelectorAll(".pk-more, [data-pkarrange]").forEach((el) => el.remove());
    root.querySelectorAll("[data-packlink], [data-pt-delete], [data-pt-duplicate], [data-pt-restore], [data-pt-group], [data-pt-scaletoggle]").forEach((el) => { const lbl = el.closest("label"); (lbl && el.matches("[data-pt-scaletoggle]") ? lbl : el).remove(); });
    root.querySelectorAll("[data-pt-addcol], [data-pt-addrow]").forEach((el) => { const box = el.parentElement && el.parentElement.parentElement; (box || el).remove(); });
    root.querySelectorAll("[data-pt-title]").forEach((inp) => { inp.readOnly = true; inp.tabIndex = -1; inp.style.pointerEvents = "none"; });
    // Price and Gems cells are locked; the price shows in the viewer's own
    // currency (their store prices, else Admin prices/rates). Every other
    // cell can be changed for their own planning.
    panelsIn.forEach((panel) => {
      const tb = tables[Number(panel.dataset.packtable)];
      if (!tb) return;
      const link = packLinkFor(tb.id);
      const gemsCi = gemsColOf(tb);
      panel.querySelectorAll("[data-pt-cell]").forEach((inp) => {
        const ri = Number(inp.dataset.row), ci = Number(inp.dataset.col);
        if (ci === link.priceCol || ci === gemsCi) {
          inp.readOnly = true; inp.tabIndex = -1; inp.style.pointerEvents = "none";
          if (ci === link.priceCol) {
            const n = parseNum(inp.value);
            inp.style.display = "none";
            const span = document.createElement("span");
            span.style.cssText = "font-size:12px; font-weight:600; white-space:nowrap;";
            span.textContent = n ? packFmtMoney(n, link.currency) : inp.value;
            inp.after(span);
          } else {
            inp.style.opacity = "0.75";
          }
          return;
        }
        const orig = tb._orig && tb._orig[ri] ? String(tb._orig[ri].cells[ci] ?? "") : inp.value;
        if (inp.value !== orig) { inp.style.borderColor = "var(--ice)"; inp.title = orig ? `${orig} \u2192 ${inp.value}` : ""; }
      });
      const edits = !bodyOnly && packMyEdits()[String(tb.id)];
      const headRow = panel.firstElementChild;
      if (edits && Object.keys(edits).length && headRow) {
        const b = document.createElement("button");
        b.type = "button"; b.className = "btn small ghost"; b.style.cssText = "flex-shrink:0; padding:3px 8px; font-size:11px;";
        b.textContent = t("pack_my_edits_reset");
        b.addEventListener("click", () => {
          packSrcClear(tb.id); const all = packMyEdits(); delete all[String(tb.id)]; packSaveMyEdits(all);
          tb.rows = tb._orig.map((r) => ({ ...r, cells: r.cells.slice() }));
          renderAll();
        });
        headRow.appendChild(b);
      }
    });
    // The "you can change the amounts" note sits inside each table's editor
    // (seen after tapping Edit), not above the whole list.
    root.querySelectorAll(".pk-body:not([data-pk-lazy])").forEach((body) => {
      if (body.querySelector("[data-pack-visitor-hint]")) return;
      const hint = document.createElement("p");
      hint.className = "desc"; hint.dataset.packVisitorHint = "1"; hint.style.cssText = "font-size:11px; margin:0 0 8px;";
      hint.textContent = t("pack_visitor_edit_hint");
      body.prepend(hint);
    });
    // Per-row purchase limits stay visible as plain text ("×3" = that row
    // can be bought 3 times), so visitors know a tier repeats.
    // Rows with a Max can be changed for their own planning (kept in this
    // browser); rows without one stay empty.
    root.querySelectorAll("[data-pt-rowmax]").forEach((inp) => {
      const panel = inp.closest("[data-packtable]"), tb = panel && tables[Number(panel.dataset.packtable)];
      const base = tb && PACK_LINKS && PACK_LINKS[String(tb.id)] && PACK_LINKS[String(tb.id)].rowMax ? Number(PACK_LINKS[String(tb.id)].rowMax[inp.dataset.row]) || 0 : 0;
      if (!tb || !base) { const td = inp.closest("td"); td.textContent = ""; return; }
      inp.dataset.ptMyrowmax = "1";
      inp.style.width = "46px"; inp.style.fontSize = "12.5px"; inp.style.padding = "3px";
      inp.placeholder = String(base);
      if (Number(inp.value) !== base) { inp.style.borderColor = "var(--ice)"; inp.title = `${base} \u2192 ${inp.value}`; }
      inp.addEventListener("change", () => {
        const all = packMyRowMax(), id = String(tb.id), n = Math.floor(Number(inp.value) || 0);
        all[id] = { ...(all[id] || {}) };
        if (n > 0 && n !== base) all[id][inp.dataset.row] = n; else { delete all[id][inp.dataset.row]; inp.value = String(base); }
        if (!Object.keys(all[id]).length) delete all[id];
        packSaveMyRowMax(all);
        inp.style.borderColor = Number(inp.value) !== base ? "var(--ice)" : "";
      });
    });
    root.querySelectorAll("[data-pt-currencypick]").forEach((sel) => sel.remove());
    root.querySelectorAll("[data-pt-colpick]").forEach((sel) => {
      const span = document.createElement("span");
      span.className = "meta"; span.style.cssText = "font-size:11px; font-weight:600; display:block; text-align:center;";
      span.textContent = (sel.options[sel.selectedIndex] || {}).text || "";
      sel.replaceWith(span);
    });
  }

  // The "Used for" block under each table: which pages it prices, which
  // column holds the price, and what each other column grants.
  // Price, Gems, every trackable resource, then whatever custom name this
  // column already had, so nothing a user typed before is lost.
  // The header control for one column:
  //  - price column  -> currency list only
  //  - Gems column   -> fixed label, nothing to choose
  //  - anything else -> the resource list (plus a custom name)
  function packColumnControlHtml(tb, ci) {
    const link = packLinkFor(tb.id);
    const cur = String(tb.columns[ci] || "").trim();
    if (ci === link.priceCol || (packIsNonResourceColumn(cur) && cur.toLowerCase() !== "gems")) {
      // Prices are entered in the pack's own currency (US dollars for the
      // in-game shop); viewers convert on the Budgets page.
      const shownCur = !IS_OWNER && DISPLAY_CURRENCY && link.currency === "USD" ? DISPLAY_CURRENCY : link.currency;
      return `<span class="pack-col-fixed" title="${esc(shownCur)}">${esc(packCurrencySymbol(shownCur))}</span><select data-pt-currencypick data-col="${ci}" class="pack-col-pick" hidden title="${esc(t("pack_currency"))}" style="width:100%; max-width:60px; font-size:11px; font-weight:600; text-align:center; padding:3px 2px; background:none; border:none;">
        ${PACK_CURRENCIES.map((c) => `<option value="${esc(c.code)}" ${c.code === link.currency ? "selected" : ""}>${esc(c.symbol)}</option>`).join("")}
      </select>`;
    }
    if (cur.toLowerCase() === "gems") {
      return `<span class="pack-col-fixed" title="${esc(cur)}" style="display:inline-flex; align-items:center; gap:4px;">${esc(cur)}${IS_OWNER ? `<button type="button" class="btn ghost small" data-pt-gemsdel data-col="${ci}" title="${esc(t("pack_remove_column"))}" style="padding:0 5px; font-size:10px; line-height:16px;">&times;</button>` : ""}</span>`;
    }
    // Speed: a page has hundreds of these, each listing every resource
    // (~16,000 options in all, rebuilt on every redraw). Only the option on
    // show is built here; the full list is filled in the moment the
    // dropdown is touched or focused (fillPackColPick), before it opens.
    const known = packResourceChoices(cur);
    const matches = known.filter((n) => n.toLowerCase() === cur.toLowerCase());
    const shown = !cur
      // No name yet: the browser showed the list's first entry.
      ? (known.length ? `<option value="${esc(known[0])}">${esc(materialDisplayName(known[0]))}</option>` : `<option value="__custom__">${esc(t("pack_custom_name"))}</option>`)
      : matches.length
        ? `<option value="${esc(matches[matches.length - 1])}" selected>${esc(materialDisplayName(matches[matches.length - 1]))}</option>`
        : `<option value="${esc(cur)}" selected>${esc(cur)}</option>`;
    return `<select data-pt-colpick data-pt-lazy data-col="${ci}" class="pack-col-pick" title="${esc(cur)}" style="width:100%; max-width:60px; font-size:11px; font-weight:600; text-align:center; padding:3px 2px; background:none; border:none;">${shown}</select>`;
  }
  // The full option list of a column dropdown (see packColumnControlHtml).
  function packColumnOptionsHtml(tb, ci) {
    const cur = String(tb.columns[ci] || "").trim();
    const known = packResourceChoices(cur);
    const isKnown = known.some((n) => n.toLowerCase() === cur.toLowerCase());
    return `
      ${known.map((n) => `<option value="${esc(n)}" ${n.toLowerCase() === cur.toLowerCase() ? "selected" : ""}>${esc(materialDisplayName(n))}</option>`).join("")}
      ${isKnown || !cur ? "" : `<option value="${esc(cur)}" selected>${esc(cur)}</option>`}
      <option value="__custom__">${esc(t("pack_custom_name"))}</option>
      <option value="__remove__">${esc(t("pack_remove_column"))}</option>`;
  }
  function packLinkEditorHtml(tb) {
    // Visitors never see this editor (applyPacksReadOnly removes every
    // [data-packlink]), so don't build it for them: with every table listing
    // every other one under "Same pack", it was thousands of hidden elements.
    if (!IS_OWNER) return "";
    // It starts closed, so only its title line is built here; the full
    // editor is built (and wired) the first time it's opened - see
    // wirePackLinkEditors. Building all of them made every redraw slow.
    const link = packLinkFor(tb.id);
    return `
      <details class="pack-link pks" data-packlink="${esc(tb.id)}" data-packlinklazy>
        <summary class="pks-sum">${esc(packLinkSummaryText(packGroupsChecked(link.pages)))}</summary>
      </details>`;
  }
  // "Same dates as" (owner only): the leader this pack follows, if it takes effect.
  function packDateLeaderShown(id) { return packLinkForBase(id).dateWith || ""; }
  // Packs this one can follow: other repeating packs (not cards, triggered,
  // templates or "My packs"), and not one that already follows this one.
  // A New Gen pack picks only New Gen packs, a normal pack only normal ones.
  function packDateWithChoices(tb) {
    const me = String(tb.id), ng = !!packLinkForBase(me, true).newGen;
    return tables.filter((x) => {
      const id = String(x.id);
      if (id === me || id.startsWith("my-") || id.startsWith("ng-")) return false;
      const l = packLinkForBase(id, true);
      if (l.template || l.trigger || l.mine || !!l.newGen !== ng) return false;
      if (!ng && (typeof l.reset !== "number" || !(l.reset > 0) || l.reset >= PACK_ONE_TIME_DAYS)) return false;
      return packDateLeader(id) !== me;
    });
  }
  // Several packs at once: a pack that can lead, and the packs that may follow it.
  function pkbCanLead(tb) {
    const id = String(tb.id);
    if (id.startsWith("my-") || id.startsWith("ng-")) return false;
    const l = packLinkForBase(id, true);
    if (l.template || l.trigger || l.mine) return false;
    return !!l.newGen || (typeof l.reset === "number" && l.reset > 0 && l.reset < PACK_ONE_TIME_DAYS);
  }
  const pkbRawLead = (id) => String(((PACK_LINKS || {})[String(id)] || {}).dateWith || "");
  // How many packs follow this one ("Same dates as" it).
  const pkbFolCount = (id) => tables.filter((y) => String(y.id) !== String(id) && pkbRawLead(y.id) === String(id)).length;
  // Packs that can join this pack's event. This pack's own leader, or a pack
  // that leads others, can be picked too: this pack then leads them all
  // (a leader swap, see pkbEvAddSheet).
  function pkbEvCands(tb) {
    const me = String(tb.id), myLead = pkbRawLead(me), ng = !!packLinkForBase(me, true).newGen, meLeads = pkbCanLead(tb);
    return tables.filter((x) => {
      const id = String(x.id);
      if (id === me || id.startsWith("my-") || id.startsWith("ng-")) return false;
      const xl = packLinkForBase(id, true);
      if (xl.trigger || xl.template || packStackInfo(xl.reset)) return false; // these have no "Same dates as" / are templates
      if (id === myLead || pkbFolCount(id)) return meLeads && !!xl.newGen === ng; // swap: same kind only
      return packDateWithChoices(x).some((y) => String(y.id) === me); // same kind, no loop
    }).sort((a, b) => pkbOrder(a.title, b.title));
  }
  function pkbEvAddSheet(tb) {
    const me = String(tb.id), cands = pkbEvCands(tb);
    const raw = (id) => String(((PACK_LINKS || {})[String(id)] || {}).dateWith || "");
    const tick = new Set(cands.filter((x) => raw(x.id) === me).map((x) => String(x.id)));
    let m = document.getElementById("pkbEvSheet");
    if (m) m.remove();
    m = document.createElement("div"); m.id = "pkbEvSheet"; m.className = "modal-overlay adm-sheet-wrap gs-wrap pkb-eas-ov"; document.body.appendChild(m);
    const onKey = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); close(); } };
    const close = () => { m.remove(); document.removeEventListener("keydown", onKey, true); };
    document.addEventListener("keydown", onKey, true);
    const rows = cands.map((x) => {
      const id = String(x.id), xl = packLinkFor(id), other = raw(id) && raw(id) !== me ? tables.find((y) => String(y.id) === raw(id)) : null, nf = pkbFolCount(id);
      const line = nf ? t(nf === 1 ? "pkb_ev_swap1" : "pkb_ev_swap").replace("{n}", nf).replace("{pack}", tb.title || "") : other ? t("pkb_ev_follows").replace("{pack}", other.title || "") : pkbResetText(xl.reset) || "";
      return `<label class="pkb-eas-r"><input type="checkbox" data-pkbeas="${esc(id)}" ${tick.has(id) ? "checked" : ""} /><span class="pkb-ic">${pkbIcon(x, xl) || "&#127873;"}</span><span class="pkb-eas-m"><b>${esc(x.title || "")}</b><small>${esc(line)}</small></span></label>`;
    }).join("");
    m.innerHTML = `<div class="modal-box adm-sheet gs-box pkb-eas" role="dialog" aria-modal="true" aria-label="${esc(t("pkb_ev_add"))}">
      <div class="gs-head"><span class="pkb-eas-t"><b>${esc(t("pkb_ev_add"))}</b><small>${esc(t("pkb_ev_add_sub").replace("{pack}", tb.title || ""))}</small></span>${closeXHtml("data-pkbeasx")}</div>
      <div class="pkb-eas-list">${rows || `<p class="meta">${esc(t("pkb_ev_add_none"))}</p>`}</div>
      <div class="pkb-eas-foot"><button type="button" class="btn ghost" data-pkbeasx>${esc(t("cancel"))}</button><button type="button" class="btn" data-pkbeasok>${esc(t("pkb_ev_add_done"))}</button></div>
    </div>`;
    m.addEventListener("click", (e) => {
      if (e.target === m || e.target.closest("[data-pkbeasx]")) { close(); return; }
      if (!e.target.closest("[data-pkbeasok]")) return;
      const lnk = (id) => (PACK_LINKS[id] = PACK_LINKS[id] || { pages: [], priceCol: 0, cols: {} });
      const boxes = [...m.querySelectorAll("[data-pkbeas]")];
      // unticked: leave the event (only packs that followed this one)
      boxes.forEach((c) => { const id = c.dataset.pkbeas; if (!c.checked && tick.has(id) && raw(id) === me) delete PACK_LINKS[id].dateWith; });
      const picked = boxes.filter((c) => c.checked).map((c) => c.dataset.pkbeas);
      // A picked leader (this pack's own, or one of other packs): its followers
      // move to this pack too, and its event name when this pack has none.
      const swaps = picked.filter((id) => id === raw(me) || pkbFolCount(id));
      const swapFols = swaps.map((id) => tables.map((y) => String(y.id)).filter((y) => y !== me && y !== id && raw(y) === id));
      picked.forEach((id) => { lnk(id).dateWith = me; });
      swaps.forEach((id, k) => {
        swapFols[k].forEach((y) => { lnk(y).dateWith = me; });
        const nm = PACK_LINKS[id].eventName;
        if (nm) { if (!lnk(me).eventName) PACK_LINKS[me].eventName = nm; delete PACK_LINKS[id].eventName; }
      });
      // A pack that others follow leads: it follows nobody (no chains or loops).
      if (raw(me) && tables.some((y) => String(y.id) !== me && raw(y.id) === me)) delete PACK_LINKS[me].dateWith;
      close();
      PACK_PLAN_CACHE.clear(); PACK_EARLIEST_CACHE.clear(); PACK_TABLES_CACHE = PACK_TABLES_STASH = null;
      savePackLinks();
      renderAll(); // the window (and the list behind it) shows the new event
      const box = listEl.querySelector(".pkb-panel .pkb-evl");
      if (box) box.scrollIntoView({ block: "center" });
    });
  }
  function packDateWithRowHtml(tb, preset) {
    const raw = ((PACK_LINKS || {})[String(tb.id)] || {}).dateWith || "";
    if (preset === "stack" || preset === "trigger") return raw ? `<input type="hidden" data-pkdatewith value="${esc(raw)}" />` : "";
    // A to Z so a pack is easy to find
    const opts = packDateWithChoices(tb).sort((x, y) => (typeof pkbOrder === "function" ? pkbOrder(x.title, y.title) : String(x.title || "").localeCompare(String(y.title || ""), undefined, { numeric: true, sensitivity: "base" })));
    const lead = packDateLeaderShown(tb.id);
    const leadTb = lead ? tables.find((x) => String(x.id) === lead) : null;
    // A saved link to a pack of the other kind (New Gen vs normal) is ignored,
    // so the box says "its own dates" (the next pick replaces it).
    const otherKind = raw && tables.some((x) => String(x.id) === raw) && packIsNewGen((PACK_LINKS || {})[raw]) !== packIsNewGen((PACK_LINKS || {})[String(tb.id)]);
    const has = otherKind || opts.some((x) => String(x.id) === raw);
    return `<div class="bset-row pkdw-row"><span class="bset-l">${esc(t("pk_date_with"))}<small>${esc(t("pk_date_with_desc"))}</small></span><span class="bset-c"><select data-pkdatewith class="keep-w pkdw-sel">
        <option value="">${esc(t("pk_date_with_none"))}</option>
        ${raw && !has ? `<option value="${esc(raw)}" selected>${esc(t("pk_date_with_missing"))}</option>` : ""}
        ${opts.map((x) => `<option value="${esc(String(x.id))}" ${String(x.id) === raw ? "selected" : ""}>${esc(x.title || "")}</option>`).join("")}
      </select></span></div>
      <div class="pkdw-note" data-pkdwnote ${lead ? "" : "hidden"}>&#128279; ${esc(t("pk_date_follows").replace("{pack}", leadTb ? leadTb.title || "" : ""))}</div>`;
  }
  function packLinkEditorFullHtml(tb) {
    // The pack's own settings (a pack that follows another's dates still
    // shows and saves its own reset here; see packDateLeader).
    const link = packLinkFor(tb.id, true);
    const resOpts = (selected) =>
      `<option value="">${esc(t("pack_col_unused"))}</option>` +
      packResourceChoices(selected).map((n) => `<option value="${esc(n)}" ${n === selected ? "selected" : ""}>${esc(materialDisplayName(n))}</option>`).join("");
    const nPages = packGroupsChecked(link.pages);
    // S1: settings as short sections; the longer
    // explanations open under an ⓘ (data-pksinfo, wired once on the list).
    const info = (k) => `<button type="button" class="pks-i" data-pksinfo="${k}" aria-label="info">i</button>`;
    const infoText = (k, txt) => `<div class="pks-info" data-pksinfotext="${k}" hidden>${txt}</div>`;
    const cap = (x) => (x ? x.charAt(0).toUpperCase() + x.slice(1) : x);
    return `
      <details class="pack-link pks" data-packlink="${esc(tb.id)}">
        <summary class="pks-sum">${esc(packLinkSummaryText(nPages))}</summary>
        ${Object.values(packEffectiveCols(tb)).filter((r, i, a) => PACK_BUNDLE_NOTES[r] && a.indexOf(r) === i).map((r) => `<div class="pks-notes"><span class="pks-note">${pkItemIcon(r) ? `<img src="${esc(pkItemIcon(r))}" alt="" />` : ""}${esc(materialDisplayName(r))} ${info("n" + esc(r))}</span>${infoText("n" + esc(r), `${esc(materialDisplayName(r))}: ${esc(PACK_BUNDLE_NOTES[r])}`)}</div>`).join("")}
        <div class="bset-sec"><b>${esc(t("pack_used_for"))} ${info("used")}</b><span class="bset-tag" data-pknonetag ${nPages ? "hidden" : ""}>${esc(t("pk_none_picked"))}</span></div>
        ${infoText("used", esc(t("pack_used_for_desc")))}
        <div class="pks-chips">
          ${PACK_PAGE_GROUPS.map((g) => `<label class="pks-chip"><input type="checkbox" data-packgroup="${esc(g.key)}" ${g.pages.some((k) => link.pages.includes(k)) ? "checked" : ""} /><span>${esc(packGroupLabel(g))}</span></label>`).join("")}
          <span class="pks-cs-note">${esc(t("cs_used_note"))}</span>
        </div>
        ${(() => {
          // Columns whose name isn't an item: say which item they give.
          const rows = tb.columns.map((c, ci) => {
            // Price column, Gems, and any column already named after a
            // resource are sorted out by the header dropdown itself.
            if (ci === link.priceCol || packIsNonResourceColumn(c) || packResourceByName(c)) return "";
            return `<div class="bset-row"><span class="bset-l">${esc(c || "#" + (ci + 1))}</span><span class="bset-c"><select data-packcol="${ci}">${resOpts((link.cols || {})[ci])}</select></span></div>`;
          }).join("");
          return rows.trim() ? `<div class="bset-sec"><b>${esc(t("pk_sec_columns"))}</b></div>${rows}` : "";
        })()}
        ${(() => {
          // Q1: how is it bought?  Q2 (tiers only): what does one tier give?
          const how = link.pickCols > 0 ? "picks" : link.choice ? "choice" : link.sequential ? "tiers" : "any";
          const gives = !link.sequential ? "all" : (link.colOptions && !link.linkSet) ? (link.lockOption ? "one_locked" : "one_each") : "all";
          const seg = (val, label) => `<label class="pks-seg-o"><input type="radio" name="pkhow-${esc(tb.id)}" data-pkhow="${val}" ${how === val ? "checked" : ""} /><span>${esc(label)}</span></label>`;
          const radio = (name, val, cur, label, desc, attr) => `
            <label style="display:flex; align-items:flex-start; gap:8px; cursor:pointer; font-size:12px;">
              <input type="radio" name="${name}-${esc(tb.id)}" ${attr}="${val}" ${cur === val ? "checked" : ""} style="flex-shrink:0; margin-top:2px;" />
              <span style="flex:1 1 0; min-width:0;"><span style="font-weight:600;">${esc(label)}</span>${desc ? `<br><span class="meta" style="font-size:10.5px;">${esc(desc)}</span>` : ""}</span>
            </label>`;
          const howInfo = [["pk_any", "pk_any_desc"], ["pk_tiers", "pk_tiers_desc"]].concat(how === "choice" ? [["pk_choice", "pk_choice_desc"]] : []).concat([["pk_picks", "pk_picks_desc"]]).map(([a, b]) => `<b>${esc(t(a))}</b>: ${esc(t(b))}`).join("<br>");
          return `<div data-pkhowwrap style="display:${link.linkSet ? "none" : "block"};"><div class="bset-sec"><b>${esc(t("pk_sec_buying"))} ${info("how")}</b></div>
          ${infoText("how", howInfo)}
          <div class="pks-seg">${seg("any", t("pk_any_s"))}${seg("tiers", t("pk_tiers_s"))}${how === "choice" ? seg("choice", t("pk_choice_s")) : ""}${seg("picks", t("pk_picks_s"))}</div>
          <div data-pkpickswrap style="display:${how === "picks" ? "block" : "none"};">
            <div class="bset-row"><span class="bset-l">${esc(t("pk_picks_count"))}</span><span class="bset-c"><span class="pks-step"><button type="button" class="btn small ghost" data-pksstep="-1">&minus;</button><input type="number" min="1" max="6" step="1" class="keep-w" data-pkpicks value="${link.pickCols || 3}" /><button type="button" class="btn small ghost" data-pksstep="1">+</button></span></span></div>
            <label class="bset-row" style="cursor:pointer;"><span class="bset-l">${esc(t("pk_picks_order"))} ${info("order")}<small>${esc(t("pk_picks_order_desc"))}</small></span><input type="checkbox" class="bset-sw" data-pkpickorder ${link.pickOrder ? "checked" : ""} /></label>
            ${infoText("order", esc(t("pk_picks_order_off")))}
          </div>
          <div data-pkgiveswrap style="display:${how === "tiers" && gives !== "all" ? "block" : "none"}; margin:0 0 12px 24px; padding-inline-start:10px; border-inline-start:2px solid var(--line);">
            <div class="meta" style="font-size:11px; font-weight:600; margin-bottom:6px;">${esc(t("pk_q2"))}</div>
            <div style="display:flex; flex-direction:column; gap:6px;">
              ${radio("pkgives", "all", gives, t("pk_all"), t("pk_all_desc"), "data-pkgives")}
              ${gives === "one_each" ? radio("pkgives", "one_each", gives, t("pk_one_each"), t("pk_one_each_desc"), "data-pkgives") : ""}
              ${gives === "one_locked" ? radio("pkgives", "one_locked", gives, t("pk_one_locked"), t("pk_one_locked_desc"), "data-pkgives") : ""}
            </div>
          </div></div>`;
        })()}
        ${(() => {
          const r = link.reset;
          const ngp = IS_OWNER && packIsNewGen((PACK_LINKS || {})[String(tb.id)]), wp = IS_OWNER && !ngp && ((PACK_LINKS || {})[String(tb.id)] || {}).wheel === true;
          const ngh = ngp ? pkfNgHtml(tb.id, link) : wp ? pkfWheelHtml() : null;
          const preset = ngp ? "ngen" : wp ? "wheel" : link.trigger ? "trigger" : packStackInfo(r) ? "stack" : typeof r === "number" ? (PACK_RESET_PRESETS.find((p) => p.days === r) || { key: "custom" }).key : r;
          return `
        <div class="bset-sec"><b>${esc(t("pk_sec_schedule"))} ${info("reset")}</b></div>
        ${infoText("reset", esc(t("pack_reset_desc")))}
        ${IS_OWNER ? packDateWithRowHtml(tb, preset) : ""}
        ${IS_OWNER && packIsNewGen((PACK_LINKS || {})[String(tb.id)]) ? (() => {
          // New Gen pack: how many days after the new heroes it starts (its
          // followers take the leader's; hidden while it follows another pack).
          const own = packNgAfterOf(tb.id), v = own != null ? own : packNewGenOffset(tb.id);
          return `<div class="bset-row" data-pkngafterrow ${packDateLeaderShown(tb.id) ? "hidden" : ""}><span class="bset-l">${esc(t("pk_ng_after"))}<small>${esc(t("pk_ng_after_desc"))}</small></span><span class="bset-c"><input type="number" min="0" step="1" class="keep-w" data-pkngafter value="${esc(String(v))}" style="width:64px;" /><span class="meta">${esc(t("pack_lasts_days"))}</span></span></div>`;
        })() : ""}
        <div class="bset-row" data-pkresetrow ${packDateLeaderShown(tb.id) ? "hidden" : ""}><span class="bset-l">${esc(t("pack_reset_every"))}</span><span class="bset-c">
            <select data-packreset ${preset === "ngen" || preset === "wheel" ? "disabled" : ""}>
              ${preset === "unlimited" ? `<option value="unlimited" selected>${esc(t("pack_reset_unlimited"))}</option>` : ""}
              ${preset === "once" ? `<option value="once" selected>${esc(t("pack_reset_once"))}</option>` : ""}
              ${preset === "ngen" ? `<option value="ngen" selected>${esc(t("pkf_with_gen"))}</option>` : ""}
              ${preset === "wheel" ? `<option value="wheel" selected>${esc(t("pkw_with_wheel"))}</option>` : ""}
              ${preset === "ngen" || preset === "wheel" ? "" : `${PACK_RESET_PRESETS.map((p) => `<option value="${p.key}" ${preset === p.key ? "selected" : ""}>${esc(t("pack_reset_" + p.key))}</option>`).join("")}
              <option value="custom" ${preset === "custom" ? "selected" : ""}>${esc(t("pack_reset_custom"))}</option>
              <option value="stack" ${preset === "stack" ? "selected" : ""}>${esc(t("pack_reset_stack"))}</option>
              <option value="trigger" ${preset === "trigger" ? "selected" : ""}>${esc(t("pk_trigger_option"))}</option>`}
            </select>
            <input type="number" min="1" step="1" class="keep-w" data-packstackcap value="${link.stackCap}" style="width:64px; font-size:12px; padding:3px 6px; ${preset === "stack" ? "" : "display:none;"}" />
            <span class="meta" data-packstackcaplabel style="font-size:11px; ${preset === "stack" ? "" : "display:none;"}">${esc(t("pack_stack_max"))}</span>
            <input type="number" min="1" step="1" class="keep-w" data-packresetdays value="${typeof r === "number" ? r : 7}" style="width:56px; font-size:12px; padding:3px 6px; ${preset === "custom" ? "" : "display:none;"}" />
            <span class="meta" data-packresetdayslabel style="font-size:11px; ${preset === "custom" ? "" : "display:none;"}">${esc(t("pack_days_short_long"))}</span>
        </span></div>
        <div class="bset-row pks-opt" data-pkanchorrow ${packDateLeaderShown(tb.id) ? "hidden" : ""}><span class="bset-l" data-packanchorlabel style="${typeof r === "number" ? "" : "display:none;"}">${esc(t("pack_next_on"))}</span><span class="bset-c"><span ${ngh ? "hidden" : ""}><input type="date" data-packanchor value="${esc(link.resetDay || "")}" style="${typeof r === "number" ? "" : "display:none;"}" /></span>${ngh ? ngh.btn : ""}</span></div>
        <div class="bset-row pks-opt pks-nw" data-pkwindowrow ${packDateLeaderShown(tb.id) ? "hidden" : ""}><span class="bset-l" data-packwindowlabel style="${typeof r === "number" ? "" : "display:none;"}">${esc(cap(t("pack_lasts_label")))}<small>${esc(t("pack_lasts_hint"))}</small></span><span class="bset-c"><input type="number" min="0" step="1" class="keep-w" data-packwindow value="${link.window || ""}" placeholder="0" title="${esc(t("pack_lasts_hint"))}" style="width:64px; ${typeof r === "number" ? "" : "display:none;"}" /><span class="meta" data-packwindowlabel2 style="${typeof r === "number" ? "" : "display:none;"}">${esc(t("pack_lasts_days"))}</span></span></div>
        ${ngh ? ngh.prev : ""}
        ${IS_OWNER && !ngp && !wp && preset !== "trigger" ? `<div data-pkswwrap="${esc(String(tb.id))}">${pkswHtml(tb.id)}</div>` : ""}
        <label class="bset-row" style="${typeof r === "number" && !link.sequential && link.buys > 1 ? "" : "display:none;"}" data-packbuyswrap>
            <span class="bset-l">${esc(t("pack_buys_per_reset"))}</span>
            <span class="bset-c"><input type="number" min="1" step="1" data-packbuys value="${link.buys}" style="width:64px;" /></span>
        </label>
        ${(() => {
          const tr = link.trigger || { expert: "", levels: {}, days: 1 };
          const experts = expertKeysAll();
          const priceOf = (ri) => { const n = packParseNum(((tb.rows || [])[ri] || {}).cells?.[link.priceCol]); return n ? packFmtMoney(n, link.currency) : `#${ri + 1}`; };
          return `<div data-pktrigwrap style="display:${preset === "trigger" ? "block" : "none"}; margin:0 0 10px; padding:10px; border:1px dashed var(--good); border-radius:10px; font-size:12px;">
            <div style="display:flex; flex-wrap:wrap; gap:8px; align-items:center;">
              <span class="meta">${esc(t("pk_trigger_expert"))}</span>
              <select data-pktrigexpert class="keep-w" style="font-size:12px;">${experts.map((k) => `<option value="${esc(k)}" ${k === tr.expert ? "selected" : ""}>${esc(dataName(k))}</option>`).join("")}</select>
              <span class="meta">${esc(t("pk_trigger_lasts"))}</span>
              <input type="number" min="1" step="1" class="keep-w" data-pktrigdays value="${tr.days || 1}" style="width:52px; font-size:12px; padding:3px 6px;" />
              <span class="meta">${esc(t("pk_daily_days"))}</span>
            </div>
            <div style="display:flex; flex-direction:column; gap:4px; margin-top:8px;">
              ${(tb.rows || []).map((_, ri) => `<label style="display:flex; align-items:center; gap:8px;"><span style="min-width:70px; font-weight:600;">${esc(priceOf(ri))}</span><span class="meta">${esc(t("pk_trigger_at_level"))}</span><input type="number" min="1" step="1" class="keep-w" data-pktriglevel="${ri}" value="${esc((tr.levels || {})[ri] || "")}" style="width:60px; font-size:12px; padding:3px 6px;" /></label>`).join("")}
            </div>
            <div class="meta" style="font-size:10.5px; margin-top:6px;">${esc(t("pk_trigger_desc"))}</div>
          </div>`;
        })()}
        <p class="desc" data-packstackhint style="font-size:10.5px; margin:0 0 6px; color:var(--ice); ${preset === "stack" ? "" : "display:none;"}">${esc(t("pack_stack_hint"))}</p>
        ${IS_OWNER ? `<div data-pkownwrap style="display:${preset === "stack" ? "block" : "none"}; margin:0 0 10px; padding:10px; border:1px solid var(--ice); border-radius:10px; font-size:12px;">
          <div style="font-size:10.5px; font-weight:700; letter-spacing:.04em; text-transform:uppercase; color:var(--ice);">${esc(t("pk_own_card_title"))}</div>
          <div style="display:flex; flex-wrap:wrap; gap:8px 12px; align-items:center; margin-top:8px;">
            <label style="display:flex; align-items:center; gap:6px;"><span class="meta">${esc(t("pk_active_label"))} <span style="font-size:10px;">(${esc(t("pk_active_hint"))})</span></span><input type="number" min="0" step="1" class="keep-w" data-ownactive value="${packActiveDays(tb.id) || 0}" style="width:64px; font-size:12px; padding:3px 6px;" /> ${esc(t("pk_days_unit"))}</label>
          </div>
          <div data-ownnote style="font-size:10.5px; color:var(--good); margin-top:6px;">${esc(packActiveNoteText(tb.id))}</div>
          <div class="meta" style="font-size:10.5px; margin-top:4px;">${esc(t("pk_own_card_desc"))}</div>
        </div>` : ""}
        ${IS_OWNER ? `<div data-pkvisitorwrap>
          <div class="bset-sec"><b>${esc(t("pk_sec_visitors"))}</b></div>
          <label class="bset-row" style="cursor:pointer;"><span class="bset-l"><span data-pkvisitordatelabel>${esc(preset === "stack" ? t("pk_visitor_start") : t("pk_visitor_date"))}</span><small data-pkvisitordatedesc>${esc(preset === "stack" ? t("pk_visitor_start_desc") : t("pk_visitor_date_desc"))}</small></span><input type="checkbox" class="bset-sw" data-pkvisitordate ${link.visitorDate ? "checked" : ""} /></label>
          <label class="bset-row" style="cursor:pointer;"><span class="bset-l">${esc(t("pk_hide_visitors"))}</span><input type="checkbox" class="bset-sw" data-pkhidevisitors ${link.hideVisitors ? "checked" : ""} /></label>
        </div>` : ""}`;
        })()}
        ${(() => {
          const body = `
        ${(() => {
          // Daily-reward cards: one purchase, then a smaller reward every day.
          const d = link.daily;
          const cols = (tb.columns || []).map((c, ci) => ({ c, ci })).filter(({ c, ci }) => ci !== link.priceCol && !packIsNonResourceColumn(c));
          if (!cols.length) return "";
          return `<details class="pks-more" data-pkdailywrap ${d ? "open" : ""}>
            <summary>${esc(t("pk_daily_title"))}${d ? ` (${d.days} ${esc(t("pk_daily_days"))})` : ""}</summary>
            <p class="desc" style="font-size:10.5px; margin:6px 0 8px;">${esc(t("pk_daily_desc"))}</p>
            <label style="display:flex; align-items:center; gap:6px; margin-bottom:8px;">${esc(t("pk_daily_for"))} <input type="number" min="1" max="365" data-pkdailydays value="${d ? d.days : 7}" style="width:64px; font-size:12px; padding:3px 6px;" /> ${esc(t("pk_daily_days"))}</label>
            <div style="display:flex; flex-direction:column; gap:5px; padding-inline-start:4px;">
              ${cols.map(({ c, ci }) => `<label style="display:flex; align-items:center; gap:6px; cursor:pointer;"><input type="checkbox" data-pkdailycol="${ci}" ${d && d.cols.includes(ci) ? "checked" : ""} style="flex-shrink:0;" /><span>${esc(materialDisplayName(packEffectiveCols(tb)[ci] || c || "#" + (ci + 1)))} <span class="meta" style="font-size:10px;">${esc(t("pk_daily_per_day"))}</span></span></label>`).join("")}
            </div>
          </details>`;
        })()}
        ${(() => {
          // Same pack, several tables (Classic / Sublime / Exquisite...):
          // tick the partner tables; each step then picks one of them.
          const others = tables.filter((x) => x.id !== tb.id);
          if (!others.length) return "";
          const setId = link.linkSet;
          const members = setId ? packLinkSetMembers(setId).map((x) => String(x.id)) : [];
          const mode = link.lockOption ? "locked" : "each";
          return `<details class="pks-more" data-pksamewrap ${setId ? "open" : ""}>
            <summary>${esc(t("pk_same_title"))}${members.length > 1 ? ` (${members.length})` : ""}</summary>
            <p class="desc" style="font-size:10.5px; margin:6px 0 8px;">${esc(t("pk_same_desc"))}</p>
            <div style="display:flex; flex-direction:column; gap:5px; max-height:180px; overflow:auto; padding-inline-start:4px;">
              ${others.map((x) => `<label style="display:flex; align-items:center; gap:6px; cursor:pointer;"><input type="checkbox" data-pksame="${esc(x.id)}" ${members.includes(String(x.id)) ? "checked" : ""} style="flex-shrink:0;" /><span>${esc(x.title || "")}</span></label>`).join("")}
            </div>
            <div data-pksamemode style="display:${members.length > 1 ? "flex" : "none"}; flex-direction:column; gap:6px; margin-top:10px;">
              <label style="display:flex; align-items:center; gap:8px; cursor:pointer;"><input type="radio" name="pksamemode-${esc(tb.id)}" data-pksamemode="each" ${mode === "each" ? "checked" : ""} /><span>${esc(t("pk_same_each"))}</span></label>
              ${mode === "locked" ? `<label style="display:flex; align-items:center; gap:8px; cursor:pointer;"><input type="radio" name="pksamemode-${esc(tb.id)}" data-pksamemode="locked" checked /><span>${esc(t("pk_same_locked"))}</span></label>` : ""}
              <label style="display:flex; align-items:flex-start; gap:8px; cursor:pointer; margin-top:4px;"><input type="checkbox" data-pksamefree ${link.freeSteps ? "checked" : ""} style="flex-shrink:0; margin-top:2px;" /><span><span>${esc(t("pk_same_free"))}</span><br><span class="meta" style="font-size:10.5px;">${esc(t("pk_same_free_desc"))}</span></span></label>
            </div>
          </details>`;
        })()}
`;
          return body.trim() ? `<div class="bset-sec"><b>${esc(t("pk_sec_more"))}</b></div>${body}` : "";
        })()}
      </details>`;
  }
  function wirePackLinkEditors(boxes, root = listEl) {
    if (!boxes) {
      // Closed editors are built on first open, then wired like the rest.
      root.querySelectorAll("[data-packlinklazy]").forEach((shell) => shell.addEventListener("toggle", () => {
        if (!shell.open || !shell.isConnected) return;
        const tb = tables.find((x) => String(x.id) === shell.dataset.packlink);
        if (!tb) return;
        const tmp = document.createElement("div");
        tmp.innerHTML = packLinkEditorFullHtml(tb);
        const full = tmp.querySelector("[data-packlink]");
        full.open = true;
        shell.replaceWith(full);
        wirePackLinkEditors([full]);
      }));
    }
    (boxes || root.querySelectorAll("[data-packlink]:not([data-packlinklazy])")).forEach((box) => {
      const id = box.dataset.packlink;
      const current = () => {
        PACK_LINKS[id] = PACK_LINKS[id] || { pages: [], priceCol: 0, cols: {} };
        return PACK_LINKS[id];
      };
      // Starts with a State Timeline stop
      const swWrap = box.querySelector("[data-pkswwrap]");
      if (swWrap) {
        const every = () => /^n:/.test(current().startWith || "");
        const swSync = () => { box.classList.toggle("pksw-on", every()); swWrap.innerHTML = pkswHtml(id); };
        const swSave = () => { swSync(); savePackLinks(); };
        box.classList.toggle("pksw-on", /^n:/.test(((PACK_LINKS || {})[id] || {}).startWith || ""));
        swWrap.addEventListener("click", (e) => {
          const c = e.target.closest("[data-pkswclr]"), p = e.target.closest("[data-pkswpick]"), u = e.target.closest("[data-pkswub]");
          if (c) { const l = current(); delete l.startWith; delete l.untilBought; swSave(); }
          else if (p) pkswPickOpen(id, (sid) => { const l = current(); l.startWith = sid; if (/^n:/.test(sid) && l.untilBought == null) { l.untilBought = false; if (!(Number(l.window) > 0)) l.window = 3; } swSave(); });
          else if (u) { current().untilBought = u.dataset.pkswub === "a"; swSave(); }
        });
        swWrap.addEventListener("change", (e) => {
          const d = e.target.closest("[data-pkswdays]");
          if (d) { const n = Math.max(1, Math.round(Number(d.value) || 0)); current().window = n; savePackLinks(); }
        });
      }
      box.querySelectorAll("[data-packgroup]").forEach((cb) => {
        cb.addEventListener("change", async () => {
          const l = current();
          const g = PACK_PAGE_GROUPS.find((x) => x.key === cb.dataset.packgroup);
          l.pages = Array.isArray(l.pages) ? l.pages : [];
          if (cb.checked) g.pages.forEach((k) => { if (!l.pages.includes(k)) l.pages.push(k); });
          else l.pages = l.pages.filter((k) => !g.pages.includes(k));
          await savePackLinks();
          const sum = box.querySelector("summary");
          const n = packGroupsChecked(l.pages);
          if (sum) sum.textContent = packLinkSummaryText(n);
          const none = box.querySelector("[data-pknonetag]");
          if (none) none.hidden = n > 0;
          renderPageTabs();
        });
      });
      // Purchase type questions -> the underlying flags.
      const pick = (attr) => (box.querySelector(`[${attr}]:checked`) || {}).dataset?.[attr.replace("data-", "").replace(/-([a-z])/g, (m, c) => c.toUpperCase())];
      const isLadderKind = () => pick("data-pkhow") === "tiers";
      const applyKind = async () => {
        const l = current();
        const how = pick("data-pkhow"), gives = pick("data-pkgives") || "all";
        l.sequential = how === "tiers";
        l.choice = how === "choice";
        const pw = box.querySelector("[data-pkpickswrap]");
        if (pw) pw.style.display = how === "picks" ? "block" : "none";
        if (how === "picks") {
          l.pickCols = Math.max(1, Math.min(6, Math.round(Number((box.querySelector("[data-pkpicks]") || {}).value) || 3)));
          if ((box.querySelector("[data-pkpickorder]") || {}).checked) l.pickOrder = true; else delete l.pickOrder;
        } else { delete l.pickCols; delete l.pickOrder; }
        const opt = how === "tiers" && gives !== "all";
        l.colOptions = opt;
        if (l.linkSet) { l.sequential = true; l.choice = false; l.colOptions = false; l.option = true; }
        else { l.option = false; l.lockOption = opt && gives === "one_locked"; }
        // The "one column" choices were retired ("Pick options from the columns"
        // covers them); they only still show on an old table that uses them.
        box.querySelector("[data-pkgiveswrap]").style.display = how === "tiers" && box.querySelector('[data-pkgives="one_each"],[data-pkgives="one_locked"]') ? "block" : "none";
        syncResetUi();
        await savePackLinks();
      };
      box.querySelectorAll("[data-pkhow],[data-pkgives],[data-pkpicks],[data-pkpickorder]").forEach((r) => r.addEventListener("change", applyKind));
      // Daily-reward cards.
      const dailyBoxes = [...box.querySelectorAll("[data-pkdailycol]")];
      const applyDaily = async () => {
        const l = current();
        const cols = dailyBoxes.filter((cb) => cb.checked).map((cb) => Number(cb.dataset.pkdailycol));
        const days = Math.max(1, Math.round(Number((box.querySelector("[data-pkdailydays]") || {}).value) || 7));
        if (cols.length) l.daily = { days, cols }; else delete l.daily;
        const sum = box.querySelector("[data-pkdailywrap] summary");
        if (sum) sum.textContent = t("pk_daily_title") + (cols.length ? ` (${days} ${t("pk_daily_days")})` : "");
        await savePackLinks();
        PACK_TABLES_CACHE = PACK_TABLES_STASH = null;
        // Column headers show the "/day ×N" note, so redraw the tables.
        renderAll();
      };
      dailyBoxes.forEach((cb) => cb.addEventListener("change", applyDaily));
      const dailyDays = box.querySelector("[data-pkdailydays]");
      if (dailyDays) dailyDays.addEventListener("change", applyDaily);
      // Same pack, several tables: keep every member's flags in step.
      const sameBoxes = [...box.querySelectorAll("[data-pksame]")];
      const applySame = async () => {
        const l = current();
        const picked = sameBoxes.filter((cb) => cb.checked).map((cb) => cb.dataset.pksame);
        const setId = l.linkSet || String(id);
        const oldMembers = packLinkSetMembers(setId).map((x) => String(x.id)).filter((x) => x !== String(id));
        oldMembers.filter((x) => !picked.includes(x)).forEach((x) => { if (PACK_LINKS[x]) { delete PACK_LINKS[x].linkSet; PACK_LINKS[x].option = false; } });
        const lockedMode = (box.querySelector("[data-pksamemode]:checked") || {}).dataset?.pksamemode === "locked";
        const freeMode = !!(box.querySelector("[data-pksamefree]") || {}).checked;
        if (picked.length) {
          [String(id), ...picked].forEach((x) => {
            PACK_LINKS[x] = PACK_LINKS[x] || { pages: [], priceCol: 0, cols: {} };
            const m = PACK_LINKS[x];
            m.linkSet = setId; m.sequential = true; m.choice = false; m.colOptions = false; m.option = true; m.lockOption = lockedMode; m.freeSteps = freeMode;
          });
        } else {
          delete l.linkSet; l.option = false;
        }
        const modeWrap = box.querySelector("[data-pksamemode]");
        if (modeWrap) modeWrap.style.display = picked.length ? "flex" : "none";
        // Linked = bought in steps; the purchase-type questions step aside.
        const howWrap = box.querySelector("[data-pkhowwrap]");
        if (howWrap) howWrap.style.display = picked.length ? "none" : "block";
        const tiersRadio = box.querySelector('[data-pkhow="tiers"]');
        if (picked.length && tiersRadio) tiersRadio.checked = true;
        syncResetUi();
        const sum = box.querySelector("[data-pksamewrap] summary");
        if (sum) sum.textContent = t("pk_same_title") + (picked.length ? ` (${picked.length + 1})` : "");
        await savePackLinks();
      };
      sameBoxes.forEach((cb) => cb.addEventListener("change", applySame));
      box.querySelectorAll("[data-pksamemode]").forEach((r) => r.addEventListener("change", applySame));
      const freeBox = box.querySelector("[data-pksamefree]");
      if (freeBox) freeBox.addEventListener("change", applySame);
      const resetSel = box.querySelector("[data-packreset]");
      const resetDays = box.querySelector("[data-packresetdays]");
      const resetDaysLabel = box.querySelector("[data-packresetdayslabel]");
      const buysWrap = box.querySelector("[data-packbuyswrap]");
      const buysIn = box.querySelector("[data-packbuys]");
      const anchorIn = box.querySelector("[data-packanchor]");
      const anchorLabel = box.querySelector("[data-packanchorlabel]");
      const stackCapIn = box.querySelector("[data-packstackcap]");
      const syncResetUi = () => {
        const stack = resetSel.value === "stack";
        const vdl = box.querySelector("[data-pkvisitordatelabel]"), vdd = box.querySelector("[data-pkvisitordatedesc]");
        const ownWrap = box.querySelector("[data-pkownwrap]"); if (ownWrap) ownWrap.style.display = stack ? "block" : "none";
        if (vdl) vdl.textContent = stack ? t("pk_visitor_start") : t("pk_visitor_date");
        if (vdd) vdd.textContent = stack ? t("pk_visitor_start_desc") : t("pk_visitor_date_desc");
        [stackCapIn, box.querySelector("[data-packstackcaplabel]"), box.querySelector("[data-packstackhint]")].forEach((el) => { if (el) el.style.display = stack ? "" : "none"; });
        const custom = resetSel.value === "custom";
        resetDays.style.display = custom ? "" : "none";
        resetDaysLabel.style.display = custom ? "" : "none";
        const isNumberReset = custom || resetSel.value === "ngen" || resetSel.value === "wheel" || PACK_RESET_PRESETS.some((p) => p.key === resetSel.value);
        anchorIn.style.display = isNumberReset ? "" : "none";
        anchorLabel.style.display = isNumberReset ? "" : "none";
        [box.querySelector("[data-packwindow]"), box.querySelector("[data-packwindowlabel]"), box.querySelector("[data-packwindowlabel2]")].forEach((el) => { if (el) el.style.display = isNumberReset ? "" : "none"; });
        const isNumber = custom || resetSel.value === "ngen" || resetSel.value === "wheel" || PACK_RESET_PRESETS.some((p) => p.key === resetSel.value);
        // "Buys per reset" was retired (always 1; the Max column covers repeats).
        // It only still shows on a table that already has more than 1.
        buysWrap.style.display = isNumber && !isLadderKind() && Number(buysIn.value) > 1 ? "" : "none";
        if (buysWrap.style.display === "" && buysWrap.querySelector("span")) buysWrap.querySelector("span").textContent = pick("data-pkhow") === "choice" ? t("pack_buys_per_reset_choice") : t("pack_buys_per_reset");
      };
      const saveReset = async () => {
        const l = current();
        const v = resetSel.value;
        const trigWrap = box.querySelector("[data-pktrigwrap]");
        // Lucky Wheel pack: its dates come from the wheels (display only).
        if (v === "wheel") { syncResetUi(); return; }
        // New Gen pack: its dates come from the new heroes; only "Lasts" is saved here.
        if (v === "ngen") {
          const wi = box.querySelector("[data-packwindow]"), wv = wi ? Math.max(0, Math.round(Number(wi.value) || 0)) : 0;
          if (wv > 0) l.window = wv; else delete l.window;
          syncResetUi();
          await savePackLinks();
          return;
        }
        if (v === "trigger") {
          l.reset = "once";
          const levels = {};
          box.querySelectorAll("[data-pktriglevel]").forEach((inp) => { const n = Math.round(Number(inp.value)); if (n > 0) levels[inp.dataset.pktriglevel] = n; });
          l.trigger = { expert: box.querySelector("[data-pktrigexpert]").value, levels, days: Math.max(1, Math.round(Number(box.querySelector("[data-pktrigdays]").value) || 1)) };
          l.group = PACK_TRIGGER_GROUP;
          l.sequential = false; l.pickCols = 0; l.choice = false;
          const rm = { ...(l.rowMax || {}) }; box.closest("[data-packtable]").querySelectorAll("tbody tr[data-row]").forEach((tr) => { if (!rm[tr.dataset.row]) rm[tr.dataset.row] = 1; }); l.rowMax = rm;
          if (trigWrap) trigWrap.style.display = "block";
          delete l.resetDay;
          syncResetUi();
          await savePackLinks();
          return;
        }
        if (l.trigger) delete l.trigger;
        if (trigWrap) trigWrap.style.display = "none";
        if (v === "unlimited" || v === "once") l.reset = v;
        else if (v === "stack") { l.reset = "stack"; l.stackCap = Math.max(1, Math.round(Number(stackCapIn.value) || 370)); }
        else if (v === "custom") l.reset = Math.max(1, Math.round(Number(resetDays.value) || 7));
        else l.reset = PACK_RESET_PRESETS.find((p) => p.key === v).days;
        l.buys = Math.max(1, Math.round(Number(buysIn.value) || 1));
        // The anchor date only means something for a repeating pack.
        if (typeof l.reset === "number" && anchorIn.value) l.resetDay = anchorIn.value; else delete l.resetDay;
        const winIn = box.querySelector("[data-packwindow]");
        const winVal = winIn ? Math.max(0, Math.round(Number(winIn.value) || 0)) : 0;
        if (typeof l.reset === "number" && winVal > 0) l.window = winVal; else delete l.window;
        syncResetUi();
        await savePackLinks();
      };
      if (resetSel) resetSel.addEventListener("change", saveReset);
      box.querySelectorAll("[data-pktrigexpert], [data-pktrigdays], [data-pktriglevel]").forEach((el) => el.addEventListener("change", saveReset));
      if (resetDays) resetDays.addEventListener("change", saveReset);
      if (buysIn) buysIn.addEventListener("change", saveReset);
      if (anchorIn) anchorIn.addEventListener("change", saveReset);
      const windowIn = box.querySelector("[data-packwindow]");
      if (windowIn) windowIn.addEventListener("change", saveReset);
      if (stackCapIn) stackCapIn.addEventListener("change", saveReset);
      // New Gen pack: "Starts N days after the new heroes" (`ngAfter`).
      const ngAfterIn = box.querySelector("input[data-pkngafter]");
      if (ngAfterIn) ngAfterIn.addEventListener("change", async () => {
        const l = current();
        const n = Math.round(Number(ngAfterIn.value));
        if (ngAfterIn.value === "" || !Number.isFinite(n)) delete l.ngAfter; else l.ngAfter = Math.max(0, n);
        ngAfterIn.value = String(packNgAfterOf(id) != null ? packNgAfterOf(id) : packNewGenOffset(id));
        PACK_PLAN_CACHE.clear(); PACK_EARLIEST_CACHE.clear(); PACK_TABLES_CACHE = PACK_TABLES_STASH = null;
        if (box.closest(".pkb-panel")) {
          savePackLinks();
          setTimeout(() => {
            renderAll();
            const s = listEl.querySelector(".pkb-panel input[data-pkngafter]");
            if (s) s.scrollIntoView({ block: "center" });
          }, 0);
          return;
        }
        await savePackLinks();
      });
      // "Same dates as": dates only (not a linked set), so only this field changes.
      const dwSel = box.querySelector("select[data-pkdatewith]");
      if (dwSel) dwSel.addEventListener("change", async () => {
        const l = current();
        if (dwSel.value && dwSel.value !== String(id)) {
          // Flat data: follow the chosen pack's own leader,
          // and this pack's followers move to that leader too.
          const to = packDateLeader(dwSel.value) || dwSel.value;
          l.dateWith = to === String(id) ? dwSel.value : to;
          Object.keys(PACK_LINKS || {}).forEach((k) => {
            const y = PACK_LINKS[k];
            if (k !== String(id) && y && String(y.dateWith || "") === String(id)) { if (k === l.dateWith) delete y.dateWith; else y.dateWith = l.dateWith; }
          });
        } else delete l.dateWith;
        PACK_PLAN_CACHE.clear(); PACK_EARLIEST_CACHE.clear(); PACK_TABLES_CACHE = PACK_TABLES_STASH = null;
        // In the pack's window, its event parts (banner / Packs with this event /
        // Event name) follow at once: the window is drawn again.
        if (box.closest(".pkb-panel")) {
          savePackLinks();
          setTimeout(() => {
            renderAll();
            const s = listEl.querySelector(".pkb-panel select[data-pkdatewith]");
            if (s) s.scrollIntoView({ block: "center" });
          }, 0);
          return;
        }
        const lead = packDateLeaderShown(id);
        const leadTb = lead ? tables.find((x) => String(x.id) === lead) : null;
        [box.querySelector("[data-pkresetrow]"), box.querySelector("[data-pkanchorrow]"), box.querySelector("[data-pkwindowrow]"), box.querySelector("[data-pkngafterrow]")].forEach((el) => { if (el) el.hidden = !!lead; });
        const note = box.querySelector("[data-pkdwnote]");
        if (note) { note.hidden = !lead; note.textContent = "\u{1F517} " + t("pk_date_follows").replace("{pack}", leadTb ? leadTb.title || "" : ""); }
        // The window's "when" line and the list row follow the new dates.
        const lk = packLinkFor(id), w = pkbWhen(lk, id);
        const panel = box.closest("[data-packtable]");
        const when = panel && panel.querySelector(".pkb-when");
        if (when) when.textContent = [w.text, w.done ? w.doneText : w.on ? t("pkb_on_now") : w.next ? t("pkb_next").replace("{date}", w.next) : ""].filter(Boolean).join(" · ");
        // (The list behind the window, with its event cards, is drawn again when the window closes.)
        await savePackLinks();
      });
      const ownStart = box.querySelector("[data-ownstart]"), ownActive = box.querySelector("[data-ownactive]");
      const saveOwn = async () => {
        const key = String(id);
        // Stacking cards start today: no start date box any more; a saved one is kept but not used.
        if (ownStart) { if (packValidDay(ownStart.value)) MY_PACK_DATES[key] = ownStart.value; else delete MY_PACK_DATES[key]; }
        const n = Math.max(0, Math.floor(Number(ownActive && ownActive.value) || 0));
        if (n) MY_CARDS_ACTIVE[key] = packActiveEntry(n); else delete MY_CARDS_ACTIVE[key];
        PACK_PLAN_CACHE.clear(); PACK_EARLIEST_CACHE.clear();
        if (typeof budgetInvalidate === "function") budgetInvalidate();
        const note = box.querySelector("[data-ownnote]"); if (note) note.textContent = packActiveNoteText(id);
        await Promise.all([saveCalcState("my_pack_dates", MY_PACK_DATES), saveCalcState("my_cards_active", MY_CARDS_ACTIVE)]);
      };
      if (ownStart) ownStart.addEventListener("change", saveOwn);
      if (ownActive) ownActive.addEventListener("change", saveOwn);
      const visDateCb = box.querySelector("[data-pkvisitordate]");
      if (visDateCb) visDateCb.addEventListener("change", async () => {
        const l = current();
        if (visDateCb.checked) l.visitorDate = true; else delete l.visitorDate;
        renderMyPackDates(document.getElementById("packsMyDates"), tables, true);
        await savePackLinks();
      });
      const hideCb = box.querySelector("[data-pkhidevisitors]");
      if (hideCb) hideCb.addEventListener("change", async () => {
        const l = current();
        if (hideCb.checked) l.hideVisitors = true; else delete l.hideVisitors;
        await savePackLinks();
        PACK_TABLES_CACHE = PACK_TABLES_STASH = null;
        renderAll();
      });
      box.querySelectorAll("[data-packcol]").forEach((sel) => {
        sel.addEventListener("change", async () => {
          const l = current();
          l.cols = l.cols || {};
          if (sel.value) l.cols[sel.dataset.packcol] = sel.value;
          else delete l.cols[sel.dataset.packcol];
          await savePackLinks();
        });
      });
    });
  }

  function wireTable(panels) {
    panels.forEach((panel) => {
      const ti = Number(panel.dataset.packtable);
      const t = tables[ti];

      // Pulls every input's current DOM value (title, column names, cells)
      // back into `t` before any structural change re-renders the table -
      // otherwise typed/auto-scaled values that were only ever in the DOM
      // (not yet saved) would be lost the moment a row/column is added or
      // removed, since renderAll() rebuilds the table HTML from `t` itself.
      function syncFromDom() {
        const titleInput = panel.querySelector("[data-pt-title]");
        if (titleInput) t.title = titleInput.value;
        panel.querySelectorAll("[data-pt-colname]").forEach((inp) => {
          t.columns[Number(inp.dataset.col)] = inp.value;
        });
        panel.querySelectorAll("[data-pt-cell]").forEach((inp) => {
          t.rows[Number(inp.dataset.row)].cells[Number(inp.dataset.col)] = inp.value;
        });
      }

      // Persists the whole table to Supabase - creates it (POST) the first
      // time anything changes on a brand-new table, then PATCHes it from
      // then on. There's no Save button; every edit (typing, adding/removing
      // rows or columns, toggling scale) calls this so nothing is ever lost.
      async function persistTable() {
        if (!IS_OWNER) {
          const all = packMyEdits();
          const mine = {};
          (t.rows || []).forEach((r, ri) => (r.cells || []).forEach((v, ci) => {
            const was = t._orig && t._orig[ri] ? String(t._orig[ri].cells[ci] ?? "") : null;
            if (was !== null && String(v ?? "") !== was) mine[`${ri},${ci}`] = { v: String(v ?? ""), was };
          }));
          if (Object.keys(mine).length) all[String(t.id)] = mine; else delete all[String(t.id)];
          packSaveMyEdits(all);
          return;
        }
        PACK_PLAN_CACHE.clear();
        if (typeof budgetInvalidate === "function") budgetInvalidate();
        try {
          // A new table is created once: changes made while that first save
          // is still running wait for it, then update the created table
          // (two creates would leave a duplicate table behind).
          if (t._creating) await t._creating;
          const payload = { title: t.title.trim() || "Table name here", columns: t.columns, rows: t.rows, sort_order: ti, scale_enabled: t.scale_enabled !== false, updated_at: new Date().toISOString() };
          if (String(t.id).startsWith("new-")) {
            t._creating = sb(`pack_tables`, { method: "POST", body: JSON.stringify({ user_id: USER_ID, ...payload }) }).then(([saved]) => { const was = t.id; t.id = saved.id; pkbRenamed(was, saved.id); });
            try { await t._creating; } finally { t._creating = null; }
          } else {
            await sb(`pack_tables?id=eq.${t.id}`, { method: "PATCH", body: JSON.stringify(payload) });
          }
        } catch (err) {
          toast("Couldn't save that change", true);
        }
      }

      // Live auto-fill. Typing Row 1's Amount cascades the fixed Amount
      // sequence into every row below it. Typing ANY of Row 1's cells
      // (Amount or any other column, including a newly-added #1/#2, etc.)
      // recomputes ratios and re-fills every row - otherwise a column added
      // after other rows already had amounts would never pick up a ratio
      // until the Amount cell happened to be retyped. Gems always fills
      // (fixed universal price point); the ratio fill for every other
      // column only runs when Scale is on for tables that actually follow
      // a fixed proportional relationship.
      // The totals row follows every keystroke (and every auto-fill), so
      // it never waits for a re-render to catch up.
      const refreshTotals = () => refreshTotalsIn(panel, t);
      panel.addEventListener("input", (e) => {
        const cell = e.target.closest("[data-pt-cell]");
        if (!cell) return;
        if (cell.dataset.row === "0" && cell.dataset.col === "0") applyAmountSequence(panel, t);
        if (cell.dataset.col === "0") applyGemsLookup(panel, t);
        if (t.scale_enabled !== false && (cell.dataset.col === "0" || cell.dataset.row === "0")) applyRatioScale(panel, t);
        refreshTotals();
      });
      panel.addEventListener("change", (e) => { if (e.target.closest("[data-pt-cell]")) refreshTotals(); });

      // Persist on blur (change), not every keystroke - covers title,
      // column names, and cell edits (including whatever applyScale just
      // filled in programmatically, since syncFromDom re-reads the DOM).
      // A typed quantity is rounded up as soon as you leave the field, so
      // what's stored matches what's shown. The price column is left alone.
      // Typed values are kept exactly as typed (no reformatting on blur);
      // only the quantity columns' decimals are dropped, since items are whole.
      panel.addEventListener("change", (e) => {
        const cell = e.target.closest("[data-pt-cell]");
        if (!cell) return;
        const ci = Number(cell.dataset.col);
        if (ci === priceColOf(t)) return;
        if (/[.,]\d/.test(cell.value)) { const n = parseNum(cell.value); if (n != null) cell.value = String(Math.trunc(n)); }
      }, true);

      panel.addEventListener("change", (e) => {
        if (e.target.closest("[data-pt-title], [data-pt-colname], [data-pt-cell]")) {
          syncFromDom();
          persistTable();
        }
      });
      panel.querySelectorAll("[data-pt-rowmax]").forEach((inp) => inp.addEventListener("change", async () => {
        if (!IS_OWNER) return; // visitors' own Max is kept in their browser (packMyRowMax)
        if (String(t.id).startsWith("new-")) { syncFromDom(); await persistTable(); }
        await ensurePackLinks();
        const l = (PACK_LINKS[String(t.id)] = PACK_LINKS[String(t.id)] || { pages: [], priceCol: 0, cols: {} });
        l.rowMax = (l.rowMax && typeof l.rowMax === "object") ? l.rowMax : {};
        const v = Math.round(Number(inp.value) || 0);
        if (v > 0) l.rowMax[inp.dataset.row] = v; else delete l.rowMax[inp.dataset.row];
        await savePackLinks();
        PACK_TABLES_CACHE = PACK_TABLES_STASH = null;
      }));
      const groupInput = panel.querySelector("[data-pt-group]");
      if (groupInput) groupInput.addEventListener("change", async () => {
        syncFromDom();
        if (String(t.id).startsWith("new-")) await persistTable(); // needs a real id to link to
        await ensurePackLinks();
        const l = (PACK_LINKS[String(t.id)] = PACK_LINKS[String(t.id)] || { pages: [], priceCol: 0, cols: {} });
        l.group = groupInput.value.trim();
        await savePackLinks();
        PACK_TABLES_CACHE = PACK_TABLES_STASH = null;
        renderAll();
      });

      // Picking a column's name also files it: "$" makes it the price column,
      // a resource assigns that resource, and Gems/custom names assign nothing.
      panel.querySelectorAll("[data-pt-currencypick]").forEach((sel) => {
        sel.addEventListener("change", async () => {
          const ci = Number(sel.dataset.col);
          syncFromDom();
          t.columns[ci] = packCurrencySymbol(sel.value);
          await persistTable();
          await ensurePackLinks();
          const l = (PACK_LINKS[String(t.id)] = PACK_LINKS[String(t.id)] || { pages: [], priceCol: 0, cols: {} });
          l.currency = sel.value;
          l.priceCol = ci;
          delete (l.cols || {})[ci];
          await savePackLinks();
          PACK_TABLES_CACHE = PACK_TABLES_STASH = null;
          renderAll();
        });
      });
      // Delete a column (and its cell in every row); the price column stays.
      async function removeColumn(ci) {
        if (!confirm(window.t("pack_remove_column_confirm").replace("{name}", materialDisplayName(t.columns[ci] || "")))) { renderAll(); return; }
        syncFromDom();
        t.columns.splice(ci, 1);
        t.rows.forEach((r) => r.cells.splice(ci, 1));
        await ensurePackLinks();
        const l0 = PACK_LINKS[String(t.id)];
        if (l0) {
          if (l0.priceCol > ci) l0.priceCol--;
          const cols = {}; Object.entries(l0.cols || {}).forEach(([k, v]) => { const n = Number(k); if (n < ci) cols[n] = v; else if (n > ci) cols[n - 1] = v; }); l0.cols = cols;
          if (l0.daily && Array.isArray(l0.daily.cols)) l0.daily.cols = l0.daily.cols.filter((n) => n !== ci).map((n) => (n > ci ? n - 1 : n));
          await savePackLinks();
        }
        renderAll();
        await persistTable();
      }
      panel.querySelectorAll("[data-pt-gemsdel]").forEach((b) => b.addEventListener("click", () => removeColumn(Number(b.dataset.col))));
      // Move column ci to place cj (dragged in "⇅ Arrange"; cells,
      // price/column settings and daily flags follow it).
      async function moveColumn(ci, cj) {
        if (ci === cj || cj < 0 || cj >= t.columns.length) return;
        syncFromDom();
        const mv = (arr) => { const [x] = arr.splice(ci, 1); arr.splice(cj, 0, x); };
        mv(t.columns);
        t.rows.forEach((r) => { while (r.cells.length < t.columns.length) r.cells.push(""); mv(r.cells); });
        await ensurePackLinks();
        const l0 = PACK_LINKS[String(t.id)];
        if (l0) {
          // Each old column number → its new one.
          const remap = (n) => (n === ci ? cj : ci < cj && n > ci && n <= cj ? n - 1 : cj < ci && n >= cj && n < ci ? n + 1 : n);
          if (typeof l0.priceCol === "number") l0.priceCol = remap(l0.priceCol);
          const cols = {}; Object.entries(l0.cols || {}).forEach(([k, v]) => { cols[remap(Number(k))] = v; }); l0.cols = cols;
          if (l0.daily && Array.isArray(l0.daily.cols)) l0.daily.cols = l0.daily.cols.map(remap);
          await savePackLinks();
        }
        PACK_TABLES_CACHE = PACK_TABLES_STASH = null;
        renderAll();
        await persistTable();
      }
      panel.querySelectorAll("[data-pt-coldrag]").forEach((h) => dragSort(h, {
        axis: "x",
        row: "th.pk-th",
        items: (th) => [...th.parentElement.querySelectorAll("th.pk-th")],
        span: (th) => th.closest("table"),
        place: () => {}, // the table is drawn again in its new order
        done: (th, from, to) => moveColumn(from, to),
      }));
      panel.querySelectorAll("[data-pt-colpick]").forEach((sel) => {
        sel.addEventListener("change", async () => {
          const ci = Number(sel.dataset.col);
          let value = sel.value;
          if (value === "__remove__") { await removeColumn(ci); return; }
          if (value === "__custom__") {
            const typed = prompt(window.t("pack_custom_name_prompt"), t.columns[ci] || "");
            if (typed == null || !typed.trim()) { renderAll(); return; }
            value = typed.trim();
          }
          syncFromDom();
          t.columns[ci] = value;
          await persistTable();
          await ensurePackLinks();
          const l = (PACK_LINKS[String(t.id)] = PACK_LINKS[String(t.id)] || { pages: [], priceCol: 0, cols: {} });
          l.cols = l.cols || {};
          if (packIsNonResourceColumn(value) && value.toLowerCase() !== "gems") l.priceCol = ci;
          // Any earlier manual choice for this column is replaced by the name.
          delete l.cols[ci];
          await savePackLinks();
          PACK_TABLES_CACHE = PACK_TABLES_STASH = null;
          renderAll();
        });
      });

      panel.querySelector("[data-pt-scaletoggle]").addEventListener("change", async (e) => {
        t.scale_enabled = e.target.checked;
        if (t.scale_enabled) {
          // The whole point of turning this on: immediately fill every row
          // from Row 1's ratios (and the Amount sequence itself), not just
          // wait for the next keystroke.
          applyAmountSequence(panel, t);
          applyScale(panel, t);
          syncFromDom();
        }
        await persistTable();
      });

      panel.querySelector("[data-pt-addcol]").addEventListener("click", async () => {
        syncFromDom();
        // Insert before the last column (Gems), not after it, so Gems stays last.
        const insertAt = t.columns.length - 1;
        t.columns.splice(insertAt, 0, `#${t.columns.length - 1}`);
        t.rows.forEach((r) => r.cells.splice(insertAt, 0, ""));
        // Column settings (price column, "Used for", daily flags) move with
        // their columns, like removeColumn/moveColumn do.
        await ensurePackLinks();
        const l0 = PACK_LINKS[String(t.id)];
        if (l0) {
          const shift = (n) => (n >= insertAt ? n + 1 : n);
          if (typeof l0.priceCol === "number") l0.priceCol = shift(l0.priceCol);
          const cols = {}; Object.entries(l0.cols || {}).forEach(([k, v]) => { cols[shift(Number(k))] = v; }); l0.cols = cols;
          if (l0.daily && Array.isArray(l0.daily.cols)) l0.daily.cols = l0.daily.cols.map(shift);
          await savePackLinks();
        }
        renderAll();
        await persistTable();
      });
      panel.querySelector("[data-pt-addrow]").addEventListener("click", async () => {
        syncFromDom();
        t.rows.push(blankRow(t.columns.length));
        const newRowIndex = t.rows.length - 1;
        renderAll();
        // The new row starts blank - immediately fill it (Amount from the
        // fixed sequence, Gems, and ratio columns) instead of waiting for
        // the user to type something in it first. Scoped to just this one
        // row so any other rows you've already hand-edited aren't touched.
        // renderAll() rebuilt the DOM, so re-select the fresh panel rather
        // than using the stale one.
        const freshPanel = listEl.querySelector(`[data-packtable="${ti}"]`);
        if (freshPanel) {
          buildPkBody(freshPanel); // drawn closed (e.g. a new table got its id): fill it anyway, as before
          applyAmountSequence(freshPanel, t, newRowIndex);
          applyGemsLookup(freshPanel, t, newRowIndex);
          if (t.scale_enabled !== false) applyRatioScale(freshPanel, t, newRowIndex);
          freshPanel.querySelectorAll("[data-pt-cell]").forEach((inp) => {
            t.rows[Number(inp.dataset.row)].cells[Number(inp.dataset.col)] = inp.value;
          });
          refreshTotalsIn(freshPanel, t);
        }
        await persistTable();
      });
      // Duplicate: a full copy of the table (cells, columns, title) and of
      // its settings (pages, availability, ladder/choice, row limits,
      // group), placed right after the original.
      // Restore a game-pack table's original columns and numbers.
      const restoreBtn = panel.querySelector("[data-pt-restore]");
      if (restoreBtn) restoreBtn.addEventListener("click", async () => {
        const preset = PACK_PRESET_TABLES.find((pp) => pp.title === t.title);
        if (!preset || !confirm(window.t("pack_restore_confirm"))) return;
        t.columns = preset.columns.slice();
        t.rows = preset.rows.map((r) => ({ ...r, cells: r.cells.slice() }));
        t.scale_enabled = false;
        await persistTable();
        PACK_TABLES_CACHE = PACK_TABLES_STASH = null;
        renderAll();
      });
      panel.querySelector("[data-pt-duplicate]").addEventListener("click", async () => {
        syncFromDom();
        if (String(t.id).startsWith("new-")) await persistTable();
        await ensurePackLinks();
        const fromTemplate = packLinkFor(t.id).template;
        const payload = { title: fromTemplate ? `${String(t.title).replace(/\s*type$/i, "")} (${window.t("mp_mine_suffix")})` : `${t.title} (${window.t("pack_copy_suffix")})`, columns: t.columns.slice(), rows: t.rows.map((r) => ({ ...r, cells: r.cells.slice() })), sort_order: ti + 1, scale_enabled: t.scale_enabled !== false, updated_at: new Date().toISOString() };
        let saved;
        try {
          [saved] = await sb(`pack_tables`, { method: "POST", body: JSON.stringify({ user_id: USER_ID, ...payload }) });
        } catch (err) { toast("Couldn't duplicate table", true); return; }
        const src = PACK_LINKS[String(t.id)];
        if (src) PACK_LINKS[String(saved.id)] = JSON.parse(JSON.stringify(src));
        if (fromTemplate) PACK_LINKS[String(saved.id)] = { ...(PACK_LINKS[String(saved.id)] || { priceCol: 0, cols: {} }), group: PACK_MINE_GROUP, hideVisitors: true, pages: [] };
        await savePackLinks();
        tables.splice(ti + 1, 0, { ...payload, id: saved.id });
        tables.forEach((tb, i) => { tb.sort_order = i; });
        PACK_TABLES_CACHE = PACK_TABLES_STASH = null;
        // the owner window moves to the copy (its Pack settings); its category fold opens behind
        if (IS_OWNER && PACKS_OPEN.has(String(t.id))) {
          const nid = String(saved.id);
          PKB_OPEN.add(String((PACK_LINKS[nid] && PACK_LINKS[nid].group) || "")); pkbOpenSave();
          if (PKL_CAT !== "all") { const gg = String((PACK_LINKS[nid] && PACK_LINKS[nid].group) || ""); PKL_CAT = gg ? "cat:" + gg : "none"; pklCatSave(); }
          PKB_VIEW.set(nid, "set");
          PACKS_OPEN.clear(); PACKS_OPEN.add(nid);
          if (history.state && history.state.tab === "packs" && history.state.pkb) history.replaceState({ ...history.state, pkb: nid }, "", location.pathname + location.search);
        }
        renderAll();
        toast(window.t("pkv_dup_done").replace("{t}", payload.title));
        await Promise.all(tables.filter((tb) => !String(tb.id).startsWith("new-")).map((tb) => sb(`pack_tables?id=eq.${tb.id}`, { method: "PATCH", body: JSON.stringify({ sort_order: tb.sort_order }) }).catch(() => null)));
      });
      panel.querySelector("[data-pt-delete]").addEventListener("click", async () => {
        if (!confirm(`Delete "${t.title}"? This can't be undone.`)) return;
        if (!String(t.id).startsWith("new-")) {
          try {
            await sb(`pack_tables?id=eq.${t.id}`, { method: "DELETE" });
          } catch (err) {
            toast("Couldn't delete table", true);
            return;
          }
        }
        tables.splice(ti, 1);
        renderAll();
      });
      panel.querySelector("[data-pt-delcollast]").addEventListener("click", async () => {
        syncFromDom();
        // Remove the last removable column - i.e. the one just before Gems
        // (Amount at 0 and Gems at the end are always locked in place).
        const ci = t.columns.length - 2;
        if (ci <= 0) { toast("Nothing left to remove between Amount and Gems", true); return; }
        await ensurePackLinks();
        const l0 = PACK_LINKS[String(t.id)];
        if (l0 && l0.priceCol === ci) { toast("That column is the price column - move it first", true); return; }
        t.columns.splice(ci, 1);
        t.rows.forEach((r) => r.cells.splice(ci, 1));
        // Column settings move with their columns, like removeColumn does.
        if (l0) {
          if (l0.priceCol > ci) l0.priceCol--;
          const cols = {}; Object.entries(l0.cols || {}).forEach(([k, v]) => { const n = Number(k); if (n < ci) cols[n] = v; else if (n > ci) cols[n - 1] = v; }); l0.cols = cols;
          if (l0.daily && Array.isArray(l0.daily.cols)) l0.daily.cols = l0.daily.cols.filter((n) => n !== ci).map((n) => (n > ci ? n - 1 : n));
          await savePackLinks();
        }
        renderAll();
        await persistTable();
      });
      // Delete any step (owner, 2 Dec 2026): the link's per-row settings and the owner's
      // purchases of this pack move up with the rows after it.
      panel.addEventListener("click", async (e) => {
        const del = e.target.closest && e.target.closest("[data-pkbdelstep]");
        if (!del) return;
        e.stopPropagation();
        if (!pkbDirtyFirst(panel)) return;
        const ri = Number(del.dataset.pkbdelstep);
        syncFromDom();
        if (t.rows.length <= 1 || !(ri >= 0 && ri < t.rows.length)) return;
        if (!confirm(window.t("pkv_del_step_q").replace("{n}", ri + 1))) return;
        t.rows.splice(ri, 1);
        const id = String(t.id), shift = (o) => { if (!o || typeof o !== "object") return o; const n = {}; Object.keys(o).forEach((k) => { const r = Number(k); if (!Number.isInteger(r)) { n[k] = o[k]; return; } if (r < ri) n[r] = o[k]; else if (r > ri) n[r - 1] = o[k]; }); return n; };
        const l0 = PACK_LINKS && PACK_LINKS[id];
        if (l0) {
          if (l0.rowMax) l0.rowMax = shift(l0.rowMax);
          if (Array.isArray(l0.vipRows)) l0.vipRows.splice(ri, 1);
          if (l0.trigger && Array.isArray(l0.trigger.levels)) l0.trigger.levels.splice(ri, 1);
          await savePackLinks();
        }
        const pl = (PACK_PURCHASES && PACK_PURCHASES.list) || [];
        let moved = false;
        const seqL = !!(l0 && l0.sequential);
        for (let j = pl.length - 1; j >= 0; j--) {
          const p0 = pl[j];
          if (String(p0.table) !== id) continue;
          // a buy of the deleted step: a ladder keeps the steps before it, anything else goes
          if (Number(p0.row) === ri && !p0.choice) { moved = true; if (seqL && ri > 0 && !(Number(p0.from) >= ri)) p0.row = ri - 1; else { pl.splice(j, 1); continue; } }
          ["row", "from", "extraFrom"].forEach((k) => { const v = Number(p0[k]); if (p0[k] != null && Number.isInteger(v) && v > ri) { p0[k] = v - 1; moved = true; } });
        }
        if (moved) saveCalcState("pack_purchases", PACK_PURCHASES);
        renderAll();
        await persistTable();
      });
      panel.querySelector("[data-pt-delrowlast]").addEventListener("click", async () => {
        syncFromDom();
        if (t.rows.length <= 1) { toast("Keep at least one row (Row 1 sets the scale)", true); return; }
        t.rows.pop();
        renderAll();
        await persistTable();
      });
    });
  }

  if (document.getElementById("packsAddTable")) document.getElementById("packsAddTable").addEventListener("click", async () => {
    tables.unshift({
      id: `new-${Date.now()}`,
      title: "Table name here",
      columns: ["$", "#1", "#2", "Gems"],
      rows: [blankRow(4)],
      sort_order: 0,
      scale_enabled: true,
    });
    // Renumber everyone so the new table is first and existing tables shift
    // down, then persist that new order for any table already saved (so a
    // reload reflects it immediately, not just after each is re-saved).
    tables.forEach((tb, i) => { tb.sort_order = i; });
    pkbOpen(tables[0].id);
    const updates = tables
      .filter((tb) => !String(tb.id).startsWith("new-"))
      .map((tb) => sb(`pack_tables?id=eq.${tb.id}`, { method: "PATCH", body: JSON.stringify({ sort_order: tb.sort_order }) }).catch(() => null));
    await Promise.all(updates);
  });

  // ---- Price strip: USD price points (owner edits) + the viewer's own
  // currency and store prices (saved in their browser). ----
  function renderPriceStrip() {
    const el = document.getElementById("packsPriceStrip");
    if (!el) return;
    const slots = currencyPriceSlots();
    const code = DISPLAY_CURRENCY && DISPLAY_CURRENCY !== "USD" ? DISPLAY_CURRENCY : "";
    const rate = code ? currencyRates()[code] : 0;
    const own = code ? (myStorePrices()[code] || {}) : {};
    // One row per price point:
    // the US $ price (the owner edits it), → your store's price in the chosen
    // currency, ✕ (owner). Same data attributes, so the handlers below are unchanged.
    const curOpts = `<option value="" ${code ? "" : "selected"}>USD $</option>${PACK_CURRENCIES.filter((c) => c.code !== "USD").map((c) => `<option value="${c.code}" ${c.code === code ? "selected" : ""}>${c.code} ${esc(c.symbol)}</option>`).join("")}`;
    el.innerHTML = `
      <div class="panel pp-box">
        <div class="pp-head">
          <h3>${esc(t("price_points_title"))}</h3>
          <select data-pp-currency class="keep-w" aria-label="${esc(t("price_points_cur"))}">${curOpts}</select>
        </div>
        <p class="desc">${esc(t("price_points_desc"))}</p>
        <div class="pp-list">
          <div class="pp-row pp-hd"><span>USD $</span><span></span><span>${code ? esc(code) : ""}</span><span></span></div>
          ${slots.map((sl) => {
            const fallback = code ? (currencySlotPrice(Number(sl), code) ?? (rate > 0 ? Number(sl) * rate : null)) : null;
            return `<div class="pp-row">
              <span class="pp-usd">${IS_OWNER ? `<input type="number" step="0.01" min="0" data-pp-usd="${sl}" value="${sl}" class="keep-w pp-input" aria-label="US $" />` : `<b>$${sl}</b>`}</span>
              <span class="pp-arr" aria-hidden="true">&#8594;</span>
              <span class="pp-own">${code ? `<input type="number" step="any" min="0" data-pp-own="${sl}" value="${own[sl] ?? ""}" placeholder="${fallback != null ? fallback.toFixed(2) : ""}" class="keep-w pp-input${own[sl] ? " mine" : ""}" aria-label="${esc(code)}" />` : `<span class="meta">&mdash;</span>`}</span>
              ${IS_OWNER ? `<button type="button" class="pp-del" data-pp-del="${sl}" title="Remove" aria-label="Remove">&times;</button>` : "<span></span>"}
            </div>`;
          }).join("")}
          ${IS_OWNER ? `<div class="pp-row pp-addrow"><span class="pp-usd"><input type="number" step="0.01" min="0" data-pp-add placeholder="+ ${esc(t("price_points_add"))}" class="keep-w pp-input" aria-label="${esc(t("price_points_add"))}" /></span></div>` : ""}
        </div>
        ${code ? (Object.keys(own).length ? `<button type="button" class="btn small ghost pp-clear" data-pp-clear>${esc(t("price_points_clear"))}</button>` : "") : `<div class="meta pp-pick">${esc(t("price_points_pick"))}</div>`}
      </div>`;
    const refreshPrices = () => { PACK_PLAN_CACHE.clear(); if (typeof budgetInvalidate === "function") budgetInvalidate(); renderPriceStrip(); renderAll(); };
    el.querySelector("[data-pp-currency]").addEventListener("change", (e) => { setDisplayCurrency(e.target.value); setPacksPageCurrency(e.target.value); refreshPrices(); });
    el.querySelectorAll("[data-pp-own]").forEach((inp) => inp.addEventListener("change", () => {
      setMyStorePrice(code, inp.dataset.ppOwn, Number(inp.value));
      refreshPrices();
    }));
    const clearBtn = el.querySelector("[data-pp-clear]");
    if (clearBtn) clearBtn.addEventListener("click", () => {
      const all = myStorePrices(); delete all[code];
      try { localStorage.setItem("my_store_prices", JSON.stringify(all)); } catch (e) {}
      refreshPrices();
    });
    if (!IS_OWNER) return;
    const savePoints = async (list, from, to) => {
      try { await savePackPricePoints(list, from, to); toast("Saved"); } catch (err) { toast(err.message || "Couldn't save", true); }
      refreshPrices();
    };
    el.querySelectorAll("[data-pp-usd]").forEach((inp) => inp.addEventListener("change", () => {
      const from = inp.dataset.ppUsd, n = Number(inp.value);
      if (!(n > 0)) { toast("Enter a price like 4.99", true); renderPriceStrip(); return; }
      const to = n.toFixed(2);
      if (to === from) return;
      if (slots.includes(to)) { toast(`$${to} is already there`, true); renderPriceStrip(); return; }
      savePoints(slots.map((x) => (x === from ? to : x)).sort((a, b) => Number(a) - Number(b)), from, to);
    }));
    el.querySelectorAll("[data-pp-del]").forEach((b) => b.addEventListener("click", () => {
      if (!confirm(`Remove the $${b.dataset.ppDel} price point?`)) return;
      savePoints(slots.filter((x) => x !== b.dataset.ppDel));
    }));
    const addIn = el.querySelector("[data-pp-add]");
    if (addIn) addIn.addEventListener("change", () => {
      const n = Number(addIn.value);
      if (!(n > 0)) return;
      const key = n.toFixed(2);
      if (slots.includes(key)) { toast(`$${key} is already there`, true); return; }
      savePoints([...slots, key].sort((a, b) => Number(a) - Number(b)));
    });
  }

  renderPriceStrip();
  // Every dated pack's own date sits here (above Pack prices) for everyone.
  renderMyPackDates(document.getElementById("packsMyDates"), tables, true);
  // The new heroes date is set on the State Timeline only (owner, 8 Dec 2026).
  const ngFocus = PKB_DP_FOCUS;
  PKB_DP_FOCUS = null;
  if (ngFocus) pkbDpShow(true, "ng");
  pkbDpSub();
  renderAll();
  pkbReady = true;
  // Tables with a hero's own shards column (the VIP packs …): the heroes'
  // pictures for those columns; drawn again once they're known.
  const heroCol = /^(.+) (shards|widgets)$/i;
  if (tables.some((tb) => Object.values(packEffectiveCols(tb)).some((c) => heroCol.test(String(c)) && !/general hero/i.test(String(c)) && !HERO_IMG_BY_NAME[heroCol.exec(String(c))[1]]))) {
    ngHeroRows().then((heroes) => {
      const before = Object.keys(HERO_IMG_BY_NAME).length;
      noteHeroImages(heroes);
      if (seq === RENDER_SEQ && listEl.isConnected && Object.keys(HERO_IMG_BY_NAME).length !== before) renderAll();
    }).catch(() => {});
  }
  // The New Gen hero copies of the pattern tables, under their rows.
  ngHeroTables(tables).then((copies) => {
    if (seq !== RENDER_SEQ || !listEl.isConnected) return;
    PKB_NG = pkbNgBuild(copies);
    pkbNgFill();
  }).catch(() => {});
  // Came from ⚙ on My Purchases' Weekly cards: open that pack's settings.
  if (PACK_SETTINGS_FOCUS) { const id = PACK_SETTINGS_FOCUS; PACK_SETTINGS_FOCUS = null; setTimeout(() => packOpenSettingsHere(id), 50); }
  // A new pack with options was just made (Scan → New pack): its window, with the option tabs.
  if (PKB_INFO_PENDING) { const k = PKB_INFO_PENDING; PKB_INFO_PENDING = null; setTimeout(() => { if (listEl.isConnected && PKB_UNITS.has(k.slice(3))) pkbInfoOpen(k); }, 50); }
  // Came from "Open pack ›" on the Pack calendar: open that pack's window.
  if (PACK_OPEN_FOCUS) { const id = PACK_OPEN_FOCUS; PACK_OPEN_FOCUS = null; if (tables.some((tb) => String(tb.id) === id)) setTimeout(() => pkbOpen(id), 50); }
  // Came from "✎ Fix" on a planned pack (step 158): its window opens in edit mode on the plan's step.
  if (PACK_FIX_FOCUS && !IS_OWNER) { const f = PACK_FIX_FOCUS; PACK_FIX_FOCUS = null; if (tables.some((tb) => String(tb.id) === f.id)) setTimeout(() => { if (listEl.isConnected) pkbFixHere(f); }, 50); }
  // Came from a row on My packs (admin): that pack's window opens in place of
  // this page's history entry, so Back / ‹ return to My packs.
  if (PKB_OPEN_PENDING) {
    const id = PKB_OPEN_PENDING;
    PKB_OPEN_PENDING = null;
    if (tables.some((tb) => String(tb.id) === id)) { history.replaceState({ tab: "packs", pkb: id }, "", location.pathname + location.search); pkbOpen(id); }
  }
}
// The pack settings box title: "Pack settings · Used for (2)".
function packLinkSummaryText(n) {
  return `${t("pk_settings")} · ${t("pack_used_for")}${n ? ` (${n})` : ""}`;
}
function packGroupsChecked(pages) {
  return PACK_PAGE_GROUPS.filter((g) => g.pages.some((k) => (pages || []).includes(k))).length;
}
// Shown on the Packs page for chance-based chests, so the numbers are
// understood as averages over many chests, not guaranteed drops.
const PACK_BUNDLE_NOTES = {
  "Lucky Gear Chest": "1.6% chance of 1 Mythic Gear per chest → counted as 0.016 Mythic Gear per chest (average). 63 chests ≈ 1 Mythic Gear.",
  "Random Chief Gear Chest": "One random Chief Gear material. Alloy: x5000 0.5%, x2500 3%, x1200 15%, x600 31.5%; Polish: x50 0.25%, x25 1.5%, x12 7.5%, x6 15.75%; Design: x50 0.25%, x20 1.5%, x10 7.5%, x5 15.75% → counted as ≈469 Alloy, ≈2.35 Polish and ≈1.96 Design per chest (average).",
  "Random Charm Chest": "Guides: x15 0.5%, x8 3%, x4 15%, x2 31.5%; Designs: same odds → counted as ≈1.55 Guides and ≈1.55 Designs per chest (average).",
  "FC Chest": "x200 0.5%, x100 1.5%, x50 5.5%, x20 10.5%, x10 27%, x5 55% \u2192 counted as 12.8 Fire Crystal per chest (average).",
  "FC Crate": "Weekly card crate — x100 0.4%, x60 0.8%, x40 1.6%, x20 2.5%, x10 8.5%, x5 86.2% \u2192 counted as 7.18 Fire Crystal per crate (average).",
  "Pet Chest": "Each chest opens into one of: 7 Manual, 2 Potion or 1 Serum (your choice). The pack cost turns chests into whichever the plan is short of.",
};
// Speed: this list is built for every resource dropdown on the Packs page
// (hundreds per redraw). The names are sorted once per language/order and
// reused, with one shared collator (calling localeCompare with options
// builds a new one on every comparison, which made each redraw take ~1 s
// on a phone). Same order as before: Intl.Collator#compare matches
// localeCompare with the same locale/options.
const PACK_RESOURCE_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
let PACK_RESOURCE_SORTED = { key: null, list: [] };
function packResourceChoices(current) {
  const cfg = packResourceConfig();
  const hiddenLower = new Set([...cfg.hidden, ...cfg.removed].map((n) => String(n).toLowerCase()));
  const cur = current ? String(current).toLowerCase() : "";
  const names = packAllResourceNames().concat(packHeroShardNames());
  const key = `${LANG}\u0001${cfg.order.join("\u0002")}\u0001${names.join("\u0002")}`;
  if (PACK_RESOURCE_SORTED.key !== key) {
    const orderOf = new Map();
    cfg.order.forEach((o, i) => { const k = String(o).toLowerCase(); if (!orderOf.has(k)) orderOf.set(k, i); });
    const items = names.map((n) => ({ n, o: orderOf.has(n.toLowerCase()) ? orderOf.get(n.toLowerCase()) : Infinity, d: materialDisplayName(n) }));
    items.sort((a, b) => (a.o !== b.o ? a.o - b.o : PACK_RESOURCE_COLLATOR.compare(a.d, b.d)));
    PACK_RESOURCE_SORTED = { key, list: items.map((x) => x.n) };
  }
  // Filtering the sorted list keeps the same order as filtering first.
  return PACK_RESOURCE_SORTED.list.filter((n) => (!PACK_RESOURCE_HIDDEN.has(n) && !hiddenLower.has(n.toLowerCase())) || n.toLowerCase() === cur);
}
// "Starts: A date | State Timeline" (owner, 8 Dec 2026): a pack can start with a
// State Timeline stop (e.g. T12 opens) instead of a date; see packLinkForBase.
// "Opens with" rows (Pack settings and New pack): the stop (or "always on sale"), and only
// for "Every new heroes / pet unlock" a Lasts row (those set the schedule themselves).
function pkswRowsHtml(sw, ub, win, pre) {
  const st = sw ? packStartStop(sw) : null, every = /^n:/.test(sw || "");
  const seg = (a, b, on, attr) => `<span class="pksw-seg"><button type="button" ${attr}="a" class="${on === "a" ? "on" : ""}">${a}</button><button type="button" ${attr}="b" class="${on === "b" ? "on" : ""}">${b}</button></span>`;
  let h = `<div class="pksw-l1"><b>${esc(t("pksw_starts"))}</b><small>${esc(t("pksw_starts_sub"))}</small></div>`;
  h += sw ? `<div class="pksw-sr"><button type="button" class="pksw-stop" data-${pre}pick>${st && st.img ? `<img src="${esc(st.img)}" alt="" />` : `<span class="pksw-ic">${sw === "n:gen" ? "&#11088;" : sw === "n:pet" ? "&#128062;" : "&#128275;"}</span>`}<span class="pksw-t"><b>${esc(st ? st.label : sw)}</b>${!st || st.every ? "" : `<small>${esc(st.day == null ? t("pksw_later") : t("pksw_day").replace("{d}", st.day.toLocaleString()))}</small>`}</span><span class="pksw-ch">${esc(t("pksw_change"))} &rsaquo;</span></button><button type="button" class="pksw-x" data-${pre}clr aria-label="${esc(t("pksw_clear"))}">&times;</button></div>`
    : `<button type="button" class="pksw-stop none" data-${pre}pick><span class="pksw-ic">&#128275;</span><span class="pksw-t"><b>${esc(t("pksw_none"))}</b><small>${esc(t("pksw_none_sub"))}</small></span><span class="pksw-ch">${esc(t("pksw_pick_b"))} &rsaquo;</span></button>`;
  if (every) h += `<div class="bset-row"><span class="bset-l">${esc(t("pksw_lasts"))}</span><span class="bset-c">${seg(esc(t("pksw_until")), esc(t("pksw_days")), ub ? "a" : "b", `data-${pre}ub`)}${ub ? "" : `<input type="number" min="1" step="1" class="keep-w" data-${pre}days value="${esc(String(Math.max(1, Math.round(Number(win) || 3))))}" style="width:60px;margin-inline-start:6px;" />`}</span></div>`;
  return h;
}
function pkswHtml(id) {
  const l = (PACK_LINKS || {})[String(id)] || {}, sw = typeof l.startWith === "string" && l.startWith ? l.startWith : "";
  return pkswRowsHtml(sw, l.untilBought === true, l.window, "pksw");
}
function pkswPickOpen(id, done, cur0) {
  document.getElementById("pkswSheet")?.remove();
  const stops = packStartChoices(), cur = cur0 !== undefined ? cur0 : ((PACK_LINKS || {})[String(id)] || {}).startWith;
  const ov = document.createElement("div");
  ov.className = "pkb-ov pkb-dpov"; ov.id = "pkswSheet";
  const grpT = { next: "pksw_g_next", unl: "pksw_g_unl" };
  const list = (q) => ["next", "unl"].map((g) => {
    const xs = stops.filter((x) => x.grp === g && (!q || x.label.toLowerCase().includes(q)));
    return xs.length ? `<div class="pksw-gh">${esc(t(grpT[g]))}</div>${xs.map((x) => `<button type="button" class="pksw-it${x.id === cur ? " on" : ""}" data-pkswit="${esc(x.id)}">${x.img ? `<img src="${esc(x.img)}" alt="" />` : `<span class="pksw-ic">${x.id === "n:gen" ? "&#11088;" : x.id === "n:pet" ? "&#128062;" : "&#128275;"}</span>`}<span class="pksw-t"><b>${esc(x.label)}</b>${x.sub ? `<small>${esc(x.sub)}</small>` : ""}</span><span class="pksw-d">${esc(x.every ? "" : x.day == null ? t("pksw_later") : t("tl_day").replace("{d}", x.day.toLocaleString()))}${x.id === cur ? " ✓" : ""}</span></button>`).join("")}` : "";
  }).join("");
  ov.innerHTML = `<div class="pkb-sheet pkb-dps" role="dialog" aria-label="${esc(t("pksw_pick"))}"><div class="pkb-dpgr" aria-hidden="true"></div><div class="pkb-sh-h"><b>${esc(t("pksw_pick"))}</b>${closeXHtml("data-pkswx", "pkb-dpx")}</div><div class="pkb-sh-b"><input type="search" class="pksw-q" placeholder="${esc(t("pksw_search"))}" /><div class="pksw-l">${list("")}</div></div></div>`;
  document.body.appendChild(ov);
  const close = () => ov.remove();
  ov.addEventListener("click", (e) => {
    if (e.target === ov || e.target.closest("[data-pkswx]")) { close(); return; }
    const it = e.target.closest("[data-pkswit]");
    if (it) { close(); done(it.dataset.pkswit); }
  });
  ov.querySelector(".pksw-q").addEventListener("input", (e) => { ov.querySelector(".pksw-l").innerHTML = list(e.target.value.trim().toLowerCase()); });
}
async function savePackLinks() {
  NEW_GEN_BASE_MEMO = null;
  PACK_PLAN_CACHE.clear();
  if (typeof budgetInvalidate === "function") budgetInvalidate();
  saveCalcState("packs_links", PACK_LINKS || {});
}
function vipHeroStarsNow(name) {
  const tr = vipTrackOf(name);
  return Math.max(vipSpecialStars(name), tr && tr.row ? Math.min(5, Math.floor(Number(tr.row.current_stars) || 0)) : 0);
}
function vipHeroMaxed(name) { return vipHeroStarsNow(name) >= 5; }
// The VIP pack hero a table's VIP rows give shards of (null for other tables).
function vipPackHeroOf(tableId) {
  const l = packLinkRaw(tableId).l;
  if (!Array.isArray(l.vipRows)) return null;
  const cols = Object.values(l.cols || {});
  return VIP_PACK_HEROES.find((n) => cols.includes(`${n} Shards`)) || null;
}
async function vipHeroesCheck() {
  await preloadCalcStates();
  if (VIP_PACK_HEROES.every((n) => vipSpecialStars(n) >= 5)) return;
  const by = {};
  await Promise.all(VIP_PACK_HEROES.map(async (n) => { by[n] = await vipHeroTrack(n).catch(() => null); }));
  VIP_TRACK = { user: USER_ID, by };
}
const PACK_TEMPLATE_SOURCES = [
  { title: "Wishful type", from: ["Wishfull", "Wishful"] },
  { title: "Mix & Match type", from: ["Mix & Match"] },
  { title: "Regular pack type", from: ["Lunar Amber Pack"] },
];
function packMyPacksLimit() {
  const n = PACK_LINKS && PACK_LINKS.__settings ? Number(PACK_LINKS.__settings.myPacksLimit) : NaN;
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 5;
}
function packTemplateKind(link) { return link.pickCols > 0 ? (link.pickOrder ? "wishful" : "mixmatch") : "regular"; }
async function saveMyPacks() {
  PACK_PLAN_CACHE.clear();
  PACK_TABLES_CACHE = PACK_TABLES_STASH = null;
  if (typeof budgetInvalidate === "function") budgetInvalidate();
  saveCalcState("my_packs", { tables: MY_PACKS });
}
// { expert, levels: { rowIndex: level }, days } or null.
// Triggered pack status per row, shown under the table for everyone.
function packTriggerStatusHtml(tb) {
  const link = packLinkFor(tb.id);
  const trig = link.trigger;
  if (!trig) return "";
  const lv = packExpertLevel(trig.expert);
  const color = { coming: "var(--good)", now: "var(--ice)", done: "var(--muted)", notreached: "#e0b25a", nolevel: "var(--muted)" };
  const rows = (tb.rows || []).map((r, ri) => {
    const price = packParseNum((r.cells || [])[link.priceCol]);
    const st = packTriggerRowStatus(trig, ri);
    return `<div style="display:flex; justify-content:space-between; align-items:center; gap:8px; padding:3px 0; border-top:1px solid var(--line);">
      <span>${price ? esc(packFmtMoney(price, link.currency)) : "#" + (ri + 1)}${st.level ? ` <span class="meta">· Lv ${st.level}</span>` : ""}</span>
      <span style="font-size:10.5px; font-weight:700; color:${color[st.state]};">${esc(t("pk_trig_" + st.state))}</span></div>`;
  }).join("");
  return `<div data-pktrigstatus style="margin-top:8px; font-size:11.5px;">
    <div style="display:flex; flex-wrap:wrap; gap:6px; align-items:center; margin-bottom:4px;">
      <span style="font-size:10.5px; padding:1px 8px; border-radius:6px; background:var(--ice); color:#0f141b; font-weight:700;">${esc(dataName(trig.expert))} · ${trig.days === 1 ? esc(t("pk_trig_one_day")) : `${trig.days} ${esc(t("pk_daily_days"))}`} · ${esc(t("pack_reset_once"))}</span>
      <span class="meta" style="font-size:10.5px;">${esc(t("pk_trig_expert_now").replace("{e}", dataName(trig.expert)).replace("{c}", lv.current).replace("{t}", Math.max(lv.current, lv.desired)))}</span>
    </div>${rows}</div>`;
}
// A pack's name inside its event: the title without the event name (or the
// default prefix) and its ":" / " - ", e.g. "Classic"; else the whole title.
function packEventShort(title, names) {
  const s = String(title || "").trim();
  for (const n of names || []) {
    const words = String(n || "").trim().split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    const pat = words.map((w) => w.replace(/s$/i, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "s?").join("\\s+");
    const m = new RegExp("^" + pat + "(?:\\s*:|\\s+[-–—])\\s*(.+)$", "i").exec(s);
    if (m && m[1].trim()) return m[1].trim();
  }
  return s;
}
function packSaveMyRowMax(all) {
  try { localStorage.setItem("pack_my_rowmax", JSON.stringify(all)); } catch (e) {}
  PACK_PLAN_CACHE.clear();
  PACK_TABLES_CACHE = PACK_TABLES_STASH = null;
  if (typeof budgetInvalidate === "function") budgetInvalidate();
}
function packSaveMyEdits(all) {
  try { localStorage.setItem("pack_my_edits", JSON.stringify(all)); } catch (e) {}
  PACK_PLAN_CACHE.clear();
  PACK_TABLES_CACHE = PACK_TABLES_STASH = null;
  if (typeof budgetInvalidate === "function") budgetInvalidate();
}
function packTablesStash() {
  if (PACK_TABLES_CACHE && PACK_TABLES_CACHE._inSig) PACK_TABLES_STASH = { cache: PACK_TABLES_CACHE, groups: PACK_GROUPS_CACHE.tables === PACK_TABLES_CACHE ? PACK_GROUPS_CACHE : null, gen: PACK_GROUPS_GEN };
  PACK_TABLES_CACHE = null;
}
// ------------------------------------------------------------
// Availability: how often a pack table comes back.
//   reset: "unlimited" - can be bought any time, as often as wanted
//          "once"      - one-time offer (a ladder can be run once)
//          number      - resets every N days; `buys` per row per reset
//                        (a ladder can be run once per reset)
// ------------------------------------------------------------
function setMyStorePrice(code, slot, value) {
  const all = myStorePrices();
  all[code] = all[code] || {};
  if (value > 0) all[code][slot] = value; else delete all[code][slot];
  if (!Object.keys(all[code]).length) delete all[code];
  try { localStorage.setItem("my_store_prices", JSON.stringify(all)); } catch (e) {}
}
function fmtMoneyIn(n, code) {
  try {
    return bidiNum(new Intl.NumberFormat(LANG === "en" ? undefined : LANG, { style: "currency", currency: code, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n));
  } catch (e) {
    return bidiNum(packCurrencySymbol(code) + Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  }
}
function setPacksPageCurrency(code) {
  try { if (code) localStorage.setItem("packs_currency", code); } catch (e) {}
}




// ============================================================
// PACK PRESETS
// Ready-made pack tables (the in-game weekly cards and calendar packs),
// added from the Packs page with one click. Only tables whose title+group
// isn't there yet are created, so it's safe to press again.
// ============================================================
const PACK_PRESET_TABLES = (() => {
  const ladder5 = (cols) => cols.map((c, i) => ({ cells: [["4.99", "9.99", "19.99", "49.99", "99.99"][i], ...c.map(String)] }));
  const W = { reset: 7 };
  const benefit = "Cards", cards = "Cards", cal = "Calendar packs";
  return [
    // ---- Weekly benefit cards (two independent tiers, weekly) ----
    { title: "Building Benefit Card", group: benefit, columns: ["$", "Speedup 1h", "Steel", "Gems"], rows: [{ cells: ["4.99", "47", "40000", "2500"] }, { cells: ["9.99", "107", "100000", "5000"] }], link: { ...W, pages: ["research_center", "t11_helios", "t12_research"] } },
    { title: "Pets Benefit Card", group: benefit, columns: ["$", "Food", "Pet Custom Chest", "Gems"], rows: [{ cells: ["4.99", "14000", "16", "2500"] }, { cells: ["9.99", "27500", "40", "5000"] }], link: { ...W, pages: ["pets"] } },
    { title: "Hero Gear Benefit Card", group: benefit, columns: ["$", "Essence Stones", "Lucky Gear Chest", "Gems"], rows: [{ cells: ["4.99", "25", "36", "2500"] }, { cells: ["9.99", "58", "84", "5000"] }], link: { ...W, pages: ["hero_gear"] } },
    { title: "Chief Gear Benefit Card", group: benefit, columns: ["$", "Design Plan", "Chief Gear Chest", "Random Chief Gear Chest", "Gems"], rows: [{ cells: ["4.99", "50", "39", "2", "2500"] }, { cells: ["9.99", "110", "97", "5", "5000"] }], link: { ...W, pages: ["chief_gear"] } },
    { title: "Chief Charm Benefit Card", group: benefit, columns: ["$", "Charm Designs", "Charm Guides", "Random Charm Chest", "Gems"], rows: [{ cells: ["4.99", "60", "60", "6", "2500"] }, { cells: ["9.99", "150", "150", "8", "5000"] }], link: { ...W, pages: ["charm"] } },
    // ---- Weekly/monthly cards (single tier, weekly) ----
    { title: "Fire Crystal Weekly Card", group: cards, columns: ["$", "FC Chest", "Fire Crystal", "Gems", "Fire Crystal"], rows: [{ cells: ["4.99", "1", "8", "100", "25"] }], link: { ...W, pages: [] } },
    { title: "Fire Crystal Shard Weekly Card", group: cards, columns: ["$", "Steel", "FC Shard", "Gems", "FCS"], rows: [{ cells: ["4.99", "20000", "36", "100", "26"] }], link: { ...W, pages: ["t11_helios", "t12_research"] } },
    { title: "Speedup Weekly Card", group: cards, columns: ["$", "Speedup 1h", "Speedup 5m", "Speedup 1m"], rows: [{ cells: ["4.99", "8", "48", "60"] }], link: { ...W, pages: ["experts", "experts_research"] } },
    { title: "Gear Weekly Card", group: cards, columns: ["$", "Lucky Gear Chest", "Essence Stones", "XP 100", "Lucky Gear Chest"], rows: [{ cells: ["4.99", "5", "1", "12", "7"] }], link: { ...W, pages: ["hero_gear"] } },
    // ---- Calendar packs (5-tier ladders, weekly) ----
    { title: "Troops Training", group: cal, columns: ["$", "Speedup 1h", "Speedup 5m", "Gems"], rows: ladder5([[44, 120, 2500], [88, 240, 5000], [176, 480, 10000], [440, 1200, 25000], [880, 2400, 50000]]), link: { ...W, sequential: true, pages: ["experts", "experts_research"] } },
    { title: "Tech Storm", group: cal, columns: ["$", "Speedup 1h", "Speedup 5m", "Gems"], rows: ladder5([[20, 180, 2500], [40, 360, 5000], [80, 720, 10000], [200, 1800, 25000], [400, 3600, 50000]]), link: { ...W, sequential: true, pages: ["experts", "experts_research"] } },
    { title: "Fire Crystal Building", group: cal, columns: ["$", "Fire Crystal", "Speedups", "Gems"], rows: ladder5([[60, 35, 2500], [120, 70, 5000], [240, 140, 10000], [600, 350, 25000], [1200, 700, 50000]]), link: { ...W, sequential: true, pages: [] } },
    { title: "Hall of Chiefs", group: cal, columns: ["$", "Speedup 1h", "Speedup 5m", "Gems"], rows: ladder5([[40, 135, 2500], [80, 270, 5000], [160, 540, 10000], [400, 1350, 25000], [800, 2700, 50000]]), link: { ...W, sequential: true, pages: ["experts", "experts_research"] } },
    // ---- Mix & Match: one ladder, each column is an option (pick one per tier) ----
    { title: "Mix & Match", group: cal, columns: ["$", "Fire Crystal", "Construction Speedup 1h", "Research Speedup 1h", "Troop Speedup 1h", "Design Plan", "Chief Gear Chest", "Steel"],
      rows: ladder5([[30, 22, 22, 22, 24, 12, 25000], [60, 44, 44, 44, 48, 24, 50000], [120, 88, 88, 88, 96, 48, 100000], [300, 220, 220, 220, 240, 120, 250000], [600, 440, 440, 440, 480, 240, 500000]]),
      link: { ...W, sequential: true, colOptions: true, pages: ["chief_gear", "research_center", "t11_helios", "t12_research"] } },
    // ---- Custom Pet Chest: one ladder, each column is an option ----
    { title: "Custom Pet Chest", group: cal, columns: ["$", "Food", "Pet Chest", "Common Marks", "Advanced Marks"],
      rows: ladder5([[5000, 6, 16, 2], [10000, 12, 32, 4], [20000, 24, 64, 8], [50000, 60, 160, 20], [100000, 120, 320, 40]]),
      link: { ...W, sequential: true, colOptions: true, pages: ["pets", "pets_refine"] } },
  ];
})();
// Creates the preset tables that don't exist yet. Returns how many were added.
async function packAddPresets(existingTables) {
  await ensurePackLinks();
  const have = new Set(existingTables.map((tb) => `${(packLinkFor(tb.id).group || "").toLowerCase()}|${String(tb.title || "").toLowerCase()}|${(tb.columns || []).join(",").toLowerCase()}`));
  let added = 0, order = existingTables.length;
  for (const p of PACK_PRESET_TABLES) {
    const key = `${p.group.toLowerCase()}|${p.title.toLowerCase()}|${p.columns.join(",").toLowerCase()}`;
    if (have.has(key)) continue;
    const payload = { title: p.title, columns: p.columns.slice(), rows: p.rows.map((r) => ({ ...r, cells: r.cells.slice() })), sort_order: order++, scale_enabled: false, updated_at: new Date().toISOString() };
    let saved;
    try { [saved] = await sb(`pack_tables`, { method: "POST", body: JSON.stringify({ user_id: USER_ID, ...payload }) }); }
    catch (err) { toast("Couldn't add preset tables", true); break; }
    if (!saved || saved.id == null) break;
    PACK_LINKS[String(saved.id)] = { pages: p.link.pages || [], priceCol: 0, cols: {}, sequential: !!p.link.sequential, option: !!p.link.option, colOptions: !!p.link.colOptions, choice: false, reset: p.link.reset, group: p.group, currency: "USD", buys: 1 };
    have.add(key); added++;
  }
  await savePackLinks();
  PACK_TABLES_CACHE = PACK_TABLES_STASH = null;
  return added;
}
