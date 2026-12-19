/** A copy of reactive state whose properties can be read but not assigned; reads stay live. */
export function readonlyView<T extends object>(o: T): Readonly<T> {
  const d: PropertyDescriptorMap = {};
  for (const k of Object.keys(o)) {
    d[k] = { enumerable: true, get: () => o[k as keyof T] };
  }
  return Object.defineProperties({}, d) as Readonly<T>;
}
