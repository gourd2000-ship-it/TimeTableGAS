declare const google: { script: { run: { withSuccessHandler: (handler: (value: any) => void) => { withFailureHandler: (handler: (error: any) => void) => unknown } } } };
export function latestOnly<T>() {
  let sequence = 0;
  return async (request: () => Promise<T>): Promise<T | undefined> => {
    const current = ++sequence;
    try { const value = await request(); return current === sequence ? value : undefined; }
    catch (error) { if (current === sequence) throw error; return undefined; }
  };
}
export function callServer<T>(name: string, ...args: unknown[]): Promise<T> {
  return new Promise((resolve, reject) => {
    const runner = google.script.run.withSuccessHandler(resolve).withFailureHandler(reject) as unknown as Record<string, (...args: unknown[]) => void>;
    runner[name](...args);
  });
}
