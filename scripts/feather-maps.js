/**
 * Knock parchment frames off zone charts and fade the outer edge
 * so neighboring plates crossfade on the world stitch.
 * Usage: node scripts/feather-maps.js [file ...]
 */
const fs = require("fs");
const path = require("path");
const sharp = require("sharp");

const DIR = path.join(__dirname, "..", "client", "public", "maps");

function isPaper(r, g, b, a) {
  if (a < 28) return true;
  return r > 180 && g > 140 && b > 70 && b < 200 && r - b > 48 && g - b > 22 && r + 8 >= g;
}

function smooth(t) {
  const x = t < 0 ? 0 : t > 1 ? 1 : t;
  return x * x * (3 - 2 * x);
}

async function feather(file) {
  const img = sharp(file);
  const meta = await img.metadata();
  const w = meta.width;
  const h = meta.height;
  const raw = await img.ensureAlpha().raw().toBuffer();
  const n = w * h;
  const soft = new Uint8Array(n);
  const stack = [];
  const at = (i) => i * 4;
  const softAt = (i) => {
    const o = at(i);
    return isPaper(raw[o], raw[o + 1], raw[o + 2], raw[o + 3]);
  };
  const maxX = w * 0.14;
  const maxY = h * 0.2;
  const nearEdge = (x, y) => x < maxX || y < maxY || w - 1 - x < maxX || h - 1 - y < maxY;
  const push = (x, y) => {
    if (x < 0 || y < 0 || x >= w || y >= h || !nearEdge(x, y)) return;
    const i = y * w + x;
    if (soft[i] || !softAt(i)) return;
    soft[i] = 1;
    stack.push(i);
  };
  for (let x = 0; x < w; x++) {
    push(x, 0);
    push(x, h - 1);
  }
  for (let y = 0; y < h; y++) {
    push(0, y);
    push(w - 1, y);
  }
  while (stack.length) {
    const i = stack.pop();
    const x = i % w;
    const y = (i / w) | 0;
    push(x - 1, y);
    push(x + 1, y);
    push(x, y - 1);
    push(x, y + 1);
  }
  let opaque = 0;
  for (let i = 0; i < n; i++) if (!soft[i]) opaque++;
  if (opaque < n * 0.45) {
    console.log("skip", path.basename(file), "paper ate the chart", Math.round((opaque / n) * 100) + "% left");
    return;
  }

  const qx = new Int32Array(n);
  const qy = new Int32Array(n);
  const seen = new Uint8Array(n);
  let qh = 0;
  let qt = 0;
  const seed = (x, y) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const i = y * w + x;
    if (seen[i] || !soft[i]) return;
    seen[i] = 1;
    qx[qt] = x;
    qy[qt] = y;
    qt++;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (soft[i]) continue;
      if (
        (x > 0 && soft[i - 1]) ||
        (x + 1 < w && soft[i + 1]) ||
        (y > 0 && soft[i - w]) ||
        (y + 1 < h && soft[i + w])
      ) {
        if (x > 0) seed(x - 1, y);
        if (x + 1 < w) seed(x + 1, y);
        if (y > 0) seed(x, y - 1);
        if (y + 1 < h) seed(x, y + 1);
      }
    }
  }
  while (qh < qt) {
    const x = qx[qh];
    const y = qy[qh];
    qh++;
    const i = y * w + x;
    let sx = 0;
    let sy = 0;
    let sn = 0;
    const take = (nx, ny) => {
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) return;
      const j = ny * w + nx;
      if (soft[j] && !seen[j]) return;
      if (soft[j] && seen[j] && qh < 2) return;
      const o = at(j);
      if (soft[j] && raw[o + 3] === 0 && !seen[j]) return;
      sx += raw[o];
      sy += raw[o + 1];
      sn++;
      raw[at(i)] = raw[o];
      raw[at(i) + 1] = raw[o + 1];
      raw[at(i) + 2] = raw[o + 2];
    };
    // Copy the first solid neighbor's color so the fade is terrain, not cream.
    const neighbors = [
      [x - 1, y],
      [x + 1, y],
      [x, y - 1],
      [x, y + 1],
    ];
    for (const [nx, ny] of neighbors) {
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      const j = ny * w + nx;
      if (soft[j]) continue;
      const o = at(j);
      raw[at(i)] = raw[o];
      raw[at(i) + 1] = raw[o + 1];
      raw[at(i) + 2] = raw[o + 2];
      sn = 1;
      break;
    }
    if (!sn) {
      for (const [nx, ny] of neighbors) take(nx, ny);
    }
    void sx;
    void sy;
    seed(x - 1, y);
    seed(x + 1, y);
    seed(x, y - 1);
    seed(x, y + 1);
  }

  const mask = Buffer.alloc(n);
  const mx = Math.max(8, w * 0.022);
  const my = Math.max(8, h * 0.022);
  for (let y = 0; y < h; y++) {
    const ey = smooth(Math.min(y / my, (h - 1 - y) / my));
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (soft[i]) {
        mask[i] = 0;
        continue;
      }
      const ex = smooth(Math.min(x / mx, (w - 1 - x) / mx));
      mask[i] = Math.round(ex * ey * 255);
    }
  }
  const blurred = await sharp(mask, { raw: { width: w, height: h, channels: 1 } })
    .blur(14)
    .extractChannel(0)
    .raw()
    .toBuffer();
  if (blurred.length !== n) throw new Error(`mask ${blurred.length} != ${n}`);
  let left = w;
  let top = h;
  let right = 0;
  let bottom = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (soft[y * w + x]) continue;
      if (x < left) left = x;
      if (y < top) top = y;
      if (x > right) right = x;
      if (y > bottom) bottom = y;
    }
  }
  const id = path.basename(file).replace(/\.(webp|png|jpe?g)$/i, "");
  insets[id] = {
    l: +(left / w).toFixed(4),
    t: +(top / h).toFixed(4),
    r: +((w - 1 - right) / w).toFixed(4),
    b: +((h - 1 - bottom) / h).toFixed(4),
  };
  for (let i = 0; i < n; i++) raw[at(i) + 3] = blurred[i] ?? 0;
  const dest = file + ".next";
  await sharp(raw, { raw: { width: w, height: h, channels: 4 } })
    .webp({ quality: 80, effort: 4 })
    .toFile(dest);
  fs.renameSync(dest, file);
  let clear = 0;
  for (let i = 0; i < n; i++) if ((blurred[i] ?? 0) < 16) clear++;
  console.log("feathered", path.basename(file), w + "x" + h, "clear", Math.round((clear / n) * 100) + "%");
}

const insets = {};

async function main() {
  const args = process.argv.slice(2);
  const files = args.length
    ? args
    : fs
        .readdirSync(DIR)
        .filter((name) => /\.(webp|png|jpe?g)$/i.test(name) && !/-wiki\./i.test(name))
        .map((name) => path.join(DIR, name));
  let i = 0;
  const failed = [];
  async function worker() {
    while (i < files.length) {
      const file = files[i++];
      try {
        await feather(file);
      } catch (err) {
        failed.push(path.basename(file));
        console.error("fail", path.basename(file), err.message);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, files.length) }, worker));
  if (failed.length) {
    console.error("failed", failed.join(", "));
    process.exit(1);
  }
  const out = path.join(__dirname, "..", "server", "content-insets.json");
  let merged = insets;
  if (args.length && fs.existsSync(out)) {
    merged = { ...JSON.parse(fs.readFileSync(out, "utf8")), ...insets };
  }
  fs.writeFileSync(out, JSON.stringify(merged, null, 2));
  console.log("insets", Object.keys(merged).length);
}

main();
