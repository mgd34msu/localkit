// For what takes time to make, such as a long regular expression, and what most visits never need. Every page loads the
// files that hold it, so it is made on first use: const words = once(() => new RegExp(…)); then words().test(text).
export function once(make) {
  let value;
  return () => value ??= make();
}
