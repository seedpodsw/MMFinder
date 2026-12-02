/** Wiki mob levels for pins that already name that mob, plus a hunt entry
 *  for leveled mobs the plate does not mark. No guessed map coordinates. */

const { zones } = require("./world");
const { loadMobCache, loadWikiCache, parseDropsFrom } = require("./items");

function norm(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/\[\[|\]\]/g, "")
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\b(a|an|the)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const zoneNames = zones
  .map((z) => ({ id: z.id, n: norm(z.name) }))
  .filter((z) => z.n.length >= 4)
  .sort((a, b) => b.n.length - a.n.length);

function zoneIds(raw) {
  let text = norm(raw);
  const ids = [];
  for (const z of zoneNames) {
    if (!text.includes(z.n)) continue;
    ids.push(z.id);
    text = text.replaceAll(z.n, " ");
  }
  return ids;
}

function parseLevel(raw) {
  const lv = String(raw || "").replace(/~/g, "").trim();
  const range = lv.match(/(\d+)\s*[-–]\s*(\d+)/);
  if (range) return { soloMin: Number(range[1]), soloMax: Number(range[2]), label: `${range[1]}–${range[2]}` };
  const plus = lv.match(/(\d+)\s*\+/);
  if (plus) return { soloMin: Number(plus[1]), soloMax: Number(plus[1]), label: `${plus[1]}+` };
  const one = lv.match(/(\d+)/);
  if (one) return { soloMin: Number(one[1]), soloMax: Number(one[1]), label: one[1] };
  return null;
}

function leveledMobs() {
  const out = [];
  const seen = new Set();
  for (const mob of Object.values(loadMobCache())) {
    if (!mob?.name || seen.has(mob.id)) continue;
    seen.add(mob.id);
    const level = parseLevel(mob.level);
    if (!level) continue;
    const ids = zoneIds(mob.zone);
    for (const zoneId of ids) {
      out.push({ name: mob.name, zoneId, level, key: norm(mob.name), zoneCount: ids.length });
    }
  }
  return out;
}

function strongMatch(poiName, mobName) {
  if (!poiName || !mobName || mobName.length < 6) return false;
  if (poiName === mobName) return true;
  const words = mobName.split(" ").filter((w) => w.length > 2);
  if (words.length < 2) return false;
  return poiName.includes(mobName);
}

function mentioned(poi, mobName) {
  const hay = norm(`${poi.name} ${poi.monsters || ""} ${poi.notes || ""}`);
  return hay.includes(mobName);
}

function dropNames(zoneId, mobNames) {
  const want = new Set(mobNames);
  const found = [];
  for (const item of loadWikiCache()) {
    if (found.length >= 4) break;
    for (const group of parseDropsFrom(item.dropsfrom)) {
      const zonesHere = zoneIds(group.zone?.title || "");
      if (!zonesHere.includes(zoneId)) continue;
      const fromListed = group.mobs.some((m) => want.has(norm(m.title || m.label || "")));
      if (!fromListed && want.size) continue;
      if (!found.includes(item.name)) found.push(item.name);
    }
  }
  return found;
}

/** Replace or append the Wiki level sentence. */
function setWikiLevelNote(notes, label) {
  const sentence = `Wiki level ${label}.`;
  const text = String(notes || "").trim();
  if (!text) return sentence;
  if (/Wiki level [^.]+\./.test(text)) {
    return text.replace(/Wiki level [^.]+\./g, sentence).replace(/\s+/g, " ").trim();
  }
  return `${text} ${sentence}`.replace(/\s+/g, " ").trim();
}

function pinLevelMatches(poi, level) {
  if (poi.soloMin == null) return false;
  const max = poi.soloMax != null ? poi.soloMax : poi.soloMin;
  return poi.soloMin === level.soloMin && max === level.soloMax;
}

function stripWikiLevelNote(notes) {
  return String(notes || "")
    .replace(/Wiki level [^.]+\./g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** A step bigger than this splits a camp into a different level band. */
const LEVEL_GAP = 4;

function mean(nums) {
  return nums.reduce((sum, n) => sum + n, 0) / nums.length;
}

/** Levels written on a camp's monster list. Unleveled names are skipped. */
function mobLevelEntries(monsters) {
  if (!monsters) return [];
  const out = [];
  for (const part of String(monsters).split(/,\s*/)) {
    const parsed = part.trim().match(/^(.*\S)\s+(\d+\s*[–-]\s*\d+|\d+\+?|~\d+)$/);
    if (!parsed) continue;
    const level = parseLevel(parsed[2]);
    if (!level) continue;
    out.push({ lo: level.soloMin, hi: level.soloMax, mid: (level.soloMin + level.soloMax) / 2 });
  }
  return out;
}

/** Consecutive mobs more than LEVEL_GAP apart are not the same spot. */
function levelClusters(entries) {
  if (!entries.length) return [];
  const sorted = [...entries].sort((a, b) => a.mid - b.mid);
  const groups = [];
  let cur = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].mid - cur[cur.length - 1].mid > LEVEL_GAP) {
      groups.push(cur);
      cur = [];
    }
    cur.push(sorted[i]);
  }
  groups.push(cur);
  return groups;
}

/**
 * Solo starts at the average of the main band. The band's floor is the group
 * range. A named far above the pack, or a stray mob far below it, is left out.
 */
function capabilityFromEntries(entries) {
  if (!entries.length) return null;
  const clusters = levelClusters(entries);
  const center = mean(entries.map((entry) => entry.mid));
  const kept = [...clusters].sort(
    (a, b) =>
      b.length - a.length ||
      Math.abs(mean(a.map((entry) => entry.mid)) - center) - Math.abs(mean(b.map((entry) => entry.mid)) - center)
  )[0];
  if (kept.length < 2) {
    return { soloMin: kept[0].lo, soloMax: kept[0].hi, groupMin: undefined, groupMax: undefined };
  }
  const soloMin = Math.max(1, Math.round(mean(kept.map((entry) => entry.mid))));
  const soloMax = Math.max(soloMin, Math.round(Math.max(...kept.map((entry) => entry.hi))));
  const groupMin = Math.round(Math.min(...kept.map((entry) => entry.lo)));
  const groupMax = soloMin - 1;
  if (groupMax < groupMin) {
    return { soloMin, soloMax, groupMin: undefined, groupMax: undefined };
  }
  return { soloMin, soloMax, groupMin, groupMax };
}

function spotCapability(monsters) {
  const entries = mobLevelEntries(monsters);
  if (entries.length < 2) return null;
  return capabilityFromEntries(entries);
}

function applySpotCapability(poi) {
  if (poi.kind !== "camp") return poi;
  const cap = spotCapability(poi.monsters);
  if (!cap) return poi;
  return {
    ...poi,
    soloMin: cap.soloMin,
    soloMax: cap.soloMax,
    groupMin: cap.groupMin,
    groupMax: cap.groupMax,
  };
}

/** Replace a listed mob's trailing level when that mob has a wiki level in this zone. */
function refreshMonsterLevels(monsters, zoneMobs) {
  if (!monsters || !zoneMobs?.length) return monsters;
  const parts = String(monsters).split(/,\s*/);
  const next = parts.map((part) => {
    const parsed = part.match(/^(.*\S)\s+(\d+\s*[–-]\s*\d+|\d+\+?|~\d+)$/);
    const name = (parsed ? parsed[1] : part).trim();
    const key = norm(name);
    if (!key) return part;
    const hits = zoneMobs.filter((mob) => mob.key === key);
    if (!hits.length) return part;
    hits.sort((a, b) => b.key.length - a.key.length);
    return `${name} ${hits[0].level.label}`;
  });
  return next.join(", ");
}

function withWikiLevels(pois, options = {}) {
  const mobs = options.mobs || leveledMobs();
  const zoneList = options.zones || zones;
  const log = typeof options.log === "function" ? options.log : () => {};

  const next = pois.map((poi) => {
    if (poi.kind !== "named" && poi.kind !== "camp") return poi;
    const zoneMobs = mobs.filter((m) => m.zoneId === poi.zoneId);
    const poiName = norm(poi.name);
    const hits = zoneMobs.filter((m) => strongMatch(poiName, m.key));
    hits.sort((a, b) => b.key.length - a.key.length);
    const hit = poi.kind === "named" ? hits[0] : null;
    const monsters = refreshMonsterLevels(poi.monsters, zoneMobs) || poi.monsters;

    if (!hit) {
      const listed = monsters === poi.monsters ? poi : { ...poi, monsters };
      return applySpotCapability(listed);
    }

    const same = pinLevelMatches(poi, hit.level);
    if (poi.soloMin != null && same && monsters === poi.monsters) return poi;

    const notes = stripWikiLevelNote(poi.notes);
    const listed = monsters || `${hit.name} ${hit.level.label}`;
    if (poi.soloMin == null) {
      const filled = notes.includes("Wiki level") ? notes : [notes, `Wiki level ${hit.level.label}.`].filter(Boolean).join(" ");
      return {
        ...poi,
        soloMin: hit.level.soloMin,
        soloMax: hit.level.soloMax,
        monsters: listed,
        notes: filled,
      };
    }

    return {
      ...poi,
      soloMin: hit.level.soloMin,
      soloMax: hit.level.soloMax,
      monsters: listed,
      notes,
    };
  });

  const summaries = [];
  for (const zone of zoneList) {
    const here = mobs.filter((m) => m.zoneId === zone.id && m.zoneCount < 3);
    const pins = next.filter((p) => p.zoneId === zone.id);
    const fresh = [];
    const seen = new Set();
    for (const mob of here) {
      if (seen.has(mob.key)) continue;
      if (pins.some((p) => mentioned(p, mob.key))) continue;
      seen.add(mob.key);
      fresh.push(mob);
    }
    if (!fresh.length) continue;
    fresh.sort((a, b) => a.level.soloMin - b.level.soloMin || a.name.localeCompare(b.name));
    log(`Unplaced in ${zone.name || zone.id}: ${fresh.map((mob) => mob.name).join(", ")}`);
    const bands = levelClusters(
      fresh.map((mob) => ({
        lo: mob.level.soloMin,
        hi: mob.level.soloMax,
        mid: (mob.level.soloMin + mob.level.soloMax) / 2,
        mob,
      }))
    );
    bands.forEach((band, index) => {
      const cap = capabilityFromEntries(band);
      const shown = [...band].sort((a, b) => a.lo - b.lo || a.mob.name.localeCompare(b.mob.name)).slice(0, 14);
      const more = band.length - shown.length;
      const drops = options.skipDrops ? [] : dropNames(zone.id, shown.map((entry) => entry.mob.key));
      const notes = [
        "Wiki levels for mobs this plate does not mark. No dot, because the client scenes do not give a spot.",
        "Solo is the average of this band. A mob far outside it is not part of the average.",
        more > 0 ? `${more} more leveled mobs are in this band.` : "",
        drops.length ? `Drops include ${drops.join(", ")}.` : "",
      ]
        .filter(Boolean)
        .join(" ");
      const soloLabel = cap.soloMax !== cap.soloMin ? `${cap.soloMin}–${cap.soloMax}` : String(cap.soloMin);
      summaries.push({
        id: index === 0 ? `wiki-lv-${zone.id}` : `wiki-lv-${zone.id}-${index}`,
        zoneId: zone.id,
        name: `Wiki hunting levels ${soloLabel}`,
        kind: "camp",
        soloMin: cap.soloMin,
        soloMax: cap.soloMax,
        groupMin: cap.groupMin,
        groupMax: cap.groupMax,
        monsters: shown.map((entry) => `${entry.mob.name} ${entry.mob.level.label}`).join(", "),
        notes,
      });
    });
  }
  return [...next, ...summaries];
}

module.exports = { withWikiLevels, setWikiLevelNote, parseLevel, strongMatch, norm, spotCapability };
