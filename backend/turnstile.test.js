import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyTurnstileToken } from './turnstile.js';

const TEST_SECRET = 'test-secret';
const SUCCESS_TOKEN = 'XXXX.DUMMY.TOKEN.XXXX';

function makeResponse(result, ok = true) {
  return {
    ok,
    json: async () => result,
  };
}

function makeOptions(overrides = {}) {
  return {
    token: SUCCESS_TOKEN,
    secretKey: TEST_SECRET,
    expectedHostnames: ['www.atisunya.co'],
    allowTestHostname: true,
    fetchImpl: async () => makeResponse({ success: true, hostname: 'example.com' }),
    ...overrides,
  };
}

test('accepts a valid Cloudflare test token and sends Siteverify the secret and token', async () => {
  let requestUrl = '';
  let requestOptions;

  const result = await verifyTurnstileToken(
    makeOptions({
      fetchImpl: async (url, options) => {
        requestUrl = url;
        requestOptions = options;
        return makeResponse({ success: true, hostname: 'example.com' });
      },
    })
  );

  assert.deepEqual(result, { ok: true });
  assert.equal(
    requestUrl,
    'https://challenges.cloudflare.com/turnstile/v0/siteverify'
  );
  assert.equal(requestOptions.method, 'POST');
  assert.equal(requestOptions.headers['Content-Type'], 'application/x-www-form-urlencoded');
  assert.equal(requestOptions.body.get('secret'), TEST_SECRET);
  assert.equal(requestOptions.body.get('response'), SUCCESS_TOKEN);
});

test('rejects a missing token without calling Siteverify', async () => {
  let called = false;
  const result = await verifyTurnstileToken(
    makeOptions({
      token: ' ',
      fetchImpl: async () => {
        called = true;
        return makeResponse({ success: true, hostname: 'example.com' });
      },
    })
  );

  assert.deepEqual(result, { ok: false, reason: 'missing-token' });
  assert.equal(called, false);
});

test('rejects invalid tokens', async () => {
  const result = await verifyTurnstileToken(
    makeOptions({
      fetchImpl: async () => makeResponse({
        success: false,
        'error-codes': ['invalid-input-response'],
      }),
    })
  );

  assert.deepEqual(result, { ok: false, reason: 'invalid-token' });
});

for (const scenario of ['expired', 'reused']) {
  test(`rejects ${scenario} tokens reported as timeout-or-duplicate`, async () => {
    const result = await verifyTurnstileToken(
      makeOptions({
        fetchImpl: async () => makeResponse({
          success: false,
          'error-codes': ['timeout-or-duplicate'],
        }),
      })
    );

    assert.deepEqual(result, { ok: false, reason: 'invalid-token' });
  });
}

test('rejects a Siteverify success response with an unexpected hostname', async () => {
  const result = await verifyTurnstileToken(
    makeOptions({
      fetchImpl: async () => makeResponse({ success: true, hostname: 'attacker.example' }),
    })
  );

  assert.deepEqual(result, { ok: false, reason: 'hostname-mismatch' });
});

test('does not accept Cloudflare test hostnames unless test mode is enabled', async () => {
  const result = await verifyTurnstileToken(
    makeOptions({
      allowTestHostname: false,
      fetchImpl: async () => makeResponse({ success: true, hostname: 'example.com' }),
    })
  );

  assert.deepEqual(result, { ok: false, reason: 'hostname-mismatch' });
});

test('fails closed when the secret is missing or Siteverify is unavailable', async (context) => {
  await context.test('missing server secret', async () => {
    const result = await verifyTurnstileToken(makeOptions({ secretKey: '' }));
    assert.deepEqual(result, { ok: false, reason: 'unavailable' });
  });

  await context.test('network failure', async () => {
    const result = await verifyTurnstileToken(
      makeOptions({
        fetchImpl: async () => {
          throw new Error('network failure');
        },
      })
    );
    assert.deepEqual(result, { ok: false, reason: 'unavailable' });
  });

  await context.test('non-success HTTP response', async () => {
    const result = await verifyTurnstileToken(
      makeOptions({ fetchImpl: async () => makeResponse({}, false) })
    );
    assert.deepEqual(result, { ok: false, reason: 'unavailable' });
  });
});
