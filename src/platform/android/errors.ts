/** Typed error taxonomy for the isolated Android Capacitor adapter. */
export type AndroidPlatformErrorCode =
  | 'runtime-unavailable'
  | 'plugin-unavailable'
  | 'init-failed'
  | 'storage-preload-failed'
  | 'storage-not-ready'
  | 'invalid-key'
  | 'invalid-value'
  | 'disposed'
  | 'not-ready'
  | 'fullscreen-unsupported';

export class AndroidPlatformError extends Error {
  readonly code: AndroidPlatformErrorCode;

  constructor(code: AndroidPlatformErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'AndroidPlatformError';
    this.code = code;
  }
}

export class AndroidStorageError extends AndroidPlatformError {
  constructor(
    code: Extract<
      AndroidPlatformErrorCode,
      'storage-preload-failed' | 'storage-not-ready' | 'invalid-key' | 'invalid-value'
    >,
    message: string,
    options?: ErrorOptions,
  ) {
    super(code, message, options);
    this.name = 'AndroidStorageError';
  }
}

export class AndroidStoragePreloadError extends AndroidStorageError {
  constructor(message: string, options?: ErrorOptions) {
    super('storage-preload-failed', message, options);
    this.name = 'AndroidStoragePreloadError';
  }
}

export class AndroidFullscreenUnsupportedError extends AndroidPlatformError {
  constructor() {
    super(
      'fullscreen-unsupported',
      'Android WebView fullscreen is controlled by the native host; the Capacitor adapter exposes no fullscreen toggle',
    );
    this.name = 'AndroidFullscreenUnsupportedError';
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Human-readable error text without serializing arbitrary payloads or saved values. */
export function describeAndroidError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  if (typeof error === 'number' || typeof error === 'boolean') return String(error);
  if (isRecord(error) && typeof error.message === 'string') return error.message;
  return 'unknown error';
}
