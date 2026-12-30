// Claude's access to the live site: reads and changes reels, shoots and the publishing plan. No sign-in, no computer, never expires.
//   node scripts/site.mjs GET /api/content
//   node scripts/site.mjs POST /api/content/status '{"id":"…","revision":3,"to":"cancelled"}'
//   node scripts/site.mjs POST /api/content - < reel.json      body from stdin
//   node scripts/site.mjs key                                   the public key for lib/agent-gate.ts
// Which endpoints are open and how the site checks a request: lib/agent-gate.ts.
// AGENT_TOKEN comes from the «gost-home» environment in Claude. It is never sent or printed, it only makes the signing key.
// A local copy of the site: SITE_URL=http://127.0.0.1:8787
import { createHash, createPrivateKey, createPublicKey, scryptSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const SITE_URL = process.env.SITE_URL || 'https://gost-home.gosthomegpt.workers.dev';
const PKCS8_ED25519 = Buffer.from('302e020100300506032b657004220420', 'hex');

/** Ed25519 key made from the token. The public half is in a public repository: slow scrypt keeps the token from being guessed from it. */
export function agentKey(token = process.env.AGENT_TOKEN ?? '') {
  if (token.length < 32) throw new Error('Нет AGENT_TOKEN: он есть только в среде «gost-home» в Claude');
  const seed = scryptSync(token, 'gost-home agent key', 32, { N: 2 ** 17, r: 8, p: 1, maxmem: 2 ** 28 });
  return createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, seed]), format: 'der', type: 'pkcs8' });
}
export const publicHalf = key => createPublicKey(key).export({ format: 'jwk' }).x;

/** The request with its signature. The signature covers the method, the address, the time and the body. */
export function signedRequest(key, method, path, body = '', base = SITE_URL, now = Date.now()) {
  const url = new URL(path, base), time = Math.floor(now / 1000);
  const digest = createHash('sha256').update(body).digest('base64url');
  const signature = sign(null, Buffer.from([method, url.host, url.pathname + url.search, time, digest].join('\n')), key).toString('base64url');
  return new Request(url, { method, headers: { Authorization: `Agent ${time}.${digest}.${signature}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body || undefined });
}

let key;
/** One call to the site: { status, data }. */
export async function site(method, path, body) {
  key ??= agentKey();
  const r = await fetch(signedRequest(key, method, path, body === undefined || typeof body === 'string' ? body : JSON.stringify(body)));
  const text = await r.text();
  let data = text;
  try { data = JSON.parse(text); } catch { /* not JSON: shown as it came */ }
  return { status: r.status, data };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [method, path, body] = process.argv.slice(2);
  if (method === 'key') console.log(publicHalf(agentKey()));
  else if (!['GET', 'POST'].includes(method) || !path?.startsWith('/api/')) {
    console.error('node scripts/site.mjs GET|POST /api/… [JSON или - для ввода]');
    process.exitCode = 2;
  } else {
    const r = await site(method, path, body === '-' ? readFileSync(0, 'utf8') : body);
    console.log(typeof r.data === 'string' ? r.data : JSON.stringify(r.data, null, 1));
    if (r.status >= 400) { console.error('HTTP ' + r.status); process.exitCode = 1; }
  }
}
