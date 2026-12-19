/* Math Library v1 — generic drop-in math brick.
 * Vectors, matrices, quaternions, angles, seeded mulberry32, and collision tests.
 * Pure JS, zero dependencies, out-param hot paths, Node + browser.
 * Conventions: right-handed, column-major m[col*n+row], Y-up, quat (x,y,z,w),
 * WebGL NDC z in [-1, 1]. Native storage is Float64Array. No game or engine code.
 */
export const VERSION = "0.1.0-proposed";
export const NAME = "Math Library";
export const EPS = Object.freeze({
  quat: 1e-6,
  zero: 1e-15,
  overlap: 1e-12,
  nlerp: 0.9995,
  farNearMax: 10000,
  pitch: 0.01
});

const PI = Math.PI;
const TAU = PI * 2;
const DEG2RAD = PI / 180;
const RAD2DEG = 180 / PI;

/** Seeded mulberry32, bit-identical to SplazeLoop. Seed 0 is legal. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  function rng() {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  rng.state = () => a >>> 0;
  rng.setState = (s) => { a = s >>> 0; };
  return rng;
}

function isFin(n) { return Number.isFinite(n); }
function fin3(v) { return v && isFin(v[0]) && isFin(v[1]) && isFin(v[2]); }
function fin2(v) { return v && isFin(v[0]) && isFin(v[1]); }
function fin4(v) { return v && isFin(v[0]) && isFin(v[1]) && isFin(v[2]) && isFin(v[3]); }

export function createMath(opts = {}) {
  const fault = opts.fault || null;
  const F = (id) => fault === id;

  // Per-instance scratch (never escaped). Enough lanes for re-entrant helpers.
  const S = new Float64Array(64);
  const SAT = new Float64Array(32); // overlapObb temps; must not alias shape args
  const T16 = new Float64Array(16);
  const U16 = new Float64Array(16);
  const UP = new Float64Array([0, 1, 0]);
  const ALT_Z = new Float64Array([0, 0, 1]);
  const ALT_X = new Float64Array([1, 0, 0]);
  // Named views created once so hot paths never call subarray().
  const W0 = S.subarray(0, 3), W1 = S.subarray(3, 6), W2 = S.subarray(6, 9);
  const W3 = S.subarray(9, 12), W4 = S.subarray(12, 15), W5 = S.subarray(16, 19);
  const W6 = S.subarray(19, 22), W7 = S.subarray(20, 23), W8 = S.subarray(24, 27);
  const W9 = S.subarray(27, 30), W10 = S.subarray(30, 33), W11 = S.subarray(33, 36);
  const WC = S.subarray(50, 53), WE = S.subarray(53, 56);
  const WT = S.subarray(40, 43), WS = S.subarray(43, 46), WQ = S.subarray(46, 50);
  const AXA = T16.subarray(0, 9), AXB = U16.subarray(0, 9);
  const WLO = S.subarray(8, 11), WLD = S.subarray(11, 14), WDIR = S.subarray(13, 16);
  const HIT1 = { hit: false, t: Infinity, point: W5, normal: W6 };
  // Dedicated stadium buffers — must not overlap S[0..2], which rayDir writes.
  const STAD = new Float64Array(12);
  const STA = STAD.subarray(0, 3), STB = STAD.subarray(3, 6);
  const STO = STAD.subarray(6, 9), STD = STAD.subarray(9, 12);
  const CUTS = new Float64Array(8); // segment–AABB critical parameters

  function need(out, n) {
    return !!(out && out.length >= n);
  }

  // ------------------------------------------------------------------ vec
  function makeVec(n) {
    return {
      create(x = 0, y = 0, z = 0, w = 0) {
        const o = new Float64Array(n);
        if (n > 0) o[0] = x;
        if (n > 1) o[1] = y;
        if (n > 2) o[2] = z;
        if (n > 3) o[3] = w;
        return o;
      },
      set(out, x, y, z, w) {
        if (!need(out, n)) return out;
        out[0] = x; if (n > 1) out[1] = y; if (n > 2) out[2] = z; if (n > 3) out[3] = w;
        return out;
      },
      copy(a, out) {
        if (!need(out, n)) return out;
        for (let i = 0; i < n; i++) out[i] = a[i];
        return out;
      },
      clone(a) {
        const o = new Float64Array(n);
        for (let i = 0; i < n; i++) o[i] = a[i];
        return o;
      },
      add(a, b, out) {
        if (F("PB_ALLOC_HOT")) return Float64Array.from({ length: n }, (_, i) => a[i] + b[i]);
        if (!need(out, n)) return out;
        for (let i = 0; i < n; i++) out[i] = a[i] + b[i];
        return out;
      },
      sub(a, b, out) {
        if (F("PB_ALLOC_HOT")) return Float64Array.from({ length: n }, (_, i) => a[i] - b[i]);
        if (!need(out, n)) return out;
        for (let i = 0; i < n; i++) out[i] = a[i] - b[i];
        return out;
      },
      scale(a, s, out) {
        if (F("PB_ALLOC_HOT")) return Float64Array.from({ length: n }, (_, i) => a[i] * s);
        if (!need(out, n)) return out;
        for (let i = 0; i < n; i++) out[i] = a[i] * s;
        return out;
      },
      lerp(a, b, t, out) {
        if (F("PB_ALLOC_HOT")) return Float64Array.from({ length: n }, (_, i) => a[i] + (b[i] - a[i]) * t);
        if (!need(out, n)) return out;
        for (let i = 0; i < n; i++) out[i] = a[i] + (b[i] - a[i]) * t;
        return out;
      },
      dot(a, b) {
        let s = 0;
        for (let i = 0; i < n; i++) s += a[i] * b[i];
        return s;
      },
      lengthSq(a) {
        let s = 0;
        for (let i = 0; i < n; i++) s += a[i] * a[i];
        return s;
      },
      length(a) {
        let s = 0;
        for (let i = 0; i < n; i++) s += a[i] * a[i];
        return Math.sqrt(s);
      },
      distSq(a, b) {
        let s = 0;
        for (let i = 0; i < n; i++) { const d = a[i] - b[i]; s += d * d; }
        return s;
      },
      dist(a, b) { return Math.sqrt(this.distSq(a, b)); },
      normalize(a, out) {
        if (!need(out, n)) return false;
        let s = 0;
        for (let i = 0; i < n; i++) s += a[i] * a[i];
        const l = Math.sqrt(s);
        if (!(l > 0) || !isFin(l)) {
          if (F("PB_NORMALIZE_NAN")) {
            for (let i = 0; i < n; i++) out[i] = a[i] / 0;
            return false;
          }
          for (let i = 0; i < n; i++) out[i] = 0;
          return false;
        }
        const inv = 1 / l;
        for (let i = 0; i < n; i++) out[i] = a[i] * inv;
        return out;
      },
      negate(a, out) {
        if (!need(out, n)) return out;
        for (let i = 0; i < n; i++) out[i] = -a[i];
        return out;
      }
    };
  }

  const vec2 = makeVec(2);
  const vec3 = makeVec(3);
  const vec4 = makeVec(4);

  vec2.cross = (a, b) => a[0] * b[1] - a[1] * b[0];
  vec3.cross = (a, b, out) => {
    if (F("PB_ALLOC_HOT")) return new Float64Array([a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]);
    if (!need(out, 3)) return out;
    const x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0];
    out[0] = x; out[1] = y; out[2] = z;
    return out;
  };

  // ------------------------------------------------------------------ angles
  function wrap(a) {
    if (!isFin(a)) return 0;
    if (F("PB_ANGLE_WRAP_NEG")) {
      // classic broken wrap: leaves negatives in [-2π, 0)
      const x = a % TAU;
      return x;
    }
    let x = a % TAU;
    if (x <= -PI || (x === 0 && a < 0 && Math.abs(a) % TAU === 0)) {
      // -2π, -4π → 0 via % ; -π → add TAU
    }
    if (x <= -PI) x += TAU;
    else if (x > PI) x -= TAU;
    if (x <= -PI) x += TAU; // map -π → π; catch residual
    if (x === 0 && Object.is(x, -0)) x = 0;
    return x;
  }
  function shortestDelta(a, b) {
    if (F("PB_SHORTEST_ARC")) return b - a;
    return wrap(b - a);
  }
  function degToRad(d) { return d * DEG2RAD; }
  function radToDeg(r) { return r * RAD2DEG; }
  const angle = { wrap, shortestDelta, degToRad, radToDeg, PI, TAU };

  // ------------------------------------------------------------------ quat (x,y,z,w) — or (w,x,y,z) under PB_QUAT_WXYZ
  function qx(q) { return F("PB_QUAT_WXYZ") ? q[1] : q[0]; }
  function qy(q) { return F("PB_QUAT_WXYZ") ? q[2] : q[1]; }
  function qz(q) { return F("PB_QUAT_WXYZ") ? q[3] : q[2]; }
  function qw(q) { return F("PB_QUAT_WXYZ") ? q[0] : q[3]; }
  function qset(out, x, y, z, w) {
    if (F("PB_QUAT_WXYZ")) { out[0] = w; out[1] = x; out[2] = y; out[3] = z; }
    else { out[0] = x; out[1] = y; out[2] = z; out[3] = w; }
    return out;
  }

  const quat = {
    create(x = 0, y = 0, z = 0, w = 1) {
      const o = new Float64Array(4);
      return qset(o, x, y, z, w);
    },
    identity(out) {
      if (!need(out, 4)) return out;
      return qset(out, 0, 0, 0, 1);
    },
    set: qset,
    copy: vec4.copy,
    clone: vec4.clone,
    dot(a, b) { return vec4.dot(a, b); },
    length: vec4.length,
    normalize(q, out) {
      if (!need(out, 4)) return false;
      const l = Math.hypot(q[0], q[1], q[2], q[3]);
      if (!(l > 0) || !isFin(l)) {
        if (F("PB_NORMALIZE_NAN")) { out[0] = q[0] / 0; out[1] = q[1] / 0; out[2] = q[2] / 0; out[3] = q[3] / 0; return false; }
        return qset(out, 0, 0, 0, 1), false;
      }
      const inv = 1 / l;
      out[0] = q[0] * inv; out[1] = q[1] * inv; out[2] = q[2] * inv; out[3] = q[3] * inv;
      return out;
    },
    fromAxisAngle(axis, ang, out) {
      if (!need(out, 4)) return false;
      const ok = vec3.normalize(axis, S);
      if (!ok) return qset(out, 0, 0, 0, 1), false;
      const s = Math.sin(ang / 2), c = Math.cos(ang / 2);
      return qset(out, S[0] * s, S[1] * s, S[2] * s, c);
    },
    multiply(a, b, out) {
      if (F("PB_ALLOC_HOT")) {
        const x = qw(a) * qx(b) + qx(a) * qw(b) + qy(a) * qz(b) - qz(a) * qy(b);
        const y = qw(a) * qy(b) - qx(a) * qz(b) + qy(a) * qw(b) + qz(a) * qx(b);
        const z = qw(a) * qz(b) + qx(a) * qy(b) - qy(a) * qx(b) + qz(a) * qw(b);
        const w = qw(a) * qw(b) - qx(a) * qx(b) - qy(a) * qy(b) - qz(a) * qz(b);
        const o = new Float64Array(4);
        return qset(o, x, y, z, w);
      }
      if (!need(out, 4)) return out;
      const ax = qx(a), ay = qy(a), az = qz(a), aw = qw(a);
      const bx = qx(b), by = qy(b), bz = qz(b), bw = qw(b);
      const x = aw * bx + ax * bw + ay * bz - az * by;
      const y = aw * by - ax * bz + ay * bw + az * bx;
      const z = aw * bz + ax * by - ay * bx + az * bw;
      const w = aw * bw - ax * bx - ay * by - az * bz;
      return qset(out, x, y, z, w);
    },
    rotate(q, v, out) {
      if (!need(out, 3)) return out;
      // v' = q v q*
      const x = qx(q), y = qy(q), z = qz(q), w = qw(q);
      const ux = x, uy = y, uz = z;
      const cx = uy * v[2] - uz * v[1], cy = uz * v[0] - ux * v[2], cz = ux * v[1] - uy * v[0];
      const tx = cx * 2, ty = cy * 2, tz = cz * 2;
      out[0] = v[0] + tx * w + (uy * tz - uz * ty);
      out[1] = v[1] + ty * w + (uz * tx - ux * tz);
      out[2] = v[2] + tz * w + (ux * ty - uy * tx);
      return out;
    },
    conjugate(q, out) {
      if (!need(out, 4)) return out;
      return qset(out, -qx(q), -qy(q), -qz(q), qw(q));
    },
    invert(q, out) {
      if (!need(out, 4)) return false;
      const l2 = q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3];
      if (!(l2 > 0) || !isFin(l2)) return false;
      const inv = 1 / l2;
      return qset(out, -qx(q) * inv, -qy(q) * inv, -qz(q) * inv, qw(q) * inv);
    },
    slerp(a, b, t, out) {
      if (!need(out, 4)) return out;
      let ax = a[0], ay = a[1], az = a[2], aw = a[3];
      let bx = b[0], by = b[1], bz = b[2], bw = b[3];
      let d = ax * bx + ay * by + az * bz + aw * bw;
      if (!F("PB_SLERP_NO_FLIP") && d < 0) {
        bx = -bx; by = -by; bz = -bz; bw = -bw;
        d = -d;
      }
      const dc = F("PB_SLERP_ACOS_NOCLAMP") ? d : (d < -1 ? -1 : d > 1 ? 1 : d);
      const useExact = !F("PB_SLERP_ACOS_NOCLAMP") && dc < 1 - 1e-12;
      if (useExact) {
        const th = Math.acos(dc);
        const s = Math.sin(th);
        if (s > 1e-12) {
          const wa = Math.sin((1 - t) * th) / s;
          const wb = Math.sin(t * th) / s;
          out[0] = ax * wa + bx * wb;
          out[1] = ay * wa + by * wb;
          out[2] = az * wa + bz * wb;
          out[3] = aw * wa + bw * wb;
          return out;
        }
      }
      if (F("PB_SLERP_ACOS_NOCLAMP")) {
        // always acos; no near-1 path, so acos(d>1) or sin(0) NaNs
        const th = Math.acos(dc);
        const s = Math.sin(th);
        const wa = Math.sin((1 - t) * th) / s;
        const wb = Math.sin(t * th) / s;
        out[0] = ax * wa + bx * wb;
        out[1] = ay * wa + by * wb;
        out[2] = az * wa + bz * wb;
        out[3] = aw * wa + bw * wb;
        return out;
      }
      // nlerp only when quats are so close that sin(θ) is unstable (error << 1e-12)
      const x = ax + (bx - ax) * t, y = ay + (by - ay) * t, z = az + (bz - az) * t, w = aw + (bw - aw) * t;
      const l = Math.hypot(x, y, z, w) || 1;
      out[0] = x / l; out[1] = y / l; out[2] = z / l; out[3] = w / l;
      return out;
    }
  };

  // ------------------------------------------------------------------ mat3 / mat4 (column-major, or row-major under PB_ROW_MAJOR)
  function idx(col, row, n) {
    return F("PB_ROW_MAJOR") ? (row * n + col) : (col * n + row);
  }

  function matIdentity(n, out) {
    const N = n * n;
    if (!need(out, N)) return out;
    for (let i = 0; i < N; i++) out[i] = 0;
    for (let i = 0; i < n; i++) out[idx(i, i, n)] = 1;
    return out;
  }

  const mat3 = {
    create() { return matIdentity(3, new Float64Array(9)); },
    identity(out) { return matIdentity(3, out); },
    copy(m, out) {
      if (!need(out, 9)) return out;
      for (let i = 0; i < 9; i++) out[i] = m[i];
      return out;
    },
    fromMat4(m, out) {
      if (!need(out, 9)) return out;
      out[idx(0, 0, 3)] = m[idx(0, 0, 4)]; out[idx(0, 1, 3)] = m[idx(0, 1, 4)]; out[idx(0, 2, 3)] = m[idx(0, 2, 4)];
      out[idx(1, 0, 3)] = m[idx(1, 0, 4)]; out[idx(1, 1, 3)] = m[idx(1, 1, 4)]; out[idx(1, 2, 3)] = m[idx(1, 2, 4)];
      out[idx(2, 0, 3)] = m[idx(2, 0, 4)]; out[idx(2, 1, 3)] = m[idx(2, 1, 4)]; out[idx(2, 2, 3)] = m[idx(2, 2, 4)];
      return out;
    },
    det(m) {
      const a00 = m[idx(0, 0, 3)], a01 = m[idx(0, 1, 3)], a02 = m[idx(0, 2, 3)];
      const a10 = m[idx(1, 0, 3)], a11 = m[idx(1, 1, 3)], a12 = m[idx(1, 2, 3)];
      const a20 = m[idx(2, 0, 3)], a21 = m[idx(2, 1, 3)], a22 = m[idx(2, 2, 3)];
      return a00 * (a11 * a22 - a21 * a12) - a10 * (a01 * a22 - a21 * a02) + a20 * (a01 * a12 - a11 * a02);
    },
    mulVec(m, v, out) {
      if (!need(out, 3)) return out;
      const x = m[idx(0, 0, 3)] * v[0] + m[idx(1, 0, 3)] * v[1] + m[idx(2, 0, 3)] * v[2];
      const y = m[idx(0, 1, 3)] * v[0] + m[idx(1, 1, 3)] * v[1] + m[idx(2, 1, 3)] * v[2];
      const z = m[idx(0, 2, 3)] * v[0] + m[idx(1, 2, 3)] * v[1] + m[idx(2, 2, 3)] * v[2];
      out[0] = x; out[1] = y; out[2] = z;
      return out;
    },
    transpose(m, out) {
      if (!need(out, 9)) return out;
      const a00 = m[idx(0, 0, 3)], a01 = m[idx(0, 1, 3)], a02 = m[idx(0, 2, 3)];
      const a10 = m[idx(1, 0, 3)], a11 = m[idx(1, 1, 3)], a12 = m[idx(1, 2, 3)];
      const a20 = m[idx(2, 0, 3)], a21 = m[idx(2, 1, 3)], a22 = m[idx(2, 2, 3)];
      out[idx(0, 0, 3)] = a00; out[idx(1, 0, 3)] = a01; out[idx(2, 0, 3)] = a02;
      out[idx(0, 1, 3)] = a10; out[idx(1, 1, 3)] = a11; out[idx(2, 1, 3)] = a12;
      out[idx(0, 2, 3)] = a20; out[idx(1, 2, 3)] = a21; out[idx(2, 2, 3)] = a22;
      return out;
    },
    invert(m, out) {
      if (!need(out, 9)) return false;
      const det = mat3.det(m);
      if (!det || !isFin(det)) {
        if (F("PB_INVERT_NAN")) { for (let i = 0; i < 9; i++) out[i] = 0 / 0; return false; }
        return false;
      }
      const a00 = m[idx(0, 0, 3)], a01 = m[idx(0, 1, 3)], a02 = m[idx(0, 2, 3)];
      const a10 = m[idx(1, 0, 3)], a11 = m[idx(1, 1, 3)], a12 = m[idx(1, 2, 3)];
      const a20 = m[idx(2, 0, 3)], a21 = m[idx(2, 1, 3)], a22 = m[idx(2, 2, 3)];
      const inv = 1 / det;
      // inverse = (1/det) * cofactor^T
      const r00 = (a11 * a22 - a21 * a12) * inv;
      const r01 = (a02 * a21 - a01 * a22) * inv;
      const r02 = (a01 * a12 - a02 * a11) * inv;
      const r10 = (a12 * a20 - a10 * a22) * inv;
      const r11 = (a00 * a22 - a02 * a20) * inv;
      const r12 = (a02 * a10 - a00 * a12) * inv;
      const r20 = (a10 * a21 - a11 * a20) * inv;
      const r21 = (a01 * a20 - a00 * a21) * inv;
      const r22 = (a00 * a11 - a01 * a10) * inv;
      out[idx(0, 0, 3)] = r00; out[idx(0, 1, 3)] = r01; out[idx(0, 2, 3)] = r02;
      out[idx(1, 0, 3)] = r10; out[idx(1, 1, 3)] = r11; out[idx(1, 2, 3)] = r12;
      out[idx(2, 0, 3)] = r20; out[idx(2, 1, 3)] = r21; out[idx(2, 2, 3)] = r22;
      return out;
    }
  };

  const mat4 = {
    create() { return matIdentity(4, new Float64Array(16)); },
    identity(out) { return matIdentity(4, out); },
    copy(m, out) {
      if (!need(out, 16)) return out;
      for (let i = 0; i < 16; i++) out[i] = m[i];
      return out;
    },
    clone(m) { return mat4.copy(m, new Float64Array(16)); },
    multiply(a, b, out) {
      const A = F("PB_MAT_MUL_ORDER") ? b : a;
      const B = F("PB_MAT_MUL_ORDER") ? a : b;
      if (F("PB_ALLOC_HOT")) {
        const o = new Float64Array(16);
        for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
          let s = 0; for (let k = 0; k < 4; k++) s += A[idx(k, r, 4)] * B[idx(c, k, 4)];
          o[idx(c, r, 4)] = s;
        }
        return o;
      }
      if (!need(out, 16)) return out;
      // Safe if out overlaps a or b: use locals.
      const r00 = A[idx(0, 0, 4)] * B[idx(0, 0, 4)] + A[idx(1, 0, 4)] * B[idx(0, 1, 4)] + A[idx(2, 0, 4)] * B[idx(0, 2, 4)] + A[idx(3, 0, 4)] * B[idx(0, 3, 4)];
      const r10 = A[idx(0, 1, 4)] * B[idx(0, 0, 4)] + A[idx(1, 1, 4)] * B[idx(0, 1, 4)] + A[idx(2, 1, 4)] * B[idx(0, 2, 4)] + A[idx(3, 1, 4)] * B[idx(0, 3, 4)];
      const r20 = A[idx(0, 2, 4)] * B[idx(0, 0, 4)] + A[idx(1, 2, 4)] * B[idx(0, 1, 4)] + A[idx(2, 2, 4)] * B[idx(0, 2, 4)] + A[idx(3, 2, 4)] * B[idx(0, 3, 4)];
      const r30 = A[idx(0, 3, 4)] * B[idx(0, 0, 4)] + A[idx(1, 3, 4)] * B[idx(0, 1, 4)] + A[idx(2, 3, 4)] * B[idx(0, 2, 4)] + A[idx(3, 3, 4)] * B[idx(0, 3, 4)];
      const r01 = A[idx(0, 0, 4)] * B[idx(1, 0, 4)] + A[idx(1, 0, 4)] * B[idx(1, 1, 4)] + A[idx(2, 0, 4)] * B[idx(1, 2, 4)] + A[idx(3, 0, 4)] * B[idx(1, 3, 4)];
      const r11 = A[idx(0, 1, 4)] * B[idx(1, 0, 4)] + A[idx(1, 1, 4)] * B[idx(1, 1, 4)] + A[idx(2, 1, 4)] * B[idx(1, 2, 4)] + A[idx(3, 1, 4)] * B[idx(1, 3, 4)];
      const r21 = A[idx(0, 2, 4)] * B[idx(1, 0, 4)] + A[idx(1, 2, 4)] * B[idx(1, 1, 4)] + A[idx(2, 2, 4)] * B[idx(1, 2, 4)] + A[idx(3, 2, 4)] * B[idx(1, 3, 4)];
      const r31 = A[idx(0, 3, 4)] * B[idx(1, 0, 4)] + A[idx(1, 3, 4)] * B[idx(1, 1, 4)] + A[idx(2, 3, 4)] * B[idx(1, 2, 4)] + A[idx(3, 3, 4)] * B[idx(1, 3, 4)];
      const r02 = A[idx(0, 0, 4)] * B[idx(2, 0, 4)] + A[idx(1, 0, 4)] * B[idx(2, 1, 4)] + A[idx(2, 0, 4)] * B[idx(2, 2, 4)] + A[idx(3, 0, 4)] * B[idx(2, 3, 4)];
      const r12 = A[idx(0, 1, 4)] * B[idx(2, 0, 4)] + A[idx(1, 1, 4)] * B[idx(2, 1, 4)] + A[idx(2, 1, 4)] * B[idx(2, 2, 4)] + A[idx(3, 1, 4)] * B[idx(2, 3, 4)];
      const r22 = A[idx(0, 2, 4)] * B[idx(2, 0, 4)] + A[idx(1, 2, 4)] * B[idx(2, 1, 4)] + A[idx(2, 2, 4)] * B[idx(2, 2, 4)] + A[idx(3, 2, 4)] * B[idx(2, 3, 4)];
      const r32 = A[idx(0, 3, 4)] * B[idx(2, 0, 4)] + A[idx(1, 3, 4)] * B[idx(2, 1, 4)] + A[idx(2, 3, 4)] * B[idx(2, 2, 4)] + A[idx(3, 3, 4)] * B[idx(2, 3, 4)];
      const r03 = A[idx(0, 0, 4)] * B[idx(3, 0, 4)] + A[idx(1, 0, 4)] * B[idx(3, 1, 4)] + A[idx(2, 0, 4)] * B[idx(3, 2, 4)] + A[idx(3, 0, 4)] * B[idx(3, 3, 4)];
      const r13 = A[idx(0, 1, 4)] * B[idx(3, 0, 4)] + A[idx(1, 1, 4)] * B[idx(3, 1, 4)] + A[idx(2, 1, 4)] * B[idx(3, 2, 4)] + A[idx(3, 1, 4)] * B[idx(3, 3, 4)];
      const r23 = A[idx(0, 2, 4)] * B[idx(3, 0, 4)] + A[idx(1, 2, 4)] * B[idx(3, 1, 4)] + A[idx(2, 2, 4)] * B[idx(3, 2, 4)] + A[idx(3, 2, 4)] * B[idx(3, 3, 4)];
      const r33 = A[idx(0, 3, 4)] * B[idx(3, 0, 4)] + A[idx(1, 3, 4)] * B[idx(3, 1, 4)] + A[idx(2, 3, 4)] * B[idx(3, 2, 4)] + A[idx(3, 3, 4)] * B[idx(3, 3, 4)];
      out[idx(0, 0, 4)] = r00; out[idx(0, 1, 4)] = r10; out[idx(0, 2, 4)] = r20; out[idx(0, 3, 4)] = r30;
      out[idx(1, 0, 4)] = r01; out[idx(1, 1, 4)] = r11; out[idx(1, 2, 4)] = r21; out[idx(1, 3, 4)] = r31;
      out[idx(2, 0, 4)] = r02; out[idx(2, 1, 4)] = r12; out[idx(2, 2, 4)] = r22; out[idx(2, 3, 4)] = r32;
      out[idx(3, 0, 4)] = r03; out[idx(3, 1, 4)] = r13; out[idx(3, 2, 4)] = r23; out[idx(3, 3, 4)] = r33;
      return out;
    },
    fromTranslation(t, out) {
      if (!need(out, 16)) return out;
      matIdentity(4, out);
      out[idx(3, 0, 4)] = t[0]; out[idx(3, 1, 4)] = t[1]; out[idx(3, 2, 4)] = t[2];
      return out;
    },
    fromScale(s, out) {
      if (!need(out, 16)) return out;
      matIdentity(4, out);
      out[idx(0, 0, 4)] = s[0]; out[idx(1, 1, 4)] = s[1]; out[idx(2, 2, 4)] = s[2];
      return out;
    },
    fromQuat(qIn, out) {
      if (!need(out, 16)) return out;
      // normalize into S[0..3]
      const l = Math.hypot(qIn[0], qIn[1], qIn[2], qIn[3]);
      const inv = l > 0 && isFin(l) ? 1 / l : 1;
      const tmp = S;
      tmp[0] = qIn[0] * inv; tmp[1] = qIn[1] * inv; tmp[2] = qIn[2] * inv; tmp[3] = qIn[3] * inv;
      const x = F("PB_QUAT_WXYZ") ? tmp[1] : tmp[0];
      const y = F("PB_QUAT_WXYZ") ? tmp[2] : tmp[1];
      const z = F("PB_QUAT_WXYZ") ? tmp[3] : tmp[2];
      const w = F("PB_QUAT_WXYZ") ? tmp[0] : tmp[3];
      matIdentity(4, out);
      out[idx(0, 0, 4)] = 1 - 2 * (y * y + z * z);
      out[idx(0, 1, 4)] = 2 * (x * y + w * z);
      out[idx(0, 2, 4)] = 2 * (x * z - w * y);
      out[idx(1, 0, 4)] = 2 * (x * y - w * z);
      out[idx(1, 1, 4)] = 1 - 2 * (x * x + z * z);
      out[idx(1, 2, 4)] = 2 * (y * z + w * x);
      out[idx(2, 0, 4)] = 2 * (x * z + w * y);
      out[idx(2, 1, 4)] = 2 * (y * z - w * x);
      out[idx(2, 2, 4)] = 1 - 2 * (x * x + y * y);
      return out;
    },
    invert(m, out) {
      if (!need(out, 16)) return false;
      // Same cofactor expansion as SplazeRender (storage-order destructure of column-major).
      // When PB_ROW_MAJOR, use the idx() addressing so invert stays consistent with multiply.
      const a00 = m[idx(0, 0, 4)], a01 = m[idx(0, 1, 4)], a02 = m[idx(0, 2, 4)], a03 = m[idx(0, 3, 4)];
      const a10 = m[idx(1, 0, 4)], a11 = m[idx(1, 1, 4)], a12 = m[idx(1, 2, 4)], a13 = m[idx(1, 3, 4)];
      const a20 = m[idx(2, 0, 4)], a21 = m[idx(2, 1, 4)], a22 = m[idx(2, 2, 4)], a23 = m[idx(2, 3, 4)];
      const a30 = m[idx(3, 0, 4)], a31 = m[idx(3, 1, 4)], a32 = m[idx(3, 2, 4)], a33 = m[idx(3, 3, 4)];
      const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10, b03 = a01 * a12 - a02 * a11;
      const b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12, b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30;
      const b08 = a20 * a33 - a23 * a30, b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
      const det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
      if (!det || !isFin(det)) {
        if (F("PB_INVERT_NAN")) { for (let i = 0; i < 16; i++) out[i] = 0 / 0; return false; }
        return false;
      }
      const d = 1 / det;
      // Write into T16 first so a failed path never clobbers out; also alias-safe.
      T16[idx(0, 0, 4)] = (a11 * b11 - a12 * b10 + a13 * b09) * d;
      T16[idx(0, 1, 4)] = (a02 * b10 - a01 * b11 - a03 * b09) * d;
      T16[idx(0, 2, 4)] = (a31 * b05 - a32 * b04 + a33 * b03) * d;
      T16[idx(0, 3, 4)] = (a22 * b04 - a21 * b05 - a23 * b03) * d;
      T16[idx(1, 0, 4)] = (a12 * b08 - a10 * b11 - a13 * b07) * d;
      T16[idx(1, 1, 4)] = (a00 * b11 - a02 * b08 + a03 * b07) * d;
      T16[idx(1, 2, 4)] = (a32 * b02 - a30 * b05 - a33 * b01) * d;
      T16[idx(1, 3, 4)] = (a20 * b05 - a22 * b02 + a23 * b01) * d;
      T16[idx(2, 0, 4)] = (a10 * b10 - a11 * b08 + a13 * b06) * d;
      T16[idx(2, 1, 4)] = (a01 * b08 - a00 * b10 - a03 * b06) * d;
      T16[idx(2, 2, 4)] = (a30 * b04 - a31 * b02 + a33 * b00) * d;
      T16[idx(2, 3, 4)] = (a21 * b02 - a20 * b04 - a23 * b00) * d;
      T16[idx(3, 0, 4)] = (a11 * b07 - a10 * b09 - a12 * b06) * d;
      T16[idx(3, 1, 4)] = (a00 * b09 - a01 * b07 + a02 * b06) * d;
      T16[idx(3, 2, 4)] = (a31 * b01 - a30 * b03 - a32 * b00) * d;
      T16[idx(3, 3, 4)] = (a20 * b03 - a21 * b01 + a22 * b00) * d;
      for (let i = 0; i < 16; i++) out[i] = T16[i];
      return out;
    },
    transpose(m, out) {
      if (!need(out, 16)) return out;
      for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) U16[idx(r, c, 4)] = m[idx(c, r, 4)];
      for (let i = 0; i < 16; i++) out[i] = U16[i];
      return out;
    },
    transformPoint(m, p, out) {
      if (!need(out, 3)) return out;
      const x = p[0], y = p[1], z = p[2];
      const w = m[idx(0, 3, 4)] * x + m[idx(1, 3, 4)] * y + m[idx(2, 3, 4)] * z + m[idx(3, 3, 4)];
      if (!w || !isFin(w)) {
        if (isFin(w) && w === 0) { /* avoid Inf */ }
        out[0] = 0; out[1] = 0; out[2] = 0;
        return out;
      }
      const inv = 1 / w;
      out[0] = (m[idx(0, 0, 4)] * x + m[idx(1, 0, 4)] * y + m[idx(2, 0, 4)] * z + m[idx(3, 0, 4)]) * inv;
      out[1] = (m[idx(0, 1, 4)] * x + m[idx(1, 1, 4)] * y + m[idx(2, 1, 4)] * z + m[idx(3, 1, 4)]) * inv;
      out[2] = (m[idx(0, 2, 4)] * x + m[idx(1, 2, 4)] * y + m[idx(2, 2, 4)] * z + m[idx(3, 2, 4)]) * inv;
      return out;
    },
    transformDir(m, v, out) {
      if (!need(out, 3)) return out;
      const x = v[0], y = v[1], z = v[2];
      out[0] = m[idx(0, 0, 4)] * x + m[idx(1, 0, 4)] * y + m[idx(2, 0, 4)] * z;
      out[1] = m[idx(0, 1, 4)] * x + m[idx(1, 1, 4)] * y + m[idx(2, 1, 4)] * z;
      out[2] = m[idx(0, 2, 4)] * x + m[idx(1, 2, 4)] * y + m[idx(2, 2, 4)] * z;
      return out;
    },
    transformVec4(m, v, out) {
      if (!need(out, 4)) return out;
      const x = v[0], y = v[1], z = v[2], w = v[3];
      const o0 = m[idx(0, 0, 4)] * x + m[idx(1, 0, 4)] * y + m[idx(2, 0, 4)] * z + m[idx(3, 0, 4)] * w;
      const o1 = m[idx(0, 1, 4)] * x + m[idx(1, 1, 4)] * y + m[idx(2, 1, 4)] * z + m[idx(3, 1, 4)] * w;
      const o2 = m[idx(0, 2, 4)] * x + m[idx(1, 2, 4)] * y + m[idx(2, 2, 4)] * z + m[idx(3, 2, 4)] * w;
      const o3 = m[idx(0, 3, 4)] * x + m[idx(1, 3, 4)] * y + m[idx(2, 3, 4)] * z + m[idx(3, 3, 4)] * w;
      out[0] = o0; out[1] = o1; out[2] = o2; out[3] = o3;
      return out;
    },
    det3(m) {
      const a00 = m[idx(0, 0, 4)], a01 = m[idx(0, 1, 4)], a02 = m[idx(0, 2, 4)];
      const a10 = m[idx(1, 0, 4)], a11 = m[idx(1, 1, 4)], a12 = m[idx(1, 2, 4)];
      const a20 = m[idx(2, 0, 4)], a21 = m[idx(2, 1, 4)], a22 = m[idx(2, 2, 4)];
      return a00 * (a11 * a22 - a21 * a12) - a10 * (a01 * a22 - a21 * a02) + a20 * (a01 * a12 - a11 * a02);
    }
  };

  function composeTRS(t, r, s, out) {
    if (!need(out, 16)) return out;
    WT[0] = t && t.length ? t[0] : 0;
    WT[1] = t && t.length > 1 ? t[1] : 0;
    WT[2] = t && t.length > 2 ? t[2] : 0;
    if (r && r.length >= 4) { WQ[0] = r[0]; WQ[1] = r[1]; WQ[2] = r[2]; WQ[3] = r[3]; }
    else qset(WQ, 0, 0, 0, 1);
    WS[0] = s && s.length ? s[0] : 1;
    WS[1] = s && s.length > 1 ? s[1] : 1;
    WS[2] = s && s.length > 2 ? s[2] : 1;
    mat4.fromQuat(WQ, out);
    const sx = WS[0], sy = WS[1], sz = WS[2];
    out[idx(0, 0, 4)] *= sx; out[idx(0, 1, 4)] *= sx; out[idx(0, 2, 4)] *= sx;
    out[idx(1, 0, 4)] *= sy; out[idx(1, 1, 4)] *= sy; out[idx(1, 2, 4)] *= sy;
    out[idx(2, 0, 4)] *= sz; out[idx(2, 1, 4)] *= sz; out[idx(2, 2, 4)] *= sz;
    out[idx(3, 0, 4)] = WT[0]; out[idx(3, 1, 4)] = WT[1]; out[idx(3, 2, 4)] = WT[2];
    return out;
  }

  function lookAt(eye, at, out, up) {
    if (!need(out, 16)) return false;
    const upIn = up && up.length >= 3 ? up : UP;
    // z = normalize(eye - at)  (RH, camera looks down -Z). PB_LEFT_HANDED: at - eye.
    let zx, zy, zz;
    if (F("PB_LEFT_HANDED")) { zx = at[0] - eye[0]; zy = at[1] - eye[1]; zz = at[2] - eye[2]; }
    else { zx = eye[0] - at[0]; zy = eye[1] - at[1]; zz = eye[2] - at[2]; }
    const zl = Math.hypot(zx, zy, zz);
    if (!(zl > 0) || !isFin(zl)) return false;
    zx /= zl; zy /= zl; zz /= zl;
    // x = normalize(cross(up, z)); left-handed: cross(z, up)
    let xx, xy, xz;
    if (F("PB_LEFT_HANDED")) {
      xx = zy * upIn[2] - zz * upIn[1];
      xy = zz * upIn[0] - zx * upIn[2];
      xz = zx * upIn[1] - zy * upIn[0];
    } else {
      xx = upIn[1] * zz - upIn[2] * zy;
      xy = upIn[2] * zx - upIn[0] * zz;
      xz = upIn[0] * zy - upIn[1] * zx;
    }
    let xl = Math.hypot(xx, xy, xz);
    if (!(xl > 1e-6)) {
      const alt = Math.abs(zz) < 0.9 ? ALT_Z : ALT_X;
      if (F("PB_LEFT_HANDED")) {
        xx = zy * alt[2] - zz * alt[1];
        xy = zz * alt[0] - zx * alt[2];
        xz = zx * alt[1] - zy * alt[0];
      } else {
        xx = alt[1] * zz - alt[2] * zy;
        xy = alt[2] * zx - alt[0] * zz;
        xz = alt[0] * zy - alt[1] * zx;
      }
      xl = Math.hypot(xx, xy, xz);
      if (!(xl > 0)) return false;
    }
    xx /= xl; xy /= xl; xz /= xl;
    // y = cross(z, x)  (LH: cross(x, z))
    let yx, yy, yz;
    if (F("PB_LEFT_HANDED")) {
      yx = xy * zz - xz * zy;
      yy = xz * zx - xx * zz;
      yz = xx * zy - xy * zx;
    } else {
      yx = zy * xz - zz * xy;
      yy = zz * xx - zx * xz;
      yz = zx * xy - zy * xx;
    }
    matIdentity(4, out);
    out[idx(0, 0, 4)] = xx; out[idx(1, 0, 4)] = xy; out[idx(2, 0, 4)] = xz;
    out[idx(0, 1, 4)] = yx; out[idx(1, 1, 4)] = yy; out[idx(2, 1, 4)] = yz;
    out[idx(0, 2, 4)] = zx; out[idx(1, 2, 4)] = zy; out[idx(2, 2, 4)] = zz;
    out[idx(3, 0, 4)] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
    out[idx(3, 1, 4)] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
    out[idx(3, 2, 4)] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
    return out;
  }

  function perspective(fovy, aspect, near, far, out) {
    if (!need(out, 16)) return false;
    if (!(near > 0) || !(far > near) || far / near > EPS.farNearMax) return false;
    if (!(fovy > 0) || !(aspect > 0) || !isFin(fovy) || !isFin(aspect)) return false;
    const f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
    for (let i = 0; i < 16; i++) out[i] = 0;
    out[idx(0, 0, 4)] = f / aspect;
    out[idx(1, 1, 4)] = f;
    out[idx(2, 2, 4)] = (far + near) * nf;
    out[idx(2, 3, 4)] = -1;
    out[idx(3, 2, 4)] = 2 * far * near * nf;
    return out;
  }

  function ortho(l, r, b, t, n, f, out) {
    if (!need(out, 16)) return false;
    const dw = r - l, dh = t - b, dd = f - n;
    if (!dw || !dh || !dd || !isFin(dw) || !isFin(dh) || !isFin(dd)) return false;
    for (let i = 0; i < 16; i++) out[i] = 0;
    out[idx(0, 0, 4)] = 2 / dw;
    out[idx(1, 1, 4)] = 2 / dh;
    out[idx(2, 2, 4)] = -2 / dd;
    out[idx(3, 0, 4)] = -(r + l) / dw;
    out[idx(3, 1, 4)] = -(t + b) / dh;
    out[idx(3, 2, 4)] = -(f + n) / dd;
    out[idx(3, 3, 4)] = 1;
    return out;
  }

  // ------------------------------------------------------------------ RNG
  function makeRng(seed) {
    let s = seed >>> 0;
    if (F("PB_SEED0_BUMP") && s === 0) s = 1;
    if (F("PB_UNSEEDED_RANDOM")) {
      const rng = () => Math.random();
      if (!F("PB_MULBERRY_NO_STATE")) {
        rng.state = () => 0;
        rng.setState = () => {};
      }
      return rng;
    }
    const inc = F("PB_MULBERRY_STREAM") ? 0x9E3779B9 : 0x6D2B79F5;
    const rng = mulberry32(s);
    if (F("PB_MULBERRY_STREAM")) {
      // rebuild with a different increment so the stream diverges
      let a = s >>> 0;
      const bad = function () {
        a |= 0;
        a = (a + inc) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
      if (!F("PB_MULBERRY_NO_STATE")) {
        bad.state = () => a >>> 0;
        bad.setState = (st) => { a = st >>> 0; };
      }
      return bad;
    }
    if (F("PB_MULBERRY_NO_STATE")) {
      const bare = function () { return rng(); };
      return bare;
    }
    return rng;
  }

  // ------------------------------------------------------------------ collision helpers
  const SLACK = EPS.overlap;

  function miss(hit) {
    if (hit) { hit.hit = false; hit.t = Infinity; }
    return hit || false;
  }
  function writeHit(hit, t, px, py, pz, nx, ny, nz) {
    if (!hit) return true;
    hit.hit = true;
    hit.t = t;
    if (hit.point && hit.point.length >= 3) { hit.point[0] = px; hit.point[1] = py; hit.point[2] = pz; }
    if (hit.normal && hit.normal.length >= 3) { hit.normal[0] = nx; hit.normal[1] = ny; hit.normal[2] = nz; }
    return hit;
  }

  function planeDist(pl, p) {
    const d = pl[0] * p[0] + pl[1] * p[1] + pl[2] * p[2] + pl[3];
    return F("PB_PLANE_SIGN") ? -d : d;
  }
  function planeDist2(pl, p) {
    const d = pl[0] * p[0] + pl[1] * p[1] + pl[2];
    return F("PB_PLANE_SIGN") ? -d : d;
  }

  function overlapAabb(minA, maxA, minB, maxB) {
    const dim = minA.length >= 3 && minB.length >= 3 ? 3 : 2;
    for (let i = 0; i < dim; i++) {
      if (minA[i] > maxB[i] + SLACK || minB[i] > maxA[i] + SLACK) return false;
    }
    return true;
  }

  function overlapSphere(cA, rA, cB, rB) {
    let r = F("PB_SPHERE_RADII") ? (rA /* forget rB, or forget square below */) : (rA + rB);
    const dx = cA[0] - cB[0], dy = cA[1] - cB[1], dz = (cA[2] || 0) - (cB[2] || 0);
    const d2 = dx * dx + dy * dy + dz * dz;
    if (F("PB_SPHERE_RADII")) {
      // uses rA only, and compares against r (not r^2) — both classic mistakes; rA vs d2 is enough to miss
      return d2 <= rA * rA + SLACK; // ignores rB
    }
    return d2 <= r * r + SLACK;
  }

  function closestOnSeg(px, py, pz, ax, ay, az, bx, by, bz, out, oi) {
    const abx = bx - ax, aby = by - ay, abz = bz - az;
    const ab2 = abx * abx + aby * aby + abz * abz;
    let t = 0;
    if (ab2 > 0) {
      t = ((px - ax) * abx + (py - ay) * aby + (pz - az) * abz) / ab2;
      if (t < 0) t = 0; else if (t > 1) t = 1;
    }
    out[oi] = ax + t * abx; out[oi + 1] = ay + t * aby; out[oi + 2] = az + t * abz;
    return t;
  }

  function overlapCapsule(a1, b1, r1, a2, b2, r2) {
    if (F("PB_CAPSULE_AS_SPHERE")) {
      // midpoint spheres only
      const c1x = (a1[0] + b1[0]) * 0.5, c1y = (a1[1] + b1[1]) * 0.5, c1z = (a1[2] + b1[2]) * 0.5;
      const c2x = (a2[0] + b2[0]) * 0.5, c2y = (a2[1] + b2[1]) * 0.5, c2z = (a2[2] + b2[2]) * 0.5;
      const dx = c1x - c2x, dy = c1y - c2y, dz = c1z - c2z;
      const r = r1 + r2;
      return dx * dx + dy * dy + dz * dz <= r * r + SLACK;
    }
    // closest points on the two segments (Ericson)
    const p1x = a1[0], p1y = a1[1], p1z = a1[2], q1x = b1[0], q1y = b1[1], q1z = b1[2];
    const p2x = a2[0], p2y = a2[1], p2z = a2[2], q2x = b2[0], q2y = b2[1], q2z = b2[2];
    const d1x = q1x - p1x, d1y = q1y - p1y, d1z = q1z - p1z;
    const d2x = q2x - p2x, d2y = q2y - p2y, d2z = q2z - p2z;
    const rx = p1x - p2x, ry = p1y - p2y, rz = p1z - p2z;
    const a = d1x * d1x + d1y * d1y + d1z * d1z;
    const e = d2x * d2x + d2y * d2y + d2z * d2z;
    const f = d2x * rx + d2y * ry + d2z * rz;
    const b = d1x * d2x + d1y * d2y + d1z * d2z;
    const c = d1x * rx + d1y * ry + d1z * rz;
    const EPSA = 1e-18;
    let s, t;
    if (a <= EPSA && e <= EPSA) { s = 0; t = 0; }
    else if (a <= EPSA) { s = 0; t = f / e; t = t < 0 ? 0 : t > 1 ? 1 : t; }
    else if (e <= EPSA) { t = 0; s = -c / a; s = s < 0 ? 0 : s > 1 ? 1 : s; }
    else {
      const denom = a * e - b * b;
      s = denom !== 0 ? (b * f - c * e) / denom : 0;
      s = s < 0 ? 0 : s > 1 ? 1 : s;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = -c / a; s = s < 0 ? 0 : s > 1 ? 1 : s; }
      else if (t > 1) { t = 1; s = (b - c) / a; s = s < 0 ? 0 : s > 1 ? 1 : s; }
    }
    const dx = (p1x + d1x * s) - (p2x + d2x * t);
    const dy = (p1y + d1y * s) - (p2y + d2y * t);
    const dz = (p1z + d1z * s) - (p2z + d2z * t);
    const r = r1 + r2;
    return dx * dx + dy * dy + dz * dz <= r * r + SLACK;
  }

  function overlapSphereCapsule(c, r, a, b, cr) {
    if (F("PB_CAPSULE_AS_SPHERE")) {
      const mx = (a[0] + b[0]) * 0.5, my = (a[1] + b[1]) * 0.5, mz = (a[2] + b[2]) * 0.5;
      return overlapSphere(c, r, [mx, my, mz], cr);
    }
    closestOnSeg(c[0], c[1], c[2], a[0], a[1], a[2], b[0], b[1], b[2], S, 0);
    const dx = c[0] - S[0], dy = c[1] - S[1], dz = c[2] - S[2];
    const rad = r + cr;
    return dx * dx + dy * dy + dz * dz <= rad * rad + SLACK;
  }

  // axis is column-major 3x3 (or 9 floats): columns are the OBB axes (unit).
  function obbWorldAabbExtents(axis, e, out) {
    // support: sum |axis_i| * e_i  (row r)
    for (let r = 0; r < 3; r++) {
      out[r] = Math.abs(axis[idx(0, r, 3)]) * e[0] + Math.abs(axis[idx(1, r, 3)]) * e[1] + Math.abs(axis[idx(2, r, 3)]) * e[2];
    }
    return out;
  }

  function overlapObb(cA, axisA, eA, cB, axisB, eB) {
    if (F("PB_OBB_AS_AABB")) {
      // ignore orientation: treat as world AABBs of center ± extents (not even tight AABB)
      S[0] = cA[0] - eA[0]; S[1] = cA[1] - eA[1]; S[2] = cA[2] - eA[2];
      S[3] = cA[0] + eA[0]; S[4] = cA[1] + eA[1]; S[5] = cA[2] + eA[2];
      S[6] = cB[0] - eB[0]; S[7] = cB[1] - eB[1]; S[8] = cB[2] - eB[2];
      S[9] = cB[0] + eB[0]; S[10] = cB[1] + eB[1]; S[11] = cB[2] + eB[2];
      return overlapAabb(W0, W1, W2, W3);
    }
    // SAT, 15 axes. R[i][j] = axisA_i · axisB_j. Temps live in SAT, never in S, so callers can pass views of S.
    const R = SAT; // 0..8
    const absR = SAT; // 9..17 for absR
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        const d = axisA[idx(i, 0, 3)] * axisB[idx(j, 0, 3)] + axisA[idx(i, 1, 3)] * axisB[idx(j, 1, 3)] + axisA[idx(i, 2, 3)] * axisB[idx(j, 2, 3)];
        R[i * 3 + j] = d;
        absR[9 + i * 3 + j] = Math.abs(d) + 1e-15;
      }
    }
    const tx = cB[0] - cA[0], ty = cB[1] - cA[1], tz = cB[2] - cA[2];
    const t0 = tx * axisA[idx(0, 0, 3)] + ty * axisA[idx(0, 1, 3)] + tz * axisA[idx(0, 2, 3)];
    const t1 = tx * axisA[idx(1, 0, 3)] + ty * axisA[idx(1, 1, 3)] + tz * axisA[idx(1, 2, 3)];
    const t2 = tx * axisA[idx(2, 0, 3)] + ty * axisA[idx(2, 1, 3)] + tz * axisA[idx(2, 2, 3)];
    // A's axes
    for (let i = 0; i < 3; i++) {
      const t = i === 0 ? t0 : i === 1 ? t1 : t2;
      const ra = eA[i];
      const rb = eB[0] * absR[9 + i * 3] + eB[1] * absR[9 + i * 3 + 1] + eB[2] * absR[9 + i * 3 + 2];
      if (Math.abs(t) > ra + rb + SLACK) return false;
    }
    // B's axes
    for (let j = 0; j < 3; j++) {
      const t = t0 * R[j] + t1 * R[3 + j] + t2 * R[6 + j];
      const ra = eA[0] * absR[9 + j] + eA[1] * absR[9 + 3 + j] + eA[2] * absR[9 + 6 + j];
      const rb = eB[j];
      if (Math.abs(t) > ra + rb + SLACK) return false;
    }
    // Cross products A_i x B_j
    for (let i = 0; i < 3; i++) {
      const i1 = (i + 1) % 3, i2 = (i + 2) % 3;
      for (let j = 0; j < 3; j++) {
        const j1 = (j + 1) % 3, j2 = (j + 2) % 3;
        const t = Math.abs(t0 * (i === 0 ? 0 : i === 1 ? -R[6 + j] : R[3 + j]) +
          t1 * (i === 0 ? R[6 + j] : i === 1 ? 0 : -R[j]) +
          t2 * (i === 0 ? -R[3 + j] : i === 1 ? R[j] : 0));
        // cleaner:
        const tt = Math.abs(
          (i === 0 ? (t1 * R[6 + j] - t2 * R[3 + j]) : 0) +
          (i === 1 ? (t2 * R[j] - t0 * R[6 + j]) : 0) +
          (i === 2 ? (t0 * R[3 + j] - t1 * R[j]) : 0)
        );
        const ra = eA[i1] * absR[9 + i2 * 3 + j] + eA[i2] * absR[9 + i1 * 3 + j];
        const rb = eB[j1] * absR[9 + i * 3 + j2] + eB[j2] * absR[9 + i * 3 + j1];
        if (tt > ra + rb + SLACK) return false;
      }
    }
    return true;
  }

  const IAXIS = new Float64Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);

  function aabbAsObb(min, max, cOut, eOut) {
    eOut[0] = (max[0] - min[0]) * 0.5; eOut[1] = (max[1] - min[1]) * 0.5; eOut[2] = (max[2] - min[2]) * 0.5;
    cOut[0] = (max[0] + min[0]) * 0.5; cOut[1] = (max[1] + min[1]) * 0.5; cOut[2] = (max[2] + min[2]) * 0.5;
  }

  function overlapAabbObb(min, max, c, axis, e) {
    aabbAsObb(min, max, WC, WE);
    return overlapObb(WC, IAXIS, WE, c, axis, e);
  }

  function closestOnAabb(p, min, max, out) {
    if (!need(out, p.length >= 3 ? 3 : 2)) return false;
    const n = p.length >= 3 && min.length >= 3 ? 3 : 2;
    if (F("PB_CLOSEST_UNCLAMPED")) {
      for (let i = 0; i < n; i++) out[i] = p[i];
      return out;
    }
    for (let i = 0; i < n; i++) {
      let v = p[i];
      if (v < min[i]) v = min[i]; else if (v > max[i]) v = max[i];
      out[i] = v;
    }
    if (n === 2 && out.length > 2) out[2] = 0;
    return out;
  }

  function closestOnSphere(p, c, r, out) {
    if (!need(out, 3)) return false;
    const dx = p[0] - c[0], dy = p[1] - c[1], dz = (p[2] || 0) - (c[2] || 0);
    const d2 = dx * dx + dy * dy + dz * dz;
    if (F("PB_CLOSEST_UNCLAMPED")) {
      // always return the center, never the surface / interior clamp
      out[0] = c[0]; out[1] = c[1]; out[2] = c[2] || 0;
      return out;
    }
    if (d2 <= r * r) { // inside solid → p itself
      out[0] = p[0]; out[1] = p[1]; out[2] = p[2] || 0;
      return out;
    }
    const d = Math.sqrt(d2);
    if (!(d > 0)) { out[0] = c[0] + r; out[1] = c[1]; out[2] = c[2] || 0; return out; }
    const k = r / d;
    out[0] = c[0] + dx * k; out[1] = c[1] + dy * k; out[2] = (c[2] || 0) + dz * k;
    return out;
  }

  function closestOnCapsule(p, a, b, r, out) {
    if (!need(out, 3)) return false;
    if (F("PB_CAPSULE_AS_SPHERE")) {
      const mx = (a[0] + b[0]) * 0.5, my = (a[1] + b[1]) * 0.5, mz = (a[2] + b[2]) * 0.5;
      return closestOnSphere(p, [mx, my, mz], r, out);
    }
    if (F("PB_CLOSEST_UNCLAMPED")) {
      out[0] = p[0]; out[1] = p[1]; out[2] = p[2];
      return out;
    }
    closestOnSeg(p[0], p[1], p[2], a[0], a[1], a[2], b[0], b[1], b[2], S, 0);
    const dx = p[0] - S[0], dy = p[1] - S[1], dz = p[2] - S[2];
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 <= r * r) { out[0] = p[0]; out[1] = p[1]; out[2] = p[2]; return out; }
    const d = Math.sqrt(d2);
    if (!(d > 0)) { out[0] = S[0] + r; out[1] = S[1]; out[2] = S[2]; return out; }
    const k = r / d;
    out[0] = S[0] + dx * k; out[1] = S[1] + dy * k; out[2] = S[2] + dz * k;
    return out;
  }

  function closestOnObb(p, c, axis, e, out) {
    if (!need(out, 3)) return false;
    if (F("PB_OBB_AS_AABB")) {
      S[0] = c[0] - e[0]; S[1] = c[1] - e[1]; S[2] = c[2] - e[2];
      S[3] = c[0] + e[0]; S[4] = c[1] + e[1]; S[5] = c[2] + e[2];
      return closestOnAabb(p, W0, W1, out);
    }
    if (F("PB_CLOSEST_UNCLAMPED")) { out[0] = p[0]; out[1] = p[1]; out[2] = p[2]; return out; }
    const dx = p[0] - c[0], dy = p[1] - c[1], dz = p[2] - c[2];
    let qx = c[0], qy = c[1], qz = c[2];
    for (let i = 0; i < 3; i++) {
      let k = dx * axis[idx(i, 0, 3)] + dy * axis[idx(i, 1, 3)] + dz * axis[idx(i, 2, 3)];
      if (k > e[i]) k = e[i]; else if (k < -e[i]) k = -e[i];
      qx += axis[idx(i, 0, 3)] * k; qy += axis[idx(i, 1, 3)] * k; qz += axis[idx(i, 2, 3)] * k;
    }
    out[0] = qx; out[1] = qy; out[2] = qz;
    return out;
  }

  function closestOnPlane(p, pl, out) {
    if (!need(out, 3)) return false;
    const nx = pl[0], ny = pl[1], nz = pl[2];
    const nlen = Math.hypot(nx, ny, nz);
    if (!(nlen > 0)) return false;
    const d = planeDist(pl, p) / nlen; // signed distance (already may be flipped)
    if (F("PB_CLOSEST_UNCLAMPED")) { out[0] = p[0]; out[1] = p[1]; out[2] = p[2]; return out; }
    const inv = 1 / nlen;
    out[0] = p[0] - nx * inv * d;
    out[1] = p[1] - ny * inv * d;
    out[2] = p[2] - nz * inv * d;
    return out;
  }

  function overlapSphereObb(c, r, oc, axis, e) {
    closestOnObb(c, oc, axis, e, W7);
    const dx = c[0] - W7[0], dy = c[1] - W7[1], dz = c[2] - W7[2];
    return dx * dx + dy * dy + dz * dz <= r * r + SLACK;
  }

  function overlapSphereAabb(c, r, min, max) {
    closestOnAabb(c, min, max, W7);
    const dx = c[0] - W7[0], dy = c[1] - W7[1], dz = (c[2] || 0) - (W7[2] || 0);
    return dx * dx + dy * dy + dz * dz <= r * r + SLACK;
  }

  function dist2PointAabb(px, py, pz, minx, miny, minz, maxx, maxy, maxz) {
    let dx = 0, dy = 0, dz = 0;
    if (px < minx) dx = minx - px; else if (px > maxx) dx = px - maxx;
    if (py < miny) dy = miny - py; else if (py > maxy) dy = py - maxy;
    if (pz < minz) dz = minz - pz; else if (pz > maxz) dz = pz - maxz;
    return dx * dx + dy * dy + dz * dz;
  }

  // Exact squared distance from a segment to an AABB. Split the segment at the
  // six supporting planes (27 Voronoi regions); in each piece dist² is a
  // quadratic whose minimum is at an endpoint or a single critical t.
  function dist2SegAabb(ax, ay, az, bx, by, bz, minx, miny, minz, maxx, maxy, maxz) {
    const d2a = dist2PointAabb(ax, ay, az, minx, miny, minz, maxx, maxy, maxz);
    const d2b = dist2PointAabb(bx, by, bz, minx, miny, minz, maxx, maxy, maxz);
    if (d2a === 0 || d2b === 0) return 0;
    const dx = bx - ax, dy = by - ay, dz = bz - az;
    let n = 0;
    CUTS[n++] = 0;
    CUTS[n++] = 1;
    if (Math.abs(dx) >= 1e-15) {
      let t = (minx - ax) / dx; if (t > 1e-15 && t < 1 - 1e-15) CUTS[n++] = t;
      t = (maxx - ax) / dx; if (t > 1e-15 && t < 1 - 1e-15) CUTS[n++] = t;
    }
    if (Math.abs(dy) >= 1e-15) {
      let t = (miny - ay) / dy; if (t > 1e-15 && t < 1 - 1e-15) CUTS[n++] = t;
      t = (maxy - ay) / dy; if (t > 1e-15 && t < 1 - 1e-15) CUTS[n++] = t;
    }
    if (Math.abs(dz) >= 1e-15) {
      let t = (minz - az) / dz; if (t > 1e-15 && t < 1 - 1e-15) CUTS[n++] = t;
      t = (maxz - az) / dz; if (t > 1e-15 && t < 1 - 1e-15) CUTS[n++] = t;
    }
    for (let i = 1; i < n; i++) {
      const v = CUTS[i];
      let j = i;
      while (j > 0 && CUTS[j - 1] > v) { CUTS[j] = CUTS[j - 1]; j--; }
      CUTS[j] = v;
    }
    let best = d2a < d2b ? d2a : d2b;
    for (let i = 0; i < n - 1; i++) {
      const t0 = CUTS[i], t1 = CUTS[i + 1];
      if (t1 - t0 < 1e-15) continue;
      {
        const px = ax + dx * t0, py = ay + dy * t0, pz = az + dz * t0;
        const d2 = dist2PointAabb(px, py, pz, minx, miny, minz, maxx, maxy, maxz);
        if (d2 < best) best = d2;
        if (d2 === 0) return 0;
      }
      {
        const px = ax + dx * t1, py = ay + dy * t1, pz = az + dz * t1;
        const d2 = dist2PointAabb(px, py, pz, minx, miny, minz, maxx, maxy, maxz);
        if (d2 < best) best = d2;
        if (d2 === 0) return 0;
      }
      const tm = 0.5 * (t0 + t1);
      const px = ax + dx * tm, py = ay + dy * tm, pz = az + dz * tm;
      let num = 0, den = 0;
      if (px < minx) { num += (ax - minx) * dx; den += dx * dx; }
      else if (px > maxx) { num += (ax - maxx) * dx; den += dx * dx; }
      if (py < miny) { num += (ay - miny) * dy; den += dy * dy; }
      else if (py > maxy) { num += (ay - maxy) * dy; den += dy * dy; }
      if (pz < minz) { num += (az - minz) * dz; den += dz * dz; }
      else if (pz > maxz) { num += (az - maxz) * dz; den += dz * dz; }
      if (den > 1e-18) {
        const t = -num / den;
        if (t > t0 + 1e-15 && t < t1 - 1e-15) {
          const qx = ax + dx * t, qy = ay + dy * t, qz = az + dz * t;
          const d2 = dist2PointAabb(qx, qy, qz, minx, miny, minz, maxx, maxy, maxz);
          if (d2 < best) best = d2;
          if (d2 === 0) return 0;
        }
      }
    }
    return best;
  }

  // Planted (B1): the old 12-step clamp loop, which misses shallow-angle overlaps.
  function overlapCapsuleLocalAabbIter(ax, ay, az, bx, by, bz, ex, ey, ez, r) {
    let px = ax, py = ay, pz = az;
    for (let i = 0; i < 12; i++) {
      let qx = px, qy = py, qz = pz;
      if (qx > ex) qx = ex; else if (qx < -ex) qx = -ex;
      if (qy > ey) qy = ey; else if (qy < -ey) qy = -ey;
      if (qz > ez) qz = ez; else if (qz < -ez) qz = -ez;
      closestOnSeg(qx, qy, qz, ax, ay, az, bx, by, bz, S, 6);
      px = S[6]; py = S[7]; pz = S[8];
    }
    let qx = px, qy = py, qz = pz;
    if (qx > ex) qx = ex; else if (qx < -ex) qx = -ex;
    if (qy > ey) qy = ey; else if (qy < -ey) qy = -ey;
    if (qz > ez) qz = ez; else if (qz < -ez) qz = -ez;
    const dx = px - qx, dy = py - qy, dz = pz - qz;
    return dx * dx + dy * dy + dz * dz <= r * r + SLACK;
  }

  function overlapCapsuleAabb(a, b, r, min, max) {
    if (F("PB_CAPSULE_AS_SPHERE")) {
      WC[0] = (a[0] + b[0]) * 0.5; WC[1] = (a[1] + b[1]) * 0.5; WC[2] = (a[2] || 0) * 0.5 + (b[2] || 0) * 0.5;
      return overlapSphereAabb(WC, r, min, max);
    }
    const minx = min[0], miny = min[1], minz = min.length > 2 ? min[2] : 0;
    const maxx = max[0], maxy = max[1], maxz = max.length > 2 ? max[2] : 0;
    const ax = a[0], ay = a[1], az = a[2] || 0, bx = b[0], by = b[1], bz = b[2] || 0;
    if (F("PB_CAPSULE_BOX_LOOP")) {
      const ex = (maxx - minx) * 0.5, ey = (maxy - miny) * 0.5, ez = (maxz - minz) * 0.5;
      const cx = (minx + maxx) * 0.5, cy = (miny + maxy) * 0.5, cz = (minz + maxz) * 0.5;
      return overlapCapsuleLocalAabbIter(ax - cx, ay - cy, az - cz, bx - cx, by - cy, bz - cz, ex, ey, ez, r);
    }
    const d2 = dist2SegAabb(ax, ay, az, bx, by, bz, minx, miny, minz, maxx, maxy, maxz);
    return d2 <= r * r + SLACK;
  }

  function overlapCapsuleObb(a, b, r, c, axis, e) {
    if (F("PB_CAPSULE_AS_SPHERE")) {
      WC[0] = (a[0] + b[0]) * 0.5; WC[1] = (a[1] + b[1]) * 0.5; WC[2] = (a[2] || 0) * 0.5 + (b[2] || 0) * 0.5;
      return overlapSphereObb(WC, r, c, axis, e);
    }
    if (F("PB_OBB_AS_AABB")) {
      W0[0] = c[0] - e[0]; W0[1] = c[1] - e[1]; W0[2] = c[2] - e[2];
      W1[0] = c[0] + e[0]; W1[1] = c[1] + e[1]; W1[2] = c[2] + e[2];
      return overlapCapsuleAabb(a, b, r, W0, W1);
    }
    // Transform the segment into OBB-local coordinates (AABB [-e, e]).
    function toLocal(px, py, pz, oi) {
      const dx = px - c[0], dy = py - c[1], dz = pz - c[2];
      S[oi] = dx * axis[idx(0, 0, 3)] + dy * axis[idx(0, 1, 3)] + dz * axis[idx(0, 2, 3)];
      S[oi + 1] = dx * axis[idx(1, 0, 3)] + dy * axis[idx(1, 1, 3)] + dz * axis[idx(1, 2, 3)];
      S[oi + 2] = dx * axis[idx(2, 0, 3)] + dy * axis[idx(2, 1, 3)] + dz * axis[idx(2, 2, 3)];
    }
    toLocal(a[0], a[1], a[2] || 0, 0);
    toLocal(b[0], b[1], b[2] || 0, 3);
    const ax = S[0], ay = S[1], az = S[2], bx = S[3], by = S[4], bz = S[5];
    if (F("PB_CAPSULE_BOX_LOOP")) {
      return overlapCapsuleLocalAabbIter(ax, ay, az, bx, by, bz, e[0], e[1], e[2], r);
    }
    const d2 = dist2SegAabb(ax, ay, az, bx, by, bz, -e[0], -e[1], -e[2], e[0], e[1], e[2]);
    return d2 <= r * r + SLACK;
  }

  function overlapPlaneSphere(pl, c, r) {
    const nlen = Math.hypot(pl[0], pl[1], pl[2]);
    if (!(nlen > 0)) return false;
    const d = planeDist(pl, c) / nlen;
    return Math.abs(d) <= r + SLACK;
  }
  function overlapPlaneAabb(pl, min, max) {
    const nlen = Math.hypot(pl[0], pl[1], pl[2]);
    if (!(nlen > 0)) return false;
    // min/max of the plane function over the box
    let mn = 0, mx = 0;
    for (let i = 0; i < 3; i++) {
      const n = F("PB_PLANE_SIGN") ? -pl[i] : pl[i];
      const a = n * min[i], b = n * max[i];
      if (a < b) { mn += a; mx += b; } else { mn += b; mx += a; }
    }
    const dterm = F("PB_PLANE_SIGN") ? -pl[3] : pl[3];
    mn += dterm; mx += dterm;
    return mx >= -SLACK && mn <= SLACK;
  }
  function overlapPlaneCapsule(pl, a, b, r) {
    const nlen = Math.hypot(pl[0], pl[1], pl[2]);
    if (!(nlen > 0)) return false;
    if (F("PB_CAPSULE_AS_SPHERE")) {
      const c = [(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5];
      return overlapPlaneSphere(pl, c, r);
    }
    const da = planeDist(pl, a) / nlen, db = planeDist(pl, b) / nlen;
    const mn = Math.min(da, db) - r, mx = Math.max(da, db) + r;
    return mx >= -SLACK && mn <= SLACK;
  }
  function overlapPlaneObb(pl, c, axis, e) {
    if (F("PB_OBB_AS_AABB")) {
      S[0] = c[0] - e[0]; S[1] = c[1] - e[1]; S[2] = c[2] - e[2];
      S[3] = c[0] + e[0]; S[4] = c[1] + e[1]; S[5] = c[2] + e[2];
      return overlapPlaneAabb(pl, W0, W1);
    }
    const nlen = Math.hypot(pl[0], pl[1], pl[2]);
    if (!(nlen > 0)) return false;
    const d = planeDist(pl, c) / nlen;
    const nx = (F("PB_PLANE_SIGN") ? -pl[0] : pl[0]) / nlen;
    const ny = (F("PB_PLANE_SIGN") ? -pl[1] : pl[1]) / nlen;
    const nz = (F("PB_PLANE_SIGN") ? -pl[2] : pl[2]) / nlen;
    const ext = e[0] * Math.abs(nx * axis[idx(0, 0, 3)] + ny * axis[idx(0, 1, 3)] + nz * axis[idx(0, 2, 3)]) +
      e[1] * Math.abs(nx * axis[idx(1, 0, 3)] + ny * axis[idx(1, 1, 3)] + nz * axis[idx(1, 2, 3)]) +
      e[2] * Math.abs(nx * axis[idx(2, 0, 3)] + ny * axis[idx(2, 1, 3)] + nz * axis[idx(2, 2, 3)]);
    return Math.abs(d) <= ext + SLACK;
  }

  // ---------- rays (t is Euclidean distance, t >= 0) ----------
  function rayDir(o, d, dirOut) {
    const lx = d[0], ly = d[1], lz = d.length > 2 ? d[2] : 0;
    const len = Math.hypot(lx, ly, lz);
    if (!(len > 0) || !isFin(len)) return 0;
    dirOut[0] = lx / len; dirOut[1] = ly / len; dirOut[2] = lz / len;
    return len;
  }

  function acceptT(t) {
    if (!isFin(t)) return false;
    if (F("PB_RAY_NEGATIVE_T")) return true; // allow behind-origin hits
    return t >= -SLACK;
  }

  function raycastAabb(o, d, min, max, hit) {
    const len = rayDir(o, d, S);
    if (!len) return miss(hit);
    const dx = S[0], dy = S[1], dz = S[2];
    const ox = o[0], oy = o[1], oz = o.length > 2 ? o[2] : 0;
    const minx = min[0], miny = min[1], minz = min.length > 2 ? min[2] : 0;
    const maxx = max[0], maxy = max[1], maxz = max.length > 2 ? max[2] : 0;
    let tmin = 0, tmax = Infinity;
    let nx = 0, ny = 0, nz = 0;
    // X slab
    if (Math.abs(dx) < 1e-15) {
      if (ox < minx - SLACK || ox > maxx + SLACK) return miss(hit);
    } else {
      const inv = 1 / dx;
      let t1 = (minx - ox) * inv;
      let t2 = (maxx - ox) * inv;
      let nsign = -1;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; nsign = 1; }
      if (t1 > tmin) { tmin = t1; nx = nsign; ny = 0; nz = 0; }
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return miss(hit);
    }
    // Y slab
    if (Math.abs(dy) < 1e-15) {
      if (oy < miny - SLACK || oy > maxy + SLACK) return miss(hit);
    } else {
      const inv = 1 / dy;
      let t1 = (miny - oy) * inv;
      let t2 = (maxy - oy) * inv;
      let nsign = -1;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; nsign = 1; }
      if (t1 > tmin) { tmin = t1; nx = 0; ny = nsign; nz = 0; }
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return miss(hit);
    }
    // Z slab
    if (Math.abs(dz) < 1e-15) {
      if (oz < minz - SLACK || oz > maxz + SLACK) return miss(hit);
    } else {
      const inv = 1 / dz;
      let t1 = (minz - oz) * inv;
      let t2 = (maxz - oz) * inv;
      let nsign = -1;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; nsign = 1; }
      if (t1 > tmin) { tmin = t1; nx = 0; ny = 0; nz = nsign; }
      if (t2 < tmax) tmax = t2;
      if (tmin > tmax) return miss(hit);
    }
    let t = tmin;
    if (t < 0) {
      if (tmax < 0 && !F("PB_RAY_NEGATIVE_T")) return miss(hit);
      if (tmax >= 0) t = 0, nx = 0, ny = 0, nz = 0; // inside: t=0
      else t = tmin;
    }
    if (!acceptT(t)) return miss(hit);
    if (t < 0 && !F("PB_RAY_NEGATIVE_T")) return miss(hit);
    return writeHit(hit, t, ox + dx * t, oy + dy * t, oz + dz * t, nx, ny, nz);
  }

  function raycastSphere(o, d, c, r, hit) {
    const len = rayDir(o, d, S);
    if (!len) return miss(hit);
    const dx = S[0], dy = S[1], dz = S[2];
    const ox0 = o[0], oy0 = o[1], oz0 = o[2] || 0;
    const ox = ox0 - c[0], oy = oy0 - c[1], oz = oz0 - (c[2] || 0);
    const cc = ox * ox + oy * oy + oz * oz - r * r;
    // Origin inside or on the solid → t=0 (same convention as AABB/OBB).
    if (cc <= SLACK && !F("PB_RAY_NEGATIVE_T")) {
      return writeHit(hit, 0, ox0, oy0, oz0, 0, 0, 0);
    }
    const bb = ox * dx + oy * dy + oz * dz;
    const disc = bb * bb - cc;
    if (disc < 0) return miss(hit);
    const s = Math.sqrt(disc);
    let t = -bb - s;
    if (!acceptT(t)) t = -bb + s;
    if (!acceptT(t)) return miss(hit);
    if (t < 0 && !F("PB_RAY_NEGATIVE_T")) return miss(hit);
    const px = ox0 + dx * t, py = oy0 + dy * t, pz = oz0 + dz * t;
    let nx = px - c[0], ny = py - c[1], nz = pz - (c[2] || 0);
    const nl = Math.hypot(nx, ny, nz) || 1;
    return writeHit(hit, t, px, py, pz, nx / nl, ny / nl, nz / nl);
  }

  function raycastPlane(o, d, pl, hit) {
    const len = rayDir(o, d, S);
    if (!len) return miss(hit);
    const dx = S[0], dy = S[1], dz = S[2];
    const nlen = Math.hypot(pl[0], pl[1], pl[2]);
    if (!(nlen > 0)) return miss(hit);
    const nx = (F("PB_PLANE_SIGN") ? -pl[0] : pl[0]) / nlen;
    const ny = (F("PB_PLANE_SIGN") ? -pl[1] : pl[1]) / nlen;
    const nz = (F("PB_PLANE_SIGN") ? -pl[2] : pl[2]) / nlen;
    const denom = nx * dx + ny * dy + nz * dz;
    const dist = planeDist(pl, o) / nlen;
    if (Math.abs(denom) < 1e-15) {
      // parallel: miss unless already on the plane (t=0)
      if (Math.abs(dist) <= SLACK) return writeHit(hit, 0, o[0], o[1], o[2] || 0, nx, ny, nz);
      return miss(hit);
    }
    const t = -dist / denom;
    if (!acceptT(t)) return miss(hit);
    if (t < 0 && !F("PB_RAY_NEGATIVE_T")) return miss(hit);
    return writeHit(hit, t, o[0] + dx * t, o[1] + dy * t, (o[2] || 0) + dz * t, nx, ny, nz);
  }

  function raycastCapsule(o, d, a, b, r, hit) {
    if (F("PB_CAPSULE_AS_SPHERE")) {
      W3[0] = (a[0] + b[0]) * 0.5; W3[1] = (a[1] + b[1]) * 0.5; W3[2] = ((a[2] || 0) + (b[2] || 0)) * 0.5;
      return raycastSphere(o, d, W3, r, hit);
    }
    const len = rayDir(o, d, S);
    if (!len) return miss(hit);
    const dx = S[0], dy = S[1], dz = S[2];
    const ox = o[0], oy = o[1], oz = o[2] || 0;
    // Origin inside the capsule → t=0 (same convention as AABB/OBB/sphere).
    // closestOnSeg writes S[6..8]; dir already copied to locals.
    closestOnSeg(ox, oy, oz, a[0], a[1], a[2] || 0, b[0], b[1], b[2] || 0, S, 6);
    const idx2 = (ox - S[6]) * (ox - S[6]) + (oy - S[7]) * (oy - S[7]) + (oz - S[8]) * (oz - S[8]);
    if (idx2 <= r * r + SLACK && !F("PB_RAY_NEGATIVE_T")) {
      return writeHit(hit, 0, ox, oy, oz, 0, 0, 0);
    }
    let best = Infinity, hx, hy, hz, bnx, bny, bnz, found = false;
    const tmpHit = HIT1;
    if (raycastSphere(o, d, a, r, tmpHit) && tmpHit.hit && acceptT(tmpHit.t) && tmpHit.t < best) {
      best = tmpHit.t; hx = tmpHit.point[0]; hy = tmpHit.point[1]; hz = tmpHit.point[2];
      bnx = tmpHit.normal[0]; bny = tmpHit.normal[1]; bnz = tmpHit.normal[2]; found = true;
    }
    if (raycastSphere(o, d, b, r, tmpHit) && tmpHit.hit && acceptT(tmpHit.t) && tmpHit.t < best) {
      best = tmpHit.t; hx = tmpHit.point[0]; hy = tmpHit.point[1]; hz = tmpHit.point[2];
      bnx = tmpHit.normal[0]; bny = tmpHit.normal[1]; bnz = tmpHit.normal[2]; found = true;
    }
    const abx = b[0] - a[0], aby = b[1] - a[1], abz = (b[2] || 0) - (a[2] || 0);
    const ab2 = abx * abx + aby * aby + abz * abz;
    if (ab2 > 1e-18) {
      const ocx = ox - a[0], ocy = oy - a[1], ocz = oz - (a[2] || 0);
      const invAb = 1 / ab2;
      const rdab = dx * abx + dy * aby + dz * abz;
      const ocab = ocx * abx + ocy * aby + ocz * abz;
      const rdx = dx - abx * rdab * invAb, rdy = dy - aby * rdab * invAb, rdz = dz - abz * rdab * invAb;
      const ocPx = ocx - abx * ocab * invAb, ocPy = ocy - aby * ocab * invAb, ocPz = ocz - abz * ocab * invAb;
      const AA = rdx * rdx + rdy * rdy + rdz * rdz;
      const BB = 2 * (rdx * ocPx + rdy * ocPy + rdz * ocPz);
      const CC = ocPx * ocPx + ocPy * ocPy + ocPz * ocPz - r * r;
      if (AA > 1e-18) {
        const disc = BB * BB - 4 * AA * CC;
        if (disc >= 0) {
          const sd = Math.sqrt(disc);
          const inv2A = 1 / (2 * AA);
          let tC = (-BB - sd) * inv2A;
          for (let k = 0; k < 2; k++) {
            if (k === 1) tC = (-BB + sd) * inv2A;
            if (!acceptT(tC)) continue;
            if (tC < 0 && !F("PB_RAY_NEGATIVE_T")) continue;
            const px = ox + dx * tC, py = oy + dy * tC, pz = oz + dz * tC;
            const u = ((px - a[0]) * abx + (py - a[1]) * aby + (pz - (a[2] || 0)) * abz) * invAb;
            if (u < 0 || u > 1) continue;
            if (tC < best) {
              best = tC; hx = px; hy = py; hz = pz;
              const cx = a[0] + abx * u, cy = a[1] + aby * u, cz = (a[2] || 0) + abz * u;
              let nx = px - cx, ny = py - cy, nz = pz - cz;
              const nl = Math.hypot(nx, ny, nz) || 1;
              bnx = nx / nl; bny = ny / nl; bnz = nz / nl;
              found = true;
            }
          }
        }
      }
    }
    if (!found) return miss(hit);
    return writeHit(hit, best, hx, hy, hz, bnx, bny, bnz);
  }

  function raycastObb(o, d, c, axis, e, hit) {
    if (F("PB_OBB_AS_AABB")) {
      S[0] = c[0] - e[0]; S[1] = c[1] - e[1]; S[2] = c[2] - e[2];
      S[3] = c[0] + e[0]; S[4] = c[1] + e[1]; S[5] = c[2] + e[2];
      return raycastAabb(o, d, W0, W1, hit);
    }
    const len = rayDir(o, d, S);
    if (!len) return miss(hit);
    const dx = S[0], dy = S[1], dz = S[2];
    // local origin / dir
    const wx = o[0] - c[0], wy = o[1] - c[1], wz = (o[2] || 0) - c[2];
    const lo = WLO, ld = WLD;
    lo[0] = wx * axis[idx(0, 0, 3)] + wy * axis[idx(0, 1, 3)] + wz * axis[idx(0, 2, 3)];
    lo[1] = wx * axis[idx(1, 0, 3)] + wy * axis[idx(1, 1, 3)] + wz * axis[idx(1, 2, 3)];
    lo[2] = wx * axis[idx(2, 0, 3)] + wy * axis[idx(2, 1, 3)] + wz * axis[idx(2, 2, 3)];
    ld[0] = dx * axis[idx(0, 0, 3)] + dy * axis[idx(0, 1, 3)] + dz * axis[idx(0, 2, 3)];
    ld[1] = dx * axis[idx(1, 0, 3)] + dy * axis[idx(1, 1, 3)] + dz * axis[idx(1, 2, 3)];
    ld[2] = dx * axis[idx(2, 0, 3)] + dy * axis[idx(2, 1, 3)] + dz * axis[idx(2, 2, 3)];
    const mn = W8, mx = W9;
    mn[0] = -e[0]; mn[1] = -e[1]; mn[2] = -e[2];
    mx[0] = e[0]; mx[1] = e[1]; mx[2] = e[2];
    const tmpHit = HIT1;
    const localO = lo, localD = ld;
    // inlined slab so we don't recurse through rayDir (localD may not be unit — it IS unit if axes are orthonormal)
    if (!raycastAabb(localO, localD, mn, mx, tmpHit) || !tmpHit.hit) return miss(hit);
    const t = tmpHit.t;
    if (!acceptT(t)) return miss(hit);
    const px = o[0] + dx * t, py = o[1] + dy * t, pz = (o[2] || 0) + dz * t;
    // normal from local back to world
    const ln = tmpHit.normal;
    const nx = ln[0] * axis[idx(0, 0, 3)] + ln[1] * axis[idx(1, 0, 3)] + ln[2] * axis[idx(2, 0, 3)];
    const ny = ln[0] * axis[idx(0, 1, 3)] + ln[1] * axis[idx(1, 1, 3)] + ln[2] * axis[idx(2, 1, 3)];
    const nz = ln[0] * axis[idx(0, 2, 3)] + ln[1] * axis[idx(1, 2, 3)] + ln[2] * axis[idx(2, 2, 3)];
    const nl = Math.hypot(nx, ny, nz) || 1;
    return writeHit(hit, t, px, py, pz, nx / nl, ny / nl, nz / nl);
  }

  // ---------- 2D ----------
  function overlapCircle(cA, rA, cB, rB) { return overlapSphere(cA, rA, cB, rB); }
  function overlapStadium(a1, b1, r1, a2, b2, r2) {
    // reuse capsule with z=0 via scratch copies
    S[0] = a1[0]; S[1] = a1[1]; S[2] = 0;
    S[3] = b1[0]; S[4] = b1[1]; S[5] = 0;
    S[6] = a2[0]; S[7] = a2[1]; S[8] = 0;
    S[9] = b2[0]; S[10] = b2[1]; S[11] = 0;
    return overlapCapsule(W0, W1, r1, W2, W3, r2);
  }
  function overlapObb2(cA, angA, eA, cB, angB, eB) {
    // build 3D OBBs in XY, z-extent large or 0? Use e.z = 1e-9 and z=0, or dedicated 2D SAT.
    const ca = WC; ca[0] = cA[0]; ca[1] = cA[1]; ca[2] = 0;
    const cb = W4; cb[0] = cB[0]; cb[1] = cB[1]; cb[2] = 0;
    const eA3 = WE; eA3[0] = eA[0]; eA3[1] = eA[1]; eA3[2] = 1; // thick in z so they share the plane
    const eB3 = W2; eB3[0] = eB[0]; eB3[1] = eB[1]; eB3[2] = 1;
    function axesFromAng(ang, dest) {
      const c = Math.cos(ang), s = Math.sin(ang);
      // columns: (c,s,0), (-s,c,0), (0,0,1)
      dest[idx(0, 0, 3)] = c; dest[idx(0, 1, 3)] = s; dest[idx(0, 2, 3)] = 0;
      dest[idx(1, 0, 3)] = -s; dest[idx(1, 1, 3)] = c; dest[idx(1, 2, 3)] = 0;
      dest[idx(2, 0, 3)] = 0; dest[idx(2, 1, 3)] = 0; dest[idx(2, 2, 3)] = 1;
    }
    const axA = AXA, axB = AXB;
    axesFromAng(angA, axA); axesFromAng(angB, axB);
    return overlapObb(ca, axA, eA3, cb, axB, eB3);
  }

  const collide = {
    overlapAabb, overlapSphere, overlapCapsule, overlapObb,
    overlapSphereCapsule, overlapSphereAabb, overlapSphereObb,
    overlapAabbObb, overlapCapsuleAabb, overlapCapsuleObb,
    overlapPlaneSphere, overlapPlaneAabb, overlapPlaneCapsule, overlapPlaneObb,
    overlapCircle, overlapStadium, overlapObb2,
    planeDistance: planeDist,
    planeDistance2: planeDist2,
    closestAabb: closestOnAabb,
    closestSphere: closestOnSphere,
    closestCapsule: closestOnCapsule,
    closestObb: closestOnObb,
    closestPlane: closestOnPlane,
    raycastAabb, raycastSphere, raycastCapsule, raycastObb, raycastPlane,
    // 2D ray / closest wrappers
    closestCircle(p, c, r, out) { return closestOnSphere(p, c, r, out); },
    closestStadium(p, a, b, r, out) {
      W0[0] = a[0]; W0[1] = a[1]; W0[2] = 0; W1[0] = b[0]; W1[1] = b[1]; W1[2] = 0;
      W3[0] = p[0]; W3[1] = p[1]; W3[2] = 0;
      const ok = closestOnCapsule(W3, W0, W1, r, W7);
      if (!ok) return false;
      if (!need(out, 2)) return false;
      out[0] = W7[0]; out[1] = W7[1];
      return out;
    },
    raycastCircle(o, d, c, r, hit) { return raycastSphere(o, d, c, r, hit); },
    raycastStadium(o, d, a, b, r, hit) {
      if (F("PB_STADIUM_SCRATCH")) {
        // Planted (B2): copies endpoint a into W0 = S[0..2], which rayDir then overwrites.
        W0[0] = a[0]; W0[1] = a[1]; W0[2] = 0; W1[0] = b[0]; W1[1] = b[1]; W1[2] = 0;
        W3[0] = o[0]; W3[1] = o[1]; W3[2] = 0;
        WDIR[0] = d[0]; WDIR[1] = d[1]; WDIR[2] = 0;
        return raycastCapsule(W3, WDIR, W0, W1, r, hit);
      }
      STA[0] = a[0]; STA[1] = a[1]; STA[2] = 0;
      STB[0] = b[0]; STB[1] = b[1]; STB[2] = 0;
      STO[0] = o[0]; STO[1] = o[1]; STO[2] = 0;
      STD[0] = d[0]; STD[1] = d[1]; STD[2] = 0;
      return raycastCapsule(STO, STD, STA, STB, r, hit);
    }
  };

  function makeYawAxes(yaw, out) {
    if (!need(out, 9)) return out;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    // RH Y rotation columns: (c,0,-s), (0,1,0), (s,0,c)
    out[idx(0, 0, 3)] = c; out[idx(0, 1, 3)] = 0; out[idx(0, 2, 3)] = -s;
    out[idx(1, 0, 3)] = 0; out[idx(1, 1, 3)] = 1; out[idx(1, 2, 3)] = 0;
    out[idx(2, 0, 3)] = s; out[idx(2, 1, 3)] = 0; out[idx(2, 2, 3)] = c;
    return out;
  }

  return {
    NAME, VERSION, EPS, fault,
    vec2, vec3, vec4, quat, mat3, mat4, angle, collide,
    lookAt, perspective, ortho, composeTRS: composeTRS,
    makeYawAxes,
    mulberry32: makeRng,
    rng: makeRng,
    PI, TAU
  };
}

export default { createMath, mulberry32, VERSION, NAME, EPS };
