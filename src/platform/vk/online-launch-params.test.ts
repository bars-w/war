import { describe, expect, it, vi } from 'vitest';
import { VkLaunchParamsError, VkPlatformError, VkRuntimeUnavailableError } from './errors';
import { VkPlatformAdapter } from './index';
import type { VkPlatformOptions } from './index';
import type { VkLogger } from './storage';
import { FakeVkBridge, deferred } from './test-double';

function createLogger(): VkLogger {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

function setup(fake: FakeVkBridge = new FakeVkBridge(), options: Partial<VkPlatformOptions> = {}) {
  const logger = createLogger();
  const adapter = new VkPlatformAdapter({
    bridge: fake.asBridge(),
    logger,
    timeoutMs: 1000,
    ...options,
  });
  return { fake, logger, adapter };
}

function deferredNever(): Promise<void> {
  return new Promise<void>(() => undefined);
}

describe('VK adapter online launch params', () => {
  it('rejects before init with a typed error and sends no VK call', async () => {
    const fake = new FakeVkBridge();
    const { adapter } = setup(fake);
    const failure = await adapter.getOnlineLaunchParams().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(VkPlatformError);
    expect(failure instanceof VkLaunchParamsError).toBe(false);
    expect((failure as Error).message).toMatch(/unavailable until init\(\) completes/);
    expect(fake.calls).toHaveLength(0);
  });

  it('rejects outside an embedded VK runtime and after failed init without a launch-params call', async () => {
    const fake = new FakeVkBridge();
    fake.embedded = false;
    const { adapter, logger } = setup(fake);
    const initFailure = await adapter.init().catch((error: unknown) => error);
    expect(initFailure).toBeInstanceOf(VkRuntimeUnavailableError);
    const failure = await adapter.getOnlineLaunchParams().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(VkPlatformError);
    expect(fake.calls).toHaveLength(0);
    expect(fake.calls.some((call) => call.method === 'VKWebAppGetLaunchParams')).toBe(false);
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('calls VKWebAppGetLaunchParams after init, maps numeric vk_* fields to strings and drops other keys', async () => {
    const fake = new FakeVkBridge();
    fake.launchResponse = {
      vk_user_id: 987654321,
      vk_app_id: 51600000,
      vk_is_app_user: 1,
      vk_ts: 1700000000,
      vk_platform: 'desktop_web',
      vk_language: 'ru',
      vk_ref: '',
      vk_group_id: 555,
      sign: 'signed-launch-value',
      access_token: 'must-be-dropped',
      extra: 'not-signed',
      nested: { ignored: true },
    };
    const { adapter, fake: bridge, logger } = setup(fake);
    await adapter.init();
    const callsBefore = bridge.calls.length;
    const params = await adapter.getOnlineLaunchParams();
    expect(bridge.calls.slice(callsBefore)).toEqual([{ method: 'VKWebAppGetLaunchParams', props: {} }]);
    expect(params).toEqual({
      vk_user_id: '987654321',
      vk_app_id: '51600000',
      vk_is_app_user: '1',
      vk_ts: '1700000000',
      vk_platform: 'desktop_web',
      vk_language: 'ru',
      vk_ref: '',
      vk_group_id: '555',
      sign: 'signed-launch-value',
    });
    expect(Object.keys(params).every((key) => key === 'sign' || key.startsWith('vk_'))).toBe(true);
    expect(Object.values(params).every((value) => typeof value === 'string')).toBe(true);
    expect(params).not.toHaveProperty('access_token');
    expect(params).not.toHaveProperty('extra');
    expect(params).not.toHaveProperty('nested');
    // Successful lookups are silent and never cached.
    const logged = JSON.stringify([
      (logger.info as ReturnType<typeof vi.fn>).mock.calls,
      (logger.warn as ReturnType<typeof vi.fn>).mock.calls,
      (logger.error as ReturnType<typeof vi.fn>).mock.calls,
    ]);
    expect(logged).not.toContain('signed-launch-value');
    expect(logged).not.toContain('987654321');
    const second = await adapter.getOnlineLaunchParams();
    expect(second).not.toBe(params);
    expect(bridge.calls.filter((call) => call.method === 'VKWebAppGetLaunchParams')).toHaveLength(2);
  });

  it('rejects a response without sign or without signed vk_ parameters with a typed error', async () => {
    const fake = new FakeVkBridge();
    const { adapter, logger } = setup(fake);
    await adapter.init();
    fake.launchResponse = { vk_user_id: 987654321, vk_ts: 1700000000 };
    let failure = await adapter.getOnlineLaunchParams().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(VkLaunchParamsError);
    expect((failure as Error).name).toBe('VkLaunchParamsError');
    expect((failure as Error).message).toMatch(/without sign/);
    expect((failure as Error).message).not.toContain('987654321');

    fake.launchResponse = { sign: 'signed-launch-value', other: 'x' };
    failure = await adapter.getOnlineLaunchParams().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(VkLaunchParamsError);
    expect((failure as Error).message).toMatch(/without vk_ parameters/);
    expect((failure as Error).message).not.toContain('signed-launch-value');

    fake.launchResponse = { sign: '', vk_user_id: 1 };
    failure = await adapter.getOnlineLaunchParams().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(VkLaunchParamsError);
    expect((failure as Error).message).toMatch(/invalid sign/);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('rejects malformed, oversized and wrongly typed responses without echoing values', async () => {
    const fake = new FakeVkBridge();
    const { adapter } = setup(fake);
    await adapter.init();
    const oversized: Record<string, unknown> = { sign: 'signed-launch-value' };
    for (let index = 0; index < 64; index += 1) oversized[`vk_extra_${index}`] = 1;
    const tooLong: Record<string, unknown> = {
      sign: 'signed-launch-value',
      vk_ref: 'a'.repeat(4096),
      vk_other: 'b'.repeat(4096),
    };
    const cases: Array<{ readonly response: unknown; readonly pattern: RegExp }> = [
      { response: null, pattern: /invalid response/ },
      { response: ['sign', 'vk_user_id'], pattern: /invalid response/ },
      { response: 'sign=raw', pattern: /invalid response/ },
      { response: { sign: 123, vk_user_id: 1 }, pattern: /unsupported launch parameter value/ },
      { response: { sign: 'signed', vk_user_id: { value: 1 } }, pattern: /unsupported/ },
      { response: { sign: 'signed', vk_user_id: Number.NaN }, pattern: /unsupported/ },
      { response: { sign: 'signed', vk_ts: 1.5 }, pattern: /unsupported/ },
      { response: { sign: 'signed', vk_user_id: '1\n2' }, pattern: /invalid launch parameter/ },
      { response: { sign: 'signed', 'vk_bad-key': '1' }, pattern: /invalid launch parameter/ },
      { response: { sign: 'signed\nleak', vk_user_id: '1' }, pattern: /invalid sign/ },
      { response: oversized, pattern: /too many launch parameters/ },
      { response: tooLong, pattern: /oversized launch parameters/ },
    ];
    for (const testCase of cases) {
      fake.launchResponse = testCase.response;
      const failure = await adapter.getOnlineLaunchParams().catch((error: unknown) => error);
      expect(failure, String(testCase.pattern)).toBeInstanceOf(VkLaunchParamsError);
      expect((failure as Error).message).toMatch(testCase.pattern);
      expect((failure as Error).message).not.toContain('s3cr3t-value');
      expect((failure as Error).message).not.toContain('signed\nleak');
      expect((failure as Error).message).not.toContain('raw');
    }
  });

  it('wraps bridge rejection safely and times out a silent VK host with typed errors', async () => {
    const fake = new FakeVkBridge();
    const { adapter, logger } = setup(fake, { timeoutMs: 25 });
    await adapter.init();
    fake.launchError = {
      error_type: 'client_error',
      error_data: {
        error_code: 6,
        error_reason: 'Unsupported platform',
        error_description: 'sign=secret-must-not-leak',
      },
      request_id: '42_abc',
    };
    let failure = await adapter.getOnlineLaunchParams().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(VkLaunchParamsError);
    expect((failure as Error).message).toBe('VKWebAppGetLaunchParams failed: client_error (6)');
    expect((failure as Error).message).not.toContain('secret-must-not-leak');
    expect((failure as Error).message).not.toContain('Unsupported platform');

    fake.launchError = new Error('sign=secret-error-message');
    failure = await adapter.getOnlineLaunchParams().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(VkLaunchParamsError);
    expect((failure as Error).message).not.toContain('secret-error-message');
    expect(logger.error).not.toHaveBeenCalled();

    fake.launchError = null;
    fake.launchGate = deferredNever();
    failure = await adapter.getOnlineLaunchParams().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(VkLaunchParamsError);
    expect((failure as Error).message).toMatch(/timed out after 25 ms/);
    expect((failure as Error).message).toMatch(/registered VK Games/);
  });

  it('rejects after dispose, releases references and aborts an in-flight lookup when VK finally answers', async () => {
    const fake = new FakeVkBridge();
    const { adapter } = setup(fake);
    await adapter.init();
    const gate = deferred<void>();
    fake.launchGate = gate.promise;
    const pending = adapter.getOnlineLaunchParams();
    adapter.dispose();
    adapter.dispose();
    expect(adapter.status.phase).toBe('failed');
    gate.resolve();

    const failure = await pending.catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(VkPlatformError);
    expect((failure as Error).message).toMatch(/disposed/);
    expect(fake.calls.filter((call) => call.method === 'VKWebAppGetLaunchParams')).toHaveLength(1);

    const afterDispose = await adapter.getOnlineLaunchParams().catch((error: unknown) => error);
    expect(afterDispose).toBeInstanceOf(VkPlatformError);
    expect((afterDispose as Error).message).toMatch(/disposed/);
    const initFailure = await adapter.init().catch((error: unknown) => error);
    expect(initFailure).toBeInstanceOf(VkPlatformError);
    expect((initFailure as Error).message).toMatch(/disposed/);
    expect(() => adapter.storage).toThrow(VkPlatformError);
    expect(fake.calls.filter((call) => call.method === 'VKWebAppGetLaunchParams')).toHaveLength(1);
    expect(fake.calls.filter((call) => call.method === 'VKWebAppInit')).toHaveLength(1);
  });
});
