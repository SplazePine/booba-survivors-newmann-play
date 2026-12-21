// Smart Tile System v1.2.1 (PROPOSED) — Self-contained Newmann Engine runtime module.
// Dual-atlas WebGL2 Dual-Grid floor renderer (SRGB8_ALPHA8 Atlas A + RGBA8 Atlas B),
// 8x8 screen-tile light binning (ON by default), world-UV combat wear with fwidth zoom fade,
// opt-in 20 Hz Cellular Automata (64 transitions/tick cap), and Canvas 2D A/B combine bridge
// (out = A + (B - A) * W) with zero-regression fallback when WebGL2 is unavailable.

export const NAME = "smart-tile";
export const VERSION = "1.2.1";
export const STATUS = "PROPOSED";

export const SMART_TILE_SCHEMA_PACK = "newmann.smart-tile-pack.v1.2";
export const SMART_TILE_SCHEMA_LOCK = "newmann.smart-tile-lock.v1.2";
export const WEAR_SIZE = 128; // 128x128 RGBA8 = 64 KB
export const DEFAULT_CA_HZ = 20;
export const DEFAULT_CA_CAP = 64;

export const CA_STATE = Object.freeze({
  DRY: 0,
  ICE: 1,
  FIRE: 2,
  WATER: 3,
  ELECTRIFIED_WATER: 4,
});

export const FLOOR_VERT_SHADER = "#version 300 es\nprecision highp float;\nuniform vec2 uScreen;\nout vec2 vPix;\nvoid main() {\n  vec2 p = vec2((gl_VertexID == 1) ? 3.0 : -1.0, (gl_VertexID == 2) ? 3.0 : -1.0);\n  gl_Position = vec4(p, 0.0, 1.0);\n  vec2 uv = p * 0.5 + 0.5;\n  vPix = vec2(uv.x * uScreen.x, (1.0 - uv.y) * uScreen.y);\n}\n";
export const FLOOR_FRAG_SHADER = "#version 300 es\nprecision highp float; precision highp int; precision highp usampler2D;\nin vec2 vPix; out vec4 o;\nuniform sampler2D uA;\nuniform sampler2D uB;\nuniform sampler2D uWear;\nuniform sampler2D uLegacy0; uniform sampler2D uLegacy1; uniform sampler2D uLegacy2;\nuniform usampler2D uIds;\nuniform sampler2D uSim;\nuniform vec4 uRect[4];\nuniform vec2 uAtlasSize;\nuniform vec2 uOrg; uniform float uTilePx;\nuniform int uMode;\nuniform int uDebug;\nuniform float uTime;\nconst float REF_TILE_PX = 56.25;   // play-zoom tile size of the 10x8 proof (450 / 8)\nuniform sampler2D uPillarMap;\nuniform vec4 uLights[16];\nuniform vec3 uLightCol[16];\nuniform float uLightZ[16];\nuniform int uLightCount;\nuniform int uBinning;\nuniform sampler2D uBinList;   // 8x8 bins, row of 16 slots: light index+1, 0 = end\nuniform vec2 uScreen;\nuniform int uLW, uLH; uniform int uCarpetR;\n#define LW uLW\n#define LH uLH\n\nfloat hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }\nfloat vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);\n  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y); }\nint idAt(ivec2 c){ c = clamp(c, ivec2(0), ivec2(LW-1, LH-1)); return int(texelFetch(uIds, c, 0).r); }\nfloat simAt(ivec2 c){ c = clamp(c, ivec2(0), ivec2(LW-1, LH-1)); return texelFetch(uSim, c, 0).r * 255.0; }\n// v1.2.1: carpet tile bakes its 2-texel gold trim on its LEFT edge; the runner's right column (x == 5)\n// mirrors U so the trim lands on the outer right edge instead of the runner's centre seam.\nvec2 carpetUV(int id, vec2 luv, ivec2 cell){\n  if (id == 1 && cell.x == uCarpetR) luv.x = 1.0 - luv.x;\n  return luv;\n}\nvec2 carpetN(int id, vec2 rg, ivec2 cell){\n  if (id == 1 && cell.x == uCarpetR) rg.x = 1.0 - rg.x;   // mirrored U flips tangent X\n  return rg;\n}\nvec2 atlasUV(int id, vec2 luv){\n  vec4 r = uRect[id];\n  vec2 t = r.xy + clamp(luv, 0.0, 1.0) * r.zw;\n  t = clamp(t, r.xy + 0.5, r.xy + r.zw - 0.5);\n  return t / uAtlasSize;\n}\nvec3 decodeN(vec2 rg){ vec2 xy = rg * 2.0 - 1.0; float z = sqrt(max(0.0, 1.0 - dot(xy, xy))); return normalize(vec3(xy, z)); }\nvec3 lin2srgb(vec3 c){ c = clamp(c, 0.0, 1.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0/2.4)) - 0.055, step(vec3(0.0031308), c)); }\nfloat lstar(vec3 lin){ float Y = dot(lin, vec3(0.2126729, 0.7151522, 0.0721750)); return Y > 0.008856 ? 116.0 * pow(Y, 1.0/3.0) - 16.0 : 903.3 * Y; }\n\nvoid main(){\n  vec2 wp = vPix - uOrg;\n  vec2 tp = wp / uTilePx;\n  if (wp.x < 0.0 || wp.y < 0.0 || tp.x >= float(LW) || tp.y >= float(LH)) { o = vec4(0.035, 0.028, 0.04, 1.0); return; }\n\n  int bX = 0;\n  vec3 alb; float h; vec3 n; float rough; float emis; float fast = 1.0;\n  // organic boundary warp: low-amplitude value noise displaces the dual-grid blend domain so\n  // stone<->carpet<->ice borders read as chipped, irregular edges instead of straight 90-degree steps\n  vec2 warp = vec2(vnoise(tp * 3.1 + 7.3), vnoise(tp * 3.1 + 31.7)) - 0.5;\n  warp += 0.5 * (vec2(vnoise(tp * 7.7 + 3.1), vnoise(tp * 7.7 + 17.9)) - 0.5);\n  warp *= 0.62;\n  if (uMode == 0) {\n    ivec2 c = ivec2(floor(tp));\n    int id = idAt(c);\n    vec2 luv = fract(tp);\n    alb = (id == 0) ? texture(uLegacy0, luv).rgb : (id == 1) ? texture(uLegacy1, luv).rgb : texture(uLegacy2, luv).rgb;\n    h = 0.5; n = vec3(0.,0.,1.); rough = 1.0; emis = 0.0;\n  } else {\n    vec2 d = tp + 0.5 + warp;\n    ivec2 c0 = ivec2(floor(d));\n    vec2 f = fract(d);\n    int i00 = idAt(c0 + ivec2(-1, -1));\n    int i10 = idAt(c0 + ivec2( 0, -1));\n    int i01 = idAt(c0 + ivec2(-1,  0));\n    int i11 = idAt(c0);\n    bool uniformCorners = (i00 == i10) && (i00 == i01) && (i00 == i11);\n    vec2 luv = fract(tp);\n    if (uniformCorners) {\n      vec2 uv = atlasUV(i00, carpetUV(i00, luv, ivec2(floor(tp))));\n      vec4 a = texture(uA, uv); vec4 b = texture(uB, uv);\n      alb = a.rgb; h = a.a; n = decodeN(carpetN(i00, b.rg, ivec2(floor(tp)))); rough = b.b; emis = b.a;\n    } else {\n      fast = 0.0;\n      ivec2 pc = ivec2(floor(tp));\n      vec2 u00 = carpetUV(i00, luv, pc), u10 = carpetUV(i10, luv, pc), u01 = carpetUV(i01, luv, pc), u11 = carpetUV(i11, luv, pc);\n      vec4 a00 = texture(uA, atlasUV(i00, u00)), a10 = texture(uA, atlasUV(i10, u10));\n      vec4 a01 = texture(uA, atlasUV(i01, u01)), a11 = texture(uA, atlasUV(i11, u11));\n      vec4 b00 = texture(uB, atlasUV(i00, u00)), b10 = texture(uB, atlasUV(i10, u10));\n      vec4 b01 = texture(uB, atlasUV(i01, u01)), b11 = texture(uB, atlasUV(i11, u11));\n      float w00 = (1.0 - f.x) * (1.0 - f.y), w10 = f.x * (1.0 - f.y), w01 = (1.0 - f.x) * f.y, w11 = f.x * f.y;\n      float s00 = w00 * (0.45 + 1.1 * a00.a), s10 = w10 * (0.45 + 1.1 * a10.a);\n      float s01 = w01 * (0.45 + 1.1 * a01.a), s11 = w11 * (0.45 + 1.1 * a11.a);\n      float mx = max(max(s00, s10), max(s01, s11));\n      float k = 0.16;\n      s00 = max(s00 - mx + k, 0.0); s10 = max(s10 - mx + k, 0.0); s01 = max(s01 - mx + k, 0.0); s11 = max(s11 - mx + k, 0.0);\n      float sum = max(s00 + s10 + s01 + s11, 1e-5);\n      s00 /= sum; s10 /= sum; s01 /= sum; s11 /= sum;\n      alb = a00.rgb * s00 + a10.rgb * s10 + a01.rgb * s01 + a11.rgb * s11;\n      h = a00.a * s00 + a10.a * s10 + a01.a * s01 + a11.a * s11;\n      n = decodeN(carpetN(i00, b00.rg, pc) * s00 + carpetN(i10, b10.rg, pc) * s10 + carpetN(i01, b01.rg, pc) * s01 + carpetN(i11, b11.rg, pc) * s11);\n      rough = b00.b * s00 + b10.b * s10 + b01.b * s01 + b11.b * s11;\n      emis = b00.a * s00 + b10.a * s10 + b01.a * s01 + b11.a * s11;\n    }\n  }\n  vec3 albRaw = alb;\n  vec2 wuv = vec2(tp.x / float(LW), tp.y / float(LH));\n  vec4 wear = texture(uWear, wuv);\n\n  float waterMix = 0.0, elecMix = 0.0;\n  if (uMode >= 2) {\n    vec2 d = tp + 0.5; ivec2 c0 = ivec2(floor(d)); vec2 f = fract(d);\n    for (int j = -1; j <= 0; j++) for (int i = -1; i <= 0; i++) {\n      float w = (i == 0 ? f.x : 1.0 - f.x) * (j == 0 ? f.y : 1.0 - f.y);\n      float st = simAt(c0 + ivec2(i, j));\n      waterMix += w * ((st > 2.5 && st < 3.5) ? 1.0 : 0.0);\n      elecMix += w * (st > 3.5 ? 1.0 : 0.0);\n    }\n  }\n\n  float crackCore = 0.0, sootMask = 0.0, crackLip = 0.0;\n  if (uMode >= 2) {\n    float scorch = wear.r, crack = wear.g;\n    // ---- matte soot: settles into crevices first\n    sootMask = smoothstep(0.0, 1.0, scorch * 1.35 - h * 0.55);\n    alb = mix(alb, alb * vec3(0.16, 0.12, 0.10) + vec3(0.002, 0.0015, 0.001), sootMask * 0.92);\n    rough = mix(rough, 0.95, sootMask);                      // charred areas kill specular glints\n\n    // ---- beveled crack cores: height-guided fracture lines\n    float cBase = smoothstep(0.10, 0.55, crack) * smoothstep(0.85, 0.25, h);\n    // fracture network from height ridges + noise, sharpened into thin lines\n    vec2 cp = tp * REF_TILE_PX;   // world-space crack coords, scaled so play zoom (56.25 px/tile) matches v1.2.1\n    float net = vnoise(cp * 0.16 + 11.0) * 0.6 + vnoise(cp * 0.37 + 3.0) * 0.4;\n    float line = 1.0 - abs(2.0 * net - 1.0);\n    float crackField = cBase * smoothstep(0.55, 0.95, line + 0.25 * (1.0 - h));\n    crackCore = smoothstep(0.35, 0.75, crackField);\n    // 1-texel offset toward screen-up: lip where the crack edge faces the light\n    vec2 cpUp = cp + vec2(0.0, -1.5);   // 1.5 reference px toward screen-up, in world units\n    float netUp = vnoise(cpUp * 0.16 + 11.0) * 0.6 + vnoise(cpUp * 0.37 + 3.0) * 0.4;\n    float lineUp = 1.0 - abs(2.0 * netUp - 1.0);\n    float crackUp = cBase * smoothstep(0.55, 0.95, lineUp + 0.25 * (1.0 - h));\n    crackLip = clamp(smoothstep(0.35, 0.75, crackUp) - crackCore, 0.0, 1.0) * step(0.05, cBase);\n    // zoom anti-aliasing: hairline cracks fade out as tiles shrink on screen (fwidth of world tile UV)\n    float crackZoom = 1.0 - smoothstep(0.02, 0.08, fwidth(tp.x));\n    crackCore *= crackZoom; crackLip *= crackZoom;\n    // core darkens to ~L* 8-10\n    alb = mix(alb, alb * 0.06, crackCore);\n    // bevel: lift the upper lip normal toward screen-up (+Y) by 0.35\n    n = normalize(n + vec3(0.0, 0.35, 0.0) * crackLip + vec3(0.0, -0.18, 0.0) * crackCore);\n\n    float wetMask = smoothstep(0.05, 0.6, wear.b);\n    alb *= mix(1.0, 0.62, wetMask);\n    rough = mix(rough, 0.10, wetMask);\n    float wm = clamp(waterMix + elecMix, 0.0, 1.0);\n    if (wm > 0.0) {\n      alb = mix(alb, alb * vec3(0.42, 0.62, 0.95) + vec3(0.002, 0.006, 0.014), wm);\n      rough = mix(rough, 0.05, wm);\n      n = normalize(mix(n, vec3(0.0, 0.0, 1.0), wm * 0.55) + wm * 0.10 * vec3(sin(wp.x * 0.23 + uTime * 2.0), cos(wp.y * 0.21 + uTime * 1.7), 0.0));\n    }\n  }\n\n  vec3 col;\n  if (uMode == 0) {\n    col = alb * 2.6;   // exposure lift only: legacy art is near-black (mean L* ~10); still flat + unlit\n    vec2 e = min(fract(tp), 1.0 - fract(tp)) * uTilePx;\n    if (min(e.x, e.y) < 0.75) col *= 0.55;   // visible stamped square seams\n  } else {\n    vec3 V = vec3(0.0, 0.0, 1.0);\n    vec3 diff = vec3(0.62, 0.58, 0.60);\n    vec3 spec = vec3(0.0);\n    int binBase = 0;\n    if (uBinning == 1) {\n      ivec2 bin = clamp(ivec2(floor(gl_FragCoord.xy / uScreen * 8.0)), ivec2(0), ivec2(7));\n      binBase = bin.y;\n      // bin list stored as 128x8 texture: x = bin.x*16 + slot\n      bX = bin.x;\n    }\n    for (int k = 0; k < 16; k++) {\n      int i = k;\n      if (uBinning == 1) {\n        float li = texelFetch(uBinList, ivec2(bX * 16 + k, binBase), 0).r * 255.0;\n        if (li < 0.5) break;\n        i = int(li + 0.5) - 1;\n      } else if (k >= uLightCount) break;\n      vec2 dxy = uLights[i].xy - wp;\n      vec3 L = normalize(vec3(dxy.x, -dxy.y, uLightZ[i]));\n      float dist = length(dxy);\n      float att = clamp(1.0 - dist / uLights[i].z, 0.0, 1.0); att *= att * uLights[i].w;\n      diff += uLightCol[i] * max(dot(n, L), 0.0) * att * 1.35;\n      vec3 H = normalize(L + V);\n      float shin = mix(220.0, 8.0, rough);\n      // cool-tinted Schlick Fresnel; glossy surfaces (ice/water, low roughness) get the full term\n      vec3 F0 = vec3(0.04, 0.06, 0.08);\n      vec3 Fs = F0 + (1.0 - F0) * pow(1.0 - max(dot(H, V), 0.0), 5.0);\n      float gloss = 1.0 - rough;\n      vec3 fres = mix(vec3(gloss), Fs * (0.6 + 6.0 * gloss * gloss), smoothstep(0.45, 0.15, rough));\n      float specMask = (1.0 - crackCore) * (1.0 - 0.85 * sootMask);\n      spec += uLightCol[i] * pow(max(dot(n, H), 0.0), shin) * att * fres * 3.0 * specMask;\n    }\n    float ao = 1.0;\n    // contact AO from the pillar-occupancy texture (any number of pillars, one texel fetch per neighbour)\n    ivec2 tc = ivec2(floor(tp));\n    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {\n      ivec2 q = clamp(tc + ivec2(i, j), ivec2(0), ivec2(LW-1, LH-1));\n      if (texelFetch(uPillarMap, q, 0).r > 0.5) {\n        vec2 pc = (vec2(q) + 0.5) * uTilePx;\n        float dd = length(wp - pc) / uTilePx;\n        ao *= mix(0.40, 1.0, smoothstep(0.40, 0.98, dd));\n      }\n    }\n    col = alb * diff * ao + spec * ao;\n    if (uMode >= 2) {\n      // cooling ember glow in the deepest crevices of fresh scorch; decays over ~1.5 s (frozen capture shows it mid-cool)\n      float age = clamp((uTime - 0.4) / 4.0, 0.0, 1.0);   // cooling tail (~4 s) so the frozen proof frame catches embers mid-cool\n      float ember = pow(sootMask, 3.0) * (1.0 - h) * (1.0 - age);\n      float flicker = 0.85 + 0.15 * sin(uTime * 17.0 + wp.x * 0.1);\n      col += vec3(1.0, 0.38, 0.08) * ember * 1.6 * flicker;\n    }\n    if (elecMix > 0.01) {\n      // thin branching electric arcs: ridged noise isolines, slowly crawling\n      float n1 = vnoise(wp * 0.055 + vec2(uTime * 1.3, -uTime * 0.7));\n      float n2 = vnoise(wp * 0.11 + vec2(-uTime * 0.9, uTime * 1.1) + 5.0);\n      float ridge = 1.0 - abs(2.0 * n1 - 1.0);\n      float arc = pow(smoothstep(0.86, 1.0, ridge), 2.0) * (0.55 + 0.45 * n2);\n      float flick = 0.7 + 0.3 * sin(uTime * 23.0);\n      col += vec3(0.30, 0.80, 1.0) * arc * elecMix * 1.4 * flick;\n      col += vec3(0.02, 0.08, 0.14) * elecMix;\n    }\n    col = col / (1.0 + col * 0.55) * 1.25;\n  }\n\n  if (uDebug == 1) { o = vec4(lin2srgb(albRaw), 1.0); return; }\n  if (uDebug == 2) { o = vec4(n * 0.5 + 0.5, 1.0); return; }\n  if (uDebug == 3) { o = vec4(fast > 0.5 ? vec3(0.08, 0.50, 0.20) : vec3(0.95, 0.52, 0.08), 1.0); return; }\n  if (uDebug == 4) { o = vec4(wear.r, wear.g, max(wear.b, max(waterMix, elecMix)), 1.0); return; }\n  if (uDebug == 5) {\n    float Ls = lstar(albRaw);\n    float g = clamp(Ls / 40.0, 0.0, 1.0);\n    vec3 hm = vec3(g * 0.55, g * 0.65, g * 0.9);\n    if (Ls > 32.0 || Ls < 18.0) hm = vec3(1.0, 0.02, 0.02);\n    o = vec4(hm, 1.0); return;\n  }\n  o = vec4(lin2srgb(col), 1.0);\n}\n";
export const SPRITE_VERT_SHADER = "#version 300 es\nuniform vec2 uScreen;\nin vec2 aPos; in vec4 aInst; in vec4 aUV; in vec4 aMisc;\nout vec2 vUV; out vec2 vLocal; flat out vec4 vMisc; out vec2 vPix;\nvoid main(){\n  float r = aMisc.x; vec2 p = aPos - 0.5;\n  vec2 rp = vec2(p.x * cos(r) - p.y * sin(r), p.x * sin(r) + p.y * cos(r)) + 0.5;\n  vec2 pix = aInst.xy + rp * aInst.zw;\n  vUV = mix(aUV.xy, aUV.zw, aPos);\n  vLocal = aPos; vMisc = aMisc; vPix = pix;\n  gl_Position = vec4(pix.x / uScreen.x * 2.0 - 1.0, 1.0 - pix.y / uScreen.y * 2.0, 0.0, 1.0);\n}\n";
export const SPRITE_FRAG_SHADER = "#version 300 es\nprecision highp float;\nin vec2 vUV; in vec2 vLocal; flat in vec4 vMisc; in vec2 vPix; out vec4 o;\nuniform sampler2D uA; uniform sampler2D uB; uniform sampler2D uCov; uniform sampler2D uDebris;\nuniform vec4 uLights[16]; uniform vec3 uLightCol[16]; uniform float uLightZ[16]; uniform int uLightCount;\nuniform vec2 uOrg; uniform int uMode; uniform int uDebug; uniform float uTime;\nvec3 decodeN(vec2 rg){ vec2 xy = rg * 2.0 - 1.0; float z = sqrt(max(0.0, 1.0 - dot(xy, xy))); return normalize(vec3(xy, z)); }\nvec3 lin2srgb(vec3 c){ c = clamp(c, 0.0, 1.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0/2.4)) - 0.055, step(vec3(0.0031308), c)); }\nfloat lstar(vec3 lin){ float Y = dot(lin, vec3(0.2126729, 0.7151522, 0.0721750)); return Y > 0.008856 ? 116.0 * pow(Y, 1.0/3.0) - 16.0 : 903.3 * Y; }\nvoid main(){\n  int kind = int(vMisc.z + 0.5);\n  vec4 cov = texture(uCov, vUV);\n  float alpha = cov.a * vMisc.y;\n  vec3 alb; vec3 n; float rough; float emis;\n  if (kind == 2) { alb = cov.rgb; n = vec3(0.,0.,1.); rough = 1.0; emis = 0.0; }\n  else if (kind == 1) {\n    vec4 dtex = texture(uDebris, vUV);\n    alb = dtex.rgb; rough = 0.85; emis = 0.0;\n    vec2 p = vLocal - 0.5;\n    n = normalize(vec3(p * 1.4, 1.0));\n    alpha = dtex.a * vMisc.y;\n    alb *= 2.2;\n    n = normalize(vec3(p * 1.6, 1.0));   // chunky debris shading\n  } else {\n    vec4 a = texture(uA, vUV); vec4 b = texture(uB, vUV);\n    alb = a.rgb; n = decodeN(b.rg); rough = b.b; emis = b.a;\n  }\n  if (alpha < 0.01) discard;\n  vec2 wp = vPix - uOrg;\n  vec3 col;\n  if (uMode == 0 || kind == 2) { col = alb * 2.6; }\n  else {\n    vec3 V = vec3(0.,0.,1.);\n    vec3 diff = vec3(0.55, 0.50, 0.52); vec3 spec = vec3(0.);\n    for (int i = 0; i < 16; i++) { if (i >= uLightCount) break;\n      vec2 dxy = uLights[i].xy - wp;\n      vec3 L = normalize(vec3(dxy.x, -dxy.y, uLightZ[i]));\n      float dist = length(dxy);\n      float att = clamp(1.0 - dist / uLights[i].z, 0.0, 1.0); att = att * att * uLights[i].w;\n      diff += uLightCol[i] * max(dot(n, L), 0.0) * att * 1.35;\n      vec3 H = normalize(L + V);\n      spec += uLightCol[i] * pow(max(dot(n, H), 0.0), mix(160.0, 6.0, rough)) * att * (1.0 - rough) * 1.4;\n    }\n    col = alb * diff + spec;\n    float flick = 0.85 + 0.15 * sin(uTime * 11.0 + vMisc.w);\n    col += vec3(1.0, 0.28, 0.10) * emis * flick;\n    col = col / (1.0 + col * 0.55) * 1.25;\n  }\n  if (uDebug == 1) { o = vec4(lin2srgb(alb), alpha); return; }\n  if (uDebug == 2) { o = vec4(n * 0.5 + 0.5, alpha); return; }\n  if (uDebug == 3) { o = vec4(0.42, 0.22, 0.62, alpha); return; }\n  if (uDebug == 4) { o = vec4(0.05, 0.05, 0.05, alpha); return; }\n  if (uDebug == 5) { float g = clamp(lstar(alb) / 40.0, 0.0, 1.0); o = vec4(g * 0.55, g * 0.65, g * 0.9, alpha); return; }\n  o = vec4(lin2srgb(col), alpha);\n}\n";

// ---------------------------------------------------------------- Manifest & Receipt Validation
export function validateSmartTilePackManifest(pack, opts = {}) {
  const problems = [];
  const add = (code, message) => problems.push({ code, message });
  if (!pack || typeof pack !== "object") {
    add("TILE-PACK-INVALID", "pack.json is missing or not an object");
    return { ok: false, problems };
  }
  if (pack.schema !== SMART_TILE_SCHEMA_PACK) {
    add("TILE-PACK-SCHEMA", "pack.schema must be " + SMART_TILE_SCHEMA_PACK + " (got " + String(pack.schema) + ")");
  }
  if (!Number.isInteger(pack.gutter_px) || pack.gutter_px < 4) {
    add("TILE-GUTTER", "pack.gutter_px must be an integer >= 4 (got " + String(pack.gutter_px) + ")");
  }
  const atlas = pack.atlas || {};
  if (atlas.atlas_a?.gl_internal_format !== "SRGB8_ALPHA8") {
    add("TILE-PACK-FORMAT", "atlas_a.gl_internal_format must be SRGB8_ALPHA8");
  }
  if (atlas.atlas_b?.gl_internal_format !== "RGBA8") {
    add("TILE-PACK-FORMAT", "atlas_b.gl_internal_format must be RGBA8");
  }
  const tiles = pack.tiles && typeof pack.tiles === "object" ? pack.tiles : {};
  const tileIds = Object.keys(tiles);
  if (tileIds.length === 0) add("TILE-PACK-EMPTY", "pack.tiles has no tiles");

  for (const id of tileIds) {
    const t = tiles[id];
    if (t && t.destructible) {
      const bf = t.base_floor_id ?? pack.base_floor_id?.[id];
      if (!bf || !tiles[bf] || tiles[bf].role !== "floor") {
        add("TILE-BASE-FLOOR", "destructible occluder '" + id + "' has invalid base_floor_id '" + String(bf) + "'");
      }
    }
  }

  const { lock, receipt } = opts;
  if (lock) {
    if (lock.schema !== SMART_TILE_SCHEMA_LOCK) {
      add("TILE-LOCK-SCHEMA", "lock.schema must be " + SMART_TILE_SCHEMA_LOCK);
    }
    if (lock.compiler?.ai !== false) {
      add("TILE-LOCK-AI", "lock.compiler.ai must be false (deterministic offline compiler only)");
    }
    if (lock.verdict !== "PASS") {
      add("TILE-RECEIPT-STALE", "lock.verdict is not PASS (got " + String(lock.verdict) + ")");
    }
    if (Array.isArray(lock.tiles)) {
      for (const lt of lock.tiles) {
        if (lt.destructible) {
          const bf = lt.base_floor_id;
          if (!bf || !tiles[bf] || tiles[bf].role !== "floor") {
            add("TILE-BASE-FLOOR", "lock tile '" + lt.id + "' has invalid base_floor_id '" + String(bf) + "'");
          }
        }
      }
    }
  }

  if (receipt) {
    if (receipt.verdict !== "PASS") {
      add("TILE-RECEIPT-STALE", "verification-receipt verdict is not PASS");
    }
    const c = receipt.checks || {};
    const lab = c["1_cie_lab_readability_budget"];
    if (!lab || lab.pass !== true) {
      add("TILE-LAB-BUDGET", "CIE L*a*b* readability budget check did not pass");
    } else if (lab.floors && typeof lab.floors === "object") {
      const b = receipt.budget || { floor_L_min: 18, floor_L_max: 32, floor_chroma_max: 20 };
      for (const [fid, f] of Object.entries(lab.floors)) {
        if (f.pass !== true || f.min_L < b.floor_L_min || f.max_L > b.floor_L_max || f.max_chroma > b.floor_chroma_max) {
          add("TILE-LAB-BUDGET", "floor '" + fid + "' violates CIE L*a*b* budget");
        }
      }
    }
    const gut = c["3_extruded_gutter_integrity"];
    if (!gut || gut.pass !== true || (gut.atlas_a?.mismatches ?? 1) > 0 || (gut.atlas_b?.mismatches ?? 1) > 0) {
      add("TILE-GUTTER", "extruded 4px gutter integrity check failed");
    }
    const nb = c["4_normal_bounds_and_base_floor_id"];
    if (!nb || nb.pass !== true) {
      if (nb && nb.max_normal_xy_len_sq_le_1 !== true) {
        add("TILE-NORMAL-BOUNDS", "normal XY length squared exceeds 1.0");
      }
      if (nb && nb.destructible_base_floor_ids_valid !== true) {
        add("TILE-BASE-FLOOR", "destructible base_floor_id check failed in receipt");
      }
      if (!nb) add("TILE-NORMAL-BOUNDS", "normal bounds receipt check missing");
    }
    if (receipt.per_tile && typeof receipt.per_tile === "object") {
      for (const [tid, pt] of Object.entries(receipt.per_tile)) {
        if (typeof pt.normal_max_len_sq === "number" && pt.normal_max_len_sq > 1.0001) {
          add("TILE-NORMAL-BOUNDS", "tile '" + tid + "' normal_max_len_sq=" + pt.normal_max_len_sq + " > 1.0");
        }
      }
    }
  }

  return { ok: problems.length === 0, problems };
}

// ---------------------------------------------------------------- Pack Loader (Browser)
async function _loadImage(url) {
  if (typeof Image === "undefined") throw new Error("Image loader unavailable in this environment");
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to load SmartTile image: " + url));
    img.src = url;
  });
}

export async function loadSmartTilePack(baseUrl, opts = {}) {
  const base = String(baseUrl || "").replace(/\/+$/, "");
  const packRes = await fetch(base + "/pack.json");
  if (!packRes.ok) throw new Error("Failed to fetch pack.json (" + packRes.status + ")");
  const pack = await packRes.json();

  let lock = null;
  if (opts.loadLock) {
    try {
      const lr = await fetch(base + "/SmartTilePack.lock");
      if (lr.ok) lock = await lr.json();
    } catch (_) {}
  }

  const v = validateSmartTilePackManifest(pack, { lock });
  if (!v.ok) {
    throw new Error("Invalid SmartTilePack: " + v.problems.map((p) => p.code + ": " + p.message).join("; "));
  }

  const [atlasA, atlasB, occluderCoverage] = await Promise.all([
    _loadImage(base + "/" + pack.atlas.atlas_a.file),
    _loadImage(base + "/" + pack.atlas.atlas_b.file),
    _loadImage(base + "/" + pack.atlas.occluder_coverage.file),
  ]);

  const tileOrder = Object.entries(pack.tiles)
    .sort((a, b) => a[1].index - b[1].index)
    .map(([id, t]) => ({ id, ...t }));

  return {
    pack,
    lock,
    images: { atlasA, atlasB, occluderCoverage },
    tileOrder,
    ready: true,
  };
}

// ---------------------------------------------------------------- 8x8 Screen-Tile Light Binning
export function computeLightBins(lights, screenW, screenH, orgX = 0, orgY = 0, outBuf = null) {
  const buf = outBuf && outBuf.length === 128 * 8 ? outBuf : new Uint8Array(128 * 8);
  buf.fill(0);
  const w = Math.max(1, screenW);
  const h = Math.max(1, screenH);
  const bw = w / 8;
  const bh = h / 8;
  const count = Math.min(lights ? lights.length : 0, 16);
  let totalBins = 0;
  let maxLightsPerBin = 0;

  for (let by = 0; by < 8; by++) {
    // gl_FragCoord.y is bottom-up, screen Y is top-down
    const sy0 = h - (by + 1) * bh;
    const sy1 = h - by * bh;
    for (let bx = 0; bx < 8; bx++) {
      const sx0 = bx * bw;
      const sx1 = (bx + 1) * bw;
      let slot = 0;
      for (let i = 0; i < count; i++) {
        const L = lights[i];
        const lx = orgX + L.x;
        const ly = orgY + L.y;
        const r = L.radius ?? L.r ?? 0;
        const cx = Math.max(sx0, Math.min(lx, sx1));
        const cy = Math.max(sy0, Math.min(ly, sy1));
        const dx = lx - cx;
        const dy = ly - cy;
        if (dx * dx + dy * dy <= r * r) {
          buf[by * 128 + bx * 16 + slot] = i + 1;
          slot++;
          if (slot >= 16) break;
        }
      }
      totalBins += slot;
      if (slot > maxLightsPerBin) maxLightsPerBin = slot;
    }
  }
  return {
    buffer: buf,
    avgLightsPerBin: +(totalBins / 64).toFixed(2),
    maxLightsPerBin,
  };
}

// ---------------------------------------------------------------- Opt-in 20 Hz Cellular Automata
export function createCellularAutomata(opts = {}) {
  const width = Math.max(1, opts.width | 0 || 64);
  const height = Math.max(1, opts.height | 0 || 64);
  const enabled = opts.enabled === true;
  const hz = opts.hz > 0 ? opts.hz : DEFAULT_CA_HZ;
  const stepDt = 1 / hz;
  const maxTransitionsPerTick = opts.maxTransitionsPerTick > 0 ? opts.maxTransitionsPerTick | 0 : DEFAULT_CA_CAP;

  let cur = new Uint8Array(width * height);
  let next = new Uint8Array(width * height);
  let accum = 0;
  let ticksRun = 0;
  let transitionsLastTick = 0;
  let totalTransitions = 0;
  let dirtyRect = null;
  let scanCursor = 0;

  function markDirty(x, y) {
    if (!dirtyRect) dirtyRect = { x0: x, y0: y, x1: x, y1: y };
    else {
      if (x < dirtyRect.x0) dirtyRect.x0 = x;
      if (y < dirtyRect.y0) dirtyRect.y0 = y;
      if (x > dirtyRect.x1) dirtyRect.x1 = x;
      if (y > dirtyRect.y1) dirtyRect.y1 = y;
    }
  }

  function setCell(x, y, state) {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const idx = y * width + x;
    if (cur[idx] !== state) {
      cur[idx] = state;
      markDirty(x, y);
    }
  }

  function getCell(x, y) {
    if (x < 0 || y < 0 || x >= width || y >= height) return CA_STATE.DRY;
    return cur[y * width + x];
  }

  function hasNeighbor(x, y, targetState) {
    if (x > 0 && cur[y * width + x - 1] === targetState) return true;
    if (x + 1 < width && cur[y * width + x + 1] === targetState) return true;
    if (y > 0 && cur[(y - 1) * width + x] === targetState) return true;
    if (y + 1 < height && cur[(y + 1) * width + x] === targetState) return true;
    return false;
  }

  function tickOnce() {
    if (!enabled) return { transitions: 0, dirtyRect: null, capped: false };
    next.set(cur);
    let transitions = 0;
    const totalCells = width * height;
    let capped = false;

    for (let k = 0; k < totalCells; k++) {
      const idx = (scanCursor + k) % totalCells;
      const st = cur[idx];
      if (st !== CA_STATE.ICE && st !== CA_STATE.WATER) continue;
      const x = idx % width;
      const y = (idx / width) | 0;
      let newState = st;
      if (st === CA_STATE.ICE && (hasNeighbor(x, y, CA_STATE.FIRE) || hasNeighbor(x, y, CA_STATE.WATER))) {
        newState = CA_STATE.WATER;
      } else if (st === CA_STATE.WATER && hasNeighbor(x, y, CA_STATE.ELECTRIFIED_WATER)) {
        newState = CA_STATE.ELECTRIFIED_WATER;
      }
      if (newState !== st) {
        next[idx] = newState;
        markDirty(x, y);
        transitions++;
        if (transitions >= maxTransitionsPerTick) {
          scanCursor = (idx + 1) % totalCells;
          capped = true;
          break;
        }
      }
    }
    if (!capped) scanCursor = 0;

    const tmp = cur;
    cur = next;
    next = tmp;
    ticksRun++;
    transitionsLastTick = transitions;
    totalTransitions += transitions;
    return { transitions, dirtyRect: dirtyRect ? { ...dirtyRect } : null, capped };
  }

  function step(dtSec) {
    if (!enabled || !(dtSec > 0)) return 0;
    accum += Math.min(dtSec, 0.25);
    let ran = 0;
    while (accum >= stepDt) {
      accum -= stepDt;
      tickOnce();
      ran++;
    }
    return ran;
  }

  function consumeDirtyRect() {
    const r = dirtyRect;
    dirtyRect = null;
    return r;
  }

  return {
    width,
    height,
    hz,
    maxTransitionsPerTick,
    isEnabled: () => enabled,
    setCell,
    getCell,
    tickOnce,
    step,
    consumeDirtyRect,
    getGrid: () => cur,
    getStats: () => ({ enabled, ticksRun, transitionsLastTick, totalTransitions, maxTransitionsPerTick, hz }),
  };
}

// ---------------------------------------------------------------- WebGL2 Renderer
function _compileShader(gl, type, src) {
  const s = gl.createShader(type);
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(s) || "shader compile error";
    gl.deleteShader(s);
    throw new Error(log);
  }
  return s;
}

function _createProgram(gl, vsSrc, fsSrc) {
  const vs = _compileShader(gl, gl.VERTEX_SHADER, vsSrc);
  const fs = _compileShader(gl, gl.FRAGMENT_SHADER, fsSrc);
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) || "program link error";
    gl.deleteProgram(prog);
    throw new Error(log);
  }
  return prog;
}

function _uploadAtlas(gl, image, internalFormat) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, gl.RGBA, gl.UNSIGNED_BYTE, image);
  return tex;
}

function _make1x1(gl, r, g, b, a) {
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([r, g, b, a]));
  return tex;
}

export function createSmartTileRenderer(canvas, packData, opts = {}) {
  if (!canvas || typeof canvas.getContext !== "function") return null;
  if (opts.forceNoWebGL2) return null;

  let gl = null;
  try {
    gl = canvas.getContext("webgl2", {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
    });
  } catch (_) {
    gl = null;
  }
  if (!gl) return null;

  const pack = packData.pack;
  const images = packData.images;
  const prog = _createProgram(gl, FLOOR_VERT_SHADER, FLOOR_FRAG_SHADER);
  const vao = gl.createVertexArray();

  // Critical Chrome WebGL2 safeguards: UNPACK_PREMULTIPLY_ALPHA_WEBGL=false, SRGB8_ALPHA8 for Atlas A, RGBA8 for Atlas B, no mipmaps
  const texA = _uploadAtlas(gl, images.atlasA, gl.SRGB8_ALPHA8);
  const texB = _uploadAtlas(gl, images.atlasB, gl.RGBA8);
  const texDummy = _make1x1(gl, 0, 0, 0, 255);

  // 128x128 RGBA8 wear texture (64 KB) with partial texSubImage2D dirty-rect updates
  const wearCpu = new Uint8Array(WEAR_SIZE * WEAR_SIZE * 4);
  const texWear = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texWear);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, WEAR_SIZE, WEAR_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, wearCpu);

  // 8x8 screen-tile light bin list texture (128x8 R8)
  const binCpu = new Uint8Array(128 * 8);
  const texBin = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texBin);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 128, 8, 0, gl.RED, gl.UNSIGNED_BYTE, binCpu);

  const texIds = gl.createTexture();
  const texSim = gl.createTexture();
  const texPillars = gl.createTexture();

  let mapW = 1, mapH = 1;
  let idsCpu = new Uint8Array(1);
  let simCpu = new Uint8Array(1);
  let pillarsCpu = new Uint8Array(1);
  let carpetRightCol = -1;
  let drawCalls = 0;
  let wearSubUploads = 0;
  let lastBinStats = { avgLightsPerBin: 0, maxLightsPerBin: 0 };

  // Build uRect[4] from pack.tiles sorted by index
  const rectArr = new Float32Array(16);
  const tileIndexById = new Map();
  for (const [id, t] of Object.entries(pack.tiles)) {
    tileIndexById.set(id, t.index);
    if (t.index >= 0 && t.index < 4) {
      rectArr[t.index * 4 + 0] = t.x;
      rectArr[t.index * 4 + 1] = t.y;
      rectArr[t.index * 4 + 2] = t.w;
      rectArr[t.index * 4 + 3] = t.h;
    }
  }

  const u = (n) => gl.getUniformLocation(prog, n);
  const loc = {
    uA: u("uA"), uB: u("uB"), uWear: u("uWear"),
    uLegacy0: u("uLegacy0"), uLegacy1: u("uLegacy1"), uLegacy2: u("uLegacy2"),
    uIds: u("uIds"), uSim: u("uSim"), uPillarMap: u("uPillarMap"), uBinList: u("uBinList"),
    uRect: u("uRect"), uAtlasSize: u("uAtlasSize"),
    uOrg: u("uOrg"), uTilePx: u("uTilePx"), uMode: u("uMode"), uDebug: u("uDebug"), uTime: u("uTime"),
    uLights: u("uLights"), uLightCol: u("uLightCol"), uLightZ: u("uLightZ"), uLightCount: u("uLightCount"),
    uBinning: u("uBinning"), uScreen: u("uScreen"), uLW: u("uLW"), uLH: u("uLH"), uCarpetR: u("uCarpetR"),
  };

  const timerExt = opts.gpuTiming ? gl.getExtension("EXT_disjoint_timer_query_webgl2") : null;
  let lastGpuMs = null;

  function _initGridTex(tex, internalFmt, fmt, data, w, h) {
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFmt, w, h, 0, fmt, gl.UNSIGNED_BYTE, data);
  }

  function setMap(w, h, tileIds, pillarMask = null, mapOpts = {}) {
    mapW = Math.max(1, w | 0);
    mapH = Math.max(1, h | 0);
    idsCpu = tileIds instanceof Uint8Array && tileIds.length === mapW * mapH
      ? new Uint8Array(tileIds)
      : new Uint8Array(mapW * mapH);
    simCpu = new Uint8Array(mapW * mapH);
    pillarsCpu = pillarMask instanceof Uint8Array && pillarMask.length === mapW * mapH
      ? new Uint8Array(pillarMask)
      : new Uint8Array(mapW * mapH);
    carpetRightCol = mapOpts.carpetRightCol !== undefined ? mapOpts.carpetRightCol : -1;

    _initGridTex(texIds, gl.R8UI, gl.RED_INTEGER, idsCpu, mapW, mapH);
    _initGridTex(texSim, gl.R8, gl.RED, simCpu, mapW, mapH);
    _initGridTex(texPillars, gl.R8, gl.RED, pillarsCpu, mapW, mapH);
  }

  function setTile(tx, ty, tileIdOrIndex) {
    if (tx < 0 || ty < 0 || tx >= mapW || ty >= mapH) return;
    const idxVal = typeof tileIdOrIndex === "string" ? (tileIndexById.get(tileIdOrIndex) ?? 0) : (tileIdOrIndex | 0);
    idsCpu[ty * mapW + tx] = idxVal;
    gl.bindTexture(gl.TEXTURE_2D, texIds);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, tx, ty, 1, 1, gl.RED_INTEGER, gl.UNSIGNED_BYTE, new Uint8Array([idxVal]));
  }

  function setPillar(tx, ty, active) {
    if (tx < 0 || ty < 0 || tx >= mapW || ty >= mapH) return;
    const val = active ? 255 : 0;
    pillarsCpu[ty * mapW + tx] = val;
    gl.bindTexture(gl.TEXTURE_2D, texPillars);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, tx, ty, 1, 1, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([val]));
  }

  function revealBaseFloor(tx, ty, baseFloorId = "nave_flagstone") {
    setPillar(tx, ty, false);
    setTile(tx, ty, baseFloorId);
  }

  function syncSim(grid, dirtyRect = null) {
    if (!grid || grid.length !== mapW * mapH) return;
    gl.bindTexture(gl.TEXTURE_2D, texSim);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    if (dirtyRect) {
      const x0 = Math.max(0, dirtyRect.x0 | 0);
      const y0 = Math.max(0, dirtyRect.y0 | 0);
      const x1 = Math.min(mapW - 1, dirtyRect.x1 | 0);
      const y1 = Math.min(mapH - 1, dirtyRect.y1 | 0);
      const rw = x1 - x0 + 1;
      const rh = y1 - y0 + 1;
      const sub = new Uint8Array(rw * rh);
      for (let y = 0; y < rh; y++) {
        for (let x = 0; x < rw; x++) sub[y * rw + x] = grid[(y0 + y) * mapW + (x0 + x)];
      }
      gl.texSubImage2D(gl.TEXTURE_2D, 0, x0, y0, rw, rh, gl.RED, gl.UNSIGNED_BYTE, sub);
    } else {
      simCpu.set(grid);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, mapW, mapH, gl.RED, gl.UNSIGNED_BYTE, simCpu);
    }
  }

  // Partial dirty-rect texSubImage2D update into the 128x128 RGBA8 wear buffer
  function stampWear(normX, normY, radiusTexels, wearOpts = {}) {
    const cx = Math.round(normX * (WEAR_SIZE - 1));
    const cy = Math.round(normY * (WEAR_SIZE - 1));
    const r = Math.max(1, Math.ceil(radiusTexels));
    const x0 = Math.max(0, cx - r);
    const y0 = Math.max(0, cy - r);
    const x1 = Math.min(WEAR_SIZE - 1, cx + r);
    const y1 = Math.min(WEAR_SIZE - 1, cy + r);
    const rw = x1 - x0 + 1;
    const rh = y1 - y0 + 1;
    if (rw <= 0 || rh <= 0) return { x0, y0, rw: 0, rh: 0 };

    const addR = Math.round(Math.max(0, Math.min(1, wearOpts.scorch ?? 0)) * 255);
    const addG = Math.round(Math.max(0, Math.min(1, wearOpts.crack ?? 0)) * 255);
    const addB = Math.round(Math.max(0, Math.min(1, wearOpts.wet ?? 0)) * 255);
    const sub = new Uint8Array(rw * rh * 4);

    for (let y = 0; y < rh; y++) {
      const py = y0 + y;
      for (let x = 0; x < rw; x++) {
        const px = x0 + x;
        const d = Math.hypot(px - cx, py - cy) / r;
        const fall = d < 1 ? (1 - d * d) : 0;
        const base = (py * WEAR_SIZE + px) * 4;
        if (fall > 0) {
          wearCpu[base + 0] = Math.min(255, wearCpu[base + 0] + Math.round(addR * fall));
          wearCpu[base + 1] = Math.min(255, wearCpu[base + 1] + Math.round(addG * fall));
          wearCpu[base + 2] = Math.min(255, wearCpu[base + 2] + Math.round(addB * fall));
          wearCpu[base + 3] = 255;
        }
        const si = (y * rw + x) * 4;
        sub[si + 0] = wearCpu[base + 0];
        sub[si + 1] = wearCpu[base + 1];
        sub[si + 2] = wearCpu[base + 2];
        sub[si + 3] = wearCpu[base + 3];
      }
    }

    gl.bindTexture(gl.TEXTURE_2D, texWear);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, x0, y0, rw, rh, gl.RGBA, gl.UNSIGNED_BYTE, sub);
    wearSubUploads++;
    return { x0, y0, rw, rh };
  }

  // Initialize default 1x1 map so render() never fails before setMap()
  setMap(1, 1, new Uint8Array([0]));

  const lightsFlat = new Float32Array(16 * 4);
  const lightColFlat = new Float32Array(16 * 3);
  const lightZFlat = new Float32Array(16);

  function render(frameOpts = {}) {
    const w = canvas.width | 0;
    const h = canvas.height | 0;
    if (w <= 0 || h <= 0) return;

    const orgX = frameOpts.orgX ?? 0;
    const orgY = frameOpts.orgY ?? 0;
    const tilePx = frameOpts.tilePx ?? 64;
    const mode = frameOpts.mode ?? 2;
    const debug = frameOpts.debug ?? 0;
    const time = frameOpts.time ?? 0;
    const binning = frameOpts.binning !== undefined ? !!frameOpts.binning : (opts.binning !== false);
    const lights = Array.isArray(frameOpts.lights) ? frameOpts.lights : [];
    const lightCount = Math.min(lights.length, 16);

    for (let i = 0; i < lightCount; i++) {
      const L = lights[i];
      lightsFlat[i * 4 + 0] = L.x;
      lightsFlat[i * 4 + 1] = L.y;
      lightsFlat[i * 4 + 2] = L.radius ?? L.r ?? 240;
      lightsFlat[i * 4 + 3] = L.intensity ?? L.power ?? 1.0;
      const c = L.color || [1.0, 0.9, 0.75];
      lightColFlat[i * 3 + 0] = c[0];
      lightColFlat[i * 3 + 1] = c[1];
      lightColFlat[i * 3 + 2] = c[2];
      lightZFlat[i] = L.z ?? 64;
    }

    if (binning) {
      lastBinStats = computeLightBins(lights, w, h, orgX, orgY, binCpu);
      gl.bindTexture(gl.TEXTURE_2D, texBin);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 128, 8, gl.RED, gl.UNSIGNED_BYTE, binCpu);
    }

    gl.viewport(0, 0, w, h);
    gl.useProgram(prog);
    gl.bindVertexArray(vao);

    const bind = (unit, tex, uniformLoc) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(uniformLoc, unit);
    };
    bind(0, texA, loc.uA);
    bind(1, texB, loc.uB);
    bind(2, texWear, loc.uWear);
    bind(3, texDummy, loc.uLegacy0);
    bind(4, texDummy, loc.uLegacy1);
    bind(5, texDummy, loc.uLegacy2);
    bind(6, texIds, loc.uIds);
    bind(7, texSim, loc.uSim);
    bind(8, texPillars, loc.uPillarMap);
    bind(9, texBin, loc.uBinList);

    gl.uniform4fv(loc.uRect, rectArr);
    gl.uniform2f(loc.uAtlasSize, pack.atlas.width, pack.atlas.height);
    gl.uniform2f(loc.uOrg, orgX, orgY);
    gl.uniform1f(loc.uTilePx, tilePx);
    gl.uniform1i(loc.uMode, mode);
    gl.uniform1i(loc.uDebug, debug);
    gl.uniform1f(loc.uTime, time);
    gl.uniform4fv(loc.uLights, lightsFlat);
    gl.uniform3fv(loc.uLightCol, lightColFlat);
    gl.uniform1fv(loc.uLightZ, lightZFlat);
    gl.uniform1i(loc.uLightCount, lightCount);
    gl.uniform1i(loc.uBinning, binning ? 1 : 0);
    gl.uniform2f(loc.uScreen, w, h);
    gl.uniform1i(loc.uLW, mapW);
    gl.uniform1i(loc.uLH, mapH);
    gl.uniform1i(loc.uCarpetR, frameOpts.carpetRightCol !== undefined ? frameOpts.carpetRightCol : carpetRightCol);

    let q = null;
    if (timerExt) {
      q = gl.createQuery();
      gl.beginQuery(timerExt.TIME_ELAPSED_EXT, q);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (timerExt && q) {
      gl.endQuery(timerExt.TIME_ELAPSED_EXT);
      const avail = gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE);
      if (avail && !gl.getParameter(timerExt.GPU_DISJOINT_EXT)) {
        lastGpuMs = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6;
      }
      gl.deleteQuery(q);
    }
    drawCalls++;
  }

  function destroy() {
    gl.deleteTexture(texA);
    gl.deleteTexture(texB);
    gl.deleteTexture(texDummy);
    gl.deleteTexture(texWear);
    gl.deleteTexture(texBin);
    gl.deleteTexture(texIds);
    gl.deleteTexture(texSim);
    gl.deleteTexture(texPillars);
    gl.deleteVertexArray(vao);
    gl.deleteProgram(prog);
  }

  return {
    gl,
    pack,
    setMap,
    setTile,
    setPillar,
    revealBaseFloor,
    syncSim,
    stampWear,
    render,
    getStats: () => ({
      drawCalls,
      wearSubUploads,
      mapW,
      mapH,
      binning: opts.binning !== false,
      lastBinStats,
      timerQuerySupported: !!timerExt,
      lastGpuMs,
    }),
    destroy,
  };
}

// ---------------------------------------------------------------- Canvas 2D A/B Combine Bridge
// Pure, unit-testable pixel combiner: out = A + (B - A) * W
// Where A = survivors-map rendered with #000000 floor, B = survivors-map rendered with #ffffff floor,
// and W = WebGL2 Smart Tile floor normalized to [0, 1].
// Properties:
//  - Opaque wall/facade/decal/AO pixel (A === B): out === A (exact identity)
//  - Pure floor pixel (A === 0, B === 255): out === W * 255 (exact Smart Tile pixel)
//  - 50% translucent overlay of color C over floor: A = 0.5*C, B = 0.5*C + 0.5*255 -> out = 0.5*C + 0.5*W
export function combineAB(dataA, dataB, dataW, outData = null) {
  const len = Math.min(dataA.length, dataB.length, dataW.length);
  const out = outData && outData.length >= len ? outData : new Uint8ClampedArray(len);
  const inv255 = 1 / 255;
  for (let i = 0; i < len; i += 4) {
    const aR = dataA[i], aG = dataA[i + 1], aB = dataA[i + 2];
    const bR = dataB[i], bG = dataB[i + 1], bB = dataB[i + 2];
    out[i + 0] = Math.round(aR + (bR - aR) * (dataW[i + 0] * inv255));
    out[i + 1] = Math.round(aG + (bG - aG) * (dataW[i + 1] * inv255));
    out[i + 2] = Math.round(aB + (bB - aB) * (dataW[i + 2] * inv255));
    out[i + 3] = 255;
  }
  return out;
}

function _makeCanvas(w, h) {
  if (typeof document !== "undefined" && typeof document.createElement === "function") {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c;
  }
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(w, h);
  return null;
}

export function createSmartTileBridge(opts = {}) {
  const width = Math.max(1, opts.width | 0 || 800);
  const height = Math.max(1, opts.height | 0 || 600);
  const packData = opts.packData || null;
  const forceFallback = !!opts.forceFallback;

  let glCanvas = null;
  let renderer = null;
  let scratchA = null, ctxA = null;
  let scratchB = null, ctxB = null;
  let scratchW = null, ctxW = null;
  let scratchOut = null, ctxOut = null;
  let cachedABKey = null;
  let cachedImgA = null;
  let cachedImgB = null;
  let fallbackCount = 0;
  let bridgeDrawCount = 0;

  const ca = createCellularAutomata({
    width: opts.mapWidth || 64,
    height: opts.mapHeight || 64,
    enabled: opts.caEnabled === true,
    hz: opts.caHz || DEFAULT_CA_HZ,
    maxTransitionsPerTick: opts.caCap || DEFAULT_CA_CAP,
  });

  if (!forceFallback && packData) {
    glCanvas = _makeCanvas(width, height);
    if (glCanvas) {
      renderer = createSmartTileRenderer(glCanvas, packData, opts);
    }
    if (renderer) {
      scratchA = _makeCanvas(width, height);
      scratchB = _makeCanvas(width, height);
      scratchW = _makeCanvas(width, height);
      scratchOut = _makeCanvas(width, height);
      ctxA = scratchA?.getContext("2d", { willReadFrequently: true });
      ctxB = scratchB?.getContext("2d", { willReadFrequently: true });
      ctxW = scratchW?.getContext("2d", { willReadFrequently: true });
      ctxOut = scratchOut?.getContext("2d");
      if (!ctxA || !ctxB || !ctxW || !ctxOut) {
        renderer.destroy();
        renderer = null;
      }
    }
  }

  function resize(w, h) {
    if (!renderer || (glCanvas.width === w && glCanvas.height === h)) return;
    for (const c of [glCanvas, scratchA, scratchB, scratchW, scratchOut]) {
      if (c) { c.width = w; c.height = h; }
    }
    cachedABKey = null;
  }

  function isReady() {
    return !!renderer;
  }

  function invalidateCache() {
    cachedABKey = null;
  }

  function revealBaseFloor(tx, ty, baseFloorId = "nave_flagstone") {
    if (renderer) renderer.revealBaseFloor(tx, ty, baseFloorId);
    cachedABKey = null;
  }

  function draw(ctx, view, drawMapWithFloorColor, frameOpts = {}) {
    if (!renderer) {
      fallbackCount++;
      if (typeof drawMapWithFloorColor === "function") drawMapWithFloorColor(ctx, null);
      return { usedSmartTile: false };
    }

    const w = Math.max(1, (view?.w || glCanvas.width) | 0);
    const h = Math.max(1, (view?.h || glCanvas.height) | 0);
    resize(w, h);

    // 1. Render WebGL2 Smart Tile floor anchored to world coordinates
    renderer.render({
      orgX: -(view?.x || 0),
      orgY: -(view?.y || 0),
      tilePx: view?.tilePx || 64,
      lights: frameOpts.lights || [],
      time: frameOpts.time || 0,
      mode: frameOpts.mode ?? 2,
      debug: frameOpts.debug ?? 0,
      binning: frameOpts.binning,
      carpetRightCol: frameOpts.carpetRightCol,
    });

    // 2. Render or reuse cached A (#000000 floor) and B (#ffffff floor) scratches
    const cacheKey = view?.cacheKey ?? null;
    if (cacheKey === null || cacheKey !== cachedABKey || !cachedImgA || !cachedImgB) {
      ctxA.clearRect(0, 0, w, h);
      ctxB.clearRect(0, 0, w, h);
      drawMapWithFloorColor(ctxA, "#000000");
      drawMapWithFloorColor(ctxB, "#ffffff");
      cachedImgA = ctxA.getImageData(0, 0, w, h);
      cachedImgB = ctxB.getImageData(0, 0, w, h);
      cachedABKey = cacheKey;
    }

    // 3. Copy WebGL2 canvas into 2D scratchW and run exact A/B combine
    ctxW.clearRect(0, 0, w, h);
    ctxW.drawImage(glCanvas, 0, 0, w, h);
    const imgW = ctxW.getImageData(0, 0, w, h);
    const outImg = ctxOut.createImageData(w, h);
    combineAB(cachedImgA.data, cachedImgB.data, imgW.data, outImg.data);
    ctxOut.putImageData(outImg, 0, 0);
    ctx.drawImage(scratchOut, 0, 0);
    bridgeDrawCount++;
    return { usedSmartTile: true };
  }

  function destroy() {
    if (renderer) renderer.destroy();
    renderer = null;
  }

  return {
    isReady,
    renderer,
    ca,
    resize,
    invalidateCache,
    revealBaseFloor,
    stampWear: (nx, ny, r, o) => renderer ? renderer.stampWear(nx, ny, r, o) : null,
    draw,
    getStats: () => ({
      ready: !!renderer,
      bridgeDrawCount,
      fallbackCount,
      renderer: renderer ? renderer.getStats() : null,
      ca: ca.getStats(),
    }),
    destroy,
  };
}

export default {
  NAME,
  VERSION,
  STATUS,
  SMART_TILE_SCHEMA_PACK,
  SMART_TILE_SCHEMA_LOCK,
  WEAR_SIZE,
  CA_STATE,
  DEFAULT_CA_HZ,
  DEFAULT_CA_CAP,
  FLOOR_VERT_SHADER,
  FLOOR_FRAG_SHADER,
  SPRITE_VERT_SHADER,
  SPRITE_FRAG_SHADER,
  validateSmartTilePackManifest,
  loadSmartTilePack,
  computeLightBins,
  createCellularAutomata,
  createSmartTileRenderer,
  combineAB,
  createSmartTileBridge,
};
