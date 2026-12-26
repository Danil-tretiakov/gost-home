/**
 * What the site asks Instagram for and how it reads the answers. Pure: no network, no database.
 * Instagram Graph API, key from «API setup with Unified login» or a system user of the Gost Home business portfolio, host graph.facebook.com.
 * Docs checked 2026-12-26: developers.facebook.com/docs/instagram-platform → reference/instagram-media, instagram-media/insights,
 * instagram-user/insights, and docs/graph-api/batch-requests.
 */
export const GRAPH = 'https://graph.facebook.com/v27.0';
/** The only account this site works with. */
export const ACCOUNT = 'gosthome_phuket';
export const MEDIA_FIELDS = 'id,caption,media_type,media_product_type,permalink,timestamp,like_count,comments_count';

type Json = Record<string, unknown>;
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown) => (typeof v === 'string' ? v : null);

export type IgMedia = { mediaId: string; permalink: string | null; caption: string | null; mediaType: string | null; mediaProductType: string | null; timestamp: string; likeCount: number | null; commentsCount: number | null };
/** Maps one API object. Missing metrics stay null: never replaced by zero. */
export function mapMedia(m: Json): IgMedia | null {
  if (typeof m.id !== 'string' || typeof m.timestamp !== 'string') return null;
  return { mediaId: m.id, permalink: str(m.permalink), caption: str(m.caption), mediaType: str(m.media_type), mediaProductType: str(m.media_product_type), timestamp: m.timestamp, likeCount: num(m.like_count), commentsCount: num(m.comments_count) };
}
/** Reels are VIDEO media; media_product_type is REELS when the API returns it. */
export const isReel = (m: { mediaType: string | null; mediaProductType: string | null }) => m.mediaProductType ? m.mediaProductType === 'REELS' : m.mediaType === 'VIDEO';

/** Instagram writes +0000, which Date.parse reads only with a colon. */
export const timeOf = (ts: string) => Date.parse(ts.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
const PHUKET = 7 * 3_600_000; // UTC+7 all year
/** Day and hour in Phuket of a moment. */
export const phuket = (ms: number) => { const d = new Date(ms + PHUKET).toISOString(); return { day: d.slice(0, 10), hour: Number(d.slice(11, 13)) }; };
/** Publication day in Phuket for an Instagram timestamp like 2026-11-19T15:30:00+0000. */
export function bangkokDay(ts: string) {
  const t = timeOf(ts);
  return Number.isFinite(t) ? phuket(t).day : null;
}

// ---- Figures -----------------------------------------------------------------------------------------------------
/** One refused metric fails a whole request, so the newer ones are asked for apart from the rest. */
const REEL = ['views,reach,saved,shares,ig_reels_avg_watch_time', 'reels_skip_rate', 'reposts'];
export const reelRequests = (mediaId: string) => REEL.map(metric => `${mediaId}/insights?metric=${metric}`);
export type ReelFigures = { views: number | null; reach: number | null; saves: number | null; shares: number | null; avgWatchMs: number | null; skipRate: number | null; reposts: number | null };
export function readReel(answers: (Json | null)[]): ReelFigures {
  const v = (name: string) => single(answers, name), skip = v('reels_skip_rate');
  return { views: v('views'), reach: v('reach'), saves: v('saved'), shares: v('shares'), avgWatchMs: v('ig_reels_avg_watch_time'), reposts: v('reposts'), skipRate: skip === null ? null : skip <= 1 ? skip * 100 : skip };
}

export const accountRequests = (accountId: string, day: string) => {
  const since = (Date.parse(day + 'T00:00:00Z') - PHUKET) / 1000, period = `period=day&metric_type=total_value&since=${since}&until=${since + 86_400}`;
  return [
    `${accountId}/insights?metric=views,reach,total_interactions,profile_links_taps&${period}`,
    `${accountId}/insights?metric=reach&breakdown=follow_type&${period}`,
    `${accountId}/insights?metric=follows_and_unfollows&breakdown=follow_type&${period}`,
  ];
};
export type DayFigures = { views: number | null; reach: number | null; interactions: number | null; profileTaps: number | null; reachFollowers: number | null; reachNonFollowers: number | null; follows: number | null; unfollows: number | null };
export function readDay([totals, reach, follows]: (Json | null)[]): DayFigures {
  const v = (name: string) => single([totals], name);
  return {
    views: v('views'), reach: v('reach'), interactions: v('total_interactions'), profileTaps: v('profile_links_taps'),
    reachFollowers: part(reach, 'FOLLOWER'), reachNonFollowers: part(reach, 'NON_FOLLOWER'),
    follows: part(follows, 'FOLLOWER'), unfollows: part(follows, 'NON_FOLLOWER'),
  };
}

const rows = (a: Json | null | undefined) => (Array.isArray(a?.data) ? a.data as Json[] : []);
/** Newer metrics answer with total_value, the others with values. */
function single(answers: (Json | null | undefined)[], name: string): number | null {
  for (const a of answers) for (const m of rows(a)) if (m.name === name) return num((m.total_value as Json | undefined)?.value) ?? num((m.values as Json[] | undefined)?.[0]?.value);
  return null;
}
/** The share of followers or of everybody else in a figure split by follow_type. */
function part(answer: Json | null | undefined, kind: string): number | null {
  const split = (rows(answer)[0]?.total_value as { breakdowns?: { results?: { dimension_values?: string[]; value?: unknown }[] }[] } | undefined)?.breakdowns?.[0]?.results;
  return num(split?.find(r => r.dimension_values?.includes(kind))?.value);
}

// ---- Errors ------------------------------------------------------------------------------------------------------
/** `key`: the key itself has to be replaced, asking again will not help. */
export type Trouble = 'key' | 'rights' | 'later' | 'other';
export class InstagramError extends Error { constructor(public trouble: Trouble, message: string) { super(message); } }
export function problem(status: number, error: Json | undefined): InstagramError {
  const code = num(error?.code) ?? 0;
  if (code === 190 || code === 102) return new InstagramError('key', 'Ключ Instagram больше не действует. Выпусти новый и вставь его на странице подключения.');
  if (code === 10 || code === 3 || (code >= 200 && code < 300)) return new InstagramError('rights', 'У ключа не хватает прав: нужны instagram_basic и instagram_manage_insights.');
  if ([4, 17, 32, 613].includes(code) || status === 429) return new InstagramError('later', 'Instagram временно ограничил запросы, сайт проверит снова через час.');
  if (code === 1 || code === 2 || status >= 500) return new InstagramError('later', 'Instagram временно не отвечает, сайт проверит снова через час.');
  // Texts of Meta can quote the key: nothing that looks like one is passed on.
  return new InstagramError('other', `Instagram: ${(str(error?.message) ?? `ошибка ${status}`).replace(/\b(?:EAA|IG)\w{20,}/g, '…')}`.slice(0, 250));
}
