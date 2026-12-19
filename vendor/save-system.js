/**
 * Save System v1 — generic drop-in brick that stores progress and settings locally.
 * Factory: createSave(opts?). UMD global: SaveSystem.
 *
 * Storage (Gametools' proposal, not Splaze's choice):
 *   - Values are JSON-cloned.
 *   - One namespaced key per save name (default "splazetown"),
 *     storage key "gt:save:<name>", holding a JSON object of named entries.
 *   - Uses globalThis.localStorage when present and working; otherwise
 *     in-process memory shared by name.
 *   - Optional opts: { name, storage } where storage is any
 *     { getItem, setItem, removeItem } object.
 *   - read of a missing key returns null.
 *   - Storage errors never throw out of write/read; they are recorded
 *     on save.errors().
 *   - save.backend() returns "localStorage" | "memory" | "custom".
 */
export const VERSION = "0.1.0-proposed";
export const NAME = "SaveSystem";
export const DEFAULTS = Object.freeze({ name: "splazetown" });

const PREFIX = "gt:save:";

/** In-process fallback, shared by namespaced key, process-lifetime only. */
const MEMORY = new Map();

const memoryStorage = {
  getItem(k) {
    return MEMORY.has(k) ? MEMORY.get(k) : null;
  },
  setItem(k, v) {
    MEMORY.set(String(k), String(v));
  },
  removeItem(k) {
    MEMORY.delete(k);
  }
};

function cloneJson(value) {
  const text = JSON.stringify(value);
  if (text === undefined) {
    const err = new Error("value is not JSON-serializable");
    err.code = "NOT_JSON";
    throw err;
  }
  return JSON.parse(text);
}

function probeLocalStorage() {
  try {
    const ls = globalThis.localStorage;
    if (
      !ls ||
      typeof ls.getItem !== "function" ||
      typeof ls.setItem !== "function" ||
      typeof ls.removeItem !== "function"
    ) {
      return null;
    }
    const probe = PREFIX + "__probe__";
    ls.setItem(probe, "1");
    const ok = ls.getItem(probe) === "1";
    try { ls.removeItem(probe); } catch (_err) { /* probe cleanup is best-effort */ }
    return ok ? ls : null;
  } catch (_err) {
    return null;
  }
}

function storageKey(name) {
  return PREFIX + name;
}

function asBag(obj) {
  const bag = Object.create(null);
  if (obj && typeof obj === "object" && !Array.isArray(obj)) {
    for (const k of Object.keys(obj)) bag[k] = obj[k];
  }
  return bag;
}

export function createSave(opts) {
  const options = opts && typeof opts === "object" ? opts : {};
  const name = typeof options.name === "string" && options.name.length > 0
    ? options.name
    : DEFAULTS.name;

  let backend;
  let storage;
  // FIX:USE_STORAGE
  if (
    options.storage &&
    typeof options.storage.getItem === "function" &&
    typeof options.storage.setItem === "function"
  ) {
    storage = options.storage;
    backend = "custom";
  } else {
    const ls = probeLocalStorage();
    if (ls) {
      storage = ls;
      backend = "localStorage";
    } else {
      storage = memoryStorage;
      backend = "memory";
    }
  }
  // FIX:USE_STORAGE_END

  // FIX:NAME_KEY
  const key = storageKey(name);
  const errors = [];
  let cached = null;
  let lastRaw = undefined;

  function record(op, entryKey, err) {
    errors.push({
      op,
      key: entryKey == null ? null : String(entryKey),
      message: err && err.message ? String(err.message) : String(err)
    });
  }

  function invalidate() {
    cached = null;
    lastRaw = undefined;
  }

  function loadBag() {
    let raw;
    // FIX:THROW_GET
    try {
      raw = storage.getItem(key);
    } catch (err) {
      record("read", null, err);
      invalidate();
      return { ok: false, bag: null, missing: false, threw: true };
    }
    // FIX:THROW_GET_END
    if (raw == null || raw === "") {
      if (cached && (lastRaw == null || lastRaw === "")) {
        return { ok: true, bag: cached, missing: true, threw: false };
      }
      cached = asBag(null);
      lastRaw = raw == null ? null : "";
      return { ok: true, bag: cached, missing: true, threw: false };
    }
    if (typeof raw !== "string") {
      record("parse", null, new Error("stored value is not a string"));
      invalidate();
      return { ok: false, bag: null, missing: false, threw: false };
    }
    if (cached && raw === lastRaw) {
      return { ok: true, bag: cached, missing: false, threw: false };
    }
    // FIX:CORRUPT_GUARD
    try {
      const bag = JSON.parse(raw);
      if (bag == null || typeof bag !== "object" || Array.isArray(bag)) {
        record("parse", null, new Error("stored JSON is not an object"));
        invalidate();
        return { ok: false, bag: null, missing: false, threw: false };
      }
      cached = asBag(bag);
      lastRaw = raw;
      return { ok: true, bag: cached, missing: false, threw: false };
    } catch (err) {
      record("parse", null, err);
      invalidate();
      return { ok: false, bag: null, missing: false, threw: false };
    }
    // FIX:CORRUPT_GUARD_END
  }

  function persist(bag) {
    // FIX:THROW_SET
    try {
      const text = JSON.stringify(bag);
      storage.setItem(key, text);
      cached = bag;
      lastRaw = text;
      return true;
    } catch (err) {
      record("write", null, err);
      return false;
    }
    // FIX:THROW_SET_END
  }

  const save = {
    write(entryKey, value) {
      const k = entryKey == null ? "" : String(entryKey);
      let stored;
      try {
        // FIX:CLONE_WRITE
        stored = cloneJson(value);
      } catch (err) {
        record("write", k, err);
        return false;
      }
      const loaded = loadBag();
      if (!loaded.ok) return false;
      const bag = asBag(loaded.bag);
      // FIX:KEY_ISOLATE
      bag[k] = stored;
      return persist(bag);
    },
    read(entryKey) {
      const k = entryKey == null ? "" : String(entryKey);
      const loaded = loadBag();
      if (!loaded.ok) return null;
      // FIX:MISSING_NULL
      if (!Object.prototype.hasOwnProperty.call(loaded.bag, k)) return null;
      try {
        // FIX:CLONE_READ
        return cloneJson(loaded.bag[k]);
      } catch (err) {
        record("read", k, err);
        return null;
      }
    },
    backend() {
      return backend;
    },
    name() {
      return name;
    },
    errors() {
      return errors.map((e) => ({ op: e.op, key: e.key, message: e.message }));
    }
  };
  return save;
}

export default { createSave, VERSION, NAME, DEFAULTS };
