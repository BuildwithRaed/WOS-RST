// WOS RST: the Backpack's Scan (reads game screenshots on the phone). Loaded by
// loadScanCode() in app.js the first time Scan is opened, after app.js, as a plain
// script: everything here can use app.js's functions and variables, and app.js
// reaches this file only through openBackpackScan() (the stub there calls
// openBackpackScanMain()). Keep it that way: anything another page uses belongs in
// app.js (SCAN_SIZE_COLORS, bpItemTab, SCAN_LEARNED, scanLearnedLoad …).
// Build id: checked by loadScanCode() (written by tools/stamp.js, don't edit).
window.SCAN_BUILD = "571fa515c8";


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
function scanTextMask(td, x0, y0, x1, y1, digits, keepCut) {
  const w = x1 - x0, h = y1 - y0, mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = ((y0 + y) * 140 + x0 + x) * 4, r = td[i], g = td[i + 1], b = td[i + 2];
    // Near-white: bright, not bluish (ice arrows) and not orange (tile colour).
    mask[y * w + x] = (r + g + b) / 3 > 175 && r >= b - 8 && g >= b - 15 && Math.max(r, g, b) - Math.min(r, g, b) < 55 ? 1 : 0;
  }
  let blobs = scanBlobs(mask, w, h, true).filter((b) => b.n > 2), cutDrop = false;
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
      // A light streak of the picture cut off at that line is not a digit: a piece that
      // starts on the cut and doesn't end on the digits' line, or that stands over a
      // digit below the cut ("50,481": the comma joined to the arrows, a bar beside the
      // "1", read as 501287). A digit the shield touched starts on the cut too, but ends
      // on the line and has no other digit under it.
      const cut = Math.max(0, top), free = blobs.filter((b) => b.y > cut), n0 = blobs.length;
      if (!keepCut) blobs = blobs.filter((b) => b.y > cut || (Math.abs(b.y + b.h - base) <= 2 && !free.some((d) => d.h >= 12 && d.x < b.x + b.w && d.x + d.w > b.x)));
      cutDrop = blobs.length < n0;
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
  c.cutDrop = cutDrop;
  // How many digits the number has (commas are shorter), to catch a digit the reader lost.
  if (digits) {
    // Digits stand on one line; a mark that ends higher (a badge's edge) is not a digit.
    const tall = Math.max(...blobs.map((b) => b.h)), foot = Math.max(...blobs.filter((b) => b.h >= tall * 0.6).map((b) => b.y + b.h));
    const shapes = blobs.filter((b) => b.h >= tall * 0.6 && b.y + b.h >= foot - 3).sort((a, b) => a.x - b.x);
    // Two digits that touch make one wide shape ("44" in "50,442"): it counts as the
    // digits that fit in it (digit width from the other shapes, else from the height).
    const plain = shapes.filter((b) => b.w >= b.h * 0.45 && b.w <= b.h).map((b) => b.w).sort((a, z) => a - z);
    const dw = plain.length ? plain[plain.length >> 1] : tall * 0.75;
    const units = shapes.map((b) => (b.w > dw * 1.6 ? Math.max(1, Math.round((b.w + 2) / (dw + 2))) : 1));
    const before = (k) => units.slice(0, k).reduce((a, u) => a + u, 0);
    c.units = units;
    c.count = before(shapes.length);
    // Each digit shape on its own, drawn big (read one by one when the whole
    // number reads with more digits than there are shapes: "50,442" → 5044472).
    c.shapeCanvas = (k) => { const b = shapes[k]; if (!b) return null; const z = 4, pad = 24, cv = scanCanvas(b.w * z + pad * 2, b.h * z + pad * 2), g = cv.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, cv.width, cv.height); g.fillStyle = "#000"; b.px.forEach((p) => { const x = p % w; g.fillRect(pad + (x - b.x) * z, pad + ((p - x) / w - b.y) * z, z, z); }); return cv; };
    // Which digit shapes are thin "1"s, left to right (the reader can lose them: "171" → "7").
    c.thin = shapes.flatMap((b, k) => Array(units[k]).fill(b.w < b.h * 0.45));
    // A digit cut by the strip's left edge: the number may go on further left.
    c.edge = shapes.some((b) => b.x <= 0);
    c.shapes = shapes.length;
    // Commas between the digits (short marks on the digits' line): how many digit shapes
    // stand before each one. The reader can take a comma for a digit ("50,279" → 504279).
    const mid = (b) => b.x + b.w / 2;
    // (A mark over a digit's own columns is a bit of that digit or of the picture, not a comma.)
    c.commas = blobs.filter((b) => !shapes.includes(b) && !shapes.some((d) => Math.min(b.x + b.w, d.x + d.w) - Math.max(b.x, d.x) > 2) && b.h < tall * 0.7 && b.w <= tall * 0.8 && b.y >= foot - tall - 2 && b.y + b.h >= foot - 8 && b.y + b.h <= foot + 8 && shapes.some((d) => mid(d) < mid(b)) && shapes.some((d) => mid(d) > mid(b)))
      .map((b) => before(shapes.filter((d) => mid(d) < mid(b)).length)).sort((a, z) => a - z);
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

// ---- Item pictures (step 163): an item by its own picture, whatever the tile ----
// The old match (scanTileFeature) compares the whole tile, frame and colour too, so a
// lesson from the Backpack doesn't fit the same item in a pack, a card or a chest.
// Here a tile (140 x 140) is a 20 x 20 grid of its inner part (10 … 130 px), and its own
// background is worked out from the grid's edge; places where the amount, a size
// label ("10K") or the ⇄ badge sit are left out. A reference picture (a site icon, or a
// tile seen before) is an RGBA grid, drawn over this tile's own background and compared:
// the tile's colour and frame never decide. Used by Backpack Scan, Scan packs and the
// Island Scan when the old match doesn't know a tile.
const SCAN_PIC_G = 20, SCAN_PIC_C0 = 10, SCAN_PIC_CS = 6;
const SCAN_PIC_EX = (() => {
  const G = SCAN_PIC_G, e = new Uint8Array(G * G);
  for (let cy = 0; cy < G; cy++) for (let cx = 0; cx < G; cx++) {
    const y = SCAN_PIC_C0 + cy * SCAN_PIC_CS, x = SCAN_PIC_C0 + cx * SCAN_PIC_CS, y1 = y + SCAN_PIC_CS, x1 = x + SCAN_PIC_CS;
    if ((y1 > 94 && x1 > 40) || (y < 28 && x1 > 26 && x < 114) || (y1 > 84 && x < 46)) e[cy * G + cx] = 1;
  }
  return e;
})();
// A tile's picture: { g: its grid, bg: its own background on the same grid }.
function scanPicOf(td) {
  const G = SCAN_PIC_G, CS = SCAN_PIC_CS, g = new Float32Array(G * G * 3);
  for (let cy = 0; cy < G; cy++) for (let cx = 0; cx < G; cx++) {
    let r = 0, gr = 0, b = 0;
    for (let y = 0; y < CS; y++) for (let x = 0; x < CS; x++) {
      const i = ((SCAN_PIC_C0 + cy * CS + y) * 140 + SCAN_PIC_C0 + cx * CS + x) * 4;
      r += td[i]; gr += td[i + 1]; b += td[i + 2];
    }
    const k = (cy * G + cx) * 3, n = CS * CS;
    g[k] = r / n; g[k + 1] = gr / n; g[k + 2] = b / n;
  }
  // Each side's middle colour (cells left out skipped), blended by how near each side is.
  const med = (cells) => {
    const use = cells.filter((c) => !SCAN_PIC_EX[c]), list = use.length ? use : cells;
    return [0, 1, 2].map((ch) => { const v = list.map((c) => g[c * 3 + ch]).sort((p, q) => p - q); return v[v.length >> 1]; });
  };
  const idx = (f) => Array.from({ length: G }, (_, i) => f(i));
  const T = med(idx((i) => i)), B = med(idx((i) => (G - 1) * G + i)), L = med(idx((i) => i * G)), R = med(idx((i) => i * G + G - 1));
  const bg = new Float32Array(G * G * 3);
  for (let cy = 0; cy < G; cy++) for (let cx = 0; cx < G; cx++) {
    const w = [1 / (cy + 1) ** 2, 1 / (G - cy) ** 2, 1 / (cx + 1) ** 2, 1 / (G - cx) ** 2], s = w[0] + w[1] + w[2] + w[3];
    for (let ch = 0; ch < 3; ch++) bg[(cy * G + cx) * 3 + ch] = (w[0] * T[ch] + w[1] * B[ch] + w[2] * L[ch] + w[3] * R[ch]) / s;
  }
  return { g, bg };
}
// How far a reference picture { c (colour), a (cover 0 … 1) } is from a tile's picture,
// against how far the tile is from its plain background, over the cells where either
// shows an item (0 = the same, about 1 = no better than an empty tile).
function scanPicDist(p, c, a) {
  const G2 = SCAN_PIC_G * SCAN_PIC_G;
  let e = 0, e0 = 0, n = 0;
  for (let k = 0; k < G2; k++) {
    if (SCAN_PIC_EX[k]) continue;
    const al = a[k], j = k * 3;
    const t0 = Math.abs(p.bg[j] - p.g[j]) + Math.abs(p.bg[j + 1] - p.g[j + 1]) + Math.abs(p.bg[j + 2] - p.g[j + 2]);
    if (al <= 0.3 && t0 <= 60) continue;
    e += Math.abs(al * c[j] + (1 - al) * p.bg[j] - p.g[j]) + Math.abs(al * c[j + 1] + (1 - al) * p.bg[j + 1] - p.g[j + 1]) + Math.abs(al * c[j + 2] + (1 - al) * p.bg[j + 2] - p.g[j + 2]);
    e0 += t0; n++;
  }
  return n < 8 ? 9 : e / Math.max(e0, n * 3);
}
// A tile seen in a screenshot as a reference picture: what differs from its own
// background is the item.
function scanPicRef(p) {
  const G2 = SCAN_PIC_G * SCAN_PIC_G, a = new Float32Array(G2);
  for (let k = 0; k < G2; k++) {
    const j = k * 3, d = (Math.abs(p.g[j] - p.bg[j]) + Math.abs(p.g[j + 1] - p.bg[j + 1]) + Math.abs(p.g[j + 2] - p.bg[j + 2])) / 3;
    a[k] = Math.max(0, Math.min(1, (d - 18) / 30));
  }
  return { c: p.g, a };
}
// Stored as base64: 1,200 colour bytes, then 400 cover bytes (0 … 255).
function scanPicToB64(r) {
  const G2 = SCAN_PIC_G * SCAN_PIC_G, u = new Uint8Array(G2 * 4);
  for (let k = 0; k < G2 * 3; k++) u[k] = Math.max(0, Math.min(255, Math.round(r.c[k])));
  for (let k = 0; k < G2; k++) u[G2 * 3 + k] = Math.round(r.a[k] * 255);
  return btoa(String.fromCharCode(...u));
}
function scanPicFromB64(v) {
  const G2 = SCAN_PIC_G * SCAN_PIC_G, u = scanB64ToFeat(v);
  if (u.length !== G2 * 4) return null;
  const c = new Float32Array(G2 * 3), a = new Float32Array(G2);
  for (let k = 0; k < G2 * 3; k++) c[k] = u[k];
  for (let k = 0; k < G2; k++) a[k] = u[G2 * 3 + k] / 255;
  return { c, a };
}
// Where the game draws an item inside its tile (size of its longest side, centre),
// a few close ones tried: the game's tiles differ a little from screen to screen.
const SCAN_PIC_PLACES = [104, 116, 128].flatMap((s) => [60, 66, 72].map((cy) => [s, 70, cy]));
// A site icon (transparent picture) as reference pictures, one per place.
function scanPicIconRefs(img) {
  const k0 = Math.min(1, 256 / Math.max(img.width, img.height)), w0 = Math.max(1, Math.round(img.width * k0)), h0 = Math.max(1, Math.round(img.height * k0));
  const c0 = scanCanvas(w0, h0), g0 = c0.getContext("2d", { willReadFrequently: true });
  g0.drawImage(img, 0, 0, w0, h0);
  const d0 = g0.getImageData(0, 0, w0, h0).data;
  let x0 = w0, y0 = h0, x1 = -1, y1 = -1;
  for (let y = 0; y < h0; y++) for (let x = 0; x < w0; x++) if (d0[(y * w0 + x) * 4 + 3] > 40) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return [];
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1, t = scanCanvas(140, 140), tg = t.getContext("2d", { willReadFrequently: true });
  tg.imageSmoothingQuality = "high";
  const G = SCAN_PIC_G, CS = SCAN_PIC_CS;
  return SCAN_PIC_PLACES.map(([s, cx, cy]) => {
    const k = s / Math.max(bw, bh), w = bw * k, h = bh * k;
    tg.clearRect(0, 0, 140, 140);
    tg.drawImage(c0, x0, y0, bw, bh, Math.round(cx - w / 2), Math.round(cy - h / 2), Math.round(w), Math.round(h));
    const d = tg.getImageData(0, 0, 140, 140).data, c = new Float32Array(G * G * 3), a = new Float32Array(G * G);
    for (let gy = 0; gy < G; gy++) for (let gx = 0; gx < G; gx++) {
      let r = 0, gr = 0, b = 0, al = 0;
      for (let y = 0; y < CS; y++) for (let x = 0; x < CS; x++) {
        const i = ((SCAN_PIC_C0 + gy * CS + y) * 140 + SCAN_PIC_C0 + gx * CS + x) * 4, q = d[i + 3] / 255;
        r += d[i] * q; gr += d[i + 1] * q; b += d[i + 2] * q; al += q;
      }
      const kk = gy * G + gx;
      a[kk] = al / (CS * CS);
      if (al > 0) { c[kk * 3] = r / al; c[kk * 3 + 1] = gr / al; c[kk * 3 + 2] = b / al; }
    }
    return { c, a };
  });
}
// Tracked items whose site picture is the item itself. Left out: speedups (size and
// type are told by the tile's colour and corner mark), XP 10 / XP 100 (one picture
// for both), Gems, a Gen's widget box, and heroes' own shards (told apart by the face,
// which needs a closer look than this).
function scanPicNames() {
  const set = new Set();
  const add = (n) => { if (n) set.add(String(n)); };
  (typeof PACK_RESOURCE_NAMES !== "undefined" ? PACK_RESOURCE_NAMES : []).forEach(add);
  SCAN_ITEM_NAMES.forEach(add);
  (typeof BP_ISLAND_ITEMS !== "undefined" ? BP_ISLAND_ITEMS : []).forEach(add);
  try { backpackItems().forEach((g) => g.items.forEach((x) => add(x.name))); } catch (e) {}
  try { if (typeof packResourceChoices === "function") packResourceChoices().forEach(add); } catch (e) {}
  return [...set].filter((n) => !/speedup|\(minutes\)|^Meat\/Wood$|^Affinity$|^XP (Component|10|100)$|^Gems$|^Gen (\d+ )?Widgets$|^Life Essence$/i.test(n)
    && !(/ (Shards|Widgets)$/.test(n) && !/General Hero Shard/.test(n)));
}
const scanPicIconOf = (n) => { try { return (typeof pkItemIcon === "function" && pkItemIcon(n)) || materialIconSrc(n) || ""; } catch (e) { return ""; } };
let SCAN_PIC_ICONS = null;
// The site icons as reference pictures: [{ n: [names], src, pls: [{ c, a }] }], loaded once.
function scanPicIcons() {
  if (SCAN_PIC_ICONS) return SCAN_PIC_ICONS;
  const bySrc = new Map();
  scanPicNames().forEach((n) => { const s = scanPicIconOf(n); if (!s) return; if (!bySrc.has(s)) bySrc.set(s, []); bySrc.get(s).push(n); });
  const one = (src, names) => new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    const done = (v) => { clearTimeout(tm); resolve(v); };
    const tm = setTimeout(() => done(null), 20000);
    img.onload = () => { try { done({ n: names, src, pls: scanPicIconRefs(img) }); } catch (e) { done(null); } };
    img.onerror = () => done(null);
    img.src = src;
  });
  SCAN_PIC_ICONS = Promise.all([...bySrc.entries()].map(([s, ns]) => one(s, ns))).then((l) => l.filter((x) => x && x.pls.length));
  return SCAN_PIC_ICONS;
}
// Pictures seen in the owner's screenshots (step 163): items whose site picture isn't
// what the game draws, and items the site doesn't track (left out without a word).
const SCAN_PIC_BUILTIN = [
  ["Meat", "OnKzJ1KPJk6HI0uCRFt8h5KgSVVlqrG6WWNzb3mJpq24OEtoJkBjhIubaHSFVWqHI0mAJE2FJU+KKVeTLFmXK1WQKVKKJk6EPlJxxMbHqqqsaGluxMPGxMTFdHV4jJWiLUBcx8fIvr/BL0VlJk2DJ1CHKlKMK1WQMl6XMFuULliOK1OILUduvb6/p6iqcHV5wsLCxMPDfn+Bj5OYL0FVyMvMwL/CSFl0KlGDLFWLL1iQMFuUNmScNmCZM12SMFiKLk17dIKVSU9cpp6aaVdTemhorKCchHdpTEhFjoiEcmxiiYaGLk1zMVqPNF2UNmCZO2qiO2afOGKXNF6RM1eHMEBWVzg3hUg7fkI4aC0oeTgwqY50qpJ3iUU4ompYu56CXV5kNl6ROGSYOmaeR3avSHauSHauSXKmTVNapoJYwJB2xoh4z5WB3KaL0Z+A1auL7NKxq3ZeqlpG4LSThndrR3KkR3atR3auTX22TX61Tn61RmCDl3dV2Lea37WSrXJhmTw7uEpB14dt7Myn7c6r06eLqU4636uKeWlaTnqtTH61Tn61VIW7U4a7VIa6RVlsqH9QkVRE5LybtYVtqVhQq09JtUY+1IJr8tKz1J+CvXRb1KJxb2FOVIG0VIW6U4W8W4y/Woy+XIu9Q1Ngp4BTaCcUsWtUwJBxsVBFll5Pj0I6v09C6LyjwpFzxpVywJNann9TVHKRWoy+W4y+YpXFYpXEVXqeWFFOknNUilo1bicaqGdQr1hGrmVSq1tLyWpX68atq3BVkGA3x55iu5NYYGVjZJTCY5XFaZzMaZzKT2F2dGJYeV9Ppn5PazYZdD0lml5FuWNTtUtE05eEzKJ8nF00vpJXzalzw5ZYfm1UaJnEapzLcKPTcaPPUltmemRXeFxKgV9CnnhQpX5Nq4BMsn5WvohouIlctYZMwJhdy6x5yKNnw5ZXfWpMb57GcKTTd6zYd6vXUmBsfWNTgmJIhmFAimQ5lXJJnoBWqoxht5tuspZkw6d5z7qR2cKVxqFiwJNWeGtWd6jReazYfbXcfrPcXXySaldLhmRFonZDsYVFs4dItIpLsIhJrYdOoYZez72ZyLWOwq2G17+PsotUYm90frLYfrTbhbvih7rhfazOTFBQfV5BoHI/sYJDuYxKv5NPwpdTvJBRuqB3s5huoHpKhGA0sZVwfnZgeKG9hbvhhbzgi8LnisHoi8DmdZy3TUhBfFYxk2k3o3g+r4JEs4RGmW47vqeDr5NllG9Bc1MwT0IvYXqIf6vLfaS/gbHQkMrskMrskMrtjsjpeaK7TldbU0Iubk0ug1syh2A1eFMvl4Bhhntju7Wod3ZswcC1jpeZgI6RwMS+gJGZmNDyltHwl9Hwl9HxmNDvksXigKvEZYWWXHB3XGxyXG10XHF7WHF9sLGpeXpzurmtfn96tbevS05Msru1nNX0ndb0ndb0ndb0ndb0nNb1ndbzm9TwmNHvmc/smc7tmdHujbzWrLCtaGtoiYyFuLmxpqeemZmTpa2plNP5odr5otr4oNv5odv4oNr4oNr4oNr5oNr4oNr3odr4odr3mc7qfZmlZnyGhZaYbYaRaoaShZaabY2fAAAAAAD/Tv9opv8wRP+QNAAAAB5JDwAAJf//qP//0v9g//9MDRtDmEcjDhJe//+0///j/5b//zk6PGGSKRkXIVZ+n//5zP///v/B36FNYnUBAAoZOPz/////////////w1NMTgAAAADI///////////////qAAAAAAAAQv////////////////8AAAAAAACw/////////////////wAAAAAAAPz/////////////////FwAADQUA///////////////////jAABINYr///////////////////8AEYJo0P///////////////////wZMvJzA////////////////////Tofpxxv//////////////////7KKsv/xPv//////////////////AMDn//+3AP///////////////8YABYj//7JGAP//////////vf+4lYX/Wf/4fykAAEr///////+8/6X/pf///6YmAAAAAAAAAAAAFsD//6bJx7qKAAAAAAAAAAAAAAAA////////kw=="], // pack tile (100K bundle)
  ["Wood", "MWOhJE2HI0uCIkZ6T2J9foeUWGNxp662TVlod4GOn6ewMUZgLEBdfYeVbneGU2WBIEZ7I0p/JEyDJ1SPKlSPKlGKJk+EJUp+TF51wsLFvb6+bnB0wcLDxMPDhYaHiYaHSkI9ycjIv8HFMkdnJEp/JU2BJ0+FKVGKLlqTLVaNKlOHKU6DNUtsvr/Avr6+bnB1w8PDw8PCiouIoZWDe2NH0M7LwsTHRFZwKU1/KlKFK1SJLVeNNF+WMlyRL1iLLlSFMk5ze4ONZWNesq6mc2ZZmop8r6ecgV88gVgyj4F2Vl5nc4CTLlF/MFaKMFmOMl2ROWWbN2GWNF2QMlmKMVSDKEFjZVc9jntOd186kGEzjVgrik4hf0QaWzUcKj9YMFSCMliJNFyNNV+RN2KXQ3GoRXCmRXClRG+kRGqbOENcdGBGxqpuqIlYpWEtn1EcjUYSpV0cv4NBcmBLQmWQRW6gRm+kQnCmRHGmSXiuTHisS3anQ2SGUldbemNMeWVOinFYiWdOlFIktm8m0Is7yoxBwoNEtXc8bmFOdnJjSGBySnisSXiuT3+yT3+zQl6AjXpdxaFni2c+el06Xz4vdVU+jmk9toBFyYQ+v3w1yYI62KNc5sOB2bRvYWRaU32wUICxVoa3V4a3SmuNgm1boX5lpYFft45ksYZTlXJCg2Q6hl8vy4hC2aNZ6b5337pv1bNn0KxhcGtZV4SyVoe3XI6+Xo69UHebeGZYlXBUjm1Uj3JWooFcupFi0KlvxqJq3LRz4790061i3b1r69N+3rxtf25NW4exXY69Y5XDZZXCXIWqbF5Tgl0+knVcnHdSpIhamHpSmXVQlWpIs4ZR3rdq47924cJy6s565MVznYFRXYSoZJbCapzIa5zIZY61ZlpQflo8XEtBkG5Wp4NVuJtkpodVjWJBnXJF2LNryqhh4Lty2LFk375vtZBXXX2SbJvJcaXOc6LLXm16lV42hk4jPS0hRTYukGtKoXtNnn1QlGlFiV031rBr38Jyv59Vy6Rf3LNp0adoYHV9cqPNeKvTcJi6fl5etHFMtGc0rmYobj4XXDgfjmM/jGhBmGtJeE0ryKBi681469N7zK5hxp5Z0qxnZXZ8eavTfbHYbI6oZUxIiltSp2tVtWtCwnI0sGkrdEIeglYzlWVCcEgptIlT5MNv58p24b1ux6Rjb2pVcpi1fbPYhLndfa3MTFVbUz41bEk+illLq2pSpW82j2YzcEMfilgxZT4fmG5D0a9p0K9rpohUXGRhdZ24eqbEgbLTisHgir/fhLXUb5SsUFtiUkA2cEk0vZVNiWYxakgpjFo0d04rf2RLtKuVhX1rt7WniZSWeIaMuL+7eIqUkMbmkMfmkMfmj8bli73ccpSpUU9MbFAoVUk+aIaXW11YV1pXPz87ubiyiouEurmwam1rtbiwX2Fes7m0lc3rlczqls3rlc3rl8vslcvpi7nWdZ2whrPOlMrmj8Lej8HddJmssLOtZ2hjfn52vr60s7OqgIF7rbSvl9DwmtHum9HumtHvm9HvmtLwm9Hvm9Dum9HvmtDwmtHvm9HtjLzVgZOba3d7l5+dbX2EZ3qAlZ6caoGMAAAAACn1bv9Jyf8zO/KpNQAAABFCCwAAIP//vP/////x//8uBRQ8hjkhEQ4q//+t/////////y8rNFqEHhoWGDysnf/b//////9vakg8VWkAAQkUKML//////////+5ENjhCQwAAAAAAyv///////////wAAAAAAAAAACbr//////////////8htAAAAAEL//////////////////9gAAAAAAP//////////////////9QAABgAA////////////////////AAA7MQD///////////////////8AC3FhAP///////////////////wBArIho////////////////////TXTcJ/////////////////////9fq/8A/////////////////////wDW/5H///////////////////8ANcv/90oA////////////2P+sdG/yO//ncBMAov////////+D+oD/q//+/5QdAAAAANYVAAAA7pv//32D4dSvAAAAAAAAAAAAAAAA///K//+nsw=="], // pack tile (100K bundle)
  ["__skip__", "O3a1J1OPJk6KIkuDIEZ8IER3HkFxWWaA19jbY2ZtxsfL0dDSjJKeITxkH0R4IkZ8JUmBJEyFJk+LKlmXLFuYK1aRKVOKJk6EI0p+Ikd5H0RyIzVOvb7DkpKTwL/CQENKy87PL0VoIUh5JUp/Jk2EKFGIKlOMK1aPMl6aMFuVLliOLFOHKU+BJUFkNj9MP0FGuru7jY2NxcbGWVxeycrOLUJgJ0x6KE6CK1KHLFWLL1mQMVuUN2SdNGCYM12SL1iNLEpxUFVYaGlqT1trp6uxYmNotbW40NDRiIeHR0tOLT5VLk12L1iKMVqOM16VNWGXPmqjO2ifOWSaN1+TPExff3t2WWFxV15qYmBfYV9dXlxaYWBfbWxplZKOiIeCQkxYNE95OGGWO2SaO2ieR3auSHevSHeuSXSnY2hpqqeednqIlY+Ll5CLlZCJk46Kk46Kk46Mm5eVzcjDzMjDYGdzQ2SQR3auRnawTX62T322TH61TnmpZmNZuLOojouNlpKMmZONmZOLlZOSkZGSk4+Pk5GPmpWV1NLNwcDAUV1xTHioTn62VIa7VYa9VYa7UnCLtJNQpJiFrKiglZGOmZWOrKegnaCmi4+brKmnlpaYlJKYoqCh6efliYyXQ2GGVIa8W42/XIu+WIOvf3lh9LU+to9QnJiLqKWemJSRoJuWwb+4nJiXpqOdkJOelJWempic2dbPnJ+tTWmLW4y+Y5XHY5XEXnWJ48B+/rMq76Mql29HhX94oZ6XnpmWpqCbp6Skk5SbjJSolJaioZ+iwL+/lJ61Tm6RYpXFapzNapXAgYmI99CI/a8j/aUW4oMahlUwWFFLb3FujImKlpaYi5Cfjpmyl5qooaSymqvDc42sUXidaZzMcqTTbJa6fIF8+dyv+LIn/Lob9aYRzHUNkEkYVzwuQ0BAR0lOVVhkYWuDbHyZaX2fV2mKO1p7bZ7KcKXSeKzYdaPMWmBi29PB9rld+KQW7aULzYgDt2QGlT8Hai8QTyweRTApRjY1VEE+cVZFUlhecp/EeKzaeK3Xf7PcfrPXVW1+hIB36NW/5pVE238KxHwDsF4FmD0CgzMAbi0DbC8KdjsUi04fhVk0Z4KYfbTcfrTdf7Tchrvih7vgfanMT1pggXxx1MWxwoVVqlMOoEICkDcBfi8CcSwEcTINfUAWi1EqYFhddJ6+hLjdhbjchrvhjMPnjMHoi8HmeqLARFFXVVhTk46Go4VxhU4uejcUby4Oai8MbDcZYT4oh3drZGtyVm+AdoyWgJSeao2lkcvsksrsksrskMnrgbLOR2BtND1BSEhLV1hbWVlkWl1zZXGKc4WffIWOoKCWz9DFlZWNzc7DwcG4ipWXmNHymNHxmNHxmdHxmNDxlMfldZ61Rl5sLjpCKjA2LTVALDpJKThIJjA6Nzw9wcO5sbGnj5GMYWRjrLKsm9b1ntb1ntf1ntf1ndf1ndb2ndXzlc3riLfQcJiuaY2iaI2faYyeW210vsG6p6eci4uDtratlZaRn6Sfj8/5odv5otv4odv5odv3otv4otv5otr4odr5n9n3oNn2ntn1ms3mhJierLCnqa2naHBvnaOgqaynYHmGAAAAABInQVL/pP///20mEgAAABZCFQMMHy9Q0v///8z/QjQgGCRJmUMoFx0on77l////oP+ORzc0SGWRJiQcJIu6k2z/kf//79r4hEhXYXwAAAIPuM51icXHz8Wq/9/Rrz1ETAAAAACq/3D7///89Oz///+ZQQAAAAAAAPf/xfT9/+DO1dbi//+dAAAAAAAW////1uz/0Yv/xLTm/3yPAAAAAPj///X/zOb/zPiKnLz/p1QAFQU3/////8bdyeLZjFWHxf9vOgBNB4z////////gnotLOnichwAAD4gAlP////////////+eRiN3/wxMu1/j//////////////////8AdITtuXrY////////////////L3CZtf/wL/////////////////8Adafn//+3AP//+f////////////9OPgD//7JUAP///////////9DezP//hv//hS8AALf//////////4uezv/u/6srAAAAAABC//////+P5v+cxax2AAAAAAAAAAAAAAAA/9bT/9W3/w=="], // Chief Stamina can
  ["__skip__", "wXE6oFcinlcinlcinlYjn1cin1cin1cjn1cjn1cin1cioFcjn1cjnlcjn1Yin1Yin1Yin1Yjn1cks2UupFwmolsoo1sollclnFonoVoqoVwooVwooFwooFspoVspnFoqj1IjhUoenFknolsmo1sno1sno1soo1sopmEspmEsaEopWVpAn4hPnYFOm4BTmYBXnIJcnYVZoIdXp49ZuqVoz7ddimMkoV4sp2EspmEtpmEtpmEsqmcyoGIyRUUuTUEYmZJc5cd2896p8+Oy9OS08uSy8+Ov8uCm8eCo8t6c1b1UhlQhq2cxqmgzqmgzqmgyr205lF4zR0ImTTgLYlUp3L5s69ae6Nik4cyO3seE2sR817901Ltq4cyH7daKjGgqrm07sG07sGw7r206s3RComs8QSwVOycGPC4Rv6Vb59CS4s+f1Ll02MB028N73caB4cuF5tSV6daSrpQ/pmw8tHRCtHRBtHRBuXtKt3pJkGA7fVIwaEYpclso275x69y169+y796m7d2j7t6m7tyi69iZ7Nmc1rphk2QzuntKuXtKuHtKvoJTvoJRvYFRu4FSuH5RZFAp2bZe6tep0LZ1xqhVw6RPxKNPw6VPxadQ4MuI5s6AkmsxvYJTvoFSvYJSw4lbw4pbw4pbw4pawIlbZVk52r116dan5M+b486Q5tOV7Nec7dKd7dae6tuh5NCIl3w8vohaw4lbw4pbyZFiyZFiyZFiypFiyJBjeWBEvqNX59Oa6Nml7Nqj3sCJ5JZy24lq04Fb4MiF6dWXrZdYtINYyZFiypFhz5hrzphqz5lrzplq0JhsmXZTloFC5cyL5NGZuptOpXQ76oxv7oVm4GNI0IpT59OUoIpRs4dcz5lrzplq1Z9z1aFz1aBy1aB01KFywZFtdm085cqF6dSX5NGWtHtR53VX5mFG5FE80X1X6NaY38l+nH5N1KF01aBz26d72qd72qd726h82qh81aV5Y1064MR65s6O6tecn39PrUAx2044ykAm4raD5dWY4sp/nYRK2Kd92qh7366E3q+F3q+E3q+F36+D3q6Cb2VKzrRo5MmC59KS07+IPmGBT0BZfVJhzMWl3suL1792nYRG1aiA3q+E5LaL5LaM5LaM47aM5LWL5LaMjXhat6Jc2rps3sN92saEaouYQJ7RO57ThrG1r5pdp4pDgWcy3rGL47aM6byT6L2S6L2T6L2T6L2T6L2Tp4xuno5SxZ9OtpJKp4xNSlFKZL3kR53EXrPTaWVHXkkfhGxJ37SN37eQ7cOb7sOZ7sKZ7sKa7sOZ7sSam4Vphm80j2wrdFspV0cjMiwca5qzQkxMRlhfcIGCrKudoJOCurKiwrin88mg88mg88mg88mg88mfpIhnXVU3VjoRTjsabFlAi3Rbs5Z3XFpUwqWG3biTp45yubOmv7KdvKGHxrqp+M+k98+l99Cl98+m9s+linFSZVM5o4hr3bqX7cij9M2i9c6n78ef9c2m98+myLSbrqmbzL+sybunx7KZ+r+P+9Sq+dSs+dSs+NWq8c6o78yl99Oq+dWs+dSs+dSs+dWr+dWt+dWs+dSr2r2c072h4MKe2L6f67uQAAsAAAAAAAAAAAAAAAAAAAAAEQBOHgAlAAAAAAAAAAA6fQAAAAsxbjoc+r84LUBPYFtTWKLtPgAAETZfFS7//3j////////////IqgACHjgAZP/////////////t//9oAAAACgAH////KP//6v///////wAGAAAAAABg3//94///////////hYAAAAAAAAAAAP9x/5EAAAAAAP//hAAAAAAAAAAA/6v///////////86AAAAAgAAAADaAP///8MaAADi/wAAAABBLxsBADZh4/8AjAAAYQD/AAAQGHxpTC4LAP+i8dE/NZrYAP/BEUdYt5p3Ui4A/zaL06X/8P9K/7UYco/szJppNwn/AB5mAP///4aFQDdsxP/xtHQ8E/82AAAA/////wpl/672//+8bzIDm/+R9f//////////pvP//6tXGQD/////////////UUaf2f/9fyYA////////9/9lAO8zKADU/6MjAAD///8AAAAAAAAADWsTQV88AAAAAAAAAAAAAAAAAAAMBAAAAA=="], // Transfer Pass
  ["__skip__", "R01aSE5cR05dSU5eSU5eSk5fTE9fTVBfTVBgTFJgTFJgTVNhTVNhTlRjTlRjT1VlT1VkT1VmUFZmUFZnTExlZVKOe1izgVq+glq9glq9hFy9g1y9g1y9hF29hF29hF2+g16+g16+hF6+g16+hF6+hF+/hF6/hF7AhFzCn1/umVTplVHklFDmlVDmlVDmlVDmlVDmlFDmlVDmlVDmlU/llVDllVDllVDllVDllVDllU/mlVDnnlnthT7RfTXHfjXHfTXHfTXHfTTHfjTHfjTHfjTHfjXHfjXHfTXHfjXIfjXHfTbFfTXGfjXHfjXHfTXHh0HTgDnHgDnHgDrIfjnIfzrIfznIfznIfznIgDnIgDnIgDnHgDrGgDnHfzrHfzrHfzrIfzrJfjrIfznIgz3LhD3KgzzKgz3Kgz3Jgz3Jgz3Jgj3Jgj3JgzzJgzzJgz3Jgj3Jgj3KgzzLgDzHbTinZDeRajiceTq4hUDMhUDKhkHLhkHLhUDKhkHLhkHLhUDKhUDLh0HLgEDCcj2kZTyNbD2beD6xaEmFua+u6OjE2da4j3ySiUbOiUbNiUbNiUfOiUfNiUfNiUfNiEfNiEfMfES6emGO0si87OW73NO3jYOJ4Nu0/Pmb/vuJ/vyL/PuZjEvOi0vOi0vOi0vOi0zPikvOjEvOi0vPiEzIeFqO7Nys/OF9/eV2/el9/e2R/PCH/vF///WB//iB/vqAjlHSjlDRj1DRjlDRjlDRj1DRj1DQj1DRfEmytKaQ/N5x/uBq/uNx+uB1++V45c5qzbVW9uh4/vN7/vJ7k1bTklbSk1bTk1bTk1fTk1bTk1fRklbTfEyowa13/d1o/N5q5cZejmkjj280eVUeXTwgmoNL6c1g7c5hl1vVl1zTl1zTl1zUl1zUl1zUl1zUmFvUiFS6lXRU2qZC1qQ+qHQqXDsXWTZiVTRgWDhrkHlu2KdK3rNSnGHYnGLVnGLVnGLWnGLXnGHWm2PWnGLXl2HPaENcypNA1Js+xJJGZk5AhVevlV7JelKko4hq2KNF2KlJoGjZoGnXoGnXoGnXoGnXoGnYoGnXoGnXnmnUeFRj0ZxF1p4/16BF1bV+g2yCjGC6lWbFhGZb2KdM3axGpW7apW/YpG7YpG/ZpG/apG/ZpW7ZpG/Zom7VbU1svJdO26tO3axO37JS3r55l4WFgXGK0b6Y4rlN5rpPqXXcqHbbqHbbqHbbqHXbqHXbqHXbqXXbonPScl1/rJVfwp5Q7M5u7tRq8thr9uOH+e+h9eB79NVh889drHvdq3zcq3zcq3zcq3zdq3vcq3zcqnrZeF6Ox7WN4MNmnX46v6JU+OeC+uyB++yC+uh7+OFw99tn8tBosIHhsYLgsYLgsYHfsIHfsILfr4LehGaesaGC28Bf8uON3s2OeU8ZrpdSxrBlnn43z7ds4cly0bNfmHEztYfjtIjhtIjhtIfitIfhtIjhkXGvoJGC1bld7dl/9em1mHZBf1wpV0M6Zk9Ra1JNX0dZbFNJblE7XkM9uo3luI3iuI3iuI3iuY3ion7Bk4SFy6ta48df+O6qq4tdg2AudmNTknGvon7EnnvBqYTQnHi+kXGwnnrAlgcAAAAAAAAAAAAAAAAAAAAAANjtADWWsL3P0dPZ19TPx7iun4Os/wCywOz/////////////////////MgAhY5K10OPw9/39+PTn//////8AAAAsWH6cscDO1NPMz/j//////wAAAA44XHiMnay0tcHl////////AAAAABc7WW2AjoJ9gLb64yv/kaQAAAAAAB44T1pcAP///wD////+1wAAAAAABCA1OAX////////////1AAAAAAAAESgqjv///////4///+4AAAAAAAAAFQ7///////////+xogAAAAAAAAAMDGj//+P/////51FUAAAAAAAAAAEA////6f+06v+WWz8PBAAAAAAAAAD/////wLDH7f9VYTEfDgEAAAAAAP//////6EjFAKaLVD0nEgAAAAAA76P//////////clqTS4WAwAAALrb//r/////////roxiPB8MAABkiP////+3/f/b+Hn/mVcvGw0HAVX///////////////9/NyIbGABL////l///DQAAAAAkWQ=="], // gold key
  ["__skip__", "vm84oFYjn1chn1cjn1Yhn1Yin1Yin1Yin1cin1cin1cin1cinlcinlcin1cin1cin1YinlcioFchxHQ8oVwoolsnolsoolsno1omo1onoFwmoVsmolsnoloooFspk1MmjlIjo1omoVsnolsnolsnolsnolsno1snpmAtpWAspmArpmAqo2EupWAsnFwsi08kfkYfhUsikVMmkGJDiGtZlFgqpmAspmAspmAsp2AspmAsp2AsqmYyqWcypmYzgkomeV5HkVIom1ksuXI/0YBHznxA0oVD1JNNwnE9hU8pqGYzqWYzq2YxqmYyqmYyqmYyrm06rm05gk4rlVAzvolmz4BB141I255O3q5W5r1g5MBj1rFZyo1FvHNFjFcur2s6rmw7r2w5r2w5r2w5snRAsnNBbkAsl0sy1n5D6Ltl17BX0aVQ37df5cFkrnw8lVoo2KxVxng6m181qW1AtXI/tHJAs3JAtHNAt3pIt3pJbkEsjkc8wmg54aJbwJFDkFQjmFwlt4VBl1kosX8+4LZc1qBQzXxGilkzt3pJuHpHuHpIuHpIvIFRvYBReU4yhUk9olE224VH579k2bFXwZVMoGcunWMwrHY3rHg55r5ix4I+uXNFoWxEvIFRvYBRvYBRwohawohZp3VOdkQ3kEk5y2w65alc27ddqHU1mlwr0adXrXo5t4VBrHo2vYU/yXg/kl45u4ZZw4dawYhZx49ix49ixI1fd047j1FGr1o43pFP571irno3yJpNyKBL2bNZ68ho5MJk2LVaz5ZMxnpLkmlIyI5gyI9gzZdpzJdpzZZolGpLhlRVlE5E1n1D0ppTtYE56MFi58Ji5L9f6clm6L9i57Ve4qRaw5BwnIZ3uIlgzpdq055x055x055yxpVrdFFPlWJuvGlL4pZS68ho58Fh5rdf56pY5J5U4I9O3IVL0HlEtmI7gUUos4Jb055w2aZ62aZ52aZ516V5hWFNlHOLo2Rlz4de1MWn24tM3odI1YFGw3A9qVw2mVk9lGRSYjcinHRV1KN32aZ63a2C3K2B3K2B3a2BtY1peF9ulG6Ft2pKsWpJrFczlk4xkVtFlXNknYp/nZCFo4JzoFo6soli3K2B3a2B4bSI4rSJ4rOJ4rSJ3a+JdVpUlXGJhD4ujGJRlXxvnI2Bm4p8lXZmlmFMlk00k0Upg0ElnnhY4LSJ47OJ57qP5ruQ57uR5ruQ57qRn31keEREhFVHjnlsi2FRjVE7hz8nfjYgZywaZTonf11Fq4Zn3rSM57qQ5ruP7MCX7MCY7MCX7MCX7MCZ27ONXzUieTEgfDIefEc1hmVXbEg1f25fp56Ospp+wq6XwauTzamJyLeiyKyR8sie8see8ced8see8sef8MaetJJyZ0MtfVtEnIhyx8Cx37qXzcSyqqOVn5CAxbyuysOzsKiarKqer6GM9M6j9c6l9c6l9c6l9c6j9c6i8cyh6MOb7cef1LSRxr6w1LiWs6CLta6hr6yewrenxcCvtLGmqqibzMS1+s+j+NOq+NOq99Oq99Oq+NOr+dKr99Oq+dOq48GeuauVtqeWvrCcyr+swamPyruqxbehx7CTycCvxa6TAE1NRUlHRUZGRkNESUhHSEtQWgBZRjgzMS0yLywrK3GKMzM4P01khjkuJyEYFzql8seEK2VpHyQuPVVsDgkL5HyWWQAAAAAWAMYMDxkpNkYAANeEAAAAOYTi7HkAAKcAAAMPFAAA/5wA4Wkhpt0Ao0wAaQAAAAAAAAD/rgBXAOGvALkAfQAAxgAAAAAAAO/KgQC6QAB8jxoPngAAKgAAAAAAAP/PAktOQdIAIwAqAACoAAAABgAA/ahsAHc3AAAbpHgeAABfAABBMRo+n88AACxZVEmBXT0JADwADXxoTwD/kC4AalI7KgkAAABd/wBBuqB/UsO4WwCsCywncPn/pv8gT3/syp91AO+6m8D///+mPzwg3gCTsv/3wYc+/7z//6lGR8f/////Mb/n///RjFiX///+/////////xFv4////8p+SwD/////////HRUAAACVjf//rWIyBpT///8GAAYopyRUNo1+/9hqLAcAAAAAAAAAdgQUABQjRvXiTRMAAAAAAAAATFoaAEQAAAACAA=="], // skill manual (swords)
  ["__skip__", "h0LVfjbJfTfHfTbIfjfIfjbIfjbIfjbIfzfIfjbHfjbIfjfIfTfIfTfIfTfIfTfIfjfIfTbHfzXIikTXgTzJgjvIgTzHgTvIgTvJgDzKgTzJgTvIgDzHgDvHeDm7bTGoeDm7gDzJgTvKgDvJgDvJgDvJgDvJgTvJhj/MhUDLhUDLhEDMg0HJfj6+bjWmZyqTcCyRey+Vizagm0CtbziPg0DHhUHKhUDKhUDKhUDKhUDKhUDJiUfNiUfOfEK3bCuReS2VhjCZnD2sr0nBu1LOxGPVynDZvmfRn02xbTmciUfNiUfMiUfMiUfMiUfMiUfNjE3Pi03PUyaDjju0vFjPwmDUwWLV0nXi0XXg2YHp0YHg2YboslvHgEWYg0rBjE3PjU3PjUzPjUzPjU3PkFTSjlTOTimHkEfQzHDeym/du2fMwXHP133lvW3MZjVyp2a10nzgrlLCcD2QkFTPkVPRkVTRkVTRkVTRllvUlVvPUy+Rik3ctWHaym/cgkOQYjFteECEfUWKZTlvv3PL2ojqvmHQnVGygE2wl1vVl1vUl1vUl1vUnWPWm2LUWjWJh1TXoFbbz3Te0HjgtGnCklaeZDhse0eDi0+Xv3jN2YXmsFXFeEaQmWHQnGPWnGPWnWPWomrZoWvXj2HAbUSnkFPbx3bk2YHmrmK9ekKEeEeAsGu8d0OBjFCZpWevvm3QrGG9fFCfoWvYoWvYoWvYqHLbp3PapHLZbEiWkWLaqWfb2oPp14TghU2RqGi0tW/BzIHZ2o3mtG7C1IbhsV3EiVGblmjDpnLap3PcrHrdqnvdq3vejGSze1q4mXPbzoTlsWm/qGa13Y3q4JLt4ZXs4JPr1ozj247nyHraumnLgFGYqnvbrHrdsYLfsYLfsYPerIHbcE2Zm4LktIPi2Yjo3o/p3ZLr25Dr35Pq3Y3p0n3hym/YwmjTr1q/cDV/qH/UsYLftonitoritoritorhhmSqhnDIoITd1Ynn3Irp1X/jy2/axmfVvmPQplG7i0aebT2CSChfd1eVs4ndtoniu5Lju5Lku5Lku5LksYvXalKZlIXfnlfEu1nNuFbJmkqvgkeVgFeIjXiHlIOMdU2LXjV0tozdu5HkupLkwJnnwJnnwJrnv5rnvprmf2Ghe2vEbDaeeUWPhGOHkn+Ii3qEelqAaDqAWSV3UR5uVjVsupfevprmwJrmxaHrxaHqxaDpxqDqxaDpqovNUj6JWil6e2V/bkx4WzF1VCNzRx5hTC5faU5/kXest5TYxKDpxaDqxaDqy6fty6fsy6fsy6fsy6fuxKLjTjJsUyJ3UCFuRCFfUDVlcliHnoG3u5vbu5vauqrDvrHGppC6uqnDs6HBzq7tz63uz63uz63uz63vzq3uoYS7YUh0fGKQqY7BwaLfy6rpz63uz63uyanlrJq7wr27nZWctLGtoJej0bTx0rPw0rPw0rLw0rLw0rPx0bLuzK3oz7Du0rLx0rPx07Pv0rPw0rPw0rPwsZrGwLm+tau5srGry8jE1bbz1rnx1rjy1rjx1rjy1rjy1rjz1rjy1rnz17j01rjz1rjz1rjz1rjy1rjzuaXHt6PEvqXQwLjAtKbAAAAAAAAAAAAAAAAAAAAAAAAAAAALAAAAAAAAAAAABnIJAAAAAAACLgAAAAAAAH/myJg2ILgAAAAAAAQkAAAw/8eGNAwMQHhFA7AAAAAAAAMAAP8iABsfoJnpuu8GewAAAAAAAAAA/wBaTyNItTv/KY8A9gAAAAAAAAD/AAA8tf//0/88ywAFVgAAAAAAAP8AAEpaDEb//4YumADrAAAAAAAAAL0AN4cA//8A/5gAAACpAAAAAAAA9AAAglffAAAifwBZAJUAAAAPAAADUgA9AAB3lZyUVoAAALcAADckDwD/AABHYmRZb1kAAAAM/wAOYE0xDmwQABgmAAAJD1b////dDTSIbUkjAP8AbDVB7v//5rH//wBEXLCOYSwA/7P/////////////CmOF2aVlLwAA////////////mwBEfqz3rV8dAAD///////+3AAAYPx5+g/6YNwAAAML//5cAAAAAADpXm56H7FAAAAAAAAAAAAAAAAAAVD5Bg/5mAAAAAAAAAAAAAAAAAABUXBAzIw=="], // skill manual (purple)
  ["__skip__", "P3u+K1qcLFmbKlmbK1mcK1mcKlmbK1mbKlmbLFmcLFmbLFmcKlmbK1mcK1mbK1mbK1mbLFiaK1maNWyuLl6fLl2eL12dLl2eLl2fLl2eL12dLl2dLl6dLl6dMF2dMFiVKVKKMVydL12dL1ydMF2eMF2eMF2eL12eNGSgNmOhNmOjNWOhNGOiNWOhNWKgMlyWKE2AKEd3MkyAQlmRUWCZL1SMNWOhNWOiNWOiNGOiNGOiNGOiOmmlOmmlOmWfKUuAK0l8LEh9MkqFPFaTVnW0bpXSd6Hch7nod5nVOE98OmikOmilO2mlOWmlOWmlOWmlQG+qQG+qK019OE2fUHbFXYnLbaXdf73sh8Tvhb/sh8Dsd6XShbHkT2agOGKZQG6pQG+qQW+qQW+qP2+qRnavRnawPWSULT2EbYjGjb7jc6zbb6HPeLDei8HsZYe0Qkd0f6fSbI/LPlmFR3auR3auR3WwR3awRnavTX22TX21Pl+IbGp/lZW5j6XNYo7AOkNzP0VyVnOfQU15UFqAfLnjfbfpTGaaRG2aTH20TX21TX21TH21VIW7VIK1Z3iRVVZyOUiTU3vKcrXpV5DESGuYQlyHR0pxWGuUWnqle7Xhd6LgR1yNUYGyU4W7U4W7U4W7Woy+V4OxeoSaJCU/S1OAkZW9sr7We7LeSm6eS1mBXnWcWn6qS1WAXHmodJrGbI3LRWCLW4u9W4u+W4y/YZTEYZLBSGOASEldfHiSXF2SYH/DdrrpbqjTTF+LVHmmZJO9erPcebLdZYm1gbfnYXm3S2+WYpPDYZTFaZzLapvLZZK9doOZOTtQRU5/RWC6bqrjSmWTcKHMg8Xwh8bxhsTujMryiMfwjsjvg7DlWW2hWISqaZzNcaPRb6TRbqDMXWl9NTBHSU53foe0t77Wi7DUgb7ofsDugcLshsTvi8PwgLLkeZ/gc4/UYXbBRV2HcKPSeKvYeavXdqvXYYmnNkNTeXaVbWiBT2y2gL3sgsHwgLfqbpzebJDVZHzKVGa0RVWXQkmAJDBXV3qed6zXfbPbfLTbfrPbfbHab4SbYVtrODtYSGa9XYfRYYDJVm+8QlipQlGUWl6EfXyJiYGMYGKETWyJe7DXfbLehbvghrrhhbrghLreW3CERz9RJypMUGClSFakSVKPaGiHh4GMg36HXV2AOj91IyxnIixcXoShhbvhhbvhi8Hmi8Lni8Hni8HnfqvLU2x9N0Zvam+NfHaCeHSBV1d8NTtvIShdKjlhSGB9YISheKTCibzhjMHni8Hmkcntkcnrkcnrkcnrj8jrjMXmUHCTKjJ8LjRvIitdM0RoTWqIb5e0hbnZjcTljrHCqb7Ff6S4o7zFmLPAmM/xl8/wl8/wmNDxmNDxmNDwgrDOKjxjTGWAeaK9jcLhk8vsl87vl9Dxl9Dxiq2/rLKrmKmwkKy2xczInNb0ndb1ndb1ndX0ndb1ndb1m9Tzlsnnl9Dum9X1nNb0ndb0ndb1ndb1nNb0jbDBqa6rpbS3oLW8oquqm9j6oNr4odr3odr4odr4odr4oNr4oNr5odr4odr5odr5odr5odr4oNr4otn2nbnEtcPCiqKrsL67p7m+AAoAAAAAAAAAAAAAAAAAAAAHHABMJgkAAAAAAAAAAAtRAAAAARM3bTQUAAAAAAAPj793Gh1RAAAAEzJYEAAMzczDkSgAmfL/wpEAAAAIIDcAAOldAA7D/////7//ADAAAAAACQAAQP8O/8R46P8A3bgmjgAAAAAAAAB8qHi9AP//AOCL8f0jKQAAAAAAAEDFwwDJADym/z4AwnqIAAAAAAAAS/+8Sf+WPMopANoAAACWAAAAAACI/4d8AJwOwBMAZ2sAvwBAAAA2JgBD//9VJsAAw9PI+/H/qxIAEnFYIJf//x/gKWh0gaPAXh4AAK1HqpFmAP+b5IdEVyMAAABv////AIHXs4ZKR///zAYxp////8rEw6R1s//hoFru////////8vj/////Br3o//ysYgD/////////////pgBq2v///6BLBQD///////+1AAAAWwCPlf/tdB4AACL//7AAAAAAAA6JQjr//5sdAAAAAAAAAAAAAAAATqpXOqmlAAAAAAAAAAAAAAAAAABFbt1mUg=="], // skill manual (blue)
  ["__skip__", "tmozoFcinlcin1Yinlcinlcin1Yin1Yin1cin1cin1cin1cinlcinlcinlcinlchnlcinlYjn1chuW02oVslolsnolsnolsnolsnololoVsmolsmolsloVsmolomn1oonVoooVsmolonolsnolsnolsnolsnolsnpmAqp2Asp2AspmAspmAspGEso2AtmVkrhEskfUUfhkokfVA0f2ZRnFsqpWAspWAspmEsp2AspmAspmAsqWY0qWcyqGYzilQqeVQ0h00lklAnpV8ywHJAzHRAzXc+z4BFu2c5gEwqqWYyqWYwqWcxqmYxqmcyqmcxrm05rmw8i1UsikowtohxzXQ91II+2JFF3J9P3K5U5btb6MRhxn86tm5Dk1swrm06r2w6rmw6rmw6r2w5s3NBs3NBckQulEs31XlB6rZd471c4LpYt4c9rXxAuIpG3rdh265TxHE4j1o4rW4/s3NAs3NBs3NAs3NAuHpJt3pJckYxi0k+vmU3359X4bdX4rtbtIU9ilApj1EulV4tqnU7zpRGy3dFjVs4t3pJuXpIuHpIuHpIvIFRvYBRelI1h01CnU402YFF5btf47pZsH83w5lOqnk2rnw6rXw6wJNGw3c0r21Co3BFvIFRvYFRvYFRwolawohZpHRNd0c8jUg6xWY45KZZ6MZjsII637hg58Zj4rxZ5cFf5L9e16VNy3U8kVs6vIVawohawIlax49hyI9hxY1feVI+j1FIqlQ33YlI5rxerXw33bNc58Vj4r5d58Jj5sBf6MNgzIk+xXJIlGlGx49gyI9gzZdpzJdqzZdplWtMiFZXj01C0nZD5bBev49A27Na475d4bpZ58Rh5L1e5LNb4aBWvYdmmYh3uIVdzJdo055x0p5w055xxpZrdFJMkmV0t2NL3pFM6cFi57xe5rJZ46ZV4ZlQ3YhJ2YBIznRAt143h0YtqHxX0Z9v2aV52qZ52aZ516V5iGZOlnqTn2dvy35Tz72c14NF24BD0XtEwWo8qlc0m1Y6oWlSeEkrl3FS06J32qV53a2C3a2B3a2B3a2CuZJremVzl3aStmVLqmdHqlIulksvklpDmnhkpJKAq5yLwZp9vndJrYZg3a2A3q2B4bSJ47OK47OK47OJ3LGJel5WmnyUhzwrkWJRm4JypZSGppSCoX5qoGVOmlE3olIviEUloHhY4bSJ4bSJ5rqQ57uR57uR5rqQ5buRpYNpfEpHjVpImH1rlGdSllM8i0Apgzgjai8cbEErhGFLrIln3rSM5ruQ57uR7MCX7MCY7MCY7MCY7MCY3LSPZTgmfzQfejcko4Fzk3dpb0k1gWpWq6GRtqKMwKmQybiiup+Ey7qkw6uR88ed8sed8sed8see8sef8caevJt6akYwgWJMsqGLycS2yKqJx6+WyMO4o5WCya+Uvbamu6qXsZ6I0Mm59M6j9c2l9c2l9s2k9cyj9c6j9Muj6MOc5L6Zv66XtK+iz7CPwqiNoJeIz8q6uKSLv7uutJ2EwrimsKOR+dCm+NKq+NOr+dKr+NKr+NOs+NOr+NOr2buaxryqw7els6eVrqCLy8Ctu62Xv7Gewrilr6OPxLqowK+aACYdGxkYFhUTERISFRYZGxwhNABOJhYKBQUCAAIAAAQMBQcNFiVCdy8VBAAAAAAhmcyTc2IhAAALHT9eAAAAh4+hcQAAAAAAALMAAAAQIzkAAJGiJAAAGmqi7/8AAGEAAAAACAAA/34A5N/CAAAAyHsAcAAAAAAAAAD/lABdpLwAy7F/AAAAjgAAAAAAAMmUggC9oQAAAAAAAAAAAgAAAAAAAPC/FlnRAH/Ef6WaKQCcAAAADwgA0odyAIgPRqd1noyhAABPAABOQi4fe8YYSAA/bWaDY1AcADUAEYV0YADqhCUPe3NgPSITGydW/wBHwrGSbYyTRgCUR2FRYOHuUf8qWov737iUAMGVeLD///9aABIAAACnwf//3qtn/3///0UAAFDX////DtLy///wtIQx//+b/////////wCN9/////GwgQD///+S/P//AAAANgDEjP//3JtyTQz//wAAAAABQAAHAAf///+pdE9AKgAAAAAAAHYHAAAAKlT/lGRPRUA7PQAAABRTAAAAABYAAA=="], // skill manual (flag)
  ["__skip__", "vW43oFYin1cinlchnlYinlYinlYin1cjn1cjnlchnlchnlchnlYhnlcinlYhnlYhnlYhn1cfoVkjzHpDolsmolsnolsokFMjg0whkVMmklQlf0ccjVAiiVAkgUwhfkogbz0afEMakFQmhU0gj1MkoVsmo1onpF4op2AspmAsn18ublxIwq2Qv6SBqY1pjlo4nHRRy7ST3Mam2MOnu5t+pHJOvJl20K+NrYxuklcrp2AspmErqmYzqWc0klwwX2twuK2d89m68ti2zqqJoXFQ3sKg7dCt8da35Mano21RvZp86MWl3b2dhFMsqmcyqmcwr207r206kF03RFRfmJKI5cGc5L6WpnpVpXVUupNs2rCD5LyS2K6Gp3JUvIZhzp5xzZlzhVQvr206r205tHNBs3RBnWg+TlRajHt3u4Naq3hTZT4mZTAVfUcipWU4q2o9klkzXCUKgUEbiUsnfkopkFsytHNBtHNBuHtIuXtJtHhKZU8+YEU4UjAeNicmZj4ufk0qfE0oi1Upll8wkWA1oXFFwpBlfFw/fFAts3dJuXtJuXtIvoJTvoJSvYFQtH1OiGJDOjY3LyYtb05C1KFk3LJ03rN03rJz3a5l3KVa05xbl2Y/rnhMvYFSvYFSvoJRw4paw4laxIlatoNbQTc2KyowRz5FRDQ5omQ3vH1GwYJJwYRIwoFEx35BxHlBgU8qu4ZZwopbw4pbw4layJBiyJFiyZFiroBbMy0vLycmREJOOjE7YzYfi00nl1UuoWlCwH9NsWQ2m1kyckgoxpBjyJFiyZBjyY9hzplqzplqz5lquotlOjIxNS8xRUVYaU1OWCkUSyEOXC8WglA7qWEyaC8Tcjkbfk0wl21LuYhf0Jhqz5lq1J9x1KBy1KBzy5tyQjYxMTA3Q0ddgVlPm1MohkMcTSEPcUIqgkMbazMWlU8mm1gzSioaYT8m0J501aBx2qh72qh62ah9mXVWaEpAaEo9VUVIRzMtlFozjFxCwIpduYdSxJNZ0Z5g2aVm3alxnGxOVjEcyJpy2qd63q+C36+D262EYVJKYExUc0YtZz8mTTEihU8zUzgyxpJk1aRk16Rg1p5Y1ZZNyIVIk1UzVCoXxp14366D5LWM5LaM4bWKXVBNTEVWml00hUojMBsUTy4ZSDMvmF4/tXE6t3M9unY+wHQ9xndChkglUCUUzaWA5LaL6byT6byS57yTd2dbOzVAhEclfkAcLBYPMRoMOikrbDkhm1Qvo141vHxJrWU3ml46aD4pTDcrqY9037SL7sKb7sOY7sKboIZvJyIoWTAgaC8TLxIJSyIPOCEifkYrejsWdTkXo14ugEIdvbWnhYJ7ycq/k4t/1a6N9Mqf88mf88qf3rmVTD00OBwPQSIRJA0GPxkKLxMNWywXiEcmfkIjk1Qsdz8ai390fHpwo6OZsK6hw6OC9s+m9tCm9tCm9c6l4sCdzq2M1reUqI5zc1pGZU04YUk5ZUw7a046g2VNn4Jpn5iHiIZ+qKefvbuvxKKD+saY+dSs+dSt+tSr+tSs+NSt+tSt+dOr8s+m8M2l78yj8cyl8s2m89Cp9dKqvqOEpIxynIhwpo9z77OGAEhDQkJBQDk5Pz9AQUBER0dQSABgQzSAvnFt4YqSvc7//XO/kUxiezwuM6f/s2xCBf///5sAdP9YllVyEgtu//////YA/////wBz///ePFAAAGf/2///AAA3+//zAABcSeERGQAAF/+BAAD///8uAJn/////sgAAAAAA/////////+yemxIAzP8AAAAAAAAAff///xuMkIlXGQBzAAAAAAAAAAD/////igAAAAAAAP8AAAAACAAAAP////////+KAILj/wAAAABGNSAA///////////S////ZgAEDHxrUQT//////////////////ylHvaKDK////////wA3AAAAAHz/AIHv0ZX/////////AAAAAAAK//8EuP/8sP/////////////mw3f//zbu///E/////////////+v/////D9T//8Fl//////////////9KxexuoP//lgD/////////////////ZZow/79CAAApAP//////////7f90iA6BHQAAAAAAAAAAAAAAAADB////AA=="], // backpack (Backpack tab)
  ["__skip__", "tGkxoFYjn1cin1YjoFYioFYin1Yin1cin1cjoFYhoFYhn1chnlchnlcinlcinlcinlcioFYhn1chq2Apo1soo1ooolspi1IlfE0mhU8kiU8kdT8WfUYdhFEnflErfFArZjwecT0agkshgVAmgk4lmlkoolwnolwop2Erp2EtoWEwbFxKwbKY2cCdxayGoXVTqnlX2L+f6tS069a238etrnpVxaF93buY27ycg1YypmEspmEuqmcyqmc0mmIzVF9jo56U8de48da1z62IpHJQzq6L58ii7NGx7s+tsYBionVb4L6c5MCfkWhIp2c1qmgysG07rm07nGQ7QUxUg4F/4ryX4byTqn9ZnW5OrIBb0qJ037OI3rOJonBNsXZSxY9jyJVsil06rGw8r206tHRBtHRCqW5CTlBOgXV4sHpSom5LakImVSUQazUWllcsol4xkVUwUSAJdTcWf0UgfEQie0slsXNCtHNBuXpJuXpJtnpKc1U6W0Q3UTAcKyEhXT00jFw2ils0kV0xnWc5oG4+qnpIxpVkrIZia0Yoq3NHuXtKuXpLvoJSvoJTvYJRun5Rk2hEPzY8NC0zUTo1ypVc2a9w3LFy3LFx3K1n2qRZ05pWtX1QkGE5vYJSv4JTv4JTw4pbwopaw4lbvYhbSTs5JCUpSD9HOjA6kVk1tXY+vH1Evn9FwYFGw3pAyHlAlFkvpnVMwYtaw4pcw4pax5FiyJFiyJFiu4phOTExKyUgQkBLPTZFUy4cgkcllFIpkVs1xolWrWIypV41aDobu4lgx5FhyZFiyJFhzZlpzphpzplqxpRqRTg2MCwrQkJUYU1YZjMaSiELUycPb0Izq2Q3cTcXZS4TilIvgls7pHhSzZhrzplq06Bx1KBy1KBy0J5yUEE5LisxQURacVZXm1QpkkwhXCgQWzQii0wiYywNjUsloVsyZDkkRSgVtIhh1Z9y2qh72qh62ah8pX5fZUc9bEo6WkpJPzAxiVMvhlQ6wYxfuIhUw5FX0Jtf2KNk3aprwY1pWDEdnHRS2qd83q6D3q6D3a2Cbl1QWEhSd0k0b0QqQScaiVQ0TC4otYVf1KFj1qNg1aBa1ZdQzItKsG9CVScUmHFS3q6F5LWK5LWL47SLbF1TRkJZj1Y0mVsrLRgQTy0aRjAnhFI8tG87t3M8unU9vHQ8xXZAq2M4Th0NnnhZ47SL6LuR6LuR6LuThnJhNzZCeUMnj0ohKxUNMxsMNiQkXDQllVEspFwxsXFFum87n2A5hE4zQSgehnFbzqiD7MGZ7sGZ7MKaspV5KCQoUC0hczcXKg0GTiQRNh0ZckIwejkXeDoYik4nl04cmYh1mZaMwsO4o6CWsJR688ig9Meh88ih5L+bVEQ4MhsTQx8OHwsFPxkKMhQKUSYXi0kli0opgEgmk04eZE0/nJyTo6KXs7KnoIt09c+l9s+l9s+k9c6k4b6awqSEzK2Mp4xwbFRBWkIxVD0tXEEzYEIwb1RBj3BUiXlmo6KYmpiPvr+1pJF++MWZ+dOr+dSs+tOq+NOq+NOr+dOr99Kp8cyl7cqi68ij68mj7Mmi8Mul9dCoyKqKo412k4NslYRs06iFAAAAAAAAAAAAAAAAAAAAAAAAAAA2AAAqUjMksHEfJjDOulVCXQceayQAAI7///8YGP////8A////byxZAAAI//////8A/////xcG//8JGzwAAAD/1f//AQAI6P//AAAwUHQADAAAAP+XAAD///9UFmj//////wAAAAAAuf////9qem0ZAAAUAP8AAAAAAAAAIv///wCoubOGPQIAhQAAAAAAAAD/////sAAAAAAAAMEAAAAAEw4AAP/////////VAHiN/wAAAABNQTMA//////////+Q////7QAHEoZ5XzL//////////////9b//wBMyrCQAP///////wATAAAABQD/D4v93Kf/////////OgAAAAAAY/8owv//xv////////////fTu2zY/wLu///Vr///////////////////bXX//8gA//////////////+hb9KRI///pgD///////////////99VKgb/8hNBgBoKv///////////3uHmh6OKwAAAAAAAAAAAAAAAABt////AA=="], // backpack (pack tile)
  ["__skip__", "Qn6/J1SQJE6IIUqBH0d8IEN2LEVsXW2DMUFbeYWXRlVuQVFpfIeZLkVmH0R3IEd9IkqCI02GJFCKMGSiKlqWLFWQKVGKJk2EJEl9IkV5PlRzz8/QmpuelpebwMHCwcHCkJSVm5+tIkRzIkp/JU6CJ1CIKVKMK1WRMV2YMFqULVeNKlKHKE1/KEh1KEJhurvBrK2tYmZsw8XFycnLW11lqK+2KEZxKE+BK1KHLFWLLliRL1qUOGKcNV+WMVyTMFeJUmRimqKejpaKrrCjf39xxsa9oaCSm5uOxsfAlJN2dn1RME97LliIMVqPM16UNGCYO2iiOmWcNmKVN1l3p6hsvL+tuqlrsahmradkp6FirKZkrqdlqaNgta9LwLk+WmlXM1yONl+TOGOXOWabRHOtRXOqRHGqaXls5OOe5N636cp46M956d2D5+CA5uCC5dpv1LxBxKgj59lNxMJJSWuKRHGnRHKoQ3OpTH21TX21THurqqxi9fnM+Oav/tyC/d6A/OSC/vGO/vWP7d5gy6gcw6IU8OJN++9DipdkTnuxS320S321UoW6U4W6WXqT4tpn9Pvk+uKS+uF368xW379K9uFy/fKL7N1hupgVtpIQ6dlK+/FC4t5OW32OUoW8UoW5WYy+W4u+iJdx+PGA9vfc8dtsz6QyyJkswpIpv5Mp3sBT6tler4gSrYIO4MxD/PBB+/FDpq9hXIi2Wou/YJPDYI21v7RY+u2X+eWl+tlg3sBJtogfsXsZrXUVqnAUtIMfqHkPp3UK2b4/+/FB/PE/7OZQaouTYZTEaJvLX4Wlv4gr4J4n+8dL/MtL+85Q8NBXvpUspGsSpWUSpmEPpmcMpmwI07I4/PFC/PE/9OY8f5J+aJzKcKPRbZ7Jg3hd2I4X66ss/ctL/ctM/ctM+tNW27ZJqW4UpVoKp1kFq2EG1LA4+/FC/PA+59Q5co+McKPSeKvXeKvXcpy8mnhD3ZAY9b4+/cpO/ctM/ctL+81O9M9ZyJEysWkR2rJC+upQ/PFB+Oc6sapKdKDBeKvZfbLbfbPdfbPad5atrYA04psc/chK/ctM/stM/cpM/ctK/NFU+dRX+s9L/OVD/vBA59c0epKDfbLafrLbhLrghLvghLrhg7rdfY+XxIYl7q0u/cpM/ctL/MtL/cpL/MtL/8pK/ctN/c9I+OQ8u7NKgK3IhbrhhLrgi8DlisHmisHmisHnib7hg4Z50Y4j9bo89b4/8rY377Ax66gq6aIl5Z0e3JYfz6osgpJ5g7PUga/QhrnckcfskMjrkMjrj8nrksjqjcDejYNi040f244Y1owcy4gewIIfs4IvqYI+iXJMuK6Zl52Ym6GhrbOwgp+xls/xl8/wl8/wl8/xl8/wls/wjsHdhZOPh42Cf5SYfZ6tiK7AjLjQj8DceqG3Ul9iwsO5wMG2mZqSY3uGm9b1nNX0nNX0nNX0nNX0ndX0ndX0mtT0nNTxm9XzmtX0m9XznNX0ndXzeaCyr7WvkJKLZ2pmnJyTkqKnm9b6odr3odr4odr4odr4odr3oNr3otn5odn4oNn4odn4odr3oNr3otn3eZmog4yKgImIe4WEjpiYb46dAA4rSGR5bVOZsGRxtnd6Xkk5PABoRUBQZ3xL/////////5VnXltumltLSldxktf//5f//7X/qnFiaXeTOEBCWZz////1////////k25nanQRHjaR///////////////NZVtXUQAAAJn///////////////8gAAAAAAAA//////////////////8AAAAAAAT//////////////////xEAAAAA/////////////////////wAAAAD/////////////////////IwA2AP////////////////////+rEnQz/////////////////////1ZTrZQB////////////////////CpDavokE/////////////////2+UuP/hp11m////////////////F8Pq//yuaA///////////////8ImVdr//6NMDwD////////////ZnGzNP//wdiAAAAD////XUwAAh/+oyp1W/5wcAAAAAAAAAAAAAADspP//wmiqAAAAAAAAAAAAAAAAAP/////hhg=="], // VIP points
  ["Mystery Points", "fzvJfjjIfzjHfzjIfjjHfjnHfjjHfzjHfzjHfzjHcDKqdjW3fzjHfzjHfzjHfzjHfzjIfTjIfzfIgTzKgzzJgzzJgzzJgzzJgzzKgzzKgjzJgzvIgz3JcTaoeFk8ZTtlgT3Hgj3KgzzKgzzKgzzKgT3Kgj3KgT3JhkLLhkLMhkPNhkLMh0LMh0LNh0LJgkHFaDKIb0Upso5Ah2k+bDaUhULLh0LLhkHLhkHLh0LMhkHLh0HLi0nOi0jOiUnOh0nHh0nIfkW5ZzZ0d1MvupwrnG0J5bMU2bMrmXAdaDlZgUW+iUjNiUnOiknPiknMikjNjk7QjU/QfEa0YEI6el9Qg2Exyacm27YnxpYQtH0H3qUUnHIU28c8xqUndE4qcD+Me0axhUy+j07QjU7RklbSk1bSj1PLYT00ongOvIwHvIgHw48P27RC3LVPxpY9zbA6i18OwJ4qxZwkrJZGqpNBfmI0f0uwk1bSl13Vl13Ull3RbEQ5zKQS2rEd06kd6tE5s3s9nVImmlAhzaRU589BypMOxpEH6tVJ0bI2lWgLbkKFmFzVnmXYnWXXlGDHh2Mfz6EXo20Kw5QS3r8n6NBM6dJPxY1MqWk02bc7t3wMvI4Xxp4rlWEMZUJDk17GnGXYo2zZom3af1Sds44etoURyp8Y58ge5som5csv5MdVq2YxxZZR6ttV4slQ0bxIzZ4iZzoOjWC5oW3Zom3ZqHXcp3TccU5syaEgsXoL4Lcd58ce5Mgh2rdWpmUxz6ld7+Bm7+Fb1L5F5tNWv4oRYzkponLTqHXdqHTarH3dl225elElvZUW48Qw48Ew2KsW5Mcm5spl7dpx7t5b7N1X38lU0LJM5c1XsngJbENNq3zbrXzerXzdp33PaEkqmWoHs44Y18I4rncR6sox7dthpWMz3sNn7N9X7eBYuYkgvpIuuIkSo2oGdVJssoTfsoTgsoTgsonaaEtkXTsMd00Gx6Mgz6kxvZMo7dlY1a9T7thV6tZU3MNI1rQ22LIk4so3towZg2CEt4zjt4zht4zjvJPltY7alXezcFJvcUwTxao44sVLyaJAw5Qg1rMq4MdI79hM6MMt4qsVxJAXwJMagl49t5HbvJPivJPkwZznwZvowZvou5fgimyaZUEeqoMhqIEe6tZQ5sY44bIe0ZYKxH4JpWcKfE8rclVOZ01Oro7OwJvnwZzmx6Lqx6Lrx6Lqx6Lrw6DmoYO3XUAtn38k+OxkwI4cq2kKhVEPdFFBiW2QtZPTvZ3gv5rexaHpxaLlxKLnzKnszKntzKntzanty6nuwJ/cq6GswLqgq5phwLSdloaEooa3pZSzxL3Cqpm1tKa4wrzBmYqmxr/Etqq50K7uz6/vzq7u0K/v0K/ur5fA0tDIo5+UkoZpvbu1oZWoy6vnxb7ChnqPu7e2wb+5vLuzlo2X0M7GqJ2o0rXw07Tw07Tw1LTx07XwspzF0M7Gu7mykYuRl5KYxcHBsJ29vbe/o52ktK+uy8vDqqijqKCooZqkzszI1bT017rz1rry17nz17rw0rbtuKfFvbDGs5/BwrTItqPEq56wtKHDwLTHuqXLuKfEwbLIs57Dv7THtZ/IAAAAAAAAAAAAAAwAAAAAAAAAAAAAAAAAAAAAAAAR/+IAAAAAAAAAHgAAAAAAAAAApv///3IAAAAAAAAVAAAAAAAA+P////////8AAAAAAAAAACX////////////////AOwMAAAAAAP///////////////////2AAAAAA/////////////////////wAAAAD///////////////////8AAAAAXf//////////////////AAAAAAD///////////////////8AAAAaAP///////////////////wAAAAD/////////////////////Bw4TQf///////////////////8ktMj+XSQD//////////////////xtUZcGukkVw////////////////AHyM6s2oh00A/////////9sACxt3j6j/4LGLbAAAYqxRxRAAHwAAZizStf/bnXpdAEJC/wA3AQD/ACxDUeqM/76BYUwAFADYogAAADoAFxUFMPzLfVhMQRwAAAAAABcAAAAAAAAAAA=="], // Backpack tile
  ["Lucky Gear Chest", "0H5HpVwmn1Ygn1Yen1YgnlYfnlYgn1Ygn1Ygn1YfnlYfnlYfnlYenlYfn1Yfn1Yfn1Ygn1YgqF4m1oNMpVsnoVomoVoloFoloVomolomoVomoVoloVomoVslolomoVomoVoooFomoVonoVomoFomololoFsnqF0ppV8qpV8qm1sslloqmFkrnlwtol4spV8tpF8ro18so18sol4sfEojbkIhc0YiekkjglApllkrpV8ppl8tqWUwj1oxUElJTE9VQ0NHTkY+bF9ObVA4a1I/cVtHeGBLdmBMVVZPSUpLNzo5JykoZWRebmFNlVwwqGYvqmo6U0U8S2aFWHWZWniaXG+CgIZ9lZeMwsS8zszCyMW6q6ueqaqctriqwsG1nZ2USExFg4d8cFtFp2o5pmxBRktVbIWjorvYqcTfepe2hZOXsriuyczC5+bc1tfNm56TpKaclpiPm56TzMq+iY+FU19aXmRdk2E2q3NGQkZPepKul7DNo7/Yo8DaaYacfYyGjpmU3eDZ1tjSu723uLq0g4uGTllYmp6cio2HMz0/MjY2kmM9tX5QRkhLaYKfmbHOrsngttLrfJq5QVFYTllatbe0sbOvqaqmiI6MRVBUYmlunZ+hZWprO0hLT1JQoXFJvodZUUxLaYGgoLrVqMTdpMDZfp26RFdjbHp7oKSkoaWlnJ+fXGVsTFlkjZOaj5WYUlldMTpBNDQwsX5Uxo9hallMSWB+j6rHqcTdrcrhh6fBPE5dQk5Wh4yPl5ubh42PTl1uZXmQcYGReoGHSlJXQk5SPzs1votfzJdofWRQRlp2SmGBWnORkabDiqHAPVFrOEVNYGhrZW1wUV5lSGJ5udDhX3yVO0xcLDhDPktQS0U8ypZp0p5xjG5SISo0PE5pXGd9bmtyX11mKzpaSE1dMz1GQEpWPUpaPFdymrLJXneQWWRyHyo2Nz8/TEAxzpxv2qV3zJ93VEQ3QURKa2JdgXNqcWtjGh0sIBcYKikuaG10b3aBVmF1ZXSJeIOQe4GJOEFLQzs0vJJu2KV3yZ54a1M8R0E6X1pUwLiwwr+0kJOQXUg8SDMmOyofgW5RoY5wloyAjI2Si4yTbnJ5Nj9EXF5XoH9h266DeF4/XEo2cWVYp6OZs7GokJSQRj46STMeUzQWfEwjomImuXEu0qZepJV2Z2prSlBRQUlKPUhKTEM43rOJelw1j2lBw7ao0sm8Y1hMcl1OWD8tSjMhVzkhj2I2iG9ejJKGr5t1jmtSSkZFKS8vMC8tNjYwaltI4biQjW1Jo241oXJOd1pEbVhJKCEcSDY0Wj8xTTYpZUs7XV9rSF9mcWReYkMzaE8+qYtvspR6mZGEt66e1a6L17OLhWI6k2AuazkXVjomkntkRjk9PiwxQCkiQi4oemhbmIZsh25Xa0830K2L78Wcnot1vr2wt7SmyaeF9cyk3rqUpolmn4Fh2LaT7cigjnVeW0AwWjclUDEeYk07clxEkHRZ4LyX9c2i6cahraSTxsW62tnMt5+G+sqe+dOq9tKq9tGp+tKt+dOs8s6o07STxqeI07OT58Wi4r+d8s6o+dOq+tOr9c+qwqaIm4Ztn4541ad/AJLN1dPY1tLU1tfZ2tbV1NHKggBijZ2pq6uss7CxrbCqsKyrpp2MUEhZjLKympCGjo6Nkv//////pWA/Fo3/////2f//4a+1/////++efhwA///////E6P/////////k/5+oAAD/////////////6P3Z4v+3/9hRAP///////9nz/////8D/7a7//zsA//////////////y9///s7P//AAD//////////+zs2f//2NL///8ADrj/////////ucCy////xv///wBFcP//////////////////////PYUu//////////////////////9qv2f///Cn9//////////01P//ALV3////u7+Z/////ztvs7X5//gA9Jb/v4ifmv///////wAZ////////uHii4f////////+jRP//////+v8ofZj///////////////9yAEmN397/////////////////AAChfJR+/xPk/wAA/////////wAAAExh/RiqGwAAAAAANJ07AAAAAAAAkv//AA=="], // Backpack tile
  ["Mythic General Hero Lucky Box", "smgwolomoVsnolomolonoVkmolsnolsnoVomolsnoVomoVomoVsnolsnolomolonolonolsnolonolsnqWEspV8rpF8rpV0rpF8qpV8qpV8rpWArpV8qpGAspF8uo18upV8upF8tpV8rpV8rpF4rpGAspV8spWAqrWUxp2UwpmQwlVwwek0pj1gxh1YvoWIzfE8uY04/YldLbF1PemVPeV1EelY6clM7cWFQdFE3c1xEe1Arr2s3pGc5XUMwTlFZa3iEbXN5iZSbcm1nRmh2QnyUOniTQIScZZio1dvb3N3VqLW5UoOZUoSYbqCzrbays289hFY2SFZpLWSDNGSCQWmGfo2d4+3viL3PIXyUKYqfUaW2Y8XVhLnD9fbz8PXyWJSpJoeiJZmzabXHtnZEZUw5MFlzB1p7BFJ4BlmBNWiKtcbRzuvznuLlaMfWb8rZcs/dUbfL3+vr5ejikrzKG32cEn+eO7bPuntKYk1CJFVsCE90BUdzClWGHmGOi52x8vXxqdvfP564LJezKZKvMLHMrb7EwcfFlrfDHoSmGYGkJrLOv4FSZFFDKFVtB0xzBENyEleJGmCPWXqWxs3Nlb/KHYanGIWkFoamK7bRnrS7uL27krTAHY2rF42tJ7bQw4hWcFdFMVdtCFB0AkRyEFeHGGCPTXaUt9PhlszcHZGsGJWxFZS0LbrUnbK6sre1irfCJq7IHrDKLsLYyY5dhmVMPlZrKmGAE1Z5EluGFmGPSHWSn7TCjL/NIq/KLr/XJ7fUQMLYorO4rLCupMXLmNbio8/Yib3KzpVkkG5PSFhoW3GMVnKNRm2JNGWFTm+JpKirpL/Ek9jgqdDXpMrOm7m/oquppqmoqauqo6qtzN3gmZ+k05tssIVfR0BAS2B2TmeCXnWPYXiSY3eOpbzJq7rAlp2eu8zPvc7Pl52dnqKknJ6dh5COhZaZusjMho+W16Fz0590iW5YRlhrG1h0IFl3Ol98XXCEmrbDnrS6d42WtsLFqsPFWKa0Xp2rc46PzL6vs62ZlZSEjpqd3Kh72ql9knZgRFlvD1h4BFV8DVqAVXGJiI+YaKezSKK1a52rRai7FJ21JZKrmYF2+NfC+9y54q1l0pxT4a2CxJx3S0hJN1ZyEFh1BE91B1B4U3OOk62/YKi8HZq3FZewF5y3E42oIpKqYmNc4aJx77+I4KxZ36hN5bOItpNxS1JiOkxhL1BnJll8Dk9zT3CNncDRbLfIGZ22IZ+3Oq3ATY2Za29mqn1P4KZP4KhQ36lN4KpO6bmN1KyHYFRLPTw9ODxDS1hxP2F/UWeBnaauoL/Fh73Eo72/pqyto3dU0Io93aFG3qVK3qdL3alM4KZM7r6V6r6V2bGMvZt8uJl7bl9USlZscn2Oqqusm5uaj5COhIKAbGJZkVo+vnw7255E3aVJ3qhL36dMyo1U88Sa8MWf8cSd78Sc78Oa0K6MVk5LYWRrfXp2aGRedmdWlH1jvJt8mnlhjEwn2Zg+wnU2yYlJ0ZRJnX1t9sme88uh9cuh9Myh8syi8smf1bOPl39moYluyKmH5L6Z78ef8sqg3LeSf1Iwr2tBilRId09Ij2hgnYJtAAAAAAAAAAAAAAAAAAAAAAAAAMoEAAAAAAAAAAAAAAAAAAAAAC25/wAAAABZAAAAJnuAXxcMM3JE+P//AAD////a/4L//////////7qUGAAAif//////////////////pv/yJQD///////////////////+X//+2APT////////////////1/03//98A4////////////////2+xJf//7ACy////////////////T2I4////ADv///////////////8zEnGohAAwDf///////5v////nfAAAAAD/AGIA/////////8w4//sAAAAPAIYhknM7////////wZOTkNWZTVcAPADHsyX//////4X//8T///9j//////Q0////////0/////////+32P///wD/////////////////2fr/////jP///////23J/pEj//He7v/////2LQAA////QmWB8P///8bM8P///9l5Qx4A////////Nv//x//d/7nvbEEtIgsA/+wAAAAJAP//////xg=="], // pack tile
  ["Mystery Points", "jr/wjr3wk4Htkk7ggTvIgTzJgTvKgDvIgTzJgDvJgDvKgDvJgDvJgDzGazOTc1NBZjSDgDzHgDvJgDvJjr/vjbvwlXLrkEvahUDKhUDKhEDIhT/Jhj/KhUDKhj/Khj/Igj/EbDaOckwyr41HcE1Kej6zhUDKhUDLjMDvjLnvlHDpklDciEfNiEfNiEfNiEfLh0fKiEfLgkS+aDd/akM9l3ElpnUM260puZItcUYwbDuOh0bIjL/vjLnulXDpk1Pdi0zPi0zPiU3KaDx6bklubEhpd1Q4s5Ms3bwzz6UgtoEK2aYVzq4w2b85lm8faTxYjb/wjbntlXDpl1ffj1HRkFLSj1HLYDpYj20nrokvvJAVx5cTuIcHzKEl1KgwsHwWlWkUo4Ac48o/tZAtjb/wjbnulXDom1vglVnTlFjSlFnTa0F+jWQK1KoSy58RzqIX5cVOvIM/s3A3x5RM6dBatpMmsn8VxpISjb/xjLnvlHDonV/immDWml/WmmDVbURpyKAhuYkSu4sWwpcW685OwZBFw5FQoFQkwJBH3784x5ELwY4Gjb/xjLnvlHDnoGXjn2fWoGjXnWfPck5D2rEll2AD3rck4MAl5css5s856dRTtHg+u4VC17o6vYsgvZgujb/wjLnulXDppGrkpG/ZpW7ZlWS9iGUr06kdpnIJ6Mch5cgg5cko5clKwo5Iol8r4sRl7d9a3MdP18BJjMDwjbjulXHnpm/lqHbbqXXbg1qWonkkypYRzZ4U58Mf5sYg5ss0vJJLwI5L6tJs799f7uBbzrdC5dBXjL/wjrjvlXDoqXPmrnzdmnG4ckw1qH0P4MU06c4+z5sR5MIh5MpC4sBx695l7d5Y5dRT1LtM0LNP3r9RjcDxjbjulXDorXjoroLWZERKj2QNm3AF2cI7qn8V0qQk7NVF3L9moWYw7dpr7N5Z8NxZs4QYwJAkt4oSjL/xjbjulXDosHzptIvfgWCLVzkfbUMJn3cO38E4t4wh07U+7NZp0KlB79xX5tJP1L0+2LQ227Yn5co8jb/xjbjvlHDntIHrvJLjto/dnXy7fWGHYj4ooHsg5s5QxJ4x0qxPwJMM27s65M1L7NNI58Mu4KsXxZQYjb/xjbnvlXHot4bswJvmwJrnv5rmvpjknn+4YEE8j2YWso0myKk44cU758Y23bMe1ZoOxoEIsW0MgFAhjb/wjbjvlHHouoruxqHqxqHqxqHoxqHqxJ/msJDNaU5UckkM079G9OFXxosRrWwJh1UPakkgZUxUiG+XjL/wjbjvlHHovY7wy6fsyqfsyqjsyqjsyqfsyqfqvJzacVZX3cRP2KYfg1IVaEs+oZmSxMK7kIuOpKOhjr/wjLnvlHHowJLvzq3tzqztz6ztz6zu0K3uz6ztza3sooerrYQvo3YhlXiTsJTJgHGNcG9txMS4xcW7jb/wi7nukXLjwZPy0bLv0bLv0bLw0bHv0bLv0rLu0bHwy63omn6Vl3yVy63rvKHXh3yOwcC6fHtzxsa9jb/xjLzvhXzYtIDw1rX11bbw1bfx1bfx1bfx1Lfx1bfy1bfx0rTt0rPt1bfwtJzJqKSltLOrlJKQkI6LAAAq3f////////////////////8AAFzq/////////////////////wAAYtP/////////////////////AABgxf/+//////////////////8AAF694Njp//////////////nNAAAAXbC8taz//////////7v/V5YpAABdoqeXhf/////////M/1DKcUQAAFuWmoZ8//////////+5U5IlAAAAV42Gdcr/////////sv9411wwAABYf3Ne/////////7aVxvLWKZoAAFRvaLf/////////uP//10wAQgAAT2Rj/////////97////4nwVCAABTVzj//////////8j//6ODl5YAAFtNKRKk///////N//////m2DAAAXTsEAAAAqv//////////5ff/AABsKwAAAAAAIf////////////8AAHwXAAAAAAAAAP//////HVeAwAAAlAAAAAAAAAAA8////wX//3z/AADMAAAAAAAAAAAA//8AAP8A/9MAEv9MAAAAAAAAAAAAAABdwk3/eg=="], // pack tile
  ["Lucky Gear Chest", "sWUvn1YhnlYioFYhn1Yhn1YhoFYioFYioFYioFYioFYioFYioFYioFYin1Yin1Yin1Yin1YioFYiplwoolsmolsnolonolonoVsoolsoo1ono1ooolsoolsnolsoolsoolsnolspolopo1ooolsno1onolsnolonpmEtpWEtg1IseE0qdEcjg08oi1Mon14unV0tmVsqmFormFstYz0hPS0fSTMgTzUgZkUsfFg6n14tp2AsqmczeE8xRVBhSVpyR1dqS1VVgIB5Y1hKd2xgiH90kod6i4J0fHpxc3VyampnSEtKP0NCfn90ak0ypWY0pmk6RENIUWyOboqraYmrXnWRhIyEl5uPxMS81tLJ1dLHoqOWo6WXp6mbsrKkz87CeHt0XWZdh4qAgFYzomo+QUdUcYmnnLjWr83ika/Mc4iVrbeswse/6eff4+PZoKOZoKKao6afh42DsLGpurqwR1FMTlpaVUAtqXNHO0NNf5m2oLnUpcDZosDZboyqaHd2anNwz9LL0dHKxcjBtbaxiJCMQ05PeH1+nJ6bOEBCPEdMVT8qtn5SQUNIaICdlq7LpMDYsc3mhaPCQFJcSVRXoaSira6qqa2plZiWQ09TV11ll5qchIeHKzQ6WWVqbFA3wIhaTkhIX3iToLrWrMfgqsbdhKTBQFVicH+BjpKSoKKhmJubcHd8P05Zh42YkJSZdnt+KzU8Lzg8gF1AxpBgZFRJSFx6fJe0pMHdqsffi6rFPVBiPEdMeH+ClZmbiY+RTV5sZ4CWaH+Tb3qDVF1jMz1FSVNVlm5NzZhpc15NQFRvRl5+TWaGi565h5izRlt4P0hSTlheWmJnTldeQVZtobvMgZ23QVNnLTpJND9IPklIpXtZ055wj3FUICQpPVBoXGd7bGluXVdZKjdXQURRNj1HREtXSFNgM0lggp60a4SebHaHMjtGKTI6Ojgxq4Jf2Kd7yZx1UEQ7PD1AbmVbhXdshnpxGiExJBobHx0fXmJpcnmCYGh3Ym2Ac32OfoOOUFhjKCsupoJk1aV5vpVykYR1paSiZWRjp6GctLCnkJWTXUxAUzopPCkefGdHpo9moZN7ioqKio+Ue36EPURJU1tbcWVP1aeAm5KK9/j3/Pz6+/r7+fr5x8fHOzYyRzAdTzAUdkkgnV0jsmopy5VMwKh6aW5uT1JWOEBDPUdKMDY1tJFxPjQrp6Siw8XFbWxobWxpn5+eTUVATTUiUTceiWA0iGpUgI2KraGCl3RWXE1GKTAzKywsODQxV01A0KmEYFFBSTckOy8nSDgsaGRfHBwbIBsYWT0xTzYpZEo6W1RaRV1oaGhjZEQ2WT8udmVVnZeLhoBzs6qcqZB4f3Nn083Ktq+qt66p6efny8vMUU1VOys0PyoiOyklZ1VMsJ+CmYBnVjomsZJzuJ1/vbqveW5gkY6BrZ+MlX5nm5mW4uLi5OTj9vb13NvcV1FLWEA1ZUEuVzQgWEMzdGFJc1tCyaiH8sui3LuXtbGmf3hsxsW4k4Rv8smfnIRsbFpLWE5Cd3d2aFxMy6+Q0rGQvqGCyKiI48Ge27mX7Mmj99Kq+NOs6sein5B8i4FxlI9/qJN6AAAAAAAAAAAAAAAAAAAAAAAAAAARAAAAAAAAAAAAAAAAAAAAAAAAAAAAPlp6IwAAAAAAAK3///9xEAAAAI3/////9JST0eDU4e3J+//mTgAA////////////////////57b/AAD/////////////////////4NnBAP///////+nK////////+P///8wA/////////////////+X////bOgD+////////5/3//9H////s//8APKL/////////xP/0////++H/6wB5Zf//////////5f//////////EbAA////uNv//////////+z///9C9o///41ISP///+av8vPe4f//M/9fYfa+ts6m////pgAujcuu/9E5/7P////////////0fAA1rPr///+y/+z/p6qK/////7F0DTb/////q//V////9f////////////+9ak7/lFb/mG7/+P//////AGH/AACwV4/tAGz//////////////wDHUFNj/1//R///+f8AAAAAPwB/z9x9H40cBw=="], // pack tile
];
let SCAN_PIC_BUILTIN_R = null;
const scanPicBuiltin = () => SCAN_PIC_BUILTIN_R || (SCAN_PIC_BUILTIN_R = SCAN_PIC_BUILTIN.map(([n, b]) => ({ n, r: scanPicFromB64(b) })).filter((e) => e.r));
// The closest item to a tile's picture: { name, dist, next, icon (only a site icon
// says so), skip }. Taught lessons with a picture (`p`) count like the built-in ones.
// opts.only: names to look among (Island Ingredients); opts.noSkip: leave the
// owner's "Skip" lessons out (packs).
async function scanPicMatch(p, opts = {}) {
  const icons = await scanPicIcons().catch(() => []);
  const best = new Map();
  const put = (n, d, icon) => { const b = best.get(n); if (!b || d < b.d) best.set(n, { d, icon }); };
  const ok = (n) => !opts.only || opts.only.includes(n) || n === SCAN_SKIP;
  icons.forEach((e) => {
    const n = e.n[0];
    if (!ok(n)) return;
    let d = Infinity;
    e.pls.forEach((r) => { const v = scanPicDist(p, r.c, r.a); if (v < d) d = v; });
    put(n, d, true);
  });
  scanPicBuiltin().forEach((e) => { if (ok(e.n)) put(e.n, scanPicDist(p, e.r.c, e.r.a), false); });
  SCAN_LEARNED.forEach((e) => {
    if (!e.p || (opts.noSkip && e.n === SCAN_SKIP) || !ok(e.n)) return;
    if (!e.pr) e.pr = scanPicFromB64(e.p);
    if (e.pr) put(e.n, scanPicDist(p, e.pr.c, e.pr.a), false);
  });
  const list = [...best.entries()].sort((a, b) => a[1].d - b[1].d);
  if (!list.length) return { name: null, dist: Infinity, next: Infinity, icon: false, skip: false };
  const [n, b] = list[0];
  return { name: n, dist: b.d, next: list[1] ? list[1][1].d : Infinity, icon: b.icon, skip: n === SCAN_SKIP };
}
// A tile the old match doesn't know: the item picture's answer, when it is clear.
// { name, skip, sure: false } (always "please check": never a silent new reading), or null.
// A clear answer: the picture explains the tile far better than its plain background
// does, and no other item comes close.
const SCAN_PIC_OK = 0.6, SCAN_PIC_GAP = 1.3;
async function scanPicGuess(td, opts) {
  const q = await scanPicMatch(scanPicOf(td), opts);
  if (!q.name || q.dist > SCAN_PIC_OK || q.next < q.dist * SCAN_PIC_GAP) return null;
  return q;
}
// A tile as a stored picture (lessons keep it as `p`, next to the old `f`).
const scanPicB64Of = (td) => scanPicToB64(scanPicRef(scanPicOf(td)));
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
// noSpeed (the Backpack's item tabs): lessons for speedup tiles (taught in Scan packs) are
// left out; a Speedup-tab screenshot goes to the speedup reader (size by colour, type by mark).
function scanMatchItem(feat, refs, noSpeed) {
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
    if (noSpeed && /speedup/i.test(e.n)) return;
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
// The Gen number of a widget box from its "S15" label (null when none or not read).
async function scanGenNumber(worker, td) {
  const label = scanGenLabel(td);
  if (!label) return null;
  const g = /\d+/.exec((await scanRead(worker, label, { tessedit_pageseg_mode: "7", tessedit_char_whitelist: "0123456789" })).text);
  return g && Number(g[0]) >= 1 && Number(g[0]) <= 40 ? Number(g[0]) : null;
}
// A tile (140 × 140 RGBA) as a picture to show.
function scanTdUrl(td) {
  const c = scanCanvas(140, 140);
  c.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(td), 140, 140), 0, 0);
  return c.toDataURL("image/jpeg", 0.85);
}
// A Gen widget box cut out of its tile (owner, 7 Dec 2026, the method of the owner's cut-outs):
// the tile's square background and frame taken away (a smooth colour fit of the tile's edge),
// the count at the bottom right painted out from its neighbours, the "S15" label kept, soft
// edges; 128 px PNG with transparency (data URL). td = the tile at 140 × 140 (RGBA).
function scanCleanGenBox(td) {
  const F = 2, S0 = 140, B = 2, N = (S0 - 2 * B) * F, STEP = 7;
  // 1. inside the frame, at 2× (bilinear)
  const a = new Float32Array(N * N * 3);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const sx = B + (x + 0.5) / F - 0.5, sy = B + (y + 0.5) / F - 0.5, x0 = Math.floor(sx), y0 = Math.floor(sy), fx = sx - x0, fy = sy - y0;
    for (let c = 0; c < 3; c++) {
      const p = (xx, yy) => td[(Math.min(S0 - 1, yy) * S0 + Math.min(S0 - 1, xx)) * 4 + c];
      a[(y * N + x) * 3 + c] = p(x0, y0) * (1 - fx) * (1 - fy) + p(x0 + 1, y0) * fx * (1 - fy) + p(x0, y0 + 1) * (1 - fx) * fy + p(x0 + 1, y0 + 1) * fx * fy;
    }
  }
  const idx = (x, y) => y * N + x;
  // 2. the count (white digits) at the bottom right, painted out from the pixels around it
  let dig = new Uint8Array(N * N);
  for (let y = Math.floor(N * 0.7); y < N; y++) for (let x = Math.floor(N * 0.76); x < N; x++) {
    const i = idx(x, y) * 3, mn = Math.min(a[i], a[i + 1], a[i + 2]), mx = Math.max(a[i], a[i + 1], a[i + 2]);
    if (mn > 185 && mx - mn < 60) dig[idx(x, y)] = 1;
  }
  const grow = (m, r) => { // square dilation
    const o = new Uint8Array(N * N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) if (m[idx(x, y)]) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < N && yy < N) o[idx(xx, yy)] = 1; }
    return o;
  };
  const shrink = (m, r) => { const inv = m.map((v) => 1 - v); return grow(inv, r).map((v) => 1 - v); };
  dig = grow(dig, 4 * F); // its dark outline too
  { // fill from the edge of the hole inwards (onion peel)
    let left = dig.slice(), any = true;
    while (any) {
      any = false; const upd = [];
      for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        if (!left[idx(x, y)]) continue;
        let s0 = 0, s1 = 0, s2 = 0, n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= N || yy >= N || left[idx(xx, yy)]) continue; const j = idx(xx, yy) * 3; s0 += a[j]; s1 += a[j + 1]; s2 += a[j + 2]; n++; }
        if (n) upd.push([idx(x, y), s0 / n, s1 / n, s2 / n]);
      }
      upd.forEach(([k, r, g, b]) => { a[k * 3] = r; a[k * 3 + 1] = g; a[k * 3 + 2] = b; left[k] = 0; any = true; });
    }
  }
  // 3. the background: everything reached from the tile's edge without crossing an outline
  // (the game draws items with dark outlines; the tile's colour, its frame and the space
  // around it change slowly). Measured on a lightly blurred copy (JPEG noise).
  const bl = new Float32Array(N * N * 3);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) for (let ch = 0; ch < 3; ch++) {
    let s = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= N || yy >= N) continue; s += a[idx(xx, yy) * 3 + ch]; n++; }
    bl[idx(x, y) * 3 + ch] = s / n;
  }
  const step = (p, q) => { const i = p * 3, j = q * 3; return Math.hypot(bl[i] - bl[j], bl[i + 1] - bl[j + 1], bl[i + 2] - bl[j + 2]); };
  const bgm = new Uint8Array(N * N), st0 = [];
  for (let i = 0; i < N; i++) [idx(i, 0), idx(i, N - 1), idx(0, i), idx(N - 1, i)].forEach((k) => { if (!bgm[k]) { bgm[k] = 1; st0.push(k); } });
  while (st0.length) {
    const q = st0.pop(), x = q % N, y = (q - x) / N;
    [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= N || yy >= N) return; const j = idx(xx, yy); if (!bgm[j] && step(q, j) < STEP) { bgm[j] = 1; st0.push(j); } });
  }
  let fg = bgm.map((v) => 1 - v);
  fg = grow(shrink(fg, F), F); // open: thin threads of the outline left on the background
  // pieces big enough (the chest, the S label's letters); holes filled
  const lab = new Int32Array(N * N), sizes = [0], deep = [0];
  for (let k = 0; k < N * N; k++) {
    if (!fg[k] || lab[k]) continue;
    const id = sizes.length, st = [k]; lab[k] = id; let n = 0;
    let dp = 0;
    while (st.length) { const q = st.pop(); n++; const x = q % N, y = (q - x) / N; dp = Math.max(dp, Math.min(x, y, N - 1 - x, N - 1 - y)); [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= N || yy >= N) return; const j = idx(xx, yy); if (fg[j] && !lab[j]) { lab[j] = id; st.push(j); } }); }
    sizes.push(n); deep.push(dp);
  }
  const big = Math.max(1, ...sizes), minSz = Math.max(30 * F * F, big * 0.004);
  let keep = new Uint8Array(N * N);
  // (a small piece that stays near the edge is the frame's shadow at a corner)
  const ok = sizes.map((n, i) => i > 0 && n >= minSz && !(n < big * 0.03 && deep[i] < N * 0.14));
  for (let k = 0; k < N * N; k++) keep[k] = ok[lab[k]] ? 1 : 0;
  { // fill holes: what the outside can't reach
    const out = new Uint8Array(N * N), st = [];
    for (let i = 0; i < N; i++) [idx(i, 0), idx(i, N - 1), idx(0, i), idx(N - 1, i)].forEach((k) => { if (!keep[k] && !out[k]) { out[k] = 1; st.push(k); } });
    while (st.length) { const q = st.pop(), x = q % N, y = (q - x) / N; [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(([dx, dy]) => { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= N || yy >= N) return; const j = idx(xx, yy); if (!keep[j] && !out[j]) { out[j] = 1; st.push(j); } }); }
    for (let k = 0; k < N * N; k++) if (!out[k]) keep[k] = 1;
  }
  // 5. soft edges: a small blur of the mask; the edge pixels' colour unmixed from the
  // background around them
  const core = shrink(keep, 1);
  let al = new Float32Array(N * N);
  for (let k = 0; k < N * N; k++) al[k] = keep[k];
  for (let pass = 0; pass < 2; pass++) {
    const o = new Float32Array(N * N);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { let s = 0, n = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= N || yy >= N) continue; s += al[idx(xx, yy)]; n++; } o[idx(x, y)] = s / n; }
    al = o;
  }
  const bg = new Float32Array(N * N * 3);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const k = idx(x, y); if (core[k] || al[k] <= 0) continue;
    let s0 = 0, s1 = 0, s2 = 0, n = 0;
    for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= N || yy >= N) continue; const j = idx(xx, yy); if (keep[j]) continue; s0 += a[j * 3]; s1 += a[j * 3 + 1]; s2 += a[j * 3 + 2]; n++; }
    if (n) { bg[k * 3] = s0 / n; bg[k * 3 + 1] = s1 / n; bg[k * 3 + 2] = s2 / n; } else al[k] = keep[k];
  }
  for (let k = 0; k < N * N; k++) if (core[k]) al[k] = 1;
  let x0 = N, y0 = N, x1 = -1, y1 = -1;
  const c = scanCanvas(N, N);
  const g = c.getContext("2d"), img = g.createImageData(N, N);
  for (let k = 0; k < N * N; k++) {
    const A = al[k], u = Math.max(0.05, A);
    for (let ch = 0; ch < 3; ch++) { const v = a[k * 3 + ch]; img.data[k * 4 + ch] = A > 0.95 ? v : Math.max(0, Math.min(255, (v - (1 - u) * bg[k * 3 + ch]) / u)); }
    img.data[k * 4 + 3] = Math.round(A * 255);
    if (A > 0.1) { const x = k % N, y = (k - x) / N; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0) return null;
  g.putImageData(img, 0, 0);
  // 6. square around what's left, 124 px in a 128 px picture
  const w = x1 - x0 + 1, h = y1 - y0 + 1, s = Math.max(w, h), o = scanCanvas(128, 128);
  const og = o.getContext("2d"); og.imageSmoothingQuality = "high";
  og.drawImage(c, x0, y0, w, h, 2 + (124 * (s - w)) / s / 2, 2 + (124 * (s - h)) / s / 2, (124 * w) / s, (124 * h) / s);
  return o.toDataURL("image/png");
}
// The amount at a tile's bottom right, and whether it can be trusted.
async function scanTileAmount(worker, td, keepCut) {
  // From near the left edge: 7-digit amounts ("1,305,730") start at x ≈ 16.
  const num = scanTextMask(td, 4, 87, 136, 136, true, keepCut);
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
  let raw = res.text.replace(/\s/g, "").replace(/\./g, ",");
  // A comma read as a digit: exactly one digit too many for each comma seen, the commas
  // 3 digits apart from the end. Take out the digit at each comma's place (please check).
  let commaFix = false;
  const cm = num.commas || [], d0 = raw.replace(/\D/g, "");
  if (cm.length && d0.length === num.count + cm.length && cm.every((k, i) => num.count - k === 3 * (cm.length - i))) {
    let out = "", di = 0;
    for (let k = 0; k <= num.count; k++) { if (cm.includes(k)) { di++; if (k < num.count) out += ","; } if (k < num.count) out += d0[di++]; }
    raw = out; commaFix = true;
  }
  let digits = raw.replace(/\D/g, "");
  // More digits than there are digit shapes (a comma or a bit of the edge read as one or
  // two digits: "50,442" → 5044472): look for a reading with exactly one digit a shape,
  // from the tight cuts (commas taken out the same way) or each shape read on its own.
  let shapeFix = false, cands = [];
  if (!num.ones && num.count && digits.length > num.count) {
    const dropCommas = (txt) => {
      const d = txt.replace(/\D/g, "");
      if (d.length !== num.count + cm.length || !cm.length) return d;
      let o = "", di = 0;
      for (let k = 0; k <= num.count; k++) { if (cm.includes(k)) di++; if (k < num.count) o += d[di++]; }
      return o;
    };
    let one = "";
    for (let k = 0; k < (num.shapes || num.count); k++) {
      const sc = num.shapeCanvas(k), u = num.units ? num.units[k] : 1;
      const r = sc && (await scanRead(worker, sc, { tessedit_pageseg_mode: u > 1 ? "8" : "10", tessedit_char_whitelist: "0123456789" })).text.replace(/\D/g, "");
      if (!r || r.length !== u) { one = ""; break; }
      one += r;
    }
    for (const mode of ["7", "8"]) cands.push(dropCommas((await read(num.tight, mode)).text));
    // A tight reading that agrees with the shapes read one by one wins; else the shapes.
    const pick = one ? (cands.find((d) => d === one) || one) : cands.find((d) => d.length === num.count);
    if (pick) { digits = pick; shapeFix = true; }
    // Still one digit too many, a comma not seen ("50,279" → 504279, "2,935" → 24935): when
    // every reading agrees on all digits but the one where the comma stands (3 from the
    // end), that one is the comma (please check).
    const at = num.count - 3;
    if (!shapeFix && num.count >= 4 && digits.length === num.count + 1 && [digits, ...cands].every((d) => d.length === num.count + 1 && d.slice(0, at) === digits.slice(0, at) && d.slice(at + 1) === digits.slice(at + 1))) {
      digits = digits.slice(0, at) + digits.slice(at + 1); shapeFix = true;
    }
  }
  // Nothing read once the cut-off pieces were left out (a lone "4" the reader can't
  // see on its own): read it as before, with them (never sure then).
  if (!digits && num.cutDrop && !keepCut) { const r = await scanTileAmount(worker, td, true); return { ...r, sure: false }; }
  if (!digits) return { value: null, sure: false };
  // Sure only with exactly one digit a digit shape (a reading with more digits than
  // shapes is never trusted: a 10× number must not be saved as sure).
  return { value: Number(digits), count: num.count, sure: !rebuilt && !commaFix && !shapeFix && !num.edge && /^\d{1,3}(,\d{3})*$/.test(raw) && res.conf >= 70 && (num.ones || digits.length === num.count) };
}
// Other Backpack tabs: tiles that match a learned item, with their amounts.
async function scanItemTiles(worker, src, tiles, refs, marks) {
  const found = [], unk = [], speed = [];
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
    unk.push({ td: new Uint8ClampedArray(td), feat, pic: scanPicB64Of(td), rarity, after: last ? last.name : null, gap: last ? tileIdx - last.k - 1 : null, img: c.toDataURL("image/jpeg", 0.85) });
  };
  const t = scanCanvas(140, 140), tg = t.getContext("2d", { willReadFrequently: true });
  let tileIdx = -1;
  const seq = []; // each tile's item name in reading order (null = not read)
  for (const box of tiles) {
    tileIdx++; seq.push(null);
    tg.clearRect(0, 0, 140, 140);
    tg.drawImage(src, box.x, box.y, box.w, box.h, 0, 0, 140, 140);
    const td = tg.getImageData(0, 0, 140, 140).data;
    const feat = scanTileFeature(td), m = scanMatchItem(feat, refs, true);
    let genTd = null;
    // A tile the owner marked "Skip — never ask again".
    if (m.name === SCAN_SKIP && m.dist <= 20) { unknown++; continue; }
    // A speedup tile ("3 hr(s)" on top, type mark in the corner) is never an item
    // to teach: read by the speedup reader.
    if (m.dist > 20 && marks) {
      const sp = await scanSpeedTile(worker, t, td, marks, true);
      if (sp) { speed.push({ ...sp, k: tileIdx }); seq[tileIdx] = sp.name; continue; }
    }
    // A Gen's widget box with other things pictured inside (another Gen than the
    // learned S14 box): the cream "S15" in the corner still says what it is.
    if (m.dist > 20 && scanGenLabel(td)) { m.name = "Gen Widgets"; m.dist = 20; }
    // Not known by the whole tile: the item's own picture (a site icon, a tile seen in
    // another screen) may know it; always "please check". An item the site doesn't
    // track (a key, VIP points …) is left out without a word.
    let pic = null;
    if (m.dist > 20 && !scanTopLabel(td)) {
      const q = await scanPicGuess(td);
      // a bundle of an item read from the Summary screen (Steel, Pet Food …): never asked about
      if (q && (q.skip || SCAN_SUMMARY_ROWS.some(([, n]) => n === q.name))) { unknown++; continue; }
      if (q) { pic = q; m.name = q.name; m.dist = 12.5; m.next = Infinity; }
    }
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
      const g = await scanGenNumber(worker, td);
      if (!g) { unknown++; continue; }
      m.name = `Gen ${g} Widgets`; genTd = new Uint8ClampedArray(td);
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
    if (!amount.sure || pic) sure = false;
    found.push({ name: m.name, value, sure, k: tileIdx, ...(pic ? { pic: true } : {}), ...(genTd ? { td: genTd } : {}) });
    seq[tileIdx] = m.name;
  }
  return { found, unknown, unk, seq, speed };
}

// One speedup tile (td = the tile drawn at 140 px on canvas t), or null when the
// label on top isn't a speedup's ("1 min", "3 hr(s)" …).
async function scanSpeedTile(worker, t, td, marks, strict) {
  // Size: the label on top, with the tile colour as a check.
  const label = scanTextMask(td, 14, 0, 126, 36, false);
  if (!label) return null;
  const lt = (await scanRead(worker, label, { tessedit_pageseg_mode: "7", tessedit_char_whitelist: "0123456789minhrs()" })).text.replace(/\s/g, "");
  // The game's "1" and "5" often read as nothing, so the size comes from
  // the tile colour; the label must say "min" or "hr" and agree with it.
  const unit = /hr|h\(|hrs/.test(lt) ? "h" : /min|mi|in/.test(lt) ? "m" : null;
  if (!unit) return null; // not a speedup
  // Among item tiles: only a label that clearly says "min" / "hr".
  if (strict && !/\d*(min|hr)/.test(lt)) return null;
  let r = 0, g = 0, b = 0;
  for (let y = 60; y < 80; y++) for (let x = 3; x < 9; x++) { const i = (y * 140 + x) * 4; r += td[i]; g += td[i + 1]; b += td[i + 2]; }
  r /= 120; g /= 120; b /= 120;
  const [size, off] = SCAN_SIZE_COLORS.map(([z, c]) => [z, Math.abs(c[0] - r) + Math.abs(c[1] - g) + Math.abs(c[2] - b)]).sort((a, z) => a[1] - z[1])[0];
  const lm = /(\d+)(min|hr)/.exec(lt), said = lm && SCAN_SIZES[Number(lm[1]) * (lm[2] === "hr" ? 60 : 1)];
  let sure = off < 90 && size.endsWith(unit) && (!said || said === size || said === "3m");
  // Kind: compare the bottom-left corner with each type mark.
  const m = scanCanvas(32, 32), mg = m.getContext("2d", { willReadFrequently: true });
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
  return { name: `${kind ? kind + " " : ""}Speedup ${size}`, kind, value, count: amount.count || null, sure, score: Math.round(best) };
}

async function scanSpeedTiles(worker, src, tiles, marks) {
  const found = [];
  const t = scanCanvas(140, 140), tg = t.getContext("2d", { willReadFrequently: true });
  for (const box of tiles) {
    tg.clearRect(0, 0, 140, 140);
    tg.drawImage(src, box.x, box.y, box.w, box.h, 0, 0, 140, 140);
    const td = tg.getImageData(0, 0, 140, 140).data;
    const it = await scanSpeedTile(worker, t, td, marks);
    if (it) found.push(it);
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
    // Not known by the tile: the Ingredients items by their own picture (please check).
    if (m.dist > 14 && !placed) {
      const q = await scanPicGuess(scanIslSquare(src, box, "centre").td, { only: SCAN_ISL_BUILTIN.map(([n]) => n) });
      if (q && q.skip) { unknown++; continue; }
      if (q) { const amount = await scanTileAmount(worker, td); items.push({ name: q.name, value: amount.value, sure: false }); continue; }
    }
    if (m.dist > 14) {
      unknown++;
      const sq = scanIslSquare(src, box, "centre").c, pic = scanCanvas(96, 96);
      pic.getContext("2d").drawImage(sq, 0, 0, 96, 96);
      unk.push({ td: new Uint8ClampedArray(td), feat, pic: scanPicB64Of(scanIslSquare(src, box, "centre").td), isl: true, placed, rarity: null, after: null, gap: null, img: pic.toDataURL("image/jpeg", 0.85) });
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
    const known = await scanItemTiles(worker, src, tiles, refs, marks);
    // Nearly all speedups: the Speedup tab (a stray item match among them is dropped).
    // Otherwise the few speedup tiles are saved with the items, never taught.
    if (known.speed.length >= tiles.length * 0.6) known.found = [];
    else if (known.found.length) known.found = known.found.concat(known.speed).sort((a, b) => a.k - b.k);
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
  // The Summary's Speedup tab: its totals per type are only a check on the Speedup tab's tiles.
  if (/speedup/i.test(text) && /\bmin\b/i.test(text)) return { kind: "speedsummary", items: [], speedSum: scanSpeedSummaryText(text) };
  return { kind: tiles.length ? "other" : "unknown", items: [] };
}

// The Summary's Speedup tab, "487 day(s)3 hr(s)22 min" per type → { type: minutes }
// (type = the speedup tiles' kind: "" General, Troop, Construction, Research, Expert, Healing).
// A name can wrap onto the line before the time ("Troop Training / Speedup").
// Minutes as "487d 3h 22m".
const scanDhm = (v) => { const d = Math.floor(v / 1440), h = Math.floor((v % 1440) / 60), m = v % 60; return [d && `${d.toLocaleString("en-US")}d`, h && `${h}h`, `${m}m`].filter(Boolean).join(" "); };
const SCAN_SPEED_SUM_ROWS = [[/general/i, ""], [/training/i, "Troop"], [/construct/i, "Construction"], [/research/i, "Research"], [/learning/i, "Expert"], [/healing/i, "Healing"]];
function scanSpeedSummaryText(text) {
  const lines = text.split("\n"), rows = [];
  lines.forEach((line, i) => {
    const m = /(?:(\d+)\s*day\(?s?\)?\s*)?(?:(\d+)\s*hr\(?s?\)?\s*)?(\d+)\s*min\b/i.exec(line);
    if (!m || (!m[1] && !m[2] && !/^\s*\d+\s*min/i.test(line.slice(m.index)))) return;
    const prev = i > 0 && !/min\b/i.test(lines[i - 1]) ? lines[i - 1] : "";
    const hit = SCAN_SPEED_SUM_ROWS.find(([re]) => re.test(line.slice(0, m.index))) || SCAN_SPEED_SUM_ROWS.find(([re]) => re.test(prev));
    rows.push({ kind: hit ? hit[1] : null, min: (Number(m[1]) || 0) * 1440 + (Number(m[2]) || 0) * 60 + Number(m[3]) });
  });
  // The game always lists the six types in the same order: a name not read takes its row's place.
  if (rows.length === SCAN_SPEED_SUM_ROWS.length) rows.forEach((r, i) => { if (r.kind === null) r.kind = SCAN_SPEED_SUM_ROWS[i][1]; });
  const out = {};
  rows.forEach((r) => { if (r.kind !== null && !(r.kind in out)) out[r.kind] = r.min; });
  return Object.keys(out).length ? out : null;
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
  const results = new Map(); // name -> { value, sure, td (a Gen box's tile) }
  const genClean = new Map(); // Gen -> its box cleaned for the site (owner)
  const notes = new Set();
  const skipped = new Set();
  // Everything seen in the screenshots, and which kinds of tiles were read:
  // items with an amount that weren't seen (opened chests, used items) are
  // offered as "set to 0".
  const seen = new Set();
  let sawItems = false, sawSpeed = false;
  // Summary Speedup totals { type: minutes } and every speedup tile read { name: amount }.
  const speedSum = {}, speedRaw = new Map(), speedCnt = new Map();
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
      if (shot.kind === "speedsummary") { if (shot.speedSum) Object.assign(speedSum, shot.speedSum); else notes.add(t("scan_speed_summary")); }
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
      // Every speedup tile read (also types not in the Backpack), for the Summary check.
      shot.items.forEach((it) => { if (/Speedup \d+[mh]$/.test(it.name) && (!speedRaw.has(it.name) || it.value !== null)) { speedRaw.set(it.name, it.value); speedCnt.set(it.name, it.count || null); } });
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
        if (!had || it.value !== null) results.set(it.name, { value: it.value, sure: it.sure, td: it.td || (had && had.td) || null });
      });
    }
    speedSumCheck();
    if (live()) showReview();
  };
  // The Summary's Speedup totals (minutes per type) against the Speedup tab's tiles:
  // never saved, only a check. A type that doesn't add up: one tile whose reading can
  // explain it (a digit or two too many: "50,442" read 5044472, or a number not read)
  // takes the value that makes it add up; else that type's tiles are marked please check.
  const speedSumCheck = () => {
    if (!speedRaw.size) { if (Object.keys(speedSum).length) notes.add(t("scan_speed_summary")); return; }
    const sizeMin = (n) => { const m = /(\d+)([mh])$/.exec(n); return m ? Number(m[1]) * (m[2] === "h" ? 60 : 1) : 0; };
    const kindOf = (n) => n.replace(/\s*Speedup \d+[mh]$/, "");
    const dhm = scanDhm;
    // Digits of b left after taking 1 or 2 digits out of a (in order).
    const fromDrop = (a, b) => { if (b.length < a.length - 2 || b.length >= a.length) return false; let i = 0; for (const ch of a) if (ch === b[i]) i++; return i === b.length; };
    Object.entries(speedSum).forEach(([kind, sumMin]) => {
      const tiles = [...speedRaw.entries()].filter(([n]) => kindOf(n) === kind);
      if (!tiles.length) return;
      const tot = tiles.reduce((a, [n, v]) => a + (v || 0) * sizeMin(n), 0);
      // Adds up to the minute: the Summary confirms every size of that type.
      if (tot === sumMin) { if (tiles.every(([, v]) => v !== null)) tiles.forEach(([n]) => { const r = results.get(n); if (r) r.sure = true; }); return; }
      let fixes = tiles.map(([n, v]) => {
        const mins = sizeMin(n), rest = sumMin - (tot - (v || 0) * mins);
        if (!mins || rest < 0 || rest % mins) return null;
        const nv = rest / mins;
        return v === null || fromDrop(String(v), String(nv)) ? [n, v, nv] : null;
      }).filter(Boolean);
      // No exact fix: the two screenshots can be a few minutes apart (speedups used or
      // collected in between). One tile far off (not read, or 3× too big / small) whose
      // value, with as many digits as its digit shapes (or one fewer: a stray shape), brings the type within 4 hours
      // of the Summary takes that value (please check).
      if (!fixes.length) {
        fixes = tiles.map(([n, v]) => {
          const mins = sizeMin(n), rest = sumMin - (tot - (v || 0) * mins), nv = Math.round(rest / mins), cnt = speedCnt.get(n);
          if (!mins || nv < 0 || Math.abs(rest - nv * mins) > 240) return null;
          if (v !== null && v <= nv * 3 && v * 3 >= nv) return null;
          if (cnt && String(nv).length !== cnt && String(nv).length !== cnt - 1) return null;
          return [n, v, nv];
        }).filter(Boolean);
      }
      const label = kind || "General";
      if (fixes.length === 1) {
        const [n, v, nv] = fixes[0];
        speedRaw.set(n, nv);
        if (results.has(n)) results.set(n, { value: nv, sure: false });
        notes.add(t("scan_sum_fixed").replace("{tile}", `${label} ${n.replace(/^.*Speedup /, "")}`).replace("{a}", v === null ? "?" : v.toLocaleString("en-US")).replace("{b}", nv.toLocaleString("en-US")).replace("{sum}", dhm(sumMin)));
        return;
      }
      tiles.forEach(([n]) => { const r = results.get(n); if (r) r.sure = false; });
      notes.add(t("scan_sum_off").replace("{type}", label).replace("{sum}", dhm(sumMin)).replace("{tiles}", dhm(tot)));
    });
  };
  const showReview = () => {
    const names = [...results.keys()].sort((a, b) => {
      const rank = (n) => { const i = BP_GAME_ORDER.indexOf(n); return i !== -1 ? i : BP_GAME_ORDER.length + Math.max(0, BP_SPEEDUP_ORDER.indexOf(n)); };
      return rank(a) - rank(b);
    });
    const unsure = names.filter((n) => !results.get(n).sure).length;
    const label = (n) => { const it = known.get(n); return !it ? addable.get(n).label : /speedup/i.test(n) ? n.replace(/^Speedup/, "General Speedup") : materialDisplayName(it.name); };
    // Speedups: a slim header above each type's sizes (mock-up A): the type's total time with
    // the amounts on screen, the Backpack's total now and the change in days (kept live by sphSync).
    const spKind = (n) => { const m = /^(.*?)\s*Speedup (\d+[mh])$/.exec(n); return m && known.has(n) ? m[1] : null; };
    const spKinds = [...new Set(names.map(spKind).filter((k) => k !== null))];
    const sphHtml = (kind) => {
      const first = names.find((n) => spKind(n) === kind), ic = bpIcon(known.get(first)), check = names.some((n) => spKind(n) === kind && !results.get(n).sure);
      return `<div class="scan-sph${check ? " check" : ""}" data-scansph="${esc(kind)}">
        ${ic ? `<img src="${esc(ic)}" alt="" />` : `<span class="scan-img"></span>`}
        <span class="scan-sph-n"><b>${esc(kind || t("scan_sph_general"))}</b><span class="meta" data-sphnow></span></span>
        <span class="scan-sph-t"><b data-sphnew></b><span class="meta"><span data-sphchg></span>${check ? ` · <em>${esc(t("scan_sph_check"))}</em>` : ""}</span></span>
      </div>`;
    };
    const sphDone = new Set();
    // A Gen widget box not on the person's list (owner picked the mock-up, 7 Dec 2026): its own
    // card under "New in your Backpack", with the tile as read; the owner can also give a Gen
    // with no site picture the box cut out of the screenshot (cleaned here, ~0.1–0.2 s a box).
    const newGen = (n) => /^Gen \d+ Widgets$/.test(n) && !known.has(n) && addable.has(n) && !addable.get(n).listed;
    const newGenHtml = names.filter(newGen).map((n) => {
      const r = results.get(n), g = Number(/\d+/.exec(n)[0]);
      const tile = r.td ? scanTdUrl(r.td) : addable.get(n).icon;
      const offer = IS_OWNER && r.td && !genWidgetIcon(g);
      if (offer && !genClean.has(g)) genClean.set(g, scanCleanGenBox(r.td));
      const clean = offer ? genClean.get(g) : null;
      return `<div class="scan-nc">
        <input type="checkbox" data-scantick="${esc(n)}" checked hidden />
        <div class="scan-nc-r">${tile ? `<img class="scan-nc-tile" src="${esc(tile)}" alt="" />` : `<span class="scan-img"></span>`}
          <span class="scan-name"><b>${esc(addable.get(n).label)}</b><span class="meta">${esc(t("scan_gen_read").replace("{n}", g))}</span>${r.sure ? "" : `<em class="scan-nc-chk">${esc(t("scan_please_check"))}</em>`}</span>
          <input type="text" inputmode="numeric" data-scanval="${esc(n)}" value="${r.value === null ? "" : r.value.toLocaleString("en-US")}" aria-label="${esc(addable.get(n).label)}" /></div>
        <div class="scan-nc-ok">&#10003; ${esc(t("scan_gen_will_add"))}</div>
        ${clean ? `<label class="scan-nc-pic"><span class="scan-nc-chip"><img src="${esc(clean)}" alt="" /></span><span class="scan-nc-pt"><b><i>${esc(t("scan_owner_tag"))}</i> ${esc(t("scan_gen_use_pic").replace("{n}", g))}</b><small>${esc(t("scan_gen_use_pic_d"))}</small></span><input type="checkbox" class="pkv-sw" data-scangenpic="${g}" checked aria-label="${esc(t("scan_gen_use_pic").replace("{n}", g))}" /></label>` : ""}
      </div>`;
    }).join("");
    const rows = names.filter((n) => !newGen(n)).map((n) => {
      const r = results.get(n), old = Number(bp[n]) || 0, ic = known.has(n) ? bpIcon(known.get(n)) : addable.get(n).icon;
      const k = spKind(n), head = k !== null && !sphDone.has(k) ? (sphDone.add(k), sphHtml(k)) : "";
      return `${head}<label class="scan-row${r.sure ? "" : " unsure"}">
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
      ${newGenHtml ? `<div class="scan-new-h">${esc(t("scan_new_bp"))}</div>${newGenHtml}` : ""}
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
    // Speedup type headers: now (the Backpack) → with what is ticked and typed (unticked = keeps Now).
    const sphSync = () => spKinds.forEach((kind) => {
      const h = modal.querySelector(`[data-scansph="${window.CSS.escape(kind)}"]`);
      if (!h) return;
      const sizes = Object.keys(BP_MINUTES).map((z) => [`${kind ? kind + " " : ""}Speedup ${z}`, BP_MINUTES[z]]);
      let now = 0, neu = 0;
      sizes.forEach(([n, mins]) => {
        const had = Number(bp[n]) || 0, tick = modal.querySelector(`[data-scantick="${window.CSS.escape(n)}"]`), box = modal.querySelector(`[data-scanval="${window.CSS.escape(n)}"]`);
        const v = box ? box.value.replace(/\D/g, "") : "";
        now += had * mins; neu += (tick && tick.checked && v !== "" ? Number(v) : had) * mins;
      });
      const day = (v) => `${Math.floor(v / 1440).toLocaleString("en-US")}d`;
      h.querySelector("[data-sphnow]").textContent = t("scan_now").replace("{n}", scanDhm(now));
      h.querySelector("[data-sphnew]").textContent = scanDhm(neu);
      const c = h.querySelector("[data-sphchg]");
      c.textContent = `${day(now)} \u2192 ${day(neu)}`;
      c.className = neu < now ? "dn" : neu > now ? "up" : "";
    });
    modal.querySelectorAll("[data-scanval], [data-scantick]").forEach((el) => { el.addEventListener("input", sphSync); el.addEventListener("change", sphSync); });
    sphSync();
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
      const pp = (u) => (u.pic ? { p: u.pic } : {});
      const lesson = (u) => { const b = bldOf(u); return b ? { n: b.name, kind: "island", id: b.id, f: scanFeatToB64(u.feat), tab: "island", ...pp(u) } : u.isl ? { n: u.pick, kind: "island", f: scanFeatToB64(u.feat), tab: "island", ...pp(u) } : { n: u.pick, f: scanFeatToB64(u.feat), tab: u.tab, after: u.after, gap: u.gap, ...pp(u) }; };
      if (taught.length || skippedTiles.length) scanLearnedSave(taught.map(lesson)
        .concat(skippedTiles.map((u) => (u.isl ? { n: SCAN_SKIP, kind: "island", f: scanFeatToB64(u.feat), tab: "island", ...pp(u) } : { n: SCAN_SKIP, f: scanFeatToB64(u.feat), tab: u.tab, ...pp(u) })))).catch((err) => toast(err.message || "Couldn't save", true));
      const lightSet = {};
      modal.querySelectorAll("[data-scanlighttick]").forEach((tick) => {
        const v = modal.querySelector(`[data-scanlight="${window.CSS.escape(tick.dataset.scanlighttick)}"]`).value.replace(/\D/g, "");
        if (tick.checked && v !== "") lightSet[tick.dataset.scanlighttick] = Number(v);
      });
      if (Object.keys(islSet).length || Object.keys(lightSet).length) scanIslStoreSave(islSet, lightSet);
      saveCalcState("backpack", bp);
      // Gen box pictures the owner kept (cleaned above): for everyone, in site_config.
      const pics = {};
      modal.querySelectorAll("[data-scangenpic]").forEach((sw) => { const g = sw.dataset.scangenpic; if (sw.checked && genClean.get(Number(g))) pics[g] = genClean.get(Number(g)); });
      if (IS_OWNER && Object.keys(pics).length) saveSiteConfig("gen_widget_pics", Object.assign({}, siteConfig("gen_widget_pics", null) || {}, pics)).catch((err) => toast(err.message || "Couldn't save", true));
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
function scanPackTiles(im, x0, y0, x1, y1, thr, bands) {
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
  let tops = scanPackRuns(rs, Math.max(20, w * 0.06, Math.max(...rs) * 0.4));
  // bands: the bar is set per column band (a tile's width), so a wide strip or a panel edge in the
  // same part of the screenshot doesn't hide the tiles' own edges (step 203)
  if (bands) {
    const bw = Math.max(30, Math.round(W * 0.16)), st = Math.max(15, bw >> 1), set = new Set(tops);
    for (let bx = 0; bx < w; bx += st) {
      const be = Math.min(w, bx + bw);
      if (be - bx < bw * 0.6) break;
      const bs = new Array(h).fill(0);
      for (let y = 0; y < h; y++) { let n = 0; for (let x = bx; x < be; x++) n += ey[y * w + x]; bs[y] = n; }
      scanPackRuns(bs, Math.max(12, (be - bx) * 0.3, Math.max(...bs) * 0.4)).forEach((y) => set.add(y));
    }
    tops = [...set].sort((p, q) => p - q).filter((y, k, a) => k === 0 || y - a[k - 1] > 3);
  }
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
  const ovl = (c, o) => !(c.x + c.w <= o.x || o.x + o.w <= c.x || c.y + c.h <= o.y || o.y + o.h <= c.y);
  cands.forEach((c) => { if (!out.some((o) => ovl(c, o))) out.push(c); });
  // a box that starts on the bottom edge of the tile above it and isn't square: a squarer box a little
  // lower with edges as clear is the real tile (Craftsman's Treasure row 2 was cut 16 px high, owner 5 Dec 2026)
  out.forEach((o, k) => {
    if (Math.abs(o.w - o.h) < o.w * 0.05 || !out.some((u) => u !== o && Math.abs(u.x - o.x) < 4 && Math.abs(u.y + u.h - o.y) <= 8)) return;
    const alt = cands.filter((c) => Math.abs(c.x - o.x) < 4 && c.y > o.y && c.y - o.y < o.h * 0.25 && Math.abs(c.w - c.h) < Math.abs(o.w - o.h) && c.s >= o.s && !out.some((u) => u !== o && ovl(c, u)))
      .sort((p, q) => Math.abs(p.w - p.h) - Math.abs(q.w - q.h))[0];
    if (alt) out[k] = alt;
  });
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
  const p1 = scanPackParsePrice(r.text);
  if (p1 && p1.sure !== false && /\.\d\d$/.test(String(p1.n.toFixed ? p1.n.toFixed(2) : p1.n)) && b.h < b.w * 0.45) return p1;
  // a price that wraps onto two lines in a tall button ("QAR 369.9" / "9", owner 3 Dec 2026): read it as a block, join the lines
  const k2 = Math.min(3, 130 / sh), c2 = scanCanvas(Math.round(sw * k2) + 32, Math.round(sh * k2) + 32), g2 = c2.getContext("2d", { willReadFrequently: true });
  g2.fillStyle = "#fff"; g2.fillRect(0, 0, c2.width, c2.height);
  g2.drawImage(im.c, sx, sy, sw, sh, 16, 16, Math.round(sw * k2), Math.round(sh * k2));
  const id2 = g2.getImageData(0, 0, c2.width, c2.height), d2 = id2.data;
  for (let i = 0; i < d2.length; i += 4) { const v = Math.min(d2[i], d2[i + 1], d2[i + 2]) > 200 ? 0 : 255; d2[i] = d2[i + 1] = d2[i + 2] = v; }
  g2.putImageData(id2, 0, 0);
  const r2 = await scanRead(worker, c2, { tessedit_pageseg_mode: "6", tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZ$€£¥₩0123456789., " });
  const ls = String(r2.text || "").split(/\n+/).map((x) => x.trim()).filter(Boolean);
  const joined = ls.length > 1 && /^\d{1,2}$/.test(ls[ls.length - 1]) ? ls.slice(0, -1).join(" ") + ls[ls.length - 1] : ls.join(" ");
  const p2 = scanPackParsePrice(joined);
  if (p2 && /[.,]\d/.test(joined) && (!p1 || p1.sure === false || (b.h >= b.w * 0.45 && ls.length > 1))) return p2;
  if (p1 || p2) return p1 || p2;
  // nothing read: a white gift bubble ("2,500") over the button's corner read as one big
  // dark blot (Fire Crystal Building, Daily Deals' Buy all, owner 3 Dec 2026): read again
  // without the marks that reach the button's top or bottom edge (the price sits in the middle)
  const bin = new Uint8ClampedArray(d);
  if (scanPkDropEdge(id, c.width, c.height, 16, 16 + 64)) {
    g.putImageData(id, 0, 0);
    const r3 = await scanRead(worker, c, { tessedit_pageseg_mode: "7", tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZ$€£¥₩0123456789., " });
    const p3 = scanPackParsePrice(r3.text);
    if (p3) return p3;
  }
  // the bubble's thin white ring touching the digits (Daily Deals' Buy all): thin lines off first
  d.set(scanPkOpen(bin, c.width, c.height));
  scanPkDropEdge(id, c.width, c.height, 16, 16 + 64);
  g.putImageData(id, 0, 0);
  const r4 = await scanRead(worker, c, { tessedit_pageseg_mode: "7", tessedit_char_whitelist: "ABCDEFGHIJKLMNOPQRSTUVWXYZ$€£¥₩0123456789., " });
  return scanPackParsePrice(r4.text);
}
// A black-on-white cut with its thin dark lines taken off (3 × 3 erode, then dilate).
function scanPkOpen(src, w, h) {
  const dk = (a, x, y) => x >= 0 && y >= 0 && x < w && y < h && a[(y * w + x) * 4] < 128;
  const er = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let all = true;
    for (let dy = -1; dy <= 1 && all; dy++) for (let dx = -1; dx <= 1; dx++) if (!dk(src, x + dx, y + dy)) { all = false; break; }
    er[y * w + x] = all ? 1 : 0;
  }
  const out = new Uint8ClampedArray(src.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let on = false;
    for (let dy = -1; dy <= 1 && !on; dy++) for (let dx = -1; dx <= 1; dx++) { const yy = y + dy, xx = x + dx; if (yy >= 0 && xx >= 0 && yy < h && xx < w && er[yy * w + xx]) { on = true; break; } }
    const k = (y * w + x) * 4, v = on ? 0 : 255;
    out[k] = out[k + 1] = out[k + 2] = v; out[k + 3] = 255;
  }
  return out;
}
// Clears the dark marks of a black-on-white cut that touch row y0 or y1 (a bubble, a frame);
// true when something was cleared.
function scanPkDropEdge(id, w, h, y0, y1) {
  const d = id.data, seen = new Uint8Array(w * h), dark = (k) => d[k * 4] < 128;
  let any = false;
  for (const yy of [y0, y1 - 1]) for (let x = 0; x < w; x++) {
    const k0 = yy * w + x;
    if (seen[k0] || !dark(k0)) continue;
    const st = [k0]; seen[k0] = 1;
    while (st.length) {
      const k = st.pop(), x1 = k % w, y = (k - x1) / w;
      d[k * 4] = d[k * 4 + 1] = d[k * 4 + 2] = 255; any = true;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x1 + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const n = ny * w + nx;
        if (!seen[n] && dark(n)) { seen[n] = 1; st.push(n); }
      }
    }
  }
  return any;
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
  let oneDec = 0;
  if (last >= 0 && num.length - last - 1 === 2) num = num.slice(0, last).replace(/[.,]/g, "") + "." + num.slice(last + 1);
  // "36.9": the last 9 of a game price lost (prices end in .99)
  else if (last >= 0 && num.length - last - 1 === 1) { oneDec = Math.floor(Number(num.slice(0, last).replace(/[.,]/g, ""))) + 0.99; num = num.slice(0, last).replace(/[.,]/g, "") + "." + num.slice(last + 1) + "9"; }
  else num = num.replace(/[.,]/g, "");
  const n = Number(num);
  if (!(n > 0)) return null;
  const code = (m[1] || "").replace("US$", "USD").replace("$", "USD").replace("€", "EUR").replace("£", "GBP");
  const out = { code, n, text: s0, sure: !fixed && !odd };
  if (alt) { const a2 = scanPackParsePrice(alt); if (a2) out.alt = { ...a2, sure: false }; }
  // "369.5": a wrapped or misread last digit (game prices end in .99)
  if (!out.alt && oneDec > 0 && oneDec !== n) out.alt = { code, n: oneDec, text: s0, sure: false };
  // "QAR 17": the ".99" lost (game prices end in .99)
  if (!out.alt && lastSep < 0 && Number.isInteger(n) && n < 1000) { out.alt = { code, n: n + 0.99, text: s0, sure: false }; out.sure = false; }
  return out;
}
// A shop tile's amount (built-in shop tiles): the white digits in its bottom-right corner,
// cut from the screenshot itself (not the 140 px copy), or null.
async function scanPackTileNum(worker, im, t, kmOnly) {
  // two cuts (the digits sit right at the tile's edge, a little past the box found; a card's
  // daily tiles sit close together, so not past it there)
  for (const [a0, aw, thr] of t.part ? [[0.42, 0.58, 200], [0.46, 0.54, 190]] : [[0.3, 0.85, 200], [0.35, 0.8, 190]]) {
    const sx = t.x + t.w * a0, sy = t.y + t.w * 0.66, sw = Math.min(t.w * aw, im.w - sx), sh = t.w * 0.32;
    const k = 64 / sh, c = scanCanvas(Math.round(sw * k) + 32, 96), g = c.getContext("2d", { willReadFrequently: true });
    g.fillStyle = "#000"; g.fillRect(0, 0, c.width, c.height);
    g.drawImage(im.c, sx, sy, sw, sh, 16, 16, Math.round(sw * k), 64);
    const id = g.getImageData(0, 0, c.width, c.height), d = id.data;
    for (let i = 0; i < d.length; i += 4) { const v = Math.min(d[i], d[i + 1], d[i + 2]) > thr ? 0 : 255; d[i] = d[i + 1] = d[i + 2] = v; }
    g.putImageData(id, 0, 0);
    const r = await scanRead(worker, c, { tessedit_pageseg_mode: "7", tessedit_char_whitelist: "0123456789,.KM" });
    // "10K" / "1.5M" (Steel's amount on the tile) as well as plain numbers
    const km = /^(\d{1,4}(?:\.\d)?)([KM])$/.exec(String(r.text || "").replace(/[\s,]/g, ""));
    if (km) return Math.round(Number(km[1]) * (km[2] === "M" ? 1e6 : 1e3));
    if (kmOnly) continue;
    const n = String(r.text || "").replace(/[^\d]/g, "");
    if (/^\d{1,5}$/.test(n) && Number(n) > 0) return Number(n);
  }
  return null;
}
// Items sold as bundles with a size on top ("10K" Meat): the amount is size × count.
const SCAN_PK_BUNDLES = new Set(["Meat", "Wood", "Coal", "Iron", "Steel", "Food", "Gems"]);
// "10K" -> 10000, "1.5M" -> 1500000; anything else (plain "100", "1h") -> 0
function scanPkUnit(lab) {
  const m = /^(\d{1,4}(?:\.\d)?)([KkMm])$/.exec(String(lab || "").replace(/\s/g, ""));
  return m ? Math.round(Number(m[1]) * (/m/i.test(m[2]) ? 1e6 : 1e3)) : 0;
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
  { n: "Fire Crystal", f: "rm05rW06rm06rGs7fkMenjkau0ZB31lp2k1fzENVzkZS1UdO5VZJ7mVB9GQ49mg39HE+7l0140sv2Dwp2z0r3Egy5GFY23uVnnF8d05DkVo1rWw7rWw6rm07sXE/snE/sXE+lVswmj8Z2zogzDI0z0lh0EtnykRfz0Re2ktj6V5m8nJi94Fi94JU9nxI7mVA30s21jsx1jUu3kM+30pJ4HOR65u13Wt2iTgpomY7sXA+sXE+tXVDtXZEtHZEhk8izlUx3jgxyDAyvyw3yC88yTZFz0RW4F1v8Hh39pB5+qN3/K50/K1u+Jtp63tk3mps2Vtg20M81zEz0io00hwd5RUQvCQWklUvtXZFtXZEuXpJuXpLt3lKhVAj11o04jwyyjEwxC81zzA4zS02zSsw0DQ11UJA4WJR8Y5t+ap++ax596d285V242dZ0S4e2R0I2RMH1g0H2QsH7RMKviEPk1czuHpKuXpKvH9PvH5Pun5OgVAo0Fg34T42yzEyxi820jM50TQ80Csq0jAk4VNE2UMo3VM69ZRj+65u+qNg310pzCIK1B0H4B0I3RsJ0w4H4REM7hQLtR8Pl185vH9PvH9Pv4RUvoRVvIRUgFEuylQ34EA7zDQ5xjM60zY91Tg60zUr4VEm73Y184JM6F4e7XQv95Qv73kP6V8L1SwD2R8I3x8I3hwH0hQK2hAP6RUQqhsQnGZAvoVVvoRUw4law4pbwIlaiFk1vkg03Ds8yjc/wzU/zTY81To81kI18Hg2+JIv+aBJ+aJV8oAh+pkP+pYJ9oYN5E0J2CQD3CAJ2hsJ1xoM0BYU3RoYmhwTo25IwYlaw4laxY5fxo5fwoxffk0wrTEl0SssxCgtwisu0TYz20A141I39406+6gz+qc1+q9M+KI++6wW/bEP+qIR62QK1yUF1RwJ0RYJ1hgMzRYQyhkViB0Sq3hRxY5fxY5fypNlypNloG5LeyQftSQothMTsw4ItREIxSEVzicP40UR9X8m/bpA/rs8+Kgz64Qh4nYK+qoP/bQU63UNzyMGyhgIyBQLyBwSvB8UsRoRfRYMl2dFypNlyZNkzZhqzZhqkmFDmSswuC8+tC88rSQrrRsdtBYQyCEK3DcH7lUM9Ikm/LZC+qI77Hkb31wG5XUJ9poU53QUxykIyyoRvyofphsSohcMohAIlRMKYioXyZZpzZhp0p1w0Zxvn3VTeSIlsC4+qjBBpDFBqCs5qhgZzSoZ4jkU50MY6Vwk8ItB324531oc5VQJ5mAO4WMMz0YNxy8PxTMYpykgkw4GlQwGnA0HlBMNeUApz5xv0Z1u1aJ21qJ2vY9pdCsnqy07pi4/nS9AoTFCpCg0siQp0zAj2ysQ3T0s01A9xkU63Egh7UwN6EQM2ToOxSoQxzAVsisdlhYSkQ0HkQ0Jlg4MhxYQiFc706F11qJ22Kd62ad6z6F4e0AxoSc0pSo8mio8niw+pSw/rCYzwh4b1iIS3Tc3xTg8uDc42Dwg6ToN4jAP0CQRvh8StiMWqzIwkRAOjg4Jjg0KjhENdxoQn3RV2Kd62ad63ayA3KuAzZ94bTIgoCMtpSQ3nik7myo8pSo8qRslswsLzBgb2zE7wS05sS44zi8h3yoR0h8WwhoTrBIOmgkInRYUjw4JjBANjRAOixQRdC0se1tK0aN73auA37CG3rCF2KqCgFA4jiQnnyAzniQ3myc6pig6rxciuQ0RxRkjyyY2vyc4sCc0zSQe1hwTyhgSvBgTphgakQYKmhAMjREPiRQSihMQjBUPkjktcjsmuI9t37CF4rWJ4bWJ4LOKp4FiZR4clSEtnR8wnSI0pSM1rxgjuRIZtB0ruiE0uSY2uCEszBoWyBgTvx4btyEfpCEljQoPlBQVjBcWixcUghkVbBsMjDQXaS4YzqR+4rWK5rmP5bmO5bmO2a+HkWxSbComgh0mmiAxpSAzrxckthIdrx0utyEztCQztCMwuSguvTAzuigqsyMmpyQrjw8YkRoeiBsachkVXSgdclVAYUMwgGRMyaSA37SL" },
  { n: "Mystery Points", f: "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" },
  { n: "Mystery Points", f: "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" },
  // the orange Gems tile in a pack's grid (Craftsman's Treasure, owner 5 Dec 2026): its number is the pack's gems
  { n: "Gems", f: "qGYxqGYxqGYxqWUxqGUyqGYxqGYxmFwsekknaUMuXEM9U0xfTld+TVmETViDTViDTliDT1eBUk1oWURFZkIvdUcokFYqpmUxqGYwqGYxqGYxqWYyqGYxqWUxrGo4q2o3rGo3q2o3rGo3p2c2ilQsdFVHWV+JRmWrQ23BP3LOPnHNPnHNPnHNPnHNPnHNPXHNP3LPQm/GRmezUGKVb15dfU4qo2Q1q2o4q2o3q2o3q2o3q2o2r248r248rm07rm08oWU4e08vhHNwpbPVOm/DNWrHOWvJOGzKOGzJOGzKOGzKOGzJOWzKN23KN23KOWzJN2vINm3Fkq7alI2PdE4zmGA0rW08rm08r248r207snFAs3I/snI/mmM4bE0/fIOdZYXKSpHUWMDvSKPkOYLTMW3KMWjJMWjHMWjHMWjIMWjHMmjHLmfENnvQR5vhVbruVKjiWn3Kfoq1alVSi1kysXFAsnJAs3JAtndFtndFsnVGcU04RF+jIl3AGVfAR6XlTLntSbTsQafmL43YKX7QKn3PKH7QKX7QK33QSovQqtj0e8XtT7PoSbbrVbvxImPGJl3GQ2a7YkpHqnBDtndFtndEuXxLuntKp3BFW0xWLWPEH13HGl/DS7HuPKPjKovVJYLQKIbSLIrVJoHPJX7OJn/POoLLud/1zvv90P3+u+z5ecTrULPpKnbOJmHKKWXMT1N/lWM+uXtMuXtLvIBQvIBQkWJASlWHH1zIGFzDKH/RKozWI4DPKIXTKonVKozWLI/ZL5DZJn3OLXrIpdDtyvz9x/39yf79y/390fz+we36ZafiImbJIGHIP1+re1VAuX9QvIBPwIZWu4JVc1RDSnu6Tabjcdn2guv8QqLbKYfULYvXLY7ZLpHaMJTbNJndNpPbjbnn0fv9xfz+xfz+x/39yP3+y/7+xfL8WbLqR63wPpnmQIPQZVVWr3pPwIZXxYtcwYlahF5Ca3mKdrrag+X0hPD8fuj6MpbWLZDZL5TaM5fdOpziJ3rTDEy9JU+8dZTXxej4yvv9xfv+x/z9yff9abvrRa3vS67tUp7bZ4asdFdFuINWwYpbyI9gxo9guoVbfFpHaHCUWXyyZJ3HeczmedXzNJfaM5bfJXfUCki+ATu6AT29AT++BDu6HkW6dpTZvN/2zPn+iMzxTKLhUo/LWH22anqmc1pRr3xUxo9gxo9gy5Rly5Rmy5RmuYZedlxNZ3iiXHuzVnSwWYG5VZ7XJHnOJ3HQJXTRJXPQJXPQJXPQJXLQJXPRJ3DNNHbJb7DfU324WXiwXHmyZ32ub19epHhSypRmy5Rmy5RmzplqzplqzplqzplqroBacl9bZnusW3q0WnizXJLGVbnpQ6DdRKLfRKHfQ6HeRKHeQ6HfQqLeRKHfR6nhYanZWHWxXHmyZH6zcGhxnXVTzJhpzplrzplqzplq055v055v0p5v055v0Zxvp31acWVrZH2wXHqzWYm+atP4SKjhQ6HeQ6HfQ6HeQ6HdQ6HfQ6HfQ6LeZcv1X5/OXHiyYX2zcG+ElG9SzZtu0p5v055w055v055w1qJ216J216J21qN216J20qB1m3ZYcG18Y360WIC3Zsr0YMj1RKXfRaPfRaPfRaPfRKPgQqLdWr7vZsz1XZXIX3uybXaTi2tUzZxy16N31qJ216N21qJ21qJ22qh72ah72qd72ah72ah82qh80aJ4j29XcHOLXXyyYbzuYMTzWbvtRaPfR6XgRqTgRaTfULPoYMf0YMPzXIq/bXmff2ZYxZhx2ad72ah72Kh72ah72ah72ah73KyB3ayB3ayB3KyB3KyB3ayA3ayAzaF6hmxZb3qZX7HnWrruXsDxULHoR6bgRqbgSaviXcDyW7vuW7juaIWwfGlhvpVw26yA3ayA3ayB3ayB3ayB3ayB3KyB4LGG4LGG37GG4LGG4LGG4LGG37CG4LGGyJ55gW5hap/FWrDkWrXqW7ruTKvjSKjhWbjuWrfsWrDoY6radnFztY9t37CF4LGG37CG4LGG4LGG37GG4LGG4LGG" },
  // resource bundles and Steel (owner, 3 Dec 2026: "10K" on top × the count; Steel "8,000" / "10K" at the bottom)
  { n: "Meat", f: "NmGbNV+YM12VMFuSL1iNLlaJLFKFKVCAKE17TV93y8vNaGdn3Nvb3dzcq6Kgh2FWfGFVz83MUFVftri8tLe9MkhpKUp1K099L1SGL1eMMFqPMVuSMl2VNV+YOWWeN2OcNmGXNV6UMluQMFmML1WGLFB+K0x2K0RlOUVVUEQ+fWtie1dRd0hAiz0zgzwxfltPLjE4MDM4W1hTYltYZGBdSU5RLz5OLElsM1uONl+VNmGYN2KbPmmhOmifOWWcOGKYN1+RLk51MENWVltgZF9dX1hWQTg3emFVpox7jUk6k0k8kDowlj0xl0U0iF9PkWtdrH1rmUU2olJCrmZUsIBtjIB2OUlgN2CROmWcO2efRXOtRXStRXSsRXGmPVFqg3t12b+vzoFwx2pWxmlUq1JEw5GA0pJ9zHdjz4NzwVhJxldGyFxJymlSynVexmFNxVVCyltIylxKy1hH04Vvu6qYPVFsRXOqRXSsSHmxSXmxSnetP1RvqJmS4aua24l6y1hFzFlGzWBNqUA01puHyWdUz19L24l3znBgx1ZFx2RP2ZiA5red5K+TzYVrumNMy21Z24Vx5qCI8NC2eXBqRnChSXmxTX61TX20P16DjoF3362hxVdHzl1L0GFMzGlTuVhGqVJG36iSyF5MzlxIymxWxnxlyYNs5rmez4Vuv2NP6cmz1rudbEo3xn5oyVtIy1xI6Lefm4h2RGyXTX21UYO5T32vSVBe07ysyX1zy1dI0WNRzVtGv31lWzwtp3hl36eRzWdVxWFLy4xw27KV6cGpxXNfyWBM0oFt36SP8s+2uZh9v2VNy1lEzWhU6sOohXlrSnShUYO5V4i8UHqnbGdw0rms05iPxVdMz2BNzl1HsHFYdVJDwpR936+W3Z+G35uD0ntkzGRR0nNfx2xaym1azWxbz19N03pl7MKpxlpFzFpH1Yp2276fVFlfVYGzV4e8W4y/VH+rZWFsxaqm3rqsw2ZcyllIz19LxmJLlmBM3rSY5rig0X1pz2RQz1xJ0mJP0WpY5qqdy2VXzlpJ0l9L029a9NG2y2FMzGZR5rmbnoVsP1p1Wou8W4y/YJLDXYy6Q1BhsJqb1bqr1JmJv1BFyVlGyF1J4K+S4quVzGdUz2FNz2BLyV1IzWlR2o140XtszFpLz1xM02JO1Hdg8Mytw19J3qGD4rSIvq6WRmF5X5HBYJLDZZfHY5PBRFhppZyXwaqj2ruow3dtvUs/ynVi8NW72pSBzV5MzVxI0HhasYZpfl1KxIt0wU4+zVpJ0WBP0l9M3pN56MOl4LSd5cSi4L6V176ZWmx2Y5PBZZfHaZvLZ5XBT19mraictpOFza6h1a+drFZOwoZ35bulzW9d3oNt35J906B+j3Jaf2VUqoBkw1RDzlxK1GNR0mVQ6baZ2KmM5cWm07eP2cah2sCXZnZ8Z5XCaZvMbqHQa5rFSFtkysi4v5N1sZeFzauYwZOIu4uC37Kjw1ZL0GRQ02xXzHZbx5l2vpFwxHtey1pI0F1M0mFN03Fa89Gvz56A4cKaxLCJ28ai2cWiYnR6aprGbqLQc6bTcqTPRmJzsrux2r6Xt6qPnYJsrYZ4t46I4sG2wW1nyFlL0mVS02VQ24FryVdEz11M0WJO02RR0mdT46WH58qk3buYzLKIyLuY3b6T0cuyWW12cKLMc6bUeazYd6rWXYOhc3+D0sy22MGeioFsb1RAlXBnxZaQ48Czv2dgxlNH0GBN2XJc0l5Mz1xL0V5M0WBM0HRf8NKxzbCHu6N7u6yG1sKe2buRs7WmT2p+d6nUeavXfa/ae7HZdqbNTGR3n62v18equp9/ZlxNQzUqrYV+yKCU5si60o6CyGla4JeFyVNFzFdGzFdHymFN6Luk5c2rm5R0rKiGzsCf2b2V0M66bHd1Z5CwfK/ZfbDaf7fdf7jdgLTabZe3R1xoqLKy0MKrsJZ+bmdYYlRKsoh+wpyP38W179bF89vK3p+R0YFx1Il268Ot6tCzzLmWtrWX0cKg2sGX0M+5iJGHVHWJfbDWgbbdgbbc", bundle: true },
  { n: "Meat", f: "N2KbNmCYM16VMVyRL1mNLlaJLFKEKlCBKEdyfoeWj5GWVVNRy8nI0s/PkYSAf1BGdVFFsa2pZGt1aG94xcfJVWR4KUhvK016LlSFMFiMMVqQM1yTNF2WNl+ZOmWeN2ScNmGXNF+UMlyPMFmLL1SDLE13KEZrJT1cJDBDXExEeGBVbkE3fkg9jD40iD0xc0s+LzA0LjE2Vk9JcF1Vc2RdWVZWOkVTL0prM1uNNWCWNmGZOGObPWqiO2igOmWcOGOYN16QL0hpOkZVZWJjdWhjbWBaTj06iGlaqIp6jEg6k0s9kTkvlz0ylkU2j2RUlWZYp2pamkIzolBArWFRsXpplIZ8N0ddOWCROmacO2ifRXStRXSsRnSsRW6gQ1Jmo5eO3LiqynhnxWlTw2dRq1RGx5iGzYh1ynRg1JB+v1ZJxVhHx1pIx2tVyHNcxmNOwlRBxVhGx1pJx1dE1ZB5u6qZP1RuRnOqRXStSnmySXqxSXWoQlJlvaqf25uL2INzzFdEzFlFy15KqUU42J2KyGJOz11J2od0y2lZw1VDy3Nd4KWM3qSN5K6TyIVqtmdQ04Nx3IJt4ZN77cywamZmSHOlSnqxTn62Tn20P1h1pJWI15uOxldHz15Mz19KznBbtF1NsGNW4qeRyF5LzVxIxnFbwn5n152E4a6VyndhwGZS7My21Lqcb0s3xnxlyllGyl9K7MCniHxxSXOgTn62UoO5T3usT1Fa172tx3ZtylhJ0mVSzFxGsnZeUTUnrYRw3qSQx2NRyW1X1Z2A1aSI5rWdw29cx2FN1YRy3ZyI8Mqxvpd8w2VNzFtGznNf7MuwamZjTnqqUoO4WIi9T3ikcmx01bqt0JOKxVhMz15NzVxHsHBYelREy5uD4bah4KKK25J6zGxWzWJN1HRfx25dzW9cy2RT0F5M1H9q6LOaxlVBy1pG252Hyq2QSVVkVoS2WIi9XI2+VX+qYl9pxaum37qrw2Rby1dIz15LxmBKqG9X5ruf4aeTz3Jdz2JPz11J0mJP0XJh5Z+Ty19RzltJ019L1HZg78KmyFhFznFb572dlYFuSGaGW4u+XIy/YJPDXYy5QElTsZua1Lmq1pyMv1RJyFZEyGRO6bug3ZyIy2JQz2BMzWFNy2xVznhg4ZmEy25dzVtL0FxL1GBO2IZt6rudwGFM47CR4bOIuq+ZTGiBYJLCYZPEZZfIYpK/QVBZo5uVwami2bmnw3lvu0o/zYJv8tW72pF+0GRRzF5Kzn9gnXlebE0+v4NrwlFBzVpK0WBO0V9N5KSJ4rib6MKr4cKg4L6T0LyZUGV0ZZXDZZfIapzMZZS+T19jsKqftZOCzK2g1a+eqlpTxY+A3quXymhW2Xtl5JWByZV1m35mh21auoprxFlGzl5L1GVS0GhT78Ch0J6B58inzrSO3MOb1b+aU2dyaJnFap3Mb6LQapnDSFlfzMm5wJp9rpWEyKiUv5GHwJOJ26mdw1dN0WJQ1GxXynNYzpt5w41tw2xSzVxKz11L0mFO2IRp8M+s1KqM3b6WxbKO3MSd0cSlUmhzbJ7Ib6LQdKjUcqTPRVxrs7qy2L2ZvLCXln1oqIN0tI2H4Lyyw3NsyFhN02ZTz2RQ4INsy1tH0F5M0mRS1GdU0mpW6baX5Mah3sGbyK+Fzr+d27ySxsSwUWl4cqTPdKfTeazYeavXYYmqcoCGz8u41r2ajYFrZk48kW1kxZeS5MGzw3FpxFJG0WNS2G9b0l9N0FtLz15K0GFO1IFr8dKwvKJ7t6J6vrGO2L+Z1sGfo6edV3iQeKvWeKzYfLHae7HbdqfNSWJ1mqiq1seuup+AbWNSQzYrqIF7xp2R5si62ZqOzXxt4JmHx1dHylZGyVhGy29b7cmw28Shn5p6sayK08Cc2MCbxse1WWlucp/CfbDafbHbgLjegbfegbTbb5y8SV9tn6mpzsSys5h+fHNhY1VKrYV6vZmL2byq7NLA8tnH57mn3aGO4q2Y7s635curxLaUv7ud1sCZ2cikx8m3a3ZyYIagfrTZf7jegLfe", bundle: true },
  { n: "Wood", f: "N2GbNV+YM12VMVuSL1iMJjtaTDEmeUQqh00shm9hwLy6eXJw3t3c3NzblomDaUY1WEpE0M/PP0RLwsTGo6myLEpzK1GDLVOGL1aJL1iMMFqPMVyTM12WNV+YOWWeN2ObNWGXNF6UMliHKSkuZz8ueUMqeEIpbkQvelU/akY2c1lPa1BFXjMfcDgbc0MpeldDTTgtNzMyOUBLKkhsLlSFL1eJMFmLMlqQM12SNV+XNmGYN2KaPWmhO2efOWWbN2KXNVqKJCUqW0E2ZT8wdkIseUIqe0Urik8ykVk9iVU+e0IodzocfDsagUEfhEkjh1Ixb00zQjgzKz5YMlmINF2PNl+TOGGXOGSaOWWcO2eeRXSsRXOtRXSsRXSrRHGmMDtMZ00+dFNCe1NElVpBn15Am1s9sWxEvnxNsIBNnWk8l1Iqo1MoqlcrjlMnsIFIjWs3W0ApNUhjRnKpRXOrRXOsRXSsRXOtRXStSXqxSXmxSXqxSXitOVqAKi84RzUtYEEpc1A7hVxKk1xEnl09m2U4sY9NxqlaooZFjGIzgz4VnFgusItJ1bVf2rhfiWcyODlASHaqSniySXmxSHmxSXmxSnqwTX61TX21TX20O1Z4QC4tUzQqTy8lNBoKVTYhc088hVxLi1o/spBQ4cNq3sFk2bpgwaFXdz0Zfk0e4MJr5chr3b1hi243LkBVTXuvTX21TX21TX61TH61TX21UYO5UYO4TnqrPDlAe04/Zz8yYDcoUysYKRIFTDEhdE86jFw30rdm3b9j5spt48ZqvJhPYjQShFkm5Mxz58lu3b1qpXdIWkhEQ1NpTnekUYO4UoK6UYO5UYO4V4i8V4i8TXagSD05glZDjFZAZz4wYjckVC0ZMRoPTzIkelAn2MNz581y4shr5851r4RETSMKZzgWqolKyqlfrXQ2tWkzq3A/gVs1S0M9SmySV4i8V4e8V4i8W4y/W4y/TnacUEM4eFdGh1lEmF1HdUc2bD4pWzIcNx0RZz4gsZdZ3sRw5s57v5pVjlcpeUciXDITckMecUQfkFAdn3E5uJZOs5NMimw4RENGWYa2W4y/W4y/YJLDYJLCSWuKemRMeFpId1VCj19HoWJJgU04dEIoeEMkXzMZaDwehVkojGM2Zjwckm04tJNMqopChGEvUyYPgEwiy6pd4L9i27tgsY5GPzUuWoayYJHDYJLDZZfHZZfHUnmeUUY/W0Y4cFRFg2BLmWNMqmdHf04tqX5FpoVEdFYrbkMjRR4Kf1cr2Lhk2rle17VbvJpPaTUPj18t271m27tg4MBlroVFQUJIYZG/ZZfHZZfHaZzLapzLZZTAPE1bX0o6Uj80c1hFimBLlV44poNBv5xM069Xz6pXnXc/ajQWq4ZF5chr4cRo2bpg3cBrdkUcgFgr38dw48Zq3Lloi2AuRlFaZpbDapvLaZzLbqDQbqHQbaDNV32cUkE0bVVEVkM3eldFgFwx4cBl2rld07FY0a5XsIZEWCsNjmky6M9y5cls6M1xr45LUSkRWTAXnHg/vZxVp28z1qlkootcU2l4bp/NbqHQdKfUdKfUdKfUZpG2S0U/dVdGWEg8ZEk6eFsw5clt4MNk38Bk379onXI5ORkGeUkguJZUv6BZwJ1Zj2Ivhloth2A2pXhEr31Gx5ZXyJhUtohNVlRLcaHLdKfUeazXeKvXeazXdabQSF9yRDgwcF1OVT8zfk8oro9M3cJu4cZxlHAyjlsogVInZDsXiVUjrHtAxJdV2K1o1ahi0aRe1q5nyJ1gvI5UjmY1Xk43UWZ3d6nSeazXe7Hae7LafLHae6/ZcqHGWn2YQ0RFdWBQYkUyhlMojlslqWwuv4ZD2q5nz6JdxpdVw5RUxZhWwpBLw5NQt4ZIsINIfFYpglIrhlQrWDwjWHaOdaXLe6/ZfbDaf7jdf7jdgLfdgLfdgLTbfK/VXX+ZWExDuJhr0KhrxZdbw5FVu4lLuIJDsXtBs39ErXtBqHg/nm82n3E1pXg4q349f1gplWE1l2E0YkcqaZGrf7bcgLfdf7jd", bundle: true },
  { n: "Wood", f: "O2igOWadOGObN2GWNFyOISw8WUA0aj8td0IrckEofEoug08zh1dBd0o3bDggcjgbdjscfkUmf04wZUQyRjcuLzZBLEhtMViIMlqMM12PNV+TNmGWOGOZOWSbQG6nQG6lP2yjPmugPGicKD1WUT00Z0k7bkY3hEw0hkwziU80nFw6pGVBo2xLjlYyh0UgjUUhj0ggk1EnmWY4dlUzRTQsMklpO2WYPGicPWmfPmuhP2ujP2ykR3ewR3evR3evSHevSHSpNk9sSjsxaUs2eFVBhFhGml5Dol4/oWE7rXpFo4BEjm44jl4ykEgdp1Yrnmo4tZFI0K1cjGo3Oi4rRGycR3evR3ewR3evR3awSHawS3u0S3uzS3yzSnWnLjtRPS4vQysmPiQVYT8od1M/hl1Jilc/mmg4x6pe17lfza9awKFZhkkdfkAWxKBY48Vr27tfrIlFKSIgRm+fS3yzTHuzS3yzS3u0THyzT4C4T4C4UIC2PFRxWz85ZT40XzcqTCgWLxcIVzkoelNAj19DspJS4sVr5spu48dqz7FhZDkQZjwS2Lto5MZq48RqsoxNPjQySGmQT36yUIG4UIC4UIG4UIC4VIa7VYa7VIGyNDY6e1JBg1A9YDcqYDYkSiYTLhgNVzgnb0YpvKFa5spv4sZp5cpu07FiajwXZjcUwqJb5815wJtTsW04q25IeV1LQUpWUHeiVYa7VYW7VYW7Woq+WYq9V4SyLy0tdFRDillDj1hDaj0uZzolUS0aNBwSaUEmsphZ6NB66M5148l2o3c8bDkWUicMd0ohm241qmwtpmMro3I3o3xAaU8pQ0RHWIOxWYq9WYq+XY/BXo/BV4GrVkw+g2NLeVZEkl5HmV1Hekg1bT4mXjIbTiYQfFMrn35DvqBen3NAi1grlW05elgleVEmSSELcz0YrYNF1bNf0K1XxaRXUjoiTXCUXo7BXo/CY5XFYpTEWoWtQz04Y0w8dFZGg15KnGNMoWNHhE8zmGQ7gFcrUjIVZzscVCoPUy0ToIFE1bRdzKpTxaJVbD0Wfkcdy6pb2rpd4sJmxaFTSDIhVn2jY5XFY5XFZ5nJZ5rKZJPAQE5bXUk6VEA1dlhHiGBMo2VGjF4voH080KxYvpxSlnI8ZjYckGEu4cFq5MVp3L1h1LVff1Mkdkcd0rln38Jl48NotIpIRj45Y5G8ZprJZ5nJbJ7Oa5/Oa57MXYWpQjw5alNDW0U5gl1KgFQ0x6ZY1bNZ1LBYz6tVt5NMXjISiF0o5cxw4sVn4MJn2b5pg1YtZDcZt5pY4chxyqBWr31AeGhIVHOLa53LbJ/OcaTScaTScKXSa5nCQEBDdVhHWEc7ZEo8ZEUm275q4MFl2rpe2rlfv5dPTSYNd0gevaJY4shz5Md0p4FEXTIUVS0SeEgflWkvr3tB06VgzqJha2JOa5i+caTSdqrVdqnVdqrVdKbQSV1uXkk8c19PUj4zdk8tw6dd5spy6M1yy65eoHI5XjQVUSsOilcmlGYupnk+t4tPyJhZzJ5d2a9t1Kpqx5hbtYRImnNAXlhOcJ7FdqnWe67Ze67aeq7Zea7XbZm8QFZmQ0E+bVlLYUUwfE8ioXc3vJBJpG8vsoRHv49QroBHoXU8w5VWzp5YzZ5XxZVRwJFSsYVJlmk4j180bEkmQEpMX4OfeKrUe67YfbXcfbXcfbXcfrTbfbLYd6jNWXqRWlBIkHZYo4FTr4JKvINIv4pMzZxZvotJuYVGuYVItoRIsH1Aq3s7n3A0m24zg1kqhFQsk10ydlIyXHmQfK/WfrTcfbXcg7nfhLnfhLjfhLnfhLnfg7jefK3RTGBtgGhNv49YtIFGs4BHr3tDqXY9qng7pXU4oHI2pXc4qn88rYJAqYJCnXg+gV4vj1wxkmA0b1AzZIWcg7jeg7nfg7rfh77jib3jib3jhr7jiL3jiL3jhrzhcpq3WExAonRLmmc6jFowjWAtp3s6r4RAsYdErIVDl3Y8e2c6XFY+UFZOUGJmQ09STkU5S0pGT2Fqe6jHiLzjh77jiL3j", bundle: true },
  { n: "Coal", f: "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", bundle: true },
  { n: "Coal", f: "N2KbNmCZM12VMFyRL1mNL1aILFKEKlCAKEdxe4WTjpGaTVJaw8PDzs7OhoN/U0o+IiMho6SmY2hxZWx4wsXKVWeBLFGBLVOGL1aJMFiNMFqQM1yTM12WNV+ZOWafN2ScN2GYNF+UMlyQMVmLLlaHLlODLE57LEZnJztTFyErLC0uPTk5YVdKhHhmUkk9Pzk0KSorIzZPMktsK0txL1SFL1eJMFmMMluPNF2SNmCXN2GZOGObP2ukPWmiO2efOmWdOWKYN2CUNV6QM1yNLE53FyY3ISQnKigoLSsqOTMtTkU6iX1pX1RHQzoxSUA3KCwzLU10M1yNNF2QNV+SNmGVOGKYOmSaOmadO2eePGmhRnSuRXWtRXSuRXSuRnSuRXSuRnSuR3OpJz1WKiotb2ZZbWJXNjU6TkZARD01YVZKRz41OzQtT0dART08KzpORG+jRnSuRXSuRXWtRXStRXSuRnWuRXSuRXSuSnmxSXqxSnqxSnmySXqxSnmxSXesP2GKJy03OTlEhHlsU01JNThCR0I9ODIpRT0zTUQ6JiEcPjcxSUA5OzY1PFuBSnmxSnqxSXqySnqxSXqySXqxSnqxSnqxTX62TX+2TX62TX62Tn61SXOiKUBZHyQtJigvNDlNV1NVREA9JSgwPjs5dGdXU0k9PTUsPTYxSUE7QjgzWU5FN0RWTXqtTX+2Tn+2Tn+2Tn62TX+1Tn62Tn62UoS6UoS5UIS4UoS5T3moIjFCKisxKiowIiUvIiUzNDI3LSwpIyk2Oz9PT0ZALSggNS4nPzk0Qzw2Qzs1SD02QTw5O1d1U4O3UoO6UoS5U4S5U4O7UoS5UoS5V4i8WIi8WIi8V4i7RGSHKSkxLi44HyAoKis3Li02GBUVFxUSMThKN0FYPTc2PzUsQDcuQjs1QTo1QTgzWEs/Wk9FNDc6S3CZV4i8V4m8V4m8WIi9WIm9V4i8W42/W42/WYe0QVdrREhGPjk8Kiw7HR8nISIrJyYuJyUpXVJHa11SRkJEMS0uVUo/Rz42PTUvPTUxKCIcZVhLXlJGQjw3PFdyW4y9XIy/XIy/W4zAW42/W42/YZLEYJLDVHqeindXx6JrTUJAMS80JCMlDg4ODAwOLy43gnVog3JgbV9SHBshPDg4PzgyPDMtXE5BU0c6PzUqUUc9WlBFO0JKVX2jYZLEYJLEYJLEYJLEYJLDZZjHZJjIVn+kXE1CgmRHOTE0OTc9RD9Bc2NURDszMS82fXBino99b2NUWFNLNi0tNi8oRTsxdGNScmFRVUg8QTgwPzYvPzYvTlJQW4CiZZfGZZfHZZjHZZfHapzMapzMZpXAPk5bY008V0U4NjI0Pj1Dal9UGxgXJCIlV09HZ1tRT0Y+ppqIjH5sa15PQTkwdWNTZFVHY1RHRTsyPzYvRDMmmXlKeGpKUm6EaZnFaZzMapzMb6LQb6HQbqDOXoWnUEM8fl9IW0g7LC02Ozk/NzdBR0VJdGtkLickIiAhenBnrZyJmIp7KyUgX1NHc2NTbFxMSjsuXEYuooBK3K9l2bJomYJXVml1bp3KcKLRdKfUdKfUdKfVa5rASEdIeFpEknFPW0k4MjE9NTtRNzpJPTo/PzUwHRoaSUVEXFFISkA5LyYfNCskXU5Ba1Y9pohR2LNt2rBo1ahj0qVgxZdZdmhUbJi+dKfUeazYea3Yea3YdafQRllpU0A0j3RXu5ZmWUY3OTU+NzhGODU6OzAoOygXNSQZRTctXEkyj2xCgmU8jHFGwZ5i2K5m2a1qz6ZqxZhfrX9Ei2g+WFtYc6HJeazYe7Lae7LaerPafK/ZcZ2/TWh7RUNBrIxl1q91oYJXc2BHcF1CjnJLwJdeq4JNmHNExZxhx5dYwpBNyJdUwJJSwJNWonU/hFQqflEobkgmRFFYbJe3e67XfLHaf7jdgLjdgbfef7jdgLXbeq3RW3ySXVFDy6l34bx627Vz1atryZlavIhKuIRItIFFsX1Cqng+pHM4n3A0nW80onU3iV8th1YtlWAyeFMxWneIf7TZf7jdf7jd", bundle: true },
  { n: "Iron", f: "N2KcNmCZM16VMVySLlmNLlaJLVOFKk+AKU17RlZuwcLDUlRX1NXW3d3denx8T1ZYbnFxxMbHOEBOwMPJjpelK0x5K1GDLlSGLleKL1iNMVqQMlyUNF6WNl+ZOWaeOGOcN2KYNV+VM1yQMFmLL1aHLVOCKkpzHCY1ODg/KjRBOkNKRUxQOEFIc3l/goeIWl9iGys9Jj1bKURmLE99LVWGMVeJMVmMMluPNF6TNWCWN2GYOGOcPmqiPGifOmacOGOXN2CUNF2PMlqLMFWDGCk9NjhBQUZSNkJQPUpWQE1WTVlhUl1manR6X2txT1hdIDdPLlSBMFeGMFmJM1uNNV2PNl+TOGGWOWWZOmacO2efRXStRXStRXOtRXOsRXOrRHKqRHKpQmqaKzM9Ymd0i5Oaf4iQRVdvUmJxT19qa3qDjJihkZ2jmKKnO0pXRGydRHKpRHKpRHKqRHOqRXOrRXOrRXSrRXSrRHSsSXmySnqxSnqxSnqxSnqxSXitQmybNU5tTVVjWmqEjpmgS1RcIi0+UmN1Y3N+anqDXWl0i5edmqasW2ZqLD9SQmiWSnqxSnqxSnqxSnmxSXqxSXmxSnqxSXqxTn62Tn61Tn61Tn61SHKhLEVdM0BPTFRjTF16NUZePUpYMj1NLDdEND9LTlpmVGFrT1lkeYSMfIiQY251UmBpOktcR3CfTn61TX61Tn61Tn61Tn62Tn62Tn61UoO5UoO5UYS4UoO3LkVbP0tUSFJhUFtuSVdrQ09eUl9rTVpnSFZlVWNyY3B7hpOYSlZcnqirpa+zX2pyd4KKtbq9Q1huUYG0UoS5UoS5UoS6U4O6UoO6UoO5WIi9V4m8WIi7T3SeMTtETlJaP0lcTFhsQ1FjS1lqgo6XT11yU2R2Xm96h5ScmaWqPURHtLq82NzeY254aHV+anR8PUlSTnahWIi8WIi8V4m8WIi8V4i9WIi9XI2/W42/UnqjYldGdmBHVU9SO0BUQ09oR1RnVmJyq7a5RlNpN0hgS1lmWmRrUFthO0VNWWRsa3R+cn+Jd4WOeoaPZHB4PVRpWoi4XI2/XIy/W4y/W47AW42/YJLEYZPDTnOWWEg6dVtEQ0JNKTRLICxEKTJGNkFXYGx7TVttT15vk5+lQktOZXB2Y252UV5ncoKKkp6loKqvhpCWanF3fntxSV1uXYq2YJLEX5PDYJLEYJLEZpjIZZfHXIewOTs9fGJJVFJWMEBaLzlPMz9YU2J0V2V1TltuW2Jqa29xV19lZG53sLm8kZugU1xjVF1mUltlWWFqaHJ5jJmekpSLV2BeWYGnZpfHZZfHZpjIapzMapzMaJnHR2R/VEY8YE0/TkI6PzUxQURObnqGcX2Gc3+Id4CELjE2TE9RUFFTTVBSUVhgVmJtdH+HXmZuZV5WaFlFgIB5m5SCx618cGtWVHSPaZvJapzMbqLQb6LQbqHQXoarQDgzel1JnXxYkXNOZmpyb3+OYGt2dICIa3N2LjI5LSwpVFBNTk1RTFNfVGR0eoaOfX59rJBn1LV/0raG1biF3Ll81bBwg3FRW4Olb6LQc6jTdKjUdajVa5nBLzM0a08+n35csIpZWEg0WFxicXh8dnx/hXlkjXRQg2hFhm5QiX5xgHx3e3VtjIZ1t59027qB27mA1bJ0yJ5hwo9Ps4FEhWlBWX6cdKfUeazYeazYea3Yd6nTUXCJLi8tUUEzsY5jzqtzsZNlqY9pqZBq0bOD2ryL2bqG2LZ/1bJ42LJ00aZn0alpzqVlzaFey55cto1SoXVHlGU4Uj4mRlRabZvAeazYfLHafLLae7Lae7LZd6nQaZS0OUdRcFtG07F64sB+4b9+37x92bV40Khsyp1gxZVVxJJPu4hKuYdItYNErXxBp3c9kmgzc0kjilcui1kyRk1QdKPGe6/XfLHagbfdgbfdgrfdgbjegLfdgLPaa5W0MzY3lHdZyqBjv5BQu4hKt4NEsn1Asn5CqXY9onE3n3A2oXM3p3o5rIE+r4U/ono9h1gumWM1lWM4Tl1kgLTagLjegbjd", bundle: true },
  { n: "Iron", f: "NmOcNmCZNF6VMVySL1mOLlaKLVOFK1CBKkt3X2p6qKipOz5Dtbe40dLSk5SVQkZHa3BykJKSfIGLSVFgwcPJaXeNKk99LlSGLlaKLleMMFqPMlySM12WNV+YOmafOWScN2KZNWCVM12QMlmMMFaILVSDK013His7OztCLzZEN0BJRk5TPkZNWWFojJKUa3JzKTI+JTxaMUprLEpvLVOBMFaJL1mLMluPM12SNWCWN2GYOGKbP2ukPWmiO2ifOmacOWSZN2GVNV6RNFuLHTRPMjU/RkpWP0lYPUpZRlJdTFpjWGRtbXl+ZnJ3YmxvJDZIMFWBM1uNNF2PNV+RNmGUOGKWOmSaOmacO2eePGmfRXSuRXWuRXWtRXSuRXSuRXSuRnWsRXCkJzdLX2NugYuVjpifQ1RrVWd5Tl5saXeChpKbkJyjqLO3TFljPmONR3SsRnSuRXStRXStRXStRnStRXWuRXWuRXStSXmySXqxSnqxSXqxSnqxSXmuRnChOVh8RU5eV2Z/iZWgYGpwHSg3SVptZXJ/aXmDYG14fIiPmaWqe4aMKjpIOlqASnmvSnmySnmxSnqxSXqxSnqxSnqySnqxTn+2TX62Tn+3TX62SnepLkhkMUBQS1NhT1x2PE5oQE5dMj5OLzlHLThERlFdVmJtTVhjaXR+f4qSdH+HUmBoRFJfQ2aOTn61Tn62TX62Tn62TX62TX+2Tn62UoS6UoS5UIS5UoO3NVFsPEdRRU9fUlxuSlltS1hoT11pTltpRlVjT15sXWt4hJOaTFdeg46TqrO3cX2FY252t7/CXW17TXinU4O5UoO7UoS5UoS6UYS4UoS5V4i9WIi9WIi6UnmjNkRTSk5UPUZYS1hsRFJkSVdpd4SOZnSEUWJ2XGt4eoeQoa2zQ0tOmJ6f2t7hf4iRX2t1c36HT1hgQWOFV4i7V4m9V4i9V4i8V4i8WIi8W42/XI2/VoKuSUlEeWNJWE9QPkFTQU1jR1RoUVxuo66zaHSDNkdfR1VkTlhgXmduPEVMUFpgcXuEc36IdYSMeISOb3yFPU5dVoGsXI2/W42/W42/W43AXI2/YJLDYJLDVoGpPzs1eF5GSURGMDdOJTBIJzFENUBXWmd3XWx6SllriZWeT1hdWmVqcHuDWGRsbX2EhpOblZ+mj5mfZnB4gYF6UF5oVn2kYZLDYZPDYZLDYJLEZpjIZpjIYI24MTk/cVlDY1hUMkJbLzpQMTlQTVtxWWl4TVttVmBrcXZ3XGNoWWRsp7G1pa+yWmRrVV5oU11mU1xlYmxzhJGWmKCeYmVcVXeUZJbEZZfHZZfHapzMapzMaJrJT3ORSkM+Yk5AUkQ8RTkzODg9aHeCbnuEc3+Jc32DR0xPQ0dKUFJUS01QT1VcU11ocHqEYmt0WVpbaFpIeHZthYeBxKyAh3pdUWh5ZpbBapzMb6LQb6HQbqLQZZO5PD0/eVxJmHdXmHhRaGRhcYOTX2t2bnuEcnt/PUFGJyYmU1BLT05QTFJcT19ueISNfYSHj3te0rJ80bOBzLCB2rl+2bZ3nYRZS2R5b6HPdKfUdKfTdajUcKDJMj5GaFA/j29TvJVkY082VFdbbXR6c3p+f3hqhnBQgGZFe2NGgXVogH97eXZwh4N2o5Jx2bmA2rmA2rl8zqdoxJVTuIdIl3NER1ppdKXReazYea3YeazYd6rVW4CcMTY6RTovmntXzKp0rpBinIRfmYNix6p92ruM2ryI2riA1bJ52bZ51rBw169v1Ktq0KNfzJ5dwZhbqX5KpHZEZEYlQ0pLXIGfeavWfLHae7LafLLbe7HaeKrRapS2PlFfX008yal24sB+4sCA3rp+3Ll90610z6VoyZpbxJNRvo1Ou4lJuIZFtINEpnU7mm00bUUei1gvjlsyRzoqa5OzeKvTe7Hagbfdgbfdgbfegbfdgrbdf7Tacp6+NUBFg2xTzqdux5pZwI5Pu4dIsn0/sHxArnpAqXY8oXI2n3E1onQ2qX07roNAqoFChVktm2Q2mmU3TEU3fKzOgbfdgLjd", bundle: true },
  { n: "Steel", f: "iEfNiUfNiUfMiUfMiUfMiUfLiEfMh0fKhEbGgES+dT+uazyeXDWJTjJwPC5VOTNNREVXR0pcPzNZYTmOfUS6h0fLiEfMiEfNh0fNiEfMiEfMiEfNiUfMiEfNi0rOi0rOi0vOjErOhUnFbD2gXDmIRzJlRDRcPzdZPj1TRkxaUV1lVmdpWmtuW21wW25xXG9xXnByUltlRTtcWDh+d0OwiEvJi0vOikvOikvOikvOi0rNi0rOjU/QjU/PjE/PiU7ITTR0R0xcTVthU2NoVmZrWGptWmxwWm1xWmxxW25xW25xXG9yXG9yXG9yXnF0YXV4YnN3WWZtSUhfSzZtcEKjh03EjU/OjU/PjU7PjU/PkFPRkFPSkFTSfEu1REdrUmuBU2lyWG1xWWtvWmtwWm1wW25xW25xXG9xXG9yXXBzXXBzXXBzXXF0X3N2YHR3YXV3YnV4XG1xSk9cRDRda0GXjVPNkFPRkVPSlFnTlFnSlFnSfk2yRkhtYoCgXX2ZUmt6V2tyW25yW25wXG9yXG9yXHBzXXF0XnJ2XnJ1X3N2YHR3YXV3YXV4YnZ4ZHh4Z3t5b4F/coKCS0lcfEyulFjSlFnTl1zUmF3Ul1zUkVnJWz2BQktsZYWmZYutVHKIWG10XG9yXXBzXnF0XnN1X3J1X3J1X3N2ZXd3a318d4mGi5yYnKylkKGbcYSAY3NyWGppQkZOdUmfl13TmF3Um2PWnGLVnGHWm2HUkVzHbkiXQD5kYH+dbpa5ZoqlVnB8XHB0XnJ0X3N0aHp6eYuKjqCcn66oqbiwlKOddoWCYHFuVGRjU2RkVGRkUWNiP0FMfFGnm2LWm2PWn2jXn2jWn2jXn2jXn2fWmmTOgFWrQzllWneTcZu9bZW1ZYGMeo+LgpaRdomFan56X3JwWWxoWGpnVWVkVWZlVGRkVGNkU2NjUWNiRU9STzpolGLIn2fWn2jWom3Yo23Xom3Yom3Yo23Zo23YnmrSaUuNOkxmW3udb5a6aIaaW3BuVWdmVmdmVmhmVWdmVGZlVGVlVGRkVGRkU2NjU2JiUmFhRE9STjxmkGK+oWzVo23Xo23XpnLapnLbpnLapnLapnPapXLYf1qoLy9TLEVkRmWHUnSYT2h/UF9gVmZlVWVlVWVkVWVkVWRkUmRjUmNiUmFiUmFhUGBgQ0tPUD1mk2bAo3DXpnLZpnLbp3LaqnjcqnfcqnfbqnfcqHfZf12nLjFTJj9dIj9hJkRnQmSJS2yNSGJ1S15lUmNjU2NjUmNiUmJhUWJhUWBgUWBgUF9fS1lZRzpZl2zCp3bYqnfcqnfcq3fcqnjbrX3drH3drX3drH3cgmKpLjZYKkVlKEZoJURmJEFkI0RmPWOHTXabS2+RSGR6R1tkTl9fUWBgUWBgUF9fUF9fT15eSVRUYUt5qnvYrH3drX3drX3drX3drX3dsYLgsYLfsILer4LcVkh2Q1+AL1B0K0puKUhrJUZoJURmI0RnNlyAT3eeTHGZSWuKSFpgT15eT15eT15eTl1dTl1dTFhYS0NZkGy0roDar4LesILesYHfsILetIfgtIfgs4fgsobdb1mNTF12S26SMFV6LE1xKkpuKEhqJkZoJEZnMFN4UHieTHGVSFxkTl1dTl1dTl1dTl1dTVxcT15eW2lqT1BecFqKp3/Psojgs4fhs4fht4zht4zht4zht4vgmne8QkFbUGV/UHSYNFl9LlB0LExwKEtsKUlrKklqMFJzTnKSSV1lTF1cTFxcTFxcTFxcTFxcTFtbTFpbTlxcS1RYXUxxtozft4vht4zhu5Hju5Hju5HkvJDkt43ejG+qPz5UUmV/VXmdOF6EMVN3LlBxLU5vME9tPFdvW3J8UWJjTFtbTFxcTFtbS1tbTFtbS1paS1paTFpaR1FSX05yuZDgupHju5HjvpflvpflvpflvpflvpbluJPejXKpRUJcSmB0V3ueO2KHNVd5N1V1Q191XXN6UGFhTFtbTFtbS1tbTFtbS1taS1paS1paS1hZRlBRPj1JkXWuvZfjvpflvpfl" },
  { n: "Steel", f: "qWYyqGYyqGYxqWYyqWUxqWYyqGYzp2Uzo2QynF8xjVcsglArbUcmXUEoQjcqPzw0R0pGSk5KSD4ucUkol14wpmUzqGYxqGYxqWYxqWYyqWYyqWYyqWYyqGYxq2k2q2k2q2o3q2o3oWU2g1MvcUwvWUAqUEAuQTwwPT45R05NUl9gWWhqWmtvWmxxW25xXG9yXnFzVF9dSEI2ZkkskFsyp2c4rGo4q2o3q2o4q2o3rGo4q2k3r248r248r247p2s7V0EtSE5MT1xeVWRoV2hrWGtuWmxwWmxwWm1vW25wW21yW25yXG9yXG9yXnF0YXR4YXV3WmlnSktCVUAriFkzpmk7r248rm08r248rm07snE/s3JAs3JAkF42Rk9XUWt+U2lxWWxxWGtwWWtwWm1wWm5xW25xXG9yXG9yXXBzXXBzXW9zXnF0XnJ1YHR2YXV4YXV4XW9vTlJNUEEwf1U0rXBAsnJAs3JBtnZEt3dFtnhFkF85S1JaYoGhW3uXUmt5WGtyW21xW25xW25xXW9yXXBzXXF0XnJ1XnJ1X3J2YXV3YXV3YXV2YXV3ZHh4aXx7bH9+cIJ/U1RMkGA5tXdGtndEuXtLuntLuntLrnVIZko0SVRgZoenZYqsU3GGWG10XHByXXBzXXF0X3N2X3N2XnJ1X3N2ZHl4bH59d4iGh5eUl6ejlaWfdIeCYnRyWmxrSlJNg1o2uXtLuHtLvIBQvYBQvYBQu39PrXdLelc6R0lLZoWhbpa4ZIehVm55XHFzXnJzYHR1Z3p7c4aFiZuXobCqr721oK6oeYiGZHNwVWVkVGRkVGRkUmNjRkxGi2E8vIBPvIBQwIZXv4ZXvoZXvoVWvYVVtn9Sk2hESUI8XX2WcZu+bJKzYn6Jeo+LgpaRdIeDbIB7ZHdzXnBuXG5rVWZlU2ZlVGZkU2VkUmRjUmNjSlRRUD4rrXlPv4VWv4VWw4pbxIpbwopbwopbw4pbwopbvYZZfF1DP1JmXX6gcZi8aYedXHBvVWdnVWhmVmhnVWdmVWdlVWVlVWRkVGRkUmNjUmJiUWJhSFZSUEAupXdOwIlaw4pbxIpbxo9gx49gx49fxo9gx49gxo5gmG9NMjI0LkdkSGiKVHaZUm2EUGBiVGdlVWZlVWVlU2VkVGRkUmRjU2NjU2JiUWFhUGFgR1BOT0EvqHpTw4xexo5fx49gx45fy5Rly5Rmy5RlypRlyZRmlnFQMzU6Jz9bIz9gJ0ZqRWiNS22MR2FyS15iUmVjU2RjU2JiU2JiUmFhUmFhUWBgUF9fTVxcST4wq35Zx5JkypRmypVmy5Rmy5RmzplqzplqzplqzpprmXVUMTlBKEVjKEZnJUNlIkFkJUVoQGWJT3acSWuMSmV4SFtiUF9gUWBgUWBgUF9fUF9fTl5eSlhXY1A5ypZqzplrzplqzplqz5prz5lr0p5v055v055v0J5wX1FDQF59LE5xKkptKUhqJkZoJERmI0RnOV+FT3ieTHKXSmuJSFpgUF9fT15eT15eTl1dTl1dTFpaU0k6rINf0Z1w055w055v0p5v0p5v1qN31aN216J31KJ2dF9LT2R7RmqOLlJ2LU1xKkptJ0hpJUdoJEZnNFh8UHmfTHGUSV1mT11dTl1dTl1dTVxcTVxcTl1dW2hmVVNMhWpRyJlx16J21qN21qJ22qd72ah72ah72Kd7poJiQkVJUmqETXOXMlZ5Lk9zK0xvKEpsKUlqKUlqMVV2T3OUSV1mTVxcTl1cTVxcTFtbTVtcTFtbTFtbT1xdTVZUX0451aV72ah72ah73ayA3KyA3KyA3KyA06V9j3JYRUZLVWuGUXacNVp/MFJ1LU9xLU1uLk9tOVVuV297UmRmTFtbTVxcTFtbTFtbTVtbTFtbTFpaS1paSlVVWUw61qmA3KyA3KyB4LGG37CG4LGG4LGG3rCG1KiAkXVaRUNEUGZ9VXufOl2CNFZ3M1R0QFx0XXN7VGVmTFpbTFtbTFtbTFtbS1paS1pbS1paTFlZSVVVQEI+mnpe3a+F37GG4LGG" },
  { n: "Steel", f: "qGYxqGYyqGYyqGYyqmYzqWYzqGYzpWUzoWIzmF4xiFUse04rZ0UoUz4oRDotPj01SU9LTVJORjwuckspmF4wpmUzqGYzqWYyqWYyqGYxqGYxqGYxqGYxqGYxrGo4rGo4q2k3q2o4oGQ2fFEvZkctRTYlQzkrQz40RklETlhYVWJlWWlsW2xvW21xW29xXG9yXnFzVmFfSEI4Y0YrkVwzpmg4q2o4q2o4q2o3q2o4q2o4rGo3r248r248r248qGs8VUAtTFVXUmFlVmZrWGlsWWtuWmxwW2xxWmxxW25xW25wXG5yXG9yXG5zXnF0YXV4YnV3XGxrTE5GVEIthFczpWg8rm48r247r248r247snI/s3JAsnI/lmI5TlZgU22DUmlzWGxwWWtvWmtwWm1wW25xW25yXG9yXG9zXXBzXXBzXXBzXnF1X3N1YHR3YXV4YnZ5XnBxTFNPTD4tf1U0sHFBs3JAs3JAtndFtndGtndGmGU9TlJZYIGgX3+dUmx9V2xxWm5xW25xW29yXG9zXXF0XXF0XXF0XXJ0X3N1YXV3YHV2YXV2ZHh5anx8a318cYOCdISDUVBImmc/t3dFtndFuXxLuntMu3xMsXdKbk00Rk5WZISjZ4yvVnSLV211XG9zXXB0XXFzX3N1X3N2X3N0YHR1Znl5coOCgZKQk6Sgmqmli5qVb4F+X3BvVmdmQEZCimA7uXxMuntLvYBQvYBQvoBRvH9QsXpNiV8/SUVCYX2Wb5e4Z4upWHF+XXF0X3R1YnZ2bH9+fpCNkKKcnaynpLKqipqUbX56WmtqU2RjU2VkU2RkUWNiREQ7nGxFvYBQvYFQwIZXwIZXwIZXwYZYv4VXuYJUnXBJUUU6WHaOcZu9bpa3ZICLeI2KfJCLc4aCZnl2WW1qVWdlVGdkVWVkVWZkU2VlU2RkUmRjUmNiRElEa080uIFUwYdXwIVXxItcxItcw4tcxYtcxItcw4tcvYhablM7PFBlWXqabpW3aIabWWxrU2ZlVWhmVWdnVWZmVWZlVWRlVWRkUmRjUmNjUmJiUmFhQklFak82soBUw4pbxItbxItcx5BhyI9hx5Bhx49hyJBhx49himZHLTI6K0ZkRGWHUXOWT2mAUWFiVWdlVGVlVWVlVWRkVGRjU2NjUmNiUmJhUWFhUWBgQEVAbVI6toRZxo5fx5Bhx5Bhx5Bhy5RmzJVnzJVnzJVmyJNmiGZLLjZAJkBfIz9hJ0RnP2OITG6OSWR5SF5mT2NjUmNiUmJiUmFiUmFhUWFgUWBgUF9fSlVTYU03uolfypNly5Vmy5Vmy5Rmy5Vmz5prz5prz5przpprjGxQMTxJKUdmKEZoJkRmJEJkJERnO2GGTXadTG+TSWZ9RltkTl5fUWBgUF9fUF9fT15eT15eRU5LgmVIzJlrz5pr0Jprz5prz5prz5pr055w055w055w0Z5xX09BQ2F/L1F2K0tuKUhqJ0ZoJURmI0RnNFp/T3edS3KYS2yLSVtgTl5eT15eTl1dTl1dTl1dTVhYWVFDpYBd0J1x055w059w055w055w16N31qR316R31KN3b1lDTF5yS26SMVZ7LU1xK0puKEhrJkZoJUZoLlJ2T3idTHCSSVxjTl1dTl1dTlxdTlxdTVxcTl1dWWlnU1RNe2NLxphw16R416R316R32ql82ql82qh82ah8s4xqTEhEUGR8UXWYNlp/L1B1LE1wKkttKUprKUlqMFJzTXCOSl5kTVxcTVxcTVxcTVxcTVxcTFtbTFtbTVxcS1RReWBH2Kd92qh82ql83a2B3a2B3a2C3a2C16h/pIJkSEREUWR6VXmbOV+FMlN2LlBxLk5vMVBuQVtyXXN6T19gTFtbTFtbTFtbTFtbTFtbTFtbS1tbSlpaRU1Mf2ZN2quB3a2B3a2C4LGG4LGG4LKI4LKI4LGH2a2DpoVnTEVAS15wWHufPmOINVd4N1d1RmJ2X3R5TV5fTFtbTFtbS1paTFtbS1paS1paS1paSldXRE1NRT82tpFw37CG4LGH4LGH" },
  { n: "Coal", f: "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", bundle: true }, // green 1K bundle
  { n: "Coal", f: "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", bundle: true }, // green 1K bundle
  { n: "Iron", f: "InAdIG0cH2sbH2cbHGQaG2EZHF0ZGloXGlYYFD8XHy0pOT9GwsLDZGdmHC8doKagb3Judnp2ysrKPVk9GVQYGVkXG1sXG10YHmAZHGMaHmUbHmgaH2saIG0bKHQfJ3EgJG8fI20eIWgdHmQcH2EdH1sdGTsYMTg4OkNOOUJOVVthaG9xZWloOz06TlBOV1lYU1ZWOUI+GDkaHlkbH14bIGIdH2QcIWYcImkdIm0eJG8eJXAfK3okKnckKHUjJ3MhJm8hJG0hJGUgHD4bPUBAQ0lWP0hWQkxaWGJsYGhtcHR2dXd1dXd1dXd2YWdoYGlrTVZTHj8eI2IfJGofI20fJW8gKHEgKHMhKXUiKXckMoMpMoMqMoMpMoMpM4MrM30rLFElU1VRWltmVF1uVF9xWWRziI6Sm52bnZ6coKKes7Svx8jCrLGtipGQfoeIYmtpKEwjM3wrNIMrM4MqM4MqM4MpM4MpMoMqN4ktOIktOIguOIguOYMtK1AlT1NWWltnV1tqUlxvSlZlYGlym56cnaCcqquoyMnC09TM1dbP1dXPx8nCpqunhoyOY2xpLFYnOoYuOIguOIguN4gtOIgtOIktPI0yPI0yPI0xPYkyK1ImR05UTVRmVFhmS1NlPUdYRFJdYWpypqmlubu20tPM1NXP1NXQ1dbR1NXQ0dLMzM3EvsG5ipCSQlBOL2coPYwyPIwyPYwzPYwyPI0xQpI3QpI3QpI3Nm0sOEVGTFVoTlVoUVVlPkRWPEdUQlJebHd8xsjB1NXM1NXP09TP0dLNzM7J0tPO0dLO0NHLzc/Hu7+5a3R8M0k3PoM0QpI3QpI3QpI3QpI3SJg7SJg8SJI7KUMpRE5eTFVpUVdoS09bNDpGQE5bRlNge4WIz9LI0NLHz9DH0tTPzc7Kw8XAyMrEzc7J0NHM0NHMz9DKlJqdWmRsLlIqSJQ8SJg8SJg8SJg8TZw+Tp0/OnAuMjw+RE5gSlNnSk9ePUFMO0JNQk5dTVppXWpzmqCfyszC0NLG09XN09TPyMnEw8bAyszGycvFzc7I0NHLxMfEb3mCR1NRPnY0Tp1ATZ0+Tp0/U6JEU6FFM1wpRUtVRlBjSFFlNj9TPD9KO0JLQ0tZRU5dSVhoW2lzlZ6cztHG0dPI0tPM0dLNyMrE0dLN0dLNzc7Jzs/K0dLLoKWlZG14NEw4TZJAU6JDU6JEWadIWadHRn84Lzs6RU5iO0dbNkBVTVNfNT9MNDtJREpYR1FjT2BtYXF4m6OhztDEztDEzs/Jz9DL1NXQ09TP0dLN0dLNz9HLxsjDdn6FVWBnNFwtWaZIWadHXaxMXaxMWqJKJTonPkdZNkBUV2JwVF5tHyk9FRwvOUBOREtaTFhqXW55X252nKShy87BzM7Cz9DK09PP0dLN0dLMz9DL0NHK0NHKoqenSFVgJDkkW6RKX6xLY7JQY7JQY7BPN18vPUZSXmd2YGt5U19uLz5RGiM1ICg3P0ZUQ0xdVmN0XWx3YXB3nqaizM7DzM7Ey83GycvGzM7Izs/Ky8zFzM7IiI+TQVBdJTgpXqZOY7FQaLdVaLhVaLdVPms1UFpoXWl6Xmx7YW15ZXF7RlBdICs5JzA+QEhWRE5hTV5yV2l2aXqAoqqnx8rBxMe+ycvFysvGztDIzc/HwMO8dH6DQE9eKTwvYqhRaLdVbb1abr1abbxZV5BHRlRUZG97aHN+bHeAZ3J7ZnB4V2JsOUFNO0JNOkRWOkpfP1BlRlhrWGl3mKKky8/Fzc/Fzs/IzM3E0tPKzM3HX2pzQlBfMEM8YqRRbr1ZdMFdc8FedMFdbLFXNU4zS1FZTVNcTlRdUFhgT1hiTlllTFZhT1hkS1ZlRVNlPk1hPk5iPU9iQlJmb3qDt7y3ztDHzc7FyMrBwcO9VGBsQlBfNEZCYqFQdMFeeshiechie8hieMVgWZJIMEwpL0MsKzgtLzc3SlhqUmN2UmN1Xm6AYnKDe4eRXmlzOEZXPk9iPk9jPU5iSllpkJeayMzFyMrDtLe0S1hkQU1bK0IubbFZesdi", bundle: true }, // green 1K bundle
  { n: "Iron", f: "InAdIG0cH2sbH2cbHGQaG2EZHF0ZGloXGlYYFD8XHy0pOT9GwsLDZGdmHC8doKagb3Judnp2ysrKPVk9GVQYGVkXG1sXG10YHmAZHGMaHmUbHmgaH2saIG0bKHQfJ3EgJG8fI20eIWgdHmQcH2EdH1sdGTsYMTg4OkNOOUJOVVthaG9xZWloOz06TlBOV1lYU1ZWOUI+GDkaHlkbH14bIGIdH2QcIWYcImkdIm0eJG8eJXAfK3okKnckKHUjJ3MhJm8hJG0hJGUgHD4bPUBAQ0lWP0hWQkxaWGJsYGhtcHR2dXd1dXd1dXd2YWdoYGlrTVZTHj8eI2IfJGofI20fJW8gKHEgKHMhKXUiKXckMoMpMoMqMoMpMoMpM4MrM30rLFElU1VRWltmVF1uVF9xWWRziI6Sm52bnZ6coKKes7Svx8jCrLGtipGQfoeIYmtpKEwjM3wrNIMrM4MqM4MqM4MpM4MpMoMqN4ktOIktOIguOIguOYMtK1AlT1NWWltnV1tqUlxvSlZlYGlym56cnaCcqquoyMnC09TM1dbP1dXPx8nCpqunhoyOY2xpLFYnOoYuOIguOIguN4gtOIgtOIktPI0yPI0yPI0xPYkyK1ImR05UTVRmVFhmS1NlPUdYRFJdYWpypqmlubu20tPM1NXP1NXQ1dbR1NXQ0dLMzM3EvsG5ipCSQlBOL2coPYwyPIwyPYwzPYwyPI0xQpI3QpI3QpI3Nm0sOEVGTFVoTlVoUVVlPkRWPEdUQlJebHd8xsjB1NXM1NXP09TP0dLNzM7J0tPO0dLO0NHLzc/Hu7+5a3R8M0k3PoM0QpI3QpI3QpI3QpI3SJg7SJg8SJI7KUMpRE5eTFVpUVdoS09bNDpGQE5bRlNge4WIz9LI0NLHz9DH0tTPzc7Kw8XAyMrEzc7J0NHM0NHMz9DKlJqdWmRsLlIqSJQ8SJg8SJg8SJg8TZw+Tp0/OnAuMjw+RE5gSlNnSk9ePUFMO0JNQk5dTVppXWpzmqCfyszC0NLG09XN09TPyMnEw8bAyszGycvFzc7I0NHLxMfEb3mCR1NRPnY0Tp1ATZ0+Tp0/U6JEU6FFM1wpRUtVRlBjSFFlNj9TPD9KO0JLQ0tZRU5dSVhoW2lzlZ6cztHG0dPI0tPM0dLNyMrE0dLN0dLNzc7Jzs/K0dLLoKWlZG14NEw4TZJAU6JDU6JEWadIWadHRn84Lzs6RU5iO0dbNkBVTVNfNT9MNDtJREpYR1FjT2BtYXF4m6OhztDEztDEzs/Jz9DL1NXQ09TP0dLN0dLNz9HLxsjDdn6FVWBnNFwtWaZIWadHXaxMXaxMWqJKJTonPkdZNkBUV2JwVF5tHyk9FRwvOUBOREtaTFhqXW55X252nKShy87BzM7Cz9DK09PP0dLN0dLMz9DL0NHK0NHKoqenSFVgJDkkW6RKX6xLY7JQY7JQY7BPN18vPUZSXmd2YGt5U19uLz5RGiM1ICg3P0ZUQ0xdVmN0XWx3YXB3nqaizM7DzM7Ey83GycvGzM7Izs/Ky8zFzM7IiI+TQVBdJTgpXqZOY7FQaLdVaLhVaLdVPms1UFpoXWl6Xmx7YW15ZXF7RlBdICs5JzA+QEhWRE5hTV5yV2l2aXqAoqqnx8rBxMe+ycvFysvGztDIzc/HwMO8dH6DQE9eKTwvYqhRaLdVbb1abr1abbxZV5BHRlRUZG97aHN+bHeAZ3J7ZnB4V2JsOUFNO0JNOkRWOkpfP1BlRlhrWGl3mKKky8/Fzc/Fzs/IzM3E0tPKzM3HX2pzQlBfMEM8YqRRbr1ZdMFdc8FedMFdbLFXNU4zS1FZTVNcTlRdUFhgT1hiTlllTFZhT1hkS1ZlRVNlPk1hPk5iPU9iQlJmb3qDt7y3ztDHzc7FyMrBwcO9VGBsQlBfNEZCYqFQdMFeeshiechie8hieMVgWZJIMEwpL0MsKzgtLzc3SlhqUmN2UmN1Xm6AYnKDe4eRXmlzOEZXPk9iPk9jPU5iSllpkJeayMzFyMrDtLe0S1hkQU1bK0IubbFZesdi", bundle: true }, // green 1K bundle
  { n: "Food", f: "OWikOWikOGilOGagJjtYMyorQC4pkGg+oXxNiGpEd15AYVI9T0lDSEVDUkk9bFQ2kW5AsIVOuolPtoZLtYRKsIBHonNAsIJPXFJBNV6RO2elOWelOGilOmilPGyoPWyoPWynMVB3NDA1MSYnOiopcVIztYhPxJZcx5pdx5xgxJpew5hdwpdbv5JWvpFVvZFUuYtPtIZLr4BHq3pDmGg4kmIzlHVLM090PWynPWyoPWyoPWyoQXCsQXCrO2SWKzE9Oy4vMykqQi4nfGNFpH1MyJtfwJNYwpZZw5hcxZlcxJhcwZRauotTt4hPsIFIqXpEp3dBqntFpndEnm8/mnNENEheQXCqQXCrQXCrQHCrRXWuRnWuN1uELywwLiQkOCwrV0EvgWlJhGVAvpFXvI5UuYtRuoxSu41Uu41UuYlTrn1IrHxHrn9Is4RNt4lQtYdPqXpGlWU2mW9APEpYRnStRnWvRnWuRnWuSnmySnqxRnOnN1h+IzFDOiokb1k/gWlJeFs8sINOvI5WuIlSu41UwJNZw5VdxphfwZNdv5FavItVuIdStYVQsIBMoXI/lGQ0jmAySE5WS3muSnqySnqxSnqxTn62TX61TX61SXirLjlKQi0if2ZIgWpJd10/qHxJvpFXvI1VuYpTu4tVvY1Yv5BcvY9ew5hny6Vz0q561bF0yZ9htopUnG07rH9JWE9DTXmrTX62Tn62TX62UYS5UoS5UoS5TXemNTM4TjMmiG5NhGtKdFY6k2Q0rn5FuYpQxJZb06t048GN7NOk8tyz89628d6z8Nus8dia1a9rw5hdqXtGonZBcVk6SW+YUoO5UoO6UoO6WIi9WIi9WIi9R2mMOSklXkQvinFOhGpIdVU2pndDtIZMuohP5sWC79ag8Nmo79yx79668N++7tmy8Nuy79qo3L5/vZJUsYNKpndCiWc9RF95WYi8V4m9WIi9XI3AXI2/XIy+OlNrQCojbFE4jHNPhm1Nfl4+tIVNvI5Tr31G379/7NWf7dqt58ec37OG8du51I9U4K588N638NigyqJgtohOtYdQrIRRR1FZXIu7XI2/W42/YJLDYJLDYJHANUZXRCkefmNFjHJPiG9OgGFBpXdCtodOtoRN1K9s69Sg7duy365904RI58Cb0oxU26Jx58KW7c2Z1K5rtIZKrX1Em2w5XVFDW4mzYJLDYZPEZZfHZZfIY5PBMz1HSC0fjHFQjXNQhm1Mf2A9soNKtYZLuYlRw5lU6tOc6cqe6MKb4K2F47SQ4K2E8dOy0YtS4rV/3Lx+rX5Dq3tBq3tEfmI+VnmZZpfHZZjHapzMapzMZJO+NTk/TjQiknhVjXNPhWxMhGA+qHdAq3lAsIBIuIxK686T0pJa0pJh4bCF0oNF1IJF1pVh7Muk8Nux6c6StohLtIZLt4lPoXxKVWx9apzMap3Mb6LQb6LQZZG5NDAxWD0pk3pVjnVQh3BPhmM/nm85qnpCsYFItIVG6s2O6cqa5ruS04ZL1oJC1oJD1YJC2qNy79257tWcvZFPsoRIqXpEnHI/UFlbbqDOb6LQdKfTdKfUZZC0Ni8tXkMuknlUjnRRiG9PiGdCsIBJrn9Gs4VKr4BD4MB+69am37aKz3s+1H8/04JD04FA3at97t2579ijxJpWroBEq31Fp3tGU1dScqTPdKfUeazXeazXYYeoPDg4X0k0kXhUjHNQiG9Pg2E+uYpRs4RLsYFJsoBH0qpp6tKd6s+l0JJg2J9v7dGt6cqj79287Nu07Naew5lXpnc9oXI9m248UVBJd6fQeq3YfLLab5u+domXtre3Rz0vcl5Cc19EfGhLelo6lWg4p3hDqntGoXVFsohQ4b6E6tWl7dqz7d687N++7uC/7ty30LiOroxapXc/pXY+oXQ/elEoTk5JeazTfLLbcJe0kZ6p7O3u8vPzxsbF19XS0M7KqqWebFhEi2I0j2Q0oHI/glgwmW5Axp1f4caL2MGRy7KLt553oYJai2U7i18xnG47oXI8o3Q9pHU/flYuSVJUf7PZgbfe" }, // Pet Food bag
  // shop tiles no pack table has (VIP points, Hero XP bottles, a chest's resource chest, empty pick slots): skipped silently
  { n: "__skip__", f: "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" }, // vip
  { n: "__skip__", f: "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" }, // vip
  { n: "__skip__", f: "N2OcN2GaNF+WMl2TMFqOL1eJLVOFK1CBKU59L0hvhoyYvr/BqamoSkpJPUBFQkNHp6WkQUJFcnJyqqelXkUyhWpRln9oh2RFdUoqRDMzKkt3M12TNF6XNWCZO2agOGWdN2KZNmCVNF2RMFqMMFeILVSDLFGAK015J0BhJjA8R0NAXVZSYV5gYFtdYltVZ15Vcm1jYl1VYlRFjn1sfmJKbkktXzsnJiQvL1N/NWGWN2KaOGOcP2ykPWuiOmmfO2abOWSYN2GVNV6RM1yNMlmKL1F7KjhKU05PX1phSlNpQlFqYl9hYF9iXGFrfnd0iH9wj4h8e29kXD4pXDgkQzc3KURnOWOWPGecPGmfPWmhRnWvRnauRnWuRnauSHatR3auR3atR3auRW+gNUhdaWdocnJ+WWuKSWeOc3h/wJ9rwaFtnZKBeoSRq6ukrKKNsambdmhaUzUoRTtAO1+MRnWuR3WvR3WvR3WvSnuyS3uyS3uySnuySnqxSnqyS3uySnarM0tnX11gb3J/Vm6RRmqVZ3SDuJlsxqNox6FlyKRptZ97hYmLlpqdn5KEqaOTSUZGN09vSHWpS3uySnuyS3qzS3qyT3+3T3+3ToC3T4C2T3+3T3+3Tn2zOVh5U1tham98V3KWR2+dX3SMrpFryq2B5ta907eMx6FpyKJnu51whIeIc32Om45/bHByP2GJT3+1Tn+3Tn+3ToC3T3+3U4W6U4W6UoW5UoW6VIW6VIW6RmqTRFFaY2x3WXeaSnaiUXWZnIhwwKJz5tnCyraXx7CL0rmTxJ5jxJxhwZtojod/gIOOjYJ3Q1JlT36uU4a6U4W5U4W6U4W7WYm9WYm+WYm9WYm9WYm8VYKyMkVWXWNrXHqZTXqlTXmif4F/tYxa2sWq08OpwaZ3zrmS3dC61r+dv5liwJhau5ddj4aBi4SFYWNoSXCZWYm9WIm9WYm8WYm9XI7AXY7BXI7AXY7BXI2+QGKCTFhjXnWOT3+nS3+qV4KjoohktotQt5JdyK6I2cWk5dvI2Mm0w6qH2MOlv5pjvJFRqopgg4CFeHJwSGmMXY7BXI7AXY7AXY7BYZPEYpTEYZPEYpTFWoeyMEFSVGx8TJu6QbDRPbraTMPYnph2s4hNtoxQuI9Wt5Zm0L2fu5tx0riW08Cq1L2co45aiJKFdHuGbmhoS26RY5PFYpTEYZPDYpTEZ5nJZ5nJZ5nJZ5jIQmOCRlhqSp6+NrbbLbvfLsHjMcXkWLTDkoZqtYpQtopPto1QvJlmyK2I1cOtz7mf0ruei5yGTrTTZ4aeTE9YWYOrZ5jJZpnIZ5nJZ5nJa57Oa57NbJ7NZZG7MkNYTXWRNZfKJ4zBJYy9JI69JI67H4WzL26UeHFlsIZSs4dMsolMtJBdq4ZRtpdspH9OYn+ILISzXXWVPFBmaJjFap7Na57Na57NbJ7NcKPRcKPRcKPRT3KSRFRqS5zHLpDIJ4a8JIO2JYSzJoSxLISwL4KvMHSfW2xzpoFRroFFrYBFrIBDqHxAg3xoMICqSX2nP05iWICjb6LQcKTScKPScKTRcKPRdqnVdajVcaLKNUthV2+KSafYMI7HJoS7I4K1I4GxJIOxJIKvJ4KtJoCsJnWiTmd3n3pOp3k9pXY8kHRSOHmbRI+zTFlrOU9kcKHKdanVdqnVdqnVdqnVdqnVeq3Yeq3YZ5K0PEteeZazdrngNJPKJoO8I4C0IoGwI4KwJIOxJIOwIoCtH3ypHXGeRmN4lHBLlHFKT4GZQZzBRl5tND5IZY2veazWea3Zeq3Yeq3Yeq3Yeq3YfbTbfbPbaZS0PEtddYejf56+V6vSJZXHHH+1IYCvIIGvIoKvIYCuIYCuHn+tGnmpG3GiQXGOT4KWPJzERWV4NztBTm2EeqzSfbTcfLXcfbTbfrLbfbPcfbPbg7jfg7jeeqvORWF3U2V6ZG2BW15wXJi2OKHNHIK0Hn+sIH+tH36sHH2rHHuqGXioFnmpGoWzMp7FQ3KJODxCP1ZmeanLgrjegrnfgrnfg7neg7negrnfgrnf" }, // heroxp
  { n: "__skip__", f: "gELDfkC/ez+6eD21dDuwcDmqbDelaDWfYTKSf2yTr6q2Vk1jysjM2dnYnJqcPDBHNCNFmJWdhoOEXFdU1NLRkIV7kHtjjm1OfVIxXTM4WSyCeT21ez65fUC9g0bFgEXAfkO7ekC2dz+xczysbjqmazmhZjeZWjWDWzt+OiNRRj9GX1hWW09Ua1tgZllYY1tWbGdgU05FWU9Ed21eiXFbdlM3bUMqQiIsWS6De0G3fUK6f0S+hUnGg0jCgEa9fUS5eUKzdj+ucT2objykajqfZjiXRCljRTlHX1FXX0xpW0VyYkpsZ1Fpb11reGtmf3lrhH1zfHBjaEw2YTsjUzUxPyFVcj+ofkS5gEa8g0e/j1LPjlHOjVHNjVDMjFHKi1HJi1DIik/Hhk/BVjZ5XVVfdWl1eF2QclCbfFiRsItytJBwnXqLk3OirqGdpZqGp6GTbV1PVDIiWDo/WjF8i1DJjVDMjVHNjlLOk1fTk1fTk1fSk1fSk1fRk1jSk1jRkljPZD6MWU9ceGx7fGOceVSpgVehs4p7xJ9jyKJkyaNtt5SLnH+gsKCnqJiIrKaYWkhGTi1WgEy1k1jSk1fTk1fSk1jSl1zTl1zTl1zTl1vTl1vTl1zTl1vSd0qkVEpicWh2fGace1uugFmorIB+wqBv38qqzax8yKFnyKJqvZd9mXabmHqcpI+Efm94aD+PlFrPl1zUl1vTl1zTl1zTmmHVm2DWm2DWm2HVmmDVm2HWi1m+T0JkaGZxeGybfGCxgFuyoXSKvJVj3suuzLuj0buZyq2AxqBkxp9kw5h0nXSUmXuXloJ9ZEZ3kl3Im2HVm2DWmmHWm2DWnmfVnmbXnmbXnmfXnmfWmmbRUzxxW1xkcm2UfGeygWG2j2idtYlj1L2d1siwzreUxKl84NG3yKp/wZtjwZlcv5RnnHmRln+LdWBudk2enmbWnmfXnmfXnmfXomzXomvYomzYomzYoGzXeVSkTUxda2qDfG6xg2a5h2W0qH5yt4xSvJ1u1sOkybGJ4dO55drI1cKpy7GNvplgvZRVs4tmlXqPg3B0YEF/oGzWomzXomzYomzXpXHZpXHZpXHZpnHanm3PTT5nWWBxbHurbInFZ5XOaqLKp5BntIlNto5Rt5FczLOPz8CnwqmHwaB04NLA0biTs41RpoZoiXOLgW5xX0F6pHHXpnHZpXHZpnHZqXfbqXbbqXbaqXfadVSZRkteV4unRr3gOcjoNM7sONLrb7e2pohctIpOtYxQto1Sxqh9vaB64M+5wamO3MWrj5d3aLXGb4ylallhdVKUqHfaqnfcqnbbqXbarHzcrHzcrHzcpXnTTD9pS2yEPZ7MKZbIJZjFJ5zHKZ7IKpjBSHaNmX5ds4hOs4lOtIpPwaBzspZuz7eYtpVrg4V0KpK8W4WoVUVgl23Aq3vcrHzcrHzcrHvcr4DesIHfr4Deh2WsRkhiTpG4MZLJJ4e+JYW3JYa1KIWzK4WxLoCsNmqOgHRir4ROr4RIr4NIroRHrIBFnn1SSH6ZOYOxVWGAY0p9qn7Xr4DdsIHfsIDesIDes4bgs4bgroTaVURxVWB8TJ7QMI7HKYO7JIG0JIKyJYOxJoKuKoKuKYCsKnCWZ2xpqH5HqXw/p3o9oXZCXnaAM4eyUnCPSUBbl3K7sYXesobfs4bgsobgsobgt4vhtovioXzGR0VicoWma7HdMI/HJoS7I4G0I4GxJIOxJYSxJIKvI3+sIHypI22aYWhqoXVCn3E8c3VxN4y1UYCcRkFOb1WIsYfatorhtoritoritoritoriuo/juo/ilna4TFBnhZO0i6vTUqTUI4a/IH+0IoCwI4GwJIKwI4KvI4CuH36sG3inH2qZWmlxdHZpQpG4U4qtREZSTT1ap4LLuY/iuo/juo/iuo/iuo/iuo/ivJXlvJTkqYfMUUhqZG6GbnWOaXyYWKXQKI/CH3+yIH+uIYCuIH+tHn+tHX2rG3mpGXmoHn2sLY+5Uo63RklYPTREj3OtuZLhvZXlvZXlvZXlvJXlvJTkvZXk" }, // heroxp
  { n: "__skip__", f: "IGgbIGobIW4cIW4bIG4bIW8aIW8cH2IZG04XGUAVGzgXHDgXHTsYHkYYHksXIE8ZHFUYH2IaHFgYH0sdH1UeHmEaHlgaIlgcIWYcIW4cH28bIHAbHnAaHm8bLUQpMkwsGUITIEYXH0gWIFoaHE0UFiUPKiUfMysnNzEuOzY2QDw6Tk1JXWBXWV1UWF9TSFY/JC0gR0dEO0A5KjYnNTw0ZGpiMUMqHEMWHlwYJHIfIXMdInMcQ05dTVRdO0NIXWJgZmlgR0c2fmRKrntcyIpexYZTv4JKsXtEo3I9clAyeXFkvr+uoKKTsrOkn5J+lXZWfl1CZ0o0TjglPzYth4N7k5SFTVtCJVwcJ3cfJXgfTV99TWOBSmSBQlJngISAra6fvLCd2qFu6qBV5qBX3JlU66ti8rp37sKPk35mk5KCtrytjZOJrK6b0q177q9q6K5z5ahitYdFXUkzlpiMtbauRFZAKWohKXsjdmhvbWZybW6EZ3aXV2V2qa2iwsS818ev6LeA986d8c6j7c6r/vLb/vLb59OzbmZVqrSnkpuPnKSXrJ6A6adY5KNc7qtq76lRrnU4ZmJUeH93YmdfJ1QgMH4of3B4eW15gHmNhoWdXGqIhY6RoKKarrCk29TE/fDZ+9222a+I99Wy88uj7b6Odlo/l5yUnqefh5CIk5KD0ZhW4JpM3JdV5ppH3pI8ZE40gIqDc3t0KUAkM3kqgHN+fHF/gnyQi4mhcXWLY3SBusS2vMW3xL6q8Mqj77yJ1J1n4ax85Kx54aBlj100VVRQWF9gTVdZVFhXuINU2pNMy4ZL2o9H3446fVEuS1NZRVBYJDUqMnEngHWAf3aFgn2RjY2mdXSJX3CIjpmTlZ6UkY+B2Kd4359g0Y9Py4pV1Y9T0odHjFQrSUREUFZaS1FWT1NWqHdS04pNv3pI0IRK0YI/cUgsQUpTSVJbJjUsNHEpgHWBgnuLgX2QkJGqcm+Ea3qWSFBUWV9cYl5Xv4ZU1ItGzYVDuHM/yX5AwnY6d0AhRDw/TlFYSE1UTE9WonJTzIVOuHRJxnxMvnFAXz0wOUNNd3uAMj41N3Usf3R+hH6PgHuNkZKscW2BdIGdRUxUWVpZYVtXr3dHzIA6x307smw3w3c7t2w2cTogRTw+TU5WR0tUTU5YonJVx4NTtHNSwHlUrmhIUjo6OUdVQUlVIC8jPn8yfXN8hn+PfHaHkZKsc26AeYOiQklUbWpnjIN+qXBFx3k2wnQ2sWg0v3E5r2QybzcfSj1BTk1VR0pWTk5Zo3JawH5ernJitnZnoWZXQjpHOkpdOEVSIjokRo06eXB6iIGQeXOCkZGqdnGGeIGfQUZSU0tKbV9dpWk/xXUywHAxsWMwumw1rF8vbzMfTz1DUExUSUpWT09bm3BjkG5th3yMjoOSem16NENbOkxhOUVUJEEjTZc+R1VwVltxWlpshIafeXaNdn6cQkZTTEVGV0ZGo2M6wW0nt2UqrmU5uW1CpFgzbjQlVz9EUktTSklWTFFhcHKBWHWXf63Mi7vXTXifMlByUWByWGBqLVQsUp5DVnWbVnabTmqPRlt7Q05pXWmIQ0ZST0ZHWURHl2NKqWk/plxBw4Baum5PpGdaflhRXkNGVklSS0hWSU9jQFh3P3GfrdfuvuXzSYCsMFJ2RVZqTFZdOWg0WKRIVnSaWXqgWnujWn6mWnmgWXWZQURST0RDWkVGe1lUkFVIvmRG9cxm6KxbqldLe0RCYkJGWEhQS0dVR01iP1N0OWqZj8LhnM/oQHWjLU9xNkZZJTI1QXY5XKlKRk1aYGp2WXGMW3uhW3yiXXugQEJNbGBdinlzbUZChz0xwV9A98th6aFTsVhJfkI/ZENFWEZOTEVRSUlaOUJhNFmEfavPgq7RNmOPK0dlGjAoM1stV5tHX65MsHxp0pZ/rZCFUV5yUWmKVGWATD8/XkY+Z1JOXjs4dTMorFQ977pe4pROp00+ejQsaD89ZEJBZUVFb09PSz5QOUdpUGCCYGWFNk9yOk9iLk40XaFLYrBPZLNS" }, // resource chest
  { n: "__skip__", f: "HmAYIWscIW4cIWwdIW8dIHAbIWYbGUsTGT8VHDgXHzgaIDobID8bH0QZHkUYH0kYGk8VG1YXGUUWJ0wkG1AYG1QXHEwZHVMYH2QbIG8cHXEZH3EaH3AbHnAbSVZDJj8iID4eMUkpIEoZIFAaJTQSPzMlSzgtTDkvTDszSDw2R0I/XFxYbG5laGphZGlbS1FAMjArTEpJLTAqKi8oUFNRWl9WM0QsJkkdImMcInMeInMdInQdTFhmO0ZSQkhQb3BtU1ZLcGNPrn9gzYxk0o5a0IxTzIpMxIhHrHhBaU83nZqLuryqoaKUtLGgrpZ2q4RckmxNdlU2TTYiR0E4nJuPk5WGPFEyJWYeJ3cfJXgeVWaEU2mIR1x5T1llq66ht7aozbGT56Fg6qNa4Z9c4qNg8Ll79saQ3L6Xc2dVrrSkoqmbmJ+Sr6iO469t6Ktm8rZ156pdmnE6X1NEpKedpKefJ0ciK3ckKXwjeWx1bWd2dHqWW22LgImJoqed4uHX07SP9s+g+tu158Wf++jR/vLc/ezOsZp7fH9zrLaqiZGHnqaXxJ9s66ZS5KFh8apf6qJLhFkudn1zeYB4SVZGKmUkL4AognV/d2x7iYWdc3eTXGt/p6yll5yRvLyu9OzZ/ObG7cWa4bmU9c6m8MSVzZxuZFlKoaqhhY6Hh5GJn4xv4JtM2pVP4plR5ZhAvHo2XVlOeIR8XGZfHkQaNIIrhHiGeW9/i4mheniOZ3SMkJ2ZvMa4vcO02cGj8cKT6bN6yJFf6LF+4aRs0I9TW0IuWmBgUlhaT1hbbWBU1pFQ0YxM0YlK241D0IQ3UkE0SFNaQElQHjgbOIMthn2MenKDjYulfnuRdX2YYG94mqWajZaMq5J24qVr3JhVv39F1ZJV04pLwno9VzgnUFNXTVNXSVJYY1hSyodRyINMw3xJ0YNHvnU3STkyR1FaUVddHzcdO4QviIGRenKBjo6mgH6UeHyYSlZoWV5bWV1ch2tS1I1L04hDuHQ7xHxByH0+q2QwTi0iTE1TSk9WSE5VX1VSw4JSwn5NvXdKxntKpWA5PzU3SFBZbnF2IzshQIg0iYOTeXCAkI+ng4CXd3mTUF51U1VUaGlnfWJPzINAy346tG43wHU8wXU6oVosTCsiTUtSSU1VSE1XYVVVwIBVvntVu3VTvXVRlFlCODdAOkhTP0ZOHzsbRI84iIGRd259j42khoSad3eQWGaATUtLjIeEh2tayH07yHg3sGUyvnE5u243nFUpTyslT0tRS0tUSExXZVdZvn5ctXhhs3RmsnJjhVhSMjlNO0tcMDtEK1UmSZc8iH6MeG59jYqgiYeedXSNWWaARUFCY1tbeVpLxHY3xnQzsGItvGw3tmg0mlEoUisnU0pRTUpUSkxZZVldo3RohHJ8iIOXiX2OY19xLkRcO0tdLjlCMWMqTpxASVJoSUtedXWLh4ehcnKMWmaAR0JFT0dIcU9BvnAwvmspq1wstmo8s2Q6kkopWS4sWElRTklTSUxaVlxtaXWMWoerl8Xea6DEQWeNMUpnbniEOkdJPXY0UqBDV3idUXCVRmCCSlx7T1t5VWF7SEFEU0VJb05JrnZSn1o8unJWyohbsGdUk2NZaUdFXEhOUUhTSUtbRlNqN1mAWJO/1PP9hb3cPGuWL0xrU19wNUdBSog/WKZHV3eeWXuiWX2kWnykV3eeT2F8SD9CVEZGZ0pJhFdPo1NB3JBS/OBrzHZMlFBJaz0/YEhOUkdRSUpZRVBpNVV8Soa1ueH2Z6XMNWKNMExoNUNQIDknVZhGW6pKZWx1XW6DWXWXW3ujXHykUGF8Sj9AjYF9cVVSeEA5oEQ03o1N+9diznFKmU9HbDw9YEdOUURNSkdVRUdeMURqRHKemcDeWYmzL1d+JDxPJT8lQXU1XqhMX69NyotyzpuJbGtwTmOCVmyOUVRhTDYsa1VOX0VDZjcwijwuy3lI+8tjw2VDkUI0bjUwZEJCZEFCaUhJbExSPDtXPU1xWWWFUFl7NE1sM0dPQW87YKpPZLJRZLRS" }, // resource chest
  { n: "__skip__", f: "KFKNJ0+KJU6HI0yDI0mAIUd9H0R3HkN1Iz5lbXaGlpymN0FSlJiiur7CaXF+ITJLf4WQvL/EgYeSIDhaH0N2IUV5IUh8Ikl/IkuDJE2FJk+IJ1CKKFKNKVeTKlSQKVKMJ1CJJU6FJEuAI0l9IEd5IEV2KUNol5yj4ODghISG1tfYi4yQ3Nzdamtv4+TkhYeL3d7fTFhrIUR0Ikd6I0p9I0uBJE2EJk+GKFGKKFKMKlSOKlaRLViSK1WOKlOLKVGGKE2CKEt/JEl7I0d4I0RwU11u29vbpKWkqKmtNDxK2dnanZ6eycvNKzRCxcbHbXWBJEZzJkp9Jkx/KE6CKFCGKVKIK1SMLFaPLVeQLlmSMVuVL1mRLleOLFSJK1GEKk16MU5vM1BxM05uWGJu2dnak5OTwMHCV1th3t/ghYWF2draUFNZ09PTYWlyMk1nKUt1KlCCK1GEK1SILlaLLViPL1mRMFqTMl2WNF6YMl2UMFqPL1eLL1F+VmRSpaycq7Gup62gjI6E09PNaGdg2NfU5OTiuLeyZmddysrD5eTizMvHgIJrqalcXmlKLVB8LlSHL1iKMFmOMVqSMl2TNF6XNV+ZN2KaNWCWM12SMluNP1RdtK1XusK2ubWcu69rnJVYlpBXkItTg39PhIBYi4ZRpJ5hhoJPhYFXiINQrqhHwLgxrqo6O1JZL1iJMFqNMluQNF6UNmCVN2GYOGOcOmacOGSZN2CVNlyKanBHw79uusO+uq+EvKReuqxkt7Flt7BmtrBltrBmtrBlt7FltrBkt7FkurNcubBDwLdCxbw2e4A/NFV7NF2PNl+TN2GWOGOZOmacO2aeQ3GpQnGpQnCnQGOFuLBK5uiv4erh58+J68t36Mt46dV96eCC6eGD6eGD6eGD6eGB6OBz3s9Yz7UxxaUb18I/7ONM39ZDXnNjQ2+kQnCnQ3CoQ3GoQ3KpQ3KqSHmwSHixSXivWG1o7OBc8/rd9PTf+9yI/tyB/duB/dyB/eWH/fOO/fSO/vSP/fSJ6thV1LAo0asVzKcS3MU4+/NT+/A+tbVNRm2QSXixSXixSHmwSXixSXixTH21TH21THinmJtW+e1y8vvv9e3J/NuD/duB/dx//d99/eF8/eSD/vKO/fSQ/fWJ6NVXyqcdxaISwp4T0bgv+/JT+/E+8+lEcYJfS3quTX21TH21TH20TX21UYK5UIK4VXaN1MlO9vGS8fv29+aw/Nx//eF8+uZz8NZa5sZN+ONu++iA/fGN/fWN5tZXvp0Wu5gUuZUSx6on/PNZ+/A//PBAzclMVHiMUYK5UYK5UYG4UIK4Voe8Voa5coJn9ORL9fi58vry+OOU+eZw6ctS1agzzp0typosyJ8x59Bb+et7/fSH5dVYtZISs44SsIkRvZse/PNZ/PE/+/BA+O5ChpJXVYKwVoa7Voe7VYe7W4u+VoCopqZO+utQ8/va8/bi+uZ+1rU9ypsryJktw5Ysv5IpvIwnt4chx6E28N9l6NhbrokSrYQQq38Qs40W+/Fb+/E/+/BA+/E+3dhLW3uFWoq9Wou+Wou+XpDBXXuG4tRM+u5r8vzs9+u8/OF27tZby6U0uYggtoQctH8ZsHoXrncVrHMVrXgXyqc7qoAQqHsOqHcNrYEQ+e5e+/E/+/A//PA/+u9EnaZfXYmxXpDAXpDCYpPBgYNh6Los8cxn996a+s9k+8pS+9BP+N5f17lFr4EZrHUWqXIVqG4Up2oSpmgSpmcPpnEOpXQKp3AJqnUO9ulc+/E//PFA+/A++/A/0MdFX4GVY5XFY5XFZZbCiXJI240Q240S77E1/MpK/MpK/MpK+spK+9dZ7NNavZcto2sPpGcRpGQQo2ENpF8MpGIKpWsJpmoHp20L8+Va+/A/+/A/+/BA+u0718YyZH+GaJrJZ5rJa53JYWtvwoMn3Y4P35QT+MNE/MpK/MpK/cpK/cpK+cxM+txe17hIp3MVoV8Lo10NpFsLpFoJpmEJqWYFqWcI8uJZ+/FA+/BA+/A/8+Iw2MQ3ZIGHbZ/NbJ/O" }, // vip
  { n: "__skip__", f: "UWZxU2dxVWhxV2pyWmtzXm1zYW9yZXFzaHR0a3d1b3h2c3p2dHt2d352eX93eX93eX93d353dHx1cnp2b3l3a3d2aHR1ZXJ1YXB1Xm92W211WGt2VWp1VGl1UmZxVGdxVmlyWmpyXm1zY3BzZnJzaXR0bnh1cnt1d353eoB3fYN3gYV5goZ5goZ5goV5gIR5fYN4eoF4dn54cnt3bnl3anZ2ZXN2YnF3XW93Wm12WGt1VWp1VGdxVmlyWWtzXWxzYm9zZnJ0anV0cHh1dHx2eoB3f4N4hIZ5h4l4l5h3qal5qqp5qKh5lJR4hol6god6fYR5eYB4dX14b3l4aXZ3ZnN3YXF4XG92WW12V2t1VWhxV2pyW2xzYG50ZHF0aXR1cHh1dXx3fIB4goV5hol5i416nZx35+OE+/qE/PuF+/mF3diClpV4i417hol7gYV6eoF5c354bnl4anZ4ZHJ4X3B4XG53WWx3VmlxWGtyXW1zYW9zZ3N0bnd1dHt3e4B3goV5iIp6jo97lZN7urV8/fqF/v+D/v6F/v6E+fWHqqd7k5R9jY58iIp7gYd6eoF5c314bXl4Z3V3YnF4XW93Wm13V2lxWmtzX21zZXB0anV1cnp2eH93gYV4iIl6j5B6mJZ9oJx+w72A/fyI/v+H/f6J/f6H+/iJta9+npt/lpV+jpB8h4p8f4V6eH96cXt5a3Z4ZXJ4X3F4W293WGpyXGxzYW50Z3J1bXd1dXx2fYJ4hYh5jo57lpV8oJx+qqSBzcWF/v2N/v6O/v6Q/v6O/PqOwbiCqaOCn5t/lZV+jI59hYh7fIN6c354bXl5Z3N4YXF4XW93WmpyXW1zYnBzaHR0cHl1eH92gYV4iYt5lJN4n5t6q6N9ua6C2s+J/v2V/v6Z/v6a/v6Y/vuV0cSHtq2BqaN+npt8k5N7iYt9gIV6d395b3p5aHV4Y3J4XXB3WmtzYG5zZXF0anV1cnt1e4F4hYd4oaF42tSD5uGG7OaK8uyP+vaX/v6h/v6q/v6u/v6p/v6g+POW8euP6+WK5uGH08+Cmpt6hIh8eoJ6c3t6and5ZnN4YHB4W2xzYG5zZXFza3Z1dHx3fIJ5iIt32NaC/v2E/v6F/v6K/v6T/v6e/v6v/v6//v/E/v68/v6s/v6c/v6Q/v6K/v6F/vyDxsSAhop8fIN7dH16bHh5ZXR5YHF5W2xzYG50ZnFzbHd1dHx2foN4io134+KD/v+D/v+F/v6L/v6U/v6k/v65///J///K/v/H/v61/v6h/v6T/v+K/v6F/v6Cz85/hop7fYN7c356bXl5ZnN5YHF5XGx0YG50ZnF1bHd3dXx2foN4io134+KC/v6C/f+F/f6L/v6U/v6k/v65///K///K/v/H/v61/v6g/v6T/v6K/v+F/v6Cz85/hop7fYR7dH16bHl6ZXR5YHJ5W2xzYG5zZnJ0bHZ2dHx2fIJ4iIt31NKC/v2E/v6G/v6K/v6R/v6d/v6t//69/v/C/v67/v6r/v6c/v6P/v6J/v6F/fuFw8GAhYl8fIN7dH17bHh6ZXR5YHF5WWt0X210ZXF0anV1cXt2eoF3hYd5mpt3z8qB39iF5d6I6+WO9/GW/v6f/v6o/v+r/f6n/v2f9O6W6uSN5N2I3tiFyMWClpZ7hIh8eoJ7cXx7and6ZXR5YHF5WWtzXW50YnBzaHR1b3l3eH53gIV4iYt7k5J6npp9qaN/uK2E2c6L/v2U/v6Y/v6Z/v6X/fuV0MOJtauFqKKAnZp9kpN8iIx9f4Z8doB7b3t7aXZ6ZHN6XnB5WGpzW210YG91Z3N0bHd2dXx3fYJ5hYh7jI58lZR9oJx/qaOCzcSF/vyM/v6N/v6O/v6M+/qNwLeDqKKDnpuBlZV/jI59hIh9e4N7dH57bXl6Z3V6YXJ5XW95V2lyWmxzX291ZHJ1anZ2cnp3eH94f4V5h4p7jo97lpV+npt/wr2B/fyH/v+H/v+I/f6H+viJtK+AnZuBlpWAjpB+hot+f4V8d4B7cXx7anh6ZXR7YHJ6XHB5" }, // empty slot
  { n: "__skip__", f: "JjpHLUJNUGZzVGl2VWp3V2t3Wm13XW94Y3J5Z3R4a3h5cHt6dX56eoF6fYR7gYd7g4d8hIh7g4h7gYZ8fYR7eYF7dH56cHt6and5Z3V5YnJ5XW94Wm14V2t4JztILkFNUGZzVWp2V2t3WW13XG93YXJ4ZnR4bHh5cXx5d4B5fYR7g4h8h4t8m5x7vbt+wL9+u7p/mJl7h4p9g4d9fYR7d396cXx6a3h5ZnV5YHF5XG94WW14KDxJLkNOUWd0Vmt4WWx4W254X3B4ZXN4a3h5cHt6d4B6gIV8hop+jY5/lZZ94t+F/v6E//6D/v2E2tWDk5N9i45+hop9foV8eIB7cXx6and6ZXN5X3F6W255Kz1JMUNPUmdzV2t4WWx3XG94YXJ5Z3V5b3p5dn97foR8hop9jpB/lpaAo6F+9PGI/v6F/v6F/v6F7eiHn5x/lpZ/jZB/hop9fYV8dX97bnp7Z3Z6YXJ6XG94LT5KMURPUmh0WGx4W214XnB5ZXN6a3h6cn17e4J7hIl9jo9/l5aAop6BsKqB9vSM/v6L/v6M/v6K8e2Lq6aCoJ2DlpZ/jI9/hIh+e4J8cn18and6ZHN6XnB5Lj5KMkRQU2h0WW14W255X3F5ZnV6bXl6dn96f4Z8iYx+lZV9oJ2BraaDwbaF+feT//6V/v6Y//6W9/GSvLKHrKWDnpyAk5R+iYx+f4V9dn98bXl7ZnV7YHJ6Lj5LM0RRVGh1Wm15XG94YXN5aHZ6cHt6eYF6g4l8np58086D3tmF5uCL8OiT/fyd/v6o/f6s/v6n/fuc7ueR5d+L3tmG0MuDmpx9g4h+eYF9b3t8aHd8YnR7Lj9MM0VRVGl1W215XXB4Y3N6aXd6cX16e4N8h4t91dSC/v2E/f6H/v6N/v6Y/v6q/v69/v/E/v67/v6o/v6X/v6M/v6H/v2Ey8mBhYp+e4N9cn19aXh8Y3V8LkBMM0ZSVGl1Wm14XXB5Y3N6anh5cn17fIN8h4x939+E/v6D/v6H/v6O/v6d/v6z/v7I/v7K//7G/v6w/v6a/v6M/v6G//6C1dOBhot/e4N+cn59anl9Y3V8L0FNM0dSVGl2Wm54XXB5ZHR6anh6cX18fIN9h4x83d2D/v6D/v6G/v6N/v6b/v6v//7E///K/v7C/v6t/v6a/f6L/v6G//6C09GDhot/fIR/cn59anl9Y3V9LkFNNEdSVGl1Wm55XXB5ZHN7aXd6cX18eoJ8hop9uriA9fKI+/iJ/PqO/vyY/v6j/v6x/v64/v6w/v6i/vyX/PqO+/iJ8/CHsrKAhIp/eYN+cX19aXl9Y3V9L0JONEhUVGl2Wm56XXB6YnJ7aHZ7b3t7eIB9god+jpB/pKN/sq2Bv7eF0seK+/mX/v6d/v6f/v6c+vaXzsOKvbaGsK2Bo6KAjZCAgYiAeIGAb31+aHl9YXV9L0JPNEhUU2h3WW15W296YHJ6ZnV8bXp8dX99foV9h4t/kZOBnJuEp6OFuLCG+PWP/v6P//6R/v6P9O+PtKyHpaKGm5uEkJODhouAfYV/dYB/bHx+Znh+YXR9L0JQNEhWVGl3WG16W257XnF6Y3V8anh8cX1+eYN9goh/i46Ak5SCnJuEqqWC9fGL/f6H/v+I/v6H7uuKpaKDm5uEk5WDio6CgYiAeYN/cX9/anl/ZHZ+X3N+LUFQMkdXUml4V216WW56XXB7YXN8Z3Z8bXt8dIB9e4R+g4l/i46BkZOCnZ2A7+yI/v6C/v6D/v6D6OOHmpmBkZODiY6Bg4mAe4SAdIB/bX1/Z3h/YXV+XHJ+LUJSMkhYUmp5VW17WG56W297XnJ7Y3Z8anl8b319dYB+fIR+goiAiI2BjpGBvLuB7eyG7++F7OqGtrSBjZCCh42BgomAfIV/dYGAb32Aant/Y3d/X3N+W3F9LENSMklYUmp5VW18V217Wm57XXF7YHN8Znh9a3l+cH1+dYF/eoR/f4d/g4qBiI2AjpJ9j5N+jpJ+h41/g4qBf4eAeoR/dYGAb32Aa3uAZnl/YHV/XXJ+WXF+" }, // empty slot
  { n: "Meat", f: "JjtVLzxLND5JLjhDMywvkntsj2FUikU4jkM5kDwxkkA0hFFBZ1lSmYBxmWFQn11Npmxco3trdXBqLUBXNFqKNl+TN2GWN2OZTo/ObpbExWQ/1Wg21Wg31mg2t5+SvoR0u3NgtW9dk1ZKwqGMvH9utWxas2NVsEg5tU8/tFRCvnZfsldEuFM/ulFBvFZEwFdGynpmt6SRQVBlP2icP2uhPmuiT5LQbpXFxGRA1Wc51Gc41Wg435WGyFNAz2BMyV1KqU9D3qiRyFxJ0GlV4p2OxVJByVtJzGxY3Z2C4KSL04Bmvl1Hw1hGzmZT2oFq8M+zinxuP2KMRXSpRXOpUpTSbpXFw2NC1GY802c71Gc5zl1L0mJNxlhFuFBBuW9g15B6zFtHz11J1Yl0uVdE1JV94a+Wynxn1JqE69G0h2ZNuYZv0nhkz2VQ3ZuEuqCIOFZ3SXitSHitU5bUbpbFwmRD1Gc+1Gg+1Wg90mZSyltFtH1maUM2zaCKz3xrzGJPxWhPxph64r2i4LGbxWFOyWZT3qKO7ciyx6ySrnNaxlZBzVxH4qeQqpN7PV1/TnyvTXyxVpjVb5bFw2VF1GlA1Gk/1Wk/z19MyVtGoHJbaUY54Laczod136GI2pF50XdhzWlT04Btw19Nz3VjzGRTzmdR8MmwyG5Xy1dEzm9c6Maqc2ZXS3KcUoK0UoK1V5nWbpbGwmdI0mpD0mtC0mtCy1lIzl1KvGhSmGZS576j5K2X0HZfzl9Mz15K0mJN3pOD1IN1yltKz1xK02NP676l1H5my1pH3Z+Gy6mJR1NfVYOxVoe4Voa3WpvXbpbGw2hL1GtF02xE02xExFNGy1pIympV6cCk2pSAzGRQz2BMzV9KymZQyWhS456MyWBQzltK02JPz2BL78apzHdfznti57uS1LeVVWZyWom3W4y7W4u8WZ3ZbpfHxGlO1G5I1G5H1G5IvGFZvUs81pZ+8NK50Hdly1pGzl5KzYlolHBYpHxow2dSylVF0F5N0V5M0WtW89Cw2KaQ6Mao4L6Y3beHbXRuW4avYJG/YJG/W5/abpfHxGtQ1W9K1G9K1G9K0KOSokZA16iW1pSC03Rh4Ypz2Ylyupl2j3RffGNOxnRaylZG0WJP02JQ3Ixz6sSj16yS37+Y1MGd3riFfYN5XIWrZJXDZJbDXqLcbpfHx21T1nFO1nJO1nFNzayYs395z6ebyYF6y1tM0mZR0W1WzIZnwJZ0wYxrx2JNzltK0F9N0WJO6bSU1qeI476bya+G1MSg3b6Pd351YIuwaZvIaZvIYKPdbpjHx3BX13VU13VT13VToINsqYZ6v5mS4buxvVpTzF5M1WpW1nFb1HBczVpI0WBO0WJP02ZS1X1l8dSu3byb1ruSwrCM3cKb18emaXRxZpS5bqDLbqDLYaXeb5jIyHRa2XlY2XhY2nlYeG1XblNBoHhxz6Wd3bOmvFVPy1ZH1mxX1WVR0FtK0WBO0F1Jz2VQ6Lab3MKdtZ10uamCz8Ce2rmQyci1Vmp0cKHIcqbPcqXPY6jgb5nJyndf2ntc23tc23xcrpd6WlNDVUU7tImB0K6h5MK0zoN23JeF0HJjy1NEzFVFylhH25aC79S2s6SDpKOCxbmZ2r2V1c21g4yGXYGcdqjRdqvTdqvTZanib5nJzHpj3X5h3X5h3X9hzr+rrJJ6a2ZXc2BXtYuAw6GT4MOy79fF7s694KmY2pyI5rml7dO42MCet7WWzcGf2sGY0s+2lZyQSmV0dqbLfK7Ve6/We6/WZ6vjb5nJznxo3oFm34Jl34Jki5ecwsC1wK6Wnohvk3ZhqYNttox0wpiAzKSK1LCW2Lid17eV2bSJ2b+Y2sSe28ysxci0gYqATmd1daPEf7LYf7TZgLTZgLTaaK3kb5rKz4Bt4IVr4IVr4YVrSWNzWmZtlp2du72yv6+buph/to1uuYVkvohlwY5ryJh00qqE27+a1c2zwsS0lpqPU2BgU3OFeKjIgrfZhLnbhLndhLnchLndaq7lb5rM04Jx44dv44dv44hv", bundle: true }, // tile found off-centre
  { n: "Meat", f: "QG6nP22lPmuiPWqgO2KRNEdeZWZnn4l+qH5vpXZmimBSjGZZwKCMqGdYo1lKoEM3pkU3qkw8q2NPqGVTsWJRqkg2slBAslE/uGBPxZaCdnFvNFR4P2qgP2yjR3awR3avR3avRW6eUFhmw66g7si3ymtaylxJy2FNtE0/wIZ11Yx3zGRR4ZmHzW9gy1pIy1xKx2RQ2ZN6y3Vfy2dQwlVCx1hGyVtJz3dg6c2zZGRnR3CiR3avTHuzS3uySnanRlBeybOo0oV2zGdW0mRRyVJAxFVDqEA11ZuHyWlVz11JzmpY2Y58uFE+z4Rs5bCX0pB56sCm2KuNlWBJ049724Rw2H1m6bmhoox4RGWLS3uyT4C4T4C3QVx7oJCG2qaZxVdI0GJPzl5I0npjomFPoV1Q4KiUyGFQy1xIwmtTwY914rif3KiRx2lWxGVR6MCs7te/iGtUsmZPyVA9zF1J56+Ypo52RWaKT4C3U4W7U4G0TlJhyrKl1ZuPxldKz2JPzl1Iu3JZZUk6m3Fg4amSxGhV0oNr3ZyD1o512JF7xm9dx2FP1YBu0Hhm3ZeC4LugwmJMy1hEzW1Y68WphHZpTnWgVIW6WYm9VoKxW1tow6mj37irv1pSzV1LzVxIwGhRhVlIuot06MCl4qaP1oZuymBMzl9LzmhU2Ix8zW5dyV1M0F1M0GdT8civymRPyllF3JqEyq2OSVNeV4WzWYm9XY/AW4q5SlNhtJuc2r2uz4l9xFVIzmFNyFlFu3de6cKl2peCzWlW0GJOzlxJzmJNzGpW7K2fymBSzltK0l9L0WhT882xzGtUzXFZ57mWtZ2EQVlxXI29XY/BYpTFYpPCSGF5n5GQx66n3bWjwGVbw1FCxV1K6byi2ZmGyVtL0F9NzWNOy3pgu3ti2ZiCxmNTzVpK0F1M02BO0nFa8cysyX1n5beY4raK1ruXWWt1YZG+YpTGZ5nKaJjHSF5unpyVuKCY0rSn1KSTs05GvmhZ8tG35aSQ2n1p1HJe0Ihom3tgY0c7nXJdvlNBzFhI0WBP0mBN3ZR55bud5sGp4cCc28GZ272QdoB/Y5C7Z5nJa53Oa5zJR1pkvbyvtYhywZ+Q07OhvoZ7rm5m47akwVhLz2ZR3ody1pd5tZJzp4lvuIxtxFpHzlxL02VS0WVR7b2d06CD47+czbCI18Od28CTeIOCZpO9a57NcaTScKLOSmV3ub2z1LCSrpuFtZeEvpmJtoqE5MCzv2NczV5M1GhUz2lS04ltwXNYwmFLzl1Kz15L0WFN1Xpi8M+r1a2O3L6VxK+J28Od2saicH1+a5rDcaTSdarWdqjTWoCegY2N1Miv0sCgjH1olHRgpH930aqi2KWbv1hQzl9P0WFO3Hdi0FxJ0F1L02RQ0mNQ0WhU6LKW5sqi2byWw6+GzL2c3bqR0MqzWWx1cqPLdanVeq7Zeq7YcqDFR1touL+62L+crp2BXU47Y0o9tYWA2LSn26qfv1xUyVlK2HNg0V5NzllJz1tJ0F9N1INv79KzqpZyp5lzvLGN2L+Z18OipKicT22CeKvVeq7YfLXbfLXcfLDYYIaiYHN9xMe+0LSVmYdyS0U4fGNbuo2E1LOl6ce53KOU78GxyWtcxl1Mx19O0H1q78613sakqqaGt7OT1cCa2MSiwsS0WWlwcp/CfbLafbTbgrnfg7nfgrnffrDUVHWLYG52t725yLSfqZN8b2VUjnBlsot9wJyL2bqn5sy47tG+7c687c+67NG44MSkybqXysGf2MGY2c2tvMCwX2trZYulgbXag7jfg7nfhr3iibzjiLzjh7zhgLHUXH+XUGFslp6iw7+0vayVp4lunIBoqYBmuIlvvo5yxJZ3yJ1+zKWE0ayD27eL3cGY2sqrzs24maGVTV1hZImjgrbZiLziiLzjiL3jisLmi8HnisLmisLnisDlhrjdcJu3Tmd3XGlvj5iXtLatwLaowKyWvp+Ev5d3wpl2xqF+z7OS1MGlyL+otbemkJWKXGFcQVJXZomhg7PUfKzLeqXCe6jGiLrc", bundle: true }, // tile found off-centre
  { n: "Wood", f: "OGSdN2GaNV+WM1yQJTtYXDoteUIqe0ModUkwfFtKZkk8gGxkbE9DZjMad0Qpf2FRQzYvQ0NIQ1JmK055LlSGL1eJMVmMQlmHs1pZvlhSvVhRvVhRvllRvllRPGigOWacOGOZN1+TIzRMUzwyYz8vdkEsdkErfEgtiVI0ilhAekYwczkdeDsbfUAfg0kofU0wX0Y1MjU7K0hsMlqMNF2PRV2Ks1xZv1lSvlpSvVtSvVtSvVpTRHKsRHKrQnGqQ3GoMlB0VkM5bk8+eFFCj1U9l1g8mVo5sG5ErXZKm25Cj1MsmEwkoVAnkVYpr4JHhmY2TDovO1uFQ3CnUm6etF1cv1pUv1tUv1tUv1tVvltUSXmySnqxSnqxQmiWLzpLOislWDwmcU06g1tJlFxDnV46m3E8vaBUupxQlnc+hkQalk8lq4dG17hh27hgbk0lOU5rSnmxWHamtWBev1xVv1xVv11Vv11Wv1xVTn62Tn62SnSjOzU9WTcwWDUqOh4PRSoXb0w4hVtKjmA60bZn4sVp38No1rlkbD0aZzoU2r5o48Zq38BlaE4pPlx/Tn60XHuruWBfwl1Xwl1Xwl1Xwl1Xwl1XU4W7U4W5PldzcEw8e0w7XTYoXTMfNRgKPygbc042kmw64sdv4MNn5slt2LpnajsXb0IZ2MBu6c11y6NbpWlBdFhLSlVoXHWcuWJgwmBYwl9Yw19Yw19YwmBYWYm9WIm8O01ibk9Ai1lDh1NAZDoqYjYhPSETSSweiWM05NB658pw5s51t5JNbToXVCgPgVgoqX9BpWIlr282nnE5dlcuU0A5vGFcxWBaxWFaxWFaxmBaxWFaXY/AXY++S1NWiWpQeldEkl5GklpFdEQxZzsjTicTZDgamnhBwKJas41RjFgrkWg3fFYndUsjUCYKiVImv5xU1LFbzKpYgVQrwGNZxmNbxmNbxWNbxmNbxWRbY5XFY5TCQUtSZE08cVREgV5KnWRLnWBFhE4xmmc5cU8oXTUbXzUcUioSknU817VezapUsI5HazcVkGIu3Lxi4MJl3LthckUfwWRayGZdyGZcyGZdyGZcyGZcaJrKZ5rJT2+MUkI1V0M3c1ZFiWBMomNAiWQvwJtPzqlWtpVOdEQjdUUf27xm48Vp27tg1bdic0IamHI85Mht4MJmz6pdYToiwWdgymhgymhgymhgymhfymhfbaDPbZ/PaZjEPERKc1hHVUM3fVxJiF8127th1rRZ0rBY0K1ZeU0iZDsX2L9o5Mdp5MhrxalcYTQacUYkvqJazKlesns+uY1YyW1izmxkzmxkzmxkzmxkzWtjc6bTc6bUcaTQQFJhcFRCYk9CYUc5fl8048Zq4MJl3L1j2bZjZDsYWTAWpIBA0LNnz69lkWQxd0wke1Mrl2s5tINIzZ1ayZNW0HFl0nBo0W9n0W9n0nBo0W9neKvXeKvXeKvWYYioPzkzY1FCV0Q4fFEstZZP2sFu0rVnkWUqi1cna0IdfUwcoW41vpBP06hk0qZg0aVe1qxpwJNbrX1HgFk1zXNo1HNq1HNq1HNq1HNq1HNrfLLae7LafLHZeazUZo+vRFReb1xNaU44iVktiVcjq24uzZtY2Kliy5tYyZhXxphXvYtIvo1OtIRHr4NIeE8mglApglQtUkxMz3t02Hhu2Hhv2Hhv2Hhv2HhugbjdgbfdgbjdgbfdgLTacp/ATU9PqYtjy6BjvotQvIhNtoJGs31Br3tAp3Y7pHQ6onQ3pXg4qn8+rYNBg1crmWM1lGM4XFpd0n9723x023x023x023x023x0h7zih7zih7ziiLzih7vihbneW3uRcVlErntJom89lWQ0nG41pHc3q388sIVBrIRBnHo+f2Y3ZVk8UVRKUT4pZ0ksV0s+a3uK1oR/3n933n933n933n943n93isHmi8HmisHmisHmisHmisHma5KtXU1DiVw7jVkxlWI0qIE/lXY6emc9YFxGTVlVVG14ZYqgd6PCfq7PbJOtaY6neanJkrXS2YiD4oN74oN74oN74oN74oN7", bundle: true }, // tile found off-centre
  { n: "Wood", f: "OGSdN2GaNV+WM1yQJTtYXDoteUIqe0ModUkwfFtKZkk8gGxkbE9DZjMad0Qpf2FRQzYvQ0NIQ1JmK055LlSGL1eJMVqMPliVlk/En03In03Ink3Ink3Ink3IPGigOWacOGOZN1+TIzRMUzwyYz8vdkEsdkErfEgtiVI0ilhAekYwczkdeDsbfUAfg0kofU0wX0Y1MjU7K0hsMlqLM12PQluZmFDFoE7JoE7JoE3JoE7JoE7JRHKsRHKrQnGqQ3GoMlB0VkM5bk8+eFFCj1U9l1g8mVo5sG5ErXZKm25Cj1MsmEwkoVAnkVYpr4JHhmY2TDouO1uFQ3CnT2ysmVLIoU/KoU7KoE/KoU/KoU/KSXmySnqxSnqxQmiWLzpLOislWDwmcU06g1tJlFxDnV46m3E8vaBUupxQlnc+hkQalk8lq4dG17hh27hgb0wlOE5qSnmxVHS0m1TKolDLo1DMolDLolDLolDLTn62Tn62SnSjOzU9WTcwWDUqOh4PRSoXb0w4hVtKjmA60bZn4sVp38No1rlkbD0aZzoU2r5o48Zq38BlaE4pPlx/Tn60WXm5nVbLpFHOpFLOpFLNpFHNpFLMU4W7U4W5PldzcEw8e0w7XTYoXTMfNRgKPygbc042kmw64sdv4MNn5slt2LpnajsXb0IZ2MBu6c11y6NbpWlBdFhLSVZoWXSqoFjMplTPplPPp1TPplPPplPPWYm9WIm8O01ibk9Ai1lDh1NAZDoqYjYhPSETSSweiWM05NB658pw5s51t5JNbToXVCgPgVgoqX9BpWIlr282nnE5dlcuTz9IolbJqFbRqFbRqFbRqFbQqFXQXY/AXY++S1NWiWpQeldEkl5GklpFdEQxZzsjTicTZDgamnhBwKJas41RjFgrkWg3fFYndUsjUCYKiVImv5xU1LFazKtXfVM5plfFqljSqlfSqVfSqlfRqlfRY5XFY5TCQUtSZE08cVREgV5KnWRLnWBFhE4xmmc5cU8oXTUbXzUcUioSknU817VezapUsI5HazcVkGIu3Lxi4MJl3LtgcEQuplnGq1rTq1nSrFnTrFnSrFnSaJrKZ5rJT2+MUkI1V0M3c1ZFiWBMomNAiWQvwJtPzqlWtpVOdEQjdUUf27xm48Vp27tg1bdic0IamHI85Mht4MJmzqpdXjkxplvLrVvUrlvUrlvUrVvTrVvUbaDPbZ/PaZjEPERKc1hHVUM3fVxJiF8127th1rRZ0rBY0K1ZeU0iZDsX2L9o5Mdp5MhrxalcYTQacUYkvqJbzKlesns+tYxmrmDKsF3WsF3Wr13Wr1zWr1zVc6bTc6bUcaTQQFJhcFRCYk9CYUc5fl8048Zq4MJl3L1j2bZjZDsYWTAWpIBA0LNnz69lkWQxd0wke1Mrl2s5tYNIzZ1axZFlsmLKsl/XsV7XsV/Wsl/XsV/WeKvXeKvXeKvWYYioPzkzY1FCV0Q4fFEstZZP2sFu0rVnkWUqi1cna0IdfUwcoW41vpBP06hk0qZg0aVe1qxpwJNarX1HfVdDsGPMs2LXs2LYs2LYs2LXs2HXfLLae7LafLHZeazUZo+vRFReb1xNaU44iVktiVcjq24uzZtY2Kliy5tYyZhXxphXvYtIvo1OtIRHr4NIeE8mglApglQtT0pZsGnVtmXZtmXZtmXZtmXZtmXZgbjdgbfdgbjdgbfdgLTacp/ATU9PqYtjy6BjvotQvIhNtoJGs31Br3tAp3Y7pHQ6onQ3pXg4qn8+rYNBg1crmWM2lGM4WVhqsm3ZuGjbuGfbuGfbt2fauGfah7zih7zih7ziiLzih7vihbneW3uRcVlErntJom89lWQ0nG41pHc3q388sIVBrIRBnHo+f2Y3ZVk8UVRKUT4oZ0ksVks+aHiXtnDbu2vdu2rdumrcumrcumrcisHmi8HmisHmisHmisHmisHma5KtXU1DiVw7jVkxlWI0qIE/lXY6emc9YFxGTVlVVG14ZYqgd6PCfq7PbJOtaY6ne6jJj7Pet3PcvW3dvW3dvW3dvW3dvG3d", bundle: true }, // tile found off-centre
  { n: "__skip__", f: "h0TMh0XMh0TLh0XMhkTMiEXMiEbLiETLhkXMh0TLh0XLiETMh0TMh0XMh0XMhETFXjOLY0t5npOlvbi4vbe3loiZVzxvTjhlv7y4+ffG/Pui/fyV/v2T/f2Wh0jOikfMikjNiUjMh0jNiUjNiUjLikjMiEjNikfNiUjNiUjNiUjMiEjNhkjIXzaKiH6N5+DP+/DA++6l/O+k+fC33da6vrqo+fOz/fWN/fiE/vmE/vqF/vyFikvOjErOi0rOi0rNikvOi0rOikvOi0vOikvOi0vOikvOikrNikvNiUvMbz6heWuD7OG+++OR/eF2/uN0/ud3/eh8/OyL/e+a/e+D/fF+/fKA/vSA/vaB/viCjU7QjE7PjE7PjE7PjE7PjE7PjE7PjE3PjE7PjE7PjE7PjE7PjE7Ph03FXUNy3tW4++CC/d5r/uBt/uJx/uR1/uZ3/eh4/ep7/et7++t7/e58/vF9/vN+/vR+j1HRjlHQj1HRj1HRjlHRjlHRj1HQj1LQj1LQkFHRkFHRj1HRjlHRgE23cWVv9OKc/d1o/d5p/uBr/uNv/eNz9t1y9+F2+eR51bpcq4w7vKJL8uF1/fF7/fJ6klTTkVXSkVXRklXSklXSklXSklXRklXRklXRkVXSkVXSkVXRkVbRgU+zd2pn9t6D/d9l/eBp/uJq/OFuz69Rk2wjnXgvtZRHfFQVckoVakshqZNQ891z9d1slFjTlVnTlFnTlVnTlFnTlFnTlFnSlFjSlVjTlFjTlFnSlFnSlFnShVO3cF5Y681u8cxZ7slY68ZX17FPg1gUcEYVWTkdTTMfVTobRiweQihHV0A4z6dV3a5Jl1zVl1zUl1zTl1zUl1zTl1zTl1zUl1zUl1zUl1zUl1zUl1zUl1zUj1fEYUJfu45F1J0805w905w8toIwdkkPUTIWTS5cYz2DTzBiWjZ0WTp1gnNw161h2aVEml7Xml/Uml/Uml/VmmDVml/Vml/Wml/Wml/VmmDUml/VmmDVmV/Vll7PcUeSe1U1z5c+05o91Jo8yJA7hV0pQCggek6ij1nFjVjBjFi9Vz5tvK2V2KlX2KJAnGXYnGXWnGXWnGTVnWTVnGTVnGXWnGXWnGXXnWTUnGXWnGXVnWXVnGTTglOrXkAwzJdA1Jo91Zs+1ZxA0rB7dmlfY0KBl2LLnGPTm2PRdk6ba1I6z51G2aRCoGjYn2nWn2jWoGnXoGnXn2jWn2jWn2nWoGjWoGjWn2jWn2nWn2jWnmjWe1GciWU805xB1pw/1p0/1p8/16ZS28GNmImJa0uElGPGn2nVjF64Z05Rz6RR2qdEomzZo2zXo2zYomzYo2zXo2zYo2zYo2zYomzXo2zYomzZoWzYomzXomzWdk+VkHNL1qdN2KJE2aNF2aVG2adI2atR3bx/p5eMWkNsbkuQXUR1oZOI3bdh37BJpXDbpnDZpnDZpHDZpnDZpXDZpXDZpXDZpXDZpHHZpHDZpXDZpXDZo3DYj2O7SDNCnYBE2rFY3q9T3rBS4LRU47hV47tZ5MZ+x7ugraejwb6269yt5MFb579Qp3TcqHTap3TaqHXbqHXbqHXbqHXbp3Tbp3XbqHTap3TaqHTap3TapnTYf1qjaF1qrZhtpYM54cBo6MZm6stl7c9m7tJo79Zs9eCD+e2k9+2g89979dhn8dJgqXndqnnbqXjaqnjaqnjbqnjbqnjcqnjaqnjbqnjaqnjaqnjbqnjalGy9bVx2zL6e1rlmmXUqm3cx5c5z+OV++ed8+up8+O18+u19+e16+el3+ONx+N1q99lkrHzfrHzcrHzdrHzdrH3drHzdrHzdrHzdrHzdrHzcrHzcrH3cnXPHXkttwLWf2b1q5Mlh3sl2iWYokm8q4Mpz+OqE+eqB+eyE9+qD9uh8+OR2999v+Ntq99hmr3/gr4Der4Dfr4DfroDer4Der4Der4DeroDer4DeroDepnvRbleCp5uI2L9x38FY7Np99++jybV4eE0ViGMl1cNz7dqC0rhntZhL3sdy895+9uB99Nx558tv" }, // gold key
  { n: "__skip__", f: "bjgFcj8MjGMsj2UukGYwkGcvkWkwk2sylm41mHA2mnI3nXY4n3o7oXw9o38+pYE/poNAp4NApoJApYE/o38+oXw9n3o7nHY5mnI3mG82lm41k2szkWkwkWcvbjkGcz8NjWMtkGYukGcvkWgwk2oylW00mHA2mnM2nXY5oXs8pH4+p4JAqYZEupxN18Ni2cdj1sFiuJhMqYVCpoJApH4+oHo7nXc5mnI3mG81lm0zk2oykWgwbzoHckANjWMtkWcukWcwk2kxlWwymG4zmnI2nXc5oXs8pYBAqYRBrYlFspBG7d5y/v2B/v6A/vyA5tVtsI1GrYlFqIRBpX8/oHs8nXY5mnI2l24zlWsylGkycDwJdEIOjmQukWgvk2kxlGsylm0zmXA1nXU4oHo6pH8/qYVCropGs49Iu5pM9+56/v6C/v6D/v6C8uV2uJZKs49KropGqYRBo4A+oHs7nHU5mXA1lm0zlGszcTwIdUIMj2Qukmgwk2kxlWwyl24zmnI2nnc5o309qIJArolEtJBJu5ZNw6JS+PF//f6H/v6I/v6G9Ol7wJ1QuZVMs49IrYhGp4JAo3w9nng5mnI2mG4zlmszcj0JdUMMkGQuk2kwlGoylm0ymW81nHQ4oHk7pn8/rIZCso9HupZLwp9Rzqxa+/SG/v6P//6R/v6P+O6CzKlYwZ5QuZVLsY5HqoVCpX4/oHk7nHQ4mG80lm0ycj0HdkMNkGUtkmkwlGoyl24zmXE1nXY5onw9qIJAvJ1N5NNr7N1y8ON39up+/vyT/v6g/v6l/v6g/fuR9uh98OJ27N1x4tBquZlKp4BAons8nXU4mnA2mG0zcz0IdkMNkGUuk2kylWszl24zmnI1nnc5pH09qYRA49Nq/v6A/v6D/v6I/v6R/v6i/v64/v7B/v62/v6h/v6Q/v6G/v6C/v2A28dkqIJAo309nnY4mnE2l24zcz4Id0MOkWUulGoylmwxl24zm3I2n3c5pH0+qoZB59xv/v6B/v+D/v+J/v6T/v6r//7F//7K/v7C/v6n/v6S/v+I/v+D/v6A4M9oqYNApH09n3c5m3I2mW4zdD4Id0QOkmUulGkylmsyl24zm3I2n3c5pH09qYQ/5thu//6A/v6D/v6I/v6S/v6l/v69//7G/v67/v6j/v6S/v6I//6C/v6A3sxnqYJApH09nnc5m3I2mG4zdT4Jd0MOkmUulGowlmsymG80mnE1nnc5o3w9qYNBya1W9Op3+vJ9+/SB/PeJ/v6Y/v6m/v6s/v6m/v2V/PeI+/SB+vJ98uh3w6dTqIJAo3w9nnU4m3E2mW40dD0JeEMPkmUtlGkxlWsxmW0zmnA0nXU4oXo8poA/rYhDuJZKwJ5PyqdV1rVe+/aH//6T//6W/v6T+vCD07FcyKZVwJ5Pt5RJrIdDpoA/oXo7nXU3m3A0mm0zdT4JeUQPkmUtlWkwlmowmGwymm81nHQ3oHk6pX49qoNBsItGtpFKvZhOx6VU+fJ//v6I/v6J/v6I9up8xKBSvZhNtZBIr4pFqYNApH0+oHg6nHM3m281mWwydj4JeUMOk2QtlWgvlmowl2symW40m3I2nnc4ons8p4A/q4VDsYtHtpFKvpxN+O98/v6D/v6D/v+C8uZ3u5hLtpFJsYxGq4VCpn8/ons8n3Y4m3E1mm40mWwydD0IeUMMkmUslWgvlWkwl2sxmG0zmnA0nHQ4oHg6pH09qIFArIVEsItGtpRI8uZ1/v6A/v6A//6A7d1wtJBHsItFrIVDp4BAo3w9n3g6nXQ3m281mW0zl2sxdD0HeEINkWUrlGculWgvlmkxmWwymm40nHE2nnU4oHk6pHw9p4A/qoRBrYhCya1V6t5w7OJy6dxwxahSrYdDqoRApn8/o3w9oHg6nXU3m3E1mm40mWwyl2owdD0HeEIMkmUslWgvlWgvlmkvmGsxmm0zm281nHI2nnU4oHk6o3w9pX4+p4A/qoRArIdBrIhCrIdBqoNBp4A/pX4+ons8oHg6nXU4m3I2mXA0l20yl2sxlmkv" }, // empty slot
  { n: "__skip__", f: "nmQvnmUun2Utn2cvn2kvoWsyo200pG41pXA2p3M3qHU5qnc6qng8rHo8rHs9rHs8rHs8qno8qnk7qXc6qHU5p3I3pm82pG41om00oWsyoGkvn2cvn2Uvn2UvnmQvn2Uun2cun2kvoWsyo200pG41pnE3qHU5qnc6q3o7rXw9rn4+r38/sIA/sYFBsIA+r38/rn4+rHw9qno8qXc7qHQ5pXE3pG41om0zoWsxn2kwn2Yun2UvnmUvnmcun2guoGoxo2wzpG81pnE3qHU5qng8rHs8rn4+sIE/soRBvJNIx6RRyKVRx6JQuo9Gs4NBsYE/rn49rHs8qng6qHU5pXE2pG80omwzoGoxn2cun2Yun2Yun2cuoGkwomwypG42pnE3qHU5qnk8rX0+sIA/soRBtYdEwJdK8eJz/vp//vt//vh+6tZtu5BHtoZEsoNBr38+rXw8qng7qHU5pXE2pG41omsyn2kwnmcvn2Yun2guoGoxomwzpW81qHQ4qXg7rXw9sYFAtIRDt4lFuo1H0a9X/vl///+B//+B//6B+/N7xqBOuYxHtolFs4RCsIBArHw8qng7p3Q4pG41omwzoGoxoGcwn2Yun2kvomwzpG41pnI3qXY6q3s8r38/s4VCuIlFu45HwJNL17dc/vuB/v6E/v+E/v+D/PV+zahUwJNMuo1Ht4hFs4NBr34+q3s7qXY5pnE2o200oWsyn2kvn2cvoGowomwzpW82p3Q4qng7rX09soJAtolFu45IwZRMx5tR3b1h/vyF/v6J/v+J/v+I/feE1K9bxppQwJNMuo1HtodFsYJArX09qXg7p3M3pG41omwzoGkwn2gvoGoyo200pXA2qHY5rHo8r38/tIZCuY5Fv5VKx5xQz6VX5Mdp/v2M//6R/v6T/v6R/vqK3bpizaNUxZtPvpRKuYxGtIRCr38+qno8qHU5pW82omwzoGown2kvomwzo200pnE3qHc6rHw9soJAwpxM6NNr8eFz9OR29+h8+/OG/v6X/v6i/v6l/v6g/v2V+fCE9uh89ON48eBz5MxovpRIsYE/rHs8qXY6pXA2pG00oWsyoGkwomwzpG40pnI3qng6rX09s4VB6NNr//yA//6C/v6F/v6L/v6V/v6l/v65/v69/v62/v6j/v6U/v6K/v6E//6B/vuA2sBfsoJBrX09qnc7pnE3o240oWsyoGkwomwzpG80p3M3qng6rn4+s4dC7d9x//+A//+C/v+H/v+N/v6b/v6w//7G//7K/v7E/v6s/v6Y/v6L/v+F//+C/v5/4MpksoNBrX09qnc7p3I4pG40oWsyoGkwomwzo280p3Q4qng7r30+tIdC7d9x//6A//+C/v6G/v6N/v6Z/v6w///G/v7K/v7C/v6r/v6Y/v6L/v6F/v+C/v6A4MlksoNBrX09qnc7p3M3pG40oWsyoGkvomwzpG40pnI3qng7rX09s4VB4sxp/vt///2B/v6F/v6K//6V/v6l/v60/v66/v6x/v6h//6S/v6I/v6D/v2B/fl+1rpdsYJArHw8qXc6pnA3o200omsxoGgvoWsypG40pXE2qXY6rHw9sIFAvJRJ3MBi5M1o6tJt7tlz9uqA/v6V/v6e/v6i/v6e/v2T9OR87thy6NFq5cxo2LpeuY9FsIA+rHs8qXY5pnA2o200oWsyoGcvoGoxo200pXA2qHU5q3o9r38+tIVCuYtGvpJKxZlPzaFV48Vn/v2K/v6P/v6R/v6P/vmI3LZfy6BUxJhOvZBKuIpHs4RCrn4+q3o6qHQ5pW82omwzoGoxoGcvoGoxomwzpW41p3M4q3g7rX08soFAtohEuo1HwJNLxppP27xg/vuE/v6H/f6I/f6H/feC0q1ZxJhQv5JKuoxHtYdFsYFArXw9qXc7pnI3pG41omszoGkwnmYun2kvoWwypG00pnE2qHY6q3o8rn8+s4NAt4hFuo1Iv5JL1rVb/vuB//+D//6D//+D/PV/y6ZTvpFKu4xIt4dFsoNCrn4+q3o7qHU5pXA2o200oWsyoGkv" }, // empty slot
  { n: "__skip__", f: "KleaKVeaKFeaKFeaKVeaKFeaKFeaK1eaKleaKVeZKVeaKVeZKFeaKFeaKleZKVeZJ1eaKVeZKleZK1eZK1eZKVeZKFeZKFeaKFeaKVeaKVeaKlqcN3CyV6DkK1mcKlmcKlmbK1mbK1mcK1mcKVmbK1mbK1mcKlmcK1mbK1mbK1mbKlmcKlmcK1mbLVmbKlmcKlmcK1mbLFmbK1mbKlmcKlmbKlqbKlmbLFmcK1mcKlqcNm+xLlydLVyeLVydLVydLlydLVydLVydLlycLVydLVydLlydLlydLlycLFyeLVydLVydLVydLVycLlydLlydLVyeLVudLVydLVydLVudLVydLVydLVudLVyeLl2fMV6fMV6fMF6fMF+fMV+fMV+fMV+eMF+eMV+eMl+eMl6eMl+eMl+eMV6eMV6eMF6fMV+gMV+fMl6fMl+fMV+fMF+eMl6gMF+fMF+fMF+fMF+eMF+fMl+fMF6fNGGcNmCeNmKgNmGfNGKfNGOgNmGfMluQKkp0JEBkIzxfJD1fJT9jKEVqK0dwLUt3MFOENVyWLlCCK0huMFODM1uSL1GCL1WGNGGcNGKfM2OgNGKhM2KgNGKgL0BTNUhfKUduK0VmLEhsNFqMLk14GiMyJCEjLyoqNzIzPDg7QD9BS0tOT1JRSk5NS1BVOkRNIycwUlNYMjhDKzRBPEFJU1phLDxOKkhwNV+VNmajNmajNmakQktZTVJaPEJLX2JjXV9dQEBHcllOpnVav4RduoBSsnpJpHJAjGI2WEIuiYZ5t7inmZqNrq6dj35pel9HXUM0RjQnOy4lTEhDkpCGfYB5NERXN2GUOmmlOmmlS1x7SF59RFx4Qk9igYR/oaGUvamW3Z5t551Y4ppV35pU66lf8bZ03rSEemxXp6mZr7WlmJ2PtbCX4rJ46q1t5axx0JhTi2c0Z11PqKmfo6WhMUVhPWmhPWypc2hxbGV0bG+GYXKRXWp0rbGlzc7G2MGi7LV39smU7caY8tWz/vHb/vPc0r+hcnBirriqi5OIn6eau5527alX5aVj8q5l6aZPg1kueHxxeX54SlJYOV2LQXCrf3B4eGx4gXqPhIOdW2qIj5aWoKObtber49rH/u/X+dy227aS+du5886n5rmKa1dCoqqglp+VjJaMnZN93ptQ4JhP4ptV55tFx4M4YVpMgIuCZGtmKkJbRnSrgHN/e3B+g32SiYifb3SLaXiCu8W3usS2yL+q88yl772Jzphk57KE5K154KBlelIyXF9dWmBhUVpcXlxXy41S2JBN0YlL3I9F2Yk5XUUyTlleRU5UIzJDR3SngXWBfnWEhH6UjIukdXSLW22DmaOcmqSZnJSF3qt636BhzItN0I9a1ZBU0YdFeUkpTExOT1VZSlJWVVRUvYJSz4hMwnxI0YVJy387Vj0wRE5YR09WIjFASXangXaBgXqKgn6Tj5Cpcm+EZ3WSTVNWXGJfaGFXx4pT1YtGyIJCvHY/yX9AvnM4aDkfSERITFBXR01WUVBUtXtSyINNu3ZJx31Lsmo7SDYzRk9YeHyBJzZFTXmpgHV/g32NgHyPkZOrcGyAcH2aR0xSV1pXZV1Xt3tGy4A6xHo7tG84w3c7sWgzYzQeSENHTE1WR0xWUlBWtHpUw4BTuHVPv3dRoWFCPzc8O0hURkxWIjFCVICxf3N+hX6PfXiJkpOscm6BdoKgQkdQdHFtin54sXNBx3k2vnE2tGk1v3I4qmAvYjEgTERJTE1VSEtWVFFYtHlau3tesHRjtXRik11SNjdIPEteMz5KLUVcWIe4e3B7iYCRenODkZKqdW+EdYCfQUROWFBQbl5crW0+xXUyvG0xtGUzumw2qFwuYy8hUkNKTUxTSUpXVlJbpnNjjG9yjH+Oj3+NcWNxL0FaO0tfMjtJNlFtW4u9RVFpWV5yXl5wiYqid3SKdH+dQkRPTEZHWUdGqmg4wW4ntWQtsmg9t2tAoVUxZjEnWERKUUpUSUpXT1VkdHaFV3qeiLXTdKfJSG6TMEtqXmp5PkhXQ2SGXpHC" }, // resource chest
  // the alliance gift chest at the end of a pack (silver, and red with a "5"; owner, 5 Dec 2026: a gift for alliance members, never a pack item): skipped silently
  { n: "__skip__", f: "ZWtvZWtwYGt1SWJ3WXKCX3eHY3mJYHaGXXCHUGR5fYqPlaGfkqOdkaGblKSflKOek6OdgZGMg5SPg5SPfo6KfYqKfIqIeoqHdIWFa31+bH5/a318Y2tvZWtvaW9zaW9zaHWAVHaQRWSBU3SVVneZV3qcXH+iUHGGXXV7fJGOf5WSZ3x6aX17aX58Z3x6ZXt5ZHl3Ynd2YHV0XnJyXHFxW29vWGxuWGxvYnd4a32BZm1zaW90bnR4bnR4aXV/VXaVR2mHV3ufWH6iW4GkYYmsWn6ZXHV8Ynd2bYSDZXp5Y3l4ZXl4Y3h4Ynd1YHV0X3NzXnFwXG9vW2xsV2ptVGdoVmtsUmRpVmZranJ3bXV5c3l9c3l9cXh/a3mIVVxnYWRwa3WIaXuVZYSlZIuvWnJ8XnNxX3JxYG9tWFxZTFpgRGGFQ16IQ2CNVWqPPluSN1mXPFiUXklIWz8tUUA2Y09EZWlqcnh8c3l9d32Bd32BeH2Cenl7dmRkaFNRf21ugnR9f32RdoCbYVtgZko1ZEYzckw0glAtXUNJN2rJOW/NPnDIuMbiYoXPRXXOTXfOg1hPhE4pd0Ujjl47e3l4d32AeH2Be4GFe4KFfIGFfX+BeWdlWUhIYlRZYlhfYlpmeHaMgmhnklcriFEqfUongkwnWT9DQnfRfJ7YtsLa2tzex9Dcqr7hVHzMgFdIhlInekgkk2VCf4CAe4KFfIGGgYaKgYaKgYeKgoWHfm9scFtabHOCSF93cm6AhYSdhGxtlVkpklsulGA0l2ExaEtIQHTPbpPQ3N/euMHT1Nfcg6HQV3vIk2NJl1sqh1AmmW5KhIWGgYaLgYaKhouPhouPhouPh4qNgXVzXl5pOkpWMk1iV0pQgX2ShW9xn2ApomQrpGYqpWUpZ0ZDPG/NXoXKzdPYt7/R19nal63TU3fDiV1CiVEijlUnmHFUiIqNhouPhouOi5CUipCTi5CUi4+Ug3l4ZHWJMEhaNEtgRjs7dm9+hXFzn18ooWMrm2AplVomWD5AOGnJgJ3Uv8bW1NbYqrbRhJ/UU3K+mWlJnGIuklgnm3ZcjY+Ti5CUi5CUkJWZkJaZkJaZkJWYg3x+Z32SKkBUKTZCNignal9ohXN3nl8qpGgxoGs7oGc4XEFENWbGPm7GQ23Brr3bT3fFPmzJZ2eTn2Q3m10qk1gnnXpfkZWYkJaZkJaZlpuelpuelpuelpqeg3+DWG2EN0VWR1pnSD9HaFhghXR6n2Ero2UtomMqoGEre0szRUl6NV61NGXEQ2/EOWXCSE1+hVU4k1wti1MmkVconn5il5qdlpqflpuem6Cjmp+im6Cjm5+ih4SGQ1RqTVZkQFNgTUhTYVFZgXF4nl8rnmArkFcpjVYreEUkaT0lTjQ5P0h9QFqqZlFkj1cypWYyomIsllkoklgon4Bmm5+hmp+jmp+ioKWnn6WooKWooKSni4ODX3KHVXCJOkFHUz8/Zltlf252nV4roWIsm2IznGEzk1krjlYri1Mqg0wsfk04mFsroWMrn2ErmV0oilIjklcooYNqoaSnoKWooKWnpaqspaqtpamtpamsj4aEYlheWV1paWNpe3B/iIabf293nF0pomEpn18ooWAqoWEsml4qjVQmhVAljlYrkVosklwukV0tmGIxjVYpkVcopYVspqmspaqspaqtqq6yqq+yqq+yqq6wjoODcFxZe2x1bGBqZFhjcmx7f210m1wonF8rilYrh1Qug1IskF81nGY4oGc0pGg0pGUvomIto2IroWAplVgmj1Uop4Rqq66wq66yqa+yr7S3rrO2r7S2oqatgHd6cFpQe2hmd2lyg3mIgX6Tfm11m14oomQvp208qGs3qGcvo2Ioo2IopGMppWUqpWUppGQqo2IroWEqilgug2BBmol5nqiqrrS2r7S2tLi7tLi7s7i7e4ufSV55PEFQX1VccWNqfnF/gHmMfWtxnV4qomEqoF4no2Eno2Mno2Mno2IooGAoml8smGc8l3FOkHpfioBtcXVuZXRzWGlpdICBtLm7tLi7" },
  { n: "__skip__", f: "qGUwnV84TCw3UTM7kFxUtGhMwXJDtm88fEdCSitAOhMWPhodTygjllk4rmc5r2Y5smA1rVUvrFY6sWRCsWM+pWE2omE4p2A0mFczZTgsOx0eMBgadUYpqWUyq2k2pmY7Xzo/TSQ1djA0iT49mUg/nU5BbD5RTjFJOxMWPBYYQx4gYjIrmVxHm1lGoVM+sFw/rVc9pVM4jEMvekU7YzYxcz81bDUsQBgbNhkcNRsajVcyq2k2rm07rGw9ckdFXCk8dDtIcD5RbEJbcj9PXkFbUTdRPxIWPxYWQRoaSSAgXzg0Z0VBXCIcdTgudUU8YycbZC0haUpERyAcYjkzYDUwRxoZORoZQiIaomY7rm07snE/snFAh1ZKbDJGhzxBcj1QZj9dZT1YXEZnVTtYQRMWQRUWQBcXRiAeUSYgVS0nUyYcYC0dYDMfXC8aXCwaWiwfTCUZWScUcSwUWRwTRhsXWTAgrW5AsnE/tndFtnZGrnFLnVhOzXRCs4BEnXJIkGxRbFNkXj5bRhIWSRYVRxwQVi8SdU8XcEUgaj0uc0YxflM1lXE9fVQ9e1RGhVw9q3wiyo8on0YegkArpmxDtXdFtnZEuXpKuXpKuXtLpmdQqlA1u3YusXM0tHo2sX5Hg1FgYyElXh0UnWojq3gasHoPlXIvgF9Si2lRqoxR6dxdooFRkm9Vj2VFpWUXvHQXgDEVdkItuHpLuXtKuXpKvH9PvIBQvH9Pq25Uo1A6wngzvHc6vHg5tnhBe1VlVB8pSxYSlFocqWAVqmYUlW8zimlR1sJa59dT8uZS8ORWvKRZk2dFpF0atWgZZikTfkwzvX9PvH9PvH9Pv4VVv4VVv4VVtHdaplJD0oY3x2lDwFkwwXk+hVlnXCIsURcSklMfqVoXq2QVlnAyiGZQx7FQ7+JP3clK6NlRoYJQlGVEpFkYsWEZWyYUiFk8v4RVv4VVv4VVw4law4lawolavYBeqFBO02As8Yk+0FEdz3s3k11mZCYxVhkUk1AerloasGUVl3Ewh2ROxK1N7+JP59ZN9utVsJVSl2tBs3UZvHUdWCYTmGpHwolawopbw4laxo5fx41fxo5fwYZhqlFZ0FtF+bhx4HEq4ZQunmZiaig1WRoUlVUdtGoVuXsSnHkwh2NL18NX5NJN8eZRxa1MnH1OmWo+uHUbt2wcUyUUn3BMx45fxo5fxo5fy5Nky5Nly5Nlxoxnp1NfyFhF53lF8JQ94pscp2pdbis6WxsTpGspyocnw4QemnMueVZJhGJInX5F0L1Vh2ZIgl5GnmEsqVkXqlwaTiITpnZSypRkypRlypRlzZhpzplqzphqy5JrqFRk0nJD6Io/44Az6aUip2VcbSw7WhkUjkwdrlcYrVoZqGwcjWUxeVg/eFdGfl5FgVs/oWQoqFgZqFYVp1oZTCATq3xYzphqzplqzplq0p1u0p1u0p1uz5dvo1Ri2Y1L355B1ngi4qgdoWVaaCw8VxgVjEodq1QXrFUYqVgWqGIWpnAhi2QygVg0o2Ahp1cXp1QWp1UVqVoaTSATsoJd0p1u0p1v0p1u1qF21qJ11qJ10512oVReuWBQuGE+3qEk0JgamGNZYys8UxYTikgcq1MXqlEYqlMXqFQXplYVqVwWpVsYpVUSpVYPql0QsWkStmodUyEUtYZj1qJ01qJ11qJ12Kd72Kd62Kd506F6m1RV0IY+ypMty6QfuoIrkGFaXSk8TxYTh0YbqlMUqVMTqVYUqlsTrmQUtG0Wv3sbyIsjzo8oyokjwX0buWoYWiEVuYlm2ad62Kd62Kd63ax/3ayA3Kx/1qN/m1FRwnEzuX81wZI1wpIxlW9WVig7TRcSlF8ezI8l0JEqzY4pyookwIAfuXQctGUZrFoTqlcTq1kWrGAUvWwaaCITuYdm3ayA3KyA3KyA37CF37CG3a2F0ZhzsV5FzX8xtnI0s3M5tHU6i2NZUyc7SxYTklgft2cYrlsVq1gUq1gVq1gWq1oWq1wUrGIUrmYStnEUw4EX4JYwqE0msnROx5hz3rCF37CF" },
];
let SCAN_PACK_TILES_G = null;
const scanPackTilesG = () => SCAN_PACK_TILES_G || (SCAN_PACK_TILES_G = SCAN_PACK_TILES.map((e) => ({ ...e, g: scanB64ToFeat(e.f), tab: "pack", builtin: true })).filter((e) => e.g.length === SCAN_FEAT_W * SCAN_FEAT_H * 3));
const scanPackBuiltinName = (n) => scanPackTilesG().some((e) => e.n === n);
// scanMatchItem without the Backpack's "Skip" lessons (a tile skipped in the
// Backpack can still be a pack's item).
// noGems: a card's tiles (the orange Gems tile is only a pack grid's).
function scanPackMatchItem(feat, refs, noGems) {
  const keep = SCAN_LEARNED;
  SCAN_LEARNED = keep.filter((e) => e.n !== SCAN_SKIP).concat(scanPackTilesG().filter((e) => !noGems || e.n !== "Gems"));
  try { return scanMatchItem(feat, refs); } finally { SCAN_LEARNED = keep; }
}
// Never read from packs (owner, 8 Dec 2026): Meat, Wood, Coal, Iron (bundles or plain),
// VIP points / VIP XP and the alliance gift box: left out silently everywhere.
const SCAN_PK_NEVER = /^(Meat|Wood|Coal|Iron)$/i;
// An item name written on the screen ("1h General Speedup", "Mythic General Hero Shard",
// "100 VIP XP") → { name } of the site's item, { skip: true } for what packs never carry,
// or null when it isn't known.
function scanPkNameItem(raw) {
  const s = String(raw || "").replace(/[^A-Za-z0-9’'. -]+/g, " ").replace(/\s+/g, " ").replace(/^[^A-Za-z0-9]+/, "").trim();
  if (s.length < 3) return null;
  if (/\bvip\b/i.test(s) || /\b(meat|wood|coal|iron)\b/i.test(s) && s.split(" ").length <= 3) return { skip: true };
  // "1h General Speedup", "5m …" (the reader may give "Sm" for "5m", and bits of the picture before it)
  const sp = /(?:^|\s)(\d{1,2}|[Ss]|[TIl](?=h))\s?(h|hr|hrs|hour|hours|m|min|mins|minute|minutes)\b\.?\s*([A-Za-z ]*?)\s*speed\s*-?\s*ups?$/i.exec(s);
  if (sp) {
    const u = /^h/i.test(sp[2]) ? "h" : "m", kind = (sp[3] || "").toLowerCase();
    if (/^s$/i.test(sp[1])) sp[1] = "5";
    if (/^[TIl]$/.test(sp[1])) sp[1] = "1"; // "Th" read for "1h"
    const K = { research: "Research ", construction: "Construction ", troop: "Troop ", training: "Troop ", expert: "Expert " };
    const pre = Object.keys(K).find((k) => kind.includes(k));
    return { name: `${pre ? K[pre] : ""}Speedup ${sp[1]}${u}` };
  }
  const ok = (n) => (n && SCAN_PK_NEVER.test(n) ? { skip: true } : n ? { name: n } : null);
  const names = packAllResourceNames().concat(packHeroShardNames ? packHeroShardNames() : []);
  const look = (s) => {
    const exact = packResourceByName(s);
    if (exact) return ok(exact);
    const low = s.toLowerCase();
    let best = null;
    names.forEach((n) => [n, materialDisplayName(n)].forEach((c) => {
      const cl = String(c || "").toLowerCase();
      if (cl.length < 4) return;
      const d = scanPkLev(low, cl) / Math.max(low.length, cl.length);
      if (!best || d < best.d) best = { d, n };
    }));
    return best && best.d <= 0.2 ? ok(best.n) : null;
  };
  const r = look(s);
  if (r) return r;
  // bits of the picture read before the name ("5 Q Essence Stones"): short or letter-less words at the start go
  const ws = s.split(" ");
  let k = 0;
  while (k < ws.length - 1 && (ws[k].length <= 2 || !/[A-Za-z]/.test(ws[k]))) k++;
  return k ? look(ws.slice(k).join(" ")) : null;
}
// A name read cleanly (letters only, at least 2 real words, after the bits of the picture before it),
// even when no site item has it ("Lucky Hero Gear Chest"): the cleaned name, else "".
function scanPkCleanName(raw) {
  const ws = String(raw || "").replace(/[^A-Za-z0-9’'. -]+/g, " ").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
  let k = 0;
  while (k < ws.length - 1 && (ws[k].length <= 2 || !/[A-Za-z]/.test(ws[k]))) k++;
  const rest = ws.slice(k);
  return rest.length >= 2 && rest.every((w) => /^[A-Za-z][A-Za-z’']*$/.test(w)) && rest.filter((w) => w.length >= 3).length >= 2 ? rest.join(" ") : "";
}
// Dark text on a light panel (a pack's item list: "Fire Crystal   x10"): lines with boxes.
async function scanPackDarkLines(worker, im, x0, y0, x1, y1) {
  x0 = Math.max(0, Math.round(x0)); y0 = Math.max(0, Math.round(y0)); x1 = Math.min(im.w, Math.round(x1)); y1 = Math.min(im.h, Math.round(y1));
  const cw = x1 - x0, ch = y1 - y0;
  if (cw < 40 || ch < 30) return [];
  const W = 900, k = W / cw, H = Math.round(ch * k), c = scanCanvas(W, H), g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(im.c, x0, y0, cw, ch, 0, 0, W, H);
  const id = g.getImageData(0, 0, W, H), d = id.data;
  for (let i = 0; i < d.length; i += 4) { const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]); const v = mx < 150 && mx - mn < 90 ? 0 : 255; d[i] = d[i + 1] = d[i + 2] = v; }
  g.putImageData(id, 0, 0);
  await worker.setParameters({ tessedit_pageseg_mode: "6", tessedit_char_whitelist: "" });
  const r = await worker.recognize(c, {}, { blocks: true });
  const out = [];
  ((r.data && r.data.blocks) || []).forEach((b) => (b.paragraphs || []).forEach((p) => (p.lines || []).forEach((l) => {
    const txt = String(l.text || "").trim();
    if (txt) out.push({ t: txt, x0: x0 + l.bbox.x0 / k, y0: y0 + l.bbox.y0 / k, x1: x0 + l.bbox.x1 / k, y1: y0 + l.bbox.y1 / k });
  })));
  return out;
}
// The gems in the white gift bubble over a price button's top corner ("2,500", dark text): n or null.
async function scanPackBubble(worker, im, b) {
  const W = im.w, x0 = Math.round(b.x + b.w * 0.82), x1 = Math.min(im.w, Math.round(b.x + b.w + W * 0.07)), y0 = Math.max(0, Math.round(b.y - W * 0.01)), y1 = Math.min(im.h, Math.round(b.y + b.h * 0.65));
  const cw = x1 - x0, ch = y1 - y0;
  if (cw < 20 || ch < 20) return null;
  let white = 0;
  for (let y = y0; y < y0 + ch; y++) for (let x = x0; x < x0 + cw; x++) { const q = (y * im.w + x) * 4; if (Math.min(im.d[q], im.d[q + 1], im.d[q + 2]) > 225) white++; }
  if (white < cw * ch * 0.05) return null;
  const k = 3, c = scanCanvas(cw * k, ch * k), g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(im.c, x0, y0, cw, ch, 0, 0, cw * k, ch * k);
  const id = g.getImageData(0, 0, c.width, c.height), d = id.data;
  for (let i = 0; i < d.length; i += 4) { const mx = Math.max(d[i], d[i + 1], d[i + 2]); const v = mx < 165 ? 0 : 255; d[i] = d[i + 1] = d[i + 2] = v; }
  g.putImageData(id, 0, 0);
  for (const psm of ["6", "11"]) {
    const r = await scanRead(worker, c, { tessedit_pageseg_mode: psm, tessedit_char_whitelist: "0123456789," });
    const ls = String(r.text || "").split(/\n+/).map((x) => x.replace(/\s/g, "")).filter(Boolean);
    const m = /^(\d{1,3}(?:,\d{3})+|\d{3,6})$/.exec(ls.filter((x) => /^(\d{1,3}(?:,\d{3})+|\d{3,6})$/.test(x)).pop() || "");
    if (m) { const n = Number(m[1].replace(/,/g, "")); if (n >= 100 && n <= 500000) return n; }
  }
  return null;
}
// "Lifetime Limit: 1" in yellow under a price button: the pack can be bought once (true / false).
async function scanPackLifetime(worker, im, b) {
  const x0 = Math.max(0, Math.round(b.x - b.w * 0.1)), x1 = Math.min(im.w, Math.round(b.x + b.w * 1.1)), y0 = Math.round(b.y + b.h), y1 = Math.min(im.h, Math.round(b.y + b.h * 1.9));
  const cw = x1 - x0, ch = y1 - y0;
  if (cw < 20 || ch < 10) return false;
  const k = 2, c = scanCanvas(cw * k, ch * k), g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(im.c, x0, y0, cw, ch, 0, 0, cw * k, ch * k);
  const id = g.getImageData(0, 0, c.width, c.height), d = id.data;
  for (let i = 0; i < d.length; i += 4) { const v = d[i] > 200 && d[i + 1] > 170 ? 0 : 255; d[i] = d[i + 1] = d[i + 2] = v; }
  g.putImageData(id, 0, 0);
  const r = await scanRead(worker, c, { tessedit_pageseg_mode: "6" });
  const tx = String(r.text || "");
  return { once: /lifetime|life\s*time/i.test(tx), limit: tx.split(/\n+/).map(scanPackLimitOf).find((n) => n != null) || null };
}
// "Event Remaining: 1", "Daily Limit: 5", "Remaining: 3", "Limit: 2" → the number (not "Lifetime Limit").
function scanPackLimitOf(text) {
  const s = String(text || "");
  if (/life\s*time/i.test(s)) return null;
  const m = /\b(?:remaining|limit)\s*[:;.]?\s*([0-9OoIl]{1,3})\b/i.exec(s);
  if (!m) return null;
  const n = Number(m[1].replace(/[Oo]/g, "0").replace(/[Il]/g, "1"));
  return n > 0 && n < 1000 ? n : null;
}
// Tiles found only with the per-column-band bar are used as tiles when no list is beside them and the
// button has a price in a currency (a gold title banner read as a button has none; step 203).
const SCAN_PK_WEAK = true;
// A pack shown as a list (picture, the item's NAME, "x15"; the Legend Transcend Pack pop-up):
// [{ name, value, box }] from the written names; unknown names are kept with their picture.
async function scanPackListRows(worker, im, x0, y0, x1, y1, white) {
  const ls = await scanPackDarkLines(worker, im, x0, y0, x1, y1);
  const rows = [];
  const num = (raw) => { raw = String(raw || "").replace(/[Oo]/g, "0").replace(/[Il]/g, "1").replace(/\s/g, ""); const u = /[Mm]$/.test(raw) ? 1e6 : /[Kk]$/.test(raw) ? 1e3 : 1; return { v: Math.round(Number(raw.replace(/[KkMm]$/, "").replace(/,/g, "")) * u), dg: raw.replace(/[^0-9]/g, "") }; };
  ls.forEach((l) => {
    // junk the reader puts around the "xN" ("Chest %x300 |", "Stones x40 |.") is left out (step 203)
    const m = /^(.*?[A-Za-z].*?)(?:[^A-Za-z0-9]|\s)[x×X]\s*([0-9OoIl][0-9OoIl,.]*\s*[KkMm]?)[\s|.;:%,'"!_\-—)\]]*$/.exec(l.t);
    if (!m) return;
    const nm = m[1].replace(/^[^A-Za-z0-9]+/, "").trim();
    let { v, dg } = num(m[2]), sure = true;
    if (!(v > 0) || !nm) return;
    const h = l.y1 - l.y0, side = Math.round(h * 2.3), cy = (l.y0 + l.y1) / 2;
    // the white-text pass read the same row's "xN" too: when the two disagree, the one with as many
    // digits as the number's own shapes, else the longer one when they share a start / end (x40 vs x440)
    const wl = (white || []).find((q) => { const qy = (q.y0 + q.y1) / 2; return qy > l.y0 - h * 0.3 && qy < l.y1 + h * 0.3 && q.x0 > (l.x0 + l.x1) / 2 && /[x×X]\s*\d/.test(q.t); });
    const wm = wl && /[x×X]\s*([0-9][0-9OoIl,.]*\s*[KkMm]?)/.exec(wl.t);
    if (wm) {
      const w2 = num(wm[1]);
      if (w2.v > 0 && w2.v !== v) {
        const n = scanPackDigitShapes(im, wl), sh = (a, b) => a.length < b.length && (b.startsWith(a) || b.endsWith(a));
        if (n && w2.dg.length === n && dg.length !== n) v = w2.v;
        else if (!(n && dg.length === n && w2.dg.length !== n) && (sh(dg, w2.dg) || !sh(w2.dg, dg))) v = w2.v;
        sure = false;
      }
    }
    rows.push({ text: nm, value: v, sure, x0: l.x0, x1: l.x1, y0: l.y0, y1: l.y1, box: { x: Math.max(0, Math.round(l.x0 - side - h * 0.3)), y: Math.max(0, Math.round(cy - side / 2)), w: side, h: side } });
  });
  return rows;
}
// How many digits a dark "x440" has: tall dark shapes in its box (the "x" is shorter). 0 when unsure.
function scanPackDigitShapes(im, l) {
  const x0 = Math.max(0, Math.floor(l.x0) - 2), x1 = Math.min(im.w, Math.ceil(l.x1) + 2), y0 = Math.max(0, Math.floor(l.y0) - 2), y1 = Math.min(im.h, Math.ceil(l.y1) + 2);
  const w = x1 - x0, h = y1 - y0;
  if (w < 6 || h < 6) return 0;
  const m = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const q = ((y0 + y) * im.w + x0 + x) * 4, mx = Math.max(im.d[q], im.d[q + 1], im.d[q + 2]), mn = Math.min(im.d[q], im.d[q + 1], im.d[q + 2]); m[y * w + x] = mx < 150 && mx - mn < 90 ? 1 : 0; }
  const bl = scanBlobs(m, w, h).filter((b) => b.n > 4);
  if (!bl.length) return 0;
  const hm = Math.max(...bl.map((b) => b.h));
  return bl.filter((b) => b.h >= hm * 0.8).length;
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
    // a Weekly / Monthly card (owner, 3 Dec 2026): "Buy to get:" (one tile + "x26" beside it) and
    // "Login daily to obtain:" (tiles with their own numbers) above its button
    const inR = (l) => l.y0 >= prev - 2 && l.y1 <= b.y + 4;
    const buyL = lines.find((l) => inR(l) && /buy\s*to\s*ge/i.test(l.t));
    const dayL = buyL ? lines.find((l) => inR(l) && l.y0 > buyL.y0 && /login\s*dai/i.test(l.t)) : null;
    let card = null;
    if (buyL) {
      const cx1 = W * 0.52, bEnd = dayL ? dayL.y0 : b.y - 5;
      // the box around the tiles has long edges: Buy to get is looked for in a narrow strip under its label
      let bt = scanPackTiles(im, buyL.x0 - W * 0.02, buyL.y1, buyL.x0 + W * 0.13, bEnd, 0.3);
      if (!bt.length) bt = scanPackTiles(im, W * 0.03, buyL.y1, cx1, bEnd, 0.3);
      const dY1 = dayL ? Math.min(b.y - 5, dayL.y1 + W * 0.17) : 0;
      const dt = dayL ? scanPackTiles(im, W * 0.03, dayL.y1, cx1, dY1, 0.3) : [];
      if (dt.length) {
        // weaker tiles in the same row (a dark Steel tile)
        const med = dt.map((t) => t.w).sort((p, q) => p - q)[dt.length >> 1];
        scanPackTiles(im, W * 0.03, dayL.y1, cx1, dY1, 0.12).forEach((c) => {
          if (Math.abs(c.w - med) > med * 0.18 || !dt.some((t) => Math.abs(t.y - c.y) < med * 0.15)) return;
          if (dt.some((o) => !(c.x + c.w <= o.x || o.x + o.w <= c.x || c.y + c.h <= o.y || o.y + o.h <= c.y))) return;
          dt.push(c);
        });
        dt.sort((p, q) => p.x - q.x);
        // tiles sit evenly spaced: a gap of two places holds a tile the edges didn't show (a dark Steel tile)
        const pitch = dt.length > 1 ? Math.min(...dt.slice(1).map((t, k) => t.x - dt[k].x)) : med * 1.18;
        for (let k = dt.length - 1; k > 0; k--) {
          const gap = dt[k].x - dt[k - 1].x;
          if (gap > pitch * 1.7 && gap < pitch * 2.3) dt.splice(k, 0, { x: Math.round(dt[k - 1].x + gap / 2), y: dt[k - 1].y, w: dt[k - 1].w, h: dt[k - 1].h, s: 0 });
        }
        // a tile found narrower than the others lost its right edge (where the amount is:
        // Gear Weekly Card's daily Lucky Gear Chest "5" read as 4): the row's size
        const full = dt.length > 2 ? dt.map((t) => Math.max(t.w, t.h)).sort((p, q) => p - q)[dt.length >> 1] : 0;
        dt.forEach((t, k) => {
          if (!full || t.w >= full * 0.94) return;
          t.w = full;
          const nx = dt[k + 1];
          if (nx && t.x + t.w > nx.x - 2) t.x = Math.max(0, nx.x - 2 - t.w);
        });
      }
      // Buy to get: a "x26" with no tile found beside it: the tile is the square left of the text
      if (!bt.length) {
        const xl = lines.find((q) => q.y0 > buyL.y1 && q.y1 < (dayL ? dayL.y0 : b.y) && /^[x×X]\d[\d,.]*[KM]?$/.test(q.t.replace(/\s/g, "")));
        if (xl) { const w = dt.length ? Math.round(dt[0].w * 1.2) : Math.round(W * 0.095), cy = (xl.y0 + xl.y1) / 2; bt = [{ x: Math.max(0, Math.round(xl.x0 - w - W * 0.02)), y: Math.round(cy - w / 2), w, h: w, s: 0 }]; }
      }
      const vd = lines.find((l) => l.y0 > b.y && l.y0 < b.y + b.h + W * 0.08 && /valid/i.test(l.t));
      const vm = vd && /(\d+)\s*day/i.exec(vd.t);
      card = { days: vm ? Number(vm[1]) : null };
      // the "x26" beside a Buy to get tile
      const xOf = (t) => { const l = lines.find((q) => (q.y0 + q.y1) / 2 > t.y && (q.y0 + q.y1) / 2 < t.y + t.h && q.x0 > t.x + t.w * 0.8 && q.x0 < t.x + t.w * 2.2 && /^[x×X]?\d[\d,.]*[KM]?$/.test(q.t.replace(/\s/g, ""))); if (!l) return null; const m = /([\d,.]+)\s*([KM]?)/.exec(l.t.replace(/^[x×X]/, "")); return m ? Math.round(Number(m[1].replace(/,/g, "")) * (m[2] === "M" ? 1e6 : m[2] === "K" ? 1e3 : 1)) : null; };
      bt.forEach((t) => { t.part = "buy"; t.cnt = xOf(t); });
      dt.forEach((t) => { t.part = "day"; });
      var cardTiles = bt.concat(dt);
    }
    // a list row: tiles beside the button (two rows of tiles in a chest's grade: reach higher, not into the pack above)
    const lTop = Math.max(prev, b.y - W * 0.17);
    let tiles = list ? scanPackTiles(im, W * 0.1, lTop, b.x, b.y + b.h + W * 0.06, 0.55) : scanPackTiles(im, W * 0.03, Math.max(prev, b.y - W * 0.5), W * 0.97, b.y - 5, 0.55);
    if (!tiles.length) tiles = list ? scanPackTiles(im, W * 0.1, lTop, b.x, b.y + b.h + W * 0.06, 0.4) : scanPackTiles(im, W * 0.03, Math.max(prev, b.y - W * 0.5), W * 0.97, b.y - 5, 0.4);
    else {
      // a weaker tile in the same row (Daily Deals' last Mystery Points tile): same size, same row, not overlapping
      const more = list ? scanPackTiles(im, W * 0.1, lTop, b.x, b.y + b.h + W * 0.06, 0.3) : scanPackTiles(im, W * 0.03, Math.max(prev, b.y - W * 0.5), W * 0.97, b.y - 5, 0.3);
      const med = tiles.map((t) => t.w).sort((p, q) => p - q)[tiles.length >> 1];
      more.forEach((c) => {
        if (Math.abs(c.w - med) > med * 0.15 || !tiles.some((t) => Math.abs(t.y - c.y) < med * 0.12)) return;
        if (tiles.some((o) => !(c.x + c.w <= o.x || o.x + o.w <= c.x || c.y + c.h <= o.y || o.y + o.h <= c.y))) return;
        tiles.push(c);
      });
      tiles.sort((p, q) => (Math.abs(p.y - q.y) < med / 2 ? p.x - q.x : p.y - q.y));
    }
    // none found: the bar per column band (a wide strip in the same panel, step 203); such tiles are
    // used for the pictures of a list's rows, else as tiles (SCAN_PK_WEAK)
    let weak = false;
    if (!card && !tiles.length) {
      tiles = list ? scanPackTiles(im, W * 0.1, lTop, b.x, b.y + b.h + W * 0.06, 0.4, true) : scanPackTiles(im, W * 0.03, Math.max(prev, b.y - W * 0.5), W * 0.97, b.y - 5, 0.4, true);
      weak = tiles.length > 0;
    }
    if (card) tiles = cardTiles;
    // a tile cut by the screen's edge isn't read
    tiles = tiles.filter((t) => t.x > 4 && t.x + t.w < W - 4);
    const top = prev, bot = b.y + b.h, tTop = tiles.length ? Math.min(...tiles.map((t) => t.y)) : b.y;
    const inBox = (l, r) => (l.x0 + l.x1) / 2 > r.x && (l.x0 + l.x1) / 2 < r.x + r.w && (l.y0 + l.y1) / 2 > r.y && (l.y0 + l.y1) / 2 < r.y + r.h;
    const reg = lines.filter((l) => l.y0 >= top - 2 && l.y1 <= bot + 4 && !tiles.some((t) => inBox(l, t)) && !inBox(l, b));
    const above = reg.filter((l) => l.y1 <= tTop + 2);
    const words = (l) => (l.t.match(/[A-Za-z]{2,}/g) || []);
    // a pack's description (body text: mostly lower-case words) is never its title (owner, 3 Dec 2026)
    const sentence = (l) => { const w = String(l.t).match(/[A-Za-z]{3,}/g) || []; return w.length >= 3 && w.filter((x) => /^[a-z]/.test(x)).length >= w.length * 0.4; };
    let titled = above.filter((l) => words(l).join("").length >= 5 && !sentence(l)).sort((p, q) => (q.y1 - q.y0) - (p.y1 - p.y0));
    // the pack's own title: the nearest line above its items that names a pack ("Refined Fire
    // Crystal Leap Value Pack 1" under the shop's "Top-up Center"; owner, 8 Dec 2026)
    const pkw = (l) => /\b(pack|card|chest|set|trove|treasure|special|forging|blessing|supply|bundle|deals?)\b/i.test(l.t);
    if (!card && titled.length && !pkw(titled[0])) {
      const h0 = titled[0].y1 - titled[0].y0, pws = titled.filter(pkw);
      // the shop's header on top ("Top-up Center"): the nearest pack line; else a pack line about as big
      const pw = titled[0].y0 < im.h * 0.06 ? pws.sort((p, q) => q.y1 - p.y1)[0] : pws.find((l) => l.y1 - l.y0 >= h0 * 0.85);
      if (pw) titled = [pw].concat(titled.filter((l) => l !== pw));
    }
    // a card: its title is the line right above "Buy to get" (not the shop's tabs)
    if (card && buyL) { const near = titled.filter((l) => l.y1 <= buyL.y0 + 2).sort((p, q) => q.y1 - p.y1)[0]; if (near) titled = [near].concat(titled.filter((l) => l !== near)); }
    // Gems: a number like "2,500" outside the tiles and the button's gem bubble.
    let gems = null;
    let bubble = null;
    above.concat(reg.filter((l) => l.y0 > tTop)).forEach((l) => {
      if (l.y1 < im.h * 0.08) return; // the game's top bar (your own gems)
      // the gift bubble on the button: the pack's gems when nothing else says so (owner, 8 Dec 2026)
      if (l.x0 > b.x - W * 0.02 && l.y1 < b.y + 4 && l.y0 > b.y - W * 0.09) { const bm = /(\d{1,3}(?:,\d{3})+)/.exec(l.t); if (bm) bubble = Number(bm[1].replace(/,/g, "")); return; }
      const m = /(^|[^\d])(\d{1,3}(?:,\d{3})+)(?![\d])/.exec(l.t);
      if (m && !/:/.test(l.t)) { const n = Number(m[2].replace(/,/g, "")); if (n >= 100 && (gems == null || (l.y1 - l.y0) > gems.h)) gems = { n, h: l.y1 - l.y0, l }; }
    });
    // the bubble can sit over the button's top corner (read as part of the button's box)
    if (bubble == null) lines.forEach((l) => { const cx = (l.x0 + l.x1) / 2, cy = (l.y0 + l.y1) / 2; if (cx > b.x + b.w * 0.6 && cx < b.x + b.w + W * 0.08 && cy > b.y - W * 0.09 && cy < b.y + b.h * 0.45) { const bm = /(\d{1,3}(?:,\d{3})+)/.exec(l.t); if (bm) bubble = Number(bm[1].replace(/,/g, "")); } });
    const price = await scanPackPrice(worker, im, b);
    const inBtn = lines.filter((l) => inBox(l, b)).map((l) => scanPackParsePrice(l.t)).filter(Boolean);
    const prices = [price].concat(inBtn).filter(Boolean);
    prices.slice().forEach((q) => { if (q.alt) prices.push(q.alt); });
    const tl = scanCanvas(140, 140), tg = tl.getContext("2d", { willReadFrequently: true });
    const read = [];
    // a pack shown as a list of written names (no tiles, or tiles found only per column band): read the names and "xN"
    if (!card && (!tiles.length || weak)) {
      const rows = await scanPackListRows(worker, im, W * 0.03, Math.max(prev, b.y - W * 1.1), W * 0.97, b.y - 2, lines);
      // list rows: names the site knows, or names read cleanly (an item the site doesn't have yet, step 203)
      if (rows.filter((r) => { const q = scanPkNameItem(r.text); return (q && q.name) || (!q && scanPkCleanName(r.text)); }).length >= 2) {
        // a list pack's title: never a line on an item row; the line that names a pack, else the
        // topmost big line above the items (step 203: "Hero Gear Mastery", not "Lucky Hero Gear Chest")
        {
          const rTop = Math.min(...rows.map((r) => r.y0)), onRow = (l) => l.y1 > rTop - 4 || rows.some((r) => l.y1 > r.y0 && l.y0 < r.y1) || tiles.some((t) => l.y1 > t.y && l.y0 < t.y + t.h);
          const cand = titled.filter((l) => !onRow(l));
          const pw = cand.filter(pkw).sort((p, q) => (q.y1 - q.y0) - (p.y1 - p.y0))[0];
          const hm = cand.length ? Math.max(...cand.map((l) => l.y1 - l.y0)) : 0;
          const tp = pw || cand.filter((l) => l.y1 - l.y0 >= hm * 0.8).sort((p, q) => p.y0 - q.y0)[0];
          if (tp) titled = [tp].concat(titled.filter((l) => l !== tp));
          else titled = titled.filter((l) => !onRow(l));
          // the gems number is never a row's own number ("1,000 VIP XP"): the biggest one off the rows
          if (gems && gems.l && onRow(gems.l)) {
            gems = null;
            above.forEach((l) => { if (l.y1 < im.h * 0.08 || onRow(l) || /:/.test(l.t) || (l.x0 > b.x - W * 0.02 && l.y1 < b.y + 4 && l.y0 > b.y - W * 0.09)) return; const m = /(^|[^\d])(\d{1,3}(?:,\d{3})+)(?![\d])/.exec(l.t); if (m) { const n = Number(m[2].replace(/,/g, "")); if (n >= 100 && (gems == null || (l.y1 - l.y0) > gems.h)) gems = { n, h: l.y1 - l.y0, l }; } });
          }
        }
        // the gems of a list pack: the white gift bubble on its button
        if (gems == null) { const bn = await scanPackBubble(worker, im, b); if (bn >= 100) gems = { n: bn, h: 0 }; }
        const rowTiles = weak ? tiles : [];
        tiles = [];
        for (const r of rows) {
          const q = scanPkNameItem(r.text), clean = q ? "" : scanPkCleanName(r.text);
          if (q && q.skip) continue;
          // the row's picture: a tile found beside it, else the square left of its name
          const rt = rowTiles.find((t) => t.y < r.y1 && t.y + t.h > r.y0 && t.x < (r.x0 + r.x1) / 2);
          const bx = rt ? { x: rt.x, y: rt.y, w: rt.w, h: rt.h } : r.box;
          tg.clearRect(0, 0, 140, 140);
          tg.drawImage(im.c, bx.x, bx.y, bx.w, bx.h, 0, 0, 140, 140);
          const td = tg.getImageData(0, 0, 140, 140).data, feat = scanTileFeature(td);
          let name = q && q.name, pic = null;
          // a name written cleanly that no site item has is that item, not one that looks like it
          if (!name && !clean) { const g2 = await scanPicGuess(td, { noSkip: true }); if (g2 && g2.skip) continue; if (g2) { pic = g2; name = g2.name; } }
          if (name && SCAN_PK_NEVER.test(name)) continue;
          const sm = scanCanvas(72, 72); sm.getContext("2d").drawImage(tl, 0, 0, 72, 72);
          read.push({ name: name || clean || r.text, part: null, dist: name ? (q ? 0 : 20) : 99, next: Infinity, top: false, label: "", count: null, value: r.value, sure: !!(q && q.name) && r.sure !== false, ...(pic ? { pic: true } : {}), list: true, feat, pb: scanPicB64Of(td), img: sm.toDataURL("image/jpeg", 0.8), box: bx });
        }
      } else if (weak && !(SCAN_PK_WEAK && price && price.code && price.n > 0)) tiles = [];
    }
    const dropRows = [];
    for (const [ti, t] of tiles.entries()) {
      tg.clearRect(0, 0, 140, 140);
      tg.drawImage(im.c, t.x, t.y, t.w, t.w, 0, 0, 140, 140);
      const td = tg.getImageData(0, 0, 140, 140).data;
      const feat = scanTileFeature(td);
      let m = scanPackMatchItem(feat, refs, !!t.part), pic = null;
      // A Gen's widget box not learned (another Gen than S14): the cream "S15" in its corner
      // says which Gen; it goes to the pack's Gen widget column (always "please check").
      if (m.dist > 20 && !t.part) { const g = await scanGenNumber(worker, td); if (g) m = { name: `Gen ${g} Widgets`, dist: 20, next: Infinity }; }
      // the owner: a Gen box whose Gen has no site picture keeps its tile (cleaned on the check
      // screen, like Backpack Scan's "Use this picture for Gen N on the site")
      let genPic = null;
      if (IS_OWNER && !t.part && m.dist <= 20) {
        const gm = /^Gen (\d+) Widgets$/.exec(m.name);
        const g = gm ? Number(gm[1]) : m.name === "Gen Widgets" ? await scanGenNumber(worker, td) : null;
        if (g && !genWidgetIcon(g)) genPic = { gen: g, gtd: new Uint8ClampedArray(td) };
      }
      // not known by the whole tile: the item's own picture (always "please check");
      // an item no pack table has is left out without a word
      if (m.dist > 20) {
        const q = await scanPicGuess(td, { noSkip: true });
        if (q && q.skip) continue;
        if (q) { pic = q; m = { name: q.name, dist: 20, next: Infinity }; }
      }
      // a size label on top ("10K", "100", "1h"): from the page's text first, else read here
      const onTop = lines.filter((l) => { const cx = (l.x0 + l.x1) / 2, cy = (l.y0 + l.y1) / 2; return cx > t.x && cx < t.x + t.w && cy > t.y - 4 && cy < t.y + t.w * (m.dist > 20 ? 0.45 : 0.33); }).map((l) => l.t.replace(/\s/g, "")).join("").replace(/^(\d+)hr?\(?s?\)?$/i, "$1h").replace(/^(\d+)min$/i, "$1m");
      const lt = /^\d+(\.\d)?[KkMm]?$|^\d+(m|h)$/.test(onTop) ? onTop : "";
      const bi = m.dist <= 20 && scanPackBuiltinName(m.name);
      // shop tiles no pack table has (VIP points, Hero XP bottles, empty pick slots …): left out silently
      if (bi && m.name === SCAN_SKIP) continue;
      const bundle = bi && scanPackTilesG().some((e) => e.n === m.name && e.bundle);
      const top = (!bi || bundle) && (!!lt || scanTopLabel(td)), lab = top ? lt || await scanPackTopLabel(worker, td) : "";
      const amt = await scanTileAmount(worker, td);
      // never pack items (owner, 8 Dec 2026): Meat / Wood / Coal / Iron, VIP points (a "100" / "1K"
      // label on an unknown tile), resource bundles ("10K"), the alliance gift box (an unknown last tile)
      if (m.dist <= 20 && SCAN_PK_NEVER.test(m.name)) continue;
      if (m.dist > 20 && !t.part) { const lb = lab || await scanPackTopLabel(worker, td); if (scanPkUnit(lb) || /^\d+[Kk]?$/.test(lb)) { dropRows.push(t); continue; } }
      if (m.dist > 20 && !t.part && ti === tiles.length - 1 && tiles.length > 2 && (amt.value == null || amt.value === 1)) continue;
      if (bi) {
        // built-in shop tiles: the small white number at the bottom right, read at the screenshot's own size
        const v = await scanPackTileNum(worker, im, t);
        if (v != null && v !== amt.value) { amt.value = v; amt.sure = false; }
        if (amt.value == null && /Lucky Box/.test(m.name)) { amt.value = 1; amt.sure = false; }
        // the Gems tile is the pack's gems, not an item
        if (m.name === "Gems") { if (!gems && amt.value != null) gems = { n: amt.value, h: 0 }; continue; }
      }
      // "50K" at the bottom of any tile (Pet Food, owner 3 Dec 2026): the reader alone gives 50
      if (!bi && !t.part && (amt.value == null || amt.value < 1000)) { const v = await scanPackTileNum(worker, im, t, amt.value != null); if (v != null && v !== amt.value) { amt.value = v; amt.sure = false; } }
      if (t.part === "buy") { amt.value = t.cnt != null ? t.cnt : 1; amt.sure = t.cnt != null; }
      else if (t.part === "day") {
        // the small daily tiles: the close cut wins when the reader's number only adds a digit to it ("601" for "60", "78" for "8")
        const v = await scanPackTileNum(worker, im, t), a = amt.value;
        if (v != null && (a == null || (String(a) !== String(v) && (String(a).endsWith(String(v)) || String(a).startsWith(String(v))) && String(a).length === String(v).length + 1) || v >= 1000 && a < 1000)) { amt.value = v; amt.sure = false; }
      }
      // a resource bundle: the size on top ("10K") × how many (owner, 3 Dec 2026: Meat 10K × 130 = 1,300,000)
      const unit = scanPkUnit(lab);
      let count = null;
      if (unit && m.dist <= 20 && SCAN_PK_BUNDLES.has(m.name) && amt.value != null) { count = amt.value; amt.value = unit * count; }
      const sm = scanCanvas(72, 72); sm.getContext("2d").drawImage(tl, 0, 0, 72, 72);
      read.push({ name: m.name, part: t.part || null, dist: m.dist, next: m.next, top, label: lab, count, value: amt.value, sure: amt.sure && !pic, ...(pic ? { pic: true } : {}), feat, pb: scanPicB64Of(td), img: sm.toDataURL("image/jpeg", 0.8), box: t, ...(genPic || {}) });
    }
    // the rest of a row of resource bundles (one whose label wasn't read) goes too
    for (let k = read.length - 1; k >= 0; k--) { const x = read[k]; if (x.dist > 20 && !x.part && x.box && dropRows.some((u) => Math.abs(u.y - x.box.y) < u.h * 0.3)) read.splice(k, 1); }
    const btnText = lines.filter((l) => inBox(l, b)).map((l) => l.t).join(" ");
    const near = reg.concat(lines.filter((l) => l.y0 > b.y && l.y0 < b.y + b.h + W * 0.08));
    let once = near.some((l) => /lifetime\s*limit/i.test(l.t));
    // "Event Remaining: 1", "Daily Limit: 5" …: buys per run (only "Lifetime Limit" is one time; step 203)
    let limit = null;
    near.forEach((l) => { const n = scanPackLimitOf(l.t); if (n != null && limit == null) limit = n; });
    if (!once && !card) { const lt = await scanPackLifetime(worker, im, b); once = lt.once; if (limit == null && lt.limit != null) limit = lt.limit; }
    packs.push({ box: b, card, price: prices[0] || null, prices, title: titled.length ? titled[0].t : "", titleH: titled.length ? titled[0].y1 - titled[0].y0 : 0, bag: above.map((l) => l.t).join(" "), gems: gems && !card ? gems.n : null, tiles: read, btnText, once, ...(limit != null && !once ? { limit } : {}) });
    prev = bot;
  }
  // two orange blobs that overlap are one button (the gold banner behind Daily Deals' Buy all
  // read as a button of its own with the title, the real one with the price): one pack
  for (let k = packs.length - 1; k > 0; k--) {
    const a = packs[k - 1], q = packs[k], A = a.box, B = q.box;
    if (A.x + A.w <= B.x || B.x + B.w <= A.x || A.y + A.h <= B.y || B.y + B.h <= A.y) continue;
    if (!!a.price === !!q.price) continue;
    const keep = a.price ? a : q, other = keep === a ? q : a;
    if (!keep.title && other.title) { keep.title = other.title; keep.titleH = other.titleH; }
    keep.bag = [a.bag, q.bag].filter(Boolean).join(" ");
    keep.tiles = a.tiles.concat(q.tiles);
    if (keep.gems == null) keep.gems = other.gems;
    packs.splice(k - 1, 2, keep);
  }
  // an orange shape that isn't a price button (a banner above the items): no price in a currency, no items, a
  // title naming a pack; the pack under it, whose own title doesn't name one, takes that title (step 203)
  for (let k = packs.length - 2; k >= 0; k--) {
    const a = packs[k], q = packs[k + 1], pk = /\b(pack|card|chest|set|trove|treasure|special|bundle)\b/i;
    if (a.tiles.length || (a.price && a.price.code) || !q.price || !q.price.code || !pk.test(a.title || "") || (q.title && pk.test(q.title))) continue;
    q.title = a.title; q.titleH = a.titleH;
    if (q.gems == null && a.gems != null) q.gems = a.gems;
    packs.splice(k, 1);
  }
  // a gold title banner read as a button ("Refined Fire Crystal Leap Value Pack 5"): no price, no
  // items; its text is the title of the pack under it (owner, 8 Dec 2026)
  for (let k = packs.length - 2; k >= 0; k--) {
    const a = packs[k], q = packs[k + 1];
    if (a.tiles.length || !q.price || !/\b(pack|card|chest|set|trove|treasure|special|bundle)\b/i.test(a.btnText || "")) continue;
    if (a.price && a.price.code) continue;
    const bt = String(a.btnText || "").replace(/\s+/g, " ").trim();
    const tt = /\b(pack|card|chest|set|trove|treasure|special|bundle)\b/i.test(bt) ? bt : a.title;
    if (tt && (!q.title || !/\b(pack|card|chest|set|trove|treasure|special|bundle)\b/i.test(q.title))) { q.title = tt; q.titleH = a.titleH; }
    packs.splice(k, 1);
  }
  return { packs, w: im.w, h: im.h };
}

// ---- Packs: which site pack a read pack is ----
const SCAN_PK_STOP = new Set(["pack", "packs", "the", "and", "for", "with", "your", "from", "this", "that", "per", "one"]);
// The option name of a pack read from its grade line ("Common Treasure: Might" → "Might"): the
// last "Words: Word" line above the tiles, not the title itself. "" when there is none.
// Resource bundles a new pack from Scan leaves out (owner, 3 Dec 2026: never pack items).
const SCAN_PK_SET_OUT = /^(Meat|Wood|Coal|Iron)$/i;
function scanPkOptionOf(bag, title) {
  const ms = [...String(bag || "").matchAll(/([A-Z][A-Za-z'’]+(?: [A-Z][A-Za-z'’]+){0,3})\s*:\s*([A-Z][A-Za-z'’]+(?: [A-Z][A-Za-z'’]+){0,2})/g)];
  const tl = ` ${String(title || "").toLowerCase().replace(/[^a-z0-9']+/g, " ")} `;
  for (let k = ms.length - 1; k >= 0; k--) { const o = ms[k][2].trim(); if (o.length >= 2 && !tl.includes(` ${o.toLowerCase()} `)) return o; }
  return "";
}
// Packs not on the site that are one pack with options: same title, same price.
function scanPkSetKey(it) {
  const p = it.price && it.price.n > 0 ? (Math.round(it.price.n * 100) / 100).toFixed(2) : "";
  return `${String(it.title || "").toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ").trim()}|${p}`;
}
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
  // A Gen's widget box ("S14", read as "Gen Widgets" / "Gen 14 Widgets") is the pack's Gen widget column.
  const gen = typeof genBoxIs === "function" && genBoxIs(name);
  for (const [ci, v] of Object.entries(eff)) { if ((v === name || v === nm || (gen && genBoxIs(v))) && !(used && used.has(Number(ci)))) return Number(ci); }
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
    const near = (q) => locs.some((v) => Math.abs(q.n - v) < 0.005) || Math.abs(q.n - p) < 0.005;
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
  const seen = []; // every table's words the screenshot shows (for same-titled tables below)
  tables.forEach((tb) => {
    const tok = scanPkTokens(tb.title), head = scanPkTokens(String(tb.title).split(":")[0]);
    if (!tok.length) return;
    const hit = tok.filter((w) => scanPkHas(bag, w));
    let rec = hit.length / tok.length;
    seen.push({ tb, tok, hit });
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
  // same-titled tables: one whose title holds every word the best one matched, plus
  // words the screenshot doesn't say (Artisans Trove Chief Gears / Charms: Sublime),
  // takes its place when the read items fit its columns better
  const bHit = seen.find((x) => x.tb === best.tb).hit;
  seen.forEach(({ tb, tok }) => {
    if (tb === best.tb || !bHit.every((w) => scanPkHas(tok, w))) return;
    const prec = tt.length ? tt.filter((w) => scanPkHas(tok, w)).length / tt.length : 0;
    if (prec < best.prec - 1e-9) return;
    const itf = items.length ? items.filter((n) => scanPkColOf(tb, n) >= 0).length / items.length : 0;
    if (itf <= best.itf + 1e-9) return;
    const rows = scanPkPriceRows(tb, p.prices || []);
    if (best.rows.length && !rows.length) return;
    const score = best.rec + 0.6 * prec + (rows.length ? (rows.some((r) => r.hit === 2) ? 0.5 : 0.25) : 0) + 0.4 * itf;
    best = { tb, score: Math.max(score, best.score), rec: best.rec, prec, itf, rows };
  });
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
  const setTab = new Map(); // a pack not on the site with options -> the option tab shown
  const shownStep = new Map(); // pack table -> index into items of the step shown
  // Gen widget box pictures for the site (owner, like Backpack Scan): Gen -> cleaned picture,
  // switch off, saved
  const genClean = new Map(), genOff = new Set(), genSaved = new Set(), genBusy = new Set();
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
  // A card's tiles go to the table's columns in order: "Buy to get" to the columns that aren't
  // daily rewards, "Every day" to the daily ones (a leading purple Gems tile has no column).
  const mapCard = (it) => {
    const tb = it.tb, lk = packLinkFor(tb.id), eff = packEffectiveCols(tb), pc = lk.priceCol || 0;
    const dayC = ((lk.daily && lk.daily.cols) || []).filter((c) => c < tb.columns.length && c !== pc);
    const buyC = tb.columns.map((_, c) => c).filter((c) => c !== pc && eff[c] !== "Gems" && !dayC.includes(c));
    const buyT = it.tiles.filter((x) => x.part === "buy" && x.box)[0];
    const put = (list, cols, row) => {
      list = list.filter((x) => !x.skip).sort((a, b) => (a.box ? a.box.x : 0) - (b.box ? b.box.x : 0));
      list.forEach((x) => { x.ci = -1; x.site = null; x.gemDay = false; });
      // each tile's place in its row (a tile the reader missed keeps the others in place)
      let slot = list.map((x, k) => k);
      if (row && list.length && list[0].box) {
        const w = list[0].box.w, x0 = buyT ? buyT.box.x + (buyT.box.w - w) / 2 : list[0].box.x, pitch = w * 1.18;
        slot = list.map((x) => Math.max(0, Math.round((x.box.x - x0) / pitch)));
      }
      // tiles the reader knows go to their own column first; the rest by place
      const taken = new Set(), byName = new Map();
      list.forEach((x, k) => { if (x.dist > 24 || x.name === SCAN_SKIP) return; const nm = packResourceByName(x.name) || x.name; const ci = cols.find((c) => !taken.has(c) && (eff[c] === nm || eff[c] === x.name || (genBoxIs(nm) && genBoxIs(eff[c])))); if (ci != null) { taken.add(ci); byName.set(k, ci); } });
      const n = Math.max(list.length, slot.length ? Math.max(...slot) + 1 : 0);
      // the purple Gems tile comes first in the daily row when the row has more tiles than columns
      const extra = row && n > cols.length ? 1 : Math.max(0, n - cols.length);
      const free = cols.filter((c) => !taken.has(c));
      list.forEach((x, k) => {
        const sk = slot[k];
        if (!byName.has(k) && sk < extra) { x.gemDay = true; return; }
        // a tile known as something the table doesn't have (a resource chest) gets no column
        if (!byName.has(k) && x.dist <= 20 && x.name !== SCAN_SKIP && !(row && sk === 0)) return;
        const ci = byName.has(k) ? byName.get(k) : free.shift();
        if (ci == null) return;
        x.ci = ci; x.nm = eff[ci];
        if (it.ri != null) { x.site = cellOf(tb, it.ri, ci); x.orig = siteOf(tb, it.ri, ci); }
      });
    };
    put(it.tiles.filter((x) => x.part === "buy"), buyC);
    put(it.tiles.filter((x) => x.part === "day"), dayC, true);
  };
  const remap = (it) => {
    const used = new Set();
    if (it.card && it.tb && packLinkFor(it.tb.id).daily) { mapCard(it); it.gemCi = -1; return; }
    it.tiles.forEach((x) => mapTile(it, x, used));
    it.gemCi = -1;
    if (it.tb && it.gems != null) { const eff = packEffectiveCols(it.tb); const g = Object.keys(eff).map(Number).find((k) => eff[k] === "Gems"); if (g != null) { it.gemCi = g; it.gemSite = it.ri != null ? cellOf(it.tb, it.ri, g) : null; } }
  };
  const setPack = (it, tb) => {
    it.tb = tb; it.notFound = !tb; it.wrong = false;
    if (tb) { const rows = scanPkPriceRows(tb, it.prices || []); // the price not matched: no step is guessed (owner, 3 Dec 2026: the person picks it), unless the pack has only one
      const priced = (tb.rows || []).map((r, k) => k).filter((k) => scanPkNum(((tb.rows[k] || {}).cells || [])[packLinkFor(tb.id).priceCol || 0]) > 0);
      it.ri = rows.length ? rows.sort((a, b) => b.hit - a.hit)[0].ri : priced.length === 1 ? priced[0] : null; it.priceOk = rows.length > 0; }
    remap(it);
  };
  const looksPack = (s) => /\b(pack|card|chest|set|trove|treasure|special|forging|blessing|supply|bundle|deal)/i.test(s || "");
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
        const overl = !!(p.title && prevTb && scanPkTokens(prevTb.title).some((w) => scanPkHas(scanPkTokens(p.title), w)));
        if (!found && prevTb && scanPkPriceRows(prevTb, p.prices || []).length && !(p.title && looksPack(p.title) && scanPkTokens(p.title).length >= 2 && !overl)) found = { tb: prevTb };
        // a grade of the pack above whose price wasn't read ("Majestic Custom Chest"): its step is picked on the check screen
        if (!found && prevTb && overl && p.tiles.length) found = { tb: prevTb };
        // not a pack (tabs, a card cut off); a price read with its currency always is one (step 203: shown as "Pack not found")
        if (!found && !(p.title && looksPack(p.title) && p.tiles.length) && !(p.price && p.price.code && p.price.n > 0 && !p.card)) return;
        const clean = (p.title || "").replace(/[^A-Za-z0-9'’ :&-]+/g, " ").replace(/\s+/g, " ").replace(/^[^A-Za-z]+/, "").trim(), cut = /^(.*?\b(?:pack|card|set|chest|trove|treasure|special|forging|blessing|bundle|deals?))\b/i.exec(clean);
        const it = { shots: [shot], card: p.card || null, title: cut ? cut[1] : clean, prices: p.prices || [], price: p.price, gems: p.gems, tiles: p.tiles.map((x) => ({ ...x })), once: !!p.once, ...(p.limit ? { limit: p.limit } : {}) };
        // a pack not on the site with a grade line "Common Treasure: Might": "Might" is its option
        // (several screenshots of one title + price = one pack with options, owner 7 Dec 2026)
        if (!found) { const g = scanPkOptionOf(p.bag, it.title); if (g) it.opt = g; }
        setPack(it, found ? found.tb : null);
        // the same option of a pack not on the site read twice: joined
        const twin = !found && it.opt && items.find((o) => !o.tb && o.opt === it.opt && scanPkSetKey(o) === scanPkSetKey(it));
        if (twin) { it.tiles.forEach((x) => { if (!twin.tiles.some((y) => (y.pick || y.name) === (x.pick || x.name))) twin.tiles.push(x); }); if (!twin.shots.includes(shot)) twin.shots.push(shot); if (twin.gems == null) twin.gems = it.gems; return; }
        // a pack not on the site shown as several steps ("… Pack 1", "… Pack 2" with their own prices, on one
        // or more screenshots; owner, 8 Dec 2026): ONE pack with its steps in price order
        if (!found && !it.opt && !it.card && it.price && it.price.n > 0) {
          const stem = (x) => String(x || "").toLowerCase().replace(/[^a-z ]+/g, " ").replace(/\s+/g, " ").trim();
          const near = (a, b) => { a = stem(a); b = stem(b); return a.length >= 6 && b.length >= 6 && scanPkLev(a, b) / Math.max(a.length, b.length) <= 0.12; };
          const host = items.find((o) => !o.tb && !o.opt && !o.card && near(o.title, it.title));
          if (host) {
            const steps = [host].concat(host.more || []);
            const same = steps.find((o) => o.price && Math.abs(o.price.n - it.price.n) < 0.005);
            if (same) { it.tiles.forEach((x) => { if (!same.tiles.some((y) => (y.pick || y.name) === (x.pick || x.name))) same.tiles.push(x); }); if (same.gems == null) same.gems = it.gems; }
            else (host.more = host.more || []).push(it);
            if (!host.shots.includes(shot)) host.shots.push(shot);
            host.once = host.once || it.once;
            if (!host.limit && it.limit) host.limit = it.limit;
            host.titles = (host.titles || [host.title]).concat(it.title);
            host.title = host.titles.reduce((a, x, k, arr) => (arr.filter((y) => y === x).length > arr.filter((y) => y === a).length ? x : a), host.title);
            return;
          }
        }
        if (found && found.ri != null && found.tb === it.tb) { it.ri = found.ri; remap(it); }
        if (found) prevTb = found.tb;
        // the same pack and step in another screenshot (item row scrolled): joined
        const same = it.tb && it.ri != null && items.find((o) => o.tb === it.tb && o.ri === it.ri);
        if (same) {
          // a card read twice: the first read's parts stay (its tiles go to the columns by place)
          if (same.card || it.card) { ["buy", "day"].forEach((pt) => { if (!same.tiles.some((y) => y.part === pt)) it.tiles.filter((x) => x.part === pt).forEach((x) => same.tiles.push(x)); }); if (!same.card) same.card = it.card; }
          else it.tiles.forEach((x) => { if (!same.tiles.some((y) => (y.pick || y.name) === (x.pick || x.name) && scanPkKnown(y) && scanPkKnown(x))) same.tiles.push(x); });
          if (!same.shots.includes(shot)) same.shots.push(shot);
          if (same.gems == null) same.gems = it.gems;
          if (!same.limit && it.limit) same.limit = it.limit;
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
    items.forEach((it, i) => { if (it.skip) return; it.tiles.forEach((x, k) => { if (x.ci < 0 && !x.skip && !x.resource && !(it.card && it.tb && x.part) && (x.pick || !scanPkKnown(x))) out.push([i, k]); }); });
    return out;
  };
  // Items read that the matched pack has no column for (step 164; Meat in Fire Crystal
  // Building): owner only, offered as "Add <item> to this pack?" ticks on the pack's card;
  // ticked ones become new columns in the owner's edit mode (✎ Edit pack › → Save).
  const extrasOf = (tb) => {
    if (!IS_OWNER || !tb) return [];
    const have = new Set(Object.values(packEffectiveCols(tb)).concat(tb.columns).map((c) => String(c || "").toLowerCase()));
    const out = [];
    items.forEach((o) => {
      if (o.tb !== tb || o.skip || o.card) return;
      o.tiles.forEach((x) => {
        if (x.ci >= 0 || x.skip || x.resource || x.pick || !scanPkKnown(x) || !(x.value > 0)) return;
        const name = packResourceByName(x.name) || x.name;
        // Meat / Wood / Coal / Iron aren't offered (owner, 3 Dec 2026: the site leaves them out of packs)
        if (/^(gems|meat|wood|coal|iron)$/i.test(name) || have.has(String(name).toLowerCase())) return;
        let e = out.find((y) => y.name === name);
        if (!e) { e = { name, tiles: [], cells: {}, on: false }; out.push(e); }
        e.tiles.push(x);
        if (x.addCol) e.on = true;
        if (o.ri != null && e.cells[o.ri] == null) e.cells[o.ri] = x.value;
      });
    });
    return out;
  };
  // Save the owner's Gen box pictures (site_config "gen_widget_pics", merged, the same save as
  // Backpack Scan); gens = the ones to save, else every one shown, switched on and not saved yet.
  const saveGenPics = (gens) => {
    if (!IS_OWNER) return;
    const list = (gens || [...genClean.keys()]).filter((g) => genClean.get(g) && !genOff.has(g) && !genSaved.has(g) && !genBusy.has(g));
    if (!list.length) return;
    const pics = {};
    list.forEach((g) => { pics[String(g)] = genClean.get(g); genBusy.add(g); });
    if (gens && live()) keepScroll(showCheck);
    saveSiteConfig("gen_widget_pics", Object.assign({}, siteConfig("gen_widget_pics", null) || {}, pics))
      .then(() => { list.forEach((g) => genSaved.add(g)); })
      .catch((err) => toast(err.message || "Couldn't save", true))
      .finally(() => { list.forEach((g) => genBusy.delete(g)); if (gens && live()) keepScroll(showCheck); });
  };
  const showCheck = () => {
    if (!live()) return;
    // tiles with a size label on top ("10K", "100"): resource bundles, not asked about
    // ("10K" bundles are asked about: a picked Meat / Steel … counts size × count)
    items.forEach((it) => it.tiles.forEach((x) => { if (!scanPkKnown(x) && !x.pick) x.resource = !!x.top && !/^\d+(m|h)$/i.test(x.label || "") && !scanPkUnit(x.label); }));
    const unk = unknowns();
    // a Gen box with no site picture (owner): one switch a Gen, on the card of the pack with its
    // biggest tile (cleaned once, ~0.15 s)
    const genHost = new Map(); // Gen -> { i, w }
    items.forEach((it, i) => { if (it.skip) return; it.tiles.forEach((x) => { if (!x.gtd || x.skip || (!genSaved.has(x.gen) && genWidgetIcon(x.gen))) return; const w = x.box ? x.box.w : 0, h = genHost.get(x.gen); if (!h || w > h.w) genHost.set(x.gen, { i, w, x }); }); });
    const genShown = new Set();
    const genRowHtml = (g) => {
      if (genSaved.has(g)) { genShown.add(g); return genSavedHtml(g); }
      if (!genClean.has(g)) { try { genClean.set(g, scanCleanGenBox(genHost.get(g).x.gtd)); } catch (e) { genClean.set(g, null); } }
      const clean = genClean.get(g);
      if (!clean) return "";
      genShown.add(g);
      const on = !genOff.has(g), lab = t("scan_gen_use_pic").replace("{n}", g);
      return `<div class="scan-nc-pic pks1-gp"><span class="scan-nc-chip"><img src="${esc(clean)}" alt="" /></span><span class="scan-nc-pt"><b><i>${esc(t("scan_owner_tag"))}</i> ${esc(lab)}</b><small>${esc(t("scan_gen_use_pic_d"))}</small></span><span class="pks1-gpc"><input type="checkbox" class="pkv-sw" data-pks1genpic="${g}" ${on ? "checked" : ""} aria-label="${esc(lab)}" /><button type="button" class="cg-bpbtn pks1-gps" data-pks1gensave="${g}" ${on && !genBusy.has(g) ? "" : "disabled"}>${esc(t(genBusy.has(g) ? "pks1_gen_saving" : "pks1_gen_save"))}</button></span></div>`;
    };
    const genSavedHtml = (g) => `<div class="pks1-gpok">&#10003; ${esc(t("pks1_gen_saved").replace("{n}", g))}</div>`;
    // the rows for the packs with these items (indices)
    const genFor = (idx) => { const set = new Set(idx); return [...genHost.entries()].filter(([, h]) => set.has(h.i)).map(([g]) => genRowHtml(g)).join(""); };
    const skipped = items.reduce((a, it) => a + it.tiles.filter((x) => x.resource).length, 0);
    const okItems = items.filter((it) => it.tb && !it.skip);
    const nf0 = items.map((it, i) => [it, i]).filter(([it]) => !it.tb && !it.skip);
    // packs not on the site with one title + price and their own option names: ONE pack with options
    const nfSets = [];
    nf0.forEach(([it, i]) => { if (!it.opt) return; const key = scanPkSetKey(it); let g = nfSets.find((x) => x.key === key); if (!g) { g = { key, list: [] }; nfSets.push(g); } g.list.push([it, i]); });
    for (let k = nfSets.length - 1; k >= 0; k--) if (nfSets[k].list.length < 2) nfSets.splice(k, 1);
    const inSet = new Set(nfSets.flatMap((g) => g.list.map(([, i]) => i)));
    const nf = nf0.filter(([, i]) => !inSet.has(i));
    // one group per pack: its read steps; differ / match / nothing read
    const groups = [];
    okItems.forEach((it) => { let g = groups.find((x) => x.tb === it.tb); if (!g) { g = { tb: it.tb, sibs: [] }; groups.push(g); } g.sibs.push([it, items.indexOf(it)]); });
    groups.forEach((g) => {
      g.sibs.sort((a, b) => (a[0].ri ?? 1e9) - (b[0].ri ?? 1e9));
      g.ch = g.sibs.reduce((a, [o]) => a + Object.keys(changesOf(o)).length, 0);
      g.read = g.sibs.some(([o]) => o.tiles.some((x) => x.ci >= 0) || (o.gemCi >= 0 && o.gems != null));
      g.ext = extrasOf(g.tb).length;
      g.kind = g.ch || g.ext ? "differ" : g.read ? "match" : "noread";
    });
    const nCh = okItems.filter((it) => Object.keys(changesOf(it)).length).length;
    const offerN = okItems.filter((it) => it.priceOk && packIsOneOffer(it.tb.id)).length;
    const cnt = (k) => groups.filter((g) => g.kind === k).length;
    const nDiff = cnt("differ"), nMatch = cnt("match"), nNo = cnt("noread"), nNew = nf.length + nfSets.length;
    const nPacks = groups.length + nNew;
    const ladder = okItems.some((it) => (it.tb.rows || []).length > 1);
    const lk0 = (tb) => packLinkFor(tb.id);
    const box38 = (nm, v, cls, attr, site) => { const tm = pkSpeedTime(nm), ic = tm && pkItemIcon(nm) ? `<i class="pkl-tm">${esc(tm)}</i><img src="${esc(pkItemIcon(nm))}" alt="" loading="lazy" />` : pic(nm); return `<span class="pks1-bw"><button type="button" class="pkl-bx pks1-bx${cls}${tm ? " spd" : ""}"${tm ? ` style="--ring:${pkTimeRing(tm)}"` : ""} ${attr} title="${esc(materialDisplayName(nm) || nm)}">${ic}<b>${v == null ? "?" : esc(shortAmount(v))}</b></button>${site != null ? `<small>${esc(t("pks1_site").replace("{n}", site.toLocaleString()))}</small>` : ""}</span>`; };
    const stepPrice = (o) => { const lk = lk0(o.tb), rp = o.ri != null ? scanPkNum(((o.tb.rows[o.ri] || {}).cells || [])[lk.priceCol || 0]) : 0; return rp > 0 ? pkbBareTxt(packConvert(rp, lk.currency).n) : "—"; };
    const pkbBareTxt = (n) => (Math.round(n * 100) / 100).toFixed(2);
    const packCard = (g, same) => {
      const tb = g.tb, multi = g.sibs.length > 1;
      let si = shownStep.get(tb); if (si == null || !g.sibs.some(([, j]) => j === si)) si = (g.sibs.find(([o]) => Object.keys(changesOf(o)).length) || g.sibs.find(([o]) => o.ri != null) || g.sibs[0])[1];
      const it = items[si], i0 = g.sibs[0][1];
      const firstKnown = g.sibs.map(([o]) => o.tiles.filter((x) => x.ci >= 0)).find((k) => k.length) || [];
      const eff0 = packEffectiveCols(tb), lead = firstKnown.length ? firstKnown[0].nm : (eff0[Object.keys(eff0).find((k) => eff0[k] !== "Gems")] || "");
      const nd = g.sibs.filter(([o]) => Object.keys(changesOf(o)).length).length;
      const sub = multi ? [t("pks1_n_prices").replace("{n}", g.sibs.length), nd ? t("pks1_n_differ").replace("{n}", nd) : ""].filter(Boolean).join(" · ") : [it.ri != null ? t("pkd_step").replace("{n}", it.ri + 1) : "", !it.prices.length ? t("pks_price_unread") : !it.priceOk ? t("pks_price_check") : stepPrice(it)].filter(Boolean).join(" · ");
      // every step as a chip (tap the shown one = which step / price it is) + "+ step" (owner, 3 Dec 2026)
      const chipTxt = (o) => (o.ri == null ? t("pks1_pick_step") : stepPrice(o));
      const nRows = (tb.rows || []).length, used = new Set(g.sibs.map(([o]) => o.ri).filter((r) => r != null));
      const chips = `<div class="pks1-chs">${g.sibs.map(([o, j]) => `<button type="button" class="pks1-ch${j === si ? " on" : ""}${o.ri == null ? " nost" : ""}" data-pks1step="${j}">${esc(chipTxt(o))}${j === si ? ' <i class="pks1-ed2" aria-hidden="true">&#9662;</i>' : ""}${Object.keys(changesOf(o)).length ? '<i class="pks1-dot" aria-hidden="true"></i>' : ""}</button>`).join("")}${used.size < nRows ? `<button type="button" class="pks1-ch pks1-add" data-pks1addstep="${i0}">+ ${esc(t("pks1_step"))}</button>` : ""}</div>`;
      const bx = [];
      if (it.gemCi >= 0 && it.gems != null) { const d = it.gemSite != null && it.gems !== it.gemSite; bx.push(box38("Gems", it.gems, " gm" + (d ? " my" : ""), `data-pks1box="${si}|g"`, d ? it.gemSite : null)); }
      it.tiles.forEach((x, k) => { if (x.ci < 0 || x.skip) return; const d = x.orig != null && x.value !== x.orig; bx.push(box38(x.nm, x.value, (d ? " my" : "") + (x.sure === false ? " chk" : ""), `data-pks1box="${si}|${k}"`, d ? x.orig : null)); });
      // a card: "Buy to get · once" and "Every day · ×7 days" with the total of the days (mock-up 3)
      let cardHtml = "";
      if (it.card && packLinkFor(tb.id).daily) {
        const lk = packLinkFor(tb.id), days = Number((lk.daily || {}).days) || it.card.days || 7;
        const bxOf = (part) => it.tiles.map((x, k) => [x, k]).filter(([x]) => x.part === part && !x.skip && (x.ci >= 0 || x.gemDay)).map(([x, k]) => {
          if (x.gemDay) return box38("Gems", x.value, " gm", `data-pks1nobox="1"`, null);
          const d = x.orig != null && x.value !== x.orig;
          return box38(x.nm, x.value, (d ? " my" : "") + (x.sure === false ? " chk" : ""), `data-pks1box="${si}|${k}"`, d ? x.orig : null);
        });
        const tot = it.tiles.filter((x) => x.part === "day" && !x.skip && (x.ci >= 0 || x.gemDay) && x.value > 0).map((x) => `${(x.value * days).toLocaleString()} ${materialDisplayName(x.gemDay ? "Gems" : x.nm) || x.nm}`);
        const sec = (lab, right, b2) => `<div class="pks1-cs"><div class="pks1-csh"><b>${esc(lab)}</b><em>${esc(right)}</em></div>${b2.length ? `<div class="pkl-bxs pks1-bxs">${b2.join("")}</div>` : `<div class="meta">${esc(t("pks_found_no_items"))}</div>`}</div>`;
        cardHtml = sec(t("pks1_buy_get"), t("pks1_once"), bxOf("buy")) + sec(t("pks1_every_day"), t("pks1_x_days").replace("{n}", days), bxOf("day")) + (tot.length ? `<div class="pks1-ctot">${esc(t("pks1_days_eq").replace("{n}", days))} ${esc(tot.join(" · "))}</div>` : "");
      }
      const tags = [];
      if (it.shots.length > 1) tags.push(t("pks_joined").replace("{n}", it.shots.length));
      if (g.kind === "noread") tags.push(t("pks_found_no_items"));
      if (it.limit && !it.once) tags.push(t("pks1_limit_n").replace("{n}", it.limit));
      const edited = g.sibs.map(([o]) => o.edited).find(Boolean);
      const ext = extrasOf(tb), extHtml = ext.length ? `<div class="pks1-adds"><div class="pks1-addh">${esc(t("pks1_add_h"))}</div>${ext.map((e) => { const steps = Object.keys(e.cells).map((r) => t("pkd_step").replace("{n}", Number(r) + 1)); return `<label class="pks1-addr"><input type="checkbox" data-pks1addc="${esc(String(tb.id))}|${esc(e.name)}" ${e.on ? "checked" : ""} /><span class="pks1-addp">${pic(e.name)}</span><span class="pks1-addt"><b>${esc(t("pks1_add_col").replace("{item}", materialDisplayName(e.name) || e.name))}</b><small>&times;${esc(Object.values(e.cells).map((v) => Number(v).toLocaleString()).join(" / ") || String(e.tiles[0].value))}${steps.length ? ` &middot; ${esc(steps.join(", "))}` : ""}</small></span></label>`; }).join("")}<div class="meta">${esc(t("pks1_add_hint"))}</div></div>` : "";
      // under the step row, across the whole card: the "Add <item>?" box, tags, Edit pack + ✓ edited (the ✕ / price column stays beside the step's items)
      const edRow = (IS_OWNER ? `<button type="button" class="pks1-ed" data-pksedit="${i0}">&#9998; ${esc(t("pks_edit"))} &#8250;</button>` : "") + (edited ? `<span class="pur-cmp pur-cmp-both">&#10003; ${esc(t(edited === "saved" ? "pks_saved_tag" : "pks_edited_tag"))}</span>` : "");
      const ft = genFor(g.sibs.map(([, j]) => j)) + extHtml + (tags.length ? `<div class="meta pks1-tg">${tags.map(esc).join(" &middot; ")}</div>` : "") + (edRow ? `<div class="pks1-edr">${edRow}</div>` : "");
      return `<div class="pkl-card pks1-card${same || g.kind === "noread" ? " same" : ""}" data-pks1tb="${esc(String(tb.id))}">
        <div class="pkl-l"><div class="pkl-rt"><span class="pkl-pic">${lead ? pic(lead) : "&#127873;"}</span><div class="pkl-cm"><b>${esc(tbName(tb))}</b><small class="pks1-sub">${esc(sub)}${only ? "" : ` &middot; <button type="button" class="pks1-wr" data-pksfind="${i0}">${esc(t("pks_wrong"))} &#8250;</button>`}</small></div></div>
        ${chips}${cardHtml || (bx.length ? `<div class="pkl-bxs pks1-bxs">${bx.join("")}</div>` : "")}</div>
        <div class="pkl-r">${same ? `<span class="pks1-same">&#10003; ${esc(t("pks1_same"))}</span>` : `<button type="button" class="pks-rm pks1-x" data-pksrmall="${i0}" aria-label="${esc(t("pks_remove"))}" title="${esc(t("pks_remove"))}">&#10005;</button>`}<span class="pkl-pb pks1-pb"><b>${esc(stepPrice(it))}</b></span></div>${ft ? `<div class="pks1-ft">${ft}</div>` : ""}</div>`;
    };
    // A pack not on the site read as several options (mock-up 7 Dec 2026): tabs per option (✓ read),
    // the picked option's boxes, "+ Create as one pack (N options)", "Pick an existing pack ›", ✕.
    const setCard = (g) => {
      const n = g.list.length, oi = Math.min(setTab.get(g.key) || 0, n - 1), [it, i] = g.list[oi], p0 = g.list[0][0];
      const keep = (x) => !x.skip && (x.pick || scanPkKnown(x)) && x.value > 0;
      const outOf = (x) => SCAN_PK_SET_OUT.test(x.pick || x.name);
      const leadOf = (o) => (o.tiles.find((x) => keep(x) && !outOf(x)) || {}).name;
      const pics = `<span class="pkl-stk">${g.list.slice(0, 3).map(([o]) => `<span>${leadOf(o) ? pic(leadOf(o)) : "&#127873;"}</span>`).join("")}</span>`;
      const price = p0.price && p0.price.n > 0 ? `${p0.price.code ? p0.price.code + " " : ""}${Number(p0.price.n).toFixed(2)}` : "";
      const sub = [t("pks1_not_site"), t("pks1_set_n_opts").replace("{n}", n), price ? t("pks1_set_each").replace("{p}", price) : t("pks_price_unread")].join(" · ");
      const tabs = `<div class="pks1-sett" role="group">${g.list.map(([o], k) => `<button type="button" class="pks1-stb${k === oi ? " on" : ""}" data-pks1setopt="${esc(g.key)}|${k}" aria-pressed="${k === oi}">${esc(o.opt)}${o.tiles.some(keep) ? ' <i class="pks1-setok" aria-hidden="true">&#10003;</i>' : ""}</button>`).join("")}</div>`;
      const bx = [];
      if (it.gems > 0) bx.push(box38("Gems", it.gems, " gm", `data-pks1box="${i}|g"`, null));
      it.tiles.forEach((x, k) => { if (keep(x) && !outOf(x)) bx.push(box38(x.pick || packResourceByName(x.name) || x.name, x.value, x.sure === false ? " chk" : "", `data-pks1box="${i}|${k}"`, null)); });
      const out = [...new Set(it.tiles.filter((x) => keep(x) && outOf(x)).map((x) => materialDisplayName(x.pick || x.name) || x.name))];
      const read = `&#10003; ${esc(t("pks1_set_read").replace("{n}", it.shots.map((x) => x + 1).join(", ")))}${out.length ? ` &middot; ${esc(t("pks1_set_out").replace("{list}", out.join(" / ")))}` : ""}`;
      const others = g.list.filter((_, k) => k !== oi).map(([o]) => t("pks1_set_from").replace("{o}", o.opt).replace("{n}", o.shots.map((x) => x + 1).join(", ")));
      return `<div class="pks1-need pks1-set" data-pks1set="${esc(g.key)}">
        <div class="pks1-seth">${pics}<span class="pks1-nt"><b>${esc(it.title || "?")}</b><small>${esc(sub)}</small></span><button type="button" class="pks-rm pks1-nx" data-pks1setrm="${esc(g.key)}" aria-label="${esc(t("pks_remove"))}" title="${esc(t("pks_remove"))}">&#10005;</button></div>
        ${tabs}<div class="pks1-setl"><span>${esc(t("pks1_set_one_each"))}</span>${price ? `<b>${esc(price)}</b>` : ""}</div>
        ${bx.length ? `<div class="pkl-bxs pks1-bxs">${bx.join("")}</div>` : `<div class="meta">${esc(t("pks_found_no_items"))}</div>`}
        <div class="pks1-setr">${read}</div>
        <button type="button" class="pks1-setgo" data-pks1setmake="${esc(g.key)}">+ ${esc(t("pks1_set_create").replace("{n}", n))}</button>
        <button type="button" class="pks1-setpk" data-pksfind="${i}">${esc(t("pks1_set_pick"))} &#8250;</button>
        ${others.length ? `<div class="meta pks1-setn">${esc(t("pks1_set_note").replace("{list}", others.join(", ")))}</div>` : ""}${genFor(g.list.map(([, j]) => j))}</div>`;
    };
    const setOf = (key) => nfSets.find((x) => x.key === key);
    showCheck._setOf = setOf;
    const needRows = [];
    if (filt === "all" || filt === "new") nfSets.forEach((g) => needRows.push(setCard(g)));
    if (filt === "all" || filt === "new") nf.forEach(([it, i]) => {
      const lead = (it.tiles.find((x) => scanPkKnown(x)) || {}).name;
      // what was read of it (step 203): price, gems, its limit, the items known
      const price = it.price && it.price.n > 0 ? `${it.price.code ? it.price.code + " " : ""}${Number(it.price.n).toFixed(2)}` : t("pks_price_unread");
      const info = [price, it.once ? t("pks1_lifetime") : it.limit ? t("pks1_limit_n").replace("{n}", it.limit) : ""].filter(Boolean);
      const bx = [];
      if (it.gems > 0) bx.push(box38("Gems", it.gems, " gm", `data-pks1box="${i}|g"`, null));
      it.tiles.forEach((x, k) => { if (!x.skip && (x.pick || scanPkKnown(x)) && x.value > 0 && !SCAN_PK_NEVER.test(x.pick || x.name)) bx.push(box38(x.pick || packResourceByName(x.name) || x.name, x.value, x.sure === false ? " chk" : "", `data-pks1box="${i}|${k}"`, null)); });
      needRows.push(`<div class="pks1-need pks1-nfc">${rmBtn(i).replace('class="pks-rm"', 'class="pks-rm pks1-nx"')}<span class="pkl-pic">${lead ? pic(lead) : "&#127873;"}</span><span class="pks1-nt"><b>${esc(it.title || "?")}</b><small>${esc(t("pks1_not_site"))}${it.more && it.more.length ? ` &middot; ${esc(t("pks1_n_steps").replace("{n}", it.more.length + 1))}` : ""} &middot; ${esc(t("pks_shot_n").replace("{n}", it.shots.map((x) => x + 1).join(", ")))}</small></span><span class="pks1-nb"><button type="button" class="cg-bpbtn pks1-pick" data-pksfind="${i}">${esc(t("pks1_pick"))} &#8250;</button><button type="button" class="cg-bpbtn pks-green" data-pksmake="${i}">+ ${esc(t("pks1_create"))}</button></span><div class="pks1-nfi"><div class="meta">${info.map(esc).join(" &middot; ")}</div>${bx.length ? `<div class="pkl-bxs pks1-bxs">${bx.join("")}</div>` : ""}</div></div>`);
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
    const sumLen = body.length;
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
    // a Gen box whose pack card isn't shown (a new pack, a folded match, another filter): right
    // under the summary
    const genLeft = [...genHost.keys()].filter((g) => !genShown.has(g)).map((g) => `<div class="pks1-need pks1-gpw">${genRowHtml(g)}</div>`).join("");
    if (genLeft) body = body.slice(0, sumLen) + genLeft + body.slice(sumLen);
    const nSave = nCh;
    modal.innerHTML = `<div class="modal-box pks-box pks-chk pks1">
      <div class="pks1-h"><div><b>&#128247; ${esc(t("pks_check"))}</b><small>${esc(t("pks1_head_sub").replace("{s}", shots.length))}</small></div>${closeXHtml("data-scanclose", "pks1-hx")}</div>
      <div class="pks1-b">${body}</div>
      <div class="pks1-f"><button class="btn ghost" type="button" data-scanclose>${esc(t(IS_OWNER ? "close_button" : "cancel"))}</button>${IS_OWNER ? "" : `<button class="btn pks1-save" type="button" data-pkssave ${nSave || offerN ? "" : "disabled"}>${esc(nSave === 1 ? t("pks1_save1") : nSave ? t("pks1_save_n").replace("{n}", nSave) : t("pks_save"))}</button>`}</div></div>`;
    const box = modal.querySelector(".modal-box");
    modal.querySelectorAll("[data-scanclose]").forEach((b) => { b.onclick = close; });
    box.addEventListener("change", (e) => {
      if (e.target.matches("[data-pkslater]")) { later = e.target.checked; keepScroll(showCheck); }
      if (e.target.matches("[data-pks1genpic]")) { const g = Number(e.target.dataset.pks1genpic); if (e.target.checked) genOff.delete(g); else genOff.add(g); const b = box.querySelector(`[data-pks1gensave="${g}"]`); if (b) b.disabled = !e.target.checked || genBusy.has(g); }
      if (e.target.matches("[data-pks1addc]")) {
        const v = e.target.dataset.pks1addc, cut = v.indexOf("|"), tid = v.slice(0, cut), nm = v.slice(cut + 1);
        const tb = (items.find((o) => o.tb && String(o.tb.id) === tid) || {}).tb;
        (extrasOf(tb).find((x) => x.name === nm) || { tiles: [] }).tiles.forEach((x) => { x.addCol = e.target.checked; });
      }
    });
    box.addEventListener("click", (e) => {
      const sto = e.target.closest("[data-pks1setopt]");
      if (sto) { const v = sto.dataset.pks1setopt, c = v.lastIndexOf("|"); setTab.set(v.slice(0, c), Number(v.slice(c + 1))); keepScroll(showCheck); return; }
      const strm = e.target.closest("[data-pks1setrm]");
      if (strm) { const g = (showCheck._setOf || (() => null))(strm.dataset.pks1setrm); if (g) g.list.forEach(([o]) => { o.skip = true; }); keepScroll(showCheck); return; }
      const stmk = e.target.closest("[data-pks1setmake]");
      if (stmk) { const g = (showCheck._setOf || (() => null))(stmk.dataset.pks1setmake); if (g) makeSet(g); return; }
      const fl = e.target.closest("[data-pks1f]");
      if (fl) { filt = fl.dataset.pks1f; keepScroll(showCheck); return; }
      if (e.target.closest("[data-pks1mf]")) { matchOpen = !matchOpen; keepScroll(showCheck); return; }
      const sp = e.target.closest("[data-pks1step]");
      if (sp) {
        const j = Number(sp.dataset.pks1step), it = items[j];
        if (sp.classList.contains("on") || it.ri == null) { stepSheet(j, false); return; }
        shownStep.set(it.tb, j); keepScroll(showCheck); return;
      }
      const ad = e.target.closest("[data-pks1addstep]");
      if (ad) { stepSheet(Number(ad.dataset.pks1addstep), true); return; }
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
        const addCols = extrasOf(it.tb).filter((x) => x.on).map((x) => ({ name: x.name, cells: x.cells }));
        const ok = opts.fill(String(it.tb.id), it.ri, cells, (kind) => {
          if (modal._scanRun !== run) return;
          it.edited = kind;
          modal.style.display = "flex";
          showCheck();
          const b2 = modal.querySelector(".pks1-b");
          if (b2) b2.scrollTop = y;
        }, addCols);
        if (ok === false) modal.style.display = "flex";
        return;
      }
      const rm = e.target.closest("[data-pksrm]");
      if (rm) { items[Number(rm.dataset.pksrm)].skip = true; keepScroll(showCheck); return; }
      const rma = e.target.closest("[data-pksrmall]");
      if (rma) { const tb0 = items[Number(rma.dataset.pksrmall)].tb; items.forEach((o) => { if (o.tb === tb0) o.skip = true; }); keepScroll(showCheck); return; }
      const rmt = e.target.closest("[data-pksrmt]");
      if (rmt) { const [i, k] = rmt.dataset.pksrmt.split("|").map(Number); items[i].tiles[k].skip = true; keepScroll(showCheck); return; }
      const gs = e.target.closest("[data-pks1gensave]");
      if (gs) { saveGenPics([Number(gs.dataset.pks1gensave)]); return; }
      if (e.target.closest("[data-pkssave]")) { saveGenPics(); save(); }
    });
  };
  // A gold box tapped: its amount in a small sheet (number box, ↺ Use site N, Done).
  // Which step a read step is (the pack's own prices), or a step to add from the site's amounts.
  const stepSheet = (j, add) => {
    const it0 = items[j]; if (!it0 || !it0.tb) return;
    const tb = it0.tb, lk = packLinkFor(tb.id), pc = lk.priceCol || 0;
    const taken = new Set(items.filter((o) => o.tb === tb && !o.skip && o !== (add ? null : it0)).map((o) => o.ri).filter((r) => r != null));
    const rowsH = (tb.rows || []).map((r, k) => { const p = scanPkNum((r.cells || [])[pc]); if (!(p > 0)) return ""; const on = !add && it0.ri === k, dis = taken.has(k);
      return `<button type="button" class="mpn-pp${on ? " on" : ""}" data-pks1row="${k}" ${dis ? "disabled" : ""}><span>${esc(t("pkd_step").replace("{n}", k + 1))} &middot; ${esc((Math.round(packConvert(p, lk.currency).n * 100) / 100).toFixed(2))}</span>${dis ? `<em class="pkoe-asa">${esc(t("pks1_step_used"))}</em>` : on ? "<b>&#10003;</b>" : ""}</button>`; }).join("");
    const s = sheet(`<div class="pks-sh-h"><b>${esc(add ? t("pks1_add_step") : t("pks1_which_step"))}</b>${closeXHtml("data-pksx", "pks-x")}</div>
      <div class="meta" style="margin-bottom:8px;">${esc(add ? t("pks1_add_step_d") : (it0.price ? t("pks1_read_as").replace("{p}", it0.price.text || it0.price.n) : t("pks_price_unread")))}</div>
      <div class="mpn-ppl">${rowsH}${!add ? `<button type="button" class="mpn-pp${it0.ri == null ? " on" : ""}" data-pks1row="-1"><span>${esc(t("pks1_not_read"))}</span></button>` : ""}</div>`);
    s.addEventListener("click", (e) => {
      if (e.target.closest("[data-pksx]")) { s.remove(); return; }
      const b = e.target.closest("[data-pks1row]"); if (!b || b.disabled) return;
      const k = Number(b.dataset.pks1row);
      if (add) {
        // a new step: its items start from the site's amounts for that step
        const eff = packEffectiveCols(tb), cells = (tb.rows[k] || {}).cells || [];
        const tiles = Object.keys(eff).map(Number).filter((ci) => ci !== pc && eff[ci] !== "Gems" && scanPkNum(cells[ci]) > 0).map((ci) => ({ name: eff[ci], dist: 0, next: 99, value: scanPkNum(cells[ci]), sure: true, added: true, img: "", feat: null }));
        const gi = Object.keys(eff).map(Number).find((ci) => eff[ci] === "Gems");
        const it = { shots: [], card: it0.card || null, title: it0.title, prices: [], price: null, gems: gi != null ? scanPkNum(cells[gi]) || null : null, tiles };
        it.tb = tb; it.notFound = false; it.ri = k; it.priceOk = true; remap(it);
        items.push(it); shownStep.set(tb, items.length - 1);
      } else { it0.ri = k < 0 ? null : k; it0.priceOk = k >= 0; remap(it0); shownStep.set(tb, j); }
      s.remove(); keepScroll(showCheck);
    });
  };
  const amountSheet = (j, k) => {
    const it = items[j]; if (!it) return;
    const gem = k === "g", x = gem ? null : it.tiles[Number(k)];
    const nm = gem ? "Gems" : x.nm || x.pick || packResourceByName(x.name) || x.name, val = gem ? it.gems : x.value, site = gem ? it.gemSite : x.orig;
    const s = sheet(`<div class="pks-sh-h pks1-ash"><span class="pkl-pic">${pic(nm)}</span><span class="pks1-nt"><b>${esc(materialDisplayName(nm) || nm)}</b><small>${esc(it.tb ? tbName(it.tb) : [it.title, it.opt].filter(Boolean).join(" · "))}${it.tb && it.ri != null ? " · " + esc(t("pkd_step").replace("{n}", it.ri + 1)) : ""}</small></span>${closeXHtml("data-pksx", "pks-x")}</div>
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
    const mine = it.tb ? [...new Set(Object.values(packEffectiveCols(it.tb)).filter((v) => v !== "Gems" && !SCAN_PK_NEVER.test(v)))] : [];
    const all = packResourceChoices().filter((n) => !/^(Gems|Meat\/Wood|Speedups \(minutes\))$/.test(n) && !SCAN_PK_NEVER.test(n));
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
        x.pick = sel;
        // a "10K" bundle picked as Meat / Steel …: size × count
        const unit = scanPkUnit(x.label);
        if (unit && SCAN_PK_BUNDLES.has(sel) && x.value != null) { if (x.count == null) x.count = x.value; x.value = unit * x.count; }
        else if (x.count != null) { x.value = x.count; x.count = null; }
        s.remove(); remap(it);
        // the owner teaches Scan this picture for everyone (with its size label)
        if (IS_OWNER) scanLearnedSave([{ n: sel, f: scanFeatToB64(x.feat), tab: "pack", ...(x.label ? { lab: x.label } : {}), ...(x.pb ? { p: x.pb } : {}) }]).catch(() => {});
        keepScroll(showCheck);
      }
    });
  };
  const makePack = (i) => {
    // a visitor at the My packs limit (step 164): say so, don't open the New pack window
    if (!IS_OWNER && typeof packMyPacksLimit === "function" && Array.isArray(MY_PACKS) && MY_PACKS.length >= packMyPacksLimit()) { toast(t("mpk_limit_full")); return; }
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
    const itemsOf = (o) => { const l = []; o.tiles.forEach((x) => { const n = x.pick || (scanPkKnown(x) ? packResourceByName(x.name) || x.name : null); if (n && !x.skip && x.value > 0 && !SCAN_PK_NEVER.test(n) && !l.some((y) => y.name === n)) l.push({ name: n, n: x.value }); }); return l; };
    // the title read most often among the steps (one may have a misread letter)
    const tt = (it.titles || [it.title]).reduce((a, x, k, arr) => (arr.filter((y) => y === x).length > arr.filter((y) => y === a).length ? x : a), it.title);
    const steps = it.more && it.more.length ? [it].concat(it.more).sort((a, b) => a.price.n - b.price.n).map((o) => ({ sure: !!(o.price && o.price.sure !== false), price: o.price.n, code: o.price.code || "", items: itemsOf(o), gems: o.gems || 0 })) : null;
    const unknown = [it].concat(it.more || []).reduce((a, o) => a + o.tiles.filter((x) => !scanPkKnown(x) && !x.pick && !x.resource && !x.skip).length, 0);
    opts.create({ back, sure: !!(it.price && it.price.sure !== false), title: tt, price: it.price ? it.price.n : null, code: it.price ? it.price.code : "", items: list.filter((x) => !SCAN_PK_NEVER.test(x.name)), gems: it.gems || 0, ...(steps ? { steps } : {}), ...(it.once ? { once: true } : {}), ...(it.limit && !it.once ? { limit: it.limit } : {}), unknown });
  };
  // "+ Create as one pack (N options)": one table per option, linked as one pack with options.
  const makeSet = (g) => {
    const n = g.list.length;
    if (!IS_OWNER && typeof packMyPacksLimit === "function" && Array.isArray(MY_PACKS) && MY_PACKS.length + n > packMyPacksLimit()) { toast(t("mpk_limit_full")); return; }
    const p0 = g.list[0][0];
    const set = g.list.map(([it]) => {
      const list = [];
      it.tiles.forEach((x) => { const nm = x.pick || (scanPkKnown(x) ? packResourceByName(x.name) || x.name : null); if (nm && !x.skip && x.value > 0 && !SCAN_PK_SET_OUT.test(nm) && !list.some((y) => y.name === nm)) list.push({ name: nm, n: x.value }); });
      return { opt: it.opt, items: list, gems: it.gems || 0 };
    });
    const y = (modal.querySelector(".pks1-b") || {}).scrollTop || 0;
    modal.style.display = "none";
    const back = () => {
      if (modal._scanRun !== run) return;
      modal.style.display = "flex";
      showCheck();
      const b2 = modal.querySelector(".pks1-b");
      if (b2) b2.scrollTop = y;
    };
    const unknown = g.list.reduce((a, [it]) => a + it.tiles.filter((x) => !scanPkKnown(x) && !x.pick && !x.resource && !x.skip).length, 0);
    opts.create({ back, sure: !!(p0.price && p0.price.sure !== false), title: p0.title, price: p0.price ? p0.price.n : null, code: p0.price ? p0.price.code : "", items: set[0].items, gems: set[0].gems, set, unknown });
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
