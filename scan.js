// WOS RST: the Backpack's Scan (reads game screenshots on the phone). Loaded by
// loadScanCode() in app.js the first time Scan is opened, after app.js, as a plain
// script: everything here can use app.js's functions and variables, and app.js
// reaches this file only through openBackpackScan() (the stub there calls
// openBackpackScanMain()). Keep it that way: anything another page uses belongs in
// app.js (SCAN_SIZE_COLORS, bpItemTab, SCAN_LEARNED, scanLearnedLoad …).
// Build id: checked by loadScanCode() (written by tools/stamp.js, don't edit).
window.SCAN_BUILD = "2ec5145f04";


// ---- Backpack: read game screenshots ----
// Everything runs on the phone; screenshots are never uploaded. Text is read
// with Tesseract, downloaded from jsdelivr the first time Scan is used (the
// browser keeps it after that). Reads the "Resource & Speedup Summary"
// Resources tab and the Backpack Speedup tab.
const SCAN_CDN = "https://cdn.jsdelivr.net/npm/";
let SCAN_WORKER = null;
let SCAN_PROGRESS = null; // the open Scan box shows the download progress
function scanWorker() {
  if (!SCAN_WORKER) {
    SCAN_WORKER = new Promise((resolve, reject) => {
      // A download that stops moving (bad connection) ends with an error
      // instead of spinning forever.
      let last = Date.now();
      const stall = setInterval(() => { if (Date.now() - last > 120000) { clearInterval(stall); reject(new Error("stalled")); } }, 5000);
      const done = (fn) => (v) => { clearInterval(stall); fn(v); };
      resolve = done(resolve); reject = done(reject);
      const start = () => window.Tesseract.createWorker("eng", 1, {
        workerPath: `${SCAN_CDN}tesseract.js@5.1.1/dist/worker.min.js`,
        corePath: `${SCAN_CDN}tesseract.js-core@5.1.1`,
        langPath: `${SCAN_CDN}@tesseract.js-data/eng@1.0.0/4.0.0_best_int`,
        logger: (m) => { last = Date.now(); if (SCAN_PROGRESS) SCAN_PROGRESS(m); },
      }).then(resolve, reject);
      if (window.Tesseract) { start(); return; }
      // The reader file is checked against its fingerprint (a changed copy is
      // refused); if the CDN copy can't be used, this site's own copy is.
      const load = (src, sri, fail) => {
        const s = document.createElement("script");
        if (sri) { s.integrity = sri; s.crossOrigin = "anonymous"; }
        s.src = src;
        s.onload = start;
        s.onerror = fail;
        document.head.appendChild(s);
      };
      load(`${SCAN_CDN}tesseract.js@5.1.1/dist/tesseract.min.js`, "sha384-GJqSu7vueQ9qN0E9yLPb3Wtpd7OrgK8KmYzC8T1IysG1bcvxvIO4qtYR/D3A991F",
        () => load("vendor/tesseract-5.1.1.min.js", "", () => reject(new Error("load"))));
    });
    SCAN_WORKER.catch(() => { SCAN_WORKER = null; });
  }
  return SCAN_WORKER;
}
async function scanRead(worker, canvas, params) {
  await worker.setParameters(Object.assign({ tessedit_pageseg_mode: "3", tessedit_char_whitelist: "" }, params || {}));
  const r = await worker.recognize(canvas);
  return { text: r.data.text || "", conf: r.data.confidence || 0 };
}
const scanCanvas = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; };

// Labelled blobs of a yes/no pixel mask: [{x, y, w, h, n, px}] (px = pixel indexes).
function scanBlobs(mask, w, h, keepPixels) {
  const seen = new Uint8Array(w * h), out = [], stack = [];
  for (let i = 0; i < w * h; i++) {
    if (!mask[i] || seen[i]) continue;
    let x0 = w, y0 = h, x1 = 0, y1 = 0, n = 0;
    const px = keepPixels ? [] : null;
    seen[i] = 1; stack.push(i);
    while (stack.length) {
      const p = stack.pop(), x = p % w, y = (p - x) / w;
      n++; if (px) px.push(p);
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const q = ny * w + nx;
        if (mask[q] && !seen[q]) { seen[q] = 1; stack.push(q); }
      }
    }
    out.push({ x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, n, px });
  }
  return out;
}

// Backpack item tiles: square, same-sized blocks on the dark blue panel.
// Returns boxes in the screenshot's own pixels, row by row.
function scanFindTiles(src) {
  const s = Math.min(1, 480 / src.width), w = Math.round(src.width * s), h = Math.round(src.height * s);
  const c = scanCanvas(w, h), g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(src, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data, mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const r = d[i * 4], gr = d[i * 4 + 1], b = d[i * 4 + 2], lum = (r + gr + b) / 3;
    mask[i] = (b - r > 50 && lum < 110) || lum < 45 ? 0 : 1;
  }
  const boxes = scanBlobs(mask, w, h).filter((b) => b.w >= w * 0.08 && b.h >= w * 0.08 && b.w / b.h > 0.8 && b.w / b.h < 1.25 && b.n > b.w * b.h * 0.6);
  if (boxes.length < 2) return [];
  const sizes = boxes.map((b) => b.w).sort((a, b) => a - b), mid = sizes[Math.floor(sizes.length / 2)];
  const tiles = boxes.filter((b) => Math.abs(b.w - mid) < mid * 0.12 && Math.abs(b.h - mid) < mid * 0.15)
    .map((b) => ({ x: b.x / s, y: b.y / s, w: b.w / s, h: b.h / s }));
  tiles.sort((a, b) => (Math.abs(a.y - b.y) < a.h / 2 ? a.x - b.x : a.y - b.y));
  return tiles.length >= 2 ? tiles : [];
}

const SCAN_SIZES = { 1: "1m", 3: "3m", 5: "5m", 60: "1h", 180: "3h", 480: "8h" }; // as read from the label
// Type marks, in the order of icons/scan-marks.png (32px each).
const SCAN_MARKS = ["Construction", "Troop", "Research", "Healing", "Expert"];
let SCAN_MARK_DATA = null;
function scanMarkData() {
  if (!SCAN_MARK_DATA) {
    SCAN_MARK_DATA = new Promise((resolve, reject) => {
      const img = new Image();
      // Read with CORS: the preview host serves pictures from another address,
      // and a picture read without it can't be measured (the canvas is blocked).
      img.crossOrigin = "anonymous";
      img.onload = () => {
        try {
          const c = scanCanvas(img.width, img.height), g = c.getContext("2d", { willReadFrequently: true });
          g.drawImage(img, 0, 0);
          resolve(g.getImageData(0, 0, img.width, img.height));
        } catch (e) { reject(e); }
      };
      img.onerror = () => reject(new Error("marks"));
      setTimeout(() => reject(new Error("marks timeout")), 45000); // no answer at all: stop waiting
      img.src = "icons/scan-marks.png";
    });
    SCAN_MARK_DATA.catch(() => { SCAN_MARK_DATA = null; });
  }
  return SCAN_MARK_DATA;
}

// White game text with a dark outline, as black on white for the reader.
// `digits` keeps only the characters sitting on the number's baseline.
function scanTextMask(td, x0, y0, x1, y1, digits) {
  const w = x1 - x0, h = y1 - y0, mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = ((y0 + y) * 140 + x0 + x) * 4, r = td[i], g = td[i + 1], b = td[i + 2];
    // Near-white: bright, not bluish (ice arrows) and not orange (tile colour).
    mask[y * w + x] = (r + g + b) / 3 > 175 && r >= b - 8 && g >= b - 15 && Math.max(r, g, b) - Math.min(r, g, b) < 55 ? 1 : 0;
  }
  let blobs = scanBlobs(mask, w, h, true).filter((b) => b.n > 2);
  if (digits) {
    const big = blobs.filter((b) => b.h >= 12 && b.h <= 34 && b.w < 28);
    if (!big.length) return null;
    // The number is right-aligned: its line is the one of the rightmost character.
    const last = big.reduce((a, b) => (b.x + b.w > a.x + a.w ? b : a)), base = last.y + last.h;
    // Only the number's own band: a badge drawn above it (the shield on
    // protected chests) can touch a digit and make it look too tall.
    const top = base - last.h - 3;
    if (blobs.some((b) => b.y < top && b.y + b.h > top)) {
      for (let y = 0; y < Math.max(0, top); y++) for (let x = 0; x < w; x++) mask[y * w + x] = 0;
      blobs = scanBlobs(mask, w, h, true).filter((b) => b.n > 2);
    }
    const onLine = blobs.filter((b) => b.h >= 12 && b.h <= 34 && b.w < 28 && Math.abs(b.y + b.h - base) < 7).sort((a, b) => a.x - b.x);
    // Near the tile's left edge (left of x = 21) only a digit right next to the
    // rest of the number counts (not a light bit of the picture).
    while (onLine.length && x0 + onLine[0].x < 21 && !(onLine[1] && onLine[1].x - onLine[0].x - onLine[0].w <= 14)) onLine.shift();
    if (!onLine.length) return null;
    const left = onLine[0].x;
    blobs = blobs.filter((b) => Math.abs(b.y + b.h - base) < 9 && b.x >= left - 2 && b.h <= 34);
  }
  if (!blobs.length) return null;
  // The reader can't see a lone "1" or "11" in the game font: thin blocks only.
  const ones = digits && blobs.every((b) => b.h >= 12 && b.w < b.h * 0.45) ? "1".repeat(blobs.length) : "";
  const draw = (ox, oy, cw, ch, k, pad) => {
    const c = scanCanvas(cw * k + pad * 2, ch * k + pad * 2), g = c.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.fillStyle = "#000";
    blobs.forEach((b) => b.px.forEach((p) => { const x = p % w; g.fillRect(pad + (x - ox) * k, pad + ((p - x) / w - oy) * k, k, k); }));
    return c;
  };
  const c = draw(0, 0, w, h, 2, 16);
  // Also cut tight and drawn bigger: the reader can miss a lone digit ("8")
  // in a wide empty strip.
  if (digits) {
    const ox = Math.min(...blobs.map((b) => b.x)), oy = Math.min(...blobs.map((b) => b.y));
    c.tight = draw(ox, oy, Math.max(...blobs.map((b) => b.x + b.w)) - ox, Math.max(...blobs.map((b) => b.y + b.h)) - oy, 4, 20);
  }
  c.ones = ones;
  // How many digits the number has (commas are shorter), to catch a digit the reader lost.
  if (digits) {
    // Digits stand on one line; a mark that ends higher (a badge's edge) is not a digit.
    const tall = Math.max(...blobs.map((b) => b.h)), foot = Math.max(...blobs.filter((b) => b.h >= tall * 0.6).map((b) => b.y + b.h));
    const shapes = blobs.filter((b) => b.h >= tall * 0.6 && b.y + b.h >= foot - 3).sort((a, b) => a.x - b.x);
    c.count = shapes.length;
    // Which digit shapes are thin "1"s, left to right (the reader can lose them: "171" → "7").
    c.thin = shapes.map((b) => b.w < b.h * 0.45);
    // A digit cut by the strip's left edge: the number may go on further left.
    c.edge = shapes.some((b) => b.x <= 0);
  }
  return c;
}

function scanTileFeature(td) {
  const f = new Uint8Array(SCAN_FEAT_W * SCAN_FEAT_H * 3);
  for (let cy = 0; cy < SCAN_FEAT_H; cy++) for (let cx = 0; cx < SCAN_FEAT_W; cx++) {
    let r = 0, g = 0, b = 0;
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
      const i = ((28 + cy * 4 + y) * 140 + 10 + cx * 4 + x) * 4;
      r += td[i]; g += td[i + 1]; b += td[i + 2];
    }
    const k = (cy * SCAN_FEAT_W + cx) * 3;
    f[k] = r / 16; f[k + 1] = g / 16; f[k + 2] = b / 16;
  }
  return f;
}

const scanFeatToB64 = (f) => btoa(String.fromCharCode(...f));
async function scanLearnedSave(entries) {
  if (!IS_OWNER) return;
  await ensureSiteConfigKey("scan_learned");
  await saveSiteConfig("scan_learned", { items: (((siteConfig("scan_learned", null) || {}).items) || []).concat(entries) });
}
const scanKnowsName = (n) => n !== SCAN_SKIP && (SCAN_ITEM_NAMES.includes(n) || SCAN_LEARNED.some((e) => e.n === n));
// A tab's item order with the taught items put after the item they followed
// (heroes' own shards have no fixed place, so they're left out).
function scanTabOrder(tab) {
  const list = (SCAN_TAB_ORDER[tab] || []).slice();
  SCAN_LEARNED.forEach((e) => {
    if (e.n === SCAN_SKIP || list.includes(e.n) || scanItemTab(e.n) !== tab || !e.after || (/ (Shards|Widgets)$/.test(e.n) && !/General Hero Shard/.test(e.n))) return;
    const k = list.indexOf(e.after);
    if (k >= 0) list.splice(k + 1, 0, e.n);
  });
  return list;
}
let SCAN_ITEM_DATA = null;
function scanItemData() {
  if (!SCAN_ITEM_DATA) {
    SCAN_ITEM_DATA = new Promise((resolve, reject) => {
      const img = new Image();
      // Read with CORS: the preview host serves pictures from another address,
      // and a picture read without it can't be measured (the canvas is blocked).
      img.crossOrigin = "anonymous";
      img.onload = () => {
        try {
          const c = scanCanvas(img.width, img.height), g = c.getContext("2d", { willReadFrequently: true });
          g.drawImage(img, 0, 0);
          resolve(g.getImageData(0, 0, img.width, img.height).data);
        } catch (e) { reject(e); }
      };
      img.onerror = () => reject(new Error("items"));
      setTimeout(() => reject(new Error("items timeout")), 45000); // no answer at all: stop waiting
      img.src = "icons/scan-items.png?v=7"; // bump when rows are added (icons are cached cache-first)
    });
    SCAN_ITEM_DATA.catch(() => { SCAN_ITEM_DATA = null; });
  }
  return SCAN_ITEM_DATA;
}
// Closest learned item and how far it is (average colour difference), and
// the closest different item, to tell a clear match from a close call.
function scanMatchItem(feat, refs) {
  const n = feat.length, best = new Map();
  SCAN_ITEM_NAMES.forEach((name, k) => {
    if ((k + 1) * (n / 3) * 4 > refs.length) return; // an older copy of the picture: no row yet
    let sum = 0;
    for (let i = 0, j = k * (n / 3) * 4; i < n; i += 3, j += 4) sum += Math.abs(feat[i] - refs[j]) + Math.abs(feat[i + 1] - refs[j + 1]) + Math.abs(feat[i + 2] - refs[j + 2]);
    const d = sum / n;
    if (!best.has(name) || d < best.get(name)) best.set(name, d);
  });
  SCAN_LEARNED.forEach((e) => {
    if (e.kind === "island") return; // Island Storehouse tiles (scanIslMatch)
    let sum = 0;
    for (let i = 0; i < n; i++) sum += Math.abs(feat[i] - e.g[i]);
    const d = sum / n;
    if (!best.has(e.n) || d < best.get(e.n)) best.set(e.n, d);
  });
  const [first, second] = [...best.entries()].sort((a, b) => a[1] - b[1]);
  return { name: first[0], dist: first[1], next: second ? second[1] : Infinity };
}
// A size label printed on top of the tile ("1K", "10K", "100", "1M", "10"):
// resource bundles (Meat / Wood / Coal / Iron / Gems), Hero XP bottles and
// Chief Stamina cans. Their totals come from the Summary screen, so Scan never
// asks about them. White digits across the top centre.
function scanTopLabel(td) {
  const x0 = 30, y0 = 2, w = 80, h = 30, mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = ((y0 + y) * 140 + x0 + x) * 4, r = td[i], g = td[i + 1], b = td[i + 2];
    mask[y * w + x] = r > 225 && g > 225 && b > 215 ? 1 : 0;
  }
  const blobs = scanBlobs(mask, w, h, false).filter((b) => b.h >= 10 && b.h <= 26 && b.w <= 22 && b.n > 12);
  if (blobs.length < 2 && !(blobs.length === 1 && blobs[0].w < blobs[0].h * 0.5)) return false;
  const bot = Math.max(...blobs.map((b) => b.y + b.h));
  const line = blobs.filter((b) => Math.abs(b.y + b.h - bot) <= 4);
  return line.length >= 1 && line.length === blobs.length && line.every((b) => b.y + b.h <= 28);
}
// The cream "S14" on a Gen's widget box (top left), as black digits on white;
// the "S" (first shape) is left out.
function scanGenLabel(td) {
  const x0 = 4, y0 = 14, w = 66, h = 40, mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = ((y0 + y) * 140 + x0 + x) * 4, r = td[i], g = td[i + 1], b = td[i + 2];
    mask[y * w + x] = r > 200 && g > 180 && b < 175 && r - b > 50 ? 1 : 0;
  }
  const blobs = scanBlobs(mask, w, h, true).filter((b) => b.h >= 12 && b.x + b.w < w - 1).sort((a, b) => a.x - b.x).slice(1);
  if (!blobs.length) return null;
  const k = 3, pad = 16, c = scanCanvas(w * k + pad * 2, h * k + pad * 2), g = c.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.fillStyle = "#000";
  blobs.forEach((b) => b.px.forEach((p) => { const x = p % w; g.fillRect(pad + x * k, pad + ((p - x) / w) * k, k, k); }));
  return c;
}
// The amount at a tile's bottom right, and whether it can be trusted.
async function scanTileAmount(worker, td) {
  // From near the left edge: 7-digit amounts ("1,305,730") start at x ≈ 16.
  const num = scanTextMask(td, 4, 87, 136, 136, true);
  if (!num) return { value: null, sure: false };
  const read = (c, mode) => scanRead(worker, c, { tessedit_pageseg_mode: mode, tessedit_char_whitelist: "0123456789,." });
  const got = (r) => r.text.replace(/\D/g, "").length;
  let res = await read(num, "7");
  // Very short numbers ("5", "11") sometimes read as nothing as a line, and a
  // thin "1" next to other digits can go missing ("31" read as "3"): then the
  // tight cut is read too and the one with all its digits is kept.
  for (const mode of ["8", "7"]) {
    if (got(res) >= num.count) break;
    const tight = await read(num.tight, mode);
    if (got(tight) > got(res) && got(tight) <= num.count) res = tight;
  }
  // Only thin "1" shapes: trust the count of shapes over the reader ("11" read as "1").
  if (num.ones && res.text.replace(/\D/g, "") !== num.ones) res = { text: num.ones, conf: 0 };
  // Some "1"s lost among other digits ("171" read as "7"): the reader gave
  // exactly the other digits, so put a "1" back at each thin shape.
  let rebuilt = false;
  if (!num.ones && num.thin && num.thin.some(Boolean)) {
    const d = res.text.replace(/\D/g, ""), wide = num.thin.filter((x) => !x).length;
    if (d.length < num.count && d.length === wide) {
      let k = 0;
      res = { text: num.thin.map((x) => (x ? "1" : d[k++])).join(""), conf: 0 };
      rebuilt = true;
    }
  }
  const raw = res.text.replace(/\s/g, "").replace(/\./g, ",");
  const digits = raw.replace(/\D/g, "");
  if (!digits) return { value: null, sure: false };
  return { value: Number(digits), sure: !rebuilt && !num.edge && /^\d{1,3}(,\d{3})*$/.test(raw) && res.conf >= 70 && (num.ones || digits.length >= num.count) };
}
// Other Backpack tabs: tiles that match a learned item, with their amounts.
async function scanItemTiles(worker, src, tiles, refs) {
  const found = [], unk = [];
  let unknown = 0;
  // A tile Scan doesn't know: kept (picture, colour, the item before it) so it
  // can be taught on the check screen.
  const keepUnknown = (td, feat) => {
    let r = 0, g = 0, b = 0;
    for (let y = 60; y < 80; y++) for (let x = 3; x < 9; x++) { const i = (y * 140 + x) * 4; r += td[i]; g += td[i + 1]; b += td[i + 2]; }
    r /= 120; g /= 120; b /= 120;
    const rarity = r > g + 30 && g > b + 20 ? "Legendary" : r > g + 30 && b > g + 30 ? "Epic" : b > r + 40 ? "Rare" : null;
    const c = scanCanvas(96, 96); c.getContext("2d").drawImage(t, 0, 0, 96, 96);
    // gap: tiles between the item before it and this one (to know later whether a
    // screenshot showed the spot where it sits).
    const last = found.length ? found[found.length - 1] : null;
    unk.push({ td: new Uint8ClampedArray(td), feat, rarity, after: last ? last.name : null, gap: last ? tileIdx - last.k - 1 : null, img: c.toDataURL("image/jpeg", 0.85) });
  };
  const t = scanCanvas(140, 140), tg = t.getContext("2d", { willReadFrequently: true });
  let tileIdx = -1;
  const seq = []; // each tile's item name in reading order (null = not read)
  for (const box of tiles) {
    tileIdx++; seq.push(null);
    tg.clearRect(0, 0, 140, 140);
    tg.drawImage(src, box.x, box.y, box.w, box.h, 0, 0, 140, 140);
    const td = tg.getImageData(0, 0, 140, 140).data;
    const feat = scanTileFeature(td), m = scanMatchItem(feat, refs);
    // A tile the owner marked "Skip — never ask again".
    if (m.name === SCAN_SKIP && m.dist <= 20) { unknown++; continue; }
    // A Gen's widget box with other things pictured inside (another Gen than the
    // learned S14 box): the cream "S15" in the corner still says what it is.
    if (m.dist > 20 && scanGenLabel(td)) { m.name = "Gen Widgets"; m.dist = 20; }
    // Bundles with a size label on top (Meat / Wood / Coal / Iron / Gems, Hero XP,
    // Chief Stamina): their totals come from the Summary screen, never asked about.
    if (m.dist > 20) { unknown++; if (!scanTopLabel(td)) keepUnknown(td, feat); continue; }
    let sure = m.dist <= 12 && m.next > m.dist * 1.4;
    // A hero's own shards: the faces are small, so another (not learned) hero
    // can come close. Only a near-exact match counts.
    if (/ Shards$/.test(m.name)) {
      if (m.dist > 11) { unknown++; keepUnknown(td, feat); continue; }
      sure = m.dist <= 8 && m.next > m.dist * 1.4;
    }
    // A Gen's widget box: the Gen number is on the box ("S14").
    if (m.name === "Gen Widgets") {
      const label = scanGenLabel(td);
      const g = label ? /\d+/.exec((await scanRead(worker, label, { tessedit_pageseg_mode: "7", tessedit_char_whitelist: "0123456789" })).text) : null;
      if (!g || Number(g[0]) < 1 || Number(g[0]) > 40) { unknown++; continue; }
      m.name = `Gen ${Number(g[0])} Widgets`;
      sure = false; // one example learned so far: always ask to check
    }
    // Custom Resource Chest Lv.1 and Lv.2 share a picture: green tile = Lv.1, blue = Lv.2.
    const lv = /^Custom Resource Chest Lv\.[12]( \(protected\))?$/.exec(m.name);
    if (lv) {
      let r = 0, g = 0, b = 0;
      for (let y = 60; y < 80; y++) for (let x = 3; x < 9; x++) { const i = (y * 140 + x) * 4; r += td[i]; g += td[i + 1]; b += td[i + 2]; }
      const level = g > r + 40 && g > b + 40 ? 1 : b > r + 40 && b >= g ? 2 : 0;
      if (level) { m.name = `Custom Resource Chest Lv.${level}${lv[1] || ""}`; sure = m.dist <= 12; }
    }
    const amount = await scanTileAmount(worker, td);
    const value = amount.value;
    if (!amount.sure) sure = false;
    found.push({ name: m.name, value, sure, k: tileIdx });
    seq[tileIdx] = m.name;
  }
  return { found, unknown, unk, seq };
}

async function scanSpeedTiles(worker, src, tiles, marks) {
  const found = [];
  const t = scanCanvas(140, 140), tg = t.getContext("2d", { willReadFrequently: true });
  const m = scanCanvas(32, 32), mg = m.getContext("2d", { willReadFrequently: true });
  for (const box of tiles) {
    tg.clearRect(0, 0, 140, 140);
    tg.drawImage(src, box.x, box.y, box.w, box.h, 0, 0, 140, 140);
    const td = tg.getImageData(0, 0, 140, 140).data;
    // Size: the label on top, with the tile colour as a check.
    const label = scanTextMask(td, 14, 0, 126, 36, false);
    if (!label) continue;
    const lt = (await scanRead(worker, label, { tessedit_pageseg_mode: "7", tessedit_char_whitelist: "0123456789minhrs()" })).text.replace(/\s/g, "");
    // The game's "1" and "5" often read as nothing, so the size comes from
    // the tile colour; the label must say "min" or "hr" and agree with it.
    const unit = /hr|h\(|hrs/.test(lt) ? "h" : /min|mi|in/.test(lt) ? "m" : null;
    if (!unit) continue; // not a speedup
    let r = 0, g = 0, b = 0;
    for (let y = 60; y < 80; y++) for (let x = 3; x < 9; x++) { const i = (y * 140 + x) * 4; r += td[i]; g += td[i + 1]; b += td[i + 2]; }
    r /= 120; g /= 120; b /= 120;
    const [size, off] = SCAN_SIZE_COLORS.map(([z, c]) => [z, Math.abs(c[0] - r) + Math.abs(c[1] - g) + Math.abs(c[2] - b)]).sort((a, z) => a[1] - z[1])[0];
    const lm = /(\d+)(min|hr)/.exec(lt), said = lm && SCAN_SIZES[Number(lm[1]) * (lm[2] === "hr" ? 60 : 1)];
    let sure = off < 90 && size.endsWith(unit) && (!said || said === size || said === "3m");
    // Kind: compare the bottom-left corner with each type mark.
    mg.clearRect(0, 0, 32, 32);
    mg.drawImage(t, 0, 70, 70, 70, 0, 0, 32, 32);
    const md = mg.getImageData(0, 0, 32, 32).data;
    let kind = "", best = Infinity;
    SCAN_MARKS.forEach((name, k) => {
      let sum = 0, n = 0;
      for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
        const j = (y * marks.width + k * 32 + x) * 4;
        if (marks.data[j + 3] < 128) continue;
        const i = (y * 32 + x) * 4;
        sum += Math.abs(md[i] - marks.data[j]) + Math.abs(md[i + 1] - marks.data[j + 1]) + Math.abs(md[i + 2] - marks.data[j + 2]);
        n++;
      }
      const score = n ? sum / n : Infinity;
      if (score < best) { best = score; kind = name; }
    });
    if (best > 150) kind = "";
    // Amount: the number at the bottom right.
    const amount = await scanTileAmount(worker, td);
    const value = amount.value;
    if (!amount.sure) sure = false;
    found.push({ name: `${kind ? kind + " " : ""}Speedup ${size}`, kind, value, sure, score: Math.round(best) });
  }
  return found;
}

function scanSummaryText(text) {
  // Rows in screen order; a row whose name wasn't read takes its place from
  // the named rows around it (and is marked to check).
  const rows = [];
  text.split("\n").forEach((line) => {
    const nums = [...line.matchAll(/(\d[\d,]*\.\d+|\d[\d,]*)(?:\s*[A-Za-z]?([KMB]))?/g)].filter((m) => m[2] || /\.\d{2}8$/.test(m[1]));
    if (!nums.length) return;
    const last = nums[nums.length - 1];
    let n = last[1].replace(/,/g, ""), unit = last[2] || "";
    // The reader sometimes sees "B" as "8" ("2.008" for 2.00B).
    if (!unit) { n = n.slice(0, -1); unit = "B"; }
    // Amounts always show two decimals; put back a dot the reader lost.
    let sure = !!last[2];
    if (!n.includes(".") && n.length >= 3) { n = `${n.slice(0, -2)}.${n.slice(-2)}`; sure = false; }
    const value = Math.round(Number(n) * { K: 1e3, M: 1e6, B: 1e9 }[unit]);
    if (!Number.isFinite(value)) return;
    const at = SCAN_SUMMARY_ROWS.findIndex(([re]) => re.test(line));
    rows.push({ at, value, sure: at !== -1 && sure });
  });
  rows.forEach((row, i) => {
    if (row.at !== -1) return;
    const before = rows.slice(0, i).map((x, j) => [x, i - j]).reverse().find(([x]) => x.at !== -1 && x.guess === undefined);
    const after = rows.slice(i + 1).map((x, j) => [x, j + 1]).find(([x]) => x.at !== -1 && x.guess === undefined);
    const guess = before ? before[0].at + before[1] : after ? after[0].at - after[1] : -1;
    if (guess >= 0 && guess < SCAN_SUMMARY_ROWS.length && (!after || guess < after[0].at) && (!before || guess > before[0].at)) { row.at = guess; row.guess = true; row.sure = false; }
  });
  return rows.filter((r) => r.at !== -1).map((r) => ({ name: SCAN_SUMMARY_ROWS[r.at][1], value: r.value, sure: r.sure }));
}

// The light blue Summary panel (phone screenshots show the dark, blurred
// Backpack around it); the whole picture if there is none.
function scanLightPanel(src) {
  const k = Math.min(1, 240 / src.width), w = Math.round(src.width * k), h = Math.round(src.height * k);
  const c = scanCanvas(w, h), g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(src, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const light = (x, y) => { const i = (y * w + x) * 4; return (d[i] + d[i + 1] + d[i + 2]) / 3 > 165 && d[i + 2] >= d[i]; };
  const rows = [];
  for (let y = 0; y < h; y++) { let n = 0; for (let x = 0; x < w; x++) if (light(x, y)) n++; rows.push(n > w * 0.4); }
  let best = [0, 0], start = -1;
  rows.concat(false).forEach((on, y) => {
    if (on && start < 0) start = y;
    if (!on && start >= 0) { if (y - start > best[1] - best[0]) best = [start, y]; start = -1; }
  });
  if (best[1] - best[0] < h * 0.2) return { x: 0, y: 0, w: src.width, h: src.height };
  let x0 = w, x1 = 0;
  for (let x = 0; x < w; x++) {
    let n = 0;
    for (let y = best[0]; y < best[1]; y++) if (light(x, y)) n++;
    if (n > (best[1] - best[0]) * 0.4) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); }
  }
  if (x1 <= x0) return { x: 0, y: 0, w: src.width, h: src.height };
  // A little extra on top for the title.
  const y0 = Math.max(0, best[0] - (best[1] - best[0]) * 0.15);
  return { x: x0 / k, y: y0 / k, w: (x1 - x0 + 1) / k, h: (best[1] - y0) / k };
}

// Backpack Gear tab: every hero gear tile has the light-blue troop badge at
// its top-left corner. Orange (Mythic) pieces count as 1 Mythic Gear each;
// red (worn / upgraded) and purple ones don't.
// Returns the number of orange pieces, or null when this isn't the Gear tab.
// A purple gear tile's "+N" (top right; none = +0). Hero gear below Mythic
// counts as XP Component. Only purple is read for now: no
// blue / green / grey tile has been seen in a screenshot yet.
// max: the highest "+" the colour has (purple 80, orange 100).
async function scanGearLevel(worker, td, max = 80) {
  const num = scanTextMask(td, 60, 2, 138, 50, true);
  if (!num) return { lvl: 0, sure: true };
  const r = await scanRead(worker, num, { tessedit_pageseg_mode: "7", tessedit_char_whitelist: "+0123456789" });
  let d = r.text.replace(/[^0-9]/g, "");
  // The "+" read as a digit ("480", "180", "4100"): drop it.
  if (d.length >= 3 && Number(d) > max) d = d.slice(1);
  const plus = r.text.includes("+");
  if (d && (r.conf >= 50 || plus) && Number(d) <= max) return { lvl: Number(d), sure: r.conf >= 70 || plus };
  // One light shape read as nothing (or a stray digit): a bit of the gear's
  // picture in that corner, not a number (owner's screenshots: plain tiles).
  if (num.count <= 1) return { lvl: 0, sure: true };
  return { lvl: null, sure: false };
}
// An orange gear tile's Mastery "Lv.N" (bottom right, yellow; none = Lv 0). The
// tile shows no stage. The text sits low (y 100+): a yellow belt buckle above it
// is left out. { lv, sure }, lv null = not read.
async function scanGearMastery(worker, td) {
  const x0 = 60, y0 = 100, x1 = 138, y1 = 138, w = x1 - x0, h = y1 - y0, mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = ((y0 + y) * 140 + x0 + x) * 4, r = td[i], g = td[i + 1], b = td[i + 2];
    // Yellow text: red and green both bright and close, blue well below (the orange tile has green well under red).
    mask[y * w + x] = r > 165 && g > 165 && Math.abs(r - g) < 28 && b < Math.min(r, g) - 50 ? 1 : 0;
  }
  const blobs = scanBlobs(mask, w, h, true).filter((b) => b.n > 4 && b.h >= 7);
  if (!blobs.length) return { lv: 0, sure: true };
  const ox = Math.max(0, Math.min(...blobs.map((b) => b.x)) - 2), oy = Math.max(0, Math.min(...blobs.map((b) => b.y)) - 2);
  const cw = Math.max(...blobs.map((b) => b.x + b.w)) - ox + 2, ch = Math.max(...blobs.map((b) => b.y + b.h)) - oy + 2, k = 4, pad = 20;
  const c = scanCanvas(cw * k + pad * 2, ch * k + pad * 2), g = c.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.fillStyle = "#000";
  blobs.forEach((b) => b.px.forEach((p) => { const x = p % w; g.fillRect(pad + (x - ox) * k, pad + ((p - x) / w - oy) * k, k, k); }));
  const r = await scanRead(worker, c, { tessedit_pageseg_mode: "7", tessedit_char_whitelist: "Lv.0123456789" });
  const m = /(\d+)\s*$/.exec(r.text.trim());
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= 20) return { lv: Number(m[1]), sure: /L/i.test(r.text) && r.conf >= 60 };
  return { lv: null, sure: false };
}
async function scanGearTiles(src, tiles, worker) {
  const t = scanCanvas(140, 140), tg = t.getContext("2d", { willReadFrequently: true });
  let badged = 0, orange = 0;
  const low = []; // purple pieces: { colour, lvl, sure }
  const og = []; // orange pieces to reset (Mastery under 10): { enh, lv, sure }
  const seq = []; // each gear tile's picture grid + orange + row, in reading order (to spot overlapping screenshots)
  let row = -1, rowY = -1e9;
  for (const box of tiles) {
    if (Math.abs(box.y - rowY) > box.h / 2) { row++; rowY = box.y; }
    tg.clearRect(0, 0, 140, 140);
    tg.drawImage(src, box.x, box.y, box.w, box.h, 0, 0, 140, 140);
    const td = tg.getImageData(0, 0, 140, 140).data;
    let badge = 0, r = 0, g = 0, b = 0, n = 0;
    for (let y = 0; y < 35; y++) for (let x = 0; x < 35; x++) {
      const i = (y * 140 + x) * 4;
      if (td[i + 2] > 170 && td[i + 2] > td[i] + 50 && td[i + 1] > 120) badge++;
    }
    // Tile colour on the right edge, between the "+19" and the "Lv.10".
    for (let y = 50; y < 90; y++) for (let x = 120; x < 131; x++) { const i = (y * 140 + x) * 4; r += td[i]; g += td[i + 1]; b += td[i + 2]; n++; }
    r /= n; g /= n; b /= n;
    // A light-blue tile (an item, not gear) also lights up that corner.
    if (badge < 150 || (g > r + 30 && b > r + 60)) continue;
    badged++;
    const isOrange = r > g + 25 && g > b + 25;
    if (isOrange) orange++;
    const purple = !isOrange && b > g + 40 && r > g + 15;
    let lo = null;
    if (purple && worker) {
      const lv = await scanGearLevel(worker, td);
      lo = { colour: "Purple", lvl: lv.lvl, sure: lv.sure };
      low.push(lo);
    }
    let go = null;
    if (isOrange && worker) {
      // Orange: its "+" (Enhance, up to 100) and "Lv." (Mastery); Lv.10 and up give nothing back.
      const en = await scanGearLevel(worker, td, 100), ms = await scanGearMastery(worker, td);
      if (ms.lv === null || ms.lv < 10) { go = { enh: en.lvl, lv: ms.lv, sure: en.sure && ms.sure }; og.push(go); }
    }
    seq.push({ f: scanTileFeature(td), o: isOrange, lo, go, r: row });
  }
  return badged >= 3 && badged >= tiles.length * 0.6 ? { orange, seq, low, og } : null;
}
// Two Gear screenshots scrolled with some rows in both: the tiles at the start
// of b that a already showed at its end (whole rows, a row at least; 0 = none).
// A tile matches on what Scan read (orange / purple, its "+N" and "Lv.") and on
// its picture; one odd picture in a row is allowed (a tile box found a little too
// big scores 35-40 against the same tile: 3 screenshots counted a row twice).
function scanGearRun(a, b) {
  const dist = (x, y) => { let d = 0; for (let i = 0; i < x.length; i++) d += Math.abs(x[i] - y[i]); return d / x.length; };
  const eq = (u, v) => u === null || v === null || u === v;
  const sameRead = (x, y) => x.o === y.o && !x.lo === !y.lo && (!x.lo || eq(x.lo.lvl, y.lo.lvl))
    && (!x.go || !y.go || (eq(x.go.enh, y.go.enh) && eq(x.go.lv, y.go.lv)));
  for (let k = Math.min(a.length, b.length); k >= 4; k--) {
    const s = a.length - k;
    if (s > 0 && a[s - 1].r === a[s].r) continue; // a's part starts mid-row
    if (k < b.length && b[k - 1].r === b[k].r) continue; // b's part ends mid-row
    let ok = true, odd = 0, sum = 0, n = 0;
    const oddRow = {};
    for (let i = 0; i < k && ok; i++) {
      const x = a[s + i], y = b[i];
      if (!sameRead(x, y)) { ok = false; break; }
      const d = dist(x.f, y.f);
      if (d >= 12) { odd++; oddRow[x.r] = (oddRow[x.r] || 0) + 1; if (oddRow[x.r] > 1) ok = false; }
      else { sum += d; n++; }
    }
    if (ok && odd * 4 <= k && n && sum / n < 8) return k;
  }
  return 0;
}
// How many orange pieces of the new screenshot were already counted.
function scanGearOverlap(prev, next) {
  let best = 0;
  prev.forEach((p) => {
    const k1 = scanGearRun(p, next), k2 = scanGearRun(next, p);
    best = Math.max(best, next.slice(0, k1).filter((x) => x.o).length, next.slice(next.length - k2).filter((x) => x.o).length);
  });
  return best;
}

// The tiles of a Gear screenshot that an earlier one already showed (the
// longest matching run, as in scanGearOverlap), to count purple pieces once.
function scanGearOverlapTiles(prev, next) {
  let best = [];
  prev.forEach((p) => {
    const k1 = scanGearRun(p, next), k2 = scanGearRun(next, p);
    if (k1 > best.length) best = next.slice(0, k1);
    if (k2 > best.length) best = next.slice(next.length - k2);
  });
  return best;
}

// The game's Research Lab screen: a dark red / orange
// machine with two blue "Super Refine" buttons near the bottom. Reads the
// "Weekly Super Refinements: N" line just above the buttons and, when they read
// cleanly, the Refined FC / Fire Crystal amounts in the top bar. Returns null
// when it isn't that screen (only the colours are checked before any reading).
async function scanLabShot(worker, src) {
  const k = Math.min(1, 300 / src.width), w = Math.round(src.width * k), h = Math.round(src.height * k);
  if (w < 50 || h < 50) return null;
  const c = scanCanvas(w, h), g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(src, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  let red = 0, run = 0, btnTop = -1;
  for (let y = 0; y < h; y++) {
    let nb = 0;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, r = d[i], gr = d[i + 1], b = d[i + 2];
      if (r > gr + 25 && r > b + 10 && r > 60) red++;
      if (b > 200 && r < 140 && gr > 110 && b > r + 80) nb++;
    }
    // The button pair: several rows in a row that are a third bright blue, in the lower half.
    if (y > h * 0.5 && nb > w * 0.3) { run++; if (run === 6 && btnTop < 0) btnTop = y - 5; } else run = 0;
  }
  if (red < w * h * 0.25 || btnTop < 0) return null;
  // The line above the buttons.
  const s = src.height / h, by = Math.round(btnTop * s), lh = Math.round(src.height * 0.06);
  const y0 = Math.max(0, by - lh), lc = scanCanvas(src.width, by - y0);
  lc.getContext("2d").drawImage(src, 0, y0, src.width, by - y0, 0, 0, src.width, by - y0);
  const text = (await scanRead(worker, lc, { tessedit_pageseg_mode: "6" })).text;
  if (!/super|weekly|refine/i.test(text)) return null;
  const m = /refine\w*\s*[:;.,]?\s*(\d{1,3})\b/i.exec(text) || /weekly[^\d]*(\d{1,3})\b/i.exec(text);
  const items = [];
  // Top bar: the two white numbers (Refined FC, then Fire Crystal) right of centre.
  const th = Math.round(src.height * 0.06), tw = src.width, tc = scanCanvas(tw, th), tg = tc.getContext("2d", { willReadFrequently: true });
  tg.drawImage(src, 0, 0, tw, th, 0, 0, tw, th);
  const td = tg.getImageData(0, 0, tw, th).data, cols = [];
  for (let x = 0; x < tw; x++) {
    let n = 0;
    for (let y = 0; y < th; y++) { const i = (y * tw + x) * 4; if (Math.min(td[i], td[i + 1], td[i + 2]) > 200 && Math.max(td[i], td[i + 1], td[i + 2]) - Math.min(td[i], td[i + 1], td[i + 2]) < 40) n++; }
    cols.push(n > 1);
  }
  const segs = [], gap = tw * 0.03;
  cols.forEach((on, x) => {
    if (!on || x < tw * 0.4) return;
    const last = segs[segs.length - 1];
    if (last && x - last[1] <= gap) last[1] = x; else segs.push([x, x]);
  });
  const nums = [];
  for (const [a, b] of segs) {
    if (b - a < tw * 0.008) continue;
    const pad = Math.round(th * 0.25), x0 = Math.max(0, a - pad), x1 = Math.min(tw, b + pad + 1);
    const nc = scanCanvas(x1 - x0, th); nc.getContext("2d").drawImage(tc, x0, 0, x1 - x0, th, 0, 0, x1 - x0, th);
    const r = await scanRead(worker, nc, { tessedit_pageseg_mode: "7", tessedit_char_whitelist: "0123456789," });
    const t = r.text.trim();
    // Only a clean number ("7", "2,567") with a fair confidence counts; the
    // Refined FC icon's light parts read as nothing and are passed over.
    if (/^\d{1,3}(,\d{3})*$/.test(t) && r.conf >= 60) nums.push(Number(t.replace(/,/g, "")));
    else if (t) nums.push(null);
  }
  // Exactly the two numbers, both clean: Refined FC first, then Fire Crystal.
  if (nums.length === 2 && nums[0] !== null && nums[1] !== null) {
    items.push({ name: "Refined FC", value: nums[0], sure: false });
    items.push({ name: "Fire Crystal", value: nums[1], sure: false });
  }
  return { kind: "lab", items, lab: m ? Number(m[1]) : null };
}

// ---- Islands: My Island (Life Essence) and the Island Storehouse ----
// Ingredients tab items known from the start (picture grids, scanIslTileFeature,
// from the owner's Storehouse screenshot). Mythic buildings are taught on the
// site by the owner (site_config scan_learned entries with kind "island").
const SCAN_ISL_BUILTIN = [
  ["Mythic Island Shards", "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"],
  ["General Accessory Construction Contract", "sWQqsWUrsWUssWYssmYssmctsmcts2cus2gus2gus2gvs2gvtGkvtGkvtGkwtGkwtGkvtGkvmVsoTTopV1haaGpocnNqeXlxbmFOllgnsWYssWUrsGUrsGUrsmYssmYssmcts2cts2gutGkvtGkvtWowtWoxtWoxtmsxtmsytmsztmsytmsytmsztmszsWkyRzUoWVlfZ2pugoaBl5uToqWbgIR8VT4nsmcusmctsmYssWYssmcts2gutGkvtGkvtWowtWoytmsytmwzt2w0t2w1t2w1t202t202t242t202t202t203iFUsloh12cept6mPgYJ6qa6km6CXcXVxUD8ssWcvs2gus2gusmcttGkvtGkwtWoxtmsytmwzt2w1tm01t202t243t244uG84uG84uXA5uHA5uHA5uHA5iFQri3tk2cmq4tSx6Nm1zLuZf3xzfYJ+YmdnUDsns2oytWoxtGkwtGgvtWoxtmsyt2w0tm01t242t243uG84uXA5uXE5uXI6unI6u3M7u3M7tnE7qWo3l18yeWpU1sWn39Cs5Nay5NWx38+qq5h8XWJgW15jU0Q3smo0tmwztmsytWoxt2wztm01t243uG84uXA5unE6unM7u3M9vHU9vHU9vHY/vXc+ll8yaVA4c2FKdWNLzrmV28qk4dKr4NGq3Mql1sKdxa6MYFhNUVFTUzgitm44t242tm00tmszt242uG44uXA5uXI6unM8u3Q9vHY/vXdAvXhAvXlBvnlDnmY5RTcsdmVbjHhntJ6AvKJ7z7eL2cWc2MOb0ruTxK2HnohsMSwlPzAgp2c3uXE6uHA4t243t202uG84unE6u3M8vHU9vXc+vnhBvnlCvnpDvntFv3xGv31Ib0oqUERCWEhEXkxEd2NWrZR1tJZuwaZ6x62EvaR+lX1gWkQxb1k/hHFTd0wou3U+unM7uXE6uG84unI6u3Q9vXY+vXhAvnlCvntEv3xHwH5IwX9Jwn9KwYBLYkMoeWpdsJp8rJRxe2VPZllRoJmHmJWHl4dwf2ZLX0kzX0o0cFw/Y0svj1sxvXhAvHY+u3Q9unI6vHU9vXc/vnlCvntEv3xHwH5JwYBKw4FLxIJMwoJNfVUzkoFl2MSd18GVw6l9kXhXYWJlfoF5f4B3X2FehHJagW5QbkorlGI4r3JCvHpFvnpEvXlBvXc/u3U9vXhAvnpDvnxGwH5IwYBKw4FMxINNxYRPwoNQimI+nI503Mul4dGo38yi0riKh29Ub3V8ZWple354ZmtoRjwujV85vH5LwoFMw4FLwn9KwH5IvntFvnlCvXhAvnpDv3xHwX9Kw4FLxINNxoVPxoZRvIBQdFg6t6iM3s2p5NSs5dat3s6j0rmPe2RKTEpKY2dneX56c3RuSzgniF05x4dTxoZRxYRPxINNwoFLwX9Jv3xGvnpDv31HwX9Kw4JMxYROxoZQt35NYUkzW0s7vKmN28qm4dKt5dWu4NCl2cWcxKyFg2pQMiUeU1FOWlNLcFlKcFdDUz4qrXdKyIlVx4dSxYZQxINOw4FMwX9Jvn1GwYBKw4JMxYRPxoZSxIZTb1A4TVFZYGd1q6KN1cOe4NGu38+p28mi1L6XqpJxWkMxYEw5OCkgW0QylXlbTDosdl1KclU7yItYyYpWyIlUxoZRxYROw4JMwX9Jw4JMxoVPx4dTyIlVkWRAVV1qdn6Hg4eFc3t9vrinz7uY2sih1b+ZvaKAZk05bldCXkwzdFQ3Tzwrs5ZzTD0yZlhPXFtWeVQ0zI1ZyoxXyIlUx4dSxYROw4JMxIVPx4hSyYpVy4xYonJLVFRaZnmUmKChu76ygoeEpZ6NybOPwauGdFxDYEk0gXFYjGhExZFiUD8xj4p7XFlPPkFBQTsypnZMzpBdzI5by4xXyYpVx4dRxYRPx4hTyYtWy41ZzY9cn3JMMzM2OUNVUl5ylZuZmp6WXWJifnJkdV1IVj8to45xZVE4yZVmz5ppT0Y/XGFmUFJTWEEppHdOzpRg0JRgz5JezY9cy41YyYpVxodR"]];
// Mythic buildings known from the start (owner confirmed the names on 16 Nov 2026, from
// the owner's Storehouse screenshot; Lv 1 look as the Storehouse shows it). Matched to the
// Islands buildings by name when a Storehouse screenshot is read.
const SCAN_ISL_BLD_BUILTIN = [
  ["Tundra Truck", "i3Vhk3dgkm5QsWYsjWhJp5qJq2Qusmcus2gus2gus2gutGkvtGkvtGkvtGkvtGkvr2cve00qS0NFeUsps2gvs2gus2cusmctsmctsmYssWUssWUrsWQrsWUroFwppWArp2Ers2gtpGArmVops2kvtGkwtWoxtmsytmsytmsytmszt2wztmszomEwX0k8SEZSP0FSVDostWoxtWoxtWowtGkvtGkvs2gvs2cusmctsmYssmYssmcts2gutGkvtGkvtWowtmsxtmsytmwztmw0t201t201t202t202s2w2fFM2TkhQT0dSRzg/WkZLZEtMilQvs2s0tmwztmsytmsxtWoxtGkwtGgvs2gus2cttGkvtGkwtWoxtmsytmw0tmw1tm02tm43t243uG84k1w0e1M4jlgyW0hCVEtVTD5CQjI2Z0tLeGdygGZsYktOcUQmtm43t202tWw1tmw0tmsytWoxtWowtGkvtWoxtmsytmw0tm01t243t284uW84sWw4ZEArYkAtXk5Ia2lzUVRiUEJGRTc6XEdKgVtVfVVNc1JNZ05RblBQdlZTcEgyiFYyUkA3n2Awtm01tmw0tmsytWoxtmwzt202t242uG84uXA5unI6unM7lV0zJiMtMyo2ZFVXcF5fbmhwX2Fxi4yfoZepiGJefFpbbE5QeVpbhmFgf2BialtmNDlIRjEnuHA6uG84t243tm01tmwzt202uG84uXA5unE6u3M8vHU+vHY/s3I9NScjIRgZWj4sWkdGeGJfcWhscXWFbnCCZ0xPbE9RfWRsfWhwdl5kUE9eJCk1OTg/Sz04klw0uXI6uXA5uG84t242uG84uXE6unM7vHU9vXc/vnhBvnlCvntEWDspJxwaXD8qUT07ZE1IeF5YdWFhYlhiT01haVRfeFldaVtpNjhKGxsmXVhacGlsS0tULCoxoWU3unM8uXE5uG84unI7u3Q9vXY+vXhAvnpDvntEv31HwH5Ig1o7XWNyNzVDST1FUD5ANyw2PjM6LSgyLDNJODlOP0BSJCY0GRghR0JGeG9vTUpRGRghISEsckorvXc/u3Q9unI6vHU9vXc/vnlCvntFv31HwX5JuXpIo25DYmRrbnqPUk5cMy48UExaNy0ySzg1Ih4mHCAyISY4Hh4qHRojGhYXaWBebWVmICAtGhslJyQriVo1vnlCvnc/vHU9vXhAvnpDv3xGwH5IwoBKoWxDWEpGNjI1a3WFc4CVb3yRXmV1UEtXRkZTUk5ZKBskNiwwFxYeJx8giF08YUUvXFNSWE9RPispZEtJUEBCqnBCv3xFvnpDvXhAvnpDv3xHwX9Kw4FLvH9MaFdNa2ZpICAnQENJaGt3bHSEeIOXcn2RbXuSQ05fExcfJiElLS88JicvoG9Ip3RJNSwoVEZEd1pbg2RifFxaaEg1v39Kv3xHvnpEv31HwX9Kw4JMxYNOiGA/eHByS0dPKi42en+IRklVZW9wYGZsYWd1TltuGSMxCgsSZV1cQ0NNHB4rb1A6voRVZ1NQXU9Na1dTb09MX0JAOyglvn9MwYBKv3xHwYBKw4JMxYRPw4ZSalZJb2doJiUtTllXUV1aWmlmXnJuWWtoR1FWLjhAERgnIB0db2dnHyIyHiAsdlU9d1RAin2IfWlwd2NnOywxNicqNSUkwYNPw4JMwYBKw4JMxoVPx4dSvoNSUkhESkVIGRgeSEo8OT42bmVhX2dlPVBSX29uLzM/VlJZTEpPSUdMGRsoIB4moXZRTDEqclJOeWNqWUdMMScqc1I7o3FHxohSxoVPw4JMxYVPx4hSyYpVyoxZd1Y8OS0mh2FCo3lPX0w0gHBWXFZQU2FXPUdLb2hsZF9lKi49ICY3HyAsbVI8x5NkWEM+fVxTZUxHNy41oHJNzY9cy41YyYtVx4hSxYVPx4hSyYtVy45ZzY9cz5NezZRh0Zdk0plm05potIVbcFU+Sk48SUpGeXFyNDRBERYkHyU2iWZH1J1r05xqoHhTj3JYbF5Wb1ZG0JVhz5NfzZBcy41YyYtVx4hS"],
  ["Fantasy Aquarium", "h2tUmYRwk2hGsWYsl3lfoI57sGcus2cus2gus2gus2gvs2kvr2Yvmlophk0khk0knFsqr2cvs2kvs2gvs2gus2gus2gtsmctsmctsmYssmYssWUrsWUrsGUro14ppF8rqGErsmctoV4rnFwqtGkvtWowtWoxtWoxl10xdVE+flBCe05Ff05EhVRIiVlOhlZHc08+ml4ytWoxtWoxtWowtGkvtGkvs2gus2cus2ctsmYssWYssmcts2gutGkvtGkwtWowtmsytmsytmwztmw0q2YzeV1ZVmJ6GRUYDw8SDxYdDxceFRQWPCsreXmNdldPrGczt2w0t2wztmsytmsxtWowtGkvtGgvs2gusmcttGkvtGowtWoxtmsytmwzt201t242t242t243hVI1aUdIMjk/KFFrJFBuIEtpIk5sKlZzJEhfbFVPlGhcglAytm44tW03t202tmw0tmwztmsytWoxtGkwtGkvtWoxtmsytmw0tm01t242t243uG84uXA5tG86gFRHTVhlYZCmO3iXaajFTYurL157J1ZzLHucXG+CUFJdg19LinREcFYuiVgtrWk1t243tm01tmwztmsytWoxt2wztm01t243uG84uXA5unI6unM7u3Q9tXE8glVKUnSPRZKyOZ3HYbvfUqjUY6PARXyWO5W0Vn2WWXqNfldJi4ZRj5dalZZal2EwuXA5uG84t242t201t2w0t242uG84uXA5unI6u3M8vHU+vHY/vXhAvXhBg11MfnWAOZm/QKfRYbnebqfMecTmMXyhNI+vQHKMfmx0blBCimk2j7xSVE8knGY1u3M8uXE6uXA5uG83t202uG84unE6u3M8vHU9vXc/vXhBt3ZBg2A2vHtGfHRvgn+Qa4WlU6/RiMrngsrqTMPpLIKlQICadIuqX2qESFBQZFUxXp5kQFg4o2s6vXc/vHU+unM7uXE6uG84unI7u3Q9vXY/vXhBu3lDrHE/nWs8fHBDq3NDg3p4ZYymfmlvmn9+lIqOjZifhZqli36EgGhrWVJha4inUFRXP001VYJbQEUpfV4zvXpDvXhBvXY/u3Q9unI6vHU9vXdAvnlCvntFsXRDbmZBclMsgJ5QVk83hoKSUoqmZHuGbcvjmLBxk5lQlptkd6O3o8ngW215YG6CcYOUaIKXUF1qTWpBaGQyunpGvntFvnlCvXc/vHU9vXhAvnpDvn1GwX5JwIBLgHdCXVs2YXdgh4eVZnSIc6K1Zm1udb6+q6pJpK5Lnqh7aqC5qrbGd2Nkl6qyd5upZ4WbRVt3LkNQhV09woBKwH5Iv3xGvnpDvXhAvXpDv3xHwX9Kw4JMjmg+a25EZXFcaFtWXGh/lXmAmJOafHJrfrrOt8zHssWphrXFUJOyYJixbWhpm7a2RVNnQFpzQld0V2eFS09irnZJw4FMwX9Jv31GvnpDv31HwYBKw4JMxYROvIFOhG5DoKKbgnp4eX6RjF9ajIGGa3lzh8TQfLXFhbrLfq2+o6GpirO+bHJwRVpxLyo5OlNnZZuKaYODiZWskWlJxYNOw4JMwX9Jv31GwYBKxINNxYVPx4dSyIlUuIBSu7q9q6qvioydeGx7lmtrd25ygqOrapaef6i1kLC9kaWueoKIbWRwTj1PUEhSapSHZ7KegqK2i4mOuoBRxodSxYRPw4JMwX9JxINNxoVPx4hTyYpVy4xYzI5am35mr6yxkY+ecnOJoHFqqWVXoWpjnXt6kHh8hnB5hGNpfEtMYjo8Z1tihoqemaemZXdZnnRSxIlZyoxXyIpUx4dSxYVPw4JMxYVQx4hTyYtWy41ZzY9czpFezpNgpoFgi4OBv8TRwcDLnYeNnG1pkllQjnyAiX2Cemt1fWtxenOAoKa2pKOpr4Jc0JZk0JRfzpFdzI5by41YyYpVx4dSxYVPx4hTyYtWy41azZBcz5Nf0ZVi0phk05lnz5hor4Vfn4t6ycjPuLnBl5ijmp2npaSqk5OfubCvaG+GmpuisYdh05to0pll0pdj0JVhz5JezY9cy41YyYpVxodR"],
  ["Mushroom Domain", "g2JIn459kmE7sGYtnYZvnYRssmcusmcus2gus2gugFo1SJavS7XmPqjkRa3pTqbnd63paJ7lRZLiNYLZLEqEhlUxsmcts2ctsmctsmYssWUssGUrsWUrsGQqpl8qo18rqmIrsmcunl0qn10qtGkvtWowtWoxoWIxS5quU77rTa7oT67qUq3rXqjoi7Doa5/jRpDgLnrWEEy3K2OjflQ2s2kvtGkvs2gus2ctsmctsmYssWUssmcts2gutGkvtGkvtWowtmsytmsztmwztWw1XHNrVcTnUbfqTa7oTqjnZaroeajmh67oZqDkPo7fIm/PDUu5Gl7DMHGzaVZHtGoytWowtGkvtGkvs2gusmcttGkvtWowtWoxtmsytmwztm00tm02t243tW44U4qOV8brTrbnTrHnW6voi7frnbnpdqjmVp7kNozdJHzWFVrDFVvEL3zSNYW0ll0yt2wztmsytWoxtGkws2gutWoxtmsytmw0t202t244uG84uG85uXA5uXE6gWNDT6a4WcnrULjnXrHndbbpm73rcKvmRp/kPJjhL47dJHfUJ3jTNI7aQazfd1U4t242t201tmwztmsytWoxtmw0t201t243uG85uXA6unI6unM8u3Q9vHU+vHY+mWg/XaOzUb7nSrTmUK/mdbPnbq/mTaXlP6DjOZ3iN5XfOZTfPZ/iPpnLglY0uXA5uG84t243t200t2wzt243uG84uXA5unI6u3Q8vHU+vXY/vXhAvXlBvXlCcGZRSKG+cNDuTb7oU7XmcrnoZrPnV6/mQajjRLLoPrHoRqvmRarlNoW0m2U6unM8unE6uXA5t284tm01uHA5uXE6u3Q8vHU+vXc/vnlBvXlDvntFv3xGhWdHPKTEXrvbfr3NVMTnY8PqZsLqWL/obsXsSLroa8vuT8ntTMHrN53SWVRQvXhBvXc+u3U9u3M7uXE6uG84unM8u3U9vXc/vnhBvnpDtXdEY2lqeV9MwX9KcWFLZZmqr6ymfl9Tg353X5WoX73bPZS/fs7rRrXePZG7Ra7TLnqbXVVOuXlGvntFvXlCvXhAvHY+u3Q8unI6vHY+vnhAvXpCvntFwH1IhWVKW6feMG+qb1ZHb1VBmoyBrpOEbE9JmWxOZUg/g4KAW1NVM01dI0pxGEuUFUyjJUN8dltPwH9LwX5Jv3xHvntEvXlBvXc/vHU9vXhBvnpDv3xHwH5JuHtIT3qEXbfpPJ3bUou6hYeSuqWUeVxPgVtEpHJTWT01XUdDVUA/MTQ8OYS7JGjHLGzQImjSI1y5c1xNv4BLwoBKwH5IvnxFvnlCvXc/vntFv31HwX9Kw4JMrHdJVqGylNjyZsTlU5CqcnJ7waiSpXlZsIFdZEY6Tzcwe1dMblRMTEFBbbHJZK3naajpQJHiImzTLGatUkE2kGE7woFLwX5Jv3xGvnpDwH5IwYBKw4JMxYRPnG5KoaOucH6EVVhcICo5NEFTwKWJn3VXmnBRYkk8ODE0WEpGWElEPjIxWYiQmNfyeL/uUKXoL4DYNH7FJDNMSTw4vX9Mw4FMwX9Jv3xGwYFKxINNxYVPxYZSiHRnpKWvhYGHjIF6XFhVIThRlnditYtqe2BPnIp4eHBodGZcaFlOQD5DX1JHkaGZcrrRaMHpVK7dLWCKJDFIN0tqmWpExYRPw4JMwX9JxINNxYZQx4hTxYdUkH1xsLC8kY+VjIuRhHpxW1pdm3dgqYNnrpeCz7yoy7ihxLCYp5aCVE5MinNhgWhUPUNPKk9wNFByTm2ZU3KcTE1Wt35PxodSxYRPwoJMxYZQx4lTyYtWzI1ay45dmnhfcmpre3qElpOap456kXZlgGRYe3Z10MCr1se11ca2yrilpJ6VYVdPSkhLb3J8S1htNkNaPU9mgWtbxIlayoxYyYpVxodSxIROx4lTyYxXzI5azpBcz5Ng0ZZivIpen52ktLK9pn9nj3VndV1ST1BYnZiPtqiVyrmkq8fGX8XmNW6UT1RhbG57j5OilJiqmXZZz5Vgz5JdzY9by41YyIpVxodR"],
  ["War Chariot", "nZCAj3JZlGxMsGUrj25RuK2eqWMtsmctsmctsmcus2gus2gus2gus2gus2gvs2gvs2gus2gus2gus2gusmctsmctsmctsmYtsmYssWYssGUrsGUrsGQqsGQqjFgvkVoxk1kusmctlFsviV06sWcvtGkvtGkwtWoxtWoxtWoxtmsxtmsxtmsytmsytWsxtmsxtWoxtWoxtWowtGkvtGkvtGkvs2gus2gts2ctsmYssmYssWUrsmYss2cts2gutGkutGkvtWowtWoxtmsyt2wytmwzt2w0tmw1t201t201t202m2A0jl06tmw2t2w0tmwztmwztmsztmsytWoytWowtGkwtGkvs2gus2ctsmcts2gutGkutWowtmoxtmsytmwztmw1tm01tm02t242t243uG84uG84uG85lF42f3Fkd3iBeVpIt244t243t242t242tm01t201t2wztmsytWsytWowtGkvs2gutWowtWsxtmsztmw0t202t243uG43uG84uXA5uHE6rGw6s3A8unI7uXM7i2pNjXRdcGRbSkhSo2Y3uXE6uXE5uXA5uG84uG84t243t202t2w0tmwytmoytWowtmsyt2w1t202t243uG84uXA5uXE6unI7u3Q8oGU4gnRrYllXalBCfVg+bl5Uf4WTeICWjJu1bXOIelM6unQ9u3Q8unM7uXE6uXA5uG85uG44t202t2w0tmsyt201t243uG84uXE6unI6u3Q9vHU+vHY/nmQ4a1VJrJF5nZGMtKaVmJ+tYnmkboClgZGylZCTe4ihS1hyjFs0rG48vXY+vHU+u3Q8unI6uXE5uG84t243tm01uG44uXA5unI7u3Q8vHY+vXdAvXhAqG09aWFnZnOSTGOMRVuCiHRnjHpqcoKgUGSKN0BWWlRcQ0tnUGSGZXGGdXiEmmhAvnlBvXc/vHU+u3Q8unI7uXA5uG84uXE6unM8vHU+vXc/vnlBvnpDvXpFjV46amVrW1RdQUJPJiY3WT8wsYxVzrOAOk50M0ZvOUltQlN4ZG+MNT5dV1VhWUY+s3VDvnpEvnlBvXc/vHU9u3M8uXE5u3Q8vXY+vXhBvXpDvnxFwH1IjWpPj4qIYF9kg19Ad2FRg29nZFhY26lWnZSMGyhPFSVJGCNGVDtAXTc4U1BZd3NxeHZ2enFtmmc/v3xGvnpEvXhBvXY+u3Q9vXc/vnlBvntFwH1IwX9KwoFLhWNJn5mYe3V7aWdwXlVVoWw9j3FV0at6MkBjHCxSJ0Z7IDFYOxweOSo3WVxnfXp6g35/eHuGd2hkwX5KwH1IvntFvnlCvXc/vnlCv3xFwH5IwYBKxIJMxYROvIBOlHxqkY6Rj42PX1xgX1ZWjGE8dWluFB06IC1QHixPGyhFGSY+UVdocHB2iYWGfX6HpKWsmndexIJNwoBLwH5Iv3xGvnpCvnxFwH5Iw4FLxINNxoVQx4dSyIlUxohWnXRTnJaRko6NcGhmc2toTk9dFRsyOVeNJjxiLjxTW2BtenqAg4KIhYCClHJYrXhMxYdSxYVPxINNwoFLwH9Jv3xGwH9Jw4JLxINOxoZRx4hTyYpVyoxYzI1azY5cqHtXvLi2pZ+dgXt4XltfKyk3Vm2aVFhleHV2iYmLcnN5cl1QtIBWzI1ay4xYyYpVyIhTxoZQxYNOw4FLwX9Jw4FLxYROxoZRyIlUyotXy41ZzY9bzpBdz5Jf0JNgq39bs6mj19bZqqWkn5qai4iQf3x9iYiMZWt/emRYzZJgz5JfzpBdzY9cy41ZyotWyIlUxodRxYROw4FLxYROxodRyIlUyotYzI5bzZBdz5Jf0JRh0ZZk0Zhl05hmxZBhpINntrGys7CznpuaXmRygYmclX5sz5dm0pdl0ZZj0ZVhz5NfzpBczI5byoxXyIlUxodRxIROxodRyIpVyoxYzI9bzpFd0JRg0ZZj0phl05lm1Jpo1Zxp1Z1r1Z1svI1ho4Jnd2tmcGJep4Rk0Ztp1Jxq1Jto05pm0phl0Zdi0JRgzpFdzI5byoxXyYpUxodR"],
  ["Dream Nest", "k4JwmX9plGZDsGUsn4Rrrp6MrmYusmctsmctsmctoV4pll4vo18qsmgvsmgvsmgvs2gus2gus2gus2gusmcusmctsmctsmYtsWYssWYssWUrsGUrsGQqsGQqkVgtj1s0llorsWctklwzi104s2gvtGkwtGkwtGowl2Y12ptXXTgfRjlASTU4YkM1hFgxlVcos2oytGoxr2gyrWcwtGkvs2gus2gus2cts2ctsmYtsmYssWUrsmYssmcts2gutGkutGkwtWowtWoxtmsytmsztmw0kV40r3ZJilxDoXRzqXBiw4dT45xaqHRRf1ZMflI6t4pOlWo2pmIutWoxtWowtGkvs2gus2gusmctsmcts2gutGkvtWowtmoxtmsytmwztm00tm01t243qGY1bVNIpoqB2Z1pwY1yyZBzyo1f87Rg25tnvoJp2Zdk1X9MrHU+nV0ttm00tmwztmsytWoxtGowtGkvs2gutWowtmsytmsztmw0t202t243uG84uG84g1k9aWVuu7vD5Nvd561l5a5wsHtx5a5n8bpe2ZZb35pi5qpc4KNWglMyrmo3uG84t242t202tmw0tmwztWoytWkwtmsztmw0t202t243uG84uXA5uXI6uXI8ZV1htrrD4OTn6uft1qBv6qxi04tR46dg6a5d77Je6qtc8rle77ded0s0qmk3uXE6uXA5uG84t243t201t2w0tmsyt201t243uG84uXE6unI7u3Q9vHU/tnM+X1lfv8fS4eXo3+Lo5d3hy4lky3Y8zo5bxYZO67Jk6a1gwIVK3aBgglQ5n2Q1vHU+u3Q8unI7uXA6uW85t242t201uG84uXA5unI7u3Q8vHY+t3VAoWY3hlcxXElHiI6g09rh4ufp4uXt5eLt4LWU3JJM66ZV5qNQ56NV66xc0JJXZ0EvhVUvs3I+vXc/vHY+u3Q8unI6uXA5t283uXE6u3M8vHU9vHc/ilk5j2FLgmRWYUpFjlo5h1lDg3l8vcXS3+Pn4uTs4Me27aNfw4hk6tPF162P2pdKunU+ZUhCXUlDd04unmY4vXhBvXc/vHU9unM7uXE5u3Q9vXY/vXlBrnA/jGJVr4Fno35xdE1FvX1clm1ji19JdV9Ym6Ky09nh29jbyH5rx6Oe6N/gxrGz44dRmWNDWFVhg2dBalQ5bVZEj143vnpDvnhAvXY+u3Q8vXc/vnlCvntFsnVDhV1Lt49dj2tiuYJd1Jlk1K6Uo393hVhKZUEvcXSGamp8b25+fXiFv7e7lpWhl3x8XV5vZVBFk3A7f2RAfGFNcVU+q3BBvntEvnlBvXc+vnpCv3xGwH5IwoBLmXhE5chxuItfi11Ou4Vm5uDnpIB6f1JKgFlNbEM0dDMUeDocPignR0JNQEhhSkFGVz84Vz84V0Q/aVpdZEo4ZUgxjl85wH5IvntFvnlCv3xGwX5Jw4FLxINOtXpIoHhEdk0zmGhVzpJw07OitZmWnX+Chmxyf2VnjXNzn4WEQDE7NzpgXGyeqIJCdlc2TTk2Pywrb1VIr3hJtnxLwYFNw4FLwX5JvntFwX9Jw4JMxYROxoZRyIhUyopWv4RTqnVLi11GtHpgrndjkGVPsJOExq6so4N+nH59VlV3cmiErX9a0alXYUcmaUgws31QyItYyYpVx4hTxoVQxIROw4JMwH9Jw4JMxYROxodRyIlUyotXy41ZzY9czpBdyY9eelE4m2xW0pVg3J1VwotnyKaMwZV7omtOz4pRtnZOZ0IwmGxHzpJezpBdzY9by41ZyotWyIlUxoZRxIROwoFLxIROxodSyIlUyoxYzI5bzpBdz5Jf0JVh0ZZjz5dlrHtTjF9Jt3xctHJOy4lLxYVRqmpNkV5GaUc0xI9g0phl0ZZj0JRgz5JezZBczI1ayoxXyIlUxoZRxIROxodSyIpVy41YzY9cz5Fe0JRg0Zdj0phm05ln1Jtp1ZtquYlfjV5SroN1coOkn8/mg5WoTGBwxJJm1Jxp1Jto05pn0phk0ZZi0JRgzpFdzI9byoxYyIpUxodR"],
  ["Icefire Way", "i3Vgn4l0lGA4sGUsqJN+qJJ8sWYusmctsmcts2gusmgum1sramx5aXeQfoicaHiWQFWBaUo8rmYus2gusmcusmctsmctsmYtsWYtsGUssGUrsGUrsGQqsGQqk1ksjVw2mloqsmctjl02jlw1s2gvtGkwtGkwtWowl1wvYmBqfISSkpqlYml3cn2POUhqSV6FhlUztWowtWkwtGkvtGkvs2kus2gus2ctsmctsmYssWUssWUrsmYtsmcts2gus2gutGkvtWowtWoxtmsytmszllsvSkRGZ3aXWmd3fIeXh5CciZCejJauSWKOWlltqGQytmwztmsztmsytWoxtWowtGkvs2gus2gusmctsmcts2gutGkvtWowtmoytmsytmw0t200tm02tm43hGpcXWR1h5CkfYaWY3KRVFxseH6JQEhYY3uiP05ynGAzt243t202t201t2w0t2w0tmsytWoxtWkwtGkvs2gutWowtmsytmwztmw1t202t242uG84uG84uHA6inRsl52uf4eciZGgXGd5cXeBQURMP0dTcXyOTVpzcUgvtXA6uXA5uG84t244t243tm01tmw1tmsztWoxtGkwt2w0tm00t202t243uG84uXA5uXI7unM7u3Q8nWU6hoKIdYGhf4eaiZOijpalgI+qg4+scX+WS1pzFyM5Uj86pWg5unM7uXE6uXA5uG84t243t201t2w0tmsytm02t243uG84uXE6unI7u3Q9vHU+vHc/vXdAu3dBd2ZehI6jg5Cqc32TUVlwR1FuSVRwMkFZGCY9DRkxTllteXZ9pGg4vHU+u3Q8unI7uXA5uG84t242tm01uG85uXE5unI7u3Q9vHY+vXdAvnlBvnpCvnpEvntGh14/fX+LioKvg4Oqdn2XTFJvRkxeOD9VMTxVX2mBbn6fTVh4hlg5vXhBvXc/vHU+u3Q9unI6uHA5t244uXE6unM7vHY+vXhAvXlBvnpEvntGv31HtXdGkWREiW5eg4aYSEllWFt8coCgY2uJg4eWkZirkpu0Y26IM0FlNDpVkmA8vntFvnpDvXhBvXc+vHU9unM8uXA6u3U9vXc+vXlBvXpDv3xGwH1Iq3JFlXBXn5qgj9Pqa9HwdoWbLC1IIilMVGKFV2OFjpSnl5ytf4mgMT9hKjdac1E/wYBKwX9JwH1IvntFvXpDvXhAvHY+u3Q8vHg/vnpCvnxFwH1IwYBJqHBFmJusWafrc9P4SN38UKXXb3aJKSxIISdLJjBWcoGiaW2DjpOnhZCwJzRXMjRKnWtFxYROxINNwoBLwX5Jv31HvntEvnlCvXc+vnpDv3xGwH5JwoBLxINNn3BMobPXJpDtOa34K7DyQpu9aG2CKCxHICNAJCdGaHiaYmJ3hYaYUVx6Iy9SNS87uH5Px4ZSxoVQxYROw4JMwoBKv35IvntFvnlCv31GwX9Jw4FMxINOxYVQnYR5u8XnOW7YHmvcMqb3Q8XzT3CRKyxIISI/JCVBX22PYmR6e4CWRE5uGydHHihIQzVCn25Jv4NRxoZSxoVPxIJNwoBLv35IvnxGwX9Jw4JMxYROxoZRwYRRi3Vsxs7mgrfqRJrnM43vKKj4YoeuLSpFJCE6QThLWmSFX2Fyd3uMVl96P05xFiFAMzZXUUZiaT5BhmBIxIZSxYVQxINNwoFLv35Jw4JMxYRPxodSyIlVlm9PiYyWo6Szt8LaxM/ojK7ncqvorrPKOTNIWk1Zfm1yWFh0WVZlc3aHXVdkbXeYHSlKWEBNUUJPS0NjMT1kjGVKx4lTxYZQxINNwoFLxYRPx4dSyYpVyoxYlnFVjI2blpagn6Crqau8pae6n6GzsrPLhoOMiH+Ej4GDnX5JbFpNam+FYFdtbltrQk1xbD0/aE5aYklaQk1yiWpXyotXyIlUxoZQxINNx4hTyIpVy41ZzY9cmHJTi4yYl5ihmJehlpagi4yXjo+ZkJGbkpKalJCVvIhXvYlBlnRLc2p2NUFhbUlKS1Z6Rz5UXUVYPj9eNjpSk2pMzI5ayotXyIlUxoZQ"],
  ["Furious Sea Fortress", "q6KUgF9FmXxksGUsjGA+xr+yoV4rsmcts2gts2gusmgusmgvs2gvs2gus2kvs2gvs2gus2gvs2gus2gus2gusmcusmctsmYtsmYssWYssWUssWQrsGQrsGQqh1Ammlopl1orsmctnlwqhFApr2YutGkwtGkwtWoxgVU1d08ztWsytmsytmsytmsytmsytmsytWoxtWoytWoxtWowtGkwtGkvtGgus2gus2ctsmYtsmYssWUrsmcts2gts2gutGkvtGkvtWoxtmsxtmszt2wzqGUygnR2Y1xpnWAzuG01uG02uG02uG01t202tm01t200tmw0tmwztmsztmsytWowtGkwtGkvs2gus2gtsmcts2gutGkvtWowtmsytmsztmw0tm00tGw2hVs9kXNtvIqKqn2DaFNXf19MrWk2uHA4uG85uG84uG84uG84t243t243t201t201tmw0tmwztmsytWowtGkvs2gutWowtmsyt2wztm00tm02t243uG84q2g3eWxvwJJ3rHt7x5WUrn5qaltmmF80u3Q8u3M7u3M8unM7unI7uXI6uXE6uXA5uG85t244t202tmw0tmwztmsytWowtmwzt2w0t202uG84uG85uXE6unI7uXM9gFQ+hGdeopCSmHh4e0UtVCsjsnI9vnc/vXc/vXdAvXc/vHY+vHU9u3Q9u3M8unI7uXE6uXA5uG84t202tm00tmwzt201t243uW84uXE6unI7u3Q8vHY+vHc/elZBjX6BiHN1Zz45Wj8+MR4dVjYhvHpEvntEvnpEvHlDtXRAvXlCvXhAvXc/vHY+u3U9unI7uXE6uHA5t243tm02t284uXE6unI7u3Q9vXY+vXhAvnlCvnpDhF5DvrOqv6ihj2xispOCMR0bOB0WnGc9wH5JnGhBfltDZVdRuHhFvntFvnpDvXlBvnhAvXY/u3Q9unM7uXE5uG84uXE6u3Q8vHU9vXdAvnlCvnpEpWw/XUIxZEg4in1vyLSmrIZymGpFLxoaSCkgUjQkuHtJtZWMuKGla2p9hF1BwH9KwH5Iv3xGvntEvnlCvXhAvXY+u3Q9uXE6u3U9vXc+vnlBvnpEvnxGwH1Jhlo3YFRDeVtWq5CDfmpeon5Pw4cwXz0wYEk9aEguhGlYpY6QvH58p4KNhWNveXBvpnBGwn9KwH5Jv3xHvntEvXlBvXc/u3U9vXc/vnlCvntFwH1IwYBKw4FLk2E7f1lJmYiMemJiZ05AqIFG67pR6LlrwZtzh29cbWBdnm5Xo29nsI6WtXd7WUxWmGhCxINNw4JMwoBKwH1IvntFvnpCvXc/vnpCv3xGwH5JwoFLxINNxYRPqnJGkGZKsZB/fGJRlnJcpYd04bBl4LVs4K5svpR4jXFngGRgiXV2lYybPCg0MScxrndLxoZRxYRPxINNwoFLwX5Jv3xGvnpDvnxGwX9Jw4FMxIROxoVQx4hTyIlUuoFRlm1Eo3BYYD8pYVFMn4l11KRvsZN3loFyzZ1vjntzj3p5Uz1CPT1SKycytX1PyIpVx4hTxoVQxYNOw4JMwX9Jv3xGwH9Jw4JMxYROxoZRyIhTyopWy4xZzI5byIxbkWNBwIhZyI5dp3pUgXNssI952qds3ahwmnFbnIR1d3N9ipamICY5PSsil2hDyotWyIlUxodRxYROw4JMwX9Jw4JMxYRPxodSyIpVyotXzI5azY9czpFe0JNg0ZVi0ZZj0pdl0phlv4pfim9drZR8rH1oqn90j15MbWptmYRLJyQyOjlGX0xCzI5ayoxXyIlUxodRxYROw4JMxIROxodSyIpVy4xYzI5bzpFdz5Rg0ZVi0pdl0phm05ln05pn1Jto1JtpxI9hblVIkHBqdG97mWNUZ1tH3bRCVDc7aU9AZ007zpFezI5byoxYyYpVx4dSxYROxodSyIpVy41YzY9cz5Je0ZVi0Zdk05lm05po1Jxp1Zxr1p5s1p5t159tnnNRnW9ZuJuGb2FlhlhMUkI+u4pKuoFhgFRAk2hF0ZVhz5JezY9cy41YyIpVxodR"],
  ["Glory Arena", "g2JIn459kmE7pF8rlIV10tDEtK6hlFots2gus2gutGkvs2kvs2kvs2kvtGkviFQta1A/k1grYUMvamt2bG14b3uOZ1BEpWAssmcssmYssWYssGUrsWUrsGQqpl8qol8rqmIss2gtpWEskVktm1wrtGkxtWoxtmsxtmsyr2gxcE43hFEttmwza048aGZyT0ZOW1VebE9Ig2Rce3N4Y22BYUQwsGcvs2gus2ctsmctsmYssWUssmcts2gutGkvtGkwtWoxtmsytmsztmwztmw0t201t201nF4weXduXUs6tm03dkosVDg0UEE+iXVqiV5HfV5SgGJacmZrYGd5U0E4rmcwtGkvtGkvs2gusmcttGkvtWowtWoxtmsyt2wztm00t202t243t243tm44pWU2mV0xV1JRQiwin2M2Yz4oXzcrZU9AbnxhpYxoknRoPzEwdFRGYGJuLCoyrWcytmsytWoxtGkws2gutWoxtmsytm00t201t243uG84uW85uXE5r2w4Z0UvS0VPakMoWz00LCYxOTVCVkhOYDovUUA2al9YdHdpboJ1OjA1akY0ZUdAUTUlt242t201tmwztmsytWoxtmw0t201t243uG84uXA5uXE6iFk3e1Eze1Q4UFFpSiQrNS02TTs/NCcsUj9DaE5OaElDYUtGb1pVdFpQj4FlPSgkRCgfb0c8XU9Qtm85uG84t243t200t2wzt243uG84uXA5unI6u3Q8t3I9cmVbX1dSXUQ1MzJVLSo7PzAxfVQ8WEdKc0pAj15QjXRzjHJuhWBUdlVIdlVMQikiSi0jZ0pGX2V3iVczunE6uXA5t284tm01uHA5uXE6u3Q8vHU+vXc/u3dBZFRLOzQ0UEA6ODVCWDs4i2FGkWdJXD81ZEpKgGRfkXBelmFQlmNQm2pTfVpSTjIrXz4wZEtKU1hmilo0vHU9unM7uXE6uG84unM8u3U9vXc/vnhBvnpDvXtGaEY2NSw3NzA6a0w7d1A9dlFAYUI3dF5elHJil3dtk2Zfn21Xw31OvG5KpWdQd1VKelhNclJKUjcxm2Q4vXhAvHY+u3Q8unI6vHY+vnhAvXpCvntGv31IvX1JbUc2TjItgl1Og15Gb0w7ZEdEdmNlnXdemnhqqGxdlG1osGpQvXNNuG1LtW1Nm2RQkXh1b2tuXj0xomo9vntEvXlBvXc/vHU9vXhBvnpDv3xHwH5JwoFLo2xBhFxSZE9QeWNnQC0sh19jdWZspXpgrX9elnpxuHJUsG5VnnJmrW9WrmhQn2hanmtXhGlgZ2BXT0tUjmA9wH1IvnxFvnlCvXc/vntFv31HwX9Kw4JMxIROjF06cU5Fa0tGgV1Xf2t3ZURPPy0ufl1LtoZiroVpm3VutnFXu29QrXRem21nh2xtc19jfV9ZPTpIOjdEelY7w4FLwX5Jv3xGvnpDwH5IwYBKxIJMxYRPxIVRflhEinVujGxijWdhdV1ePCstiGROtIZmuolhtodksYNoooBwl3dskW5ic2dvREJPX0hLb1ldNikuLS06dFQ7xYROw4FLwX9Jv3xGwYFKxINNxYRPxodSp3NJZlNQn5ugk4OAeG90Wl9wZ1NJrYFjs4dnt4pmrH5skHRxoIBtgHyBjXJoQj1KQDM8UklZKSErLyYuLy0zqXVIxodRxYROw4JMwX9JxINNxYZQx4hTyYpVyItZqXdOemJNe2ViUjs0jpudhIyYl390rIVqlHlyelhkRjA0Xk1Ib21fh25lZFdfLS1BKCEqJSAqKS8+c1Q8yoxXyYlVxodRxYROwoJMxYZQx4hTyYtWy41ZzY9cz5JexIxca1JAbGFcfZWWtMnNgI6aT0lXfVxWQzg7VkM9eWltVEJFZFhgKyYyJx8oJic1JCgyPzc1r3xRzI5byo1YyYpVxodSxIROx4lTyYtXzI5azpBcz5Nf0ZZi0phl0plniWpPcWllZoCDVFBTKBwheFJKUz5AdmBhglZKVTo2JyAoJSErJCYzMzE0nnRQypNh0JVgz5JdzY9by41YyIpUxodR"],
];
let SCAN_ISL_BLD_REFS = null;
async function scanIslBldRefsLoad() {
  if (SCAN_ISL_BLD_REFS) return;
  try {
    const b = await scanIslBuildings();
    SCAN_ISL_BLD_REFS = SCAN_ISL_BLD_BUILTIN.map(([n, f]) => { const r = b.list.find((s) => s.name === n); return r ? { n: r.name, id: r.id, kind: "island", g: scanB64ToFeat(f) } : null; })
      .filter((e) => e && e.g.length === SCAN_FEAT_W * SCAN_FEAT_H * 3);
  } catch (e) { SCAN_ISL_BLD_REFS = []; }
}
const scanIslRefs = () => SCAN_ISL_BUILTIN.map(([n, f]) => ({ n, g: scanB64ToFeat(f) })).filter((e) => e.g.length === SCAN_FEAT_W * SCAN_FEAT_H * 3)
  .concat(SCAN_ISL_BLD_REFS || []).concat(SCAN_LEARNED.filter((e) => e.kind === "island"));
// Key of a reference: a building lesson by its building ("isl:<id>"), else the item name.
const scanIslKey = (e) => (e.id != null && e.n !== SCAN_SKIP ? `isl:${e.id}` : e.n);
function scanIslMatch(feat) {
  const n = feat.length, best = new Map();
  scanIslRefs().forEach((e) => {
    let sum = 0;
    for (let i = 0; i < n; i++) sum += Math.abs(feat[i] - e.g[i]);
    const d = sum / n, k = scanIslKey(e);
    if (!best.has(k) || d < best.get(k).d) best.set(k, { d, e });
  });
  const [first, second] = [...best.values()].sort((a, b) => a.d - b.d);
  return first ? { key: scanIslKey(first.e), e: first.e, dist: first.d, next: second ? second.d : Infinity } : { key: null, dist: Infinity, next: Infinity };
}
// The Storehouse's tiles: wide blocks (about 4 : 3) in a grid of 3 on the dark blue panel.
function scanFindWideTiles(src) {
  const s = Math.min(1, 480 / src.width), w = Math.round(src.width * s), h = Math.round(src.height * s);
  const c = scanCanvas(w, h), g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(src, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data, mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const r = d[i * 4], gr = d[i * 4 + 1], b = d[i * 4 + 2], lum = (r + gr + b) / 3;
    mask[i] = (b - r > 50 && lum < 110) || lum < 45 ? 0 : 1;
  }
  const boxes = scanBlobs(mask, w, h).filter((b) => b.w >= w * 0.15 && b.w <= w * 0.4 && b.w / b.h > 1.25 && b.w / b.h < 1.6 && b.n > b.w * b.h * 0.85);
  if (!boxes.length) return [];
  const sizes = boxes.map((b) => b.w).sort((a, b) => a - b), mid = sizes[Math.floor(sizes.length / 2)];
  const tiles = boxes.filter((b) => Math.abs(b.w - mid) < mid * 0.08 && Math.abs(b.h - mid / 1.37) < mid * 0.1)
    .map((b) => ({ x: b.x / s, y: b.y / s, w: b.w / s, h: b.h / s }));
  tiles.sort((a, b) => (Math.abs(a.y - b.y) < a.h / 2 ? a.x - b.x : a.y - b.y));
  return tiles;
}
// A square of the tile (left / centre / right) as a 140 x 140 picture's pixels.
function scanIslSquare(src, box, where) {
  const c = scanCanvas(140, 140), g = c.getContext("2d", { willReadFrequently: true });
  const sx = box.x + (where === "right" ? box.w - box.h : (box.w - box.h) / 2);
  g.drawImage(src, sx, box.y, box.h, box.h, 0, 0, 140, 140);
  return { c, td: g.getImageData(0, 0, 140, 140).data };
}
// The tile's colour (left edge, under the "Lv. 1"): orange = Mythic, green / grey = decorations.
function scanIslColour(src, box) {
  const c = scanCanvas(40, 40), g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(src, box.x + box.w * 0.02, box.y + box.h * 0.45, box.w * 0.05, box.h * 0.2, 0, 0, 40, 40);
  const d = g.getImageData(0, 0, 40, 40).data;
  let r = 0, gr = 0, b = 0;
  for (let i = 0; i < d.length; i += 4) { r += d[i]; gr += d[i + 1]; b += d[i + 2]; }
  r /= 1600; gr /= 1600; b /= 1600;
  return r > gr + 40 && gr > b + 25 ? "orange" : gr > r + 40 && gr > b + 40 ? "green" : "grey";
}
// The count at a Storehouse tile's bottom right sits on a dark box; everything around
// that box (snow on the building's picture) is painted over, so the Backpack tiles'
// number reader (scanTileAmount) can read it.
function scanIslAmountTd(src, box) {
  const { c, td } = scanIslSquare(src, box, "right");
  const lum = (x, y) => { const i = (y * 140 + x) * 4; return (td[i] + td[i + 1] + td[i + 2]) / 3; };
  const white = (x, y) => { const i = (y * 140 + x) * 4, r = td[i], g = td[i + 1], b = td[i + 2]; return (r + g + b) / 3 > 175 && Math.max(r, g, b) - Math.min(r, g, b) < 55; };
  const on = (x, y) => lum(x, y) < 140 || white(x, y);
  const colOn = (x) => { let n = 0; for (let y = 100; y <= 128; y++) if (on(x, y)) n++; return n >= 29 * 0.7; };
  // The box = the widest run of such columns on the right (a thin dark line at the
  // tile's edge is not it).
  let left = 137, right = 137;
  for (let x = 137, run = -1; x >= 20; x--) {
    if (colOn(x)) { if (run < 0) run = x; if (run - x > right - left) { left = x; right = run; } }
    else { if (run >= 0 && x < 70) break; run = -1; }
  }
  const rowOn = (y) => { let n = 0; for (let x = left; x <= right; x++) if (on(x, y)) n++; return n >= (right - left + 1) * 0.7; };
  let top = 114, bot = 114;
  while (top > 80 && rowOn(top - 1)) top--;
  while (bot < 139 && rowOn(bot + 1)) bot++;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.fillStyle = "#2a1e14";
  g.fillRect(0, 0, 140, top); g.fillRect(0, bot + 1, 140, 140 - bot - 1);
  g.fillRect(0, top, left, bot - top + 1); g.fillRect(right + 1, top, 140 - right - 1, bot - top + 1);
  return g.getImageData(0, 0, 140, 140).data;
}
// The "Lv. N" printed at a Storehouse tile's top left. A tile above Lv 1 is a placed
// building the person took back into the Storehouse (to move it or to teach Scan), not
// spare copies: it is not counted as "In Storehouse" (owner, 16 Nov 2026).
async function scanIslTileLevel(worker, src, box) {
  const W = 200, H = 60, c = scanCanvas(W, H), g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(src, box.x + box.w * 0.03, box.y + box.h * 0.04, box.w * 0.42, box.h * 0.2, 0, 0, W, H);
  const d = g.getImageData(0, 0, W, H).data, out = scanCanvas(W, H), og = out.getContext("2d");
  og.fillStyle = "#fff"; og.fillRect(0, 0, W, H); og.fillStyle = "#000";
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4, r = d[i], gr = d[i + 1], b = d[i + 2];
    if (Math.min(r, gr, b) > 185 && Math.max(r, gr, b) - Math.min(r, gr, b) < 60) og.fillRect(x, y, 1, 1);
  }
  const text = (await scanRead(worker, out, { tessedit_pageseg_mode: "7" })).text;
  const m = /[Ll1I][vVy][.,:]?\s*(\d{1,2})/.exec(text.replace(/\s+/g, " "));
  return m ? Number(m[1]) : null;
}
const scanIslTileFeature = (src, box) => scanTileFeature(scanIslSquare(src, box, "centre").td);
// Island Storehouse (Decoration / Accessory / Ingredients tabs). Orange tiles: Mythic
// buildings (copies kept in the Storehouse) and the Ingredients items; green and grey
// ones (trees, roads, lamps, ponds) are left out without a word.
async function scanIslStoreShot(worker, src) {
  const tiles = scanFindWideTiles(src);
  if (tiles.length) await scanIslBldRefsLoad();
  // The title / tabs above the tiles say it is the Storehouse (no tiles: the Accessory
  // tab's lighthouse cards, so the top fifth of the screen).
  const y1 = Math.max(10, Math.round(tiles.length ? tiles[0].y : src.height * 0.2)), hc = scanCanvas(src.width, y1);
  hc.getContext("2d").drawImage(src, 0, 0, src.width, y1, 0, 0, src.width, y1);
  const head = (await scanRead(worker, hc, { tessedit_pageseg_mode: "6" })).text;
  if (!/storehouse|decoration|ingredient|accessory/i.test(head)) return null;
  // No tiles: the Accessory tab (its picture cards aren't plain tiles).
  if (!tiles.length) {
    const lights = await scanIslLightShot(worker, src, y1);
    return lights.length ? { kind: "islacc", items: [], lights } : null;
  }
  const items = [], isl = [], unk = [];
  let unknown = 0;
  for (const box of tiles) {
    if (scanIslColour(src, box) !== "orange") continue;
    const feat = scanIslTileFeature(src, box), m = scanIslMatch(feat), td = scanIslAmountTd(src, box);
    const lv = await scanIslTileLevel(worker, src, box), placed = lv != null && lv > 1 ? lv : null;
    // Every tile is orange, so different buildings can be only ~20 apart: a closer
    // match than the Backpack's (the same picture reads about 0–8 apart).
    if (m.key === SCAN_SKIP && m.dist <= 14) { unknown++; continue; }
    if (m.dist > 14) {
      unknown++;
      const sq = scanIslSquare(src, box, "centre").c, pic = scanCanvas(96, 96);
      pic.getContext("2d").drawImage(sq, 0, 0, 96, 96);
      unk.push({ td: new Uint8ClampedArray(td), feat, isl: true, placed, rarity: null, after: null, gap: null, img: pic.toDataURL("image/jpeg", 0.85) });
      continue;
    }
    if (placed && /^isl:/.test(m.key)) { isl.push({ id: String(m.e.id), name: m.e.n, placed, value: null, sure: true }); continue; }
    const amount = await scanTileAmount(worker, td);
    const sure = m.dist <= 9 && m.next > m.dist * 1.4 && amount.sure;
    if (/^isl:/.test(m.key)) isl.push({ id: String(m.e.id), name: m.e.n, value: amount.value, sure });
    else items.push({ name: m.key, value: amount.value, sure });
  }
  return { kind: "islstore", items, isl, unknown, unk };
}
// Storehouse Accessory tab: the lighthouses as big picture cards, "Starry Lighthouse Lv. 7"
// written in white along each card's bottom. Only the near-white letters are kept
// (black on white) and read line by line; [{ name: text read, value: level }].
async function scanIslLightShot(worker, src, top) {
  const W = src.width, H = src.height - top, k = Math.min(1, 900 / W), w = Math.round(W * k), h = Math.round(H * k);
  if (h < 20) return [];
  const c = scanCanvas(w, h), g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(src, 0, top, W, H, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data, out = scanCanvas(w, h), og = out.getContext("2d");
  og.fillStyle = "#fff"; og.fillRect(0, 0, w, h); og.fillStyle = "#000";
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, r = d[i], gr = d[i + 1], b = d[i + 2];
    if (Math.min(r, gr, b) > 200 && Math.max(r, gr, b) - Math.min(r, gr, b) < 40) og.fillRect(x, y, 1, 1);
  }
  const text = (await scanRead(worker, out, { tessedit_pageseg_mode: "11" })).text.replace(/\n+/g, "\n");
  // One card a line: "<name> Lv. 7" (the "L" sometimes reads lower-case).
  return text.split("\n").map((ln) => /([A-Za-z][A-Za-z' ]{3,}?)\s*[Ll][vVy][.,:]?\s*(\d{1,2})\b/.exec(ln))
    .filter(Boolean).map((m) => ({ name: m[1].trim(), value: Number(m[2]) }));
}
// A name read from the screen to a building of the list: the closest by letters
// (Levenshtein over lower-case letters only), at most a third of the name off.
function scanIslNameMatch(txt, list) {
  const norm = (x) => String(x).toLowerCase().replace(/[^a-z]/g, "");
  const a = norm(txt);
  let best = null, bd = Infinity;
  list.forEach((s) => {
    const b = norm(s.name), m = a.length, n = b.length, row = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      let prev = row[0]; row[0] = i;
      for (let j = 1; j <= n; j++) { const tmp = row[j]; row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = tmp; }
    }
    // The text before the name (bits of the picture) may add letters in front: compare the end too.
    let dd = row[n];
    if (m > n) { const tail = a.slice(m - n); let e = 0; for (let i = 0; i < n; i++) if (tail[i] !== b[i]) e++; dd = Math.min(dd, e); }
    if (dd < bd) { bd = dd; best = s; }
  });
  return best && bd <= Math.max(2, Math.floor(norm(best.name).length / 3)) ? best : null;
}
// My Island: the Life Essence amount beside the green leaf at the top right
// (the gold coins on the left are not read).
async function scanIslLifeShot(worker, src) {
  const W = src.width, H = src.height, k = Math.min(1, 400 / W), w = Math.round(W * k), h = Math.max(8, Math.round(H * 0.07 * k));
  const c = scanCanvas(w, h), g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(src, 0, 0, W, H * 0.07, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data, mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = Math.round(w * 0.55); x < w; x++) {
    const i = (y * w + x) * 4, r = d[i], gr = d[i + 1], b = d[i + 2];
    mask[y * w + x] = gr > 140 && gr > r + 80 && gr > b + 40 ? 1 : 0;
  }
  const blobs = scanBlobs(mask, w, h).filter((b) => b.n >= 6).sort((a, b) => a.x - b.x);
  const leaf = blobs.filter((b) => b.h >= h * 0.25 && b.n >= 40).sort((a, b) => b.n - a.n)[0];
  if (!leaf) return null;
  const plus = blobs.find((b) => b.x > leaf.x + leaf.w + w * 0.05);
  // The title (top left) says "My Island" (the "I" often reads as "l").
  const tc = scanCanvas(Math.round(W * 0.55), Math.round(H * 0.05));
  tc.getContext("2d").drawImage(src, 0, 0, tc.width, tc.height, 0, 0, tc.width, tc.height);
  if (!/s\s?[il1|]and/i.test((await scanRead(worker, tc, { tessedit_pageseg_mode: "7" })).text)) return null; // "Island" (read as "lsland" too)
  // The white number between the leaf and the green "+".
  const x0 = Math.round((leaf.x + leaf.w) / k + W * 0.005), x1 = Math.round(plus ? plus.x / k - W * 0.005 : W * 0.97);
  const y0 = Math.max(0, Math.round(leaf.y / k - H * 0.003)), y1 = Math.min(H, Math.round((leaf.y + leaf.h) / k + H * 0.003));
  if (x1 - x0 < 10 || y1 - y0 < 6) return null;
  const nc = scanCanvas(x1 - x0, y1 - y0), ng = nc.getContext("2d", { willReadFrequently: true });
  ng.drawImage(src, x0, y0, x1 - x0, y1 - y0, 0, 0, x1 - x0, y1 - y0);
  const nd = ng.getImageData(0, 0, nc.width, nc.height).data, pad = 16, out = scanCanvas(nc.width + pad * 2, nc.height + pad * 2), og = out.getContext("2d");
  og.fillStyle = "#fff"; og.fillRect(0, 0, out.width, out.height); og.fillStyle = "#000";
  for (let y = 0; y < nc.height; y++) for (let x = 0; x < nc.width; x++) {
    const i = (y * nc.width + x) * 4, r = nd[i], gr = nd[i + 1], b = nd[i + 2];
    if ((r + gr + b) / 3 > 185 && Math.max(r, gr, b) - Math.min(r, gr, b) < 45) og.fillRect(pad + x, pad + y, 1, 1);
  }
  const r = await scanRead(worker, out, { tessedit_pageseg_mode: "7", tessedit_char_whitelist: "0123456789,.KM" });
  const txt = r.text.replace(/\s/g, ""), unit = /[KM]$/.exec(txt);
  const num = Number(txt.replace(/[KM]$/, "").replace(/,/g, ""));
  const value = Number.isFinite(num) && txt && /\d/.test(txt) ? Math.round(num * (unit ? (unit[0] === "K" ? 1e3 : 1e6) : 1)) : null;
  return { kind: "island", items: [{ name: "Life Essence", value, sure: false }] };
}
// Mythic island buildings the Islands page plans (same list and request as that page),
// by category in the Islands order.
async function scanIslBuildings() {
  const cats = await islandCatRows(), catList = cats.length ? cats.map((c) => c.category) : ["Island"];
  const rows = await keptRows("skins",
    `skins?user_id=eq.${USER_ID}&category=in.(${catList.map((c) => encodeURIComponent(c)).join(",")})&select=id,category,name,image_url,bonus_type,bonus_value,bonus_level1,bonus_type2,bonus_value2,bonus_level2,bonus_type3,bonus_value3,bonus_level3,bonus_type4,bonus_value4,bonus_level4,display_group,owned,current_level,max_level&order=sort_order.asc`
  );
  const list = rows.filter((s) => islCatTracked(s.category) && !ISL_SKIP_NAMES.includes(s.name) && islIsMythic(s));
  return { cats: catList.filter((c) => list.some((s) => s.category === c)), list, lights: rows.filter((s) => s.category === "Lighthouse") };
}
// Storehouse copies read or typed on the check screen: { skinId: copies } replaces those
// buildings' "In Storehouse" (calc_state island_shards.store, the Islands page's box).
// light: { lighthouse skinId: level } from the Accessory tab → island_shards.light =
// { skinId: { now, to } } (the target kept, else the level read).
async function scanIslStoreSave(set, light) {
  const saved = ISL_SHARDS || (await loadCalcState("island_shards").catch(() => null)) || {};
  const st = { ...islDefault(), ...(saved && typeof saved === "object" ? saved : {}) };
  const store = { ...(st.store && typeof st.store === "object" ? st.store : {}) };
  Object.entries(set).forEach(([id, v]) => { if (Number(v) > 0) store[id] = Math.floor(Number(v)); else delete store[id]; });
  st.store = store;
  if (ISL_SHARDS) ISL_SHARDS.store = store;
  if (light && Object.keys(light).length) {
    const lt = { ...(st.light && typeof st.light === "object" ? st.light : {}) };
    Object.entries(light).forEach(([id, v]) => { const had = lt[id] && typeof lt[id] === "object" ? lt[id] : {}; lt[id] = { ...had, now: Math.floor(Number(v)), to: had.to != null ? had.to : Math.floor(Number(v)) }; });
    st.light = lt;
    if (ISL_SHARDS) ISL_SHARDS.light = lt;
  }
  delete st.essence; delete st.shards;
  saveCalcState("island_shards", st);
}

// mode "island" (the Islands page's Scan): only the island screens are read; the
// Backpack's Scan finds an island screen but leaves it (kind "islelse").
async function scanShot(worker, file, marks, refs, mode) {
  const src = await createImageBitmap(file);
  if (mode === "island") return (await scanIslStoreShot(worker, src)) || (await scanIslLifeShot(worker, src)) || { kind: "notisl", items: [] };
  const lab = await scanLabShot(worker, src);
  if (lab) return lab;
  const tiles = scanFindTiles(src);
  if (tiles.length) {
    const gear = await scanGearTiles(src, tiles, worker);
    if (gear !== null) return { kind: "gear", items: [{ name: "Mythic Gear", part: "gear", value: gear.orange, seq: gear.seq, low: gear.low, og: gear.og, sure: false }] };
    // Learned item pictures first (quick); speedup tiles match none of them.
    const known = await scanItemTiles(worker, src, tiles, refs);
    if (known.found.length) return { kind: "items", items: known.found, unknown: known.unknown, unk: known.unk, seq: known.seq };
    const items = await scanSpeedTiles(worker, src, tiles, marks);
    if (items.length) return { kind: "speedup", items };
  }
  // Island screens: the Island Storehouse (tiles about 4 : 3, never square) and My Island.
  if (visitorCan("islandscan") && ((await scanIslStoreShot(worker, src)) || (await scanIslLifeShot(worker, src)))) return { kind: "islelse", items: [] };
  // Text reads best on the light Summary panel alone, about 720 px wide.
  const p = scanLightPanel(src), s = 720 / p.w, c = scanCanvas(720, Math.round(p.h * s));
  c.getContext("2d").drawImage(src, p.x, p.y, p.w, p.h, 0, 0, c.width, c.height);
  const text = (await scanRead(worker, c, { tessedit_pageseg_mode: "6" })).text;
  const items = scanSummaryText(text);
  if (items.length) return { kind: "summary", items };
  // Squares but no speedups and no Summary rows: another Backpack tab.
  return { kind: /speedup/i.test(text) && /\bmin\b/i.test(text) ? "speedsummary" : tiles.length ? "other" : "unknown", items: [] };
}

// more.canAdd(name): a hero's shards or a Gen's widgets that aren't on the
// person's list yet ({ label, icon } or null); more.added(names) puts them on it.
// more.island: the Islands page's Scan (island screens only).
function openBackpackScanMain(groups, bp, done, more) {
  const islMode = !!(more && more.island);
  const known = new Map(groups.flatMap((g) => g.items).map((it) => [it.name, it]));
  const addable = new Map();
  let modal = document.getElementById("bpScanModal");
  if (!modal) { modal = document.createElement("div"); modal.id = "bpScanModal"; modal.className = "modal-overlay"; document.body.appendChild(modal); }
  modal.style.display = "flex";
  const close = () => { modal.style.display = "none"; };
  modal.onclick = (ev) => { if (ev.target === modal) close(); };
  // A newer Scan (or closing this one) stops an older reading from drawing here.
  const run = {};
  modal._scanRun = run;
  const live = () => modal._scanRun === run && modal.style.display !== "none";
  // Esc = its Cancel / Close button (the same click). Not while reading (no
  // Cancel there) and not when the check screen has changes (typed, ticked or
  // a tile taught / skipped): those stay, like the site's other pop-ups.
  modal._scanEsc = (e) => {
    const btn = modal.querySelector("[data-scanclose]"), box = modal.querySelector(".modal-box");
    if (!btn || !box || a11yDirty(box) || unknownList.some((u) => u.pick || u.skip)) return;
    e.preventDefault();
    btn.click();
  };
  if (!window.SCAN_ESC_WIRED) {
    window.SCAN_ESC_WIRED = true;
    document.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      const m = document.getElementById("bpScanModal");
      // An open example picture is closed first by the site's own Esc.
      if (!m || m.style.display === "none" || !m._scanEsc || m.querySelector(".scan-ex-view")) return;
      m._scanEsc(e);
    });
  }
  const results = new Map(); // name -> { value, sure }
  const notes = new Set();
  const skipped = new Set();
  // Everything seen in the screenshots, and which kinds of tiles were read:
  // items with an amount that weren't seen (opened chests, used items) are
  // offered as "set to 0".
  const seen = new Set();
  let sawItems = false, sawSpeed = false;
  let unknownTiles = 0;
  const unknownList = []; // tiles Scan didn't know: { td, feat, rarity, after, img, tab, pick, amount }
  // Mythic Gear = boxes (Other tab) + orange hero gear pieces (Gear tab).
  const mgParts = { box: null, gear: null };
  // Research Lab screen: the weekly super refinements go to
  // the Research Lab's "Game says" (calc_state rfc_lab.game), not the Backpack.
  const lab = { seen: false, count: null, saved: null };
  // Purple hero gear for XP from the Gear tab: { "Gear XP Purple +80": n }, null until read.
  let gearLow = null, gearLowUnread = 0;
  const gearSeqs = []; // the Gear screenshots read so far
  const shotSpans = []; // per item screenshot: { tab: { min, max } } in game order
  const shotSeqs = []; // per item screenshot: item names tile by tile (null = not read)
  // Island screens: Storehouse building copies by building id ({ name, value, sure }),
  // the Mythic buildings (for names, pictures and the teach picker) and the saved Storehouse.
  const islRes = new Map();
  const islPlaced = new Map(); // building id -> { name, img, lv }: a placed building taken back (tile above Lv 1), not spare copies
  const isl = { life: false, store: false, acc: false, bld: null, now: {}, light: {}, elsewhere: false };
  const islLight = new Map(); // lighthouse skin id -> { name, img, value } (Accessory tab)
  const islLoad = async () => {
    if (isl.bld) return;
    try { isl.bld = await scanIslBuildings(); } catch (e) { isl.bld = { cats: [], list: [], lights: [] }; }
    const st = ISL_SHARDS || (await loadCalcState("island_shards").catch(() => null)) || {};
    isl.now = (st && st.store) || {};
    isl.light = (st && st.light) || {};
  };
  const picker = () => {
    const input = document.createElement("input");
    input.type = "file"; input.accept = "image/*"; input.multiple = true;
    input.onchange = () => { if (input.files.length) readAll([...input.files]); };
    input.click();
  };
  const showStart = () => {
    modal.innerHTML = `<div class="modal-box" style="max-width:480px;">
      <h2 style="margin:0 0 4px; font-size:16px;">&#128247; ${esc(t(islMode ? "scan_isl_title" : "scan_title"))}</h2>
      <p class="desc" style="margin:0 0 12px;">${esc(t(islMode ? "scan_isl_intro" : "scan_intro"))}</p>
      ${(islMode ? [["", "scan_tab_isl", "scan_isl_life_hint"], ["", "scan_isl_ing", "scan_isl_ing_hint"], ["", "scan_isl_dec", "scan_isl_dec_hint"], ["", "scan_isl_acc", "scan_isl_acc_hint"]]
    : [["summary", "scan_summary", "scan_summary_hint"], ["speedup", "scan_speedup", "scan_speedup_hint"], ["items", "scan_items", "scan_items_hint"], ["lab", "scan_lab", "scan_lab_hint"]]).map(([ex, head, hint], i) => `
      <div class="scan-step"><b>${i + 1}</b><div><div>${esc(t(head))}</div><div class="meta">${esc(t(hint))}</div></div>
        ${ex ? `<button type="button" class="scan-ex" data-scanex="icons/scan-ex-${ex}.jpg" aria-label="${esc(t("scan_example"))}"><img src="icons/scan-ex-${ex}.jpg" alt="" loading="lazy" /><span>&#128269;</span></button>` : ""}</div>`).join("")}
      <div style="display:flex; gap:8px; justify-content:flex-end; margin-top:14px;">
        <button class="btn ghost" type="button" data-scanclose>${esc(t("cancel"))}</button>
        <button class="btn" type="button" data-scanpick>${esc(t("scan_choose"))}</button>
      </div></div>`;
    modal.querySelector("[data-scanclose]").onclick = close;
    modal.querySelector("[data-scanpick]").onclick = picker;
    // Tap an example: see it full size; tap again to go back.
    modal.querySelectorAll("[data-scanex]").forEach((b) => b.onclick = () => {
      const view = document.createElement("div");
      view.className = "scan-ex-view";
      view.innerHTML = `<img src="${esc(b.dataset.scanex)}" alt="" /><div class="meta">${esc(t("scan_example_close"))}</div>`;
      view.onclick = (ev) => { ev.stopPropagation(); view.remove(); };
      modal.appendChild(view);
    });
  };
  const progress = (msg) => {
    modal.innerHTML = `<div class="modal-box" style="max-width:360px; text-align:center;"><div class="scan-spin"></div><div>${esc(msg)}</div><div class="meta" data-scanpct></div></div>`;
  };
  const readAll = async (files) => {
    progress(t("scan_loading"));
    // Download / start-up progress of the reader (its steps each go 0 → 100%).
    // What it is waiting for: the reader's own steps, then the item pictures.
    const steps = { reader: "", pics: 0 };
    const showSteps = () => {
      const el = live() && modal.querySelector("[data-scanpct]");
      if (el) el.textContent = [steps.reader, `${t("scan_step_pics")} ${steps.pics}/2`].filter(Boolean).join(" · ");
    };
    SCAN_PROGRESS = (m) => {
      if (!m || typeof m.progress !== "number") return;
      steps.reader = `${m.status || ""} ${Math.round(m.progress * 100)}%`;
      showSteps();
    };
    const pic = (pr) => pr.then((v) => { steps.pics++; showSteps(); return v; });
    let worker, marks, refs;
    try { [worker, marks, refs] = await Promise.all([scanWorker().then((w) => { steps.reader = `${t("scan_step_ready")} \u2713`; showSteps(); return w; }), pic(scanMarkData()), pic(scanItemData()), scanLearnedLoad().catch(() => [])]); SCAN_PROGRESS = null; }
    catch (e) {
      SCAN_PROGRESS = null;
      if (!live()) return; modal.innerHTML = `<div class="modal-box" style="max-width:360px;"><p>${esc(t("scan_failed"))}</p><div style="text-align:end;"><button class="btn" type="button" data-scanclose>${esc(t("close_button"))}</button></div></div>`; modal.querySelector("[data-scanclose]").onclick = close; return; }
    for (let i = 0; i < files.length; i++) {
      if (!live()) return;
      progress(t("scan_reading").replace("{n}", i + 1).replace("{m}", files.length));
      let shot;
      try { shot = await scanShot(worker, files[i], marks, refs, islMode ? "island" : ""); } catch (e) { shot = { kind: "unknown", items: [] }; }
      if (!live()) return;
      if (shot.kind === "speedsummary") notes.add(t("scan_speed_summary"));
      else if (shot.kind === "other") notes.add(t("scan_other_items"));
      if (shot.kind === "items") {
        sawItems = true;
        // The stretch of each tab this screenshot shows (game order).
        const sp = {}, tabCount = {};
        shot.items.forEach((it) => {
          const tab = scanItemTab(it.name), k = scanTabOrder(tab).indexOf(it.name);
          tabCount[tab] = (tabCount[tab] || 0) + 1;
          if (k < 0) return;
          const r = sp[tab] || (sp[tab] = { min: k, max: k });
          r.min = Math.min(r.min, k); r.max = Math.max(r.max, k);
        });
        shotSpans.push(sp);
        shotSeqs.push(shot.seq || []);
        // Tiles Scan didn't know, with this screenshot's tab, to teach on the check screen.
        const shotTab = Object.keys(tabCount).sort((a, b) => tabCount[b] - tabCount[a])[0] || "other";
        // Only the owner teaches Scan; visitors just see them counted as skipped.
        if (IS_OWNER) (shot.unk || []).forEach((u) => { u.tab = shotTab; unknownList.push(u); });
      }
      if (shot.kind === "speedup") sawSpeed = true;
      if (shot.kind === "island") isl.life = true;
      if (shot.kind === "islelse") isl.elsewhere = true;
      if (shot.kind === "notisl") notes.add(t("scan_not_isl"));
      if (shot.kind === "islacc") {
        isl.acc = true;
        await islLoad();
        if (!live()) return;
        shot.lights.forEach((l) => {
          const s = scanIslNameMatch(l.name, isl.bld.lights || []);
          if (s) islLight.set(String(s.id), { name: s.name, img: s.image_url || "", value: l.value });
        });
        if (shot.lights.length > islLight.size) notes.add(t("scan_isl_acc_unread"));
      }
      if (shot.kind === "islstore") {
        isl.store = true;
        if (!isl.bld) {
          await islLoad();
          if (!live()) return;
        }
        (shot.isl || []).forEach((b) => {
          const s = isl.bld.list.find((x) => String(x.id) === b.id) || isl.bld.list.find((x) => x.name === b.name);
          if (!s) return; // a building no longer in the Islands list
          const id = String(s.id), had = islRes.get(id);
          if (b.placed) { islPlaced.set(id, { name: s.name, img: s.image_url || "", lv: b.placed }); return; }
          if (!had || b.value !== null) islRes.set(id, { name: s.name, img: s.image_url || "", value: b.value, sure: b.sure && (!had || had.value === b.value) });
        });
        if (IS_OWNER) (shot.unk || []).forEach((u) => { u.tab = "island"; unknownList.push(u); });
      }
      if (shot.kind === "lab") {
        lab.seen = true;
        if (shot.lab !== null) lab.count = shot.lab;
        else if (lab.count === null) notes.add(t("scan_lab_unread"));
        if (!RFC_LAB_STATE && !lab.saved) { try { lab.saved = (await loadCalcState("rfc_lab")) || {}; } catch (e) { lab.saved = {}; } }
        if (!live()) return;
      }
      shot.items.forEach((it) => seen.add(it.name));
      if (shot.unknown) unknownTiles += shot.unknown;
      else if (shot.kind === "unknown") notes.add(t("scan_unknown"));
      else if (shot.kind === "summary") notes.add(t("scan_rounded"));
      shot.items.forEach((it) => {
        if (it.name === "Mythic Gear") {
          // Several Gear tab screenshots add up (scrolled further down); rows
          // that are in two screenshots count once (27 read as 35).
          if (it.part === "gear") {
            const dup = scanGearOverlapTiles(gearSeqs, it.seq || []);
            mgParts.gear = (mgParts.gear || 0) + it.value - scanGearOverlap(gearSeqs, it.seq || []); gearSeqs.push(it.seq || []);
            gearLow = gearLow || {};
            const addLow = (lo, d) => { if (lo.lvl === null) gearLowUnread += d; else { const k = gearXpKey(lo.colour, lo.lvl); gearLow[k] = (gearLow[k] || 0) + d; if (!gearLow[k]) delete gearLow[k]; } };
            (it.low || []).forEach((lo) => addLow(lo, 1));
            dup.forEach((x) => { if (x.lo) addLow(x.lo, -1); });
            // Orange pieces join the same list ("Gear Orange +20 Lv.3", start of that level); +0 Lv.0 gives nothing back.
            const addOr = (o, d) => { if (o.lv === null || o.enh === null) gearLowUnread += d; else if (o.enh || o.lv) { const k = gearOrangeKey(o.enh, o.lv, 0); gearLow[k] = (gearLow[k] || 0) + d; if (!gearLow[k]) delete gearLow[k]; } };
            (it.og || []).forEach((o) => addOr(o, 1));
            dup.forEach((x) => { if (x.go) addOr(x.go, -1); });
          }
          else if (it.value !== null) mgParts.box = it.value;
          it.value = mgParts.box === null && mgParts.gear === null ? null : (mgParts.box || 0) + (mgParts.gear || 0);
          it.sure = false;
        }
        if (!known.has(it.name)) {
          const add = more && more.canAdd(it.name);
          if (!add) { skipped.add(it.name.replace(/ Speedup /, " ")); return; }
          addable.set(it.name, add);
        }
        const had = results.get(it.name);
        if (had && had.value !== it.value) it.sure = false;
        if (!had || it.value !== null) results.set(it.name, { value: it.value, sure: it.sure });
      });
    }
    if (live()) showReview();
  };
  const showReview = () => {
    const names = [...results.keys()].sort((a, b) => {
      const rank = (n) => { const i = BP_GAME_ORDER.indexOf(n); return i !== -1 ? i : BP_GAME_ORDER.length + Math.max(0, BP_SPEEDUP_ORDER.indexOf(n)); };
      return rank(a) - rank(b);
    });
    const unsure = names.filter((n) => !results.get(n).sure).length;
    const label = (n) => { const it = known.get(n); return !it ? addable.get(n).label : /speedup/i.test(n) ? n.replace(/^Speedup/, "General Speedup") : materialDisplayName(it.name); };
    const rows = names.map((n) => {
      const r = results.get(n), old = Number(bp[n]) || 0, ic = known.has(n) ? bpIcon(known.get(n)) : addable.get(n).icon;
      return `<label class="scan-row${r.sure ? "" : " unsure"}">
        <input type="checkbox" data-scantick="${esc(n)}" checked />
        ${ic ? `<img src="${esc(ic)}" alt="" />` : `<span class="scan-img"></span>`}
        <span class="scan-name"><b>${esc(label(n))}</b><span class="meta">${esc(t("scan_now").replace("{n}", old.toLocaleString()))}${known.has(n) || addable.get(n).listed ? "" : ` · ${esc(t("scan_will_add"))}`}${n === "Mythic Gear" ? ` · ${esc(t("scan_mg_parts").replace("{box}", mgParts.box ?? "?").replace("{gear}", mgParts.gear ?? "?"))}` : ""}${r.sure ? "" : ` · <em>${esc(t("scan_please_check"))}</em>`}</span></span>
        <input type="text" inputmode="numeric" data-scanval="${esc(n)}" value="${r.value === null ? "" : r.value.toLocaleString("en-US")}" />
      </label>`;
    }).join("");
    // Items Scan can read that have an amount here but were in no screenshot.
    // "Set to 0?" only for items of the tabs you scanned, and inside a tab only
    // between the first and last item seen: scanning the
    // Resources tab no longer offers to zero Other-tab items.
    // Each item screenshot covers one stretch of its tab (first to last item it
    // showed); stretches that share items join up. A gap between two screenshots
    // (rows scrolled past) isn't covered, so items there are kept.
    const rng = {};
    shotSpans.forEach((sp) => Object.entries(sp).forEach(([tab, r]) => { (rng[tab] = rng[tab] || []).push({ ...r }); }));
    Object.keys(rng).forEach((tab) => {
      const list = rng[tab].sort((a, b) => a.min - b.min), out = [];
      list.forEach((r) => { const last = out[out.length - 1]; if (last && r.min <= last.max) last.max = Math.max(last.max, r.max); else out.push(r); });
      rng[tab] = out;
    });
    // A hero's own widgets or shards taught on the site have no fixed place, but
    // their lesson knows the item before them and how many tiles apart: a
    // screenshot showing that item and the tiles up to that spot covers it
    // (used widgets stayed at 285).
    const spotShown = (n) => SCAN_LEARNED.some((e) => e.n === n && e.after && e.gap != null && e.gap >= 0
      && shotSeqs.some((sq) => { const i = sq.indexOf(e.after); return i >= 0 && i + e.gap + 1 < sq.length; }));
    const readable = (n) => {
      if (/speedup/i.test(n)) return sawSpeed;
      if (/ (Widgets|Shards)$/.test(n) && !/^Gen \d+ Widgets$/.test(n) && !/General Hero Shard$/.test(n) && SCAN_LEARNED.some((e) => e.n === n)) return sawItems && spotShown(n);
      if (!sawItems || !scanKnowsName(n)) return false;
      // Mythic Gear = the box + the Gear tab's orange pieces: only with the Gear tab read too.
      if (n === "Mythic Gear" && mgParts.gear === null) return false;
      const tab = scanItemTab(n), k = scanTabOrder(tab).indexOf(n);
      return (rng[tab] || []).some((r) => k > r.min && k < r.max);
    };
    const tabsRead = [rng.res && "scan_tab_res", rng.other && "scan_tab_other", sawSpeed && "scan_tab_speed", mgParts.gear !== null && "scan_tab_gear", lab.seen && "scan_tab_lab", isl.life && "scan_tab_isl", isl.store && "scan_tab_islstore", isl.acc && "scan_isl_acc"].filter(Boolean).map((k) => t(k));
    // Island Storehouse: spare copies of each Mythic building read (Islands "In Storehouse").
    // Storehouse Accessory tab: each lighthouse's level (Islands page's Lighthouse plan).
    const lightHtml = !islLight.size ? "" : `<div class="scan-lab-h">&#128680; ${esc(t("scan_isl_acc_h"))}</div>${[...islLight.entries()].map(([id, r]) => `<label class="scan-row unsure">
        <input type="checkbox" data-scanlighttick="${esc(id)}" checked />
        ${r.img ? `<img src="${esc(r.img)}" alt="" />` : `<span class="scan-img"></span>`}
        <span class="scan-name"><b>${esc(dataName(r.name))}</b><span class="meta">${esc(t("scan_isl_acc_now").replace("{n}", r.value))}${isl.light[id] && isl.light[id].now != null && Number(isl.light[id].now) !== r.value ? ` · ${esc(t("scan_isl_acc_was").replace("{n}", isl.light[id].now))}` : ""} · <em>${esc(t("scan_please_check"))}</em></span></span>
        <input type="text" inputmode="numeric" data-scanlight="${esc(id)}" value="${r.value}" />
      </label>`).join("")}`;
    const placedHtml = [...islPlaced.entries()].filter(([id]) => !islRes.has(id)).map(([, r]) => `<div class="scan-row">
        ${r.img ? `<img src="${esc(r.img)}" alt="" />` : `<span class="scan-img"></span>`}
        <span class="scan-name"><b>${esc(dataName(r.name))}</b><span class="meta">${esc(t("scan_isl_placed").replace("{n}", r.lv))}</span></span>
      </div>`).join("");
    const islHtml = !islRes.size && !placedHtml ? "" : `<div class="scan-lab-h">&#127965; ${esc(t("scan_isl_store_h"))}</div>${placedHtml}${[...islRes.entries()].map(([id, r]) => `<label class="scan-row${r.sure ? "" : " unsure"}">
        <input type="checkbox" data-scanisltick="${esc(id)}" checked />
        ${r.img ? `<img src="${esc(r.img)}" alt="" />` : `<span class="scan-img"></span>`}
        <span class="scan-name"><b>${esc(dataName(r.name))}</b><span class="meta">${esc(t("scan_isl_store_now").replace("{n}", (Math.floor(Number(isl.now[id]) || 0)).toLocaleString()))}${r.sure ? "" : ` · <em>${esc(t("scan_please_check"))}</em>`}</span></span>
        <input type="text" inputmode="numeric" data-scanisl="${esc(id)}" value="${r.value === null ? "" : r.value.toLocaleString("en-US")}" />
      </label>`).join("")}`;
    // Research Lab: this week's count from the game, with the plan beside it.
    const labSt = () => { const s = lab.saved || {}; return RFC_LAB_STATE || { top: s.top, attempts: s.attempts, budget: Number(s.budget) || 0, mode: s.mode === "budget" ? "budget" : "schedule", labOpen: s.labOpen, game: s.game, weekPick: s.weekPick }; };
    let labWk = null;
    if (lab.count !== null) { try { labWk = rfcLabWeek(labSt()); } catch (e) { labWk = null; } }
    const labHtml = lab.count === null ? "" : `<div class="scan-lab-h">&#128300; ${esc(t("scan_lab_title"))}</div>
      <div class="scan-lab">
        <label class="scan-row unsure">
          <input type="checkbox" data-scanlabtick checked />
          <img src="${esc(materialIconSrc("Refined FC") || "icons/item_icon_100082.png")}" alt="" />
          <span class="scan-name"><b>${esc(t("scan_lab_weekly"))}</b><span class="meta"><em>${esc(t("scan_please_check"))}</em>${labWk ? ` · ${esc(t("rl_wk_plan_today").replace("{n}", labWk.planSoFar.toLocaleString()))}` : ""}</span></span>
          <input type="text" inputmode="numeric" data-scanlab value="${lab.count}" />
        </label>
        <div class="meta scan-lab-note">${esc(t("scan_lab_note"))}</div>
      </div>`;
    const order = (n) => { const k = BP_GAME_ORDER.indexOf(n); return k !== -1 ? k : BP_GAME_ORDER.length + Math.max(0, BP_SPEEDUP_ORDER.indexOf(n)); };
    const zeroNames = Object.keys(bp).filter((n) => Number(bp[n]) > 0 && !seen.has(n) && !results.has(n) && readable(n)).sort((a, b) => order(a) - order(b));
    const zeroRows = zeroNames.map((n) => {
      const ic = known.has(n) ? bpIcon(known.get(n)) : ((more && more.canAdd(n)) || {}).icon || "";
      return `<label class="scan-row scan-zero">
        <input type="checkbox" data-scanzero="${esc(n)}" checked />
        ${ic ? `<img src="${esc(ic)}" alt="" />` : `<span class="scan-img"></span>`}
        <span class="scan-name"><b>${esc(/speedup/i.test(n) ? n.replace(/^Speedup/, "General Speedup") : !known.has(n) && more && more.canAdd(n) ? more.canAdd(n).label : materialDisplayName(n))}</b><span class="meta">${esc(t("scan_now").replace("{n}", (Number(bp[n]) || 0).toLocaleString()))}</span></span>
        <span class="scan-zero-to">&rarr; 0</span>
      </label>`;
    }).join("");
    // Tiles Scan didn't know (owner only): pick what each is (a Backpack item or
    // a hero's shards / widgets); Scan remembers it for everyone.
    const heroList = (more && more.heroes) || [];
    const labelFor = (n) => {
      if (/^isl:/.test(n)) { const b = ((isl.bld && isl.bld.list) || []).find((x) => `isl:${x.id}` === n); return b ? `${dataName(b.name)} — ${t("scan_tab_islstore")}` : n; }
      if (known.has(n)) return materialDisplayName(known.get(n).name);
      const m = / (Shards|Widgets)$/.exec(n), hero = n.replace(/ (Shards|Widgets)$/, "");
      return m ? `${dataName(hero)} — ${t(m[1] === "Shards" ? "backpack_hero_shards" : "scan_learn_widgets")}` : n;
    };
    const learnModes = ["shards", "widgets", "items"];
    const islCells = (u) => u.mode === "islitems"
      ? BP_ISLAND_ITEMS.filter((n) => known.has(n)).map((n) => [n, bpIcon(known.get(n)), materialDisplayName(itemShortName(n))])
      : ((isl.bld && isl.bld.cats) || []).flatMap((c) => [[null, null, dataName(c)]].concat(isl.bld.list.filter((b) => b.category === c).map((b) => [`isl:${b.id}`, b.image_url || "", dataName(b.name)])));
    const learnPicker = (u, i) => {
      const r = u.mode === "widgets" ? "Legendary" : u.all ? null : u.rarity;
      const modes = u.isl ? ["buildings", "islitems"] : learnModes;
      const cells = u.isl ? islCells(u) : u.mode === "items"
        ? [...known.values()].filter((it) => !/speedup/i.test(it.name) && scanItemTab(it.name) === u.tab && !SCAN_SUMMARY_ROWS.some(([, n]) => n === it.name)).map((it) => [it.name, bpIcon(it), materialDisplayName(itemShortName(it.name))])
        : heroList.filter((h) => !r || h.rarity === r).sort((a, b) => (Number(b.generation) || 0) - (Number(a.generation) || 0) || String(a.name).localeCompare(String(b.name)))
          .map((h) => [`${h.name} ${u.mode === "widgets" ? "Widgets" : "Shards"}`, h.image_url || "", dataName(h.name)]);
      return `<div class="scan-lpick">
        ${modes.length > 1 ? `<div class="scan-lchips">${modes.map((m) => `<button type="button" class="scan-lchip${u.mode === m ? " on" : ""}" data-lmode="${i}|${m}">${esc(t("scan_learn_" + m))}</button>`).join("")}</div>` : ""}
        <div class="scan-lgrid">${cells.map(([n, ic, lab]) => n === null ? `<div class="scan-lgh">${esc(lab)}</div>` : `<button type="button" class="scan-lg${u.pick === n ? " on" : ""}" data-lpick="${i}|${esc(n)}" title="${esc(lab)}">${ic ? `<img src="${esc(ic)}" alt="" loading="lazy" />` : `<i>${esc(String(lab).charAt(0))}</i>`}<span>${esc(lab)}</span></button>`).join("") || `<div class="meta">—</div>`}</div>
        ${u.mode === "shards" && u.rarity && !u.all ? `<button type="button" class="linklike" data-lall="${i}" style="font-size:11.5px;">${esc(t("scan_learn_all"))}</button>` : ""}
      </div>`;
    };
    const learnHtml = (open) => !unknownList.length ? "" : `<details class="scan-learn"${open ? " open" : ""}><summary><b>${esc(t("scan_learn_title").replace("{n}", unknownList.length))}</b></summary>
      <div class="meta" style="margin:4px 0 6px; font-size:12px;">${esc(t("scan_learn_hint"))}</div>
      ${unknownList.some((u) => !u.pick && !u.skip) ? `<div style="text-align:end;"><button type="button" class="linklike" data-lskipall style="font-size:12px;">${esc(t("scan_learn_skipall"))}</button></div>` : ""}
      ${unknownList.map((u, i) => `<div class="scan-row scan-lrow${u.skip ? " skipped" : ""}">
        <img src="${esc(u.img)}" alt="" class="scan-ltile" />
        <span class="scan-name"><b>${esc(u.skip ? t("scan_learn_skipped") : u.pick ? labelFor(u.pick) : t("scan_learn_unknown"))}</b>${u.pick && u.amount === undefined ? `<span class="meta">${esc(t("scan_learn_reading"))}</span>` : ""}</span>
        ${u.pick && u.amount !== undefined ? `<input type="text" inputmode="numeric" data-lamt="${i}" value="${u.amount == null ? "" : Number(u.amount).toLocaleString("en-US")}" />` : ""}
        ${u.skip ? `<button type="button" class="btn ghost small" data-lskip="${i}">${esc(t("scan_learn_undo"))}</button>`
          : `<button type="button" class="btn ghost small" data-lopen="${i}">${u.pick ? "&#9998;" : esc(t("scan_learn_choose"))}</button>${u.pick ? "" : `<button type="button" class="btn ghost small" data-lskip="${i}" title="${esc(t("scan_learn_skip"))}">${esc(t("scan_learn_skip_short"))}</button>`}`}
      </div>${u.open && !u.skip ? learnPicker(u, i) : ""}`).join("")}</details>`;
    // Purple hero gear for XP read from the Gear tab.
    const gxRows = gearLow ? [
      ...gearOrangeOf(gearLow).rows.sort((a, b) => b.enh - a.enh || b.lv - a.lv).map((r) => ({ key: r.key, lab: `+${r.enh} Lv.${r.lv}`, colour: "Orange", n: r.n, each: r.xp, es: r.es })),
      ...gearXpOf(gearLow).rows.sort((a, b) => b.lvl - a.lvl).map((r) => ({ key: r.key, lab: `+${r.lvl}`, colour: r.colour, n: r.n, each: r.each })),
    ] : [];
    // An orange line's totals: "×2 pieces · 2,300 XP · 60 Essence Stones".
    const goLine = (n, xp, es) => t(n === 1 ? "go_line1" : "go_line").replace("{n}", n.toLocaleString()).replace("{xp}", (n * xp).toLocaleString()).replace("{es}", (n * es).toLocaleString());
    const gxSum = gxRows.reduce((a, r) => ({ n: a.n + r.n, xp: a.xp + r.n * r.each, es: a.es + r.n * (r.es || 0) }), { n: 0, xp: 0, es: 0 });
    const gearHtml = gearLow === null ? "" : `<div class="scan-row unsure" style="display:block;">
      <label style="display:flex; align-items:center; gap:8px;"><input type="checkbox" data-scangxtick checked /><b>${esc(t("gx_title"))}</b><em class="meta" style="font-size:11.5px;">${esc(t("scan_please_check"))}</em></label>
      <div class="meta" style="font-size:11.5px; margin:2px 0 4px;">${esc(t("scan_gx_hint"))}</div>
      ${gxRows.map((r) => `<div class="gx-line${r.colour === "Orange" ? " go" : ""}"><span class="gx-lv">${esc(r.lab)}</span>${r.colour === "Orange"
        ? `<span class="go-sc"><b data-gotot="${esc(r.key)}" data-goxp="${r.each}" data-goes="${r.es || 0}">${esc(goLine(r.n, r.each, r.es || 0))}</b><small class="meta">${esc(t("gx_Orange"))} · ${esc(t("go_each").replace("{xp}", r.each.toLocaleString()).replace("{es}", (r.es || 0).toLocaleString()))}</small></span>`
        : `<span class="meta" style="font-size:12px;">${esc(t("gx_" + r.colour))} · ${esc(t("gx_each").replace("{n}", r.each.toLocaleString()))}</span>`}
        <input type="text" inputmode="numeric" data-scangx="${esc(r.key)}" value="${r.n}" style="margin-inline-start:auto;" /></div>`).join("") || `<div class="meta" style="font-size:12px;">0</div>`}
      ${gearLowUnread ? `<div class="meta" style="font-size:11.5px; margin-top:4px;">&#9888; ${esc(t("scan_gx_unread").replace("{n}", gearLowUnread))}</div>` : ""}
      <div class="gx-sum" style="margin-top:6px;">&rarr; <b>${esc(gxSum.es ? t("go_tot").replace("{xp}", gxSum.xp.toLocaleString()).replace("{es}", gxSum.es.toLocaleString()) : t("gx_xp").replace("{n}", gxSum.xp.toLocaleString()))}</b> (${esc(t("gx_pieces").replace("{n}", gxSum.n.toLocaleString()))})</div>
    </div>`;
    const info = [unsure ? t("scan_flagged").replace("{n}", unsure) : "", ...notes, unknownTiles > unknownList.length ? t("scan_unknown_tiles").replace("{n}", unknownTiles - unknownList.length) : "", skipped.size ? t("scan_skipped").replace("{list}", [...skipped].join(", ")) : ""].filter(Boolean);
    modal.innerHTML = `<div class="modal-box" style="max-width:520px; max-height:86vh; overflow-y:auto;">
      <h2 style="margin:0 0 4px; font-size:16px;">${esc(t("scan_check_title"))}</h2>
      <p class="desc" style="margin:0 0 8px;">${esc(names.length || labHtml || islHtml || lightHtml ? t("scan_check_desc") : t("scan_nothing"))}</p>
      ${info.map((x) => `<div class="meta" style="font-size:12px; margin-bottom:4px;">&#9888; ${esc(x)}</div>`).join("")}
      ${isl.elsewhere ? `<div class="meta scan-islgo" style="font-size:12px; margin-bottom:6px;">&#127965; ${esc(t("scan_isl_elsewhere"))} <button type="button" class="linklike" data-scangoisl>${esc(t("scan_isl_open"))}</button></div>` : ""}
      ${labHtml}
      ${labHtml && rows ? `<div class="scan-lab-h">${esc(t("scan_lab_items"))}</div>` : ""}
      <div style="margin-top:6px;">${rows}</div>
      ${islHtml}
      ${lightHtml}
      ${gearHtml}
      ${tabsRead.length ? `<div class="meta scan-tabs">${esc(t("scan_tabs_read").replace("{list}", tabsRead.join(" · ")))}</div>` : ""}
      ${zeroRows ? `<div class="scan-zero-head"><b>${esc(t("scan_zero_title"))}</b><div class="meta">${esc(t("scan_zero_hint"))}</div></div>${zeroRows}` : ""}
      <div id="scanLearn">${learnHtml(false)}</div>
      <div style="display:flex; gap:8px; justify-content:flex-end; flex-wrap:wrap; margin-top:12px;">
        <button class="btn ghost" type="button" data-scanclose>${esc(t("cancel"))}</button>
        <button class="btn ghost" type="button" data-scanpick>${esc(t("scan_add_more"))}</button>
        ${names.length || zeroRows || unknownList.length || gearLow || labHtml || islHtml || lightHtml ? `<button class="btn" type="button" data-scansave>${esc(t("save"))}</button>` : ""}
      </div></div>`;
    modal.querySelector("[data-scanclose]").onclick = close;
    modal.querySelector("[data-scanpick]").onclick = picker;
    const goIsl = modal.querySelector("[data-scangoisl]");
    if (goIsl) goIsl.onclick = () => { close(); goToTab("islandgallery"); };
    const learnBox = modal.querySelector("#scanLearn");
    const redrawLearn = () => { const d = learnBox.querySelector("details"); learnBox.innerHTML = learnHtml(!d || d.open); };
    learnBox.onclick = async (ev) => {
      const o = ev.target.closest("[data-lopen]"), md = ev.target.closest("[data-lmode]"), al = ev.target.closest("[data-lall]"), pk = ev.target.closest("[data-lpick]");
      const sk = ev.target.closest("[data-lskip]");
      if (sk) { const u = unknownList[Number(sk.dataset.lskip)]; u.skip = !u.skip; u.open = false; redrawLearn(); return; }
      if (ev.target.closest("[data-lskipall]")) { unknownList.forEach((u) => { if (!u.pick) { u.skip = true; u.open = false; } }); redrawLearn(); return; }
      if (o) { const u = unknownList[Number(o.dataset.lopen)]; u.open = !u.open; if (!u.mode) u.mode = u.isl ? "buildings" : u.rarity ? "shards" : "items"; redrawLearn(); return; }
      if (md) { const [i, m] = md.dataset.lmode.split("|"); unknownList[Number(i)].mode = m; redrawLearn(); return; }
      if (al) { unknownList[Number(al.dataset.lall)].all = true; redrawLearn(); return; }
      if (!pk) return;
      const k = pk.dataset.lpick.indexOf("|"), u = unknownList[Number(pk.dataset.lpick.slice(0, k))];
      u.pick = pk.dataset.lpick.slice(k + 1); u.open = false;
      redrawLearn();
      if (u.amount === undefined) {
        try { u.amount = (await scanTileAmount(await scanWorker(), u.td)).value; } catch (e) { u.amount = null; }
        if (live() && modal.contains(learnBox)) redrawLearn();
      }
    };
    learnBox.addEventListener("change", (ev) => {
      const a = ev.target.closest("[data-lamt]");
      if (a) { const v = a.value.replace(/\D/g, ""); unknownList[Number(a.dataset.lamt)].amount = v ? Number(v) : null; }
    });
    const labIn = modal.querySelector("[data-scanlab]");
    if (labIn) labIn.addEventListener("change", () => { const v = labIn.value.replace(/\D/g, ""); if (v) lab.count = Number(v); });
    // Keep typed fixes if more screenshots are added.
    modal.querySelectorAll("[data-scanisl]").forEach((el) => el.addEventListener("change", () => {
      const r = islRes.get(el.dataset.scanisl), v = el.value.replace(/\D/g, "");
      r.value = v ? Number(v) : null; r.sure = true;
    }));
    modal.querySelectorAll("[data-scanval]").forEach((el) => el.addEventListener("change", () => {
      const r = results.get(el.dataset.scanval), v = el.value.replace(/\D/g, "");
      r.value = v ? Number(v) : null; r.sure = true;
    }));
    modal.querySelectorAll("[data-scangx]").forEach((el) => el.addEventListener("input", () => {
      const b = modal.querySelector(`[data-gotot="${window.CSS.escape(el.dataset.scangx)}"]`);
      if (b) b.textContent = goLine(Number(el.value.replace(/\D/g, "")) || 0, Number(b.dataset.goxp), Number(b.dataset.goes));
    }));
    const save = modal.querySelector("[data-scansave]");
    if (save) save.onclick = () => {
      const added = [];
      modal.querySelectorAll("[data-scantick]").forEach((tick) => {
        if (!tick.checked) return;
        const n = tick.dataset.scantick, v = modal.querySelector(`[data-scanval="${window.CSS.escape(n)}"]`).value.replace(/\D/g, "");
        if (v === "") return;
        if (Number(v)) bp[n] = Number(v); else delete bp[n];
        if (addable.has(n) && Number(v)) added.push(n);
      });
      // Hero gear for XP read from the Gear tab replaces what was saved.
      const gxTick = modal.querySelector("[data-scangxtick]");
      if (gxTick && gxTick.checked) {
        Object.keys(bp).forEach((k) => { if (GEAR_XP_RE.test(k) || GEAR_ORANGE_RE.test(k)) delete bp[k]; });
        modal.querySelectorAll("[data-scangx]").forEach((el) => { const v = Number(el.value.replace(/\D/g, "")) || 0; if (v > 0) bp[el.dataset.scangx] = v; });
      }
      // Not seen in the screenshots and left ticked: opened or used, now 0.
      modal.querySelectorAll("[data-scanzero]").forEach((tick) => { if (tick.checked) delete bp[tick.dataset.scanzero]; });
      // Taught tiles: their amounts, and Scan remembers their pictures.
      // Island Storehouse copies (ticked rows, then taught buildings) replace those buildings' "In Storehouse".
      const islSet = {};
      modal.querySelectorAll("[data-scanisltick]").forEach((tick) => {
        if (!tick.checked) return;
        const v = modal.querySelector(`[data-scanisl="${window.CSS.escape(tick.dataset.scanisltick)}"]`).value.replace(/\D/g, "");
        if (v !== "") islSet[tick.dataset.scanisltick] = Number(v);
      });
      const taught = unknownList.filter((u) => u.pick && !u.skip);
      const bldOf = (u) => (/^isl:/.test(u.pick) ? ((isl.bld && isl.bld.list) || []).find((b) => `isl:${b.id}` === u.pick) : null);
      taught.forEach((u) => {
        const b = bldOf(u);
        if (b) { if (u.amount != null && !u.placed) islSet[String(b.id)] = Number(u.amount); return; }
        if (Number(u.amount) > 0) { bp[u.pick] = Number(u.amount); if (!known.has(u.pick) && !added.includes(u.pick)) added.push(u.pick); }
      });
      const skippedTiles = unknownList.filter((u) => u.skip);
      const lesson = (u) => { const b = bldOf(u); return b ? { n: b.name, kind: "island", id: b.id, f: scanFeatToB64(u.feat), tab: "island" } : u.isl ? { n: u.pick, kind: "island", f: scanFeatToB64(u.feat), tab: "island" } : { n: u.pick, f: scanFeatToB64(u.feat), tab: u.tab, after: u.after, gap: u.gap }; };
      if (taught.length || skippedTiles.length) scanLearnedSave(taught.map(lesson)
        .concat(skippedTiles.map((u) => (u.isl ? { n: SCAN_SKIP, kind: "island", f: scanFeatToB64(u.feat), tab: "island" } : { n: SCAN_SKIP, f: scanFeatToB64(u.feat), tab: u.tab })))).catch((err) => toast(err.message || "Couldn't save", true));
      const lightSet = {};
      modal.querySelectorAll("[data-scanlighttick]").forEach((tick) => {
        const v = modal.querySelector(`[data-scanlight="${window.CSS.escape(tick.dataset.scanlighttick)}"]`).value.replace(/\D/g, "");
        if (tick.checked && v !== "") lightSet[tick.dataset.scanlighttick] = Number(v);
      });
      if (Object.keys(islSet).length || Object.keys(lightSet).length) scanIslStoreSave(islSet, lightSet);
      saveCalcState("backpack", bp);
      // Research Lab: only the game's weekly count, for this week (same key as the Lab page).
      const labTick = modal.querySelector("[data-scanlabtick]"), labV = labIn ? labIn.value.replace(/\D/g, "") : "";
      const labSave = !!(labTick && labTick.checked && labV !== "");
      if (labSave) {
        const game = { wk: rfcLabWeek(labSt()).wkKey, count: Number(labV), on: packDayKey(packStartOfToday()) };
        if (RFC_LAB_STATE) { RFC_LAB_STATE.game = game; saveCalcState("rfc_lab", RFC_LAB_STATE); }
        else { lab.saved = Object.assign({}, lab.saved || {}, { game }); saveCalcState("rfc_lab", lab.saved); if (RFC_LAB_RATE_ST) RFC_LAB_RATE_ST.game = game; }
      }
      budgetInvalidate(); // planner pages read these amounts
      close();
      if (added.length) more.added(added); else done();
      // The Backpack's Research Lab row shows the new count.
      if (labSave && document.getElementById("bpScan")) render();
    };
  };
  showStart();
}

// ---- Packs: read the game's shop screenshots (step 159) ----
// Each orange price button is one pack (or one price step of it); its item tiles
// sit to the button's left (pack lists) or above it (a pack's own screen), its
// title is the biggest text above them. Read on the phone, never uploaded.
function scanPackImg(src) {
  const s = Math.min(1, 1300 / src.width), w = Math.round(src.width * s), h = Math.round(src.height * s);
  const c = scanCanvas(w, h), g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(src, 0, 0, w, h);
  return { c, w, h, d: g.getImageData(0, 0, w, h).data };
}
// The orange price buttons: [{ x, y, w, h }].
function scanPackButtons(im) {
  const { w, h, d } = im, mask = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2];
    mask[i] = r > 215 && g > 140 && g < 215 && b < 110 && r - b > 130 ? 1 : 0;
  }
  return scanBlobs(mask, w, h).filter((b) => b.w > w * 0.15 && b.w < w * 0.45 && b.h > w * 0.035 && b.h < w * 0.11 && b.w > b.h * 2 && b.n > b.w * b.h * 0.35)
    .map((b) => ({ x: b.x, y: b.y, w: b.w, h: b.h })).sort((a, b) => a.y - b.y);
}
// Centres of the runs of a score at or above thr.
function scanPackRuns(sc, thr) {
  const out = [];
  for (let i = 0; i < sc.length;) {
    if (sc[i] >= thr) { let j = i; while (j < sc.length && sc[j] >= thr) j++; out.push((i + j - 1) >> 1); i = j; } else i++;
  }
  return out;
}
// Item tiles in a part of the screenshot: same-size squares with a clear edge
// on all four sides (found from the edges, whatever the panel's colour).
function scanPackTiles(im, x0, y0, x1, y1, thr) {
  x0 = Math.max(0, Math.round(x0)); y0 = Math.max(0, Math.round(y0)); x1 = Math.min(im.w, Math.round(x1)); y1 = Math.min(im.h, Math.round(y1));
  const w = x1 - x0, h = y1 - y0, W = im.w, d = im.d;
  if (w < 20 || h < 20) return [];
  const ey = new Uint8Array(w * h), ex = new Uint8Array(w * h);
  const px = (x, y, k) => d[((y0 + y) * W + x0 + x) * 4 + k];
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    let sy = 0, sx = 0;
    for (let k = 0; k < 3; k++) { sy += Math.abs(px(x, y + 1, k) - px(x, y - 1, k)); sx += Math.abs(px(x + 1, y, k) - px(x - 1, y, k)); }
    ey[y * w + x] = sy > 90 ? 1 : 0; ex[y * w + x] = sx > 90 ? 1 : 0;
  }
  const dil = (m) => { const o = new Uint8Array(w * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (m[y * w + x]) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const yy = y + dy, xx = x + dx; if (yy >= 0 && yy < h && xx >= 0 && xx < w) o[yy * w + xx] = 1; } return o; };
  const eyd = dil(ey), exd = dil(ex);
  const rs = new Array(h).fill(0);
  for (let y = 0; y < h; y++) { let n = 0; for (let x = 0; x < w; x++) n += ey[y * w + x]; rs[y] = n; }
  const tops = scanPackRuns(rs, Math.max(20, w * 0.06, Math.max(...rs) * 0.4));
  const meanRow = (m, y, a, b) => { let n = 0; for (let x = a; x < b; x++) n += m[y * w + x]; return b > a ? n / (b - a) : 0; };
  const meanCol = (m, x, a, b) => { let n = 0; for (let y = a; y < b; y++) n += m[y * w + x]; return b > a ? n / (b - a) : 0; };
  const cands = [];
  for (const a of tops) for (const b of tops) {
    const T = b - a;
    if (T < W * 0.06 || T > W * 0.14) continue;
    const cs = new Array(w).fill(0);
    for (let y = a + Math.round(T * 0.2); y < b - Math.round(T * 0.2); y++) for (let x = 0; x < w; x++) cs[x] += ex[y * w + x];
    const cols = scanPackRuns(cs, T * 0.3);
    for (const c of cols) for (const e of cols) {
      const ww = e - c;
      if (Math.abs(ww - T) > T * 0.1) continue;
      const m = Math.round(T * 0.2), g = Math.round(T * 0.12);
      const top = meanRow(eyd, a, c + m, e - m), bot = meanRow(eyd, b, c + m, e - m), lf = meanCol(exd, c, a + m, b - m), rt = meanCol(exd, e, a + m, b - m);
      const outs = [];
      for (const yy of [a, b]) { if (c - g - 3 > 0) outs.push(meanRow(ey, yy, Math.max(0, c - g - 3), c - 3)); if (e + g + 3 < w) outs.push(meanRow(ey, yy, e + 3, e + g + 3)); }
      const out = outs.length ? Math.max(...outs) : 0;
      const sc = Math.min(top, bot, lf, rt) - Math.max(0, out - 0.3);
      if (sc > thr) cands.push({ s: sc + (top + bot + lf + rt) / 4, x: x0 + c, y: y0 + a, w: ww, h: T });
    }
  }
  cands.sort((p, q) => q.s - p.s);
  const out = [];
  cands.forEach((c) => { if (!out.some((o) => !(c.x + c.w <= o.x || o.x + o.w <= c.x || c.y + c.h <= o.y || o.y + o.h <= c.y))) out.push(c); });
  if (!out.length) return out;
  const med = out.map((o) => o.w).sort((p, q) => p - q)[out.length >> 1];
  return out.filter((o) => Math.abs(o.w - med) < med * 0.15).sort((p, q) => (Math.abs(p.y - q.y) < med / 2 ? p.x - q.x : p.y - q.y));
}
// White game text (titles, numbers, prices) as black on white: lines with boxes.
async function scanPackText(worker, im) {
  const W = 900, s = W / im.w, H = Math.round(im.h * s), c = scanCanvas(W, H), g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(im.c, 0, 0, W, H);
  const id = g.getImageData(0, 0, W, H), d = id.data;
  for (let i = 0; i < d.length; i += 4) { const v = Math.min(d[i], d[i + 1], d[i + 2]) > 205 ? 0 : 255; d[i] = d[i + 1] = d[i + 2] = v; }
  g.putImageData(id, 0, 0);
  await worker.setParameters({ tessedit_pageseg_mode: "11", tessedit_char_whitelist: "" });
  const r = await worker.recognize(c, {}, { blocks: true });
  const lines = [];
  ((r.data && r.data.blocks) || []).forEach((b) => (b.paragraphs || []).forEach((p) => (p.lines || []).forEach((l) => {
    const txt = String(l.text || "").trim();
    if (txt) lines.push({ t: txt, conf: l.confidence || 0, x0: l.bbox.x0 / s, y0: l.bbox.y0 / s, x1: l.bbox.x1 / s, y1: l.bbox.y1 / s });
  })));
  return lines;
}
// The price on a button: { code, n, text } (code "" when no letters were read).
async function scanPackPrice(worker, im, b) {
  const pad = Math.round(b.h * 0.08), sx = b.x + pad, sy = b.y + pad, sw = b.w - pad * 2, sh = b.h - pad * 2;
  const k = 64 / sh, c = scanCanvas(Math.round(sw * k) + 32, 96), g = c.getContext("2d", { willReadFrequently: true });
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(im.c, sx, sy, sw, sh, 16, 16, Math.round(sw * k), 64);
  const id = g.getImageData(0, 0, c.width, c.height), d = id.data;
  for (let i = 0; i < d.length; i += 4) { const v = Math.min(d[i], d[i + 1], d[i + 2]) > 200 ? 0 : 255; d[i] = d[i + 1] = d[i + 2] = v; }
  g.putImageData(id, 0, 0);
  const r = await scanRead(worker, c, { tessedit_pageseg_mode: "7", tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZ$€£¥₩0123456789., " });
  return scanPackParsePrice(r.text);
}
function scanPackParsePrice(text) {
  const s0 = String(text || "").replace(/\s+/g, " ").trim();
  // letters the reader gives for digits inside / right after a number ("17.9Y" = 17.99)
  const DIG = { O: "0", o: "0", Q: "0", D: "0", I: "1", l: "1", "|": "1", S: "5", B: "8", Y: "9", g: "9", Z: "2" };
  let s = s0;
  for (let k = 0; k < 3; k++) s = s.replace(/([\d.,])([OoQDIl|SBYgZ])/g, (_, a, b) => a + DIG[b]);
  // "QART7.99": a "1" read as T / I / L right after the currency code (= QAR 17.99)
  let alt = null;
  const cm = /\b([A-Z]{3})([TIL|])\s?(?=\d)/.exec(s), rates = typeof currencyRates === "function" ? currencyRates() : {};
  if (cm && (rates[cm[1]] > 0 || cm[1] === "USD")) { alt = s.replace(cm[0], cm[1] + " "); s = s.replace(cm[0], cm[1] + " 1"); }
  const fixed = s !== s0;
  const m = /([A-Z]{2,4}|US\$|\$|€|£|¥|₩)?\s*(\d[\d.,]*)/.exec(s);
  if (!m) return null;
  let num = m[2].replace(/[.,]+$/, "");
  // a separator with other than 2 digits after it ("17.9"): not a clean read
  const lastSep = Math.max(num.lastIndexOf("."), num.lastIndexOf(","));
  const odd = lastSep >= 0 && num.length - lastSep - 1 !== 2 && num.length - lastSep - 1 !== 3;
  const last = Math.max(num.lastIndexOf("."), num.lastIndexOf(","));
  if (last >= 0 && num.length - last - 1 === 2) num = num.slice(0, last).replace(/[.,]/g, "") + "." + num.slice(last + 1);
  // "36.9": the last 9 of a game price lost (prices end in .99)
  else if (last >= 0 && num.length - last - 1 === 1) num = num.slice(0, last).replace(/[.,]/g, "") + "." + num.slice(last + 1) + "9";
  else num = num.replace(/[.,]/g, "");
  const n = Number(num);
  if (!(n > 0)) return null;
  const code = (m[1] || "").replace("US$", "USD").replace("$", "USD").replace("€", "EUR").replace("£", "GBP");
  const out = { code, n, text: s0, sure: !fixed && !odd };
  if (alt) { const a2 = scanPackParsePrice(alt); if (a2) out.alt = { ...a2, sure: false }; }
  // "QAR 17": the ".99" lost (game prices end in .99)
  if (!out.alt && lastSep < 0 && Number.isInteger(n) && n < 1000) { out.alt = { code, n: n + 0.99, text: s0, sure: false }; out.sure = false; }
  return out;
}
// A shop tile's amount (built-in shop tiles): the white digits in its bottom-right corner,
// cut from the screenshot itself (not the 140 px copy), or null.
async function scanPackTileNum(worker, im, t) {
  // two cuts (the digits sit right at the tile's edge, a little past the box found)
  for (const [a0, aw, thr] of [[0.3, 0.85, 200], [0.35, 0.8, 190]]) {
    const sx = t.x + t.w * a0, sy = t.y + t.w * 0.66, sw = Math.min(t.w * aw, im.w - sx), sh = t.w * 0.32;
    const k = 64 / sh, c = scanCanvas(Math.round(sw * k) + 32, 96), g = c.getContext("2d", { willReadFrequently: true });
    g.fillStyle = "#000"; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(im.c, sx, sy, sw, sh, 16, 16, Math.round(sw * k), 64);
    const id = g.getImageData(0, 0, c.width, c.height), d = id.data;
    for (let i = 0; i < d.length; i += 4) { const v = Math.min(d[i], d[i + 1], d[i + 2]) > thr ? 0 : 255; d[i] = d[i + 1] = d[i + 2] = v; }
    g.putImageData(id, 0, 0);
    const r = await scanRead(worker, c, { tessedit_pageseg_mode: "7", tessedit_char_whitelist: "0123456789," });
    const n = String(r.text || "").replace(/[^\d]/g, "");
    if (/^\d{1,5}$/.test(n) && Number(n) > 0) return Number(n);
  }
  return null;
}
// The text of a tile's size label on top ("10K", "100", "1h", "5m"), or "".
async function scanPackTopLabel(worker, td) {
  const x0 = 18, y0 = 0, w = 104, h = 34, k = 3, pad = 12, c = scanCanvas(w * k + pad * 2, h * k + pad * 2), g = c.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.fillStyle = "#000";
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = ((y0 + y) * 140 + x0 + x) * 4;
    if (td[i] > 215 && td[i + 1] > 215 && td[i + 2] > 205) g.fillRect(pad + x * k, pad + y * k, k, k);
  }
  const r = await scanRead(worker, c, { tessedit_pageseg_mode: "7", tessedit_char_whitelist: "0123456789KMkmh" });
  return String(r.text || "").replace(/\s/g, "");
}
// Shop tiles Scan knows built in (owner, 3 Dec 2026; learned from the owner's Daily Deals
// screenshot, shop tiles have orange / purple backgrounds): the blue chest = Mythic General
// Hero Lucky Box, the red cube = Fire Crystal, the purple "?" badge = Mystery Points. The
// number printed on them is the amount (not a size label); a chest with no number = 1.
const SCAN_PACK_TILES = [
  { n: "Mythic General Hero Lucky Box", f: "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" },
  { n: "Mythic General Hero Lucky Box", f: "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" },
  { n: "Mythic General Hero Lucky Box", f: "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" },
  { n: "Fire Crystal", f: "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" },
  { n: "Fire Crystal", f: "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" },
  { n: "Fire Crystal", f: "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" },
  { n: "Mystery Points", f: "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" },
  { n: "Mystery Points", f: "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" }
];
let SCAN_PACK_TILES_G = null;
const scanPackTilesG = () => SCAN_PACK_TILES_G || (SCAN_PACK_TILES_G = SCAN_PACK_TILES.map((e) => ({ ...e, g: scanB64ToFeat(e.f), tab: "pack", builtin: true })).filter((e) => e.g.length === SCAN_FEAT_W * SCAN_FEAT_H * 3));
const scanPackBuiltinName = (n) => scanPackTilesG().some((e) => e.n === n);
// scanMatchItem without the Backpack's "Skip" lessons (a tile skipped in the
// Backpack can still be a pack's item).
function scanPackMatchItem(feat, refs) {
  const keep = SCAN_LEARNED;
  SCAN_LEARNED = keep.filter((e) => e.n !== SCAN_SKIP).concat(scanPackTilesG());
  try { return scanMatchItem(feat, refs); } finally { SCAN_LEARNED = keep; }
}
// One screenshot: the packs it shows, each { box, price, title, bag, gems, tiles }.
async function scanPackShot(worker, src, refs) {
  const im = scanPackImg(src), W = im.w;
  const btns = scanPackButtons(im);
  if (!btns.length) return { packs: [], w: im.w, h: im.h };
  const lines = await scanPackText(worker, im);
  const packs = [];
  let prev = 0;
  for (const b of btns) {
    const list = b.x > W * 0.55;
    let tiles = list ? scanPackTiles(im, W * 0.1, b.y - W * 0.06, b.x, b.y + b.h + W * 0.06, 0.55) : scanPackTiles(im, W * 0.03, Math.max(prev, b.y - W * 0.5), W * 0.97, b.y - 5, 0.55);
    if (!tiles.length) tiles = list ? scanPackTiles(im, W * 0.1, b.y - W * 0.06, b.x, b.y + b.h + W * 0.06, 0.4) : scanPackTiles(im, W * 0.03, Math.max(prev, b.y - W * 0.5), W * 0.97, b.y - 5, 0.4);
    else {
      // a weaker tile in the same row (Daily Deals' last Mystery Points tile): same size, same row, not overlapping
      const more = list ? scanPackTiles(im, W * 0.1, b.y - W * 0.06, b.x, b.y + b.h + W * 0.06, 0.3) : scanPackTiles(im, W * 0.03, Math.max(prev, b.y - W * 0.5), W * 0.97, b.y - 5, 0.3);
      const med = tiles.map((t) => t.w).sort((p, q) => p - q)[tiles.length >> 1];
      more.forEach((c) => {
        if (Math.abs(c.w - med) > med * 0.15 || !tiles.some((t) => Math.abs(t.y - c.y) < med * 0.12)) return;
        if (tiles.some((o) => !(c.x + c.w <= o.x || o.x + o.w <= c.x || c.y + c.h <= o.y || o.y + o.h <= c.y))) return;
        tiles.push(c);
      });
      tiles.sort((p, q) => (Math.abs(p.y - q.y) < med / 2 ? p.x - q.x : p.y - q.y));
    }
    // a tile cut by the screen's edge isn't read
    tiles = tiles.filter((t) => t.x > 4 && t.x + t.w < W - 4);
    const top = prev, bot = b.y + b.h, tTop = tiles.length ? Math.min(...tiles.map((t) => t.y)) : b.y;
    const inBox = (l, r) => (l.x0 + l.x1) / 2 > r.x && (l.x0 + l.x1) / 2 < r.x + r.w && (l.y0 + l.y1) / 2 > r.y && (l.y0 + l.y1) / 2 < r.y + r.h;
    const reg = lines.filter((l) => l.y0 >= top - 2 && l.y1 <= bot + 4 && !tiles.some((t) => inBox(l, t)) && !inBox(l, b));
    const above = reg.filter((l) => l.y1 <= tTop + 2);
    const words = (l) => (l.t.match(/[A-Za-z]{2,}/g) || []);
    const titled = above.filter((l) => words(l).join("").length >= 5).sort((p, q) => (q.y1 - q.y0) - (p.y1 - p.y0));
    // Gems: a number like "2,500" outside the tiles and the button's gem bubble.
    let gems = null;
    above.concat(reg.filter((l) => l.y0 > tTop)).forEach((l) => {
      if (l.y1 < im.h * 0.08) return; // the game's top bar (your own gems)
      if (l.x0 > b.x - W * 0.02 && l.y1 < b.y + 4 && l.y0 > b.y - W * 0.09) return; // the bubble on the button
      const m = /(^|[^\d])(\d{1,3}(?:,\d{3})+)(?![\d])/.exec(l.t);
      if (m && !/:/.test(l.t)) { const n = Number(m[2].replace(/,/g, "")); if (n >= 100 && (gems == null || (l.y1 - l.y0) > gems.h)) gems = { n, h: l.y1 - l.y0 }; }
    });
    const price = await scanPackPrice(worker, im, b);
    const inBtn = lines.filter((l) => inBox(l, b)).map((l) => scanPackParsePrice(l.t)).filter(Boolean);
    const prices = [price].concat(inBtn).filter(Boolean);
    prices.slice().forEach((q) => { if (q.alt) prices.push(q.alt); });
    const tl = scanCanvas(140, 140), tg = tl.getContext("2d", { willReadFrequently: true });
    const read = [];
    for (const t of tiles) {
      tg.clearRect(0, 0, 140, 140);
      tg.drawImage(im.c, t.x, t.y, t.w, t.w, 0, 0, 140, 140);
      const td = tg.getImageData(0, 0, 140, 140).data;
      const feat = scanTileFeature(td), m = scanPackMatchItem(feat, refs);
      // a size label on top ("10K", "100", "1h"): from the page's text first, else read here
      const onTop = lines.filter((l) => { const cx = (l.x0 + l.x1) / 2, cy = (l.y0 + l.y1) / 2; return cx > t.x && cx < t.x + t.w && cy > t.y - 4 && cy < t.y + t.w * 0.33; }).map((l) => l.t.replace(/\s/g, "")).join("");
      const lt = /^\d+(\.\d)?[KkMm]?$|^\d+(m|h)$/.test(onTop) ? onTop : "";
      const bi = m.dist <= 20 && scanPackBuiltinName(m.name);
      const top = !bi && (!!lt || scanTopLabel(td)), lab = top ? lt || await scanPackTopLabel(worker, td) : "";
      const amt = await scanTileAmount(worker, td);
      if (bi) {
        // built-in shop tiles: the small white number at the bottom right, read at the screenshot's own size
        const v = await scanPackTileNum(worker, im, t);
        if (v != null && v !== amt.value) { amt.value = v; amt.sure = false; }
        if (amt.value == null && /Lucky Box/.test(m.name)) { amt.value = 1; amt.sure = false; }
      }
      const sm = scanCanvas(72, 72); sm.getContext("2d").drawImage(tl, 0, 0, 72, 72);
      read.push({ name: m.name, dist: m.dist, next: m.next, top, label: lab, value: amt.value, sure: amt.sure, feat, img: sm.toDataURL("image/jpeg", 0.8), box: t });
    }
    packs.push({ box: b, price: prices[0] || null, prices, title: titled.length ? titled[0].t : "", titleH: titled.length ? titled[0].y1 - titled[0].y0 : 0, bag: above.map((l) => l.t).join(" "), gems: gems ? gems.n : null, tiles: read });
    prev = bot;
  }
  return { packs, w: im.w, h: im.h };
}

// ---- Packs: which site pack a read pack is ----
const SCAN_PK_STOP = new Set(["pack", "packs", "the", "and", "for", "with", "your", "from", "this", "that", "per", "one"]);
function scanPkTokens(s) {
  return String(s || "").toLowerCase().replace(/['’`]/g, "").split(/[^a-z]+/).filter((w) => w.length >= 3 && !SCAN_PK_STOP.has(w)).map((w) => (w.length > 4 && w.endsWith("s") ? w.slice(0, -1) : w));
}
function scanPkLev(a, b) {
  const m = a.length, n = b.length, dp = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) { let pr = dp[0]; dp[0] = i; for (let j = 1; j <= n; j++) { const t = dp[j]; dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, pr + (a[i - 1] === b[j - 1] ? 0 : 1)); pr = t; } }
  return dp[n];
}
const scanPkHas = (bag, tok) => bag.some((w) => w === tok || (tok.length >= 5 && w.length >= 4 && 1 - scanPkLev(w, tok) / Math.max(w.length, tok.length) >= 0.75));
// A read item's column in a table (or -1).
function scanPkColOf(tb, name, used) {
  const eff = packEffectiveCols(tb), nm = packResourceByName(name) || name;
  for (const [ci, v] of Object.entries(eff)) { if ((v === name || v === nm) && !(used && used.has(Number(ci)))) return Number(ci); }
  return -1;
}
const scanPkNum = (v) => { const n = parseFloat(String(v == null ? "" : v).replace(/[^0-9.-]/g, "")); return Number.isFinite(n) ? n : 0; };
// A USD (or other) price in the store currency read on the button.
function scanPkLocal(p, from, code) {
  const f = from || "USD";
  if (code === f) return p;
  if (f === "USD") { const own = myStorePrice(p, code); if (own !== null) return own; const slot = currencySlotPrice(p, code); if (slot !== null) return slot; }
  const r = currencyRates();
  return r[f] > 0 && r[code] > 0 ? (p / r[f]) * r[code] : null;
}
// Rows of a table whose price is the read price (shop currency).
function scanPkPriceRows(tb, prices) {
  const lk = packLinkFor(tb.id), pc = lk.priceCol || 0, out = [];
  (tb.rows || []).forEach((r, ri) => {
    const p = scanPkNum((r.cells || [])[pc]);
    if (!(p > 0)) return;
    const locs = [packConvert(p, lk.currency).n];
    prices.forEach((q) => { const v = q.code ? scanPkLocal(p, lk.currency, q.code) : null; if (v != null) locs.push(v); });
    const near = (q) => locs.some((v) => Math.abs(q.n - v) < 0.02) || Math.abs(q.n - p) < 0.02;
    const pre = (q) => { const qd = String(q.n).replace(".", ""); return qd.length >= 3 && locs.some((v) => Number(v).toFixed(2).replace(".", "").startsWith(qd)); };
    const hit = prices.some(near) ? 2 : prices.some(pre) ? 1 : 0;
    if (hit) out.push({ ri, hit });
  });
  return out;
}
const scanPkKnown = (x) => x.dist <= 20 && x.name !== SCAN_SKIP && !(/ Shards$/.test(x.name) && x.dist > 11);
// Best site pack for a read pack: { tb, ri, score, rows } or null.
function scanPackFind(p, tables) {
  const bag = scanPkTokens(p.bag + " " + p.title), tt = scanPkTokens(p.title);
  const items = p.tiles.filter(scanPkKnown).map((x) => x.name);
  let best = null;
  tables.forEach((tb) => {
    const tok = scanPkTokens(tb.title), head = scanPkTokens(String(tb.title).split(":")[0]);
    if (!tok.length) return;
    let rec = tok.filter((w) => scanPkHas(bag, w)).length / tok.length;
    const recT = tok.filter((w) => scanPkHas(tt, w)).length / tok.length;
    const prec = tt.length ? tt.filter((w) => scanPkHas(tok, w)).length / tt.length : 0;
    // "Daily Deals" for "Daily Deals: Hero Shards": the part before ":" said whole
    if (head.length >= 2 && head.length < tok.length && head.every((w) => scanPkHas(tt, w)) && prec >= 0.99) rec = Math.max(rec, 0.75);
    if (rec < 0.75 || (recT < 0.5 && rec < 0.99) || prec < 0.67) return;
    const rows = scanPkPriceRows(tb, p.prices || []);
    const itf = items.length ? items.filter((n) => scanPkColOf(tb, n) >= 0).length / items.length : 0;
    const score = rec + 0.6 * prec + (rows.length ? (rows.some((r) => r.hit === 2) ? 0.5 : 0.25) : 0) + 0.4 * itf;
    if (!best || score > best.score) best = { tb, score, rec, prec, itf, rows };
  });
  if (!best || best.score < 1.1) return null;
  // the step: a row with the read price; several → the one whose amounts match best
  let ri = best.rows.length ? best.rows.filter((r) => r.hit === Math.max(...best.rows.map((x) => x.hit)))[0].ri : null;
  if (best.rows.length > 1) {
    let bs = -1;
    best.rows.forEach((r) => {
      const cells = best.tb.rows[r.ri].cells || [];
      const sc = p.tiles.filter(scanPkKnown).filter((x) => { const ci = scanPkColOf(best.tb, x.name); return ci >= 0 && scanPkNum(cells[ci]) === x.value; }).length + r.hit;
      if (sc > bs) { bs = sc; ri = r.ri; }
    });
  }
  return { tb: best.tb, ri, score: best.score };
}

// ---- Packs: the Scan window (step 159) ----
// opts: { tables (the Packs page's), onlyId (scan one pack from its window),
// save(list) visitors' amounts, fill(id, ri, cells) the owner's edit mode,
// create(draft) a new pack in My packs }.
function openPackScanMain(opts) {
  const tables = (opts.tables || []).filter((tb) => !packLinkFor(tb.id).template);
  let modal = document.getElementById("pkScanModal");
  if (!modal) { modal = document.createElement("div"); modal.id = "pkScanModal"; modal.className = "modal-overlay pks-ov"; document.body.appendChild(modal); }
  modal.style.display = "flex";
  const run = {};
  modal._scanRun = run;
  const live = () => modal._scanRun === run && modal.style.display !== "none";
  const close = () => { modal._scanRun = null; modal.style.display = "none"; modal.innerHTML = ""; };
  modal.onclick = (ev) => { if (ev.target === modal && !modal.querySelector("[data-pksbusy]")) close(); };
  const only = opts.onlyId != null ? tables.find((tb) => String(tb.id) === String(opts.onlyId)) : null;
  let shots = []; // { url, state: "wait" | "done" | "fail" }
  let items = []; // the packs read (joined)
  let later = true; // "Work out the other steps from this one"
  // the results window = design S1 (owner, 3 Dec 2026): filter, Match fold, shown step per pack
  let filt = "all", matchOpen = false;
  const shownStep = new Map(); // pack table -> index into items of the step shown
  const pic = (name) => pkIconHtml(name) || `<i class="pkd-cn">${esc(materialDisplayName(name) || name)}</i>`;
  const tbName = (tb) => packDisplayName(tb, purShortName ? purShortName(tb.title) : tb.title) || tb.title;
  // the amount now (with this person's own changes) and the site's own
  const cellOf = (tb, ri, ci) => scanPkNum(((tb.rows[ri] || {}).cells || [])[ci]);
  const siteOf = (tb, ri, ci) => { const rows = tb._orig || tb.rows; return scanPkNum(((rows[ri] || {}).cells || [])[ci]); };
  const priceTxt = (p) => (p ? `${p.code ? p.code + " " : ""}${Number(p.n).toFixed(2)}` : t("pks_price_unread"));
  const exHtml = `<button type="button" class="scan-ex" data-pksex aria-label="${esc(t("scan_example"))}"><img src="icons/scan-ex-pack.jpg" alt="" loading="lazy" /><span>&#128269;</span></button>`;
  const stepsHtml = (pick) => `
      <div class="scan-step"><b>1</b><div><div>${esc(t(only ? "pks_s1_one" : "pks_s1"))}</div><div class="meta">${esc(t(only ? "pks_s1_one_hint" : "pks_s1_hint"))}</div></div>${exHtml}</div>
      <div class="scan-step"><b>2</b><div><div>${esc(t("pks_s2"))}</div><div class="meta">${esc(t("pks_s2_hint"))}</div></div></div>
      <div class="scan-step"><b>3</b><div><div>${esc(t("pks_s3"))}</div><div class="meta">${esc(t("pks_s3_hint"))}</div></div></div>
      ${pick ? `<button class="btn pks-pick" type="button" data-pkspick>${esc(t("pks_pick"))}</button>` : ""}`;
  const head = `<h2 style="margin:0 0 4px; font-size:16px;">&#128247; ${esc(only ? t("pks_title_one") : t("pks_title"))}</h2><p class="desc" style="margin:0 0 6px;">${esc(t("pks_intro"))}</p>${only ? `<div class="pks-one">${esc(tbName(only))}</div>` : ""}`;
  const wireEx = () => modal.querySelectorAll("[data-pksex]").forEach((b) => b.onclick = () => {
    const view = document.createElement("div");
    view.className = "scan-ex-view";
    view.innerHTML = `<img src="icons/scan-ex-pack.jpg" alt="" /><div class="meta">${esc(t("pks_ex_close"))}</div>`;
    view.onclick = (ev) => { ev.stopPropagation(); view.remove(); };
    modal.appendChild(view);
  });
  const picker = () => {
    const input = document.createElement("input");
    input.type = "file"; input.accept = "image/*"; input.multiple = true;
    input.onchange = () => { if (input.files.length) readAll([...input.files]); };
    input.click();
  };
  const showStart = () => {
    modal.innerHTML = `<div class="modal-box pks-box">${head}${stepsHtml(true)}
      <div class="pks-btns"><button class="btn ghost" type="button" data-scanclose>${esc(t("cancel"))}</button></div></div>`;
    modal.querySelector("[data-scanclose]").onclick = close;
    modal.querySelector("[data-pkspick]").onclick = picker;
    wireEx();
  };
  const drawReading = (msg) => {
    if (!live()) return;
    const done = shots.filter((s) => s.state !== "wait").length;
    modal.innerHTML = `<div class="modal-box pks-box" data-pksbusy>${head}${stepsHtml(false)}
      <div class="pks-thumbs">${shots.map((s, i) => `<span class="pks-th">${s.url ? `<img src="${esc(s.url)}" alt="" />` : ""}${s.state === "done" ? '<i class="pks-thok">&#10003;</i>' : s.state === "fail" ? '<i class="pks-thok bad">!</i>' : '<i class="pks-thsp"></i>'}<b>${i + 1}</b></span>`).join("")}</div>
      <div class="meta pks-rd">${esc(msg || t("pks_reading").replace("{a}", Math.min(done + 1, shots.length)).replace("{b}", shots.length))}</div><div class="pks-bar"><i style="width:${shots.length ? Math.round((done / shots.length) * 100) : 0}%"></i></div>
      <div class="pks-btns"><button class="btn ghost" type="button" data-scanclose>${esc(t("cancel"))}</button></div></div>`;
    modal.querySelector("[data-scanclose]").onclick = close;
    wireEx();
  };
  const readAll = async (files) => {
    shots = files.map(() => ({ url: "", state: "wait" }));
    await Promise.all(files.map(async (f, i) => { try { const bm = await createImageBitmap(f), w = 120, h = Math.round((bm.height * w) / bm.width), c = scanCanvas(w, h); c.getContext("2d").drawImage(bm, 0, 0, w, h); shots[i].url = c.toDataURL("image/jpeg", 0.7); } catch (e) { /* no thumbnail */ } }));
    drawReading(t("scan_loading"));
    let worker, refs;
    try {
      SCAN_PROGRESS = (m) => { const el = live() && modal.querySelector(".pks-rd"); if (el && m && m.status) el.textContent = `${t("scan_loading")} ${m.progress ? Math.round(m.progress * 100) + "%" : ""}`; };
      await scanLearnedLoad().catch(() => {});
      [worker, refs] = await Promise.all([scanWorker(), scanItemData()]);
    } catch (e) {
      SCAN_PROGRESS = null;
      if (!live()) return;
      modal.innerHTML = `<div class="modal-box pks-box"><p>${esc(t("scan_failed_load"))}</p><div class="pks-btns"><button class="btn" type="button" data-scanclose>${esc(t("close_button"))}</button></div></div>`;
      modal.querySelector("[data-scanclose]").onclick = close;
      return;
    }
    SCAN_PROGRESS = null;
    const reads = [];
    for (let i = 0; i < files.length; i++) {
      if (!live()) return;
      drawReading();
      try {
        const src = await createImageBitmap(files[i]);
        const r = await scanPackShot(worker, src, refs);
        reads.push({ shot: i, packs: r.packs });
        shots[i].state = "done";
      } catch (e) { shots[i].state = "fail"; reads.push({ shot: i, packs: [] }); }
    }
    if (!live()) return;
    build(reads);
    showCheck();
  };
  // A read tile on a site pack: its column and the site's amount there.
  const mapTile = (it, x, used) => {
    x.ci = -1; x.site = null;
    if (!it.tb || x.skip) return;
    let name = x.pick || (scanPkKnown(x) ? x.name : null);
    if (!name && /^\d+(m|h)$/i.test(x.label || "")) name = `Speedup ${x.label.toLowerCase()}`;
    if (!name) return;
    let ci = scanPkColOf(it.tb, name, used);
    if (ci < 0 && /^Speedup /.test(name)) { const sz = name.slice(8), eff = packEffectiveCols(it.tb); const c = Object.keys(eff).map(Number).filter((k) => !used.has(k) && new RegExp(`Speedup ${sz}$`, "i").test(eff[k])); if (c.length === 1) ci = c[0]; }
    if (ci < 0) return;
    used.add(ci);
    x.ci = ci; x.nm = packEffectiveCols(it.tb)[ci];
    if (it.ri != null) { x.site = cellOf(it.tb, it.ri, ci); x.orig = siteOf(it.tb, it.ri, ci); }
  };
  const remap = (it) => {
    const used = new Set();
    it.tiles.forEach((x) => mapTile(it, x, used));
    it.gemCi = -1;
    if (it.tb && it.gems != null) { const eff = packEffectiveCols(it.tb); const g = Object.keys(eff).map(Number).find((k) => eff[k] === "Gems"); if (g != null) { it.gemCi = g; it.gemSite = it.ri != null ? cellOf(it.tb, it.ri, g) : null; } }
  };
  const setPack = (it, tb) => {
    it.tb = tb; it.notFound = !tb; it.wrong = false;
    if (tb) { const rows = scanPkPriceRows(tb, it.prices || []); it.ri = rows.length ? rows.sort((a, b) => b.hit - a.hit)[0].ri : (tb.rows || []).findIndex((r) => scanPkNum((r.cells || [])[packLinkFor(tb.id).priceCol || 0]) > 0); if (it.ri < 0) it.ri = 0; it.priceOk = rows.length > 0; }
    remap(it);
  };
  const looksPack = (s) => /\b(pack|card|chest|set|trove|special|forging|blessing|supply|bundle|deal)/i.test(s || "");
  const build = (reads) => {
    items = [];
    // one pack (from its window): the read pack that is it, else the only one read
    if (only) {
      const all = reads.flatMap((r) => r.packs.map((p) => ({ shot: r.shot, p })));
      const hit = all.filter((x) => scanPackFind(x.p, [only]));
      const use = hit.length ? hit : all.slice(0, 1);
      reads = use.map((x) => ({ shot: x.shot, packs: [x.p] }));
    }
    reads.forEach(({ shot, packs }) => {
      let prevTb = null;
      packs.forEach((p) => {
        let found = only ? { tb: only, ri: null } : scanPackFind(p, tables);
        // a step of the pack above it (Daily Deals' rows, a chest's grades)
        if (!found && prevTb && scanPkPriceRows(prevTb, p.prices || []).length && !(p.title && looksPack(p.title) && scanPkTokens(p.title).length >= 2 && !scanPkTokens(prevTb.title).some((w) => scanPkHas(scanPkTokens(p.title), w)))) found = { tb: prevTb };
        if (!found && !(p.title && looksPack(p.title) && p.tiles.length)) return; // not a pack (tabs, a card cut off)
        const clean = (p.title || "").replace(/[^A-Za-z0-9'’ :&-]+/g, " ").replace(/\s+/g, " ").replace(/^[^A-Za-z]+/, "").trim(), cut = /^(.*?\b(?:pack|card|set|chest|trove|special|forging|blessing|bundle|deals?))\b/i.exec(clean);
        const it = { shots: [shot], title: cut ? cut[1] : clean, prices: p.prices || [], price: p.price, gems: p.gems, tiles: p.tiles.map((x) => ({ ...x })) };
        setPack(it, found ? found.tb : null);
        if (found && found.ri != null && found.tb === it.tb) { it.ri = found.ri; remap(it); }
        if (found) prevTb = found.tb;
        // the same pack and step in another screenshot (item row scrolled): joined
        const same = it.tb && items.find((o) => o.tb === it.tb && o.ri === it.ri);
        if (same) {
          it.tiles.forEach((x) => { if (!same.tiles.some((y) => (y.pick || y.name) === (x.pick || x.name) && scanPkKnown(y) && scanPkKnown(x))) same.tiles.push(x); });
          if (!same.shots.includes(shot)) same.shots.push(shot);
          if (same.gems == null) same.gems = it.gems;
          if (!same.priceOk && it.priceOk) { same.price = it.price; same.prices = it.prices; same.priceOk = true; }
          remap(same);
          return;
        }
        items.push(it);
      });
    });
    if (only && !items.length) { const it = { shots: [], title: only.title, prices: [], tiles: [], gems: null }; setPack(it, only); items.push(it); }
  };
  // the amounts this read would save: { "ri,ci": v } per table
  // Each scanned step keeps its read value; with "Work out the other steps" on, every
  // other step (earlier too) comes from the nearest scanned step of that table with
  // the site's own ratio between them. Gems keep the site's amounts.
  const scannedOf = (tb) => {
    const vals = {};
    items.forEach((o) => {
      if (o.tb !== tb || o.skip || o.ri == null) return;
      o.tiles.forEach((x) => { if (x.ci >= 0 && x.ci !== o.gemCi && x.value != null && x.value >= 0) (vals[o.ri] = vals[o.ri] || {})[x.ci] = x.value; });
    });
    return vals;
  };
  // "Your offer" packs (step 162): the price read is the one this player's game offers.
  const offerPicks = () => items.forEach((it) => { if (it.tb && !it.skip && it.priceOk && it.ri != null && typeof packIsOneOffer === "function" && packIsOneOffer(it.tb.id)) packOfferSet(it.tb.id, it.ri); });
  const changesOf = (it) => {
    const out = {};
    if (!it.tb || it.skip || it.ri == null) return out;
    const vals = later ? scannedOf(it.tb) : null;
    const put = (ci, v, scale) => {
      if (ci < 0 || v == null || !(v >= 0)) return;
      const site = cellOf(it.tb, it.ri, ci);
      if (v !== site) out[`${it.ri},${ci}`] = v;
      if (!scale || !later || !(site > 0)) return;
      it.tb.rows.forEach((r, k) => {
        if (k === it.ri || (vals[k] && vals[k][ci] != null)) return; // scanned steps keep their own value
        const sk = scanPkNum((r.cells || [])[ci]);
        if (!(sk > 0)) return;
        // the nearest scanned step with this item (a tie goes to the earlier one)
        let near = null;
        Object.keys(vals).map(Number).forEach((q) => { if (vals[q][ci] == null || !(cellOf(it.tb, q, ci) > 0)) return; if (near == null || Math.abs(q - k) < Math.abs(near - k) || (Math.abs(q - k) === Math.abs(near - k) && q < near)) near = q; });
        if (near !== it.ri) return;
        const nv = Math.round((v * sk) / site);
        if (nv !== sk) out[`${k},${ci}`] = nv;
      });
    };
    it.tiles.forEach((x) => { if (x.ci >= 0) put(x.ci, x.value, x.ci !== it.gemCi); });
    if (it.gemCi >= 0) put(it.gemCi, it.gems, false);
    return out;
  };
  // small table of every step of a card's pack (only when other steps are worked out)
  const stepsTable = (it) => {
    if (!later || !it.tb || it.skip || it.ri == null) return "";
    const rows = it.tb.rows || [];
    if (rows.length < 2) return "";
    const own = items.filter((o) => o.tb === it.tb && !o.skip && o.ri != null);
    if (own[0] !== it) return ""; // one table per pack, under its first card
    const ch = {};
    own.forEach((o) => Object.assign(ch, changesOf(o)));
    const cols = [];
    own.forEach((o) => o.tiles.forEach((x) => { if (x.ci >= 0 && x.ci !== o.gemCi && !cols.some((c) => c.ci === x.ci)) cols.push({ ci: x.ci, nm: x.nm }); }));
    if (!cols.length) return "";
    const scanned = new Set(own.map((o) => o.ri));
    const lk = packLinkFor(it.tb.id), pc = lk.priceCol || 0;
    const cell = (k, ci) => { const site = cellOf(it.tb, k, ci), v = ch[`${k},${ci}`]; return v == null ? `<td>${site > 0 ? site.toLocaleString() : "&ndash;"}</td>` : `<td class="pks-st-c"><b>${v.toLocaleString()}</b>${site > 0 && !scanned.has(k) ? ` <s>${site.toLocaleString()}</s>` : ""}</td>`; };
    return `<div class="pks-st"><table><thead><tr><th>${esc(t("pks_st_step"))}</th>${cols.map((c) => `<th><span class="pks-st-ic">${pic(c.nm)}</span></th>`).join("")}</tr></thead><tbody>${rows.map((r, k) => { const p = scanPkNum((r.cells || [])[pc]); return `<tr${scanned.has(k) ? ' class="on"' : ""}><th>${esc(t("pkd_step").replace("{n}", k + 1))}<small>${p > 0 ? esc(packFmtMoney(packConvert(p, lk.currency).n, packLocalCode(lk.currency))) : ""}</small><i>${esc(t(scanned.has(k) ? "pks_st_scanned" : "pks_st_worked"))}</i></th>${cols.map((c) => cell(k, c.ci)).join("")}</tr>`; }).join("")}</tbody></table><div class="meta">${esc(t("pks_st_note"))}</div></div>`;
  };
  const rmBtn = (i) => `<button type="button" class="pks-rm" data-pksrm="${i}" aria-label="${esc(t("pks_remove"))}" title="${esc(t("pks_remove"))}">&#10005;</button>`;
  const unknowns = () => {
    const out = [];
    items.forEach((it, i) => { if (it.skip) return; it.tiles.forEach((x, k) => { if (x.ci < 0 && !x.skip && !x.resource && (x.pick || !scanPkKnown(x))) out.push([i, k]); }); });
    return out;
  };
  const showCheck = () => {
    if (!live()) return;
    // tiles with a size label on top ("10K", "100"): resource bundles, not asked about
    items.forEach((it) => it.tiles.forEach((x) => { if (!scanPkKnown(x) && !x.pick) x.resource = !!x.top && !/^\d+(m|h)$/i.test(x.label || ""); }));
    const unk = unknowns();
    const skipped = items.reduce((a, it) => a + it.tiles.filter((x) => x.resource).length, 0);
    const okItems = items.filter((it) => it.tb && !it.skip);
    const nf = items.map((it, i) => [it, i]).filter(([it]) => !it.tb && !it.skip);
    // one group per pack: its read steps; differ / match / nothing read
    const groups = [];
    okItems.forEach((it) => { let g = groups.find((x) => x.tb === it.tb); if (!g) { g = { tb: it.tb, sibs: [] }; groups.push(g); } g.sibs.push([it, items.indexOf(it)]); });
    groups.forEach((g) => {
      g.sibs.sort((a, b) => (a[0].ri ?? 0) - (b[0].ri ?? 0));
      g.ch = g.sibs.reduce((a, [o]) => a + Object.keys(changesOf(o)).length, 0);
      g.read = g.sibs.some(([o]) => o.tiles.some((x) => x.ci >= 0) || (o.gemCi >= 0 && o.gems != null));
      g.kind = g.ch ? "differ" : g.read ? "match" : "noread";
    });
    const nCh = okItems.filter((it) => Object.keys(changesOf(it)).length).length;
    const offerN = okItems.filter((it) => it.priceOk && packIsOneOffer(it.tb.id)).length;
    const cnt = (k) => groups.filter((g) => g.kind === k).length;
    const nDiff = cnt("differ"), nMatch = cnt("match"), nNo = cnt("noread"), nNew = nf.length;
    const nPacks = groups.length + nNew;
    const ladder = okItems.some((it) => (it.tb.rows || []).length > 1);
    const lk0 = (tb) => packLinkFor(tb.id);
    const box38 = (nm, v, cls, attr, site) => { const tm = pkSpeedTime(nm), ic = tm && pkItemIcon(nm) ? `<i class="pkl-tm">${esc(tm)}</i><img src="${esc(pkItemIcon(nm))}" alt="" loading="lazy" />` : pic(nm); return `<span class="pks1-bw"><button type="button" class="pkl-bx pks1-bx${cls}${tm ? " spd" : ""}" ${attr} title="${esc(materialDisplayName(nm) || nm)}">${ic}<b>${v == null ? "?" : esc(shortAmount(v))}</b></button>${site != null ? `<small>${esc(t("pks1_site").replace("{n}", site.toLocaleString()))}</small>` : ""}</span>`; };
    const stepPrice = (o) => { const lk = lk0(o.tb), rp = o.ri != null ? scanPkNum(((o.tb.rows[o.ri] || {}).cells || [])[lk.priceCol || 0]) : 0; return rp > 0 ? pkbBareTxt(packConvert(rp, lk.currency).n) : o.price ? Number(o.price.n).toFixed(2) : "—"; };
    const pkbBareTxt = (n) => (Math.round(n * 100) / 100).toFixed(2);
    const packCard = (g, same) => {
      const tb = g.tb, multi = g.sibs.length > 1;
      let si = shownStep.get(tb); if (si == null || !g.sibs.some(([, j]) => j === si)) si = (g.sibs.find(([o]) => Object.keys(changesOf(o)).length) || g.sibs[0])[1];
      const it = items[si], i0 = g.sibs[0][1];
      const firstKnown = g.sibs.map(([o]) => o.tiles.filter((x) => x.ci >= 0)).find((k) => k.length) || [];
      const eff0 = packEffectiveCols(tb), lead = firstKnown.length ? firstKnown[0].nm : (eff0[Object.keys(eff0).find((k) => eff0[k] !== "Gems")] || "");
      const nd = g.sibs.filter(([o]) => Object.keys(changesOf(o)).length).length;
      const sub = multi ? [t("pks1_n_prices").replace("{n}", g.sibs.length), nd ? t("pks1_n_differ").replace("{n}", nd) : ""].filter(Boolean).join(" · ") : [it.ri != null ? t("pkd_step").replace("{n}", it.ri + 1) : "", !it.prices.length ? t("pks_price_unread") : !it.priceOk ? t("pks_price_check") : stepPrice(it)].filter(Boolean).join(" · ");
      const chips = multi ? `<div class="pks1-chs">${g.sibs.map(([o, j]) => `<button type="button" class="pks1-ch${j === si ? " on" : ""}" data-pks1step="${j}">${esc(stepPrice(o))}${Object.keys(changesOf(o)).length ? '<i class="pks1-dot" aria-hidden="true"></i>' : ""}</button>`).join("")}</div>` : "";
      const bx = [];
      if (it.gemCi >= 0 && it.gems != null) { const d = it.gemSite != null && it.gems !== it.gemSite; bx.push(box38("Gems", it.gems, " gm" + (d ? " my" : ""), `data-pks1box="${si}|g"`, d ? it.gemSite : null)); }
      it.tiles.forEach((x, k) => { if (x.ci < 0 || x.skip) return; const d = x.orig != null && x.value !== x.orig; bx.push(box38(x.nm, x.value, (d ? " my" : "") + (x.sure === false ? " chk" : ""), `data-pks1box="${si}|${k}"`, d ? x.orig : null)); });
      const tags = [];
      if (it.shots.length > 1) tags.push(t("pks_joined").replace("{n}", it.shots.length));
      if (g.kind === "noread") tags.push(t("pks_found_no_items"));
      const edited = g.sibs.map(([o]) => o.edited).find(Boolean);
      return `<div class="pkl-card pks1-card${same || g.kind === "noread" ? " same" : ""}" data-pks1tb="${esc(String(tb.id))}">
        <div class="pkl-l"><div class="pkl-rt"><span class="pkl-pic">${lead ? pic(lead) : "&#127873;"}</span><div class="pkl-cm"><b>${esc(tbName(tb))}</b><small class="pks1-sub">${esc(sub)}${only ? "" : ` &middot; <button type="button" class="pks1-wr" data-pksfind="${i0}">${esc(t("pks_wrong"))} &#8250;</button>`}</small></div></div>
        ${chips}${bx.length ? `<div class="pkl-bxs pks1-bxs">${bx.join("")}</div>` : ""}
        ${tags.length ? `<div class="meta pks1-tg">${tags.map(esc).join(" &middot; ")}</div>` : ""}
        ${IS_OWNER ? `<button type="button" class="pks1-ed" data-pksedit="${i0}">&#9998; ${esc(t("pks_edit"))} &#8250;</button>` : ""}${edited ? ` <span class="pur-cmp pur-cmp-both">&#10003; ${esc(t(edited === "saved" ? "pks_saved_tag" : "pks_edited_tag"))}</span>` : ""}</div>
        <div class="pkl-r">${same ? `<span class="pks1-same">&#10003; ${esc(t("pks1_same"))}</span>` : `<button type="button" class="pks-rm pks1-x" data-pksrmall="${i0}" aria-label="${esc(t("pks_remove"))}" title="${esc(t("pks_remove"))}">&#10005;</button>`}<span class="pkl-pb pks1-pb"><b>${esc(stepPrice(it))}</b></span></div></div>`;
    };
    const needRows = [];
    if (filt === "all" || filt === "new") nf.forEach(([it, i]) => {
      const lead = (it.tiles.find((x) => scanPkKnown(x)) || {}).name;
      needRows.push(`<div class="pks1-need">${rmBtn(i).replace('class="pks-rm"', 'class="pks-rm pks1-nx"')}<span class="pkl-pic">${lead ? pic(lead) : "&#127873;"}</span><span class="pks1-nt"><b>${esc(it.title || "?")}</b><small>${esc(t("pks1_not_site"))} &middot; ${esc(t("pks_shot_n").replace("{n}", it.shots.map((x) => x + 1).join(", ")))}</small></span><span class="pks1-nb"><button type="button" class="cg-bpbtn pks1-pick" data-pksfind="${i}">${esc(t("pks1_pick"))} &#8250;</button><button type="button" class="cg-bpbtn pks-green" data-pksmake="${i}">+ ${esc(t("pks1_create"))}</button></span></div>`);
    });
    if (filt === "all") unk.forEach(([i, k]) => {
      const x = items[i].tiles[k];
      needRows.push(`<div class="pks1-need"><span class="pks1-uk"><img src="${esc(x.img)}" alt="" /><i>?</i></span><span class="pks1-nt"><b>${esc(x.pick ? materialDisplayName(x.pick) || x.pick : t("pks1_unknown"))}</b><small>${items[i].tb ? esc(t("pks1_in").replace("{name}", tbName(items[i].tb))) + " &middot; " : ""}&times;${x.value == null ? "?" : esc(String(x.value))}</small></span><span class="pks1-nb"><button type="button" class="cg-bpbtn pks-gold" data-pkswhat="${i}|${k}">${esc(t("pks_what"))}</button><button type="button" class="cg-bpbtn" data-pksrmt="${i}|${k}">${esc(t("pks_skip"))}</button></span></div>`);
    });
    const diffs = groups.filter((g) => g.kind === "differ"), matches = groups.filter((g) => g.kind === "match"), noreads = groups.filter((g) => g.kind === "noread");
    const pill = (cls, n, k) => (n ? `<span class="pks1-pl ${cls}">${esc(t(k).replace("{n}", n))}</span>` : "");
    const fb = (k, label, n) => `<button type="button" class="pks1-fb${filt === k ? " on" : ""}" data-pks1f="${k}" aria-pressed="${filt === k}">${esc(label)} ${n}</button>`;
    const sec = (cls, label, n, right) => `<div class="pks1-sh ${cls}"><span><i aria-hidden="true"></i>${esc(label)} &middot; ${n}</span>${right || ""}</div>`;
    let body = `<div class="pks1-sum"><div class="pks1-st"><div><b class="pks1-big">${esc(t(nPacks === 1 ? "pks1_1_pack" : "pks1_n_packs").replace("{n}", nPacks))}</b><small>${esc(t("pks1_read_from"))}</small></div><div class="pks1-pls">${pill("g", nDiff, "pks1_differ")}${pill("ok", nMatch, "pks1_match")}${pill("new", nNew, "pks1_new")}${pill("bad", unk.length, "pks1_unknown_n")}</div></div>
      <div class="pks1-fbs">${fb("all", t("pkl_all"), nPacks)}${fb("differ", t("pks1_f_differ"), nDiff)}${fb("match", t("pks1_f_match"), nMatch)}${fb("new", t("pks1_f_new"), nNew)}</div></div>`;
    if (needRows.length) body += sec("need", t("pks1_needs_you"), needRows.length) + needRows.join("");
    if ((filt === "all" || filt === "differ") && diffs.length) body += sec("diff", t("pks1_differs"), diffs.length) + diffs.map((g) => packCard(g, false)).join("");
    if (filt === "all" && noreads.length) body += sec("no", t("pks1_noread"), noreads.length) + noreads.map((g) => packCard(g, false)).join("");
    if (filt === "match" && matches.length) body += matches.map((g) => packCard(g, true)).join("");
    if (filt === "all" && matches.length) {
      body += `<div class="pks1-sh"><span>${esc(t("pks1_same_site"))}</span></div><button type="button" class="pks1-mf" data-pks1mf aria-expanded="${matchOpen}"><span class="pkl-stk">${matches.slice(0, 3).map((g) => { const e = packEffectiveCols(g.tb), n = Object.values(e).find((v) => v !== "Gems"); return `<span>${n ? pic(n) : "&#127873;"}</span>`; }).join("")}</span><span class="pks1-mt"><b>&#10003; ${esc(t(matches.length === 1 ? "pks1_1_match" : "pks1_n_match").replace("{n}", matches.length))}</b><small>${esc(matches.slice(0, 3).map((g) => tbName(g.tb)).join(" · "))}</small></span><span class="pks1-ms">${esc(t(matchOpen ? "g1_hide" : "pks1_show"))} ${matchOpen ? "&#9652;" : "&#9656;"}</span></button>`;
      if (matchOpen) body += matches.map((g) => packCard(g, true)).join("");
    }
    if (!nPacks) body += `<div class="meta">${esc(t("pks_none"))}</div>`;
    if (filt === "all" && skipped) body += `<div class="meta pks-skp">${esc(t("pks_skipped").replace("{n}", skipped))}</div>`;
    if (filt === "all" && ladder) body += `<label class="pks-later"><span><b>${esc(t("pks_later"))}</b><small>${esc(t("pks_later_d"))}</small></span><input type="checkbox" class="pkv-sw" data-pkslater ${later ? "checked" : ""} /></label>${okItems.filter((it) => (groups.find((g) => g.tb === it.tb) || {}).ch).map(stepsTable).join("")}`;
    body += `<div class="meta pks1-foot">${esc(t("pks1_legend"))}</div>`;
    const nSave = nCh;
    modal.innerHTML = `<div class="modal-box pks-box pks-chk pks1">
      <div class="pks1-h"><div><b>&#128247; ${esc(t("pks_check"))}</b><small>${esc(t("pks1_head_sub").replace("{s}", shots.length))}</small></div>${closeXHtml("data-scanclose", "pks1-hx")}</div>
      <div class="pks1-b">${body}</div>
      <div class="pks1-f"><button class="btn ghost" type="button" data-scanclose>${esc(t(IS_OWNER ? "close_button" : "cancel"))}</button>${IS_OWNER ? "" : `<button class="btn pks1-save" type="button" data-pkssave ${nSave || offerN ? "" : "disabled"}>${esc(nSave === 1 ? t("pks1_save1") : nSave ? t("pks1_save_n").replace("{n}", nSave) : t("pks_save"))}</button>`}</div></div>`;
    const box = modal.querySelector(".modal-box");
    modal.querySelectorAll("[data-scanclose]").forEach((b) => { b.onclick = close; });
    box.addEventListener("change", (e) => {
      if (e.target.matches("[data-pkslater]")) { later = e.target.checked; keepScroll(showCheck); }
    });
    box.addEventListener("click", (e) => {
      const fl = e.target.closest("[data-pks1f]");
      if (fl) { filt = fl.dataset.pks1f; keepScroll(showCheck); return; }
      if (e.target.closest("[data-pks1mf]")) { matchOpen = !matchOpen; keepScroll(showCheck); return; }
      const sp = e.target.closest("[data-pks1step]");
      if (sp) { const it = items[Number(sp.dataset.pks1step)]; shownStep.set(it.tb, Number(sp.dataset.pks1step)); keepScroll(showCheck); return; }
      const bx = e.target.closest("[data-pks1box]");
      if (bx) { const [j, k] = bx.dataset.pks1box.split("|"); amountSheet(Number(j), k); return; }
      const f = e.target.closest("[data-pksfind]");
      if (f) { pickPack(Number(f.dataset.pksfind)); return; }
      const sk = e.target.closest("[data-pksskip]");
      if (sk) { items[Number(sk.dataset.pksskip)].skip = true; keepScroll(showCheck); return; }
      const mk = e.target.closest("[data-pksmake]");
      if (mk) { makePack(Number(mk.dataset.pksmake)); return; }
      const w = e.target.closest("[data-pkswhat]");
      if (w) { const [i, k] = w.dataset.pkswhat.split("|").map(Number); whatIs(i, k); return; }
      const ed = e.target.closest("[data-pksedit]");
      if (ed) {
        // a step inside Scan: the check screen hides (kept), the pack window edits on top, then comes back here
        const it = items[Number(ed.dataset.pksedit)], cells = {}, sc = modal.querySelector(".pks1-b"), y = sc ? sc.scrollTop : 0;
        items.filter((o) => o.tb === it.tb && !o.skip).forEach((o) => Object.entries(changesOf(o)).forEach(([key, v]) => { cells[key] = v; }));
        modal.style.display = "none";
        offerPicks();
        const ok = opts.fill(String(it.tb.id), it.ri, cells, (kind) => {
          if (modal._scanRun !== run) return;
          it.edited = kind;
          modal.style.display = "flex";
          showCheck();
          const b2 = modal.querySelector(".pks1-b");
          if (b2) b2.scrollTop = y;
        });
        if (ok === false) modal.style.display = "flex";
        return;
      }
      const rm = e.target.closest("[data-pksrm]");
      if (rm) { items[Number(rm.dataset.pksrm)].skip = true; keepScroll(showCheck); return; }
      const rma = e.target.closest("[data-pksrmall]");
      if (rma) { const tb0 = items[Number(rma.dataset.pksrmall)].tb; items.forEach((o) => { if (o.tb === tb0) o.skip = true; }); keepScroll(showCheck); return; }
      const rmt = e.target.closest("[data-pksrmt]");
      if (rmt) { const [i, k] = rmt.dataset.pksrmt.split("|").map(Number); items[i].tiles[k].skip = true; keepScroll(showCheck); return; }
      if (e.target.closest("[data-pkssave]")) save();
    });
  };
  // A gold box tapped: its amount in a small sheet (number box, ↺ Use site N, Done).
  const amountSheet = (j, k) => {
    const it = items[j]; if (!it) return;
    const gem = k === "g", x = gem ? null : it.tiles[Number(k)];
    const nm = gem ? "Gems" : x.nm, val = gem ? it.gems : x.value, site = gem ? it.gemSite : x.orig;
    const s = sheet(`<div class="pks-sh-h pks1-ash"><span class="pkl-pic">${pic(nm)}</span><span class="pks1-nt"><b>${esc(materialDisplayName(nm) || nm)}</b><small>${esc(tbName(it.tb))}${it.ri != null ? " · " + esc(t("pkd_step").replace("{n}", it.ri + 1)) : ""}</small></span>${closeXHtml("data-pksx", "pks-x")}</div>
      <label class="pks1-ain"><input inputmode="numeric" class="keep-w" data-pks1amt value="${val == null ? "" : esc(String(val))}" aria-label="${esc(materialDisplayName(nm) || nm)}" /><small>${esc(t("pks1_your_game"))}</small></label>
      <div class="pks1-arow"><span>${site != null ? esc(t("pks1_site_has").replace("{n}", site.toLocaleString())) : ""}</span>${site != null ? `<button type="button" class="cg-bpbtn" data-pks1use>&#8634; ${esc(t("pks1_use_site").replace("{n}", site.toLocaleString()))}</button>` : ""}<button type="button" class="cg-bpbtn pks-green" data-pks1done>${esc(t("mpn_done"))}</button></div>`);
    const inp = s.querySelector("[data-pks1amt]");
    const put = (v) => { if (gem) it.gems = v == null ? 0 : v; else { x.value = v; x.sure = true; } };
    const done = (v) => { put(v); s.remove(); keepScroll(showCheck); };
    s.addEventListener("click", (e) => {
      if (e.target.closest("[data-pksx]")) { s.remove(); return; }
      if (e.target.closest("[data-pks1use]")) { done(site); return; }
      if (e.target.closest("[data-pks1done]")) { const d = inp.value.replace(/\D/g, ""); done(d === "" ? null : Number(d)); }
    });
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") { const d = inp.value.replace(/\D/g, ""); done(d === "" ? null : Number(d)); } });
    setTimeout(() => { try { inp.focus(); inp.select(); } catch (e) { /* */ } }, 50);
  };
  // a redraw while one runs (a box's change firing again as the old screen is replaced) is skipped
  let drawing = false;
  const keepScroll = (fn) => {
    if (drawing) return;
    drawing = true;
    try { const q = () => modal.querySelector(".pks1-b") || modal.querySelector(".modal-box"), b = q(), y = b ? b.scrollTop : 0; fn(); const b2 = q(); if (b2) b2.scrollTop = y; } finally { drawing = false; }
  };
  // A small sheet over the check screen.
  const sheet = (html) => {
    const s = document.createElement("div");
    s.className = "modal-overlay pks-sheetov";
    s.style.display = "flex";
    s.innerHTML = `<div class="modal-box pks-sheet">${html}</div>`;
    s.onclick = (ev) => { if (ev.target === s) s.remove(); };
    document.body.appendChild(s);
    return s;
  };
  const pickPack = (i) => {
    const it = items[i], tt = scanPkTokens(it.title);
    const score = (tb) => { const tok = scanPkTokens(tb.title); return tok.length ? tok.filter((w) => scanPkHas(tt, w)).length / tok.length + (scanPkPriceRows(tb, it.prices || []).length ? 0.3 : 0) : 0; };
    const best = tables.map((tb) => ({ tb, s: score(tb) })).filter((x) => x.s > 0.3).sort((a, b) => b.s - a.s).slice(0, 2);
    const row = (tb, b) => `<button type="button" class="pks-pr${b ? " best" : ""}" data-pkspp="${esc(String(tb.id))}"><span class="pks-pic">${(() => { const e = packEffectiveCols(tb), n = Object.values(e).find((v) => v !== "Gems"); return n ? pic(n) : "&#127873;"; })()}</span><span class="pks-t"><b>${esc(tbName(tb))}</b><small>${esc(packLinkFor(tb.id).group || "")}</small></span>${b ? `<em>${esc(t("pks_pick_one"))}</em>` : "<i>&#8250;</i>"}</button>`;
    const list = (q) => tables.filter((tb) => !q || tbName(tb).toLowerCase().includes(q.toLowerCase())).slice(0, 60).map((tb) => row(tb, false)).join("");
    const s = sheet(`<div class="pks-sh-h"><b>${esc(t("pks_pick_pack"))}</b>${closeXHtml("data-pksx", "pks-x")}</div>
      <div class="meta">${esc(t("pks_shot_n").replace("{n}", it.shots.map((x) => x + 1).join(", ")))} &middot; &ldquo;${esc(it.title || "?")}&rdquo;</div>
      <label class="pkb-search"><span aria-hidden="true">&#128269;</span><input type="search" data-pksq placeholder="${esc(t("pkb_search"))}" autocomplete="off" /></label>
      ${best.length ? `<div class="pks-lab">${esc(t("pks_best"))}</div>${best.map((x) => row(x.tb, true)).join("")}` : ""}
      <div class="pks-lab">${esc(t("pks_all"))}</div><div data-pksl>${list("")}</div>
      <button type="button" class="pks-new" data-pksnew>+ ${esc(t("pks_not_listed"))}<small>${esc(t("pks_not_listed_d"))}</small></button>
      <button class="btn ghost pks-cancel" type="button" data-pksx>${esc(t("cancel"))}</button>`);
    const q = s.querySelector("[data-pksq]");
    q.addEventListener("input", () => { s.querySelector("[data-pksl]").innerHTML = list(q.value.trim()); });
    s.addEventListener("click", (e) => {
      if (e.target.closest("[data-pksx]")) { s.remove(); return; }
      if (e.target.closest("[data-pksnew]")) { s.remove(); makePack(i); return; }
      const p = e.target.closest("[data-pkspp]");
      if (p) { const tb = tables.find((x) => String(x.id) === p.dataset.pkspp), old = it.tb; s.remove(); it.skip = false; if (old) items.forEach((o) => { if (o !== it && o.tb === old && !o.skip) setPack(o, tb); }); setPack(it, tb); keepScroll(showCheck); }
    });
  };
  const whatIs = (i, k) => {
    const it = items[i], x = it.tiles[k];
    const mine = it.tb ? [...new Set(Object.values(packEffectiveCols(it.tb)).filter((v) => v !== "Gems"))] : [];
    const all = packResourceChoices().filter((n) => !/^(Meat|Wood|Coal|Iron|Steel|Gems|Food|Meat\/Wood|Speedups \(minutes\))$/.test(n));
    let sel = x.pick || null;
    const grid = (q) => {
      const has = (n) => !q || (materialDisplayName(n) || n).toLowerCase().includes(q.toLowerCase());
      const one = (n) => `<button type="button" class="pks-it${sel === n ? " on" : ""}" data-pksit="${esc(n)}" title="${esc(materialDisplayName(n) || n)}">${pkTileIcHtml(n) || `<span class="pk-ti"><i class="pkd-cn">?</i></span>`}<small>${esc(pkTileName(n))}</small></button>`;
      return `${mine.filter(has).length ? `<div class="pks-lab">${esc(t("pks_kind_first"))}</div><div class="pks-grid">${mine.filter(has).map(one).join("")}</div>` : ""}<div class="pks-lab">${esc(t("pks_all_items"))}</div><div class="pks-grid">${all.filter((n) => !mine.includes(n) && has(n)).map(one).join("")}</div>`;
    };
    const s = sheet(`<div class="pks-sh-h"><b>${esc(t("pks_what_t"))}</b>${closeXHtml("data-pksx", "pks-x")}</div>
      <div class="pks-wt"><img src="${esc(x.img)}" alt="" /><span>${esc(t("pks_what_from").replace("{p}", it.tb ? tbName(it.tb) : it.title || "?"))}<small>${esc(t("pks_amount_read").replace("{n}", x.value == null ? "?" : x.value))}</small></span></div>
      <label class="pkb-search"><span aria-hidden="true">&#128269;</span><input type="search" data-pksq placeholder="${esc(t("pks_search_items"))}" autocomplete="off" /></label>
      <div data-pksg>${grid("")}</div>
      <div class="pks-btns"><button class="btn ghost" type="button" data-pksskipt>${esc(t("pks_skip_tile"))}</button></div>`);
    const q = s.querySelector("[data-pksq]");
    q.addEventListener("input", () => { s.querySelector("[data-pksg]").innerHTML = grid(q.value.trim()); });
    s.addEventListener("click", (e) => {
      if (e.target.closest("[data-pksx]")) { s.remove(); return; }
      const b = e.target.closest("[data-pksit]");
      if (b) sel = b.dataset.pksit;
      if (e.target.closest("[data-pksskipt]")) { x.skip = true; s.remove(); keepScroll(showCheck); return; }
      // picking an item uses it at once (owner, 3 Dec 2026: no scrolling down to a Use button)
      if (b && sel) {
        x.pick = sel; s.remove(); remap(it);
        // the owner teaches Scan this picture for everyone
        if (IS_OWNER) scanLearnedSave([{ n: sel, f: scanFeatToB64(x.feat), tab: "pack" }]).catch(() => {});
        keepScroll(showCheck);
      }
    });
  };
  const makePack = (i) => {
    const it = items[i];
    const list = [];
    it.tiles.forEach((x) => { const n = x.pick || (scanPkKnown(x) ? packResourceByName(x.name) || x.name : null); if (n && !x.skip && x.value > 0) list.push({ name: n, n: x.value }); });
    // a step inside Scan (owner, 3 Dec 2026): the check screen hides (kept); ✕ / Back on the
    // New pack window bring it back where it was
    const y = (modal.querySelector(".pks1-b") || {}).scrollTop || 0;
    modal.style.display = "none";
    const back = () => {
      if (modal._scanRun !== run) return;
      modal.style.display = "flex";
      showCheck();
      const b2 = modal.querySelector(".pks1-b");
      if (b2) b2.scrollTop = y;
    };
    opts.create({ back, sure: !!(it.price && it.price.sure !== false), title: it.title, price: it.price ? it.price.n : null, code: it.price ? it.price.code : "", items: list, gems: it.gems || 0, unknown: it.tiles.filter((x) => !scanPkKnown(x) && !x.pick && !x.resource && !x.skip).length });
  };
  const save = () => {
    offerPicks();
    const list = items.filter((it) => it.tb && !it.skip).map((it) => ({ id: String(it.tb.id), cells: changesOf(it) })).filter((x) => Object.keys(x.cells).length);
    const offN = items.filter((it) => it.tb && !it.skip && it.priceOk && packIsOneOffer(it.tb.id)).length;
    if (!list.length && !offN) return;
    close();
    opts.save(list);
  };
  showStart();
}
