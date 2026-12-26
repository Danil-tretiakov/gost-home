-- Rollback for 0008_instagram_stats. Removes ONLY what 0008 added. Export a full backup first.
-- Posts and their links to cards stay; the figures and their history by day are lost.
-- Put the site back to a version before 0008 first: the current one adds these tables again by itself.
-- Then remove the 0008 entry from drizzle/meta/_journal.json and the d1_migrations row named 0008_instagram_stats.sql.
DROP TABLE IF EXISTS `instagram_media_daily`;
DROP TABLE IF EXISTS `instagram_account_daily`;
ALTER TABLE `instagram_media` DROP COLUMN `views`;
ALTER TABLE `instagram_media` DROP COLUMN `reach`;
ALTER TABLE `instagram_media` DROP COLUMN `shares`;
ALTER TABLE `instagram_media` DROP COLUMN `saves`;
ALTER TABLE `instagram_media` DROP COLUMN `reposts`;
ALTER TABLE `instagram_media` DROP COLUMN `avg_watch_ms`;
ALTER TABLE `instagram_media` DROP COLUMN `skip_rate`;
ALTER TABLE `instagram_media` DROP COLUMN `insights_at`;
