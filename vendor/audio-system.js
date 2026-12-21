/**
 * Audio System v1 (audio-system-v1, 0.1.0-proposed) — Splazetown's generic drop-in audio brick.
 * Sound effects (Soundspell `.sound` recipes), music (Tunescript v2 `.tune`: moods on the bar, stings on the beat,
 * one shared beat clock), volume mixing (sfx / music / amb buses, ducking, mute) and positional sound (pan + the
 * Soundspell distance falloff). Plays loaded sample buffers through an Asset Loader seam (get / has only).
 * A pure-JS mixer core is the ruler: same input = same PCM, bit for bit, headless or live. Live Web Audio is only an
 * output adapter after unlock(). Zero engines, zero npm deps, no Math.random, no network at runtime.
 * v1.2 (0.2.0-proposed): adds character voice playback (audio.voice, baked Grok voice clips). The runtime never calls any
 * voice service and never holds a key: clips are baked at build time by tools/voice-bake.mjs and played by id. Old kit/tune behavior is unchanged.
 * Copied and generalized from the starter's Soundspell / Tunescript / audio.js (read-only floor). Status: PROPOSED.
 */
export const NAME = "audio-system-v1";   // unchanged on purpose: snapshots carry it, so v1.1 saves still restore
export const VERSION = "0.3.0-proposed";
export const STEP = 1 / 60;
export const BLOCK = 256;
export const BUSES = ["sfx", "music", "amb"];
export const QUEUE_TTL = 0.5;
/** voice defaults (v1.2): duck = music/amb level under speech, gap = seconds between queued lines, maxQueue = waiting lines */
export const VOICE = { duck: 0.35, gap: 0.15, maxQueue: 8 };
/** pitch-chain defaults (v1.3): rapid-pickup musical pitch ramp & per-sound cooldown throttling */
export const PITCH_CHAIN = Object.freeze({ baseRate: 1.0, semitoneStep: 1, maxSteps: 12, resetAfter: 0.65, minInterval: 0.035 });
/** standard xAI Grok Voice preset names (v1.3) */
export const GROK_VOICES = Object.freeze(["ara", "rex", "sal", "eve", "leo"]);
export function isGrokVoice(name) {
  return typeof name === "string" && GROK_VOICES.includes(name.trim().toLowerCase());
}
export const PLACE = { ref: 2, roll: 3, floor: 0.15, near: 0.75, maxPan: 0.9 };
export const FAULTS = ["PB_DUCK_VS_MUTE", "PB_STEAL_VS_LOOP", "PB_MOOD_VS_HIDDEN", "PB_SNAP_VS_VOICES", "PB_FALL_VS_BUS",
  "PB_UNLOCK_VS_QUEUE", "PB_DUCK_VS_MOOD", "PB_SAMPLE_VS_BUS", "PB_CLOCK_VS_STING", "PB_PAUSE_VS_LOOP", "PB_RNG_MATH",
  "PB_MOOD_OFFBEAT", "PB_VOICE_CAP", "PB_UNLOCK_EARLY",
  // round 2 (bars-r2.json): reverb vs bus mute, snapshot vs JSON
  "PB_MUTE_VS_REVERB", "PB_SAVE_VS_JSON",
  // round 3 (bars-r3.json): song fader / sting duck vs the music reverb send
  "PB_REVERB_VS_SONG"];

const TAU = Math.PI * 2;
const isNum = (w) => w != null && w !== "" && !isNaN(+w);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/** mulberry32 with readable state (the Soundspell / Tunescript rng). */
export function makeRng(seed) {
  let s = seed | 0;
  const f = () => {
    s = (s + 0x6D2B79F5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  f.get = () => s;
  f.set = (v) => { s = v | 0; };
  return f;
}
const hashS = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };

function lines(text) {
  const out = [];
  String(text || "").split(/\n/).forEach((raw, li) => {
    const c = raw.search(/(^|\s)# /);
    const s = c >= 0 ? raw.slice(0, c) : raw;
    for (const st of s.split(";")) { const w = st.trim().split(/\s+/).filter(Boolean); if (w.length) out.push({ w, li: li + 1, raw: st.trim() }); }
  });
  return out;
}
const NOTE = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const NAMES = ["c", "c#", "d", "d#", "e", "f", "f#", "g", "g#", "a", "a#", "b"];
const midi = (w) => { const m = /^([a-g])(#|b)?(-?\d)$/i.exec(w || ""); return m ? NOTE[m[1].toLowerCase()] + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0) + 12 * (+m[3] + 1) : NaN; };
const midiHz = (m) => 440 * 2 ** ((m - 69) / 12);
const soundHz = (w) => (isNum(w) ? +w : midiHz(midi(w)));

// sin(2*pi*p) from a table (the Tunescript rule: the same on every machine) + polyBLEP
const SIN = new Float64Array(4097); for (let i = 0; i <= 4096; i++) SIN[i] = Math.sin(TAU * i / 4096);
const sn = (p) => { p -= Math.floor(p); const x = p * 4096, i = x | 0; return SIN[i] + (SIN[i + 1] - SIN[i]) * (x - i); };
const blep = (t, dt) => (t < dt ? (t /= dt, t + t - t * t - 1) : t > 1 - dt ? (t = (t - 1) / dt, t * t + t + t + 1) : 0);

// ---------------------------------------------------------------------------------------------------------------
// .sound (Soundspell language, superset: + `sample NAME KEY ...` for loaded buffers)
// ---------------------------------------------------------------------------------------------------------------
const SSRC = { sine: 1, tri: 1, square: 1, saw: 1, noise: 1 };
export const EVENTS = ["start", "cut", "ignite", "title", "shake", "fire", "do"];

export function parseSound(text) {
  if (text && typeof text === "object" && !Array.isArray(text)) return text;
  if (Array.isArray(text)) text = text.join("\n");
  const P = { kind: "sound", snd: {}, on: [], bus: { sfx: 0.9, music: 0.7, amb: 0.6 }, room: null, voices: 24, seed: 1, bpm: 120, errors: [], bytes: String(text || "").length };
  for (const { w, li, raw } of lines(text)) {
    const err = (m) => P.errors.push(`line ${li}: ${m} (${raw})`);
    const num = (i, lo = -1e9, hi = 1e9) => { const v = +w[i]; if (!isNum(w[i]) || v < lo || v > hi) { err(`"${w[i - 1]}" needs a number ${lo > -1e9 ? `${lo}..${hi} ` : ""}at word ${i + 1}`); return lo > -1e9 ? lo : 0; } return v; };
    const range = (i) => { const p = String(w[i] || "").split(">").map(Number); if (!w[i] || p.some(isNaN) || p.length > 2) { err(`"${w[i - 1]}" needs A or A>B at word ${i + 1}`); return [440, 440]; } return [p[0], p.length > 1 ? p[1] : p[0]]; };
    const common = (S, k, i) => {
      if (k === "vary") { S.vary = [num(++i, 0, 24), isNum(w[i + 1]) ? num(++i, 0, 1) : 0]; return i; }
      if (k === "bus") { S.bus = w[++i]; if (!BUSES.includes(S.bus)) { err(`bus is ${BUSES.join(" | ")}`); S.bus = "sfx"; } return i; }
      if (k === "max") { S.max = num(++i, 1, 64); return i; }
      if (k === "duck") { S.duck = [num(++i, 0, 1), isNum(w[i + 1]) ? num(++i, 0, 30) : 0]; return i; }
      if (k === "wet") { S.wet = num(++i, 0, 1); return i; }
      return -1;
    };
    switch (w[0]) {
      case "snd": {
        const name = w[1], S = { name, layers: [], v: 1, vary: [0, 0], bus: "sfx", max: 4, duck: null, wet: null, loop: 0 };
        let L = null;
        if (!name || SSRC[name]) { err('"snd" needs a name first'); break; }
        for (let i = 2; i < w.length; i++) {
          const k = w[i];
          if (SSRC[k]) { L = { src: k, f: [[440, 440]], a: 0.002, h: 0, d: 0.2, v: 0.5, t: 0, filt: null, q: 1, x: 1, gap: 0, step: 0, jit: 0, vib: null, trem: null, crush: 0, pan: 0 }; S.layers.push(L); continue; }
          if (k === "+") { L = null; continue; }
          const j = common(S, k, i); if (j >= 0) { i = j; continue; }
          if (k === "loop") { S.loop = num(++i, 0.05, 600); continue; }
          if (!L) { err(`"${k}": a layer starts with ${Object.keys(SSRC).join(" | ")}`); continue; }
          switch (k) {
            case "f": { const parts = String(w[++i] || "").split(","); L.f = parts.map((p) => { const r = String(p).split(">").map(soundHz); if (!p || r.some(isNaN) || r.length > 2) { err('"f" needs Hz or a note (a4, eb3), A>B to glide, a,b,c for a chord'); return [440, 440]; } return [r[0], r.length > 1 ? r[1] : r[0]]; }); break; }
            case "a": case "h": case "d": case "t": case "jit": L[k] = num(++i, 0, 60); break;
            case "v": L.v = num(++i, 0, 4); break;
            case "q": L.q = num(++i, 0.0001, 100); break;
            case "lp": case "hp": case "bp": L.filt = { type: { lp: "lowpass", hp: "highpass", bp: "bandpass" }[k], f: range(++i) }; break;
            case "x": L.x = Math.round(num(++i, 1, 256)); L.gap = num(++i, 0, 60); break;
            case "step": L.step = num(++i, -48, 48); break;
            case "vib": case "trem": L[k] = [num(++i, 0, 200), num(++i, 0, 24)]; break;
            case "crush": L.crush = Math.round(num(++i, 2, 4096)); break;
            case "pan": L.pan = num(++i, -1, 1); break;
            default: err(`unknown layer option "${k}"`);
          }
        }
        if (!S.layers.length) err(`snd ${name}: no layer (start one with ${Object.keys(SSRC).join(" | ")})`);
        P.snd[name] = S; break;
      }
      case "sample": {
        const name = w[1], key = w[2];
        if (!name || !key) { err('"sample NAME KEY [v k] [vary s [vol]] [bus b] [max n] [duck k [s]] [wet k] [loop]"'); break; }
        const S = { name, sample: key, layers: null, v: 1, vary: [0, 0], bus: "sfx", max: 4, duck: null, wet: null, loop: 0 };
        for (let i = 3; i < w.length; i++) {
          const k = w[i];
          if (k === "v") { S.v = num(++i, 0, 4); continue; }
          if (k === "loop") { S.loop = -1; continue; }
          const j = common(S, k, i); if (j >= 0) { i = j; continue; }
          err(`unknown sample option "${k}"`);
        }
        P.snd[name] = S; break;
      }
      case "on": {
        const ev = w[1], two = ev === "fire" || ev === "do";
        if (!EVENTS.includes(ev)) { err(`"on" event is ${EVENTS.join(" | ")}`); break; }
        const b = { ev, arg: two ? w[2] : null, snd: w[two ? 3 : 2] };
        if (!b.snd || (two && !b.arg)) { err(`"on ${ev}" needs ${two ? "a name and " : ""}a sound`); break; }
        P.on.push(b); break;
      }
      case "bus": if (!BUSES.includes(w[1])) err(`bus is ${BUSES.join(" | ")}`); else P.bus[w[1]] = num(2, 0, 4); break;
      case "room": P.room = [num(1, 0.05, 10), num(2, 0, 1)]; break;
      case "voices": P.voices = Math.round(num(1, 1, 256)); break;
      case "seed": P.seed = num(1) | 0; break;
      case "bpm": P.bpm = num(1, 1, 999); break;
      default: err(`unknown statement "${w[0]}"`);
    }
  }
  for (const b of P.on) if (!P.snd[b.snd]) P.errors.push(`on ${b.ev}${b.arg ? " " + b.arg : ""}: no sound "${b.snd}"`);
  return P;
}

// ---------------------------------------------------------------------------------------------------------------
// .tune (Tunescript v2 language; rhythm-game charts are out of v1)
// ---------------------------------------------------------------------------------------------------------------
const TSRC = ["sine", "tri", "square", "saw", "pulse", "noise", "fm", "pluck", "kick", "snare", "hat"], DRUM = { kick: 1, snare: 1, hat: 1 };

export function parseNotes(words, err = () => {}) {
  const tk = words.join(" ").replace(/\[/g, " [ ").replace(/\](\*\d+)?/g, (m) => " " + m + " ").split(/\s+/).filter(Boolean);
  let i = 0;
  const seq = () => {
    const out = []; let at = 0;
    while (i < tk.length) {
      const t = tk[i++];
      if (t === "[") { const g = seq(), close = tk[i - 1] || "", n = /^\]\*(\d+)$/.test(close) ? +close.slice(2) : 1; if (close[0] !== "]") err("a [ group needs its ]");
        for (let k = 0; k < n; k++) { for (const e of g.ev) out.push(Object.assign({}, e, { at: at + e.at })); at += g.len; } continue; }
      if (t[0] === "]") return { ev: out, len: at };
      const m = /^([^:]+)(?::(\d+(?:\.\d+)?))?$/.exec(t), len = m && m[2] ? +m[2] : 1, w = m ? m[1] : "";
      if (w === ".") { at += len; continue; }
      if (w === "x" || w === "o") { out.push({ at, len, m: null, vel: w === "x" ? 1 : 0.5 }); at += len; continue; }
      const ms = w.split("+").map(midi);
      if (!m || ms.some(isNaN)) { err(`"${t}" is not a note (d3, f#4, eb2, d3+f3 chord, x, o, ., :N steps, [ ]*N)`); at += len; continue; }
      out.push({ at, len, m: ms, vel: 1 }); at += len;
    }
    return { ev: out, len: at };
  };
  return seq();
}

export function parseTune(text) {
  if (text && typeof text === "object") return text;
  const P = { kind: "tune", bpm: 120, seed: 1, steps: 4, bars: 0, vol: 0.8, fade: 1, quant: 4, inst: {}, track: {}, order: [], mood: {}, moods: [], sting: {}, score: {}, errors: [], bytes: String(text || "").length };
  for (const { w, li, raw } of lines(text)) {
    const err = (m) => P.errors.push(`line ${li}: ${m} (${raw})`);
    const num = (i, lo, hi) => { const v = +w[i]; if (!isNum(w[i]) || v < lo || v > hi) { err(`"${w[i - 1]}" needs a number ${lo}..${hi} at word ${i + 1}`); return lo; } return v; };
    switch (w[0]) {
      case "bpm": P.bpm = num(1, 20, 400); break;
      case "seed": P.seed = num(1, -1e9, 1e9) | 0; break;
      case "steps": P.steps = Math.round(num(1, 1, 16)); break;
      case "bars": P.bars = num(1, 0.25, 64); break;
      case "vol": P.vol = num(1, 0, 2); break;
      case "fade": P.fade = num(1, 0, 32); break;
      case "quant": P.quant = num(1, 0.25, 64); break;
      case "inst": {
        const I = { name: w[1], src: w[2], p1: null, p2: null, a: 0.005, d: 0.3, s: 0.7, r: 0.1, v: 0.5, oct: 0, det: 0, lp: 0, q: 0.7, fenv: 0, vib: null, pan: 0, wet: 0, echo: null, drive: 0, hum: 0 };
        if (!w[1] || !TSRC.includes(w[2])) { err(`"inst NAME SRC": SRC is ${TSRC.join(" | ")}`); break; }
        if (DRUM[I.src]) { I.s = 0; I.d = { kick: 0.4, snare: 0.18, hat: 0.05 }[I.src]; I.a = 0; I.r = 0; }
        if (I.src === "pluck") { I.s = 0; I.d = 1; I.a = 0; }
        let i = 3; if (["pulse", "fm", "pluck"].includes(I.src)) { if (isNum(w[i])) I.p1 = +w[i++]; if (I.src === "fm" && isNum(w[i])) I.p2 = +w[i++]; }
        for (; i < w.length; i++) {
          const k = w[i];
          switch (k) {
            case "a": case "d": case "r": case "hum": I[k] = num(++i, 0, 30); break;
            case "s": I.s = num(++i, 0, 1); break;
            case "v": I.v = num(++i, 0, 4); break;
            case "oct": I.oct = Math.round(num(++i, -4, 4)); break;
            case "det": I.det = num(++i, 0, 100); break;
            case "lp": I.lp = num(++i, 20, 20000); break;
            case "q": I.q = num(++i, 0.5, 20); break;
            case "fenv": I.fenv = num(++i, 0, 50); break;
            case "vib": I.vib = [num(++i, 0, 40), num(++i, 0, 12)]; break;
            case "pan": I.pan = num(++i, -1, 1); break;
            case "wet": I.wet = num(++i, 0, 1); break;
            case "echo": I.echo = [num(++i, 0.0625, 16), num(++i, 0, 0.95), num(++i, 0, 1)]; break;
            case "drive": I.drive = num(++i, 0, 20); break;
            default: err(`unknown inst option "${k}"`);
          }
        }
        P.inst[I.name] = I; break;
      }
      case "track": case "sting": {
        const name = w[1], inst = w[2];
        if (!name || !inst) { err(`"${w[0]} NAME INST notes..."`); break; }
        let words = w.slice(3), duck = null; const di = words.indexOf("duck");
        if (w[0] === "sting" && di >= 0) { duck = +words[di + 1]; if (!(duck >= 0 && duck <= 1)) err('"duck" needs 0..1'); words = words.slice(0, di); }
        const T = Object.assign({ name, inst, duck }, parseNotes(words, err));
        if (!T.len) err(`${w[0]} ${name}: no notes`);
        if (w[0] === "track") { if (!P.track[name]) P.order.push(name); P.track[name] = T; } else P.sting[name] = T;
        break;
      }
      case "mood": {
        const M = { name: w[1], lv: {}, lp: 0, sting: null };
        if (!w[1]) { err('"mood" needs a name'); break; }
        for (let i = 2; i < w.length; i++) {
          const k = w[i];
          if (k === "lp") { M.lp = num(++i, 20, 20000); continue; }
          if (k === "sting") { M.sting = w[++i]; continue; }
          const [t, l] = k.split(":"); M.lv[t] = l == null ? 1 : +l;
          if (l != null && !(+l >= 0 && +l <= 2)) err(`level "${k}" needs 0..2`);
        }
        if (!P.mood[M.name]) P.moods.push(M.name);
        P.mood[M.name] = M; break;
      }
      case "score": {
        const S = []; if (!w[1]) { err('"score" needs a cine name'); break; }
        for (let i = 2; i < w.length; i += 2) { if (!isNum(w[i]) || !w[i + 1]) { err('"score CINE BEAT MOOD|!STING ..." (pairs)'); break; } S.push(w[i + 1][0] === "!" ? { b: +w[i], sting: w[i + 1].slice(1) } : { b: +w[i], mood: w[i + 1] }); }
        P.score[w[1]] = S; break;
      }
      case "chart": case "lanes": case "ramp": case "chain": case "combo": case "on":
        err(`"${w[0]}": rhythm-game charts are out of Audio System v1 (they stay in Tunescript)`); break;
      default: err(`unknown statement "${w[0]}"`);
    }
  }
  for (const T of Object.values(P.track).concat(Object.values(P.sting))) if (!P.inst[T.inst]) P.errors.push(`${T.name}: no inst "${T.inst}"`);
  for (const M of Object.values(P.mood)) { for (const t of Object.keys(M.lv)) if (!P.track[t]) P.errors.push(`mood ${M.name}: no track "${t}"`); if (M.sting && !P.sting[M.sting]) P.errors.push(`mood ${M.name}: no sting "${M.sting}"`); }
  for (const [c, S] of Object.entries(P.score)) for (const e of S) if (e.mood ? !P.mood[e.mood] : !P.sting[e.sting]) P.errors.push(`score ${c}: no ${e.mood ? "mood" : "sting"} "${e.mood || e.sting}"`);
  if (!P.order.length) P.errors.push("no track");
  const bar = 4 * P.steps, longest = Math.max(0, ...P.order.map((t) => P.track[t].len));
  P.L = P.bars ? Math.round(P.bars * bar) : Math.max(bar, Math.ceil(longest / bar) * bar);
  if (!P.moods.length) { P.mood.all = { name: "all", lv: Object.fromEntries(P.order.map((t) => [t, 1])), lp: 0, sting: null }; P.moods.push("all"); }
  return P;
}

/** fromV1(song) -> tune text: a codemusic v1 music.json song (t, len, tr[{ i, v, n }]) in the v2 language. */
export function fromV1(s) {
  const nm = (m) => NAMES[m % 12] + (Math.floor(m / 12) - 1), I = { square: "square", pulse: "pulse .25", triangle: "tri", bell: "fm 3.5 3 s 0 d 1.6", soft: "sine a .03 r .2" };
  const out = [`bpm ${s.t}; steps 2; bars ${s.len / 8}`], names = [];
  s.tr.forEach((tr, k) => {
    const ev = [];
    for (let i = 0; i < tr.n.length;) { const c = tr.n[i++]; let d = 1; if (tr.n[i] >= "0" && tr.n[i] <= "9") d = +tr.n[i++]; ev.push([c === "." ? 0 : c.charCodeAt(0) - 30, d]); }
    const tok = (f) => ev.map(([m, d]) => (m && f(m) ? (tr.i === "noise" ? "x" : nm(m)) : ".") + (d > 1 ? ":" + d : "")).join(" ");
    if (tr.i === "noise") { out.push(`inst i${k}h hat v ${tr.v * 2}; inst i${k}k snare v ${tr.v * 2}`, `track t${k}h i${k}h ${tok((m) => m >= 84)}`, `track t${k}k i${k}k ${tok((m) => m < 84)}`); names.push(`t${k}h`, `t${k}k`); }
    else { out.push(`inst i${k} ${I[tr.i] || "square"} v ${tr.v * 2}`, `track t${k} i${k} ${tok(() => true)}`); names.push(`t${k}`); }
  });
  out.push("mood all " + names.join(" "));
  return out.join("\n");
}

// ---- Tunescript stem synth (pure JS; ported as-is, generators flattened)
function fillT(S, i0, i1) {
  const { I, R, out, fs, ph, pm, K, norm, w, ratio, index, ks, damp, qd, kd, na, ng, nr, drum, perc, src, kk, vel, fixF } = S;
  let { lo, bd, h1, h2, kp, dec, E, Eg, ka } = S, stop = 0;
  for (let i = i0; i < i1; i++) {
    if (drum) E = 1; else if (i < na) E = i / na; else if (i < ng) { E = perc ? dec : I.s + (1 - I.s) * dec; dec *= kd; Eg = E; } else { if (i === ng && ng <= na) Eg = ng / Math.max(1, na); E = nr > 0 ? Eg * Math.max(0, 1 - (i - ng) / nr) : 0; }
    let x = 0;
    if (src === "kick") { const t = i / R; kp += 50 * (1 + 3 * Math.exp(-t / 0.03)) / R; x = sn(kp) * ka + (t < 0.03 ? (S.rnd() * 2 - 1) * 0.3 * Math.exp(-t / 0.004) : 0); ka *= kk; }
    else if (src === "snare") { const nz = S.rnd() * 2 - 1; x = (nz - h1) * 0.7 * ka + sn(190 * i / R) * 0.5 * Math.exp(-i / R / 0.05); h1 = nz; ka *= kk; }
    else if (src === "hat") { const nz = S.rnd() * 2 - 1, d1 = nz - h1; x = (d1 - h2) * 0.35 * ka; h1 = nz; h2 = d1; ka *= kk; }
    else if (src === "noise") x = S.rnd() * 2 - 1;
    else if (src === "pluck") { for (let k = 0; k < K; k++) { const q = ks[k], b = q.b, j = q.i, j2 = j + 1 === q.L ? 0 : j + 1, y = b[j]; b[j] = damp * (y + b[j2]); q.i = j2; x += y; } x *= norm; }
    else {
      const vf = I.vib ? 2 ** (I.vib[1] * sn(I.vib[0] * i / R) / 12) : 1;
      for (let k = 0; k < K; k++) {
        const dt = fs[k] * vf / R; let p = ph[k] + dt; if (p >= 1) p -= 1; ph[k] = p;
        if (src === "sine") x += sn(p);
        else if (src === "tri") x += 4 * Math.abs(p - 0.5) - 1;
        else if (src === "saw") x += 2 * p - 1 - blep(p, dt);
        else if (src === "square") { const p2 = p + 0.5; x += (p < 0.5 ? 1 : -1) + blep(p, dt) - blep(p2 >= 1 ? p2 - 1 : p2, dt); }
        else if (src === "pulse") { const p2 = p + 1 - w; x += (p < w ? 1 : -1) + blep(p, dt) - blep(p2 >= 1 ? p2 - 1 : p2, dt); }
        else { let q = pm[k] + dt * ratio; if (q >= 1) q -= Math.floor(q); pm[k] = q; x += sn(p + index * (0.3 + 0.7 * E) * sn(q) / TAU); }
      }
      x *= norm;
    }
    if (I.lp) { const f = fixF || 2 * sn(Math.min(R / 6, I.lp * (1 + I.fenv * (drum ? ka : E))) / R / 2); lo += f * bd; const hi = x - lo - qd * bd; bd += f * hi; x = lo; }
    if (I.drive) x = Math.tanh(I.drive * x) / Math.tanh(I.drive);
    out[i] = x * E * vel;
    if (perc && i > na && E < 1e-4 && (!drum || ka < 1e-4)) { stop = i + 1; break; }
  }
  Object.assign(S, { lo, bd, h1, h2, kp, dec, E, Eg, ka });
  return stop;
}
function voiceT(I, e, dur, R, rnd) {
  const drum = !!DRUM[I.src], perc = I.s === 0, gate = perc ? I.a + I.d : dur, n = Math.max(1, Math.ceil((gate + I.r + 0.002) * R)), out = new Float32Array(n);
  const base = (e.m || [60]).map((m) => midiHz(m + 12 * I.oct)), dets = I.det ? [0, -I.det, I.det] : [0], fs = [];
  for (const f of base) for (const c of dets) fs.push(f * 2 ** (c / 1200));
  const K = fs.length, src = I.src;
  const S = { I, R, out, fs, K, ph: new Float64Array(K), pm: new Float64Array(K), norm: 1 / Math.sqrt(K), w: I.p1 == null ? 0.25 : I.p1, ratio: I.p1 == null ? 2 : I.p1, index: I.p2 == null ? 2 : I.p2,
    ks: src === "pluck" ? fs.map((f) => { const L = Math.max(2, Math.round(R / f)), b = new Float32Array(L); for (let i = 0; i < L; i++) b[i] = rnd() * 2 - 1; return { b, i: 0, L }; }) : null,
    damp: src === "pluck" ? (I.p1 == null ? 0.996 : I.p1) * 0.5 : 0, qd: 1 / I.q, kd: Math.exp(-5 / (Math.max(1e-4, I.d) * R)), na: Math.round(I.a * R), ng: Math.round(gate * R), nr: I.r * R, drum, perc, src,
    kk: Math.exp(-3 / (Math.max(1e-4, I.d) * R)), vel: e.vel * I.v, fixF: I.lp && !I.fenv ? 2 * sn(Math.min(R / 6, I.lp) / R / 2) : 0, rnd, lo: 0, bd: 0, h1: 0, h2: 0, kp: 0, dec: 1, E: 0, Eg: 0, ka: 1 };
  for (let i0 = 0; i0 < n; i0 += 4096) { const stop = fillT(S, i0, Math.min(n, i0 + 4096)); if (stop) return out.subarray(0, stop); }
  return out;
}
/** synthTune(spec, rate) -> { stems, stings, N, rate, g, peaks, P } (tails wrap around the loop; normalized so no mood clips). */
export function synthTune(src, R) {
  const P = parseTune(src), stepS = 60 / P.bpm / P.steps, N = Math.max(1, Math.round(P.L * stepS * R)), stems = {}, stings = {}, peaks = {};
  for (const name of P.order) {
    const T = P.track[name], I = P.inst[T.inst], D = new Float32Array(N), rnd = makeRng((P.seed ^ hashS(name)) | 0);
    if (I) for (let at0 = 0; at0 < P.L; at0 += T.len) for (const e of T.ev) {
      const at = at0 + e.at; if (at >= P.L) break;
      const j = Math.round((at * stepS + (I.hum ? rnd() * I.hum : 0)) * R), v = voiceT(I, e, e.len * stepS, R, rnd);
      for (let k = 0; k < v.length; k++) D[(j + k) % N] += v[k];
    }
    if (I && I.echo) {
      const d = Math.max(1, Math.min(N - 1, Math.round(I.echo[0] * P.steps * stepS * R))), fb = I.echo[1], y = new Float32Array(N);
      for (let lap = 0; lap < 4; lap++) for (let i = 0; i < N; i++) y[i] = D[i] + fb * y[(i - d + N) % N];
      for (let i = 0; i < N; i++) D[i] += I.echo[2] * (y[i] - D[i]);
    }
    stems[name] = D;
  }
  for (const [name, T] of Object.entries(P.sting)) {
    const I = P.inst[T.inst], rnd = makeRng((P.seed ^ hashS("!" + name)) | 0); if (!I) continue;
    const parts = []; let n = Math.round(T.len * stepS * R);
    for (const e of T.ev) { const j = Math.round(e.at * stepS * R), v = voiceT(I, e, e.len * stepS, R, rnd); parts.push([j, v]); n = Math.max(n, j + v.length); }
    const D = new Float32Array(n); for (const [j, v] of parts) for (let k = 0; k < v.length; k++) D[j + k] += v[k];
    stings[name] = D;
  }
  const all = new Float32Array(N); for (const k of P.order) { const D = stems[k]; for (let i = 0; i < N; i++) all[i] += D[i]; }
  let pk = 0; for (let i = 0; i < N; i++) { const a = Math.abs(all[i]); if (a > pk) pk = a; }
  const g = Math.min(1, 0.89 / (pk || 1));
  for (const D of Object.values(stems).concat(Object.values(stings))) for (let i = 0; i < D.length; i++) D[i] *= g;
  for (const k of P.order) { let p = 0; const D = stems[k]; for (let i = 0; i < N; i++) { const a = Math.abs(D[i]); if (a > p) p = a; } peaks[k] = p; }
  return { stems, stings, N, rate: R, g, peaks, P };
}
/** plan(tune, cine) -> [{ T, mood | sting, exact }] seconds from the tune's start. */
export function plan(src, cine, bpm) {
  const P = parseTune(src), spb = 60 / (bpm || P.bpm);
  return (P.score[cine] || []).map((e) => Object.assign({ T: e.b * spb, exact: true }, e.mood ? { mood: e.mood } : { sting: e.sting }));
}

// ---------------------------------------------------------------------------------------------------------------
// Positional law (Soundspell place(): XZ pan from a { eye, at } listener + distance falloff). No HRTF, no doppler.
// ---------------------------------------------------------------------------------------------------------------
/** A position: [x, y] (2D, y is the ground axis -> [x, 0, y]), [x, y, z], or { x, y[, z] }. */
export function toPos(p) {
  if (p == null) return null;
  if (Array.isArray(p)) return p.length >= 3 ? [+p[0], +p[1], +p[2]] : [+p[0], 0, +(p[1] || 0)];
  if (typeof p === "object") return p.z != null ? [+p.x, +p.y, +p.z] : [+p.x, 0, +(p.y || 0)];
  return null;
}
/** A listener: { eye, at } (3D or 2D arrays) or { x, y[, z] } facing -z (so +x is right). */
export function toCam(c) {
  if (!c) return null;
  if (c.eye) { const eye = toPos(c.eye), at = c.at ? toPos(c.at) : [eye[0], eye[1], eye[2] - 1]; return { eye, at }; }
  const eye = toPos(c); if (!eye) return null;
  return { eye, at: [eye[0], eye[1], eye[2] - 1] };
}
/** place(o, cam, law) -> [pan, gain]. o.pan wins; no o.at or no listener = centered at full gain. */
export function place(o, cam, law) {
  const L = Object.assign({}, PLACE, law || {});
  if (o && o.pan != null) return [clamp(+o.pan, -1, 1), 1];
  const c = toCam((o && o.cam) || cam), at = toPos(o && o.at);
  if (!at || !c) return [0, 1];
  const f = c.at.map((v, i) => v - c.eye[i]), fl = Math.hypot(f[0], f[2]) || 1, rx = -f[2] / fl, rz = f[0] / fl;
  const d = at.map((v, i) => v - c.eye[i]), dist = Math.hypot(d[0], d[1], d[2]);
  return [clamp((d[0] * rx + d[2] * rz) / (dist + L.near), -L.maxPan, L.maxPan), clamp(L.roll / (L.roll + Math.max(0, dist - L.ref)), L.floor, 1)];
}

// ---- biquad (Web Audio / RBJ cookbook; lowpass & highpass Q in dB, bandpass Q linear)
function biquad(type, f, Q, R, c) {
  const fn = f / (R / 2);
  if (type === "lowpass") { if (fn >= 0.999) { c[0] = 1; c[1] = c[2] = c[3] = c[4] = 0; return; } if (fn <= 0) { c[0] = c[1] = c[2] = c[3] = c[4] = 0; return; } }
  if (type === "highpass") { if (fn >= 0.999) { c[0] = c[1] = c[2] = c[3] = c[4] = 0; return; } if (fn <= 0) { c[0] = 1; c[1] = c[2] = c[3] = c[4] = 0; return; } }
  if (type === "bandpass" && (fn <= 0 || fn >= 0.999)) { c[0] = c[1] = c[2] = c[3] = c[4] = 0; return; }
  const w0 = Math.PI * fn, cs = Math.cos(w0), s = Math.sin(w0);
  const alpha = type === "bandpass" ? s / (2 * Q) : s / (2 * 10 ** (Q / 20));
  let b0, b1, b2; const a0 = 1 + alpha, a1 = -2 * cs, a2 = 1 - alpha;
  if (type === "lowpass") { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = (1 - cs) / 2; }
  else if (type === "highpass") { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = (1 + cs) / 2; }
  else { b0 = alpha; b1 = 0; b2 = -alpha; }
  c[0] = b0 / a0; c[1] = b1 / a0; c[2] = b2 / a0; c[3] = a1 / a0; c[4] = a2 / a0;
}
const CURVES = {};
function crushCurve(n) { return CURVES[n] || (CURVES[n] = (() => { const c = new Float32Array(1024); for (let i = 0; i < 1024; i++) c[i] = Math.round((i / 511.5 - 1) * n / 2) / (n / 2); return c; })()); }
function shape(c, x) { const v = (x + 1) * 0.5 * 1023; if (v <= 0) return c[0]; if (v >= 1023) return c[1023]; const k = v | 0, f = v - k; return c[k] + (c[k + 1] - c[k]) * f; }

/**
 * synthSound(S, R, noise, rnd, pf) -> { l, r|null, n, dur }: one Soundspell voice in pure JS.
 * Chain per layer repeat (as Soundspell's node graph): sources -> tremolo -> filter (swept) -> crush -> envelope -> layer pan.
 */
export function synthSound(S, R, noise, rnd, pf) {
  const parts = []; let endT = 0, dur = 0;
  for (const L of S.layers) {
    const len = L.a + L.h + L.d;
    for (let i = 0; i < L.x; i++) {
      const t = L.t + i * L.gap + (L.jit ? rnd() * L.jit : 0), sp = pf * 2 ** (i * L.step / 12);
      const off = L.src === "noise" ? rnd() * 1.9 : 0;
      parts.push({ L, t, sp, off, len });
      endT = Math.max(endT, t + len + 0.002); dur = Math.max(dur, t + len);
    }
  }
  const n = Math.max(1, Math.ceil(endT * R) + 1), stereo = S.layers.some((L) => L.pan);
  const l = new Float32Array(n), r = stereo ? new Float32Array(n) : null, c = new Float64Array(5);
  for (const p of parts) {
    const { L, sp, len } = p, s0 = Math.round(p.t * R);
    const m = Math.min(n - s0, Math.ceil((len + 0.002) * R));
    const peak = L.v / Math.sqrt(L.f.length), ta = Math.max(0.001, L.a), te = L.h ? L.a + L.h : ta, tend = Math.max(0.002, len), tz = len + 0.001;
    const eRate = tend > te ? Math.log(1e-4 / Math.max(1e-9, peak)) / (tend - te) : 0;
    const oscs = L.src === "noise" ? null : L.f.map(([f0, f1]) => ({ a: f0 * sp, b: Math.max(1, f1 * sp), g: f1 !== f0, ph: 0, vib: L.vib ? f0 * sp * (2 ** (L.vib[1] / 12) - 1) : 0 }));
    const nr = clamp(sp, 0.05, 16), nLen = noise.length, nOff = p.off * R;
    const filt = L.filt, fa = filt ? Math.min(20000, filt.f[0] * sp) : 0, fb = filt ? Math.min(20000, filt.f[1] * sp) : 0;
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    const curve = L.crush ? crushCurve(L.crush) : null;
    const gp = Math.cos((L.pan + 1) * Math.PI / 4), gq = Math.sin((L.pan + 1) * Math.PI / 4);
    for (let j = 0; j < m; j++) {
      const tau = j / R;
      let x = 0;
      if (!oscs) {
        let pos = nOff + j * nr; pos -= Math.floor(pos / nLen) * nLen;
        const k = pos | 0, k2 = k + 1 === nLen ? 0 : k + 1;
        x = noise[k] + (noise[k2] - noise[k]) * (pos - k);
      } else {
        const u = Math.min(tau, tend) / tend;
        for (const o of oscs) {
          let f = o.g ? o.a * (o.b / o.a) ** u : o.a;
          if (o.vib) f += sn(L.vib[0] * tau) * o.vib;
          const dt = Math.abs(f) / R; let ph = o.ph + dt; ph -= Math.floor(ph); o.ph = ph;
          if (L.src === "sine") x += sn(ph);
          else if (L.src === "tri") x += 4 * Math.abs(ph - 0.5) - 1;
          else if (L.src === "saw") x += 2 * ph - 1 - blep(ph, dt);
          else { const p2 = ph + 0.5; x += (ph < 0.5 ? 1 : -1) + blep(ph, dt) - blep(p2 >= 1 ? p2 - 1 : p2, dt); }
        }
      }
      if (L.trem) x *= 1 - L.trem[1] / 2 + sn(L.trem[0] * tau) * L.trem[1] / 2;
      if (filt) {
        if ((j & 15) === 0) { const u = Math.min(tau, tend) / tend; biquad(filt.type, filt.f[1] !== filt.f[0] ? fa * (fb / fa) ** u : fa, L.q, R, c); }
        const y = c[0] * x + c[1] * x1 + c[2] * x2 - c[3] * y1 - c[4] * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; x = y;
      }
      if (curve) x = shape(curve, x);
      let e;
      if (tau < ta) e = peak * tau / ta;
      else if (tau < te) e = peak;
      else if (tau < tend) e = peak * Math.exp(eRate * (tau - te));
      else if (tau < tz) e = 1e-4;
      else e = 0;
      x *= e;
      const s = s0 + j;
      if (r) { if (L.pan) { l[s] += x * gp; r[s] += x * gq; } else { l[s] += x; r[s] += x; } } else l[s] += x;
    }
  }
  return { l, r, n, dur };
}

// ---- FFT + uniformly partitioned convolution (the one shared room reverb, Web Audio ConvolverNode-normalized)
function makeFFT(N) {
  const rev = new Uint32Array(N), bits = Math.round(Math.log2(N));
  for (let i = 0; i < N; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); rev[i] = r; }
  const cs = new Float64Array(N / 2), si = new Float64Array(N / 2);
  for (let i = 0; i < N / 2; i++) { cs[i] = Math.cos(TAU * i / N); si[i] = Math.sin(TAU * i / N); }
  return (re, im) => {
    for (let i = 0; i < N; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let size = 2; size <= N; size <<= 1) {
      const half = size >> 1, step = N / size;
      for (let i = 0; i < N; i += size) for (let j = i, k = 0; j < i + half; j++, k += step) {
        const l = j + half, tr = re[l] * cs[k] + im[l] * si[k], ti = im[l] * cs[k] - re[l] * si[k];
        re[l] = re[j] - tr; im[l] = im[j] - ti; re[j] += tr; im[j] += ti;
      }
    }
  };
}
function makeConv(ir, R, B) {
  const N = 2 * B, K = B + 1, n = ir[0].length, P = Math.max(1, Math.ceil(n / B)), fft = makeFFT(N);
  let pw = 0; for (const ch of ir) for (let i = 0; i < n; i++) pw += ch[i] * ch[i];
  pw = Math.sqrt(pw / (ir.length * n)); if (!isFinite(pw) || pw < 0.000125) pw = 0.000125;
  const scale = (1 / pw) * 0.00125 * (44100 / R);
  const re = new Float64Array(N), im = new Float64Array(N);
  const H = ir.map((ch) => { const hr = new Float64Array(P * K), hi = new Float64Array(P * K);
    for (let p = 0; p < P; p++) { re.fill(0); im.fill(0); for (let i = 0; i < B && p * B + i < n; i++) re[i] = ch[p * B + i] * scale; fft(re, im); hr.set(re.subarray(0, K), p * K); hi.set(im.subarray(0, K), p * K); }
    return [hr, hi]; });
  const st = { P, K, head: 0, live: 0, xr: [new Float64Array(P * K), new Float64Array(P * K)], xi: [new Float64Array(P * K), new Float64Array(P * K)], nz: new Uint8Array(P), prev: [new Float64Array(B), new Float64Array(B)] };
  const yr = new Float64Array(K), yi = new Float64Array(K);
  st.process = (ins, outs) => {
    let any = 0; for (let c = 0; c < 2; c++) { const x = ins[c]; for (let i = 0; i < B; i++) if (x[i] !== 0) { any = 1; break; } if (any) break; }
    const pz = st.prev[0].some((v) => v !== 0) || st.prev[1].some((v) => v !== 0);
    const h = st.head, slotNZ = any || pz ? 1 : 0;
    if (st.nz[h]) st.live--; st.nz[h] = slotNZ; if (slotNZ) st.live++;
    if (!st.live) { for (let c = 0; c < 2; c++) { st.xr[c].fill(0, h * K, h * K + K); st.xi[c].fill(0, h * K, h * K + K); st.prev[c].set(ins[c]); } st.head = (h + 1) % P; return false; }
    for (let c = 0; c < 2; c++) {
      const x = ins[c];
      if (slotNZ) { for (let i = 0; i < B; i++) { re[i] = st.prev[c][i]; re[B + i] = x[i]; } im.fill(0); fft(re, im); st.xr[c].set(re.subarray(0, K), h * K); st.xi[c].set(im.subarray(0, K), h * K); }
      else { st.xr[c].fill(0, h * K, h * K + K); st.xi[c].fill(0, h * K, h * K + K); }
      yr.fill(0); yi.fill(0);
      const [hr, hi] = H[c], xr = st.xr[c], xi = st.xi[c];
      for (let p = 0; p < P; p++) {
        const s = (h - p + P) % P; if (!st.nz[s]) continue;
        const so = s * K, po = p * K;
        for (let k = 0; k < K; k++) { const ar = xr[so + k], ai = xi[so + k], br = hr[po + k], bi = hi[po + k]; yr[k] += ar * br - ai * bi; yi[k] += ar * bi + ai * br; }
      }
      for (let k = 0; k < K; k++) { re[k] = yr[k]; im[k] = -yi[k]; }
      for (let k = 1; k < B; k++) { re[N - k] = yr[k]; im[N - k] = yi[k]; }
      fft(re, im);
      const o = outs[c]; for (let i = 0; i < B; i++) o[i] += re[B + i] / N;
      st.prev[c].set(x);
    }
    st.head = (h + 1) % P;
    return true;
  };
  st.save = (plain = true) => {
    if (!plain) return { head: st.head, live: st.live, nz: Array.from(st.nz), xr: st.xr.map((a) => a.slice()), xi: st.xi.map((a) => a.slice()), prev: st.prev.map((a) => a.slice()) };
    // JSON-safe: plain numbers only; all-zero partition slots are stored as null
    const slot = (a, p) => { const o = Array.from(a.subarray(p * K, p * K + K)); return st.nz[p] ? o : null; };
    return { head: st.head, live: st.live, nz: Array.from(st.nz), xr: st.xr.map((a) => Array.from({ length: P }, (_, p) => slot(a, p))), xi: st.xi.map((a) => Array.from({ length: P }, (_, p) => slot(a, p))), prev: st.prev.map((a) => Array.from(a)) };
  };
  st.load = (s) => {
    st.head = s.head; st.live = s.live; st.nz.set(s.nz);
    for (let c = 0; c < 2; c++) {
      st.xr[c].fill(0); st.xi[c].fill(0);
      if (ArrayBuffer.isView(s.xr[c])) { st.xr[c].set(s.xr[c]); st.xi[c].set(s.xi[c]); }
      else for (let p = 0; p < P; p++) { if (s.xr[c][p]) st.xr[c].set(s.xr[c][p], p * K); if (s.xi[c][p]) st.xi[c].set(s.xi[c][p], p * K); }
      st.prev[c].set(s.prev[c]);
    }
  };
  return st;
}

// ---- automation param (Web Audio-like setValueAtTime / setTargetAtTime / cancelScheduledValues, per sample)
class Param {
  constructor(v) { this.v = v; this.ev = []; this.tg = null; }
  cancel(s) { this.ev = this.ev.filter((e) => e.s < s); }
  set(val, s) { this.ev.push({ s, k: 0, val }); this.ev.sort((a, b) => a.s - b.s); }
  target(val, s, tc, R) { this.ev.push({ s, k: 1, val, a: Math.exp(-1 / (Math.max(1e-6, tc) * R)) }); this.ev.sort((a, b) => a.s - b.s); }
  fill(out, s0, n) {
    let v = this.v, tg = this.tg, ev = this.ev;
    if (!tg && (!ev.length || ev[0].s >= s0 + n)) { out.fill(v, 0, n); return false; }
    for (let i = 0; i < n; i++) {
      while (ev.length && ev[0].s <= s0 + i) { const e = ev.shift(); if (e.k === 0) { v = e.val; tg = null; } else tg = e; }
      out[i] = v;
      if (tg) { v = tg.val + (v - tg.val) * tg.a; if (Math.abs(v - tg.val) < 1e-9) { v = tg.val; tg = null; } }
    }
    this.v = v; this.tg = tg;
    return true;
  }
  at(s) { /* value the param will have at sample s (no side effects) */ const c = new Param(this.v); c.tg = this.tg && Object.assign({}, this.tg); c.ev = this.ev.map((e) => Object.assign({}, e)); return c; }
  save() { return { v: this.v, tg: this.tg && Object.assign({}, this.tg), ev: this.ev.map((e) => Object.assign({}, e)) }; }
  load(s) { this.v = s.v; this.tg = s.tg && Object.assign({}, s.tg); this.ev = s.ev.map((e) => Object.assign({}, e)); }
}

/** hashPCM(L, R) -> 16 hex chars (FNV-1a + djb2 over the float32 bits, the Soundspell / Tunescript render hash). */
export function hashPCM(L, R) {
  let h1 = 2166136261, h2 = 5381;
  for (const ch of R ? [L, R] : [L]) { const f = ch instanceof Float32Array ? ch : Float32Array.from(ch); const u = new Uint32Array(f.buffer, f.byteOffset, f.length);
    for (let i = 0; i < u.length; i++) { h1 = Math.imul(h1 ^ u[i], 16777619); h2 = (Math.imul(h2, 33) + u[i]) | 0; } }
  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}
/** wav(L, R, rate) -> 16-bit stereo PCM WAV bytes. */
export function wav(L, R, rate) {
  const n = L.length, b = new ArrayBuffer(44 + n * 4), v = new DataView(b), s = (o, t) => { for (let i = 0; i < 4; i++) v.setUint8(o + i, t.charCodeAt(i)); }, c = (x) => Math.round(clamp(x, -1, 1) * 32767);
  s(0, "RIFF"); v.setUint32(4, 36 + n * 4, true); s(8, "WAVE"); s(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true); s(36, "data"); v.setUint32(40, n * 4, true);
  for (let i = 0, o = 44; i < n; i++, o += 4) { v.setInt16(o, c(L[i]), true); v.setInt16(o + 2, c((R || L)[i]), true); }
  return new Uint8Array(b);
}

// ---------------------------------------------------------------------------------------------------------------
// sources: a string (.sound or .tune by keyword), a list of strings, or { sound, tune, tunes: { name: text } }
// ---------------------------------------------------------------------------------------------------------------
const isTuneText = (t) => /^\s*(inst|track|mood)\s/m.test(String(t || ""));
function loadSources(src) {
  const sounds = [], tunes = {};
  const addTune = (t) => { const n = Object.keys(tunes).length; tunes[n ? "main" + (n + 1) : "main"] = t; };
  if (src == null || src === "") { /* empty world */ }
  else if (typeof src === "string") { if (isTuneText(src)) addTune(src); else sounds.push(src); }
  else if (Array.isArray(src)) { for (const t of src) { if (isTuneText(t)) addTune(t); else sounds.push(t); } }
  else if (typeof src === "object") {
    if (src.sound != null) for (const t of [].concat(src.sound)) sounds.push(t);
    if (src.tune != null) tunes.main = src.tune;
    if (src.tunes) Object.assign(tunes, src.tunes);
  }
  return { sounds, tunes };
}
/**
 * decodeWav(bytes) -> { L, R, rate } | null. RIFF/WAVE PCM 8/16/24/32-bit int or 32-bit float, 1 or 2 channels (more are cut to 2).
 * A data size that is 0, 0xFFFFFFFF or past the end of the bytes is read to the end (streamed WAV headers). Never throws.
 */
export function decodeWav(bytes) {
  try {
    const u = bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const dv = new DataView(u.buffer, u.byteOffset, u.byteLength), tag = (o) => String.fromCharCode(u[o], u[o + 1], u[o + 2], u[o + 3]);
    if (u.length < 44 || tag(0) !== "RIFF" || tag(8) !== "WAVE") return null;
    let o = 12, fmt = null, d0 = -1, dn = 0;
    while (o + 8 <= u.length) {
      const id = tag(o); let n = dv.getUint32(o + 4, true);
      if (id === "fmt ") fmt = { f: dv.getUint16(o + 8, true), ch: dv.getUint16(o + 10, true), rate: dv.getUint32(o + 12, true), bits: dv.getUint16(o + 22, true) };
      else if (id === "data") { d0 = o + 8; if (n === 0 || n === 0xFFFFFFFF || d0 + n > u.length) n = u.length - d0; dn = n; break; }
      o += 8 + n + (n & 1);
    }
    if (!fmt || d0 < 0 || !fmt.ch || !fmt.rate) return null;
    const f = fmt.f === 0xFFFE ? (fmt.bits === 32 ? 3 : 1) : fmt.f;   // extensible: assume float at 32 bits, int otherwise
    const bps = fmt.bits >> 3, nch = fmt.ch, frames = Math.floor(dn / (bps * nch));
    if (!frames || !(bps === 1 || bps === 2 || bps === 3 || bps === 4) || !(f === 1 || f === 3) || (f === 3 && bps !== 4)) return null;
    const outc = Math.min(2, nch), chs = [];
    for (let c = 0; c < outc; c++) chs.push(new Float32Array(frames));
    for (let i = 0; i < frames; i++) for (let c = 0; c < outc; c++) {
      const p = d0 + (i * nch + c) * bps; let v;
      if (f === 3) v = dv.getFloat32(p, true);
      else if (bps === 2) v = dv.getInt16(p, true) / 32768;
      else if (bps === 1) v = (u[p] - 128) / 128;
      else if (bps === 3) v = (((u[p] | (u[p + 1] << 8) | (u[p + 2] << 16)) << 8) >> 8) / 8388608;
      else v = dv.getInt32(p, true) / 2147483648;
      chs[c][i] = v;
    }
    return { L: chs[0], R: chs[1] || null, rate: fmt.rate };
  } catch (e) { return null; }
}
function toPCM(raw, R) {
  if (!raw) return null;
  let chs = null, rate = R;
  if (typeof raw.getChannelData === "function") { chs = []; const nc = Math.min(2, raw.numberOfChannels || 1); for (let c = 0; c < nc; c++) chs.push(raw.getChannelData(c)); rate = raw.sampleRate || R; }
  else if (Array.isArray(raw.channels)) { chs = raw.channels.slice(0, 2); rate = raw.sampleRate || raw.rate || R; }
  else if (raw.L) { chs = raw.R ? [raw.L, raw.R] : [raw.L]; rate = raw.rate || raw.sampleRate || R; }
  else if (raw instanceof Float32Array) chs = [raw];
  if (!chs || !chs.length || !chs[0] || !chs[0].length) return null;
  const rs = (ch, k) => { if (k === 1) return Float32Array.from(ch); const n = Math.max(1, Math.floor((ch.length - 1) / k) + 1), o = new Float32Array(n);
    for (let i = 0; i < n; i++) { const p = i * k, j = p | 0, f = p - j; o[i] = j + 1 < ch.length ? ch[j] + (ch[j + 1] - ch[j]) * f : ch[j]; } return o; };
  const k = rate / R, l = rs(chs[0], k), r = chs[1] ? rs(chs[1], k) : null;
  return { l, r, n: l.length, dur: l.length / R };
}
const cloneO = (o) => { const c = {}; for (const k of ["at", "pan", "vol", "cam", "beat", "when", "rate"]) if (o && o[k] != null) c[k] = JSON.parse(JSON.stringify(o[k])); return c; };
const nowMs = () => (globalThis.performance && globalThis.performance.now ? globalThis.performance.now() : Date.now());

/**
 * createAudio(src, { rate, assets, scene, ac, out, sink, media, place, fault }) -> world
 * Host seams (no hard imports): SplazeLoop calls world.step(dt) on its logic tick and world.unlock() on the first input;
 * Scene is optional (bind / alive); Asset Loader is get / has only (sample PCM); a host AudioContext only after unlock.
 */

function resolveGrokVoice(name, fallback = "ara") {
  const raw = name == null ? fallback : name;
  if (typeof raw !== "string") throw new RangeError("Unknown Grok voice: " + String(raw));
  const norm = raw.trim().toLowerCase();
  if (!GROK_VOICES.includes(norm)) {
    throw new RangeError("Unknown Grok voice: " + raw + " (expected one of: " + GROK_VOICES.join(", ") + ")");
  }
  return norm;
}

/**
 * createPitchChain(opts) — deterministic rapid-pickup pitch ramp & per-sound cooldown state machine (v1.3).
 * Prevents 30 simultaneous hits from clipping the mixer while advancing musical semitone pitch on sustained pickups.
 */
export function createPitchChain(opts = {}) {
  const baseRate = opts.baseRate != null && Number.isFinite(+opts.baseRate) && +opts.baseRate > 0 ? +opts.baseRate : PITCH_CHAIN.baseRate;
  const semitoneStep = opts.semitoneStep != null && Number.isFinite(+opts.semitoneStep) ? +opts.semitoneStep : PITCH_CHAIN.semitoneStep;
  const maxSteps = opts.maxSteps != null && Number.isFinite(+opts.maxSteps) && +opts.maxSteps >= 0 ? Math.floor(+opts.maxSteps) : PITCH_CHAIN.maxSteps;
  const resetAfter = opts.resetAfter != null && Number.isFinite(+opts.resetAfter) && +opts.resetAfter >= 0 ? +opts.resetAfter : PITCH_CHAIN.resetAfter;
  const minInterval = opts.minInterval != null && Number.isFinite(+opts.minInterval) && +opts.minInterval >= 0 ? +opts.minInterval : PITCH_CHAIN.minInterval;

  let hasPlayed = false;
  let step = 0;
  let rate = baseRate;
  let lastTime = null;
  let totalPlayed = 0;
  let totalSuppressed = 0;

  const rateFor = (st) => baseRate * Math.pow(2, (st * semitoneStep) / 12);

  function trigger(now) {
    const t = now != null && Number.isFinite(+now) ? +now : Date.now() / 1000;
    if (!hasPlayed || lastTime === null) {
      hasPlayed = true;
      step = 0;
      rate = rateFor(0);
      lastTime = t;
      totalPlayed++;
      return { played: true, reason: "played", step, rate };
    }
    const dt = t - lastTime;
    if (dt < 0) {
      step = 0;
      rate = rateFor(0);
      lastTime = t;
      totalPlayed++;
      return { played: true, reason: "reset", step, rate };
    }
    if (dt < minInterval - 1e-12) {
      totalSuppressed++;
      return { played: false, reason: "cooldown", step, rate };
    }
    if (dt > resetAfter + 1e-12) {
      step = 0;
      rate = rateFor(0);
      lastTime = t;
      totalPlayed++;
      return { played: true, reason: "reset", step, rate };
    }
    step = Math.min(maxSteps, step + 1);
    rate = rateFor(step);
    lastTime = t;
    totalPlayed++;
    return { played: true, reason: "played", step, rate };
  }

  function reset() {
    hasPlayed = false;
    step = 0;
    rate = baseRate;
    lastTime = null;
    totalPlayed = 0;
    totalSuppressed = 0;
    return state();
  }

  function state() {
    return { step: hasPlayed ? step : 0, rate, lastTime, totalPlayed, totalSuppressed };
  }

  return { trigger, reset, state };
}

async function decodeGrokAudioResponse(res) {
  if (res == null) return null;
  if (res instanceof ArrayBuffer || ArrayBuffer.isView(res)) return decodeWav(res);
  if (typeof res === "object" && "ok" in res) {
    if (!res.ok) throw new Error("Grok Voice transport error: HTTP " + (res.status != null ? res.status : "unknown"));
    if (typeof res.arrayBuffer === "function") {
      const ab = await res.arrayBuffer();
      return decodeWav(ab);
    }
  }
  if (typeof res === "object" && (res.l instanceof Float32Array || Array.isArray(res.l) || res.samples instanceof Float32Array)) {
    return res;
  }
  return null;
}

/**
 * createGrokVoice(opts) — Grok Voice (xAI TTS) runtime hook (v1.3).
 * Supports both pre-generated Voice Manifest playback and live/on-demand xAI Grok Voice via an injected fetcher.
 * Never reads environment keys and never calls global network APIs unless the host explicitly passes a fetcher.
 */
export function createGrokVoice(opts = {}) {
  const defaultVoice = resolveGrokVoice(opts.voice, "ara");
  const model = opts.model != null ? String(opts.model) : "grok-voice";
  const endpoint = opts.endpoint != null ? String(opts.endpoint) : "https://api.x.ai/v1/audio/speech";
  const responseFormat = opts.responseFormat != null ? String(opts.responseFormat) : "wav";
  const useCache = opts.cache !== false;
  const fetcher = typeof opts.fetcher === "function" ? opts.fetcher : null;
  const apiKey = opts.apiKey != null ? String(opts.apiKey) : null;
  const onFallback = typeof opts.onFallback === "function" ? opts.onFallback : null;
  let boundAudio = opts.audio || null;

  const manifestMap = Object.create(null);
  let manifestLoader = typeof opts.loader === "function" ? opts.loader : (opts.loader && typeof opts.loader.get === "function" ? (u) => opts.loader.get(u) : null);
  const bufferCache = new Map();
  const statsData = { fetches: 0, cacheHits: 0, fallbacks: 0, errors: 0, manifestPlays: 0, deduped: 0 };

  function cacheKey(voiceName, text) {
    const v = resolveGrokVoice(voiceName, defaultVoice);
    const s = String(text == null ? "" : text);
    return "gv:" + v + ":" + hashS(v + "\u0000" + s).toString(16) + ":" + s.length;
  }

  function buildPayload(text, overrides = {}) {
    const v = resolveGrokVoice(overrides.voice, defaultVoice);
    const payload = {
      model: overrides.model != null ? String(overrides.model) : model,
      voice: v,
      input: String(text == null ? "" : text),
      response_format: overrides.responseFormat != null ? String(overrides.responseFormat) : responseFormat
    };
    if (overrides.speed != null && Number.isFinite(+overrides.speed)) payload.speed = +overrides.speed;
    return payload;
  }

  function registerManifest(manifest, loader) {
    if (typeof loader === "function") manifestLoader = loader;
    else if (loader && typeof loader.get === "function") manifestLoader = (u) => loader.get(u);
    const rawEntries = manifest && typeof manifest === "object" ? (manifest.clips && typeof manifest.clips === "object" ? manifest.clips : manifest) : {};
    const registered = [];
    const loaded = [];
    for (const lineId of Object.keys(rawEntries)) {
      const m = rawEntries[lineId];
      if (!m || typeof m !== "object") continue;
      const v = m.voice != null ? resolveGrokVoice(m.voice, defaultVoice) : defaultVoice;
      const entry = {
        id: lineId,
        url: m.url != null ? String(m.url) : (m.file != null ? String(m.file) : null),
        text: m.caption != null ? String(m.caption) : (m.text != null ? String(m.text) : ""),
        voice: v,
        speaker: m.speaker != null ? String(m.speaker) : v,
        duration: m.duration != null ? +m.duration : null,
        priority: m.priority != null ? +m.priority : 0,
        unique: !!(m.unique || m.dedupe),
        wav: m.wav || null,
        pcm: m.pcm || m.audio || null
      };
      manifestMap[lineId] = entry;
      registered.push(lineId);
      const inlineRaw = entry.wav || entry.pcm;
      if (inlineRaw && boundAudio && boundAudio.voice && typeof boundAudio.voice.register === "function") {
        const reg = boundAudio.voice.register(lineId, inlineRaw, { text: entry.text, speaker: entry.speaker });
        if (reg) loaded.push(lineId);
      } else if (manifestLoader && entry.url && boundAudio && boundAudio.voice && typeof boundAudio.voice.register === "function") {
        try {
          const got = manifestLoader(entry.url, lineId, entry);
          if (got && typeof got.then !== "function") {
            const reg = boundAudio.voice.register(lineId, got, { text: entry.text, speaker: entry.speaker });
            if (reg) loaded.push(lineId);
          }
        } catch (e) { /* defer to playManifest fallback */ }
      }
    }
    return { registered, loaded };
  }

  function manifestEntries() {
    const out = {};
    for (const id of Object.keys(manifestMap)) {
      const e = manifestMap[id];
      out[id] = { id: e.id, url: e.url, text: e.text, voice: e.voice, speaker: e.speaker, duration: e.duration, priority: e.priority, unique: e.unique };
    }
    return out;
  }

  async function playManifest(lineId, playOpts = {}) {
    const entry = manifestMap[lineId];
    if (!entry) return { ok: false, reason: "unknown", id: lineId, handle: null };
    const target = playOpts.audio || boundAudio;
    const prio = playOpts.priority != null ? +playOpts.priority : entry.priority;
    const wantUnique = playOpts.unique != null ? !!playOpts.unique : entry.unique;
    if (wantUnique && target && target.voice) {
      const cur = target.voice.current;
      if ((cur && cur.id === lineId) || target.voice.queued.includes(lineId)) {
        statsData.deduped++;
        return { ok: false, reason: "deduped", id: lineId, handle: null };
      }
    }
    if (target && target.voice && !target.voice.has(lineId)) {
      let decoded = null;
      const inlineRaw = entry.wav || entry.pcm;
      if (inlineRaw) {
        decoded = await decodeGrokAudioResponse(inlineRaw);
      } else {
        const ldr = typeof playOpts.loader === "function" ? playOpts.loader : manifestLoader;
        const activeFetcher = typeof playOpts.fetcher === "function" ? playOpts.fetcher : fetcher;
        if (ldr && entry.url) {
          try { decoded = await decodeGrokAudioResponse(await ldr(entry.url, lineId, entry)); } catch (e) { decoded = null; statsData.errors++; }
        } else if (activeFetcher && entry.url) {
          const ck = "manifest:" + lineId + ":" + entry.url;
          if (useCache && bufferCache.has(ck)) {
            decoded = bufferCache.get(ck);
            statsData.cacheHits++;
          } else {
            try {
              const res = await activeFetcher(entry.url, { method: "GET" });
              decoded = await decodeGrokAudioResponse(res);
              if (decoded) {
                statsData.fetches++;
                if (useCache) bufferCache.set(ck, decoded);
              }
            } catch (e) {
              decoded = null;
              statsData.errors++;
            }
          }
        }
      }
      if (!decoded) {
        statsData.fallbacks++;
        const fb = { ok: false, reason: "offline", id: lineId, text: entry.text, voice: entry.voice, fallback: true, handle: null };
        if (onFallback) { try { onFallback(fb); } catch (e) { /* silent */ } }
        return fb;
      }
      target.voice.register(lineId, decoded, { text: entry.text, speaker: entry.speaker });
    }
    if (!target || !target.voice) {
      statsData.fallbacks++;
      return { ok: false, reason: "no_audio", id: lineId, text: entry.text, voice: entry.voice, fallback: true, handle: null };
    }
    const sayOpts = {
      vol: playOpts.vol,
      unique: wantUnique,
      interrupt: !!(playOpts.interrupt || prio >= 2),
      next: !!(playOpts.next || (!(playOpts.interrupt || prio >= 2) && prio === 1)),
      onStart: playOpts.onStart,
      onEnd: playOpts.onEnd
    };
    const handle = target.voice.say(lineId, sayOpts);
    if (!handle) {
      statsData.deduped++;
      return { ok: false, reason: "deduped", id: lineId, handle: null };
    }
    statsData.manifestPlays++;
    return { ok: true, id: lineId, text: entry.text, voice: entry.voice, priority: prio, handle };
  }

  async function speak(text, speakOpts = {}) {
    const v = resolveGrokVoice(speakOpts.voice, defaultVoice);
    const s = String(text == null ? "" : text);
    const key = cacheKey(v, s);
    const target = speakOpts.audio || boundAudio;
    const activeFetcher = typeof speakOpts.fetcher === "function" ? speakOpts.fetcher : fetcher;
    let decoded = null;
    let wasCached = false;

    if (useCache && bufferCache.has(key)) {
      decoded = bufferCache.get(key);
      wasCached = true;
      statsData.cacheHits++;
    } else {
      if (!activeFetcher) {
        statsData.fallbacks++;
        const fb = { ok: false, reason: "offline", cached: false, voice: v, text: s, key, fallback: true, handle: null };
        if (onFallback) { try { onFallback(fb); } catch (e) { /* silent */ } }
        return fb;
      }
      const payload = buildPayload(s, speakOpts);
      const headers = { "Content-Type": "application/json" };
      const tok = speakOpts.apiKey != null ? String(speakOpts.apiKey) : apiKey;
      if (tok) headers["Authorization"] = "Bearer " + tok;
      try {
        const res = await activeFetcher(endpoint, { method: "POST", headers, body: JSON.stringify(payload) });
        decoded = await decodeGrokAudioResponse(res);
        if (!decoded) throw new Error("Grok Voice: undecodable audio payload");
        statsData.fetches++;
        if (useCache) bufferCache.set(key, decoded);
      } catch (e) {
        statsData.errors++;
        statsData.fallbacks++;
        const fb = { ok: false, reason: "fetch_error", error: e && e.message ? e.message : String(e), cached: false, voice: v, text: s, key, fallback: true, handle: null };
        if (onFallback) { try { onFallback(fb); } catch (err) { /* silent */ } }
        return fb;
      }
    }

    let handle = null;
    let dur = null;
    if (target && target.voice) {
      const reg = target.voice.register(key, decoded, { text: s, speaker: speakOpts.speaker != null ? String(speakOpts.speaker) : v });
      if (reg) dur = reg.dur;
      const prio = speakOpts.priority != null ? +speakOpts.priority : 0;
      handle = target.voice.say(key, {
        vol: speakOpts.vol,
        unique: !!speakOpts.unique,
        interrupt: !!(speakOpts.interrupt || prio >= 2),
        next: !!(speakOpts.next || (!(speakOpts.interrupt || prio >= 2) && prio === 1)),
        onStart: speakOpts.onStart,
        onEnd: speakOpts.onEnd
      });
    }
    return { ok: true, cached: wasCached, voice: v, text: s, key, dur, decoded, handle };
  }

  if (opts.manifest) registerManifest(opts.manifest, opts.loader);

  return {
    voices: GROK_VOICES,
    voice: defaultVoice,
    model,
    endpoint,
    cacheKey,
    buildPayload,
    registerManifest,
    manifestEntries,
    hasManifest: (id) => !!manifestMap[id],
    playManifest,
    speak,
    attach(audioWorld) { boundAudio = audioWorld; return this; },
    clearCache() { bufferCache.clear(); },
    stats() { return Object.assign({}, statsData, { cacheSize: bufferCache.size, manifestCount: Object.keys(manifestMap).length }); }
  };
}

export function createAudio(src, opts = {}) {
  const faults = new Set([].concat(opts.fault || []).filter(Boolean));
  const F = (k) => faults.has(k);
  const R = opts.rate || 48000, B = BLOCK;
  const { sounds, tunes } = loadSources(src);
  const SP = parseSound(sounds.join("\n"));
  const TP = {}, errors = SP.errors.map((e) => "sound " + e);
  for (const [k, t] of Object.entries(tunes)) { TP[k] = parseTune(t); for (const e of TP[k].errors) errors.push(`tune ${k} ${e}`); }
  const law = Object.assign({}, PLACE, opts.place || {});
  const assets = opts.assets || null, scene = opts.scene || null;

  // the mixer's own seeded numbers: a 2 s noise loop, then the room's noise-tail impulse (Soundspell order)
  const mr = makeRng(SP.seed * 7919 + 13), noise = new Float32Array(R * 2);
  for (let i = 0; i < noise.length; i++) noise[i] = mr() * 2 - 1;
  let conv = null;
  if (SP.room && SP.room[1] > 0) {
    const n = Math.max(1, Math.round(SP.room[0] * R));
    const ir = [0, 1].map(() => { const d = new Float32Array(n); for (let i = 0; i < n; i++) d[i] = (mr() * 2 - 1) * Math.exp(-6.9 * i / n) * Math.min(1, i / (0.004 * R)); return d; });
    conv = makeConv(ir, R, B);
  }
  const rng = makeRng(SP.seed >>> 0);
  const duckP = { sfx: new Param(1), music: new Param(1), amb: new Param(1) };
  const S = {
    produced: 0, delivered: 0, aTicks: 0, wall: 0, acc: 0, unlocked: false, suspended: false, nextId: 1,
    mixing: [], live: [], loops: {}, queue: [], dk: {}, mute: { sfx: false, music: false, amb: false }, master: 1, masterMute: false,
    user: { sfx: 1, music: 1, amb: 1 }, listener: null, clock: { bpm: SP.bpm, t0: 0, once: false }, moodWant: null, songWant: null, pendingMood: null,
    players: [], mlog: [], info: { plays: 0, peak: 0, stolen: 0, unknown: 0, missing: 0, queued: 0, dropped: 0 }
  };
  const binds = [], implicit = {}, sampleCache = {}, tuneCache = {}, fileSongs = {};
  let adapter = null, capture = null;
  const now = () => S.produced / R;
  const busGain = (b) => SP.bus[b] * S.user[b];

  const vspec = {};   // v1.2: one spec per voice clip being played, named VKEY+id (a name no kit can type)
  function specOf(name) {
    if (SP.snd[name]) return SP.snd[name];
    if (vspec[name]) return vspec[name];
    if (implicit[name]) return implicit[name];
    if (assets && typeof assets.has === "function" && assets.has(name)) return (implicit[name] = { name, sample: name, layers: null, v: 1, vary: [0, 0], bus: "sfx", max: 4, duck: null, wet: null, loop: 0 });
    return null;
  }
  function sampleBuf(key, pf) {
    if (!(key in sampleCache) && (!assets || typeof assets.get !== "function")) return null;
    if (!(key in sampleCache)) { let raw = null; try { raw = assets.get(key); } catch (e) { raw = null; } sampleCache[key] = toPCM(raw, R); }
    const A = sampleCache[key]; if (!A) return null;
    if (pf === 1) return A;
    const res = (ch) => { const n = Math.max(1, Math.floor((ch.length - 1) / pf) + 1), o = new Float32Array(n); for (let i = 0; i < n; i++) { const p = i * pf, j = p | 0, f = p - j; o[i] = j + 1 < ch.length ? ch[j] + (ch[j + 1] - ch[j]) * f : ch[j]; } return o; };
    const l = res(A.l), r = A.r ? res(A.r) : null; return { l, r, n: l.length, dur: l.length / R };
  }
  function buildBuf(Sp, pf, rs) {
    if (Sp.sample) return sampleBuf(Sp.sample, pf);
    const t = makeRng(0); t.set(rs); return synthSound(Sp, R, noise, t, pf);
  }
  function panCoefs(v, p, stereo) {
    if (!p) { v.ca = 1; v.cb = 0; v.cc = stereo ? 0 : 1; v.cd = stereo ? 1 : 0; return; }
    if (!stereo) { const x = (p + 1) / 2; v.ca = Math.cos(x * Math.PI / 2); v.cb = 0; v.cc = Math.sin(x * Math.PI / 2); v.cd = 0; return; }
    if (p <= 0) { const x = p + 1; v.ca = 1; v.cb = Math.cos(x * Math.PI / 2); v.cc = 0; v.cd = Math.sin(x * Math.PI / 2); }
    else { const x = p; v.ca = Math.cos(x * Math.PI / 2); v.cb = 0; v.cc = Math.sin(x * Math.PI / 2); v.cd = 1; }
  }
  function fade(v, t) { const fs = Math.max(v.startS, Math.round(t * R)); if (v.fadeS == null || fs < v.fadeS) { v.fadeS = fs; v.stopS = fs + Math.round(0.05 * R); } }
  function duck(Sp, t, len) {
    for (const b of BUSES) {
      if (b === Sp.bus) continue;
      const D = S.dk[b], act = D && t < D.end, k = act ? Math.min(D.k, Sp.duck[0]) : Sp.duck[0], end = Math.max(act ? D.end : 0, t + len), ts = Math.round(t * R);
      duckP[b].cancel(ts); duckP[b].target(k, ts, 0.03, R); duckP[b].target(1, Math.round(end * R), 0.25, R); S.dk[b] = { k, end };
    }
  }
  function voice(name, t, o, opt = {}) {
    const Sp = specOf(name); if (!Sp) return null;
    const capped = !(opt.loop && F("PB_STEAL_VS_LOOP")), doCap = capped && !F("PB_VOICE_CAP") && !opt.nocap;
    S.live = S.live.filter((v) => v.end > t);
    if (doCap) {
      const same = S.live.filter((v) => v.name === name);
      if (same.length >= Sp.max) { fade(same[0], t); S.live.splice(S.live.indexOf(same[0]), 1); S.info.stolen++; }
      if (S.live.length >= SP.voices) { fade(S.live[0], t); S.live.shift(); S.info.stolen++; }
    }
    const rnd = F("PB_RNG_MATH") ? () => Math.random() : rng;   // PB_RNG_MATH: the planted starter drill bug (the only Math.random in this file)
    const r = rnd() * 2 - 1, basePf = 2 ** (r * Sp.vary[0] / 12), pf = o && o.rate != null && Number.isFinite(+o.rate) && +o.rate > 0 ? basePf * +o.rate : basePf, vf = 1 - rnd() * Sp.vary[1];
    const direct = (!!Sp.sample && F("PB_SAMPLE_VS_BUS")) || !!Sp.voice;   // a voice line is never positional, never on a music/sfx fader
    let [pan, dg] = direct ? [0, 1] : place(o, S.listener, law);
    if (F("PB_FALL_VS_BUS") && o.at != null && busGain(Sp.bus) !== 1) dg = 1;
    const rs = rng.get();
    let buf;
    if (Sp.sample) buf = sampleBuf(Sp.sample, pf);
    else buf = synthSound(Sp, R, noise, rng, pf);
    if (!buf) { S.info.missing++; return null; }
    const v = { id: S.nextId++, name, kind: Sp.sample ? "sample" : "snd", bus: direct ? "direct" : Sp.bus, startS: Math.round(t * R), t, end: t + buf.dur, n: buf.n, l: buf.l, r: buf.r,
      gain: vf * dg * (o.vol == null ? 1 : +o.vol) * (Sp.v == null ? 1 : Sp.v), pan, dg, wet: direct ? 0 : Sp.wet == null ? (SP.room ? SP.room[1] : 0) : Sp.wet, fadeS: null, stopS: null, rs, pf, capped, loop: !!opt.loop };
    panCoefs(v, direct ? 0 : pan, !!buf.r);
    if (Sp.duck) duck(Sp, t, Math.max(Sp.duck[1], buf.dur));
    S.mixing.push(v); if (capped) S.live.push(v);
    S.info.plays++; S.info.peak = Math.max(S.info.peak, S.live.length);
    return { id: v.id, name, t, stop: () => { fade(v, now()); const i = S.live.indexOf(v); if (i >= 0) S.live.splice(i, 1); } };
  }
  function pump(until) {
    for (const k of Object.keys(S.loops)) {
      const L = S.loops[k], Sp = specOf(k); if (!Sp) { delete S.loops[k]; continue; }
      if (L.next == null) L.next = now();
      let per = Sp.loop;
      if (per < 0) { const b = sampleBuf(Sp.sample, 1); per = b ? b.dur : 0; }
      if (!(per > 0)) { delete S.loops[k]; continue; }
      while (L.next < Math.min(until, L.until)) { voice(k, L.next, L.o, { loop: true }); L.next += per; }
      if (L.next >= L.until) delete S.loops[k];
    }
  }
  const loopHandle = (name) => ({ name, stop: (when) => W.stop(name, when), move: (at) => { const L = S.loops[name]; if (L) L.o.at = JSON.parse(JSON.stringify(at)); }, get active() { return !!S.loops[name]; } });

  // ---- music: Tunescript players (stems loop in sync; moods move gains on the next quantum; stings on the next beat)
  const nyq = R / 2 - 1;
  const tuneX = (name) => tuneCache[name] || (tuneCache[name] = synthTune(TP[name], R));
  function setClock(bpm, t0) { if (F("PB_CLOCK_VS_STING") && S.clock.once) return; S.clock.bpm = bpm; S.clock.t0 = t0; S.clock.once = true; }
  const clockBeats = (t) => ((t == null ? now() : t) - S.clock.t0) * S.clock.bpm / 60;
  const clockNext = (div = 1, t) => S.clock.t0 + Math.ceil(clockBeats(t) / div - 1e-6) * div * 60 / S.clock.bpm;
  function applyMood(p, name, atS, tc) {
    const M = p.P.mood[name];
    for (const k of p.P.order) { const g = p.gains[k], lv = M.lv[k] || 0; g.cancel(atS); if (tc) g.target(lv, atS, tc, R); else g.set(lv, atS); }
    const f = Math.min(nyq, M.lp || nyq); p.filt.cancel(atS); if (tc) p.filt.target(f, atS, tc, R); else p.filt.set(f, atS);
  }
  function newPlayer(name, t0, mood) {
    const X = tuneX(name), P = X.P;
    const p = { kind: "tune", name, t0, t0S: Math.round(t0 * R), spb: 60 / P.bpm, P, X, mood: null, gains: {}, filt: new Param(nyq), bus: new Param(1), out: new Param(P.vol), z: new Float64Array(8), stings: [], endS: null };
    for (const k of P.order) p.gains[k] = new Param(0);
    mood = P.mood[mood] ? mood : P.moods[0];
    applyMood(p, mood, p.t0S, 0); p.mood = mood; S.mlog.push({ tune: name, T: t0, mood, asked: t0 });
    setClock(P.bpm, t0);
    return p;
  }
  const pnext = (p, t, q) => p.t0 + Math.ceil((t - p.t0) / p.spb / q - 1e-6) * q * p.spb;
  function sting(p, name, t, exact) {
    const D = p.X.stings[name]; if (!D) return null;
    const at = exact ? t : clockNext(1, t), atS = Math.round(at * R);
    p.stings.push({ name, s: atS }); const k = p.P.sting[name].duck;
    if (k != null) { p.bus.cancel(atS); p.bus.target(k, atS, 0.02, R); p.bus.target(1, Math.round((at + D.length / R * 0.6) * R), 0.3, R); }
    S.mlog.push({ tune: p.name, T: at, sting: name, asked: t });
    return at;
  }
  function setMood(p, name, t, exact) {
    if (!p.P.mood[name]) return null;
    const at = exact || F("PB_MOOD_OFFBEAT") ? t : pnext(p, t, p.P.quant), atS = Math.round(at * R);
    applyMood(p, name, atS, Math.max(0.01, p.P.fade * p.spb / 3)); p.mood = name; S.mlog.push({ tune: p.name, T: at, mood: name, asked: t });
    if (p.P.mood[name].sting) sting(p, p.P.mood[name].sting, at, true);
    if (F("PB_DUCK_VS_MOOD")) { duckP.music.cancel(atS); duckP.music.set(1, atS); S.dk.music = null; }
    return at;
  }
  function stopPlayer(p, t) { const ts = Math.max(Math.round(t * R), 0); p.out.cancel(ts); p.out.target(0, ts, p.kind === "file" ? 0.05 : 0.3, R); p.endS = ts + 2 * R; }
  function cur() { for (let i = S.players.length - 1; i >= 0; i--) if (S.players[i].endS == null) return S.players[i]; return null; }
  function startSong(name, mood, at) {
    const t0 = at == null ? now() + 0.05 : at;
    for (const p of S.players) if (p.endS == null) stopPlayer(p, t0);
    if (TP[name]) { const p = newPlayer(name, t0, mood); S.players.push(p); return t0; }
    if (fileSongs[name]) {
      const fsg = fileSongs[name], buf = sampleBuf(fsg.key, 1); if (!buf) { S.info.missing++; return null; }
      const p = { kind: "file", name, key: fsg.key, vol: fsg.vol, t0, t0S: Math.round(t0 * R), buf, out: new Param(0), endS: null };
      p.out.target(fsg.vol, p.t0S, 0.4 / 3, R); S.players.push(p); S.mlog.push({ tune: name, T: t0, file: fsg.key }); return t0;
    }
    return null;
  }

  // ---- the mixer (fixed 256-sample blocks; fixed summing order)
  const bufs = {}; for (const b of BUSES) bufs[b] = [new Float32Array(B), new Float32Array(B)];
  const direct = [new Float32Array(B), new Float32Array(B)], send = [new Float32Array(B), new Float32Array(B)];
  // each bus has its own reverb send (tapped pre-fader); the mix applies that bus's mute, volume and duck to it, like its dry signal
  const sends = {}; for (const b of BUSES) sends[b] = [new Float32Array(B), new Float32Array(B)];
  const psl = new Float32Array(B), psr = new Float32Array(B);   // a song's reverb send, taken after its sting duck and fader (B3)
  const kb = {}, ku = {}; for (const b of BUSES) { kb[b] = new Float64Array(B); ku[b] = new Float64Array(B); }
  const outL = new Float32Array(B), outR = new Float32Array(B), gb = new Float32Array(B), tl = new Float32Array(B), tr = new Float32Array(B), c5 = new Float64Array(5);
  let fifoL = new Float32Array(4096), fifoR = new Float32Array(4096), fifoN = 0;
  function mixVoice(v, s0) {
    const [L, Rr] = v.bus === "direct" ? direct : bufs[v.bus];
    const st = v.startS, j0 = Math.max(s0, st), j1 = Math.min(s0 + B, st + v.n, v.stopS == null ? Infinity : v.stopS);
    const l = v.l, r = v.r || v.l, wet = conv && v.bus !== "direct" ? v.wet : 0, kf = 0.006 * R, SL = wet ? sends[v.bus][0] : null, SR = wet ? sends[v.bus][1] : null;
    for (let s = j0; s < j1; s++) {
      const i = s - st; let g = v.gain;
      if (v.fadeS != null && s >= v.fadeS) g *= Math.exp(-(s - v.fadeS) / kf);
      const xl = l[i], xr = r[i], yl = (xl * v.ca + xr * v.cb) * g, yr = (xl * v.cc + xr * v.cd) * g, o = s - s0;
      L[o] += yl; Rr[o] += yr;
      if (wet) { SL[o] += yl * wet; SR[o] += yr * wet; }
    }
  }
  function renderPlayer(p, s0) {
    const [ML, MR] = bufs.music;
    if (s0 + B <= p.t0S) { p.out.fill(gb, s0, B); return; }
    tl.fill(0); tr.fill(0); psl.fill(0); psr.fill(0);
    const pre = F("PB_REVERB_VS_SONG");   // PB_REVERB_VS_SONG: the old tap, before the song fader and sting duck
    if (p.kind === "file") {
      const D = p.buf, N = D.n;
      for (let i = 0; i < B; i++) { const s = s0 + i; if (s < p.t0S) continue; const k = (s - p.t0S) % N; tl[i] = D.l[k]; tr[i] = (D.r || D.l)[k]; }
    } else {
      const P = p.P, N = p.X.N;
      for (const k of P.order) {
        p.gains[k].fill(gb, s0, B);
        const stem = p.X.stems[k], I = P.inst[P.track[k].inst], pa = I && I.pan ? Math.cos((I.pan + 1) * Math.PI / 4) : 1, pb = I && I.pan ? Math.sin((I.pan + 1) * Math.PI / 4) : 1, wet = conv && I && I.wet ? I.wet : 0;
        for (let i = 0; i < B; i++) {
          const s = s0 + i; if (s < p.t0S) continue;
          const x = stem[(s - p.t0S) % N] * gb[i]; if (x === 0) continue;
          tl[i] += x * pa; tr[i] += x * pb;
          if (wet) { if (pre) { sends.music[0][i] += x * pa * wet; sends.music[1][i] += x * pb * wet; } else { psl[i] += x * pa * wet; psr[i] += x * pb * wet; } }
        }
      }
      p.bus.fill(gb, s0, B); for (let i = 0; i < B; i++) { tl[i] *= gb[i]; tr[i] *= gb[i]; psl[i] *= gb[i]; psr[i] *= gb[i]; }
      p.filt.fill(gb, s0, B);
      const z = p.z;
      for (let i = 0; i < B; i++) {
        if ((i & 15) === 0) biquad("lowpass", gb[i], 0.5, R, c5);
        const xl = tl[i], xr = tr[i];
        const yl = c5[0] * xl + c5[1] * z[0] + c5[2] * z[1] - c5[3] * z[2] - c5[4] * z[3]; z[1] = z[0]; z[0] = xl; z[3] = z[2]; z[2] = yl;
        const yr = c5[0] * xr + c5[1] * z[4] + c5[2] * z[5] - c5[3] * z[6] - c5[4] * z[7]; z[5] = z[4]; z[4] = xr; z[7] = z[6]; z[6] = yr;
        tl[i] = yl; tr[i] = yr;
      }
      p.stings = p.stings.filter((st) => {
        const D = p.X.stings[st.name]; if (s0 >= st.s + D.length) return false;
        for (let i = Math.max(0, st.s - s0); i < B && s0 + i - st.s < D.length; i++) { const x = D[s0 + i - st.s]; tl[i] += x; tr[i] += x; }
        return true;
      });
    }
    p.out.fill(gb, s0, B);
    const SML = sends.music[0], SMR = sends.music[1];
    for (let i = 0; i < B; i++) { ML[i] += tl[i] * gb[i]; MR[i] += tr[i] * gb[i]; SML[i] += psl[i] * gb[i]; SMR[i] += psr[i] * gb[i]; }
  }
  function mixBlock() {
    const s0 = S.produced;
    pump((s0 + B) / R);
    for (const b of BUSES) { bufs[b][0].fill(0); bufs[b][1].fill(0); }
    direct[0].fill(0); direct[1].fill(0); send[0].fill(0); send[1].fill(0); outL.fill(0); outR.fill(0);
    for (const b of BUSES) { sends[b][0].fill(0); sends[b][1].fill(0); }
    const keep = [];
    for (const v of S.mixing) { const stop = Math.min(v.startS + v.n, v.stopS == null ? Infinity : v.stopS); if (stop <= s0) continue; keep.push(v); if (v.startS < s0 + B) mixVoice(v, s0); }
    S.mixing = keep;
    S.players = S.players.filter((p) => { if (p.endS != null && s0 >= p.endS) return false; renderPlayer(p, s0); return true; });
    for (const b of BUSES) {
      duckP[b].fill(gb, s0, B);
      const g = busGain(b) * (S.mute[b] && !F("PB_DUCK_VS_MUTE") ? 0 : 1), [L, Rr] = bufs[b], K = kb[b], U = ku[b], gu = busGain(b);
      for (let i = 0; i < B; i++) { const k = g * gb[i]; K[i] = k; U[i] = gu * gb[i]; outL[i] += L[i] * k; outR[i] += Rr[i] * k; }
    }
    if (conv) {
      // B1: the reverb send of bus b follows b's mute, volume and duck (same per-sample gain as its dry signal); the wash returns at master level
      for (const b of BUSES) {
        const [SL, SR] = sends[b], K = F("PB_MUTE_VS_REVERB") ? ku[b] : kb[b];   // PB_MUTE_VS_REVERB: the send ignores the bus mute (the old leak)
        for (let i = 0; i < B; i++) { const k = K[i]; send[0][i] += SL[i] * k; send[1][i] += SR[i] * k; }
      }
      conv.process(send, [outL, outR]);
    }
    const m = S.masterMute ? 0 : S.master;
    for (let i = 0; i < B; i++) { outL[i] = (outL[i] + direct[0][i]) * m; outR[i] = (outR[i] + direct[1][i]) * m; }
    if (fifoN + B > fifoL.length) { const nl = new Float32Array(fifoL.length * 2), nr = new Float32Array(fifoL.length * 2); nl.set(fifoL); nr.set(fifoR); fifoL = nl; fifoR = nr; }
    fifoL.set(outL, fifoN); fifoR.set(outR, fifoN); fifoN += B;
    if (capture) { capture.L.push(outL.slice()); capture.R.push(outR.slice()); }
    S.produced = s0 + B;
  }
  function deliver(n) {
    n = Math.min(n, fifoN); if (n <= 0) return;
    const L = fifoL.slice(0, n), Rr = fifoR.slice(0, n);
    fifoL.copyWithin(0, n, fifoN); fifoR.copyWithin(0, n, fifoN); fifoN -= n;
    if (typeof opts.sink === "function") opts.sink(L, Rr);
    if (adapter) adapter.push(L, Rr);
  }
  const running = () => (S.unlocked || F("PB_UNLOCK_EARLY")) && (!S.suspended || F("PB_PAUSE_VS_LOOP"));
  function makeAdapter(ac) {
    const dest = opts.out || ac.destination; let next = 0; const lead = opts.lead == null ? 0.05 : opts.lead;
    try { const r = ac.resume && ac.resume(); if (r && r.catch) r.catch(() => {}); } catch (e) { /* silent */ }
    return {
      ac,
      push(L, Rr) {
        try {
          const n = L.length, b = ac.createBuffer(2, n, R);
          if (b.copyToChannel) { b.copyToChannel(L, 0); b.copyToChannel(Rr, 1); } else { b.getChannelData(0).set(L); b.getChannelData(1).set(Rr); }
          const s = ac.createBufferSource(); s.buffer = b; s.connect(dest);
          const t = Math.max(next, (ac.currentTime || 0) + lead); s.start(t); next = t + n / R;
        } catch (e) { /* never a crash */ }
      },
      suspend(on) { try { const r = on ? ac.suspend && ac.suspend() : ac.resume && ac.resume(); if (r && r.catch) r.catch(() => {}); } catch (e) { /* silent */ } if (!on) next = 0; }
    };
  }

  // ---- voice (v1.2): baked character lines. One lane: queue (no overlap), skip, ducking, voice volume/mute, caption hooks.
  const VKEY = "voice\u0000";
  const V = { clips: {}, queue: [], cur: null, vol: 1, mute: false, duckK: VOICE.duck, gap: VOICE.gap, maxQueue: VOICE.maxQueue, hooks: {}, next: 1, lastEnd: -Infinity,
    info: { said: 0, played: 0, skipped: 0, dropped: 0, unknown: 0, missing: 0 } };
  function vFire(L, which, reason) {
    const ev = { id: L.id, seq: L.seq, text: L.text, speaker: L.speaker, dur: L.dur, reason: reason || null, t: now() };
    for (const h of [L[which], V.hooks[which]]) if (typeof h === "function") { try { h(ev); } catch (e) { errors.push("voice " + which + " hook threw: " + (e && e.message)); } }
  }
  function vLoad(manifest, getter) {
    const out = { loaded: [], missing: [] }, clips = manifest && manifest.clips ? manifest.clips : {};
    const get = typeof getter === "function" ? getter : getter && typeof getter.get === "function" ? (f) => getter.get(f) : assets && typeof assets.get === "function" ? (f) => assets.get(f) : null;
    for (const id of Object.keys(clips)) {
      const m = clips[id] || {}; let raw = null;
      if (get && m.file) { try { raw = get(m.file); } catch (e) { raw = null; } }
      if (raw && (raw instanceof ArrayBuffer || ArrayBuffer.isView(raw))) raw = decodeWav(raw);
      const buf = raw ? toPCM(raw, R) : null;
      if (!buf) { out.missing.push(id); V.info.missing++; continue; }
      sampleCache[VKEY + id] = buf;
      V.clips[id] = { id, text: m.caption != null ? String(m.caption) : m.text == null ? "" : String(m.text), speaker: m.speaker == null ? null : m.speaker, dur: buf.dur, file: m.file };
      out.loaded.push(id);
    }
    return out;
  }
  function vStart(L) {
    const c = V.clips[L.id], key = VKEY + L.id, silent = V.mute;
    vspec[key] = { name: key, sample: key, layers: null, v: 1, vary: [0, 0], bus: "sfx", max: 1, duck: silent || V.duckK >= 1 ? null : [V.duckK, 0], wet: 0, loop: 0, voice: true };
    const h = voice(key, now(), { vol: silent ? 0 : V.vol * L.vol }, { nocap: true });
    if (!h) { V.info.missing++; vFire(L, "onEnd", "error"); return false; }
    L.h = h; L.state = "playing"; L.dur = c.dur; L.endT = h.t + c.dur; V.cur = L; V.info.played++;
    vFire(L, "onStart"); return true;
  }
  function vPump() {
    if (V.cur && now() >= V.cur.endT - 1e-9) { const L = V.cur; V.cur = null; V.lastEnd = L.endT; L.state = "done"; vFire(L, "onEnd", "done"); }
    while (!V.cur && V.queue.length && now() >= V.lastEnd + V.gap - 1e-9) { const L = V.queue.shift(); vStart(L); }
  }
  function vSkip(reason = "skipped") {
    const L = V.cur; if (!L) return false;
    V.cur = null; L.state = "skipped"; V.info.skipped++;
    if (L.h && L.h.stop) L.h.stop();
    if (!V.queue.length) { const ts = Math.round(now() * R); for (const b of BUSES) if (S.dk[b] && S.dk[b].end > now()) { duckP[b].cancel(ts); duckP[b].target(1, ts, 0.25, R); S.dk[b] = null; } }
    V.lastEnd = -Infinity; vFire(L, "onEnd", reason); return true;
  }
  function vClear(reason = "cleared") {
    const q = V.queue; V.queue = [];
    for (const L of q) { L.state = "cleared"; vFire(L, "onEnd", reason); }
    vSkip(reason); return voiceApi;
  }
  function vCancel(L) {
    if (V.cur === L) return vSkip("canceled");
    const i = V.queue.indexOf(L); if (i < 0) return false;
    V.queue.splice(i, 1); L.state = "canceled"; vFire(L, "onEnd", "canceled"); return true;
  }
  function vSay(id, o = {}) {
    const c = V.clips[id];
    if (!c) { V.info.unknown++; return null; }
    if (o.unique && ((V.cur && V.cur.id === id) || V.queue.some((q) => q.id === id))) return null;
    const L = { id, seq: V.next++, text: c.text, speaker: c.speaker, dur: c.dur, vol: o.vol == null ? 1 : +o.vol, state: "queued", onStart: o.onStart, onEnd: o.onEnd, h: null, endT: 0 };
    V.info.said++;
    const handle = { id, seq: L.seq, get state() { return L.state; }, cancel() { return vCancel(L); } };
    if (o.interrupt) { V.queue.unshift(L); vSkip("interrupted"); }
    else if (o.next) V.queue.unshift(L);
    else if (V.queue.length >= V.maxQueue) { L.state = "dropped"; V.info.dropped++; vFire(L, "onEnd", "dropped"); return handle; }
    else V.queue.push(L);
    return handle;
  }
  function vRegister(id, raw, meta = {}) {
    if (!id || raw == null) return null;
    let srcRaw = raw;
    if (srcRaw instanceof ArrayBuffer || ArrayBuffer.isView(srcRaw)) srcRaw = decodeWav(srcRaw);
    const buf = srcRaw ? toPCM(srcRaw, R) : null;
    if (!buf) { V.info.missing++; return null; }
    sampleCache[VKEY + id] = buf;
    V.clips[id] = { id, text: meta.caption != null ? String(meta.caption) : (meta.text == null ? "" : String(meta.text)), speaker: meta.speaker == null ? null : String(meta.speaker), dur: buf.dur, file: meta.url || meta.file || null };
    return { id, text: V.clips[id].text, speaker: V.clips[id].speaker, dur: buf.dur };
  }
  const voiceApi = {
    load: vLoad,
    register: vRegister,
    say: vSay,
    skip: () => vSkip("skipped"),
    clear: () => vClear("cleared"),
    has: (id) => !!V.clips[id],
    ids: () => Object.keys(V.clips),
    line: (id) => { const c = V.clips[id]; return c ? { id, text: c.text, speaker: c.speaker, dur: c.dur } : null; },
    on(h) { V.hooks = Object.assign({}, V.hooks, h || {}); return voiceApi; },
    volume(v) { if (v != null) V.vol = Math.max(0, +v); return V.vol; },
    mute(on = true) { V.mute = !!on; return V.mute; },
    duck(k) { if (k != null) V.duckK = Math.min(1, Math.max(0, +k)); return V.duckK; },
    gap(s) { if (s != null) V.gap = Math.max(0, +s); return V.gap; },
    get speaking() { return !!V.cur; },
    get current() { const L = V.cur; return L ? { id: L.id, text: L.text, speaker: L.speaker, dur: L.dur, endT: L.endT } : null; },
    get queued() { return V.queue.map((L) => L.id); },
    get info() { return Object.assign({}, V.info, { clips: Object.keys(V.clips).length, queued: V.queue.length, speaking: !!V.cur }); }
  };

  // ---- v1.3: pitch chains & Grok Voice controller
  const chains = Object.create(null);
  let grokCtrl = null;
  function ensureGrok(gOpts) {
    if (!grokCtrl || gOpts) grokCtrl = createGrokVoice(Object.assign({}, gOpts || {}, { audio: W }));
    return grokCtrl;
  }

  // ---- the world
  const W = {
    name: NAME, version: VERSION, rate: R, errors, voice: voiceApi, faults: Array.from(faults), spec: SP, tunes: TP,
    get time() { return now(); }, get unlocked() { return S.unlocked; }, get suspended() { return S.suspended; },
    get ac() { return adapter ? adapter.ac : null; },
    get info() { return Object.assign({}, S.info, { voices: S.live.filter((v) => v.end > now()).length, mixing: S.mixing.length, loops: Object.keys(S.loops).length, queue: S.queue.length, time: now() }); },
    has: (n) => !!specOf(n), names: () => Object.keys(SP.snd),
    place: (o) => place(o, S.listener, law),
    listen(cam) { S.listener = toCam(cam); return W; },
    get listener() { return S.listener; },
    clock: { get bpm() { return S.clock.bpm; }, get t0() { return S.clock.t0; }, beats: clockBeats, next: clockNext, set(bpm, t0) { setClock(bpm, t0 == null ? now() : t0); } },
    voices: () => S.live.filter((v) => v.end > now()).map((v) => ({ id: v.id, name: v.name, t: v.t, end: v.end, loop: v.loop, bus: v.bus })),
    mixingVoices: () => S.mixing.map((v) => ({ id: v.id, name: v.name, t: v.t, end: v.end, loop: v.loop, bus: v.bus, capped: v.capped, fadeS: v.fadeS })),
    loops: () => Object.keys(S.loops),
    duckValue: (b) => duckP[b].v,
    play(name, o = {}) {
      const Sp = specOf(name);
      if (!Sp) { S.info.unknown++; return null; }
      o = cloneO(o);
      if (!S.unlocked && !F("PB_UNLOCK_EARLY")) {
        if (Sp.loop) { S.loops[name] = { next: null, o, until: Infinity, pre: true }; return loopHandle(name); }
        S.queue.push({ name, o, wall: S.wall }); S.info.queued++; return null;
      }
      if (S.suspended) { if (Sp.loop) { S.loops[name] = { next: null, o, until: Infinity }; return loopHandle(name); } return null; }
      let t = Math.max(now(), o.when == null ? now() : o.when);
      if (o.beat) t = Math.max(t, clockNext(o.beat, t));
      if (Sp.loop) { S.loops[name] = { next: t, o, until: Infinity }; return loopHandle(name); }
      return voice(name, t, o);
    },
    pitchChain(key, chainOpts) {
      const k = String(key || "default");
      if (!chains[k]) chains[k] = createPitchChain(chainOpts || {});
      return chains[k];
    },
    playBurst(name, o = {}) {
      const key = o.chain != null ? String(o.chain) : String(name);
      if (!chains[key]) chains[key] = createPitchChain(o);
      const t = o.now != null && Number.isFinite(+o.now) ? +o.now : (o.when != null && Number.isFinite(+o.when) ? Math.max(now(), +o.when) : now());
      const res = chains[key].trigger(t);
      if (!res.played) return { played: false, reason: res.reason, step: res.step, rate: res.rate, handle: null };
      const handle = W.play(name, Object.assign({}, o, { rate: res.rate }));
      return { played: true, reason: res.reason, step: res.step, rate: res.rate, handle };
    },
    grokVoice(gOpts) {
      return ensureGrok(gOpts);
    },
    voiceManifest(manifest, mOpts = {}) {
      const gv = mOpts && (mOpts.fetcher || mOpts.voice || mOpts.endpoint || mOpts.model || mOpts.cache != null) ? ensureGrok(mOpts) : ensureGrok();
      const res = gv.registerManifest(manifest, mOpts.loader);
      return {
        registered: res.registered,
        loaded: res.loaded,
        play: (lineId, playOpts) => gv.playManifest(lineId, playOpts),
        entries: () => gv.manifestEntries(),
        controller: gv
      };
    },
    speakGrokVoice(textOrId, sOpts = {}) {
      const gv = ensureGrok();
      if (!sOpts.live && gv.hasManifest(textOrId)) return gv.playManifest(textOrId, sOpts);
      return gv.speak(textOrId, sOpts);
    },
    stop(name, when) {
      const t = when == null ? now() : when;
      for (const k of Object.keys(S.loops)) if (!name || k === name) { if (S.loops[k].next == null || when == null) delete S.loops[k]; else S.loops[k].until = t; }
      if (when == null) for (const v of S.live.slice()) if (!name || v.name === name) { fade(v, t); S.live.splice(S.live.indexOf(v), 1); }
      S.queue = S.queue.filter((e) => name && e.name !== name);
      return W;
    },
    trigger(ev, arg, o = {}) { const out = []; for (const b of SP.on) if (b.ev === ev && (b.arg == null || b.arg === arg)) out.push(W.play(b.snd, o)); return out; },
    follow(cue) {
      if (!cue) return;
      const st = cue.__as || (cue.__as = { i: 0, sk: false, list: (cue.events || []).slice().sort((a, b) => a.T - b.T) });
      if (cue.skipped && !st.sk) { st.sk = true; while (st.i < st.list.length && st.list[st.i].T <= cue.t + 1e-9) st.i++; }
      if (cue.cam) S.listener = toCam(cue.cam);
      while (st.i < st.list.length && st.list[st.i].T <= cue.t + 1e-9) { const e = st.list[st.i++]; W.play(e.name, { at: e.at, vol: e.vol }); }
    },
    bind(e, h) { binds.push({ e, h }); return W; },
    mute(a, b) {
      if (typeof a === "string") {
        if (!BUSES.includes(a)) return W; const on = b !== false;
        if (F("PB_DUCK_VS_MUTE")) { const ts = S.produced; duckP[a].cancel(ts); duckP[a].set(on ? 0 : 1, ts); S.mute[a] = on; return W; }
        S.mute[a] = on; return W;
      }
      S.masterMute = a !== false; return W;
    },
    muted: (b) => (b ? !!S.mute[b] : S.masterMute),
    bus(b, v) { if (!BUSES.includes(b)) return null; if (v != null) S.user[b] = +v; return busGain(b); },
    volume(v) { if (v != null) S.master = +v; return S.master; },
    unlock(ac) {
      if (S.unlocked) return W;
      S.unlocked = true;
      let a = ac || opts.ac || null;
      if (typeof a === "function") { try { a = a(); } catch (e) { a = null; } }
      if (a) adapter = makeAdapter(a);
      if (opts.media && typeof opts.media.play === "function") { try { const r = opts.media.play(); if (r && r.catch) r.catch(() => {}); } catch (e) { /* iPhone fix is best-effort */ } }
      const q = S.queue; S.queue = [];
      if (F("PB_UNLOCK_VS_QUEUE")) for (const k of Object.keys(S.loops)) if (S.loops[k].pre) delete S.loops[k];
      for (const e of q) {
        if ((S.wall - e.wall) * STEP > QUEUE_TTL + 1e-9) { S.info.dropped++; continue; }
        if (F("PB_UNLOCK_VS_QUEUE")) voice(e.name, now(), e.o, { nocap: true }); else W.play(e.name, e.o);
      }
      for (const L of Object.values(S.loops)) delete L.pre;
      if (S.songWant) { const w = S.songWant; S.songWant = null; startSong(w.name, w.mood); }
      return W;
    },
    suspend(on = true) {
      on = !!on; if (on === S.suspended) return W;
      S.suspended = on; if (adapter) adapter.suspend(on);
      if (!on && S.pendingMood) { const m = S.pendingMood; S.pendingMood = null; const p = cur(); if (p && p.kind === "tune") setMood(p, m, now(), true); }
      return W;
    },
    pause() { return W.suspend(true); }, resume() { return W.suspend(false); },
    tick() {
      S.wall++;
      for (let i = binds.length - 1; i >= 0; i--) {
        const { e, h } = binds[i];
        const alive = scene && typeof scene.alive === "function" ? scene.alive(e) : !(e && (e.dead || e.removed || e.alive === false));
        if (!alive) { if (h && h.stop) h.stop(); binds.splice(i, 1); }
        else if (h && h.move && e && e.x != null) h.move(e.z != null ? [e.x, e.y, e.z] : [e.x, e.y]);
      }
      if (!running()) return W;
      vPump();
      S.aTicks++;
      const target = Math.floor(S.aTicks * R / 60);
      while (S.produced < target) mixBlock();
      deliver(target - S.delivered); S.delivered = target;
      return W;
    },
    step(dt) { S.acc += dt; let n = 0; while (S.acc >= STEP - 1e-9) { S.acc -= STEP; if (n >= 10) { S.acc = 0; break; } W.tick(); n++; } return n; },
    mixTo(sample) { while (S.produced < sample && running()) mixBlock(); return S.produced; },
    mixUntil(T) { const s = Math.round(T * R); while (S.produced + B <= s && running()) mixBlock(); return S.produced; },
    capture(on = true) { capture = on ? { L: [], R: [] } : null; return W; },
    take() {
      if (!capture) return { L: new Float32Array(0), R: new Float32Array(0) };
      const n = capture.L.reduce((a, c) => a + c.length, 0), L = new Float32Array(n), Rr = new Float32Array(n); let o = 0;
      for (let i = 0; i < capture.L.length; i++) { L.set(capture.L[i], o); Rr.set(capture.R[i], o); o += capture.L[i].length; }
      capture = { L: [], R: [] }; return { L, R: Rr };
    },
    music: {
      play(name, mood, at) { if (!TP[name] && !fileSongs[name]) return null; if (mood != null) S.moodWant = mood; if (!S.unlocked && !F("PB_UNLOCK_EARLY")) { S.songWant = { name, mood: mood == null ? S.moodWant : mood }; return null; } return startSong(name, mood == null ? S.moodWant : mood, at); },
      mood(name, o = {}) {
        S.moodWant = name; const p = cur(); if (!p || p.kind !== "tune") return null;
        if (S.suspended && F("PB_MOOD_VS_HIDDEN")) { S.pendingMood = name; return null; }
        if (!p.P.mood[name] || (p.mood === name && !o.exact)) return null;
        return setMood(p, name, o.at == null ? now() : o.at, !!o.exact);
      },
      sting(name, o = {}) { const p = cur(); return p && p.kind === "tune" ? sting(p, name, o.at == null ? now() : o.at, !!o.exact) : null; },
      stop(t) { for (const p of S.players) if (p.endS == null) stopPlayer(p, t == null ? now() : t); S.songWant = null; return W; },
      file(name, key, o = {}) { if (!name || TP[name] || !key) return false; fileSongs[name] = { key, vol: o.vol == null ? 0.35 : +o.vol }; return true; },
      cue(name, cine) {
        const pl = plan(TP[name] || "", cine), first = pl.find((e) => e.mood && e.T <= 1e-9);
        const t0 = W.music.play(name, first ? first.mood : undefined); if (t0 == null) return null;
        const p = cur(); for (const e of pl) { if (e === first) continue; if (e.mood) setMood(p, e.mood, t0 + e.T, true); else sting(p, e.sting, t0 + e.T, true); }
        return t0;
      },
      get current() { const p = cur(); return p ? p.name : null; },
      get currentMood() { const p = cur(); return p && p.kind === "tune" ? p.mood : null; },
      log: () => S.mlog.map((e) => Object.assign({}, e)),
      duck: () => { const p = cur(); return p && p.bus ? p.bus.v : 1; },
      tunes: () => Object.keys(TP)
    },
    snapshot() {
      const keep = !F("PB_SNAP_VS_VOICES");
      const vs = (v) => { const o = {}; for (const k of ["id", "name", "kind", "bus", "startS", "t", "end", "n", "gain", "pan", "dg", "wet", "fadeS", "stopS", "rs", "pf", "capped", "loop", "ca", "cb", "cc", "cd"]) o[k] = v[k]; return o; };
      const ps = (p) => p.kind === "file" ? { kind: "file", name: p.name, key: p.key, vol: p.vol, t0: p.t0, t0S: p.t0S, out: p.out.save(), endS: p.endS }
        : { kind: "tune", name: p.name, t0: p.t0, t0S: p.t0S, mood: p.mood, gains: Object.fromEntries(Object.entries(p.gains).map(([k, g]) => [k, g.save()])), filt: p.filt.save(), bus: p.bus.save(), out: p.out.save(), z: Array.from(p.z), stings: p.stings.map((s) => Object.assign({}, s)), endS: p.endS };
      return {
        v: 1, tool: NAME, rate: R, rng: rng.get(),
        scal: { produced: S.produced, delivered: S.delivered, aTicks: S.aTicks, wall: S.wall, acc: S.acc, unlocked: S.unlocked, suspended: S.suspended, nextId: S.nextId, master: S.master, masterMute: S.masterMute, moodWant: S.moodWant, pendingMood: S.pendingMood },
        mute: Object.assign({}, S.mute), user: Object.assign({}, S.user), listener: S.listener && JSON.parse(JSON.stringify(S.listener)), clock: Object.assign({}, S.clock),
        songWant: S.songWant && Object.assign({}, S.songWant), dk: JSON.parse(JSON.stringify(S.dk)), duck: Object.fromEntries(BUSES.map((b) => [b, duckP[b].save()])),
        voices: keep ? S.mixing.map(vs) : [], live: keep ? S.live.map((v) => v.id) : [], loops: keep ? Object.fromEntries(Object.entries(S.loops).map(([k, L]) => [k, Object.assign(JSON.parse(JSON.stringify(L)), { until: isFinite(L.until) ? L.until : null })])) : {},
        queue: JSON.parse(JSON.stringify(S.queue)), players: S.players.map(ps), mlog: S.mlog.map((e) => Object.assign({}, e)), info: Object.assign({}, S.info),
        conv: conv ? conv.save(!F("PB_SAVE_VS_JSON")) : null, fifo: F("PB_SAVE_VS_JSON") ? [fifoL.slice(0, fifoN), fifoR.slice(0, fifoN)] : [Array.from(fifoL.subarray(0, fifoN)), Array.from(fifoR.subarray(0, fifoN))]
      };
    },
    restore(s) {
      if (!s || s.tool !== NAME || s.rate !== R) { errors.push("restore: not an Audio System v1 snapshot at this rate"); return W; }
      vClear("cleared");   // v1.2: voice state is not saved; a restored world has no line running, and the UI gets onEnd "cleared"
      for (const k of Object.keys(chains)) chains[k].reset();   // v1.3: clear pitch chains on restore
      Object.assign(S, JSON.parse(JSON.stringify(s.scal)));
      rng.set(s.rng);
      S.mute = Object.assign({}, s.mute); S.user = Object.assign({}, s.user); S.listener = s.listener && JSON.parse(JSON.stringify(s.listener));
      if (!F("PB_CLOCK_VS_STING")) S.clock = Object.assign({}, s.clock);
      S.songWant = s.songWant && Object.assign({}, s.songWant); S.dk = JSON.parse(JSON.stringify(s.dk));
      for (const b of BUSES) duckP[b].load(s.duck[b]);
      S.mixing = s.voices.map((o) => { const Sp = specOf(o.name); const buf = Sp ? buildBuf(Sp, o.pf, o.rs) : null; return Object.assign({}, o, { l: buf ? buf.l : new Float32Array(o.n), r: buf ? buf.r : null }); });
      S.live = s.live.map((id) => S.mixing.find((v) => v.id === id)).filter(Boolean);
      for (const k of Object.keys(S.loops)) if (!(k in s.loops)) delete S.loops[k];
      for (const [k, L] of Object.entries(s.loops)) { const c = JSON.parse(JSON.stringify(L)); if (c.until == null) c.until = Infinity; S.loops[k] = Object.assign(S.loops[k] || {}, c); }
      S.queue = JSON.parse(JSON.stringify(s.queue));
      S.players = s.players.map((q) => {
        if (q.kind === "file") { const p = { kind: "file", name: q.name, key: q.key, vol: q.vol, t0: q.t0, t0S: q.t0S, buf: sampleBuf(q.key, 1) || { l: new Float32Array(1), r: null, n: 1 }, out: new Param(0), endS: q.endS }; p.out.load(q.out); return p; }
        const X = tuneX(q.name), P = X.P;
        const p = { kind: "tune", name: q.name, t0: q.t0, t0S: q.t0S, spb: 60 / P.bpm, P, X, mood: q.mood, gains: {}, filt: new Param(nyq), bus: new Param(1), out: new Param(P.vol), z: Float64Array.from(q.z), stings: q.stings.map((x) => Object.assign({}, x)), endS: q.endS };
        for (const k of P.order) { p.gains[k] = new Param(0); if (q.gains[k]) p.gains[k].load(q.gains[k]); }
        p.filt.load(q.filt); p.bus.load(q.bus); p.out.load(q.out); return p;
      });
      S.mlog = s.mlog.map((e) => Object.assign({}, e)); S.info = Object.assign({}, s.info);
      if (conv && s.conv) conv.load(s.conv);
      fifoN = s.fifo[0].length; if (fifoL.length < fifoN) { fifoL = new Float32Array(fifoN * 2); fifoR = new Float32Array(fifoN * 2); }
      fifoL.set(s.fifo[0]); fifoR.set(s.fifo[1]);
      return W;
    }
  };
  return W;
}

/**
 * renderOffline(src, plan, { seconds, rate, listen, fault, assets }) -> { L, R, rate, seconds, hash, peak, rms, log, info, errors, ms }
 * plan items (seconds): { T, play, at, pan, vol, beat } | { T, stop } | { T, tune, mood } | { T, mood, exact } | { T, sting, exact }
 *   | { T, mute: bus|true, on } | { T, bus, vol } | { T, listen } | { T, trigger, arg, at }. Same text + plan = same samples.
 */
export function renderOffline(src, list = [], o = {}) {
  const t0 = nowMs(), W = createAudio(src, Object.assign({}, o, { rate: o.rate || 48000 })), R = W.rate;
  W.unlock(); W.capture(true); if (o.listen) W.listen(o.listen);
  const ev = list.slice().sort((a, b) => a.T - b.T), secs = o.seconds || Math.max(1, ...ev.map((e) => e.T + 2));
  for (const e of ev) {
    W.mixUntil(e.T);
    if (e.play != null) W.play(e.play, { when: e.T, at: e.at, pan: e.pan, vol: e.vol, beat: e.beat, cam: e.cam });
    else if (e.stop != null) W.stop(e.stop === true ? undefined : e.stop, e.T);
    else if (e.tune != null) W.music.play(e.tune, e.mood, e.T);
    else if (e.mood != null) W.music.mood(e.mood, { at: e.T, exact: !!e.exact });
    else if (e.sting != null) W.music.sting(e.sting, { at: e.T, exact: !!e.exact });
    else if (e.mute != null) W.mute(e.mute, e.on !== false);
    else if (e.bus != null) W.bus(e.bus, e.vol);
    else if (e.listen != null) W.listen(e.listen);
    else if (e.trigger != null) W.trigger(e.trigger, e.arg, { at: e.at });
  }
  const n = Math.ceil(secs * R); W.mixTo(n);
  const cap = W.take(), L = cap.L.subarray(0, n), Rr = cap.R.subarray(0, n);
  let pk = 0, q = 0; for (const ch of [L, Rr]) for (let i = 0; i < ch.length; i++) { const a = Math.abs(ch[i]); if (a > pk) pk = a; q += ch[i] * ch[i]; }
  return { L, R: Rr, rate: R, seconds: secs, hash: hashPCM(L, Rr), peak: pk, rms: Math.sqrt(q / Math.max(1, 2 * L.length)), log: W.music.log(), info: W.info, errors: W.errors, ms: nowMs() - t0 };
}
