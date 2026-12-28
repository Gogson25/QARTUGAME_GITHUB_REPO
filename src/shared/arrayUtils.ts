/**
 * Safe array appending utilities that never spread huge arrays onto the JS call stack.
 * Using `target.push(...source)` overflows V8's call stack above ~65k–125k items
 * with `RangeError: Maximum call stack size exceeded`.
 */

export function appendAll<T>(target: T[], source: readonly T[] | Iterable<T>): T[] {
  if (Array.isArray(source)) {
    const len = source.length;
    if (len === 0) return target;
    for (let i = 0; i < len; i += 1) {
      target.push(source[i]);
    }
    return target;
  }
  for (const item of source) {
    target.push(item);
  }
  return target;
}

export function concatAll<T>(...arrays: ReadonlyArray<readonly T[]>): T[] {
  let total = 0;
  for (let i = 0; i < arrays.length; i += 1) {
    total += arrays[i].length;
  }
  const out: T[] = new Array(total);
  let cursor = 0;
  for (let i = 0; i < arrays.length; i += 1) {
    const arr = arrays[i];
    for (let j = 0; j < arr.length; j += 1) {
      out[cursor] = arr[j];
      cursor += 1;
    }
  }
  return out;
}

export function maxNumeric(values: readonly number[], fallback = 0): number {
  if (values.length === 0) return fallback;
  let max = values[0];
  for (let i = 1; i < values.length; i += 1) {
    if (values[i] > max) max = values[i];
  }
  return max;
}
