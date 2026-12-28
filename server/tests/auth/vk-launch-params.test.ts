import { createHmac } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { verifyVkLaunchParams, type VkLaunchVerificationResult } from '../../src/auth/vk-launch-params';

/**
 * Official VK example vector from
 * https://dev.vk.ru/ru/development/launch/launch-params-sign and
 * https://github.com/VKCOM/vk-apps-launch-params (examples/typescript.ts).
 * The "protected key" below is the public documentation example, not a real secret.
 */
const OFFICIAL_QUERY =
  'vk_user_id=494075&vk_app_id=6736218&vk_is_app_user=1&vk_are_notifications_enabled=1&vk_language=ru&vk_access_token_settings=&vk_platform=android&sign=htQFduJpLxz7ribXRZpDFUH-XEUhC9rBPTJkjUFEkRA';
const OFFICIAL_SECRET = 'wvl68m4dR1UpLrVRli';

/**
 * Independently computed with Node crypto from the canonical string documented in
 * the test (sorted vk_* keys, percent-encoded values, HMAC-SHA256, base64url, no padding).
 * secret: test-vk-secret-not-real
 * canonical:
 * vk_access_token_settings=friends%2Cstories&vk_app_id=6736218&vk_language=ru&vk_platform=mobile_android&vk_ref=catalog_recommendation&vk_test_encoded=a%20b%2Cc%2B%D0%BF%D1%80%D0%B8%D0%B2%D0%B5%D1%82&vk_ts=1700000000&vk_user_id=494075
 */
const VECTOR_SECRET = 'test-vk-secret-not-real';
const VECTOR_SIGNATURE = 'rOWJbu-fKygHDK6y3-S08ObxOaWIW4EzDHWp8ghD2Nc';
const VECTOR_PARAMS: Readonly<Record<string, string>> = {
  vk_access_token_settings: 'friends,stories',
  vk_app_id: '6736218',
  vk_language: 'ru',
  vk_platform: 'mobile_android',
  vk_ref: 'catalog_recommendation',
  vk_test_encoded: 'a b,c+привет',
  vk_ts: '1700000000',
  vk_user_id: '494075',
};
const VECTOR_QUERY =
  'vk_user_id=494075&vk_ref=catalog_recommendation&vk_app_id=6736218&vk_test_encoded=a%20b%2Cc%2B%D0%BF%D1%80%D0%B8%D0%B2%D0%B5%D1%82&vk_ts=1700000000&vk_platform=mobile_android&vk_access_token_settings=friends%2Cstories&vk_language=ru&sign=' +
  VECTOR_SIGNATURE;

function independentSignature(params: Readonly<Record<string, string>>, secret: string): string {
  const canonical = Object.keys(params)
    .filter((key) => key.startsWith('vk_'))
    .sort()
    .map((key) => `${key}=${encodeURIComponent(params[key] ?? '')}`)
    .join('&');
  return createHmac('sha256', secret).update(canonical, 'utf8').digest('base64url');
}

function signedQuery(
  params: Readonly<Record<string, string>>,
  secret = VECTOR_SECRET,
  signature = independentSignature(params, secret),
): string {
  const parts = Object.entries(params).map(
    ([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`,
  );
  return `${parts.join('&')}&sign=${signature}`;
}

function rejection(result: VkLaunchVerificationResult): { reason: string; message: string } {
  if (result.ok) throw new Error('expected verification to fail');
  return { reason: result.reason, message: result.message };
}

describe('verifyVkLaunchParams: official and independent vectors', () => {
  it('accepts the official VK sample query and returns only trusted decoded fields', () => {
    const result = verifyVkLaunchParams(OFFICIAL_QUERY, OFFICIAL_SECRET);

    expect(result).toEqual({
      ok: true,
      launch: {
        vk_user_id: 494075,
        vk_app_id: 6736218,
        vk_ts: null,
        vk_platform: 'android',
        vk_language: 'ru',
        params: {
          vk_access_token_settings: '',
          vk_app_id: '6736218',
          vk_are_notifications_enabled: '1',
          vk_is_app_user: '1',
          vk_language: 'ru',
          vk_platform: 'android',
          vk_user_id: '494075',
        },
      },
    });
    if (!result.ok) throw new Error('expected valid launch params');
    expect(result.launch.params).not.toHaveProperty('sign');
  });

  it('accepts the official sample with a leading question mark and as a parsed object', () => {
    const withQuestion = verifyVkLaunchParams(`?${OFFICIAL_QUERY}`, OFFICIAL_SECRET);
    const asObject = verifyVkLaunchParams(
      {
        vk_user_id: '494075',
        vk_app_id: '6736218',
        vk_is_app_user: '1',
        vk_are_notifications_enabled: '1',
        vk_language: 'ru',
        vk_access_token_settings: '',
        vk_platform: 'android',
        sign: 'htQFduJpLxz7ribXRZpDFUH-XEUhC9rBPTJkjUFEkRA',
      },
      OFFICIAL_SECRET,
    );

    expect(withQuestion.ok).toBe(true);
    expect(asObject.ok).toBe(true);
    if (!withQuestion.ok || !asObject.ok) throw new Error('expected valid launch params');
    expect(withQuestion.launch).toEqual(asObject.launch);
  });

  it('rejects the stale PHP/Java sign printed on the docs page (official repo uses htQF...)', () => {
    const stale = OFFICIAL_QUERY.replace(
      'htQFduJpLxz7ribXRZpDFUH-XEUhC9rBPTJkjUFEkRA',
      'exTIBPYTrAKDTHLLm2AwJkmcVcvFCzQUNyoa6wAjvW6k',
    );
    const result = verifyVkLaunchParams(stale, OFFICIAL_SECRET);

    expect(rejection(result)).toMatchObject({ reason: 'invalid_signature' });
  });

  it('verifies the independently computed vector with comma, space, plus and Cyrillic values', () => {
    const rawResult = verifyVkLaunchParams(VECTOR_QUERY, VECTOR_SECRET);
    const objectResult = verifyVkLaunchParams({ ...VECTOR_PARAMS, sign: VECTOR_SIGNATURE }, VECTOR_SECRET);

    for (const result of [rawResult, objectResult]) {
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error('expected encoded vector to verify');
      expect(result.launch).toMatchObject({
        vk_user_id: 494075,
        vk_app_id: 6736218,
        vk_ts: 1700000000,
        vk_platform: 'mobile_android',
        vk_language: 'ru',
      });
      expect(result.launch.params.vk_test_encoded).toBe('a b,c+привет');
      expect(result.launch.params.vk_access_token_settings).toBe('friends,stories');
    }
  });

  it('re-encodes decoded values canonically (lowercase hex, literal plus, decoded object)', () => {
    const lowerHex = VECTOR_QUERY.replace('%2C', '%2c').replace('%D0', '%d0');
    const rawPlus = VECTOR_QUERY.replace('%2B', '+');

    expect(verifyVkLaunchParams(lowerHex, VECTOR_SECRET).ok).toBe(true);
    expect(verifyVkLaunchParams(rawPlus, VECTOR_SECRET).ok).toBe(true);
  });

  it('ignores unsigned query parameters but includes every vk_* parameter in the HMAC', () => {
    const withExtras = `?foo=bar&${OFFICIAL_QUERY}&hash=section&param1=123`;
    const result = verifyVkLaunchParams(withExtras, OFFICIAL_SECRET);
    expect(result.ok).toBe(true);

    const withUnsignedVk = verifyVkLaunchParams(
      signedQuery({ ...VECTOR_PARAMS, vk_is_favorite: '1' }, VECTOR_SECRET),
      VECTOR_SECRET,
    );
    expect(withUnsignedVk.ok).toBe(true);
    if (!withUnsignedVk.ok) throw new Error('expected vk_ extra param to be signed and valid');
    expect(withUnsignedVk.launch.params.vk_is_favorite).toBe('1');

    const unsignedVkAddedAfterSigning = `${VECTOR_QUERY}&vk_is_favorite=1`;
    expect(rejection(verifyVkLaunchParams(unsignedVkAddedAfterSigning, VECTOR_SECRET))).toMatchObject({
      reason: 'invalid_signature',
    });
  });
});

describe('verifyVkLaunchParams: tampering and signature format', () => {
  it('rejects a tampered signed value, a removed parameter and an added vk_ parameter', () => {
    const changedUser = VECTOR_QUERY.replace('vk_user_id=494075', 'vk_user_id=494076');
    const removed = VECTOR_QUERY.replace('&vk_language=ru', '');
    const appendedVk = `${VECTOR_QUERY}&vk_group_id=1`;

    for (const query of [changedUser, removed, appendedVk]) {
      expect(rejection(verifyVkLaunchParams(query, VECTOR_SECRET))).toMatchObject({
        reason: 'invalid_signature',
      });
    }
  });

  it('rejects the right query with a wrong secret', () => {
    expect(rejection(verifyVkLaunchParams(OFFICIAL_QUERY, 'not-the-official-secret'))).toMatchObject({
      reason: 'invalid_signature',
    });
  });

  it('rejects base64 padding, standard-base64 characters and wrong signature lengths', () => {
    const padded = VECTOR_QUERY.replace(VECTOR_SIGNATURE, `${VECTOR_SIGNATURE}=`);
    const standardAlphabet = VECTOR_QUERY.replace(VECTOR_SIGNATURE, VECTOR_SIGNATURE.replace('-', '+'));
    const truncated = VECTOR_QUERY.replace(VECTOR_SIGNATURE, VECTOR_SIGNATURE.slice(0, 42));
    const extra = VECTOR_QUERY.replace(VECTOR_SIGNATURE, `${VECTOR_SIGNATURE}A`);

    for (const query of [padded, standardAlphabet, truncated, extra]) {
      expect(rejection(verifyVkLaunchParams(query, VECTOR_SECRET))).toMatchObject({
        reason: 'invalid_signature',
      });
    }
  });

  it('rejects non-canonical trailing bits that decode to the same bytes', () => {
    // The final base64url character of a 32-byte digest only carries 2 significant bits.
    const lastIndex = VECTOR_SIGNATURE.length - 1;
    const last = VECTOR_SIGNATURE.at(lastIndex) ?? '';
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    const index = alphabet.indexOf(last);
    const alternate = alphabet[(index + 1) % alphabet.length] ?? '';
    const mutated = `${VECTOR_SIGNATURE.slice(0, lastIndex)}${alternate}`;

    expect(verifyVkLaunchParams(VECTOR_QUERY.replace(VECTOR_SIGNATURE, mutated), VECTOR_SECRET).ok).toBe(
      false,
    );
  });
});

describe('verifyVkLaunchParams: structural validation and input limits', () => {
  it.each([undefined, null, 42, [], ['a'], () => undefined])(
    'rejects unsupported input %j as invalid_input',
    (input) => {
      expect(rejection(verifyVkLaunchParams(input as unknown as string, OFFICIAL_SECRET))).toMatchObject({
        reason: 'invalid_input',
      });
    },
  );

  it('rejects non-string object values and unsafe object shapes', () => {
    for (const input of [
      { vk_user_id: 494075, vk_app_id: '6736218', sign: 'x' },
      { ...VECTOR_PARAMS, sign: [VECTOR_SIGNATURE] },
    ]) {
      expect(rejection(verifyVkLaunchParams(input, VECTOR_SECRET))).toMatchObject({
        reason: 'invalid_input',
      });
    }
  });

  it('rejects empty, oversized, malformed and control-character inputs', () => {
    expect(rejection(verifyVkLaunchParams('', OFFICIAL_SECRET))).toMatchObject({
      reason: 'missing_signature',
    });
    expect(
      rejection(verifyVkLaunchParams(`${OFFICIAL_QUERY}&pad=${'x'.repeat(9000)}`, OFFICIAL_SECRET)),
    ).toMatchObject({
      reason: 'too_large',
    });
    expect(
      rejection(
        verifyVkLaunchParams(
          { ...VECTOR_PARAMS, sign: VECTOR_SIGNATURE, vk_pad: 'x'.repeat(9000) },
          VECTOR_SECRET,
        ),
      ),
    ).toMatchObject({ reason: 'too_large' });
    for (const query of [
      'vk_user_id=1&&sign=abc',
      '=value&sign=abc',
      'vk_user_id&sign=abc',
      'vk_user_id=%ZZ&sign=abc',
      'vk_user_id=1\n&sign=abc',
      `vk_user_id=1&vk_user_id=2&sign=abc`,
      `vk_user_id=1&sign=abc&sign=def`,
      `${OFFICIAL_QUERY}&`,
    ]) {
      expect(rejection(verifyVkLaunchParams(query, OFFICIAL_SECRET))).toMatchObject({
        reason: 'malformed_query',
      });
    }
  });

  it('requires signature and at least one vk_ parameter', () => {
    expect(
      rejection(verifyVkLaunchParams('vk_user_id=494075&vk_app_id=6736218', OFFICIAL_SECRET)),
    ).toMatchObject({
      reason: 'missing_signature',
    });
    expect(rejection(verifyVkLaunchParams('vk_user_id=494075&sign=', OFFICIAL_SECRET))).toMatchObject({
      reason: 'missing_signature',
    });
    expect(rejection(verifyVkLaunchParams(`sign=${VECTOR_SIGNATURE}`, OFFICIAL_SECRET))).toMatchObject({
      reason: 'missing_vk_params',
    });
  });

  it('requires valid vk_user_id and vk_app_id even when the HMAC is valid', () => {
    const withoutUser: Record<string, string> = { ...VECTOR_PARAMS };
    delete withoutUser.vk_user_id;
    expect(rejection(verifyVkLaunchParams(signedQuery(withoutUser), VECTOR_SECRET))).toMatchObject({
      reason: 'missing_required_param',
    });

    const withoutApp: Record<string, string> = { ...VECTOR_PARAMS };
    delete withoutApp.vk_app_id;
    expect(rejection(verifyVkLaunchParams(signedQuery(withoutApp), VECTOR_SECRET))).toMatchObject({
      reason: 'missing_required_param',
    });

    const invalidOverrides: ReadonlyArray<Record<string, string>> = [
      { vk_user_id: '0' },
      { vk_user_id: '0494075' },
      { vk_user_id: 'abc' },
      { vk_app_id: '-1' },
      { vk_app_id: '6736218.5' },
      { vk_ts: 'yesterday' },
      { vk_ts: '-1' },
      { vk_platform: '' },
      { vk_platform: 'bad platform!' },
      { vk_language: 'ru ru' },
    ];
    for (const override of invalidOverrides) {
      expect(
        rejection(verifyVkLaunchParams(signedQuery({ ...VECTOR_PARAMS, ...override }), VECTOR_SECRET)),
      ).toMatchObject({ reason: 'invalid_param' });
    }
  });

  it('checks the expected VK app id only when configured', () => {
    expect(verifyVkLaunchParams(VECTOR_QUERY, VECTOR_SECRET, { expectedAppId: 6736218 }).ok).toBe(true);
    expect(rejection(verifyVkLaunchParams(VECTOR_QUERY, VECTOR_SECRET, { expectedAppId: 1 }))).toMatchObject({
      reason: 'app_id_mismatch',
    });
  });

  it('returns a safe typed error for an empty or non-string secret', () => {
    for (const secret of ['', '   ', null, 123]) {
      const result = verifyVkLaunchParams(OFFICIAL_QUERY, secret as unknown as string);
      const failed = rejection(result);
      expect(failed.reason).toBe('invalid_configuration');
      expect(failed.message).not.toContain(OFFICIAL_SECRET);
    }
  });
});

describe('verifyVkLaunchParams: optional freshness policy', () => {
  const options = {
    maxAgeSeconds: 3600,
    nowSeconds: 1_700_001_000,
  };

  it('accepts a signed vk_ts within the configured age window', () => {
    const result = verifyVkLaunchParams(VECTOR_QUERY, VECTOR_SECRET, options);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('expected fresh params');
    expect(result.launch.vk_ts).toBe(1_700_000_000);
  });

  it('accepts timestamps exactly at the age and future-skew boundaries', () => {
    expect(
      verifyVkLaunchParams(VECTOR_QUERY, VECTOR_SECRET, {
        maxAgeSeconds: 100,
        maxFutureSkewSeconds: 0,
        nowSeconds: 1_700_000_100,
      }).ok,
    ).toBe(true);
    expect(
      verifyVkLaunchParams(VECTOR_QUERY, VECTOR_SECRET, {
        maxAgeSeconds: 3600,
        maxFutureSkewSeconds: 60,
        nowSeconds: 1_699_999_940,
      }).ok,
    ).toBe(true);
  });

  it('rejects expired and too-far-in-the-future timestamps', () => {
    expect(
      rejection(
        verifyVkLaunchParams(VECTOR_QUERY, VECTOR_SECRET, {
          maxAgeSeconds: 100,
          nowSeconds: 1_700_000_101,
        }),
      ),
    ).toMatchObject({ reason: 'timestamp_expired' });
    expect(
      rejection(
        verifyVkLaunchParams(VECTOR_QUERY, VECTOR_SECRET, {
          maxAgeSeconds: 3600,
          maxFutureSkewSeconds: 60,
          nowSeconds: 1_699_999_939,
        }),
      ),
    ).toMatchObject({ reason: 'timestamp_in_future' });
  });

  it('requires vk_ts when freshness checking is enabled', () => {
    expect(
      rejection(
        verifyVkLaunchParams(OFFICIAL_QUERY, OFFICIAL_SECRET, { maxAgeSeconds: 3600, nowSeconds: 1 }),
      ),
    ).toMatchObject({ reason: 'missing_required_param' });
  });

  it('does not invent an official TTL: old signed params pass by default without maxAgeSeconds', () => {
    const veryLate = { nowSeconds: 4_000_000_000 };
    expect(verifyVkLaunchParams(VECTOR_QUERY, VECTOR_SECRET, veryLate).ok).toBe(true);
    expect(verifyVkLaunchParams(OFFICIAL_QUERY, OFFICIAL_SECRET, veryLate).ok).toBe(true);
  });

  it.each([
    { maxAgeSeconds: 0 },
    { maxAgeSeconds: -1 },
    { maxAgeSeconds: Number.NaN },
    { maxAgeSeconds: Number.POSITIVE_INFINITY },
    { maxFutureSkewSeconds: -1 },
    { nowSeconds: -1 },
    { nowSeconds: Number.NaN },
    { expectedAppId: 0 },
  ])('rejects invalid verification option %j as invalid_configuration', (badOptions) => {
    expect(rejection(verifyVkLaunchParams(VECTOR_QUERY, VECTOR_SECRET, badOptions))).toMatchObject({
      reason: 'invalid_configuration',
    });
  });
});
