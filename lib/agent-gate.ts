import { OWNER_EMAIL } from '../app/permissions';
import { authMode, sessionSecret } from './auth-mode';
import { b64url, fromB64url, SESSION_COOKIE, signSession, strongSecret } from './session';

/**
 * Access for the assistant (Claude in chat): what Данил asks for from his phone is written without a sign-in and without his computer.
 * scripts/site.mjs signs every request with a private key made from AGENT_TOKEN, which lives only in Данил's Claude environment.
 * The site knows just the public half. It is not a secret: it can check a signature, not make one. Nothing here expires.
 * A valid signature gives that one request an owner session, but ONLY for the fixed list of endpoints below.
 * Never allowed: DELETE, finance, team, backup, integrations, AI, the calendar feed address, sign-in.
 *
 * AGENT_TOKEN was changed: put the output of `node scripts/site.mjs key` here. To switch the access off, leave it empty.
 */
export const AGENT_PUBLIC_KEY = 'fZwrob0TirV888r54KFcVsuDFIcKpJmLK1cEBY5nwPQ';

const ALLOWED: Record<string, string[]> = {
  GET: ['/api/me', '/api/content', '/api/content/history', '/api/content/versions', '/api/shoots', '/api/settings', '/api/place-photos', '/api/analytics'],
  POST: ['/api/content', '/api/content/status', '/api/content/versions', '/api/content/feedback', '/api/content/resync', '/api/shoots', '/api/settings', '/api/place-photos'],
};
/** A captured request is useless after this many seconds. */
const SIGNATURE_AGE = 300;
const HEADER = /^Agent\s+(\d{1,12})\.([\w-]{43})\.([\w-]{86})$/;

const deny = (error: string, status: number) => Response.json({ error }, { status, headers: { 'Cache-Control': 'no-store' } });
const digest = async (body: ArrayBuffer) => b64url(await crypto.subtle.digest('SHA-256', body));

async function signedBy(publicKey: string, signature: string, text: string): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey('raw', fromB64url(publicKey), { name: 'Ed25519' }, false, ['verify']);
    return await crypto.subtle.verify({ name: 'Ed25519' }, key, fromB64url(signature), new TextEncoder().encode(text));
  } catch { return false; }
}

/** Returns the request to hand to the app: with the owner session cookie when the signature is valid, else as it came. */
export async function withAgentSession(request: Request, publicKey = AGENT_PUBLIC_KEY, now = Date.now()): Promise<Request | Response> {
  const header = request.headers.get('authorization');
  if (!header || !/^Agent\s/.test(header)) return request;
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  if (!path.startsWith('/api/')) return request;
  const secret = sessionSecret();
  if (authMode() !== 'password' || !strongSecret(secret) || !publicKey) return deny('Доступ помощника не настроен', 503);
  const [, time, bodyDigest, signature] = header.match(HEADER) ?? [];
  if (!time || Math.abs(now / 1000 - Number(time)) > SIGNATURE_AGE) return deny('Подпись помощника неверна или устарела', 401);
  // The digest is signed, so the body itself is read only for requests that are already known to be ours.
  if (!(await signedBy(publicKey, signature, [request.method, url.host, url.pathname + url.search, time, bodyDigest].join('\n')))) {
    return deny('Подпись помощника неверна или устарела', 401);
  }
  if (!(ALLOWED[request.method] ?? []).includes(path)) return deny('Это действие помощнику недоступно', 403);
  if (await digest(await request.clone().arrayBuffer()) !== bodyDigest) return deny('Подпись помощника неверна или устарела', 401);
  const headers = new Headers(request.headers);
  headers.delete('authorization');
  headers.delete('origin');
  headers.set('cookie', `${SESSION_COOKIE}=${await signSession(secret, OWNER_EMAIL, now, 1)}`);
  return new Request(request, { headers });
}
