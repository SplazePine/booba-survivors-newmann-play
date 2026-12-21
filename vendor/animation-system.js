// Animation System v1 — generic drop-in. 0.1.0-proposed.
// Sprite frame clips, tweens, and 2D bone chains that bend painted parts.
// Zero engines, zero npm runtime deps, no network I/O, no RNG in the core.
// Pose stack (Splaze t209u): keyframe/clip pose -> crossfade/blend -> IK/look-at
// override on selected bones -> tweens as additive offsets on named properties.

export const VERSION = "0.1.0-proposed";
export const NAME = "AnimationSystem";
export const STEP = 1 / 60;
export const EPS = 1e-9;

function F(opt, name) {
  const f = opt && opt.fault;
  if (!f) return false;
  if (typeof f === "string") return f === name;
  if (Array.isArray(f)) return f.includes(name);
  return !!f[name];
}

function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
function hypot2(x, y) { return Math.sqrt(x * x + y * y); }
function lerp(a, b, t) { return a + (b - a) * t; }
function deg(r) { return r * 180 / Math.PI; }
function rad(d) { return d * Math.PI / 180; }
export function wrapPi(a) {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a <= -Math.PI) a += 2 * Math.PI;
  return a;
}
export function lerpAngle(a, b, t) { return a + wrapPi(b - a) * t; }
const EASE_FNS = { linear: 1, quad: 1, cubic: 1, quart: 1, quint: 1, sine: 1, expo: 1, circ: 1, back: 1, elastic: 1, bounce: 1 };
export function validEase(name) {
  const n = normalizeEase(name);
  return n.fn === "linear" || !!EASE_FNS[n.fn];
}

const BACK_C = 1.70158;
const BACK_C2 = BACK_C * 1.525;

function bounceOut(t) {
  const n1 = 7.5625, d1 = 2.75;
  if (t < 1 / d1) return n1 * t * t;
  if (t < 2 / d1) { const x = t - 1.5 / d1; return n1 * x * x + 0.75; }
  if (t < 2.5 / d1) { const x = t - 2.25 / d1; return n1 * x * x + 0.9375; }
  const x = t - 2.625 / d1; return n1 * x * x + 0.984375;
}

export function normalizeEase(name) {
  if (name == null || name === "" || name === "linear") return { io: "in", fn: "linear" };
  let s = String(name).trim().replace(/^ease/i, "").replace(/[-_\s]+/g, "").toLowerCase();
  let io = "inOut";
  if (s.startsWith("inout")) { io = "inOut"; s = s.slice(5); }
  else if (s.startsWith("in")) { io = "in"; s = s.slice(2); }
  else if (s.startsWith("out")) { io = "out"; s = s.slice(3); }
  if (!s || s === "linear") return { io: "in", fn: "linear" };
  return { io, fn: s };
}

function applyEase(io, fn, t) {
  if (fn === "linear") return t;
  const inF = (x) => {
    if (fn === "quad") return x * x;
    if (fn === "cubic") return x * x * x;
    if (fn === "quart") return x * x * x * x;
    if (fn === "quint") return x * x * x * x * x;
    if (fn === "sine") return 1 - Math.cos((x * Math.PI) / 2);
    if (fn === "expo") return x === 0 ? 0 : Math.pow(2, 10 * x - 10);
    if (fn === "circ") return 1 - Math.sqrt(1 - x * x);
    if (fn === "back") return (BACK_C + 1) * x * x * x - BACK_C * x * x;
    if (fn === "elastic") {
      if (x === 0 || x === 1) return x;
      return -Math.pow(2, 10 * x - 10) * Math.sin((x * 10 - 10.75) * (2 * Math.PI / 3));
    }
    if (fn === "bounce") return 1 - bounceOut(1 - x);
    return x;
  };
  if (io === "in") return inF(t);
  if (io === "out") {
    if (fn === "bounce") return bounceOut(t);
    return 1 - inF(1 - t);
  }
  // inOut
  if (fn === "sine") return -(Math.cos(Math.PI * t) - 1) / 2;
  if (fn === "expo") {
    if (t === 0 || t === 1) return t;
    return t < 0.5 ? Math.pow(2, 20 * t - 10) / 2 : (2 - Math.pow(2, -20 * t + 10)) / 2;
  }
  if (fn === "back") {
    return t < 0.5
      ? (Math.pow(2 * t, 2) * ((BACK_C2 + 1) * 2 * t - BACK_C2)) / 2
      : (Math.pow(2 * t - 2, 2) * ((BACK_C2 + 1) * (t * 2 - 2) + BACK_C2) + 2) / 2;
  }
  if (fn === "elastic") {
    if (t === 0 || t === 1) return t;
    const c = (2 * Math.PI) / 4.5;
    return t < 0.5
      ? -(Math.pow(2, 20 * t - 10) * Math.sin((20 * t - 11.125) * c)) / 2
      : (Math.pow(2, -20 * t + 10) * Math.sin((20 * t - 11.125) * c)) / 2 + 1;
  }
  if (fn === "bounce") {
    return t < 0.5 ? (1 - bounceOut(1 - 2 * t)) / 2 : (1 + bounceOut(2 * t - 1)) / 2;
  }
  return t < 0.5 ? inF(2 * t) / 2 : 1 - inF(2 - 2 * t) / 2;
}

const _easeMemo = Object.create(null);
export function ease(name, t) {
  t = clamp(+t || 0, 0, 1);
  const key = name == null ? "linear" : String(name);
  let n = _easeMemo[key];
  if (!n) { n = _easeMemo[key] = normalizeEase(name); }
  return applyEase(n.io, n.fn, t);
}

export function clipTotal(durs) {
  let t = 0;
  for (let i = 0; i < durs.length; i++) t += durs[i];
  return t;
}

export function clipPos(time, total, mode, out) {
  const o = out || {};
  o.ended = false;
  o.cycle = 0;
  o.dir = 1;
  if (!(total > 0)) { o.pos = 0; return o; }
  if (mode === "once") {
    if (time >= total) { o.pos = total; o.ended = true; return o; }
    if (time <= 0) { o.pos = 0; return o; }
    o.pos = time; return o;
  }
  if (mode === "loop") {
    const cycle = Math.floor(time / total);
    let pos = time - cycle * total;
    if (pos < 0) pos += total;
    if (pos < 0) pos = 0;
    o.pos = pos; o.cycle = cycle; return o;
  }
  // pingpong
  const period = 2 * total;
  if (time < 0) {
    const cycle = Math.floor(time / period);
    let tau = time - cycle * period;
    if (tau < 0) tau += period;
    o.cycle = cycle;
    if (tau <= total) { o.pos = tau; o.dir = 1; return o; }
    o.pos = period - tau; o.dir = -1; return o;
  }
  const cycle = Math.floor(time / period);
  let tau = time - cycle * period;
  if (tau < 0) tau = 0;
  o.cycle = cycle;
  if (tau <= total) { o.pos = tau; o.dir = 1; return o; }
  o.pos = period - tau; o.dir = -1; return o;
}

export function frameAt(pos, durs, ended, dir, total) {
  const n = durs.length;
  if (n === 0) return 0;
  const T = total != null ? total : clipTotal(durs);
  if (ended || pos > T + EPS) return n - 1;
  if (pos <= EPS) return 0;
  let acc = 0;
  for (let i = 0; i < n; i++) {
    acc += durs[i];
    if (dir === -1) {
      // Backward: a boundary belongs to the lower frame (just entered).
      if (pos < acc - EPS || (Math.abs(pos - acc) <= EPS && i < n - 1)) return i;
    } else if (pos < acc - EPS) {
      return i;
    }
  }
  return n - 1;
}

/** Frame-entry times in (t0, t1], plus t=0 when t0 < 0 and t1 >= 0. */
export function frameEntries(t0, t1, durs, mode, fault) {
  const out = [];
  const n = durs.length;
  if (n === 0) return out;
  if (t1 < t0) {
    if (F({ fault }, "U_REV_NO_EVENTS")) { const sw = t0; t0 = t1; t1 = sw; }
    else return frameEntriesReverse(t0, t1, durs, mode);
  }
  const T = clipTotal(durs);
  if (!(T > 0)) return out;
  const bounds = [0];
  for (let i = 0; i < n; i++) bounds.push(bounds[i] + durs[i]);

  function push(t, frame) {
    if (t > t0 + EPS && t <= t1 + EPS) out.push({ t, frame });
    else if (t === 0 && t0 < 0 && t1 >= -EPS && frame === 0) out.push({ t: 0, frame: 0 });
  }

  if (mode === "once") {
    for (let i = 0; i < n; i++) push(bounds[i], i);
    return out;
  }

  if (mode === "loop") {
    const k0 = F({ fault }, "U_FWD_NEG_EVENTS") ? Math.max(0, Math.floor(t0 / T) - 1) : Math.floor(t0 / T) - 1;
    const k1 = Math.floor(t1 / T) + 1;
    for (let k = k0; k <= k1; k++) {
      for (let i = 0; i < n; i++) {
        // wrap onto frame 0 at k*T for k!==0 is an entry (including negative cycles after a reverse-then-forward)
        if (i === 0 && k === 0) push(0, 0);
        else if (i === 0 && k !== 0) {
          if (F({ fault }, "PB_EVENT_LOOP_WRAP")) {
            push(k * T, 0);
            push(k * T, 0); // fire twice
          } else push(k * T, 0);
        } else push(k * T + bounds[i], i);
      }
    }
    return out;
  }

  // pingpong
  const period = 2 * T;
  const c0 = F({ fault }, "U_FWD_NEG_EVENTS") ? Math.max(0, Math.floor(t0 / period) - 1) : Math.floor(t0 / period) - 1;
  const c1 = Math.floor(t1 / period) + 1;
  for (let c = c0; c <= c1; c++) {
    const base = c * period;
    for (let i = 0; i < n; i++) {
      // B7: frame 0 is already entered on the previous backward leg; do not re-fire at the bounce.
      // When t0 < 0, cycle 0's t=0 is the same bounce after the c=-1 backward half.
      const bounce0 = c !== 0 || t0 < -EPS;
      if (i === 0 && bounce0 && !F({ fault }, "U_B7_PINGPONG_REENTER") && !F({ fault }, "PB_EVENT_LOOP_WRAP")) continue;
      if (i === 0 && bounce0 && F({ fault }, "U_B7_PINGPONG_REENTER")) push(base, 0);
      else push(base + bounds[i], i);
    }
    if (F({ fault }, "PB_PINGPONG_EVENT")) push(base + T, n - 1);
    // backward: enter frame i when pos drops below bounds[i+1]
    for (let i = n - 2; i >= 0; i--) {
      const t = base + period - bounds[i + 1];
      push(t, i);
    }
  }
  return out;
}

/** Reverse (t1 < t0) entries: walk the showing frame in the travel direction.
 *  Crossing a loop period backward enters the last frame, not frame 0. */
function frameEntriesReverse(t0, t1, durs, mode) {
  const out = [];
  const n = durs.length;
  const T = clipTotal(durs);
  if (!(T > 0)) return out;
  const bounds = [0];
  for (let i = 0; i < n; i++) bounds.push(bounds[i] + durs[i]);
  function show(t) {
    const ph = clipPos(t, T, mode);
    return frameAt(ph.pos, durs, ph.ended, ph.dir);
  }
  const times = new Set();
  times.add(t0);
  times.add(t1);
  if (mode === "once") {
    for (let i = 0; i < n; i++) times.add(bounds[i]);
  } else if (mode === "loop") {
    const k0 = Math.floor(t1 / T) - 2;
    const k1 = Math.floor(t0 / T) + 2;
    for (let k = k0; k <= k1; k++) {
      for (let i = 0; i < n; i++) times.add(k * T + bounds[i]);
    }
  } else {
    const period = 2 * T;
    const c0 = Math.floor(t1 / period) - 2;
    const c1 = Math.floor(t0 / period) + 2;
    for (let c = c0; c <= c1; c++) {
      const base = c * period;
      for (let i = 0; i < n; i++) times.add(base + bounds[i]);
      for (let i = n - 2; i >= 0; i--) times.add(base + period - bounds[i + 1]);
    }
  }
  const sorted = Array.from(times).filter((t) => t === t).sort((a, b) => b - a);
  let prev = show(t0);
  // Just behind t0 going backward may already be a different frame (loop wrap).
  // Emit that wrap only at t=0 (the start emit was forward and only entered frame 0).
  // At later period boundaries the previous tick already included the wrap as t1;
  // still advance prev so the wrap is not detected again.
  const first = show(t0 - 1e-12);
  if (first !== prev) {
    if (t0 >= t1 - EPS && Math.abs(t0) <= EPS) out.push({ t: t0, frame: first });
    prev = first;
  }
  for (const t of sorted) {
    if (t > t0 - EPS) continue;
    if (t < t1 - EPS) continue;
    const fr = show(t - 1e-12);
    if (fr !== prev) {
      out.push({ t, frame: fr });
      prev = fr;
    }
  }
  return out;
}

const _ikOut = { midx: 0, midy: 0, endx: 0, endy: 0, dist: 0 };
export function twoBoneIK(ax, ay, L1, L2, tx, ty, polex, poley, out) {
  let dx = tx - ax, dy = ty - ay;
  let dist = hypot2(dx, dy);
  if (dist < 1e-8) { dx = 1; dy = 0; dist = 1e-8; }
  const dirx = dx / dist, diry = dy / dist;
  const minR = Math.abs(L1 - L2) + 1e-6;
  const L = L1 + L2;
  let soft = Math.max(dist, minR);
  const D = 0.999 * L, s = 0.05 * L, Ds = D - s;
  if (soft > Ds) soft = Ds + s * (1 - Math.exp(-(soft - Ds) / Math.max(s, 1e-12)));
  const a = (L1 * L1 - L2 * L2 + soft * soft) / (2 * soft);
  const h = Math.sqrt(Math.max(L1 * L1 - a * a, 0));
  const px = -diry, py = dirx;
  const mx1 = ax + dirx * a + px * h, my1 = ay + diry * a + py * h;
  const mx2 = ax + dirx * a - px * h, my2 = ay + diry * a - py * h;
  const d1 = (mx1 - polex) * (mx1 - polex) + (my1 - poley) * (my1 - poley);
  const d2 = (mx2 - polex) * (mx2 - polex) + (my2 - poley) * (my2 - poley);
  const slot = out || { midx: 0, midy: 0, endx: 0, endy: 0, dist: 0 };
  slot.midx = d1 <= d2 ? mx1 : mx2;
  slot.midy = d1 <= d2 ? my1 : my2;
  slot.endx = ax + dirx * soft;
  slot.endy = ay + diry * soft;
  slot.dist = soft;
  return slot;
}

function fnv1a(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}

function djb2(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(16);
}

function tokens(line) {
  const out = [];
  let i = 0, s = line;
  while (i < s.length) {
    while (i < s.length && (s[i] === " " || s[i] === "\t")) i++;
    if (i >= s.length) break;
    if (s[i] === "#") break;
    if (s[i] === "\"" || s[i] === "'") {
      const q = s[i++];
      let t = "";
      while (i < s.length && s[i] !== q) t += s[i++];
      if (i < s.length) i++;
      out.push(t);
    } else {
      let t = "";
      while (i < s.length && s[i] !== " " && s[i] !== "\t" && s[i] !== "#") t += s[i++];
      out.push(t);
    }
  }
  return out;
}

const TOP = {
  step: 1, clip: 1, frames: 1, dur: 1, event: 1, figure: 1, bone: 1,
  pose: 1, ik: 1, look: 1, attach: 1, tween: 1
};

export function parse(text, opt) {
  const spec = { step: STEP, clips: {}, figures: {}, tweens: [], errors: [] };
  const src = String(text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = src.split("\n");
  let clip = null, fig = null, pose = null;
  function err(m) { spec.errors.push(m); }
  function num(t, ctx) {
    const v = Number(t);
    if (!(v === v)) { err("bad number " + ctx + ": " + t); return 0; }
    return v;
  }
  function parseStep(t) {
    if (t.indexOf("/") >= 0) {
      const p = t.split("/");
      const a = Number(p[0]), b = Number(p[1]);
      if (b) return a / b;
    }
    return num(t, "step");
  }

  for (let li = 0; li < lines.length; li++) {
    const raw = lines[li];
    const t = tokens(raw);
    if (!t.length) continue;
    const k = t[0].toLowerCase();
    if (!TOP[k]) { err("unknown keyword: " + t[0]); continue; }
    if (k === "step") {
      if (t.length < 2) { err("step RATE"); continue; }
      const s = parseStep(t[1]);
      if (s > 0) spec.step = s;
      else err("step must be > 0");
    } else if (k === "clip") {
      if (t.length < 2) { err("clip NAME"); continue; }
      const name = t[1];
      const c = { name, sheet: "", frames: [], durs: [], fps: 0, mode: "loop", events: [] };
      for (let i = 2; i < t.length; i++) {
        const w = t[i].toLowerCase();
        if (w === "sheet" && t[i + 1]) { c.sheet = t[++i]; }
        else if (w === "fps" && t[i + 1]) { c.fps = num(t[++i], "fps"); }
        else if (w === "loop" || w === "once" || w === "pingpong") c.mode = w;
        else if (w === "speed" && t[i + 1]) { c.speed = num(t[++i], "speed"); }
        else err("clip " + name + ": bad token " + t[i]);
      }
      spec.clips[name] = c;
      clip = c; fig = null; pose = null;
    } else if (k === "frames") {
      if (!clip) { err("frames without clip"); continue; }
      for (let i = 1; i < t.length; i++) clip.frames.push(num(t[i], "frame") | 0);
    } else if (k === "dur") {
      if (!clip) { err("dur without clip"); continue; }
      for (let i = 1; i < t.length; i++) clip.durs.push(num(t[i], "dur"));
    } else if (k === "event") {
      if (!clip) { err("event without clip"); continue; }
      if (t.length < 3) { err("event FRAME NAME"); continue; }
      clip.events.push({ frame: num(t[1], "event") | 0, name: t[2] });
    } else if (k === "figure") {
      if (t.length < 2) { err("figure NAME"); continue; }
      const name = t[1];
      fig = { name, bones: [], poses: {}, iks: {}, looks: {}, attaches: [] };
      spec.figures[name] = fig;
      clip = null; pose = null;
    } else if (k === "bone") {
      if (!fig) { err("bone without figure"); continue; }
      if (t.length < 2) { err("bone NAME"); continue; }
      const b = { name: t[1], parent: "", x: 0, y: 0, angle: 0 };
      for (let i = 2; i < t.length; i++) {
        const w = t[i].toLowerCase();
        if (w === "parent" && t[i + 1]) b.parent = t[++i];
        else if (w === "x" && t[i + 1]) b.x = num(t[++i], "x");
        else if (w === "y" && t[i + 1]) b.y = num(t[++i], "y");
        else if (w === "angle" && t[i + 1]) {
          let v = num(t[++i], "angle");
          if (t[i + 1] && String(t[i + 1]).toLowerCase() === "deg") { v = rad(v); i++; }
          b.angle = v;
        } else if (w === "deg" && t[i + 1]) { b.angle = rad(num(t[++i], "deg")); }
        else err("bone " + b.name + ": bad token " + t[i]);
      }
      fig.bones.push(b);
    } else if (k === "pose") {
      if (!fig) { err("pose without figure"); continue; }
      if (t.length < 2) { err("pose NAME"); continue; }
      pose = {};
      fig.poses[t[1]] = pose;
    } else if (k === "ik") {
      if (!fig) { err("ik without figure"); continue; }
      if (t.length < 5) { err("ik NAME ROOT MID END"); continue; }
      const ik = { name: t[1], root: t[2], mid: t[3], end: t[4], polex: 0, poley: 1 };
      for (let i = 5; i < t.length; i++) {
        const w = t[i].toLowerCase();
        if (w === "pole" && t[i + 1] && t[i + 2]) { ik.polex = num(t[++i], "px"); ik.poley = num(t[++i], "py"); }
        else err("ik " + ik.name + ": bad token " + t[i]);
      }
      fig.iks[ik.name] = ik;
      pose = null;
    } else if (k === "look") {
      if (!fig) { err("look without figure"); continue; }
      if (t.length < 3) { err("look NAME BONE"); continue; }
      fig.looks[t[1]] = { name: t[1], bone: t[2] };
      pose = null;
    } else if (k === "attach") {
      if (!fig) { err("attach without figure"); continue; }
      if (t.length < 2) { err("attach BONE"); continue; }
      const a = { bone: t[1], sprite: "", px: 0, py: 0 };
      for (let i = 2; i < t.length; i++) {
        const w = t[i].toLowerCase();
        if (w === "sprite" && t[i + 1]) a.sprite = t[++i];
        else if ((w === "px" || w === "x") && t[i + 1]) a.px = num(t[++i], "px");
        else if ((w === "py" || w === "y") && t[i + 1]) a.py = num(t[++i], "py");
        else err("attach: bad token " + t[i]);
      }
      fig.attaches.push(a);
      pose = null;
    } else if (k === "tween") {
      if (t.length < 6) { err("tween NAME PROP FROM TO dur D"); continue; }
      const tw = { name: t[1], prop: t[2], from: num(t[3], "from"), to: num(t[4], "to"), dur: 1, ease: "linear", yoyo: false, repeat: 0, delay: 0 };
      for (let i = 5; i < t.length; i++) {
        const w = t[i].toLowerCase();
        if (w === "dur" && t[i + 1]) {
          tw.dur = num(t[++i], "dur");
          if (tw.dur < 0) err("tween " + tw.name + ": dur must be >= 0");
        }
        else if (w === "ease" && t[i + 1]) {
          tw.ease = t[++i];
          if (!validEase(tw.ease)) err("unknown ease " + tw.ease);
        }
        else if (w === "yoyo") tw.yoyo = true;
        else if (w === "repeat" && t[i + 1]) tw.repeat = num(t[++i], "repeat") | 0;
        else if (w === "delay" && t[i + 1]) tw.delay = num(t[++i], "delay");
        else err("tween " + tw.name + ": bad token " + t[i]);
      }
      spec.tweens.push(tw);
      clip = null; fig = null; pose = null;
    }

    // pose bone lines: "shoulder 0.3" or "shoulder angle 0.3" or "shoulder 20 deg"
    if (pose && k !== "pose" && fig && !TOP[k]) {
      // handled as unknown above
    }
    if (pose && k !== "pose" && fig && t[0] && !TOP[k]) {
      // unreachable due to unknown keyword
    }
  }

  // second pass: pose bone lines that used unknown keyword were errors.
  // Re-parse pose body lines: after a pose NAME, subsequent lines that are
  // BONE [angle] VALUE [deg] [x X] [y Y] until the next top-level keyword.
  clip = null; fig = null; pose = null;
  let poseName = null, figName = null;
  // Clear false "unknown keyword" for pose bone names and re-fill poses.
  const poseErrs = [];
  const kept = [];
  for (const e of spec.errors) {
    if (e.indexOf("unknown keyword:") === 0) poseErrs.push(e.slice("unknown keyword: ".length));
    else kept.push(e);
  }
  spec.errors = kept;
  const unknown = new Set(poseErrs);
  fig = null; pose = null;
  for (let li = 0; li < lines.length; li++) {
    const t = tokens(lines[li]);
    if (!t.length) continue;
    const k = t[0].toLowerCase();
    if (k === "figure" && t[1]) { fig = spec.figures[t[1]]; pose = null; poseName = null; continue; }
    if (k === "clip" || k === "tween" || k === "step") { fig = null; pose = null; continue; }
    if (k === "pose" && fig && t[1]) { pose = fig.poses[t[1]]; poseName = t[1]; continue; }
    if (k === "ik" || k === "look" || k === "attach" || k === "bone") { pose = null; continue; }
    if (pose && !TOP[k]) {
      const bname = t[0];
      const known = fig.bones.some((b) => b.name === bname);
      if (!known) {
        spec.errors.push("pose " + poseName + ": unknown bone " + bname);
        continue;
      }
      const slot = { angle: 0 };
      let i = 1;
      if (t[i] && t[i].toLowerCase() === "angle") i++;
      if (t[i] != null && t[i].toLowerCase() !== "x" && t[i].toLowerCase() !== "y") {
        let v = Number(t[i]);
        if (v === v) {
          i++;
          if (t[i] && String(t[i]).toLowerCase() === "deg") { v = rad(v); i++; }
          slot.angle = v;
        }
      }
      while (i < t.length) {
        const w = t[i].toLowerCase();
        if (w === "x" && t[i + 1]) { slot.x = Number(t[++i]); i++; }
        else if (w === "y" && t[i + 1]) { slot.y = Number(t[++i]); i++; }
        else { spec.errors.push("pose " + poseName + ": bad token " + t[i]); i++; }
      }
      pose[bname] = slot;
      unknown.delete(bname);
    }
  }
  for (const u of unknown) spec.errors.push("unknown keyword: " + u);

  for (const name of Object.keys(spec.clips)) {
    const c = spec.clips[name];
    if (!c.frames.length) spec.errors.push("clip " + name + ": no frames");
    if (!c.durs.length && c.fps > 0) {
      const d = 1 / c.fps;
      c.durs = c.frames.map(() => d);
    } else if (c.durs.length && c.durs.length < c.frames.length) {
      const last = c.durs[c.durs.length - 1] || (c.fps > 0 ? 1 / c.fps : 1 / 12);
      while (c.durs.length < c.frames.length) c.durs.push(last);
    } else if (!c.durs.length && c.frames.length) {
      const d = 1 / 12;
      c.durs = c.frames.map(() => d);
    }
    for (const ev of c.events) {
      if (ev.frame < 0 || ev.frame >= c.frames.length) spec.errors.push("clip " + name + ": event frame out of range");
    }
  }
  for (const fname of Object.keys(spec.figures)) {
    const fig = spec.figures[fname];
    const names = new Set(fig.bones.map((b) => b.name));
    for (const b of fig.bones) {
      if (b.parent && !names.has(b.parent)) spec.errors.push("bone " + b.name + ": unknown parent " + b.parent);
    }
    for (const ikn of Object.keys(fig.iks)) {
      const ik = fig.iks[ikn];
      for (const role of ["root", "mid", "end"]) {
        if (!names.has(ik[role])) spec.errors.push("ik " + ik.name + ": unknown bone " + ik[role]);
      }
    }
    for (const ln of Object.keys(fig.looks)) {
      const lk = fig.looks[ln];
      if (lk.bone && !names.has(lk.bone)) spec.errors.push("look " + lk.name + ": unknown bone " + lk.bone);
    }
    for (const a of fig.attaches) {
      if (a.bone && !names.has(a.bone)) spec.errors.push("attach: unknown bone " + a.bone);
    }
  }
  return spec;
}

function isAlive(scene, entity) {
  if (entity == null) return true;
  if (scene) {
    if (typeof scene.alive === "function") return !!scene.alive(entity);
    if (typeof scene.isAlive === "function") return !!scene.isAlive(entity);
    if (typeof scene.get === "function") {
      const e = scene.get(entity && (entity.id != null ? entity.id : entity));
      if (e == null) return false;
      if (e.state === "dead") return false;
    }
  }
  if (entity.alive === false || entity.dead === true || entity.removed === true) return false;
  if (entity.state === "dead") return false;
  return true;
}

function boneLen(b) { return hypot2(b.x, b.y) || 0; }

function angleOf(dx, dy) { return Math.atan2(dy, dx); }

export function createAnimation(text, opt) {
  if (text && typeof text === "object" && !Array.isArray(text) && opt == null) {
    opt = text;
    text = "";
  }
  opt = opt || {};
  const spec = parse(text || "", opt);
  const step = spec.step > 0 ? spec.step : STEP;
  const world = {
    math: opt.math || null,
    errors: spec.errors.slice(),
    stepSec: step,
    paused: false,
    acc: 0,
    tickCount: 0,
    clips: Object.create(null),
    figures: Object.create(null),
    players: [],
    tweens: [],
    groups: [],
    binds: [],
    channels: Object.create(null),
    _id: 1
  };

  function nextId() { return world._id++; }

  function fireLog(player, ev, t) {
    player.fired.push({ name: ev.name, frame: ev.frame, t });
    const hs = player._on[ev.name];
    if (hs) for (let i = 0; i < hs.length; i++) hs[i]({ name: ev.name, frame: ev.frame, t, player });
  }

  function emitEntries(player, t0, t1) {
    const c = player.def;
    if (!c.events || !c.events.length) return;
    let entries;
    if (F(opt, "PB_EVENT_LARGE_DT")) {
      const a = clipPos(t0 < 0 ? 0 : t0, clipTotal(c.durs), c.mode);
      const b = clipPos(t1, clipTotal(c.durs), c.mode);
      const fa = frameAt(a.pos, c.durs, a.ended, a.dir);
      const fb = frameAt(b.pos, c.durs, b.ended, b.dir);
      entries = [];
      if (t0 < 0 && t1 >= 0) entries.push({ t: 0, frame: 0 });
      if (fa !== fb) entries.push({ t: t1, frame: fb });
      // misses intermediates; may also skip wraps that land on the same frame index
    } else if (F(opt, "PB_SPEED_EVENTS")) {
      // scan unscaled time (ignore that player.time is already scaled)
      const uns0 = t0 / (player.speed || 1);
      const uns1 = t1 / (player.speed || 1);
      entries = frameEntries(uns0, uns1, c.durs, c.mode, opt.fault);
    } else {
      entries = frameEntries(t0, t1, c.durs, c.mode, opt.fault);
    }
    for (const e of entries) {
      const evs = c.evAt && c.evAt[e.frame];
      if (evs) { for (const ev of evs) fireLog(player, ev, e.t); }
      else {
        for (const ev of c.events) {
          if (ev.frame === e.frame) fireLog(player, ev, e.t);
        }
      }
    }
  }

  function makePlayer(def, opts) {
    opts = opts || {};
    const p = {
      id: nextId(),
      kind: "clip",
      def,
      name: def.name,
      time: 0,
      lastT: -1e-12,
      speed: opts.speed != null ? +opts.speed : (def.speed != null ? +def.speed : 1),
      playing: opts.autoplay !== false,
      done: false,
      fired: [],
      _on: Object.create(null),
      bound: null
    };
    p.on = function (name, fn) {
      (p._on[name] || (p._on[name] = [])).push(fn);
      return p;
    };
    p.play = function () { p.playing = true; p.done = false; return p; };
    p.stop = function () { p.playing = false; return p; };
    p.eval = function () {
      const T = def.total != null ? def.total : clipTotal(def.durs);
      const ph = clipPos(p.time, T, def.mode, p._ph || (p._ph = { pos: 0, dir: 1, cycle: 0, ended: false }));
      const fi = frameAt(ph.pos, def.durs, ph.ended, ph.dir, T);
      p.frameIndex = fi;
      p.cellIndex = def.frames[fi] != null ? def.frames[fi] : fi;
      p.dir = ph.dir;
      p.ended = !!ph.ended;
      if (p._cachedCell === p.cellIndex && p.cell) return p;
      p._cachedCell = p.cellIndex;
      if (opt.assets && typeof opt.assets.frame === "function" && def.sheet) {
        p.cell = opt.assets.frame(def.sheet, p.cellIndex);
      } else {
        p.cell = { sx: p.cellIndex, sy: 0, sw: 1, sh: 1, placeholder: !def.sheet };
      }
      return p;
    };
    p.snapshot = function () {
      return { time: p.time, lastT: p.lastT, speed: p.speed, playing: p.playing, done: p.done, firedN: p.fired.length };
    };
    p.restore = function (s) {
      p.time = s.time; p.lastT = s.lastT; p.speed = s.speed; p.playing = s.playing; p.done = s.done;
      p.eval();
    };
    if (p.playing) emitEntries(p, p.lastT, 0);
    p.lastT = 0;
    p.eval();
    world.players.push(p);
    return p;
  }

  function tickPlayer(p, dt) {
    if (!p.playing || p.done) { p.eval(); return; }
    if (p.bound && !F(opt, "PB_DEAD_BIND") && !isAlive(opt.scene, p.bound)) { p.eval(); return; }
    const prev = p.time;
    p.time += dt * (p.speed || 0);
    if (p.def.mode === "once") {
      const T = p.def.total != null ? p.def.total : clipTotal(p.def.durs);
      if (p.time >= T) {
          p.time = T;
        p.done = true;
        p.playing = false;
      }
    }
    emitEntries(p, p.lastT, p.time);
    p.lastT = p.time;
    p.eval();
  }

  function propKey(target, prop) {
    if (target && target._animKey) return target._animKey + ":" + prop;
    return (target && (target.id || target.name) || "anon") + ":" + prop;
  }

  function cancelProp(target, prop) {
    for (const tw of world.tweens) {
      if (!tw.alive) continue;
      if (tw.target === target && tw.prop === prop) tw.alive = false;
      if (tw.target && tw.target._bone && target && target._bone && tw.target.figure === target.figure && tw.target.bone === target.bone && tw.prop === prop) tw.alive = false;
    }
  }

  function readProp(target, prop) {
    if (target && target._bone) {
      const fig = target.figure;
      const key = target.bone + "." + prop;
      if (!F(opt, "U_B4_OFFSET_MINUS_FROM")) return (fig._tweenAdd && fig._tweenAdd[key]) || 0;
      const b = fig._bones[target.bone];
      if (!b) return 0;
      if (prop === "angle") return b.angle;
      if (prop === "x") return b.x;
      if (prop === "y") return b.y;
      return 0;
    }
    if (target && typeof target === "object") return +target[prop] || 0;
    return 0;
  }

  function writeProp(target, prop, v, additive) {
    if (target && target._bone) {
      const fig = target.figure;
      const key = target.bone + "." + prop;
      if (!fig._tweenAdd) fig._tweenAdd = Object.create(null);
      if (additive) fig._tweenAdd[key] = (fig._tweenAdd[key] || 0) + (v - (fig._tweenBase && fig._tweenBase[key] || 0));
      else fig._tweenAdd[key] = v;
      return;
    }
    if (target && typeof target === "object") target[prop] = v;
  }

  function makeTween(target, prop, from, to, opts) {
    opts = opts || {};
    const tw = {
      id: nextId(),
      kind: "tween",
      target,
      prop,
      from,
      to,
      dur: (opts.dur == null || opts.dur !== opts.dur) ? 1 : +opts.dur,
      ease: opts.ease || "linear",
      _ez: null,
      delay: opts.delay > 0 ? +opts.delay : 0,
      fromLocked: !!opts.fromLocked,
      _needFrom: !!opts._needFrom,
      _seqPaused: false,
      yoyo: !!opts.yoyo,
      repeat: opts.repeat == null ? 0 : +opts.repeat,
      elapsed: 0,
      goingBack: false,
      cycles: 0,
      alive: true,
      done: false,
      bound: null
    };
    tw._ez = normalizeEase(tw.ease);
    tw.value = function () { return tweenValue(tw); };
    tw.snapshot = function () {
      return {
        elapsed: tw.elapsed, goingBack: tw.goingBack, cycles: tw.cycles,
        alive: tw.alive, done: tw.done, from: tw.from, to: tw.to,
        dur: tw.dur, ease: tw.ease, delay: tw.delay, yoyo: tw.yoyo, repeat: tw.repeat, prop: tw.prop,
        fromLocked: tw.fromLocked, _seqPaused: tw._seqPaused,
        _needFrom: (!F(opt, "U_B5R_STALE_FROM") && tw._needFrom && tw.alive && !tw._seqPaused) ? false : tw._needFrom,
        _from0: (!F(opt, "U_B5R_STALE_FROM") && tw._needFrom && tw.alive && !tw._seqPaused) ? readProp(tw.target, tw.prop) : null
      };
    };
    tw.restore = function (s) {
      if (F(opt, "PB_SNAP_MID_TWEEN")) {
        tw.elapsed = 0; tw.goingBack = false; tw.cycles = 0;
        return;
      }
      tw.elapsed = s.elapsed; tw.goingBack = s.goingBack; tw.cycles = s.cycles;
      tw.alive = s.alive; tw.done = s.done; tw.from = s.from; tw.to = s.to;
      if (!F(opt, "U_B5R_STALE_FROM") && s._from0 != null) tw.from = s._from0;
      if (s.fromLocked != null) tw.fromLocked = s.fromLocked;
      if (s._seqPaused != null) tw._seqPaused = s._seqPaused;
      if (s._needFrom != null) tw._needFrom = s._needFrom;
    };
    world.tweens.push(tw);
    return tw;
  }

  function startTween(target, props, opts) {
    opts = opts || {};
    if (opts.dur != null && +opts.dur < 0) {
      world.errors.push("tween dur must be >= 0");
      return { id: -1, kind: "tween", alive: false, done: true, _rejected: true, target, prop: Object.keys(props)[0], from: 0, to: 0, dur: 0, elapsed: 0, snapshot() { return {}; }, restore() {}, value() { return 0; } };
    }
    const handles = [];
    for (const prop of Object.keys(props)) {
      if (!F(opt, "PB_REPLACE_TWEEN")) cancelProp(target, prop);
      const to = +props[prop];
      const locked = !!(opts.from && prop in opts.from);
      const from = locked ? +opts.from[prop] : readProp(target, prop);
      handles.push(makeTween(target, prop, from, to, Object.assign({}, opts, { fromLocked: locked, _needFrom: !locked })));
    }
    return handles.length === 1 ? handles[0] : handles;
  }

  function tweenValue(tw) {
    const plays = tw.repeat < 0 ? Infinity : (tw.repeat + 1);
    const active = tw.elapsed - tw.delay;
    if (active <= 0) { tw.goingBack = false; tw.cycles = 0; return tw.from; }
    const total = plays === Infinity ? Infinity : plays * tw.dur;
    if (plays !== Infinity && active + EPS >= total) {
      const endAtTo = !tw.yoyo || (plays % 2 === 1);
      tw.goingBack = !!(tw.yoyo && plays % 2 === 1);
      tw.cycles = plays;
      tw.done = true;
      tw.alive = false;
      return endAtTo ? tw.to : tw.from;
    }
    if (tw.dur === 0) {
      tw.done = true;
      tw.alive = false;
      tw.cycles = plays === Infinity ? 0 : plays;
      return tw.to;
    }
    const run = Math.floor((active + EPS) / tw.dur);
    let local = active - run * tw.dur;
    if (local < 0) local = 0;
    let u = tw.dur > 0 ? clamp(local / tw.dur, 0, 1) : 1;
    tw.goingBack = !!(tw.yoyo && (run % 2 === 1));
    tw.cycles = run;
    if (tw.goingBack) u = 1 - u;
    const ez = tw._ez || (_easeMemo[tw.ease] || (tw._ez = normalizeEase(tw.ease)));
    return lerp(tw.from, tw.to, applyEase(ez.io, ez.fn, u));
  }

  function tickTween(tw, dt) {
    if (!tw.alive || tw.done) return;
    if (tw.bound && !F(opt, "PB_DEAD_BIND") && !isAlive(opt.scene, tw.bound)) return;
    if (tw._needFrom && !F(opt, "U_B5_SEQ_FROM_AT_CREATE")) {
      tw.from = readProp(tw.target, tw.prop);
      tw._needFrom = false;
    }
    tw.elapsed += dt;
    writeTween(tw, tweenValue(tw));
  }

  function writeTween(tw, v) {
    if (tw.target && tw.target._bone) {
      const fig = tw.target.figure;
      if (!fig._tweenAdd) fig._tweenAdd = Object.create(null);
      const key = tw.target.bone + "." + tw.prop;
      if (F(opt, "PB_TWEEN_VS_POSE")) {
        fig._tweenReplace = fig._tweenReplace || Object.create(null);
        fig._tweenReplace[key] = v;
        fig._hasTween = true;
      } else {
        fig._tweenAdd[key] = F(opt, "U_B4_OFFSET_MINUS_FROM") ? (v - tw.from) : v;
        fig._hasTween = true;
      }
      return;
    }
    if (tw.target && typeof tw.target === "object") tw.target[tw.prop] = v;
  }

  // The additive rule: a bone tween from A to B adds (currentTweenValue - from) so at start it's 0
  // and at end it's (B-A), stacked on the posed angle. If from was the rest/current at start, this is
  // an offset animation. Good.

  function makeGroup(kind, items) {
    const g = { id: nextId(), kind, items, index: 0, alive: true, done: false, started: false };
    if (kind === "sequence") {
      if (!F(opt, "U_B5_SEQ_FROM_AT_CREATE")) {
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          if (!it || (it._rejected && !F(opt, "U_SEQ_REJECT_STALL"))) continue;
          it.alive = i === 0;
          it.done = false;
          it.elapsed = 0;
          it.goingBack = false;
          it.cycles = 0;
          it._seqPaused = i > 0;
          if (i > 0 && !it.fromLocked) it._needFrom = true;
        }
      } else {
        for (let i = 1; i < items.length; i++) {
          const it = items[i];
          if (it && !(it._rejected && !F(opt, "U_SEQ_REJECT_STALL"))) { it.alive = false; it._seqPaused = true; it.elapsed = 0; }
        }
      }
      g.started = true;
    }
    world.groups.push(g);
    return g;
  }

  function tickGroup(g, dt) {
    if (!g.alive || g.done) return;
    if (g.kind === "parallel") {
      if (!g.started) { g.started = true; }
      let allDone = true;
      for (const it of g.items) {
        if (it && it.alive && !it.done) allDone = false;
      }
      if (allDone) { g.done = true; g.alive = false; }
    } else if (g.kind === "sequence") {
      if (!g.started) {
        g.started = true;
        if (!F(opt, "U_B5_SEQ_FROM_AT_CREATE")) {
          // Creating later tweens may have cancelled earlier ones; revive and pause later items.
          for (let i = 0; i < g.items.length; i++) {
            const it = g.items[i];
            if (!it || (it._rejected && !F(opt, "U_SEQ_REJECT_STALL"))) continue;
            it.alive = i === 0;
            it.done = false;
            it.elapsed = 0;
            it.goingBack = false;
            it.cycles = 0;
            it._seqPaused = i > 0;
            if (i > 0 && !it.fromLocked) it._needFrom = true;
          }
        } else {
          for (let i = 1; i < g.items.length; i++) {
            if (g.items[i] && !(g.items[i]._rejected && !F(opt, "U_SEQ_REJECT_STALL"))) { g.items[i]._seqHold = true; g.items[i].alive = false; g.items[i]._seqPaused = true; }
          }
        }
      }
      while (g.index < g.items.length) {
        const it = g.items[g.index];
        if (!it || (it._rejected && !F(opt, "U_SEQ_REJECT_STALL"))) { g.index++; continue; }
        if (it._seqPaused) {
          it._seqPaused = false;
          it.alive = true;
          it.done = false;
          it.elapsed = 0;
          if (!it.fromLocked && !F(opt, "U_B5_SEQ_FROM_AT_CREATE")) it._needFrom = true;
        }
        if (!it.done && it.alive) break;
        g.index++;
      }
      if (g.index >= g.items.length) { g.done = true; g.alive = false; }
    }
  }

  function makeFigure(def) {
    const fig = {
      id: nextId(),
      kind: "figure",
      name: def.name,
      x: 0, y: 0, angle: 0,
      def,
      poseName: "",
      blend: null,
      ikOn: Object.create(null),
      lookOn: Object.create(null),
      _bones: Object.create(null),
      _order: [],
      _tweenAdd: Object.create(null),
      _tweenReplace: Object.create(null),
      bound: null,
      world: Object.create(null)
    };
    fig._loc = Object.create(null);
    fig._ikOut = { midx: 0, midy: 0, endx: 0, endy: 0, dist: 0 };
    fig._fromB = Object.create(null);
    fig._toB = Object.create(null);
    for (const b of def.bones) {
      fig._bones[b.name] = { name: b.name, parent: b.parent || "", x: b.x, y: b.y, angle: b.angle, restX: b.x, restY: b.y, restAngle: b.angle };
      fig._loc[b.name] = { x: b.x, y: b.y, angle: b.angle };
      fig._fromB[b.name] = { x: b.x, y: b.y, angle: b.angle };
      fig._toB[b.name] = { x: b.x, y: b.y, angle: b.angle };
      fig._order.push(b.name);
    }
    // parent-first order
    const seen = new Set();
    const order = [];
    function walk(n) {
      if (seen.has(n)) return;
      const b = fig._bones[n];
      if (!b) return;
      if (b.parent) walk(b.parent);
      seen.add(n);
      order.push(n);
    }
    for (const n of fig._order) walk(n);
    fig._order = order;
    fig._poseArr = Object.create(null);
    for (const pn in (def.poses || {})) {
      const src = def.poses[pn], arr = [];
      for (let i = 0; i < order.length; i++) arr[i] = src[order[i]] || null;
      fig._poseArr[pn] = arr;
    }

    fig.pose = function (name) { fig.poseName = name; fig.blend = null; return fig; };
    fig.crossfade = function (name, dur) {
      if (dur != null && +dur < 0) {
        world.errors.push("crossfade dur must be >= 0");
        return fig;
      }
      const from = captureLocals(fig);
      const d = (dur == null || dur !== dur) ? 0.2 : +dur;
      fig.blend = { from, to: name, dur: d, t: 0, w: 0 };
      fig.poseName = name;
      return fig;
    };
    fig.blendTo = fig.crossfade;
    fig.setBlend = function (a, b, w) {
      fig.blend = { fromPose: a, to: b, dur: 0, t: 0, w: clamp(w, 0, 1), fixed: true };
      return fig;
    };
    fig.ik = function (name, target) {
      fig.ikOn[name] = target ? { x: target.x, y: target.y } : null;
      return fig;
    };
    fig.look = function (name, target) {
      fig.lookOn[name] = target ? { x: target.x, y: target.y } : null;
      return fig;
    };
    fig.bone = function (name) {
      const w = fig.world[name] || { x: 0, y: 0, angle: 0 };
      return w;
    };
    fig.attachWorld = function () {
      const out = [];
      for (const a of def.attaches) {
        const w = fig.world[a.bone];
        if (!w) continue;
        const ca = Math.cos(w.angle), sa = Math.sin(w.angle);
        out.push({
          bone: a.bone, sprite: a.sprite,
          x: w.x + a.px * ca - a.py * sa,
          y: w.y + a.px * sa + a.py * ca,
          angle: w.angle
        });
      }
      return out;
    };
    fig.tween = function (bone, props, opts) {
      return startTween({ _bone: true, figure: fig, bone }, props, opts);
    };
    fig.snapshot = function () {
      const bones = {};
      for (const n of fig._order) {
        const b = fig._bones[n];
        bones[n] = { x: b.x, y: b.y, angle: b.angle };
      }
      let blend = null;
      if (fig.blend) {
        if (F(opt, "PB_SNAP_MID_BLEND")) blend = { to: fig.blend.to, w: 1, t: fig.blend.dur, dur: fig.blend.dur };
        else {
          blend = {
            to: fig.blend.to, dur: fig.blend.dur, t: fig.blend.t, w: fig.blend.w,
            fixed: !!fig.blend.fixed, fromPose: fig.blend.fromPose || null,
            from: fig.blend.from ? JSON.parse(JSON.stringify(fig.blend.from)) : null
          };
        }
      }
      return {
        x: fig.x, y: fig.y, angle: fig.angle, poseName: fig.poseName, blend,
        ikOn: JSON.parse(JSON.stringify(fig.ikOn)),
        lookOn: JSON.parse(JSON.stringify(fig.lookOn)),
        tweenAdd: { ...fig._tweenAdd }
      };
    };
    fig.restore = function (s) {
      fig.x = s.x; fig.y = s.y; fig.angle = s.angle; fig.poseName = s.poseName;
      fig.ikOn = s.ikOn ? JSON.parse(JSON.stringify(s.ikOn)) : Object.create(null);
      fig.lookOn = s.lookOn ? JSON.parse(JSON.stringify(s.lookOn)) : Object.create(null);
      fig._tweenAdd = Object.assign(Object.create(null), s.tweenAdd || {});
      if (!F(opt, "U_FRESH_RESTORE_NO_TWEEN")) {
        fig._hasTween = false;
        for (const k in fig._tweenAdd) { fig._hasTween = true; break; }
      }
      if (!s.blend) fig.blend = null;
      else fig.blend = {
        to: s.blend.to, dur: s.blend.dur, t: s.blend.t, w: s.blend.w,
        fixed: s.blend.fixed, fromPose: s.blend.fromPose,
        from: s.blend.from ? JSON.parse(JSON.stringify(s.blend.from)) : null
      };
    };

    world.figures[def.name] = fig;
    world._figList = null;
    return fig;
  }

  function captureLocals(fig) {
    const o = Object.create(null);
    const add = fig._tweenAdd, rep = fig._tweenReplace;
    const includeTween = F(opt, "U_B3_CAPTURE_TWEEN");
    for (const n of fig._order) {
      const b = fig._bones[n];
      let x = b.x, y = b.y, angle = b.angle;
      if (!includeTween && add) {
        const ka = n + ".angle", kx = n + ".x", ky = n + ".y";
        if (ka in add) angle -= add[ka];
        if (kx in add) x -= add[kx];
        if (ky in add) y -= add[ky];
      }
      o[n] = { x, y, angle };
    }
    return o;
  }

  function fillPose(fig, poseName, o) {
    const order = fig._order;
    for (let i = 0; i < order.length; i++) {
      const n = order[i], b = fig._bones[n], sl = o[n];
      sl.x = b.restX; sl.y = b.restY; sl.angle = b.restAngle;
    }
    const arr = poseName && fig._poseArr[poseName];
    if (arr) {
      for (let i = 0; i < order.length; i++) {
        const s = arr[i];
        if (!s) continue;
        const sl = o[order[i]];
        if (s.angle != null) sl.angle = s.angle;
        if (s.x != null) sl.x = s.x;
        if (s.y != null) sl.y = s.y;
      }
    }
    return o;
  }
  function poseLocals(fig, poseName) { return fillPose(fig, poseName, fig._loc); }

  function fk(fig, locals) {
    const W = fig.world;
    for (const n of fig._order) {
      const b = fig._bones[n];
      const loc = locals[n];
      const px = loc.x, py = loc.y, pa = loc.angle;
      let slot = W[n];
      if (!slot) { slot = W[n] = { x: 0, y: 0, angle: 0 }; }
      if (!b.parent || !W[b.parent]) {
        const ca = Math.cos(fig.angle), sa = Math.sin(fig.angle);
        slot.x = fig.x + px * ca - py * sa;
        slot.y = fig.y + px * sa + py * ca;
        slot.angle = fig.angle + pa;
      } else {
        const P = W[b.parent];
        const ca = Math.cos(P.angle), sa = Math.sin(P.angle);
        slot.x = P.x + px * ca - py * sa;
        slot.y = P.y + px * sa + py * ca;
        slot.angle = P.angle + pa;
      }
    }
    return W;
  }

  function applyStack(fig) {
    if (fig.bound && !F(opt, "PB_DEAD_BIND") && !isAlive(opt.scene, fig.bound)) {
      // frozen: still compute from current locals
    }
    // 1+2: rest + key pose
    let locals = fillPose(fig, fig.poseName, fig._loc);
    // 3: crossfade / blend
    if (fig.blend) {
      let src, dest;
      if (fig.blend.fixed && fig.blend.fromPose) {
        src = fillPose(fig, fig.blend.fromPose, fig._fromB);
        dest = fillPose(fig, fig.blend.to, fig._toB);
      } else {
        src = fig.blend.from || fillPose(fig, "", fig._fromB);
        dest = fillPose(fig, fig.blend.to, fig._toB);
      }
      const w = clamp(fig.blend.w, 0, 1);
      for (const n of fig._order) {
        const a = src[n], b = dest[n], sl = locals[n];
        sl.x = lerp(a.x, b.x, w);
        sl.y = lerp(a.y, b.y, w);
        sl.angle = F(opt, "U_B8_NO_WRAP") ? lerp(a.angle, b.angle, w) : lerpAngle(a.angle, b.angle, w);
      }
    }
    // write working locals onto bones (pre-IK)
    for (const n of fig._order) {
      const b = fig._bones[n], L = locals[n];
      b.x = L.x; b.y = L.y; b.angle = L.angle;
    }
    fk(fig, locals);

    // 4: IK + look-at overrides on selected bones
    // PB_IK_VS_KEY: skip IK (keys win everywhere)
    if (!F(opt, "PB_IK_VS_KEY")) {
      const _ikNames = fig._ikBuf || (fig._ikBuf = []);
      _ikNames.length = 0;
      for (const n in fig.ikOn) if (fig.def.iks[n]) _ikNames.push(n);
      if (!F(opt, "U_R2D_NO_IK_FK")) {
        _ikNames.sort((p, q) => fig._order.indexOf(fig.def.iks[p].root) - fig._order.indexOf(fig.def.iks[q].root));
      }
      for (const name of _ikNames) {
        const tgt = fig.ikOn[name];
        const def = fig.def.iks[name];
        if (!tgt || !def) continue;
        const root = fig._bones[def.root], mid = fig._bones[def.mid], end = fig._bones[def.end];
        if (!root || !mid || !end) continue;
        const wr = fig.world[def.root];
        // root world position is parent-driven; length mid/end from rest offsets
        const L1 = hypot2(mid.restX, mid.restY);
        const L2 = hypot2(end.restX, end.restY);
        // root world pos:
        let rx, ry, parentAng = fig.angle, parentPosX = fig.x, parentPosY = fig.y;
        if (root.parent && fig.world[root.parent]) {
          parentPosX = fig.world[root.parent].x;
          parentPosY = fig.world[root.parent].y;
          parentAng = fig.world[root.parent].angle;
        }
        const ca = Math.cos(parentAng), sa = Math.sin(parentAng);
        rx = parentPosX + root.x * ca - root.y * sa;
        ry = parentPosY + root.x * sa + root.y * ca;
        const ik = twoBoneIK(rx, ry, L1, L2, tgt.x, tgt.y, def.polex + rx, def.poley + ry, fig._ikOut);
        // set root local angle so bone +X (along child rest) points at mid
        const midAng = angleOf(ik.midx - rx, ik.midy - ry);
        const restMid = angleOf(mid.restX, mid.restY);
        root.angle = midAng - parentAng - restMid;
        // mid local: from mid to end
        const endAng = angleOf(ik.endx - ik.midx, ik.endy - ik.midy);
        const restEnd = angleOf(end.restX, end.restY);
        mid.angle = endAng - midAng - restEnd + (F(opt, "U_B1_NO_RESTMID") ? 0 : restMid);
        end.angle = end.restAngle;
        if (!F(opt, "U_B8_NO_WRAP")) {
          root.angle = wrapPi(root.angle);
          mid.angle = wrapPi(mid.angle);
          end.angle = wrapPi(end.angle);
        }
        locals[def.root].angle = root.angle;
        locals[def.mid].angle = mid.angle;
        locals[def.end].angle = end.angle;
        // Refresh between chains so a child chain sees the parent's solved world (R2d).
        // The last chain is left to the B2 pass before look-at, so U_B2 still undoes stale look-at.
        if (!F(opt, "U_R2D_NO_IK_FK") && name !== _ikNames[_ikNames.length - 1]) fk(fig, locals);
      }
      // U_B2 only skips the pre-look refresh when a look will actually run.
      // Hot path (flag off) is the same single fk as before.
      if (!F(opt, "U_B2_NO_LOOK_FK")) fk(fig, locals);
      else {
        let _hasLook = false;
        for (const ln in fig.lookOn) {
          if (fig.lookOn[ln] && fig.def.looks[ln]) { _hasLook = true; break; }
        }
        if (!_hasLook) fk(fig, locals);
      }
    }
    if (!F(opt, "PB_IK_VS_KEY")) {
      const _lk = fig._lkBuf || (fig._lkBuf = []);
      _lk.length = 0;
      for (const n in fig.lookOn) if (fig.def.looks[n]) _lk.push(n);
      if (!F(opt, "U_R2C_NO_LOOK_FK")) {
        _lk.sort((p, q) => fig._order.indexOf(fig.def.looks[p].bone) - fig._order.indexOf(fig.def.looks[q].bone));
      }
      let looksApplied = false;
      for (const name of _lk) {
      const tgt = fig.lookOn[name];
      const def = fig.def.looks[name];
      if (!tgt || !def) continue;
      const b = fig._bones[def.bone];
      if (!b) continue;
      let parentAng = fig.angle;
      if (b.parent && fig.world[b.parent]) parentAng = fig.world[b.parent].angle;
      const w = fig.world[def.bone];
      const want = angleOf(tgt.x - w.x, tgt.y - w.y);
      b.angle = want - parentAng;
      locals[def.bone].angle = b.angle;
      looksApplied = true;
      if (!F(opt, "U_R2C_NO_LOOK_FK")) fk(fig, locals);
    }
      // Only needed when mid-look fks were skipped: refresh host-visible world once.
      if (looksApplied && F(opt, "U_R2C_NO_LOOK_FK")) fk(fig, locals);
    }

    // 5: additive tweens (or replace under fault)
    const add = fig._tweenAdd, rep = fig._tweenReplace;
    let didTween = !!(rep && Object.keys(rep).length) || !!(add && Object.keys(add).length);
    if (F(opt, "U_FRESH_RESTORE_NO_TWEEN")) {
      didTween = !!(rep && Object.keys(rep).length) || !!(add && fig._hasTween);
    }
    if (didTween) {
      for (const n of fig._order) {
        const sl = locals[n];
        const ka = n + ".angle", kx = n + ".x", ky = n + ".y";
        if (rep) {
          if (ka in rep) sl.angle = rep[ka];
          if (kx in rep) sl.x = rep[kx];
          if (ky in rep) sl.y = rep[ky];
        }
        if (add) {
          if (ka in add) sl.angle += add[ka];
          if (kx in add) sl.x += add[kx];
          if (ky in add) sl.y += add[ky];
        }
      }
      for (const n of fig._order) {
        const b = fig._bones[n], L = locals[n];
        b.x = L.x; b.y = L.y; b.angle = L.angle;
      }
      fk(fig, locals);
    }
  }

  function tickFigure(fig, dt) {
    const frozen = fig.bound && !F(opt, "PB_DEAD_BIND") && !isAlive(opt.scene, fig.bound);
    if (!frozen && fig.blend && !fig.blend.fixed) {
      fig.blend.t += dt;
      fig.blend.w = fig.blend.dur > 0 ? clamp(fig.blend.t / fig.blend.dur, 0, 1) : 1;
      if (F(opt, "PB_CLIP_MID_FADE") && fig.blend.w < 1) {
        const ended = world.players.some((p) => p.done && p.def.mode === "once");
        if (ended) { fig.blend.w = 1; fig.blend.t = fig.blend.dur; }
      }
    }
    applyStack(fig);
  }

  // materialize parsed defs
  function finishClip(c) {
    let t = 0;
    c.bounds = [0];
    for (let i = 0; i < c.durs.length; i++) { t += c.durs[i]; c.bounds.push(t); }
    c.total = t;
    c.evAt = new Array(c.frames.length);
    for (let i = 0; i < c.frames.length; i++) c.evAt[i] = [];
    for (const ev of c.events) if (ev.frame >= 0 && ev.frame < c.evAt.length) c.evAt[ev.frame].push(ev);
  }
  for (const name of Object.keys(spec.clips)) { finishClip(spec.clips[name]); world.clips[name] = spec.clips[name]; }
  for (const name of Object.keys(spec.figures)) makeFigure(spec.figures[name]);
  for (const tw of spec.tweens) {
    if (!world.channels[tw.name]) world.channels[tw.name] = {};
    const tgt = world.channels[tw.name];
    tgt[tw.prop] = tw.from;
    startTween(tgt, { [tw.prop]: tw.to }, { dur: tw.dur, ease: tw.ease, yoyo: tw.yoyo, repeat: tw.repeat, delay: tw.delay, from: { [tw.prop]: tw.from } });
  }

  function defineClip(name, def) {
    const c = {
      name,
      sheet: def.sheet || "",
      frames: (def.frames || []).slice(),
      durs: (def.durs || []).slice(),
      fps: def.fps || 0,
      mode: def.mode || "loop",
      events: (def.events || []).slice(),
      speed: def.speed
    };
    if (!c.durs.length && c.fps > 0) c.durs = c.frames.map(() => 1 / c.fps);
    if (!c.durs.length) c.durs = c.frames.map(() => 1 / 12);
    while (c.durs.length < c.frames.length) c.durs.push(c.durs[c.durs.length - 1] || 1 / 12);
    finishClip(c);
    world.clips[name] = c;
    return c;
  }

  function defineFigure(name, def) {
    def = def || {};
    def.name = name;
    def.bones = def.bones || [];
    def.poses = def.poses || {};
    def.iks = def.iks || {};
    def.looks = def.looks || {};
    def.attaches = def.attaches || [];
    return makeFigure(def);
  }

  function simTick(dt) {
    const clipPause = world.paused;
    const tweenPause = world.paused && !F(opt, "PB_PAUSE_CLOCK");
    const blendPause = world.paused && !F(opt, "PB_PAUSE_CLOCK");
    if (!clipPause) {
      for (const p of world.players) tickPlayer(p, dt);
    } else {
      for (const p of world.players) p.eval();
    }
    if (!tweenPause) {
      for (const tw of world.tweens) tickTween(tw, dt);
      for (const g of world.groups) tickGroup(g, dt);
    }
    const figs = world._figList || (world._figList = Object.keys(world.figures).map((n) => world.figures[n]));
    for (let fi = 0; fi < figs.length; fi++) {
      const fig = figs[fi];
      if (blendPause && fig.blend && !fig.blend.fixed) applyStack(fig);
      else tickFigure(fig, dt);
    }
    world.tickCount++;
  }

  world.clip = function (name, def) {
    if (def) return defineClip(name, def);
    return world.clips[name];
  };
  world.play = function (name, opts) {
    const def = world.clips[name];
    if (!def) { world.errors.push("play: no clip " + name); return null; }
    return makePlayer(def, opts);
  };
  world.tween = function (target, props, opts) { return startTween(target, props, opts); };
  world.sequence = function (items) { return makeGroup("sequence", items); };
  world.parallel = function (items) { return makeGroup("parallel", items); };
  world.cancel = function (handle) {
    if (!handle) return world;
    if (Array.isArray(handle)) { for (const h of handle) world.cancel(h); return world; }
    handle.alive = false; handle.done = true;
    return world;
  };
  world.figure = function (name, def) {
    if (def) return defineFigure(name, def);
    return world.figures[name] || defineFigure(name, { bones: [] });
  };
  world.step = function (dt) {
    if (!(dt > 0)) return world;
    world.acc += dt;
    const cap = 8;
    let n = 0;
    while (world.acc >= world.stepSec - 1e-12 && n < cap * 60) {
      world.acc -= world.stepSec;
      if (world.acc < 0) world.acc = 0;
      simTick(world.stepSec);
      n++;
    }
    return world;
  };
  world.tick = function () { simTick(world.stepSec); return world; };
  world.pause = function (on) {
    world.paused = on == null ? true : !!on;
    return world;
  };
  world.resume = function () { world.paused = false; return world; };
  world.bind = function (entity, handle) {
    if (handle) handle.bound = entity;
    world.binds.push({ entity, handle });
    return world;
  };
  world.unbind = function (entity, handle) {
    world.binds = world.binds.filter((b) => !(b.entity === entity && (!handle || b.handle === handle)));
    if (handle) handle.bound = null;
    return world;
  };
  world.snapshot = function () {
    const players = world.players.map((p) => ({ id: p.id, name: p.name, s: p.snapshot() }));
    const tweens = world.tweens.map((t) => ({ id: t.id, s: t.snapshot() }));
    const figures = {};
    for (const n of Object.keys(world.figures)) figures[n] = world.figures[n].snapshot();
    const groups = world.groups.map((g) => ({
      id: g.id, kind: g.kind, index: g.index, alive: g.alive, done: g.done, started: g.started
    }));
    return {
      acc: world.acc, paused: world.paused, tickCount: world.tickCount,
      players, tweens, figures, groups, channels: JSON.parse(JSON.stringify(world.channels))
    };
  };
  world.restore = function (snap) {
    if (!snap) return world;
    world.acc = snap.acc; world.paused = snap.paused; world.tickCount = snap.tickCount;
    const pmap = Object.create(null);
    for (const p of world.players) pmap[p.id] = p;
    for (const row of snap.players || []) if (pmap[row.id]) pmap[row.id].restore(row.s);
    const tmap = Object.create(null);
    for (const t of world.tweens) tmap[t.id] = t;
    for (const row of snap.tweens || []) if (tmap[row.id]) tmap[row.id].restore(row.s);
    for (const n of Object.keys(snap.figures || {})) {
      if (world.figures[n]) world.figures[n].restore(snap.figures[n]);
    }
    if (snap.groups) {
      const gmap = Object.create(null);
      for (const g of world.groups) gmap[g.id] = g;
      for (const row of snap.groups) {
        const g = gmap[row.id];
        if (!g) continue;
        g.index = row.index; g.alive = row.alive; g.done = row.done; g.started = row.started;
      }
    }
    if (snap.channels) {
      if (F(opt, "U_B6_SWAP_CHANNELS")) {
        for (const n of Object.keys(snap.channels)) world.channels[n] = snap.channels[n];
      } else {
        for (const n of Object.keys(snap.channels)) {
          const src = snap.channels[n];
          const dst = world.channels[n] || (world.channels[n] = {});
          for (const k of Object.keys(dst)) if (!(k in src)) delete dst[k];
          for (const k of Object.keys(src)) dst[k] = src[k];
        }
      }
    }
    for (const n of Object.keys(world.figures)) applyStack(world.figures[n]);
    for (const p of world.players) p.eval();
    // re-apply live tween writes
    for (const tw of world.tweens) if (tw.alive && !tw.done) writeTween(tw, tw.value());
    for (const n of Object.keys(world.figures)) applyStack(world.figures[n]);
    return world;
  };
  world.stateString = function () {
    const parts = [];
    for (const p of world.players) {
      p.eval();
      parts.push("P" + p.id + ":" + p.frameIndex + "," + p.time.toPrecision(12) + "," + (p.playing ? 1 : 0));
    }
    for (const tw of world.tweens) {
      parts.push("T" + tw.id + ":" + tw.value().toPrecision(12) + "," + tw.elapsed.toPrecision(12) + "," + (tw.goingBack ? 1 : 0));
    }
    const names = Object.keys(world.figures).sort();
    for (const n of names) {
      const fig = world.figures[n];
      applyStack(fig);
      for (const bn of fig._order) {
        const w = fig.world[bn];
        parts.push("B" + n + "." + bn + ":" + w.x.toPrecision(12) + "," + w.y.toPrecision(12) + "," + w.angle.toPrecision(12));
      }
    }
    for (const n of Object.keys(world.channels).sort()) {
      const ch = world.channels[n];
      if (!ch || typeof ch !== "object") continue;
      for (const k of Object.keys(ch).sort()) {
        const v = ch[k];
        if (typeof v === "number" && v === v) parts.push("C" + n + "." + k + ":" + v.toPrecision(12));
      }
    }
    for (const g of world.groups) {
      parts.push("G" + g.id + ":" + g.index + "," + (g.alive ? 1 : 0) + "," + (g.done ? 1 : 0));
    }
    return parts.join("|");
  };
  world.hash = function () {
    const s = world.stateString();
    return { fnv: fnv1a(s), djb: djb2(s), s };
  };

  return world;
}

export function create(text, opt) { return createAnimation(text, opt); }
