const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TOKEN_MAX_LENGTH = 2048;

export async function verifyTurnstileToken({
  token,
  secretKey,
  expectedHostnames,
  allowTestHostname = false,
  fetchImpl = fetch,
}) {
  if (typeof token !== 'string' || !token.trim()) {
    return { ok: false, reason: 'missing-token' };
  }

  if (token.length > TOKEN_MAX_LENGTH) {
    return { ok: false, reason: 'invalid-token' };
  }

  if (typeof secretKey !== 'string' || !secretKey.trim()) {
    return { ok: false, reason: 'unavailable' };
  }

  const body = new URLSearchParams({
    secret: secretKey,
    response: token,
  });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  timeout.unref?.();

  let response;

  try {
    response = await fetchImpl(SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: controller.signal,
    });
  } catch {
    return { ok: false, reason: 'unavailable' };
  } finally {
    clearTimeout(timeout);
  }

  if (!response.ok) {
    return { ok: false, reason: 'unavailable' };
  }

  let result;

  try {
    result = await response.json();
  } catch {
    return { ok: false, reason: 'unavailable' };
  }

  if (result?.success !== true) {
    return { ok: false, reason: 'invalid-token' };
  }

  const hostname = typeof result.hostname === 'string' ? result.hostname.toLowerCase() : '';
  const allowedHostnames = new Set(
    Array.from(expectedHostnames || [], (value) => String(value).toLowerCase())
  );

  // Cloudflare's official test keys return example.com as the hostname.
  // Allow that response only when the caller explicitly enables test mode.
  if (allowTestHostname) {
    allowedHostnames.add('example.com');
  }

  if (!hostname || !allowedHostnames.has(hostname)) {
    return { ok: false, reason: 'hostname-mismatch' };
  }

  return { ok: true };
}
