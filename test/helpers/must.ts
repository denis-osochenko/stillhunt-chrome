/** Narrows away null/undefined in tests; throws (failing the test) instead of a non-null assertion. */
export function must<T>(value: T, what = "value"): NonNullable<T> {
  if (value === null || value === undefined)
    throw new Error(`Expected ${what} to be present, got ${String(value)}`);
  return value;
}
