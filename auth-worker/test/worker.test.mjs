import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRequest } from '../worker.mjs';

const env = { FRONTEND_URL: 'https://giapdean.github.io/toeic-vocab/', WORKER_URL: 'https://auth.example.com', GITHUB_CLIENT_ID: 'Iv1.example', GITHUB_APP_SLUG: 'toeic-sync', GITHUB_CLIENT_SECRET: 'test-only-secret' };
const state = 's'.repeat(43);
const verifier = 'v'.repeat(43);
const challenge = 'c'.repeat(43);
const request = (path, options = {}) => new Request(`https://auth.example.com${path}`, options);
const post = (body, origin = 'https://giapdean.github.io', extra = {}) => request('/exchange', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...extra }, body: JSON.stringify(body) });
const noFetch = () => { throw Error('Unexpected network request'); };

test('unconfigured deployment remains usable but login fails closed', async () => {
  assert.equal((await (await handleRequest(request('/config'), {})).json()).configured, false);
  assert.equal((await handleRequest(request(`/authorize?state=${state}&code_challenge=${challenge}`), {})).status, 503);
  assert.deepEqual(await (await handleRequest(request('/health'), {})).json(), { ok: true, configured: false });
});
test('public configuration never discloses secret', async () => {
  const response = await handleRequest(request('/config', { headers: { Origin: 'https://giapdean.github.io' } }), env);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'https://giapdean.github.io');
  const body = await response.text();
  assert.ok(!body.includes(env.GITHUB_CLIENT_SECRET));
  assert.equal(JSON.parse(body).configured, true);
});
test('authorization uses fixed redirect, S256 and offline access; ignores injection', async () => {
  const response = await handleRequest(request(`/authorize?state=${state}&code_challenge=${challenge}&redirect_uri=https://evil.example&client_id=evil`), env);
  const target = new URL(response.headers.get('Location'));
  assert.equal(target.origin, 'https://github.com');
  assert.equal(target.searchParams.get('redirect_uri'), 'https://auth.example.com/callback');
  assert.equal(target.searchParams.get('client_id'), env.GITHUB_CLIENT_ID);
  assert.equal(target.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(target.searchParams.get('scope'), 'offline_access');
});
test('invalid state/challenge/plain PKCE rejected', async () => {
  for (const query of [`state=short&code_challenge=${challenge}`, `state=${state}&code_challenge=bad`, `state=${state}&code_challenge=${challenge}&code_challenge_method=plain`]) {
    assert.equal((await handleRequest(request(`/authorize?${query}`), env)).status, 400);
  }
});
test('callback uses nonce CSP, exact postMessage target and clears query', async () => {
  const response = await handleRequest(request(`/callback?state=${state}&code=abc123`), env);
  const html = await response.text();
  assert.match(response.headers.get('Content-Security-Policy'), /default-src 'none'; script-src 'nonce-/);
  assert.match(html, /az-github-code/);
  assert.match(html, /"https:\/\/giapdean.github.io"/);
  assert.match(html, /history.replaceState/);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
});
test('callback rejects hostile code/state and never reflects upstream error text', async () => {
  assert.equal((await handleRequest(request(`/callback?state=${state}&code=${encodeURIComponent('</script><script>alert(1)</script>')}`), env)).status, 400);
  const response = await handleRequest(request(`/callback?state=${state}&error=${encodeURIComponent('</script>secret')}`), env);
  const html = await response.text();
  assert.ok(!html.includes('secret'));
  assert.match(html, /authorization_denied/);
});
test('exchange denies missing, null, malicious and suffix-spoofed origins', async () => {
  for (const origin of ['', 'null', 'https://evil.example', 'https://giapdean.github.io.evil.example']) {
    const response = await handleRequest(post({ code: 'valid', code_verifier: verifier }, origin), env, noFetch);
    assert.equal(response.status, 403);
    assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
  }
});
test('exchange rejects unsupported type, malformed JSON, oversized declared and streamed bodies', async () => {
  assert.equal((await handleRequest(post({}, undefined, { 'Content-Type': 'text/plain' }), env, noFetch)).status, 415);
  assert.equal((await handleRequest(request('/exchange', { method: 'POST', headers: { Origin: env.FRONTEND_URL.replace('/toeic-vocab/', ''), 'Content-Type': 'application/json' }, body: '{' }), env, noFetch)).status, 400);
  assert.equal((await handleRequest(post({}, undefined, { 'Content-Length': '99999' }), env, noFetch)).status, 413);
  assert.equal((await handleRequest(post({ data: 'x'.repeat(5000) }), env, noFetch)).status, 413);
});
test('exchange validates verifier and rejects additional fields', async () => {
  for (const body of [{ code: 'abc', code_verifier: 'short' }, { code: 'abc', code_verifier: verifier, redirect_uri: 'https://evil.example' }, null, []]) {
    assert.equal((await handleRequest(post(body), env, noFetch)).status, 400);
  }
});
test('valid exchange sends server secret and verifier only to GitHub; returns allowlisted fields', async () => {
  const response = await handleRequest(post({ code: 'abc', code_verifier: verifier }), env, async (url, init) => {
    assert.equal(url, 'https://github.com/login/oauth/access_token');
    assert.equal(init.redirect, 'manual');
    assert.equal(init.body.get('client_secret'), env.GITHUB_CLIENT_SECRET);
    assert.equal(init.body.get('code_verifier'), verifier);
    return Response.json({ access_token: 'ghu_test', token_type: 'bearer', expires_in: 28800, refresh_token: 'ghr_test', refresh_token_expires_in: 12345, client_secret: env.GITHUB_CLIENT_SECRET });
  });
  assert.deepEqual(await response.json(), { access_token: 'ghu_test', token_type: 'bearer', expires_in: 28800, refresh_token: 'ghr_test', refresh_token_expires_in: 12345 });
});
test('upstream error/token text never leaks on failed exchange', async () => {
  for (const upstream of [() => Response.json({ error: 'bad_verification_code', error_description: 'ghu_sensitive test-only-secret' }), () => new Response('ghu_sensitive', { status: 500 }), () => { throw Error('ghu_sensitive'); }]) {
    const response = await handleRequest(post({ code: 'abc', code_verifier: verifier }), env, upstream);
    assert.equal(response.status, 502);
    const text = await response.text();
    assert.ok(!text.includes('ghu_sensitive'));
    assert.ok(!text.includes(env.GITHUB_CLIENT_SECRET));
  }
});
test('refresh uses refresh grant and no cookies', async () => {
  const response = await handleRequest(request('/refresh', { method: 'POST', headers: { Origin: 'https://giapdean.github.io', 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: 'ghr_old' }) }), env, async (_url, init) => {
    assert.equal(init.body.get('grant_type'), 'refresh_token');
    return Response.json({ access_token: 'ghu_new', token_type: 'bearer', refresh_token: 'ghr_new' });
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Set-Cookie'), null);
});
test('preflight allows only exact origin, POST and content-type', async () => {
  const make = method => request('/exchange', { method: 'OPTIONS', headers: { Origin: 'https://giapdean.github.io', 'Access-Control-Request-Method': method, 'Access-Control-Request-Headers': 'content-type' } });
  assert.equal((await handleRequest(make('POST'), env)).status, 204);
  assert.equal((await handleRequest(make('DELETE'), env)).status, 405);
});
test('invalid configured URLs and app slugs fail closed', async () => {
  for (const changes of [{ FRONTEND_URL: 'http://giapdean.github.io' }, { WORKER_URL: 'https://auth.example.com/other' }, { GITHUB_APP_SLUG: '../evil' }]) {
    assert.equal((await (await handleRequest(request('/config'), { ...env, ...changes })).json()).configured, false);
  }
});

test('production exchange preserves the global fetch receiver', async (t) => {
  const expected = globalThis;
  const mock = t.mock.method(globalThis, 'fetch', async function () {
    assert.equal(this, expected);
    return Response.json({ access_token: 'fake-token', token_type: 'bearer' });
  });
  const result = await handleRequest(post({ code: 'test-code', code_verifier: verifier }), env);
  assert.equal(mock.mock.callCount(), 1);
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { access_token: 'fake-token', token_type: 'bearer' });
});

test('token exchange uses Workers-compatible manual redirect and rejects 3xx responses', async () => {
  let capturedInit;
  const result = await handleRequest(post({ code: 'test-code', code_verifier: verifier }), env, async (_url, init) => {
    capturedInit = init;
    return new Response(null, { status: 302, headers: { Location: 'https://evil.example' } });
  });
  assert.equal(capturedInit.redirect, 'manual');
  assert.equal(capturedInit.headers['User-Agent'], 'az-english-auth');
  assert.equal(result.status, 502);
  assert.deepEqual(await result.json(), { error: 'github_exchange_failed' });
});
