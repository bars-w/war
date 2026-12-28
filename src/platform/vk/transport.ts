import type { VKBridge } from '@vkontakte/vk-bridge';
import type { VkPlatformError } from './errors';

/**
 * Structural slice of the official VKBridge instance used by this adapter.
 * `default` from `@vkontakte/vk-bridge@3.1.0` satisfies it at compile time.
 */
export type VkBridgeLike = Pick<VKBridge, 'send' | 'subscribe' | 'unsubscribe' | 'isEmbedded'>;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function safeText(value: string): string {
  const printable = Array.from(value, (character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127 ? ' ' : character;
  }).join('');
  return printable.trim().slice(0, 300);
}

/**
 * Produces a short, human-readable description without dumping arbitrary
 * rejection objects (which may carry request params or credentials).
 */
export function describeVkError(error: unknown): string {
  if (error instanceof Error) return safeText(error.message) || 'unknown error';
  if (typeof error === 'string') return safeText(error) || 'unknown error';
  if (typeof error === 'number' || typeof error === 'boolean') return String(error);
  if (isRecord(error) && typeof error.error_type === 'string') {
    const type = safeText(error.error_type) || 'vk_error';
    const data = isRecord(error.error_data) ? error.error_data : null;
    const code =
      data && typeof data.error_code === 'number' && Number.isFinite(data.error_code)
        ? ` (${data.error_code})`
        : '';
    const detailCandidates = data ? [data.error_reason, data.error_msg, data.error_description] : [];
    const detail = detailCandidates.find(
      (candidate): candidate is string => typeof candidate === 'string' && candidate.trim().length > 0,
    );
    return detail ? `${type}${code}: ${safeText(detail)}` : `${type}${code}`;
  }
  return 'unknown error';
}

/**
 * VK Bridge can leave a request pending forever when the page is opened
 * outside VK or the host stops answering. Every call is therefore bounded.
 */
export function withVkTimeout<T>(
  operation: () => Promise<T>,
  timeoutMs: number,
  onTimeout: () => VkPlatformError,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(onTimeout());
    }, timeoutMs);
    const succeed = (value: T): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const fail = (reason: unknown): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      // VK Bridge rejects with its structured error object, not an Error.
      // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
      reject(reason);
    };
    let pending: Promise<T>;
    try {
      pending = operation();
    } catch (error: unknown) {
      fail(error);
      return;
    }
    Promise.resolve(pending).then(succeed, fail);
  });
}
