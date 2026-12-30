// Claude's signed access (lib/agent-gate.ts + scripts/site.mjs): what gets in, what does not. Runs without a server or database.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { build } from 'esbuild';
import { agentKey, publicHalf, signedRequest } from './site.mjs';

const out = await build({
  stdin: { contents: `export * from './lib/agent-gate'; export { verifySession, readCookie } from './lib/session'; export { OWNER_EMAIL } from './app/permissions';`, resolveDir: process.cwd(), loader: 'ts' },
  bundle: true, write: false, platform: 'neutral', format: 'esm', target: 'es2022', mainFields: ['module', 'main'],
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /^cloudflare:workers$/ }, () => ({ path: process.cwd() + '/scripts/stubs/cloudflare-workers.mjs' }));
    b.onResolve({ filter: /^next\// }, a => ({ path: a.path, namespace: 'next' }));
    b.onLoad({ filter: /.*/, namespace: 'next' }, () => ({ contents: 'export const headers = () => new Headers(), redirect = () => {};' }));
  } }],
});
const f = new URL('../node_modules/.cache/agent_gate_test.mjs', import.meta.url);
mkdirSync(new URL('.', f), { recursive: true }); writeFileSync(f, out.outputFiles[0].text);
const G = await import(f.href + '?' + Date.now());

const secret = 's'.repeat(48);
globalThis.__TEST_ENV__ = { AUTH_MODE: 'password', SESSION_SECRET: secret };
const SITE = 'https://gost-home.example';
const key = agentKey('test token test token test token 1'), pub = publicHalf(key);
const other = agentKey('another token another token another');
const now = Date.UTC(2026, 11, 30, 5);
const signed = (method, path, body, k = key, at = now) => signedRequest(k, method, path, body && JSON.stringify(body), SITE, at);
const pass = (req, at = now, half = pub) => G.withAgentSession(req, half, at);
const refused = async (res, status, note) => { assert.ok(res instanceof Response, note + ': refused'); assert.equal(res.status, status, note); };
const change = (req, o) => new Request(o.url ?? req.url, { method: o.method ?? req.method, headers: { ...Object.fromEntries(req.headers), ...o.headers }, body: 'body' in o ? o.body : undefined });

// A signed write reaches the app as the owner's own request, body untouched, with nothing left of the signature.
const reel = { id: '1', title: 'Вилла «Ботаника» — обзор' };
const passed = await pass(signed('POST', '/api/content', reel));
assert.ok(passed instanceof Request);
assert.deepEqual(await passed.json(), reel);
assert.equal(passed.headers.get('authorization'), null);
const session = r => G.verifySession(secret, G.readCookie(r.headers.get('cookie'), 'gh_session'), now);
assert.equal(await session(passed), G.OWNER_EMAIL);
assert.equal(await session(await pass(signed('GET', '/api/content/history?id=1'))), G.OWNER_EMAIL, 'the query is part of the signature');
const mixed = await pass(change(signed('GET', '/api/content'), { headers: { cookie: 'gh_session=forged', origin: 'https://evil.example' } }));
assert.equal(await session(mixed), G.OWNER_EMAIL); assert.equal(mixed.headers.get('origin'), null);

// It never runs out: years later the same key still opens the site, an old request does not.
const later = now + 5 * 365 * 86_400_000;
assert.ok(await pass(signed('GET', '/api/content', undefined, key, later), later) instanceof Request);
await refused(await pass(signed('GET', '/api/content'), now + 301_000), 401, 'old request');
await refused(await pass(signed('GET', '/api/content'), now - 301_000), 401, 'request from the future');
assert.ok(await pass(signed('GET', '/api/content'), now + 290_000) instanceof Request, 'clocks may differ a little');

// Anything changed after signing, or signed with another key.
const post = () => signed('POST', '/api/content', reel);
await refused(await pass(change(post(), { body: '{"id":"2"}' })), 401, 'other body');
await refused(await pass(change(post(), { url: SITE + '/api/content/status', body: JSON.stringify(reel) })), 401, 'other address');
await refused(await pass(change(post(), { url: 'https://other.example/api/content', body: JSON.stringify(reel) })), 401, 'other site');
await refused(await pass(change(signed('GET', '/api/content/history?id=1'), { url: SITE + '/api/content/history?id=2' })), 401, 'other query');
await refused(await pass(change(signed('GET', '/api/content'), { method: 'POST' })), 401, 'other method');
await refused(await pass(signed('POST', '/api/content', reel, other)), 401, 'other key');
const auth = post().headers.get('authorization');
for (const bad of ['Agent x', auth.slice(0, -1), auth + 'A', auth.replace(/\d+\./, '99999999999.'), auth.replace(/.$/, c => (c === 'A' ? 'Q' : 'A')), 'Agent 1.2.3']) {
  await refused(await pass(change(post(), { headers: { authorization: bad }, body: JSON.stringify(reel) })), 401, bad.slice(0, 20));
}

// Closed even with a valid signature.
for (const path of ['/api/finance', '/api/team', '/api/backup', '/api/integrations', '/api/ai', '/api/ai/files', '/api/calendar-feed', '/api/auth', '/api/content/autoplan', '/api/unknown']) {
  await refused(await pass(signed('GET', path)), 403, 'GET ' + path);
  await refused(await pass(signed('POST', path, {})), 403, 'POST ' + path);
}
for (const path of ['/api/shoots', '/api/content']) for (const method of ['DELETE', 'PUT', 'PATCH']) await refused(await pass(signed(method, path, {})), 403, `${method} ${path}`);

// Everybody else goes on as before, anonymous: no signature, the old bearer token, a page.
for (const req of [new Request(SITE + '/api/content'), new Request(SITE + '/api/content', { headers: { authorization: 'Bearer ' + 'x'.repeat(40) } }), signed('GET', '/login')]) assert.equal(await pass(req), req);

// Not set up: no public key, no session secret, ChatGPT Sites.
await refused(await pass(signed('GET', '/api/content'), now, ''), 503, 'switched off');
await refused(await pass(signed('GET', '/api/content'), now, 'not a key'), 401, 'broken public key');
globalThis.__TEST_ENV__ = { AUTH_MODE: 'password' };
await refused(await pass(signed('GET', '/api/content')), 503, 'no session secret');
globalThis.__TEST_ENV__ = { SESSION_SECRET: secret };
await refused(await pass(signed('GET', '/api/content')), 503, 'other hosting');

// The open list names real endpoints only.
const list = readFileSync('lib/agent-gate.ts', 'utf8');
for (const method of ['GET', 'POST']) for (const [, path] of list.match(new RegExp(`${method}: \\[(.*)\\]`))[1].matchAll(/'([^']+)'/g)) {
  const file = `app${path}/route.ts`;
  assert.ok(existsSync(file) && new RegExp(`export async function ${method}\\b`).test(readFileSync(file, 'utf8')), `${method} ${path} exists`);
}
// In Claude's own environment: the key in the code is the one this environment can sign with.
if (process.env.AGENT_TOKEN) assert.equal(publicHalf(agentKey()), G.AGENT_PUBLIC_KEY, 'AGENT_TOKEN was changed: put `node scripts/site.mjs key` into lib/agent-gate.ts');
else console.log('AGENT_TOKEN не задан: ключ в коде с этой средой не сверялся');
assert.throws(() => agentKey('short'), /AGENT_TOKEN/);
console.log('agent gate tests passed');
