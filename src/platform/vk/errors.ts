/** Typed failures surfaced by the VK platform adapter and its storage facade. */
export class VkPlatformError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'VkPlatformError';
  }
}

/** No usable VK Bridge runtime: missing API or the page is not embedded in VK. */
export class VkRuntimeUnavailableError extends VkPlatformError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'VkRuntimeUnavailableError';
  }
}

/** VKWebAppInit was rejected, timed out or not acknowledged with `{ result: true }`. */
export class VkBridgeInitError extends VkPlatformError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'VkBridgeInitError';
  }
}

/** VKWebAppGetLaunchParams failed, timed out, was rejected or returned invalid data. */
export class VkLaunchParamsError extends VkPlatformError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'VkLaunchParamsError';
  }
}

export class VkStorageError extends VkPlatformError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'VkStorageError';
  }
}

/** VKWebAppStorageGet failed, timed out or returned a malformed protocol response. */
export class VkStoragePreloadError extends VkStorageError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'VkStoragePreloadError';
  }
}

/** A stored VK envelope/manifest/chunk is malformed, missing or fails integrity checks. */
export class VkStorageFormatError extends VkStorageError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'VkStorageFormatError';
  }
}

/** A write would exceed the adapter's VK Storage variable budget. */
export class VkStorageQuotaError extends VkStorageError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'VkStorageQuotaError';
  }
}

/** VKWebAppStorageSet was rejected, timed out or did not return `{ result: true }`. */
export class VkStorageWriteError extends VkStorageError {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'VkStorageWriteError';
  }
}

export class VkFullscreenUnsupportedError extends VkPlatformError {
  constructor() {
    super(
      'VK Bridge 3.1.0 exposes no documented fullscreen API for games; fullscreen is controlled by the VK host',
    );
    this.name = 'VkFullscreenUnsupportedError';
  }
}
