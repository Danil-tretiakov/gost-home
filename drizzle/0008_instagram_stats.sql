CREATE TABLE `instagram_account_daily` (
	`day` text PRIMARY KEY NOT NULL,
	`followers` integer,
	`views` integer,
	`reach` integer,
	`reach_followers` integer,
	`reach_non_followers` integer,
	`interactions` integer,
	`follows` integer,
	`unfollows` integer,
	`profile_taps` integer
);
--> statement-breakpoint
CREATE TABLE `instagram_media_daily` (
	`media_id` text NOT NULL,
	`day` text NOT NULL,
	`views` integer,
	`reach` integer,
	`likes` integer,
	`comments` integer,
	`shares` integer,
	`saves` integer,
	PRIMARY KEY(`media_id`, `day`),
	FOREIGN KEY (`media_id`) REFERENCES `instagram_media`(`media_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `instagram_media` ADD `views` integer;--> statement-breakpoint
ALTER TABLE `instagram_media` ADD `reach` integer;--> statement-breakpoint
ALTER TABLE `instagram_media` ADD `shares` integer;--> statement-breakpoint
ALTER TABLE `instagram_media` ADD `saves` integer;--> statement-breakpoint
ALTER TABLE `instagram_media` ADD `reposts` integer;--> statement-breakpoint
ALTER TABLE `instagram_media` ADD `avg_watch_ms` integer;--> statement-breakpoint
ALTER TABLE `instagram_media` ADD `skip_rate` real;--> statement-breakpoint
ALTER TABLE `instagram_media` ADD `insights_at` text;