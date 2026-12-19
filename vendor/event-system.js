/**
 * Event System v1 — generic drop-in brick that lets parts talk to each
 * other ("player died") without being tangled together.
 * Factory: createEvents(opts?). UMD global: EventSystem.
 *
 * Bus rules (Gametools' proposal, not Splaze's choice):
 *   - emit snapshots the listener list for that exact event name.
 *     stop() during the emit still lets that snapshot run.
 *     A listener added during the emit does not run for that emit.
 *     Nested emit takes its own snapshot.
 *   - Nested emit is synchronous (runs immediately, then the outer
 *     snapshot continues). Default maxDepth is 32. A deeper emit is
 *     skipped, recorded on events.errors(), and does not throw.
 *   - A throwing listener is recorded and does not block the rest.
 *     emit itself does not throw. Bad on/emit arguments throw TypeError.
 *   - Each on() is its own subscription. The returned stop() removes
 *     only that subscription. A second call is a no-op and does not
 *     remove anyone else. The same function registered twice is two
 *     subscriptions; one stop leaves the other.
 *   - Names are exact strings. "player-died" is not "player".
 *     Two createEvents() buses do not share listeners.
 *   - The same payload reference is passed to every listener of that
 *     emit. Mutation is visible to later listeners. The bus does not
 *     clone or freeze. emit(name) with no second arg delivers undefined.
 *   - emit with no listeners returns 0 and does not throw.
 *   - Optional opts: { maxDepth }.
 */
export const VERSION = "0.1.0-proposed";
export const NAME = "EventSystem";
export const DEFAULTS = Object.freeze({ maxDepth: 32 });

export function createEvents(opts) {
  const options = opts && typeof opts === "object" ? opts : {};
  const maxDepth = Number.isInteger(options.maxDepth) && options.maxDepth > 0
    ? options.maxDepth
    : DEFAULTS.maxDepth;

  const listeners = new Map();
  const errors = [];
  let depth = 0;

  function record(op, name, err) {
    errors.push({
      op,
      name: name == null ? null : String(name),
      message: err && err.message ? String(err.message) : String(err)
    });
  }

  function on(name, fn) {
    if (typeof name !== "string") throw new TypeError("event name must be a string");
    if (typeof fn !== "function") throw new TypeError("listener must be a function");
    let list = listeners.get(name);
    if (!list) {
      list = [];
      listeners.set(name, list);
    }
    const sub = { fn, stopped: false };
    list.push(sub);
    function stop() {
      // FIX:DOUBLE_STOP
      if (sub.stopped) return;
      sub.stopped = true;
      const cur = listeners.get(name);
      if (!cur) return;
      const i = cur.indexOf(sub);
      // FIX:DUP_ON
      if (i >= 0) cur.splice(i, 1);
      if (cur.length === 0) listeners.delete(name);
      // FIX:DUP_ON_END
      // FIX:DOUBLE_STOP_END
    }
    return stop;
  }

  function emit(name, info) {
    if (typeof name !== "string") throw new TypeError("event name must be a string");
    // FIX:GUARD
    if (depth >= maxDepth) {
      record("emit", name, new Error("max emit depth exceeded"));
      return 0;
    }
    // FIX:GUARD_END
    // FIX:NAME_ISOLATE
    const list = listeners.get(name);
    // FIX:NAME_ISOLATE_END
    // FIX:EMPTY
    if (!list || list.length === 0) return 0;
    // FIX:EMPTY_END
    // FIX:SNAPSHOT
    const snap = list.slice();
    // FIX:SNAPSHOT_END
    // FIX:REENTER
    depth += 1;
    let n = 0;
    try {
      for (const sub of snap) {
        n += 1;
        try {
          // FIX:PAYLOAD
          sub.fn(info);
          // FIX:PAYLOAD_END
        } catch (err) {
          // FIX:THROW
          record("listener", name, err);
          // FIX:THROW_END
        }
      }
    } finally {
      depth -= 1;
    }
    return n;
    // FIX:REENTER_END
  }

  function count(name) {
    if (arguments.length === 0) {
      let n = 0;
      for (const list of listeners.values()) n += list.length;
      return n;
    }
    if (typeof name !== "string") throw new TypeError("event name must be a string");
    const list = listeners.get(name);
    return list ? list.length : 0;
  }

  return {
    on,
    emit,
    count,
    errors() {
      return errors.map((e) => ({ op: e.op, name: e.name, message: e.message }));
    }
  };
}

export default { createEvents, VERSION, NAME, DEFAULTS };
