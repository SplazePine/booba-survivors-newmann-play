// Overgrown Conservatory stage theme - "Sunken Ziggurat Canopy" (2026-12-28).
// Lush, eerie ancient-jungle / briar gothic theme for Stage 3 (The Overgrown Conservatory) in E Phrygian at 96 BPM:
// a 2-bar intro (low drum, warm bass, harp rising out of the canopy) that plays once, then a 16-bar body that loops forever
// (A: bars 1-8 the Phrygian i - bII sway Em - F with a breathy reed melody, B: bars 9-16 a darker turn through Dm and C
// with woody plucks answering the harp).
//
// 8 voice lanes, one note each, never more:
//   V1 breathy reed (eerie modal melody)        V2 woody pluck (kalimba / marimba-like answers)
//   V3 harp (flowing plucked arpeggios)         V4 warm brooding bass (round synth bass + sub)
//   V5 + V6 dark choir / organ pad (two voices, slow swell)   V7 soft frame drum pulse    V8 quiet brushed shaker
// Same architecture as audio/scarlet-nave-theme.js: deterministic offline PCM render (seeded xorshift noise only), one shared
// dark cross-feedback echo, warm master low-pass, soft-knee ceiling at -1.3 dBFS. Note tails and the echo wrap across the loop
// seam (intro + 3 body passes are rendered, the third body pass is the steady loop). The PCM is handed to the engine's
// Audio System v1.3 (createAudio from ./vendor/newmann.js) and played on its music bus; unlock, M mute, pause / suspend,
// level-up ducking and the game-over fade all go through that one audio world (one AudioContext at most).

export const TRACK = Object.freeze({
  title: "Overgrown Conservatory - Sunken Ziggurat Canopy", key: "E Phrygian", bpm: 96, sampleRate: 44100,
  introBars: 2, bodyBars: 16, beatsPerBar: 4, voices: 8, lowpassHz: 3800, echoSeconds: 60 / 96 * 0.75, echoFeedback: 0.36,
  echoWet: 0.45, ceilingDbfs: -1.3, trimDb: -2.2,
});

const SR = TRACK.sampleRate;
const BEAT = 60 / TRACK.bpm;
const STEP = BEAT / 4;
const BAR = BEAT * 4;
const midiHz = (m) => 440 * Math.pow(2, (m - 69) / 12);

// ---------------------------------------------------------------- score
const CH = {
  Em: { r: 40, t: [64, 67, 71] },
  F:  { r: 41, t: [65, 69, 72] },
  Dm: { r: 38, t: [62, 65, 69] },
  C:  { r: 36, t: [60, 64, 67] },
  Am: { r: 33, t: [60, 64, 69] },
  G:  { r: 43, t: [62, 67, 71] },
};
const INTRO = ["Em", "F"];
const BODY = ["Em", "F", "Em", "F", "Em", "Dm", "F", "Em", "Em", "F", "Dm", "C", "Am", "F", "F", "Em"];

// melodies: [midi, length in 16ths]; 0 = rest. Each bar sums to 16.
const REED_INTRO = [
  [[0, 16]],
  [[0, 12], [71, 4]],
];
const REED_A = [
  [[76, 6], [77, 2], [76, 4], [71, 4]],
  [[72, 8], [69, 4], [72, 4]],
  [[71, 4], [67, 4], [71, 6], [72, 2]],
  [[77, 8], [76, 8]],
  [[76, 6], [77, 2], [79, 4], [76, 4]],
  [[74, 8], [77, 8]],
  [[72, 4], [77, 4], [81, 4], [77, 4]],
  [[76, 12], [0, 4]],
];
const REED_B = [
  [[79, 4], [76, 4], [72, 4], [71, 4]],
  [[72, 6], [77, 2], [81, 8]],
  [[81, 4], [77, 4], [74, 8]],
  [[76, 8], [79, 4], [76, 4]],
  [[76, 4], [81, 4], [84, 6], [81, 2]],
  [[81, 8], [77, 8]],
  [[77, 4], [76, 4], [72, 4], [77, 4]],
  [[76, 12], [0, 2], [77, 1], [76, 1]],
];
const WOOD_B = [
  [[0, 16]],
  [[0, 8], [84, 4], [81, 4]],
  [[0, 16]],
  [[84, 4], [0, 4], [79, 4], [0, 4]],
  [[0, 8], [88, 4], [84, 4]],
  [[0, 16]],
  [[81, 4], [0, 4], [84, 4], [81, 4]],
  [[0, 8], [79, 4], [0, 4]],
];

const LANES = [
  { name: "reed", kind: "reed", pan: 0.05, send: 0.36 },
  { name: "wood", kind: "wood", pan: 0.32, send: 0.34 },
  { name: "harp", kind: "harp", pan: -0.36, send: 0.36 },
  { name: "bass", kind: "bass", pan: 0.0, send: 0.05 },
  { name: "padA", kind: "pad", pan: -0.45, send: 0.42 },
  { name: "padB", kind: "pad", pan: 0.45, send: 0.42 },
  { name: "drum", kind: "drum", pan: 0.0, send: 0.18 },
  { name: "shaker", kind: "shaker", pan: 0.2, send: 0.14 },
];

function buildScore() {
  const q = (bar, st) => Math.round((bar * BAR + st * STEP) * SR);
  const V = Object.fromEntries(LANES.map((l) => [l.name, []]));
  const bars = INTRO.concat(BODY);
  const reedBars = REED_INTRO.concat(REED_A, REED_B);
  const total = bars.length;
  const reps = 4;
  const seq = [];
  for (let b = 0; b < INTRO.length; b++) seq.push({ b, bar: b });
  for (let r = 0; r < reps; r++) for (let b = INTRO.length; b < total; b++) seq.push({ b, bar: INTRO.length + r * BODY.length + (b - INTRO.length) });
  for (const { b, bar } of seq) {
    const ch = CH[bars[b]], intro = b < INTRO.length, body = b - INTRO.length, sect = intro ? "intro" : body < 8 ? "A" : "B";
    // reed melody
    let st = 0;
    for (const [m, len] of reedBars[b]) { if (m) V.reed.push({ s: q(bar, st), d: Math.round(len * STEP * SR * 0.94), m, v: sect === "B" ? 0.95 : 0.85 }); st += len; }
    // woody pluck answers in B
    if (sect === "B") { st = 0; for (const [m, len] of WOOD_B[body - 8]) { if (m) V.wood.push({ s: q(bar, st), d: 0, m, v: 0.72 }); st += len; } }
    else if (sect === "A" && body % 4 === 3) { V.wood.push({ s: q(bar, 12), d: 0, m: 83, v: 0.5 }); V.wood.push({ s: q(bar, 14), d: 0, m: 79, v: 0.45 }); }
    // dark pad dyad
    const dyad = sect === "B" ? [ch.t[0], ch.t[2]] : [ch.t[1], ch.t[2]];
    const pv = intro ? 0.66 + b * 0.08 : sect === "A" ? 0.66 : 0.78;
    V.padA.push({ s: q(bar, 0), d: Math.round(BAR * SR * 0.99), m: dyad[0] - (sect === "B" ? 0 : 0), v: pv });
    V.padB.push({ s: q(bar, 0), d: Math.round(BAR * SR * 0.99), m: dyad[1], v: pv * 0.9 });
    // warm brooding bass: slow root / fifth, dotted rhythm
    if (intro) {
      V.bass.push({ s: q(bar, 0), d: Math.round(15.2 * STEP * SR), m: ch.r - 12, v: 0.8 + b * 0.08 });
    } else {
      const pat = [[0, 6, 0], [6, 2, 0], [8, 4, 7], [12, 4, 0]];
      for (const [s2, len, off] of pat) V.bass.push({ s: q(bar, s2), d: Math.round((len - 0.4) * STEP * SR), m: ch.r - 12 + off, v: s2 === 0 ? 0.98 : 0.82 });
    }
    // harp arpeggios: flowing 8ths (intro rises slowly in quarters), 16th flourish at phrase ends
    const tones = [ch.t[0] - 12, ch.t[1] - 12, ch.t[2] - 12, ch.t[0], ch.t[1], ch.t[2], ch.t[0] + 12];
    const shape = sect === "B" ? [2, 3, 4, 5, 6, 5, 4, 3] : [1, 2, 3, 4, 5, 4, 3, 2];
    const end16 = !intro && body % 4 === 3;
    for (let s2 = 0; s2 < 16; s2++) {
      if (intro) { if (s2 % 4 !== 0 || (b === 0 && s2 < 4)) continue; }
      else if (s2 % 2 === 1 && !(end16 && s2 >= 12)) continue;
      const ix = end16 && s2 >= 12 ? [6, 5, 4, 3][s2 - 12] : shape[((s2 / 2) | 0) % 8];
      V.harp.push({ s: q(bar, s2), d: 0, m: tones[ix] + 12, v: (s2 % 4 === 0 ? 0.78 : 0.6) * (intro ? 0.75 : 1) });
    }
    // subtle rhythmic pulse: soft frame drum on 1 and the "and" of 3, shaker on off-beat 8ths
    if (!intro || b === 1) V.drum.push({ s: q(bar, 0), d: 0, m: 38, v: intro ? 0.5 : 0.8 });
    if (!intro) V.drum.push({ s: q(bar, 10), d: 0, m: 38, v: 0.5 });
    if (sect === "B") V.drum.push({ s: q(bar, 6), d: 0, m: 45, v: 0.38 });
    if (!intro) for (let s2 = 2; s2 < 16; s2 += 4) V.shaker.push({ s: q(bar, s2), d: 0, m: 0, v: sect === "B" ? 0.6 : 0.45 });
  }
  return V;
}


// ---------------------------------------------------------------- deterministic noise (xorshift32)
function makeNoise(seed) {
  let s = seed | 0 || 0x9e3779b9;
  return () => { s ^= s << 13; s |= 0; s ^= s >>> 17; s ^= s << 5; s |= 0; return (s >>> 0) / 2147483648 - 1; };
}

// ---------------------------------------------------------------- wavetables (harmonic-weighted, SPC700-like, no aliasing edges)
function table(harm) {
  const N = 2048, t = new Float32Array(N + 1);
  let peak = 0;
  for (let i = 0; i < N; i++) { let v = 0; for (let h = 0; h < harm.length; h++) v += harm[h] * Math.sin(2 * Math.PI * (h + 1) * i / N); t[i] = v; if (Math.abs(v) > peak) peak = Math.abs(v); }
  for (let i = 0; i < N; i++) t[i] /= peak; t[N] = t[0];
  return t;
}
const WAVE = {
  bass: table([1, 0.42, 0.16, 0.06, 0.02]),                          // round warm synth bass
  pad: table([1, 0.46, 0.24, 0.3, 0.16, 0.08, 0.1, 0.05, 0.03]),     // soft choir "aah"
  organ: table([0.85, 0.5, 0, 0.3, 0, 0, 0, 0.12]),                  // pipe organ 16' + 8' + 4' + 2'
  harp: table([1, 0.46, 0.2, 0.1, 0.04, 0.02]),                      // plucked string
  wood: table([1, 0.18, 0.34, 0.06, 0.1, 0.02]),                     // woody marimba / kalimba-like pluck (odd harmonics)
  reed: table([1, 0.38, 0.5, 0.18, 0.09, 0.05, 0.02]),               // soft breathy reed
};
const SINE = (() => { const t = new Float32Array(4097); for (let i = 0; i <= 4096; i++) t[i] = Math.sin(2 * Math.PI * i / 4096); return t; })();
function osc(t, ph) { const x = ph * 2048, i = x | 0, f = x - i; return t[i] + (t[i + 1] - t[i]) * f; }
const lpCoef = (hz) => 1 - Math.exp(-2 * Math.PI * hz / SR);
const tailFade = (end, i, n) => { const tail = end - i; return tail < n ? tail / n : 1; };

// notes: [{ s: start sample, d: gate samples, m: midi, v: velocity }]
// Sustained voices: pad (choir + organ, two detuned layers), bass (round + sub sine), reed (breathy lead with delayed vibrato).
const SUST = {
  pad:  { a: 0.55, d: 0.8, s: 0.88, r: 0.6, cut: 2100, gain: 0.2 },
  bass: { a: 0.012, d: 0.25, s: 0.78, r: 0.12, cut: 620, gain: 0.46 },
  reed: { a: 0.06, d: 0.35, s: 0.74, r: 0.2, cut: 2100, vib: 4.6, vibDepth: 0.11, vibDelay: 0.35, gain: 0.2 },
};
function renderSustained(kind, notes, out, act, n) {
  const P = SUST[kind];
  let prevEnd = -1, prevM = null;
  for (const nt of notes) {
    const s0 = nt.s, gate = nt.d, rel = Math.round(P.r * SR);
    const legato = prevEnd >= s0 - 2 && prevM != null;
    const end = Math.min(n, s0 + gate + rel);
    let ph = 0, ph2 = 0, lp = 0, lp2 = 0, level = 0, fHold = 0;
    let decE = 1;
    const c = lpCoef(P.cut), atk = Math.max(1, Math.round(P.a * SR)), dec = Math.max(1, Math.round(P.d * SR)), decK = Math.exp(-1 / dec);
    for (let i = s0; i < end; i++) {
      const t = (i - s0) / SR, g = i - s0;
      let env;
      if (g < gate) {
        if (g < atk) env = legato ? 0.85 + 0.15 * (g / atk) : g / atk;
        else env = P.s + (1 - P.s) * decE;
        decE *= decK;
        level = env;
      } else { env = level * (1 - (g - gate) / rel); if (env < 0) env = 0; }
      if (env <= 0.0008) { if (g >= gate) break; else continue; }
      let m = nt.m;
      if (legato && prevM !== nt.m && t < 0.04) m = prevM + (nt.m - prevM) * (t / 0.04);
      if (P.vib && t > P.vibDelay) m += P.vibDepth * Math.min(1, (t - P.vibDelay) / 0.3) * Math.sin(2 * Math.PI * P.vib * (t - P.vibDelay));
      if ((g & 15) === 0 || fHold === 0) fHold = midiHz(m);   // pitch moves slowly (vibrato / legato glide): refresh every 16 samples
      const f = fHold;
      ph += f / SR; if (ph >= 1) ph -= 1;
      let x;
      if (kind === "pad") {
        ph2 += f * 1.004 / SR; if (ph2 >= 1) ph2 -= 1;
        x = 0.42 * osc(WAVE.pad, ph) + 0.34 * osc(WAVE.pad, ph2) + 0.24 * osc(WAVE.organ, ph);
      } else if (kind === "bass") {
        ph2 += f * 0.5 / SR; if (ph2 >= 1) ph2 -= 1;
        x = 0.78 * osc(WAVE.bass, ph) + 0.3 * osc(SINE, ph2);
      } else x = osc(WAVE.reed, ph);
      lp += c * (x - lp); lp2 += c * (lp - lp2);
      out[i] += lp2 * env * nt.v * P.gain;
      if (env > 0.002) act[i] = 1;
    }
    prevEnd = s0 + gate; prevM = nt.m;
  }
}

// Struck / plucked voices: celesta, bell, chime (additive, inharmonic partials, exponential decay) and harp / wood plucks.
// partials: [ratio, amplitude, decay scale]
const STRUCK = {
  celesta: { p: [[1, 1, 1], [2, 0.32, 0.55], [3, 0.1, 0.35], [4.02, 0.05, 0.22]], tau: 1.0, pitchK: 0.015, gain: 0.3, maxLen: 2.4 },
  bell:    { p: [[1, 1, 1], [2.0, 0.42, 0.8], [2.76, 0.22, 0.55], [5.4, 0.07, 0.25]], tau: 3.2, pitchK: 0.03, gain: 0.26, maxLen: 6.0 },
  chime:   { p: [[1, 1, 1], [2.76, 0.3, 0.6], [5.4, 0.12, 0.3], [8.93, 0.04, 0.15]], tau: 2.2, pitchK: 0.025, gain: 0.2, maxLen: 4.5 },
};
function renderStruck(kind, notes, out, act, n) {
  const P = STRUCK[kind];
  for (const nt of notes) {
    const s0 = nt.s, f = midiHz(nt.m);
    const tau = Math.max(0.35, P.tau - P.pitchK * Math.max(0, nt.m - 60));
    const len = Math.min(n - s0, Math.round(Math.min(P.maxLen, tau * 4.5) * SR));
    const parts = P.p.filter(([r]) => f * r < SR * 0.45);
    // sine wavetable oscillators (linear interpolation), amplitude decays multiplicatively
    const inc = parts.map(([r]) => f * r / SR);
    const phs = parts.map(() => 0);
    const dk = parts.map(([, , ds]) => Math.exp(-1 / (tau * ds * SR)));
    const amp = parts.map(([, a]) => a);
    const env0 = 1 / (0.0025 * SR);
    const ST = SINE, SN = 4096;
    for (let j = 0; j < len; j++) {
      let x = 0, dmax = 0;
      for (let k = 0; k < parts.length; k++) {
        const xp = phs[k] * SN, ii = xp | 0, fr = xp - ii;
        x += amp[k] * (ST[ii] + (ST[ii + 1] - ST[ii]) * fr);
        let pp = phs[k] + inc[k]; if (pp >= 1) pp -= 1; phs[k] = pp;
        amp[k] *= dk[k]; if (amp[k] > dmax) dmax = amp[k];
      }
      if (j > 0.05 * SR && dmax < 0.004) break;
      const env = Math.min(1, j * env0) * tailFade(len, j, 400);
      out[s0 + j] += x * env * nt.v * P.gain;
      if (env * dmax > 0.003) act[s0 + j] = 1;
    }
  }
}

function renderPluck(kind, notes, out, act, n) {
  const wood = kind === "wood";
  for (const nt of notes) {
    const s0 = nt.s;
    const tau = wood ? Math.max(0.12, 0.42 - 0.006 * Math.max(0, nt.m - 55)) : Math.max(0.25, 1.2 - 0.012 * Math.max(0, nt.m - 55));
    const len = Math.min(n - s0, Math.round((wood ? 1.2 : 1.6) * SR * (wood ? 0.8 : 1)));
    let ph = 0, lp = 0, lp2 = 0;
    const c = lpCoef(wood ? 2400 : 3200);
    const fInc = midiHz(nt.m) / SR, decK = Math.exp(-1 / (tau * SR));
    const brK = Math.exp(-1 / ((wood ? 0.02 : 0.05) * SR));
    let decE = 1, brE = 1;
    for (let j = 0; j < len; j++) {
      const t = j / SR;
      ph += fInc; if (ph >= 1) ph -= 1;
      let x = osc(wood ? WAVE.wood : WAVE.harp, ph) * (wood ? 0.7 + 0.3 * brE : 0.75 + 0.25 * brE);
      const env = Math.min(1, j / (0.002 * SR)) * decE * tailFade(len, j, 400);
      decE *= decK; brE *= brK;
      lp += c * (x - lp); lp2 += c * (lp - lp2);
      out[s0 + j] += lp2 * env * nt.v * (wood ? 0.3 : 0.26);
      if (env > 0.003) act[s0 + j] = 1;
    }
  }
}

// Percussion: soft low frame drum / timpani-like pulse and a quiet brushed shaker (band-limited, dark).
function renderDrum(kind, nt, out, act, n, noise) {
  const s0 = nt.s;
  if (kind === "drum") {
    const len = Math.min(n - s0, Math.round(0.6 * SR));
    let ph = 0, lp = 0; const c = lpCoef(520);
    const f0 = midiHz(nt.m);
    for (let j = 0; j < len; j++) {
      const t = j / SR;
      const f = f0 * (1 + 0.45 * Math.exp(-t / 0.025));
      ph += f / SR; if (ph >= 1) ph -= 1;
      const x = Math.sin(2 * Math.PI * ph) + 0.2 * Math.sin(4 * Math.PI * ph) + noise() * Math.exp(-t / 0.006) * 0.25;
      const env = Math.min(1, j / (0.003 * SR)) * Math.exp(-t / 0.24) * tailFade(len, j, 300);
      lp += c * (x - lp);
      out[s0 + j] += lp * env * nt.v * 0.6;
      if (env > 0.004) act[s0 + j] = 1;
    }
  } else {
    const len = Math.min(n - s0, Math.round(0.1 * SR));
    let lpA = 0, lpB = 0; const cHi = lpCoef(5200), cLo = lpCoef(2200);
    for (let j = 0; j < len; j++) {
      const t = j / SR;
      lpA += cHi * (noise() - lpA); lpB += cLo * (lpA - lpB);
      const x = lpA - lpB;
      const env = Math.min(1, j / (0.003 * SR)) * Math.exp(-t / 0.03) * tailFade(len, j, 200);
      out[s0 + j] += x * env * nt.v * 0.14;
      if (env > 0.01) act[s0 + j] = 1;
    }
  }
}

function renderLane(kind, notes, out, act, n, seed) {
  if (kind === "pad" || kind === "bass" || kind === "reed") renderSustained(kind, notes, out, act, n);
  else if (STRUCK[kind]) renderStruck(kind, notes, out, act, n);
  else if (kind === "harp" || kind === "wood") renderPluck(kind, notes, out, act, n);
  else renderDrum(kind, notes, out, act, n, makeNoise(seed));
}

// ---------------------------------------------------------------- full track render
// Renders intro + 3 body passes into one long buffer so every note tail and the shared echo wrap naturally across the
// loop seam; the third body pass is the steady loop (it carries the tail of the second pass), the first body pass follows
// the intro (it carries the intro's tail).
let cached = null;
function* renderSteps(opts = {}) {
  if (cached && !opts.fresh) return cached;
  const IB = TRACK.introBars, BB = TRACK.bodyBars;
  const introN = Math.round(IB * BAR * SR), bodyN = Math.round(BB * BAR * SR);
  const N = introN + 4 * bodyN;   // one extra pass so the steady loop's own note tails are never cut by the buffer end
  const V = buildScore();
  const names = LANES.map((l) => l.name);
  const buf = {}, act = {};
  for (let ix = 0; ix < names.length; ix++) {
    const nm = names[ix];
    buf[nm] = new Float32Array(N); act[nm] = new Uint8Array(N);
    renderLane(LANES[ix].kind, V[nm], buf[nm], act[nm], N, 0x2c7f13 + ix * 7919);
    yield;
  }
  const voiceCount = new Uint8Array(N);
  let maxVoices = 0, over = 0;
  for (let i = 0; i < N; i++) { let c = 0; for (const nm of names) c += act[nm][i]; voiceCount[i] = c; if (c > maxVoices) maxVoices = c; if (c > 8) over++; }
  yield;
  // stereo mix + echo sends
  const dryL = new Float32Array(N), dryR = new Float32Array(N), snd = new Float32Array(N);
  for (const L of LANES) {
    const x = (L.pan + 1) / 2, gl = Math.cos(x * Math.PI / 2), gr = Math.sin(x * Math.PI / 2), b = buf[L.name];
    for (let i = 0; i < N; i++) { const v = b[i]; dryL[i] += v * gl; dryR[i] += v * gr; snd[i] += v * L.send; }
  }
  // shared dark cross-feedback echo, damped feedback
  const D = Math.round(TRACK.echoSeconds * SR), fb = TRACK.echoFeedback, damp = lpCoef(2200);
  const eL = new Float32Array(N), eR = new Float32Array(N);
  const st = { L: new Float32Array(D), R: new Float32Array(D), p: 0, lpL: 0, lpR: 0 };
  for (let j = 0; j < N; j++) {
    const p = st.p, dL = st.L[p], dR = st.R[p], x = snd[j];
    st.lpL += damp * ((x + fb * dR) - st.lpL);
    st.lpR += damp * ((x + fb * dL) - st.lpR);
    st.L[p] = st.lpL; st.R[p] = st.lpR;
    eL[j] = dL; eR[j] = dR;
    st.p = p + 1 === D ? 0 : p + 1;
  }
  const wet = TRACK.echoWet;
  const mk = (len) => ({ L: new Float32Array(len), R: new Float32Array(len) });
  const intro = mk(introN), firstBody = mk(bodyN), body = mk(bodyN);
  const copy = (dst, off, len) => { for (let i = 0; i < len; i++) { dst.L[i] = dryL[off + i] + wet * eL[off + i]; dst.R[i] = dryR[off + i] + wet * eR[off + i]; } };
  copy(intro, 0, introN); copy(firstBody, introN, bodyN); copy(body, introN + 2 * bodyN, bodyN);   // third body pass: tails of the second pass wrapped in, its own tails continue into the fourth
  yield;
  // output smoothing + warm master low-pass, then peak normalisation with a gentle soft knee above -4 dBFS
  const smooth = lpCoef(9500), warm = lpCoef(TRACK.lowpassHz / 0.8);
  // filter the playback stream intro -> first body -> steady body as one continuous signal (as Stage 1 does), so the
  // steady loop starts with the filter state left by the end of the first body pass (smooth loop seam)
  const all = [];
  for (const side of ["L", "R"]) {
    const st = new Float32Array(introN + 2 * bodyN);
    st.set(intro[side], 0); st.set(firstBody[side], introN); st.set(body[side], introN + bodyN);
    let a = 0, b = 0, c = 0;
    for (let i = 0; i < st.length; i++) { a += smooth * (st[i] - a); b += warm * (a - b); c += warm * (b - c); st[i] = c; }
    intro[side] = st.slice(0, introN); firstBody[side] = st.slice(introN, introN + bodyN); body[side] = st.slice(introN + bodyN);
  }
  all.push(intro.L, intro.R, firstBody.L, firstBody.R, body.L, body.R);
  let peak = 0; for (const ch of all) for (let i = 0; i < ch.length; i++) { const a = Math.abs(ch[i]); if (a > peak) peak = a; }
  const ceil = Math.pow(10, TRACK.ceilingDbfs / 20), knee = Math.pow(10, -4 / 20);
  const shape = (x) => { const a = Math.abs(x); if (a <= knee) return x; const y = knee + (ceil - knee) * Math.tanh((a - knee) / (ceil - knee)); return x < 0 ? -y : y; };
  const g = (ceil * 0.98) / Math.max(peak, 1e-9);
  for (const ch of all) for (let i = 0; i < ch.length; i++) ch[i] = shape(ch[i] * g);
  // loudness trim so the theme sits at Stage 1's RMS (about -16.7 dBFS)
  const trim = Math.pow(10, (TRACK.trimDb || 0) / 20);
  if (trim !== 1) for (const ch of all) for (let i = 0; i < ch.length; i++) ch[i] *= trim;
  cached = {
    sampleRate: SR, bpm: TRACK.bpm, introFrames: introN, bodyFrames: bodyN, introSec: introN / SR, loopSec: bodyN / SR,
    intro, firstBody, body, voiceCount, maxVoices, voicesOver8: over, voiceNames: names,
    notes: Object.fromEntries(names.map((nm) => [nm, V[nm].length])),
  };
  return cached;
}

// Synchronous full render (Node verification + WAV previews).
function renderTheme(opts = {}) {
  if (cached && !opts.fresh) return cached;
  const it = renderSteps(opts);
  let r = it.next();
  while (!r.done) r = it.next();
  return cached;
}
// Browser pre-render spread over macrotasks (globalThis.setTimeout with an anonymous callback, as Stage 1's deferred pre-render), so building the ~2 minute
// PCM never blocks one frame for seconds. Resolves through the same cached result as renderTheme().
let pending = null;
function renderThemeChunked() {
  if (cached) return Promise.resolve(cached);
  if (pending) return pending;
  pending = new Promise((resolve, reject) => {
    const it = renderSteps({});
    const pump = () => {
      try {
        const r = it.next();
        if (r.done) { resolve(cached); return; }
        globalThis.setTimeout(() => { pump(); }, 120);
      } catch (e) { reject(e); }
    };
    globalThis.setTimeout(() => { pump(); }, 120);
  });
  return pending;
}

export function renderOvergrownConservatoryTheme(opts = {}) { return renderTheme(opts); }

// ---------------------------------------------------------------- game-side controller (browser)
// Routes everything through one Audio System v1.3 world on its music bus. The AudioContext is created once, on the first
// user gesture, and handed to audio.unlock(); the world's output is routed through one music low-pass (opts.out) so the
// level-up screen can muffle the music without a second context.
export function createOvergrownConservatoryMusic(createAudio) {
  const doc = typeof document !== "undefined" ? document : null;
  const win = typeof window !== "undefined" ? window : null;
  const S = {
    unlocked: false, started: false, muted: false, ducked: false, hidden: false, fading: false, failed: null,
    duck: 1, level: 1, lastMode: null, bodyLooped: false, introEndAt: null, contexts: 0, stats: null, starts: 0, gestured: false,
  };
  let audio = null, ac = null, lp = null, track = null;

  function buildWorld() {
    if (audio || !track) return;
    try {
      const store = {
        conservatoryIntro: { channels: [track.intro.L, track.intro.R], sampleRate: SR },
        conservatoryBodyFirst: { channels: [track.firstBody.L, track.firstBody.R], sampleRate: SR },
        conservatoryBody: { channels: [track.body.L, track.body.R], sampleRate: SR },
      };
      const assets = { has: (k) => Object.prototype.hasOwnProperty.call(store, k), get: (k) => store[k] || null };
      const src = { sound: "sample conservatoryIntro conservatoryIntro bus music max 2\nsample conservatoryBodyFirst conservatoryBodyFirst bus music max 2\nsample conservatoryBody conservatoryBody bus music max 2 loop\nbus music 1" };
      const AC = win && (win.AudioContext || win.webkitAudioContext);
      if (AC) {
        try { ac = new AC({ sampleRate: SR }); } catch (e) { ac = null; }
        if (!ac) { try { ac = new AC(); } catch (e) { ac = null; } }
      }
      const o = { rate: SR, assets };
      if (ac) {
        S.contexts = 1;
        try {
          lp = ac.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = TRACK.lowpassHz; lp.Q.value = 0.5;
          lp.connect(ac.destination); o.out = lp;
        } catch (e) { lp = null; }
        o.ac = ac;
      }
      audio = createAudio(src, o);
      if (audio.errors && audio.errors.length) S.failed = audio.errors.join("; ");
    } catch (e) { S.failed = String((e && e.message) || e); }
  }

  function unlock() {
    if (S.unlocked) {
      if (ac && ac.state === "suspended" && !S.hidden && S.lastMode !== "pause") { try { const r = ac.resume(); if (r && r.catch) r.catch(() => {}); } catch (e) { /* ignore */ } }
      return;
    }
    if (!track) return;
    buildWorld();
    if (!audio) return;
    try { audio.unlock(ac || undefined); } catch (e) { S.failed = String((e && e.message) || e); }
    S.unlocked = !!audio.unlocked;
  }

  // Pre-render the deterministic PCM shortly after boot (a macrotask, not a clock), so the first click starts instantly.
  function prerender() {
    if (track) return;
    if (win && typeof win.setTimeout === "function") {
      // chunked pre-render: if the player already pressed a key / clicked before the PCM was ready, unlock now
      renderThemeChunked().then((t) => { track = t; S.stats = measure(track); if (S.gestured && !S.unlocked) unlock(); }).catch((e) => { S.failed = String((e && e.message) || e); });
      return;
    }
    try { track = renderTheme(); S.stats = measure(track); } catch (e) { S.failed = String((e && e.message) || e); }
  }
  if (win && typeof win.setTimeout === "function") win.setTimeout(() => { prerender(); }, 250); else prerender();

  const onGesture = () => { S.gestured = true; unlock(); };
  if (win) for (const ev of ["pointerdown", "keydown", "touchstart", "mousedown"]) win.addEventListener(ev, onGesture, { capture: true, passive: true });

  function start() {
    const t0 = audio.time + 0.08;
    audio.play("conservatoryIntro", { when: t0 });
    audio.play("conservatoryBodyFirst", { when: t0 + track.introSec });
    S.introEndAt = t0 + track.introSec; S.started = true; S.bodyLooped = false; S.fading = false; S.starts++;
  }
  function stopAll() {
    if (!audio) return;
    audio.stop("conservatoryIntro"); audio.stop("conservatoryBodyFirst"); audio.stop("conservatoryBody");
    S.started = false; S.bodyLooped = false;
  }
  function toggleMute() { S.muted = !S.muted; return S.muted; }

  if (win) win.addEventListener("keydown", (e) => { if (e.code === "KeyM" && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) { unlock(); toggleMute(); } }, { capture: true });
  if (doc) doc.addEventListener("visibilitychange", () => { S.hidden = !!doc.hidden; });

  function syncSuspend(mode) {
    if (!audio || !S.unlocked) return;
    const want = S.hidden || mode === "pause";
    if (want !== !!audio.suspended) { try { audio.suspend(want); } catch (e) { /* ignore */ } }
  }

  // Called once per logic tick from game.js with the current game mode and the tick dt.
  function update(mode, dt) {
    S.mode = mode;
    if (!audio || !S.unlocked) return;
    try {
      if (mode !== S.lastMode) {
        if (mode === "over") S.fading = true;
        if (S.lastMode === "over" && mode !== "over") { stopAll(); S.fading = false; }
        S.lastMode = mode;
      }
      if ((mode === "play" || mode === "levelup" || mode === "pause") && !S.started && !S.fading) start();
      syncSuspend(mode);
      audio.step(dt);
      // first body pass ends -> the steady looping body (with the wrapped echo tail) takes over exactly at its end
      if (S.started && !S.bodyLooped && S.introEndAt != null && audio.time >= S.introEndAt - 0.3) {
        audio.play("conservatoryBody", { when: S.introEndAt + track.loopSec });
        S.bodyLooped = true;
      }
      // level-up duck: ~0.4x gain + low-pass sweep down to ~1000 Hz, restored on return to play
      const wantDuck = mode === "levelup";
      S.ducked = wantDuck;
      const duckTarget = wantDuck ? 0.4 : 1;
      S.duck += (duckTarget - S.duck) * Math.min(1, dt / (wantDuck ? 0.05 : 0.085));
      if (Math.abs(duckTarget - S.duck) < 0.002) S.duck = duckTarget;
      let fadeK = 1;
      if (S.fading) { S.fadeLevel = Math.max(0, (S.fadeLevel == null ? 1 : S.fadeLevel) - dt / 1.3); fadeK = S.fadeLevel; if (S.fadeLevel === 0 && S.started) stopAll(); }
      else S.fadeLevel = 1;
      const target = S.muted ? 0 : S.duck * fadeK;
      // mute: ~25 ms de-click ramp; the echo is baked into the PCM, so it is silenced together with the music
      S.level += (target - S.level) * Math.min(1, dt / (S.muted ? 0.008 : 0.02));
      if (Math.abs(target - S.level) < 0.001) S.level = target;
      audio.bus("music", S.level);
      if (lp && ac) {
        const f = wantDuck ? 1000 : TRACK.lowpassHz;
        try { lp.frequency.setTargetAtTime(f, ac.currentTime, wantDuck ? 0.06 : 0.09); } catch (e) { /* ignore */ }
      }
    } catch (e) { S.failed = String((e && e.message) || e); }
  }

  function debug() {
    const st = S.stats || {};
    return {
      unlocked: S.unlocked, started: S.started, playing: !!(S.started && audio && !audio.suspended && !S.muted && S.level > 0),
      muted: S.muted, ducked: S.ducked, paused: !!(audio && audio.suspended), suspended: !!(audio && audio.suspended), hidden: S.hidden,
      fading: S.fading, mode: S.mode || null, starts: S.starts,
      state: !S.unlocked ? "locked" : S.muted ? "muted" : audio && audio.suspended ? "suspended" : S.started ? (S.fading ? "fading" : "playing") : "idle",
      audioContextCount: S.contexts, contextState: ac ? ac.state : null, musicLevel: +S.level.toFixed(4),
      outputThroughLowpass: !!lp, lowpassHz: lp ? Math.round(lp.frequency.value) : null, failed: S.failed,
      maxVoices: track ? track.maxVoices : null, peakDbfs: st.peakDbfs ?? null, rmsDbfs: st.rmsDbfs ?? null,
      sampleRate: SR, contextSampleRate: ac ? ac.sampleRate : null, bpm: TRACK.bpm,
      introSec: track ? +track.introSec.toFixed(3) : null, loopSec: track ? +track.loopSec.toFixed(3) : null,
      audioTime: audio ? +audio.time.toFixed(3) : null, loops: audio ? audio.loops() : null,
      button: { ...BTN },
    };
  }

  // HUD mute button (logical 960x540), bottom-right of the canvas.
  const BTN = { x: 12, y: 540 - 38, w: 110, h: 26 };   // bottom-left: the bottom-right corner is covered by the DOM fullscreen button
  function hitButton(x, y) { return x >= BTN.x && x <= BTN.x + BTN.w && y >= BTN.y && y <= BTN.y + BTN.h; }

  return { unlock, update, toggleMute, debug, hitButton, button: BTN, get muted() { return S.muted; } };
}

function measure(track) {
  let peak = 0, q = 0, n = 0;
  for (const part of [track.intro, track.firstBody]) for (const ch of [part.L, part.R]) for (let i = 0; i < ch.length; i++) { const a = Math.abs(ch[i]); if (a > peak) peak = a; q += ch[i] * ch[i]; n++; }
  return { peakDbfs: +(20 * Math.log10(Math.max(peak, 1e-12))).toFixed(2), rmsDbfs: +(20 * Math.log10(Math.max(Math.sqrt(q / n), 1e-12))).toFixed(2) };
}
