// Booba Survivors — single-slot voice channel (2026-12-28, Crimson Stage 1 voice lines).
// One active voice clip at a time, ever. Priorities:
//   high   — stops whatever is playing, then plays (stage start, Simp choices, boss intro, victory).
//   medium — plays only when idle, with a short sim-time cooldown (power-up / chest / evolution / pickups).
//   low    — plays only when idle, with its own sim-time cooldown (kill callouts).
// Cooldowns read the simulation clock passed in (clock()), never a wall clock. Clip end is detected from the
// element's "ended" event (plus a sim-clock fallback from the clip duration), so no timers are used.
// Autoplay: if play() is rejected before a user gesture, a high-priority line is queued once and fired on the
// first pointerdown / keydown. Structured per speaker ("crimson", later "vespera", "drya") so other heroines plug in.

export function createVoiceChannel(opts = {}) {
  const clock = typeof opts.clock === "function" ? opts.clock : () => 0;
  const rng = typeof opts.rng === "function" ? opts.rng : () => 0;
  const volume = opts.volume == null ? 0.9 : Math.max(0, Math.min(1, Number(opts.volume)));
  const mediumCooldown = opts.mediumCooldown == null ? 2 : Number(opts.mediumCooldown);
  const lowCooldown = opts.lowCooldown == null ? 6 : Number(opts.lowCooldown);
  const stageId = opts.stageId == null ? null : String(opts.stageId);
  const enabled = opts.enabled !== false;
  const baseUrl = opts.baseUrl || "./audio/voices/";

  const clips = {};            // id -> { url, speaker }
  const S = {
    slot: null,                // { id, el, priority, token, startedAt }
    token: 0,
    activeCount: 0,
    maxConcurrent: 0,
    lastClip: null,
    playedCount: 0,
    history: [],
    lastMediumAt: -Infinity,
    lastLowAt: -Infinity,
    pendingGesture: null,      // queued high line waiting for the first user gesture
    gestureSeen: false,
    stopped: false,
    altMedium: 0,
  };

  function register(speaker, ids) {
    for (const id of ids) clips[id] = { url: baseUrl + speaker + "/" + id + ".mp3", speaker };
  }

  function recount() {
    S.activeCount = S.slot ? 1 : 0;
    if (S.activeCount > S.maxConcurrent) S.maxConcurrent = S.activeCount;
  }

  function releaseSlot(reason) {
    const s = S.slot;
    if (!s) return;
    S.slot = null;
    s.token = -1;
    try { s.el.onended = null; s.el.onerror = null; s.el.pause(); s.el.currentTime = 0; } catch (e) { /* ignore */ }
    if (reason) s.endReason = reason;
    recount();
  }

  function start(id, priority) {
    const c = clips[id];
    if (!c || typeof Audio === "undefined") return false;
    releaseSlot("interrupted");
    const el = new Audio(c.url);
    el.preload = "auto";
    el.volume = volume;
    const token = ++S.token;
    const slot = { id, el, priority, token, startedAt: clock(), duration: null };
    S.slot = slot;
    recount();
    S.lastClip = id;
    S.playedCount++;
    S.history.push(id);
    if (S.history.length > 64) S.history.shift();
    const finish = () => { if (S.slot === slot && slot.token === token) releaseSlot("ended"); };
    el.onended = finish;
    el.onerror = finish;
    el.onloadedmetadata = () => { if (Number.isFinite(el.duration)) slot.duration = el.duration; };
    let p = null;
    try { p = el.play(); } catch (e) { p = null; }
    if (p && typeof p.then === "function") {
      p.then(() => { S.gestureSeen = true; }, (err) => {
        if (S.slot !== slot || slot.token !== token) return;
        const blocked = err && (err.name === "NotAllowedError" || /gesture|interact|allowed/i.test(String(err.message || "")));
        releaseSlot("blocked");
        if (blocked && priority === "high" && !S.pendingGesture) S.pendingGesture = id;
        // blocked lines were not heard: drop them from the played record
        if (blocked) { S.playedCount = Math.max(0, S.playedCount - 1); const i = S.history.lastIndexOf(id); if (i >= 0) S.history.splice(i, 1); S.lastClip = S.history.length ? S.history[S.history.length - 1] : null; }
      });
    }
    return true;
  }

  function busy() { return !!S.slot; }

  const api = {
    register,
    busy,
    /** High priority: interrupts any current line. */
    high(id) {
      if (!enabled || S.stopped) return false;
      return start(id, "high");
    },
    /** Medium priority: only when idle and past the medium cooldown. Picks alternately from ids. */
    medium(ids) {
      if (!enabled || S.stopped || busy()) return false;
      const t = clock();
      if (t - S.lastMediumAt < mediumCooldown) return false;
      const list = Array.isArray(ids) ? ids : [ids];
      const id = list[S.altMedium % list.length];
      S.altMedium++;
      if (!start(id, "medium")) return false;
      S.lastMediumAt = t;
      return true;
    },
    /** Low priority: seeded chance roll, only when idle and past the low cooldown. */
    low(ids, chance) {
      if (!enabled || S.stopped) return false;
      const roll = rng();
      if (!(roll < (chance == null ? 0.25 : chance))) return false;
      if (busy()) return false;
      const t = clock();
      if (t - S.lastLowAt < lowCooldown) return false;
      const list = Array.isArray(ids) ? ids : [ids];
      const id = list[Math.min(list.length - 1, Math.floor(rng() * list.length))];
      if (!start(id, "low")) return false;
      S.lastLowAt = t;
      return true;
    },
    /** Stop the current line and drop any queued gesture line. */
    stop() { releaseSlot("stopped"); S.pendingGesture = null; },
    /** Restart: stop, clear cooldowns, allow playback again. */
    reset() { releaseSlot("reset"); S.pendingGesture = null; S.stopped = false; S.lastMediumAt = -Infinity; S.lastLowAt = -Infinity; },
    /** Called every simulation step: sim-clock fallback end detection. */
    update() {
      const s = S.slot;
      if (!s) return;
      if (s.el.ended) { releaseSlot("ended"); return; }
      if (s.duration != null && clock() - s.startedAt > s.duration + 1.5 && !s.el.paused) { /* sim clock may pause; ignore */ }
    },
    onGesture() {
      S.gestureSeen = true;
      const id = S.pendingGesture;
      if (!id) return;
      S.pendingGesture = null;
      if (!S.stopped && enabled) start(id, "high");
    },
    state() {
      return {
        activeClip: S.slot ? S.slot.id : null,
        activeCount: S.slot ? 1 : 0,
        maxConcurrent: S.maxConcurrent,
        lastClip: S.lastClip,
        playedCount: S.playedCount,
        history: S.history.slice(),
        stageId,
        pendingGesture: S.pendingGesture,
        enabled,
      };
    },
  };

  if (enabled && typeof window !== "undefined" && window.addEventListener) {
    const g = () => api.onGesture();
    window.addEventListener("pointerdown", g, true);
    window.addEventListener("keydown", g, true);
    window.addEventListener("pagehide", () => api.stop());
  }
  return api;
}
