/**
 * A gate that lets one job run at a time. A start requested while a job is
 * still running is ignored and resolves to undefined. Used for exports: the
 * button that started one keeps keyboard focus, so Space or Enter would
 * otherwise start a second export on the same renderer.
 */
export function createGate(): <T>(job: () => Promise<T>) => Promise<T | undefined> {
  let busy = false;
  return async (job) => {
    if (busy) return undefined;
    busy = true;
    try {
      return await job();
    } finally {
      busy = false;
    }
  };
}
