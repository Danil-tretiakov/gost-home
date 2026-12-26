import { getD1 } from '../../db';

/**
 * Tables for Instagram figures: the same statements as drizzle/0008_instagram_stats.sql (scripts/test-instagram-sync.mjs compares them).
 * The deployment from GitHub does not run migrations, so the site adds them itself, once, before the first use. Only adds, never changes rows.
 */
export const MIGRATION = '0008_instagram_stats.sql';
export const STATEMENTS = [
  'CREATE TABLE `instagram_account_daily` (`day` text PRIMARY KEY NOT NULL, `followers` integer, `views` integer, `reach` integer, `reach_followers` integer, `reach_non_followers` integer, `interactions` integer, `follows` integer, `unfollows` integer, `profile_taps` integer)',
  'CREATE TABLE `instagram_media_daily` (`media_id` text NOT NULL, `day` text NOT NULL, `views` integer, `reach` integer, `likes` integer, `comments` integer, `shares` integer, `saves` integer, PRIMARY KEY(`media_id`, `day`), FOREIGN KEY (`media_id`) REFERENCES `instagram_media`(`media_id`) ON UPDATE no action ON DELETE cascade)',
  ...['`views` integer', '`reach` integer', '`shares` integer', '`saves` integer', '`reposts` integer', '`avg_watch_ms` integer', '`skip_rate` real', '`insights_at` text'].map(c => `ALTER TABLE \`instagram_media\` ADD ${c}`),
];

type Db = { prepare(text: string): { bind(...values: unknown[]): unknown; all<T>(): Promise<{ results: T[] }> }; batch(statements: unknown[]): Promise<unknown[]> };
const upToDate = async (db: Db) => (await db.prepare('PRAGMA table_info(instagram_media)').all<{ name: string }>()).results.some(c => c.name === 'insights_at');

let ready = false;
export async function ensureInstagramSchema() {
  if (ready) return;
  const db = getD1() as unknown as Db;
  if (!(await upToDate(db))) {
    // Wrangler keeps its list of applied files here: with the name in it, a later deployment from the computer does not add them twice.
    const listed = (await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'd1_migrations'").all()).results.length > 0;
    try {
      await db.batch([
        ...STATEMENTS.map(s => db.prepare(s)),
        ...(listed ? [db.prepare('INSERT INTO d1_migrations (name) SELECT ?1 WHERE NOT EXISTS (SELECT 1 FROM d1_migrations WHERE name = ?1)').bind(MIGRATION)] : []),
      ]);
    } catch (e) { if (!(await upToDate(db))) throw e; /* another request added them a moment earlier */ }
  }
  ready = true;
}
