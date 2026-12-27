import { PlatformInitError, type PlatformAdapter, type PlatformInitOptions } from './contracts/platform';

/** Bounded, abortable initialization shared by adapters. Timer is always cleared. */
export async function initializePlatform(
  adapter: PlatformAdapter,
  options: PlatformInitOptions = {},
): Promise<void> {
  const timeoutMs = options.timeoutMs ?? 8000;
  if (options.signal?.aborted) throw new PlatformInitError('aborted', 'Platform initialization aborted');
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    await Promise.race([
      adapter.init(options),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(
            new PlatformInitError(
              'timeout',
              `Platform "${adapter.id}" did not initialize in ${timeoutMs} ms`,
            ),
          );
        }, timeoutMs);
        onAbort = () => {
          reject(new PlatformInitError('aborted', 'Platform initialization aborted'));
        };
        options.signal?.addEventListener('abort', onAbort, { once: true });
      }),
    ]);
  } catch (error: unknown) {
    if (error instanceof PlatformInitError) throw error;
    throw new PlatformInitError('failed', `Platform "${adapter.id}" failed to initialize`, { cause: error });
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    if (onAbort) options.signal?.removeEventListener('abort', onAbort);
  }
}
