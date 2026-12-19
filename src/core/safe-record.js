export function isPlainRecord(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Copies a plain record using own data descriptors only.
 * Accessor properties, symbols and non-enumerable own properties are rejected
 * without invoking getters.
 */
export function snapshotPlainRecord(value, label = "value") {
  if (!isPlainRecord(value)) {
    throw new TypeError(label + " must be a plain object");
  }

  const snapshot = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string") {
      throw new TypeError(label + " must not contain symbol properties");
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, "value")) {
      throw new TypeError(label + "." + key + " must be an enumerable data property");
    }
    snapshot[key] = descriptor.value;
  }
  return snapshot;
}

export function snapshotArray(value, label = "value") {
  if (!Array.isArray(value)) {
    throw new TypeError(label + " must be an array");
  }

  const lengthDescriptor = Object.getOwnPropertyDescriptor(value, "length");
  const length = lengthDescriptor?.value;
  if (!Number.isSafeInteger(length) || length < 0 || length > 100_000) {
    throw new TypeError(label + " has an invalid or excessive length");
  }

  const snapshot = [];
  for (let index = 0; index < length; index += 1) {
    const key = String(index);
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, "value")) {
      throw new TypeError(label + "[" + index + "] must be an enumerable data property");
    }
    snapshot.push(descriptor.value);
  }

  for (const key of Reflect.ownKeys(value)) {
    if (key === "length") continue;
    if (typeof key !== "string" || !/^(0|[1-9]\d*)$/.test(key) || Number(key) >= length) {
      throw new TypeError(label + " must not contain extra properties");
    }
  }
  return snapshot;
}


const DEFAULT_IMMUTABLE_SNAPSHOT_LIMITS = Object.freeze({
  maxDepth: 64,
  maxNodes: 250_000
});

function freezeSnapshot(value, visited = new WeakSet()) {
  if (value === null || typeof value !== "object" || visited.has(value)) return value;
  visited.add(value);
  for (const key of Object.keys(value)) freezeSnapshot(value[key], visited);
  return Object.freeze(value);
}

/**
 * Copies JSON-like data without invoking accessors and deeply freezes the copy.
 * Shared references are preserved, while cycles and unsupported object types
 * are rejected so rule inputs and diagnostic evidence remain deterministic.
 */
export function snapshotImmutableValue(value, label = "value", options = {}) {
  const maxDepth = options.maxDepth ?? DEFAULT_IMMUTABLE_SNAPSHOT_LIMITS.maxDepth;
  const maxNodes = options.maxNodes ?? DEFAULT_IMMUTABLE_SNAPSHOT_LIMITS.maxNodes;
  if (!Number.isSafeInteger(maxDepth) || maxDepth < 1 || maxDepth > 128) {
    throw new TypeError("maxDepth must be an integer between 1 and 128");
  }
  if (!Number.isSafeInteger(maxNodes) || maxNodes < 1 || maxNodes > 1_000_000) {
    throw new TypeError("maxNodes must be an integer between 1 and 1000000");
  }

  const copies = new WeakMap();
  const active = new WeakSet();
  let visitedNodes = 0;

  function visit(current, path, depth) {
    visitedNodes += 1;
    if (visitedNodes > maxNodes) {
      throw new TypeError(label + " exceeds the immutable snapshot node limit");
    }
    const kind = typeof current;
    if (current === null || kind === "string" || kind === "number" ||
        kind === "boolean" || kind === "undefined") return current;
    if (kind !== "object") {
      throw new TypeError(path + " contains an unsupported " + kind + " value");
    }
    if (depth > maxDepth) {
      throw new TypeError(path + " exceeds the immutable snapshot depth limit");
    }
    if (active.has(current)) {
      throw new TypeError(path + " contains a circular reference");
    }
    if (copies.has(current)) return copies.get(current);

    if (Array.isArray(current)) {
      const lengthDescriptor = Object.getOwnPropertyDescriptor(current, "length");
      const length = lengthDescriptor?.value;
      if (!Number.isSafeInteger(length) || length < 0 || length > 100_000) {
        throw new TypeError(path + " has an invalid or excessive length");
      }
      const output = [];
      copies.set(current, output);
      active.add(current);
      for (let index = 0; index < length; index += 1) {
        const key = String(index);
        const descriptor = Object.getOwnPropertyDescriptor(current, key);
        if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, "value")) {
          throw new TypeError(path + "[" + index + "] must be an enumerable data property");
        }
        output.push(visit(descriptor.value, path + "[" + index + "]", depth + 1));
      }
      for (const key of Reflect.ownKeys(current)) {
        if (key === "length") continue;
        if (typeof key !== "string" || !/^(0|[1-9]\d*)$/.test(key) || Number(key) >= length) {
          throw new TypeError(path + " must not contain extra properties");
        }
      }
      active.delete(current);
      return output;
    }

    if (!isPlainRecord(current)) {
      throw new TypeError(path + " must contain only plain objects and arrays");
    }
    const output = Object.getPrototypeOf(current) === null ? Object.create(null) : {};
    copies.set(current, output);
    active.add(current);
    for (const key of Reflect.ownKeys(current)) {
      if (typeof key !== "string") {
        throw new TypeError(path + " must not contain symbol properties");
      }
      const descriptor = Object.getOwnPropertyDescriptor(current, key);
      if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, "value")) {
        throw new TypeError(path + "." + key + " must be an enumerable data property");
      }
      Object.defineProperty(output, key, {
        value: visit(descriptor.value, path + "." + key, depth + 1),
        enumerable: true,
        configurable: true,
        writable: true
      });
    }
    active.delete(current);
    return output;
  }

  return freezeSnapshot(visit(value, label, 0));
}

export function snapshotImmutableRecord(value, label = "value", options = {}) {
  if (!isPlainRecord(value)) {
    throw new TypeError(label + " must be a plain object");
  }
  return snapshotImmutableValue(value, label, options);
}
