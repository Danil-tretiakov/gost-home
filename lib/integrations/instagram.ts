import { ACCOUNT, GRAPH, InstagramError, mapMedia, MEDIA_FIELDS, problem, type IgMedia } from './instagram-core';

type Json = Record<string, unknown>;

/** One request to Meta. Any trouble becomes an InstagramError with a text for people, never with the key in it. */
async function call(path: string, token: string, params: Record<string, string> = {}, method: 'GET' | 'POST' = 'GET'): Promise<unknown> {
  const p = new URLSearchParams({ ...params, access_token: token });
  let r: Response;
  try {
    r = await fetch(`${GRAPH}/${path}${method === 'GET' ? '?' + p : ''}`, { method, ...(method === 'POST' ? { body: p } : {}), signal: AbortSignal.timeout(20_000) });
  } catch { throw new InstagramError('later', 'Instagram не отвечает, сайт проверит снова через час.'); }
  const data = await r.json().catch(() => null) as Json | null;
  if (!r.ok || !data || (data.error && !Array.isArray(data))) throw problem(r.ok ? 502 : r.status, data?.error as Json | undefined);
  return data;
}

export type Account = { id: string; username: string };
/** Which Instagram accounts does the key open? A key of a configuration, of a person and of a system user answer in different places. */
async function accounts(token: string): Promise<Account[]> {
  const found = new Map<string, Account>();
  const add = (x: unknown) => { const a = x as Json | null | undefined; if (typeof a?.id === 'string' && typeof a.username === 'string') found.set(a.id, { id: a.id, username: a.username }); };
  const list = (d: unknown) => ((d as Json).data as Json[] | undefined) ?? [];
  const attempts = [
    async () => list(await call('me/assigned_instagram_accounts', token, { fields: 'id,username' })).forEach(add),
    async () => list(await call('me/accounts', token, { fields: 'instagram_business_account{id,username}' })).forEach(p => add(p.instagram_business_account)),
    async () => {
      const info = (await call('debug_token', token, { input_token: token }) as Json).data as { granular_scopes?: { scope?: string; target_ids?: string[] }[] } | undefined;
      const ids = new Set((info?.granular_scopes ?? []).filter(s => s.scope === 'instagram_basic').flatMap(s => s.target_ids ?? []));
      for (const id of [...ids].slice(0, 5)) add(await call(id, token, { fields: 'id,username' }));
    },
  ];
  let trouble: unknown;
  for (const attempt of attempts) {
    try { await attempt(); } catch (e) { if (!(e instanceof InstagramError) || e.trouble === 'key' || e.trouble === 'later') throw e; trouble ??= e; }
    if ([...found.values()].some(a => a.username.toLowerCase() === ACCOUNT)) break;
  }
  if (!found.size && trouble) throw trouble;
  return [...found.values()];
}

/** Checks a new key before it is stored: the right account, posts and figures both readable, and until when it works. */
export async function checkKey(token: string): Promise<Account & { expiresAt: string | null }> {
  if (/^IG/.test(token)) throw new InstagramError('key', 'Это ключ другого вида, он живёт только 60 дней. Нужен ключ из «API setup with Unified login», он начинается с EAA.');
  const all = await accounts(token).catch(e => { throw e instanceof InstagramError && e.trouble === 'key' ? new InstagramError('key', 'Instagram не принял этот ключ. Скопируй его целиком или выпусти новый.') : e; });
  const own = all.find(a => a.username.toLowerCase() === ACCOUNT);
  if (!own) throw new InstagramError('rights', all.length ? `Это ключ от ${all.map(a => '@' + a.username).join(', ')}, а нужен от @${ACCOUNT}.` : `Ключ не открывает ни одного аккаунта Instagram. При выпуске выбери @${ACCOUNT}.`);
  await call(`${own.id}/media`, token, { fields: 'id', limit: '1' });
  try { await call(`${own.id}/insights`, token, { metric: 'reach', period: 'day', metric_type: 'total_value' }); }
  catch (e) { if (e instanceof InstagramError && e.trouble === 'rights') throw new InstagramError('rights', 'У ключа нет права на статистику. Добавь instagram_manage_insights и выпусти ключ заново.'); }
  // Keys of a portfolio usually never expire. If this one does, the page shows until when.
  const info = await call('debug_token', token, { input_token: token }).catch(() => null) as { data?: { expires_at?: number } } | null;
  const until = info?.data?.expires_at;
  return { ...own, expiresAt: until ? new Date(until * 1000).toISOString() : null };
}

export type Page = { media: IgMedia[]; next: string | null };
const readPage = (list: unknown): Page => {
  const x = list as { data?: Json[]; paging?: { next?: string; cursors?: { after?: string } } } | undefined;
  return { media: (x?.data ?? []).map(mapMedia).filter((m): m is IgMedia => !!m), next: (x?.paging?.next && x.paging.cursors?.after) || null };
};
/** The newest posts and the number of followers now. */
export async function readLatest(token: string, accountId: string): Promise<Page & { followers: number | null }> {
  const a = await call(accountId, token, { fields: `followers_count,media.limit(50){${MEDIA_FIELDS}}` }) as Json;
  return { ...readPage(a.media), followers: typeof a.followers_count === 'number' ? a.followers_count : null };
}
export const readOlder = async (token: string, accountId: string, after: string): Promise<Page> => readPage(await call(`${accountId}/media`, token, { fields: MEDIA_FIELDS, limit: '50', after }));

/** Up to 50 requests in one. A figure Instagram refuses is null. A dead key, a limit or refusing everything for lack of rights stops the run. */
export async function readMany(token: string, urls: string[]): Promise<(Json | null)[]> {
  if (!urls.length) return [];
  const batch = JSON.stringify(urls.map(u => ({ method: 'GET', relative_url: u })));
  const answers = await call('', token, { include_headers: 'false', batch }, 'POST') as ({ code?: number; body?: string } | null)[];
  const troubles: InstagramError[] = [];
  const out = urls.map((_, i) => {
    let body: Json | null = null;
    try { body = JSON.parse(answers[i]?.body ?? 'null') as Json | null; } catch { /* cut off */ }
    if (answers[i]?.code === 200) return body;
    troubles.push(problem(answers[i]?.code ?? 500, body?.error as Json | undefined));
    return null;
  });
  const stop = troubles.find(t => t.trouble === 'key') ?? (out.some(Boolean) ? undefined : troubles.find(t => t.trouble !== 'other'));
  if (stop) throw stop;
  return out;
}
