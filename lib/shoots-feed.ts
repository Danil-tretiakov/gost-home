import { sameSecret } from './session';

/**
 * A personal calendar (Google, Apple, Outlook) subscribes once to every shoot at /feed/<token>/shoots.ics.
 * The token is derived from the server secret and a generation number, so nothing secret is stored in the database
 * or in backups. «Сменить ссылку» bumps the generation: the previous address stops working at once.
 * Pure (no runtime imports) so it can be tested directly.
 */
export const SHOOTS_FEED_KEY = 'shoots_feed';
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export const feedPath = (token: string) => `/feed/${token}/shoots.ics`;

/** Generation stored in app_settings[SHOOTS_FEED_KEY]; 1 until the link is first changed. */
export function feedGeneration(stored: string | null | undefined): number {
  try {
    const generation = (JSON.parse(stored ?? '') as { generation?: unknown } | null)?.generation;
    return Number.isInteger(generation) && (generation as number) >= 1 ? generation as number : 1;
  } catch { return 1; }
}

export async function feedToken(secret: string, generation: number): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`gost-home/shoots-feed/${generation}`)));
  let binary = '';
  for (const byte of mac) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Constant-time check of the token from the address against the current generation. */
export async function feedTokenMatches(secret: string, generation: number, candidate: string): Promise<boolean> {
  if (!TOKEN.test(candidate)) return false;
  return sameSecret(secret, candidate, await feedToken(secret, generation));
}

/** Links that open the subscription dialog: Google Calendar (on a computer) and Apple Calendar (webcal: iPhone, Mac). */
export function feedLinks(origin: string, token: string): { https: string; webcal: string; google: string } {
  const https = new URL(feedPath(token), origin);
  if (https.protocol !== 'https:' && https.hostname !== 'localhost' && https.hostname !== '127.0.0.1') throw new Error('Нужен адрес сайта с https');
  const webcal = `webcal://${https.host}${https.pathname}`;
  // The same address Google Calendar registers in Chrome as its webcal handler (…/r?cid=%s): it opens «Add calendar».
  // The feed must be reachable at that address without sign-in: Google fetches it from its own servers.
  return { https: https.href, webcal, google: `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}` };
}
