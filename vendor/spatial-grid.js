/**
 * Spatial Hash Grid + Object Pool (spatial-grid v1.0, PROPOSED 2026-12-20).
 * Pure ESM, zero browser globals, zero external imports, 100% deterministic.
 * Built for Survivors-scale games: 250-1,000+ simultaneous enemies, projectiles and XP gems.
 *
 * - createSpatialGrid: uniform spatial hash with nested integer-keyed Maps (no string keys,
 *   no bit packing, so negative and very large cell coordinates never collide).
 *   Every item is registered in every cell its bounding box [x-r, x+r] x [y-r, y+r] touches.
 *   Query results are returned in insertion order.
 * - createPool: object pool with O(1) swap-pop release, double-release guard, cap, and
 *   release-safe backwards iteration over active items.
 */

export const NAME = "spatial-grid";
export const VERSION = "1.0.0-proposed";
export const STATUS = "PROPOSED";
export const DEFAULT_CELL_SIZE = 64;

function isFiniteNumber(v) {
  return typeof v === "number" && Number.isFinite(v);
}

function assertCoord(who, name, v) {
  if (!isFiniteNumber(v)) throw new RangeError(who + ": " + name + " must be a finite number, got " + String(v));
}

function assertRadius(who, r) {
  if (!isFiniteNumber(r) || r < 0) throw new RangeError(who + ": radius must be a finite number >= 0, got " + String(r));
}

function assertId(who, id) {
  if (id === undefined || id === null) throw new TypeError(who + ": id must not be null or undefined");
  if (typeof id === "number" && Number.isNaN(id)) throw new TypeError(who + ": id must not be NaN");
}

function cmpId(a, b) {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Uniform spatial hash grid.
 * @param {{cellSize?: number}} [options]
 */
export function createSpatialGrid(options = {}) {
  const opts = options == null ? {} : options;
  const cellSize = opts.cellSize === undefined ? DEFAULT_CELL_SIZE : opts.cellSize;
  if (!isFiniteNumber(cellSize) || cellSize <= 0) {
    throw new RangeError("createSpatialGrid: cellSize must be a finite number > 0, got " + String(cellSize));
  }

  /** @type {Map<any, any>} id -> record */
  const items = new Map();
  /** @type {Map<number, Map<number, any[]>>} cx -> cy -> records */
  const cells = new Map();
  let cellCount = 0;
  let nextOrder = 0;
  let stampCounter = 0;

  function cellX(x) { return Math.floor(x / cellSize); }
  function cellY(y) { return Math.floor(y / cellSize); }

  function getBucket(cx, cy, create) {
    let col = cells.get(cx);
    if (col === undefined) {
      if (!create) return undefined;
      col = new Map();
      cells.set(cx, col);
    }
    let bucket = col.get(cy);
    if (bucket === undefined && create) {
      bucket = [];
      col.set(cy, bucket);
      cellCount++;
    }
    return bucket;
  }

  function addToCells(rec) {
    rec.cx0 = cellX(rec.x - rec.radius);
    rec.cx1 = cellX(rec.x + rec.radius);
    rec.cy0 = cellY(rec.y - rec.radius);
    rec.cy1 = cellY(rec.y + rec.radius);
    for (let cx = rec.cx0; cx <= rec.cx1; cx++) {
      for (let cy = rec.cy0; cy <= rec.cy1; cy++) {
        const bucket = getBucket(cx, cy, true);
        bucket.push(rec);
      }
    }
  }

  function removeFromCells(rec) {
    for (let cx = rec.cx0; cx <= rec.cx1; cx++) {
      for (let cy = rec.cy0; cy <= rec.cy1; cy++) {
        const col = cells.get(cx);
        const bucket = col.get(cy);
        const idx = bucket.indexOf(rec);
        const last = bucket[bucket.length - 1];
        bucket.pop();
        if (idx < bucket.length) bucket[idx] = last;
        if (bucket.length === 0) {
          col.delete(cy);
          cellCount--;
          if (col.size === 0) cells.delete(cx);
        }
      }
    }
  }

  function place(who, id, x, y, radius, tag) {
    assertId(who, id);
    assertCoord(who, "x", x);
    assertCoord(who, "y", y);
    assertRadius(who, radius);
    let rec = items.get(id);
    if (rec === undefined) {
      rec = { id, x, y, radius, tag, order: nextOrder++, cx0: 0, cx1: 0, cy0: 0, cy1: 0, stamp: 0, pairStamp: 0 };
      items.set(id, rec);
    } else {
      removeFromCells(rec);
      rec.x = x; rec.y = y; rec.radius = radius; rec.tag = tag;
    }
    addToCells(rec);
    return rec;
  }

  function insert(id, x, y, radius = 0, tag = null) {
    return place("insert", id, x, y, radius, tag) !== undefined;
  }

  function update(id, x, y, radius = 0, tag = null) {
    return place("update", id, x, y, radius, tag) !== undefined;
  }

  function remove(id) {
    const rec = items.get(id);
    if (rec === undefined) return false;
    removeFromCells(rec);
    items.delete(id);
    return true;
  }

  function clear() {
    items.clear();
    cells.clear();
    cellCount = 0;
  }

  function has(id) { return items.has(id); }

  function get(id) {
    const rec = items.get(id);
    if (rec === undefined) return null;
    return { id: rec.id, x: rec.x, y: rec.y, radius: rec.radius, tag: rec.tag };
  }

  function makeMatcher(q) {
    const o = q == null ? {} : q;
    const hasTag = o.tag !== undefined;
    const tagList = o.tags === undefined || o.tags === null ? null : o.tags;
    const filter = typeof o.filter === "function" ? o.filter : null;
    if (!hasTag && tagList === null && filter === null) return null;
    return function (rec) {
      if (hasTag && rec.tag !== o.tag) return false;
      if (tagList !== null) {
        let found = false;
        for (let i = 0; i < tagList.length; i++) if (tagList[i] === rec.tag) { found = true; break; }
        if (!found) return false;
      }
      if (filter !== null && !filter(rec.id, rec)) return false;
      return true;
    };
  }

  function sortByOrder(arr) {
    arr.sort((a, b) => a.order - b.order);
    return arr;
  }

  // Collect records from cells [cx0..cx1] x [cy0..cy1] once each (stamp dedupe), filtered.
  const scratch = [];
  function collect(cx0, cx1, cy0, cy1, matcher, outRecs) {
    const stamp = ++stampCounter;
    for (let cx = cx0; cx <= cx1; cx++) {
      const col = cells.get(cx);
      if (col === undefined) continue;
      for (let cy = cy0; cy <= cy1; cy++) {
        const bucket = col.get(cy);
        if (bucket === undefined) continue;
        for (let i = 0; i < bucket.length; i++) {
          const rec = bucket[i];
          if (rec.stamp === stamp) continue;
          rec.stamp = stamp;
          if (matcher !== null && !matcher(rec)) continue;
          outRecs.push(rec);
        }
      }
    }
    return stamp;
  }

  function finishIds(recs, out) {
    sortByOrder(recs);
    out.length = 0;
    for (let i = 0; i < recs.length; i++) out.push(recs[i].id);
    return out;
  }

  function queryRadius(x, y, radius, q = {}) {
    assertCoord("queryRadius", "x", x);
    assertCoord("queryRadius", "y", y);
    assertRadius("queryRadius", radius);
    const out = q && Array.isArray(q.out) ? q.out : [];
    const recs = scratch; recs.length = 0;
    collect(cellX(x - radius), cellX(x + radius), cellY(y - radius), cellY(y + radius), makeMatcher(q), recs);
    let w = 0;
    for (let i = 0; i < recs.length; i++) {
      const rec = recs[i];
      const dx = rec.x - x;
      const dy = rec.y - y;
      const rr = radius + rec.radius;
      if (dx * dx + dy * dy <= rr * rr) recs[w++] = rec;
    }
    recs.length = w;
    const res = finishIds(recs, out);
    scratch.length = 0;
    return res;
  }

  function queryAABB(minX, minY, maxX, maxY, q = {}) {
    assertCoord("queryAABB", "minX", minX);
    assertCoord("queryAABB", "minY", minY);
    assertCoord("queryAABB", "maxX", maxX);
    assertCoord("queryAABB", "maxY", maxY);
    const out = q && Array.isArray(q.out) ? q.out : [];
    if (minX > maxX || minY > maxY) { out.length = 0; return out; }
    const recs = scratch; recs.length = 0;
    collect(cellX(minX), cellX(maxX), cellY(minY), cellY(maxY), makeMatcher(q), recs);
    let w = 0;
    for (let i = 0; i < recs.length; i++) {
      const rec = recs[i];
      const px = rec.x < minX ? minX : rec.x > maxX ? maxX : rec.x;
      const py = rec.y < minY ? minY : rec.y > maxY ? maxY : rec.y;
      const dx = rec.x - px;
      const dy = rec.y - py;
      if (dx * dx + dy * dy <= rec.radius * rec.radius) recs[w++] = rec;
    }
    recs.length = w;
    const res = finishIds(recs, out);
    scratch.length = 0;
    return res;
  }

  function queryNearest(x, y, maxRadius, q = {}) {
    assertCoord("queryNearest", "x", x);
    assertCoord("queryNearest", "y", y);
    assertRadius("queryNearest", maxRadius);
    const recs = scratch; recs.length = 0;
    collect(cellX(x - maxRadius), cellX(x + maxRadius), cellY(y - maxRadius), cellY(y + maxRadius), makeMatcher(q), recs);
    let best = null;
    let bestD = Infinity;
    const maxSq = maxRadius * maxRadius;
    for (let i = 0; i < recs.length; i++) {
      const rec = recs[i];
      const dx = rec.x - x;
      const dy = rec.y - y;
      const d = dx * dx + dy * dy;
      if (d > maxSq) continue;
      if (best === null || d < bestD || (d === bestD && rec.order < best.order)) {
        best = rec;
        bestD = d;
      }
    }
    scratch.length = 0;
    return best === null ? null : best.id;
  }

  function normalizePairOpts(q) {
    const o = q == null ? {} : q;
    return {
      tagA: o.tagA,
      tagB: o.tagB,
      hasA: o.tagA !== undefined,
      hasB: o.tagB !== undefined,
      exact: o.exact === undefined ? true : Boolean(o.exact),
      filter: typeof o.filter === "function" ? o.filter : null,
    };
  }

  function pairTagOk(po, a, b) {
    if (!po.hasA && !po.hasB) return true;
    if (po.hasA && !po.hasB) return a.tag === po.tagA || b.tag === po.tagA;
    if (!po.hasA && po.hasB) return a.tag === po.tagB || b.tag === po.tagB;
    return (a.tag === po.tagA && b.tag === po.tagB) || (a.tag === po.tagB && b.tag === po.tagA);
  }

  function circlesOverlap(a, b) {
    const dx = a.x - b.x;
    const dy = a.y - b.y;
    const rr = a.radius + b.radius;
    return dx * dx + dy * dy <= rr * rr;
  }

  // Gather each unordered pair of records sharing at least one cell exactly once.
  // Records are visited in insertion order; for record A only neighbors B inserted
  // after A are considered, and B is stamped so multi-cell overlaps count once.
  function gatherPairs(po, pairOut) {
    const ordered = Array.from(items.values());
    sortByOrder(ordered);
    for (let ai = 0; ai < ordered.length; ai++) {
      const a = ordered[ai];
      const stamp = ++stampCounter;
      for (let cx = a.cx0; cx <= a.cx1; cx++) {
        const col = cells.get(cx);
        if (col === undefined) continue;
        for (let cy = a.cy0; cy <= a.cy1; cy++) {
          const bucket = col.get(cy);
          if (bucket === undefined) continue;
          for (let bi = 0; bi < bucket.length; bi++) {
            const b = bucket[bi];
            if (b === a || b.order < a.order) continue;
            if (b.pairStamp === stamp) continue;
            b.pairStamp = stamp;
            if (!pairTagOk(po, a, b)) continue;
            if (po.exact && !circlesOverlap(a, b)) continue;
            if (po.filter !== null && !po.filter(a.id, b.id, a, b)) continue;
            pairOut.push(a, b);
          }
        }
      }
    }
  }

  function queryPairs(q = {}) {
    const po = normalizePairOpts(q);
    const out = q && Array.isArray(q.out) ? q.out : [];
    const flat = [];
    gatherPairs(po, flat);
    const pairs = [];
    for (let i = 0; i < flat.length; i += 2) pairs.push([flat[i], flat[i + 1]]);
    pairs.sort((p, r) => (p[0].order - r[0].order) || (p[1].order - r[1].order));
    out.length = 0;
    for (let i = 0; i < pairs.length; i++) out.push([pairs[i][0].id, pairs[i][1].id]);
    return out;
  }

  function forEachPair(cb, q = {}) {
    if (typeof cb !== "function") throw new TypeError("forEachPair: callback must be a function");
    const pairs = queryPairs(q);
    for (let i = 0; i < pairs.length; i++) cb(pairs[i][0], pairs[i][1]);
    return pairs.length;
  }

  function stats() {
    let maxPerCell = 0;
    for (const col of cells.values()) {
      for (const bucket of col.values()) if (bucket.length > maxPerCell) maxPerCell = bucket.length;
    }
    return { count: items.size, cellCount, cellSize, maxPerCell };
  }

  function ids() {
    const ordered = Array.from(items.values());
    sortByOrder(ordered);
    return ordered.map((r) => r.id);
  }

  return {
    cellSize,
    insert,
    update,
    remove,
    clear,
    has,
    get,
    ids,
    get size() { return items.size; },
    queryRadius,
    queryAABB,
    queryNearest,
    queryPairs,
    forEachPair,
    stats,
  };
}

/**
 * Object pool.
 * @param {(...args: any[]) => any} factory
 * @param {{initial?: number, max?: number, reset?: Function|null, onRelease?: Function|null}} [options]
 */
export function createPool(factory, options = {}) {
  if (typeof factory !== "function") throw new TypeError("createPool: factory must be a function");
  const o = options == null ? {} : options;
  const initial = o.initial === undefined ? 0 : o.initial;
  const max = o.max === undefined ? Infinity : o.max;
  const reset = o.reset === undefined || o.reset === null ? null : o.reset;
  const onRelease = o.onRelease === undefined || o.onRelease === null ? null : o.onRelease;
  if (!Number.isInteger(initial) || initial < 0) throw new RangeError("createPool: initial must be an integer >= 0");
  if (!(max === Infinity || (Number.isInteger(max) && max >= 0))) throw new RangeError("createPool: max must be an integer >= 0 or Infinity");
  if (reset !== null && typeof reset !== "function") throw new TypeError("createPool: reset must be a function");
  if (onRelease !== null && typeof onRelease !== "function") throw new TypeError("createPool: onRelease must be a function");

  const free = [];
  const activeList = [];
  /** obj -> index in activeList */
  const activeIndex = new Map();
  /** every object this pool created */
  const owned = new Set();
  let totalCreated = 0;
  let highWater = 0;
  let reuses = 0;

  function make() {
    const obj = factory(totalCreated);
    totalCreated++;
    owned.add(obj);
    return obj;
  }

  const warm = Math.min(initial, max);
  for (let i = 0; i < warm; i++) free.push(make());

  function acquire(...args) {
    let obj;
    if (free.length > 0) {
      obj = free.pop();
      reuses++;
    } else {
      if (totalCreated >= max) return null;
      obj = make();
    }
    activeIndex.set(obj, activeList.length);
    activeList.push(obj);
    if (activeList.length > highWater) highWater = activeList.length;
    if (reset !== null) reset(obj, ...args);
    return obj;
  }

  function release(obj) {
    const idx = activeIndex.get(obj);
    if (idx === undefined) return false;
    const last = activeList[activeList.length - 1];
    activeList.pop();
    if (idx < activeList.length) {
      activeList[idx] = last;
      activeIndex.set(last, idx);
    }
    activeIndex.delete(obj);
    if (onRelease !== null) onRelease(obj);
    free.push(obj);
    return true;
  }

  function releaseAll() {
    let n = 0;
    while (activeList.length > 0) {
      const obj = activeList[activeList.length - 1];
      if (release(obj)) n++;
    }
    return n;
  }

  function isActive(obj) { return activeIndex.has(obj); }
  function owns(obj) { return owned.has(obj); }

  // Iterate backwards so releasing the current item (swap-pop moves an already
  // visited later item into its slot) never skips or repeats an item.
  function forEachActive(cb) {
    if (typeof cb !== "function") throw new TypeError("forEachActive: callback must be a function");
    let visited = 0;
    for (let i = activeList.length - 1; i >= 0; i--) {
      if (i >= activeList.length) i = activeList.length - 1;
      if (i < 0) break;
      visited++;
      cb(activeList[i], i);
    }
    return visited;
  }

  function active() { return activeList.slice(); }

  function stats() {
    return { active: activeList.length, free: free.length, totalCreated, highWater, max, reuses };
  }

  return {
    acquire,
    release,
    releaseAll,
    forEachActive,
    active,
    isActive,
    owns,
    stats,
    get activeCount() { return activeList.length; },
    get freeCount() { return free.length; },
  };
}

export default {
  NAME,
  VERSION,
  STATUS,
  DEFAULT_CELL_SIZE,
  createSpatialGrid,
  createPool,
};
