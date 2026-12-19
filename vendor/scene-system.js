// Scene System v1 (0.1.0-proposed). Generic drop-in world / entity-component brick.
// Machine Runtime 0.2 .runtime parse twin (compatible superset) plus tags, groups,
// parent/child, live components, indexed queries, and tick-boundary snapshots.
// Zero engines, zero npm runtime deps, no network. Deterministic: no Math.random, no fetch.
//
//   const scene = createScene(text, { math, fault, log: false });
//   loop.on("logic", () => scene.step());
//   for (const e of scene.all("model")) r.render({ model: assets.get(e.model.name), ... });
//
export const VERSION = "0.1.0-proposed";
export const NAME = "SceneSystem";

const RT_KEYS = { tick: 1, seed: 1, order: 1, freeze: 1, freezer: 1, pause: 1, death: 1, leak: 1, cue: 1, shake: 1, kind: 1, "max-events": 1, lootcause: 1 };
const KEYS = { tick: 1, seed: 1, order: 1, freeze: 1, freezer: 1, pause: 1, death: 1, leak: 1, cue: 1, shake: 1, kind: 1, "max-events": 1, lootcause: 1, tags: 1, group: 1 };
const COMPONENT_VALUE = { hit: 1, team: 1, brain: 1, brainteam: 1, loot: 1 };
const RESERVED = {
  id: 1, kind: 1, serial: 1, state: 1, eid: 1, gen: 1, slot: 1, born: 1, cause: 1, died: 1,
  parent: 1, children: 1, tags: 1, groups: 1, wx: 1, wy: 1, wz: 1, wrot: 1, _dirty: 1
};

function frac(t) {
  if (String(t).indexOf("/") >= 0) { const p = String(t).split("/"); return (+p[0]) / (+p[1] || 1); }
  return +t;
}

function faultsOf(f) {
  const s = {};
  if (!f) return s;
  if (Array.isArray(f)) for (let i = 0; i < f.length; i++) s[f[i]] = true;
  else s[f] = true;
  return s;
}

/** Parse a Runtime-compatible .runtime text. Existing files match Runtime 0.2 exactly. */
export function parse(text, opt) {
  opt = opt || {};
  const F = faultsOf(opt.fault);
  const drift = !!F.PB_PARSE_DRIFT;
  const useKeys = drift ? RT_KEYS : KEYS;
  const S = { tick: 1 / 60, seed: 1, order: [], freeze: [], freezer: [], pause: [], deaths: [], leak: [], lootcause: ["kill", "dot"], cues: [], shakes: [], kinds: {}, maxEvents: 10000, errors: [] };
  const later = [];
  String(text || "").split(/\n/).forEach(function (raw, li) {
    const line = raw.replace(/(^|\s)#(\s.*)?$/, "").trim();
    if (!line) return;
    const t = line.split(/\s+/), k = t[0], err = function (m) { S.errors.push("line " + (li + 1) + ": " + m); };
    if (!useKeys[k]) { err("unknown keyword " + k); return; }
    if (k === "tick") { S.tick = frac(t[1]); if (!(S.tick > 0)) { err("tick must be > 0"); S.tick = 1 / 60; } }
    else if (k === "seed") { S.seed = +t[1] || 0; if (!drift) S.seedSet = true; }
    else if (k === "order") { S.order = t.slice(1); S.orderLine = li + 1; }
    else if (k === "freeze" || k === "pause") { S[k] = t.slice(1); later.push([k, li]); }
    else if (k === "freezer") S.freezer = t.slice(1);
    else if (k === "leak") S.leak = t.slice(1);
    else if (k === "lootcause") S.lootcause = t.slice(1);
    else if (k === "max-events") S.maxEvents = Math.max(1, +t[1] | 0);
    else if (k === "death") {
      if (t.length < 4) { err("death needs EVENT IDFIELD CAUSE"); return; }
      const d = { event: t[1], field: t[2], cause: t[3], test: null };
      if (t[4] === "if") {
        const m = /^([A-Za-z_]+)(<=|<|>=|>|==)(-?[\d.]+)$/.exec(t[5] || "");
        if (!m) { err("death if needs FIELD<=N"); return; }
        d.test = { field: m[1], op: m[2], n: +m[3] };
      }
      S.deaths.push(d);
    } else if (k === "cue") { if (t.length !== 3) { err("cue needs EVENT CUENAME"); return; } S.cues.push({ event: t[1], name: t[2] }); }
    else if (k === "shake") { if (t.length !== 4) { err("shake needs EVENT AMP DUR"); return; } S.shakes.push({ event: t[1], amp: +t[2], dur: +t[3] }); }
    else if (k === "kind") {
      if (!t[1]) { err("kind needs a name"); return; }
      const c = {};
      for (let i = 2; i < t.length; i++) {
        const w = t[i];
        if (!/^[a-z][a-z0-9-]*$/.test(w)) { err("bad component " + w); return; }
        const v = t[i + 1];
        if (!drift && v != null && COMPONENT_VALUE[w]) { c[w] = v; i++; } else c[w] = true;
      }
      S.kinds[t[1]] = c;
    } else if (k === "tags") {
      const name = t[1];
      if (!name) { err("tags needs a kind"); return; }
      if (!S.tags) S.tags = {};
      S.tags[name] = t.slice(2);
    } else if (k === "group") {
      const name = t[1];
      if (!name) { err("group needs a name"); return; }
      if (!S.groups) S.groups = [];
      if (S.groups.indexOf(name) < 0) S.groups.push(name);
    }
  });
  if (!drift) {
    for (const pair of later) for (const p of S[pair[0]]) if (S.order.indexOf(p) < 0) S.errors.push("line " + (pair[1] + 1) + ": " + pair[0] + " phase " + p + " is not in order");
    if (!S.order.length) S.errors.push("order is required");
  }
  return S;
}

function hasComp(e, name) {
  return e[name] != null && e[name] !== false;
}

function packEid(slot, gen) {
  return ((slot + 1) * 0x10000) + (gen & 0xffff);
}
function unpackEid(eid) {
  const slot = Math.floor(eid / 0x10000) - 1;
  const gen = eid & 0xffff;
  return { slot: slot, gen: gen };
}

/**
 * Create a scene from a .runtime text or a parsed spec.
 * @param {string|object} text
 * @param {object} [opt]
 * @param {object} [opt.math] optional Math Library-like { composeTRS }
 * @param {function} [opt.clock]
 * @param {boolean} [opt.log]
 * @param {boolean} [opt.trace]
 * @param {string|string[]} [opt.fault]
 */
export function createScene(text, opt) {
  opt = opt || {};
  const F = faultsOf(opt.fault);
  const fault = function (n) { return !!F[n]; };
  const spec = typeof text === "string" ? parse(text, opt) : (text || parse("", opt));
  if (spec.errors && spec.errors.length) {
    const e = new Error("Scene: " + spec.errors[0]);
    e.errors = spec.errors;
    throw e;
  }
  const clock = typeof opt.clock === "function" ? opt.clock : null;
  const math = opt.math || null;
  const R = { spec: spec, tick: 0, dt: spec.tick, errors: [] };
  const systems = [];
  const services = {};
  const list = [];
  const byId = Object.create(null);
  const dying = [];
  const subs = Object.create(null);
  let queue = [], serial = 0, delivered = 0, paused = false;
  const trace = [], log = [], timing = {};
  const keepLog = opt.log !== false;
  let listVersion = 0;
  let iterating = 0;

  // --- indexes, tags, groups, slots ---
  const idx = new Map();
  const tagIdx = new Map();
  const groups = new Map();
  if (spec.groups) for (let i = 0; i < spec.groups.length; i++) groups.set(spec.groups[i], new Set());
  const slots = [];
  const freeSlots = [];

  function bump() { listVersion++; }

  function setIndex(e, name, on) {
    if (RESERVED[name]) return;
    let s = idx.get(name);
    if (on) {
      if (!s) { s = new Set(); idx.set(name, s); }
      s.add(e);
    } else if (s) s.delete(e);
  }

  function indexEntity(e) {
    for (const k in e) if (Object.prototype.hasOwnProperty.call(e, k) && !RESERVED[k] && hasComp(e, k)) setIndex(e, k, true);
  }

  function unindexEntity(e) {
    for (const s of idx.values()) s.delete(e);
    for (const s of tagIdx.values()) s.delete(e);
    for (const s of groups.values()) s.delete(e);
  }

  function tagAdd(e, t) {
    if (!e.tags) e.tags = [];
    if (e.tags.indexOf(t) >= 0) return;
    e.tags.push(t);
    let s = tagIdx.get(t);
    if (!s) { s = new Set(); tagIdx.set(t, s); }
    s.add(e);
  }
  function tagDel(e, t) {
    if (!e.tags) return;
    const i = e.tags.indexOf(t);
    if (i >= 0) e.tags.splice(i, 1);
    const s = tagIdx.get(t);
    if (s) s.delete(e);
  }

  function allocSlot() {
    if (freeSlots.length) return freeSlots.pop();
    const slot = slots.length;
    slots.push(null);
    return slot;
  }

  function present(e, has) {
    if (!e) return false;
    if (!fault("PB_ALL_DEAD") && e.state !== "alive") return false;
    if (fault("PB_ALL_DEAD") && e.state === "gone") return false;
    if (!has) return true;
    return hasComp(e, has);
  }

  function snapshotOf(arr, alreadyFresh) {
    if (fault("PB_ITER_THROW")) {
      const ver = listVersion;
      const wrap = alreadyFresh ? arr : arr.slice();
      wrap[Symbol.iterator] = function () {
        let i = 0;
        const self = this;
        return {
          next: function () {
            if (listVersion !== ver) throw new Error("Scene: collection mutated during iteration");
            if (i < self.length) return { value: self[i++], done: false };
            return { done: true };
          }
        };
      };
      return wrap;
    }
    return alreadyFresh ? arr : arr.slice();
  }

  function resolve(id) {
    if (id == null) return null;
    if (typeof id === "object") {
      if (id.id && byId[id.id] === id) return id;
      if (id.id) return byId[id.id] || null;
      if (typeof id.eid === "number") return resolve(id.eid);
      return null;
    }
    if (typeof id === "number") {
      const u = unpackEid(id);
      if (u.slot < 0 || u.slot >= slots.length) return null;
      const e = slots[u.slot];
      if (!e || e.gone || e.state === "gone" || e.gen !== u.gen) return null;
      return e;
    }
    return byId[id] || null;
  }

  // --- bus ---
  R.on = function (type, fn) { (subs[type] || (subs[type] = [])).push(fn); return R; };
  R.emit = function (type, ev) {
    ev = ev || {};
    // Always queue, even when log:false and nobody has subscribed yet (Runtime twin).
    // keepLog only controls whether drained events are copied into the log list.
    queue.push({ type: type, ev: ev });
    return R;
  };
  function drain() {
    let guard = 0;
    while (queue.length) {
      const q = queue; queue = [];
      for (let i = 0; i < q.length; i++) {
        if (!fault("PB_STORM_NONE") && delivered >= spec.maxEvents) {
          R.errors.push("tick " + R.tick + ": event storm, max-events " + spec.maxEvents + " reached; " + (q.length - i + queue.length) + " dropped");
          queue = [];
          return;
        }
        delivered++;
        const m = q[i];
        if (keepLog) log.push({ tick: R.tick, type: m.type, id: m.ev.id != null ? m.ev.id : (m.ev.target != null ? m.ev.target : null) });
        const a = subs[m.type] || [], b = subs["*"] || [];
        for (let j = 0; j < a.length; j++) a[j](m.ev, m.type, R);
        for (let j = 0; j < b.length; j++) b[j](m.ev, m.type, R);
      }
      if (++guard > 1e6) break;
    }
  }

  // --- systems & services ---
  R.add = function (name, sys) {
    if (!sys || spec.order.indexOf(sys.phase) < 0) throw new Error("Scene: line " + (spec.orderLine || 0) + ": system " + name + " phase " + (sys && sys.phase) + " is not in order (" + spec.order.join(" ") + ")");
    systems.push({ name: name, phase: sys.phase, sys: sys });
    if (typeof sys.init === "function") sys.init(R);
    return R;
  };
  R.system = function (name) { for (const s of systems) if (s.name === name) return s.sys; return null; };
  R.service = function (name, obj) { if (arguments.length > 1) { services[name] = obj; return R; } return services[name] || null; };

  function ancestorsHave(child, maybeParent) {
    let p = maybeParent;
    const seen = new Set();
    while (p) {
      if (p === child) return true;
      if (seen.has(p)) return true;
      seen.add(p);
      p = p.parent ? resolve(p.parent) : null;
    }
    return false;
  }

  function collectDescendants(e, out) {
    const ch = e.children;
    if (!ch || !ch.length) return;
    for (let i = 0; i < ch.length; i++) {
      const c = resolve(ch[i]);
      if (!c) continue;
      out.push(c);
      collectDescendants(c, out);
    }
  }

  function detachInternal(child, keepWorld) {
    if (!child || !child.parent) return;
    const p = resolve(child.parent);
    if (p && p.children) {
      const i = p.children.indexOf(child.id);
      if (i >= 0) p.children.splice(i, 1);
    }
    if (keepWorld) {
      const w = worldOf(child);
      child.x = w.x; child.y = w.y; if (w.z != null) child.z = w.z; child.rot = w.rot;
    }
    child.parent = null;
    child._dirty = true;
  }

  function attachInternal(child, parent) {
    if (!child || !parent || child === parent) return false;
    if (ancestorsHave(child, parent)) {
      if (!fault("PB_PARENT_CYCLE")) {
        R.errors.push("tick " + R.tick + ": attach cycle " + child.id + " -> " + parent.id);
        return false;
      }
    }
    if (child.parent) detachInternal(child, false);
    child.parent = parent.id;
    if (!parent.children) parent.children = [];
    insertChildId(parent.children, child);
    child._dirty = true;
    parent._dirty = true;
    return true;
  }

  // Keep children in serial order without sorting the whole list on every attach (N8).
  // Fast path: a new child whose serial is >= the last child's just appends.
  // Out-of-order (restore, detach/reattach, or attaching an older sibling): insert in place.
  function insertChildId(arr, child) {
    if (arr.indexOf(child.id) >= 0) return arr;
    const n = arr.length;
    if (n === 0) { arr.push(child.id); return arr; }
    const last = byId[arr[n - 1]];
    const lastSerial = last ? last.serial : 0;
    if (child.serial > lastSerial || (child.serial === lastSerial && child.id >= arr[n - 1])) {
      arr.push(child.id);
      return arr;
    }
    let i = 0;
    while (i < n) {
      const e = byId[arr[i]];
      const s = e ? e.serial : 0;
      if (child.serial < s || (child.serial === s && child.id < arr[i])) break;
      i++;
    }
    arr.splice(i, 0, child.id);
    return arr;
  }

  function sortChildIds(arr) {
    if (!arr || arr.length < 2) return arr;
    arr.sort(function (a, b) {
      const ea = byId[a], eb = byId[b];
      const sa = ea ? ea.serial : 0, sb = eb ? eb.serial : 0;
      if (sa !== sb) return sa - sb;
      return a < b ? -1 : a > b ? 1 : 0;
    });
    return arr;
  }
  function sortEntities(arr) {
    arr.sort(function (a, b) {
      const sa = a.serial || 0, sb = b.serial || 0;
      if (sa !== sb) return sa - sb;
      const ia = a.id || "", ib = b.id || "";
      return ia < ib ? -1 : ia > ib ? 1 : 0;
    });
    return arr;
  }
  function canonIds(arr) {
    return sortChildIds((arr || []).slice());
  }

  function worldOf(e) {
    if (!e) return { x: 0, y: 0, rot: 0 };
    if (fault("PB_WORLD_LOCAL") || !e.parent) {
      return { x: e.x || 0, y: e.y || 0, z: e.z, rot: e.rot || 0 };
    }
    // Always recompute from current locals. Entity x/y/rot are mutated in place,
    // so a cached wx from the last updateWorld() would go stale (B2).
    const chain = [];
    let cur = e, guard = 0;
    while (cur && guard++ < 1e5) {
      chain.push(cur);
      if (!cur.parent || fault("PB_WORLD_LOCAL")) break;
      const p = resolve(cur.parent);
      if (!p) break;
      cur = p;
    }
    // parent-first compose along the chain
    let x = 0, y = 0, z = 0, rot = 0, hasZ = false;
    for (let i = chain.length - 1; i >= 0; i--) {
      const n = chain[i];
      const lx = n.x || 0, ly = n.y || 0, lz = n.z, lr = n.rot || 0;
      if (math && math.composeTRS && (lz != null || n.quat)) {
        // 3D path left to the optional math hook at updateWorld; fall through 2D if not a matrix entity
      }
      const c = Math.cos(rot), s = Math.sin(rot);
      const nx = x + lx * c - ly * s;
      const ny = y + lx * s + ly * c;
      x = nx; y = ny; rot = rot + lr;
      if (lz != null) { z = z + lz; hasZ = true; }
    }
    return hasZ ? { x: x, y: y, z: z, rot: rot } : { x: x, y: y, rot: rot };
  }

  function worldOfUncached(e) {
    if (!e) return { x: 0, y: 0, rot: 0 };
    const chain = [];
    let cur = e, guard = 0;
    while (cur && guard++ < 1e5) {
      chain.push(cur);
      if (!cur.parent) break;
      // Naive plant: resolve the parent by scanning the live list (no byId).
      let next = null;
      for (let i = 0; i < list.length; i++) if (list[i].id === cur.parent) { next = list[i]; break; }
      cur = next;
    }
    let x = 0, y = 0, z = 0, rot = 0, hasZ = false;
    for (let i = chain.length - 1; i >= 0; i--) {
      const n = chain[i];
      const lx = n.x || 0, ly = n.y || 0, lz = n.z, lr = n.rot || 0;
      const c = Math.cos(rot), s = Math.sin(rot);
      const nx = x + lx * c - ly * s;
      const ny = y + lx * s + ly * c;
      x = nx; y = ny; rot = rot + lr;
      if (lz != null) { z = z + lz; hasZ = true; }
    }
    return hasZ ? { x: x, y: y, z: z, rot: rot } : { x: x, y: y, rot: rot };
  }

  const _wq = [];
  function updateWorld() {
    // Planted: a per-entity walk back to the root, ignoring parent world caches.
    // O(n * depth) allocations + trig; trips the C-PERF-TICK bar.
    if (fault("PB_WORLD_ROOTWALK")) {
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        if (e.state === "gone") continue;
        e.wx = e.wy = e.wrot = undefined;
        e._dirty = true;
      }
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        if (e.state === "gone") continue;
        const w = worldOfUncached(e);
        e.wx = w.x; e.wy = w.y; e.wz = w.z; e.wrot = w.rot;
        e._dirty = false;
      }
      return R;
    }
    _wq.length = 0;
    const n = list.length;
    for (let i = 0; i < n; i++) {
      const e = list[i];
      if (e.state === "gone") continue;
      if (!e.parent || !byId[e.parent]) _wq.push(e);
    }
    for (let qi = 0; qi < _wq.length; qi++) {
      const e = _wq[qi];
      const p = e.parent ? byId[e.parent] : null;
      if (!p || fault("PB_WORLD_LOCAL")) {
        e.wx = e.x || 0; e.wy = e.y || 0; e.wz = e.z; e.wrot = e.rot || 0;
      } else {
        const lx = e.x || 0, ly = e.y || 0;
        const pr = p.wrot || 0;
        if (pr === 0) {
          e.wx = (p.wx || 0) + lx;
          e.wy = (p.wy || 0) + ly;
          e.wrot = e.rot || 0;
        } else {
          const c = Math.cos(pr), s = Math.sin(pr);
          e.wx = (p.wx || 0) + lx * c - ly * s;
          e.wy = (p.wy || 0) + lx * s + ly * c;
          e.wrot = pr + (e.rot || 0);
        }
        if (p.wz != null || e.z != null) e.wz = (p.wz || 0) + (e.z || 0);
        if (math && typeof math.composeTRS === "function" && (e.quat || (e.z != null && p.wm))) {
          const local = e._m || (e._m = []);
          math.composeTRS([e.x || 0, e.y || 0, e.z || 0], e.quat, e.scale, local);
          if (p.wm && math.mul) {
            e.wm = e.wm || [];
            math.mul(p.wm, local, e.wm);
          }
        }
      }
      e._dirty = false;
      const ch = e.children;
      if (ch) for (let i = 0; i < ch.length; i++) {
        const c = byId[ch[i]];
        if (c && c.state !== "gone") _wq.push(c);
      }
    }
    return R;
  }

  // --- bodies ---
  R.spawn = function (kind, props) {
    const arche = spec.kinds[kind];
    if (!arche) {
      if (fault("PB_SPAWN_UNKNOWN")) {
        // fall through with an empty archetype
      } else {
        R.errors.push("tick " + R.tick + ": unknown kind " + kind);
        return null;
      }
    }
    serial++;
    let useSerial = serial;
    if (fault("PB_ID_REUSE")) {
      let n = 1;
      while (byId[kind + "#" + n]) n++;
      useSerial = n;
    }
    const e = Object.assign({ id: kind + "#" + useSerial, kind: kind, serial: useSerial, state: "alive", x: 0, y: 0, fx: 1, fy: 0, born: R.tick, rot: 0 }, arche || {}, props || {});
    e.id = kind + "#" + useSerial;
    e.kind = kind;
    e.serial = useSerial;
    e.state = "alive";
    const slot = allocSlot();
    const prev = slots[slot];
    const gen = prev && prev.gen ? (prev.gen + 1) & 0xffff || 1 : 1;
    e.slot = slot;
    e.gen = gen;
    e.eid = packEid(slot, gen);
    e.children = [];
    e.tags = [];
    e.groups = [];
    e.parent = null;
    slots[slot] = e;
    e._li = list.length;
    list.push(e);
    byId[e.id] = e;
    bump();
    indexEntity(e);
    const kindTags = spec.tags && spec.tags[kind];
    if (kindTags) for (let i = 0; i < kindTags.length; i++) tagAdd(e, kindTags[i]);
    if (props && Array.isArray(props.tags)) for (let i = 0; i < props.tags.length; i++) tagAdd(e, props.tags[i]);
    if (props && props.tag) tagAdd(e, props.tag);
    if (props && props.parent) {
      const p = resolve(props.parent);
      if (p) attachInternal(e, p);
    }
    if (props && props.group) groupAdd(e, props.group);
    if (props && Array.isArray(props.groups)) for (let i = 0; i < props.groups.length; i++) groupAdd(e, props.groups[i]);
    for (const s of systems) if (typeof s.sys.spawn === "function") s.sys.spawn(e, R);
    for (const s of systems) if (typeof s.sys.spawned === "function") s.sys.spawned(e, R);
    R.emit("spawn", { id: e.id, kind: kind, eid: e.eid });
    return e;
  };

  function despawnNow(e) {
    if (!e || e.state === "gone") return;
    for (const s of systems) if (typeof s.sys.despawn === "function") s.sys.despawn(e, R);
    // detach children links
    if (e.children && e.children.length) {
      const ch = e.children.slice();
      for (let i = 0; i < ch.length; i++) {
        const c = resolve(ch[i]);
        if (c) c.parent = null;
      }
    }
    detachInternal(e, false);
    if (!fault("PB_TAG_LEAK") && !fault("PB_GROUP_LEAK")) unindexEntity(e);
    else {
      // leak tags and/or groups as planted
      for (const s of idx.values()) s.delete(e);
      if (!fault("PB_TAG_LEAK")) for (const s of tagIdx.values()) s.delete(e);
      if (!fault("PB_GROUP_LEAK")) for (const s of groups.values()) s.delete(e);
    }
    e.state = "gone";
    delete byId[e.id];
    slots[e.slot] = { gen: e.gen, gone: true }; // keep gen so stale eid fails; slot reusable
    freeSlots.push(e.slot);
    const i = e._li;
    const last = list.pop();
    if (last && last !== e && i != null && i < list.length + 1) {
      list[i] = last;
      last._li = i;
    }
    e._li = -1;
    bump();
    R.emit("despawn", { id: e.id, kind: e.kind, eid: e.eid });
  }

  function killOne(id, cause, info, fromCascade) {
    const e = resolve(id);
    if (!e || e.state !== "alive") return false;
    e.state = "dying";
    e.cause = cause || "kill";
    e.died = R.tick;
    dying.push(e);
    bump();
    if (!fromCascade && !fault("PB_PARENT_NO_CASCADE") && e.children && e.children.length) {
      const desc = [];
      collectDescendants(e, desc);
      for (let i = 0; i < desc.length; i++) if (desc[i].state === "alive") killOne(desc[i], cause || "cascade", { by: e.id }, true);
    }
    for (const s of systems) if (typeof s.sys.death === "function") s.sys.death(e, R);
    R.emit("death", Object.assign({ id: e.id, kind: e.kind, cause: e.cause, x: e.x, y: e.y, eid: e.eid }, info || {}));
    if (fault("PB_KILL_IMMEDIATE")) despawnNow(e);
    return true;
  }

  R.kill = function (id, cause, info) { return killOne(id, cause, info, false); };

  R.get = function (id) { return resolve(id); };
  R.alive = function (id) { const e = resolve(id); return !!e && e.state === "alive"; };
  R.all = function (has) {
    const out = [];
    if (has && fault("PB_REMCOMP_STALE")) {
      const s = idx.get(has);
      if (s) for (const e of s) if (e.state === "alive" || fault("PB_ALL_DEAD")) out.push(e);
    } else if (has && !fault("PB_ALL_DEAD")) {
      const s = idx.get(has);
      if (s) for (const e of s) if (present(e, has)) out.push(e);
    } else {
      for (const e of list) if (present(e, has)) out.push(e);
    }
    return snapshotOf(sortEntities(out), true);
  };
  R.query = function (names) {
    const arr = Array.isArray(names) ? names : [names];
    if (!arr.length) return R.all();
    let smallest = null, sk = null;
    for (let i = 0; i < arr.length; i++) {
      const s = idx.get(arr[i]);
      const n = s ? s.size : 0;
      if (smallest == null || n < smallest) { smallest = n; sk = arr[i]; }
    }
    const out = [];
    const base = idx.get(sk);
    if (!base) return snapshotOf(out, true);
    for (const e of base) {
      if (!present(e, sk)) continue;
      let ok = true;
      for (let i = 0; i < arr.length; i++) if (arr[i] !== sk && !hasComp(e, arr[i])) { ok = false; break; }
      if (ok) out.push(e);
    }
    return snapshotOf(sortEntities(out), true);
  };
  R.count = function () { return list.length; };
  R.aliveCount = function () { let n = 0; for (const e of list) if (e.state === "alive") n++; return n; };

  R.addComp = function (id, name, value) {
    const e = resolve(id);
    if (!e || e.state === "gone") return false;
    if (RESERVED[name]) return false;
    const v = arguments.length > 2 ? value : true;
    e[name] = v;
    if (!fault("PB_ADDCOMP_MISS") && hasComp(e, name)) setIndex(e, name, true);
    bump();
    R.emit("comp.add", { id: e.id, name: name, value: v });
    return true;
  };
  R.removeComp = function (id, name) {
    const e = resolve(id);
    if (!e || e.state === "gone") return false;
    if (RESERVED[name]) return false;
    delete e[name];
    if (!fault("PB_REMCOMP_STALE")) setIndex(e, name, false);
    bump();
    R.emit("comp.remove", { id: e.id, name: name });
    return true;
  };

  function groupAdd(e, name) {
    let s = groups.get(name);
    if (!s) { s = new Set(); groups.set(name, s); }
    s.add(e);
    if (!e.groups) e.groups = [];
    if (e.groups.indexOf(name) < 0) e.groups.push(name);
  }
  function groupDel(e, name) {
    const s = groups.get(name);
    if (s) s.delete(e);
    if (e.groups) {
      const i = e.groups.indexOf(name);
      if (i >= 0) e.groups.splice(i, 1);
    }
  }

  R.tag = function (id, t) { const e = resolve(id); if (!e) return false; tagAdd(e, t); bump(); R.emit("tag", { id: e.id, tag: t }); return true; };
  R.untag = function (id, t) { const e = resolve(id); if (!e) return false; tagDel(e, t); bump(); return true; };
  R.tagged = function (t) {
    const out = [];
    const s = tagIdx.get(t);
    if (s) for (const e of s) if (e.state === "alive" || fault("PB_TAG_LEAK")) out.push(e);
    return snapshotOf(sortEntities(out), true);
  };
  R.groupAdd = function (name, id) { const e = resolve(id); if (!e) return false; groupAdd(e, name); bump(); return true; };
  R.groupRemove = function (name, id) { const e = resolve(id); if (!e) return false; groupDel(e, name); bump(); return true; };
  R.group = function (name) {
    const out = [];
    const s = groups.get(name);
    if (s) for (const e of s) if (e.state === "alive" || fault("PB_GROUP_LEAK")) out.push(e);
    return snapshotOf(sortEntities(out), true);
  };

  R.attach = function (child, parent) {
    const c = resolve(child), p = resolve(parent);
    if (!c || !p) return false;
    return attachInternal(c, p);
  };
  R.detach = function (child) {
    const c = resolve(child);
    if (!c) return false;
    detachInternal(c, true);
    return true;
  };
  R.children = function (id) {
    const e = resolve(id);
    if (!e || !e.children) return [];
    const out = [];
    for (let i = 0; i < e.children.length; i++) {
      const c = resolve(e.children[i]);
      if (c) out.push(c);
    }
    return sortEntities(out);
  };
  R.parentOf = function (id) { const e = resolve(id); return e && e.parent ? resolve(e.parent) : null; };
  R.world = function (id) { const e = typeof id === "object" && id && id.id ? id : resolve(id); return worldOf(e); };
  R.updateWorld = updateWorld;

  function reap() {
    if (!dying.length) return;
    const d = dying.splice(0);
    for (const e of d) {
      if (e.state === "gone") continue;
      despawnNow(e);
    }
    drain();
  }

  for (const d of spec.deaths) R.on(d.event, function (ev) {
    if (d.test) {
      const v = +ev[d.test.field];
      const n = d.test.n, op = d.test.op;
      if (!(op === "<=" ? v <= n : op === "<" ? v < n : op === ">=" ? v >= n : op === ">" ? v > n : v === n)) return;
    }
    R.kill(ev[d.field], d.cause, { by: d.event });
  });

  // Seeded stream (mulberry32). Same seed, same run. Twin of Runtime 0.2.
  let rs = (spec.seed >>> 0) || 1;
  R.rand = function () {
    if (fault("PB_SEED_DRIFT")) {
      rs = (rs * 1664525 + 1013904223) >>> 0;
      return rs / 4294967296;
    }
    rs = (rs + 0x6D2B79F5) >>> 0;
    let t = rs;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  R.seedFor = function (n) { return spec.seedSet ? spec.seed * 1000003 + n : n; };

  R.frozen = function () { for (const s of systems) if (spec.freezer.indexOf(s.name) >= 0 && typeof s.sys.frozen === "function" && s.sys.frozen()) return true; return false; };
  R.pause = function (on) { paused = on !== false; return R; };
  R.paused = function () { return paused; };

  R.step = function () {
    R.tick++;
    delivered = 0;
    const rec = { tick: R.tick, ran: [], frozen: false, paused: paused };
    drain();
    const fz = R.frozen(), pz = paused;
    rec.frozen = fz;
    rec.paused = pz;
    for (const ph of spec.order) {
      const frozenNow = fault("PB_FREEZE_LATE") ? R.frozen() : fz;
      const pausedNow = fault("PB_PAUSE_LATE") ? paused : pz;
      if (frozenNow && spec.freeze.indexOf(ph) >= 0) continue;
      if (pausedNow && spec.pause.indexOf(ph) >= 0) continue;
      rec.ran.push(ph);
      const t0 = clock ? clock() : 0;
      for (const s of systems) if (s.phase === ph && typeof s.sys.step === "function") {
        try { s.sys.step(spec.tick, R); } catch (err) { R.errors.push("tick " + R.tick + ": " + s.name + ": " + (err && err.message || err)); }
      }
      drain();
      if (clock) timing[ph] = (timing[ph] || 0) + (clock() - t0);
    }
    reap();
    if (opt.trace !== false) trace.push(rec);
    return R;
  };
  R.run = function (n) { for (let i = 0; i < n; i++) R.step(); return R; };
  R.trace = function () { return trace; };
  R.log = function () { return log; };
  R.timing = function () { return timing; };
  R.systems = function () { return systems.map(function (s) { return s.name + "@" + s.phase; }); };

  function clone(v) {
    if (v == null || typeof v !== "object") return v;
    if (Array.isArray(v)) return v.map(clone);
    if (v.buffer && v.BYTES_PER_ELEMENT) return Array.prototype.slice.call(v);
    const o = {};
    for (const k in v) if (Object.prototype.hasOwnProperty.call(v, k)) o[k] = clone(v[k]);
    return o;
  }

  function bagKey(a, b) { return a < b ? -1 : a > b ? 1 : 0; }
  function cloneBag(e) {
    const keys = [];
    for (const k in e) {
      if (!Object.prototype.hasOwnProperty.call(e, k)) continue;
      if (k === "children" || k === "parent" || k === "tags" || k === "groups") continue;
      if (k.charAt(0) === "_") continue;
      if (k === "wx" || k === "wy" || k === "wz" || k === "wrot" || k === "wm") continue;
      keys.push(k);
    }
    keys.sort(bagKey);
    const bag = {};
    for (let i = 0; i < keys.length; i++) bag[keys[i]] = clone(e[keys[i]]);
    return bag;
  }

  R.snapshot = function () {
    const live = [];
    for (const e of list) if (e.state !== "gone") live.push(e);
    sortEntities(live);
    const bodies = [];
    for (const e of live) {
      bodies.push({
        bag: cloneBag(e),
        parent: fault("PB_SNAPSHOT_TREE") ? null : (e.parent || null),
        tags: (e.tags || []).slice().sort(),
        groups: (e.groups || []).slice().sort(),
        children: canonIds(e.children || [])
      });
    }
    const gnames = [];
    for (const name of groups.keys()) gnames.push(name);
    gnames.sort();
    const slotMeta = [];
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      if (s && s.gone) slotMeta.push({ gen: s.gen, gone: true });
      else if (s) slotMeta.push({ gen: s.gen, gone: false });
      else slotMeta.push({ gen: 0, gone: true });
    }
    return {
      tick: R.tick,
      serial: serial,
      rs: fault("PB_SNAPSHOT_RNG") ? ((spec.seed >>> 0) || 1) : rs,
      paused: paused,
      queue: queue.map(function (m) { return { type: m.type, ev: clone(m.ev) }; }),
      bodies: bodies,
      groupNames: gnames,
      slotMeta: slotMeta,
      freeSlots: freeSlots.slice()
    };
  };

  R.restore = function (snap) {
    if (!snap) return R;
    // clear world but keep systems/services/subs (host code). Spawn hooks do not re-run (S-SNAP systems:0).
    for (const e of list.slice()) {
      e.state = "gone";
      delete byId[e.id];
    }
    list.length = 0;
    dying.length = 0;
    idx.clear();
    tagIdx.clear();
    for (const name of groups.keys()) groups.set(name, new Set());
    slots.length = 0;
    freeSlots.length = 0;
    queue = (snap.queue || []).map(function (m) { return { type: m.type, ev: clone(m.ev) }; });
    R.tick = snap.tick || 0;
    serial = snap.serial || 0;
    rs = snap.rs == null ? ((spec.seed >>> 0) || 1) : snap.rs;
    paused = !!snap.paused;
    const meta = snap.slotMeta || [];
    const maxSlot = meta.length;
    for (let i = 0; i < maxSlot; i++) {
      const m = meta[i] || { gen: 0, gone: true };
      slots.push(m.gone ? { gen: m.gen || 0, gone: true } : { gen: m.gen || 0, gone: true });
    }
    const spawned = [];
    const recs = (snap.bodies || []).slice().sort(function (a, b) {
      const sa = (a.bag && a.bag.serial) || 0, sb = (b.bag && b.bag.serial) || 0;
      return sa - sb;
    });
    for (const rec of recs) {
      const bag = rec.bag || rec;
      const e = Object.assign({}, bag);
      e.children = [];
      e.tags = [];
      e.groups = [];
      e.parent = null;
      const slot = (e.slot != null && e.slot >= 0) ? e.slot : slots.length;
      while (slots.length <= slot) slots.push({ gen: 0, gone: true });
      e.slot = slot;
      e.gen = e.gen || (meta[slot] && meta[slot].gen) || 1;
      e.eid = packEid(slot, e.gen);
      slots[slot] = e;
      list.push(e);
      e._li = list.length - 1;
      byId[e.id] = e;
      if (e.state === "dying") dying.push(e);
      spawned.push({ e: e, rec: rec });
    }
    if (Array.isArray(snap.freeSlots)) {
      for (let i = 0; i < snap.freeSlots.length; i++) freeSlots.push(snap.freeSlots[i]);
    } else {
      for (let i = 0; i < slots.length; i++) if (!slots[i] || slots[i].gone) freeSlots.push(i);
    }
    for (const item of spawned) {
      const e = item.e, rec = item.rec;
      indexEntity(e);
      const tags = rec.tags || [];
      for (let i = 0; i < tags.length; i++) tagAdd(e, tags[i]);
      const gs = rec.groups || [];
      for (let i = 0; i < gs.length; i++) groupAdd(e, gs[i]);
      if (!fault("PB_SNAPSHOT_TREE")) {
        e.parent = rec.parent || null;
        e.children = canonIds(rec.children || []);
      } else {
        e.parent = null;
        e.children = [];
      }
    }
    bump();
    return R;
  };

  // silence unused iterating flag in good path
  void iterating;
  return R;
}

export const create = createScene;
export default { parse: parse, createScene: createScene, create: create, VERSION: VERSION, NAME: NAME };
