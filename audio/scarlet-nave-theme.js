// Scarlet Nave stage theme - "Cathedral of Crimson" (2026-12-23).
// One looping 16-bit SNES SPC700-style gothic cathedral battle track in D minor at 140 BPM: a 4-bar intro that plays once,
// then a 16-bar body (A: bars 1-8 heroic gothic drive, B: bars 9-16 dramatic i -> bVI / bVII lift) that loops forever.
//
// 8 SPC700 voices, one note each, never more (the renderer counts active voices per sample and caps them at 8):
//   V1 lead (bowed brass / string reed, delayed vibrato, pitch scoop)   V2 harmony (soft oboe / flute, 3rds & 6ths, answers)
//   V3 harp (plucked broken chords)                                     V4 warm bass (round synth-cello, driving 8ths)
//   V5 + V6 cathedral choir / pipe organ pad (two voices, slow swell)   V7 timpani / low tom    V8 brushed snare / soft tambourine
// DSP: SPC700-style gaussian-ish 4-tap output smoothing, one shared dark cross-feedback echo (dotted 8th, 321 ms, damped),
// warm 3.8 kHz master low-pass, soft-knee ceiling at -1.3 dBFS. Fully deterministic (seeded xorshift noise only).
//
// renderScarletNaveTheme() is pure and runs the same in Node (verification + WAV preview) and in the browser, where the PCM
// is handed to the engine's Audio System v1.3 (vendor/audio-system.js) and played on its music bus: the intro as one
// music-bus sample, the body as a looping music-bus sample that starts exactly when the intro ends. Unlock, mute, pause /
// suspend, level-up ducking and the game-over fade all go through that one audio world (one AudioContext at most).

export const TRACK = Object.freeze({
  title: "Scarlet Nave - Cathedral of Crimson", key: "D minor", bpm: 140, sampleRate: 44100,
  introBars: 4, bodyBars: 16, beatsPerBar: 4, voices: 8, lowpassHz: 3800, echoSeconds: 60 / 140 * 0.75, echoFeedback: 0.38,
  ceilingDbfs: -1.3,
});

const SR = TRACK.sampleRate;
const BEAT = 60 / TRACK.bpm;              // seconds per quarter
const STEP = BEAT / 4;                    // 16th note
const BAR = BEAT * 4;
const midiHz = (m) => 440 * Math.pow(2, (m - 69) / 12);

// ---------------------------------------------------------------- score
// chords: bass root (MIDI), choir / harp chord tones (MIDI)
const CH = {
  Dm:  { r: 38, t: [62, 65, 69] },
  Bb:  { r: 34, t: [62, 65, 70] },
  C:   { r: 36, t: [60, 64, 67] },
  F:   { r: 41, t: [60, 65, 69] },
  Gm:  { r: 43, t: [62, 67, 70] },
  A7:  { r: 33, t: [61, 64, 67] },
  Asus:{ r: 33, t: [62, 64, 69] },
  DmC: { r: 36, t: [62, 65, 69] },
};
const INTRO = ["Dm", "Bb", "Gm", "A7"];
const BODY = ["Dm", "C", "Bb", "A7", "Dm", "F", "Gm", "A7", "Bb", "C", "Dm", "DmC", "Bb", "C", "Asus", "A7"];

// melodies: [midi, length in 16ths]; 0 = rest. Each bar sums to 16.
const LEAD_INTRO = [
  [[0, 16]],
  [[0, 16]],
  [[0, 8], [69, 4], [70, 4]],
  [[73, 8], [76, 4], [0, 2], [74, 1], [73, 1]],
];
const HARM_INTRO = [
  [[0, 16]],
  [[0, 16]],
  [[0, 12], [65, 4]],
  [[69, 8], [73, 4], [0, 4]],
];
const LEAD_A = [
  [[74, 4], [77, 4], [81, 4], [79, 4]],
  [[76, 6], [74, 2], [72, 4], [67, 4]],
  [[70, 4], [74, 4], [77, 6], [76, 2]],
  [[73, 8], [0, 4], [69, 2], [73, 2]],
  [[74, 4], [77, 4], [81, 6], [79, 2]],
  [[81, 4], [84, 4], [81, 4], [77, 4]],
  [[79, 6], [77, 2], [74, 4], [70, 4]],
  [[73, 6], [76, 2], [79, 4], [0, 2], [76, 1], [73, 1]],
];
const HARM_A = [
  [[0, 16]],
  [[0, 8], [67, 4], [64, 4]],
  [[65, 4], [70, 4], [74, 6], [72, 2]],
  [[69, 8], [0, 8]],
  [[0, 16]],
  [[77, 4], [81, 4], [77, 4], [72, 4]],
  [[74, 6], [74, 2], [70, 4], [67, 4]],
  [[69, 6], [73, 2], [76, 4], [0, 4]],
];
const LEAD_B = [
  [[77, 4], [74, 4], [70, 4], [74, 4]],
  [[76, 6], [79, 2], [84, 8]],
  [[86, 4], [84, 2], [81, 2], [77, 4], [81, 4]],
  [[79, 8], [77, 4], [76, 4]],
  [[74, 4], [77, 4], [82, 6], [81, 2]],
  [[79, 4], [76, 4], [72, 4], [76, 4]],
  [[81, 8], [79, 4], [76, 4]],
  [[73, 12], [0, 2], [74, 1], [73, 1]],
];
const HARM_B = [
  [[74, 4], [70, 4], [65, 4], [70, 4]],
  [[72, 6], [76, 2], [79, 8]],
  [[81, 4], [81, 2], [77, 2], [74, 4], [77, 4]],
  [[76, 8], [74, 4], [72, 4]],
  [[70, 4], [74, 4], [77, 6], [77, 2]],
  [[76, 4], [72, 4], [67, 4], [72, 4]],
  [[76, 8], [76, 4], [72, 4]],
  [[69, 12], [0, 4]],
];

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
  lead: table([1, 0.55, 0.38, 0.16, 0.12, 0.05, 0.04, 0.02]),        // bowed brass / reed
  oboe: table([1, 0.42, 0.55, 0.2, 0.1, 0.06, 0.03]),               // soft double reed
  harp: table([1, 0.5, 0.22, 0.12, 0.05, 0.03]),                    // plucked string
  bass: table([1, 0.45, 0.18, 0.08, 0.03]),                         // round synth cello
  choir: table([1, 0.5, 0.3, 0.36, 0.22, 0.1, 0.14, 0.08, 0.04]),   // "aah" formant colour
  organ: table([0.8, 0.55, 0, 0.35, 0, 0, 0, 0.18]),                // pipe organ 16' + 8' + 4' + 2'
};
function osc(t, ph) { const x = ph * 2048, i = x | 0, f = x - i; return t[i] + (t[i + 1] - t[i]) * f; }

// one-pole low-pass coefficient
const lpCoef = (hz) => 1 - Math.exp(-2 * Math.PI * hz / SR);

// ---------------------------------------------------------------- voice renderer
// notes: [{ s: start sample, d: duration samples, m: midi, v: velocity, scoop?: semitones }]
// Renders monophonic notes of one voice into out (adds). Returns nothing. Voice activity is tracked in act.
function renderVoice(kind, notes, out, act, n, seed) {
  const noise = makeNoise(seed);
  const P = {
    lead:  { a: 0.035, d: 0.25, s: 0.78, r: 0.14, cut: 2600, vib: 5.2, vibDepth: 0.16, vibDelay: 0.22, gain: 0.34 },
    harm:  { a: 0.05, d: 0.3, s: 0.72, r: 0.16, cut: 2200, vib: 4.8, vibDepth: 0.12, vibDelay: 0.3, gain: 0.2 },
    harp:  { gain: 0.26 },
    bass:  { a: 0.006, d: 0.12, s: 0.7, r: 0.05, cut: 900, gain: 0.42 },
    choir: { a: 0.38, d: 0.6, s: 0.85, r: 0.32, cut: 2400, gain: 0.2 },
  }[kind] || {};
  let prevEnd = -1, prevM = null;
  for (let k = 0; k < notes.length; k++) {
    const nt = notes[k];
    if (kind === "timp" || kind === "snare") { renderDrum(kind, nt, out, act, n, noise); continue; }
    const s0 = nt.s, gate = nt.d;
    const rel = Math.round((P.r || 0.25) * SR);
    const legato = prevEnd >= s0 - 2 && prevM != null && kind !== "harp";
    const end = Math.min(n, s0 + gate + (kind === "harp" ? Math.round(1.6 * SR) : rel));
    let ph = 0, ph2 = 0, lp = 0, lp2 = 0;
    const c = lpCoef(P.cut || 3000);
    const atk = Math.max(1, Math.round((P.a || 0.003) * SR));
    const dec = Math.max(1, Math.round((P.d || 0.1) * SR));
    // harp decay depends on pitch: high strings ring shorter
    const harpTau = kind === "harp" ? (1.25 - 0.012 * Math.max(0, nt.m - 55)) : 1;
    let level = 0;
    for (let i = s0; i < end; i++) {
      const t = (i - s0) / SR, g = i - s0;
      let env;
      if (kind === "harp") {
        env = Math.min(1, g / (0.002 * SR)) * Math.exp(-t / Math.max(0.25, harpTau));
        const tail = end - i; if (tail < 400) env *= tail / 400;
      } else {
        if (g < gate) {
          if (g < atk) env = legato ? 0.85 + 0.15 * (g / atk) : g / atk;
          else env = P.s + (1 - P.s) * Math.exp(-(g - atk) / dec);
          level = env;
        } else { env = level * (1 - (g - gate) / rel); if (env < 0) env = 0; }
      }
      if (env <= 0.0008) { if (g >= gate) break; else continue; }
      // pitch: scoop into the note + delayed vibrato
      let m = nt.m;
      if ((kind === "lead" || kind === "harm") && !legato && t < 0.07) m -= (kind === "lead" ? 0.45 : 0.25) * (1 - t / 0.07);
      if (legato && prevM !== nt.m && t < 0.035) m = prevM + (nt.m - prevM) * (t / 0.035);
      if (P.vib && t > P.vibDelay) m += P.vibDepth * Math.min(1, (t - P.vibDelay) / 0.25) * Math.sin(2 * Math.PI * P.vib * (t - P.vibDelay));
      const f = midiHz(m);
      ph += f / SR; if (ph >= 1) ph -= 1;
      let x;
      if (kind === "choir") {
        // choir + soft pipe organ: two slightly detuned choir layers and an organ layer, slow swell
        ph2 += f * 1.0035 / SR; if (ph2 >= 1) ph2 -= 1;
        x = 0.42 * osc(WAVE.choir, ph) + 0.34 * osc(WAVE.choir, ph2) + 0.24 * osc(WAVE.organ, ph);
      } else if (kind === "bass") {
        ph2 += f * 0.5 / SR; if (ph2 >= 1) ph2 -= 1;
        x = 0.8 * osc(WAVE.bass, ph) + 0.25 * Math.sin(2 * Math.PI * ph2);
      } else if (kind === "harp") {
        x = osc(WAVE.harp, ph) * (0.75 + 0.25 * Math.exp(-t / 0.05));
      } else x = osc(WAVE[kind === "lead" ? "lead" : "oboe"], ph);
      lp += c * (x - lp); lp2 += c * (lp - lp2);
      out[i] += lp2 * env * nt.v * P.gain;
      if (env > 0.002) act[i] = 1;
    }
    prevEnd = s0 + gate; prevM = nt.m;
  }
}

// percussion: V7 timpani / low tom, V8 brushed snare (soft) and tambourine (vel marker >= 2 not used; type via nt.k)
function renderDrum(kind, nt, out, act, n, noise) {
  const s0 = nt.s;
  if (kind === "timp") {
    const len = Math.min(n - s0, Math.round(0.55 * SR));
    let ph = 0, lp = 0; const c = lpCoef(700);
    const f0 = midiHz(nt.m);
    for (let j = 0; j < len; j++) {
      const t = j / SR;
      const f = f0 * (1 + 0.55 * Math.exp(-t / 0.025));
      ph += f / SR; if (ph >= 1) ph -= 1;
      let x = Math.sin(2 * Math.PI * ph) + 0.25 * Math.sin(4 * Math.PI * ph);
      const hit = noise() * Math.exp(-t / 0.006) * 0.35;
      const env = Math.min(1, j / (0.003 * SR)) * Math.exp(-t / 0.2);
      lp += c * (x + hit - lp);
      const tail = len - j; const fade = tail < 300 ? tail / 300 : 1;
      out[s0 + j] += lp * env * fade * nt.v * 0.62;
      if (env * fade > 0.004) act[s0 + j] = 1;
    }
  } else {
    const tamb = nt.k === "tamb";
    const len = Math.min(n - s0, Math.round((tamb ? 0.09 : 0.2) * SR));
    let lpA = 0, lpB = 0, lpC = 0;
    const cHi = lpCoef(tamb ? 6500 : 3800), cLo = lpCoef(tamb ? 3000 : 900);
    let ph = 0;
    for (let j = 0; j < len; j++) {
      const t = j / SR;
      const nz = noise();
      lpA += cHi * (nz - lpA); lpB += cLo * (lpA - lpB);
      lpC += cHi * (lpB - lpC);
      let x = (lpA - lpB) * (tamb ? 1.2 : 1.0);       // band-limited, dark brushed noise
      if (!tamb) { ph += 185 / SR; x += 0.35 * Math.sin(2 * Math.PI * ph) * Math.exp(-t / 0.04); }
      const env = Math.min(1, j / (0.002 * SR)) * Math.exp(-t / (tamb ? 0.028 : 0.065));
      const tail = len - j; const fade = tail < 200 ? tail / 200 : 1;
      out[s0 + j] += x * env * fade * nt.v * (tamb ? 0.16 : 0.34);
      if (env * fade > 0.01) act[s0 + j] = 1;
    }
  }
}

// ---------------------------------------------------------------- arrangement -> note lists (in samples, absolute)
function buildScore() {
  const q = (bar, st) => Math.round((bar * BAR + st * STEP) * SR);
  const V = { lead: [], harm: [], harp: [], bass: [], choirA: [], choirB: [], timp: [], snare: [] };
  const bars = INTRO.concat(BODY);
  const leadBars = LEAD_INTRO.concat(LEAD_A, LEAD_B), harmBars = HARM_INTRO.concat(HARM_A, HARM_B);
  const total = bars.length;
  for (let b = 0; b < total; b++) {
    const ch = CH[bars[b]], intro = b < 4, body = b - 4, sect = intro ? "intro" : body < 8 ? "A" : "B";
    // lead + harmony
    let st = 0; for (const [m, len] of leadBars[b]) { if (m) V.lead.push({ s: q(b, st), d: Math.round(len * STEP * SR * 0.96), m, v: sect === "B" ? 1.0 : 0.9 }); st += len; }
    st = 0; for (const [m, len] of harmBars[b]) { if (m) V.harm.push({ s: q(b, st), d: Math.round(len * STEP * SR * 0.94), m, v: 0.85 }); st += len; }
    // choir / organ: two voices. Intro swells; A holds soft sustained dyads; B opens up.
    const dyad = sect === "intro" ? [ch.t[0], ch.t[2]] : sect === "A" ? [ch.t[1], ch.t[2]] : [ch.t[0], ch.t[2]];
    const cv = sect === "intro" ? 0.75 + b * 0.08 : sect === "A" ? 0.62 : 0.9;
    V.choirA.push({ s: q(b, 0), d: Math.round(BAR * SR * 0.985), m: dyad[0] + (sect === "B" ? 0 : 0), v: cv });
    V.choirB.push({ s: q(b, 0), d: Math.round(BAR * SR * 0.985), m: dyad[1], v: cv * 0.92 });
    // bass
    if (intro) {
      if (b < 3) { // tolling half notes, root then fifth
        V.bass.push({ s: q(b, 0), d: Math.round(7.4 * STEP * SR), m: ch.r, v: 0.8 + b * 0.05 });
        V.bass.push({ s: q(b, 8), d: Math.round(7.4 * STEP * SR), m: ch.r + 7, v: 0.72 + b * 0.05 });
      } else { // bar 4: walking build-up into the drop
        const seq = [33, 33, 40, 33, 33, 40, 43, 45];
        for (let k = 0; k < 8; k++) V.bass.push({ s: q(b, k * 2), d: Math.round(1.8 * STEP * SR), m: seq[k], v: 0.75 + k * 0.03 });
      }
    } else {
      // driving 8th pulse: root, octave, root, fifth ... with a chromatic / step approach on the last 8th into the next bar
      const next = CH[bars[b + 1 < total ? b + 1 : 4]];
      const pat = [0, 12, 0, 7, 0, 12, 0, 7];
      for (let k = 0; k < 8; k++) {
        let m = ch.r + pat[k];
        if (k === 7 && next.r !== ch.r) m = next.r + (next.r > ch.r ? -1 : 1) + (Math.abs(next.r - ch.r) > 5 ? 0 : 0);
        if (k === 7 && next.r === ch.r) m = ch.r + 7;
        const accent = k === 0 ? 1.0 : k % 2 === 0 ? 0.9 : 0.8;
        V.bass.push({ s: q(b, k * 2), d: Math.round(1.75 * STEP * SR), m, v: accent * (sect === "B" ? 1.0 : 0.92) });
      }
    }
    // harp: gothic broken chords. Intro rises in 8ths then 16ths on bar 4; A/B flowing 8th arpeggios with 16th lift at phrase ends.
    const tones = [ch.t[0] - 12, ch.t[1] - 12, ch.t[2] - 12, ch.t[0], ch.t[1], ch.t[2], ch.t[0] + 12];
    if (intro) {
      if (b === 0) { [0, 2, 3, 4, 5].forEach((ix, j) => V.harp.push({ s: q(b, 3 + j * 3 > 15 ? 15 : 3 + j * 3), d: 0, m: tones[ix] + 12, v: 0.45 + j * 0.06 })); }
      else {
        const steps = b === 3 ? 2 : 2;
        for (let k = 0, st2 = 0; st2 < 16; st2 += steps, k++) {
          const shape = [0, 2, 3, 4, 5, 4, 3, 2];
          V.harp.push({ s: q(b, st2), d: 0, m: tones[shape[k % 8]] + 12, v: 0.5 + b * 0.07 + (st2 % 8 === 0 ? 0.08 : 0) });
        }
      }
    } else {
      const shape = sect === "A" ? [3, 4, 5, 6, 5, 4, 5, 4] : [3, 5, 6, 5, 4, 5, 6, 5];
      const end16 = (body % 4 === 3);
      for (let st2 = 0; st2 < 16; st2++) {
        const isEndRun = end16 && st2 >= 12;
        if (st2 % 2 === 1 && !isEndRun) continue;
        const ix = isEndRun ? [6, 5, 4, 3][st2 - 12] : shape[(st2 / 2) | 0];
        V.harp.push({ s: q(b, st2), d: 0, m: tones[ix] + (sect === "B" ? 12 : 12), v: (st2 % 4 === 0 ? 0.82 : 0.66) * (sect === "B" ? 1.0 : 0.92) });
      }
    }
    // percussion
    if (intro) {
      if (b >= 1) V.timp.push({ s: q(b, 0), d: 0, m: 38, v: 0.5 + b * 0.1 });
      if (b === 2) V.timp.push({ s: q(b, 8), d: 0, m: 38, v: 0.55 });
      if (b === 3) { [0, 4, 8, 10, 12, 13, 14, 15].forEach((s, j) => V.timp.push({ s: q(b, s), d: 0, m: j < 3 ? 38 : 45, v: 0.55 + j * 0.06 })); }
      if (b >= 2) for (let s = 2; s < 16; s += 2) V.snare.push({ s: q(b, s), d: 0, m: 0, v: 0.35 + b * 0.05, k: "tamb" });
    } else {
      // timpani: beat 1 (+ beat 3 in B), pickup hits at phrase ends
      V.timp.push({ s: q(b, 0), d: 0, m: 38, v: 0.95 });
      if (sect === "B") V.timp.push({ s: q(b, 8), d: 0, m: 38, v: 0.72 });
      else V.timp.push({ s: q(b, 10), d: 0, m: 45, v: 0.45 });
      if (body % 4 === 3) { V.timp.push({ s: q(b, 12), d: 0, m: 45, v: 0.6 }); V.timp.push({ s: q(b, 14), d: 0, m: 43, v: 0.7 }); }
      // brushed snare on 2 and 4, tambourine on off-beat 8ths
      V.snare.push({ s: q(b, 4), d: 0, m: 0, v: 0.85, k: "snare" });
      V.snare.push({ s: q(b, 12), d: 0, m: 0, v: 0.9, k: "snare" });
    }
  }
  return V;
}

// ---------------------------------------------------------------- full track render
let cached = null;
export function renderScarletNaveTheme(opts = {}) {
  if (cached && !opts.fresh) return cached;
  const introN = Math.round(4 * BAR * SR), bodyN = Math.round(16 * BAR * SR), N = introN + bodyN;
  const V = buildScore();
  const names = ["lead", "harm", "harp", "bass", "choirA", "choirB", "timp", "snare"];
  const buf = {}, act = {};
  names.forEach((nm, ix) => {
    buf[nm] = new Float32Array(N); act[nm] = new Uint8Array(N);
    renderVoice(nm === "choirA" || nm === "choirB" ? "choir" : nm, V[nm], buf[nm], act[nm], N, 0x51f3a7 + ix * 7919);
  });
  // exact polyphony count per sample (8 fixed voice lanes, each monophonic)
  const voiceCount = new Uint8Array(N);
  let maxVoices = 0, over = 0;
  for (let i = 0; i < N; i++) {
    let c = 0; for (const nm of names) c += act[nm][i];
    voiceCount[i] = c; if (c > maxVoices) maxVoices = c; if (c > 8) over++;
  }
  // stereo mix + echo sends
  const pan = { lead: 0.0, harm: 0.22, harp: -0.38, bass: 0, choirA: -0.45, choirB: 0.45, timp: 0, snare: 0.12 };
  const send = { lead: 0.34, harm: 0.3, harp: 0.36, bass: 0.06, choirA: 0.5, choirB: 0.5, timp: 0.2, snare: 0.16 };
  const dryL = new Float32Array(N), dryR = new Float32Array(N), snd = new Float32Array(N);
  for (const nm of names) {
    const x = (pan[nm] + 1) / 2, gl = Math.cos(x * Math.PI / 2), gr = Math.sin(x * Math.PI / 2), b = buf[nm], sw = send[nm];
    for (let i = 0; i < N; i++) { const v = b[i]; dryL[i] += v * gl; dryR[i] += v * gr; snd[i] += v * sw; }
  }
  // shared dark cross-feedback echo (dotted 8th), damped feedback
  const D = Math.round(TRACK.echoSeconds * SR), fb = TRACK.echoFeedback, damp = lpCoef(2400);
  const echoPass = (src, len, srcIndex, state, outL, outR, outIndex) => {
    // src: send signal accessed by srcIndex(j); ring buffers live in state
    for (let j = 0; j < len; j++) {
      const p = state.p;
      const dL = state.L[p], dR = state.R[p];
      const x = src[srcIndex(j)];
      state.lpL += damp * ((x + fb * dR) - state.lpL);
      state.lpR += damp * ((x + fb * dL) - state.lpR);
      state.L[p] = state.lpL; state.R[p] = state.lpR;
      outL[outIndex(j)] = dL; outR[outIndex(j)] = dR;
      state.p = p + 1 === D ? 0 : p + 1;
    }
  };
  const mkState = () => ({ L: new Float32Array(D), R: new Float32Array(D), p: 0, lpL: 0, lpR: 0 });
  const eL = new Float32Array(N), eR = new Float32Array(N);
  // pass 1: intro + body in order (intro plays once; first body pass carries the intro's echo tail)
  const st1 = mkState();
  echoPass(snd, N, (j) => j, st1, eL, eR, (j) => j);
  // pass 2: body -> body, so the second body pass carries the wrapped echo tail of the body's own last bars (loop seam)
  const st2 = mkState();
  const b2L = new Float32Array(bodyN), b2R = new Float32Array(bodyN);
  const bodyIdx = (j) => introN + (j % bodyN);
  echoPass(snd, bodyN, bodyIdx, st2, b2L, b2R, () => 0);
  echoPass(snd, bodyN, bodyIdx, st2, b2L, b2R, (j) => j);
  // outputs
  const wet = 0.55;
  const introL = new Float32Array(introN), introR = new Float32Array(introN), bodyL = new Float32Array(bodyN), bodyR = new Float32Array(bodyN);
  for (let i = 0; i < introN; i++) { introL[i] = dryL[i] + wet * eL[i]; introR[i] = dryR[i] + wet * eR[i]; }
  // first body pass (follows the intro)
  const firstL = new Float32Array(bodyN), firstR = new Float32Array(bodyN);
  for (let i = 0; i < bodyN; i++) { firstL[i] = dryL[introN + i] + wet * eL[introN + i]; firstR[i] = dryR[introN + i] + wet * eR[introN + i]; }
  for (let i = 0; i < bodyN; i++) { bodyL[i] = dryL[introN + i] + wet * b2L[i]; bodyR[i] = dryR[introN + i] + wet * b2R[i]; }
  // playback stream = intro + first body pass + steady-loop body (what the game plays through the music bus)
  const streamL = new Float32Array(N + bodyN), streamR = new Float32Array(N + bodyN);
  streamL.set(introL, 0); streamR.set(introR, 0);
  streamL.set(firstL, introN); streamR.set(firstR, introN);
  streamL.set(bodyL, N); streamR.set(bodyR, N);
  // SPC700 gaussian-like output smoothing + warm master low-pass (3.8 kHz, 2-pole), then soft ceiling
  const smooth = lpCoef(10500), warm = lpCoef(TRACK.lowpassHz / 0.8);
  const filt = (ch) => { let a = 0, b = 0, c = 0; for (let i = 0; i < ch.length; i++) { a += smooth * (ch[i] - a); b += warm * (a - b); c += warm * (b - c); ch[i] = c; } };
  for (const ch of [streamL, streamR]) filt(ch);
  // normalise: bring the peak to the ceiling with a gentle soft knee above -4 dBFS
  let peak = 0; for (const ch of [streamL, streamR]) for (let i = 0; i < ch.length; i++) { const a = Math.abs(ch[i]); if (a > peak) peak = a; }
  const ceil = Math.pow(10, TRACK.ceilingDbfs / 20), knee = Math.pow(10, -4 / 20);
  const shape = (x) => { const a = Math.abs(x); if (a <= knee) return x; const y = knee + (ceil - knee) * Math.tanh((a - knee) / (ceil - knee)); return x < 0 ? -y : y; };
  // choose pre-gain so the loudest sample lands near the ceiling but the knee stays gentle
  let g = (ceil * 0.98) / Math.max(peak, 1e-9);
  for (const ch of [streamL, streamR]) for (let i = 0; i < ch.length; i++) ch[i] = shape(ch[i] * g);
  // split back
  const slice = (ch, a, b) => ch.slice(a, b);
  const result = {
    sampleRate: SR, bpm: TRACK.bpm, introFrames: introN, bodyFrames: bodyN,
    introSec: introN / SR, loopSec: bodyN / SR,
    intro: { L: slice(streamL, 0, introN), R: slice(streamR, 0, introN) },
    firstBody: { L: slice(streamL, introN, N), R: slice(streamR, introN, N) },
    body: { L: slice(streamL, N, N + bodyN), R: slice(streamR, N, N + bodyN) },
    voiceCount, maxVoices, voicesOver8: over, voiceNames: names,
    sections: { intro: [0, introN], A: [introN, introN + Math.round(8 * BAR * SR)], B: [introN + Math.round(8 * BAR * SR), N] },
    notes: Object.fromEntries(names.map((nm) => [nm, V[nm].length])),
  };
  cached = result;
  return result;
}

// ---------------------------------------------------------------- game-side controller (browser)
// Routes everything through one Audio System v1.3 world on its music bus. The AudioContext is created once, on the first
// user gesture, and handed to audio.unlock(); the world's output is routed through one music low-pass (opts.out) so the
// level-up screen can muffle the music without a second context.
export function createScarletNaveMusic(createAudio) {
  const doc = typeof document !== "undefined" ? document : null;
  const win = typeof window !== "undefined" ? window : null;
  const S = {
    unlocked: false, started: false, muted: false, ducked: false, hidden: false, fading: false, failed: null,
    duck: 1, level: 1, lastMode: null, bodyLooped: false, introEndAt: null, contexts: 0, stats: null, starts: 0,
  };
  let audio = null, ac = null, lp = null, track = null;

  function buildWorld() {
    if (audio || !track) return;
    try {
      const store = {
        naveIntro: { channels: [track.intro.L, track.intro.R], sampleRate: SR },
        naveBodyFirst: { channels: [track.firstBody.L, track.firstBody.R], sampleRate: SR },
        naveBody: { channels: [track.body.L, track.body.R], sampleRate: SR },
      };
      const assets = { has: (k) => Object.prototype.hasOwnProperty.call(store, k), get: (k) => store[k] || null };
      const src = { sound: "sample naveIntro naveIntro bus music max 2\nsample naveBodyFirst naveBodyFirst bus music max 2\nsample naveBody naveBody bus music max 2 loop\nbus music 1" };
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
    try { track = renderScarletNaveTheme(); S.stats = measure(track); } catch (e) { S.failed = String((e && e.message) || e); }
  }
  if (win && typeof win.setTimeout === "function") win.setTimeout(() => { prerender(); }, 250); else prerender();

  const onGesture = () => unlock();
  if (win) for (const ev of ["pointerdown", "keydown", "touchstart", "mousedown"]) win.addEventListener(ev, onGesture, { capture: true, passive: true });

  function start() {
    const t0 = audio.time + 0.08;
    audio.play("naveIntro", { when: t0 });
    audio.play("naveBodyFirst", { when: t0 + track.introSec });
    S.introEndAt = t0 + track.introSec; S.started = true; S.bodyLooped = false; S.fading = false; S.starts++;
  }
  function stopAll() {
    if (!audio) return;
    audio.stop("naveIntro"); audio.stop("naveBodyFirst"); audio.stop("naveBody");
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
        audio.play("naveBody", { when: S.introEndAt + track.loopSec });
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
