/**
 * Stitch MnM Atlas charts at half the coordinate zoom into client/public/maps.
 * Usage: node scripts/stitch-atlas.js evershade-weald keepers-bight
 * Percents on a full sheet still match, because the frame is the whole chart.
 */
const fs = require("fs");
const path = require("path");
const sharp = require("sharp");

const catalog = require("../tmp-maps/swarm/live-maps.json");
const ids = process.argv.slice(2);
if (!ids.length) {
  console.error("name one or more atlas map ids");
  process.exit(1);
}

const OUT = {
  "wyrmsbane-tomb": "tomb-wyrmsbane",
};

async function fetchTile(url, file) {
  if (fs.existsSync(file) && fs.statSync(file).size > 100) return file;
  const res = await fetch(url, { headers: { "User-Agent": "MMFinder/1.0" } });
  if (!res.ok) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 50) return null;
  fs.writeFileSync(file, buf);
  return file;
}

async function pool(jobs, n) {
  let i = 0;
  const out = [];
  async function worker() {
    while (i < jobs.length) {
      const job = jobs[i++];
      out.push(await job());
    }
  }
  await Promise.all(Array.from({ length: n }, worker));
  return out;
}

async function stitchOne(id) {
  const map = catalog.maps.find((m) => m.id === id);
  if (!map) throw new Error(`no atlas map ${id}`);
  const zoom = Math.max(0, map.coordinateZoom - 1);
  const scale = 2 ** (zoom - map.coordinateZoom);
  const W = Math.round(map.width * scale);
  const H = Math.round(map.height * scale);
  const TILE = map.tileSize || 256;
  const cols = Math.ceil(W / TILE);
  const rows = Math.ceil(H / TILE);
  let tilePath = map.tilePath;
  let cacheId = id;
  if (id === "blind-midden") {
    const canyon = (map.levels || []).find((level) => level.id === "canyon");
    if (canyon?.tilePath) {
      tilePath = canyon.tilePath;
      cacheId = `${id}-canyon`;
    }
  }
  const tileDir = path.join(__dirname, "..", "tmp-maps", "atlas-tiles", cacheId, String(zoom));
  const destName = `${OUT[id] || id}.webp`;
  const dest = path.join(__dirname, "..", "client", "public", "maps", destName);
  fs.mkdirSync(tileDir, { recursive: true });
  const jobs = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const rel = tilePath.replace("{z}", String(zoom)).replace("{x}", String(x)).replace("{y}", String(y));
      const url = `https://www.mnmatlas.com/${rel}?v=${encodeURIComponent(map.tileRevision)}`;
      const file = path.join(tileDir, `${x}-${y}.webp`);
      jobs.push(() => fetchTile(url, file).then((got) => ({ x, y, file: got })));
    }
  }
  console.log(id, "tiles", jobs.length, "sheet", W, H);
  const tiles = await pool(jobs, 8);
  const layers = [];
  let missing = 0;
  for (const tile of tiles) {
    if (!tile.file) {
      missing++;
      continue;
    }
    const left = tile.x * TILE;
    const top = tile.y * TILE;
    const tw = Math.min(TILE, W - left);
    const th = Math.min(TILE, H - top);
    let input = tile.file;
    if (tw < TILE || th < TILE) {
      input = await sharp(tile.file).extract({ left: 0, top: 0, width: tw, height: th }).toBuffer();
    }
    layers.push({ input, left, top });
  }
  if (!layers.length) throw new Error(`${id} downloaded no tiles`);
  await sharp({
    create: { width: W, height: H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .composite(layers)
    .webp({ quality: 78, effort: 4 })
    .toFile(dest + ".next");
  fs.renameSync(dest + ".next", dest);
  console.log("done", id, destName, W, H, "missing", missing, Math.round(fs.statSync(dest).size / 1024) + "kb");
}

async function main() {
  let i = 0;
  const failed = [];
  async function worker() {
    while (i < ids.length) {
      const id = ids[i++];
      try {
        await stitchOne(id);
      } catch (err) {
        failed.push(id);
        console.error("fail", id, err.message);
      }
    }
  }
  const n = Math.min(3, ids.length);
  await Promise.all(Array.from({ length: n }, worker));
  if (failed.length) {
    console.error("failed", failed.join(", "));
    process.exit(1);
  }
}

main();
