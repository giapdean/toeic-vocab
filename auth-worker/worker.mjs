// Stateless GitHub App OAuth broker. No database, cookies, repository proxy, or file uploads.
const TOKEN_URL = 'https://github.com/login/oauth/access_token';
const MAX_BODY = 4096;
const STATE = /^[A-Za-z0-9_-]{43,128}$/;
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;
const CODE = /^[A-Za-z0-9_-]{1,512}$/;
const TOKEN = /^[A-Za-z0-9_.-]{1,2048}$/;

function configuration(env) {
  let origin = '', callback = '';
  try {
    const frontend = new URL(env.FRONTEND_URL);
    const worker = new URL(env.WORKER_URL);
    if (frontend.protocol !== 'https:' || worker.protocol !== 'https:' ||
        frontend.username || frontend.password || worker.username || worker.password ||
        frontend.search || frontend.hash || worker.search || worker.hash || worker.pathname !== '/') throw Error();
    origin = frontend.origin;
    callback = new URL('/callback', worker).href;
  } catch { /* Fail closed for missing/invalid deployment settings. */ }
  const clientId = /^[A-Za-z0-9_.-]{1,128}$/.test(env.GITHUB_CLIENT_ID || '') ? env.GITHUB_CLIENT_ID : '';
  const slug = /^[a-z0-9][a-z0-9-]{0,99}$/.test(env.GITHUB_APP_SLUG || '') ? env.GITHUB_APP_SLUG : '';
  return { origin, callback, clientId,
    installationUrl: slug ? `https://github.com/apps/${slug}/installations/new` : '',
    configured: Boolean(origin && callback && clientId && slug && env.GITHUB_CLIENT_SECRET),
  };
}

function headers(origin = '') {
  const value = { 'Cache-Control': 'no-store', 'Pragma': 'no-cache', 'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer', 'Vary': 'Origin', 'X-Frame-Options': 'DENY' };
  if (origin) value['Access-Control-Allow-Origin'] = origin;
  return value;
}
function json(body, status = 200, origin = '') {
  return new Response(JSON.stringify(body), { status, headers: { ...headers(origin), 'Content-Type': 'application/json; charset=utf-8' } });
}
function failure(error, status, origin = '') { return json({ error }, status, origin); }

async function readBoundedJson(message, limit) {
  const length = message.headers.get('Content-Length');
  if (length && (!/^\d+$/.test(length) || Number(length) > limit)) throw Error('body_too_large');
  if (!message.body) throw Error('invalid_body');
  const reader = message.body.getReader();
  let size = 0;
  const chunks = [];
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); throw Error('body_too_large'); }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw Error('invalid_body'); }
}

function callbackPage(message, origin) {
  const nonce = crypto.randomUUID().replaceAll('-', '');
  // Escaping also protects against future expansions to message/config character sets.
  const safe = value => JSON.stringify(value).replaceAll('<', '\\u003c').replaceAll('>', '\\u003e').replaceAll('&', '\\u0026').replaceAll('\u2028', '\\u2028').replaceAll('\u2029', '\\u2029');
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>GitHub sign-in</title><body><p>Sign-in completed. You may close this window and return to the app.</p><script nonce="${nonce}">history.replaceState(null,'','/callback');if(window.opener){window.opener.postMessage(${safe(message)},${safe(origin)});window.close();}</script></body></html>`;
  return new Response(html, { headers: { ...headers(), 'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'` } });
}

async function tokenRequest(params, config, env, fetcher) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetcher(TOKEN_URL, { method: 'POST', redirect: 'manual', signal: controller.signal,
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'az-english-auth' },
      body: new URLSearchParams({ client_id: config.clientId, client_secret: env.GITHUB_CLIENT_SECRET, ...params }),
    });
    if (!response.ok) return failure('github_exchange_failed', 502, config.origin);
    const result = await readBoundedJson(response, 16384);
    if (!result || typeof result !== 'object' || result.error || typeof result.access_token !== 'string' || !TOKEN.test(result.access_token) || result.token_type !== 'bearer') {
      return failure('github_exchange_failed', 502, config.origin);
    }
    // Explicit allowlist: never return upstream error text or accidental secret fields.
    const token = { access_token: result.access_token, token_type: 'bearer' };
    if (Number.isSafeInteger(result.expires_in) && result.expires_in > 0) token.expires_in = result.expires_in;
    if (typeof result.refresh_token === 'string' && TOKEN.test(result.refresh_token)) token.refresh_token = result.refresh_token;
    if (Number.isSafeInteger(result.refresh_token_expires_in) && result.refresh_token_expires_in > 0) token.refresh_token_expires_in = result.refresh_token_expires_in;
    return json(token, 200, config.origin);
  } catch { return failure('github_unavailable', 502, config.origin); }
  finally { clearTimeout(timer); }
}

// fetcher injection keeps unit tests offline; production uses the platform fetch API.
export async function handleRequest(request, env, fetcher = (...args) => globalThis.fetch(...args)) {
  const config = configuration(env);
  const url = new URL(request.url);
  const suppliedOrigin = request.headers.get('Origin');
  const allowedOrigin = suppliedOrigin === config.origin && config.origin ? config.origin : '';
  if (request.method === 'GET' && url.pathname === '/health') return json({ ok: true, configured: config.configured }, 200, allowedOrigin);
  if (request.method === 'GET' && url.pathname === '/config') return json({ configured: config.configured, clientId: config.clientId, installationUrl: config.installationUrl }, 200, allowedOrigin);
  if (!['/authorize', '/callback', '/exchange', '/refresh'].includes(url.pathname)) return failure('not_found', 404, allowedOrigin);
  if (['/exchange', '/refresh'].includes(url.pathname)) {
    if (!allowedOrigin) return failure('origin_not_allowed', 403);
    if (request.method === 'OPTIONS') {
      if (request.headers.get('Access-Control-Request-Method') !== 'POST') return failure('method_not_allowed', 405, allowedOrigin);
      const requested = (request.headers.get('Access-Control-Request-Headers') || '').toLowerCase().split(',').map(x => x.trim()).filter(Boolean);
      if (requested.some(x => x !== 'content-type')) return failure('headers_not_allowed', 403, allowedOrigin);
      return new Response(null, { status: 204, headers: { ...headers(allowedOrigin), 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type' } });
    }
    if (request.method !== 'POST') return failure('method_not_allowed', 405, allowedOrigin);
  } else if (request.method !== 'GET') return failure('method_not_allowed', 405, allowedOrigin);
  if (!config.configured) return failure('auth_not_configured', 503, allowedOrigin);
  if (url.pathname === '/authorize') {
    const state = url.searchParams.get('state') || '';
    const challenge = url.searchParams.get('code_challenge') || '';
    const method = url.searchParams.get('code_challenge_method');
    if (!STATE.test(state) || !CHALLENGE.test(challenge) || (method && method !== 'S256')) return failure('invalid_pkce', 400);
    const redirect = new URL('https://github.com/login/oauth/authorize');
    redirect.search = new URLSearchParams({ client_id: config.clientId, redirect_uri: config.callback, state, code_challenge: challenge, code_challenge_method: 'S256', scope: 'offline_access' }).toString();
    return new Response(null, { status: 302, headers: { ...headers(), Location: redirect.href } });
  }
  if (url.pathname === '/callback') {
    const state = url.searchParams.get('state') || '';
    const code = url.searchParams.get('code') || '';
    if (!STATE.test(state)) return failure('invalid_callback', 400);
    if (url.searchParams.has('error')) return callbackPage({ type: 'az-github-code', error: 'authorization_denied', state }, config.origin);
    if (!CODE.test(code)) return failure('invalid_callback', 400);
    return callbackPage({ type: 'az-github-code', code, state }, config.origin);
  }
  if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return failure('unsupported_content_type', 415, allowedOrigin);
  let body;
  try { body = await readBoundedJson(request, MAX_BODY); }
  catch (error) { return failure(error.message === 'body_too_large' ? 'body_too_large' : 'invalid_body', error.message === 'body_too_large' ? 413 : 400, allowedOrigin); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return failure('invalid_body', 400, allowedOrigin);
  if (url.pathname === '/exchange') {
    if (Object.keys(body).some(key => !['code', 'code_verifier'].includes(key)) || typeof body.code !== 'string' || !CODE.test(body.code) || typeof body.code_verifier !== 'string' || !VERIFIER.test(body.code_verifier)) return failure('invalid_exchange', 400, allowedOrigin);
    return tokenRequest({ code: body.code, code_verifier: body.code_verifier, redirect_uri: config.callback }, config, env, fetcher);
  }
  if (Object.keys(body).some(key => key !== 'refresh_token') || typeof body.refresh_token !== 'string' || !TOKEN.test(body.refresh_token)) return failure('invalid_refresh', 400, allowedOrigin);
  return tokenRequest({ refresh_token: body.refresh_token, grant_type: 'refresh_token' }, config, env, fetcher);
}

export default {
  async fetch(request, env) {
    try { return await handleRequest(request, env); }
    catch { return failure('internal_error', 500); }
  },
};
